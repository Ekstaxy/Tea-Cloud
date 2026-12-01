# 中央詞庫與投影端規格（第三階段）

建立在第二階段（`SPIRIT-SPEC.md`、`lib/spirit/*`、`api/spirit.js`）之上。資料庫是 Upstash Redis，環境變數已在 Vercel：`KV_REST_API_URL`、`KV_REST_API_TOKEN`（三個環境都有）。用 `@upstash/redis`（`new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN })`）與 `@upstash/ratelimit`。所有 Redis 存取集中在 `lib/spirit/store.js`，測試時注入假的 store（記憶體版，同一個介面）。

## 不存個人資料

Redis 只存觀眾選上傳的那一個詞與時間；不存表單答案、IP、年紀、性別。頻率限制的 key 用 IP 的雜湊（SHA-256 前 16 碼）。

## Key

| key | 型別 | 內容 |
|---|---|---|
| `xb:offer:<offerId>` | string（JSON），EX 3600 | `/api/spirit` 產生的 3 個詞；上傳一次後刪除 |
| `xb:words` | list（LPUSH，LTRIM 0 499） | `{"han","tailo","mandarin","at"}`（JSON） |
| `xb:words:total` | counter | 累計上傳數 |
| `xb:words:rev` | counter | 詞庫的版本：送上一個詞、工作人員給詞或拿掉一個詞（後台或 `tools/remove-word.js`）、後台撤下一首歌就加一。投影端靠它分辨 CDN 的舊快取（見投影端） |
| `xb:wordfreq` | sorted set | 詞（han）→ 次數 |
| `xb:words:pending` | list（LPUSH，LTRIM 0 29） | 送上來、還沒寫進中央歌的詞（只存漢字）。同一個詞可以有好幾筆，讀的時候去重、留最早的位置；寫進歌裡就 LREM 掉 |
| `xb:central` | string（JSON） | 目前投影的歌：`{ song, wordsUsed, reference: {id,title}, at, startedAt, n }`（`startedAt` 是開始寫的時間，`n` 是第幾首） |
| `xb:central:recent` | string（JSON） | 目前這首之前的 9 首（新的在前），投影端輪流顯示；每首只留 `{ song: { title, lines: [{han,tailo}], translation, rhyme, rhymePattern, rhymingLines }, wordsUsed, reference, at }` |
| `xb:central:history` | list，LTRIM 0 49 | 過去的中央歌（只存四句漢字與時間），用來避免重複開頭 |
| `xb:central:lock` | string，NX EX 150 | 生成鎖 |
| `xb:central:fail` | string（JSON），EX 3600 | 上次寫失敗：`{ fails, n, at, until, blame, solo }`（`blame`：詞 → 連續被怪幾次；`solo`：下一次只要求最舊的一個詞）；寫成功就刪掉 |
| `xb:central:archive` | list，LTRIM 0 499 | 每一首寫好的中央歌（`recent` 的形狀＋`n`、`startedAt`，附台羅），新的在前，最多 500 首；和存歌同一個 MULTI。後台「以往的歌」用，投影端不讀。第 0 筆就是目前這首 |
| `xb:stage:display` | string（JSON），不過期 | 後台選的投影幕版面 `{ mode: "full"|"half", black（30–70）, pot（分鐘 0–120）, v（設定的時間，一定比上一次大） }` |
| `xb:admin:log` | list，LTRIM 0 99 | 後台做過的事 `{ act, words?, mode?, ok?, at }`（不存 IP、不存密碼）；後台靠 `add` 這幾筆的 `(han, at)` 認出哪些詞是工作人員給的（詞庫本身不標記） |
| `xb:central:dropped` | string（JSON），不過期 | 後台撤下的歌的 `at`（數字陣列，新的在前，最多 100 個）。`GET /api/central` 帶給投影端（`dropped`），投影端把自己 localStorage 壺裡的那幾首也拿掉；寫歌存檔前也照它把 `recent` 再濾一次 |
| `xb:words:removed` | string（JSON），不過期 | 最近拿掉的詞 `[{ han, at }]`（新的在前，最多 30 個）。寫好的歌存檔前，15 分鐘內拿掉的詞出現在歌裡（`wordsUsed`，或兩個字以上的出現在歌詞裡）就不放上去 |
| `xb:admin:try:<h>` | counter，EX 60 | 這個 IP 一分鐘內帶密碼的請求數（對的錯的都算，比對之前就先加） |
| `xb:admin:bad:m:<h>`、`xb:admin:bad:h:<h>` | counter，EX 60／EX 3600 | 後台密碼打錯的次數（`h` 是 IP 的 HMAC，同頻率限制） |
| `xb:admin:refresh` | string，NX EX 15 | 後台「馬上寫一首」剛按過（全部工作人員共用） |
| `xb:rl:*` | ratelimit | `@upstash/ratelimit` 用 |

## 改 `api/spirit.js`

- 頻率限制改用 `@upstash/ratelimit`（滑動視窗）。活動現場大家共用同一個 Wi-Fi，IP 會相同，所以以手機為單位：請求帶 `X-Spirit-Device`（手機存在 localStorage 的隨機 id）時，每支手機每分鐘 3 次、每小時 20 次，另外同一個 IP 每分鐘總共最多 10 次、每小時最多 60 次（手機 id 是手機自己給的，換 id 就能繞過單機限制，所以 IP 的每分鐘上限一定要有）；手機頁 `spirit.html` 要在第一次載入時產生 id 存進 localStorage，每次呼叫 `/api/spirit` 帶上 `X-Spirit-Device`；沒帶這個 header 就照 IP 每分鐘 3 次、每小時 20 次。Redis 連不上時退回原本的記憶體計數，不要讓生成失敗。
- 生成成功後，把 3 個詞存到 `xb:offer:<offerId>`（offerId 用 `crypto.randomUUID()`），`result` 加上 `offerId`。存失敗時照樣回歌，只是 `offerId` 為 null（手機端就不顯示上傳）。

