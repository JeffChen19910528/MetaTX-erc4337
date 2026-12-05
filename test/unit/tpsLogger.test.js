const { expect } = require("chai");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createTpsLogger } = require("../../lib/tpsLogger");

describe("lib/tpsLogger", () => {
  let jsonFile, xlsxFile;

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tps-logger-"));
    jsonFile = path.join(dir, "tps-log.json");
    xlsxFile = path.join(dir, "tps-log.xlsx");
  });

  it("writes cumulative snapshots and computes TPS over the interval window", () => {
    let processed = 0;
    const logger = createTpsLogger({
      jsonFile,
      xlsxFile,
      intervalMs: 10000,
      getProcessedCount: () => processed,
    });

    processed = 100;
    logger.tick();
    processed = 130;
    logger.tick();

    const log = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
    expect(log).to.have.length(2);

    expect(log[0]).to.include({ interval: 1, userOpsProcessed: 100, tps: 10, totalUserOpsProcessed: 100 });
    expect(log[1]).to.include({ interval: 2, userOpsProcessed: 30, tps: 3, totalUserOpsProcessed: 130 });
  });
});
