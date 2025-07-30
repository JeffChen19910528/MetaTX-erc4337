const express = require('express');
const ethers = require('ethers');
const bodyParser = require('body-parser');
const fs = require('fs');
const ExcelJS = require('exceljs');

const deployInfo = JSON.parse(fs.readFileSync('deploy.json'));
const ENTRY_POINT_ADDRESS = deployInfo.entryPoint;
const COUNTER_ADDRESS = deployInfo.counter;

const RPC_URL = "http://localhost:8545";
const PRIVATE_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const PORT = 3000;
const LOG_FILE = "./revert-errors.log";

const TPS_LOG_FILE = "./tps-log.json";
let totalUserOpsProcessed = 0;
let lastUserOpsCount = 0;
let intervalIndex = 1;
let tpsLog = [];

const counterABI = [
    "function increase()",
    "function decrease()",
    "event NumberChanged(string action, uint256 newValue)"
];
const walletABI = ["function execute(address target, bytes data)"];
const entryPointABI = [
    `function handleOps(
        tuple(
            address sender,
            uint256 nonce,
            bytes initCode,
            bytes callData,
            uint256 callGasLimit,
            uint256 verificationGasLimit,
            uint256 preVerificationGas,
            uint256 maxFeePerGas,
            uint256 maxPriorityFeePerGas,
            bytes paymasterAndData,
            bytes signature,
            uint256 meta_tx_id,
            uint256 meta_tx_order_id,
            uint8 userOpsCount
        )[] ops,
        address beneficiary
    )`,
    "event UserOpHandled(address indexed sender, bool success, string reason)",
    "event MetaTransactionHandled(uint256 indexed meta_tx_id, bool success)"
];

const provider = new ethers.JsonRpcProvider(RPC_URL);
const wallet = new ethers.Wallet(PRIVATE_KEY, provider);

const counterInterface = new ethers.Interface(counterABI);
const walletInterface = new ethers.Interface(walletABI);
const entryPointInterface = new ethers.Interface(entryPointABI);

const app = express();
app.use(bodyParser.json());

let pendingUserOps = [];
let isHandling = false;

console.log("\uD83D\uDEE0\uFE0F Bundler 啟動中，使用 EntryPoint 地址:", ENTRY_POINT_ADDRESS);

app.post('/', async (req, res) => {
    const { method, params } = req.body;
    if (method !== 'eth_sendUserOperation') {
        return res.status(400).send({ error: 'Only eth_sendUserOperation is supported' });
    }

    const [userOp, entryPointAddr] = params;
    if (entryPointAddr.toLowerCase() !== ENTRY_POINT_ADDRESS.toLowerCase()) {
        console.error(`❌ EntryPoint mismatch！收到: ${entryPointAddr} 期待: ${ENTRY_POINT_ADDRESS}`);
        return res.status(400).send({ error: 'EntryPoint address mismatch' });
    }

    console.log("✅ 收到 UserOperation");
    pendingUserOps.push(userOp);
    res.send({ result: "UserOperation queued" });
});

