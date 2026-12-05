// Periodic TPS snapshot writer (JSON + Excel), used by bundler-tps.js.
const fs = require("fs");
const ExcelJS = require("exceljs");

function createTpsLogger({ jsonFile, xlsxFile, intervalMs = 120000, getProcessedCount }) {
  let lastCount = 0;
  let intervalIndex = 1;
  const tpsLog = [];

  // The sheet is built incrementally: O(1) work per tick to add a row.
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("TPS Log");
  worksheet.columns = [
    { header: "Interval", key: "interval", width: 10 },
    { header: "Timestamp", key: "timestamp", width: 25 },
    { header: "UserOps Processed", key: "userOpsProcessed", width: 20 },
    { header: "TPS", key: "tps", width: 10 },
    { header: "Total UserOps", key: "totalUserOpsProcessed", width: 20 },
  ];
  let xlsxQueue = Promise.resolve(); // writes to one file must not overlap

  function tick() {
    const currentCount = getProcessedCount();
    const opsThisInterval = currentCount - lastCount;
    const tps = Number((opsThisInterval / (intervalMs / 1000)).toFixed(2));

    const logEntry = {
      interval: intervalIndex++,
      timestamp: new Date().toISOString(),
      userOpsProcessed: opsThisInterval,
      tps,
      totalUserOpsProcessed: currentCount,
    };

    tpsLog.push(logEntry);
    fs.writeFileSync(jsonFile, JSON.stringify(tpsLog, null, 2));
    worksheet.addRow(logEntry);

    xlsxQueue = xlsxQueue
      .then(() => workbook.xlsx.writeFile(xlsxFile))
      .then(() => console.log(`📄 Excel 檔案已更新:${xlsxFile}`))
      .catch((err) => console.error("⚠️ 無法寫入 Excel:", err.message));

    console.log(`📈 [TPS LOG] Interval ${logEntry.interval}: ${logEntry.userOpsProcessed} ops, TPS = ${tps}`);
    lastCount = currentCount;
    return xlsxQueue;
  }

  function start() {
    return setInterval(tick, intervalMs);
  }

  return { start, tick };
}

module.exports = { createTpsLogger };