## `POST /api/word`

請求：`{ "offerId": "…", "index": 0 }`。
- 取 `xb:offer:<offerId>`；不存在或過期 → 410 `{ error: "這組詞已經上傳過或過期了" }`。`index` 不是 0–2 → 400。
- 刪除 offer（GETDEL 或 GET+DEL），LPUSH 該詞到 `xb:words`、LTRIM、INCR total、ZINCRBY wordfreq、LPUSH 到 `xb:words:pending`、LTRIM、INCR `xb:words:rev`（同一個 MULTI，7 個指令）。
- 詞最多 10 個字（空白不算，和觀眾自己打的答案一樣）；超過 → 422 `{ error: "這個詞太長了（最多 10 個字），請換一個" }`。在不雅詞名單上 → 422 `{ error: "這個詞不能送上茶山，請換一個" }`。兩種都把 offer 放回去，可以改挑別的詞。
- 回 `{ ok: true, word, total }`。
- 每 IP 每分鐘 10 次。

## `GET /api/central`

回投影端需要的全部狀態（一次請求）：
```json
{ "song": { … } | null, "wordsUsed": ["茶", "霧"], "reference": { "id", "title" }, "at": 1700000000000,
  "recent": [ { "song", "wordsUsed", "reference", "at" } … 之前的 9 首，新的在前 ],
  "words": [ { "han", "tailo", "mandarin", "at" } … 最新 40 個（STAGE_WORDS，2026-11-25 從 24 改成 40，配合茶壺放得下的葉子數） ], "total": 123, "rev": 57,
  "pending": ["茶", "霧"], "generating": false, "due": true,
  "display": { "mode": "half", "black": 50, "pot": 3, "v": 1700000000000 },
  "dropped": [1700000000000] }
```
- `pending`：等著寫進歌裡的詞，最舊的在前、去重；不雅詞名單上、超過 10 個字的不算。
- `rev`：詞庫的版本（`xb:words:rev`，沒有就是 0）。和目前的歌在同一個 MGET 裡讀，所以 rev 比較舊的回應，裡面的歌也一定不比較新。
- `generating`：生成鎖在（有人正在寫）。
- `due`（該寫新歌）：有待寫的詞，而且距上一首**開始寫**（`startedAt`，舊紀錄沒有就用 `at`）至少 25 秒（30 秒減 5 秒誤差）。還沒有任何中央歌時，有待寫的詞或累計上傳數 ≥ 1 就算。生成鎖在、寫失敗後的冷卻中一律不 due。
- `display`：後台選的投影幕版面（`xb:stage:display`）。**後台設定過才有這個欄位**（沒設定過就沒有，投影端照網址或預設的全螢幕）。`v` 是設定的時間，投影端只接受比手上的新的（CDN 的舊快取不會把版面改回去）。
- `dropped`：後台撤下的歌的 `at`（`xb:central:dropped`）。**撤下過才有這個欄位**。投影端照它把自己 localStorage 壺裡的那幾首也拿掉（伺服器只留最新 10 首，更早撤下的歌只能靠它）。
- 回應 header：`Cache-Control: public, s-maxage=5, stale-while-revalidate=10`。
- 3 個 Redis 指令（一個 pipeline）：`MGET xb:central xb:central:fail xb:words:total xb:central:lock xb:central:recent xb:words:rev xb:stage:display xb:central:dropped`、`LRANGE xb:words 0 39`、`LRANGE xb:words:pending 0 29`。版面與撤下的歌放在同一個 MGET 裡，所以還是 3 個。

### 每次輪詢花幾個 Redis 指令

| 情況 | 指令數 |
|---|---|
| 投影端 GET（每 30 秒一次；CDN 快取 5 秒，一台投影端幾乎每次都打到函式） | 3 |
| 沒有新詞的 30 秒 | 3（只有 GET；換舊歌是投影端自己做，不花指令、不呼叫精靈） |
| 有新詞、寫一首新歌（POST） | 讀狀態 3 ＋ SET NX 1 ＋ 讀素材 6 ＋ 存檔前再看撤下的歌與拿掉的詞 1 ＋ 存歌 8＋用到的詞數（MULTI，含 archive 與放鎖）＋ 回新狀態 3，用 10–14 個詞時是 32–36；投影端之後再 GET 一次 3 |
| POST 時不 due | 3 |
| POST 時拿不到鎖 | 4 |
| 寫失敗 | 讀狀態 3 ＋ SET NX 1 ＋ 讀素材 6 ＋ 記失敗與放鎖 2（每拿掉一個詞加 1），共 12 起 |
| 送一個詞（`POST /api/word`） | GETDEL 1 ＋ MULTI 7 |
| 後台開著（`GET /api/admin`，每 15 秒；看不到分頁時暫停） | 8（擋猜密碼的 MULTI 3：SET NX、INCR、MGET ＋ 狀態 5），一小時約 1,920 個 |
| 後台給 n 個詞（`add`） | 擋猜密碼 3 ＋ LLEN 1 ＋ MULTI 7n＋2（紀錄） |
| 後台馬上寫一首（`refresh`） | 擋猜密碼 3 ＋ SET NX 1（15 秒只能按一次）＋ 同上面寫一首新歌（不 due 也寫）＋ 紀錄 2 |
| 後台密碼打錯 | 一個 MULTI 7（上面的 3 ＋ 打錯的計數 4） |

投影端閒置時也照樣每 30 秒 GET 一次（使用者的決定：每 30 秒檢查有沒有新的字）。一台投影端整天開著：每 30 秒 3 個，一小時約 360 個、一天約 8,640 個。

## `POST /api/central`

