const { ethers } = require("ethers");
const config = require("./lib/config");

async function main() {
  const provider = new ethers.JsonRpcProvider(config.RPC_URL);
  const signer = await provider.getSigner(0); // ✅ 使用 Hardhat node 的第 0 個帳戶作為出資者

  const deployInfo = config.loadDeployInfo();
  const wallets = deployInfo.wallets;

  if (!wallets || wallets.length === 0) {
    console.error("❌ deploy.json 中未找到任何 wallets");
    return;
  }

  for (const w of wallets) {
    console.log(`💰 正在轉帳到 SimpleWallet (${w.name}) 地址: ${w.walletAddress}`);

    const tx = await signer.sendTransaction({
      to: w.walletAddress,
      value: ethers.parseEther("1.0"), // 轉帳 1 ETH
    });

    console.log(`✅ 已轉帳給 ${w.name}；txHash: ${tx.hash}`);
  }

  console.log("\n🎉 所有 SimpleWallet 已轉帳完成");
}

main().catch(console.error);
