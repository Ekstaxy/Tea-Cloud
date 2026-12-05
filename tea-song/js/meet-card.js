/*
 * XB.meetCard — 版本 E「茶園相褒」：把觀眾那一葩的字卡畫成一張可以留下來的圖（PNG，寬 1080px，高度照內容）
 *
 *   layout(data, opts?)  → 純資料：這張圖上每一樣東西畫在哪裡、多大（不碰 DOM、不碰 canvas，同樣的輸入一定得到同樣的結果）。
 *                          量字寬的函式從 opts.measure 傳進來（瀏覽器裡是 canvas 的 measureText；沒給就用內建的估算，Node 裡也能跑）。
 *                          「放不放得下」的判斷都在這裡：台羅縮到多小、要不要改成上下兩排交錯或整行台羅、你的回答與白話在哪裡換行。
 *   render(data, opts?)  → Promise<HTMLCanvasElement>：先等需要的字型（document.fonts.load，有時限，字型載不到就用備用字型畫），
 *                          再用 Canvas 2D 照 layout() 的結果畫。不用任何函式庫、不畫外部圖片（canvas 不會被污染，toBlob 一定拿得到）。
 *   picture(data, opts?) → Promise<{ blob, width, height, fontsReady }>：PNG（image/png）連同這張圖的狀況。
 *                          fontsReady 是 false：字型沒有載到（逾時或失敗）、用備用字型畫的（不要當成定稿留著，下次再畫一次）
 *   blob(data, opts?)    → Promise<Blob>（只要圖的時候；同 picture() 的 blob）
 *   filename(data)       → '茶園相褒-採茶姑娘.png'
 *   share(blob, name)    → Promise<'shared' | 'downloaded' | 'cancelled' | 'unsupported'>
 *                          能分享檔案（navigator.canShare({ files })）就開分享選單；不能就用 <a download>；
 *                          觀眾自己關掉分享選單是 'cancelled'，不是錯誤；分享選單還開著又呼叫一次也是 'cancelled'（不會另外下載）。
 *                          要在觀眾按下按鈕的那一下直接呼叫（見下面 share 的說明）。
 *   fromStanza(s, opener?) → 把頁面上的字卡資料（meet.html 的 mineStanza()）和對面那首老歌（state.opener）接成 data
 *   parts                → 給演唱者字卡（js/sing-card.js）借用的尺寸、剪角與畫法（cutPoly、fontNeeds、loadFonts、thicken、paint）；
 *                          2026-12-06 加的出口，手機字卡本身的排法與畫法沒有改
 *
 * data：
 *   { role: '哥' | '妹',                      這一葩是誰唱的（紙的顏色：阿兄茶菁綠、姑娘蜜桃粉）
 *     n: 2,                                   圖釘裡的數字（第幾葩）
 *     label: '你唱的',                        藥丸標籤
 *     said: '你的回答：焦慮・一起去看海・茶', 螢光筆那一行（沒有就不畫）
 *     lines: [{ han, tailo } ×4],             tailo 是空白隔開的音節，一個漢字一個（標點不算字；和頁面上一樣，對不上的那一句改成整行台羅）
 *     rhymingLines: [1, 2, 3, 4],             押韻的是第幾句（1 起算）：句尾的字後面墊一塊米白
 *     rhymePattern: 'AABB',                   （可省略）AABB 時第 3、4 句的韻腳改用墨線框，和頁面一樣
 *     translation: '白話……',                  （沒有就不畫虛線與白話）
 *     prev: { role, firstLine } | null }      回的是誰的歌、那首歌的第一句（沒有就不畫那一行）
 *
 * 畫面照 ART-DIRECTION.md：茶褐色的底、剪出來的紙、赭金圖釘、米白藥丸、螢光筆；顏色與字型和 meet.html 的 :root 同一組。
 *
 * 純 ES2020、無 import/export；瀏覽器以 <script> 載入（不依賴其他 js 檔），Node 以 require 載入（只有 layout、filename、share 用得到）。
 */
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;

  const TITLE = '茶園相褒';                 // meet.html 的 <title> 與首頁標題
  const FOOTER = '聽！來自坪林的聲音';      // 展覽的名字（原本也是測驗頁、demo 頁的標題；那兩頁 2026-12-04 拿掉了）
  const NAME = { 哥: '採茶阿兄', 妹: '採茶姑娘' };

  // 顏色：和每一頁 :root 的名字、數值相同
  const C = {
    ground: '#695B3F', paper: '#F4F1EA', green: '#A8BA56', greenDeep: '#55632A', ink: '#3B3220', ink2: '#695B3F',
    ochre: '#BF9A52', ochreLight: '#EBD9AC', peach: '#F0B49E', rose: '#A84A35'
  };
  // 字型：和頁面同一組家族與備用字型
  const FAMILY = {
    display: '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif',
    song: '"Noto Serif TC", "Songti TC", "PMingLiU", serif',
    sans: '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif',
    latin: '"Noto Sans", "Noto Sans TC", "Segoe UI", system-ui, sans-serif'
  };
  // 基線：字的墨色中心大約在基線上方幾個 em（漢字 0.38、小寫拉丁字母連聲調符號 0.34），用來把字放在行的正中間
  const RISE = { display: 0.38, song: 0.38, sans: 0.38, latin: 0.34 };

  // ---------- 版面的尺寸（px，圖寬 1080） ----------
  const W = 1080;
  const MIN_H = 1350;            // 最矮 4:5；內容少的時候上下多留一點
  const M = 54;                  // 圖的左右留白
  const TOP = 66;                // 圖的上留白
  const BOTTOM = 62;             // 圖的下留白
  const PAD = { x: 56, top: 54, bottom: 60 };   // 字卡的內距（要比剪掉的角大）
  const K = 2.6;                 // 頁面上的字卡（約 370px 寬）放大到這張圖的倍數：剪角照這個倍數放大
  // 字卡的剪角：[離左／右邊, 離上／下邊]，順序是 左上兩點、右上兩點、右下兩點、左下兩點（meet.html 的 --cut-a、--cut-c）
  const CUT = {
    妹: [[14, 0], [24, 0], [0, 18], [0, 12], [16, 0], [10, 0], [0, 22], [0, 12]],
    哥: [[10, 0], [18, 0], [0, 10], [0, 16], [12, 0], [20, 0], [0, 14], [0, 16]]
  };
  const CUT_TITLE = [[12, 0], [20, 0], [0, 14], [0, 10], [12, 0], [18, 0], [0, 16], [0, 10]];
  const CELL = { gap: 6, max: 156, hanMax: 124, hanRatio: 0.82 };   // 一格最寬、漢字最大（一句只有五、六個字時）、漢字佔一格的比例（同頁面的 0.82）
  // 字級的下限照「這張圖在手機上滿版看」（1080 → 約 390px，0.36 倍）算：白話 42px ≈ 15px、小標 34px ≈ 12px、台羅 29px ≈ 10.5px（頁面的下限）
  const TAILO = { max: 36, min: 29, whole: 34, air: 0.4, over: 14 };   // 字下面的台羅最大、最小；整行台羅的字級；相鄰音節至少隔幾個 em；最旁邊的音節最多超出字的那一欄幾 px（內距 56，離紙的邊還有 42px）
  const SAID = { sizes: [40, 38, 36, 34], lh: 1.6, padX: 20, padY: 6 };
  const TRANS = { sizes: [42, 40], lh: 1.7 };   // 白話：42px；小一級（40px）能少一行才用 40
  const SMALL = { prev: 34, label: 34, footer: 32 };   // 茶褐底上的兩行小字、藥丸裡的字
  // 備用字型的字補粗：差不到 min（em）就不補、最多補 max（em）；補完之後墨色最多佔一個字框的 cover（筆畫多的字補太多會糊成一團）
  const FAUX = { min: 0.008, max: 0.03, cover: 0.52 };
  // 一心二葉的線稿（meet.html 首頁的 .deco，viewBox 64×80）
  const SPROUT = 'M32 78 V 40 M32 40 C 26 28 28 14 32 5 C 36 14 38 28 32 40 Z M32 54 C 20 52 10 42 8 28 C 20 30 30 40 32 54 Z M32 60 C 44 58 54 48 56 34 C 44 36 34 46 32 60 Z';

  // ---------- 文字：字寬的估算、音節、換行 ----------
  // Noto Sans 小寫字母的寬度（em）；沒有 canvas 可以量的時候用（Node 的測試、等字型之前先排一次）
  const LATIN_EM = {
    a: 0.56, b: 0.62, c: 0.48, d: 0.62, e: 0.56, f: 0.34, g: 0.62, h: 0.62, i: 0.26, j: 0.26, k: 0.53, l: 0.26, m: 0.94,
    n: 0.62, o: 0.61, p: 0.62, q: 0.62, r: 0.41, s: 0.48, t: 0.36, u: 0.62, v: 0.51, w: 0.79, x: 0.53, y: 0.51, z: 0.47,
    '-': 0.33, ' ': 0.26, '.': 0.27, ',': 0.27, '!': 0.27, '?': 0.43, ':': 0.27, ';': 0.27, "'": 0.23
  };
  const COMBINING = /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/;   // 組合用的符號（聲調、o͘ 的點）

  /** 內建的估算：全形字 1em，拉丁字母照 Noto Sans 的寬度，組合用的聲調符號不佔寬度。measure(text, { family, weight, size }) → px */
  function estimate(text, font) {
    let em = 0;
    for (const c of String(text == null ? '' : text).normalize('NFD')) {
      if (COMBINING.test(c)) continue;
      const cp = c.codePointAt(0);
      if (cp >= 0x2e80 || (cp >= 0x2010 && cp <= 0x2027) || cp === 0xb7) { em += 1; continue; }   // 漢字、全形標點、破折號、間隔號
      const lower = c.toLowerCase();
      if (LATIN_EM[c] != null) em += LATIN_EM[c];
      else if (LATIN_EM[lower] != null) em += LATIN_EM[lower] * 1.15;
      else if (cp >= 0x30 && cp <= 0x39) em += 0.57;
      else em += 0.62;
    }
    return em * ((font && font.size) || 16);
  }

  /** 一句台羅 → 音節（空白或連字號隔開；和 meet.html 的 syllables 相同） */
  function syllables(tailo) {
    return String(tailo || '').trim().split(/[\s\-\u2010-\u2015]+/).filter(Boolean);
  }
  /** 一句漢字 → 一個字一格（空白、標點、符號不算，和伺服器 lib/spirit/check.js、meet.html 的 hanCells 一樣；𬦰 這種補充區的字算一個） */
  function hanChars(han) {
    return Array.from(String(han || '')).filter(function (c) { return c.trim() && !/[\p{P}\p{S}]/u.test(c); });
  }

  // 避頭尾：這些不能放在行首（前面不能斷）、這些不能放在行尾（後面不能斷）
  const NO_START = '，。、；：！？）」』】〉》〕｝…—～・‧·％,.;:!?)]}%”’';
  const NO_END = '（「『【〈《〔｛([{“‘';
  const WORD = /[A-Za-z0-9\u00c0-\u024f\u1e00-\u1eff\u207f'\u2019\-]/;   // 拉丁字母（含帶聲調的）、數字、上標的 n、撇號、連字號

  const DIGIT = /[0-9]/;

  /** 文字 → 不能再拆的小段（一個漢字連同後面不能在行首的標點；一個拉丁單字；一個數字，9.5、1,000、3:30、11/29 都算一個；開括號連同後面那個字） */
  function units(text) {
    const out = [];
    let glue = false;    // 上一段以「不能在行尾」的字結束，下一個字要黏上去
    let wordy = false;   // 上一個字（不算聲調符號）是拉丁字母或數字
    const chars = Array.from(String(text == null ? '' : text));
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      const mark = COMBINING.test(c);
      // 夾在兩個數字中間的小數點、千分位、冒號、斜線是數字的一部分
      const inNumber = '.,:/'.indexOf(c) >= 0 && i > 0 && DIGIT.test(chars[i - 1]) && DIGIT.test(chars[i + 1] || '');
      const word = inNumber || WORD.test(c);
      const join = out.length && (glue || mark || NO_START.indexOf(c) >= 0 || (word && wordy));
      if (join) out[out.length - 1] += c;
      else out.push(c);
      if (!mark) {
        glue = NO_END.indexOf(c) >= 0;
        wordy = word;
      }
    }
    return out;
  }

  /**
   * 換行：text 排進寬度 maxW，回傳一行一行的字串。行首不會是「，。；、」這類標點，行尾不會是開括號，拉丁單字不拆開；
   * 空白可以斷行（行首行尾的空白拿掉）。width(str) → px。一小段自己就比一行寬時（很長的拉丁單字）才逐字拆。
   */
  function wrap(text, maxW, width) {
    const lines = [];
    let line = '';
    const push = function () { if (line.trim()) lines.push(line.trim()); line = ''; };
    for (const u of units(String(text == null ? '' : text).replace(/\s+/g, ' ').trim())) {
      if (width((line + u).trim()) <= maxW) { line += u; continue; }
      push();
      if (width(u.trim()) <= maxW) { line = u.trim() ? u : ''; continue; }
      for (const c of Array.from(u)) {
        if (line && width(line + c) > maxW) push();
        line += c;
      }
    }
    push();
    return lines;
  }

  const PAUSE = /[，。、；：！？…」』）,.;:!?)]$/;
  const STUB = 2;   // 分句被拆開時，落單在行首或行尾的那一截只有這麼幾小段（以下）：算「零頭」

  /**
   * 白話的換行：每一行差不多長（不會最後一行只剩兩三個字），盡量斷在標點後面（一個分句不拆成兩行），
   * 而且不留零頭（行首一兩個字就遇到標點，像「山；看見你…」；或標點後面只剩一兩個字就換行）。
   * 行數是 wrap() 的行數（最少的行數）；只有兩種情形多用一行：多一行就能讓每一行都斷在標點後面（白話通常是四個分句，對著四句歌詞），
   * 或是最少的行數一定會留零頭、多一行就沒有。避頭尾的規則同 wrap()。
   */
  function wrapBalanced(text, maxW, width) {
    const greedy = wrap(text, maxW, width);
    const count = greedy.length;
    const us = units(String(text == null ? '' : text).replace(/\s+/g, ' ').trim());
    const n = us.length;
    if (count < 2 || n > 600) return greedy;
    const pre = [0];
    for (const u of us) pre.push(pre[pre.length - 1] + width(u));
    // ahead[i]：從第 i 小段起，到下一個標點（含）有幾小段；behind[i]：第 i 小段前面，離上一個標點幾小段（空白不算）
    const real = us.map(function (u) { return u.trim() ? 1 : 0; });
    const stop = us.map(function (u) { return PAUSE.test(u.trim()); });
    const ahead = new Array(n + 1).fill(0);
    for (let i = n - 1; i >= 0; i--) ahead[i] = real[i] + (stop[i] ? 0 : ahead[i + 1]);
    const behind = new Array(n + 1).fill(0);
    for (let i = 1; i <= n; i++) behind[i] = stop[i - 1] ? 0 : behind[i - 1] + real[i - 1];
    const lastStop = stop.lastIndexOf(true);
    /** 在第 i 小段前面換行：斷在標點後面是 0；斷在分句中間是 1；斷出零頭是 2 */
    const breakKind = function (i) {
      if (i <= 0 || i >= n || behind[i] === 0) return 0;
      if (behind[i] <= STUB && i - behind[i] > 0) return 2;        // 標點後面只剩一兩個字就換行
      if (ahead[i] <= STUB && i - 1 < lastStop) return 2;          // 行首一兩個字就遇到標點
      return 1;
    };
    const penalty = [0, Math.pow(maxW * 0.35, 2), Math.pow(maxW * 0.7, 2)];   // 分句中間：相當於那一行空了三分之一；零頭：空了七成
    /** 排成 lines 行的最好排法：{ rows, split（幾個分句被拆開）, stubs（其中幾個留了零頭） }；排不出來是 null。whole：只准斷在標點後面 */
    const solve = function (lines, whole) {
      // best[k][i]：前 i 小段排成 k 行的最小代價；from[k][i]：最後一行從第幾小段開始
      const best = [];
      const from = [];
      for (let k = 0; k <= lines; k++) { best.push(new Array(n + 1).fill(Infinity)); from.push(new Array(n + 1).fill(-1)); }
      best[0][0] = 0;
      for (let k = 1; k <= lines; k++) {
        for (let i = k; i <= n; i++) {
          for (let j = i - 1; j >= k - 1; j--) {
            const slack = maxW - (pre[i] - pre[j]);
            if (slack < 0) break;
            if (best[k - 1][j] === Infinity) continue;
            if (whole && breakKind(i)) continue;
            const cost = best[k - 1][j] + slack * slack + penalty[breakKind(i)];
            if (cost < best[k][i]) { best[k][i] = cost; from[k][i] = j; }
          }
        }
      }
      if (best[lines][n] === Infinity) return null;
      const rows = [];
      let split = 0;
      let stubs = 0;
      for (let k = lines, i = n; k > 0; k--) {
        const j = from[k][i];
        rows.unshift(us.slice(j, i).join('').trim());
        if (breakKind(i)) split++;
        if (breakKind(i) === 2) stubs++;
        i = j;
      }
      return rows.every(function (l) { return l && width(l) <= maxW; }) ? { rows: rows, split: split, stubs: stubs } : null;
    };
    const tight = solve(count, false);
    if (tight && !tight.split) return tight.rows;
    const clean = solve(count + 1, true);
    if (clean) return clean.rows;
    if (tight && !tight.stubs) return tight.rows;
    const loose = solve(count + 1, false);
    if (loose && !loose.stubs) return loose.rows;
    return tight ? tight.rows : greedy;
  }

  /** 「你的回答：a・b・c」：盡量在「・」後面換行（一個答案不拆成兩行）；一個答案自己就比一行寬才照一般的規則拆 */
  function wrapSaid(text, maxW, width) {
    const pieces = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().split('・');
    const parts = pieces.map(function (p, i) { return i < pieces.length - 1 ? p + '・' : p; }).filter(Boolean);
    const lines = [];
    let line = '';
    for (const p of parts) {
      if (width(line + p) <= maxW) { line += p; continue; }
      if (line) lines.push(line);
      line = '';
      if (width(p) <= maxW) { line = p; continue; }
      const broken = wrap(p, maxW, width);
      line = broken.pop() || '';
      for (const b of broken) lines.push(b);
    }
    if (line) lines.push(line);
    return lines;
  }

  /** 一行放不下就從後面切掉、補上 tail（預設「…」） */
  function clip(text, maxW, width, tail) {
    const t = tail == null ? '…' : tail;
    const chars = Array.from(String(text == null ? '' : text));
    if (width(chars.join('')) <= maxW) return chars.join('');
    while (chars.length && width(chars.join('') + t) > maxW) chars.pop();
    return chars.join('') + t;
  }

  // ---------- 資料 ----------
  function normalise(data) {
    const d = data && typeof data === 'object' ? data : {};
    if (d.role !== '哥' && d.role !== '妹') throw new TypeError('meetCard：data.role 要是「哥」或「妹」');
    const lines = (Array.isArray(d.lines) ? d.lines : []).slice(0, 4).map(function (l) {
      const han = String((l && l.han) || '').trim();
      const tailo = String((l && l.tailo) || '').normalize('NFC').replace(/\s+/g, ' ').trim();
      const chars = hanChars(han);
      const syl = syllables(tailo);
      return { han: han, tailo: tailo, chars: chars, syl: syl, aligned: syl.length > 0 && syl.length === chars.length };
    }).filter(function (l) { return l.chars.length; });
    if (!lines.length) throw new TypeError('meetCard：data.lines 至少要有一句歌詞');
    const prev = d.prev && (d.prev.role === '哥' || d.prev.role === '妹') && String(d.prev.firstLine || '').trim()
      ? { role: d.prev.role, firstLine: String(d.prev.firstLine).trim() } : null;
    const n = Number(d.n);
    return {
      role: d.role,
      n: Number.isFinite(n) && n > 0 ? String(Math.floor(n)) : '',
      label: String(d.label == null ? '' : d.label).trim(),
      said: String(d.said == null ? '' : d.said).replace(/\s+/g, ' ').trim(),
      lines: lines,
      rhyme: (Array.isArray(d.rhymingLines) ? d.rhymingLines : []).map(Number),
      pairs: d.rhymePattern === 'AABB',
      translation: String(d.translation == null ? '' : d.translation).replace(/\s+/g, ' ').trim(),
      prev: prev
    };
  }

  /**
   * 頁面上的字卡資料 → data。s 是 meet.html 的 mineStanza()（{ n, role, label, said, lines, translation, rhymePattern, rhymingLines }），
   * opener 是對面唱的那首老歌（state.opener：{ role, lines }），沒有就不畫「回誰的歌」那一行
   */
  function fromStanza(s, opener) {
    const o = opener && Array.isArray(opener.lines) && opener.lines[0] ? opener : null;
    return {
      role: s.role, n: s.n, label: s.label, said: s.said || '',
      lines: (s.lines || []).slice(0, 4).map(function (l) { return { han: l.han, tailo: l.tailo }; }),
      rhymingLines: Array.isArray(s.rhymingLines) ? s.rhymingLines.slice() : [],
      rhymePattern: s.rhymePattern || '',
      translation: s.translation || '',
      prev: o ? { role: o.role, firstLine: String(o.lines[0].han || '') } : null
    };
  }

  // ---------- 排版（純函式） ----------
  function cutPoly(x, y, w, h, cut, k) {
    const p = cut.map(function (c) { return [c[0] * k, c[1] * k]; });
    return [
      [x + p[0][0], y], [x + w - p[1][0], y], [x + w, y + p[2][1]], [x + w, y + h - p[3][1]],
      [x + w - p[4][0], y + h], [x + p[5][0], y + h], [x, y + h - p[6][1]], [x, y + p[7][1]]
    ];
  }

  function build(d, measure, o, top) {
    const items = [];
    const F = function (family, weight, size) { return { family: family, weight: weight, size: size }; };
    const widthOf = function (font, spacing) {
      return function (str) {
        if (!spacing) return measure(str, font);
        const cs = Array.from(str);
        return cs.reduce(function (s, c) { return s + measure(c, font); }, 0) + spacing * Math.max(0, cs.length - 1);
      };
    };
    /** 一行字：x 是左邊（align 是 center／right 時是中心／右邊），top 與 lh 是這一行的框，字放在框的正中間 */
    const put = function (str, font, x, top0, lh, fill, extra) {
      const e = extra || {};
      const w = widthOf(font, e.spacing || 0)(str);
      const left = e.align === 'center' ? x - w / 2 : e.align === 'right' ? x - w : x;
      const it = {
        t: 'text', text: str, font: font, fill: fill, x: left, y: top0 + lh / 2 + RISE[font.family] * font.size, w: w,
        spacing: e.spacing || 0, zone: e.zone || 'page', box: { x: left, y: top0, w: w, h: lh }
      };
      if (e.rot) it.rot = e.rot;
      if (e.kind) it.kind = e.kind;
      items.push(it);
      return it;
    };

    const cardX = M;
    const cardW = W - 2 * M;
    const ix = cardX + PAD.x;                 // 字卡內容的左邊
    const iw = cardW - 2 * PAD.x;             // 字卡內容的寬度
    const paper = d.role === '妹' ? C.peach : C.green;
    let y = top;

    // ── 標題：一張微歪的米白紙條 ──
    {
      const font = F('display', 900, 58);
      const spacing = 0.1 * font.size;
      const tw = widthOf(font, spacing)(TITLE);
      const lh = Math.round(font.size * 1.3);
      const box = { x: M + 4, y: y, w: 44 + tw + 36, h: 22 + lh + 26 };
      const rot = { deg: -3, cx: box.x + box.w / 2, cy: box.y + box.h / 2 };
      items.push({ t: 'poly', pts: cutPoly(box.x, box.y, box.w, box.h, CUT_TITLE, 1.9), fill: C.paper, rot: rot, kind: 'title-paper' });
      put(TITLE, font, box.x + 44, box.y + 22, lh, C.ink2, { spacing: spacing, rot: rot, kind: 'title' });
      // 右上角的茶芽（細線稿，茶褐底上用茶菁綠）
      items.push({ t: 'path', d: SPROUT, x: W - M - 124, y: y - 10, scale: 1.7, vw: 64, vh: 80, stroke: C.green, lw: 4, rot: { deg: 13, cx: W - M - 70, cy: y + 58 }, kind: 'sprout' });
      y += box.h + 30;
    }

    // ── 回誰的歌（安靜的一行） ──
    if (d.prev) {
      const font = F('sans', 500, SMALL.prev);
      const spacing = 0.06 * font.size;
      const head = '回' + NAME[d.prev.role] + '的歌：';
      const w = widthOf(font, spacing);
      const maxW = cardW - 16;
      const tail = '……';
      const all = head + d.prev.firstLine + tail;
      const str = w(all) <= maxW ? all : head + clip(d.prev.firstLine, maxW - w(head) - spacing, w, tail);
      put(str, font, cardX + 8, y, 50, C.ochreLight, { spacing: spacing, kind: 'prev' });
      y += 50 + 22;
    }

    // ── 字卡 ──
    const cardY = y;
    const cardItem = { t: 'poly', pts: [], fill: paper, kind: 'card' };
    items.push(cardItem);
    y += PAD.top;

    // 圖釘、角色、藥丸
    {
      const pin = 76;
      const cx = ix + pin / 2;
      const cy = y + pin / 2;
      items.push({ t: 'pin', cx: cx, cy: cy, r: pin / 2, fill: C.ochre, kind: 'pin' });
      if (d.n) {
        const nf = F('display', 900, 38);
        put(d.n, nf, cx, y, pin, C.ink, { align: 'center', zone: 'card', kind: 'pin-n' });
      }
      const nameFont = F('display', 900, 46);
      const nameSp = 0.1 * nameFont.size;
      let x = ix + pin + 22;
      const name = put(NAME[d.role], nameFont, x, y, pin, C.ink, { spacing: nameSp, zone: 'card', kind: 'name' });
      x += name.w + 24;
      let rowH = pin;
      if (d.label) {
        const lf = F('sans', 700, SMALL.label);
        const lsp = 0.08 * lf.size;
        const lw = widthOf(lf, lsp);
        const padX = 28;
        const ph = 58;
        let px = x;
        let py = y + (pin - ph) / 2;
        if (px + lw(d.label) + 2 * padX > ix + iw) {   // 一行放不下：藥丸換到下一行
          px = ix;
          py = y + pin + 12;
          rowH = pin + 12 + ph;
        }
        const str = clip(d.label, ix + iw - px - 2 * padX, lw);
        const pw = lw(str) + 2 * padX;
        items.push({ t: 'pill', x: px, y: py, w: pw, h: ph, fill: C.paper, kind: 'pill' });
        put(str, lf, px + padX, py, ph, C.ink2, { spacing: lsp, zone: 'card', kind: 'label' });
      }
      y += rowH + 26;
    }

    // 你的回答：螢光筆（阿兄的綠紙上用蜜桃粉，姑娘的粉紙上用米白）
    let saidSize = 0;
    if (d.said) {
      const maxW = iw - 2 * SAID.padX;
      let best = null;
      for (const size of SAID.sizes) {   // 從大到小試：行數最少的裡面挑字最大的
        const font = F('song', 700, size);
        const rows = wrapSaid(d.said, maxW, widthOf(font, 0));
        if (!best || rows.length < best.rows.length) best = { font: font, rows: rows };
      }
      const font = best.font;
      saidSize = font.size;
      const lh = Math.round(font.size * SAID.lh);
      const w = widthOf(font, 0);
      const boxW = Math.min(iw, Math.max.apply(null, best.rows.map(w)) + 2 * SAID.padX);
      items.push({ t: 'rect', x: ix, y: y, w: boxW, h: best.rows.length * lh + 2 * SAID.padY, fill: d.role === '哥' ? C.peach : C.paper, kind: 'said-box' });
      best.rows.forEach(function (row, k) {
        put(row, font, ix + SAID.padX, y + SAID.padY + k * lh, lh, C.ink, { zone: 'card', kind: 'said' });
      });
      y += best.rows.length * lh + 2 * SAID.padY + 30;
    }

    // 四句：格子照最長的那一句算，每一句的字上下對齊
    const n = Math.max.apply(null, d.lines.map(function (l) { return l.chars.length; }));
    const cw = Math.min(CELL.max, (iw - (n - 1) * CELL.gap) / n);
    const pitch = cw + CELL.gap;
    const hanSize = Math.floor(Math.min(CELL.hanMax, cw * CELL.hanRatio));
    const hanFont = F('song', 900, hanSize);
    const hanLh = Math.round(hanSize * 1.25);

    // 台羅的字級：音節在格子裡置中、可以往兩邊超出去，只要不碰到同一排的音節（中間至少留 TAILO.air 個 em），
    // 最左、最右的音節最多超出字的那一欄 TAILO.over px（離紙的邊還很遠）。一張卡只用一種排法，每個音節都在自己那個字的正下面：
    //   'cells'：音節排成一排（step 1：比相鄰的兩個），TAILO.max 到 TAILO.min 挑放得下的最大字級；
    //   'stagger'：一排放不下時上下兩排交錯——第 1、3、5…個音節在上排、第 2、4、6…個在下排（上排那一格空著），
    //              同一排的音節隔一格（step 2：比隔一個的兩個），一樣從大到小挑字級；
    //   'whole'：連兩排都放不下（例如一句十個字、每個音節都很長）才整張改成「整行台羅寫在那一句下面」
    const aligned = d.lines.filter(function (l) { return l.aligned; });
    const fits = function (size, step) {
      const font = F('latin', 400, size);
      const air = TAILO.air * size;
      return aligned.every(function (l) {
        const ws = l.syl.map(function (s) { return measure(s, font); });
        for (let k = 0; k < ws.length; k++) {
          if (k >= step && (ws[k] + ws[k - step]) / 2 + air > step * pitch) return false;
          const over = (ws[k] - cw) / 2;   // 超出自己那一格多少
          if (k === 0 && over > TAILO.over) return false;
          if (ix + k * pitch + cw + over > ix + iw + TAILO.over) return false;
        }
        return true;
      });
    };
    let tailoSize = 0;
    let mode = 'whole';
    if (aligned.length) {
      [['cells', 1], ['stagger', 2]].some(function (m) {
        for (let s = TAILO.max; s >= TAILO.min; s -= 1) {
          if (fits(s, m[1])) { tailoSize = s; mode = m[0]; return true; }
        }
        return false;
      });
    }
    if (mode === 'whole') {
      // 整行台羅：挑每一句都排得進一行的最大字級；最小的字級還是排不進一行就在空白換行
      tailoSize = TAILO.whole - 2;
      for (let s = TAILO.whole; s >= TAILO.min; s -= 1) {
        const font = F('latin', 400, s);
        if (d.lines.every(function (l) { return measure(l.tailo, font) <= iw - 8; })) { tailoSize = s; break; }
      }
    }
    const tailoFont = F('latin', 400, tailoSize);
    const tailoLh = Math.round(tailoSize * (mode === 'whole' ? 1.5 : 1.35));
    const rowGap = mode === 'cells' ? 18 : 22;
    const rows = [];

    y += 2;
    d.lines.forEach(function (l, li) {
      const rowTop = y;
      const rhymes = d.rhyme.indexOf(li + 1) >= 0;
      const cells = [];
      l.chars.forEach(function (c, k) {
        const x0 = ix + k * pitch;
        if (rhymes && k === l.chars.length - 1) {
          const bw = Math.min(cw, hanSize * 1.2);
          const outlined = d.pairs && li >= 2;
          items.push({
            t: 'rect', x: x0 + (cw - bw) / 2, y: y, w: bw, h: hanLh,
            fill: outlined ? null : C.paper, stroke: outlined ? C.ink : null, lw: outlined ? 5 : 0, kind: outlined ? 'rhyme-b' : 'rhyme', line: li + 1
          });
        }
        const it = put(c, hanFont, x0 + cw / 2, y, hanLh, C.ink, { align: 'center', zone: 'card', kind: 'han' });
        it.line = li + 1;
        cells.push({ x: x0, w: cw, ch: c });
      });
      y += hanLh;
      const wholeLine = mode === 'whole' || !l.aligned;
      if (!wholeLine) {
        // 'stagger'：第 2、4、6…個音節（k 是單數）放下排，上排那一格空著（不畫線：看起來像上排音節之間的分隔線）
        const two = mode === 'stagger' && l.syl.length > 1;
        l.syl.forEach(function (s, k) {
          const cx = ix + k * pitch + cw / 2;
          const low = two && k % 2 === 1;
          const it = put(s, tailoFont, cx, low ? y + tailoLh : y, tailoLh, C.ink, { align: 'center', zone: 'card', kind: 'tailo' });
          it.line = li + 1;
          if (two) it.tier = low ? 1 : 0;
        });
        y += two ? 2 * tailoLh : tailoLh;
      } else if (l.tailo) {
        // 整行台羅：字級和這張卡其他句子一樣（都對得上、只有這一句對不上時），放不下就在空白換行
        const font = mode === 'whole' ? tailoFont : F('latin', 400, Math.max(tailoSize, 30));
        const lh = Math.round(font.size * 1.5);
        wrap(l.tailo, iw - 8, function (s) { return measure(s, font); }).forEach(function (row) {
          const it = put(row, font, ix + 4, y, lh, C.ink, { zone: 'card', kind: 'tailo-line' });
          it.line = li + 1;
          y += lh;
        });
      }
      rows.push({ line: li + 1, y: rowTop, h: y - rowTop, chars: l.chars.length, whole: wholeLine, cells: cells });
      if (li < d.lines.length - 1) y += rowGap;
    });

    // 虛線與白話
    let transSize = 0;
    if (d.translation) {
      y += 30;
      items.push({ t: 'line', x1: ix, y1: y + 2, x2: ix + iw, y2: y + 2, stroke: d.role === '哥' ? C.greenDeep : C.rose, lw: 4, dash: [14, 11], kind: 'rule' });
      y += 4 + 20;
      let best = null;
      for (const size of TRANS.sizes) {   // 從大到小試：行數最少的裡面挑字最大的
        const f = F('sans', 400, size);
        const got = wrapBalanced(d.translation, iw, function (s) { return measure(s, f); });
        if (!best || got.length < best.rows.length) best = { font: f, rows: got };
      }
      const font = best.font;
      transSize = font.size;
      const lh = Math.round(font.size * TRANS.lh);
      best.rows.forEach(function (row) {
        put(row, font, ix, y, lh, C.ink, { zone: 'card', kind: 'translation' });
        y += lh;
      });
    }
    y += PAD.bottom;
    const card = { x: cardX, y: cardY, w: cardW, h: y - cardY };
    cardItem.pts = cutPoly(card.x, card.y, card.w, card.h, CUT[d.role], K);

    // ── 頁尾：展覽的名字，兩邊各一條短線 ──
    const footer = o.footer == null ? FOOTER : String(o.footer).trim();
    if (footer) {
      y += 40;
      const font = F('sans', 500, SMALL.footer);
      const spacing = 0.22 * font.size;
      const str = clip(footer, W - 2 * M - 220, widthOf(font, spacing));
      const it = put(str, font, W / 2, y, 48, C.ochreLight, { align: 'center', spacing: spacing, kind: 'footer' });
      const ly = y + 24;
      items.push({ t: 'line', x1: it.x - 26 - 64, y1: ly, x2: it.x - 26, y2: ly, stroke: C.ochreLight, lw: 2.5, dash: null, kind: 'footer-rule' });
      items.push({ t: 'line', x1: it.x + it.w + 26, y1: ly, x2: it.x + it.w + 26 + 64, y2: ly, stroke: C.ochreLight, lw: 2.5, dash: null, kind: 'footer-rule' });
      y += 48;
    }
    y += BOTTOM;

    return {
      width: W, height: Math.ceil(y), background: C.ground, role: d.role,
      card: card, inner: { x: ix, w: iw },
      mode: mode,                                   // 'cells'：台羅在每個字下面排成一排；'stagger'：每個字下面、上下兩排交錯；'whole'：整行台羅寫在那一句下面
      n: n, cell: { w: cw, gap: CELL.gap, pitch: pitch },
      sizes: { han: hanSize, tailo: tailoSize, said: saidSize, translation: transSize },
      rows: rows, items: items
    };
  }

  /**
   * 排版。opts：{ measure(text, { family, weight, size }) → px（預設用內建的估算）, footer（頁尾的字；'' 是不畫） }
   * 回傳 { width, height, background, card, inner, mode, n, cell, sizes, rows, items }；items 是照順序畫的圖形與文字：
   *   poly（多邊形）、rect、pill、pin（圖釘）、line（實線或虛線）、path（SVG 路徑的線稿）、text（x 是左邊、y 是基線；box 是這一行的框）
   */
  function layout(data, opts) {
    const o = opts || {};
    const measure = typeof o.measure === 'function' ? o.measure : estimate;
    const d = normalise(data);
    const first = build(d, measure, o, TOP);
    if (first.height >= MIN_H) return first;
    // 內容少、不到 4:5：上下各多留一半
    const again = build(d, measure, o, TOP + Math.floor((MIN_H - first.height) / 2));
    again.height = MIN_H;
    return again;
  }

  // ---------- 畫（瀏覽器） ----------
  function fontCss(font) {
    return font.weight + ' ' + font.size + 'px ' + FAMILY[font.family];
  }

  /** 這張圖用到哪些字型、各要畫哪些字（給 document.fonts.load：Google Fonts 的中文字型是照字切成很多小檔的） */
  function fontNeeds(L) {
    const by = new Map();
    for (const it of L.items) {
      if (it.t !== 'text') continue;
      const key = it.font.family + '|' + it.font.weight;
      by.set(key, (by.get(key) || '') + it.text);
    }
    return Array.from(by, function (e) {
      const k = e[0].split('|');
      return { css: k[1] + ' 40px ' + FAMILY[k[0]], text: Array.from(new Set(Array.from(e[1]))).join('') };
    });
  }

  /**
   * 等字型，最多等 timeout 毫秒；載不到（離線、字型的 CDN 被擋、逾時）不算錯，用備用字型畫。
   * 回傳 { ready（要用的字型是不是都載到了；逾時或有一個載入失敗就是 false）,
   *        missing（四句的大字裡網頁字型沒有的字，例如 𬦰、𪜶：會掉到系統的備用字型） }
   */
  function loadFonts(doc, needs, timeout, L) {
    const fonts = doc && doc.fonts;
    if (!fonts || typeof fonts.load !== 'function') return Promise.resolve({ ready: false, missing: [] });
    const FAILED = {};   // 這一次載入失敗的記號
    const load = function (css, text) {
      try { return Promise.resolve(fonts.load(css, text)).catch(function () { return FAILED; }); } catch (e) { return Promise.resolve(FAILED); }
    };
    // 一個字一個字問：fonts.load 回空陣列，表示沒有一個字型檔的範圍（unicode-range）包含這個字
    const han = L ? L.items.filter(function (it) { return it.kind === 'han'; }) : [];
    const chars = Array.from(new Set(han.map(function (it) { return it.text; })));
    const css = han.length ? fontCss({ family: han[0].font.family, weight: han[0].font.weight, size: 40 }) : '';
    const all = Promise.all([
      Promise.all(needs.map(function (f) { return load(f.css, f.text); })),
      Promise.all(chars.map(function (c) { return load(css, c); }))
    ]).then(function (got) {
      if (got[0].indexOf(FAILED) >= 0) return { ready: false, missing: [] };
      const covered = got[1].map(function (faces) { return !(faces && typeof faces.length === 'number' && faces.length === 0); });
      // 一個字都沒有（頁面沒有載這個字型）：整張都是備用字型，沒有粗細不一的問題
      const some = covered.some(Boolean);
      return { ready: true, missing: some ? chars.filter(function (c, i) { return !covered[i]; }) : [] };
    });
    return Promise.race([all, new Promise(function (res) { setTimeout(function () { res({ ready: false, missing: [] }); }, timeout); })]);
  }

  /**
   * 一個字畫出來有多重：{ w：粗筆畫有多粗（em）, cover：墨色佔一個字框（1em × 1em）的幾成, edge：輪廓多長（em） }。量不出來是 null。
   * w 的量法：每個墨色的點離字的邊緣多遠（距離轉換），取偏深的那一群（第 80 百分位）的兩倍。
   * 不用平均：特粗的宋體橫畫很細、直畫很粗，平均起來和整個字都細的明體差不多，分不出來
   */
  function strokeWeight(doc, ch, font) {
    const size = 128;
    const side = size * 2;
    const cv = doc.createElement('canvas');
    cv.width = side; cv.height = side;
    const g = cv.getContext('2d', { willReadFrequently: true });
    if (!g || typeof g.getImageData !== 'function') return null;
    g.font = fontCss({ family: font.family, weight: font.weight, size: size });
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#000';
    g.fillText(ch, side / 2, side / 2 + size * 0.38);
    const px = g.getImageData(0, 0, side, side).data;
    // 兩趟掃過去的距離轉換（上下左右各算 1）
    const far = side * 2;
    const dist = new Uint16Array(side * side);
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const i = y * side + x;
        if (px[i * 4 + 3] < 128) { dist[i] = 0; continue; }
        const up = y ? dist[i - side] : 0;
        const left = x ? dist[i - 1] : 0;
        dist[i] = Math.min(far, Math.min(up, left) + 1);
      }
    }
    const deep = [];
    let edge = 0;
    for (let y = side - 1; y >= 0; y--) {
      for (let x = side - 1; x >= 0; x--) {
        const i = y * side + x;
        if (!dist[i]) continue;
        const down = y < side - 1 ? dist[i + side] : 0;
        const right = x < side - 1 ? dist[i + 1] : 0;
        dist[i] = Math.min(dist[i], Math.min(down, right) + 1);
        deep.push(dist[i]);
        // 輪廓：這一點的上下左右有幾邊不是墨色
        if (!down) edge++;
        if (!right) edge++;
        if (!(y && px[(i - side) * 4 + 3] >= 128)) edge++;
        if (!(x && px[(i - 1) * 4 + 3] >= 128)) edge++;
      }
    }
    if (deep.length < 20 || !edge) return null;
    deep.sort(function (a, b) { return a - b; });
    return { w: (2 * deep[Math.floor(deep.length * 0.8)] - 1) / size, cover: deep.length / (size * size), edge: edge / size };
  }

  /**
   * 網頁字型沒有的字（missing）會用系統的備用字型畫，常常細很多（Windows 的細明體），夾在特粗的宋體中間很顯眼。
   * 量一下：備用字型畫出來比這張卡其他字細多少，就在那個字上多描一圈同色的邊補回來（it.bold，px）；
   * 備用字型本來就夠粗（例如手機上的黑體）就不補。只處理四句的大字。
   */
  function thicken(doc, L, missing) {
    if (!missing || !missing.length) return;
    try {
      const han = L.items.filter(function (it) { return it.kind === 'han'; });
      const lost = new Set(missing);
      const ref = Array.from(new Set(han.filter(function (it) { return !lost.has(it.text); }).map(function (it) { return it.text; })))
        .slice(0, 14).map(function (c) { return strokeWeight(doc, c, han[0].font); }).filter(Boolean)
        .map(function (m) { return m.w; }).sort(function (a, b) { return a - b; });
      if (ref.length < 3) return;
      const target = ref[Math.floor(ref.length / 2)];   // 這張卡其他字的粗細（中位數）
      const cache = new Map();
      for (const it of han) {
        if (!lost.has(it.text)) continue;
        if (!cache.has(it.text)) cache.set(it.text, strokeWeight(doc, it.text, it.font));
        const m = cache.get(it.text);
        if (!m) continue;
        // 描邊 lw 會讓墨色多出大約「輪廓長 × lw ÷ 2」
        const add = Math.min(FAUX.max, target - m.w, 2 * (FAUX.cover - m.cover) / m.edge);
        if (add >= FAUX.min) it.bold = Math.round(add * it.font.size * 10) / 10;
      }
    } catch (e) { /* 量不出來就照原樣畫 */ }
  }

  function withRot(ctx, rot, fn) {
    if (!rot) { fn(); return; }
    ctx.save();
    ctx.translate(rot.cx, rot.cy);
    ctx.rotate(rot.deg * Math.PI / 180);
    ctx.translate(-rot.cx, -rot.cy);
    fn();
    ctx.restore();
  }

  function drawItem(ctx, it) {
    withRot(ctx, it.rot, function () {
      if (it.t === 'poly') {
        ctx.beginPath();
        it.pts.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
        ctx.closePath();
        ctx.fillStyle = it.fill;
        ctx.fill();
      } else if (it.t === 'rect') {
        if (it.fill) { ctx.fillStyle = it.fill; ctx.fillRect(it.x, it.y, it.w, it.h); }
        if (it.stroke) {   // 線框畫在裡面（同頁面的 outline-offset: -2px）
          ctx.strokeStyle = it.stroke; ctx.lineWidth = it.lw; ctx.setLineDash([]);
          ctx.strokeRect(it.x + it.lw / 2, it.y + it.lw / 2, it.w - it.lw, it.h - it.lw);
        }
      } else if (it.t === 'pill') {
        const r = it.h / 2;
        ctx.beginPath();
        ctx.moveTo(it.x + r, it.y);
        ctx.lineTo(it.x + it.w - r, it.y);
        ctx.arc(it.x + it.w - r, it.y + r, r, -Math.PI / 2, Math.PI / 2);
        ctx.lineTo(it.x + r, it.y + it.h);
        ctx.arc(it.x + r, it.y + r, r, Math.PI / 2, Math.PI * 1.5);
        ctx.closePath();
        ctx.fillStyle = it.fill;
        ctx.fill();
      } else if (it.t === 'pin') {
        // 赭金的圓，左下角是尖的（同頁面的 border-radius: 50% 50% 50% 8%）
        const r = it.r;
        const q = r * 0.16;
        ctx.fillStyle = it.fill;
        ctx.beginPath();
        ctx.arc(it.cx, it.cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(it.cx - r, it.cy);
        ctx.lineTo(it.cx - r, it.cy + r - q);
        ctx.quadraticCurveTo(it.cx - r, it.cy + r, it.cx - r + q, it.cy + r);
        ctx.lineTo(it.cx, it.cy + r);
        ctx.lineTo(it.cx, it.cy);
        ctx.closePath();
        ctx.fill();
      } else if (it.t === 'line') {
        ctx.beginPath();
        ctx.moveTo(it.x1, it.y1);
        ctx.lineTo(it.x2, it.y2);
        ctx.strokeStyle = it.stroke; ctx.lineWidth = it.lw; ctx.lineCap = 'butt';
        ctx.setLineDash(it.dash || []);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (it.t === 'path') {
        if (typeof Path2D !== 'function') return;   // 很舊的瀏覽器：少一個點綴而已
        ctx.save();
        ctx.translate(it.x, it.y);
        ctx.scale(it.scale, it.scale);
        ctx.strokeStyle = it.stroke; ctx.lineWidth = it.lw / it.scale; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.setLineDash([]);
        ctx.stroke(new Path2D(it.d));
        ctx.restore();
      } else if (it.t === 'text') {
        ctx.font = fontCss(it.font);
        ctx.fillStyle = it.fill;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        if (!it.spacing) {
          ctx.fillText(it.text, it.x, it.y);
          if (it.bold) {   // 備用字型的字補粗：同色描邊（見 thicken）
            ctx.strokeStyle = it.fill; ctx.lineWidth = it.bold; ctx.lineJoin = 'round'; ctx.setLineDash([]);
            ctx.strokeText(it.text, it.x, it.y);
          }
          return;
        }
        // 有字距的字一個一個畫（canvas 的 letterSpacing 不是每個瀏覽器都有）
        let x = it.x;
        for (const c of Array.from(it.text)) {
          ctx.fillText(c, x, it.y);
          x += ctx.measureText(c).width + it.spacing;
        }
      }
    });
  }

  // 紙紋：一小塊固定的雜點（亂數的種子是固定的，每次畫出來一樣），鋪滿整張、疊色。
  // 只有 4% 的點有顏色、深淺只有一種：每個點都不一樣的雜訊會讓 PNG 從 0.3MB 變成 1.8MB，稀疏的雜點約 0.7MB
  function grainTile(doc) {
    const size = 160;
    const tile = doc.createElement('canvas');
    tile.width = size; tile.height = size;
    const g = tile.getContext('2d');
    if (!g || typeof g.createImageData !== 'function') return null;
    const img = g.createImageData(size, size);
    let seed = 0x7ea5;
    const rnd = function () {   // mulberry32
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < size * size; i++) {
      img.data[i * 4] = 59; img.data[i * 4 + 1] = 50; img.data[i * 4 + 2] = 32;
      img.data[i * 4 + 3] = rnd() < 0.96 ? 0 : 150;
    }
    g.putImageData(img, 0, 0);
    return tile;
  }

  function paint(ctx, L, doc, grain) {
    ctx.fillStyle = L.background;
    ctx.fillRect(0, 0, L.width, L.height);
    // 海報的十字摺痕：一條暗線、旁邊一條亮線（只在茶褐色的底上，字卡蓋在上面）
    const fold = function (x, y, w, h, color) { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
    fold(L.width / 2 - 1, 0, 2, L.height, 'rgba(59, 50, 32, 0.16)');
    fold(L.width / 2 + 1, 0, 2, L.height, 'rgba(244, 241, 234, 0.05)');
    fold(0, L.height / 2 - 1, L.width, 2, 'rgba(59, 50, 32, 0.13)');
    fold(0, L.height / 2 + 1, L.width, 2, 'rgba(244, 241, 234, 0.05)');
    for (const it of L.items) drawItem(ctx, it);
    if (grain) try {
      const tile = grainTile(doc);
      const pattern = tile ? ctx.createPattern(tile, 'repeat') : null;
      if (pattern) {
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = 0.26;
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, L.width, L.height);
        ctx.restore();
      }
    } catch (e) { /* 紙紋畫不出來不影響字卡 */ }
  }

  /**
   * 畫成 canvas。opts：{ fontTimeout（等字型最多幾毫秒，預設 3000）, footer, grain（false：不鋪紙紋，檔案小一半）, document（預設用頁面的） }
   * 回傳的 canvas 寬 1080px、沒有掛到頁面上；不看 devicePixelRatio，每支手機畫出來一樣大
   */
  function render(data, opts) {
    const o = opts || {};
    const doc = 'document' in o ? o.document : root.document;
    return Promise.resolve().then(function () {
      if (!doc || typeof doc.createElement !== 'function') throw new Error('meetCard.render 要在瀏覽器裡執行');
      const canvas = doc.createElement('canvas');
      const ctx = canvas.getContext && canvas.getContext('2d');
      if (!ctx) throw new Error('meetCard.render：這個瀏覽器沒有 canvas');
      const rough = layout(data, { footer: o.footer });   // 先用估的排一次，知道會畫到哪些字
      const timeout = Number.isFinite(o.fontTimeout) ? o.fontTimeout : 3000;
      return loadFonts(doc, fontNeeds(rough), timeout, rough).then(function (fontState) {
        const cache = new Map();
        const measure = function (text, font) {
          const key = font.family + '|' + font.weight + '|' + font.size + '|' + text;
          let w = cache.get(key);
          if (w == null) {
            ctx.font = fontCss(font);
            w = ctx.measureText(text).width;
            cache.set(key, w);
          }
          return w;
        };
        const L = layout(data, { measure: measure, footer: o.footer });
        canvas.width = L.width;
        canvas.height = L.height;
        thicken(doc, L, fontState.missing);
        paint(canvas.getContext('2d'), L, doc, o.grain !== false);
        // 實際排出來的結果、字型有沒有載到（false：逾時或失敗，用備用字型畫的）、哪些大字是備用字型畫的
        canvas.meetCard = { layout: L, fontsReady: fontState.ready, missing: fontState.missing };
        return canvas;
      });
    });
  }

  /**
   * 畫成 PNG，連同這張圖的狀況一起回來：{ blob, width, height, fontsReady }。opts 同 render。
   * fontsReady 是 false 表示字型沒有載到（等到逾時，或載入失敗）、這張是用備用字型畫的：可以先給觀眾看，但不要當成定稿留著（下次再畫一次）
   */
  function picture(data, opts) {
    return render(data, opts).then(function (canvas) {
      return new Promise(function (resolve, reject) {
        if (typeof canvas.toBlob !== 'function') { reject(new Error('meetCard.blob：這個瀏覽器不能把 canvas 存成圖')); return; }
        canvas.toBlob(function (b) {
          if (b) resolve({ blob: b, width: canvas.width, height: canvas.height, fontsReady: canvas.meetCard.fontsReady });
          else reject(new Error('meetCard.blob：圖沒有產生出來'));
        }, 'image/png');
      });
    });
  }

  /** 畫成 PNG，只要 Blob。opts 同 render */
  function blob(data, opts) {
    return picture(data, opts).then(function (p) { return p.blob; });
  }

  /** 下載用的檔名（只有固定的字，沒有觀眾打的字） */
  function filename(data) {
    const role = data && NAME[data.role] ? '-' + NAME[data.role] : '';
    return (TITLE + role).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '') + '.png';
  }

  /**
   * 把圖交給觀眾。回傳 Promise：
   *   'shared'      開了系統的分享選單，觀眾選了一個地方送出去（存到相簿、傳給朋友…）
   *   'cancelled'   分享選單開了，觀眾自己關掉；或上一次的分享選單還開著又按了一次（連點兩下）——這一下什麼都不做
   *   'downloaded'  不能分享檔案（或分享失敗），改用 <a download> 觸發下載——只知道「點下去了」，
   *                 LINE、Instagram 這類 App 內建的瀏覽器會默默不理它，所以畫面上要另外給一張可以長按儲存的 <img>
   *   'unsupported' 兩種都做不到
   * 一定要在觀眾按下按鈕的那一下直接呼叫（先把 blob 準備好）：navigator.share 只在使用者剛操作過的時候才准開，
   * 按了之後才開始畫圖、畫完再分享，Safari 會拒絕。env（{ navigator, document, URL, File, now }）只給測試換假的用。
   */
  // 分享選單剛開的 navigator → 什麼時候開的。只擋「剛開的這兩秒」：有些瀏覽器關掉選單之後 Promise 一直不結束，不能因此永遠不能再分享
  const SHARING = typeof WeakMap === 'function' ? new WeakMap() : null;
  const SHARE_GUARD = 2000;

  function share(fileBlob, name, env) {
    const e = env || {};
    const pick = function (key) { return key in e ? e[key] : root[key]; };   // env 裡有寫（就算是 null）就用 env 的
    const nav = pick('navigator');
    const doc = pick('document');
    const urlApi = pick('URL');
    const FileCtor = pick('File');
    const fname = String(name || TITLE + '.png');
    const fallback = function () { return download(fileBlob, fname, doc, urlApi) ? 'downloaded' : 'unsupported'; };
    if (!fileBlob) return Promise.resolve('unsupported');
    let file = null;
    let can = false;
    if (nav && typeof nav.share === 'function' && typeof nav.canShare === 'function' && typeof FileCtor === 'function') {
      try {
        file = new FileCtor([fileBlob], fname, { type: fileBlob.type || 'image/png' });
        can = nav.canShare({ files: [file] }) === true;
      } catch (err) { can = false; }
    }
    if (!can) return Promise.resolve().then(fallback);
    // 上一次的分享剛開（選單正要蓋上來）又被呼叫——連點兩下：瀏覽器會拒絕第二次，不能因此改成下載
    const clock = typeof e.now === 'function' ? e.now : Date.now;
    const started = clock();
    if (SHARING && SHARING.has(nav) && started - SHARING.get(nav) < SHARE_GUARD) return Promise.resolve('cancelled');
    if (SHARING) SHARING.set(nav, started);
    const done = function () { if (SHARING && SHARING.get(nav) === started) SHARING.delete(nav); };
    let asked;
    try { asked = Promise.resolve(nav.share({ files: [file] })); } catch (err) { asked = Promise.reject(err); }
    return asked.then(function () { done(); return 'shared'; }, function (err) {
      done();
      const reason = err && err.name;
      if (reason === 'AbortError') return 'cancelled';
      if (reason === 'InvalidStateError') return 'cancelled';   // 已經有一個分享選單開著：這一下什麼都不做
      return fallback();   // NotAllowedError（太晚才呼叫）、DataError…：退回下載
    });
  }

  function download(fileBlob, name, doc, urlApi) {
    if (!doc || typeof doc.createElement !== 'function' || !urlApi || typeof urlApi.createObjectURL !== 'function') return false;
    const a = doc.createElement('a');
    if (!a || !('download' in a)) return false;
    let url = '';
    try {
      url = urlApi.createObjectURL(fileBlob);
      a.href = url;
      a.download = name;
      a.rel = 'noopener';
      if (a.style) a.style.display = 'none';
      const host = doc.body || doc.documentElement;
      if (host && typeof host.appendChild === 'function') host.appendChild(a);
      a.click();
      if (typeof a.remove === 'function') a.remove();
    } catch (err) {
      if (url) urlApi.revokeObjectURL(url);
      return false;
    }
    // 下載開始之後才能收掉網址：留一分鐘
    const timer = setTimeout(function () { urlApi.revokeObjectURL(url); }, 60000);
    if (timer && typeof timer.unref === 'function') timer.unref();
    return true;
  }

  const api = {
    WIDTH: W,
    TITLE: TITLE,
    FOOTER: FOOTER,
    NAME: NAME,
    COLORS: C,
    FAMILY: FAMILY,
    TAILO: TAILO,
    layout: layout,
    render: render,
    picture: picture,
    blob: blob,
    filename: filename,
    share: share,
    fromStanza: fromStanza,
    // 排版用的小工具（測試會用到）
    estimate: estimate,
    syllables: syllables,
    hanChars: hanChars,
    units: units,
    wrap: wrap,
    wrapBalanced: wrapBalanced,
    wrapSaid: wrapSaid,
    fontCss: fontCss,
    clip: clip,
    // 演唱者字卡（js/sing-card.js，/sing）借用的畫法：同一套圖形（poly、rect、pill、pin、line、path、text）、尺寸、剪角、茶芽、
    // 等字型、備用字型補粗、整張的底與紙紋。只是多開一個出口，手機字卡的排法與畫法完全沒變
    parts: {
      W: W, M: M, TOP: TOP, BOTTOM: BOTTOM, MIN_H: MIN_H, PAD: PAD, K: K, CUT: CUT, CUT_TITLE: CUT_TITLE, SPROUT: SPROUT, RISE: RISE,
      cutPoly: cutPoly, fontNeeds: fontNeeds, loadFonts: loadFonts, thicken: thicken, paint: paint
    }
  };

  root.XB = root.XB || {};
  root.XB.meetCard = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
