# ERC-4337 Meta-Transaction 專案

一個最小化的 ERC-4337 風格 Account Abstraction 示範專案：`EntryPoint` 合約接收一批
`UserOperation`，依 `meta_tx_id` 分組、依 `meta_tx_order_id` 排序後，透過 `SimpleWallet`
以 ACID 語意（整批成功或整批回滾）執行對 `Counter` 合約的呼叫。專案同時附上一個以
Express 實作的離線 Bundler，以及發送 / 觀測 UserOperation 的腳本。

## 專案結構

```
contracts/
  EntryPoint.sol      handleOps()：分組、排序、ACID 執行、事件
  SimpleWallet.sol     驗證簽章 + nonce，執行實際呼叫
  Counter.sol          示範用的目標合約

lib/                   所有 Node 腳本共用的核心邏輯（見下方「重構說明」）
  config.js             環境變數 / deploy.json / 路徑等設定
  abi.js                Counter / SimpleWallet / EntryPoint 的 ABI 片段
  userOp.js             建構 callData、計算 UserOpHash、簽章
  opSender.js           建立 walletMap、查詢 nonce、組 batch 送出至 Bundler
  bundlerCore.js         Bundler 核心：分組排序、送出 handleOps、解析事件、錯誤紀錄
  tpsLogger.js           TPS 週期性快照（JSON + Excel）

scripts/deploy.js       部署 EntryPoint / Counter / 兩個 SimpleWallet，寫入 deploy.json
bundler.js               Bundler（僅送出，不量測 TPS）
bundler-tps.js            Bundler + 每 2 分鐘寫入 TPS 快照（tps-log.json / tps-log.xlsx）
sendUserOp.js             發送一批交錯 A/B 的 UserOperation（單次）
sendUserOp-tps.js          20 分鐘內每 3 秒送一批，用於量測 Bundler 的 TPS
fundWallet.js              從 Hardhat 帳戶 #0 轉帳給每個 SimpleWallet
checkCounter.js            讀取 Counter 數值與最近的 UserOpHandled 事件

test/
  EntryPoint.integration.test.js   對合約的整合測試（部署、簽章、handleOps 流程）
  unit/                             對 lib/ 內純邏輯的單元測試
```

## 安裝與部署步驟

1. 安裝依賴
   ```bash
   npm install
   ```

2. 設定環境變數（可選，皆有預設值；見下方「環境變數」）
   ```bash
   cp .env.example .env   # 若尚未建立，至少需要 PRIVATE_KEY_A / PRIVATE_KEY_B
   ```

3. 啟動本地節點（開啟 Hardhat Network）
   ```bash
   npx hardhat node
   ```

4. 編譯合約
   ```bash
   npx hardhat compile
   ```

5. 部署合約至本地網路
   ```bash
   npx hardhat run scripts/deploy.js --network localhost
   ```

6. 啟動 Bundler
   ```bash
   node bundler.js
   # 或量測 TPS 的版本：
   node bundler-tps.js
   ```

7. 為錢包地址添加資金（示範用，Counter 呼叫本身不需要 SimpleWallet 持有 ETH）
   ```bash
   node fundWallet.js
   ```

8. 傳送 UserOperation（模擬交易）
   ```bash
   node sendUserOp.js
   # 或 20 分鐘長跑版本：
   node sendUserOp-tps.js
   ```

9. 檢查 Counter 狀態
   ```bash
   node checkCounter.js
   ```

---

## 驗證 SimpleWallet 的擁有者

1. 進入 Hardhat Console：
   ```bash
   npx hardhat console --network localhost
   ```

2. 查詢 SimpleWallet 擁有者地址：
   ```js
   const wallet = await ethers.getContractAt("SimpleWallet", "0x你部署的SimpleWallet地址");
   await wallet.owner();
   ```

> 💡 請確認你部署的 `SimpleWallet` 地址是否正確，並與 `deploy.json` 中記錄的一致。

---

## 測試

```bash
npm test
```

會執行 `test/EntryPoint.integration.test.js`（在 Hardhat in-process network 上部署合約，
驗證單筆 / 多筆 UserOperation 的執行、meta_tx_order_id 排序、ACID 回滾、meta_tx_id
混用拒絕、簽章驗證失敗等情境）以及 `test/unit/` 下針對 `lib/` 純邏輯（分組排序、
UserOpHash 計算、nonce 管理、TPS 快照計算等）的單元測試。

## 環境變數

所有變數皆由 `lib/config.js` 集中讀取，皆有可運作的預設值：

| 變數 | 預設值 | 說明 |
|---|---|---|
| `PRIVATE_KEY_A` / `PRIVATE_KEY_B` | （必要，`scripts/deploy.js` 用） | 兩個 SimpleWallet 擁有者的私鑰 |
| `RPC_URL` | `http://localhost:8545` | Hardhat 節點 RPC |
| `BUNDLER_URL` | `http://localhost:3000/` | sendUserOp 腳本送出 UserOperation 的目標 |
| `BUNDLER_PORT` | `3000` | Bundler 監聽埠 |
| `BUNDLER_PRIVATE_KEY` | 內建示範私鑰 | Bundler 用來送出 `handleOps` 交易的私鑰 |
| `DEPLOY_FILE` | `deploy.json` | 部署資訊輸出/讀取路徑 |
| `REVERT_LOG_FILE` | `./revert-errors.log` | Bundler 批次送出失敗時的錯誤紀錄 |
| `TPS_LOG_FILE` / `TPS_XLSX_FILE` | `./tps-log.json` / `./tps-log.xlsx` | `bundler-tps.js` 的 TPS 快照輸出 |

⚠️ `.env`、`deploy.json`、`tps-log.*`、`revert-errors.log` 皆已列入 `.gitignore`，
不應提交到版本控制；若曾經提交過私鑰，請務必更換金鑰。

## 重構說明

原本 `bundler.js` / `bundler-tps.js`、`sendUserOp.js` / `sendUserOp-tps.js` 幾乎是彼此的
複製版本（僅差在 TPS 量測 / 長跑迴圈），且 RPC URL、私鑰、ABI、UserOpHash 計算等散落在
每個檔案裡各自重複一份。重構將這些邏輯抽到 `lib/` 之下：

- `config.js` 統一設定來源，不再每個檔案各自 `JSON.parse(fs.readFileSync('deploy.json'))`
  或硬編 RPC URL。
- `abi.js` / `userOp.js` 讓所有腳本共用同一份 ABI 與 UserOpHash 計算邏輯——避免 Bundler
  與發送端對雜湊演算法的認知不同步。
- `opSender.js` 把「建立 walletMap、管理 nonce、組 UserOperation、送出至 Bundler」的邏輯
  抽成 `sendBatch()`，`sendUserOp.js` 與 `sendUserOp-tps.js` 現在只是各自傳入不同的
  actions / 排程方式的薄封裝。
- `bundlerCore.js` 把「分組排序、組 handleOps calldata、送出交易、解析事件、記錄錯誤」
  抽成可重用函式，`bundler.js` 與 `bundler-tps.js` 的差異只剩下是否要記錄 TPS。
- `tpsLogger.js` 把 TPS 週期性寫檔（JSON + Excel）獨立出來，方便單獨測試。

以上重構刻意保留了原本程式碼中「看起來像 bug 但目前是既有行為」的地方（例如 Bundler
在批次處理期間新進的 UserOperation 會被整批清空、`sendUserOp-tps.js` 的 `sendBatch`
每次呼叫都會重新從鏈上讀取 nonce），沒有做行為變更。
