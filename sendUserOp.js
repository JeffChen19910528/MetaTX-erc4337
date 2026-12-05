// sendUserOp.js - 傳送交錯 A/B 的 UserOperation（一次性批次，見 sendUserOp-tps.js 的長時間版本）
const { ethers } = require("ethers");
const config = require("./lib/config");
const { createWalletMap, fetchNonces, sendBatch } = require("./lib/opSender");

const deployInfo = config.loadDeployInfo();
const ENTRY_POINT_ADDRESS = deployInfo.entryPoint;
const COUNTER_ADDRESS = deployInfo.counter;
const WALLETS = deployInfo.wallets;

const provider = new ethers.JsonRpcProvider(config.RPC_URL);
const walletMap = createWalletMap(WALLETS, provider);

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

async function main() {
  // 隨機 ID：可預測的 meta_tx_id 會讓其他參與者能先行佔用
  const meta_tx_id = ethers.toBigInt(ethers.randomBytes(16)).toString();
  const nonceMap = await fetchNonces(walletMap);
  const { chainId } = await provider.getNetwork();

  await sendBatch({
    chainId,
    walletMap,
    nonceMap,
    actions,
    metaTxId: meta_tx_id,
    counterAddress: COUNTER_ADDRESS,
    entryPointAddress: ENTRY_POINT_ADDRESS,
    bundlerUrl: config.BUNDLER_URL,
    onBeforeSend: ({ index, walletName, action, fee }) =>
      console.log(`📤 傳送 UserOp #${index} (${walletName} - ${action}) maxFeePerGas=${fee}`),
  });
}

main().catch(console.error);
