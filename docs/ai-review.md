# AI Code Review 報告

- **日期**：2026-12-05
- **範圍**：訂單、付款（綠界 ECPay）、運費、購物車，及相關測試
- **執行者**：`security-reviewer`、`code-reviewer`、`test-runner`（Claude Code subagents）
- **狀態**：僅盤點問題，**未修改任何程式碼**

共 15 項：必須修 4（其中 1 項決議不修）、應該修 8、可以更好 3。其中第 2、3、5、6 項由兩個 reviewer 獨立發現。

---

## 測試現況

| 指令 | 結果 |
|---|---|
| `npm run test:unit` | 54 passed / **1 skipped** |
| `npm run test:integration` | 10 passed |
| `npm run test:acceptance` | 3 passed / 19 failed |

- 被 skip 的是 `tests/shipping.test.js:29`「商品小計 1,500 元時免基本運費」— 見問題 4，這不是單純跳過，是測試被關掉去遷就壞掉的程式。
- acceptance 的 19 個失敗屬**預期紅燈**：優惠碼、取消訂單、訂單篩選三個 Issue 尚未實作，不列入本報告問題。

---

## 必須修

### 1. 種子管理員帳密寫死預設值，範本給的是可直接使用的密碼
> **決議：不修（2026-12-05）** — 本專案為練習作業，僅本機開發、不對外部署，接受此風險。
> 若日後部署到任何對外環境，或 repo 維持 public 並有人實際架起服務，須先處理本項。
- **位置**：`src/database.js:116-117`、`.env.example:16-17`
- **問題**：`process.env.ADMIN_EMAIL || 'admin@hexschool.com'`、`process.env.ADMIN_PASSWORD || '12345678'`。`.env.example` 被追蹤是正確的（`.gitignore:17` 的 `!.env.example` 刻意保留），問題在它填的是**可用密碼**而非佔位符，與程式的 `||` fallback 同值，而本 repo 為 public。登入端點無速率限制。
- **現況**：本機 `.env` 與 `.env.example` 位元組完全相同 — 開發環境實際就在用這組預設帳密，綠界金鑰亦為範本中的公開測試值（見問題 7）。
- **攻擊**：任何沒設 `ADMIN_PASSWORD` 的部署，`POST /api/auth/login` 用這組預設值即可取得 `role=admin` 的 JWT，接著 `GET /api/admin/orders?limit=100` 撈出全站訂單與買家個資。
- **修法**：`seedAdminUser()` 在 `NODE_ENV !== 'test'` 且未設 `ADMIN_PASSWORD` 時直接 throw（或跳過建立管理員），不要套用預設值；`.env.example:17` 改成 `ADMIN_PASSWORD=`（空值加註解），`.env` 另外設一組真實密碼。
- **不修的後果**：等同後台無防護，全站訂單與買家個資可被任何人取得。
- 來源：security-reviewer

### 2. `GET /api/orders/:id` 沒有驗證訂單歸屬（IDOR）
- **位置**：`src/routes/orderRoutes.js:350-351`
- **問題**：用 `findOrderById(req.params.id)`，而非同檔已 import 的 `findOrderForUser(id, userId)`。同路由的 `/:id/pay`（446）與 `/:id/check-payment`（499）都正確用了後者，只有詳情漏掉。
- **攻擊**：任一註冊帳號帶自己的 token + 別人的 orderId → 回 200，拿到 `recipient_name`、`recipient_email`、`recipient_address`、金額與品項。orderId 會出現在訂單頁網址、分享連結、以及綠界 `ClientBackURL`（`src/utils/ecpay.js:115`）送給第三方的 URL 裡。
- **修法**：改為 `findOrderForUser(req.params.id, req.user.userId)`（函式在 `src/services/orderService.js:25`）；維持回 404 不要回 403，以免洩漏訂單是否存在。後台仍走 `/api/admin/orders/:id`。補一個「他人 token → 404」的測試（現有測試只用訂單擁有者查，沒有跨會員案例）。
- **不修的後果**：個資外洩。
- 來源：security-reviewer + code-reviewer（兩者獨立發現）

### 3. `PATCH /api/cart/:itemId` 的 quantity 只擋 NaN
- **位置**：`src/routes/cartRoutes.js:296-299`（寫入在 315）
- **問題**：`Number(quantity)` 後只檢查 `Number.isNaN`，沒用同檔 POST 路由（195）已在用的 `parsePositiveInteger`（`src/utils/validators.js:16`）。小數可通過 DB 的 `CHECK(quantity > 0)`。
- **實測**：
  - `quantity: 1.5` → 回 200，DB 存成 REAL 1.5 → 下單得到 `subtotal=499.5`、`total_amount=619.5`，商品庫存變成 `8.5`，綠界表單送出 `TotalAmount=619.5`（綠界只收整數，付款頁會被退件）。
  - `quantity: 0` / `null` → 撞 CHECK constraint，回 `500 INTERNAL_ERROR`（應為 400）。
