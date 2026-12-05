// Spins up an isolated Hardhat node + deployed contracts + bundler process.
// Shared by stress/loadtest.js and security/pentest.js.
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { ethers } = require("ethers");

const ROOT = path.resolve(__dirname, "..");
// Hardhat's well-known test accounts #0 (deployer) and #1 (bundler). Local chain only.
const DEPLOYER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function artifact(name) {
  return require(path.join(ROOT, "artifacts", "contracts", `${name}.sol`, `${name}.json`));
}

async function waitFor(fn, timeoutMs, label) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      if (await fn()) return;
    } catch {}
    await sleep(200);
  }
  throw new Error(`timeout waiting for ${label}`);
}

function post(url, body, { agent, raw, headers } = {}) {
  return new Promise((resolve) => {
    const data = raw !== undefined ? raw : JSON.stringify(body);
    const req = http.request(
      url,
      {
        method: "POST",
        agent,
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data), ...headers },
      },
      (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, text }));
      }
    );
    req.setTimeout(15000, () => req.destroy(new Error("timeout")));
    req.on("error", (e) => resolve({ status: 0, text: e.message }));
    req.end(data);
  });
}

async function startEnv({ walletCount = 2, rpcPort = 8599, bundlerPort = 3999, blockTimeMs = 0, bundlerEnv = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "metatx-env-"));
  const children = [];
  const bundlerLog = path.join(dir, "bundler.log");

  function run(args, env, logFile) {
    const out = fs.openSync(logFile, "a");
    const child = spawn(process.execPath, args, {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio: ["ignore", out, out],
    });
    children.push(child);
    return child;
  }

  const stop = async () => {
    for (const c of children.reverse()) c.kill();
    await sleep(300);
  };

  try {
    const rpcUrl = `http://127.0.0.1:${rpcPort}`;
    const hardhatCli = require.resolve("hardhat/internal/cli/bootstrap", { paths: [ROOT] });
    run([hardhatCli, "node", "--port", String(rpcPort)], {}, path.join(dir, "node.log"));

    const provider = new ethers.JsonRpcProvider(rpcUrl, 31337, { staticNetwork: true, cacheTimeout: -1 });
    provider.pollingInterval = 100;
    await waitFor(async () => (await post(rpcUrl, { jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] })).status === 200, 90000, "hardhat node");

    const deployer = new ethers.NonceManager(new ethers.Wallet(DEPLOYER_KEY, provider));
    async function deploy(name, ...args) {
      const a = artifact(name);
      const c = await new ethers.ContractFactory(a.abi, a.bytecode, deployer).deploy(...args);
      await c.waitForDeployment();
      return c;
    }

    const entryPoint = await deploy("EntryPoint");
    const counter = await deploy("Counter");
    const entryPointAddress = await entryPoint.getAddress();
    const counterAddress = await counter.getAddress();

    const wallets = [];
    for (let i = 0; i < walletCount; i++) {
      const owner = ethers.Wallet.createRandom();
      const w = await deploy("SimpleWallet", owner.address, entryPointAddress);
      wallets.push({
        name: `W${i}`,
        owner,
        address: owner.address,
        walletAddress: await w.getAddress(),
      });
    }

    const deployFile = path.join(dir, "deploy.json");
    fs.writeFileSync(
      deployFile,
      JSON.stringify({
        entryPoint: entryPointAddress,
        counter: counterAddress,
        wallets: wallets.map(({ owner, ...w }) => w),
      })
    );

    if (blockTimeMs) {
      await provider.send("evm_setAutomine", [false]);
      await provider.send("evm_setIntervalMining", [blockTimeMs]);
    }

    const bundlerUrl = `http://127.0.0.1:${bundlerPort}/`;
    const bundler = run(
      ["bundler.js"],
      {
        RPC_URL: rpcUrl,
        BUNDLER_PORT: String(bundlerPort),
        DEPLOY_FILE: deployFile,
        REVERT_LOG_FILE: path.join(dir, "revert.log"),
        ...bundlerEnv,
      },
      bundlerLog
    );
    await waitFor(async () => (await post(bundlerUrl, {})).status !== 0, 60000, "bundler");

    return {
      dir, provider, rpcUrl, bundlerUrl, bundlerPort, bundler, bundlerLog, deployer,
      entryPoint, counter, entryPointAddress, counterAddress, wallets, deploy, stop,
    };
  } catch (err) {
    await stop();
    throw err;
  }
}

module.exports = { startEnv, post, sleep, waitFor, ROOT };
