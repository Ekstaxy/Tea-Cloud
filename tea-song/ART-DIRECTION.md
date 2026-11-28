# 美術方向：摺過的展覽海報

《聽！來自坪林的聲音》（第三組「以歌相應」）的網頁，和展覽主視覺《茶褒一曲日常情》的三張海報用同一套顏色與形狀。
適用：手機頁 `spirit.html`（版本 A、B）、`duet.html`（版本 C、D）、投影端 `stage.html`、試玩入口 `demo.html`。
（`index.html` 茶樹、`quiz.html`、`lab.html` 是舊頁面與工具，不在這次範圍。）

## 一句話的設計 prompt

> 為「坪林相褒歌的手機互動與投影」設計頁面，氣氛像一張攤開的展覽海報：手作、溫暖、有一點曖昧的心動。
> 茶褐色底 `#695B3F`（像牛皮紙海報，上面有細細的紙紋與十字摺痕），主色塊是茶菁綠 `#A8BA56`，
> 內容放在米白的紙 `#F4F1EA` 上，搭配赭金 `#BF9A52` 的圖釘與編號；只有「情」的地方（觀眾的心意、阿妹、送出的字）
> 才用一點蜜桃粉 `#F0B49E`，像晨光照在茶霧上。
> 區塊不用圓角卡片和陰影，用「剪刀剪出來的紙」：每個角切的大小都不一樣的多邊形，標題的紙微微歪一邊。
> 標題用很粗、字距寬的黑體；歌詞用明體，像海報上散落的「手指、茶、山、葉」；小標用字距很寬的細黑體。
> 重點字不用發光，用螢光筆：字後面墊一塊茶菁綠。編號（A、B、C、D，第幾泡）用地圖上那種帶小尾巴的赭金圓形圖釘；
> 標籤用米白的藥丸形（`#即興對褒`）。點綴只用細線稿（茶芽、茶壺、對話框）與半色調網點，不用漸層光暈、星星、月亮。

海報怎麼對應到網頁：

| 海報上的東西 | 網頁上用在哪裡 |
| --- | --- |
| 茶褐色的底 | 整頁的底色 |
| 茶菁綠的大色塊（留聲機後面那塊、地圖上的展館） | 主角後面的色塊（精靈、茶壺）、主要按鈕、選項卡、螢光筆 |
| 剪下來的白紙（標題、地圖） | 放字的地方：題目、歌詞、說明 |
| 赭金的圖釘（地圖上的 A–E） | 版本字母、第幾泡、第幾題 |
| 米白藥丸標籤（#採茶體驗） | 標籤、小狀態、倒數 |
| 明體的散字（手指、茶、山、葉） | 歌詞、壺裡的葉子 |
| 細線稿（對話框、茶壺、茶芽） | 分隔、空白處的點綴 |
| 半色調的留聲機 | 陰影、太陽、底紋改用網點 |
| 紙的摺痕與雜點 | 整頁最上面一層很淡的紙紋 |

## 顏色（每一頁的 `:root` 用同一組名字與數值）

```css
:root {
  --ground: #695B3F;        /* 茶褐：海報的底。整頁的底色 */
  --ground-deep: #4A4029;   /* 深一階：投影端的底、底部的山形色塊 */
  --ground-dark: #332C1B;   /* 最深：投影端的山形、極小面積 */
  --paper: #F4F1EA;         /* 米白的紙：放字的色塊；也是茶褐底上的字色 */
  --paper-2: #E8E2D3;       /* 紙的第二階：紙上的分隔、停用 */
  --green: #A8BA56;         /* 茶菁綠：主色塊、主要按鈕、螢光筆 */
  --green-2: #C6D283;       /* 淡一階：綠色塊上的次要面 */
  --green-deep: #55632A;    /* 綠色塊與紙上的線、小字、圖示 */
  --ink: #3B3220;           /* 紙與綠色塊上的內文字 */
  --ink-2: #695B3F;         /* 紙上的標題與次要字（和底色同一個茶褐，像把字挖空） */
  --ochre: #BF9A52;         /* 赭金：圖釘、編號（只當色塊或大圖形，不當小字；上面的字用 --ink） */
  --ochre-light: #EBD9AC;   /* 茶褐底上的赭金字、線 */
  --peach: #F0B49E;         /* 蜜桃粉：只給「情」——觀眾的心意、阿妹、送出的字 */
  --rose: #A84A35;          /* 深一階的玫瑰：錯誤提醒、極小面積的強調（只放在紙或蜜桃粉上；在茶褐底上看不見） */
  --grey: #C2BCB9;          /* 地圖灰：停用、佔位 */
}
```

對比（WCAG）。要用別的組合先算過：

