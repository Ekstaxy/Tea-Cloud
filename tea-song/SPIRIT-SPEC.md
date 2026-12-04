# 相褒歌精靈：生成後端規格（第二階段）

> **2026-12-04：舊頁面與網址拿掉了。** 原本 `/` 的精靈首頁（版本 A、B，`spirit.html`、`/api/spirit`）、`/tree` 茶樹（`index.html`）、`/quiz` 測驗（`quiz.html`）、`/duet` 對褒（版本 C、D，`duet.html`；`/api/duet` 的 GET 與 `spirit`、`chain` 玩法）、`/demo` 試玩入口（`demo.html`）都刪了。現在只剩 `/meet`（手機遊戲，版本 E）、`/stage`（前台，投影端）、`/admin`（後台）和只在本機的 `/lab`（精靈實驗室）；`/` 暫時轉到 `/meet`。這份文件裡寫到那些舊頁面的段落只留作紀錄。下面 `POST /api/spirit` 的 API 已經沒有了；`lib/spirit/` 的篩歌、寫歌、檢查還在，精靈實驗室、投影端、工具與手機遊戲都用。

畫面上不說 AI，一律叫「精靈」。模型：`claude-opus-5-5`。本階段只做後端（API 與純邏輯），手機畫面是第四階段（`PHONE-SPEC.md`）。

> 檢查、評分與接受條件以 `RULES-SPEC.md`（評分標準與 2026-11-15 的決定）為準；這份裡和它有關的段落已經照現在的程式改過。

## 檔案

| 檔案 | 內容 |
|---|---|
| `tea-song/package.json` | 新增。`"private": true`，dependencies：`@anthropic-ai/sdk`（目前最新版）。**不要**加 `"type": "module"`（既有的 `js/*.js` 與測試是 CommonJS／UMD）。`engines.node >= 20`。 |
| `tea-song/js/spirit-questions.js` | UMD（同 `js/quiz.js` 的寫法），`XB.spirit.QUESTIONS`：題目、建議選項、選項對應的標籤。瀏覽器與 API 共用。 |
| `database/scripts/export-site.js` | 從 `database/songs.json`、`tea-song/js/dict.js` 產生 `tea-song/lib/spirit/data.json`（見「資料」）。`assemble.js` 結尾呼叫它，所以 `node database/scripts/assemble.js` 一次做完。 |
| `tea-song/lib/spirit/filter.js` | 純函式：答案 → 條件 → 候選歌。 |
| `tea-song/lib/spirit/check.js` | 純函式：檢查精靈寫的歌。 |
| `tea-song/lib/spirit/prompt.js` | 純函式：系統指示與每次的使用者訊息。 |
| `tea-song/lib/spirit/compose.js` | 流程：篩歌 → 呼叫模型 → 檢查 → 修正（最多 2 次）。模型呼叫用參數注入，測試時換成假的。 |
| `tea-song/lib/spirit/claude.js` | 真正的 Anthropic 呼叫。 |
| `tea-song/api/spirit.js` | `POST /api/spirit`。 |
| `tea-song/test/spirit.test.js` | `node:test`；用假模型，不連網。 |
| `tea-song/vercel.json` | 加 `"functions": { "api/*.js": { "maxDuration": 120 } }`，其餘不動。 |
| `tea-song/README.md` | 加一節：精靈 API、資料怎麼更新、環境變數。 |

`lib/` 與 `api/` 必須會被部署（檢查 `.vercelignore`）。函式用 CommonJS：`module.exports = async (req, res) => { … }`。

## 資料（`lib/spirit/data.json`，由 export-site.js 產生）

```json
{
  "generated": "…",
  "songs": [ { "id": "pinglin-021", "title": "恁種豆仔會上引", "region": "坪林", "place": "坪林街",
               "singer": { "gender": "女", "age": 66 },
               "tags": { "voice": "女聲", "persona_age": "年輕人", "job": "不明", "types": ["愛情"], "moods": ["哀怨"],
                         "imagery": ["豆仔", "薑"], "summary": "…", "reference_ok": true },
               "stanzas": [ [ { "han": "恁種豆仔會上引", "tailo": "lín tsìng tāu á ē tsiūnn ín", "rhyme": "in" },
                              { "han": "一坵水田唎齊凊霜", "tailo": "…", "rhyme": "ng", "core": "一坵水田齊凊霜", "tailo_core": "…" }, … ] ],
               "translation": "（translation_own）", "analysis": "（analysis_own）",
               "source": { "book": "坪林相褒歌", "pages": [51, 52] } } ],
  "rhymes": { "ue": [ ["花", "hue"], ["過", "kuè"] ], "an": [ …, ["年", "liân", "少年"] ], … },
  "readings": { "花": ["hue"], … },
  "lexicon": [ ["喝茶", "啉茶", "lim-tê"], … ]
}
```

