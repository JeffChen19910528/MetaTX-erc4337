// Contract-level regression tests for the security fixes.
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { buildWalletCallData, computeUserOpHash, signUserOp, walletInterface } = require("../lib/userOp");

describe("EntryPoint / SimpleWallet security", () => {
  let entryPoint, counter, walletA, walletB, ownerA, ownerB, relayer, callData, domain;

  beforeEach(async () => {
    [relayer, ownerA, ownerB] = await ethers.getSigners();
    entryPoint = await (await ethers.getContractFactory("EntryPoint")).deploy();
    counter = await (await ethers.getContractFactory("Counter")).deploy();
    const SimpleWallet = await ethers.getContractFactory("SimpleWallet");
    walletA = await SimpleWallet.deploy(ownerA.address, await entryPoint.getAddress());
    walletB = await SimpleWallet.deploy(ownerB.address, await entryPoint.getAddress());
    callData = buildWalletCallData(await counter.getAddress());
    const { chainId } = await ethers.provider.getNetwork();
    domain = { chainId, entryPoint: await entryPoint.getAddress() };
  });

  async function op({ wallet = walletA, owner = ownerA, action = "increase", data, nonce = 0, id = 1, order = 0, count = 1 }) {
    const userOp = {
      sender: await wallet.getAddress(), nonce, initCode: "0x", callData: data || callData[action],
      callGasLimit: 300000, verificationGasLimit: 300000, preVerificationGas: 0,
      maxFeePerGas: 0, maxPriorityFeePerGas: 0, paymasterAndData: "0x", signature: "0x",
      meta_tx_id: id, meta_tx_order_id: order, userOpsCount: count,
    };
    userOp.signature = await signUserOp(userOp, owner, domain);
    return userOp;
  }

  it("computes the same hash on chain and off chain", async () => {
    const o = await op({});
    expect(await entryPoint.getUserOpHash(o)).to.equal(computeUserOpHash(o, domain));
  });

  it("refuses to execute a subset of a meta-tx", async () => {
    const first = await op({ order: 0, count: 2 });
    await expect(entryPoint.handleOps([first], relayer.address)).to.be.revertedWith("Incomplete meta transaction");
  });

  it("refuses duplicate or out-of-range order ids", async () => {
    const x = await op({ order: 0, count: 2, nonce: 0 });
    const duplicate = await op({ order: 0, count: 2, nonce: 1 });
    await expect(entryPoint.handleOps([x, duplicate], relayer.address)).to.be.revertedWith("Invalid meta_tx_order_id");
    const outOfRange = await op({ order: 2, count: 2, nonce: 1 });
    await expect(entryPoint.handleOps([x, outOfRange], relayer.address)).to.be.revertedWith("Invalid meta_tx_order_id");
  });

  it("surfaces the target contract's revert reason", async () => {
    const o = await op({ action: "decrease" });
    await expect(entryPoint.handleOps([o], relayer.address)).to.be.revertedWith("Underflow!");
  });

  it("isolates a failing meta-tx inside a bundle", async () => {
    const failing = [
      await op({ id: 1, order: 0, count: 2, nonce: 0 }),
      await op({ id: 1, order: 1, count: 2, nonce: 7 }),
    ];
    const fine = [await op({ id: 2, wallet: walletB, owner: ownerB })];

    expect(await entryPoint.handleMetaTxs.staticCall([failing, fine], false)).to.deep.equal([false, true]);
    await expect(entryPoint.handleMetaTxs([failing, fine], false))
      .to.emit(entryPoint, "MetaTransactionHandled").withArgs(1, false)
      .and.to.emit(entryPoint, "MetaTransactionHandled").withArgs(2, true);

    expect(await counter.number()).to.equal(10);
    expect(await walletA.nonce()).to.equal(0);
    await expect(entryPoint.handleMetaTxs([failing], true)).to.be.revertedWith("Invalid nonce");
  });

  it("only lets the EntryPoint itself call executeMetaTx", async () => {
    await expect(entryPoint.executeMetaTx([await op({})])).to.be.revertedWith("Only self-call allowed");
  });

  it("blocks reentrancy into the EntryPoint", async () => {
    const inner = [await op({ id: 2, wallet: walletB, owner: ownerB })];
    const reenter = walletInterface.encodeFunctionData("execute", [
      await entryPoint.getAddress(),
      entryPoint.interface.encodeFunctionData("handleOps", [inner, relayer.address]),
    ]);
    const outer = await op({ data: reenter });
    await expect(entryPoint.handleOps([outer], relayer.address)).to.be.revertedWithCustomError(
      entryPoint,
      "ReentrancyGuardReentrantCall"
    );
  });

  it("lets only the owner (or a signed op) withdraw wallet funds", async () => {
    const address = await walletA.getAddress();
    await relayer.sendTransaction({ to: address, value: 1000n });
    await expect(walletA.connect(ownerB).withdraw(ownerB.address, 1000n)).to.be.revertedWith("Not authorized");
    await expect(walletA.connect(ownerA).withdraw(ownerA.address, 400n)).to.changeEtherBalance(ownerA, 400n);

    const data = walletInterface.encodeFunctionData("withdraw", [relayer.address, 600n]);
    await entryPoint.handleOps([await op({ data })], relayer.address);
    expect(await ethers.provider.getBalance(address)).to.equal(0n);
  });

  it("does not accept ETH into the EntryPoint", async () => {
    await expect(relayer.sendTransaction({ to: await entryPoint.getAddress(), value: 1n })).to.be.reverted;
  });
});
