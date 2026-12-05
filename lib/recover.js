// Fast signer recovery for the bundler's hot path. libsecp256k1 (native) is
// roughly an order of magnitude faster than the pure-JS curve inside ethers.
const { ethers } = require("ethers");
const secp256k1 = require("secp256k1");

// Equivalent to ethers.verifyMessage(); throws on malformed or non-canonical signatures.
function recoverMessageSigner(message, signature) {
  const sig = ethers.Signature.from(signature);
  const compact = ethers.getBytes(ethers.concat([sig.r, sig.s]));
  const digest = ethers.getBytes(ethers.hashMessage(message));
  const publicKey = secp256k1.ecdsaRecover(compact, sig.yParity, digest, false);
  return ethers.getAddress("0x" + ethers.keccak256(publicKey.subarray(1)).slice(-40));
}

module.exports = { recoverMessageSigner };
