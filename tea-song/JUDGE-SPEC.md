# 評分系統規格（第五階段）

目的：比較不同的生成方法，找出哪種寫出來的相褒歌最好。和網站分開，只在本機跑，不部署（`.vercelignore` 加 `tools/judge`）。只評文字。

## 檔案（全部在 `tea-song/tools/judge/`）

| 檔案 | 內容 |
|---|---|
| `profiles.json` | 20 位虛構觀眾的答案（`js/spirit-questions.js` 的 15 題），要有差異：學生、上班族、茶農、退休長輩、照顧家人的人、外地遊客；心情從開心到疲累都有；一半用選項、一半有自己寫的字。 |
| `methods.js` | 生成方法的登記表（見下）。 |
| `run.js` | 執行：`node tools/judge/run.js --methods all --n 20 --concurrency 3 --yes`。 |
| `judge.js` | 精靈評審（Claude 當評審）。 |
| `metrics.js` | 硬規則分數（用 `lib/spirit/check.js` 與 `lib/spirit/data.json`）。 |
| `report.js` | 把結果整理成 `out/<時間>/report.md`。 |
| `test/judge.test.js` | 用假模型跑完整流程。放在 `tea-song/test/` 底下，讓 `node --test test/` 會跑到。 |

只讀 `lib/spirit/*`（另一個代理正在改 compose／check 加中央模式），需要的流程在 `tools/judge/` 自己寫一份小的：呼叫 `lib/spirit/claude.js` 的模型函式、用 `lib/spirit/check.js` 檢查、錯了把錯誤送回去重寫，最多 2 次。和 `compose.js` 的作法一致：append-only，assistant 內容原封不動接回去。

## 生成方法（`methods.js`）

| id | 參考 | 寫法 | 條件 |
|---|---|---|---|
| `refer-single-full` | 從候選挑 1 首 | 只參考、重新創作 | 全部答案（＝網站目前的作法） |
| `refer-multi-full` | 候選前 3 首都給精靈參考 | 只參考、重新創作 | 全部答案 |
| `blankfill-single-full` | 從候選挑 1 首 | 保留原歌的句型，把 2–4 個詞挖空換成觀眾的詞（仍要合格律、押韻） | 全部答案 |
| `refer-single-words` | 從候選挑 1 首 | 只參考、重新創作 | 只給從答案抽出的 3–6 個關鍵詞（用 `lib/spirit/filter.js` 的條件＋答案文字），不給完整答案 |

每個方法是 `{ id, describe, buildMessages(profile, candidates, data) }`，系統指示共用 `lib/spirit/prompt.js` 的固定部分，只換使用者訊息與「寫法」那一段指示。

## 硬規則分數（`metrics.js`，每首一筆）

- `pass_first`：第一次就通過 `checkSong`（布林）；`attempts`；最後是否通過。
- 每種錯誤的次數（字數、押韻、華語詞、照抄、台羅）。
- `rhyme_all4`：四句都押韻。
- `known_reading_ratio`：歌裡的字，讀音在 `data.readings` 裡的比例。
- `max_overlap`：和資料庫任一句最長的連續相同字數。
- `latency_ms`、`input_tokens`、`output_tokens`、`cache_read_input_tokens`、估計費用（Opus 5.5：輸入 $4／百萬、輸出 $20／百萬、快取讀取 $0.20／百萬）。
- 每個方法整體：20 首的第一句有幾種不同開頭、重複出現的三字詞數（多樣性）。

## 精靈評審（`judge.js`）

- 模型 `claude-opus-5-5`，`output_config.format` 用 json_schema，`fallbacks: "default"`（beta `server-side-fallback-2026-07-01`）。
- 評審看不到是哪個方法，順序打亂。
- 評分項目各 1–5 分，每項附一句理由：
  - `taigi`：台語道地，不是華語逐字翻。
  - `genre`：相褒歌味，例如起興、對唱口吻、七字仔節奏。
  - `personal`：和這位觀眾的答案有關。
  - `imagery`：意象與美感。
  - `rhyme_feel`：押韻自然，不是硬湊。

  另有布林欄位 `mandarin_slip`：有沒有滑回華語。
- 對照組：同一個評審也評 20 首資料庫裡的傳統歌，用來看評審的尺度。傳統歌應該在 `taigi`／`genre` 拿高分；如果沒有，報告要註明評審可信度存疑。
- 報告附註：評審是同一家模型，可信度有限；以硬規則分數為主、評審分數為輔。

## 執行（`run.js`）

- 需要環境變數 `ANTHROPIC_API_KEY`。由使用者在自己的終端機設定，程式絕不印出、不寫進檔案。沒有金鑰就說明怎麼設定，然後結束。
- 開跑前印出預估：生成 N×方法數 首、評審次數、估計費用範圍；沒有 `--yes` 就只印預估、不跑。
- `--fake` 用假模型（不連網、不花錢），測試用。
- `--concurrency` 預設 3；遇到 429 依 `retry-after` 等待。
- 結果逐筆寫進 `out/<時間>/results.jsonl`（中斷後可以 `--resume` 跳過已完成的）。`out/` 加進 `.vercelignore`。
- 最後產生 `report.md`，內容：
  - 每個方法一列：通過率、平均嘗試次數、四句全押、已知讀音比例、最大重疊、多樣性、評審各項平均（含標準誤）、平均延遲與費用。
  - 傳統歌對照組的評審分數。
  - 每個方法最好、最差各 2 首的全文。

## 驗收

`node --test test/` 全過（含新的 `test/judge.test.js`）；`node tools/judge/run.js --methods all --n 2 --fake --yes` 跑完並產生 report.md；不帶 `--yes` 只印預估。不要用真的金鑰、不要連網。
