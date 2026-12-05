// Strict schema validation for UserOperations received from the network.
const { ethers } = require("ethers");

class RejectError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const MAX_UINT256 = (1n << 256n) - 1n;
const MAX_GAS = 2_000_000n;
const MAX_CALLDATA_BYTES = 4096;
const SIGNATURE_BYTES = 65;

function uint(value, name, max = MAX_UINT256) {
  const isString = typeof value === "string" && value.length <= 78 && /^(0x[0-9a-fA-F]+|\d+)$/.test(value);
  const isNumber = Number.isSafeInteger(value) && value >= 0;
  if (!isString && !isNumber) throw new RejectError(`invalid ${name}`);
  const n = BigInt(value);
  if (n > max) throw new RejectError(`${name} out of range`);
  return n;
}

function bytes(value, name, maxBytes) {
  if (typeof value !== "string" || value.length > 2 + maxBytes * 2 || !/^0x([0-9a-fA-F]{2})*$/.test(value)) {
    throw new RejectError(`invalid ${name}`);
  }
  return value.toLowerCase();
}

function address(value, name) {
  if (typeof value !== "string" || !ethers.isAddress(value)) throw new RejectError(`invalid ${name}`);
  return ethers.getAddress(value);
}

// Returns a fresh object containing only known fields, with canonical types.
function parseUserOp(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new RejectError("userOp must be an object");
  }
  const op = {
    sender: address(raw.sender, "sender"),
    nonce: uint(raw.nonce, "nonce"),
    initCode: bytes(raw.initCode, "initCode", 0),
    callData: bytes(raw.callData, "callData", MAX_CALLDATA_BYTES),
    callGasLimit: uint(raw.callGasLimit, "callGasLimit", MAX_GAS),
    verificationGasLimit: uint(raw.verificationGasLimit, "verificationGasLimit", MAX_GAS),
    preVerificationGas: uint(raw.preVerificationGas, "preVerificationGas"),
    maxFeePerGas: uint(raw.maxFeePerGas, "maxFeePerGas"),
    maxPriorityFeePerGas: uint(raw.maxPriorityFeePerGas, "maxPriorityFeePerGas"),
    paymasterAndData: bytes(raw.paymasterAndData, "paymasterAndData", 0),
    signature: bytes(raw.signature, "signature", SIGNATURE_BYTES),
    meta_tx_id: uint(raw.meta_tx_id, "meta_tx_id"),
    meta_tx_order_id: Number(uint(raw.meta_tx_order_id, "meta_tx_order_id", 254n)),
    userOpsCount: Number(uint(raw.userOpsCount, "userOpsCount", 255n)),
  };
  if (op.userOpsCount === 0 || op.meta_tx_order_id >= op.userOpsCount) {
    throw new RejectError("meta_tx_order_id must be below userOpsCount");
  }
  if (op.signature.length !== 2 + SIGNATURE_BYTES * 2) throw new RejectError("invalid signature");
  return op;
}

module.exports = { parseUserOp, RejectError };
