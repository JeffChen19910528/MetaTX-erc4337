// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IWallet {
    function validateUserOp(
        EntryPoint.UserOperation calldata userOp,
        bytes32 userOpHash,
        uint256 missingFunds
    ) external returns (uint256 validUntil, uint256 validAfter);
}

contract EntryPoint is ReentrancyGuard {
    event UserOpHandled(address indexed sender, bool success, string reason);
    event MetaTransactionHandled(uint256 indexed meta_tx_id, bool success);

    struct UserOperation {
        address sender;
        uint256 nonce;
        bytes initCode;
        bytes callData;
        uint256 callGasLimit;
        uint256 verificationGasLimit;
        uint256 preVerificationGas;
        uint256 maxFeePerGas;
        uint256 maxPriorityFeePerGas;
        bytes paymasterAndData;
        bytes signature;
        uint256 meta_tx_id;
        uint256 meta_tx_order_id;
        uint8 userOpsCount;
    }

    /// @notice Hash a wallet owner signs. Bound to this EntryPoint and chain.
    function getUserOpHash(UserOperation calldata op) public view returns (bytes32) {
        bytes32 opHash = keccak256(
            abi.encode(
                op.sender,
                op.nonce,
                op.initCode,
                op.callData,
                op.callGasLimit,
                op.verificationGasLimit,
                op.preVerificationGas,
                op.maxFeePerGas,
                op.maxPriorityFeePerGas,
                op.paymasterAndData,
                op.meta_tx_id,
                op.meta_tx_order_id,
                op.userOpsCount
            )
        );
        return keccak256(abi.encode(opHash, address(this), block.chainid));
    }

    /// @notice Executes one complete meta-transaction; reverts as a whole on any failure.
    function handleOps(UserOperation[] calldata ops, address /* beneficiary */) external nonReentrant {
        _executeMetaTx(ops);
        emit MetaTransactionHandled(ops[0].meta_tx_id, true);
    }

    /// @notice Executes many meta-transactions in one transaction. Each one is atomic.
    /// @param revertOnFailure true: any failure reverts everything (used for gas estimation).
    ///        false: a failing meta-transaction is rolled back alone and the rest proceed.
    function handleMetaTxs(
        UserOperation[][] calldata metaTxs,
        bool revertOnFailure
    ) external nonReentrant returns (bool[] memory results) {
        uint256 total = metaTxs.length;
        require(total > 0, "No operations provided");
        results = new bool[](total);

        for (uint256 i = 0; i < total; i++) {
            UserOperation[] calldata ops = metaTxs[i];
            require(ops.length > 0, "No operations provided");

            if (revertOnFailure) {
                this.executeMetaTx(ops);
                results[i] = true;
            } else {
                // Revert data is deliberately not copied (return-bomb safe).
                try this.executeMetaTx(ops) {
                    results[i] = true;
                } catch {}
            }
            emit MetaTransactionHandled(ops[0].meta_tx_id, results[i]);
        }
    }

    /// @dev External only so that handleMetaTxs can roll back one meta-transaction.
    function executeMetaTx(UserOperation[] calldata ops) external {
        require(msg.sender == address(this), "Only self-call allowed");
        _executeMetaTx(ops);
    }

    /// @dev O(n): every op is placed directly into the slot named by meta_tx_order_id.
    ///      Requiring orders to be exactly 0..n-1 and userOpsCount == n guarantees
    ///      nobody can execute a subset of what the signers agreed to.
    function _executeMetaTx(UserOperation[] calldata ops) internal {
        uint256 count = ops.length;
        require(count > 0, "No operations provided");

        uint256 metaTxId = ops[0].meta_tx_id;
        uint256[] memory slots = new uint256[](count); // order => index + 1

        for (uint256 i = 0; i < count; i++) {
            UserOperation calldata op = ops[i];
            require(op.meta_tx_id == metaTxId, "Mixed meta_tx_id not allowed");
            require(op.userOpsCount == count, "Incomplete meta transaction");
            uint256 order = op.meta_tx_order_id;
            require(order < count && slots[order] == 0, "Invalid meta_tx_order_id");
            slots[order] = i + 1;
        }

        for (uint256 i = 0; i < count; i++) {
            _executeOp(ops[slots[i] - 1]);
        }
    }

    function _executeOp(UserOperation calldata op) internal {
        (uint256 validUntil, uint256 validAfter) = IWallet(op.sender).validateUserOp{
            gas: op.verificationGasLimit
        }(op, getUserOpHash(op), 0);
        require(block.timestamp >= validAfter && block.timestamp <= validUntil, "UserOp outside validity window");

        (bool success, bytes memory ret) = op.sender.call{gas: op.callGasLimit}(op.callData);
        if (!success) {
            require(ret.length > 0, "Execution failed");
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }

        emit UserOpHandled(op.sender, true, "");
    }
}
