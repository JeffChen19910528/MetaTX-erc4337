// Admission, bundling and submission of UserOperations.
const { ethers } = require("ethers");
const fs = require("fs");
const { entryPointABI, walletNonceABI } = require("./abi");
const { computeUserOpHash } = require("./userOp");
const { parseUserOp, RejectError } = require("./validate");
const { createMempool } = require("./mempool");
const { recoverMessageSigner } = require("./recover");

const MAX_LOG_BYTES = 5 * 1024 * 1024;
const MAX_ATTEMPTS = 3;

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

const oneLine = (text, max) => String(text).replace(/[\r\n]+/g, " ").slice(0, max);

function logRevertError(err, logFile) {
  const payload = err?.error?.data || err?.data?.data || err?.data;
  const lines = [`❌ 批次送出失敗: ${oneLine(err?.shortMessage || err?.message || err?.reason || err, 500)}`];

  if (typeof payload === "string" && payload.startsWith("0x08c379a0")) {
    try {
      const [reason] = ethers.AbiCoder.defaultAbiCoder().decode(["string"], "0x" + payload.slice(10));
      console.error("🔍 Revert 原因:", oneLine(reason, 200));
      lines.push(`Revert: ${oneLine(reason, 200)}`);
    } catch {
      console.error("⚠️ 解碼 revert reason 失敗");
    }
  }

  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_LOG_BYTES) {
      fs.renameSync(logFile, `${logFile}.1`);
    }
    const stamp = new Date().toISOString();
    fs.appendFileSync(logFile, lines.map((l) => `[${stamp}] ${l}\n`).join(""), "utf8");
  } catch (e) {
    console.error("⚠️ 無法寫入錯誤紀錄:", e.message);
  }
}

