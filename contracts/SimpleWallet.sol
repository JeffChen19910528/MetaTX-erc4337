// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EntryPoint, IWallet} from "./EntryPoint.sol";

contract SimpleWallet is IWallet {
    using MessageHashUtils for bytes32;

    address public immutable owner;
    address public immutable entryPoint;
    uint256 public nonce;

    modifier onlyOwnerOrEntryPoint() {
        require(msg.sender == entryPoint || msg.sender == owner, "Not authorized");
        _;
    }

    constructor(address _owner, address _entryPoint) {
        require(_owner != address(0) && _entryPoint != address(0), "Zero address");
        owner = _owner;
        entryPoint = _entryPoint;
    }

    function validateUserOp(
        EntryPoint.UserOperation calldata userOp,
        bytes32 userOpHash,
        uint256 /* missingFunds */
    ) external returns (uint256 validUntil, uint256 validAfter) {
        require(msg.sender == entryPoint, "Caller is not EntryPoint");
        require(userOp.nonce == nonce, "Invalid nonce");

        // 驗證簽章：hash 需轉成符合 signMessage() 的格式
        address recovered = ECDSA.recover(userOpHash.toEthSignedMessageHash(), userOp.signature);
        require(recovered == owner, "Invalid signature");

        nonce++; // 驗證成功後增加 nonce
        return (type(uint256).max, 0); // 永久有效
    }

    function execute(address target, bytes calldata data) external onlyOwnerOrEntryPoint {
        require(target != address(0), "Zero address");
        (bool success, bytes memory ret) = target.call(data);
        if (!success) {
            require(ret.length > 0, "Call failed");
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }

    function withdraw(address payable to, uint256 amount) external onlyOwnerOrEntryPoint {
        require(to != address(0), "Zero address");
        (bool success, ) = to.call{value: amount}("");
        require(success, "Withdraw failed");
    }

    receive() external payable {}
}