- **修法**：改用 `parsePositiveInteger(quantity)`，為 `null` 時回 400 `VALIDATION_ERROR`（與 195-198 行一致）；補 `[0, -1, null, 1.5]` 的 400 測試。
- **不修的後果**：任意比例折價下單；庫存被寫成小數後不可逆地汙染所有庫存判斷；該訂單永遠付不了款。
- 來源：security-reviewer + code-reviewer（兩者獨立發現）

### 4. 免運門檻邊界錯一格（`>` 應為 `>=`），唯一抓得到它的測試被 skip
- **位置**：`src/utils/shipping.js:40`；測試 `tests/shipping.test.js:29`
- **問題**：`qualifiesForFreeShipping` 用 `subtotal > 1500`，但 `docs/README.md:70`、`docs/FEATURES.md:232` 寫「滿 1,500 元免基本運費」，前端 `public/js/pages/checkout.js:28` 也是 `>= 1500`。
- **實測**：`calculateShipping({subtotal:1500, method:'home_delivery'})` → `fee=120, total=1620`，但結帳頁同一筆顯示「免基本運費、總計 1500」。使用者看到 1500、被收 1620，送進綠界的 `TotalAmount` 也是 1620。
- **修法**：`src/utils/shipping.js:40` 改成 `subtotal >= SHIPPING_RATES.FREE_SHIPPING_THRESHOLD`，並移除 `tests/shipping.test.js:29` 的 `.skip`。
- **不修的後果**：小計恰為 1,500 的訂單被多收 120 或 60 元，頁面金額與實收金額不一致，客訴時無從辯解。
- **附註**：這條被 skip 的測試正是這個邊界案例 — 屬於改測試去遷就壞掉的程式，不是單純的未完成測試。
- 來源：code-reviewer（security-reviewer 亦注意到前後端判斷不一致）

---

## 應該修

### 5. 綠界 `QueryTradeInfo` 驗章 fail-open（沒帶簽章就不驗）
- **位置**：`src/services/paymentService.js:15`
- **問題**：`if (tradeInfo.CheckMacValue && !verifyCheckMacValue(...))` — 回應中沒有 `CheckMacValue` 欄位時整段簽章驗證被跳過，只剩 `MerchantTradeNo` 與 `TradeAmt` 比對（19-26），而這兩個值攻擊者從自己的訂單就能得知。
- **實測**：`isTradePaid(order, {MerchantTradeNo:<正確>, TradeAmt:<正確>, TradeStatus:'1'})` 回 `true`，未付款訂單被標記為已付款。
- **修法**：改成無條件要求簽章：`if (!tradeInfo.CheckMacValue || !verifyCheckMacValue(...)) throw ...`；在 `tests/integration/order-checkout.integration.test.js` 的 `forgedResponses` 加一筆不含 `CheckMacValue` 的回應（現有測試只蓋「簽章被篡改」與「金額不符」）。
- **不修的後果**：付款確認唯一的密碼學防線在最關鍵情境下形同不存在，可產生零元已付款訂單並出貨。
- 來源：security-reviewer + code-reviewer（兩者獨立發現）

### 6. `GET /ecpay/payment/:orderId` 完全沒有身分驗證
- **位置**：`src/routes/pageRoutes.js:61-72`
- **問題**：沒掛 `authMiddleware`，也沒比對 `order.user_id`，直接用 `findOrderById` 取訂單後產生綠界表單。
- **實測**：未帶任何 token 直接 GET，回 200，HTML 隱藏欄位含 `TotalAmount`、`ItemName`（商品名稱與數量）、`MerchantTradeNo`；另可由是否 302 判斷該訂單是否已付款。
- **修法**：加上 `authMiddleware` 並改用 `findOrderForUser(req.params.orderId, req.user.userId)`。此頁目前靠前端 localStorage token，若不便加 middleware，最小改法是改由前端取訂單後自行 POST 到綠界。
- **不修的後果**：未經驗證即洩漏他人訂單的品項、金額與綠界交易編號，也能替別人開啟付款頁。
- 來源：security-reviewer + code-reviewer（兩者獨立發現）

