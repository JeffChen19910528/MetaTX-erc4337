const { expect } = require("chai");
const { ethers } = require("hardhat");
const { buildWalletCallData, signUserOp } = require("../lib/userOp");

describe("EntryPoint meta-transaction flow", () => {
  let entryPoint, counter, walletA, walletB, ownerA, ownerB, relayer;
  let walletCallData;

  beforeEach(async () => {
    [relayer, ownerA, ownerB] = await ethers.getSigners();

    const EntryPoint = await ethers.getContractFactory("EntryPoint");
    entryPoint = await EntryPoint.deploy();

    const Counter = await ethers.getContractFactory("Counter");
    counter = await Counter.deploy();

    const SimpleWallet = await ethers.getContractFactory("SimpleWallet");
    walletA = await SimpleWallet.deploy(ownerA.address, await entryPoint.getAddress());
    walletB = await SimpleWallet.deploy(ownerB.address, await entryPoint.getAddress());

    walletCallData = buildWalletCallData(await counter.getAddress());
  });

  async function domain() {
    const { chainId } = await ethers.provider.getNetwork();
    return { chainId, entryPoint: await entryPoint.getAddress() };
  }

  async function buildOp({ wallet, owner, action, nonce, metaTxId, orderId, opsCount }) {
    const userOp = {
      sender: await wallet.getAddress(),
      nonce,
      initCode: "0x",
      callData: walletCallData[action],
      callGasLimit: 300000,
      verificationGasLimit: 300000,
      preVerificationGas: 300000,
      maxFeePerGas: 0,
      maxPriorityFeePerGas: 0,
      paymasterAndData: "0x",
      signature: "0x",
      meta_tx_id: metaTxId,
      meta_tx_order_id: orderId,
      userOpsCount: opsCount,
    };
    userOp.signature = await signUserOp(userOp, owner, await domain());
    return userOp;
  }

  it("executes a single UserOperation and increases the Counter", async () => {
    const op = await buildOp({
      wallet: walletA,
      owner: ownerA,
      action: "increase",
      nonce: 0,
      metaTxId: 1,
      orderId: 0,
      opsCount: 1,
    });

    await expect(entryPoint.handleOps([op], relayer.address))
      .to.emit(entryPoint, "UserOpHandled")
      .withArgs(await walletA.getAddress(), true, "")
      .and.to.emit(entryPoint, "MetaTransactionHandled")
      .withArgs(1, true);

    expect(await counter.number()).to.equal(10);
    expect(await walletA.nonce()).to.equal(1);
  });

  it("executes ops in meta_tx_order_id order regardless of submitted array order", async () => {
    const metaTxId = 2;
    const opIncrease = await buildOp({
      wallet: walletA,
      owner: ownerA,
      action: "increase",
      nonce: 0,
      metaTxId,
      orderId: 0,
      opsCount: 2,
    });
    const opDecrease = await buildOp({
      wallet: walletA,
      owner: ownerA,
      action: "decrease",
      nonce: 1,
      metaTxId,
      orderId: 1,
      opsCount: 2,
    });

    // Submitted out of order: decrease (order 1) placed before increase (order 0).
    // If the contract didn't re-sort by meta_tx_order_id, decrease would run
    // first against Counter=0 and revert with "Underflow!".
    await entryPoint.handleOps([opDecrease, opIncrease], relayer.address);

    expect(await counter.number()).to.equal(5); // (0 + 10) - 5
  });

  it("reverts the whole batch atomically when one op has an invalid nonce", async () => {
    const metaTxId = 3;
    const opOk = await buildOp({
      wallet: walletA,
      owner: ownerA,
      action: "increase",
      nonce: 0,
      metaTxId,
      orderId: 0,
      opsCount: 2,
    });
    const opBadNonce = await buildOp({
      wallet: walletA,
      owner: ownerA,
      action: "increase",
      nonce: 5, // wrong: wallet nonce is still 0 at this point
      metaTxId,
      orderId: 1,
      opsCount: 2,
    });

    await expect(entryPoint.handleOps([opOk, opBadNonce], relayer.address)).to.be.reverted;

    // Atomic: the first op's effects must be rolled back too.
    expect(await counter.number()).to.equal(0);
    expect(await walletA.nonce()).to.equal(0);
  });

  it("rejects a batch mixing different meta_tx_id values", async () => {
    const op1 = await buildOp({
      wallet: walletA,
      owner: ownerA,
      action: "increase",
      nonce: 0,
      metaTxId: 10,
      orderId: 0,
      opsCount: 2,
    });
    const op2 = await buildOp({
      wallet: walletB,
      owner: ownerB,
      action: "increase",
      nonce: 0,
      metaTxId: 11,
      orderId: 1,
      opsCount: 2,
    });

    await expect(entryPoint.handleOps([op1, op2], relayer.address)).to.be.revertedWith(
      "Mixed meta_tx_id not allowed"
    );
  });

  it("rejects an op with an invalid signature", async () => {
    const op = await buildOp({
      wallet: walletA,
      owner: ownerA,
      action: "increase",
      nonce: 0,
      metaTxId: 4,
      orderId: 0,
      opsCount: 1,
    });
    // Sign with the wrong owner.
    op.signature = await ownerB.signMessage(ethers.getBytes(ethers.keccak256("0x1234")));

    await expect(entryPoint.handleOps([op], relayer.address)).to.be.reverted;
    expect(await counter.number()).to.equal(0);
  });

  it("interleaves two wallets' meta-transactions independently (A/B nonces don't interfere)", async () => {
    const opA = await buildOp({
      wallet: walletA,
      owner: ownerA,
      action: "increase",
      nonce: 0,
      metaTxId: 20,
      orderId: 0,
      opsCount: 1,
    });
    const opB = await buildOp({
      wallet: walletB,
      owner: ownerB,
      action: "increase",
      nonce: 0,
      metaTxId: 21,
      orderId: 0,
      opsCount: 1,
    });

    await entryPoint.handleOps([opA], relayer.address);
    await entryPoint.handleOps([opB], relayer.address);

    expect(await counter.number()).to.equal(20);
    expect(await walletA.nonce()).to.equal(1);
    expect(await walletB.nonce()).to.equal(1);
  });
});
