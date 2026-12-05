# 中央詞庫與投影端規格（第三階段）

> **2026-12-04：舊頁面與網址拿掉了。** 原本 `/` 的精靈首頁（版本 A、B，`spirit.html`、`/api/spirit`）、`/tree` 茶樹（`index.html`）、`/quiz` 測驗（`quiz.html`）、`/duet` 對褒（版本 C、D，`duet.html`；`/api/duet` 的 GET 與 `spirit`、`chain` 玩法）、`/demo` 試玩入口（`demo.html`）都刪了。現在只剩 `/meet`（手機遊戲，版本 E）、`/stage`（前台，投影端）、`/admin`（後台）和只在本機的 `/lab`（精靈實驗室）；`/` 暫時轉到 `/meet`。這份文件裡寫到那些舊頁面的段落只留作紀錄。觀眾的詞現在都從手機遊戲（`/meet`：`/api/duet` 給的 offer、`/api/word` 的 `text`）送上來，工作人員也可以在後台給字；投影端與後台的規格照舊。

建立在第二階段（`SPIRIT-SPEC.md`、`lib/spirit/*`、`api/spirit.js`）之上。資料庫是 Upstash Redis，環境變數已在 Vercel：`KV_REST_API_URL`、`KV_REST_API_TOKEN`（三個環境都有）。用 `@upstash/redis`（`new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN })`）與 `@upstash/ratelimit`。所有 Redis 存取集中在 `lib/spirit/store.js`，測試時注入假的 store（記憶體版，同一個介面）。

## 不存個人資料

Redis 只存觀眾選上傳的那一個詞與時間；不存表單答案、IP、年紀、性別。頻率限制的 key 用 IP 的雜湊（SHA-256 前 16 碼）。

## Key

| key | 型別 | 內容 |
|---|---|---|
| `xb:offer:<offerId>` | string（JSON），EX 3600 | `/api/spirit` 產生的 3 個詞；上傳一次後刪除 |
| `xb:words` | list（LPUSH，LTRIM 0 499） | `{"han","tailo","mandarin","at","showAt"?}`（JSON）。觀眾送的詞有 `showAt`（`at`＋15 秒）：在那之前只有後台看得到（可以取消），投影端的 `words`、`pending`、`total`、`due` 與寫歌的素材都當它還沒送來（讀的時候照現在的時間濾，不多存東西）。後台給的詞與以前的詞沒有 `showAt`，馬上看得到。觀眾、工作人員寫的華語詞換成台語詞再存（見下面「華語詞換成台語詞」）：`han`、`tailo` 是台語詞的，`mandarin` 是原本寫的；其他的詞 `mandarin` 和 `han` 一樣 |
| `xb:words:total` | counter | 累計上傳數（後台「取消」與「拿掉」還在等的詞時 `DECRBY`；讀的時候再扣掉還在等的筆數） |
| `xb:words:rev` | counter | 詞庫的版本：送上一個詞、工作人員給詞或拿掉一個詞（後台或 `tools/remove-word.js`）、後台撤下一首歌就加一。投影端靠它分辨 CDN 的舊快取（見投影端） |
| `xb:wordfreq` | sorted set | 詞（han）→ 次數 |
| `xb:words:pending` | list（LPUSH，LTRIM 0 29） | 送上來、還沒寫進中央歌的詞（只存漢字）。同一個詞可以有好幾筆，讀的時候去重、留最早的位置；寫進歌裡就 LREM 掉 |
| `xb:central` | string（JSON） | 目前投影的歌：`{ song, wordsUsed, reference: {id,title}, at, startedAt, n }`（`startedAt` 是開始寫的時間，`n` 是第幾首） |
| `xb:central:recent` | string（JSON） | 目前這首之前的 9 首（新的在前），投影端輪流顯示；每首只留 `{ song: { title, lines: [{han,tailo}], translation, rhyme, rhymePattern, rhymingLines }, wordsUsed, reference, at }` |
| `xb:central:history` | list，LTRIM 0 49 | 過去的中央歌（只存四句漢字與時間），用來避免重複開頭 |
| `xb:central:lock` | string，NX EX 150 | 生成鎖（值是開始寫的時間；後台「清空重新開始」清空的那幾秒也拿著它，值是 `reset`） |
| `xb:central:fail` | string（JSON），EX 3600 | 上次寫失敗：`{ fails, n, at, until, blame, solo }`（`blame`：詞 → 連續被怪幾次；`solo`：下一次只要求最舊的一個詞）；寫成功就刪掉 |
| `xb:central:archive` | list，LTRIM 0 499 | 每一首寫好的中央歌（`recent` 的形狀＋`n`、`startedAt`，附台羅），新的在前，最多 500 首；和存歌同一個 MULTI。後台「以往的歌」用，投影端不讀。第 0 筆就是目前這首 |
| `xb:stage:display` | string（JSON），不過期 | 後台選的投影幕版面 `{ mode: "full"|"half", black（30–70）, pot（分鐘 0–120）, v（設定的時間，一定比上一次大） }` |
| `xb:admin:log` | list，LTRIM 0 99 | 後台做過的事 `{ act, words?, mode?, ok?, at }`（不存 IP、不存密碼）；後台靠 `add` 這幾筆的 `(han, at)` 認出哪些詞是工作人員給的（詞庫本身不標記） |
| `xb:central:dropped` | string（JSON），不過期 | 後台撤下的歌的 `at`（數字陣列，新的在前，最多 100 個）。`GET /api/central` 帶給投影端（`dropped`），投影端把自己 localStorage 壺裡的那幾首也拿掉；寫歌存檔前也照它把 `recent` 再濾一次 |
| `xb:words:removed` | string（JSON），不過期 | 最近拿掉的詞 `[{ han, at, only? }]`（新的在前，最多 60 個；2026-12-05 從 30 改成 60：後台一次最多拿掉 50 個，全部都要記得下；寫的時候順便丟掉過了 2 小時的，才不會把還在擋的擠掉）。寫好的歌存檔前，15 分鐘內拿掉的詞出現在歌裡（`wordsUsed`，或兩個字以上的出現在歌詞裡）就不放上去；2 小時內觀眾再送也不收，`only: "song"` 的除外（一次拿掉時沒勾「兩小時內觀眾再送這些詞也不收」，只擋正在寫的歌） |
| `xb:admin:try:<h>` | counter，EX 60 | 這個 IP 一分鐘內帶密碼的請求數（對的錯的都算，比對之前就先加） |
| `xb:admin:bad:m:<h>`、`xb:admin:bad:h:<h>` | counter，EX 60／EX 3600 | 後台密碼打錯的次數（`h` 是 IP 的 HMAC，同頻率限制） |
| `xb:admin:refresh` | string，NX EX 15 | 後台「馬上寫一首」剛按過（全部工作人員共用） |
| `xb:reset` | string（JSON），不過期 | 後台最近一次「清空重新開始」`{ at, songsAt, wordsAt, backup }`（2026-12-05）。`songsAt`／`wordsAt` 是最近一次清掉歌、清掉詞的時間（沒清過是 0；只清一邊時另一邊沿用上一次的）。`GET /api/central` 在原本的 MGET 裡一起讀（還是 3 個指令）、帶給投影端 `reset`；寫歌讀素材時、存檔前都讀它（兩次不一樣就不放上去） |
| `xb:admin:reset` | string，NX EX 60 | 後台「清空重新開始」剛按過（全部工作人員共用：兩個人同時按只會清一次） |
| `xb:backup:<id>`、`xb:backup:<id>:<原本的 key>` | string／list，EX 30 天 | 清空前的備份（見「清空重新開始」）。`<id>` 是 `<毫秒>-<6 個十六進位字>` |
| `xb:sing` | string（JSON），不過期 | 演唱者字卡（`/sing`）的歌單 `{ rev, updatedAt, order, custom, stage }`（2026-12-06；`lib/spirit/sing.js`，見「演唱者字卡的歌單」）。沒有就是書上的六首。「清空重新開始」不清它 |
| `xb:sing:lock` | string，NX EX 5 | 改歌單的短鎖（讀→改→寫之間別的工作人員不會蓋掉） |
| `xb:rl:*` | ratelimit | `@upstash/ratelimit` 用 |

## 改 `api/spirit.js`

- 頻率限制改用 `@upstash/ratelimit`（滑動視窗）。活動現場大家共用同一個 Wi-Fi，IP 會相同，所以以手機為單位：請求帶 `X-Spirit-Device`（手機存在 localStorage 的隨機 id）時，每支手機每分鐘 3 次、每小時 20 次，另外同一個 IP 每分鐘總共最多 10 次、每小時最多 60 次（手機 id 是手機自己給的，換 id 就能繞過單機限制，所以 IP 的每分鐘上限一定要有）；手機頁 `spirit.html` 要在第一次載入時產生 id 存進 localStorage，每次呼叫 `/api/spirit` 帶上 `X-Spirit-Device`；沒帶這個 header 就照 IP 每分鐘 3 次、每小時 20 次。Redis 連不上時退回原本的記憶體計數，不要讓生成失敗。
- 生成成功後，把 3 個詞存到 `xb:offer:<offerId>`（offerId 用 `crypto.randomUUID()`），`result` 加上 `offerId`。存失敗時照樣回歌，只是 `offerId` 為 null（手機端就不顯示上傳）。

## `POST /api/word`

請求：`{ "offerId": "…", "index": 0 }`。
- 取 `xb:offer:<offerId>`；不存在或過期 → 410 `{ error: "這組詞已經上傳過或過期了" }`。`index` 不是 0–2 → 400。
- 刪除 offer（GETDEL 或 GET+DEL），LPUSH 該詞到 `xb:words`、LTRIM、INCR total、ZINCRBY wordfreq、LPUSH 到 `xb:words:pending`、LTRIM、INCR `xb:words:rev`（同一個 MULTI，7 個指令）。
- 詞最多 10 個字（空白不算，和觀眾自己打的答案一樣）；超過 → 422 `{ error: "這個詞太長了（最多 10 個字），請換一個" }`。在不雅詞名單上（觀眾模式：拆字、符號、注音、英文、簡體都看）→ 422 `{ error: "這個詞不能送上茶山，請換一個" }`。投影幕的字型畫不出來（`lib/spirit/glyphs.js`）→ 422 `{ error: "這個詞投影幕顯示不出來，請換一個" }`（茶葉是「這個字投影幕顯示不出來，請換一個字」）。都把 offer 放回去，可以改挑別的詞。
- **先等 15 秒才上投影幕**（2026-12-03 使用者：工作人員要來得及拿掉）：存進 `xb:words` 的那一筆多一個 `showAt: at + 15000`（`WORD_HOLD_MS`；環境變數 `SPIRIT_WORD_HOLD_S` 0–120 秒可以改）。指令一樣是 7 個的 MULTI、沒有新的 key。
- 回 `{ ok: true, word, total, holdS }`（`holdS`：等幾秒）。
- **華語詞換成台語詞**（2026-12-05 使用者：「上傳是中文然後不是台語」）：茶葉的 `text`（和後台給的字）整個詞剛好在 `lib/spirit/taigi-words.js` 的對照表裡，就換成台語詞再存——開心 → 歡喜 huann-hí、喜歡 → 佮意 kah-ì、漂亮 → 媠 suí、今天 → 今仔日 kin-á-ji̍t。表照教育部《臺灣台語常用詞辭典》的華語對照整理（約 260 條；本身就是辭典詞目、意思一樣的華語詞不換，例如快樂、幸福、可愛；簡體字和甚麼、哪裏這類異體字也查得到）。寫歌檢查的華語詞（`lib/spirit/mandarin.js` 兩個字以上的，連簡體寫法）一定在表裡：覺得 → 感覺 kám-kak、那樣 → 彼款、這個 → 這个、那個 → 彼个、他們／她們 → 怹 in——不然投影幕上是華語詞，下一首歌又非用它不可，`check.js` 一定挑出 `mandarin_word`。表裡沒有的「…們」去掉「們」再查（人們 → 人、孩子們 → 囡仔）；只有「們」（們、們們）不收（422），去掉「們」以後也要過得了檢查（「屁們」422）。寫的本來就是表裡的台語詞（這个、歡喜）不算換過，台羅照表。檢查（1–2 個漢字、不雅詞、字型）照觀眾寫的字；換成的詞可以到 3 個字。存的那一筆 `han`、`tailo` 是台語詞的，`mandarin` 是觀眾寫的（寫歌時當華語意思給精靈看），所以回應的 `word` 是 `{ han: "歡喜", tailo: "huann-hí", mandarin: "開心", at, showAt }`：手機看 `word.mandarin !== word.han` 就知道換過。投影端、待寫、去重、拿掉、取消都只看台語詞；工作人員 2 小時內拿掉、取消過的詞，換過的台語詞或觀眾寫的那個有一個是就不收（拿掉「歡喜」以後送「開心」也 422）。
- 每 IP 每分鐘 10 次。

## `GET /api/central`

回投影端需要的全部狀態（一次請求）：
```json
{ "song": { … } | null, "wordsUsed": ["茶", "霧"], "reference": { "id", "title" }, "at": 1700000000000,
  "recent": [ { "song", "wordsUsed", "reference", "at" } … 之前的 9 首，新的在前 ],
  "words": [ { "han", "tailo", "mandarin", "at" } … 最新 40 個（STAGE_WORDS，2026-11-25 從 24 改成 40，配合茶壺放得下的葉子數） ], "total": 123, "rev": 57,
  "pending": ["茶", "霧"], "generating": false, "due": true,
  "display": { "mode": "half", "black": 50, "pot": 3, "v": 1700000000000 },
  "dropped": [1700000000000], "nextAt": 1700000015000, "dueAt": 1700000120000,
  "reset": { "at": 1700000000000, "songsAt": 1700000000000, "wordsAt": 0 } }
```
- **觀眾剛送來、還在等的詞（`showAt` > 現在）不在 `words`、`pending` 裡，`total` 也不算它們**；只是在等的詞不會讓 `due` 變成 true，也不會被寫進歌裡。`pending` 的一個詞，GET 讀到的那 40 筆裡有它、而且每一筆都還在等，才當它在等（之前已經上去過的同一個詞再送一次，照樣算待寫）；那 40 筆裡沒有它就當看得到（舊的）。超過 40 個觀眾詞在 15 秒內湧進來時，這一條可能讓某個在等的詞提早出現在 `pending`（只有 `pending`；`words` 一定對，寫歌讀全部 500 筆，歌不受影響），可以接受。
- `nextAt`：**有觀眾的詞在等才有**，最早的那一個什麼時候上投影幕（毫秒；不帶是哪個詞）。投影端可以在 `nextAt` + 1 秒、+ 7 秒各問一次（CDN 快取 5 秒＋SWR），不用等下一次 30 秒的輪詢；網址照樣不能帶查詢字串。詞從在等變成看得到時 `rev` 不變（投影端「rev 一樣 → 詞照伺服器」的規則本來就收）。CDN 的回應是在某個時間算出來的，只列那時已經到了 `showAt` 的詞，所以快取**只會讓詞晚一點出現、不會提早**。
- 存起來的歌（目前這首與 `recent`）的歌名、歌詞、白話翻譯碰到不雅詞名單，或有字型畫不出來的字，讀的時候就濾掉（之後才加進名單的詞也算）；目前這首被濾掉時 `song` 是 null、`due` 照「還沒有中央歌」算，投影端會再寫一首。投影端存歌之前也照同樣的規則再看一次，有問題就不放上去（放鎖、不記失敗，`refresh` 回 409 `code: "gate"`）。
- `pending`：等著寫進歌裡的詞，最舊的在前、去重；不雅詞名單上、超過 10 個字的不算。
- `rev`：詞庫的版本（`xb:words:rev`，沒有就是 0）。和目前的歌在同一個 MGET 裡讀，所以 rev 比較舊的回應，裡面的歌也一定不比較新。
- `generating`：生成鎖在（有人正在寫）。
- `due`（該寫新歌）：有待寫的詞，而且距上一首**開始寫**（`startedAt`，舊紀錄沒有就用 `at`）至少 **2 分鐘**減 5 秒誤差（1:55；2026-12-04 從 30 秒改的，見下面「兩分鐘一首」）。間隔是 `lib/spirit/central.js` 的 `DUE.gapMs`，環境變數 `SPIRIT_CENTRAL_GAP_S`（整數秒，小於 30 當 30、大於 600 當 600；不是整數就用預設 120）可以改，不用改程式。還沒有任何中央歌時（第一首、目前這首被撤下），有待寫的詞或累計上傳數 ≥ 1 就算（馬上寫）。生成鎖在、寫失敗後的冷卻中一律不 due（冷卻可能讓下一首晚過兩分鐘，可以接受）。沒有待寫的詞就一直不 due：投影端自己輪流之前的歌。
- `dueAt`：**有待寫的詞、已經有中央歌、沒有人正在寫時才有**，下一首最早什麼時候開始寫（毫秒）＝ 上一首開始寫 ＋ 間隔；寫失敗後的冷卻（`fail.until`）更晚就照冷卻（`dueAtOf`）。用 GET 本來就讀到的資料算，不多花 Redis 指令。`due` 的門檻比它早 5 秒，所以伺服器到了 `dueAt` 一定已經 due。投影端在 `dueAt` ＋ 1 秒多問一次（見「投影端」的「兩分鐘一首」）。
- `display`：後台選的投影幕版面（`xb:stage:display`）。**後台設定過才有這個欄位**（沒設定過就沒有，投影端照網址或預設的全螢幕）。`v` 是設定的時間，投影端只接受比手上的新的（CDN 的舊快取不會把版面改回去）。
- `dropped`：後台撤下的歌的 `at`（`xb:central:dropped`）。**撤下過才有這個欄位**。投影端照它把自己 localStorage 壺裡的那幾首也拿掉（伺服器只留最新 10 首，更早撤下的歌只能靠它）。
- `reset`：後台最近一次「清空重新開始」（`xb:reset`，不帶備份的 id）。**清空過才有這個欄位**。投影端記著自己處理到哪一次（localStorage 的 `xb:stage:reset`），看到 `at` 比較新的才處理一次：`songsAt` 比較新 → 自己壺裡（`xb:stage:pots`）`songsAt` 以前的歌全部拿掉、撤下的紀錄清掉、歌紙從最新的一泡看起（沒有歌就是空的「新的一壺茶」）；`wordsAt` 比較新 → 每一壺的葉子數基準忘掉（照新的累計數重新記，從 0 算起），左下的葉子整批淡掉。清空時詞庫版本加一，CDN 的舊快取不會把舊的帶回來。這台清空時關著也一樣：下次打開看到的就是比它處理過的新的 `reset`，之後寫的歌（`at` 比 `songsAt` 晚）照樣留著。
- 回應 header：`Cache-Control: public, s-maxage=5, stale-while-revalidate=10`。
- 3 個 Redis 指令（一個 pipeline）：`MGET xb:central xb:central:fail xb:words:total xb:central:lock xb:central:recent xb:words:rev xb:stage:display xb:central:dropped xb:reset`、`LRANGE xb:words 0 79`、`LRANGE xb:words:pending 0 29`。版面、撤下的歌與清空的時間放在同一個 MGET 裡（MGET 多讀幾個 key 還是算 1 個指令），所以還是 3 個。

