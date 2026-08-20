const express = require("express");
const { ethers } = require("ethers");
const bodyParser = require("body-parser");
const config = require("./lib/config");
const { createInterfaces, groupAndSortOps, submitMetaTx, logRevertError } = require("./lib/bundlerCore");

const deployInfo = config.loadDeployInfo();
const ENTRY_POINT_ADDRESS = deployInfo.entryPoint;
const COUNTER_ADDRESS = deployInfo.counter;

const provider = new ethers.JsonRpcProvider(config.RPC_URL);
const wallet = new ethers.Wallet(config.BUNDLER_PRIVATE_KEY, provider);
const interfaces = createInterfaces();

const app = express();
app.use(bodyParser.json());

let pendingUserOps = [];
let isHandling = false;

console.log("🛠️ Bundler 啟動中，使用 EntryPoint 地址:", ENTRY_POINT_ADDRESS);

app.post("/", async (req, res) => {
  const { method, params } = req.body;
  if (method !== "eth_sendUserOperation") {
    return res.status(400).send({ error: "Only eth_sendUserOperation is supported" });
  }

  const [userOp, entryPointAddr] = params;
  if (entryPointAddr.toLowerCase() !== ENTRY_POINT_ADDRESS.toLowerCase()) {
    console.error(`❌ EntryPoint mismatch！收到: ${entryPointAddr} 期待: ${ENTRY_POINT_ADDRESS}`);
    return res.status(400).send({ error: "EntryPoint address mismatch" });
  }

  console.log("✅ 收到 UserOperation");
  pendingUserOps.push(userOp);
  res.send({ result: "UserOperation queued" });
});

setInterval(async () => {
  if (pendingUserOps.length === 0 || isHandling) return;
  isHandling = true;

  try {
    const grouped = groupAndSortOps(pendingUserOps);

    for (const [metaTxId, ops] of Object.entries(grouped)) {
      await submitMetaTx({
        ops,
        metaTxId,
        entryPointAddress: ENTRY_POINT_ADDRESS,
        counterAddress: COUNTER_ADDRESS,
        wallet,
        interfaces,
      });
    }
  } catch (err) {
    logRevertError(err, config.REVERT_LOG_FILE);
  } finally {
    console.log(`🧹 清空 pendingUserOps (${pendingUserOps.length} 筆)`);
    pendingUserOps = [];
    isHandling = false;
  }
}, 3000);

app.listen(config.BUNDLER_PORT, () => {
  console.log(`🚀 Bundler server listening at http://localhost:${config.BUNDLER_PORT}`);
});
