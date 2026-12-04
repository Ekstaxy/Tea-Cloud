# 茶樹相褒歌

## 現在的網址（2026-12-04 起）

網站只剩四個網址，其他舊的都拿掉了：

| 網址 | 是什麼 | 原始檔 |
|---|---|---|
| https://tea-song.vercel.app/meet | 手機遊戲「茶園相褒」（版本 E）：先聽一首老歌，答三題，精靈替你褒回去；`/meet?demo=1` 是示範（不叫精靈） | `meet.html` |
| https://tea-song.vercel.app/stage | 前台：投影端（大家的歌、葉子、毛筆字、左邊的影片） | `stage.html` |
| https://tea-song.vercel.app/admin | 後台：工作人員用，要密碼，哪一頁都不連過去 | `admin.html` |
| `http://localhost:<port>/lab` | 精靈實驗室：只在本機，不部署 | `lab.html` |

- 網站首頁 `/` 沒有頁面，暫時轉到 `/meet`（`vercel.json` 的 `redirects`，`permanent: false`，之後要改轉址可以直接改）。
- API：`/api/duet`（手機遊戲，只接受 `POST` 的 `mode: 'answer'`）、`/api/word`（送一片茶葉）、`/api/central`（投影端）、`/api/admin`（後台）、`/api/lab`（實驗室，只在本機）。
- 本機：在 `tea-song` 裡執行 `node --env-file=.env.local tools/dev-server.js <port>`（不給 port 是 5183），四個網址都有，`/` 一樣轉到 `/meet`。改了頁面不用重跑，伺服器每次都會重新跑 `node tools/build-site.js`。
- 部署：在 `tea-song` 裡執行 `npx vercel deploy --prod`（這台電腦第一次先 `npx vercel login`）。Vercel 會自己跑 `node tools/build-site.js`，發布 `site/`（`meet.html`、`stage.html`、`admin.html` ＋ 它們載入的 `js/`）；`.vercelignore` 讓 `.env*`、影片、實驗室、測試與研究資料不上傳。`.vercel/` 記錄這個資料夾連到哪個專案，不要刪。
- 測試：在 `tea-song` 裡執行 `node --test`。

**2026-12-04 拿掉的舊網址**：`/` 原本的精靈首頁（版本 A、B，`spirit.html`、`/api/spirit`）、`/tree` 茶樹（`index.html`，含 `#stage`、`#admin`、`#both`）、`/quiz` 測驗（`quiz.html`）、`/duet` 對褒（版本 C、D，`duet.html`；`/api/duet` 的 GET 與 `spirit`、`chain` 玩法）、`/demo` 給組員的入口（`demo.html`）。這些頁面、它們的 `dev-*.html`、只給它們用的 `js/tea-tree.js`、`js/engine.js`、`js/quiz.js`、`dev/` 的測試頁和測試都刪了，要看去翻 git 紀錄。下面第 1–8 節寫的是拿掉以前的茶樹與測驗頁，只留作紀錄；其中 `js/dict.js`、`js/tailo.js` 還在用（`lib/spirit`、實驗室與 `database/scripts` 要讀），`js/songs.js` 留給 `research/check-tailo.js`；這三個檔留在 `js/`，但不再複製到 `site/js`，不是公開網址。

## 1. 這是什麼

活動現場用的互動網頁。觀眾喊出一個詞（華語），工作人員在手機後台輸入，頁面把它轉成台語漢字與台羅，在投影畫面的茶樹上長成一片葉子；接著從 10 首傳統相褒歌裡挑一首，把新詞（以及樹上其他詞）換進挖好的空格，組出一首仍是七字四句、不破韻的新歌。前台會演出「摘葉 → 泡茶 → 歌詞逐句浮現 → 葉子長回」。

### 兩個畫面

| 網址 | 給誰 | 內容 |
|---|---|---|
| `…#stage`（沒有 `#` 時也是前台） | 投影機 | 茶樹文字雲（`js/tea-tree.js`，越新的詞越大、越靠樹冠中心，最新一片是暖色底朱紅字；開場就有 40 個預設詞；葉子隨風搖動，陣風由左往右吹過樹冠，強風時會吹落幾片小葉）與最新一首歌：每字附台羅，換入的詞綠底、最新的詞紅底線、押韻字下有紅點。還沒有歌時，先顯示一首用預設詞組成的示範歌。 |
| `…#admin` | 工作人員手機 | 加詞（先查內建字典，查不到可用 AI）、重新生成、刪除單一詞或清空觀眾詞（都要再按一次確認）、設定（AI 自動查台語、AI 挑詞、挖空方式）。 |
| `…#both` | 排練、檢查 | 前後台並排：前台在左，後台固定在右側、自己捲動；視窗窄於 900px 時改成上下排。前台和後台頁尾都有「前後台並排」連結。 |

兩邊互有連結。設定只存在該台瀏覽器。每次加詞或重新生成後，後台會鎖住送出與重新生成鍵約 7 秒等前台演完，輸入欄仍可先打下一個詞。

另有一個獨立的測驗頁「聽！來自坪林的聲音」，和茶樹互不連結，見第 8 節。

### Claude Artifact 版的同步條件

- 發布成 Claude Artifact 後，前後台透過 Claude 的共享資料庫同步：後台寫入，前台即時收到。
- 看的人要登入 claude.ai 才能開這個網址。
- 只有擁有者或編輯者能在後台寫入。其他帳號開後台會看到「這個帳號不能寫入共享資料」橫幅，按鈕停用。
- 取不到資料庫時進入**單機模式**：資料只存在這台瀏覽器，只有同一台瀏覽器的分頁之間會同步。前台與後台都會出現橫幅提醒，頁尾也會標示「單機模式」。投影機和手機是不同裝置時，單機模式無法使用。

### 公開網站版（Vercel 等一般網站）

目前的網址：前台 https://tea-song.vercel.app 、後台 https://tea-song.vercel.app/#admin 、並排 https://tea-song.vercel.app/#both 。

- 任何人打開網址就能用，不用登入。沒有 AI：台語只查內建字典，查不到要自己填；AI 的按鈕和選項會自動藏起來。
- 一定是單機模式：每個人的瀏覽器各有一棵樹，彼此看不到。活動現場要讓前台收到後台加的詞，兩個畫面要開在同一台電腦、同一個瀏覽器（`#both` 並排，或兩個視窗）。
- 前台不顯示單機模式的警告（觀眾看得到）；後台上方有一段說明，告訴工作人員前台要開在哪裡。

## 2. 在本機執行

```bash
npx --yes http-server <專案資料夾> -p 5180 -c-1   # -c-1 關掉快取，可省略
```

開 `http://localhost:5180/dev.html#both` 就能在一個視窗裡同時看前台和後台。要分開看時，在同一個瀏覽器開兩個分頁：`http://localhost:5180/dev.html#stage` 與 `http://localhost:5180/dev.html#admin`。

- `index.html` 是給 Claude Artifact 發布用的，刻意不寫 doctype／html／head／body，發布時會自動包上。`dev.html` 是加了這些標籤的複本，只供本機測試。改了 `index.html` 之後要重新產生，不要手改 `dev.html`（這個指令同時產生公開版的 `site/` 資料夾）：
  ```bash
  node tools/build-site.js
  ```
- 本機沒有 Claude 環境，所以一定是單機模式、AI 不可用；字典查詢與組歌照常運作。
- 測驗頁在本機是 `http://localhost:5180/dev-quiz.html`（由 `quiz.html` 產生，規則同上）。
- `dev/tree-demo.html` 是茶樹模組的單獨測試頁，有「加入一片葉」「摘葉泡茶」「減少動畫」三個按鈕。

