// End-to-end load test: pre-signs meta-transactions, fires them at the bundler,
// then measures how many UserOperations actually land on chain.
//
//   npx hardhat compile && node stress/loadtest.js
//
// Env: PAIRS, METATX_PER_PAIR, OPS_PER_METATX, BLOCK_TIME_MS (0 = automine),
//      CONCURRENCY, IDLE_TIMEOUT_MS
const http = require("http");
const { startEnv, post, sleep } = require("./harness");
const { buildWalletCallData, signUserOp } = require("../lib/userOp");

const PAIRS = Number(process.env.PAIRS || 10);
const PER_PAIR = Number(process.env.METATX_PER_PAIR || 20);
const OPS = Number(process.env.OPS_PER_METATX || 4);
const BLOCK_TIME_MS = Number(process.env.BLOCK_TIME_MS || 0);
const CONCURRENCY = Number(process.env.CONCURRENCY || 50);
const IDLE_TIMEOUT_MS = Number(process.env.IDLE_TIMEOUT_MS || 15000);

const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.floor((p / 100) * arr.length))] || 0;

async function main() {
  const env = await startEnv({ walletCount: PAIRS * 2, blockTimeMs: BLOCK_TIME_MS });
  try {
    const callData = buildWalletCallData(env.counterAddress);
    const nonces = new Map();
    const queues = []; // one per wallet pair; order inside a queue matters (nonces)
    let metaTxId = 1;

    for (let p = 0; p < PAIRS; p++) {
      const queue = [];
      for (let m = 0; m < PER_PAIR; m++, metaTxId++) {
        for (let i = 0; i < OPS; i++) {
          const w = env.wallets[p * 2 + (i % 2)];
          const nonce = nonces.get(w.name) || 0;
          nonces.set(w.name, nonce + 1);
          const op = {
            sender: w.walletAddress, nonce, initCode: "0x", callData: callData.increase,
            callGasLimit: 200000, verificationGasLimit: 200000, preVerificationGas: 50000,
            maxFeePerGas: 1, maxPriorityFeePerGas: 1, paymasterAndData: "0x", signature: "0x",
            meta_tx_id: metaTxId, meta_tx_order_id: i, userOpsCount: OPS,
          };
          op.signature = await signUserOp(op, w.owner, { chainId: 31337n, entryPoint: env.entryPointAddress });
          queue.push(op);
        }
      }
      queues.push(queue);
    }
    const total = PAIRS * PER_PAIR * OPS;

    const agent = new http.Agent({ keepAlive: true, maxSockets: CONCURRENCY });
    const latencies = [];
    const statuses = {};
    const start = Date.now();
    await Promise.all(
      queues.map(async (queue) => {
        for (const op of queue) {
          const t = process.hrtime.bigint();
          const r = await post(env.bundlerUrl, { jsonrpc: "2.0", id: 1, method: "eth_sendUserOperation", params: [op, env.entryPointAddress] }, { agent });
          latencies.push(Number(process.hrtime.bigint() - t) / 1e6);
          statuses[r.status] = (statuses[r.status] || 0) + 1;
        }
      })
    );
    const intakeMs = Date.now() - start;

    let executed = 0;
    let lastChange = Date.now();
    while (executed < total && Date.now() - lastChange < IDLE_TIMEOUT_MS) {
      const n = Number(await env.counter.number()) / 10;
      if (n !== executed) {
        executed = n;
        lastChange = Date.now();
      }
      await sleep(100);
    }
    const seconds = (lastChange - start) / 1000;
    latencies.sort((a, b) => a - b);
    const blocks = await env.provider.getBlockNumber();

    console.log(JSON.stringify({
      scenario: { pairs: PAIRS, metaTxs: PAIRS * PER_PAIR, opsPerMetaTx: OPS, totalOps: total, blockTimeMs: BLOCK_TIME_MS },
      intake: {
        seconds: +(intakeMs / 1000).toFixed(2),
        reqPerSec: Math.round(total / (intakeMs / 1000)),
        p50ms: +pct(latencies, 50).toFixed(1),
        p95ms: +pct(latencies, 95).toFixed(1),
        p99ms: +pct(latencies, 99).toFixed(1),
        statuses,
      },
      onChain: {
        executedOps: executed,
        lostOps: total - executed,
        successRate: `${((executed / total) * 100).toFixed(1)}%`,
        seconds: +seconds.toFixed(2),
        tps: +(executed / seconds).toFixed(1),
        blocks,
      },
    }, null, 2));
    agent.destroy();
  } finally {
    await env.stop();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
