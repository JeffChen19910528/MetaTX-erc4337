require("dotenv").config();
const fs = require("fs");

function int(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
  return n;
}

const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8545";
const BUNDLER_URL = process.env.BUNDLER_URL || "http://127.0.0.1:3000/";
const BUNDLER_HOST = process.env.BUNDLER_HOST || "127.0.0.1";
const BUNDLER_PORT = int("BUNDLER_PORT", 3000);
const BUNDLER_API_KEY = process.env.BUNDLER_API_KEY || "";
const BUNDLER_ALLOWED_HOSTS = (process.env.BUNDLER_ALLOWED_HOSTS || "")
  .split(",")
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);

const LIMITS = {
  ratePerSec: int("BUNDLER_RATE_PER_SEC", 2000),
  maxPendingOps: int("BUNDLER_MAX_PENDING_OPS", 10000),
  pendingTtlMs: int("BUNDLER_PENDING_TTL_MS", 60000),
  maxOpsPerBundle: int("BUNDLER_MAX_OPS_PER_BUNDLE", 200),
  maxBundleGas: int("BUNDLER_MAX_BUNDLE_GAS", 15000000),
  lingerMs: int("BUNDLER_LINGER_MS", 50),
  retryMs: int("BUNDLER_RETRY_MS", 1000),
  pollingMs: int("BUNDLER_POLLING_MS", 200),
};

const DEPLOY_FILE = process.env.DEPLOY_FILE || "deploy.json";
const REVERT_LOG_FILE = process.env.REVERT_LOG_FILE || "./revert-errors.log";
const TPS_LOG_FILE = process.env.TPS_LOG_FILE || "./tps-log.json";
const TPS_XLSX_FILE = process.env.TPS_XLSX_FILE || "./tps-log.xlsx";

// Hardhat's well-known account #1. Anyone can spend from it, so it is only ever
// used as a fallback on the local development chain.
const HARDHAT_DEV_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const LOCAL_CHAIN_ID = 31337n;

function resolveBundlerKey(chainId, key = process.env.BUNDLER_PRIVATE_KEY) {
  if (key) return key;
  if (BigInt(chainId) === LOCAL_CHAIN_ID) return HARDHAT_DEV_KEY;
  throw new Error(`BUNDLER_PRIVATE_KEY is required on chain ${chainId}`);
}

function loadDeployInfo(deployFile = DEPLOY_FILE) {
  return JSON.parse(fs.readFileSync(deployFile, "utf8"));
}

module.exports = {
  RPC_URL,
  BUNDLER_URL,
  BUNDLER_HOST,
  BUNDLER_PORT,
  BUNDLER_API_KEY,
  BUNDLER_ALLOWED_HOSTS,
  LIMITS,
  DEPLOY_FILE,
  REVERT_LOG_FILE,
  TPS_LOG_FILE,
  TPS_XLSX_FILE,
  resolveBundlerKey,
  loadDeployInfo,
};
