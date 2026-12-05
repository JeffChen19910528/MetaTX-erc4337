# ERC-4337 Meta-Transaction 專案

一個最小化的 ERC-4337 風格 Account Abstraction 示範專案：同一個 `meta_tx_id` 的一組
`UserOperation` 依 `meta_tx_order_id` 順序透過 `SimpleWallet` 以 ACID 語意（整組成功或
整組回滾）執行。Bundler 會把多組 meta-transaction 打包成一筆鏈上交易，各組彼此隔離。
專案附上以 Express 實作的離線 Bundler、發送 / 觀測腳本、壓力測試與滲透測試。

> 這是示範專案，並非完整的 ERC-4337 實作（不支援 `initCode`、paymaster、gas 費用結算），
> 合約未經第三方稽核，請勿直接用於主網資產。

## 專案結構

```
contracts/
  EntryPoint.sol       handleOps()（單組）/ handleMetaTxs()（多組、各組隔離）
  SimpleWallet.sol     驗證簽章 + nonce、execute、withdraw
  Counter.sol          示範用的目標合約

lib/
  config.js            環境變數 / deploy.json / 限制參數
  abi.js               ABI 片段
  userOp.js            建構 callData、計算 UserOpHash、簽章
  recover.js           原生 secp256k1 簽章還原（Bundler 熱路徑）
  validate.js          外部輸入的嚴格格式檢查
  mempool.js           待處理 meta-tx 池（O(1) 收件、依 nonce 鏈挑選 bundle）
  bundlerCore.js       收件驗證、模擬、打包、送出、重試
  server.js            加固過的 JSON-RPC HTTP 介面
  startBundler.js      兩個 Bundler 入口共用的啟動流程
  opSender.js          組 batch、簽章、送出至 Bundler
  tpsLogger.js         TPS 週期性快照（JSON + Excel）

scripts/deploy.js      部署合約，寫入 deploy.json（不含私鑰）
bundler.js             Bundler
bundler-tps.js         Bundler + 每 2 分鐘寫入 TPS 快照
sendUserOp.js          發送一組交錯 A/B 的 UserOperation（單次）
sendUserOp-tps.js      20 分鐘內每 3 秒送一組
fundWallet.js          從 Hardhat 帳戶 #0 轉帳給每個 SimpleWallet
checkCounter.js        讀取 Counter 數值與最近事件
stress/                壓力測試（自動啟動隔離的節點與 Bundler）
security/              滲透測試（同上）
test/                  合約整合 / 安全回歸測試與 lib/ 單元測試
```

## 設計

```
client ──eth_sendUserOperation──▶ server ──▶ validate + 簽章驗證 ──▶ mempool
                                                                      │ 整組到齊
                                                                      ▼
                          EntryPoint.handleMetaTxs ◀── estimate ◀── 依 nonce 鏈挑選
```

- 一組 meta-tx 必須**完整到齊**才會執行；合約端強制 `userOpsCount == 組內筆數`，且
  `meta_tx_order_id` 恰為 `0..n-1`。
- 簽章雜湊綁定 `chainId` 與 EntryPoint 地址。
- Bundler 只轉送 `deploy.json` 內登記的錢包，送出前先以 `estimateGas` 模擬，不為必定
  失敗的交易付 gas。
- 某組失敗只回滾該組，不影響同 bundle 內其他組。

| 操作 | 時間複雜度 |
|---|---|
| 合約依 `meta_tx_order_id` 排列（原為 O(n²) 交換排序） | O(n) |
| Mempool 收件 | O(1) |
| 逾時清除 | 均攤 O(逾時組數) |
| 依 nonce 鏈挑選 bundle | O(操作數)（衝突候選另計） |

## 安裝與部署步驟

1. 安裝依賴
   ```bash
   npm install
   ```

2. 設定環境變數（`PRIVATE_KEY_A` / `PRIVATE_KEY_B` 必填，其餘見下方「環境變數」）
   ```bash
   cp .env.example .env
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

7. 為錢包地址添加資金（選用；可用 `SimpleWallet.withdraw` 取回）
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
npm test          # 合約整合 / 安全回歸測試 + lib/ 單元測試
npm run stress    # 壓力測試
npm run pentest   # 滲透測試（任一攻擊成功即 exit code 1）
```

