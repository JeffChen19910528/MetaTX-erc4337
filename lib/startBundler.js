// Process bootstrap shared by bundler.js and bundler-tps.js.
const { ethers } = require("ethers");
const config = require("./config");
const { createBundler } = require("./bundlerCore");
const { createApp } = require("./server");

async function startBundler({ onExecuted } = {}) {
  const deployInfo = config.loadDeployInfo();
  // cacheTimeout -1: cached nonces/blocks would be stale between fast bundles.
  const provider = new ethers.JsonRpcProvider(config.RPC_URL, undefined, { cacheTimeout: -1 });
  provider.pollingInterval = config.LIMITS.pollingMs;
  const { chainId } = await provider.getNetwork();
  const signer = new ethers.Wallet(config.resolveBundlerKey(chainId), provider);
  const entryPointAddress = ethers.getAddress(deployInfo.entryPoint);
  const owners = new Map(
    deployInfo.wallets.map((w) => [ethers.getAddress(w.walletAddress), ethers.getAddress(w.address)])
  );

  const bundler = createBundler({
    signer,
    entryPointAddress,
    chainId,
    owners,
    limits: config.LIMITS,
    revertLogFile: config.REVERT_LOG_FILE,
    onExecuted,
  });
  const app = createApp({
    bundler,
    entryPointAddress,
    host: config.BUNDLER_HOST,
    apiKey: config.BUNDLER_API_KEY,
    allowedHosts: config.BUNDLER_ALLOWED_HOSTS,
    ratePerSec: config.LIMITS.ratePerSec,
  });

  const server = app.listen(config.BUNDLER_PORT, config.BUNDLER_HOST, (err) => {
    if (err) {
      console.error("❌ 無法啟動 Bundler:", err.message);
      process.exit(1);
    }
    console.log(`🚀 Bundler server listening at http://${config.BUNDLER_HOST}:${config.BUNDLER_PORT}`);
    console.log("🛠️ 使用 EntryPoint 地址:", entryPointAddress);
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 5000;
  return { server, bundler };
}

module.exports = { startBundler };