- `songs`：只收 `tags.reference_ok === true` 的歌；`han` 用 `han`（含襯字，沒有〔〕），跳過 `placeholder` 句。有襯字的句子另附 `core`（`han_core`）與 `tailo_core`（把 `han_core` 由左到右對進 `han`，留下對上的位置的音節；對不上就不附），給模型看七字的版本。詛咒、暴力或貶低族群的歌在 `database/tags.json` 設 `reference_ok: false`（例如 sanxia-053、sanxia-062）。
- `rhymes`：韻腳 → 可以放在該韻句尾的字與讀音。來源：資料庫每句最後一個非襯字的字（讀音取該句台羅的最後一個音節）＋ `dict.js` 中 tw 為單字的詞條（用 `XB.tailo.rhymeKey`）。每韻最多 16 個字，依出現次數排序。韻腳鍵與 `database/scripts/assemble.js` 的 `syllableInfo` 一致（含泉腔 ir/er/ere）。不收粗話、借音字、地名、擴充字與地方寫法（`export-site.js` 的 `RHYME_SKIP`），也不收疊字句尾（直溜溜）。選出的讀音和 `dict.chars` 的主要讀音不同、且不是泉腔讀法時，第三個元素是那個讀音出現的兩字詞（年 liân → 少年）。
- `readings`：字 → 讀音集合。來源：資料庫歌詞（漢字數與台羅音節數相同的句子，逐位對應）＋ `dict.chars` ＋ `dict.entries`（`tailo.charsOf`）。
- `lexicon`：`dict.js` 的 [華語, 台語, 台羅]（全部 684 筆）。

## 題目（`js/spirit-questions.js`）

每題：`{ id, prompt, chips: [{ label, tags? }], free: true }`。觀眾先點一個選項，也可以改成自己寫（`free`）。題目原文照使用者給的：

| id | prompt | chips（label → tags） |
|---|---|---|
| self | 如果用一個詞來形容自己，你會選擇什麼？ | 溫柔、開朗→moods:歡喜、認真、害羞→moods:害羞、好奇、愛說笑→types:戲謔 |
| mood | 如果用一個詞形容你現在的心情，你會選什麼？ | 開心→歡喜、平靜、疲累→勞累、期待→期待、想念→思念、煩惱→哀怨 |
| identity | 你會用什麼身分來介紹現在的自己？ | 學生→age:年輕人、上班族→types:勞動、茶農→job:茶農、照顧家人的人→types:家庭、退休的人→age:老人、自由工作者 |
| environment | 你會用什麼詞來形容自己生活的環境？ | 山林、城市、海邊、鄉下、熱鬧、安靜 |
| emotion | 最近最常出現在你心裡的情緒是什麼？ | 快樂→歡喜、焦慮→哀怨、思念→思念、感激、孤單→哀怨、興奮→歡喜 |
| nostalgia | 你最懷念生活中的哪一段時光？ | 童年、學生時代、和家人在一起→types:家庭、初戀→types:愛情、旅行的時候、剛開始工作→types:勞動 |
| wish | 你現在最希望實現的一個願望是什麼？ | 家人平安→types:家庭、遇到對的人→types:愛情、考試順利、去旅行、存到錢→types:勞動、做喜歡的事 |
| share | 如果有一件開心的事情發生，你第一個想告訴誰？ | 家人→types:家庭、另一半→types:愛情、好朋友→types:戲謔、同學或同事、寵物、自己 |
| rhythm | 如果用一個詞形容你每天的生活節奏，你會選什麼？ | 悠閒、忙碌→moods:勞累、規律、隨興、緊湊→moods:勞累、慢慢來 |
| time | 一天之中，你最喜歡什麼時候？ | 清晨、中午、黃昏、深夜、下午、吃飯的時候 |
| daily | 你每天最期待的事情是什麼？ | 吃飯、下班下課、睡覺、見到某個人→types:愛情、喝茶、運動 |
| gift | 如果要送給坪林一個字，你會選什麼？ | 茶、山、水、雲、霧、心 |
| age | 你的年紀是？（可略過） | 15 歲以下→age:年輕人、16–24 歲→age:年輕人、25–39 歲→age:年輕人、40–64 歲→age:中年、65 歲以上→age:老人 |
| gender | 你想用誰的口吻唱？（可略過） | 女生→voice:女聲、男生→voice:男聲、都可以 |
| home | 你住在哪裡？（可略過） | 坪林、新北其他地方、台北、其他縣市、國外 |