| 字 | 底 | 對比 | 可以用在 |
| --- | --- | --- | --- |
| `--ink` | `--paper` | 11.2 | 全部 |
| `--ink-2` | `--paper` | 5.9 | 全部（標題、次要字） |
| `--ink` | `--green` | 5.9 | 全部 |
| `--ink` | `--peach` | 7.0 | 全部 |
| `--paper` | `--ground` | 5.9 | 全部 |
| `--ink` | `--ochre` | 4.8 | 全部（圖釘裡的字） |
| `--rose` | `--paper` | 5.0 | 全部（錯誤提醒） |
| `--green-deep` | `--paper` | 5.8 | 全部 |
| `--paper` | `--ground-deep` | 9.0 | 全部 |
| `--ochre-light` | `--ground` | 4.7 | 全部 |
| `--green` | `--ground-deep` | 4.8 | 全部 |
| `--green` | `--ground` | 3.1 | 只有大字（24px 以上粗體）與圖形 |
| `--peach` | `--ground` | 3.7 | 只有大字與圖形 |
| `--ink-2` | `--green` | 3.1 | 只有大字 |
| `--paper` | `--green` | 1.9 | **不行**（海報上的白字綠底在螢幕上太淡） |
| `--paper` | `--ochre` | 2.3 | **不行**（圖釘裡的字用 `--ink`） |
| `--ochre` | `--ground` | 2.5 | **不行**當字；只當色塊，上面放 `--ink` 的粗體字 |
| `--rose` | `--ground` | 1.2 | **不行**（錯誤提醒要放在紙上） |

不再用的顏色：夜晚的墨綠（`#0f2a1c`、`#08180f`、`#163a27`…）、發光的金（`#f2cf8a`）、印章紅（`#B9402F`）、舊的四階茶綠（`--tea-1`…`--tea-4`）。

## 字

```css
--font-display: "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif; /* 標題：900、字距 0.08–0.14em */
--font-song: "Noto Serif TC", "Songti TC", "PMingLiU", serif;                               /* 歌詞、壺裡的葉子、引言：700 或 900 */
--font-sans: "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif;    /* 內文：400／500／700 */
--font-latin: "Noto Sans", "Noto Sans TC", "Segoe UI", system-ui, sans-serif;               /* 台羅拼音（不變） */
```

Google Fonts 改成載 `Noto Sans TC`（400、500、700、900）與 `Noto Serif TC`（700、900）；不再載 `LXGW WenKai TC`（原本的 `--font-kai`）。

- 標題：`--font-display` 900，字距寬。
- 歌詞與「茶葉上的字」：`--font-song`。
- 小標（「第 3 題」「來自觀眾」「參考」）：`--font-sans` 500，字距 0.18–0.25em，比內文小一號。
- 內文行距 1.7–1.8。手機內文不小於 15px，小標不小於 12px。

## 形狀

**剪紙色塊**（取代圓角卡片）。四個角切的大小都不一樣，每種色塊可以換一組數字，同一頁裡不要全部一樣：

```css
.cut   { clip-path: polygon(14px 0, calc(100% - 24px) 0, 100% 18px, 100% calc(100% - 12px), calc(100% - 16px) 100%, 10px 100%, 0 calc(100% - 22px), 0 12px); }
.cut-b { clip-path: polygon(22px 0, calc(100% - 12px) 0, 100% 14px, 100% calc(100% - 20px), calc(100% - 26px) 100%, 14px 100%, 0 calc(100% - 10px), 0 20px); }
```

- 色塊是平的：不要 `box-shadow`、不要外發光、不要漸層底。要有層次就疊色塊（紙疊在綠色塊上、綠色塊歪一點露出來）。
- `clip-path` 會把 `outline` 和 `box-shadow` 一起剪掉：**剪過的按鈕、選項，鍵盤焦點要畫在裡面**
  （`outline-offset: -5px`，顏色用 `--ink`；在茶褐底上沒剪過的元素用 `--paper` 的外框）。
- 標題的紙可以歪 −2° 到 −5°（像海報標題）；放長段文字的紙不要歪。
- 大的綠色塊（主角後面）用更不規則的多邊形，例如
  `clip-path: polygon(8% 4%, 62% 0, 100% 22%, 94% 78%, 70% 100%, 12% 92%, 0 48%);`

**藥丸標籤**：`border-radius: 999px; background: var(--paper); color: var(--ink-2); font-weight: 700; padding: 2px 12px;`
（在紙上就反過來：茶褐底、米白字。）

**圖釘編號**（地圖上的 A–E）：赭金的圓，右下或左下有一個小尾巴，裡面是 `--ink` 的粗體字（米白字在赭金上對比不夠）。

