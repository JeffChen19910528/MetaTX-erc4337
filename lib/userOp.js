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

function computeUserOpHash(userOp) {
  return ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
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
}

async function signUserOp(userOp, signer) {
  const hash = computeUserOpHash(userOp);
  return signer.signMessage(ethers.getBytes(hash));
}

module.exports = {
  counterInterface,
  walletInterface,
  buildWalletCallData,
  computeUserOpHash,
  signUserOp,
};
