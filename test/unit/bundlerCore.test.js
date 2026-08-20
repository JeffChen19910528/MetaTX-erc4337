const { expect } = require("chai");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { groupAndSortOps, logRevertError } = require("../../lib/bundlerCore");

describe("lib/bundlerCore", () => {
  describe("groupAndSortOps", () => {
    it("groups ops by meta_tx_id", () => {
      const ops = [
        { meta_tx_id: 1, meta_tx_order_id: 0 },
        { meta_tx_id: 2, meta_tx_order_id: 0 },
        { meta_tx_id: 1, meta_tx_order_id: 1 },
      ];
      const grouped = groupAndSortOps(ops);
      expect(Object.keys(grouped)).to.have.members(["1", "2"]);
      expect(grouped[1]).to.have.length(2);
      expect(grouped[2]).to.have.length(1);
    });

    it("sorts each group by meta_tx_order_id ascending, even numeric-string ids", () => {
      const ops = [
        { meta_tx_id: 1, meta_tx_order_id: 2 },
        { meta_tx_id: 1, meta_tx_order_id: "0" },
        { meta_tx_id: 1, meta_tx_order_id: 1 },
      ];
      const grouped = groupAndSortOps(ops);
      expect(grouped[1].map((op) => Number(op.meta_tx_order_id))).to.deep.equal([0, 1, 2]);
    });

    it("returns an empty object for no pending ops", () => {
      expect(groupAndSortOps([])).to.deep.equal({});
    });
  });

  describe("logRevertError", () => {
    it("appends a timestamped line to the log file", () => {
      const logFile = path.join(os.tmpdir(), `revert-errors-${Date.now()}.log`);
      logRevertError(new Error("boom"), logFile);

      const contents = fs.readFileSync(logFile, "utf8");
      expect(contents).to.include("boom");
      expect(contents).to.match(/^\[\d{4}-\d{2}-\d{2}T/);

      fs.unlinkSync(logFile);
    });

    it("decodes an Error(string) revert payload into the log", () => {
      const logFile = path.join(os.tmpdir(), `revert-errors-${Date.now()}.log`);
      // 0x08c379a0 selector + ABI-encoded string "Underflow!"
      const encoded =
        "0x08c379a0" +
        "0000000000000000000000000000000000000000000000000000000000000020" +
        "000000000000000000000000000000000000000000000000000000000000000a" +
        "556e646572666c6f772100000000000000000000000000000000000000000000";

      logRevertError({ message: "execution reverted", data: encoded }, logFile);

      const contents = fs.readFileSync(logFile, "utf8");
      expect(contents).to.include("Revert: Underflow!");

      fs.unlinkSync(logFile);
    });
  });
});
