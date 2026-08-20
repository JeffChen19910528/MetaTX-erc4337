// ABI fragments shared by every script that talks to Counter / SimpleWallet / EntryPoint.

const counterABI = [
  "function increase()",
  "function decrease()",
  "event NumberChanged(string action, uint256 newValue)",
];

const counterViewABI = ["function number() view returns (uint256)"];

const walletABI = ["function execute(address target, bytes data)"];
const walletNonceABI = ["function nonce() view returns (uint256)"];

const entryPointABI = [
  `function handleOps(
        tuple(
            address sender,
            uint256 nonce,
            bytes initCode,
            bytes callData,
            uint256 callGasLimit,
            uint256 verificationGasLimit,
            uint256 preVerificationGas,
            uint256 maxFeePerGas,
            uint256 maxPriorityFeePerGas,
            bytes paymasterAndData,
            bytes signature,
            uint256 meta_tx_id,
            uint256 meta_tx_order_id,
            uint8 userOpsCount
        )[] ops,
        address beneficiary
    )`,
  "event UserOpHandled(address indexed sender, bool success, string reason)",
  "event MetaTransactionHandled(uint256 indexed meta_tx_id, bool success)",
];

module.exports = {
  counterABI,
  counterViewABI,
  walletABI,
  walletNonceABI,
  entryPointABI,
};