觸發生成（投影端在 `due` 時呼叫）：
- 重算 `due`（這裡不看生成鎖，交給下一步）；不 due → 回目前狀態（200，`generated: false`）。
- `SET xb:central:lock NX EX 150` 拿不到 → 回 202 `{ generating: true }`。拿到之後和素材一起再讀一次狀態，已經不 due（別台剛寫好）就放鎖、回目前狀態。
- 生成：用 `lib/spirit/compose.js` 的同一套流程，但模式是 `central`：
  - **一定要用的詞**：最舊的 3 個待寫詞（不到 3 個就全部），在第一則訊息標【一定要用】；上一次沒漏詞卻寫失敗（`xb:central:fail` 的 `solo`）時只要最舊的 1 個，寫成功就恢復 3 個。歌裡少了任何一個，`checkCentral` 判成格式錯（`used`，fatal，`detail: { required, inLyrics: false }`；寫進歌詞卻沒填 used 是 `inLyrics: true`），送回修正。
  - 素材：最新 16 個詞＋最常被上傳的 8 個（去重）；一定要用的詞不在裡面就補在最後。精靈挑**至少 10 個、最多 14 個**詞織進歌裡（2026-11-25 使用者：投影的歌裡觀眾詞的比例太低，至少要 10 個），回 `wordsUsed`（固定欄位 `used.u1–u14`；必須真的出現在四句漢字裡，`check.js` 要檢查）。素材不到 10 個詞就全部用；詞太長、四句 28 個字塞不下時少要幾個：一定要用的詞先算，再從最短的詞往上加，觀眾詞加起來最多 20 個字（`check.js` 的 `centralTarget`）。現場覺得 10 個太難寫（一直寫失敗）時，工作人員可以設環境變數 `SPIRIT_CENTRAL_MIN_WORDS`（1–14）調低，不用改程式。投影端一首只在第一個觀眾詞上掛「來自觀眾」，其他的看金色底（每個都掛會蓋住歌詞），歌下面照樣列出全部的詞。
  - 參考歌：`lib/spirit/central.js` 的 `CENTRAL_REFERENCES`（先由程式選：坪林、reference_ok、有一段四句全押韻、types 盡量不同，取 8 首；之後評分系統可以改這份名單）。每次輪流換一首：依累計的序號取模（`xb:central` 的 `n`；上次寫失敗時用 `xb:central:fail` 的 `n`，所以寫失敗也往下輪；都沒有時才用 history 的長度）。
  - 避免重複：把最近 5 首中央歌的四句給精靈看，要求開頭不同；`check.js` 加檢查：第一句不得與最近 20 首中央歌的任何一句相同、任何一句不得與最近 20 首完全相同。
- 成功（一個 MULTI）：SET `xb:central`、SET `xb:central:recent`（上一首排到最前面，最多 9 首）、LPUSH／LTRIM history、LPUSH／LTRIM archive（後台的以往的歌）、DEL fail、`wordsUsed` 的每個詞從待寫 LREM 掉（不只一定要用的那幾個：歌裡用到別的待寫詞，送那個詞的人也看到了）、DEL lock，回新狀態。
- 失敗：回 500 `{ error: "精靈這次沒唱好" }`，原本的歌保持不變；記 `xb:central:fail` 並放鎖（同一個 MULTI）：
  - 冷卻：第 1 次 30 秒，之後每次加倍（30 秒、1、2、4 分鐘），最多 5 分鐘；冷卻中不 due。下一次換下一首參考歌。
  - **佇列不會卡住，也不連累別人的詞**：只有精靈交了東西卻接受不了、拒絕或時間不夠（`SpiritError`）才怪詞。`composeCentral` 丟的錯帶著最後一版的 `issues`：
    - 最後一版漏了哪幾個一定要用的詞（`used`、`detail.inLyrics === false`），就只怪那幾個（`blame` 加一）；這次一定要用、但沒被怪的詞歸零（它寫進去了）。
    - 沒有漏詞的失敗（押韻修不好、壞 JSON、拒絕…）不怪任何一個詞，改成下一次只要求最舊的一個（`solo`）；只要求一個詞時還是這樣失敗，才怪它（它自己一個也寫不成）。
    - 同一個詞連續被怪 2 次就從待寫拿掉，log 記 `dropped`（陣列）。
    - 連不上、API 出錯、呼叫到一半時間預算用完（AbortSignal 中止，不是 `SpiritError`）不算，也不打斷連續次數。
    - 例：待寫「平安、雲、透早」，精靈每次都漏掉「雲」→ 第 1、2 次都只怪「雲」，第 2 次拿掉它；第 3 次寫「平安、透早」成功。一共 7 次模型呼叫，「平安」不會被拿掉。
  - Redis 在寫歌前後出錯：不放鎖，最多 150 秒後鎖自己過期。
- 每 IP 每分鐘 2 次（投影端只有一台，兩次請寫歌至少隔 30 秒，剛好在限制內）。

## 後台 `/admin`（`api/admin.js`；2026-12-01 使用者：沒有觀眾的時候工作人員也能先丟字）

工作人員在現場用手機或筆電：給字、拿掉字、看目前的歌和以往的歌、看詞庫、選投影幕版面（全螢幕／右半邊）、馬上寫一首新歌。頁面是 `admin.html`（網址 `/admin`，不從任何觀眾頁面連過去，`noindex`）；和 `index.html` 舊的 `#admin` 無關。

### 密碼

