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
| `xb:words:rev` | counter | 詞庫的版本：送上一個詞、工作人員拿掉一個詞（`tools/remove-word.js`）就加一。投影端靠它分辨 CDN 的舊快取（見投影端） |
| `xb:wordfreq` | sorted set | 詞（han）→ 次數 |
| `xb:words:pending` | list（LPUSH，LTRIM 0 29） | 送上來、還沒寫進中央歌的詞（只存漢字）。同一個詞可以有好幾筆，讀的時候去重、留最早的位置；寫進歌裡就 LREM 掉 |
| `xb:central` | string（JSON） | 目前投影的歌：`{ song, wordsUsed, reference: {id,title}, at, startedAt, n }`（`startedAt` 是開始寫的時間，`n` 是第幾首） |
| `xb:central:recent` | string（JSON） | 目前這首之前的 9 首（新的在前），投影端輪流顯示；每首只留 `{ song: { title, lines: [{han,tailo}], translation, rhyme, rhymePattern, rhymingLines }, wordsUsed, reference, at }` |
| `xb:central:history` | list，LTRIM 0 49 | 過去的中央歌（只存四句漢字與時間），用來避免重複開頭 |
| `xb:central:lock` | string，NX EX 150 | 生成鎖 |
| `xb:central:fail` | string（JSON），EX 3600 | 上次寫失敗：`{ fails, n, at, until, blame, solo }`（`blame`：詞 → 連續被怪幾次；`solo`：下一次只要求最舊的一個詞）；寫成功就刪掉 |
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
  "words": [ { "han", "tailo", "mandarin", "at" } … 最新 24 個 ], "total": 123, "rev": 57,
  "pending": ["茶", "霧"], "generating": false, "due": true }