測試（Node 20 以上，已在 v20.17 測過）：

```bash
node --test test/          # 台羅、組歌引擎、測驗、相褒歌精靈後端的單元測試，以及引擎性質測試
node test/verify-songs.js  # 檢查 js/songs.js（含測驗用的 quiz 欄位），印出 OK: all checks passed 才算通過
node test/quiz-balance.js  # 測驗 256 種選法裡每首歌被選中的比例
```

`research/check-tailo.js` 會連網查萌典，只供研究用。

### 發布成公開網站

`node tools/build-site.js` 產生的 `site/` 是一般的靜態網頁（`index.html`、`quiz.html` ＋ `js/`），不需要伺服器程式，放到哪個網站空間都能用。

- **Vercel**（目前用這個）：發布在 Vercel 團隊「Tea」的 `tea-song` 專案，網址 https://tea-song.vercel.app 。這台電腦第一次要執行 `npx vercel login` 登入；之後每次更新，在 `tea-song` 資料夾執行 `npx vercel deploy --prod`，網址不會變。`vercel.json` 已設定好：Vercel 會自己跑 `node tools/build-site.js`，再發布 `site/`；`cleanUrls` 讓測驗頁的網址是 `/quiz`（不用寫 `.html`）。`.vercelignore` 讓測試、研究資料不會上傳。`.vercel/` 資料夾記錄這個資料夾連到哪個專案，不要刪。
- **Netlify**：把 `site/` 資料夾拖進 Netlify Drop 的網頁就會拿到網址；要留著網址得登入帳號認領。
- **GitHub Pages**：把 `site/` 的內容推到一個 repo，在 repo 設定裡開啟 Pages。

## 3. 資料怎麼換

### 歌曲：`js/songs.js`

```js
{ id: 's01', title, origin, source: '傳統',   // source 只能是「傳統」或「示範仿作」
  sourceNote, gloss,                           // 出處網址與說明；白話大意（歌卡上會顯示）
  lines: [ line('這爿望過彼爿溪', 'tsit pîng bāng kuè hit pîng khe'), /* 共 4 句 */ ],
  rhymeLines: [0, 1, 2, 3],                    // 押韻的句，從 0 起算；省略時視為 [0, 1, 3]
  templates: [                                 // 每首 2～3 組預先挖好的空格
    [{ line: 1, start: 2, len: 2 }, { line: 1, start: 5, len: 2, rhyme: true }],
  ] }
```

- `line()` 把七個漢字和七個以空白分隔的台羅音節逐字配成 `{ han, tailo }`，字數不對會直接報錯。台羅用教育部方案（附加符號標調、`nn`、`oo`）；押韻句的末字韻母必須相同。
- 空格規則：`len` 只能 1 或 2；同一組不重疊；每句至少保留 3 個原字；蓋到押韻句末字的空格必須標 `rhyme: true`（反之亦然）；每首最多一組含押韻空格。
- `presets` 是樹上的 40 個預設詞，寫成 `word('p01', '茶', 'tê')`；台語跟華語不同時加第四個參數寫華語原輸入，例如 `word('p21', '媠', 'suí', '漂亮')`。兩字詞的台羅用 `-` 連接。越前面的預設詞越靠樹冠中心（觀眾的詞一進來就排在它們前面）。`verify-songs.js` 會檢查「至少 30 個」、id 與台語漢字都不重複。

### 字典：`js/dict.js`

只需要改 `TABLE`：每列 `['華語輸入', '台語漢字', '台羅']`，台語漢字 1～2 字。`entries`（整詞查詢）和 `chars`（每字一個代表讀音，多音字由 `PREFERRED_CHAR_READING` 指定）都由它自動建出。查詢時先找整詞；找不到但每個字都在 `chars` 裡，就逐字拼出（漢字沿用華語輸入），這種結果請工作人員確認。改完可用這行檢查：

```bash
node -e "const d=require('./js/dict.js'),t=require('./js/tailo.js');const bad=Object.entries(d.entries).filter(([k,v])=>{const n=[...v.tw].length;return n<1||n>2||!t.charsOf(v.tw,v.tailo)}).map(([k])=>k);console.log(bad.length?bad:'dict OK')"
```

### 出處：`research/songs-sources.md`

記錄每首歌的出處網址、演唱者、採錄日期、選入與剔除理由、讀音依據，以及「不確定或有多讀法的音節」與「仍待業主審核」清單。換歌或改讀音時請同步更新。

## 4. 生成規則

`js/engine.js` 的 `compose` 每次組一首：

1. 後台若給了 AI 挑好的指派（picks），先檢核，全部合規才照用。
2. 否則在「預先挖好的模板」模式下，列出所有放得進最新詞的空格（字數相同；押韻位還要同韻），隨機挑一個，先放入最新詞。還沒有觀眾詞時，隨機挑一首和一組模板。
3. 沒有合適的模板空格，或設定為「隨機挖空」時：隨機挑一首，挖兩個空格，保證至少一格的長度等於最新詞。隨機挖空絕不碰押韻句的末字，每句至少保留 3 個原字。
4. 其餘空格從樹上的詞（含預設詞）隨機填：字數要相同，同一首裡不重複用同一個詞或同樣的漢字；押韻位只放同韻的詞。填不到就保留原字。
5. 組出四句七字，再用 `validate` 檢查押韻並記下結果。

所以最新的觀眾詞一定會出現在歌裡，輸出永遠是四句七字，押韻位寧可不換也不破韻。

**為什麼 AI 失敗也不會壞**：引擎是純函式，不連網、不丟例外，任何輸入都會產出一首歌。AI 只提建議：翻譯結果要通過驗證才填進欄位，且要工作人員自己按「加入」；挑詞結果交給引擎檢核，任何一格不合規則就整組作廢，沿用原本隨機填好的那首。AI 出錯或沒有授權時，都退回字典與隨機填空。

**押韻怎麼判定**：`js/tailo.js` 的 `rhymeKey` 取最後一個音節的韻母，去掉聲母與聲調，保留鼻化 `nn` 與入聲韻尾；`a` 前面的介音 `i`／`u` 不計。例如 tê → `e`、suann → `ann`、hua 和 kua 都是 `a`；hue（`ue`）和 tê 不押，o̍h（`oh`）和 bô（`o`）也不押。一首歌的韻以第一個押韻句的末字為準；一個詞的韻看實際填進句末的那個字。（這是茶樹組歌引擎自己的判定；相褒歌精靈另用 `lib/spirit/rhyme-rules.js`，口音韻和鼻化韻算押、suann 和 ka 押，見 `RULES-SPEC.md`。）

## 5. AI 在哪裡

只有 `index.html` 裡的兩個函式會用到 AI，引擎與資料檔都不碰 AI：

- **`aiTranslate()`**：華語 → 台語漢字＋台羅。提示要求教育部推薦用字、1～2 字、教育部台羅，只回 `{"tw","tailo"}`。回來後先正規化台羅，再驗證字數、台羅格式與音節數，不過就請工作人員自己修。字典查不到且「自動用 AI 查台語」開著（預設開）時會自動呼叫，也可以按「用 AI 查台語」。工作人員已經自己改過台語欄位，AI 結果就不會覆蓋。
- **`aiPicks()`**：把原歌、各空格位置與押韻要求、可用詞與其韻母交給 AI，請它回 `{"assignments": {空格編號: 詞 id 或 null}}`，再交給 `engine.compose` 驗證。只在勾選「讓 AI 挑詞填空」（預設關）且這次用的是模板時執行。

在 Claude 裡，這兩個函式用的是頁面的 sample 能力（翻譯用較快的等級，挑詞用一般等級）。第一次使用時 Claude 會詢問是否允許這個網頁使用 AI，用的是看網頁那個人（也就是操作後台的人）的額度。拿不到 sample 時，後台設定區會顯示「AI：不可用」，一切改用字典與隨機填空。

