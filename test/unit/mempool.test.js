const { expect } = require("chai");
const { createMempool } = require("../../lib/mempool");

const A = "0x0A0A0a0a0a0a0a0A0a0a0A0a0A0A0A0a0a0a0a0a";
const B = "0x0B0b0b0b0B0B0B0B0b0b0b0b0B0B0B0B0B0b0B0b";

function op(id, order, count, sender, nonce) {
  return {
    meta_tx_id: BigInt(id),
    meta_tx_order_id: order,
    userOpsCount: count,
    sender,
    nonce: BigInt(nonce),
    signature: `${id}-${order}-${sender}-${nonce}`,
  };
}

const ids = (groups) => groups.map((g) => g.id);
const nonces = (a, b = 0) => new Map([[A, BigInt(a)], [B, BigInt(b)]]);

describe("lib/mempool", () => {
  it("holds a meta-tx back until every op has arrived, in any order", () => {
    const pool = createMempool();
    expect(pool.add(op(1, 1, 2, A, 1)).complete).to.equal(false);
    expect(pool.selectBundle(nonces(0))).to.have.length(0);
    const result = pool.add(op(1, 0, 2, A, 0));
    expect(result.complete).to.equal(true);
    expect(result.group.slots.map((o) => o.meta_tx_order_id)).to.deep.equal([0, 1]);
    expect(ids(pool.selectBundle(nonces(0)))).to.deep.equal(["1"]);
  });

  it("orders meta-txs along each wallet's nonce chain, not by arrival", () => {
    const pool = createMempool();
    pool.add(op(3, 0, 1, A, 2));
    pool.add(op(2, 0, 2, A, 1));
    pool.add(op(2, 1, 2, B, 0));
    pool.add(op(1, 0, 1, A, 0));
    expect(ids(pool.selectBundle(nonces(0)))).to.deep.equal(["1", "2", "3"]);
  });

  it("waits on a nonce gap and respects the bundle size", () => {
    const pool = createMempool();
    pool.add(op(2, 0, 1, A, 1));
    expect(pool.selectBundle(nonces(0))).to.have.length(0);
    pool.add(op(1, 0, 1, A, 0));
    expect(ids(pool.selectBundle(nonces(0), 1))).to.deep.equal(["1"]);
  });

  it("is idempotent for a resent op and rejects conflicting ones", () => {
    const pool = createMempool();
    pool.add(op(1, 0, 2, A, 0));
    expect(pool.add(op(1, 0, 2, A, 0)).duplicate).to.equal(true);
    expect(() => pool.add(op(1, 0, 2, B, 0))).to.throw("already taken");
    expect(() => pool.add(op(1, 1, 3, A, 1))).to.throw("conflicts");
    expect(pool.pendingOps).to.equal(1);
  });

  it("rejects a meta-tx whose per-wallet nonces are not consecutive", () => {
    const pool = createMempool();
    pool.add(op(1, 0, 2, A, 1));
    expect(() => pool.add(op(1, 1, 2, A, 0))).to.throw("consecutive");
    expect(pool.pendingOps).to.equal(0);
    expect(pool.readySenders()).to.have.length(0);
  });

  it("is bounded in size", () => {
    const pool = createMempool({ maxPendingOps: 1 });
    pool.add(op(1, 0, 2, A, 0));
    expect(() => pool.add(op(2, 0, 1, B, 0))).to.throw("full");
  });

  it("expires old meta-txs and drops stale ones", () => {
    let time = 0;
    const pool = createMempool({ ttlMs: 100, now: () => time });
    pool.add(op(1, 0, 2, A, 0));
    time = 50;
    pool.add(op(2, 0, 1, B, 0));
    time = 120;
    expect(ids(pool.expire())).to.deep.equal(["1"]);
    expect(ids(pool.dropStale(nonces(0, 1)))).to.deep.equal(["2"]);
    expect(pool.pendingGroups).to.equal(0);
    expect(pool.readySenders()).to.have.length(0);
  });
});