- 環境變數 `SPIRIT_ADMIN_KEY`（去掉頭尾空白）。**沒設定、空的、少於 8 個字，或有英文字母數字和符號以外的字（例如中文；瀏覽器的標頭放不進去，永遠打不進來）→ 除了 OPTIONS 一律 503 `{ error: "後台沒有開放" }`**，絕不會變成不用密碼；log 記一次 `{"spirit":"admin","kind":"disabled","reason":"short_key" | "non_ascii"}`（不記密碼）。
- 密碼只放在 `X-Admin-Key` 標頭；網址帶任何查詢字串一律 400（在讀密碼、碰 Redis 之前），body 裡的密碼不算。比對：兩邊各自 SHA-256 再 `crypto.timingSafeEqual`（長度不洩漏）。
- 沒帶標頭 → 401 `{ error: "請先輸入後台密碼" }`，**不算打錯**（爬蟲不會吃掉現場的額度）；打錯 → 401 `{ error: "密碼不對" }`，log 記 `{"spirit":"admin","kind":"auth_failed"}`。
- 擋猜密碼（同一個 IP：`store.hashId(ipBucket(ip))`，Redis 裡沒有原本的 IP）。密碼先比對好但先不說，然後一個 MULTI：`SET xb:admin:try:<h> 0 NX EX 60`、`INCR`、`MGET` 打錯的兩個計數，打錯的再加 `SET 0 NX EX`＋`INCR` 兩個計數（`xb:admin:bad:m:<h>` EX 60、`xb:admin:bad:h:<h>` EX 3600，固定視窗）。**次數在決定之前就加進去**，所以同時送很多個也照 INCR 的順序算，不會全部都拿去比對（2026-12-01 審查：原本先讀再加，200 個同時送的錯密碼全部都比對了）：
  - 一小時打錯 30 次 → 429 `{ error: "這個網路打錯太多次，請一小時後再試（或改用手機網路）", retryAfter: 3600 }`，`Retry-After: 3600`；
  - 一分鐘打錯 10 次 → 429 `{ error: "試太多次了，請一分鐘後再試", retryAfter: 60 }`，`Retry-After: 60`；
  - 一分鐘帶密碼的請求超過 60 次（對的錯的都算）→ 429 `{ error: "太頻繁了，請稍等", retryAfter: 60 }`。
  擋下時不管猜對猜錯都是 429（看不出對錯）。所以一次同時送很多個，最多也只有前 60 個真的比對，接著打錯的已經超過 30 次，鎖一小時。這個執行個體的記憶體也照樣算一份（在第一個 await 之前同步做完）；Redis 出錯時只看記憶體（照樣擋，不會放行）。
- 現場觀眾和工作人員共用一個 Wi-Fi（同一個 IP）時，有人亂猜可以讓後台鎖一分鐘（猜滿 30 次鎖到一小時）；工作人員改用手機網路就好。分散在很多個 IP 的猜法擋不住（不做全場共用的上限，不然誰都能把工作人員鎖在外面），所以密碼要夠長、夠亂。
- 不給 CORS 標頭：別的網站送不出 `X-Admin-Key` 或 `application/json`。回應都是 `Cache-Control: no-store`。頁面 `/admin` 另外由 `vercel.json` 加 `X-Frame-Options: DENY` 與 `Content-Security-Policy: frame-ancestors 'none'`（別的網站不能把後台框進去）。

### 頻率（密碼對了之後）

- GET 每個 IP 每分鐘 40 次、POST 30 次（每個執行個體的記憶體計數，防頁面跑掉，不防攻擊）；超過 429 `{ error: "太頻繁了，請稍等" }`。
- `refresh`：全部工作人員共用，15 秒內只能按一次（Redis `SET xb:admin:refresh NX EX 15`，不管打到哪一台執行個體），超過 429 `{ error: "剛剛才按過，等十幾秒再按" }`；沒寫成的（202、409、Redis 出錯）馬上放掉，可以再按。加上生成鎖，模型最多一分鐘 4 次。

### `GET /api/admin`（也用來確認密碼）

```json
{ "now": 1700000000000,
  "song": { "song": {…完整}, "wordsUsed": [], "reference": {}, "at": 0, "startedAt": 0, "n": 12 } | null,
  "recent": [ …投影端輪流的之前 9 首（附台羅） ],
  "generating": false, "due": true,
  "fail": { "fails": 1, "until": 0, "solo": false, "cooldownS": 20 } | null,
  "pending": ["茶", "霧"], "next": ["茶", "霧"], "room": 23, "pendingMax": 30, "roomReserve": 5, "wordMax": 4, "fewWords": 8,
  "dropped": [ …撤下的歌的 at ],
  "words": [ { "han", "tailo", "count", "lastAt", "onStage", "staff", "staffCount" } … 照詞合起來，新的在前，最多 100 個 ],
  "top": [ { "han", "count" } … 20 ],
  "total": 0, "rev": 0,
  "display": { "mode": "full", "black": 50, "pot": 3, "v": 0 },
  "log": [ …最近 20 筆後台紀錄 ] }
```
- `next`：下一首一定要用的詞（`pending` 最舊的 3 個；`fail.solo` 時 1 個）。`room`：後台還能給幾個詞（30 − 留給觀眾的 5 − 待寫的筆數，重複的也算）。`wordMax`：一個詞最多幾個字。`fewWords`：詞庫少於這麼多個不同的詞時，頁面提醒先多給幾個。`dropped`：撤下的歌（頁面把以往的歌標「已撤下」）。
- `words`：`onStage` 是在投影端那 40 個裡；`staff`／`staffCount` 從後台紀錄的 `(han, at)` 認出來（同一次 `add` 的詞都是同一個 `at`）。詞庫本身不標記，`GET /api/central` 也看不出哪些是工作人員給的。
- `display`：沒設定過時給預設值 `{ mode: "full", black: 50, pot: 3, v: 0 }`。
- 8 個 Redis 指令：擋猜密碼的 MULTI 3 ＋ 一個 pipeline（`MGET` 8 個 key、`LRANGE xb:words 0 499`、`LRANGE xb:words:pending 0 29`、`ZTOP wordfreq 20`、`LRANGE xb:admin:log 0 99`）。

### `POST /api/admin`

`Content-Type: application/json`，body 最多 4 KB，`{ "action": "…", … }`。不是 JSON 415、太大 413、壞 JSON／不是物件／不認得的動作 400。Redis 連不上 503 `{ error: "茶山的詞庫暫時連不上，請稍後再試" }`。

