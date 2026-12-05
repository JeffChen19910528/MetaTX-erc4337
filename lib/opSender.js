// Batch UserOperation construction + submission, shared by sendUserOp.js and sendUserOp-tps.js.
const { ethers } = require("ethers");
const axios = require("axios");
const { walletNonceABI } = require("./abi");
const { buildWalletCallData, signUserOp } = require("./userOp");
const config = require("./config");

// Owner keys come from the environment (PRIVATE_KEY_<name>), never from deploy.json.
function createWalletMap(wallets, provider, env = process.env) {
  const map = {};
  for (const w of wallets) {
    const key = env[`PRIVATE_KEY_${w.name}`];
    if (!key) throw new Error(`PRIVATE_KEY_${w.name} is not set (see .env.example)`);
    const signer = new ethers.Wallet(key, provider);
    if (signer.address.toLowerCase() !== w.address.toLowerCase()) {
      throw new Error(`PRIVATE_KEY_${w.name} does not match the deployed owner of wallet ${w.name}`);
    }
    map[w.name] = {
      signer,
      address: w.address,
      walletAddress: w.walletAddress,
      contract: new ethers.Contract(w.walletAddress, walletNonceABI, signer),
    };
  }
  return map;
}

async function fetchNonces(walletMap, nonceMap = {}) {
  await Promise.all(
    Object.keys(walletMap).map(async (name) => {
      nonceMap[name] = Number(await walletMap[name].contract.nonce());
    })
  );
  return nonceMap;
}

// refreshNonces: true re-reads every wallet's nonce from chain before building
// the batch; false trusts the caller-supplied nonceMap and increments it in memory.
async function sendBatch({
  walletMap,
  nonceMap,
  actions,
  metaTxId,
  counterAddress,
  entryPointAddress,
  chainId,
  bundlerUrl = config.BUNDLER_URL,
  apiKey = config.BUNDLER_API_KEY,
  refreshNonces = false,
  onBeforeSend,
}) {
  if (refreshNonces) {
    await fetchNonces(walletMap, nonceMap);
  }

  const walletCallData = buildWalletCallData(counterAddress);
  const domain = { chainId, entryPoint: entryPointAddress };

  // Sign everything first so a signing error never leaves half a meta-tx behind.
  const userOps = [];
  for (let i = 0; i < actions.length; i++) {
    const { wallet: walletName, action, fee } = actions[i];
    const { signer, walletAddress } = walletMap[walletName];

    const userOp = {
      sender: walletAddress,
      nonce: ethers.toBeHex(nonceMap[walletName]++),
      initCode: "0x",
      callData: walletCallData[action],
      callGasLimit: "0x100000",
      verificationGasLimit: "0x100000",
      preVerificationGas: "0x100000",
      maxFeePerGas: ethers.toBeHex(fee),
      maxPriorityFeePerGas: ethers.toBeHex(fee),
      paymasterAndData: "0x",
      signature: "0x",
      meta_tx_id: metaTxId,
      meta_tx_order_id: i,
      userOpsCount: actions.length,
    };

    userOp.signature = await signUserOp(userOp, signer, domain);
    userOps.push(userOp);
  }

  for (let i = 0; i < userOps.length; i++) {
    const { wallet: walletName, action, fee } = actions[i];
    if (onBeforeSend) onBeforeSend({ index: i, walletName, action, fee });

    await axios.post(
      bundlerUrl,
      { jsonrpc: "2.0", id: i + 1, method: "eth_sendUserOperation", params: [userOps[i], entryPointAddress] },
      { timeout: 10000, headers: apiKey ? { "x-api-key": apiKey } : {} }
    );
  }
}

module.exports = { createWalletMap, fetchNonces, sendBatch };
