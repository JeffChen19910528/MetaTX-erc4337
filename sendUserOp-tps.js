// sendUserOp-tps.js - 20 分鐘內每 3 秒發送一批交錯 A/B 的 UserOperation，供 bundler-tps.js 量測 TPS
const { ethers } = require("ethers");
const config = require("./lib/config");
const { createWalletMap, fetchNonces, sendBatch } = require("./lib/opSender");

const deployInfo = config.loadDeployInfo();
const ENTRY_POINT_ADDRESS = deployInfo.entryPoint;
const COUNTER_ADDRESS = deployInfo.counter;
const WALLETS = deployInfo.wallets;

const provider = new ethers.JsonRpcProvider(config.RPC_URL);
const walletMap = createWalletMap(WALLETS, provider);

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

async function main() {
  const nonceMap = await fetchNonces(walletMap);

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

    await sendBatch({
      walletMap,
      nonceMap,
      actions,
      metaTxId: meta_tx_id,
      counterAddress: COUNTER_ADDRESS,
      entryPointAddress: ENTRY_POINT_ADDRESS,
      bundlerUrl: config.BUNDLER_URL,
      refreshNonces: true,
      onBeforeSend: ({ index, walletName, action }) =>
        console.log(`📤 發送 UserOp #${index} (${walletName} - ${action})`),
    });
    batchCount++;
  }, 3000);
}

main().catch(console.error);
