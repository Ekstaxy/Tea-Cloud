# 相褒歌精靈：改版計畫

目標：把 tea-song 網站改成由「精靈」（Claude Opus 5.5，畫面上不叫 AI）重新創作相褒歌，分成手機端（個人）與中央投影端。

## 已定案
- 模型：`claude-opus-5-5`，從 Vercel serverless function 呼叫；金鑰存在 Vercel 環境變數 `ANTHROPIC_API_KEY`（使用者自行設定，不寫進任何檔案）。
- 中央詞庫：Upstash Redis（由 Vercel Marketplace 接到 tea-song 專案）。
- 歌曲資料庫：`database/`（照片在 `database/sources/`，逐頁轉錄在 `database/transcriptions/`，組好的歌在 `database/songs.json`）。
- 書上的歌詞、台羅、唸唱者等資料照抄；釋義、賞析是作者的文章，只存自己寫的白話翻譯與摘要（`translation_own`、`analysis_own`），並記錄書名頁碼。要放原文需由出版方提供電子檔再匯入。
- 論文：只用不需破解驗證碼的合法管道；拿不到的由使用者之後用 Claude Cowork 處理。

## 進度
- 2026-11-08：第 1 階段完成。`database/songs.json` 共 173 首（三峽 73、坪林 100），939 句，927 句有韻腳；標籤在 `database/tags.json`（定義見 `database/TAGS.md`），168 首適合當參考範本。重新產生：`node database/scripts/assemble.js`。要人工看的問題在 `database/review.md`。

## 階段
1. **資料庫**：轉錄兩本書（283 張照片）→ 組歌 → 標籤（男聲／女聲、職業、年紀、地區、類型 ≤5、心情）→ 人工檢查清單 `database/review.md`。
2. **生成後端**：`/api/song`（個人）：表單 → 條件 → 程式篩出 10 多首 → 精靈挑一首參考 → 創作 → 程式檢查格律（七字四句、押韻用台羅韻腳）→ 有錯回報精靈修正。`/api/words`：依表單產生 3 個詞讓觀眾選。
3. **中央詞庫與投影端**：觀眾上傳詞到 Upstash；投影端拿掉茶樹，只留生成的歌詞（含台羅），定時用詞庫生成新歌。
4. **手機端介面**：12 題（先選擇再填充），精靈動畫，結果頁：個人的相褒歌、參考的傳統相褒歌、3 個詞選 1 個上傳。
5. **評分系統**：與網站分開；硬規則分數 + LLM 評審，每種方法各生成 20 首取平均。

範圍（2026-11-08 使用者確認）：只做文字，不做任何音樂、錄音、影片相關功能；資料庫不放音檔。論文、YouTube 暫不處理。第 2–5 階段能平行就平行。
