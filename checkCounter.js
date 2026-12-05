const ethers = require("ethers");
const config = require("./lib/config");
const { counterViewABI, entryPointABI } = require("./lib/abi");

async function main() {
  const provider = new ethers.JsonRpcProvider(config.RPC_URL);

  const deployInfo = config.loadDeployInfo();
  const COUNTER_ADDRESS = deployInfo.counter;
  const ENTRY_POINT_ADDRESS = deployInfo.entryPoint;

  const counter = new ethers.Contract(COUNTER_ADDRESS, counterViewABI, provider);
  const entryPoint = new ethers.Contract(ENTRY_POINT_ADDRESS, entryPointABI, provider);

  const value = await counter.number();
  console.log("📈 Counter 現在的數值是:", value.toString());

  console.log("🔍 解析 EntryPoint 中最近的 UserOpHandled 事件...");

  const latest = await provider.getBlockNumber();
  const startBlock = Math.max(0, latest - 1000);

  const logs = await entryPoint.queryFilter("UserOpHandled", startBlock, latest);

  if (logs.length === 0) {
    console.log("⚠️ 沒有找到 UserOpHandled 事件");
  } else {
    logs.sort((a, b) => a.blockNumber - b.blockNumber || a.transactionIndex - b.transactionIndex);

    // One RPC call per distinct block instead of one per event.
    const numbers = [...new Set(logs.map((l) => l.blockNumber))];
    const blocks = new Map(
      await Promise.all(numbers.map(async (n) => [n, await provider.getBlock(n)]))
    );

    for (const log of logs) {
      const { sender, success, reason } = log.args;
      const block = blocks.get(log.blockNumber);
      const ts = new Date(block.timestamp * 1000).toISOString();
      console.log(`🧾 [${ts}] block=${log.blockNumber} txIndex=${log.transactionIndex}`);
      console.log(`   ↳ sender=${sender}`);
      console.log(`   ↳ 成功=${success}`);
      console.log(`   ↳ 原因=${reason || "(空)"}`);
    }
  }
}

main().catch(console.error);
