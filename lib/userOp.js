// Building / hashing / signing UserOperations, shared by sendUserOp.js and sendUserOp-tps.js.
const { ethers } = require("ethers");
const { counterABI, walletABI } = require("./abi");

const counterInterface = new ethers.Interface(counterABI);
const walletInterface = new ethers.Interface(walletABI);

function buildWalletCallData(counterAddress) {
  return {
    increase: walletInterface.encodeFunctionData("execute", [
      counterAddress,
      counterInterface.encodeFunctionData("increase"),
    ]),
    decrease: walletInterface.encodeFunctionData("execute", [
      counterAddress,
      counterInterface.encodeFunctionData("decrease"),
    ]),
  };
}

// Must mirror EntryPoint.getUserOpHash(): the hash is bound to chain and EntryPoint
// so a signature cannot be replayed elsewhere.
function computeUserOpHash(userOp, { chainId, entryPoint } = {}) {
  if (chainId === undefined || !entryPoint) {
    throw new Error("computeUserOpHash requires chainId and entryPoint");
  }
  const coder = ethers.AbiCoder.defaultAbiCoder();
  const opHash = ethers.keccak256(
    coder.encode(
      [
        "address", "uint256", "bytes", "bytes",
        "uint256", "uint256", "uint256",
        "uint256", "uint256", "bytes",
        "uint256", "uint256", "uint8",
      ],
      [
        userOp.sender,
        BigInt(userOp.nonce),
        userOp.initCode,
        userOp.callData,
        BigInt(userOp.callGasLimit),
        BigInt(userOp.verificationGasLimit),
        BigInt(userOp.preVerificationGas),
        BigInt(userOp.maxFeePerGas),
        BigInt(userOp.maxPriorityFeePerGas),
        userOp.paymasterAndData,
        userOp.meta_tx_id,
        userOp.meta_tx_order_id,
        userOp.userOpsCount,
      ]
    )
  );
  return ethers.keccak256(
    coder.encode(["bytes32", "address", "uint256"], [opHash, entryPoint, BigInt(chainId)])
  );
}

async function signUserOp(userOp, signer, domain) {
  const hash = computeUserOpHash(userOp, domain);
  return signer.signMessage(ethers.getBytes(hash));
}

module.exports = {
  counterInterface,
  walletInterface,
  buildWalletCallData,
  computeUserOpHash,
  signUserOp,
};