```
- `pending`：等著寫進歌裡的詞，最舊的在前、去重；不雅詞名單上、超過 10 個字的不算。
- `rev`：詞庫的版本（`xb:words:rev`，沒有就是 0）。和目前的歌在同一個 MGET 裡讀，所以 rev 比較舊的回應，裡面的歌也一定不比較新。
- `generating`：生成鎖在（有人正在寫）。
- `due`（該寫新歌）：有待寫的詞，而且距上一首**開始寫**（`startedAt`，舊紀錄沒有就用 `at`）至少 25 秒（30 秒減 5 秒誤差）。還沒有任何中央歌時，有待寫的詞或累計上傳數 ≥ 1 就算。生成鎖在、寫失敗後的冷卻中一律不 due。
- 回應 header：`Cache-Control: public, s-maxage=5, stale-while-revalidate=10`。
- 3 個 Redis 指令（一個 pipeline）：`MGET xb:central xb:central:fail xb:words:total xb:central:lock xb:central:recent xb:words:rev`、`LRANGE xb:words 0 23`、`LRANGE xb:words:pending 0 29`。

### 每次輪詢花幾個 Redis 指令

| 情況 | 指令數 |
|---|---|
| 投影端 GET（每 30 秒一次；CDN 快取 5 秒，一台投影端幾乎每次都打到函式） | 3 |
| 沒有新詞的 30 秒 | 3（只有 GET；換舊歌是投影端自己做，不花指令、不呼叫精靈） |
| 有新詞、寫一首新歌（POST） | 讀狀態 3 ＋ SET NX 1 ＋ 讀素材 6 ＋ 存歌 6＋用到的詞數（MULTI，含放鎖）＋ 回新狀態 3，用 2–4 個詞時是 21–23；投影端之後再 GET 一次 3 |
| POST 時不 due | 3 |
| POST 時拿不到鎖 | 4 |
| 寫失敗 | 讀狀態 3 ＋ SET NX 1 ＋ 讀素材 6 ＋ 記失敗與放鎖 2（每拿掉一個詞加 1），共 12 起 |
| 送一個詞（`POST /api/word`） | GETDEL 1 ＋ MULTI 7 |

投影端閒置時也照樣每 30 秒 GET 一次（使用者的決定：每 30 秒檢查有沒有新的字）。一台投影端整天開著：每 30 秒 3 個，一小時約 360 個、一天約 8,640 個。

## `POST /api/central`

觸發生成（投影端在 `due` 時呼叫）：
- 重算 `due`（這裡不看生成鎖，交給下一步）；不 due → 回目前狀態（200，`generated: false`）。
- `SET xb:central:lock NX EX 150` 拿不到 → 回 202 `{ generating: true }`。拿到之後和素材一起再讀一次狀態，已經不 due（別台剛寫好）就放鎖、回目前狀態。
- 生成：用 `lib/spirit/compose.js` 的同一套流程，但模式是 `central`：
  - **一定要用的詞**：最舊的 3 個待寫詞（不到 3 個就全部），在第一則訊息標【一定要用】；上一次沒漏詞卻寫失敗（`xb:central:fail` 的 `solo`）時只要最舊的 1 個，寫成功就恢復 3 個。歌裡少了任何一個，`checkCentral` 判成格式錯（`used`，fatal，`detail: { required, inLyrics: false }`；寫進歌詞卻沒填 used 是 `inLyrics: true`），送回修正。
  - 素材：最新 16 個詞＋最常被上傳的 8 個（去重）；一定要用的詞不在裡面就補在最後。精靈挑 2–4 個詞織進歌裡（有 3 個一定要用時是 3–4 個），回 `wordsUsed`（必須真的出現在四句漢字裡，`check.js` 要檢查）。
  - 參考歌：`lib/spirit/central.js` 的 `CENTRAL_REFERENCES`（先由程式選：坪林、reference_ok、有一段四句全押韻、types 盡量不同，取 8 首；之後評分系統可以改這份名單）。每次輪流換一首：依累計的序號取模（`xb:central` 的 `n`；上次寫失敗時用 `xb:central:fail` 的 `n`，所以寫失敗也往下輪；都沒有時才用 history 的長度）。
  - 避免重複：把最近 5 首中央歌的四句給精靈看，要求開頭不同；`check.js` 加檢查：第一句不得與最近 20 首中央歌的任何一句相同、任何一句不得與最近 20 首完全相同。
- 成功（一個 MULTI）：SET `xb:central`、SET `xb:central:recent`（上一首排到最前面，最多 9 首）、LPUSH／LTRIM history、DEL fail、`wordsUsed` 的每個詞從待寫 LREM 掉（不只一定要用的那幾個：歌裡用到別的待寫詞，送那個詞的人也看到了）、DEL lock，回新狀態。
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

## 投影端 `stage.html`（Artifact 格式頁面，同 `quiz.html` 的寫法；build-site 產生 `site/stage.html`，網址 `/stage`）

- 1920×1080 投影為主，也要能在一般筆電視窗正常顯示；拿掉茶樹，只留生成的歌詞。
- 版面：
  - 中間大大的四句歌詞，每個字下方有台羅；用到的觀眾詞用淡金色底標出，旁邊小字「來自觀眾」。
  - 歌詞下方一行白話翻譯、一行「參考：〈歌名〉」。
  - 側邊或底部是最近上傳的詞（台語＋台羅），新詞進來時從底部飄上來。
  - 角落放手機頁網址的 QR code，加一句「掃描，讓精靈為你唱一首」。QR 用 cdnjs 上固定版本的 `qrcode-generator`（例如 1.4.4）。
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

### 茶壺（2026-11-25，配合第三組概念「茶越泡越濃」，見 `../CONCEPT.md`）

只改投影端，伺服器不動。上面的規則照舊，以下幾點取代原本的版面：

- **一壺＝一場對褒**：預設每 20 分鐘一壺，從半夜 0 點起算（每小時的 :00、:20、:40 開場）。網址參數（給工作人員，畫面上不顯示）：`?every=20`（分鐘；`0` 不分壺、不倒數）、`?start=10:00`（從今天幾點起算）、`?show=5`（一場開始後放定稿幾分鐘；`0` 不放）、`?finale=4`（定稿最多放幾泡）。
- **整面橫幅，左邊大茶壺、右邊歌**（2026-11-25 第二版，使用者在「壺左上／歌左下／翻譯右」和「壺左／歌右」兩案中請我挑，挑了後者：16:9 左右分欄時歌詞字最大，倒茶的方向也順著往右）。頁首橫跨：標題＋倒數；左欄：「這一壺茶」、大茶壺、壺下是茶色說明與 QR code；右欄：歌（翻譯、參考歌在歌下面）。窄螢幕改成上下排，歌在上、壺在下。
- **玻璃茶壺**（取代「送上茶山的詞」清單與精靈光圈）：這一壺最新的 11 個詞是葉子，新詞從壺口上方飄落；最新的浮在茶面中間（金色），越舊沉得越深、越淡。壺一開始就裝滿水，變的是茶色；茶色隨葉子數變濃（`1 − e^(−n/10)`，淡黃綠 → 琥珀 → 深茶色），歌的後面也暈著同樣的茶色。壺下寫「茶色：清淡／清香／甘醇／濃郁・泡出 n 泡歌」，右上角是這壺的葉子數。
- **精靈寫歌中＝加熱**：壺底下的火光一閃一閃、茶面晃動、葉子被攪著轉、熱氣變多；右邊的歌淡下去，中間寫「精靈正在把葉子泡成下一泡歌……」。放定稿時不加熱也不淡（歌手要看歌詞）。
- **新的一泡＝倒茶**：壺繞著壺底右緣往右傾 25°（葉子跟著），茶從壺嘴流進右下的茶杯、杯子滿起來；右邊的歌先淡著不換，約 2.3 秒倒完才浮現新歌，壺再回正。第一次打開頁面的那首不倒。杯子留著這泡的茶，下一次加熱時先倒掉。
- **葉子數**：伺服器只給最新 24 個詞，所以第一次看到這一壺時記下「累計上傳數 − 壺裡看得到的詞」當基準，之後用累計數相減；累計數變少（工作人員拿掉詞）就重新記基準。
- **第幾泡**：精靈寫的每一首，照寫好的時間歸進那一壺，是這壺的「第 n 泡」。印章寫「n泡」，歌名下寫「這壺的第 n 泡・剛泡好，時間」；歌的上面一排「第 1 泡、第 2 泡…」標出正在看的那泡（最多列 10 泡）。沒有新歌時只輪流這一壺的泡，不輪流上一壺的。伺服器只留 10 首，所以這台投影機把看過的歌存在 localStorage（`xb:stage:pots`，只留這一壺和前兩壺）；伺服器範圍裡被刪掉的歌也跟著拿掉。新的一壺還沒有歌時寫「新的一壺茶，剛開始泡」。
- **定稿**：一場開始後的前 `show` 分鐘，上一壺有歌就放「這一場，大家泡出的相褒歌」：上一壺最後 `finale` 泡，照順序排（3 泡以上分兩欄、先直後橫），每句漢字＋台羅、觀眾詞金色。這段時間精靈照樣在背後寫（寫好的歸新的一壺），但不顯示寫歌動畫，免得蓋住歌手要看的歌詞。
- **倒數**：頁首右邊「下一場對褒 mm:ss」，最後一分鐘變金色；一場開始的那幾分鐘是朱紅的「對褒時間・一起唱上一壺的歌」。
- 示範：`?demo=1` 這一壺 9 分鐘前開始泡；`?demo=finale` 剛開場，放上一壺的定稿。

## 測試（`test/central.test.js`）

用記憶體版 store 與假模型：offer → 上傳 → 再上傳同一 offer 回 410；index 越界 400；詞超過 10 個字 422；`due` 的各種情況；鎖拿不到回 202；central 模式的歌沒用到 wordsUsed 的詞 → 檢查失敗；少了一定要用的詞 → 送回修正；重複開頭 → 檢查失敗；`GET /api/central` 剛好 3 個 Redis 指令；待寫的詞去重、最多 30 筆、寫好就拿掉；寫失敗只怪漏掉的詞（漏的是第 2 個詞時最前面的詞不會被拿掉）、同一個詞連續 2 次被怪就拿掉、沒漏詞的失敗改成只要求一個詞（API 出錯不算）；冷卻 30 秒起跳、最多 5 分鐘；recent 最多 9 首；ratelimit 失效時退回記憶體計數。投影端：`stage.html` 的「合併伺服器的狀態」那一段單獨拿出來跑（最新的詞被拿掉會消失、目前的歌被刪掉不再放、舊快取不用、提醒會收起來），計時從開始時算，示範的歌都接受得了。既有測試全過。