### 7. 綠界商店代號／HashKey／HashIV 有寫死 fallback，缺少 fail-fast
- **位置**：`src/utils/ecpay.js:4-7`
- **問題**：`process.env.ECPAY_HASH_KEY || 'pwFHCqoQZGmho4w6'` 等三個 fallback 是綠界公開測試金鑰（任何人都查得到），且 `isStaging` 預設 true。缺環境變數時服務靜默降級而非啟動失敗。
- **攻擊**：正式環境設了 `ECPAY_ENV=production` 卻漏設金鑰（容器重建、secret 掛載失敗）時服務照常啟動，之後所有 `generateCheckMacValue` / `verifyCheckMacValue` 都用公開金鑰運算，簽章不再具備真實性，搭配問題 5 即可偽造已付款結果。
- **修法**：`NODE_ENV !== 'test'` 時缺 `ECPAY_MERCHANT_ID` / `ECPAY_HASH_KEY` / `ECPAY_HASH_IV` 就 throw；測試金鑰只留在 `tests/setup/testEnvironment.js`。
- 來源：security-reviewer

### 8. 管理員權限取自 JWT claim，不回 DB 覆核
- **位置**：`src/middleware/authMiddleware.js:18-31`、`src/middleware/adminMiddleware.js:2`
- **問題**：只查 `users` 確認帳號存在，`role` 直接沿用 token 內的值。Token 有效期 7 天（`src/routes/authRoutes.js:150`、`250`）且無撤銷機制。
- **影響**：管理員離職、DB 內 `role` 已改回 `user`，手上舊 token 在 7 天內仍帶 `role=admin`，照樣可讀全站訂單；外洩的 token 同樣無法作廢。
- **修法**：`authMiddleware.js:18` 的查詢改為 `SELECT id, email, role FROM users WHERE id = ?`，並用 DB 回傳的 `role` 組 `req.user`。
- 來源：security-reviewer

### 9. 付款失敗後庫存不回補，且沒有任何回補路徑
- **位置**：`src/services/orderService.js`（扣庫存在 105 附近）、付款失敗流程
- **問題**：庫存在建單時就扣掉，`status` 變成 `failed`（或使用者就是不付款）之後沒有任何地方加回去。
- **實測**：下單扣到 `stock 8` 後 `PATCH /api/orders/:id/pay {action:'fail'}` → `status=failed`、`stock` 仍是 8。
- **修法**：在付款失敗與取消流程用一個 transaction 依 `order_items` 回補 `products.stock`（`tests/acceptance/cancel-order.test.js` 已把這行為寫成規格），並加「失敗後庫存回到原值」的測試。
- **不修的後果**：反覆下單不付款就能把熱門商品庫存歸零，實體有貨卻全站顯示售完。
- 來源：code-reviewer

### 10. `ReturnURL` 指向不存在的 `/ecpay/notify`
- **位置**：`src/utils/ecpay.js:114`
- **問題**：`ReturnURL` 設為 `${BASE_URL}/ecpay/notify`，但全專案沒有這條路由（實測 `POST /ecpay/notify` 回 404 HTML）。付款方式是 `ChoosePayment: 'ALL'`，含 ATM／超商代碼這類非即時付款。
- **影響**：使用者取號後離站，兩天後真的繳費時綠界只會打到 404，訂單狀態只能靠使用者自己回訂單頁觸發 `check-payment`；綠界端因收不到 `1|OK` 會持續重送。
- **修法**：新增 `POST /ecpay/notify`，驗 `CheckMacValue` 與 `RtnCode=1` 後呼叫既有的 `markOrderPaid`，回應純文字 `1|OK`。
- 來源：code-reviewer

### 11. 扣庫存的 UPDATE 沒有 `AND stock >= ?` 守衛，且庫存檢查在交易之外
- **位置**：`src/routes/orderRoutes.js:167`（`findInsufficientItems`）、`src/services/orderService.js:83`（UPDATE）
- **問題**：檢查在交易外、扣減在交易內，中間沒有條件守衛。單一 Node 行程下這段 handler 是同步的，目前**不會**超賣；但以 cluster／多實例共用同一個 DB 檔，或 admin 同時調降庫存時，檢查會落在別人的 commit 之前，扣減撞上 `CHECK(stock >= 0)` 丟例外。
- **影響**：使用者看到 500「伺服器內部錯誤」而非 400 庫存不足。
- **修法**：UPDATE 改成 `... WHERE id = ? AND stock >= ?`，交易內檢查 `result.changes === 0` 就丟可對應 400 `STOCK_INSUFFICIENT` 的錯誤，並把 `findInsufficientItems` 移進交易內。
- 來源：code-reviewer