### 每次輪詢花幾個 Redis 指令

| 情況 | 指令數 |
|---|---|
| 投影端 GET（每 30 秒一次；CDN 快取 5 秒，一台投影端幾乎每次都打到函式） | 3 |
| 投影端在 `nextAt`、`dueAt` 多問的那幾次（觀眾的詞剛上去、下一首可以寫了；`dueAt` 那次 CDN 還說不 due 最多再問 2 次） | 每次 3（打到 CDN 快取就是 0）；兩分鐘一首時一小時多十幾到幾十次 |
| 沒有新詞的 30 秒 | 3（只有 GET；換舊歌是投影端自己做，不花指令、不呼叫精靈） |
| 有新詞、寫一首新歌（POST；最快兩分鐘一次） | 讀狀態 3 ＋ SET NX 1 ＋ 讀素材 6 ＋ 存檔前再看撤下的歌與拿掉的詞 1 ＋ 存歌 8＋用到的詞數（MULTI，含 archive 與放鎖）＋ 回新狀態 3，用 10–14 個詞時是 32–36；投影端之後再 GET 一次 3 |
| POST 時不 due | 3 |
| POST 時拿不到鎖 | 4 |
| 寫失敗 | 讀狀態 3 ＋ SET NX 1 ＋ 讀素材 6 ＋ 記失敗與放鎖 2（每拿掉一個詞加 1），共 12 起 |
| 送一個詞（`POST /api/word`） | GETDEL 1 ＋ MULTI 7 |
| 後台開著（`GET /api/admin`，每 5 秒；有詞在等、寫歌時 2 秒；看不到分頁時暫停） | 9（擋猜密碼的 MULTI 3：SET NX、INCR、MGET ＋ 狀態 5 ＋ 演唱者字卡的歌單 1：`GET xb:sing`），每 5 秒一次時一小時約 6,500 個 |
| 演唱者字卡（`GET /api/sing`，每台每 10 秒） | 1，一台一小時約 360 個 |
| 後台改歌單（`sing_*`） | 擋猜密碼 3 ＋ SET NX 1（短鎖）＋ GET 1 ＋ MULTI 4（SET、紀錄 2、DEL 鎖）；`sing_add_stage` 另外讀歌單 1 ＋ 找那一首 1–3（MGET、archive 最多兩段 LRANGE） |
| 後台給 n 個詞（`add`） | 擋猜密碼 3 ＋ LLEN 1 ＋ MULTI 7n＋2（紀錄） |
| 後台馬上寫一首（`refresh`） | 擋猜密碼 3 ＋ SET NX 1（15 秒只能按一次）＋ 同上面寫一首新歌（不 due 也寫）＋ 紀錄 2 |
| 後台密碼打錯 | 一個 MULTI 7（上面的 3 ＋ 打錯的計數 4） |
| 後台清空重新開始（`reset`，很少按） | 擋猜密碼 3 ＋ SET NX 2（60 秒鎖、生成鎖）＋ 讀 4–6（MGET、清單、次數）＋ archive 每 100 首 1 ＋ 備份每段 2（RPUSH＋EXPIRE）＋ 次數 1 ＋ 目錄 1 ＋ 清（MULTI，DEL 5–10 ＋ INCR ＋ SET ＋ 紀錄 2 ＋ DEL 生成鎖）；歌和詞全清、archive 500 首時約 40 |

投影端閒置時也照樣每 30 秒 GET 一次（使用者的決定：每 30 秒檢查有沒有新的字）。一台投影端整天開著：每 30 秒 3 個，一小時約 360 個、一天約 8,640 個。2026-12-04 改成兩分鐘一首以後，寫歌（每首 30 多個指令）從最多一小時 120 首降到 30 首，`dueAt` 多問的 GET 加的比省下的少很多。

## `POST /api/central`

觸發生成（投影端在 `due` 時呼叫）：
- 重算 `due`（這裡不看生成鎖，交給下一步）；不 due → 回目前狀態（200，`generated: false`）。
- `SET xb:central:lock NX EX 150` 拿不到 → 回 202 `{ generating: true }`。拿到之後和素材一起再讀一次狀態，已經不 due（別台剛寫好）就放鎖、回目前狀態。
- 生成：用 `lib/spirit/compose.js` 的同一套流程，但模式是 `central`：
  - **一定要用的詞**：最舊的 3 個待寫詞（不到 3 個就全部），在第一則訊息標【一定要用】；上一次沒漏詞卻寫失敗（`xb:central:fail` 的 `solo`）時只要最舊的 1 個，寫成功就恢復 3 個。歌裡少了任何一個，`checkCentral` 判成格式錯（`used`，fatal，`detail: { required, inLyrics: false }`；寫進歌詞卻沒填 used 是 `inLyrics: true`），送回修正。
  - 素材：最新 16 個詞＋最常被上傳的 8 個（去重）；一定要用的詞不在裡面就補在最後。精靈挑**至少 10 個、最多 14 個**詞織進歌裡（2026-11-25 使用者：投影的歌裡觀眾詞的比例太低，至少要 10 個），回 `wordsUsed`（固定欄位 `used.u1–u14`；必須真的出現在四句漢字裡，`check.js` 要檢查）。素材不到 10 個詞就全部用；詞太長、四句 28 個字塞不下時少要幾個：一定要用的詞先算，再從最短的詞往上加，觀眾詞加起來最多 20 個字（`check.js` 的 `centralTarget`）。現場覺得 10 個太難寫（一直寫失敗）時，工作人員可以設環境變數 `SPIRIT_CENTRAL_MIN_WORDS`（1–14）調低，不用改程式。投影端一首只在第一個觀眾詞上掛「來自觀眾」，其他的看金色底（每個都掛會蓋住歌詞），歌下面照樣列出全部的詞。
  - **押韻盡量四句同韻**（2026-12-05 使用者先說「目前大螢幕上都是兩個兩個押韻 你幫我確保下是 4 個押」，改成只收四句同韻後又說「兩個兩個也可以 改回來 但就是盡量先 4 個」）：前二後二照樣收；合格的是前二後二、還有修正次數、剩下的時間 ≥ 35 秒時，先留著它、請精靈改成四句同韻一次，改好（合格、四句同韻、分數不比較低）才換，不然交出前二後二（不算失敗）。所以前二後二的歌會晚個十幾秒才出來。細節見 RULES-SPEC.md。系統指示硬規則 3 和寫法第 3 步寫成「盡量四句同韻，真的湊不出才前二後二」。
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
- 每 IP 每分鐘 2 次（投影端只有一台，兩次請寫歌至少隔 30 秒，剛好在限制內；伺服器的 due 讓真的寫歌最快兩分鐘一次）。

## 後台 `/admin`（`api/admin.js`；2026-12-01 使用者：沒有觀眾的時候工作人員也能先丟字）

工作人員在現場用手機或筆電：給字、拿掉字、看目前的歌和以往的歌、看詞庫、選投影幕版面（全螢幕／右半邊）、馬上寫一首新歌。頁面是 `admin.html`（網址 `/admin`，不從任何觀眾頁面連過去，`noindex`）；和 `index.html` 舊的 `#admin` 無關。

### 密碼

- 環境變數 `SPIRIT_ADMIN_KEY`（去掉頭尾空白）。**沒設定、空的、少於 8 個字，或有英文字母數字和符號以外的字（例如中文；瀏覽器的標頭放不進去，永遠打不進來）→ 除了 OPTIONS 一律 503 `{ error: "後台沒有開放" }`**，絕不會變成不用密碼；log 記一次 `{"spirit":"admin","kind":"disabled","reason":"short_key" | "non_ascii"}`（不記密碼）。
- 密碼只放在 `X-Admin-Key` 標頭；網址帶任何查詢字串一律 400（在讀密碼、碰 Redis 之前），body 裡的密碼不算。比對：兩邊各自 SHA-256 再 `crypto.timingSafeEqual`（長度不洩漏）。
- 沒帶標頭 → 401 `{ error: "請先輸入後台密碼" }`，**不算打錯**（爬蟲不會吃掉現場的額度）；打錯 → 401 `{ error: "密碼不對" }`，log 記 `{"spirit":"admin","kind":"auth_failed"}`。
- 擋猜密碼（同一個 IP：`store.hashId(ipBucket(ip))`，Redis 裡沒有原本的 IP）。密碼先比對好但先不說，然後一個 MULTI：`SET xb:admin:try:<h> 0 NX EX 60`、`INCR`、`MGET` 打錯的兩個計數，打錯的再加 `SET 0 NX EX`＋`INCR` 兩個計數（`xb:admin:bad:m:<h>` EX 60、`xb:admin:bad:h:<h>` EX 3600，固定視窗）。**次數在決定之前就加進去**，所以同時送很多個也照 INCR 的順序算，不會全部都拿去比對（2026-12-01 審查：原本先讀再加，200 個同時送的錯密碼全部都比對了）：
  - 一小時打錯 30 次 → 429 `{ error: "這個網路打錯太多次，請一小時後再試（或改用手機網路）", retryAfter: 3600 }`，`Retry-After: 3600`；
  - 一分鐘打錯 10 次 → 429 `{ error: "試太多次了，請一分鐘後再試", retryAfter: 60 }`，`Retry-After: 60`；
  - 一分鐘帶密碼的請求超過 120 次（對的錯的都算；後台每 5 秒、有詞在等時每 2 秒讀一次）→ 429 `{ error: "太頻繁了，請稍等", retryAfter: 60 }`。
  擋下時不管猜對猜錯都是 429（看不出對錯）。所以一次同時送很多個，最多也只有前 120 個真的比對，接著打錯的已經超過 30 次，鎖一小時。這個執行個體的記憶體也照樣算一份（在第一個 await 之前同步做完）；Redis 出錯時只看記憶體（照樣擋，不會放行）。
- 現場觀眾和工作人員共用一個 Wi-Fi（同一個 IP）時，有人亂猜可以讓後台鎖一分鐘（猜滿 30 次鎖到一小時）；工作人員改用手機網路就好。分散在很多個 IP 的猜法擋不住（不做全場共用的上限，不然誰都能把工作人員鎖在外面），所以密碼要夠長、夠亂。
- 不給 CORS 標頭：別的網站送不出 `X-Admin-Key` 或 `application/json`。回應都是 `Cache-Control: no-store`。頁面 `/admin` 另外由 `vercel.json` 加 `X-Frame-Options: DENY` 與 `Content-Security-Policy: frame-ancestors 'none'`（別的網站不能把後台框進去）。

### 頻率（密碼對了之後）

- GET 每個 IP 每分鐘 90 次、POST 30 次（每個執行個體的記憶體計數，防頁面跑掉，不防攻擊）；超過 429 `{ error: "太頻繁了，請稍等" }`。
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
  "words": [ { "han", "tailo", "count", "lastAt", "onStage", "staff", "staffCount", "heldUntil", "typed"? } … 照詞合起來，新的在前，最多 100 個 ],
  "held": [ { "han", "at", "showAt", "typed"? } … 還在等的觀眾詞，最舊的在前 ],
  "top": [ { "han", "count" } … 20 ],
  "total": 0, "rev": 0,
  "display": { "mode": "full", "black": 50, "pot": 3, "v": 0 },
  "reset": { "at", "songsAt", "wordsAt", "backup" } | null,
  "log": [ …最近 20 筆後台紀錄 ],
  "sing": { "rev", "updatedAt", "order": [key], "custom": { id: Song }, "stage": { at: Song }, "book": [ { "key", "no", "song" } …書上的六首 ], "limits": {…} } }