自己寫的答案（不在 chips 裡）沒有標籤，交給精靈理解。`tags` 的鍵只用 `moods`、`types`、`age`（對 `persona_age`）、`job`、`voice`，值必須是 `database/TAGS.md` 的合法值。

## API：`POST /api/spirit`

請求（JSON）：

```json
{ "answers": { "self": "開朗", "mood": "想念", "...": "..." }, "recent": ["pinglin-021"] }
```
- `answers`：題目 id → 字串（chip 的 label 或自己寫的字）。先檢查觀眾的答案（`filter.js` 的 `answerProblem`，在頻率限制之前）：空白以外超過 10 個字 → 400 `answer_too_long`（帶 `question`、`max: 10`，不截短）；碰到不雅詞名單（`blocklist.js`）→ 400 `blocked_answer`（帶 `question`）。接著每個值的換行、tab 與其他控制／格式字元換成空白、拿掉「」『』、連續空白併成一個，再去頭尾空白、最多 40 字；未知的 id 忽略；至少要有 3 題有答案，否則 400 `too_few_answers`。
- `recent`：（選填）這支手機最近用過的參考歌 id，最多 10 個，避免重複。

回應：`Content-Type: application/x-ndjson`，一行一個事件，給手機顯示精靈的進度：

```
{"stage":"filter","count":6}
{"stage":"write"}
{"stage":"check","ok":false,"errors":["第 4 句韻腳是 inn，和第 1 句的 e 不押韻；…"]}
{"stage":"repair","attempt":1}
{"stage":"check","ok":true}
{"stage":"done","result":{ … }}
```
接受得了、但還有扣分的問題（例如一個華語詞）時，check 是 `{"stage":"check","ok":true,"accepted":true}`，接著就是 done。
失敗：`{"stage":"error","code":"failed","message":"精靈暫時唱不出來，請再試一次"}`（不要把內部錯誤或金鑰相關訊息傳給手機）。錯誤行一律帶 `code`（`api/spirit.js` 的 `MESSAGES`），手機照代碼換成自己的說法。

`result`：
```json
{
  "song": { "title": "…", "lines": [ { "han": "七個字", "tailo": "七 個 音 節", "split": "早起／上山／來挽茶" } ×4 ], "translation": "白話翻譯",
            "rhyme": "e", "rhymePattern": "AAAA", "rhymingLines": [1, 2, 3, 4] },
  "why": "給觀眾的話：為什麼這首歌屬於你（1–2 句、40 字以內，用「你」）",
  "reference": { "id": "…", "title": "…", "region": "坪林", "place": "…", "singer": { "gender": "女", "age": 66 },
                 "stanzas": [ … 只回第一段（或精靈參考的那一段）… ], "translation": "…", "source": { "book": "…", "pages": […] },
                 "note": "精靈從這首學到什麼（1 句、20 字以內）" },
  "words": [ { "han": "1–2 字台語詞", "tailo": "…", "mandarin": "華語意思", "why": "為什麼適合你（1 句、20 字以內）" } ×3 ],
  "checks": { "attempts": 1, "attempt": 1, "warnings": [], "score": { "max": 4, … }, "accepted": false, "issues": [ … ] },
  "offerId": "…（3 個詞存成 offer；存不了是 null）"
}
```
`rhymePattern` 是 `AAAA` 或 `AABB`（交出的歌押韻一定完整），`rhymingLines` 是押韻的句子（1 起算），手機照這兩個標韻腳。`checks.score` 是 `score.js` 的預估分數。