```css
.pin { position: relative; display: inline-grid; place-items: center; width: 2.1em; height: 2.1em; border-radius: 50%;
  background: var(--ochre); color: var(--ink); font-family: var(--font-display); font-weight: 900; }
.pin::after { content: ""; position: absolute; left: 8%; bottom: -8%; width: 34%; height: 34%; background: var(--ochre);
  clip-path: polygon(0 100%, 30% 0, 100% 40%); }
```

**螢光筆**（取代金色發光）：`background: var(--green); color: var(--ink); padding: 0 0.15em;`
用在紙上的重點字、歌詞裡「來自觀眾的詞」。觀眾的詞要更「情」一點時用 `--peach`。

**紙紋與摺痕**：整頁最上面蓋一層，不擋點擊。雜點很淡，摺痕是橫、直各一條很淡的亮線加暗線（像海報攤開）。

```css
body::after {
  content: ""; position: fixed; inset: 0; z-index: 9; pointer-events: none; mix-blend-mode: multiply; opacity: 0.5;
  background:
    linear-gradient(90deg, transparent calc(50% - 1px), rgba(59, 50, 32, 0.10) 50%, transparent calc(50% + 1px)),
    linear-gradient(0deg, transparent calc(50% - 1px), rgba(59, 50, 32, 0.08) 50%, transparent calc(50% + 1px)),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0.23  0 0 0 0 0.2  0 0 0 0 0.13  0 0 0 0.55 0'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)' opacity='0.35'/%3E%3C/svg%3E");
}
```

**半色調網點**（陰影、太陽、空白處的底紋）：
`background-image: radial-gradient(circle, var(--ink) 1.1px, transparent 1.4px); background-size: 6px 6px;`
配 `mask-image: radial-gradient(...)` 做出由密到疏。

**細線稿**：1.5px、`--green`（在茶褐底上）或 `--green-deep`（在紙上）的線，不填色：茶芽（一心二葉）、茶壺、對話框、五線譜上的音符。
只當點綴，一個畫面一兩個。

## 動態與「心動」的氣氛

- 保留原本的動作（葉子飄、茶壺倒茶、歌詞一字一字浮現），只換顏色與形狀。`prefers-reduced-motion` 的規則照舊。
- 飄的東西（原本的螢火蟲、飛葉）改成飄在風裡的茶葉與紙屑：`--green`、`--paper`、偶爾一片 `--peach`。不發光。
- 晨光與茶霧：一個畫面最多一處很淡的蜜桃色光（例如主角背後一塊 `--peach` 的半色調網點），不要整片粉紅。
- 蜜桃粉是「情」的記號，要省著用：阿妹的色塊、觀眾送來的詞、「送進茶壺」的那片葉子、心意被接住的瞬間。阿哥用茶菁綠。

## 各頁的重點

- **手機頁 `spirit.html`（A、B）**：首頁主角（茶山精靈）站在一塊歪的茶菁綠剪紙上，標題在一張微歪的米白紙上（粗黑體、茶褐字）；
  「召喚精靈」是茶菁綠的剪紙按鈕（`--ink` 的粗體字）。題目卡是米白剪紙，第幾題是圖釘；選項是紙上的剪紙塊，選到的變茶菁綠。
  歌的結果：歌詞在一張大的米白紙上，明體；「來自你的答案」的字用螢光筆。送出的茶葉用蜜桃粉。
- **手機頁 `duet.html`（C、D）**：阿妹＝蜜桃粉色塊、阿哥＝茶菁綠色塊（選角卡與之後每一葩的底色都照這個）；
  一來一往的歌像兩張對貼的紙條，左右錯開。
- **投影端 `stage.html`**：底用 `--ground-deep`（投影機上比較穩），下方的山是兩層平的色塊（`--ground-dark` 與 `--green-deep`）。
  左邊的茶壺站在一大塊不規則的茶菁綠剪紙上（玻璃與把手的線改 `--ink`）；右邊的歌在一大張米白紙上，明體、`--ink` 的字，
  觀眾的詞用螢光筆（茶菁綠，最新的一泡可以用蜜桃粉）。頁首的標題是一張微歪的紙條；倒數是藥丸；第幾泡是圖釘與藥丸。
  沒有星星、月亮、螢火蟲的光：改成慢慢飄的茶葉與紙屑。壺裡茶湯的顏色（`brewColor`）不變。
- **試玩入口 `demo.html`**：像第三張海報（展覽介紹）：茶褐底、歪的標題紙、四張茶菁綠的剪紙卡片（版本字母是圖釘）、
  比較表在一張米白紙上、連結是藥丸。

## 不要做

- 不要圓角卡片配柔和陰影、不要玻璃擬態、不要漸層按鈕、不要外發光。
- 不要用米白字配茶菁綠底的小字（對比不夠）。
- 不要把蜜桃粉當大面積底色。
- 不要放照片或外部圖片：圖都用 SVG 與 CSS 畫。