setInterval(async () => {
    if (pendingUserOps.length === 0 || isHandling) return;
    isHandling = true;

    try {
        const grouped = {};
        for (const op of pendingUserOps) {
            const key = op.meta_tx_id;
            if (!grouped[key]) grouped[key] = [];
            grouped[key].push(op);
        }

        for (const [metaTxId, ops] of Object.entries(grouped)) {
            ops.sort((a, b) => parseInt(a.meta_tx_order_id) - parseInt(b.meta_tx_order_id));

            console.log(`📦 處理 meta_tx_id = ${metaTxId}, 含 ${ops.length} 筆 UserOps`);
            ops.forEach((op, idx) => {
                try {
                    const decoded = walletInterface.decodeFunctionData("execute", op.callData);
                    const target = decoded.target;
                    const innerData = decoded.data;
                    let label = "unknown";
                    if (target.toLowerCase() === COUNTER_ADDRESS.toLowerCase()) {
                        const parsed = counterInterface.parseTransaction({ data: innerData });
                        label = parsed.name;
                    }
                    console.log(`  #${idx} - nonce: ${parseInt(op.nonce)}, 呼叫: ${label}, maxFeePerGas: ${BigInt(op.maxFeePerGas)} wei`);
                } catch {
                    console.log(`  #${idx} - nonce: ${parseInt(op.nonce)}, callData 無法解譯`);
                }
                console.log(`     meta_tx_order_id: ${op.meta_tx_order_id}, userOpsCount: ${op.userOpsCount}`);
            });

            const userOpsArray = ops.map(op => [
                op.sender,
                op.nonce,
                op.initCode,
                op.callData,
                op.callGasLimit,
                op.verificationGasLimit,
                op.preVerificationGas,
                op.maxFeePerGas,
                op.maxPriorityFeePerGas,
                op.paymasterAndData,
                op.signature,
                op.meta_tx_id,
                op.meta_tx_order_id,
                op.userOpsCount
            ]);

            const calldata = entryPointInterface.encodeFunctionData("handleOps", [userOpsArray, wallet.address]);

            const tx = await wallet.sendTransaction({
                to: ENTRY_POINT_ADDRESS,
                data: calldata,
                gasLimit: 3_000_000n
            });

            console.log(`📤 送出 meta_tx_id=${metaTxId}, txHash: ${tx.hash}`);
            const receipt = await tx.wait();
            totalUserOpsProcessed += ops.length;

            console.log(`⛽ Gas Used: ${receipt.gasUsed.toString()} wei`);

            for (const log of receipt.logs) {
                try {
                    const parsed = counterInterface.parseLog(log);
                    console.log(`📊 [Counter 事件] ${parsed.args.action}: ${parsed.args.newValue.toString()}`);
                } catch {}

                try {
                    const parsed = entryPointInterface.parseLog(log);
                    if (parsed.name === "UserOpHandled") {
                        const { sender, success, reason } = parsed.args;
                        console.log(`📣 [UserOpHandled] sender=${sender}, success=${success}, reason=${reason}`);
                    } else if (parsed.name === "MetaTransactionHandled") {
                        const { meta_tx_id, success } = parsed.args;
                        console.log(`✅ [MetaTransactionHandled] meta_tx_id=${meta_tx_id}, success=${success}`);
                    }
                } catch {}
            }
        }
    } catch (err) {
        const payload = err?.error?.data || err?.data?.data || err?.data;
        const errorMessage = `❌ 批次送出失敗: ${err.message || err.reason || err}`;
        fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${errorMessage}\n`, 'utf8');

        if (payload && typeof payload === 'string' && payload.startsWith("0x08c379a0")) {
            const reasonHex = "0x" + payload.slice(138);
            try {
                const reasonStr = ethers.toUtf8String(reasonHex);
                console.error("🔍 Revert 原因:", reasonStr);
                fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] Revert: ${reasonStr}\n`, 'utf8');
            } catch (e) {
                console.error("⚠️ 解碼 revert reason 失敗");
            }
        }
    } finally {
        console.log(`🧹 清空 pendingUserOps (${pendingUserOps.length} 筆)`);
        pendingUserOps = [];
        isHandling = false;
    }
}, 3000);

// 每 2 分鐘（120,000 毫秒）
setInterval(() => {
    const currentCount = totalUserOpsProcessed;
    const opsThisInterval = currentCount - lastUserOpsCount;
    const tps = opsThisInterval / 10;

    const logEntry = {
        interval: intervalIndex++,
        timestamp: new Date().toISOString(),
        userOpsProcessed: opsThisInterval,
        tps: tps,
        totalUserOpsProcessed: currentCount
    };

    tpsLog.push(logEntry);
    fs.writeFileSync(TPS_LOG_FILE, JSON.stringify(tpsLog, null, 2));

    // ✅ ExcelJS 輸出
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("TPS Log");

    worksheet.columns = [
      { header: 'Interval', key: 'interval', width: 10 },
      { header: 'Timestamp', key: 'timestamp', width: 25 },
      { header: 'UserOps Processed', key: 'userOpsProcessed', width: 20 },
      { header: 'TPS', key: 'tps', width: 10 },
      { header: 'Total UserOps', key: 'totalUserOpsProcessed', width: 20 }
    ];

    tpsLog.forEach(entry => {
      worksheet.addRow(entry);
    });

    workbook.xlsx.writeFile('./tps-log.xlsx')
      .then(() => {
        console.log('📄 Excel 檔案已更新:tps-log.xlsx');
      })
      .catch(err => {
        console.error('⚠️ 無法寫入 Excel:', err);
      });

    console.log(`📈 [TPS LOG] Interval ${logEntry.interval}: ${logEntry.userOpsProcessed} ops, TPS = ${tps}`);
    lastUserOpsCount = currentCount;
}, 120000);

app.listen(PORT, () => {
    console.log(`🚀 Bundler server listening at http://localhost:${PORT}`);
});