// owners: Map walletAddress -> owner address (checksummed). Only these wallets are relayed.
function createBundler({ signer, entryPointAddress, chainId, owners, limits, revertLogFile, onExecuted, log = console.log }) {
  const entryPoint = new ethers.Contract(entryPointAddress, entryPointABI, signer);
  const provider = signer.provider;
  const mempool = createMempool({ maxPendingOps: limits.maxPendingOps, ttlMs: limits.pendingTtlMs });
  const knownNonces = new Map(); // last nonce seen on chain, used to reject replays early
  const domain = { chainId, entryPoint: entryPointAddress };

  let timer = null;
  let running = false;
  let stopped = false;
  let dirty = false; // a meta-tx completed since the running flush last looked

  function admit(raw) {
    const op = parseUserOp(raw);
    const owner = owners.get(op.sender);
    if (!owner) throw new RejectError("unknown sender wallet", 403);
    if (knownNonces.has(op.sender) && op.nonce < knownNonces.get(op.sender)) {
      throw new RejectError("nonce already used", 409);
    }
    let recovered;
    try {
      recovered = recoverMessageSigner(ethers.getBytes(computeUserOpHash(op, domain)), op.signature);
    } catch {
      throw new RejectError("invalid signature", 401);
    }
    if (recovered !== owner) throw new RejectError("invalid signature", 401);

    const result = mempool.add(op);
    if (result.complete) {
      dirty = true;
      schedule(limits.lingerMs);
    }
    return result;
  }

  function schedule(delay) {
    if (stopped || running || timer) return;
    timer = setTimeout(flush, delay);
  }

  async function fetchNonces(senders) {
    const values = await Promise.all(
      senders.map((s) => new ethers.Contract(s, walletNonceABI, provider).nonce())
    );
    const map = new Map(senders.map((s, i) => [s, values[i]]));
    for (const [s, n] of map) knownNonces.set(s, n);
    return map;
  }

  function giveUp(group, why) {
    mempool.remove(group);
    log(`🗑️ 放棄 meta_tx_id=${group.id}: ${why}`);
  }

  function countAttempt(group, why) {
    group.attempts = (group.attempts || 0) + 1;
    if (group.attempts >= MAX_ATTEMPTS) giveUp(group, why);
  }

  const encode = (list) => list.map((g) => toOpsArray(g.slots));

  // Gas limit for a bundle in which every meta-tx succeeds, or null otherwise.
  // The strict variant is required: with failures tolerated, the estimator would
  // happily settle on a limit that starves later meta-txs of gas.
  async function strictGasLimit(groups) {
    try {
      const estimate = await entryPoint.handleMetaTxs.estimateGas(encode(groups), true);
      return (estimate * 12n) / 10n + 50_000n;
    } catch (err) {
      if (!ethers.isCallException(err)) throw err;
      return null;
    }
  }

  // Slow path: find out which meta-txs fail and return the ones worth retrying now.
  async function filterFailing(groups) {
    const results = await entryPoint.handleMetaTxs.staticCall(encode(groups), false, {
      gasLimit: limits.maxBundleGas,
    });
    const good = [];
    const blocked = new Set(); // senders whose nonce chain broke inside this bundle
    groups.forEach((group, i) => {
      if (results[i]) return good.push(group);
      const senders = [...group.ranges.keys()];
      // A group that only failed because an earlier one did is kept untouched. Others get
      // a few attempts, since a crowded simulation can also run a late group out of gas.
      if (!senders.some((s) => blocked.has(s))) countAttempt(group, "模擬執行失敗");
      senders.forEach((s) => blocked.add(s));
    });
    return good;
  }

  async function submit(groups) {
    // 1. Estimating doubles as simulation, so the relayer never pays for doomed meta-txs.
    const gasLimit = await strictGasLimit(groups);

    if (gasLimit === null || gasLimit > BigInt(limits.maxBundleGas)) {
      const good = await filterFailing(groups);
      if (good.length < groups.length) {
        if (good.length) await submit(good);
        return;
      }
      // Each succeeds in simulation but the bundle is too big: split it.
      if (groups.length === 1) return giveUp(groups[0], "超過 bundle gas 上限");
      const half = Math.ceil(groups.length / 2);
      await submit(groups.slice(0, half));
      return submit(groups.slice(half));
    }

    // 2. One transaction for the whole bundle.
    const tx = await entryPoint.handleMetaTxs(encode(groups), false, { gasLimit });
    const receipt = await tx.wait();

    const succeeded = new Set();
    for (const entry of receipt.logs) {
      if (entry.address.toLowerCase() !== entryPointAddress.toLowerCase()) continue;
      const parsed = entryPoint.interface.parseLog(entry);
      if (parsed?.name === "MetaTransactionHandled" && parsed.args.success) {
        succeeded.add(parsed.args.meta_tx_id.toString());
      }
    }
    let ops = 0;
    for (const group of groups) {
      if (!succeeded.has(group.id)) {
        countAttempt(group, "鏈上執行失敗");
        continue;
      }
      ops += group.slots.length;
      mempool.remove(group);
      for (const [s, { next }] of group.ranges) knownNonces.set(s, next);
    }
    log(`✅ bundle ${tx.hash} meta-tx=${succeeded.size}/${groups.length} ops=${ops} gas=${receipt.gasUsed}`);
    if (ops && onExecuted) onExecuted(ops);
  }

  async function flush() {
    clearTimeout(timer);
    timer = null;
    if (running || stopped) return;
    running = true;
    let selected = [];
    try {
      while (!stopped) {
        dirty = false;
        for (const g of mempool.expire()) log(`⌛ meta_tx_id=${g.id} 逾時 (${g.filled}/${g.slots.length})`);
        const senders = mempool.readySenders();
        if (senders.length === 0) break;
        selected = mempool.selectBundle(await fetchNonces(senders), limits.maxOpsPerBundle);
        if (selected.length === 0) break;
        await submit(selected);
      }
    } catch (err) {
      logRevertError(err, revertLogFile);
      selected.forEach((group) => countAttempt(group, "多次送出失敗"));
      try {
        mempool.dropStale(await fetchNonces(mempool.readySenders()));
      } catch {}
    } finally {
      running = false;
      // Anything still waiting (nonce gap, incomplete group) is revisited later.
      if (mempool.pendingGroups > 0) schedule(dirty ? limits.lingerMs : limits.retryMs);
    }
  }

  function stop() {
    stopped = true;
    clearTimeout(timer);
  }

  return { admit, flush, stop, mempool };
}

module.exports = { createBundler, toOpsArray, logRevertError };
