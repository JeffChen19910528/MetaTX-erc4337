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

const STALL_MS = 15000;

async function main() {
  const { chainId } = await provider.getNetwork();
  const nonceMap = await fetchNonces(walletMap);

  const start = Date.now();
  const duration = 20 * 60 * 1000; // 20 minutes
  let batchCount = 0;
  let sending = false;
  let resync = false;
  let lastChain = "";
  let lastProgress = Date.now();

  // Nonces are tracked locally so batches can queue up ahead of the chain. They are
  // re-read only after a send error, or when the chain stops moving while we are ahead.
  async function needsResync() {
    const chain = await fetchNonces(walletMap);
    const snapshot = JSON.stringify(Object.entries(chain).sort());
    const ahead = Object.keys(chain).some((n) => nonceMap[n] > chain[n]);
    if (snapshot !== lastChain || !ahead) {
      lastChain = snapshot;
      lastProgress = Date.now();
    }
    return resync || Date.now() - lastProgress > STALL_MS;
  }

  const interval = setInterval(async () => {
    if (Date.now() - start >= duration) {
      clearInterval(interval);
      console.log("✅ 實驗完成，共發送批次:", batchCount);
      return;
    }
    if (sending) return; // never overlap two batches: they share nonces
    sending = true;

    try {
      const refreshNonces = await needsResync();
      await sendBatch({
        walletMap,
        nonceMap,
        actions: actionsTemplate,
        metaTxId: ethers.toBigInt(ethers.randomBytes(16)).toString(), // 每批唯一且不可預測
        chainId,
        counterAddress: COUNTER_ADDRESS,
        entryPointAddress: ENTRY_POINT_ADDRESS,
        bundlerUrl: config.BUNDLER_URL,
        refreshNonces,
        onBeforeSend: ({ index, walletName, action }) =>
          console.log(`📤 發送 UserOp #${index} (${walletName} - ${action})`),
      });
      if (refreshNonces) lastProgress = Date.now();
      resync = false;
      batchCount++;
    } catch (err) {
      resync = true;
      console.error("⚠️ 批次發送失敗:", err.response?.data?.error || err.message);
    } finally {
      sending = false;
    }
  }, 3000);
}

main().catch(console.error);