壓測參數：`PAIRS`、`METATX_PER_PAIR`、`OPS_PER_METATX`、`BLOCK_TIME_MS`（0 = automine）。
`stress/` 與 `security/` 會自行啟動隔離的 Hardhat 節點（埠 8598/8599、3998/3999）。

## 環境變數

| 變數 | 預設值 | 說明 |
|---|---|---|
| `PRIVATE_KEY_A` / `PRIVATE_KEY_B` | （必填） | 兩個 SimpleWallet 擁有者私鑰 |
| `RPC_URL` | `http://127.0.0.1:8545` | 節點 RPC |
| `BUNDLER_URL` | `http://127.0.0.1:3000/` | 發送腳本的目標 |
| `BUNDLER_HOST` / `BUNDLER_PORT` | `127.0.0.1` / `3000` | Bundler 監聽位址 |
| `BUNDLER_API_KEY` | 無 | 監聽非 loopback 位址時必填；以 `x-api-key` 標頭傳送 |
| `BUNDLER_ALLOWED_HOSTS` | 無 | 額外允許的 `Host` 標頭（逗號分隔） |
| `BUNDLER_PRIVATE_KEY` | 僅 chainId 31337 使用 Hardhat 公開帳號 #1 | 其他鏈必填 |
| `BUNDLER_RATE_PER_SEC` | `2000` | 每個來源 IP 的請求速率上限 |
| `BUNDLER_MAX_PENDING_OPS` | `10000` | Mempool 容量 |
| `BUNDLER_PENDING_TTL_MS` | `60000` | 未完成 / 無法執行的 meta-tx 保留時間 |
| `BUNDLER_MAX_OPS_PER_BUNDLE` | `200` | 單一 bundle 操作數上限 |
| `BUNDLER_MAX_BUNDLE_GAS` | `15000000` | 單一 bundle gas 上限 |
| `BUNDLER_LINGER_MS` / `BUNDLER_RETRY_MS` / `BUNDLER_POLLING_MS` | `50` / `1000` / `200` | 打包等待 / 重試 / receipt 輪詢間隔 |
| `DEPLOY_FILE` | `deploy.json` | 部署資訊路徑 |
| `REVERT_LOG_FILE` | `./revert-errors.log` | 錯誤紀錄（超過 5MB 輪替） |
| `TPS_LOG_FILE` / `TPS_XLSX_FILE` | `./tps-log.json` / `./tps-log.xlsx` | TPS 快照輸出 |

⚠️ git 歷史中曾提交過 `.env` 與寫死在程式內的私鑰（Hardhat 公開測試帳號）。這些金鑰
**任何真實網路上都不可使用**。舊版產生的 `deploy.json` 含私鑰，請刪除後重新部署。

## 壓測與安全檢測結果（2026-12-06，本機 Hardhat）

800 筆 UserOps（200 組 × 4 筆、20 個錢包）：

| 指標 | 重構前 | 重構後 |
|---|---|---|
| 鏈上 TPS（automine） | 1.0 | 213 |
| 全部上鏈耗時（automine） | 828.6 秒 | 3.8 秒 |
| 鏈上 TPS（1 秒出塊） | 未量測 | 154 |
| 4000 筆（1 秒出塊） | 未量測 | 182 TPS、0 遺失 |
| 收件速率 | 3738 req/s（不驗章） | 約 860–1040 req/s（含驗章） |

| 檢測 | 重構前 | 重構後 |
|---|---|---|
| 滲透測試成功的攻擊（共 13 項） | 12 | 0 |
| `npm audit` critical / high / moderate / low | 5 / 21 / 28 / 20 | 0 / 0 / 0 / 15 |

數字取決於硬體與節點，僅供相對比較。

## 已知限制

- 簽章只涵蓋單一 UserOp 與 `userOpsCount`，並未承諾「整組有哪些操作」。同一簽署者若對
  相同 `meta_tx_id` / 順位簽過多個版本，持有者可替換組合。參與者之間需互相信任。
- 已登記的錢包擁有者若預知他人的 `meta_tx_id`，可在 Bundler 佔用該順位；請使用隨機 ID。
- UserOp 沒有到期時間；已簽但未執行的整組，在 nonce 被使用前都仍有效。
- Mempool 只存在記憶體，Bundler 重啟會遺失待處理項目；僅支援單一實例。
- Bundler 本身不提供 TLS，對外開放時請置於反向代理之後。
- `npm audit` 剩餘的 low 等級項目來自相依套件（`elliptic` 系列），目前無修補版本可直接套用。