| action | 請求 | 成功 | 其他 |
|---|---|---|---|
| `add` | `{ words: "茶 霧" \| ["茶","霧"] }`：用空白、逗號、頓號、分號、換行分開，去重；全部最多 300 個字 | 200 `{ ok, added: [{han,tailo,at}], rejected: [{text,problem,reason}], total, rev, room }` | 400 格式；413 超過 300 個字；409 `{ error: "待寫快滿了（留 5 個空位給觀眾），等投影幕寫掉幾個再送", room: 0, rejected }`（一個都沒加）；422 `{ error: "這些詞都不能用", rejected }` |
| `remove_preview` | `{ word }`（1–20 個字，和存進去時一樣 NFKC、去空白） | 200 `{ ok, word, entries, inPending, inSong, inRecent, songs, songsLeft }`（`songs`：投影幕現在輪流的首數；`songsLeft`：連用到它的歌一起撤下後還剩幾首） | 400 |
| `remove` | `{ word, dropSong?: boolean }` | 200 `{ ok, word, removed, freq, inSong, inRecent, songDropped, songsLeft }` | 400 |
| `drop_song` | `{ at }`（那首歌的 `at`，正數） | 200 `{ ok, where: "current" \| "recent" \| "archive" }` | 400；404 `{ error: "找不到這首歌（可能已經換掉了）" }`（也包括已經撤下過的） |
| `refresh` | `{}` | 200 `{ ok: true, generated: true, …同 GET /api/central }` | 202 `{ generating: true }`（有人正在寫，投影端也算）；409 `{ error: "詞庫裡還沒有詞，先給幾個詞" }`，或 `{ error: "寫好的歌用到剛拿掉的「X」，沒有放上去；可以再按一次", code: "removed_word" }`；429 15 秒內按過；500 `{ error: "這次沒寫成", reason, message, words?, cooldownS }`；503 `{ error: "精靈暫時休息中" }`（`SPIRIT_DISABLED=1` 或沒有 `ANTHROPIC_API_KEY`） |
| `display` | `{ mode: "full" \| "half", black?, pot? }` | 200 `{ ok, display: { mode, black, pot, v } }` | 400 `mode` 不對，或 `black`／`pot` 不是有限的數字 |
| `songs` | `{ offset?: 0, limit?: 20 }`（整數，limit 1–50） | 200 `{ ok, archive: […], archiveTotal, history? }` | 400 |

- **給字（`add`）和觀眾的詞走同一條路**：同一套檢查（NFKC、去掉空白、只收漢字、不雅詞名單、含「幹」「屎」的只收清單上的兩字詞——所以「目屎流」這類三個字以上的也不收），只是最多 **4 個字**（觀眾的茶葉最多 2 個；一句歌只有七個字 2／2／3，2026-12-01 審查：9 個字的詞放不進歌裡，投影端連續寫失敗、冷卻好幾分鐘，葉子也比觀眾的寬三倍）；一次最多 10 個詞，多的退回 `too_many`。存進 `xb:words` 的形狀和觀眾的一樣 `{ han, tailo（每個字取讀音表第一個，有一個字查不到就空）, mandarin: han, at }`，同樣進待寫（排在已經在等的觀眾的詞後面）、算進累計數、茶壺葉子和詞頻；投影端看起來完全一樣。全部的詞和一筆紀錄在同一個 MULTI（7n＋2 個指令）。`problem`：`empty`、`not_han`（只能寫漢字）、`too_long`（最多 4 個字）、`blocked`（這個詞不能上投影幕）、`too_many`（一次最多 10 個）、`no_room`（待寫快滿了）。
- **待寫的空位**：加之前先看 `LLEN xb:words:pending`；後台只給到 30 − 5（**留 5 個空位給觀眾**，後台給字和觀眾送詞剛好同時、或兩個工作人員同時給字時，也不會因為 `LTRIM 0 29` 把排最久的觀眾的詞擠掉）。空位比詞少就先收前面的，其他的退回 `no_room`；一個空位都沒有 → 409。
- **拿掉（`remove`）**：同 `tools/remove-word.js`，拿掉這個詞的全部（詞庫的每一筆、待寫、詞頻），詞庫版本加一，累計數不變。`dropSong: true` 時目前的歌與投影端輪流的之前幾首用到它的也一起撤下，撤下的 `at` 記進 `xb:central:dropped`。「用到」＝`wordsUsed` 裡有，或**兩個字以上的**詞原樣出現在歌詞裡（一個字的只看 `wordsUsed`：2026-12-01 審查時拿掉「水」把 9 首裡的 8 首都撤下了）。頁面上「一起撤下」預設不勾，勾了會說撤下後投影幕還剩幾首，一首都不剩時要按兩次。這個詞也記進 `xb:words:removed`（見下面「寫歌時撤下或拿掉」）。`history` 與 `archive` 留著（後台紀錄用，投影端不讀）。不能只拿掉其中一筆（分不出哪一筆是誰給的）。
- **撤下一首（`drop_song`）**：目前這首 → `DEL xb:central`（投影端改輪流之前的歌；沒有中央歌時 `due`，半分鐘內自己再寫一首；想馬上換就接著 `refresh`）；輪流的之前幾首 → 從 `recent` 拿掉；archive 裡更早的（最新的 200 首裡）→ 只記撤下。三種都把 `at` 記進 `xb:central:dropped`，詞庫版本加一（投影端才接受「這首不見了」）。投影端照 `dropped` 把自己壺裡的那首也拿掉，所以比伺服器的 10 首還早的歌也撤得掉。
- **寫歌時撤下或拿掉**（2026-12-01 審查：寫歌要 15–60 秒，存檔時照寫歌前讀的 `recent` 存，剛撤下的歌會跟著回來）：`runCentral` 存檔前再讀一次 `xb:central:dropped` 與 `xb:words:removed`（1 個指令）。撤下的歌從要存的 `recent`（和「上一首」）濾掉；寫好的歌用到 15 分鐘內拿掉的詞（`wordsUsed`，或兩個字以上的出現在歌詞裡）就不放上去：放掉鎖、不記失敗，`refresh` 回 409 `code: "removed_word"`，投影端那條路回 200 `generated: false`（還有待寫的詞就照樣 due，下一次再寫）。讀與寫之間還有幾毫秒的空隙（Redis 沒有比對後刪除），工作人員按鈕的速度碰不到。
- **馬上寫一首（`refresh`）**：`runCentral(store, { force: true })`。不看 `due`：不管距上一首 30 秒、有沒有待寫的詞、寫失敗後的冷卻；**但照樣要拿生成鎖**（投影端正在寫 → 202，等它寫好）。有待寫的詞時一樣最舊的 3 個（`solo` 時 1 個）一定要寫進去；沒有待寫的詞就從素材寫。詞庫和待寫都沒有詞 → 409，不拿鎖、不記失敗。成功照樣清掉失敗記錄；失敗和投影端那條路一樣記 `xb:central:fail`（冷卻加倍、怪詞），投影端自己的重試也跟著慢下來。不經過 `/api/central` 的每 IP 每分鐘 2 次（不然工作人員按一下就擋掉投影端），改用後台自己的 15 秒一次（全部工作人員共用）。失敗時回 `reason` 與給人看的 `message`：`service`（寫歌的服務連不上：金鑰、帳號、設定、程式出錯——再按也一樣，請找技術人員）、`busy`（太忙、連不上、時間不夠——等一下再按）、`word`（某個詞連續兩次放不進歌裡，已經從待寫拿掉，附 `words`）、`missing`（這次一定要用的詞沒寫進去，附 `words`）、`few`（詞庫不到 8 個不同的詞）、`retry`（其他，再按一次）。頁面只在還有待寫的詞時說「投影幕會自己再試」（沒有待寫的詞時投影端不會自己寫）。時間預算同 `/api/central`（110 秒）。投影端下一次輪詢（30 秒內）看到 `generating` 就放寫歌的動畫，寫好就倒茶。
- **版面（`display`）**：`black` 夾到 30–70、`pot` 夾到 0–120 並取整數；沒給的沿用目前的設定（第一次是 50／3）。`v` 是伺服器的時間，而且一定比上一次大。存進 `xb:stage:display`，`GET /api/central` 下一次就帶 `display`；開著的投影端 30 秒內（CDN 最多再晚 15 秒）不重新整理就換過去。網址參數優先（每個參數各自算）：網址有 `half=right`／`half=full` 就照網址的版面、有 `black`／`pot` 就照網址的數字，後台改不動那一台；`?demo` 不看後台。
- **以往的歌（`songs`）**：`archive` 第 `offset` 首起 `limit` 首（完整，附台羅）＋總數；最後一頁另外給 `history` 裡比 archive 最舊的還早的（只有四句漢字，archive 開始記之前的歌）。
- 後台紀錄：`add`、`remove`、`drop_song`、`refresh`（`ok`）、`display` 各記一筆到 `xb:admin:log`（盡力就好；`add` 與 `display` 和動作同一個 MULTI）。server log 只記動作名稱與數量（`{"spirit":"admin","action":"add","n":3}`），不記密碼、IP、詞。