```
- `next`：下一首一定要用的詞（`pending` 最舊的 3 個；`fail.solo` 時 1 個）。`room`：後台還能給幾個詞（30 − 留給觀眾的 5 − 待寫的筆數，重複的也算）。`wordMax`：一個詞最多幾個字。`fewWords`：詞庫少於這麼多個不同的詞時，頁面提醒先多給幾個。`dropped`：撤下的歌（頁面把以往的歌標「已撤下」）。
- `held`／`heldUntil`：觀眾剛送來、還在等的詞（頁面顯示「N 秒後上投影幕」的倒數和「取消」）；`heldUntil` 是那個詞在等的筆數裡最晚的 `showAt`（沒有在等的是 0）。`pending` 列出全部的待寫（含在等的，工作人員看得到）；`next`、`due`、`total` 只算看得到的。
- `words`：`onStage` 是在投影端那 40 個裡、而且已經上投影幕；`staff`／`staffCount` 從後台紀錄的 `(han, at)` 認出來（同一次 `add` 的詞都是同一個 `at`）。詞庫本身不標記，`GET /api/central` 也看不出哪些是工作人員給的。`typed`：這個詞是從哪些華語詞換過來的（歡喜的 `["開心", "高興"]`，最多 5 個；`held` 那一筆是那位觀眾寫的）；沒換過的詞不帶。只認對照表換得出來的，以前精靈給的詞（`mandarin` 是華語意思）不算。
- `display`：沒設定過時給預設值 `{ mode: "full", black: 50, pot: 3, v: 0 }`。
- `reset`：最近一次清空重新開始（`xb:reset`；沒清過是 `null`），頁面寫「上次清空：…」。
- `sing`：演唱者字卡的歌單（見「演唱者字卡的歌單」），存著的全部（清單外的我們的歌、抄過的投影幕的歌也在）＋書上的六首（後台不用另外載入 `js/sing-songs.js`）＋上限 `limits`（`lib/spirit/sing.js` 的 `LIMITS`）。
- 9 個 Redis 指令：擋猜密碼的 MULTI 3 ＋ 一個 pipeline（`MGET` 9 個 key、`LRANGE xb:words 0 499`、`LRANGE xb:words:pending 0 29`、`ZTOP wordfreq 20`、`LRANGE xb:admin:log 0 99`）＋ `GET xb:sing`（和 pipeline 同時送；2026-12-06 起，原本 8 個）。

### `POST /api/admin`

`Content-Type: application/json`，body 最多 4 KB，`{ "action": "…", … }`。不是 JSON 415、太大 413、壞 JSON／不是物件／不認得的動作 400。Redis 連不上 503 `{ error: "茶山的詞庫暫時連不上，請稍後再試" }`。

| action | 請求 | 成功 | 其他 |
|---|---|---|---|
| `add` | `{ words: "茶 霧" \| ["茶","霧"] }`：用空白、逗號、頓號、分號、換行分開，去重；全部最多 300 個字 | 200 `{ ok, added: [{han,tailo,at,typed?}], rejected: [{text,problem,reason,word?,tw?}], total, rev, room }` | 400 格式；413 超過 300 個字；409 `{ error: "待寫快滿了（留 5 個空位給觀眾），等投影幕寫掉幾個再送", room: 0, rejected }`（一個都沒加）；422 `{ error: "這些詞都不能用", rejected }` |
| `remove_preview` | `{ word }`（1–20 個字，和存進去時一樣 NFKC、去空白） | 200 `{ ok, word, entries, inPending, inSong, inRecent, songs, songsLeft }`（`songs`：投影幕現在輪流的首數；`songsLeft`：連用到它的歌一起撤下後還剩幾首） | 400 |
| `remove` | `{ word, dropSong?: boolean }` | 200 `{ ok, word, removed, freq, inSong, inRecent, songDropped, songsLeft }` | 400 |
| `remove_many_preview` | `{ words: [...] }`（1–50 個，每個和 `remove_preview` 一樣正規化，重複的只算一次） | 200 `{ ok, words: [{ han, entries, held, inPending, inSong, inRecent }], entries, held, pending: [詞], inSong, inRecent, songHits: [{ where: "current" | "recent", at, title, words }], songs, songsLeft }` | 400 `{ error: "請勾要拿掉的詞" }`（不是陣列、空的、有一個不是字串或太長）；413 `{ error: "一次最多拿掉 50 個詞，請少勾幾個" }` |
| `remove_many` | `{ words: [...], dropSong?: boolean, block?: boolean }`（`block` 預設 true；false = 觀眾馬上可以再送這些詞） | 200 `{ ok, words, n, found（真的在詞庫裡的有幾個）, block, removed, freq, held, songDropped, songsDropped, songsLeft }` | 同上；`dropSong`、`block` 不是 boolean 400 |
| `cancel` | `{ word }` | 200 `{ ok, word, cancelled, total }` | 400；409 `{ error: "已經上投影幕了，要拿掉請按「拿掉」" }`（沒有還在等的那一筆） |
| `drop_song` | `{ at }`（那首歌的 `at`，正數） | 200 `{ ok, where: "current" \| "recent" \| "archive" }` | 400；404 `{ error: "找不到這首歌（可能已經換掉了）" }`（也包括已經撤下過的） |
| `refresh` | `{}` | 200 `{ ok: true, generated: true, …同 GET /api/central }` | 202 `{ generating: true }`（有人正在寫，投影端也算）；409 `{ error: "詞庫裡還沒有詞，先給幾個詞" }`，或 `{ error: "寫好的歌用到剛拿掉的「X」，沒有放上去；可以再按一次", code: "removed_word" }`，或 `{ error: "寫歌的時候剛好清空重新開始了，這首沒有放上去；可以再按一次", code: "reset" }`；429 15 秒內按過；500 `{ error: "這次沒寫成", reason, message, words?, cooldownS }`；503 `{ error: "精靈暫時休息中" }`（`SPIRIT_DISABLED=1` 或沒有 `ANTHROPIC_API_KEY`） |
| `display` | `{ mode: "full" \| "half", black?, pot? }` | 200 `{ ok, display: { mode, black, pot, v } }` | 400 `mode` 不對，或 `black`／`pot` 不是有限的數字 |
| `songs` | `{ offset?: 0, limit?: 20 }`（整數，limit 1–50） | 200 `{ ok, archive: […], archiveTotal, history? }` | 400 |
| `sing_order` | `{ keys: [key…], rev? }`：整個新的清單（唱哪幾首、什麼順序；0–40 首） | 200 `{ ok, rev, sing }` | 400 `{ error: "清單的格式不對" }`（不是字串陣列、key 格式不對）、`清單最多 40 首`、`清單裡有重複的歌`；409 `{ error: "清單裡有找不到的歌（可能剛被別人刪掉了），已經重新整理，請再排一次", key, sing }`、`{ error: "別的工作人員剛改過清單，已經換成最新的，請再按一次", sing }`（`rev` 不是目前的） |
| `sing_add_stage` | `{ at, role?: "哥" \| "妹" \| null }`（投影幕那首的 `at`） | 200 `{ ok, key, already, rev, sing }`（`already: true`：本來就在清單裡，沒寫、誰唱也不改）。抄過、拿掉後再加回來：帶了 `role`（含 `null`＝不指定）就照新的改誰唱，沒帶照舊 | 400 `{ error: "請選一首投影幕的歌" }`；404 `{ error: "找不到這首投影幕的歌（可能已經清空了）" }`；409 清單或抄本滿了；422 `{ error: "這首投影幕的歌放不進字卡：第 3 句…", problems }` |
| `sing_custom` | `{ id?, song: { title, role, lines: [{ han, tailo, join? }], translation, notes: [..] } }` | 200 `{ ok, id, key, created, warnings, rev, sing }` | 400 `song` 不是物件、`id` 格式不對；404 `{ error: "找不到這首歌（可能剛被別人刪掉了）" }`；409 清單或我們的歌滿了；422 `{ error: 第一個原因, problems: [{ field, line?, reason }], warnings }` |
| `sing_remove` | `{ key }` | 200 `{ ok, key, rev, sing }` | 400 `{ error: "請選一首歌" }`；404 `{ error: "清單裡沒有這首歌（可能剛被別人拿掉了）" }` |
| `reset` | `{ songs: boolean, words: boolean, confirm: "清空" }`（至少一個 true；`confirm` 是工作人員在框裡打的字，頭尾空白不算） | 200 `{ ok, songs, words, n: { songs, onStage, words, entries, total }, backup: { id, until }, rev, at }` | 400 `{ error: "請在框裡打「清空」兩個字再按" }`、`{ error: "請至少勾一項要清空的" }`、`songs`／`words` 不是 boolean；409 `{ error: "投影幕正在寫歌，寫好再清" }`；429 `{ error: "剛剛才清空過，等一分鐘再按" }` |

- **給字（`add`）和觀眾的詞走同一條路**：同一套檢查（NFKC、去掉空白、只收漢字、不雅詞名單、含「幹」「屎」的只收清單上的兩字詞——所以「目屎流」這類三個字以上的也不收），只是最多 **4 個字**（觀眾的茶葉最多 2 個；一句歌只有七個字 2／2／3，2026-12-01 審查：9 個字的詞放不進歌裡，投影端連續寫失敗、冷卻好幾分鐘，葉子也比觀眾的寬三倍）；一次最多 10 個詞，多的退回 `too_many`。存進 `xb:words` 的形狀和觀眾的一樣 `{ han, tailo（每個字取讀音表第一個，有一個字查不到就空）, mandarin: han, at }`；華語詞和觀眾的茶葉一樣換成台語詞（開心 → `{ han: "歡喜", tailo: "huann-hí", mandarin: "開心" }`，`added` 的那一筆多帶 `typed: "開心"`；換過以後一樣的詞只收一次，紀錄記台語詞），同樣進待寫（排在已經在等的觀眾的詞後面）、算進累計數、茶壺葉子和詞頻；投影端看起來完全一樣。全部的詞和一筆紀錄在同一個 MULTI（7n＋2 個指令）。`problem`：`empty`、`not_han`（只能寫漢字）、`too_long`（最多 4 個字）、`blocked`（這個詞不能上投影幕）、`too_many`（一次最多 10 個）、`no_room`（待寫快滿了）、`mandarin`（換成台語詞以後裡面還有華語詞，例如「我們的茶」：那一筆多帶 `word: "我們"`、`tw: "阮、咱"`，`reason` 是「裡面有華語詞「我們」，台語說「阮、咱」」；觀眾的茶葉換完還有的——例如「們好」，「們」不在最後、表裡也沒有——一樣不收，`POST /api/word` 回 422「這是華語的寫法，請換成台語的講法」）。
- **待寫的空位**：加之前先看 `LLEN xb:words:pending`；後台只給到 30 − 5（**留 5 個空位給觀眾**，後台給字和觀眾送詞剛好同時、或兩個工作人員同時給字時，也不會因為 `LTRIM 0 29` 把排最久的觀眾的詞擠掉）。空位比詞少就先收前面的，其他的退回 `no_room`；一個空位都沒有 → 409。
- **取消（`cancel`，2026-12-03）**：只拿掉這個詞**還在等**（`showAt` > 現在）的那幾筆，像沒送過一樣。讀 1 個指令（`LRANGE xb:words 0 499`）＋一個 MULTI：每一筆 `LREM xb:words 0 <原字串>`；`LREM xb:words:pending <筆數> <詞>`（正數從頭拿，頭是最新的，更早送來、已經上去的同一個詞留著）；`ZINCRBY xb:wordfreq -筆數`（這個詞已經沒有別的筆就 `ZREM`）；`DECRBY xb:words:total 筆數`；`INCR xb:words:rev`；一筆後台紀錄 `{ act: 'cancel', words, at }`。觀眾的 offer 已經用掉了，不能再送一次。頁面一鍵就取消（還沒用在任何地方，不用先看）。
- **拿掉（`remove`）**：同 `tools/remove-word.js`，拿掉這個詞的全部（詞庫的每一筆、待寫、詞頻），詞庫版本加一，累計數不變（只有還在等的那幾筆從累計數扣掉，`DECRBY`）。`dropSong: true` 時目前的歌與投影端輪流的之前幾首用到它的也一起撤下，撤下的 `at` 記進 `xb:central:dropped`。「用到」＝`wordsUsed` 裡有，或**兩個字以上的**詞原樣出現在歌詞裡（一個字的只看 `wordsUsed`：2026-12-01 審查時拿掉「水」把 9 首裡的 8 首都撤下了）。頁面上「一起撤下」預設不勾，勾了會說撤下後投影幕還剩幾首，一首都不剩時要按兩次。這個詞也記進 `xb:words:removed`（見下面「寫歌時撤下或拿掉」）。`history` 與 `archive` 留著（後台紀錄用，投影端不讀）。不能只拿掉其中一筆（分不出哪一筆是誰給的）。
- **一次拿掉勾選的詞（`remove_many`；2026-12-05 使用者：「然後再幫我詞庫這邊可以同時勾選拿掉或清空方便我做測試」）**：詞庫分頁每一行前面有勾，上面一排「全選」（只選列出來的那些；勾了一部分時是半勾）、勾了幾個、紅色「拿掉勾選的 N 個詞」。按下去先 `remove_many_preview`，對話框和拿掉一個詞同一種：詞庫一共幾筆、哪些還在待寫、哪幾首歌用到哪幾個詞、「用到這些詞的歌一起撤下」預設不勾（勾了說投影幕還剩幾首，一首都不剩要按兩次）。每個詞都和 `remove` 一樣（`central.removeWords`，`removeWord` 也改成走它）：詞庫的每一筆、待寫、詞頻，記進 `xb:words:removed`；`dropSong` 時目前的歌或輪流的之前幾首用到其中一個詞就撤下。詞庫版本只加一。**還在等的觀眾詞（15 秒內）也照同一條路一起拿掉**：那幾筆從累計數扣掉（`DECRBY`），和取消一樣當作沒送過，不用先一個一個按「取消」；對話框會說哪幾個是還在等的。Redis：讀 1 次（一個 pipeline：`LRANGE xb:words 0 499`、`MGET` 歌／輪流的／撤下的／拿掉的詞；先看時另外 `LRANGE xb:words:pending 0 29`）＋寫 1 個 MULTI（每個不同的原字串一個 `LREM`、每個詞一個 `ZREM` 與待寫的 `LREM`、撤歌、`DECRBY`、`SET xb:words:removed`、`INCR xb:words:rev`、後台紀錄）。一次最多 50 個：一個詞最多 20 個字（`MAX_WORD_CHARS`），50 個最多約 3.3 KB（平常一、兩個字的詞不到 500 bytes），放得進 4 KB 的請求；一次就是一個 POST（後台每分鐘 30 個）。後台紀錄 `{ act: 'remove_many', n, dropSong, block?（只有 false 時才記）, entries, held, songsDropped, at }` **只記數量，不記詞**。整個詞庫清掉用最下面的「清空重新開始」，勾選那一排只放一個連過去的連結，不重複做一份。
  2026-12-05 檢查後補：
  - **勾著的詞只在離開詞庫時才不勾**（`prunePicked`）：新的詞進來把勾著的詞擠到 30 個以後、或換了分頁收起來時照樣勾著，數量那一行說「N 個沒列在上面，也會一起拿掉」；拿掉的是詞庫裡勾著的全部（照詞庫的順序），對話框一個一個列出來。「全選」只勾列出來的，取消全選是全部不勾。
  - **按著清單（滑鼠、手指還沒放開）時讀到的新狀態先不重畫**，放開再重畫：新的詞排在最上面、每一行往下推一格，原本放開時會勾到隔壁的詞。
  - **「兩小時內觀眾再送這些詞也不收」**勾勾，預設勾著（和拿掉一個詞一樣）。測試完想馬上用手機再送一樣的詞就不要勾（`block: false`）：還是記進 `xb:words:removed`，但標 `only: "song"`，只擋正在寫的歌。「清空重新開始」不會解開這兩小時（見下面），對話框裡也這樣說；拿掉一個詞的確認也說兩小時。
  - **「再按一次」防連點**：按第一下變成「再按一次：拿掉，歌也全部撤下」之後 600 ms（`ARM_GAP_MS`）內的第二下不算（拿掉一個詞也是），連點兩下不會直接把歌全部撤下。
  - 拿掉好了照真的在詞庫裡的算（`found`）：別人剛拿掉其中一個時說「拿掉了 1 個詞（共 1 筆），另外 1 個已經不在詞庫」。
- **撤下一首（`drop_song`）**：目前這首 → `DEL xb:central`（投影端改輪流之前的歌；沒有中央歌時 `due`，半分鐘內自己再寫一首；想馬上換就接著 `refresh`）；輪流的之前幾首 → 從 `recent` 拿掉；archive 裡更早的（最新的 200 首裡）→ 只記撤下。三種都把 `at` 記進 `xb:central:dropped`，詞庫版本加一（投影端才接受「這首不見了」）。投影端照 `dropped` 把自己壺裡的那首也拿掉，所以比伺服器的 10 首還早的歌也撤得掉。
- **寫歌時撤下或拿掉**（2026-12-01 審查：寫歌要 15–60 秒，存檔時照寫歌前讀的 `recent` 存，剛撤下的歌會跟著回來）：`runCentral` 存檔前再讀一次 `xb:central:dropped` 與 `xb:words:removed`（1 個指令）。撤下的歌從要存的 `recent`（和「上一首」）濾掉；寫好的歌用到 15 分鐘內拿掉的詞（`wordsUsed`，或兩個字以上的出現在歌詞裡）就不放上去：放掉鎖、不記失敗，`refresh` 回 409 `code: "removed_word"`，投影端那條路回 200 `generated: false`（還有待寫的詞就照樣 due，下一次再寫）。讀與寫之間還有幾毫秒的空隙（Redis 沒有比對後刪除），工作人員按鈕的速度碰不到。
- **馬上寫一首（`refresh`）**：`runCentral(store, { force: true })`。不看 `due`：不管距上一首兩分鐘、有沒有待寫的詞、寫失敗後的冷卻；**但照樣要拿生成鎖**（投影端正在寫 → 202，等它寫好）。有待寫的詞時一樣最舊的 3 個（`solo` 時 1 個）一定要寫進去；沒有待寫的詞就從素材寫。詞庫和待寫都沒有詞 → 409，不拿鎖、不記失敗。成功照樣清掉失敗記錄；失敗和投影端那條路一樣記 `xb:central:fail`（冷卻加倍、怪詞），投影端自己的重試也跟著慢下來。不經過 `/api/central` 的每 IP 每分鐘 2 次（不然工作人員按一下就擋掉投影端），改用後台自己的 15 秒一次（全部工作人員共用）。失敗時回 `reason` 與給人看的 `message`：`service`（寫歌的服務連不上：金鑰、帳號、設定、程式出錯——再按也一樣，請找技術人員）、`busy`（太忙、連不上、時間不夠——等一下再按）、`word`（某個詞連續兩次放不進歌裡，已經從待寫拿掉，附 `words`）、`missing`（這次一定要用的詞沒寫進去，附 `words`）、`few`（詞庫不到 8 個不同的詞）、`retry`（其他，再按一次）。頁面只在還有待寫的詞時說「投影幕會自己再試」（沒有待寫的詞時投影端不會自己寫）。時間預算同 `/api/central`（110 秒）。投影端下一次輪詢（30 秒內）看到 `generating` 就放寫歌的動畫，寫好就倒茶。
- **版面（`display`）**：`black` 夾到 30–70、`pot` 夾到 0–120 並取整數（2026-12-03：投影幕的茶壺不再定時浮上來，後台頁面不再給 `pot`；API 照樣收、照樣存，沒給就沿用之前的值，投影端不看它）；沒給的沿用目前的設定（第一次是 50／3）。`v` 是伺服器的時間，而且一定比上一次大。存進 `xb:stage:display`，`GET /api/central` 下一次就帶 `display`；開著的投影端 30 秒內（CDN 最多再晚 15 秒）不重新整理就換過去。網址參數優先（每個參數各自算）：網址有 `half=right`／`half=full` 就照網址的版面、有 `black`／`pot` 就照網址的數字，後台改不動那一台；`?demo` 不看後台。
- **以往的歌（`songs`）**：`archive` 第 `offset` 首起 `limit` 首（完整，附台羅）＋總數；最後一頁另外給 `history` 裡比 archive 最舊的還早的（只有四句漢字，archive 開始記之前的歌）。
- 改歌單的四個動作都要拿 `xb:sing:lock`（5 秒），拿不到 409 `{ error: "別的工作人員正在改字卡清單，請再按一次" }`。
- 後台紀錄：`add`、`remove`、`remove_many`（只記數量）、`drop_song`、`refresh`（`ok`）、`display`、`reset`（`songs`、`words`、`n`、`backup`；不記詞）、`sing_order`／`sing_add_stage`（`n`：清單幾首）、`sing_custom`（`created`、`n`）、`sing_remove`（`kind`、`n`；不記歌名、歌詞）各記一筆到 `xb:admin:log`（盡力就好；`add` 與 `display` 和動作同一個 MULTI）。server log 只記動作名稱與數量（`{"spirit":"admin","action":"add","n":3}`），不記密碼、IP、詞。

### 演唱者字卡的歌單（`GET /api/sing`、後台的 `sing_*`；2026-12-06）

> 2026-12-06 使用者：「幫我多做一個網頁，是單純呈現字卡，包含相褒歌、羅馬拼音和注釋。要用到這些共六首（不一定全用），以及我們自己要加的兩首。可能會從我們主螢幕 stage 生成的來，所以幫我再加一個能勾選要用多加哪些生成的相褒歌的選項。……在後台能編排順序以及數量。」

頁面 `/sing` 本身見 `SING-SPEC.md`。伺服器的部分在 `lib/spirit/sing.js`（檔頭有完整的規則）、`api/sing.js`、`api/admin.js`。

- **存的東西**：`xb:sing` `{ rev, updatedAt, order: [key], custom: { [id]: Song }, stage: { [at]: Song } }`。還沒存過 → 書上的六首照順序（`rev` 0、`updatedAt` 0）。每一次寫入 `rev` 加一、`updatedAt` 是伺服器的時間。後台「清空重新開始」不清它。
- **key**：`book:B01`…`book:B06`（書上的歌，從 `js/sing-songs.js` 讀，不存進 Redis）、`custom:<id>`（我們自己的歌，`id` 是伺服器給的 8 個 `[a-z0-9]`；格式最多 12 個）、`stage:<at>`（投影幕寫的歌，`at` 是那首中央歌的 `at`）。**投影幕的歌加進來時抄一份**進 `stage`，之後投影幕換歌、撤歌、清空重新開始都不影響歌單。
- **清單與內容分開**：`order` 決定唱哪幾首、什麼順序（最多 40 首）。用 `sing_order` 從清單拿掉的我們的歌、投影幕的抄本，內容留著（後台「可以加進來的歌」裡有，可以再加回來）；`sing_remove` 才連內容一起刪。我們的歌最多存 20 首、投影幕的抄本最多 40 首。
- **Song**：`{ title, role: '哥' | '妹' | null, lines: [{ han, tailo, join? }]（1–8 句）, translation（可以是 ''）, notes: [string], source?, at? }`。書上的歌 `source` 是 `{ book, part, no, pages }`；投影幕的抄本 `source` 是 `{ from: 'stage', reference（參考歌的題目或 null）, wordsUsed }`、`at`，`notes` 是空的、`role` 是加的時候給的（沒給是 null；拿掉後再加回來帶了 `role` 就改成新的）；我們的歌沒有 `source`。
- **一格一音**（頁面照這個把台羅對到每個字底下；`lib/spirit/sing.js` 的 `cellsOf`／`syllablesOf`／`alignOf` 是唯一的寫法，後台頁面的 `singCells`／`singSyllables` 照抄，`test/admin-page.test.js` 比對兩邊）：
  - 漢字：只算漢字（`\p{Script=Han}`）；全形括號（）裡是襯字，一個括號剛好一個字，也算一格；標點（，。、！？；：「」…）不算格。半形 `( )` 存檔前換成全形，空白拿掉。
  - 台羅：空白、半形連字號（含輕聲的 `--`）、各式連字號都是分隔；半形 `( )` 包住的是襯字的音；音節頭尾的標點不算。全形（）存檔前換成半形。大小寫照寫的。
  - `join`：`[k, …]`（0 起算、不算括號、算襯字），第 k、k+1 格共用一個音節（和 `js/meet-openers.js` 一樣）。
  - 規則：音節數 ＝ 格數 − join 的組數；照順序配好以後，襯字的格配到括號裡的音節。書上的六首都照這個規則。
- **我們的歌的檢查**（`sing_custom`；投影幕的抄本也走同一套，只是歌名可以空著）：歌名 1–16 個字（漢字和標點）；誰唱 `哥`／`妹`／不指定；1–8 句，每句漢字欄最多 24 個字、最多 12 格，只能有漢字和標點，括號一個字；台羅必填、最多 80 個字、每個音節都要是合法的台羅（`lib/spirit/tailo-ext.js`，泉腔的 ir、er 也認得），數量和襯字照上面的規則；`join` 最多 3 組、不能相連；翻譯最多 200 個字；注釋最多 12 條、每條 60 個字、全部 300 個字（空的拿掉）。不雅詞：歌名、歌詞用 `blockedTerm`（也看拿掉括號、標點以後的字），翻譯、注釋用 `blockedInProse`。檢查不過 → 422，`problems` 一次列出全部（每一欄最多一個），`field` 是 `title`、`role`、`lines`、`han`、`tailo`、`join`、`translation`、`notes`，句子的問題另外帶 `line`（0 起算）。字型畫不出來的字（`lib/spirit/glyphs.js`）只放進 `warnings`，照樣存。這些上限照 4 KB 的請求算過：每一欄都寫滿（台羅每個字兩個位元組）約 3.9 KB（`test/sing-api.test.js`）；後台頁面送之前也先算一次，太大就說「這首歌太長了，請把注釋或翻譯寫短一點」。
- **`GET /api/sing`**（公開、不用密碼）：200 `{ rev, updatedAt, items: [{ key, kind: 'book' | 'custom' | 'stage', song }] }`（照清單的順序；找不到內容的 key 跳過）。1 個 Redis 指令、`Cache-Control: no-store`。網址帶查詢字串 400（不碰 Redis）；只收 GET（OPTIONS 204，其他 405）；每個執行個體每個 IP 每分鐘 240 次（記憶體計數；場地 Wi-Fi 共用一個 IP，一台 /sing 每分鐘約 6 次，約 40 台一起開著也不會被擋）。Redis 連不上 503 `{ error: "字卡的歌單暫時連不上，請稍後再試" }`（頁面留著已經有的，或用書上的六首）。不給 CORS 標頭。
- **同一個瀏覽器馬上換**：後台每一次寫入成功就在 `BroadcastChannel('xb-sing')` 送 `{ type: 'sing', rev }`，`/sing` 收到就馬上重讀；另外 `/sing` 每 10 秒（和切回分頁時）讀一次。
- **後台頁面**：左欄「字詞」下面（手機上在「以往的歌」後面）的「演唱者字卡（/sing）」卡片：
  - 標題旁「共 N 首」與「打開演唱者字卡」（`/sing`，新分頁）。
  - 「要唱的歌（照順序）」：每一首有第幾首、題目、標籤（書上 B01／我們的歌／投影幕寫的、採茶姑娘／採茶阿兄）、第一句，按鈕「上移」「下移」「移除」（我們的歌多「編輯」）。上移、下移、移除、加入先在頁面上改，停 0.8 秒才送一次 `sing_order`（帶 `rev`；點很多下只算一個請求，後台 POST 每分鐘 30 次）。帶的 `rev` 是這份草稿**從哪一版改出來的**（第一下按的時候記下），不是送出去那一刻的：等的時候輪詢可能換上別人剛改過的新版，帶新版的 `rev` 會把別人加的歌蓋掉，帶舊版則是 409、換成最新的再排一次。沒存好（409、429、503、400、斷線）就丟掉草稿、照伺服器的清單重畫，說「清單回到上次存好的樣子，請再排一次」（畫面和上移／下移用的清單一定是同一份）。重畫後焦點留在同一首的同一個按鈕（鍵盤可以一直按）。
  - 「可以加進來的歌」：不在清單裡的書上的歌（「加入」）、我們的歌（「加入」「編輯」「刪除」）、投影幕的抄本（「加入」「刪除」）。「刪除」要在 5 秒內按兩下（第一下變成「再按一次刪掉」，連點兩下的第二下不算）。
  - 「從以往的相褒歌挑」（2026-12-06 使用者：「那兩首我必須要能從生成的以往相褒歌中給」——要唱的歌從投影幕寫過的歌裡挑）：這一塊自己讀以往的歌（`songs`，一次 20 首、新的在前；第一次畫卡片時自動讀第一頁，「再看 20 首」讀下一頁，最後一頁（回應有 `history`）就收起按鈕），加上 GET 的目前這首（標「投影幕現在這首」）、輪流的（「投影幕輪流中」），照 `at` 新的在前、同一首只列一次、撤下的不列。每一首收起來看時間、題目、第一句、用到的詞（點開看四句漢字和台羅、用到的詞標綠、翻譯）；下面一排：不在清單的有「誰唱」下拉選單（不指定／採茶姑娘／採茶阿兄；抄過的預設抄本的誰唱）和「加進字卡」（送 `sing_add_stage { at, role }`，不指定送 `null`；抄過的另外寫「之前加過」），在清單裡的說「已在字卡第 N 首」和「拿掉」（跟清單的移除一樣，先在頁面上改、停 0.8 秒送 `sing_order`）。上面有「找歌」框：只找讀進來的歌，比對歌名、四句的漢字和台羅（大小寫、調號、連字號不管）、翻譯、用到的詞，空白分開的每一段都要有；旁邊一行說「列出 N 首（以往的歌一共 M 首）」或「找到 N 首（在讀進來的 M 首裡找）」（`aria-live`）。任何一台按了清空重新開始（GET 的 `reset.songsAt` 變了）就把讀進來的丟掉、從第一頁重讀。讀進來以後投影幕又寫了新歌（GET 的目前這首不在讀進來的歌裡；同一首只補一次）：從第一頁補讀到碰到讀過的那一首，新歌有幾首就把「再看 20 首」的 `offset` 往後挪幾首（archive 新的在前、用位置翻頁，不挪會漏掉中間幾首；壞掉不給的不算，只會少挪、重讀到讀過的），「一共 M 首」也照最新的；第一頁全是新的（超過 20 首）就整個從第一頁重讀。不補的話，活動中寫的歌在輪流的 9 首以外就會從列表消失、讀到最後一頁時也沒有按鈕補回來。重畫只換變了的那幾首（每一首比自己的那一列：在哪裡、清單第幾首、抄過沒…），沒變的節點不動：投影幕寫了新歌只是最上面多一列，點開、讀到一半的那首和焦點都留著；焦點在「誰唱」下拉選單上時先不重畫，離開選單再畫（重畫會關掉打開的選單）。焦點：加的時候按鈕不 disabled、寫「加進中…」，焦點從「加進字卡」換到「拿掉」、反過來也是；點開一首的那一行（summary）重畫後放回去；上面清單按「移除」，焦點到緊鄰的「可以加進來的歌」那首的「加入」（「加入」反過來到清單的「移除」），不會跳到別的段落。
  - 「自己打一首（備用）」：平常收起來（`<details>`），按「編輯」我們的歌時自己打開。表單：歌名、誰唱（採茶姑娘／採茶阿兄／不指定）、四句（每句漢字、台羅兩格，「加一句」最多 8 句、「刪掉這句」），打字時每一句下面說「7 個字・7 個音節」或哪裡對不上；注釋（一行一條）、華語翻譯。按「加進清單」（改的時候是「存檔」，另外有「不改了」）送 `sing_custom`；伺服器說的原因放在那一欄底下、那一欄標紅，焦點放到第一個。
  - 紀錄裡寫「演唱者字卡：排了清單（共 N 首）」等。頁面不另外打 `/api/sing`，全部從 `GET /api/admin` 的 `sing` 和寫入的回應來。

### 清空重新開始（`reset`；2026-12-05）

> 2026-12-05 使用者（看著後台的「詞庫」都是 11/28–12/3 的詞、「以往的歌」都是 12/1–12/4 的歌）：「然後看能不能有幫我清掉歷史紀錄的鈕 不然這些都舊的」

- **頁面**：後台最下面（紀錄底下）紅邊的「清空重新開始」卡片。兩個勾預設都勾：「以往的歌和投影幕上的歌」、「詞庫（觀眾和工作人員給的詞、累計數）」；下面寫投影幕上會少掉什麼、現在有幾首歌幾個詞。工作人員要在框裡打「清空」兩個字，紅色按鈕（「清空歌和詞」／「只清空歌」／「只清空詞」）才按得下去；送出去的 `confirm` 就是打的字，伺服器再檢查一次。清好了說清了幾首歌（其中幾首在投影幕上）、幾個詞、投影幕會怎樣、備份留到哪天、要救回來請找開發的人，然後重讀狀態（已經翻出來的更早的歌也收掉）。「以往的歌」那一項底下的說明照「詞庫」有沒有勾換：兩個都清是「歌紙會變成空的『新的一壺茶』，有新的詞才寫下一首」；只清歌是「詞庫沒清的話，投影幕會馬上用詞庫裡的詞寫一首新的」（沒有中央歌、詞庫有詞就 due）。**框裡按 Enter 不會清空**，一定要點紅色按鈕（2026-12-05 檢查：Mac 上用注音、拼音打「清空」，選字的那個 Enter 也是 `key: 'Enter'`，原本會直接清掉）。
- **清掉的 key**：`songs` → `xb:central`、`xb:central:recent`、`xb:central:history`、`xb:central:archive`、`xb:central:dropped`、`xb:central:fail`；`words` → `xb:words`、`xb:words:total`、`xb:wordfreq`、`xb:words:pending`。**`xb:words:removed` 不清**（2026-12-05 檢查時改）：那是工作人員剛拿掉、取消的詞，2 小時內觀眾不能再送（每一筆自己過期，畫面上看不到），清掉的話剛拿掉的不適合的詞清空後馬上又送得進來、寫進新一場的第一首。測試時想讓觀眾馬上再送一樣的詞：一次拿掉勾選的詞時不勾「兩小時內觀眾再送這些詞也不收」。兩種都讓 `xb:words:rev` **加一**（不歸零，投影端靠它認 CDN 的舊快取），並 `SET xb:reset`。**不碰**：`xb:stage:display`（版面）、`xb:admin:log`（只多一筆紀錄）、`xb:words:removed`、`xb:admin:*` 的密碼與頻率計數、`xb:rl:*`；`xb:offer:*` 讓它自己過期（觀眾手上還沒送出的那一份照樣送得進新的詞庫）。
- **順序**：檢查（400）→ `SET xb:admin:reset NX EX 60`（拿不到 429；之後出錯或 409 會放掉）→ **`SET xb:central:lock reset NX EX 150`：拿不到（投影幕正在寫歌）就 409**「投影幕正在寫歌，寫好再清」（什麼都不動、不備份）→ 讀（MGET 要清的字串型 key＋上一次的 `xb:reset`＋`xb:words:rev`、`LRANGE … 0 -1` 要清的清單、`ZRANGE xb:wordfreq 0 9999 REV WITHSCORES`；archive 另外每 100 首讀一次）→ **備份** → 一個 MULTI：DEL 要清的 key、`INCR xb:words:rev`、`SET xb:reset`、記一筆後台紀錄、`DEL xb:central:lock`。備份寫不進去就 503，什麼都還沒刪，生成鎖也放掉。清空拿著生成鎖的這幾秒裡，投影端、後台請寫歌只會拿到 202（GET 的 `generating` 是 true），清完馬上可以寫。讀和 MULTI 之間（幾秒）剛送進來的詞會一起清掉，但不在備份裡。
- **寫到一半剛好清空**（清空拿著生成鎖，正常不會發生；只有寫歌的鎖 150 秒過期了還在寫，或清空的 MULTI 還在路上時才可能）：`runCentral` 讀素材的 MGET（`prepareCentral`）和存檔前那一次 MGET 都讀 `xb:reset`（都不多一個指令），**兩次的 `at` 不一樣**就是寫歌時清空了，這首不放上去：放掉鎖、不記失敗，`refresh` 回 409 `code: "reset"`，投影端那條路回 200 `generated: false`（清空後的狀態）。所以清掉的舊歌不會跟著 `recent` 回來，用舊詞寫的歌也不會出現。精靈剛好寫失敗時也一樣（多讀 1 次 `xb:reset`）：不記 `xb:central:fail`，只放鎖，清掉的失敗次數與怪過的詞不會回來。
  - 2026-12-05 檢查時改：原本比的是時間（`xb:reset.at ≥ startedAt`），但清空和寫歌在不同的執行個體上，時鐘可能差一點；清空的 `at` 在備份之後才取，讀素材在那之後、MULTI 之前的寫歌也會被放上去，把清掉的舊歌帶回來。現在比的是「哪一次清空」，和時鐘無關。
- **備份**（`BACKUP_TTL_S`，30 天）：`<id>` 是 `<清空的毫秒>-<6 個十六進位字>`，回應的 `backup.id` 與後台紀錄的 `backup` 都是它。
  - `xb:backup:<id>`（string，JSON）：目錄 `{ id, at, songs, words, strings: { 原本的 key → 原始字串（沒有就是 null）}, lists: { 原本的 key → 筆數 }, wordfreq: 筆數, wordfreqTruncated?: true }`。字串型的 key（`xb:central`、`xb:central:recent`、`xb:central:dropped`、`xb:central:fail`、`xb:words:total`，以及當時的 `xb:words:rev`）原樣放在 `strings` 裡。目錄最後寫，有目錄就表示備份寫完了。
  - `xb:backup:<id>:<原本的 key>`（list）：`xb:central:archive`、`xb:central:history`、`xb:words`、`xb:words:pending` 照 `LRANGE 0 -1` 的順序 `RPUSH`（每段最多 100 筆、約 200 KB，Upstash 一個請求最大 1 MB；和 `EXPIRE` 同一個 MULTI）。
  - `xb:backup:<id>:xb:wordfreq`（string，JSON）：`[[詞, 次數], …]`（最多 10000 個詞；超過的話目錄裡 `wordfreqTruncated: true`，次數最少的那些沒有備份）。
  - 只備份這次要清的部分（只清歌就沒有詞的備份）。正式環境以外的 key 一樣加上環境前綴（`preview:`、`local:`…）。
- **怎麼還原**（給開發的人；沒有還原的頁面）：先確定投影幕沒在寫歌、最好先把後台與投影端關掉。在 Upstash 的 Data Browser／CLI（或用 `@upstash/redis` 寫一小段 node）照目錄做：
  1. `GET xb:backup:<id>`，`strings` 裡每個不是 null 的 key：`SET <key> <原始字串>`（`xb:central:fail` 過期了就不用還；`xb:words:rev` **不要**還原成舊的數字，只能 `INCR`，不然投影端會把新的回應當成舊快取）。
  2. `lists` 裡每個 key：`DEL <key>`，再把 `LRANGE xb:backup:<id>:<key> 0 -1` 依序 `RPUSH <key> …`（順序一樣，新的在前）。
  3. `xb:backup:<id>:xb:wordfreq` 的每一對：`ZADD xb:wordfreq <次數> <詞>`。
  4. `INCR xb:words:rev`（開著的投影端才會接受）。`xb:reset` 不用動：投影端已經把那之前的歌從自己的壺裡拿掉了，還原的歌照樣出現在後台「以往的歌」和投影端的輪流裡（伺服器的 `recent`）。
  清空之後又有新的詞和歌的話，還原會蓋掉它們；要合併就自己挑。
- **投影端**：見上面 `GET /api/central` 的 `reset`。茶壺的葉子數照新的累計數從 0 算，歌紙變成空的「新的一壺茶」，有新詞才寫下一首（只清歌、詞還在時，沒有中央歌就 due，投影端馬上寫一首）。

### 左邊的影片與即時連動（2026-12-02 使用者：投影機左邊放影片、要有聲音、影片留在本機、比例要能調）

**API 沒有改，影片不會到伺服器。** 影片、音量、即時預覽都只在現場那台筆電的同一個 Chrome 裡：後台 `/admin` 和投影端 `/stage` 同一個網址（同源），共用 IndexedDB、localStorage 和 BroadcastChannel。程式在 `js/stage-video.js`（`XB.stageVideo`，兩頁都用 `<script src="js/stage-video.js">` 載入；這支檔案不碰網路、不碰 localStorage，測試檢查）。

- **兩支輪流**（2026-12-06 使用者：「我的影片要改兩個影片輪流播，幫我能新增上傳兩個影片輪流播」）：兩個位置「影片 1」「影片 2」，各自選、換、拿掉。兩支都在就 1 → 2 → 1…一直輪（每一支放完才換，換過去的從頭放）；只有一支（另一支沒選、或放不出來）就照以前循環。後台卡上一行說「兩支會輪流播：1 → 2 → 1…；只有一支就重複播」，下面兩排各寫檔名、大小、長度、畫面大小、什麼時候存的（「已存：…」），按鈕「選影片…」（有了就是「換一支…」）、「拿掉」；投影幕正在放的那一排左邊一條綠線、掛「正在放」，投影幕放不出來的那一排紅字說為什麼。
- **存影片**：後台「左邊的影片」卡（在「投影幕版面」下面）那一排按「選影片…」；投影幕上按 V 或把檔案拖進來是備用（存到哪一支由 `pickSlot` 決定、不另外問：有空的位置就放空的（影片 1 先），兩支都有就換掉現在沒在放的那一支（正在放的不被打斷），都沒在放換影片 2；左下的紙條說「存影片 2：37%」「影片 2 存好了」）。先用一個看不見的 `<video>` 讀開頭（20 秒內要讀到有畫面的影片；`.MOV` 讀不了就當 MP4 再試一次），放不出來就不存。再 `navigator.storage.persist()`、`estimate()` 看空間（`spaceCheck`：要比檔案多 16 MB；換影片時新的整支存好才刪舊的，所以舊的不算空出來的空間；另一個位置的那一支照樣留著，用掉的至少算兩支加起來；不夠時說「要放得下兩支」、先拿掉哪一支就放得下（`fits`），另一支也佔著多少）。不是影片檔（type 不是 `video/*`、副檔名也不是 .mov／.mp4／.m4v／.webm，`isVideoFile`）後台和投影幕都先擋下來。寫入和拿掉用 Web Locks（`xb-stage-video`）排隊：同一個瀏覽器裡同時只有一個頁面在存或拿掉；拿到鎖時先清掉所有沒人用的塊（不是兩個位置裡的），寫完在換那個位置的同一個交易裡刪掉其他所有的塊、只留新的這支和另一個位置那一支（`keepGaps` 算出要刪的鍵範圍；不會留下第二份 345 MB；拿掉也不會清到別的頁面存到一半的塊）。IndexedDB `xb-stage-video` v2：`meta` 兩筆 `slot1`、`slot2` = `{ id, name, size, type, savedAt, duration, width, height, chunks, chunkBytes, persisted }`（沒有就是沒選）；`chunks` 每 8 MiB 一塊 Blob，鍵 `[id, i]`（看得到存到幾 %；兩支的 id 不一樣，放在同一個 store）。全部塊寫完才在同一個交易裡換那個位置、刪舊的塊；中途失敗清掉這次寫的，原本的兩支都不動。**v1 → v2**：新版第一次打開時（`onupgradeneeded`，同一個交易）把以前那一筆 `current` 原封不動搬到 `slot1`（`migrateMeta`；影片 1 已經有別支就放影片 2），塊不動，不用重選、不用重存。升版本也讓還開著的舊版頁面打不開資料庫（舊版存影片時會把影片 2 的塊當成沒人用的刪掉）；舊版頁面收到 `versionchange` 會關掉連線，**之後它自己好不了，要重新整理**：舊的投影幕在後台換影片、拿掉影片（`video` 訊息）時用 v1 開、失敗（`VersionError`）、左邊變黑，報 `error: store`；它的 `status` 沒有 `videos`，新版後台（`statusText`）認得出來，不照它報的說「存不了影片」，改說那個分頁是更新以前的舊版、請到投影幕按 F5（紅字，狀態列「投影幕要重新整理（F5）」）。舊的後台分頁選影片會說「這個瀏覽器不能存影片」（舊程式，改不了）：README 寫了更新以後 /stage、/admin 都要重新整理。**不能退回 v1 的版本**（Vercel Instant Rollback 到 2026-12-06 以前）：舊程式 `indexedDB.open('xb-stage-video', 1)` 遇到 v2 一定是 `VersionError`，左邊一直全黑、再選也存不進去；只能在那個 Chrome 清掉網站資料（兩支影片都會不見）再選，README 的疑難排解寫了。API：`slots()` → `[影片 1, 影片 2]`、`info(n)`、`save(file, onProgress, n)`、`load(n)`、`remove(n)`（不給 n 兩支都拿掉）。345 MB 的 MOV 在本機約 5 秒。錯誤：`empty`、`codec`、`read`、`quota`（說差多少、無痕視窗要改一般視窗）、`store`、`blocked`、`broken`、`decode`、`play`，每個都有一句中文。
- **拿掉**：那一排按兩次（「再按一次拿掉」5 秒內）；刪那個位置和它的塊（另一支留著），投影幕只剩一支就重複播那一支、兩支都沒了回到全黑，原本的檔案還在電腦裡。
- **長期保存**：`persist()` 在 Chrome 多半不答應（實測一般視窗也一樣）；沒答應影片照樣存著，只有硬碟快滿時才可能被清。後台照實說，請工作人員開展前看「已存」那一行。後台在沒看到投影幕時存好，會提醒影片只在這個瀏覽器裡。
- **BroadcastChannel `xb-stage`**（每個收到的訊息都先過 `parseMsg`，不認得的丟掉；誰都不回音）：

  | type | 方向 | 欄位 | 收到的人 |
  |---|---|---|---|
  | `hello` | 後台 → 投影幕 | — | 馬上回一次 `status` |
  | `video` | 後台 → 投影幕；投影幕按 V 存好後 → 其他頁 | `id`（null = 拿掉了）、`slot` 1／2（舊的頁面沒帶） | 投影幕重讀兩個位置的 meta（`filmLoad`），和手上的同一支（id 一樣）不動、換了的換上去、拿掉的清掉（正在放的那一支沒變就不會被打斷）。後台重讀 meta |
  | `sound` | 後台 → 投影幕 | `volume` 0–1（0.05 一格）、`muted` | 投影幕記進自己的 localStorage `xb:stage:sound`，照著做（見下面「聲音」） |
  | `brush` | 後台 → 投影幕 | `size` 0.5–1.5（0.05 一格，`brushOf`） | 左上毛筆字的大小：投影幕記進自己的 localStorage `xb:stage:brush`，正在寫的那一句馬上跟著縮放（見「右半邊版面的改版」的左上） |
  | `qr` | 後台 → 投影幕 | `size` 0.5–2（0.05 一格，`qrOf`）、`show` true／false，至少一個 | 葉子那一塊右下角 QR code 的大小、要不要顯示：投影幕記進自己的 localStorage `xb:stage:qr`、`xb:stage:qr-show`（`'0'` 是收起來），馬上重排（見「右半邊版面的改版」的右下 QR code）（2026-12-05） |
  | `preview` | 後台 → 投影幕 | `black` 30–70 整數 | 右半邊、網址沒有 `black=` 時馬上換 `--black`（不改 `HALF.black`、不寫 localStorage） |
  | `preview-end` | 後台 → 投影幕 | — | 回到存好的寬度 |
  | `display` | 後台 → 投影幕 | `display`（POST 回來的那一份；`displayOf` 檢查：mode full／half、black 30–70、pot 0–120、v 大於 0 且不晚於現在加一天，只留這四個欄位） | 走原本的 `takeDisplay`（比手上新才收、記在這台、倒茶中先不換），預覽收掉 |
  | `status` | 投影幕 → 後台 | `id, state, error, slot, videos[2], video{…}, stored, volume, muted, half, black, saved, preview, lock, t, view{w, h, dpr}, fs, saving, brush, zoom, qr, qrShow` | 後台照最近 6 秒內收到的那一個寫「投影幕：……」（`slot`：正在放影片幾，「正在放影片 1（兩支輪流播）」；`videos`：兩個位置各 `{ id, name, size, duration, width, height, error, stored }` 或 null，沒在放的那一支放不出來時後台那一排紅字、「投影幕：」那一行和狀態列說「影片 2 放不出來，先跳過它」；`video`、`t` 是正在放的那一支）；滑桿、勾勾照 `brush`、`qr`、`qrShow`（舊的投影幕沒報 `qr`、`qrShow` 是 null，後台照自己手上的） |
  | `bye` | 投影幕 → 後台 | `id` | 投影幕關掉了（`pagehide`：送完 bye 就不再送任何訊息，關的時候影片停一下發的狀態不會讓後台以為還開著） |

  投影幕每 2 秒、狀態一變就送 `status`。`state`：`off`（沒影片）、`loading`、`saving`、`full`（全螢幕版面，停著）、`sound`、`muted`、`blocked`（Chrome 擋住聲音，要有人在投影幕視窗按鍵）、`paused`（右半邊卻停著，例如被外面停了；投影幕正在接著放）、`error`（這個瀏覽器存不了、也沒有影片時說「存不了影片，左邊是全黑的」，不說放不出）。後台 6 秒沒收到就說「這個瀏覽器裡沒看到開著的投影幕視窗」；同一個瀏覽器開著兩個以上的投影幕時警告「每一個都會出聲音，請關掉多的」。「投影幕：」那一行是 `role=status`，字變了才寫；播到哪裡（每秒都變）放在旁邊不唸的地方（`statusText` 回 `{ text, kind, time, alert }`）。`blocked` 是紅字（`err`，2026-12-05：工作人員在筆電上一直沒發現投影幕沒聲音），開頭就說「沒有聲音！請到投影幕畫面上按一下」，也說後台按「開聲音」不算、怎麼用 `--autoplay-policy` 不用每次按；`alert`（`blocked`「投影幕沒有聲音：請在投影幕畫面上按一下」、`paused`、放不出來時才有）放在後台最上面的狀態列（`#bar-film`，紅色、點了跳到「左邊的影片」）。
- **聲音**：投影幕先試有聲音的 `play()`；Chrome 回 `NotAllowedError` 就靜音放、貼紙條「按一下這裡或任一鍵開聲音」、狀態 `blocked`。投影幕視窗上第一次按（滑鼠或任一鍵，F 也算；不擋事件）就開聲音，這一頁之後換影片、換版面、後台開聲音都不用再按；重新整理要再按一次，除非 Chrome 用 `--autoplay-policy=no-user-gesture-required` 開（README）。後台按「開聲音」時投影幕直接把影片開聲音試試：Chrome 准（有人按過、用 `--autoplay-policy` 開、Chrome 自己准這個網站）就有聲音；不准的話 Chrome 會把影片停下來，`pause` 事件照 `pauseAction` 判成 `block`，改回靜音接著放、照實說 `blocked`，不假裝有聲音（從別的視窗開聲音不算有人按過）。影片自己停了（`pauseAction`）：本來就要停（全螢幕版面、換影片中）或這一頁看不到 → 不管（看得到了再照版面放）；有聲音又沒人按過 → `block`；其他（鍵盤媒體鍵、Windows 媒體控制、靜音時被停）→ 照原本的樣子接著放（10 秒內最多 5 次）。另外 `mediaSession` 的 pause／stop 設成不做事，play 照版面放。
  看門狗（`filmWatch`，和報狀態同一個 2 秒的計時；規則是純函式 `watchAction`，2026-12-05 使用者：「會有播一播聲音被卡掉的問題……像現在就沒有聲音」）：右半邊、有影片、看得到、沒在讀、沒有放不出來的錯時——停著 → 再放（不管上面 5 次的上限；`play` 錯誤也再試，成功就收掉）；說在放、時間 `STUCK_MS`（8 秒）沒動 → 原地跳一下（`currentTime` 設回同一個地方），跳了再 8 秒還不動 → 同一個網址重新載入、從那裡接著放（`filmReload`）；被擋著但這一頁其實有人按過（`userActivation.hasBeenActive`）→ 開聲音；沒被擋，靜音、音量卻和 `film.snd` 不一樣 → 改回來（Chrome 不准的話照上面 `block`，不會來回切）；有聲音、時間在走，`webkitAudioDecodedByteCount` 卻 8 秒沒變 → 原地跳一下（一分鐘最多一次；只看解出過聲音的影片——`hasAudio`，靜音時 Chrome 一樣解，所以靜音放著也認得；沒有聲軌的影片這個數字一直是 0，不去跳它，不然整場每分鐘畫面頓一下；聲軌比畫面早結束的影片——片尾沒有聲音——跳過一下聲音還是沒進來，就記下聲軌大約在哪裡結束（`audEndT`），這支影片之後每一圈到那裡都不再跳，最多頓一次）。出錯回到全黑那一次的重新載入 20 秒還讀不好：看門狗看不到它（沒有 `on`），所以記成出錯（後台看得到）、隔 `RETRY_GAP_MS` 再試，不會一直黑著。被擋著、沒人按過時不去試開聲音（Chrome 會把影片停一下，又開不了）。`error` 事件（`retryIn`）：上次重試 `RETRY_GAP_MS`（60 秒）以前 → 3 秒後同一個網址重新載入、從壞掉的地方接著放；剛試過又錯 → 回到全黑、後台照實說放不出來，這支影片放出來過（`playing` 過）的話等到上次重試的 60 秒以後再重新載入（一時的錯，例如 GPU 重開中；讀好了再亮出來），一直錯也是一分鐘最多一次；從來沒放出來過的（檔案或格式本身不行）不再試，等工作人員換影片。以前整頁只試一次、或重試馬上又錯，就整場全黑到有人重新整理。這支 MOV 在 Chromium 裡實測：循環到頭時聲音照樣接著（只有一次 `seeking`、`waiting`，沒有 `pause`）；影像的 edit list（從 0.601 秒開始）有照著放，畫面和聲音沒有錯開。音量 0 算靜音。投影幕上按 M 也可以靜音／開聲音；紙條還在時按 M，那一下只算開聲音（不再切回靜音、不記成靜音）。`filmInit` 丟出錯誤時投影幕照樣跑（左邊全黑），`applyDisplay` 裡叫的 `filmSync`、`filmPreviewDone` 也自己接住錯誤。換影片時新網址一設好就放掉舊的 object URL。
- **兩支怎麼輪**（stage.html 的 `filmShow`、`filmEnded`；2026-12-06）：影片 1、影片 2 各有自己的 `<video>`（`#film-video`、`#film-video-2`），一直各放各的那一支（換支不換 `src`、不重新載入）。正在放的那一個有 `.cur`，另一個 `visibility: hidden`（不是 `display: none`）停在開頭、畫面已經解好。兩支都放得出來時兩個都不循環（`filmLoop`：`loop = false`），放完（`ended`）就把 `.cur` 換過去、從頭放，剛放完的那一個回到開頭等下一輪（`nextSlot`）；快放完的 1.5 秒前先把下一支跳到開頭一次（`filmWarm`：Chrome 會收掉停很久的影片的解碼器，跳一下讓它先準備好）。實測換過去約 0.1 秒內就在放，中間沒有黑畫面。只有一支就 `loop = true`。開頁時兩支一起讀，從影片 1 開始（影片 2 先讀好也等影片 1，影片 1 讀不出來才先放影片 2）。`film.video` 永遠是正在放的那一個：看門狗、`pauseAction`、M 鍵、後台的音量、`mediaSession` 都只對它；另一個的 `pause`、`play`、`volumechange` 不理，`error` 兩個都接。換過去時：`--film-ar` 照新的那一支（兩支比例不一樣時影片區跟著變高變矮）；看門狗的計時、聲音的資料重新算（換的時候不會誤判卡住）；有沒有聲軌（`hasAudio`）、聲軌在哪裡結束（`audEndT`）、出錯重試（`retryAt`、`played`）每一支各記各的；音量、靜音照 `film.snd`，Chrome 擋著聲音（`blocked`）就靜音放——有人按過的頁面，換一個 `<video>` 照樣有聲音；不准的話和以前一樣改靜音、貼紙條、後台紅字。放完停在最後那一下：`pause` 事件（`pauseAction` 的 `ended`）不管、狀態不報「停住了」（不然每換一次後台的狀態列就閃一下紅色）；萬一沒收到 `ended`，看門狗看到停在最後（`watchAction` 的 `'next'`）就換下一支，不會當成卡住、也不會把同一支從頭再放。沒在放的那一支出錯：照 `retryIn` 重試（3 秒後重新載入；從來沒放出來過的再錯就不試），這段時間不輪到它、正在放的那一支改成循環；後台那一排紅字、狀態列「投影幕的影片 2 放不出來」。正在放的那一支出錯：另一支放得出來就馬上換過去（壞的那一支在旁邊重新載入，好了再加回來輪），沒有另一支就照以前（3 秒後同一個網址接著放；再錯回到全黑）。工作人員換掉正在放的那一支：新的讀好馬上換上去（和以前一樣）；換掉沒在放的那一支：正在放的不受影響，輪到時放新的。
  實測（2026-12-06，Chromium，靜態預覽 `?half=right&black=60`，頁面裡用 MediaRecorder 錄的三支短片 640×360 5 秒、480×360 4 秒、400×400 3 秒）：舊版只有一支（`current`）的資料庫打開後搬到 `slot1`、塊不動；1 → 2 → 1 連續換了十幾次，每次 0.0–0.2 秒內在放、`--film-ar` 跟著換，沒有重新載入、沒有原地跳一下、沒有「停住了」；放著影片 1 時把檔案拖進投影幕存到影片 2（不打斷影片 1）；拿掉正在放的影片 2 → 馬上換回影片 1、改成循環、影片 2 的塊刪掉；把影片 2 換成壞的檔案 → 換到影片 1、重試一次後記成 `codec`、影片 1 自己循環，後台那一排和狀態列說影片 2 放不出來；後台兩排的選、換、拿掉都試過。
- **比例**：「左邊黑色區塊」一格 1 %（伺服器的 `displayInput` 本來就收 30–70 的整數）。拉滑桿時同一個瀏覽器的投影幕馬上換（`preview`，每 4 秒再送一次；投影幕 12 秒沒收到就自己回去），影片不重放。「套用到投影幕」照舊 POST `display`，成功後再送 `display` 訊息，同一個瀏覽器的投影幕馬上換、不用等 GET；別台電腦照舊半分鐘內。沒套用的預覽在這些時候收掉、投影幕回到存好的值：滑桿拉回存好的值、改選全螢幕、按「回到預設」、後台這一頁看不到（切走分頁、縮小、關掉）、登出、三分鐘沒動也沒套用（滑桿也拉回去，說「三分鐘沒套用，投影幕回到原本的 50%。」）。表單和存好的不一樣時，套用鍵旁邊標「還沒套用」；下面一行說預覽的狀況（正在預覽、投影幕是全螢幕版面看不到、網址鎖住 `black=`、沒看到投影幕；和存好的一樣時說「拉滑桿時投影幕馬上跟著變」）：這一行一直佔著位置（`min-height`）、字裡不放滑桿的值、字沒變就不寫——拉滑桿時下面的版面一動，Chrome 會把拉到一半的滑桿放掉（之前只拉得動一格）。再下面一行：「影片約 1248×702（投影機 1920×1080 時）」，投影幕全螢幕時改用量到的視窗大小（CSS px × `devicePixelRatio`＝實際像素）；網址鎖住 `black=` 的投影幕照它自己的寬度算。

## 投影端 `stage.html`（Artifact 格式頁面，同 `quiz.html` 的寫法；build-site 產生 `site/stage.html`，網址 `/stage`）

- 1920×1080 投影為主，也要能在一般筆電視窗正常顯示；拿掉茶樹，只留生成的歌詞。
- 版面：
  - 中間大大的四句歌詞，每個字下方有台羅；用到的觀眾詞用淡金色底標出，旁邊小字「來自觀眾」。（後來改成茶菁綠的螢光筆；2026-12-04 起最新一泡裡剛上去、或第一次上去的詞是蜜桃粉、掛「新採的詞」，見下面「右半邊版面的改版」。）
  - 歌詞下方一行白話翻譯、一行「參考：〈歌名〉」。
  - 側邊或底部是最近上傳的詞（台語＋台羅），新詞進來時從底部飄上來。
  - ~~角落放手機頁網址的 QR code~~（2026-11-25 拿掉，見下面「茶壺」：現場另外貼 QR code）。
- 動畫：
  - 新歌出現時，一句一句、一個字一個字浮現，台羅跟著字出現。
  - 生成中顯示精靈正在寫歌，旋轉的金色光點加一句「精靈正在把大家的詞寫成歌……」，舊歌淡出成半透明；繞著精靈的是這次一定要用的詞，再補上剛送來的詞。
  - 詞飄進畫面。
  - `prefers-reduced-motion` 時全部改成直接出現。
- 每 30 秒一次（`document.hidden` 時暫停，切回來馬上跑一次）。30 秒從這一次**開始**時算；這一次有 POST 就從 POST 的那一刻算，所以寫歌花的時間不會把節奏拖慢。新歌最快兩分鐘一首、沒有待寫的詞就不寫（伺服器的 `due` 管；2026-12-04 以前新詞一直來時大約每 30 秒就有一首）：
  - `GET /api/central`；`due` 時呼叫一次 `POST /api/central`，期間顯示生成動畫，結束後重新 GET。新歌一到就馬上放（浮現動畫），蓋過正在輪流的舊歌。兩次 POST 至少隔 30 秒；被頻率限制擋下等 60 秒。
  - 新舊看 `rev`（CDN 會回舊快取）：rev 比手上的舊 → 整份不用；一樣 → 詞照伺服器、歌只往前走（`at`）；比較新 → 全部照伺服器，所以工作人員拿掉的詞跟著消失（就算是最新的那個），目前的歌被刪掉（`--drop-song`）就不再放它、改輪流之前的歌（印章寫「再唱」）。沒有 `rev` 的回應照以前（詞看最新的時間、歌看 `at`）。
  - 這 30 秒沒有新歌：換下一首之前的歌（輪流清單是目前這首＋`recent`，最多 10 首；只在畫面上換，不問伺服器、不呼叫精靈）。最新的一首印章寫「新歌」，之前的寫「再唱」。
  - 狀態說 `generating`（別台正在寫）或 POST 回 202：顯示寫歌動畫，改成每 8 秒 GET，等新歌出現；狀態說不在寫了（等了 20 秒以上，避開 CDN 的舊快取）或 150 秒到了就收起來。
  - 閒置多久都照樣每 30 秒 GET。
  - **兩分鐘一首**（2026-12-04 使用者：「大螢幕改每兩分鐘出一首新歌」，接著選了「有新詞才寫」與「15 分鐘換壺」；同一句也說「不用下一場對褒了」——頁首的倒數前一版已經拿掉）：GET 帶 `dueAt` 時，投影端在 `dueAt` ＋ 1 秒多問一次（`dueCheckAt`），due 就請寫歌，不用等下一次 30 秒的 GET；新詞一直來時兩首開始寫的時間隔約 2:01（平常那一次剛好落在 1:55–2:00 時也會在那時寫）。一個 `dueAt` 只排一個計時器（`dueAt` 變了就換掉舊的，變早也換：例如冷卻排到 5 分鐘後，工作人員在後台馬上寫了一首；已經過了的不排）。請寫歌時取消排著的那一次（`dueSeq`，連剛好遇到正在問、等著再試的那一次也取消），寫好的回應會帶下一首的 `dueAt`；伺服器回「不用寫」時帶回同一個 `dueAt` 也能再排，這台的時鐘慢太多也最多等 10 分 5 秒，分頁看不到時不問（切回來馬上 tick）。那一次回應還說不 due、`dueAt` 卻已經過了（CDN 的舊快取：s-maxage 5 ＋ SWR 10，最多舊 15 秒；或這台的時鐘比伺服器快）就再問，隔 6 秒、再隔 9 秒（第三次一定是 15 秒以後算的），之後照 30 秒的節奏。`nextAt` 多問的那兩次 due 也請寫歌：安靜了兩分鐘以上之後的第一個詞，上投影幕後 1–7 秒就開始寫；GET 沒剛好在它等的那 15 秒裡（看不到 `nextAt`），下一次 30 秒的 GET 也在它上去後 30 秒內。POST 與它後面那次 GET 的回應也看 `nextAt`、`dueAt`（寫好的那首帶著下一首的 `dueAt`）。請寫歌照樣至少隔 30 秒（`postBlockedUntil`；伺服器每 IP 每分鐘 2 次），拿不到鎖、被擋下照舊等 60 秒。後台「馬上寫一首新歌」不受兩分鐘限制（`force`）。寫歌動畫、倒茶、換壺時接著放上一壺的歌、減少動態都不變。測試：`test/stage-due.test.js`（「輪詢」那一段原樣拿出來，用假的時鐘、照 `isDue`／`dueAtOf` 的假伺服器、有沒有 CDN 快取兩種跑，看時間）。
  - **示範模式**（`?demo`）照同一條規則縮小：每 8 秒問一次、兩首至少隔 32 秒（也是 4 次問），門檻早 1 秒，也帶 `dueAt`。示範的詞 8–24 秒來一個，所以大約半分鐘一首新歌，看得到寫歌和輪流。
  - 頁尾顯示「還有 N 個詞等著寫進歌裡」；寫失敗時加上「精靈這次沒寫成，等一下會再試」，新歌來了（不管哪一台請的）、或已經沒有要再試的（沒有待寫的詞，也不是還在等第一首）就收起來。
  - 韻腳照 `song.rhymingLines` 標：第一組紅點；前二後二（`rhymePattern` 是 `AABB`）的第 3、4 句是綠圈，同手機。
  - 示範模式（`?demo`，或從本機檔案、預覽快照打開）的 3 首歌都要接受得了，標好 `rhymePattern`、`rhymingLines`，其中一首是前二後二。
- 配色延伸目前網站：夜晚茶山，深茶綠底、米白歌詞、金色點綴、朱紅印章；字型同 `index.html`（LXGW WenKai TC＋Noto Sans）。畫面上不寫「AI」。
- **後台選的版面**（2026-12-01）：`GET /api/central` 帶 `display`（後台設定過才有）時，投影端照它換全螢幕／右半邊、黑色區塊寬度（茶壺多久浮一次的 `pot` 從 2026-12-03 起不看），**不重新整理頁面**（按 F 的全螢幕重新整理就掉了，要有人到投影機前按鍵）。
  - 網址優先、一個參數一個參數看：`?half=right`／`?half=full`（新的）鎖住版面；`?black` 鎖住黑色寬度（`?pot` 從 2026-12-03 起沒有作用）；網址沒有的照後台，後台沒設定過就是全螢幕、黑 50 %。其他的 `half` 值（例如 `left`）＝照後台。`?demo`（和本機檔案、預覽快照）不看後台。原本的 `?half=right&black=40` 連結照舊。
  - 只收 `v` 比手上新的一份（CDN 的舊快取不會把版面換回去），收到就記在這台的 `localStorage`（`xb:stage:display`）：重新整理或重開投影機時，樣式表後面那一小段 script 在畫出任何東西以前就照它換好版面。
  - 換的時機：倒茶中、等著倒茶時先不換，之後每次 render 再看一次。只改黑色寬度 → 直接換（歌照新的寬度重新縮放）；全螢幕 ↔ 右半邊 → 右半邊的狀態（茶壺浮著、計時器、等著的葉子）從頭來、`pot-up` 拿掉、「精靈正在……」的紙條搬到該在的地方，目前這首在新的版面上重新浮現一次。右半邊的 500 ms 計時只開一次，全螢幕時不跑。
  - 實測（本機，沒有 CDN）：按下「套用到投影幕」到投影端換好 14–23 秒；正式站加上 CDN 最多約 45 秒。
- **左邊的影片**（2026-12-02，見上面「左邊的影片與即時連動」）：右半邊版面、這台瀏覽器存了影片時，左邊黑色區塊（`.film`，`position: fixed; left: 0; width: var(--black)`，底 `#000`）播放（兩支就輪流，一支就循環；2026-12-06），`object-fit: contain`（投影片的字不會被裁掉）；2026-12-03 起靠頂（見下一條）。全螢幕版面時 `display: none` 而且暫停，換回右半邊從停的地方接著放；換黑色寬度只改區塊大小，從不換 `src`、不 `load()`（測試檢查），影片不重頭放。沒選影片 = 原本的全黑；示範模式不開、不連 BroadcastChannel。樣式表後面那一小段 script 不變，第一個畫面照樣是黑的，影片讀好才出現。播放出錯重試一次（3 秒後、接著原本的時間），再錯就回到全黑，只在後台說。
- **右半邊版面的改版**（2026-12-03，試玩之後）：
  - **影片靠頂**：左邊的影片在最上面、整個左邊的寬，高＝寬 × 影片的高寬比 × `--film-zoom`（預設 1.085；放大後最高 72vh、沒放大就比 72vh 高的照舊，無論如何最高 75vh；沒有影片或還沒讀好照 16:9），`object-position: 50% 0`。
    2026-12-04 使用者（2000×1250 的 16:10 投影、黑 70 %，原本影片到 785）：「把影片再放大一些 可以裁掉旁邊一點沒關係 到大概紅線的地方」——紅線約在 855（畫面高的 68 %），
    所以放大 1.085 倍：影片照比例縮到和影片區一樣高（上下不裁）、左右置中，寬出來的左右各裁掉約 4 %（`.film` 剪掉）；直的、或碰到 75vh 上限時比黑色區塊窄的照舊左右留黑。
    16:9（1920×1080）黑 70 % 時放大到 72vh 為止（影片 778、葉子 302px；只到 75vh 的話葉子只剩 270px，一壺 36 片葉子擠成一團）；使用者的 16:10 到不了 72vh，照樣到紅線。網址 `?filmzoom=1–1.3` 可以調（樣式表後面那一小段 script 設 `--film-zoom`；1 就是以前的不裁）。
    毛筆字（`.brush`）、葉子（`.leafbed`、`.leafhill`）都跟著 `--film-h`，葉子區變矮時 `js/stage-leaves.js` 的 ResizeObserver 重新排。後台「影片約 W×H」照 `filmBox`：投影幕的 status 帶 `zoom`（網址 `?filmzoom` 改過就是那個數，沒改是 `FILM_ZOOM`），後台照它算。沒選影片時這一塊照樣是黑的（不讓葉子往上擠滿：毛筆字有一塊安靜的暗底，工作人員換影片時版面也不會跳）。
  - **右下：給手機掃的 QR code**（`js/stage-qr.js` 的 `cardBox`、`svg`；stage.html 的 `qrInit`、`qrLayout`、`qrSet`）：2026-12-05 使用者（2000×1250 的螢幕、`/stage?half=right&black=70`，在截圖上葉子那一塊的右下角畫了紅圈）：「幫我在大概紅圈的位置再補上個 "/meet" 的 qrcode，然後要能縮放大小 葉子碰到一樣會彈走」。
    只放右半邊時，葉子那一塊（`#leafbed`）的右下角一張平的米白紙（`.qrcard`，z-index 3：在葉子、茶山上面，紙紋、紙條、右邊的茶壺不受影響），上面是 `location.origin + '/meet'` 的 QR code（正式站 `https://tea-song.vercel.app/meet` 是版本 3-M、29×29，四周留 4 格白邊共 37 格；格子是 `--ground-dark`，紙是 `--paper`），底下一行小字「手機掃一下，來茶園相褒」（字小於 10 px 就不放，整張給 QR code）。
    大小：100 % = 螢幕高的 17 %（使用者的 2000×1250、黑 70 % 是 212 px，就在紅圈裡），離右邊、底邊各 1.4 vh（至少 8 px）；最高到葉子那一塊的高減上下的邊（200 % 在那個螢幕上被夾到 358 px），QR code 也不比葉子那一塊寬；太小（QR code 不到 56 px）就不放。全螢幕版面、收起來、葉子那一塊是 0×0 時不放。
    工作人員調：後台「左邊的影片」卡的「QR code 大小」（50–200 %，5 % 一格，回到 100%）和「顯示 QR code」勾勾（BroadcastChannel 的 `qr`，拉的時候一秒最多送 10 次），或投影幕上按 `,`／`<` 小一點、`.`／`>` 大一點（一次 5 %）、Q 收起來／放出來（有按 Ctrl／Alt／⌘、輸入法組字不算；按住 Q 不放不會一直切；只在右半邊版面有用——全螢幕看不到卡，按錯 Q 也不會偷偷收起來，後台隨時都調得到）。投影幕記在自己的 localStorage（`xb:stage:qr`、`xb:stage:qr-show`），`status` 帶 `qr`、`qrShow` 回報，後台照投影幕報的值。
    葉子碰到它彈開：`qrLayout` 把卡的長方形（葉子那一塊的座標）交給 `leaves.setBlock`，`js/stage-leaves.js` 當障礙物——和碰邊一樣用碰邊框、彈性 0.90，每一小步走完都推乾淨（推的方向挑疊得最少、而且那一邊放得下葉子的；卡貼著右下角，所以往左或往上）；新的葉子不從它底下吐（`spawnX`），排位置不排在它上面，算擠不擠時扣掉它的面積。卡變大、剛放出來時，擋葉子的長方形照卡的 CSS 一樣的時間、一樣的曲線長過去（`blockMoveS` 0.4 秒；剛放出來 `blockInS` 0.45 秒、從右下角 0.15 倍長出來，和 `qr-in` 一樣；曲線是 `--ease-out` 的 cubic-bezier(0.2, 0.75, 0.25, 1)，`easeOut`），蓋到的葉子被邊推著滑出來：一步最多推 `blockPushV`（每秒 600 px × u），推不完的那幾步可以有一點在卡底下（卡畫在葉子上面）。2026-12-05 檢查：卡上面那條縫放不下葉子時（使用者的螢幕 145 % 以上），原本一步就把卡上面的葉子往左推 260–290 px，看起來是瞬間移動；現在一格（1/60 秒）最多走十幾 px。葉子那一塊換大小時，卡的長方形先照比例縮放，再等 `qrLayout` 交新的過來（葉子的 ResizeObserver 比較早）。換黑色寬度、影片高度、視窗大小時葉子那一塊的 ResizeObserver 重排。收起來就沒有障礙物。減少動態：直接換、葉子重新排好。
    測試：`test/stage-qr-card.test.js`（大小的上下限、只在右半邊、網址掃得回來、記在這台、按鍵、後台滑桿和勾勾、`qr` 訊息、障礙物：40 片葉子走 1500 步每一步都不疊在卡上、碰到左邊往左彈、碰到上面往上彈、卡變大時照 CSS 的時間和曲線長過去、葉子一格最多走 30 px、1.5 秒內都推出去、卡上面放不下葉子時 100 → 150／200 % 也不跳、不從它底下吐；全螢幕版面按鍵不動）。
  - **左下：觀眾的葉子**（`js/stage-leaves.js`）：影片底下到畫面底，`GET /api/central` 的 `words`（最新 40 個，不分壺：`LEAF_SCOPE = 'all'`，換壺時不清空；觀眾的詞過了 15 秒才列出來）一個詞一片茶葉。新的從底下中間「吐」出來（0.35 → 1.12 → 1、赭金色的環、剛來的 20 秒是蜜桃粉），慢慢漂（24–40 px/s，越擠越慢）、碰到邊或別片就彈開。越多越擠：葉子佔這一塊的面積從幾片時 0.40 拉到 40 片時 0.64，再擠才整批縮小（最小 0.66）；超過 40 個最舊的淡掉；工作人員拿掉的詞縮小淡掉。開頁、換大小時直接排好（不吐）。減少動態：不動。葉子後面墊一層很淡的茶山（`.leafhill`，2026-12-03 第二次試投影：左下整塊黑的太空）：stage.html 裡的 inline SVG（viewBox 0 -400 1600 1000，`xMidYMax slice`：照比例蓋滿、靠底，黑 30–70 %、影片多高都不會拉扁；窄高的時候看得到上面兩層遠山，寬扁的時候只看到近的茶山），六層山（`--green-deep` 混進黑色 19–50 %，越近越亮）、一排一排的茶樹（同色系的粗虛線，圓頭）、米白的霧（放射漸層，中間 6 % 往外淡到 0，沒有邊）；山的後面是這一塊的底色：很暗的綠色天（`--green-deep` 10 → 16 %，不是純黑）。平的色塊、不動、不用圖片、不連網（第三次審查：原本窄高的時候葉子區上面還是一整條純黑、霧是一片一片有邊的灰）。
  - **左上：毛筆寫歌**（`js/stage-brush.js`）：影片左上角一句一句寫：2・2・3 三組像樓梯一樣往右下排，字是霞鶩文楷（LXGW WenKai TC 700，米白、柔和陰影，整句後面襯一團淡淡的暗霧；不描邊），照 hanzi-writer-data 的筆順中線把遮罩一筆一筆刷開；沒有筆畫資料的字（擴充區的字、jsDelivr 沒有的字、連不上網）由左上往右下刷出來。一個字 0.4–0.95 秒，整句寫完停 1.4 秒、0.9 秒散掉，一句約 7 秒、一首約 30 秒。減少動態：每句用楷書字型直接放 6 秒。
    - **跟著歌紙**（2026-12-03 第二次試投影：換螢幕比例後左上就沒字了——原本只在新歌倒完茶時寫一次，換版面、分頁看不到時收掉以後要等下一首新歌才再寫）：歌紙上放的是哪一首就寫哪一首——剛泡好的、輪流放之前的、新的一壺還沒有歌時上一壺的、換版面重新浮現的（2026-12-04 起沒有定稿）。寫的時候歌紙不輪換（`rotate` 等它）；寫完了這一壺有兩首以上就讓歌紙馬上換下一首（`rotate(true)`：不用等下一次 30 秒，也不管歌紙放了多久——換版面後歌紙重新浮現會重設放了多久，不這樣的話左上會空著等二十幾秒；寫的時候先拿下一首的筆畫資料，換歌時不用等），只有一首（或精靈正在寫）就休息 10 秒（`restMs`）再寫一次。茶壺浮著、倒茶時不開始寫新的（還在等著開始寫的那一首也先不寫，記著從哪一句寫）；要倒新的一首了（茶壺為了倒茶浮上來、或開始倒）這一句寫完就停（`wind`，排著的別首也換掉），倒完茶從新的那首第一句寫。歌紙換了（撤下、換壺）這一句寫完就換。規則是純計算 `plan`（`test/stage-brush.test.js`），投影端的 `brushFollow` 每 0.5 秒、每次 render 問一次。
    - **打斷了接著寫**：換成全螢幕、分頁看不到時馬上收掉、記住寫到第幾句；換回右半邊、看得到了 1 秒（`resumeDelay`）後從那一句接著寫（休息中被打斷的，從第一句）。換黑色寬度（預覽、套用）、視窗大小、F 全螢幕、Windows 縮放：不收掉，正在寫的那一句照新的大小整句等比例縮放、移到新的左上角（`ResizeObserver` → `fitTransform`），下一句照新的大小排。實測（真的影片、1920×1080）：預覽、套用黑 70、全螢幕↔右半邊來回兩次、分頁看不到 3 秒、1600×900、125 % 縮放、F 都在 1 秒內照樣在寫；右邊放著歌、茶壺沒浮著時左上空著最久 1.3 秒（換句的空檔）。
    - **字的大小**：s = 0.7 × 大小 × clamp(min(0.5·W/寬幾個字, 0.62·H/高幾個字), 40, 128)（W×H 是影片那一塊），再限在整句放得進那一塊（右邊、底下也留和左上一樣的邊）、最小 20 px：預設黑 50 % 一個字 67 px（原本 96）、黑 70 % 90 px。「大小」是工作人員調的 50–150 %（0.05 一格）：後台「左邊的影片」卡的「左上毛筆字大小」滑桿（BroadcastChannel 的 `brush`，拉的時候一秒最多送 10 次），或投影幕上按 `[`／`-` 小一點、`]`／`=` 大一點（一次 5 %；有按 Ctrl／Alt 不算，Ctrl + - 是瀏覽器的縮放）。投影幕記在自己的 localStorage `xb:stage:brush`（重新整理也一樣）、正在寫的那一句馬上跟著縮放，`status` 帶 `brush` 回報，後台的滑桿照投影幕報的值。
  - **右邊：上面歌、下面註**：歌紙上面是大字的歌詞＋台羅，下面是小字的白話翻譯、參考歌、觀眾的詞，左邊和歌詞對齊；兩塊之間不畫線，只靠字的大小分。
    2026-12-04 使用者：「翻譯可以往上一點填補空白，字體稍微大一點 目前太小了 來自觀眾的詞可以留在下面」——翻譯改成緊接在歌下面（隔半個字）、
    `max(21px, 歌字 × 0.34)`、墨色；只有參考、觀眾的詞（`.meta`）貼著紙的下緣。全螢幕版面不變。
    紙上還有空時 `growTranslation`（`fitSong` 縮放完）把翻譯放大（`--tr`，最多 1.6 倍），條件是整首放得下、翻譯沒被截掉、和參考那一行之間至少一個翻譯的字高
    （16:10 黑 70 % 時約 33px，原本 21px 的翻譯下面還空 300px），放到最大之後再小 4px（2026-12-05）。
    **整首一定放得進歌區**（2026-12-06 使用者：「確認主畫面的右邊註釋完全呈現，然後底下用到什麼字不要被截掉」）：原本 `fitSong` 比例算 4 次、最小 0.6 就停，
    翻譯先截成 4 行，小字區又和歌一樣寬（歌一縮、那一欄跟著變窄，翻譯 21px、參考 15px 的下限讓它反而更高）——720p、768p（1080p 開 150 % 縮放也是 720p）、
    1600×900 最下面「來自觀眾的詞」那一行常被歌區切掉或整行看不到，長的翻譯後面是「…」。現在 `fitHalf`（只放右半邊、有歌的時候）：
    (1) 照原本的排法（小字區和歌一樣寬）`--fit` 1 放得下就不動；(2) 放不下：二分法找整首（高和寬）放得下的最大 `--fit`，原本的排法、加 `.wide`（小字區從歌的左邊放到歌區右緣，
    歌照樣置中：`--song-pad` 是歌名、歌、第幾泡那幾排本來的寬，左右各留一樣的空）各找一次；原本的排法縮得和放寬差不多（`NARROW_KEEP`：九成以上）就用原本的排法——
    1080p 黑 30／50 % 本來就要縮一點（`--fit` 約 0.72／0.80），這樣歌紙和以前一樣；差太多（720p、768p 這種矮的畫面）才放寬。
    (3) 最小只縮到歌的字比翻譯的下限（21px）大 `HAN_OVER` 1px（也不小於 `FIT_MIN` 0.5）：**歌永遠是紙上最大的字**（`growTranslation` 放大翻譯也不超過歌的字）。
    還放不下：翻譯、參考、台羅的字級下限降一點（`.tight`：18px、13px、8px），下限跟著降再找一次；(4) 還不行（一兩百字的翻譯）才少放幾行翻譯（`--tr-lines`，後面「…」），
    最少一行；再不行翻譯、參考的下限跟著歌縮（`.tiny`：最多歌字的 0.9、0.7 倍），歌縮到 `FIT_FLOOR` 0.3。歌縮得很小、台羅比一格寬時，那個台羅橫向壓窄（`squeezeTailo`，CSS `scale`），隔壁的台羅不疊在一起。
    整段翻譯都量進去（不再先截 4 行），參考和觀眾的詞在最下面，整首的高不超過歌區就一定看得到。`fitHalf` 把歌區排到剛好滿，所以歌區的大小一變（頁尾連線那行字變多行把歌區擠矮、換黑色寬度、視窗大小）
    就要重排：開右半邊時在 `.song-area` 掛一個 ResizeObserver（`fitWatch`），變了就 `refit`（只放右半邊時歌區的高是格子給的 `minmax(0, 1fr)`，重排不會再觸發它）。
    另外：行首、行尾那個詞的「來自觀眾」「新採的詞」靠邊（同窄螢幕），不伸出歌區；台羅的下限平常照樣 10px，只有 `.tight` 才 8px；
    歌區用 `overflow: clip` 留 6px 的邊，往左歪的第幾泡圖釘不被切。
    驗證：`node tools/stage-fit-check.js` 的 main（22 個 case × 1920×1080、1280×720、1366×768、1600×900、1280×1024 × 黑 30／50／70，加 16:10 兩種）、
    more（1536×864、1280×800、1024×768、1920×960 × 黑 50／70）、extras（QR code、毛筆字大小、動畫照跑），共 580 回合：正式站 7 首、示範 3 首、
    14 個觀眾詞的極端 case 每一格都完整（翻譯、參考、觀眾的詞都沒被切、沒被蓋、台羅不疊），歌的字每一格都比翻譯大（最接近的是 720p 黑 70 %：歌 22.1px、翻譯 21px），
    1080p 黑 30／50／70 的 `--fit`（0.721／0.804／1）和改之前一樣、用原本的排法；正式站和示範的歌台羅只有要 `.tight` 才放得下的 6 格（720p 黑 30／70 %、1024×768 黑 70 %）是 8–9.3px，其他都 10px 以上。
    後面「…」的只有人造的：135、248 字的翻譯在 1024px 以下的高度，和 56 字翻譯加上台羅對不齊的舊資料（720p 黑 50／70 %、1024×768 黑 70 %，少一行）——
    歌不能比翻譯小，所以這幾格比「歌縮到一半」的做法多截一兩行。
    長的台羅以格子為中心往兩邊超出（`html.half .cell` 的欄寬固定成格子寬），第一句的標籤不碰到圖釘（歌名下面至少 26px）。
    有新採的詞時，參考、新採的詞、來自觀眾的詞各一行。
  - **新採的詞**（2026-12-04 使用者：「那個粉紅要特地標"新詞"或是其他更符合整體氣氛的字眼，讓觀眾知道最新的字詞上去了 以及其他沒上去過的都要，
    挑最新的 3 - 5 個」；也要「確保來自觀眾的詞不要有顏色區分 或是當初玩遊戲選採茶阿哥跟阿妹用不同顏色的字」）：歌紙上的觀眾詞全部是茶菁綠的螢光筆，
    只有「新採的詞」是蜜桃粉——**最新的一泡**（剛泡好、伺服器目前的那首；上一壺的「再唱」、輪流到的舊歌都不算）的 `wordsUsed` 裡，兩種都算：
    (1) **剛上去的**：上一首（這台知道的、`at` 比這首早的最新一首）之後、這首之前有人送的詞（看 `words` 的時間）。伺服器寫歌時把所有待寫的詞都寫進去，
    所以這段時間送的就是這首剛採上去的；以前唱過的詞再送一次也算（使用者說的「讓觀眾知道最新的字詞上去了」）。
    (2) **沒上去過的**：這台知道的更早的歌（`GET /api/central` 的目前這首＋`recent` 9 首，加上這台存在各壺裡的歌，`at` 比這首早的）的 `wordsUsed` 都沒有的詞
    （「以及其他沒上去過的都要」）。只從歌詞裡真的標得出來的詞挑（`marksFor` 找得到的；精靈列了卻沒寫進歌裡、或藏在更長的觀眾詞裡的不佔名額）。
    最多 5 個（`FRESH_MAX`）。挑最新的：看 `words`（最新 40 個觀眾的詞，帶送上來的時間），同一個詞取最新的那次，比這首晚送的（下一泡的）不算；
    不在 `words` 裡的（擠出 40 個、工作人員給的）排後面，彼此照 `wordsUsed` 的順序（精靈交回來的順序，不是時間）。純計算 `freshWords`（`test/stage-fresh.test.js`）。
    已知的限制：「沒上去過」只比得到這台知道的歌（伺服器的 recent 約 10 首、這台的三壺約 45 分鐘），更早唱過的熱門詞會再算新的；每台投影機各算各的。
    伺服器的 `xb:central:archive`（500 首）投影端不讀；以後要更準，可以在 `saveCentral` 存歌時就算好第一次上去的詞存在 `xb:central`。
    第一個新採的詞掛「新採的詞」（和「來自觀眾」一樣的藥丸）；「來自觀眾」改掛在第一個不是新詞的觀眾詞。兩個藥丸在同一句裡靠太近會疊在一起：
    `tagsFit`（`fitSong` 每次縮放完）把「來自觀眾」挪到後面第一個不撞的舊詞，都會撞就藏起來，新採的詞優先。量位置用看不見的複本，
    真的標籤只有要換位置時才搬（搬節點會讓浮現動畫重來，換大小、字型載入時「來自觀眾」會閃一下）。歌紙下面：「新採的詞：…」一行
    （蜜桃粉色塊，新到舊）、「來自觀眾的詞：…」一行（綠色塊，其他的詞），一個詞只列一次；都不是新詞就和以前一樣只有綠色。
    顏色只分新舊、不分阿兄姑娘（手機上選的角色不會帶到投影）。左下的葉子照舊：剛來的 20 秒是蜜桃粉（一樣是「新」的意思）。示範模式（`?demo=1`）也看得到：開頁時的那首 5 個；之後每寫一首，當作歌裡有 2 個詞是剛剛有人送的。
  - **茶壺只在寫歌時出來**：寫歌中、等著倒茶、倒茶時茶壺浮到右邊中間；倒完 1 秒縮到頁尾右下角變成小徽章（壺裡的葉子和上面的字跟著淡掉：太小看不清楚；浮上來放大到快好了才放進去，2026-12-03 第二次試投影），其他時候都不放大（不再定時浮上來，葉子來了也不浮：葉子在左下）。`display.pot`、`?pot` 不看。
  - **觀眾的詞約 16–25 秒上投影幕**：`GET /api/central` 有 `nextAt` 時，投影端在 `nextAt` 後 1 秒、7 秒（CDN 最多快取 5 秒）各多 GET 一次（不打亂 30 秒的節奏；due 時也請寫歌，見上面「兩分鐘一首」）。
  - **工作人員拿掉、取消的詞**記進 `xb:words:removed`：2 小時內觀眾再送一樣的詞 422（訊息和不雅詞一樣），寫好的歌 15 分鐘內用到也不放上去。
  - **讀詞庫多讀到 80 筆**（`STAGE_WINDOW`）：等著的觀眾詞很多時，已經上去的詞不會從投影幕上消失（再取最新的 40 個）。

### 茶壺（2026-11-25，配合第三組概念「茶越泡越濃」，見 `../CONCEPT.md`）

只改投影端，伺服器不動。上面的規則照舊，以下幾點取代原本的版面：

- **每 15 分鐘換一壺**（原本叫「一壺＝一場對褒」；2026-12-04 起畫面上不再有「場」；同一天使用者選了「15 分鐘換壺」，原本 20 分鐘）：預設每 15 分鐘一壺，從半夜 0 點起算（每小時的 :00、:15、:30、:45 換壺）。網址參數（給工作人員，畫面上不顯示）：`?every=15`（分鐘；`0` 不分壺；要回到 20 分鐘就 `?every=20`）、`?start=10:00`（從今天幾點起算）。~~`?show=5`（一場開始後放定稿幾分鐘）、`?finale=4`（定稿最多放幾泡）~~：2026-12-04 拿掉，網址上有也不看（見下面「倒數與定稿拿掉」）。
- **整面橫幅，左邊大茶壺、右邊歌**（2026-11-25 第二版，使用者在「壺左上／歌左下／翻譯右」和「壺左／歌右」兩案中請我挑，挑了後者：16:9 左右分欄時歌詞字最大，倒茶的方向也順著往右）。頁首橫跨：標題（2026-12-04 起右邊不倒數）；左欄：「這一壺茶」＋葉子數＋茶色說明一行、下面整塊是大茶壺；右欄：歌（翻譯、參考歌在歌下面）。窄螢幕改成上下排，歌在上、壺在下。
- **玻璃茶壺**（取代「送上茶山的詞」清單與精靈光圈）：大茶壺占滿左欄（第三版，2026-11-25：使用者要「字不要跑出茶壺、塞多一點字、壺弄大占滿版面、茶杯平常不出現、QR code 與頁首副標拿掉」）。整個場景是一張 SVG（viewBox 400×280），壺身形狀寫在 `stage.html`「茶壺的形狀」那一段，外框、剪裁與葉子能排的寬度都從同一組曲線算。這一壺最新的詞（最多 40 片，＝伺服器給的數量）是葉子，一列一列排在茶面下：最新的在最上面一列中間（金色），越舊排得越下面、越淡；每列左右留玻璃厚度＋攪拌晃動的幅度，再用壺身剪裁，所以葉子不會跑出壺外。全部排得下就用最大的字，排不下先換小一號（16 → 14 → 12.5 → 11），還是排不下才捨掉最舊的。一個字的葉子 40 片都放得下，兩個字的 30 片以上。新詞從壺口落下、沉進茶裡。壺一開始就裝滿水，變的是茶色；茶色隨葉子數變濃（`1 − e^(−n/10)`，淡黃綠 → 琥珀 → 深茶色），歌的後面也暈著同樣的茶色。壺上方一行「這一壺茶　n 片葉子　茶色：清淡／清香／甘醇／濃郁 · 已經泡出 n 泡歌」。
- **精靈寫歌中＝加熱**：壺底下的火光一閃一閃、茶面晃動、葉子被攪著轉、熱氣變多；右邊的歌淡下去，中間寫「精靈正在把葉子泡成下一泡歌……」。
- **新的一泡＝倒茶**（約 4.6 秒）：茶壺縮小到左邊（0.6 倍），右邊出現茶杯 → 壺繞著壺底右邊往右傾 34°，茶從壺嘴流進杯子、杯子滿起來；壺裡的茶面反著轉，所以傾斜時一直是水平的，倒的時候水面稍微降一點（`DRAIN`）。葉子浮在茶裡、和茶面一起反著轉：字一直是水平的，和壺同樣 0.8 秒漂到傾斜的壺身裡、降下來的茶面下（`layoutLeaves` 的 `tilted`；傾斜的壺裝得下的地方比較小，葉子縮成 0.66–1 倍，全部都排得下） → 壺擺正 → 壺放大回來、茶杯收起來。右邊的歌先淡著不換，壺擺正（約 3.5 秒）後才浮現新歌。第一次打開頁面的那首不倒。茶杯、茶流的位置由壺嘴傾下來的位置算出來（`pourGeometry`）。
- **葉子數**：伺服器只給最新 40 個詞，所以第一次看到這一壺時記下「累計上傳數 − 壺裡看得到的詞」當基準，之後用累計數相減；累計數變少（工作人員拿掉詞）就重新記基準。
- **第幾泡**：精靈寫的每一首，照寫好的時間歸進那一壺，是這壺的「第 n 泡」。印章寫「n泡」，歌名下寫「這壺的第 n 泡・剛泡好，時間」；歌的上面一排「第 1 泡、第 2 泡…」標出正在看的那泡（最多列 10 泡）。沒有新歌時只輪流這一壺的泡，不輪流上一壺的（新的一壺還沒有歌時例外，見下面「倒數與定稿拿掉」）。伺服器只留 10 首，所以這台投影機把看過的歌存在 localStorage（`xb:stage:pots`，只留這一壺和前兩壺）；伺服器範圍裡被刪掉的歌也跟著拿掉。上一壺也沒有歌（一天的第一壺、新的機器，或人少、整整一壺 15 分鐘都沒有寫出歌之後的下一壺）時寫「新的一壺茶，剛開始泡」。
- ~~**定稿**：一場開始後的前 `show` 分鐘，上一壺有歌就放「這一場，大家泡出的相褒歌」：上一壺最後 `finale` 泡，照順序排（3 泡以上分兩欄、先直後橫），每句漢字＋台羅、觀眾詞金色。這段時間精靈照樣在背後寫（寫好的歸新的一壺），但不顯示寫歌動畫，免得蓋住歌手要看的歌詞。~~
- ~~**倒數**：頁首右邊「下一場對褒 mm:ss」，最後一分鐘變金色；一場開始的那幾分鐘是朱紅的「對褒時間・一起唱上一壺的歌」。~~
- **倒數與定稿拿掉**（2026-12-04，使用者在「整個拿掉換壺」和「保留每 20 分鐘清空茶壺、拿掉倒數與對褒時間」兩案中選了後者）：頁首不再有「下一場對褒 mm:ss」，任何時候都沒有「對褒時間」的字；換壺時也不放上一壺的定稿（`renderFinale`、`?show`、`?finale`、`?demo=finale` 一起拿掉，不留給工作人員用的參數：要唱的歌就在歌紙上輪流）。**照樣定時換一壺**（同一天再改成每 15 分鐘：:00、:15、:30、:45；`?every`、`?start` 照舊）：葉子數、茶色、「第 n 泡」、「已經泡出 n 泡歌」從頭算。
  - **新的一壺還沒有歌時，歌紙接著放上一壺的**（`cardSongs`）：從上一壺最新的一泡開始，照原本的規則輪流（30 秒換一首、左上毛筆寫完就換）；印章寫「再唱」，歌名下寫「上一壺的第 n 泡・時間」，歌上面那一排前面多一個「上一壺」；左上的毛筆照樣寫。茶壺（葉子、茶色、泡數）是新的一壺的，不跟著歌紙。只往回看一壺：上一壺也沒有歌才寫「新的一壺茶，剛開始泡」（一天的第一壺、新的機器；人少時也會：整整一壺沒有寫出歌，下一壺開始就是空的，左上的毛筆也停，等第一泡。不再往前找兩壺前的歌——那已經是 30 分鐘以前的，而且這台只留三壺，多找也只多撐一壺）。新的一壺第一泡寫好了照常倒茶、換上去，是「這壺的第 1 泡・剛泡好」（開頁時歌紙就在放上一壺的也一樣會倒茶：伺服器目前的歌算看過了）。（2026-12-04 複查後補：換壺前寫好、換壺後才到的那首也倒茶，歸上一壺，所以「已經泡出 n 泡歌」只在倒的是這一壺的歌時先扣一，不會變成「-1 泡」；倒茶的那 3.5 秒歌紙不輪換，剛泡好的那首不會被跳過——換壺時也就不會從上一壺的前一泡開始；上一壺的歌（「再唱」）觀眾詞不用「最新的一泡」的蜜桃粉；換壺時 `renderSong` 自己把歌紙歸到最新的一泡，不等每秒的檢查。）測試：`test/stage-pots.test.js`、`test/central.test.js`。
- 示範：`?demo=1` 這一壺 9 分鐘前開始泡；`?demo=full` 壺裡先有很多葉子（示範的詞有 24 個不同的）；`?demo=carry` 新的一壺 20 秒前才開始（示範的歌都是上一壺的，歌紙放上一壺的，下一首寫好了是這壺的第 1 泡）。

## 測試（`test/central.test.js`）

用記憶體版 store 與假模型：offer → 上傳 → 再上傳同一 offer 回 410；index 越界 400；詞超過 10 個字 422；`due` 的各種情況；鎖拿不到回 202；central 模式的歌沒用到 wordsUsed 的詞 → 檢查失敗；少了一定要用的詞 → 送回修正；重複開頭 → 檢查失敗；`GET /api/central` 剛好 3 個 Redis 指令；待寫的詞去重、最多 30 筆、寫好就拿掉；寫失敗只怪漏掉的詞（漏的是第 2 個詞時最前面的詞不會被拿掉）、同一個詞連續 2 次被怪就拿掉、沒漏詞的失敗改成只要求一個詞（API 出錯不算）；`due` 兩分鐘（減 5 秒誤差）、`SPIRIT_CENTRAL_GAP_S` 夾在 30–600、`dueAt` 什麼時候有；冷卻 30 秒起跳、最多 5 分鐘；recent 最多 9 首；ratelimit 失效時退回記憶體計數。投影端：`stage.html` 的「合併伺服器的狀態」那一段單獨拿出來跑（最新的詞被拿掉會消失、目前的歌被刪掉不再放、舊快取不用、提醒會收起來），計時從開始時算，示範的歌都接受得了；什麼時候請寫歌（兩首隔約 2 分鐘、沒有詞不寫、安靜之後的第一個詞馬上寫、CDN 舊快取時再問、`dueAt` 變早就換、請寫歌取消排著的那一次、多問的那一次也守 `postBlockedUntil`）見 `test/stage-due.test.js`，換壺預設 15 分鐘見 `test/stage-pots.test.js`。既有測試全過。

華語詞換成台語詞：`test/taigi-words.test.js`（對照表每一條：漢字、字型畫得出來、不雅詞不擋、過得了茶葉與後台的檢查、台羅音節數和字數一樣而且每個音節合法、華語詞不重複、換成的詞不會再換；本來就是台語的詞不換；簡體字查得到；`mandarin.js` 兩個字以上的華語詞整個寫都會換、換完不是華語詞；「…們」去掉「們」、只有「們」不收；寫「這个」不算換過；茶葉與後台給字存成台語詞、`mandarin` 留原本寫的、拿掉「歡喜」以後「開心」也不收、後台的 `typed`）。

後台：`test/admin.test.js`（記憶體版 store、假模型、可以撥快的時鐘）：沒設定、太短或有中文的密碼一律 503；沒帶標頭 401 不算打錯；打錯 10 次／分鐘、30 次／小時就擋（猜對也擋、別的執行個體也擋、一小時的那種 Retry-After 3600、Redis 讀不到時用記憶體計數）；150 個同時送的猜測最多只比對 20 個、排在後面的對的密碼也是 429；網址帶查詢字串 400 不碰 Redis；log 裡沒有密碼與 IP；給字的切法、檢查、最多 4 個字、一次最多 10 個、留 5 個空位給觀眾（空位不夠先收前面的、沒有空位 409）、和觀眾的詞一樣出現在 `GET /api/central`；拿掉（一個字只看 wordsUsed、NFKC、撤下後剩幾首、dropped）、一次拿掉勾選的詞（先看的內容、還在等的詞一起拿掉並扣累計數、詞庫版本只加一、Redis 往返只有擋猜密碼 1＋讀 1＋寫 1、50 個 10 個字的詞放得進 4 KB、超過 50 個 413、紀錄與 log 裡沒有詞）與撤歌（目前的、輪流的、archive 裡的）；演唱者字卡的歌單見 `test/sing-api.test.js`（一格一音、檢查的每一種原因、4 KB、`GET /api/sing` 的預設／503／1 個指令、`sing_*` 的密碼、rev、409、抄本在撤歌與清空之後還在）；寫歌時撤下的歌不會跟著 recent 回來、寫好的歌用到剛拿掉的詞不放上去；馬上寫一首（不 due 也寫、鎖在 202、沒有詞 409、失敗記冷卻並附原因、15 秒一次）；版面的範圍（不收 0x30、1e1）與 `GET /api/central` 還是 3 個指令；archive 與分頁；狀態的形狀與 9 個指令。`test/central.test.js`：投影端的壺照 `dropped` 拿掉撤下的歌（伺服器範圍以外的也拿掉；伺服器一首都沒有時不清掉這台的紀錄）。
後台頁面：`test/admin-page.test.js`（Artifact 格式、noindex、密碼只走標頭與 sessionStorage、不用 innerHTML、觀眾頁面不連過來；「後台的小工具」那一段單獨拿出來跑：切詞和伺服器一樣、狀態藥丸、冷卻倒數、用到的詞、每一種「馬上寫」的回應；在暫存資料夾跑 build-site 包得出 `site/admin.html`；詞庫的勾、全選的半勾、一次最多 50 個、一次拿掉只送一個請求、連到「清空重新開始」）。投影端的版面：`test/stage-half.test.js`（`displayOptions` 的優先順序、`newerDisplay` 不收舊的、開頁時照這台存的那一份、倒茶中不換、不重新整理）。
