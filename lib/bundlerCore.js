// Grouping / submission / error-logging logic shared by bundler.js and bundler-tps.js.
const { ethers } = require("ethers");
const fs = require("fs");
const { counterABI, walletABI, entryPointABI } = require("./abi");

function createInterfaces() {
  return {
    counterInterface: new ethers.Interface(counterABI),
    walletInterface: new ethers.Interface(walletABI),
    entryPointInterface: new ethers.Interface(entryPointABI),
  };
}

// Groups pending UserOperations by meta_tx_id and sorts each group by
// meta_tx_order_id, mirroring the ordering the EntryPoint contract enforces.
function groupAndSortOps(pendingUserOps) {
  const grouped = {};
  for (const op of pendingUserOps) {
    const key = op.meta_tx_id;
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(op);
  }

  for (const ops of Object.values(grouped)) {
    ops.sort((a, b) => parseInt(a.meta_tx_order_id) - parseInt(b.meta_tx_order_id));
  }

  return grouped;
}

function logOps(ops, { counterAddress, interfaces }) {
  ops.forEach((op, idx) => {
    try {
      const decoded = interfaces.walletInterface.decodeFunctionData("execute", op.callData);
      const target = decoded.target;
      const innerData = decoded.data;
      let label = "unknown";
      if (target.toLowerCase() === counterAddress.toLowerCase()) {
        const parsed = interfaces.counterInterface.parseTransaction({ data: innerData });
        label = parsed.name;
      }
      console.log(`  #${idx} - nonce: ${parseInt(op.nonce)}, 呼叫: ${label}, maxFeePerGas: ${BigInt(op.maxFeePerGas)} wei`);
    } catch {
      console.log(`  #${idx} - nonce: ${parseInt(op.nonce)}, callData 無法解譯`);
    }
    console.log(`     meta_tx_order_id: ${op.meta_tx_order_id}, userOpsCount: ${op.userOpsCount}`);
  });
}

function toOpsArray(ops) {
  return ops.map((op) => [
    op.sender,
    op.nonce,
    op.initCode,
    op.callData,
    op.callGasLimit,
    op.verificationGasLimit,
    op.preVerificationGas,
    op.maxFeePerGas,
    op.maxPriorityFeePerGas,
    op.paymasterAndData,
    op.signature,
    op.meta_tx_id,
    op.meta_tx_order_id,
    op.userOpsCount,
  ]);
}

function logReceiptEvents(receipt, interfaces) {
  for (const log of receipt.logs) {
    try {
      const parsed = interfaces.counterInterface.parseLog(log);
      console.log(`📊 [Counter 事件] ${parsed.args.action}: ${parsed.args.newValue.toString()}`);
    } catch {}

    try {
      const parsed = interfaces.entryPointInterface.parseLog(log);
      if (parsed.name === "UserOpHandled") {
        const { sender, success, reason } = parsed.args;
        console.log(`📣 [UserOpHandled] sender=${sender}, success=${success}, reason=${reason}`);
      } else if (parsed.name === "MetaTransactionHandled") {
        const { meta_tx_id, success } = parsed.args;
        console.log(`✅ [MetaTransactionHandled] meta_tx_id=${meta_tx_id}, success=${success}`);
      }
    } catch {}
  }
}

// Submits one meta_tx_id's ops as a single handleOps() call, logging along the way.
// Returns { receipt, opsCount } so callers can track throughput if they need to.
async function submitMetaTx({ ops, metaTxId, entryPointAddress, counterAddress, wallet, interfaces }) {
  console.log(`📦 處理 meta_tx_id = ${metaTxId}, 含 ${ops.length} 筆 UserOps`);
  logOps(ops, { counterAddress, interfaces });

  const calldata = interfaces.entryPointInterface.encodeFunctionData("handleOps", [
    toOpsArray(ops),
    wallet.address,
  ]);

  const tx = await wallet.sendTransaction({
    to: entryPointAddress,
    data: calldata,
    gasLimit: 3_000_000n,
  });

  console.log(`📤 送出 meta_tx_id=${metaTxId}, txHash: ${tx.hash}`);
  const receipt = await tx.wait();

  console.log(`⛽ Gas Used: ${receipt.gasUsed.toString()} wei`);
  logReceiptEvents(receipt, interfaces);

  return { receipt, opsCount: ops.length };
}

function logRevertError(err, logFile) {
  const payload = err?.error?.data || err?.data?.data || err?.data;
  const errorMessage = `❌ 批次送出失敗: ${err.message || err.reason || err}`;
  fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${errorMessage}\n`, "utf8");

  if (payload && typeof payload === "string" && payload.startsWith("0x08c379a0")) {
    const reasonHex = "0x" + payload.slice(138);
    try {
      const reasonStr = ethers.toUtf8String(reasonHex);
      console.error("🔍 Revert 原因:", reasonStr);
      fs.appendFileSync(logFile, `[${new Date().toISOString()}] Revert: ${reasonStr}\n`, "utf8");
    } catch (e) {
      console.error("⚠️ 解碼 revert reason 失敗");
    }
  }
}

module.exports = {
  createInterfaces,
  groupAndSortOps,
  submitMetaTx,
  logRevertError,
};
