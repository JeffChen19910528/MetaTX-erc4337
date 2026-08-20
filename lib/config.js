require("dotenv").config();
const fs = require("fs");

const RPC_URL = process.env.RPC_URL || "http://localhost:8545";
const BUNDLER_URL = process.env.BUNDLER_URL || "http://localhost:3000/";
const BUNDLER_PORT = Number(process.env.BUNDLER_PORT || 3000);
// Demo-only key used by the bundler to relay handleOps() transactions.
const BUNDLER_PRIVATE_KEY =
  process.env.BUNDLER_PRIVATE_KEY ||
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

const DEPLOY_FILE = process.env.DEPLOY_FILE || "deploy.json";
const REVERT_LOG_FILE = process.env.REVERT_LOG_FILE || "./revert-errors.log";
const TPS_LOG_FILE = process.env.TPS_LOG_FILE || "./tps-log.json";
const TPS_XLSX_FILE = process.env.TPS_XLSX_FILE || "./tps-log.xlsx";

function loadDeployInfo(deployFile = DEPLOY_FILE) {
  return JSON.parse(fs.readFileSync(deployFile));
}

module.exports = {
  RPC_URL,
  BUNDLER_URL,
  BUNDLER_PORT,
  BUNDLER_PRIVATE_KEY,
  DEPLOY_FILE,
  REVERT_LOG_FILE,
  TPS_LOG_FILE,
  TPS_XLSX_FILE,
  loadDeployInfo,
};
