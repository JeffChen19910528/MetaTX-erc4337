// Bundler + 每 2 分鐘寫入一次 TPS 快照
const config = require("./lib/config");
const { startBundler } = require("./lib/startBundler");
const { createTpsLogger } = require("./lib/tpsLogger");

let totalUserOpsProcessed = 0;

const tpsLogger = createTpsLogger({
  jsonFile: config.TPS_LOG_FILE,
  xlsxFile: config.TPS_XLSX_FILE,
  intervalMs: 120000,
  getProcessedCount: () => totalUserOpsProcessed,
});

startBundler({ onExecuted: (ops) => (totalUserOpsProcessed += ops) })
  .then(() => tpsLogger.start())
  .catch((err) => {
    console.error("❌ 無法啟動 Bundler:", err.message);
    process.exit(1);
  });