保護：
- 請求 body 最多 4 KB；只接受 POST（OPTIONS 回 204，不給 CORS 標頭）。
- `Content-Type` 必須是 `application/json`，否則回 415（text/plain 或沒有 Content-Type 的 POST 是不用預檢的「簡單請求」，別的網站可以從訪客的瀏覽器直接送；application/json 一定要預檢，跨站就送不出來）。
- 頻率限制（有 Upstash 時用 `@upstash/ratelimit`，否則或出錯時用記憶體計數，見 `CENTRAL-SPEC.md`）：
  - 請求帶 `X-Spirit-Device`（手機存在 localStorage 的隨機 id，16–64 個 `[A-Za-z0-9_-]`）時，每支手機每分鐘 3 次、每小時 20 次，另外同一個 IP 每分鐘總共最多 10 次、每小時 60 次（活動現場的 Wi-Fi、行動網路的 CGNAT 會讓很多支手機共用一個 IP）。
  - 沒有這個標頭（或格式不對）時退回用 IP：每分鐘 3 次、每小時 20 次（也算進 IP 的總量）。
  - 兩個限制都過了才記一次，被擋下的不吃額度。超過回 429 的一行 `{"stage":"error","code":"rate_limited","message":"精靈有點累了，請稍等一分鐘再試"}`。
- 手機斷線（回應的 `close` 在結束前發生）就中止：正在進行的模型呼叫被 AbortSignal 取消，也不再修正。
- 若設定了環境變數 `SPIRIT_DISABLED=1`，直接回 503（緊急關掉用）。
- 沒有 `ANTHROPIC_API_KEY` 時回 503，訊息同上「暫時唱不出來」。

## 篩歌（`filter.js`）

1. `conditionFrom(answers)`：把 chip 的 tags 累加成 `{ moods: {歡喜: 2, …}, types: {…}, age, job, voice }`，並收集所有自由文字。
2. `candidates(songs, condition, { recent, limit: 6 })`（`compose.js` 的 `CANDIDATES`＝`filter.js` 的 `DEFAULT_LIMIT`＝6；候選越少，第一則訊息越短、精靈回得越快）：對每首 `reference_ok` 的歌計分：
   - types 每個重疊 +3、moods 每個重疊 +2、persona_age 相同 +2、job 相同 +2（job 為「不明」不加）、voice 相同 +1（使用者選「都可以」或略過則不計）、region 坪林 +1（活動在坪林）、imagery 與答案文字有字相同 +1（每首最多 +2）。
   - 在 `recent` 裡的歌 −100。
   - 同分用以 `JSON.stringify(answers)` 為種子的 FNV-1a 雜湊打散（同樣答案得同樣順序）。
   - 取前 6 首；同一首歌在兩本書都有（摘要或首句相同）時只留一首。
   - 每 5 首留 1 個位子（6 首就是 1 個）給「不含這次最主要類型」裡分數最高的歌（最主要類型＝條件裡次數最多的 types，同次數取排前面的歌比較多的那個；條件沒有 types 時取排前面的歌最常見的類型），讓模型也看得到不同的起興（例如答案以愛情為主時的勞動歌）。這首照分數排，通常在最後。
3. 匯出 `conditionFrom`、`candidates`，讓測試直接驗。

## 系統指示（`prompt.js`）

系統指示是固定的長文字（會被 prompt cache），完全不放這次請求的內容。順序是長資料在前、指示在後：角色 → 附錄一（`<lexicon>`）→ 附錄二（`<rhymes>`）→ 任務、格律、用字、誰在唱、怎麼參考、觀眾的答案、其他欄位 → 寫法（逐步寫、交出前自我檢查）→ 輸出。包含：

