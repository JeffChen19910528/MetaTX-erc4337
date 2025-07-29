// sendUserOp.js - 修正 nonce 問題並發送交錯 A/B 的 UserOperation
const { ethers } = require("ethers");
const fs = require("fs");
const axios = require("axios");

const deployInfo = JSON.parse(fs.readFileSync("deploy.json"));
const ENTRY_POINT_ADDRESS = deployInfo.entryPoint;
const COUNTER_ADDRESS = deployInfo.counter;
const WALLETS = deployInfo.wallets;

const provider = new ethers.JsonRpcProvider("http://localhost:8545");

const counterInterface = new ethers.Interface([
  "function increase()",
  "function decrease()"
]);

const walletInterface = new ethers.Interface([
  "function execute(address target, bytes data)"
]);

const walletMap = {};

for (const w of WALLETS) {
  const signer = new ethers.Wallet(w.privateKey, provider);
  const data = {
    signer,
    address: w.address,
    walletAddress: w.walletAddress,
    contract: new ethers.Contract(w.walletAddress, ["function nonce() view returns (uint256)"], signer),
  };
  walletMap[w.name] = data;
}

const actions = [
    { wallet: "A", action: "increase", fee: 6e9 },  // 1. +10 → value = 10
    { wallet: "B", action: "decrease", fee: 7e9 },  // 2. -5  → value = 5
    { wallet: "A", action: "decrease", fee: 8e9 },  // 3. -5  → value = 0
    { wallet: "B", action: "increase", fee: 9e9 },  // 4. +10 → value = 10
    { wallet: "A", action: "decrease", fee: 10e9 }, // 5. -5  → value = 5
    { wallet: "B", action: "decrease", fee: 10e9 }, // 6. -5  → value = 0
    { wallet: "A", action: "increase", fee: 10e9 }, // 7. +10 → value = 10
    { wallet: "B", action: "decrease", fee: 10e9 }, // 8. -5  → value = 5
    { wallet: "A", action: "decrease", fee: 10e9 }, // 9. -5  → value = 0
    { wallet: "B", action: "increase", fee: 10e9 }, // 10. +10 → value = 10
];

const walletCallData = {
  increase: walletInterface.encodeFunctionData("execute", [
    COUNTER_ADDRESS,
    counterInterface.encodeFunctionData("increase")
  ]),
  decrease: walletInterface.encodeFunctionData("execute", [
    COUNTER_ADDRESS,
    counterInterface.encodeFunctionData("decrease")
  ])
};

async function main() {
  const baseUserOp = {
    sender: "",
    nonce: "0x0",
    initCode: "0x",
    callData: "0x",
    callGasLimit: "0x100000",
    verificationGasLimit: "0x100000",
    preVerificationGas: "0x100000",
    maxFeePerGas: "0x0",
    maxPriorityFeePerGas: "0x0",
    paymasterAndData: "0x",
    signature: "0x",
    meta_tx_id: 0,
    meta_tx_order_id: 0,
    userOpsCount: 0
  };

  const meta_tx_id = Date.now();
  const nonceMap = {};
  for (const name of Object.keys(walletMap)) {
    const contract = walletMap[name].contract;
    nonceMap[name] = Number(await contract.nonce());
  }

  for (let i = 0; i < actions.length; i++) {
    const { wallet: walletName, action, fee } = actions[i];
    const { signer, walletAddress } = walletMap[walletName];

    const userOp = {
      ...baseUserOp,
      sender: walletAddress,
      nonce: ethers.toBeHex(nonceMap[walletName]++),
      callData: walletCallData[action],
      maxFeePerGas: ethers.toBeHex(fee),
      maxPriorityFeePerGas: ethers.toBeHex(fee),
      meta_tx_id,
      meta_tx_order_id: i,
      userOpsCount: actions.length
    };

    const userOpHash = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode([
        "address", "uint256", "bytes", "bytes",
        "uint256", "uint256", "uint256",
        "uint256", "uint256", "bytes",
        "uint256", "uint256", "uint8"
      ], [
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
        userOp.userOpsCount
      ])
    );

    const signature = await signer.signMessage(ethers.getBytes(userOpHash));
    userOp.signature = signature;

    console.log(`📤 傳送 UserOp #${i} (${walletName} - ${action}) maxFeePerGas=${fee}`);
    await axios.post("http://localhost:3000/", {
      jsonrpc: "2.0",
      id: i + 1,
      method: "eth_sendUserOperation",
      params: [userOp, ENTRY_POINT_ADDRESS]
    });
  }
}

main().catch(console.error);