自己架站時，把這兩個函式改成呼叫自己的後端（例如 `POST /api/translate`、`POST /api/picks`），回傳形狀維持 `{tw, tailo}` 與 `{songId, templateIndex, assignments}`，後面的驗證照用；`aiAvailable()` 改成依後端是否開啟 AI 回報。

## 6. 正式架設建議

建議採用「**現場一體機**」：一台筆電同時當伺服器、資料庫和投影來源，不依賴場地網路。

```text
工作人員手機 ──Wi-Fi──┐   掃 QR 開 http://<筆電IP>:5180/admin
                      │   POST 加詞／生成（每次帶 UUID）
            旅行路由器（自備獨立區網；備案：工作人員手機熱點）
                      │
筆電（Node LTS + Express 或 Hono）
  ├─ 狀態機：只在 idle 時接受「生成」
  ├─ engine.js / songs.js / dict.js（沿用這份程式碼）
  ├─ SQLite（better-sqlite3 或 node:sqlite）：字詞、事件流水號、已處理的 UUID
  ├─ GET /events（SSE，依 Last-Event-ID 補發）＋ 15 秒輪詢保險
  ├─ 每分鐘快照 → USB 隨身碟
  └─ AI 代理（.env：AI_ENABLED、API 金鑰）── 有網路才用 ──► Claude API
        │ HDMI
投影機：筆電瀏覽器全螢幕開 http://localhost:5180/stage
```

- **同步**：前台用 SSE 收事件。每個事件的流水號存在 SQLite，斷線重連時瀏覽器會帶 Last-Event-ID，伺服器補發漏掉的部分；另外每 15 秒輪詢一次目前狀態，當作保險。
- **寫入**：後台每個 POST 都帶前端產生的 UUID，伺服器記住處理過的 UUID，網路抖動重送或連按都不會長出兩片葉子。
- **狀態機**：生成與前台演出期間，伺服器拒絕新的生成請求，後台顯示「前台泡茶中」。現在的 7 秒冷卻是在後台瀏覽器裡做的，正式版要搬到伺服器。
- **備援**：每分鐘把 SQLite 快照到 USB。備援筆電事先複製整個資料夾（含 `node_modules`，現場不必連網安裝），插上 USB 就能接手。
- **AI**：`.env` 的 `AI_ENABLED=false` 是總開關，彩排至少一次全程關掉 AI。AI 只做兩件事，都發生在後台「預覽 → 確認」階段，永遠不在舞台動畫路徑上：
  - 華語 → 台語翻譯：`claude-opus-5-5`，effort 明確設為 `low`（這個模型預設是 `medium`），用 structured output 固定 JSON 形狀，一次回 2–3 個候選讓工作人員點選。
  - 挑詞：`claude-haiku-5-5`，設短逾時，只能從引擎算出的合格候選裡挑；逾時就用隨機結果。
  - API 金鑰只放伺服器，不進前端。
- **台語資料授權**：教育部《臺灣台語常用詞辭典》需依其授權條款標示出處；iTaigi 宣稱 CC0，上線前要到官網確認；萌典的華語對照表不在教育部授權範圍內；採集書的註解與標音屬編者著作，不能直接搬進資料檔。
- **台羅字型**：台羅文字要指定支援結合符號的拉丁字型（例如 Noto Sans、Charis SIL），並做一頁字型自檢頁，在投影機上實際檢查 a̍ e̍ i̍ o̍ u̍ m̍ n̍g ā ǹ m̄ 的符號位置。
- **葉位容量**：原型的茶樹是文字雲排法：依新舊排名決定大小，從樹冠中心沿螺旋往外放；塞不下時整體縮小，縮到原尺寸 42% 仍塞不下，最舊的葉子會暫時藏起來（資料不刪，舊詞被刪掉後會再出現）。實測 1100×640 的樹放 80 個詞時看得到 76 個。每片葉子的碰撞框都預留了被風吹斜的角度，所以搖動時不會互相蓋住。正式版沿用這個策略即可，但要在投影機上確認最小的字還看得清楚。
- **完成定義**：除了單元測試，還要包含 fuzz 測試（已有 `test/engine.property.test.js`：以固定種子跑 1000 次組歌，並用惡意輸入測試）。

**不建議**：

- Firebase／Supabase 等雲端即時同步：場地網路一斷，手機後台就失聯。
- PWA 離線殼層：區網的 `http://` 位址不是 secure context，Service Worker 裝不起來。
- Bun 單檔編譯：多一套 runtime，交接與現場除錯都變難。

## 7. 已知限制

- 10 首全是傳統褒歌，其中宜蘭礁溪 8 首、澎湖 2 首；坪林、石碇的歌詞沒有取得。建議以《歌語山間：台灣相褒歌樂譜集》補入（注意第 6 節的授權）。
- 部分讀音未確定（例如 姐、解、相好、水錦、月桃、阿娘），列在 `research/songs-sources.md`，需要懂台語的人審核。
- 字典約 650 條。有些自然說法是三字詞，字典收的是截成兩字的形式（例如 今仔日 → 今日、手機仔 → 手機），唱起來可能不夠道地。
- 詞很多時最舊的葉子會藏起來（見第 6 節）；排版在 80 個詞時約需 0.25 秒，加詞那一下會有一點點停頓。
- `dev/cloud-test.html` 可以直接測 30／45／80 個詞的文字雲排版與「新詞長在中心」。
- 風的幅度、陣風快慢在 `js/tea-tree.js` 開頭的 `WIND_*` 常數。系統開啟「減少動畫」時葉子靜止、不會吹落小葉。

## 8. 測驗頁：聽！來自坪林的聲音

網址：https://tea-song.vercel.app/quiz （本機：`dev-quiz.html`）。和茶樹是兩個獨立的頁面，彼此沒有連結。沒有 AI，除了 Google 字型不連任何網址，也不存任何資料，重新整理就從頭開始。

- 頁面是 `quiz.html`，和 `index.html` 一樣是 Artifact 格式，改完要跑 `node tools/build-site.js`。
- 題目、計分與挖空都在 `js/quiz.js`（純函式，不碰 DOM）。題目文字在 `QUESTIONS`（選擇題）與 `FILLS`（簡答題）。
- 流程：4 題選擇題 → 3 題簡答 → 結果頁。一次問一題，可以按「上一題」重答；簡答可以略過。
- `vercel.json` 設了 `trailingSlash: false`：`/quiz/` 會轉到 `/quiz`，不然 `js/*.js` 的相對路徑會變成 `/quiz/js/` 而找不到。

### 怎麼挑歌

- 每首歌的 `quiz.fit` 是四題各一個最符合的選項，答中一題得 2 分。`quiz.near` 是也算符合的選項，答中得 1 分。`fit` 四題缺一或有不合法的選項，這首歌就不參加。
- 觀眾自己寫的詞，只要有一個字出現在這首歌的歌詞裡，加 0.5 分。預設詞（見下）不是觀眾寫的，不加分。基本分都是整數，所以這 0.5 分只會在同分時分出高下。
- 還是同分時，用四題的選項算一個固定的雜湊值，從同分的歌裡挑一首。同樣的回答一定得到同一首。

### 簡答怎麼變成台語詞

