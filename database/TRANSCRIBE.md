# 相褒歌資料庫：照片轉錄規格（v2）

照片在 `database/sources/`：
- `三峽相褒歌/IMG_9530.JPG` … `IMG_9615.JPG`（86 張，書名《三峽相褒歌》）
- `坪林相褒歌/2026音樂設計與創新應用/IMG_1912.JPG` … `IMG_2109.JPG`（197 張，書名《坪林相褒歌》）

一張照片通常是攤開的兩頁，也可能只有一頁、可能要轉向才看得正（JPEG 有 EXIF 方向）、可能拍到隔壁頁的一角、可能和別張重複拍到同一頁、紙背的字可能透過來。

## 什麼照抄、什麼自己寫

| 內容 | 怎麼處理 |
|---|---|
| 歌名、首號、唸唱者／採錄者／時間／地點／整理者等欄位 | 照書上印的抄（欄位名也照印的，例如「唸唱者」） |
| 歌詞漢字、台羅 | 照書上印的抄，一字不改 |
| 註解 | `term`（詞）照抄；書上有標音就照抄到 `reading`；解釋用自己的話寫成一句 `gloss` |
| 釋義 | **不要照抄**。用自己的話寫一段白話翻譯 `translation_own`，逐句對應歌詞，忠於書上的意思 |
| 賞析 | **不要照抄**。用自己的話寫 2–4 句重點 `analysis_own`（起興手法、主題、背景） |
| 頁眉、圖說、目錄、序 | 用 `other` 簡述；目錄要完整列出「首號、歌名、頁碼」 |

釋義、賞析是現代作者寫的文章，有著作權；我們只存自己寫的摘要，並記錄出處頁碼。

## 第一步：逐張轉錄成「頁面」

每張照片一個 JSON：`database/transcriptions/<書名>/<照片檔名不含副檔名>.json`（已存在就整個覆寫）

```json
{
  "photo": "IMG_9540.JPG",
  "book": "三峽相褒歌",
  "pages": [
    {
      "page": 22,
      "blocks": [
        { "type": "song_header", "number": 9, "title": "韭菜開花直溜溜",
          "meta": { "唸唱者": "范金蓮（女，85歲）", "採錄者": "林金城、郭秀芬", "時間": "2021.10.18",
                    "地點": "三峽安坑", "整理者": "林金城", "釋義、賞析": "許亮昇" } },
        { "type": "lyrics", "lines": [
          { "han": "韭菜開花直溜溜", "tailo_raw": "kú-tshài khui-hue ti̍t-liu-liu" },
          { "stanza_break": true },
          { "speaker": "作田的", "han": "作田〔唎〕的人…", "tailo_raw": "tso3tshan5 〔le0〕 e0 …" } ] },
        { "type": "notes", "items": [ { "term": "芹菜", "reading": "khîn-tshài", "gloss": "芹菜；這裡的讀音是老泉山腔。" } ] },
        { "type": "translation_own", "text": "韭菜開花，花莖直直挺立；…（自己的話，逐句對應）" },
        { "type": "analysis_own", "text": "以韭菜、芹菜花起興，…（2–4 句重點）" },
        { "type": "other", "text": "頁眉：三峽相褒歌" }
      ],
      "continues_from_previous_page": false,
      "continues_to_next_page": true
    }
  ],
  "uncertain": [ { "page": 22, "where": "lyrics line 3", "kind": "unreadable|book_typo|glyph", "what": "第 5 字看不清，可能是「真」" } ]
}
```

規則：
- **歌詞與台羅照印的抄**：漢字包括罕用字（𪜶、佮、毋、袂、㨨）；Unicode 沒有的字用最接近的字，記在 `uncertain`（kind: glyph）。台羅 `tailo_raw` 照印：聲調符號、連字號、`--`、大寫都保留；《坪林相褒歌》用上標數字標調（tsit⁸），一律寫成一般數字 `tsit8`；音節連在一起印的就連著寫；`#` 之類的停頓記號照抄。
- **襯字**：書上印成小字（或括號）的襯字，在 `han` 用〔〕包起來，例如 `作田〔唎〕的`；`tailo_raw` 裡對應的音節也用〔〕包起來（看得出是哪幾個音節時）。
- **對唱**：每句前印了「作田的：」這類角色名，放進 `speaker`，不要留在 `han` 裡。
- 歌詞一行一筆，`han` 與 `tailo_raw` 對同一句。兩段以上的歌，段落之間插 `{ "stanza_break": true }`。
- 頁碼寫在 `page`（書上印的數字）。只拍到一角、看不到頁碼也讀不到完整內容的頁，不要列成 page，在相鄰頁加一個 `other` 說明即可。
- 歌從上一頁延續過來，`continues_from_previous_page: true`；這頁最後一首到頁尾還沒完，`continues_to_next_page: true`。
- 紙背透過來的字、灰色照片框不要抄。
- 看不清的字不要猜，記在 `uncertain`。書上自己前後不一致（例如賞析引用的歌詞和歌詞不同），歌詞照印的抄，記在 `uncertain`（kind: book_typo）。
- 只輸出 JSON，UTF-8。

## 第二步：核對（另一個代理）

拿同一張照片逐字比對：`song_header`、頁碼、每一句歌詞的漢字與 `tailo_raw`、襯字〔〕、`speaker`、`stanza_break`、延續旗標；確認 `translation_own` 與 `analysis_own` 意思忠於書上、而且**沒有照抄原文的長句**（有就改寫）。直接修正檔案，加上：

```json
"verified": { "changes": [ "p22 lyrics line 2 han：…→…", "…" ], "confidence": "high|medium|low" }
```

## 第三步：組歌（程式）

`database/scripts/assemble.js` 依書、頁碼把頁面串起來，以 `song_header` 切成一首一首，把 `tailo_raw` 正規化成標準台羅 `tailo`（數字調轉聲調符號、去掉 `#`、拆開連寫的音節、去掉〔〕），輸出 `database/songs.json`，並列出要人工看的問題（頁碼缺漏、同一頁兩張照片內容不同、某句去掉襯字後不是 7 字、台羅音節數和漢字數對不上、台羅不合法）。
