// In-memory pool of pending meta-transactions.
//
// Complexity (n = ops involved):
//   add()            O(1)   direct slot placement by meta_tx_order_id, no sorting
//   expire()         amortised O(expired groups)
//   selectBundle()   O(n)   walks wallet nonce chains through an index
const { RejectError } = require("./validate");

// For a complete group: sender -> { first, next } nonce range, or null when the
// nonces of one sender are not consecutive in execution order (can never succeed).
function nonceRanges(ops) {
  const ranges = new Map();
  for (const op of ops) {
    const range = ranges.get(op.sender);
    if (!range) ranges.set(op.sender, { first: op.nonce, next: op.nonce + 1n });
    else if (range.next === op.nonce) range.next += 1n;
    else return null;
  }
  return ranges;
}

const headKey = (sender, nonce) => `${sender}:${nonce}`;

function createMempool({ maxPendingOps = 10000, ttlMs = 60000, now = Date.now } = {}) {
  const groups = new Map(); // id -> group, in creation order
  const heads = new Map(); // "sender:firstNonce" -> Set of complete groups
  const readySenders = new Map(); // sender -> number of complete groups using it
  let pendingOps = 0;

  function add(op) {
    const id = op.meta_tx_id.toString();
    let group = groups.get(id);
    if (group) {
      if (group.slots.length !== op.userOpsCount) {
        throw new RejectError("userOpsCount conflicts with pending meta-tx", 409);
      }
      const existing = group.slots[op.meta_tx_order_id];
      if (existing) {
        if (existing.signature === op.signature) return { group, duplicate: true, complete: false };
        throw new RejectError("meta_tx_order_id already taken", 409);
      }
    }
    if (pendingOps >= maxPendingOps) throw new RejectError("mempool full, retry later", 503);
    if (!group) {
      group = { id, slots: new Array(op.userOpsCount).fill(null), filled: 0, createdAt: now(), ranges: null };
      groups.set(id, group);
    }
    group.slots[op.meta_tx_order_id] = op;
    group.filled++;
    pendingOps++;

    if (group.filled < group.slots.length) return { group, duplicate: false, complete: false };

    group.ranges = nonceRanges(group.slots);
    if (!group.ranges) {
      remove(group);
      throw new RejectError("nonces must be consecutive per sender");
    }
    for (const [sender, { first }] of group.ranges) {
      const key = headKey(sender, first);
      if (!heads.has(key)) heads.set(key, new Set());
      heads.get(key).add(group);
      readySenders.set(sender, (readySenders.get(sender) || 0) + 1);
    }
    return { group, duplicate: false, complete: true };
  }

  function remove(group) {
    if (groups.get(group.id) !== group) return;
    groups.delete(group.id);
    pendingOps -= group.filled;
    if (!group.ranges) return;
    for (const [sender, { first }] of group.ranges) {
      const key = headKey(sender, first);
      const set = heads.get(key);
      if (!set || !set.delete(group)) continue; // not indexed (rejected on completion)
      if (set.size === 0) heads.delete(key);
      const left = readySenders.get(sender) - 1;
      if (left > 0) readySenders.set(sender, left);
      else readySenders.delete(sender);
    }
  }

  function expire() {
    const cutoff = now() - ttlMs;
    const expired = [];
    for (const group of groups.values()) {
      if (group.createdAt > cutoff) break;
      expired.push(group);
    }
    expired.forEach(remove);
    return expired;
  }

  // Complete groups that can never execute because a nonce is already used.
  function dropStale(chainNonces) {
    const stale = [];
    for (const group of groups.values()) {
      if (!group.ranges) continue;
      for (const [sender, { first }] of group.ranges) {
        if (chainNonces.has(sender) && first < chainNonces.get(sender)) {
          stale.push(group);
          break;
        }
      }
    }
    stale.forEach(remove);
    return stale;
  }

  // Picks complete groups in an order in which every wallet nonce lines up.
  // chainNonces: Map sender -> bigint. Does not remove anything.
  function selectBundle(chainNonces, maxOps = 100) {
    const expected = new Map(chainNonces);
    const selected = [];
    const work = [...expected.keys()];
    let size = 0;

    for (let i = 0; i < work.length && size < maxOps; i++) {
      const candidates = heads.get(headKey(work[i], expected.get(work[i])));
      if (!candidates) continue;
      for (const group of candidates) {
        // An oversized group is still allowed to travel alone.
        if (size > 0 && size + group.slots.length > maxOps) continue;
        let fits = true;
        for (const [sender, { first }] of group.ranges) {
          if (expected.get(sender) !== first) {
            fits = false;
            break;
          }
        }
        if (!fits) continue;
        selected.push(group);
        size += group.slots.length;
        for (const [sender, { next }] of group.ranges) {
          expected.set(sender, next);
          work.push(sender);
        }
        break;
      }
    }
    return selected;
  }

  return {
    add,
    remove,
    expire,
    dropStale,
    selectBundle,
    readySenders: () => [...readySenders.keys()],
    get pendingOps() {
      return pendingOps;
    },
    get pendingGroups() {
      return groups.size;
    },
  };
}

module.exports = { createMempool, nonceRanges };