- 只看回答裡的漢字，由左到右找字典（`js/dict.js`）裡最長的詞。例如「一片茶園、小溪和蝴蝶」→ 茶園、溪、蝴蝶。
- 太泛的詞（我、一、想、小、聲音、顏色、坪林、希望…）跳過，清單在 `js/quiz.js` 的 `STOP_INPUTS`。所以「小溪」取到的是「溪」，不是「細」。
- 字典沒有、拆開又會取到錯字的多字詞（螢火蟲、綠油油、聊天…）整個跳過，清單在 `SKIP_PHRASES`。同一個位置先比對這張表，所以「綠油油的茶園」只取到「茶園」。字典之後收了其中一個詞，要從這張表拿掉。
- 每題各挑各的，最多 3 個詞（同一題裡不重複）。不同題可以挑到同一個詞，每題都有自己的一組；筆記、幫我挖空與分享文字把詞合在一起用時才去掉重複。
- 某題一個詞都找不到時，送一個預設詞（發現→茶、聲音→鳥、顏色→青），結果頁會註明是略過了，還是字典裡沒有你寫的詞。
- 詞卡上的台羅用字典詞條的寫法，地名首字母大寫（例：平溪 Pîng-khe）。

### 結果頁

- 歌詞每一格都能點：點一下挖空，再點一次還原。有底線的格子來自這首歌的 `templates`（重疊時留長的），紅點是押韻字（兩字格的紅點在第二個字下）。
- 「幫我挖空」挑放得進最多你的詞的那組模板。「改編筆記」列出每個空格可以換哪些詞：字數要相同，押韻格只列押韻的詞。押韻格有同字數的詞、只是不押韻時，筆記會說出要押的音（例：沒有和「茶 tê」押韻的兩字詞）。
- 同一句有兩格字一樣時，筆記與讀屏名稱會加上第幾字（第 3 句第 2 字「娘」）。讀屏名稱也會說出押韻字、適合換詞。
- 哪些是範本、哪些是算出來的：
  - 範本文字：稱號、一句話、兩段說明（`quiz.persona`、`tagline`、`desc`、`why`），每首歌固定。
  - 套句：把你答中的選項（各選項的 `echo`）串成一句；用你寫的華語詞串成一句（預設詞不放進去，全是預設詞時改說「先送你幾個坪林常見的台語詞」）。
  - 算出來的：挑哪一首、台語詞與台羅（查內建字典）、挖空建議與改編筆記。
- 複製結果失敗時（瀏覽器不給寫剪貼簿），下面會出現分享文字，請觀眾長按自己複製。

### 新增一首歌的 quiz

在 `js/songs.js` 的那首歌裡加：

```js
quiz: {
  persona: '隔溪鬥嘴的開心果',          // 結果頁的稱號
  tagline: '一開口，就逗得對岸笑出來',  // 稱號下的一句話
  desc: '……',                           // 說明第一段：你是什麼樣的人
  why: '……',                            // 說明第二段：為什麼是這首歌
  fit: { mood: 'hope', together: 'talk', express: 'say', value: 'sincere' },
  near: { together: ['adventure'] }     // 可省略；不能和 fit 相同
}
```

- 選項 id：mood（hope／calm／lost／wistful）、together（adventure／talk／quiet／dream）、express（say／care／gift／time）、value（understand／trust／company／sincere）。
- 每首的 `fit` 不要和別首完全一樣，不然照著答也可能挑到另一首（單元測試會擋）。
- 加完跑這兩行：

  ```bash
  node test/verify-songs.js   # 檢查 quiz 欄位
  node test/quiz-balance.js   # 每首被選中的比例（沒填簡答、三題都略過兩欄）；沒填簡答時有歌從沒被選中就失敗
  ```

  比例差太多時，調整 `fit` 或 `near`：少被選中的歌多給一些 `near`。

## 9. 相褒歌精靈（API）

> 2026-12-04：`api/spirit.js`（`POST /api/spirit`）和它的手機頁 `spirit.html` 拿掉了，這一節的請求與回應只留作紀錄。`lib/spirit/` 的篩歌、寫歌、檢查（`compose.js`、`prompt.js`、`filter.js`、`check.js`…）還在，精靈實驗室、投影端、工具與手機遊戲（`/api/duet`）都用。

觀眾在手機上回答幾題（`js/spirit-questions.js`），精靈從坪林、三峽的傳統相褒歌裡挑一首當參考，替他寫一首新的七字四句。畫面上一律叫「精靈」，不說 AI。後端規格在 `SPIRIT-SPEC.md`，手機遊戲（`meet.html`）在 `PHONE-SPEC.md` 的版本 E，檢查、評分與接受條件在 `RULES-SPEC.md`。

| 檔案 | 做什麼 |
|---|---|
| ~~`api/spirit.js`~~ | （2026-12-04 拿掉）原本是 `POST /api/spirit`：驗證請求、頻率限制、一行一行回傳進度 |
| `js/spirit-questions.js` | 題目、選項與選項帶的標籤（手機畫面與 API 共用）；手機上問的三組題目 |
| `lib/spirit/filter.js` | 觀眾答案的關卡（最多 10 個字、不雅詞）→ 條件 → 6 首候選歌 |
| `lib/spirit/prompt.js` | 系統指示（每次都一樣，會被 prompt cache）與每次的使用者訊息 |
| `lib/spirit/claude.js` | 呼叫 `claude-opus-5-5`（effort 預設 `low`，可用 `SPIRIT_EFFORT` 改；快速模式預設關；JSON schema、`fallbacks: "default"`），讀回應 |
| `lib/spirit/check.js` | 檢查格律、押韻、華語詞、照抄、不雅詞、台羅與 words |
| `lib/spirit/score.js` | 照評分標準預估分數、接不接受 |
| `lib/spirit/compose.js` | 篩歌 → 寫 → 檢查 → 修正（最多 2 次） |
| `lib/spirit/tailo-ext.js` | 台羅再加上泉腔 ir／er／ere（`database/scripts/assemble.js` 也用這份） |
| `lib/spirit/data.json` | 由資料庫產生，不要手改（見下面「資料怎麼更新」） |

### 請求與回應

```text
POST /api/spirit
{ "answers": { "self": "開朗", "mood": "想念", "identity": "茶農" }, "recent": ["pinglin-021"] }
```

- `answers`：題目 id → 選項文字或自己寫的字（換行與控制字元換成空白、拿掉「」『』、去頭尾空白、最多 40 字，未知的 id 忽略），至少要 3 題。觀眾的答案空白以外最多 10 個字，超過就整個退回（`answer_too_long`，不截短）；碰到不雅詞名單也退回（`blocked_answer`）；兩種都帶 `question`（哪一題），而且都在頻率限制之前檢查。請求要帶 `Content-Type: application/json`；手機另外帶 `X-Spirit-Device`（存在 localStorage 的隨機 id，16–64 個英數字、`_`、`-`），頻率限制就以手機為單位。`recent`：這支手機最近用過的參考歌 id，最多 10 個，用來避免重複。
- 回應是 `application/x-ndjson`，一行一個事件：`filter`（候選歌數）→ `write` → `check`（要修正時附 `errors`；接受得了但還有扣分的問題時是 `accepted: true`）→ `repair` → … → `done`（附 `result`）或 `error`（`code` 加固定的中文訊息，內部錯誤只記在伺服器 log）。`result` 的形狀見 `SPIRIT-SPEC.md`。
- 其他狀態碼：405 不是 POST（OPTIONS 回 204）、415 不是 `application/json`（擋掉別的網站不經預檢送來的請求）、413 body 超過 4 KB、400 格式不對、少於 3 題、答案太長或有不雅詞、429 超過頻率、503 關閉中或沒有金鑰。這些回應的 body 也是一行 `{"stage":"error","code":"…","message":"…"}`。
- 頻率限制：帶 `X-Spirit-Device` 時每支手機每分鐘 3 次、每小時 20 次，另外同一個 IP 每分鐘總共 10 次、每小時 60 次（活動現場很多支手機共用 Wi-Fi 或行動網路的 IP；手機 id 是手機自己給的，換 id 就能繞過單機限制，所以 IP 的每分鐘上限一定要有）；沒帶就用 IP，每分鐘 3 次、每小時 20 次。有 Upstash 時用 `@upstash/ratelimit`（滑動視窗，所有執行個體共用）；沒有 Upstash、或 Redis 出錯／逾時時退回函式記憶體裡的計數，不會讓生成失敗。被擋下的那次不吃額度。IPv6 以 /64 為單位算（IPv4-mapped 位址當 IPv4）。為了不讓一直被擋還一直送的請求把 Upstash 的指令額度用光：先看函式記憶體裡的計數（這個執行個體放行的已經到上限就直接 429，不問 Upstash），被 Upstash 擋下的視窗也記到它的 reset 為止。
- 生成成功後，3 個詞存成 offer（`xb:offer:<offerId>`，一小時），`result.offerId` 給手機用 `POST /api/word` 上傳其中一個；存不了時 `offerId` 是 `null`，歌照樣回。
- 手機斷線時，正在進行的模型呼叫會被取消，也不再修正。