## 投影端 `stage.html`（Artifact 格式頁面，同 `quiz.html` 的寫法；build-site 產生 `site/stage.html`，網址 `/stage`）

- 1920×1080 投影為主，也要能在一般筆電視窗正常顯示；拿掉茶樹，只留生成的歌詞。
- 版面：
  - 中間大大的四句歌詞，每個字下方有台羅；用到的觀眾詞用淡金色底標出，旁邊小字「來自觀眾」。
  - 歌詞下方一行白話翻譯、一行「參考：〈歌名〉」。
  - 側邊或底部是最近上傳的詞（台語＋台羅），新詞進來時從底部飄上來。
  - ~~角落放手機頁網址的 QR code~~（2026-11-25 拿掉，見下面「茶壺」：現場另外貼 QR code）。
- 動畫：
  - 新歌出現時，一句一句、一個字一個字浮現，台羅跟著字出現。
  - 生成中顯示精靈正在寫歌，旋轉的金色光點加一句「精靈正在把大家的詞寫成歌……」，舊歌淡出成半透明；繞著精靈的是這次一定要用的詞，再補上剛送來的詞。
  - 詞飄進畫面。
  - `prefers-reduced-motion` 時全部改成直接出現。
- 每 30 秒一次（`document.hidden` 時暫停，切回來馬上跑一次）。30 秒從這一次**開始**時算；這一次有 POST 就從 POST 的那一刻算，所以寫歌花的時間不會把節奏拖慢，新詞一直來時大約每 30 秒就有一首新歌：
  - `GET /api/central`；`due` 時呼叫一次 `POST /api/central`，期間顯示生成動畫，結束後重新 GET。新歌一到就馬上放（浮現動畫），蓋過正在輪流的舊歌。兩次 POST 至少隔 30 秒；被頻率限制擋下等 60 秒。
  - 新舊看 `rev`（CDN 會回舊快取）：rev 比手上的舊 → 整份不用；一樣 → 詞照伺服器、歌只往前走（`at`）；比較新 → 全部照伺服器，所以工作人員拿掉的詞跟著消失（就算是最新的那個），目前的歌被刪掉（`--drop-song`）就不再放它、改輪流之前的歌（印章寫「再唱」）。沒有 `rev` 的回應照以前（詞看最新的時間、歌看 `at`）。
  - 這 30 秒沒有新歌：換下一首之前的歌（輪流清單是目前這首＋`recent`，最多 10 首；只在畫面上換，不問伺服器、不呼叫精靈）。最新的一首印章寫「新歌」，之前的寫「再唱」。
  - 狀態說 `generating`（別台正在寫）或 POST 回 202：顯示寫歌動畫，改成每 8 秒 GET，等新歌出現；狀態說不在寫了（等了 20 秒以上，避開 CDN 的舊快取）或 150 秒到了就收起來。
  - 閒置多久都照樣每 30 秒 GET。
  - 頁尾顯示「還有 N 個詞等著寫進歌裡」；寫失敗時加上「精靈這次沒寫成，等一下會再試」，新歌來了（不管哪一台請的）、或已經沒有要再試的（沒有待寫的詞，也不是還在等第一首）就收起來。
  - 韻腳照 `song.rhymingLines` 標：第一組紅點；前二後二（`rhymePattern` 是 `AABB`）的第 3、4 句是綠圈，同手機。
  - 示範模式（`?demo`，或從本機檔案、預覽快照打開）的 3 首歌都要接受得了，標好 `rhymePattern`、`rhymingLines`，其中一首是前二後二。