1. 角色：「你是負責生成以及改寫台灣相褒歌的創作家。」（觀眾看到的仍是「精靈的話」：why 欄位請它以精靈想對觀眾說的話來寫）任務：依觀眾的答案，從候選傳統歌挑一首當參考，重新創作一首**屬於這位觀眾**的相褒歌。
2. 格律（硬規則，只寫程式真的會檢查、會退回的，細節見 `RULES-SPEC.md`）：四句、每句七個漢字（不加襯字）；每句照 2+2+3 構句並寫出 split；四句押同一個韻，或前二後二（只押三句也會退回），押韻看台羅的韻母、不看漢字（-h 入聲和同韻算押、口音和鼻化算押、-iau 和 -io 不押）；每句附台羅，一字一音節；兩字以上的華語詞扣分或退回；不可以和傳統歌連續五字相同；不能有粗話、詛咒（簡體、異體字一樣擋）。
2a. 傳統習慣（建議，程式只提醒或不檢查）：口音和鼻化挑得到就分開押（講義的建議）、台羅寫法（讀音以附錄為準，附錄查不到才寫本調；半形空白、調號）、附錄查不到的字預設通行腔。句尾聲調不寫進指示（只在評分時看：程式提醒、評審記錄）。
3. 用字：教育部推薦用字、道地台語口語，不要逐字翻華語；華語詞清單與程式放過的台語詞 `TAIWANESE_OK`（只限歌詞、歌名與 words 的漢字，給觀眾看的華語欄位不受限制），華語虛詞的台語說法（要→欲、在→佇、都→攏…），附上 `lexicon` 全表當華台對照（寫法一樣的詞另列成「字 台羅」），並要求歌詞、歌名（個人模式另含 words 的漢字）遇到表中的華語一定要轉換。
4. 押韻參考：`rhymes` 依押韻類合併（例如「e 韻（含 eh、enn）」），每類分「起懸調」「仄聲」兩欄，說明要從這裡挑押韻字，或確定讀音再用。
4a. 誰在唱：用觀眾的口吻、第一人稱唱給一個對象聽；口吻女聲自稱阮、娘、妹，稱對方君、哥、阿君；男聲自稱阮、哥，稱對方娘、阿娘、小妹。
5. 參考的方式：學傳統歌的起興手法（先講眼前景物再帶出心事）、語氣與意象；避開詛咒、暴力、貶低別人或族群的歌，新寫的歌要溫和；**不可以照抄**傳統歌的句子（程式會檢查與資料庫任何一句連續五字相同）。
6. 觀眾的答案只是靈感，不要把答案原封不動塞進歌裡；要讓觀眾讀得出是在唱他。
7. `why`：用溫暖、口語的華語對觀眾說話，1–2 句、40 字以內，提到他的一個答案；不提「AI」「模型」。`reference_note`、每個詞的 why 都是華語一句、20 字以內；白話翻譯每句簡短（輸出越短回得越快）。
8. `words`：3 個從觀眾答案延伸、可以放進相褒歌的台語詞（1–2 字），附台羅與華語意思；三個詞要不同。
9. 輸出：只用 JSON（符合 schema）。

每次的使用者訊息：觀眾答案（題目文字＋答案）、條件摘要、6 首候選歌（id、歌名、地點、標籤摘要、歌詞第一段漢字＋台羅——有 `core` 時給去掉襯字的 `core｜tailo_core`、第一段的白話翻譯），請精靈挑一首當參考。規則只寫在系統指示裡（快取得到），使用者訊息不再重複。

## 模型呼叫（`claude.js`）

```js
const Anthropic = require('@anthropic-ai/sdk');
const client = new Anthropic();               // 讀環境變數 ANTHROPIC_API_KEY
const res = await client.beta.messages.create({
  model: 'claude-opus-5-5',
  max_tokens: 16000,                          // 思考也算在 max_tokens 裡
  betas: ['server-side-fallback-2026-07-01'],
  fallbacks: 'default',                       // 安全機制擋下時，伺服器端改用推薦的模型重試
  output_config: { effort: EFFORT, format: { type: 'json_schema', schema: SCHEMA } },  // 預設 'low'
  cache_control: { type: 'ephemeral' },       // 頂層自動快取：修正時讀回之前的訊息
  system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral', ttl: '1h' } }],
  messages,
}, { maxRetries: 1, signal });                // signal：AbortSignal.timeout(剩下的時間預算，至少 1 秒) 加上手機斷線
```
- `EFFORT`：預設 `'low'`（寫得比較快）。`request(system, messages, { effort })` 與 `createModel({ effort })` 可以指定 `'low' | 'medium' | 'high'`；沒指定時用環境變數 `SPIRIT_EFFORT`（必須是這三個值之一，否則略過），再不然 `'low'`。
- 不要傳 `thinking`（Opus 5.5 預設 adaptive，傳 disabled 會 400）；不要傳 temperature。
- 先檢查 `res.stop_reason`：`refusal` → 當作失敗；`max_tokens` → 當作失敗。從 `res.content` 找 `type === 'text'` 的區塊 `JSON.parse`。
- 修正時：把 `res.content` **原封不動**接到 messages（assistant），再加一則 user 訊息列出錯誤，請精靈重寫整首。不可以改動之前的訊息。
- 錯誤處理用 SDK 的型別（`Anthropic.RateLimitError`、`Anthropic.APIError`…），不要比對字串。時間預算用 AbortSignal 而不是 SDK 的 `timeout`（`timeout` 每次重試各算一次，429 的 retry-after 等待也不受限）；中止時 SDK 丟 `Anthropic.APIUserAbortError`、不再重試，記成 `timeout`。
- 速度：一般速度。快速模式（`speed: 'fast'`，每個 token 約 2 倍價錢）預設關，環境變數 `SPIRIT_SPEED=fast` 才開。
- `SCHEMA`：`{ reference_id, reference_note, song: { title, lines: { l1, l2, l3, l4 }（每句 {han, tailo, split}）, translation }, why, words: { w1, w2, w3 }（每個 {han, tailo, mandarin, why}） }`。四句、三個詞用固定欄位（structured outputs 無法強制陣列長度），`readReply` 轉回陣列；所有物件 `additionalProperties: false`、全部欄位 required。
- 記錄 `res.usage`（含 `cache_read_input_tokens`）與這次的 effort 到 `console.log`，方便之後看成本。