### 環境變數

在 Vercel 專案設定的 Environment Variables 設定；改了要重新部署才生效。

| 變數 | 說明 |
|---|---|
| `ANTHROPIC_API_KEY` | Claude API 金鑰，SDK 自己從環境變數讀。沒有設定時 API 回 503。只放在 Vercel，不要寫進程式或前端。 |
| `SPIRIT_DISABLED` | 設成 `1` 就一律回 503，緊急關掉精靈用。 |
| `SPIRIT_EFFORT` | 精靈寫歌的思考深度：`low`（預設，最快）、`medium` 或 `high`。其他值或沒設定都當 `low`。 |
| `SPIRIT_SPEED` | 選填。設成 `fast` 才用快速模式（輸出快很多，但每個 token 約 2 倍價錢）；沒設定就是一般速度。 |
| `SPIRIT_CENTRAL_MIN_WORDS` | 選填。投影的歌至少織進幾個觀眾詞（1–14，預設 10）。現場一直寫失敗時可以調低。 |
| `SPIRIT_CENTRAL_GAP_S` | 選填。投影幕兩首新歌至少隔幾秒（整數，預設 120；小於 30 當 30、大於 600 當 600，不是整數就用預設）。有待寫的詞才寫；後台「馬上寫一首新歌」不受限制。 |
| `SPIRIT_WORD_HOLD_S` | 選填。觀眾的詞等幾秒才上投影幕（0–120，預設 15），工作人員在這段時間可以在後台取消。 |
| `KV_REST_API_URL`、`KV_REST_API_TOKEN` | Upstash Redis（中央詞庫、offer、頻率限制）。兩個都有才用 Upstash，否則用記憶體版（本機、測試；重新啟動就清空、多個執行個體各存各的）。Vercel 三個環境都已設定（同一個資料庫）；本機沒有。三個環境共用資料庫，所以 key 依 `VERCEL_ENV` 分開：正式環境是 `xb:…`，預覽是 `preview:xb:…`，開發是 `development:xb:…`，沒有 `VERCEL_ENV`（例如本機接上資料庫）是 `local:xb:…`。 |
| `SPIRIT_BLOCKED_WORDS` | 選填。不能送上投影幕的詞，逗號或空白分開，加在 `lib/spirit/blocklist.js` 的名單後面（活動現場臨時加詞用，改了要重新部署）。 |
| `SPIRIT_ID_SECRET` | 選填，至少 16 字。頻率限制 id（IP／手機 id）的 HMAC 金鑰；沒設定時由 `KV_REST_API_TOKEN` 推出來。 |
| `SPIRIT_ADMIN_KEY` | 後台 `/admin` 的密碼。沒設定、少於 8 個字，或用了英文字母、數字、符號以外的字（例如中文：瀏覽器送不出去）時，後台一律關閉（503）；建議 12 個字以上的隨機英數字串；只放在 Vercel 與本機 `.env.local`，不要寫進程式或前端。換掉之後，開著的後台會回到輸入密碼的畫面。同一個 IP 一分鐘打錯 10 次鎖一分鐘、一小時 30 次鎖一小時：現場 Wi-Fi 被人亂猜鎖住時，工作人員改用手機網路。 |

### 精靈怎麼寫歌

1. **篩歌**：選項帶的標籤累加成條件，替每首可以當範本的歌（`reference_ok`）計分：類型重疊 +3、情緒重疊 +2、年紀相同 +2、工作相同 +2（「不明」不算）、口吻相同 +1、坪林的歌 +1、意象和答案有同一個字 +1（每首最多 +2）；同一個標籤被幾題選到就加幾次。最近用過的 −100。同分用答案算的雜湊打散，同樣的答案一定得到同樣的順序。兩本書都收的同一首（摘要或首句相同）只留一首，取前 6 首。其中 1 個位子留給不含這次最主要類型的歌（例如答案以愛情為主時的勞動歌），讓模型也看得到不同的起興。
2. **寫**：系統指示先放華台對照全表與押韻表（各押韻類可以放在句尾的字）兩份附錄，再放硬規則（程式會檢查的）、傳統習慣（講義的建議，程式只提醒）、用字、口吻、參考方式與寫法（交出前自我檢查）；使用者訊息只有答案、條件摘要與候選歌的第一段（去掉襯字的七字版本），規則不再重複。模型照固定的 JSON schema 回答。
3. **檢查**：每個問題分成 fatal／quality／note 三級，fatal 又分骨架錯（一律 1 分）和格式錯（不算分，但擋接受）；規則表見 `RULES-SPEC.md`。fatal 和 quality 要修正——不是四句七字、2+2+3 的 `split` 不對、押韻不完整（要四句同韻或前二後二；只押三句是 quality，不到三句是 fatal；押韻類見 `lib/spirit/rhyme-rules.js`）、兩字以上的華語詞（含簡體、異體寫法；其他、和尚、還錢這類台語詞放過）、非漢字字元、台羅音節數或拼法不對、有一句和資料庫任何一句連續五個字相同、歌詞歌名或詞卡碰到不雅詞名單（簡體、異體字一樣擋）、`words` 不對、`reference_id` 不在候選裡。note 只記在 `result.checks.warnings`——句尾聲調、單字的華語字（很、吃、不…）、某字的讀音不在讀音表裡。每次檢查都附 `estimateScore` 的預估分數（`lib/spirit/score.js`，完全照評分標準）。
4. **接受與修正**：每次檢查後，沒有 fatal、預估至少 3 分、押韻完整就馬上交出（還有扣分的問題時 `result.checks.accepted` 是 true），不再修正。接受不了才把模型的回應原封不動接回對話，再列出 fatal 與 quality 的問題請它重寫整首；最多修 2 次。修正用完、時間不夠或修正時呼叫出錯，都回 `error`（詳見 `RULES-SPEC.md` 的「接受條件與流程」）。手機的個人歌整個流程有 20 秒的時間預算（2026-11-25 使用者的原則：個人的歌低於 20 秒；對褒、投影端、實驗室照舊是 110 秒）：每次模型呼叫都帶一個到預算用完就中止的 AbortSignal（SDK 的重試與 429 的等待也算在內，中止後不再重試），剩不到 20 秒就不再修正。一般速度一次呼叫約 12–18 秒（實測個人平均 16.6 秒），所以手機實際上只寫一次：接受不了、或 20 秒到了還沒寫完，就回錯誤（以前的範例約 15% 要修正，這些現在會失敗）。手機等 30 秒就放棄。系統指示與頂層自動快取各一個快取斷點，修正時讀得到之前的訊息。`max_tokens` 是 16000（思考也算在裡面）。
5. 每次呼叫的用量（含 `cache_read_input_tokens`）會記成一行 `{"spirit":"usage",…}`，在 Vercel 的 Logs 看得到，用來估成本。