- 配色延伸目前網站：夜晚茶山，深茶綠底、米白歌詞、金色點綴、朱紅印章；字型同 `index.html`（LXGW WenKai TC＋Noto Sans）。畫面上不寫「AI」。
- **後台選的版面**（2026-12-01）：`GET /api/central` 帶 `display`（後台設定過才有）時，投影端照它換全螢幕／右半邊、黑色區塊寬度、茶壺多久浮一次，**不重新整理頁面**（按 F 的全螢幕重新整理就掉了，要有人到投影機前按鍵）。
  - 網址優先、一個參數一個參數看：`?half=right`／`?half=full`（新的）鎖住版面；`?black`、`?pot` 各自鎖住自己的數字；網址沒有的照後台，後台沒設定過就是全螢幕、黑 50 %、3 分鐘。其他的 `half` 值（例如 `left`）＝照後台。`?demo`（和本機檔案、預覽快照）不看後台。原本的 `?half=right&black=40` 連結照舊。
  - 只收 `v` 比手上新的一份（CDN 的舊快取不會把版面換回去），收到就記在這台的 `localStorage`（`xb:stage:display`）：重新整理或重開投影機時，樣式表後面那一小段 script 在畫出任何東西以前就照它換好版面。
  - 換的時機：倒茶中、等著倒茶時先不換，之後每次 render 再看一次。只改黑色寬度／茶壺時間 → 直接換（歌照新的寬度重新縮放）；全螢幕 ↔ 右半邊 → 右半邊的狀態（茶壺浮著、計時器、等著的葉子）從頭來、`pot-up` 拿掉、「精靈正在……」的紙條搬到該在的地方，目前這首在新的版面上重新浮現一次。右半邊的 500 ms 計時只開一次，全螢幕時不跑。
  - 實測（本機，沒有 CDN）：按下「套用到投影幕」到投影端換好 14–23 秒；正式站加上 CDN 最多約 45 秒。

### 茶壺（2026-11-25，配合第三組概念「茶越泡越濃」，見 `../CONCEPT.md`）

只改投影端，伺服器不動。上面的規則照舊，以下幾點取代原本的版面：

- **一壺＝一場對褒**：預設每 20 分鐘一壺，從半夜 0 點起算（每小時的 :00、:20、:40 開場）。網址參數（給工作人員，畫面上不顯示）：`?every=20`（分鐘；`0` 不分壺、不倒數）、`?start=10:00`（從今天幾點起算）、`?show=5`（一場開始後放定稿幾分鐘；`0` 不放）、`?finale=4`（定稿最多放幾泡）。
- **整面橫幅，左邊大茶壺、右邊歌**（2026-11-25 第二版，使用者在「壺左上／歌左下／翻譯右」和「壺左／歌右」兩案中請我挑，挑了後者：16:9 左右分欄時歌詞字最大，倒茶的方向也順著往右）。頁首橫跨：標題＋倒數；左欄：「這一壺茶」＋葉子數＋茶色說明一行、下面整塊是大茶壺；右欄：歌（翻譯、參考歌在歌下面）。窄螢幕改成上下排，歌在上、壺在下。
- **玻璃茶壺**（取代「送上茶山的詞」清單與精靈光圈）：大茶壺占滿左欄（第三版，2026-11-25：使用者要「字不要跑出茶壺、塞多一點字、壺弄大占滿版面、茶杯平常不出現、QR code 與頁首副標拿掉」）。整個場景是一張 SVG（viewBox 400×280），壺身形狀寫在 `stage.html`「茶壺的形狀」那一段，外框、剪裁與葉子能排的寬度都從同一組曲線算。這一壺最新的詞（最多 40 片，＝伺服器給的數量）是葉子，一列一列排在茶面下：最新的在最上面一列中間（金色），越舊排得越下面、越淡；每列左右留玻璃厚度＋攪拌晃動的幅度，再用壺身剪裁，所以葉子不會跑出壺外。全部排得下就用最大的字，排不下先換小一號（16 → 14 → 12.5 → 11），還是排不下才捨掉最舊的。一個字的葉子 40 片都放得下，兩個字的 30 片以上。新詞從壺口落下、沉進茶裡。壺一開始就裝滿水，變的是茶色；茶色隨葉子數變濃（`1 − e^(−n/10)`，淡黃綠 → 琥珀 → 深茶色），歌的後面也暈著同樣的茶色。壺上方一行「這一壺茶　n 片葉子　茶色：清淡／清香／甘醇／濃郁 · 已經泡出 n 泡歌」。
- **精靈寫歌中＝加熱**：壺底下的火光一閃一閃、茶面晃動、葉子被攪著轉、熱氣變多；右邊的歌淡下去，中間寫「精靈正在把葉子泡成下一泡歌……」。放定稿時不加熱也不淡（歌手要看歌詞）。
- **新的一泡＝倒茶**（約 4.6 秒）：茶壺縮小到左邊（0.6 倍），右邊出現茶杯 → 壺繞著壺底右邊往右傾 34°，茶從壺嘴流進杯子、杯子滿起來；壺裡的茶面反著轉，所以傾斜時一直是水平的，倒的時候水面稍微降一點（`DRAIN`）。葉子浮在茶裡、和茶面一起反著轉：字一直是水平的，和壺同樣 0.8 秒漂到傾斜的壺身裡、降下來的茶面下（`layoutLeaves` 的 `tilted`；傾斜的壺裝得下的地方比較小，葉子縮成 0.66–1 倍，全部都排得下） → 壺擺正 → 壺放大回來、茶杯收起來。右邊的歌先淡著不換，壺擺正（約 3.5 秒）後才浮現新歌。第一次打開頁面的那首不倒。茶杯、茶流的位置由壺嘴傾下來的位置算出來（`pourGeometry`）。
- **葉子數**：伺服器只給最新 40 個詞，所以第一次看到這一壺時記下「累計上傳數 − 壺裡看得到的詞」當基準，之後用累計數相減；累計數變少（工作人員拿掉詞）就重新記基準。
- **第幾泡**：精靈寫的每一首，照寫好的時間歸進那一壺，是這壺的「第 n 泡」。印章寫「n泡」，歌名下寫「這壺的第 n 泡・剛泡好，時間」；歌的上面一排「第 1 泡、第 2 泡…」標出正在看的那泡（最多列 10 泡）。沒有新歌時只輪流這一壺的泡，不輪流上一壺的。伺服器只留 10 首，所以這台投影機把看過的歌存在 localStorage（`xb:stage:pots`，只留這一壺和前兩壺）；伺服器範圍裡被刪掉的歌也跟著拿掉。新的一壺還沒有歌時寫「新的一壺茶，剛開始泡」。
- **定稿**：一場開始後的前 `show` 分鐘，上一壺有歌就放「這一場，大家泡出的相褒歌」：上一壺最後 `finale` 泡，照順序排（3 泡以上分兩欄、先直後橫），每句漢字＋台羅、觀眾詞金色。這段時間精靈照樣在背後寫（寫好的歸新的一壺），但不顯示寫歌動畫，免得蓋住歌手要看的歌詞。
- **倒數**：頁首右邊「下一場對褒 mm:ss」，最後一分鐘變金色；一場開始的那幾分鐘是朱紅的「對褒時間・一起唱上一壺的歌」。
- 示範：`?demo=1` 這一壺 9 分鐘前開始泡；`?demo=full` 壺裡先有很多葉子（示範的詞有 24 個不同的）；`?demo=finale` 剛開場，放上一壺的定稿。