## 檢查（`check.js`）

`checkSong(out, ctx)` → `{ ok, errors, warnings, issues, rhyme, rhymeCount, rhymePattern, rhymeComplete, rhymingLines, toneOk, score }`。每一條檢查、等級（fatal 骨架錯／fatal 格式錯／quality／note）、預估分數與接受條件都在 `RULES-SPEC.md`。摘要：
- 骨架錯（一律 1 分、要修正）：不是 4 句、某句不是 7 個漢字、2+2+3 的 split 不對、押韻不到三句、三個以上華語詞。
- 格式錯（不算分，但要修正、擋接受）：非漢字字元、台羅音節數或拼法不對（`tailo-ext.js`：教育部方案的韻母，泉腔收 ir、irh、irn、er、erh、ere、ereh）、歌名有華語詞、照抄（和資料庫任何一句連續 5 個字相同）、不雅詞（歌詞、歌名、詞卡）、`words` 不對、`reference_id` 不在候選裡、缺欄位。
- 扣分（quality，要修正）：一、兩個華語詞、只押三句。
- 只提醒（note）：單字的華語字（很、吃、不…）、句尾聲調、讀音表裡沒有的讀音。

錯誤訊息要具體，例如「第 2 句『…』是 8 個字，要剛好七個字」「第 4 句韻腳是 ong，和第 3 句的 i 不押韻（前二後二：…）；i 韻、第 1、5、8 聲可用：…」，直接拿來當修正指示。

## 測試（`test/spirit.test.js`）

用假的模型函式（回傳事先寫好的 JSON），不連網：
- 題目：每題 chips 的 tags 都是合法值；題目原文與上表一致。
- 篩歌：「開心／另一半／茶農」會讓 types 愛情、job 茶農 的歌排前面；recent 的歌不會出現；同樣答案順序相同；最多 6 首。
- 檢查：各種錯誤都抓得到（8 字句、不押韻、華語詞、照抄、台羅數不對、words 錯），正確的歌通過；泉腔 tsír／hér 算合法且算得出韻腳。
- 流程：第一次回壞的歌、第二次回好的 → attempts 2、第二次的 messages 包含第一次回應原封不動＋錯誤清單；連續三次壞 → 失敗；refusal → 失敗。
- API：非 POST 405、不是 application/json 415、body 太大 413、少於 3 題 400、超過頻率 429（含 X-Spirit-Device 與 IP 總量）、`SPIRIT_DISABLED` 503；手機斷線會中止模型呼叫；成功時回 ndjson、最後一行 stage done。
- 既有測試（node --test test/）全部仍要通過。

## 完成的標準

`node --test test/` 全過；`node database/scripts/assemble.js` 產生 `lib/spirit/data.json`；`node --test database/scripts/` 全過；用假模型在本機跑一次 `api/spirit.js` 拿到完整 ndjson。不要部署、不要呼叫真的 API。