### 資料怎麼更新

`lib/spirit/data.json` 由資料庫產生，在專案根目錄（`Tea_Word_Cloud`）執行：

```bash
node database/scripts/assemble.js     # 組 songs.json、review.md，最後自動產生 tea-song/lib/spirit/data.json
node database/scripts/export-site.js  # 只重新產生 data.json（例如只改了 tea-song/js/dict.js）
```

data.json 收了：可以當範本的歌（有襯字的句子另附去掉襯字的 `core`／`tailo_core`）、資料庫的每一句歌詞（照抄檢查用）、各韻的句尾字與讀音（照在歌詞與字典裡出現的次數排，每韻最多 16 字；不收粗話、借音字與疊字句尾，讀音只在某個詞裡才這樣讀時附上那個詞）、每個字的讀音、`js/dict.js` 的全部詞條。不適合當範本的歌（詛咒、暴力、貶低族群）在 `database/tags.json` 設 `reference_ok: false`。改了轉錄、`database/tags.json` 或 `js/dict.js` 之後都要重跑，再部署。

### 本機測試與部署

```bash
npm install          # 第一次要裝 @anthropic-ai/sdk、@upstash/redis、@upstash/ratelimit
node --test test/    # 含 test/spirit.test.js、test/central.test.js：模型是假的、store 是記憶體版，不連網、不花錢
```

- `api/duet.js`、`api/word.js`、`api/central.js` 另外匯出 `createHandler({ model, store, env, now })`，可以換成假的模型呼叫與記憶體版 store 在本機跑；預設匯出的 handler 才會真的呼叫 Claude、連 Upstash。
- `package.json` 宣告了 `@anthropic-ai/sdk`、`@upstash/redis`、`@upstash/ratelimit`，Vercel 部署時會自己安裝；`node_modules` 列在 `.vercelignore`，不會上傳。`vercel.json` 給 `api/*.js` 最長 120 秒。

## 10. 中央詞庫與投影端（API）

觀眾從精靈給的 3 個詞挑一個送上茶山；投影端（`/stage`）把大家的詞寫成一首「大家的歌」。投影端每 30 秒更新一次；有新送上來的詞，就請精靈寫一首帶著這些詞的新歌，讓送詞的人在螢幕上看到自己的詞——**最快兩分鐘一首**（2026-12-04 使用者：「大螢幕改每兩分鐘出一首新歌」，有新詞才寫；`SPIRIT_CENTRAL_GAP_S` 可以改）。沒有新歌的時候就換一首之前寫過的歌（只在畫面上換，不呼叫精靈、不花錢）。茶壺每 15 分鐘換一壺（`?every`，同一天從 20 分鐘改的）。完整規格在 `CENTRAL-SPEC.md`。

| 檔案 | 做什麼 |
|---|---|
| `lib/spirit/store.js` | 所有 Redis 存取。`KV_REST_API_URL`、`KV_REST_API_TOKEN` 都有就用 Upstash，否則用記憶體版；兩個同一個介面（get／set／getdel／lpush／lrange／ztop／batch…，值一律是字串）。每次呼叫最多等 2 秒 |
| `lib/spirit/gate.js` | 頻率限制：有 Upstash 用 `@upstash/ratelimit`，否則或出錯時用記憶體計數；Redis 裡只放 IP／手機 id 的 HMAC-SHA256 前 16 碼（金鑰只在伺服器，看到 Redis 的人也沒辦法列舉 IPv4 回推） |
| `lib/spirit/blocklist.js` | 不雅詞名單（粗話、詛咒、性、罵人、暴力、貶低族群）。兩種模式：觀眾打的字（答案、想說的話、詞、茶葉）用「觀眾模式」，拆字、符號、注音、emoji、全形、簡體、重複字、leet、英文都擋；精靈寫的歌詞用「文字模式」，白話翻譯用 `blockedInProse`。上傳時擋、投影端與素材也再濾一次，存起來的歌讀的時候也再看一次 |
| `lib/spirit/glyphs.js`、`glyph-ranges.json` | 手機與投影幕的字型（Noto Sans TC、Noto Serif TC、Noto Sans）畫得出哪些字。有畫不出來的字（例如「𬦰」）的老歌不給觀眾看；精靈寫出來的會修正。字型換了跑 `node tools/build-glyphs.js`（要網路）再跑測試 |
| `tools/remove-word.js` | 工作人員把一個詞從詞庫拿掉（見下面） |
| `lib/spirit/central.js` | offer、上傳、`due`、素材、參考歌輪替、生成鎖與存歌 |
| `api/word.js` | `POST /api/word` |
| `api/central.js` | `GET`／`POST /api/central` |
| `api/admin.js` | `GET`／`POST /api/admin`：工作人員的後台（給字、拿掉字、撤歌、馬上寫一首、投影幕版面、以往的歌；密碼 `SPIRIT_ADMIN_KEY`）。規格見 `CENTRAL-SPEC.md`「後台 `/admin`」 |
| `admin.html` | 後台頁面（網址 `/admin`，不從任何觀眾頁面連過去；和第 1 節舊的 `index.html#admin` 無關；那一頁 2026-12-04 拿掉了） |
| `js/stage-leaves.js` | 投影幕左下的葉子（右半邊版面）：觀眾的詞一個一片茶葉，從底下吐出來、漂著、互相彈開，越多越擠（純計算的物理＋DOM） |
| `js/stage-brush.js` | 投影幕左上的毛筆字（右半邊版面）：歌紙上放的那一首一句一句照 2・2・3 寫出來、寫完散掉，換版面、分頁看不到之後接著寫。字是霞鶩文楷，照筆順一筆一筆刷開（筆順資料從 jsDelivr 拿），拿不到的字由左上往右下刷出來（見下面「授權與網路」） |
| `js/stage-video.js` | 投影幕左邊的影片（見下面「投影幕左邊放影片」）：存進這台瀏覽器的 IndexedDB、後台和投影幕之間的 BroadcastChannel 訊息、純計算的小工具。不碰網路，影片不會上傳 |

Redis 只存觀眾選上傳的那一個詞（漢字、台羅、華語）與時間；不存表單答案、IP、年紀、性別。