### 12. 分頁排序沒有決勝鍵，`created_at` 只有秒級精度
- **位置**：`src/database.js:66`、`src/routes/adminOrderRoutes.js:106`、`src/services/orderService.js:33`
- **問題**：`created_at TEXT DEFAULT (datetime('now'))` 精確到秒，兩處都只用 `ORDER BY created_at DESC`。同一秒內建立的訂單排序未定義，SQLite 不保證 LIMIT/OFFSET 下 tie 穩定。
- **影響**：後台 12 筆同秒訂單，`page=1&limit=10` 與 `page=2` 之間可能同一筆重複、另一筆消失。`tests/acceptance/order-filter.test.js` 要加的分頁功能會直接踩到。
- **修法**：兩處都改成 `ORDER BY created_at DESC, id DESC`。
- 來源：code-reviewer

---

## 可以更好

### 13. `orders.status` 的 CHECK 約束擋住即將要做的 `cancelled`，且沒有 migration 路徑
- **位置**：`src/database.js:63`
- **問題**：`CHECK(status IN ('pending','paid','failed'))`，而 `tests/acceptance/cancel-order.test.js` 要求 `status: 'cancelled'`。SQLite 不能 `ALTER` CHECK，現有的 `database.sqlite` 也不會因為改了建表語句而更新（`CREATE TABLE IF NOT EXISTS`）。
- **影響**：取消訂單功能在乾淨的記憶體 DB 會過、在既有開發／正式 DB 一上線就 500。
- **修法**：在 `initializeDatabase()` 的 migration 區塊（`src/database.js:84` 之後）加一段偵測舊 CHECK 就重建 orders 表，或移除該 CHECK 改由應用層控管狀態。

### 14. 運費費率在前端硬寫三份，與後端常數各走各的
- **位置**：`public/js/pages/checkout.js:27-29`、`views/pages/checkout.ejs:61,68`
- **問題**：120／60／1500／200／250 這些數字在前端寫了三處，與 `src/utils/shipping.js` 的常數無關聯。這正是問題 4 金額不一致的根源 — 只改後端常數，頁面顯示還是舊的。
- **修法**：讓前端改用後端計算結果（例如在 `GET /api/cart` 回應補上運費明細），前端只負責顯示；短期至少把三處數字收斂到一個常數。

### 15. 幾個只在模組內使用的匯出
- **位置**：`src/utils/shipping.js:78-79`（`qualifiesForFreeShipping`、`SHIPPING_RATES`）、`src/utils/ecpay.js:177,180`（`ecpayUrlEncode`、`getMerchantTradeDate`）、`src/services/paymentService.js:39`（`TRADE_STATUS_PAID`）
- **問題**：這五個名稱沒有任何檔案 import，卻公開在 `module.exports`，讓人誤以為是對外契約。
- **修法**：從各自的 `module.exports` 移除。

---

## 檢查過、未發現問題的部分

- **建立訂單**：整個 router 掛 `authMiddleware`，無法用 `X-Session-Id` 繞過；`shippingMethod` / `isRemoteArea` / `isExpress` 為白名單與嚴格 boolean 檢查；運費與 `total_amount` 由伺服器依 DB 現價重算，前端不送金額。
- **交易原子性**：建單四步驟確實在同一個 `db.transaction()` 內，回滾行為有 integration test 守著。
- **API 格式**：訂單、購物車、付款路由逐一比對，皆符合 `{ data, error, message }` 且錯誤時 `data: null`。
- **dualAuth**：購物車四條路由都掛了；JWT 優先、session fallback；Authorization 存在但無效時立即 401，不會降級成 session。session id 由 `crypto.randomUUID()` 產生，不可枚舉。
- **付款幂等性**：`markOrderPaid` 的 `WHERE status = 'pending'` 讓重複回調／重送具幂等性；`PATCH /:id/pay` 由 `testEnvOnly` 在非 test 環境回 404。
- **SQL 注入**：`src/` 內以 `${}` 拼接的位置均為內部常數，參數一律 `?` 綁定。
- **XSS**：`views/**` 的 `<%-` 僅用於 include 與 layout body，使用者資料走 `<%=` 或 Vue mustache；無 `v-html`。
- **密鑰外洩**：`.env` 已被 `.gitignore` 排除；log 僅輸出 `err.message`；5xx 一律回「伺服器內部錯誤」。唯一例外是問題 1 的 `.env.example`。
- **運費計算本身**：`assertValidInput` 擋負數 subtotal 與未知配送方式；費率為 `Object.freeze` 常數，無可被請求操控的參數。

---

## 建議處理順序

1. **問題 2、3** — 可被任一註冊使用者直接利用，會造成個資外洩與資料不可逆損壞。
2. **問題 4** — 直接影響收款金額正確性，修法只有一個字元加一個 `.skip` 移除。
3. **問題 5、6、7** — 金流信任鏈，建議一起處理。
4. 其餘依開發排程。
5. ~~問題 1~~ — 已決議不修（練習作業，見該項註記）。
