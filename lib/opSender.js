// Batch UserOperation construction + submission, shared by sendUserOp.js and sendUserOp-tps.js.
const { ethers } = require("ethers");
const axios = require("axios");
const { walletNonceABI } = require("./abi");
const { buildWalletCallData, signUserOp } = require("./userOp");
const config = require("./config");

function createWalletMap(wallets, provider) {
  const map = {};
  for (const w of wallets) {
    const signer = new ethers.Wallet(w.privateKey, provider);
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
  for (const name of Object.keys(walletMap)) {
    nonceMap[name] = Number(await walletMap[name].contract.nonce());
  }
  return nonceMap;
}

// refreshNonces: true re-reads every wallet's nonce from chain before building
// the batch (used by the long-running TPS sender, which re-syncs each run);
// false trusts the caller-supplied nonceMap and just increments it in memory.
async function sendBatch({
  walletMap,
  nonceMap,
  actions,
  metaTxId,
  counterAddress,
  entryPointAddress,
  bundlerUrl = config.BUNDLER_URL,
  refreshNonces = false,
  onBeforeSend,
}) {
  if (refreshNonces) {
    await fetchNonces(walletMap, nonceMap);
  }

  const walletCallData = buildWalletCallData(counterAddress);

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

    userOp.signature = await signUserOp(userOp, signer);

    if (onBeforeSend) onBeforeSend({ index: i, walletName, action, fee });

    await axios.post(bundlerUrl, {
      jsonrpc: "2.0",
      id: i + 1,
      method: "eth_sendUserOperation",
      params: [userOp, entryPointAddress],
    });
  }
}

module.exports = { createWalletMap, fetchNonces, sendBatch };
