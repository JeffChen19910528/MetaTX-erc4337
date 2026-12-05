const { expect } = require("chai");
const { ethers } = require("ethers");
const { recoverMessageSigner } = require("../../lib/recover");

describe("lib/recover", () => {
  it("matches ethers.verifyMessage for many random signers", async () => {
    for (let i = 0; i < 25; i++) {
      const wallet = ethers.Wallet.createRandom();
      const message = ethers.randomBytes(32);
      const signature = await wallet.signMessage(message);
      expect(recoverMessageSigner(message, signature)).to.equal(wallet.address);
    }
  });

  it("throws on a high-s (malleable) signature, as the contract would reject it", async () => {
    const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    const wallet = ethers.Wallet.createRandom();
    const message = ethers.randomBytes(32);
    const sig = ethers.Signature.from(await wallet.signMessage(message));
    const flipped = ethers.concat([sig.r, ethers.toBeHex(N - BigInt(sig.s), 32), sig.v === 27 ? "0x1c" : "0x1b"]);
    expect(() => recoverMessageSigner(message, flipped)).to.throw();
  });
});
