const { expect } = require("chai");
const http = require("http");
const { ethers } = require("ethers");
const { sendBatch } = require("../../lib/opSender");

function startCapturingServer() {
  const received = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received.push(JSON.parse(body));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ result: "UserOperation queued" }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, received, url: `http://127.0.0.1:${port}/` });
    });
  });
}

describe("lib/opSender.sendBatch", () => {
  const counterAddress = "0xC1C1c1c1C1C1C1c1c1C1C1C1c1C1C1C1c1C1c1c1";
  const entryPointAddress = "0xe1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1";

  let server, received, url;

  beforeEach(async () => {
    ({ server, received, url } = await startCapturingServer());
  });

  afterEach(() => {
    server.close();
  });

  function makeWalletMap(names) {
    const map = {};
    for (const name of names) {
      map[name] = {
        signer: ethers.Wallet.createRandom(),
        walletAddress: name === "A" ? "0x0A0A0a0a0a0a0a0A0a0a0A0a0A0A0A0a0a0a0a0a" : "0x0B0b0b0b0B0B0B0B0b0b0b0b0B0B0B0B0B0b0B0b",
      };
    }
    return map;
  }

  it("increments nonces locally and posts ops in order when refreshNonces is false", async () => {
    const walletMap = makeWalletMap(["A"]);
    const nonceMap = { A: 5 };
    const actions = [
      { wallet: "A", action: "increase", fee: 1 },
      { wallet: "A", action: "increase", fee: 1 },
    ];

    await sendBatch({
      walletMap,
      nonceMap,
      actions,
      metaTxId: 1,
      counterAddress,
      entryPointAddress,
      chainId: 31337n,
      bundlerUrl: url,
    });

    expect(nonceMap.A).to.equal(7);
    expect(received).to.have.length(2);
    expect(Number(received[0].params[0].nonce)).to.equal(5);
    expect(Number(received[1].params[0].nonce)).to.equal(6);
    expect(received[0].params[1]).to.equal(entryPointAddress);
  });

  it("re-fetches nonces from chain first when refreshNonces is true", async () => {
    const walletMap = makeWalletMap(["A"]);
    walletMap.A.contract = { nonce: async () => 42 };
    const nonceMap = {};
    const actions = [{ wallet: "A", action: "decrease", fee: 1 }];

    await sendBatch({
      walletMap,
      nonceMap,
      actions,
      metaTxId: 2,
      counterAddress,
      entryPointAddress,
      chainId: 31337n,
      bundlerUrl: url,
      refreshNonces: true,
    });

    expect(Number(received[0].params[0].nonce)).to.equal(42);
    expect(nonceMap.A).to.equal(43);
  });

  it("invokes onBeforeSend with the action details before posting", async () => {
    const walletMap = makeWalletMap(["A"]);
    const seen = [];

    await sendBatch({
      walletMap,
      nonceMap: { A: 0 },
      actions: [{ wallet: "A", action: "increase", fee: 9 }],
      metaTxId: 3,
      counterAddress,
      entryPointAddress,
      chainId: 31337n,
      bundlerUrl: url,
      onBeforeSend: (info) => seen.push(info),
    });

    expect(seen).to.deep.equal([{ index: 0, walletName: "A", action: "increase", fee: 9 }]);
  });
});
