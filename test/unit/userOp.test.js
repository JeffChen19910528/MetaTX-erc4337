const { expect } = require("chai");
const { ethers } = require("ethers");
const { buildWalletCallData, computeUserOpHash, signUserOp } = require("../../lib/userOp");

describe("lib/userOp", () => {
  const counterAddress = "0xC1C1c1c1C1C1C1c1c1C1C1C1c1C1C1C1c1C1c1c1";

  const domain = { chainId: 31337n, entryPoint: "0xe1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1" };

  describe("buildWalletCallData", () => {
    it("encodes distinct calldata for increase and decrease", () => {
      const { increase, decrease } = buildWalletCallData(counterAddress);
      expect(increase).to.be.a("string").and.not.equal(decrease);
    });

    it("is deterministic for the same counter address", () => {
      const a = buildWalletCallData(counterAddress);
      const b = buildWalletCallData(counterAddress);
      expect(a.increase).to.equal(b.increase);
      expect(a.decrease).to.equal(b.decrease);
    });
  });

  function baseUserOp(overrides = {}) {
    return {
      sender: "0xA1A1a1a1A1A1A1A1A1a1a1a1a1a1A1A1a1A1a1a1",
      nonce: "0x0",
      initCode: "0x",
      callData: "0x1234",
      callGasLimit: "0x100000",
      verificationGasLimit: "0x100000",
      preVerificationGas: "0x100000",
      maxFeePerGas: "0x0",
      maxPriorityFeePerGas: "0x0",
      paymasterAndData: "0x",
      meta_tx_id: 1,
      meta_tx_order_id: 0,
      userOpsCount: 1,
      ...overrides,
    };
  }

  describe("computeUserOpHash", () => {
    it("is deterministic for identical input", () => {
      const op = baseUserOp();
      expect(computeUserOpHash(op, domain)).to.equal(computeUserOpHash(op, domain));
    });

    it("changes when any field changes", () => {
      const h1 = computeUserOpHash(baseUserOp(), domain);
      const h2 = computeUserOpHash(baseUserOp({ nonce: "0x1" }), domain);
      const h3 = computeUserOpHash(baseUserOp({ meta_tx_order_id: 1 }), domain);
      expect(h1).to.not.equal(h2);
      expect(h1).to.not.equal(h3);
    });

    it("ignores the signature field (hash is over the unsigned op)", () => {
      const h1 = computeUserOpHash(baseUserOp({ signature: "0x" }), domain);
      const h2 = computeUserOpHash(baseUserOp({ signature: "0xdead" }), domain);
      expect(h1).to.equal(h2);
    });
  });

  describe("hash domain", () => {
    it("is bound to chainId and EntryPoint", () => {
      const h = computeUserOpHash(baseUserOp(), domain);
      expect(computeUserOpHash(baseUserOp(), { ...domain, chainId: 1n })).to.not.equal(h);
      expect(computeUserOpHash(baseUserOp(), { ...domain, entryPoint: counterAddress })).to.not.equal(h);
    });

    it("refuses to hash without a domain", () => {
      expect(() => computeUserOpHash(baseUserOp())).to.throw("chainId");
    });
  });

  describe("signUserOp", () => {
    it("produces a signature recoverable to the signer's address", async () => {
      const wallet = ethers.Wallet.createRandom();
      const op = baseUserOp();
      const signature = await signUserOp(op, wallet, domain);

      const hash = computeUserOpHash(op, domain);
      const recovered = ethers.verifyMessage(ethers.getBytes(hash), signature);
      expect(recovered).to.equal(wallet.address);
    });
  });
});