- `POST /api/word`：`{ "offerId": "…", "index": 0 }` → `{ ok: true, word, total, holdS }`。**觀眾的詞先等 15 秒才上投影幕**（詞庫那一筆多一個 `showAt`＝`at`＋15 秒；`SPIRIT_WORD_HOLD_S` 可以改成 0–120 秒）：後台馬上看得到、可以按「取消」；投影端的 `words`、`pending`、`total`、`due` 和寫歌的素材都等到 `showAt` 才算它。後台給的詞馬上上去。410 這組詞已經上傳過或過期了（offer 一小時、上傳一次就刪掉）；400 `index` 不是 0–2 或格式不對（不會把 offer 用掉）；422 這個詞不能送上投影幕（`lib/spirit/blocklist.js`）或超過 10 個字（offer 都留著，可以改挑別的詞）；每個 IP 每分鐘 10 次。錯誤都是 `{ error: "…" }`，手機會直接顯示。寫進詞庫、同時排進待寫（`xb:words:pending`，最多 30 筆）、詞庫版本加一（`INCR xb:words:rev`）的 7 個指令用 MULTI（不會只寫一半）；寫失敗（503）時 offer 放回去（只用剩下的時間），重試不會變成 410。
- `GET /api/central`：`{ song, wordsUsed, reference: { id, title }, at, recent（之前的 9 首，投影端輪流顯示）, words（最新 40 個）, total, rev（詞庫版本：送上或拿掉一個詞就加一，投影端靠它認出 CDN 的舊快取）, pending（等著寫進歌裡的詞，最舊的在前）, generating, due, dueAt? }`，3 個 Redis 指令（一個 pipeline：`MGET xb:central xb:central:fail xb:words:total xb:central:lock xb:central:recent xb:words:rev`、`LRANGE xb:words 0 79`（濾掉還在等的觀眾詞以後取最新 40 個）、`LRANGE xb:words:pending 0 29`），`Cache-Control: public, s-maxage=5, stale-while-revalidate=10`。有觀眾的詞在等時多一個 `nextAt`（最早的那一個什麼時候上投影幕，毫秒），投影端在那之後 1 秒、7 秒各多問一次，所以觀眾的詞大約 16–25 秒出現在投影幕上；CDN 的快取只會讓詞晚一點出現，不會提早。網址帶查詢字串（`?…`，每個都會繞過 CDN 快取）一律 400、不碰 Redis；另外每個執行個體每個 IP 每分鐘最多 30 次（記憶體計數）。`due`：有待寫的詞，而且距上一首開始寫至少 2 分鐘減 5 秒誤差（`SPIRIT_CENTRAL_GAP_S`）；還沒有中央歌時有任何詞就算；有人正在寫、寫失敗後的冷卻中一律不 due。有待寫的詞、已經有歌、沒人在寫時多一個 `dueAt`（下一首最早什麼時候開始寫＝上一首開始寫＋2 分鐘，冷卻更晚就照冷卻），投影端在那之後 1 秒多問一次、due 就請寫歌（CDN 的舊快取還說不 due 就隔 6 秒、再隔 9 秒再問）；`nextAt` 多問的那幾次 due 也請寫歌，所以安靜了兩分鐘以上之後的第一個詞一上投影幕就寫。
- `POST /api/central`（投影端在 `due` 時呼叫，`Content-Type: application/json`）：不 due 回目前狀態（`generated: false`）；拿不到生成鎖（`SET NX EX 150`）回 202 `{ generating: true }`；寫好回新狀態（`generated: true`，存歌與放鎖同一個 MULTI）；寫不好回 500 `{ error: "精靈這次沒唱好" }`，原本的歌不變。每個 IP 每分鐘 2 次。沒有金鑰或 `SPIRIT_DISABLED=1` 時 503（GET 照常）。
- 寫失敗的冷卻：精靈寫不好時記 `xb:central:fail`（`{ fails, n, at, until, blame, solo }`，留 1 小時），冷卻 30 秒，連續失敗每次加倍、最多 5 分鐘；冷卻中 `due` 是 false，投影端不會再請，別人打 POST 也不會呼叫精靈。重試換下一首參考歌。寫好就刪掉失敗記錄。如果是 Redis 在寫歌前後出錯，生成鎖不放，150 秒後自己過期。
- 佇列不會卡住，也不連累別人的詞（`central.js` 的 `nextFail`）：只有精靈交了歌卻接受不了（修正用完或沒時間再修）、拒絕、回答被截斷或不是 JSON 才怪詞；連不上、API 出錯、呼叫到一半時間預算用完不算。最後一版漏了哪幾個一定要用的詞，就只怪那幾個（`blame` 加一）；沒有漏詞的失敗不怪任何一個詞，改成下一次只要求最舊的一個（`solo`，寫成功就恢復成 3 個），只要求一個詞時還是失敗才怪它。這次一定要用、但沒被怪的詞歸零；同一個詞連續被怪 2 次就從待寫拿掉。
- 現場給字、拿掉一個詞、撤下一首歌、馬上寫一首、換投影幕版面：直接用後台 `/admin`（工作人員給的詞和觀眾的詞走同一條路，投影端看起來一樣，歌裡也一樣掛「來自觀眾」；一次最多 10 個詞、每個詞最多 4 個字；待寫留 5 個空位給觀眾，不會把排隊的觀眾的詞擠掉）。後台開著時每 5 秒讀一次狀態（有觀眾的詞在等、正在寫歌時 2 秒；看不到分頁時暫停），一個分頁約每分鐘 96 個 Redis 指令（狀態 5＋擋猜密碼 3），一天 8 小時約 4.6 萬個，Upstash 照量計費可以接受。觀眾剛送來的詞在 15 秒內可以按「取消」（`POST /api/admin { action: 'cancel', word }`：只拿掉還在等的那幾筆，詞庫、待寫、次數、累計數都回到沒送過的樣子；已經上去了回 409，要用「拿掉」）。拿掉或取消的詞 2 小時內觀眾再送也不收（422）。後台的「投影幕版面」只剩全螢幕／右半邊與黑色寬度：茶壺不再定時浮上來（2026-12-03），原本的「茶壺多久浮上來一次」拿掉了（API 照樣收 `pot`，投影端不看；網址的 `?pot` 也沒有作用）。`tools/remove-word.js` 照樣可用：
- 拿掉一個詞（投影端與素材都會跟著消失；累計上傳數不變；詞庫版本加一，開著的投影端會照新的詞庫換掉畫面上的詞）：先 `vercel env pull .env.upstash --environment=production`，再 `node --env-file=.env.upstash tools/remove-word.js <詞> --env production`（`--dry-run` 只看筆數，也會說目前的歌、投影端輪流的舊歌有幾首用到這個詞；`--drop-song` 目前的中央歌用到就一起刪掉，輪流的舊歌用到的也一起拿掉）。要讓它以後也上不去，加進 `SPIRIT_BLOCKED_WORDS` 再重新部署。
- 中央歌的寫法和個人的歌同一套（寫 → 檢查 → 接受得了就交出、不然修正最多 2 次，同一個模型與 effort），差別：最舊的 3 個待寫詞一定要寫進去（第一則訊息標【一定要用】，少一個就送回修正；寫好後歌裡用到的待寫詞都從待寫拿掉）；素材是最新 16 個詞＋最常被上傳的 8 個（去重、附次數），請精靈挑至少 10 個、最多 14 個（詞不夠或太長時少要幾個，見 `CENTRAL-SPEC.md`；`SPIRIT_CENTRAL_MIN_WORDS` 可以調）原樣織進歌裡（回在固定欄位 `used.u1–u14`）；參考歌是 `lib/spirit/central.js` 的 `CENTRAL_REFERENCES`（程式選的 8 首：坪林、`reference_ok`、有一段四句全押韻、情緒不是哀怨、不在 `CENTRAL_EXCLUDE`（詛咒、生病、險喪命這類不溫和的內容）、類型盡量不同；之後可以直接換成固定名單），依序輪流；精靈看得到最近 5 首。`check.js` 的 `checkCentral` 另外檢查：`used` 的詞都是觀眾送來的、真的出現在歌詞裡；第 1 句不得和最近 20 首的任何一句相同、任何一句不得和最近 20 首完全相同。
- 範例：`node --env-file=.env.local tools/samples.js central --n 5`（用 `tools/samples-out/personal-low2.json` 給過的詞當詞庫，寫成 `central.md`／`central.json`）。

### 右半邊版面的左邊：影片在上、葉子在下、毛筆寫歌

