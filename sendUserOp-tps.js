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

const actionsTemplate = [
  { wallet: "A", action: "increase", fee: 6e9 },
  { wallet: "B", action: "decrease", fee: 7e9 },
  { wallet: "A", action: "decrease", fee: 8e9 },
  { wallet: "B", action: "increase", fee: 9e9 },
  { wallet: "A", action: "decrease", fee: 10e9 },
  { wallet: "B", action: "decrease", fee: 10e9 },
  { wallet: "A", action: "increase", fee: 10e9 },
  { wallet: "B", action: "decrease", fee: 10e9 },
  { wallet: "A", action: "decrease", fee: 10e9 },
  { wallet: "B", action: "increase", fee: 10e9 },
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

async function sendBatch(meta_tx_id, nonceMap, actions) {
  for (const name of Object.keys(walletMap)) {
    const contract = walletMap[name].contract;
    nonceMap[name] = Number(await contract.nonce());
  }

  for (let i = 0; i < actions.length; i++) {
    const { wallet: walletName, action, fee } = actions[i];
    const { signer, walletAddress } = walletMap[walletName];

    const userOp = {
      sender: walletAddress,
      nonce: ethers.toBeHex(nonceMap[walletName]++),
      initCode: "0x",
      callData: walletCallData[action],
      callGasLimit: "0x100000",
      verificationGasLimit: "0x100000",
      preVerificationGas: "0x100000",
      maxFeePerGas: ethers.toBeHex(fee),
      maxPriorityFeePerGas: ethers.toBeHex(fee),
      paymasterAndData: "0x",
      signature: "0x", // 後面會補上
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

    userOp.signature = await signer.signMessage(ethers.getBytes(userOpHash));

    console.log(`📤 發送 UserOp #${i} (${walletName} - ${action})`);
    await axios.post("http://localhost:3000/", {
      jsonrpc: "2.0",
      id: i + 1,
      method: "eth_sendUserOperation",
      params: [userOp, ENTRY_POINT_ADDRESS]
    });
  }
}

async function main() {
  const nonceMap = {};
  for (const name of Object.keys(walletMap)) {
    const contract = walletMap[name].contract;
    nonceMap[name] = Number(await contract.nonce());
  }

  const start = Date.now();
  const duration = 20 * 60 * 1000; // 20 minutes
  let batchCount = 0;

  const interval = setInterval(async () => {
    const now = Date.now();
    if (now - start >= duration) {
      clearInterval(interval);
      console.log("✅ 實驗完成，共發送批次:", batchCount);
      return;
    }

    const meta_tx_id = Date.now(); // 每批唯一 ID
    const actions = JSON.parse(JSON.stringify(actionsTemplate));
    await sendBatch(meta_tx_id, nonceMap, actions);
    batchCount++;
  }, 3000);
}

main().catch(console.error);