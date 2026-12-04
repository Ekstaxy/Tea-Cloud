/*
 * XB.stageQr — 投影幕上給手機掃的 QR code（location.origin + '/meet'）：自己照 ISO/IEC 18004 寫的編碼器，不靠外面的套件、不連網。
 *
 * 只做位元組模式（UTF-8），版本 1–10（21×21 到 57×57），容錯 L / M / Q / H（預設 M，約可救回 15 %）：
 *   1. 字串轉 UTF-8 → 模式 0100 ＋ 字數（版本 1–9 用 8 位元、10 起 16 位元）＋ 資料 ＋ 結尾 0000 ＋ 補齊 0xEC / 0x11
 *   2. 照版本、容錯切成幾塊（短塊在前、長塊多一個資料字），每塊在 GF(256)（x⁸+x⁴+x³+x²+1）上算 Reed–Solomon 糾錯字
 *   3. 資料字、糾錯字各自一塊一塊交錯排；剩下的位元（版本 2–6 有 7 個）補 0
 *   4. 畫固定圖形：三個角的定位圖（含白邊）、第 6 列 / 欄的時序線、校正圖、深色模組（4V+9, 8）、版本 7 起的版本資訊
 *   5. 資料從右下兩欄一組往上、往下蛇行填進去（跳過第 6 欄）
 *   6. 8 種遮罩都試，照四條扣分規則（連續同色、2×2 同色、像定位圖的 1:1:3:1:1、深淺比例）算分，挑最低的；同分取編號小的
 *   7. 格式資訊：容錯 2 位元 ＋ 遮罩 3 位元，BCH(15,5)（生成多項式 0x537）後 XOR 0x5412，左上一份、右上＋左下一份
 *
 * 純計算（Node 也能跑，test/stage-qr.test.js）：
 *   encode(text, { ecc: 'M', mask })   → { size, modules: boolean[][]（true = 深色，modules[y][x]）, version, ecc, mask }
 *                                          mask 不給就自動挑；放不進版本 10 會丟 Error
 *   toSvgPath(qr, { quiet: 4 })          → { d, size }：一整條 SVG path（每一段連續的深色一個長方形），viewBox 是 0 0 size size
 *   utf8(text) / capacity(version, ecc) / penalty(modules) / linePenalty(row) / formatBits(ecc, mask) / versionBits(version) / alignmentPositions(version)
 *   rsEncode(data, n) / blockLayout(version, ecc)
 * 瀏覽器：svg(text, { ecc, quiet, paper, ink }) → 一段 <svg> 字串（給 innerHTML；底色紙色、模組墨色，任何大小都清楚）
 *
 * 投影幕上的那張卡（2026-12-05 使用者：「幫我在大概紅圈的位置再補上個 "/meet" 的 qrcode，然後要能縮放大小 葉子碰到一樣會彈走」）：
 *   只放右半邊時，貼在左下葉子那一塊（影片底下）的右下角：米白的紙上一個 QR code、底下一行小字。stage.html 照這裡排，
 *   把卡的長方形交給 js/stage-leaves.js 當障礙物（葉子碰到會彈開）。
 *   CARD                     → 預設大小（螢幕高的 17 %：使用者 2000×1250 的螢幕上大約就是紅圈）、工作人員調的範圍（50–200 %，5 % 一格）
 *   SIZE_KEY / SHOW_KEY      → 投影幕自己記大小、要不要顯示的那兩筆 localStorage（stage.html 讀寫，這支檔案不讀不寫）
 *   scaleOf(raw)             → 0.5–2、0.05 一格；沒有、壞掉 → 1（和 js/stage-video.js 的 qrOf 同一個範圍）
 *   showOf(raw)              → 要不要顯示：只有存了 '0' 才收起來，其他（沒存過、壞掉）都顯示
 *   cardBox({ W, H, vh, k }) → 卡在葉子那一塊（W×H，左上角是 0,0）裡的位置與大小：
 *                               { x, y, w, h, side（QR code 含四周白邊的邊長）, font（小字的字級，0 = 不放小字）, m（離邊多遠）}；
 *                               高 = vh × 0.17 × k，最高到葉子那一塊的高減上下的邊、最寬到寬減左右的邊；太小掃不到 → null
 *
 * 純 ES2020、無 import/export；瀏覽器以 <script> 載入（root.XB.stageQr），Node 以 require 載入。
 */
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;

  const MAX_VERSION = 10;
  // 容錯等級：格式資訊裡的 2 位元（L 01、M 00、Q 11、H 10），下面兩張表的欄位順序
  const ECC = { L: { bits: 1, i: 0 }, M: { bits: 0, i: 1 }, Q: { bits: 3, i: 2 }, H: { bits: 2, i: 3 } };
  // 每塊幾個糾錯字（版本 1–10 × L/M/Q/H，ISO/IEC 18004 表 9）
  const EC_PER_BLOCK = [
    null,
    [7, 10, 13, 17], [10, 16, 22, 28], [15, 26, 18, 22], [20, 18, 26, 16], [26, 24, 18, 22],
    [18, 16, 24, 28], [20, 18, 18, 26], [24, 22, 22, 26], [30, 22, 20, 24], [18, 26, 24, 28],
  ];
  // 分幾塊
  const NUM_BLOCKS = [
    null,
    [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 2, 2], [1, 2, 2, 4], [1, 2, 4, 4],
    [2, 4, 4, 4], [2, 4, 6, 5], [2, 4, 6, 6], [2, 5, 8, 8], [4, 5, 8, 8],
  ];

  // ---------- GF(256)：本原多項式 x⁸+x⁴+x³+x²+1（0x11D），生成元 α = 2 ----------
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function () {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x; LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();
  const gmul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

  const genCache = {};
  /** 生成多項式 ∏(x − αⁱ), i = 0..n−1；係數由高到低，最高次的 1 省略，長度 n */
  function generator(n) {
    if (genCache[n]) return genCache[n];
    let g = [1];
    for (let i = 0; i < n; i++) {
      const next = new Array(g.length + 1).fill(0);
      for (let j = 0; j < g.length; j++) {
        next[j] ^= g[j];
        next[j + 1] ^= gmul(g[j], EXP[i]);
      }
      g = next;
    }
    return (genCache[n] = g.slice(1));
  }

  /** 資料字 data 的 n 個 Reed–Solomon 糾錯字（data·xⁿ 除以生成多項式的餘數） */
  function rsEncode(data, n) {
    const g = generator(n);
    const rem = new Array(n).fill(0);
    for (const b of data) {
      const f = b ^ rem.shift();
      rem.push(0);
      if (f) for (let i = 0; i < n; i++) rem[i] ^= gmul(g[i], f);
    }
    return rem;
  }

  // ---------- 版本的大小與結構 ----------
  const sizeOf = (v) => 17 + 4 * v;

  /** 校正圖中心的座標（同一組用在列和欄；版本 1 沒有） */
  function alignmentPositions(v) {
    if (v === 1) return [];
    const n = Math.floor(v / 7) + 2;
    const step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
    const out = [6];
    for (let p = sizeOf(v) - 7; out.length < n; p -= step) out.splice(1, 0, p);
    return out;
  }

  /** 這個版本有幾個模組可以放資料（扣掉所有固定圖形、格式與版本資訊） */
  function rawModules(v) {
    let r = (16 * v + 128) * v + 64;
    if (v >= 2) {
      const n = Math.floor(v / 7) + 2;
      r -= (25 * n - 10) * n - 55;
      if (v >= 7) r -= 36;
    }
    return r;
  }

  /** 照版本、容錯切塊：{ total, ecPer, blocks: [資料字數, …]（短塊在前）, data（資料字總數） } */
  function blockLayout(v, ecc) {
    const e = ECC[ecc].i;
    const total = rawModules(v) >> 3;
    const nb = NUM_BLOCKS[v][e];
    const ecPer = EC_PER_BLOCK[v][e];
    const shortLen = Math.floor(total / nb);
    const numShort = nb - (total % nb);
    const blocks = [];
    for (let i = 0; i < nb; i++) blocks.push(shortLen - ecPer + (i < numShort ? 0 : 1));
    return { total, ecPer, blocks, data: blocks.reduce((a, b) => a + b, 0) };
  }

  const countBits = (v) => (v <= 9 ? 8 : 16);

  /** 位元組模式最多放幾個位元組 */
  function capacity(v, ecc) {
    const bits = blockLayout(v, ecc).data * 8 - 4 - countBits(v);
    return Math.floor(bits / 8);
  }

  /** 字串 → UTF-8 位元組（不靠 TextEncoder，Node / 舊瀏覽器都一樣） */
  function utf8(text) {
    const out = [];
    const s = String(text);
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
      }
      if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd; // 落單的代理字元
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }

  // ---------- 格式資訊、版本資訊（BCH） ----------
  /** 15 位元格式資訊：(容錯 2 位元 ＋ 遮罩 3 位元) 接 BCH(15,5) 的 10 位元，再 XOR 0x5412 */
  function formatBits(ecc, mask) {
    const data = (ECC[ecc].bits << 3) | mask;
    let r = data << 10;
    for (let i = 14; i >= 10; i--) if ((r >> i) & 1) r ^= 0x537 << (i - 10);
    return ((data << 10) | r) ^ 0x5412;
  }

  /** 18 位元版本資訊（版本 7 起）：版本 6 位元接 BCH(18,6) 的 12 位元（生成多項式 0x1F25） */
  function versionBits(v) {
    let r = v << 12;
    for (let i = 17; i >= 12; i--) if ((r >> i) & 1) r ^= 0x1f25 << (i - 12);
    return (v << 12) | r;
  }

  // ---------- 遮罩與扣分 ----------
  const MASKS = [
    (x, y) => (x + y) % 2 === 0,
    (x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];

  /** 一條線（列或欄）的規則 1（連續 5 個以上同色：3 ＋ 多出來的）與規則 3（1:1:3:1:1 兩邊接 4 個白） */
  function linePenalty(line) {
    let p = 0;
    const n = line.length;
    let run = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && line[i] === line[i - 1]) { run++; continue; }
      if (run >= 5) p += 3 + (run - 5);
      run = 1;
    }
    // 規則 3：深淺深深深淺深（1011101）前面或後面接 4 個淺色（超出邊界算淺色）
    const at = (i) => (i >= 0 && i < n ? line[i] : false);
    for (let i = -4; i < n; i++) {
      if (!(at(i) && !at(i + 1) && at(i + 2) && at(i + 3) && at(i + 4) && !at(i + 5) && at(i + 6))) continue;
      const before = !at(i - 1) && !at(i - 2) && !at(i - 3) && !at(i - 4);
      const after = !at(i + 7) && !at(i + 8) && !at(i + 9) && !at(i + 10);
      p += (before ? 40 : 0) + (after ? 40 : 0); // 兩邊都接 4 個白，算兩個圖形
    }
    return p;
  }

  /** 四條扣分規則加起來（越低越好掃） */
  function penalty(m) {
    const n = m.length;
    let p = 0;
    for (let y = 0; y < n; y++) p += linePenalty(m[y]);
    for (let x = 0; x < n; x++) p += linePenalty(m.map((row) => row[x]));
    // 規則 2：每個 2×2 同色 +3
    for (let y = 0; y < n - 1; y++) {
      for (let x = 0; x < n - 1; x++) {
        const c = m[y][x];
        if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3;
      }
    }
    // 規則 4：深色比例離 50 % 每 5 % 扣 10
    let dark = 0;
    for (const row of m) for (const c of row) if (c) dark++;
    const k = Math.ceil(Math.abs(dark * 20 - n * n * 10) / (n * n)) - 1;
    p += Math.max(0, k) * 10;
    return p;
  }

  // ---------- 畫圖 ----------
  /** 固定圖形畫好、資料區空著：{ m（深淺）, fixed（這格不能放資料） } */
  function baseMatrix(v) {
    const n = sizeOf(v);
    const m = Array.from({ length: n }, () => new Array(n).fill(false));
    const fixed = Array.from({ length: n }, () => new Array(n).fill(false));
    const set = (x, y, dark) => { m[y][x] = dark; fixed[y][x] = true; };

    // 時序線
    for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    // 定位圖（7×7）＋ 外面一圈白邊
    for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= n || y >= n) continue;
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          set(x, y, d !== 2 && d !== 4);
        }
      }
    }
    // 校正圖（5×5），跟定位圖重疊的三個角不放
    const pos = alignmentPositions(v);
    const last = pos.length - 1;
    for (let i = 0; i <= last; i++) {
      for (let j = 0; j <= last; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
    // 格式資訊的位置先佔起來（之後依遮罩寫入），深色模組
    for (let i = 0; i < 9; i++) { if (!fixed[8][i]) set(i, 8, false); if (!fixed[i][8]) set(8, i, false); }
    for (let i = 0; i < 8; i++) { set(n - 1 - i, 8, false); set(8, n - 1 - i, false); }
    set(8, n - 8, true);
    // 版本資訊：右上 6×3、左下 3×6
    if (v >= 7) {
      const bits = versionBits(v);
      for (let i = 0; i < 18; i++) {
        const dark = ((bits >> i) & 1) === 1;
        const a = n - 11 + (i % 3), b = Math.floor(i / 3);
        set(a, b, dark); set(b, a, dark);
      }
    }
    return { m, fixed };
  }

  /** 寫格式資訊（兩份） */
  function drawFormat(m, ecc, mask) {
    const n = m.length;
    const bits = formatBits(ecc, mask);
    const bit = (i) => ((bits >> i) & 1) === 1;
    // 左上那一份：位元 0–5 在第 8 欄 y = 0..5，6、7 在 y = 7、8，8 在 (7, 8)，9–14 在第 8 列 x = 5..0
    for (let i = 0; i <= 5; i++) m[i][8] = bit(i);
    m[7][8] = bit(6);
    m[8][8] = bit(7);
    m[8][7] = bit(8);
    for (let i = 9; i < 15; i++) m[8][14 - i] = bit(i);
    // 另一份：位元 0–7 在第 8 列 x = n−1..n−8，8–14 在第 8 欄 y = n−7..n−1
    for (let i = 0; i < 8; i++) m[8][n - 1 - i] = bit(i);
    for (let i = 8; i < 15; i++) m[n - 15 + i][8] = bit(i);
    m[n - 8][8] = true; // 深色模組
  }

  /** 資料位元照蛇行順序填進非固定的格子 */
  function placeData(m, fixed, bytes) {
    const n = m.length;
    let k = 0;
    const total = bytes.length * 8;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right + 1) & 2) === 0;
      for (let t = 0; t < n; t++) {
        const y = upward ? n - 1 - t : t;
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          if (fixed[y][x]) continue;
          if (k < total) m[y][x] = ((bytes[k >> 3] >> (7 - (k & 7))) & 1) === 1;
          k++; // 剩下的位元維持淺色（0）
        }
      }
    }
  }

  /** 資料字 → 加糾錯字、交錯後的整串字 */
  function codewords(bytes, v, ecc) {
    const lay = blockLayout(v, ecc);
    const bits = [];
    const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    push(0b0100, 4);
    push(bytes.length, countBits(v));
    for (const b of bytes) push(b, 8);
    const cap = lay.data * 8;
    push(0, Math.min(4, cap - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      data.push(b);
    }
    for (let pad = 0xec; data.length < lay.data; pad ^= 0xec ^ 0x11) data.push(pad);

    const blocks = [];
    let off = 0;
    for (const len of lay.blocks) {
      const d = data.slice(off, off + len);
      off += len;
      blocks.push({ d, e: rsEncode(d, lay.ecPer) });
    }
    const out = [];
    const maxLen = lay.blocks[lay.blocks.length - 1];
    for (let i = 0; i < maxLen; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
    for (let i = 0; i < lay.ecPer; i++) for (const b of blocks) out.push(b.e[i]);
    return out;
  }

  /** 編碼：選最小放得下的版本（1–10），遮罩不給就 8 種都試、挑扣分最低的 */
  function encode(text, opt) {
    const o = opt || {};
    const ecc = String(o.ecc || 'M').toUpperCase();
    if (!ECC[ecc]) throw new Error(`stage-qr：不認得的容錯等級 ${o.ecc}（要 L / M / Q / H）`);
    if (o.mask != null && !(Number.isInteger(o.mask) && o.mask >= 0 && o.mask <= 7)) throw new Error(`stage-qr：遮罩要是 0–7，拿到 ${o.mask}`);
    const bytes = utf8(text);
    let v = 1;
    while (v <= MAX_VERSION && capacity(v, ecc) < bytes.length) v++;
    if (v > MAX_VERSION) {
      throw new Error(`stage-qr：太長了，${bytes.length} 個位元組放不進版本 ${MAX_VERSION}（容錯 ${ecc} 最多 ${capacity(MAX_VERSION, ecc)}）`);
    }
    const cw = codewords(bytes, v, ecc);
    const { m: base, fixed } = baseMatrix(v);
    placeData(base, fixed, cw);

    const build = (mask) => {
      const f = MASKS[mask];
      const m = base.map((row, y) => row.map((c, x) => (fixed[y][x] ? c : c !== f(x, y))));
      drawFormat(m, ecc, mask);
      return m;
    };
    let best = null;
    const tries = o.mask != null ? [o.mask] : [0, 1, 2, 3, 4, 5, 6, 7];
    for (const mask of tries) {
      const m = build(mask);
      const p = tries.length > 1 ? penalty(m) : 0;
      if (!best || p < best.p) best = { m, mask, p };
    }
    return { size: sizeOf(v), modules: best.m, version: v, ecc, mask: best.mask };
  }

  /** SVG path：每一列裡每一段連續深色畫一個長方形；quiet 是四周留白（模組數，標準要 4） */
  function toSvgPath(qr, opt) {
    const q = opt && opt.quiet != null ? opt.quiet : 4;
    const parts = [];
    qr.modules.forEach((row, y) => {
      let x = 0;
      while (x < row.length) {
        if (!row[x]) { x++; continue; }
        let e = x;
        while (e < row.length && row[e]) e++;
        parts.push(`M${x + q} ${y + q}h${e - x}v1h${x - e}z`);
        x = e;
      }
    });
    return { d: parts.join(''), size: qr.size + 2 * q };
  }

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /** 整張 <svg>：紙色底、墨色模組；shape-rendering crispEdges 讓縮放時邊緣不糊 */
  function svg(text, opt) {
    const o = opt || {};
    const qr = encode(text, { ecc: o.ecc || 'M' });
    const { d, size } = toSvgPath(qr, { quiet: o.quiet != null ? o.quiet : 4 });
    const paper = o.paper || '#f4ecd8';
    const ink = o.ink || '#2b2118';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${esc(text)}">`
      + `<rect width="${size}" height="${size}" fill="${esc(paper)}"/><path d="${d}" fill="${esc(ink)}"/></svg>`;
  }

  // ---------- 投影幕上的那張卡（stage.html 的 #qrcard） ----------
  const CARD = {
    base: 0.17,                // 100 % 時卡的高 = 螢幕高的 17 %（2000×1250、黑 70 % 時約 212 px，和紅圈差不多大）
    sizeMin: 0.5, sizeMax: 2, sizeStep: 0.05,   // 工作人員調的大小（後台滑桿、投影幕上按 , .）
    margin: 0.014, marginMin: 8, // 離葉子那一塊的右邊、底邊多遠：螢幕高的 1.4 %，至少 8 px
    capK: 0.075,               // 小字的字級 = QR code 邊長 × 0.075（11 個字約佔 0.83 個邊長）
    capRow: 1.8,               // 小字那一行的高 = 1.8 個字（上面緊貼 QR code 的白邊，下面留一點紙）
    capMin: 10,                // 小字小於 10 px 就不放（看不清楚，整張都給 QR code 比較好掃）
    minSide: 56,               // QR code（含白邊 37 格）至少 56 px（一格約 1.5 px）；再小就不放
  };
  const SIZE_KEY = 'xb:stage:qr';
  const SHOW_KEY = 'xb:stage:qr-show';
  const clampN = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /** 工作人員調的大小（數字，或投影幕存起來的字串）→ 0.5–2、0.05 一格；沒有、壞掉 → 1 */
  function scaleOf(raw) {
    if (raw == null || raw === '' || typeof raw === 'boolean') return 1;
    const v = Number(raw);
    if (!isFinite(v)) return 1;
    const steps = Math.round(clampN(v, CARD.sizeMin, CARD.sizeMax) / CARD.sizeStep);
    return Math.round(steps * CARD.sizeStep * 100) / 100;
  }
  /** 要不要顯示（投影幕存起來的字串）：只有 '0' 是收起來 */
  function showOf(raw) {
    return raw !== '0' && raw !== 0 && raw !== false;
  }
  /** 整張卡的高 h → QR code 的邊長、小字的字級（字太小就不放，整張都給 QR code） */
  function cardShape(h) {
    const side = h / (1 + CARD.capK * CARD.capRow);
    const f = side * CARD.capK;
    return f >= CARD.capMin ? { side, font: f } : { side: h, font: 0 };
  }
  /**
   * 卡放在葉子那一塊（W×H）的哪裡：靠右下角、離邊 m；高 = vh × base × k，
   * 不超過 H − 2m（QR code 也不超過寬 W − 2m）。位置、大小都取整數 px（邊緣才不會糊）
   */
  function cardBox(o) {
    o = o || {};
    const W = Number(o.W), H = Number(o.H);
    if (!(W > 0) || !(H > 0)) return null;
    const vh = Number(o.vh) > 0 ? Number(o.vh) : H;
    const m = Math.max(CARD.marginMin, Math.round(vh * CARD.margin));
    const maxH = H - 2 * m, maxW = W - 2 * m;
    let s = cardShape(Math.min(vh * CARD.base * scaleOf(o.k), maxH));
    if (s.side > maxW) s = s.font && maxW * CARD.capK >= CARD.capMin ? { side: maxW, font: maxW * CARD.capK } : { side: maxW, font: 0 };   // 葉子那一塊太窄：照寬度
    const side = Math.floor(s.side);
    if (!(side >= CARD.minSide)) return null;
    const font = s.font ? Math.floor(s.font * 10) / 10 : 0;
    const h = font ? Math.floor(side + font * CARD.capRow) : side;
    return { x: Math.round(W - m - side), y: Math.round(H - m - h), w: side, h, side, font, m };
  }

  const api = {
    MAX_VERSION, EC_PER_BLOCK, NUM_BLOCKS,
    encode, toSvgPath, svg,
    CARD, SIZE_KEY, SHOW_KEY, scaleOf, showOf, cardBox,
    utf8, capacity, penalty, linePenalty, formatBits, versionBits, alignmentPositions, rsEncode, blockLayout, rawModules,
  };

  root.XB = root.XB || {};
  root.XB.stageQr = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