## 測試（`test/central.test.js`）

用記憶體版 store 與假模型：offer → 上傳 → 再上傳同一 offer 回 410；index 越界 400；詞超過 10 個字 422；`due` 的各種情況；鎖拿不到回 202；central 模式的歌沒用到 wordsUsed 的詞 → 檢查失敗；少了一定要用的詞 → 送回修正；重複開頭 → 檢查失敗；`GET /api/central` 剛好 3 個 Redis 指令；待寫的詞去重、最多 30 筆、寫好就拿掉；寫失敗只怪漏掉的詞（漏的是第 2 個詞時最前面的詞不會被拿掉）、同一個詞連續 2 次被怪就拿掉、沒漏詞的失敗改成只要求一個詞（API 出錯不算）；冷卻 30 秒起跳、最多 5 分鐘；recent 最多 9 首；ratelimit 失效時退回記憶體計數。投影端：`stage.html` 的「合併伺服器的狀態」那一段單獨拿出來跑（最新的詞被拿掉會消失、目前的歌被刪掉不再放、舊快取不用、提醒會收起來），計時從開始時算，示範的歌都接受得了。既有測試全過。

後台：`test/admin.test.js`（記憶體版 store、假模型、可以撥快的時鐘）：沒設定、太短或有中文的密碼一律 503；沒帶標頭 401 不算打錯；打錯 10 次／分鐘、30 次／小時就擋（猜對也擋、別的執行個體也擋、一小時的那種 Retry-After 3600、Redis 讀不到時用記憶體計數）；150 個同時送的猜測最多只比對 20 個、排在後面的對的密碼也是 429；網址帶查詢字串 400 不碰 Redis；log 裡沒有密碼與 IP；給字的切法、檢查、最多 4 個字、一次最多 10 個、留 5 個空位給觀眾（空位不夠先收前面的、沒有空位 409）、和觀眾的詞一樣出現在 `GET /api/central`；拿掉（一個字只看 wordsUsed、NFKC、撤下後剩幾首、dropped）與撤歌（目前的、輪流的、archive 裡的）；寫歌時撤下的歌不會跟著 recent 回來、寫好的歌用到剛拿掉的詞不放上去；馬上寫一首（不 due 也寫、鎖在 202、沒有詞 409、失敗記冷卻並附原因、15 秒一次）；版面的範圍（不收 0x30、1e1）與 `GET /api/central` 還是 3 個指令；archive 與分頁；狀態的形狀與 8 個指令。`test/central.test.js`：投影端的壺照 `dropped` 拿掉撤下的歌（伺服器範圍以外的也拿掉；伺服器一首都沒有時不清掉這台的紀錄）。
後台頁面：`test/admin-page.test.js`（Artifact 格式、noindex、密碼只走標頭與 sessionStorage、不用 innerHTML、觀眾頁面不連過來；「後台的小工具」那一段單獨拿出來跑：切詞和伺服器一樣、狀態藥丸、冷卻倒數、用到的詞、每一種「馬上寫」的回應；在暫存資料夾跑 build-site 包得出 `site/admin.html`）。投影端的版面：`test/stage-half.test.js`（`displayOptions` 的優先順序、`newerDisplay` 不收舊的、開頁時照這台存的那一份、倒茶中不換、不重新整理）。