左邊上面是影片（靠頂、整個寬，高照影片的比例再放大 1.085 倍、左右裁掉一點，放大後最高 72vh（16:9 時葉子還有地方）、最高 75vh；2026-12-04 使用者：「把影片再放大一些 可以裁掉旁邊一點沒關係」，網址 `?filmzoom=1–1.3` 可以調）；影片底下是觀眾送的詞變成的茶葉（最新 40 個，越送越擠），後面墊一層很淡的茶山；右邊歌紙上放的那一首，影片的左上角用毛筆一句一句寫出來（2・2・3 樓梯狀，一筆一筆畫，寫完散掉再寫下一句，一首約 30 秒；寫完歌紙才換下一首，只有一首時休息 10 秒再寫；換版面、換比例、分頁切回來都會接著寫）。毛筆字的大小在後台「左邊的影片」卡的「左上毛筆字大小」調（50–150 %），或在投影幕上按 `[` `]`。右邊歌紙上面是大字歌詞、緊接著放大的白話翻譯，紙的下緣是小字的參考與觀眾的詞（2026-12-04 起）；觀眾的詞都是綠色螢光筆，只有最新一泡裡剛送上去、或第一次上去的詞（最多 5 個、挑最新的）是蜜桃粉、掛「新採的詞」，顏色不分阿哥阿妹；茶壺只在寫歌、倒茶時浮上來，倒完縮到右下角。細節見 `CENTRAL-SPEC.md`「右半邊版面的改版」。

**授權與網路**：毛筆字的字是 Google Fonts 的 LXGW WenKai TC（霞鶩文楷，SIL OFL）。筆順用 `hanzi-writer-data@2.0.1` 的中線（來自 Make Me a Hanzi，Arphic Public License），只拿來當遮罩上刷子走的路，畫面上的字形是文楷；投影端寫的時候才從 jsDelivr 一個字一個字拿，不放在專案裡、不轉散布。2026-12-04 起不再用 Hanzi Writer（原本畫的 AR PL UKai 字形不好看）。沒有筆順資料的字（擴充區的台語字、jsDelivr 沒有的字）由左上往右下刷出來。**投影幕要連得上網路才有筆順**；連不上時全部由左上往右下刷，照樣寫、不會壞。

### 投影幕左邊放影片（右半邊版面）

投影幕用「右半邊」版面時，左邊黑色區塊可以循環播放一支工作人員自己的影片（例如坪林的投影片影片），有聲音；沒選影片就是原本的全黑（前面放一棵真的茶樹）。**影片只存在現場這台筆電的瀏覽器裡（IndexedDB），不上傳、不經過伺服器、不進 git**（git 根目錄的 `.gitignore` 和 `.vercelignore` 都擋 `*.mov`、`*.mp4`、`*.m4v`、`*.webm`）。程式在 `js/stage-video.js`，規格見 `CENTRAL-SPEC.md`「左邊的影片」。

現場（一台筆電、Windows 延伸桌面）：

1. 用 Chrome 開 `https://tea-song.vercel.app/admin`（筆電螢幕），登入。
2. 「投影幕版面」選右半邊、按「套用到投影幕」。
3. 「左邊的影片」按「選影片…」，選電腦裡的影片檔（345 MB 的 MOV 約 5 秒存好，看得到進度；存好以前別關後台）。存好以後關掉瀏覽器、重開機都還在；換一支就再選一次，「拿掉影片」回到全黑（原本的檔案不會被刪）。
4. **同一個 Chrome** 再開一個視窗到 `https://tea-song.vercel.app/stage`，拖到投影機那個螢幕，按 F 全螢幕。後台和投影幕一定要是同一個網址（都用正式站，或都用 `localhost`）、同一個 Chrome 設定檔，才讀得到同一份影片、即時連動。投影幕視窗只開一個：同一個 Chrome 開著兩個投影幕，兩個都會出聲音（後台會警告）。
5. 聲音：Chrome 不准還沒有人按過的頁面自己出聲。投影幕先靜音放，左邊下方有一張小紙條「按一下這裡或任一鍵開聲音」；**按 F 全螢幕那一下就算**，紙條消失、開始有聲音。重新整理投影幕以後要再按一次。後台「左邊的影片」那一行會說現在有沒有聲音、要不要到投影幕視窗按鍵。
6. 音量、靜音在後台調（投影幕自己記著，重新整理也一樣）；在投影幕上按 M 也可以靜音／開聲音（紙條還在時按 M，那一下只算「開聲音」）。左上毛筆字的大小也在這張卡調（「左上毛筆字大小」50–150 %，拉的時候投影幕上正在寫的那一句馬上跟著變，投影幕自己記著）。鍵盤的播放／暫停鍵、Windows 的媒體控制停不了投影幕上的影片；萬一停了，投影幕會自己接著放，後台會說「影片停住了」。
7. 比例：拖「左邊黑色區塊」的滑桿（30–70 %，一格 1 %；也可以點一下滑桿再按左右鍵微調），同一個瀏覽器的投影幕馬上跟著變（影片不會重頭放），下面那一行說影片在投影機上大約多大（例如「影片約 1248×702（投影機 1920×1080 時）」；投影幕全螢幕時用它量到的實際像素）。這只是預覽，旁邊會標「還沒套用」；按「套用到投影幕」才存起來。沒套用的預覽在後台這一頁切走、縮小、關掉，或三分鐘沒動時收掉，投影幕回到存好的比例（後台當掉的話投影幕 12 秒後自己回去）。

投影幕上的備用操作（不用碰後台）：F 全螢幕；V 選影片，或把影片檔拖進投影幕視窗；M 靜音／開聲音；`[` 或 `-` 左上毛筆字小一點、`]` 或 `=` 大一點（一次 5 %，50–150 %，後台的滑桿會跟著）。投影幕上選的影片存不進瀏覽器（空間不夠、無痕視窗）時只放到這次關掉為止。按 V 跳出選檔視窗時，Chrome 可能會離開全螢幕：選好以後再按一次 F。

不想每次重新整理都要按鍵（展場專用的筆電）：先關掉所有 Chrome 視窗，再用這個捷徑開 Chrome：

```
"C:\Program Files\Google\Chrome\Application\chrome.exe" --autoplay-policy=no-user-gesture-required https://tea-song.vercel.app/stage
```

這個參數只在新開的 Chrome 有效，而且對這個 Chrome 裡的每個網站都有效，所以只用在展場的筆電上。後台也要在這個 Chrome 裡開（影片存在這個 Chrome 設定檔裡）。Chrome 設定裡的「關閉 Google Chrome 後繼續執行背景應用程式」要關掉，不然 Chrome 其實沒關、捷徑的參數不會生效；在網址列開 `chrome://version`，「指令列」裡看得到 `--autoplay-policy=no-user-gesture-required` 才算有效。用了這個參數，後台的「開聲音」也直接有效，不用到投影幕按鍵。

疑難排解：

- 沒有聲音：聲音走 Windows 的預設輸出裝置。投影機的 HDMI 或喇叭要在 Windows 的音效設定裡選成預設。後台說「沒有聲音……按任一鍵」時，到投影幕視窗按一下。
- 放不出來（後台說格式不支援）：轉成 MP4（H.264 影像＋AAC 聲音）再選一次。
- 後台說「沒看到開著的投影幕視窗」：投影幕不是用同一個 Chrome、同一個網址開的，或投影幕還沒開。
- 後台說 Chrome「沒有答應長期保存」：Chrome 多半不會答應，影片照樣存著，只有硬碟快滿時才可能被清掉；開展前到後台看一下「已存」那一行還在。把網站加到書籤比較容易答應。不要開「關閉 Chrome 時清除 Cookie 和網站資料」。
- 後台在別的瀏覽器（或別台電腦）選了影片：影片只存在那個瀏覽器，投影幕放不出來。要在開投影幕的同一個 Chrome 裡選。
- 換一支影片時空間不夠：新的存好以前舊的還在，要放得下兩支；先按「拿掉影片」再選。
- 影片一頓一頓：筆電插電、關掉 Chrome 的「節約能源」。
- 無痕視窗存不了大檔、關掉也會清掉：用一般視窗。
