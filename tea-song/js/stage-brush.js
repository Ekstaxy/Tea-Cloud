/*
 * XB.stageBrush — 投影幕左上角的毛筆字（stage.html 只放右半邊時）：右邊歌紙上放的是哪一首，左邊影片那一塊的左上角
 * 就把那一首一句一句寫出來。一句拆成 2・2・3（像樓梯：前兩個字在左上，接著兩個字往右下一格，最後三個字再往右下一格），
 * 一筆一筆寫出來（不是從透明淡入），整句寫完停一下、散掉，再寫下一句；四句寫完休息一下（歌紙還是同一首就再寫一次）。
 *
 * 字：霞鶩文楷（LXGW WenKai TC 700，Google Fonts）。2026-12-04 換掉原本 Hanzi Writer 畫的 AR PL UKai（字形不好看）。
 * 筆順：hanzi-writer-data 的中線（Make Me a Hanzi，Arphic Public License）只拿來當「刷子走的路」：每個字一個 SVG，
 *   文楷的字蓋著遮罩，照中線一筆一筆把遮罩刷開（中線先對到文楷這個字的墨跡範圍，刷子寬 MASK_W），刷完補滿邊邊角角。
 *   筆畫資料不放在專案裡：每個字第一次要寫的時候從 jsDelivr 拿（DATA_VERSION 鎖版本，瀏覽器快取一年），
 *   4 秒拿不到、沒有這個字（𪜶 之類的擴充字）就由左上往右下刷出來（遮罩，不是淡入）。
 *   拿不到網路、出任何錯都不擋投影幕：最差就是全部由左上往右下刷。
 *
 * 時間（BRUSH）：一個字 n 畫寫 charMs(n) 毫秒（筆畫之間 20 ms）；兩組之間停 200 ms；整句寫完停 1.4 秒，0.9 秒散掉，
 *   隔 0.3 秒寫下一句。一句大約 7 秒，一首約 28–30 秒（寫的時候右邊歌紙不換，寫完再換）。寫到一半歌紙換了別首（換壺、
 *   歌被撤下）或新的一首要倒茶了（wind）：這一句寫完不停、馬上散掉，換歌紙上的那首。減少動態：不寫、不散，每句直接用楷書字型放 6 秒。
 *
 * 跟著歌紙（plan；stage.html 每 0.5 秒、每次 render 問一次，照它 write 或讓歌紙換下一首）：
 *   歌紙上的那首還沒寫完 → 寫（被打斷的從斷掉的那一句接著寫）；寫完了 → 歌紙輪流的歌有兩首以上就讓歌紙換下一首（rotate），
 *   只有一首（或精靈正在寫）就休息 restMs 再寫一次。茶壺浮著、倒茶時不開始寫。每句開始前問 deps.keep(key)（歌紙換了就停）。
 *   換成全螢幕、分頁看不到時 stop()：馬上收掉，記住寫到哪一句（cut），回來 resumeDelay 後接著寫。
 *   影片那一塊變大變小（換黑色寬度、視窗大小、F 全螢幕、Windows 縮放；ResizeObserver）、工作人員調字的大小（setSize）：
 *   正在寫的那一句照新的大小重新排（整句等比例縮放、移到新的左上角：fitTransform），不收掉、不重寫。
 *
 * 字的大小：s = 0.7 × size（工作人員調的 0.5–1.5，預設 1）× clamp(min(0.5·W/寬幾個字, 0.62·H/高幾個字), 40, 128)，
 *   再限在整句放得進影片那一塊（右邊、底下也留一樣的邊）、最小 20 px。
 *
 * 純計算（Node 也能跑，test/stage-brush.test.js）：
 *   charsOf(han)                → 一句裡的漢字（標點、空白不算）
 *   groups(n)                   → [2, 2, 3] 之類（n 個字怎麼分組）
 *   layout(chars, W, H, size)   → { s, x0, y0, cells: [{ ch, g, i, x, y }] }：字的大小、每個字的位置（W×H 是影片那一塊）
 *   sizeOf(raw)                 → 字的大小（0.5–1.5，0.05 一格；沒有、壞掉 → 1）
 *   fitTransform(a, b)          → 從排版 a 換成排版 b 的 CSS transform（正在寫的那一句換大小）
 *   mistBox(lay)                → 整句後面襯的暗霧放哪（整句四邊多 0.7 個字）
 *   plan(s)                     → 左上現在該做什麼：{ act: 'none' | 'write' | 'rotate', from, delay }
 *   charMs(n) / strokeTimes(lens) → 一個字寫多久、每一畫刷多久（照中線長短分）
 *   glyphFit(m) / maskStrokes(data, ink) → 文楷的字放在 1024 格子的哪裡、中線對到墨跡範圍以後的刷子路徑
 *   dataUrl(ch) / wantsFetch(ch) → 筆畫資料的網址、這個字要不要去拿
 *   lineTimeline(strokes)       → 一句的時間表（每個字幾點開始、寫多久、什麼時候散、整句多久）
 * 瀏覽器：create(layer, deps) → { write(key, lines, opt), prefetch(lines), wind()（新歌要倒茶了：這一句寫完就停）, stop(),
 *     setSize(k), relayout(), loadChar(ch), busy(), key(), pendingKey(), state() }
 *   write 的 opt = { delay, from（從第幾句寫）, max（最多幾句，預設 4）}
 *   state() = { busy, key, pendingKey, line, done: { key, at } | null（最後寫完的一首）, cut: { key, line } | null（被 stop 打斷的）}
 *   deps = { fetch, reduced: () => bool, keep: (key) => bool, now, size, sleep }（都可以不給）
 *
 * 純 ES2020、無 import/export；瀏覽器以 <script> 載入（root.XB.stageBrush），Node 以 require 載入。
 */
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;

  const DATA_VERSION = '2.0.1';
  const DATA_BASE = 'https://cdn.jsdelivr.net/npm/hanzi-writer-data@' + DATA_VERSION + '/';
  const INK = '#F4F1EA';   // 紙的米白；邊上一圈零模糊的深色（CSS 的 drop-shadow），影片亮的地方也看得到
  const FONT = '"LXGW WenKai TC", "BiauKai", "DFKai-SB", "KaiTi", "Noto Serif TC", serif';

  const BRUSH = {
    strokeGap: 20,       // 筆畫之間
    fill: 120,           // 一個字刷完、補滿邊邊角角
    mistIn: 800,         // 整句後面的暗霧浮現
    groupGap: 200,       // 2・2・3 的兩組之間
    hold: 1400,          // 整句寫完停多久（有新的一首在等就不停）
    dissolve: 900,       // 散掉
    lineGap: 300,        // 散掉以後隔多久寫下一句
    dataWait: 1200,      // 一句開始前最多等筆畫資料多久（拿不到的字用字型）
    fontWait: 800,       // 字型最多等多久
    fetchTimeout: 4000,  // 一個字的筆畫資料
    retryMs: 600000,     // 拿不到的字 10 分鐘後再試
    cacheMax: 600,
    staticMs: 6000,      // 減少動態：一句放多久
    firstDelay: 1500,    // 歌紙換了一首：歌紙開始浮現 1.5 秒後才寫
    restMs: 10000,       // 寫完一首、歌紙還是同一首（歌紙輪流的只有一首、精靈正在寫）：休息多久再寫一次
    resumeDelay: 1000,   // 被打斷（換版面、分頁看不到）以後，回來多久接著寫
    dx: 1.0,             // 下一組往右移幾個字
    dy: 1.22,            // 下一組往下移幾個字
    minS: 40,            // 原本的大小夾在 40–128（再乘 scale、size）
    maxS: 128,
    scale: 0.7,          // 2026-12-03 試投影：比原本小（約七成）
    floorS: 20,          // 最小
    sizeMin: 0.5,        // 工作人員調的大小（後台滑桿、投影幕上按 [ ]）
    sizeMax: 1.5,
    sizeStep: 0.05,
  };
  const EM = 940;        // 文楷的字在 1024 格子裡多大（字身）
  const MASK_W = 118;    // 刷子多寬（1024 格子；文楷 700 的筆畫寬約 70–90，中線和文楷的筆畫差一點也蓋得到）
  const SIZE_KEY = 'xb:stage:brush';   // 投影幕自己記字的大小的那一筆（stage.html 讀寫，這支檔案不讀不寫）

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const isHan = (ch) => /\p{Script=Han}/u.test(ch);

  /** 一句裡的漢字（標點、空白、拉丁字母不算） */
  function charsOf(han) {
    return Array.from(String(han == null ? '' : han)).filter(isHan);
  }

  /** n 個字怎麼分組：7 → 2/2/3，8 → 2/2/4，9 → 2/2/5，5 → 2/3，4 → 2/2，3 → 2/1，2 → 2，1 → 1 */
  function groups(n) {
    n = Math.max(0, Math.floor(Number(n) || 0));
    if (n === 0) return [];
    if (n <= 2) return [n];
    if (n <= 4) return [2, n - 2];
    if (n === 5) return [2, 3];
    return [2, 2, n - 4];
  }

  /** 工作人員調的字的大小（數字，或投影幕存起來的字串）→ 0.5–1.5、0.05 一格；沒有、壞掉 → 1 */
  function sizeOf(raw) {
    if (raw == null || raw === '' || typeof raw === 'boolean') return 1;
    const v = Number(raw);
    if (!isFinite(v)) return 1;
    const steps = Math.round(clamp(v, BRUSH.sizeMin, BRUSH.sizeMax) / BRUSH.sizeStep);
    return Math.round(steps * BRUSH.sizeStep * 100) / 100;
  }

  /**
   * 字的大小與位置（W×H 是寫字那一塊，影片的大小；size 是工作人員調的大小）：第 g 組從 (x0 + g·dx·s, y0 + g·dy·s) 開始，
   * 組裡的字一個 s 寬。s = 0.7 × size × clamp(min(0.50·W/寬幾個字, 0.62·H/高幾個字), 40, 128)，
   * 再限在整句放得進那一塊（右邊、底下也留和左上一樣的邊）、最小 20 px。左上角留 max(16, 4.5% W)、max(12, 6% H)
   */
  function layout(chars, W, H, size) {
    const list = Array.isArray(chars) ? chars : charsOf(chars);
    const gs = groups(list.length);
    if (!gs.length || !(W > 0) || !(H > 0)) return { s: 0, x0: 0, y0: 0, cells: [], w: 0, h: 0 };
    const G = gs.length;
    let wU = 0;
    gs.forEach((len, g) => { wU = Math.max(wU, g * BRUSH.dx + len); });
    const hU = (G - 1) * BRUSH.dy + 1;
    const x0 = Math.round(Math.max(16, 0.045 * W));
    const y0 = Math.round(Math.max(12, 0.06 * H));
    const base = clamp(Math.min(0.5 * W / wU, 0.62 * H / hU), BRUSH.minS, BRUSH.maxS);
    const fit = Math.floor(Math.min((W - 2 * x0) / wU, (H - 2 * y0) / hU));
    const s = Math.max(BRUSH.floorS, Math.min(Math.round(BRUSH.scale * sizeOf(size) * base), fit));
    const cells = [];
    let k = 0;
    gs.forEach((len, g) => {
      for (let i = 0; i < len; i++) {
        cells.push({ ch: list[k++], g, i, x: Math.round(x0 + (g * BRUSH.dx + i) * s), y: Math.round(y0 + g * BRUSH.dy * s) });
      }
    });
    return { s, x0, y0, cells, w: Math.round(x0 + wU * s), h: Math.round(y0 + hU * s) };
  }

  /** 整句後面襯的暗霧放哪：蓋住整句（layout 的 x0..w、y0..h），四邊多 0.7 個字 → { x, y, w, h }（px） */
  function mistBox(lay) {
    if (!lay || !(lay.s > 0)) return { x: 0, y: 0, w: 0, h: 0 };
    const pad = Math.round(lay.s * 0.7);
    return { x: lay.x0 - pad, y: lay.y0 - pad, w: lay.w - lay.x0 + 2 * pad, h: lay.h - lay.y0 + 2 * pad };
  }

  /**
   * 正在寫的那一句換大小：照排版 a 放好的字，整句等比例縮放、移到排版 b 的位置（字的格子在 x0 + u·s，
   * 所以 x' = x0' + (x − x0)·k，k = s'/s）→ CSS transform（transform-origin 0 0）；不用動就是 ''
   */
  function fitTransform(a, b) {
    if (!a || !b || !(a.s > 0) || !(b.s > 0)) return '';
    const k = b.s / a.s;
    const tx = b.x0 - k * a.x0, ty = b.y0 - k * a.y0;
    if (Math.abs(k - 1) < 1e-4 && Math.abs(tx) < 0.05 && Math.abs(ty) < 0.05) return '';
    return `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${k.toFixed(4)})`;
  }

  /**
   * 左上現在該做什麼（毛筆字跟著歌紙）。s = {
   *   live（右半邊、看得到）, hold（茶壺浮著、正在倒茶：先不開始寫）, card（歌紙上那一首的鍵；沒有歌是 null）,
   *   busy, key, pendingKey（毛筆正在寫的、排著的）, done: { key, at } | null（最後寫完的一首）, cut: { key, line } | null（被打斷的）,
   *   canRotate（這一壺有兩首以上、歌紙可以換下一首）, now }
   * → { act: 'none' }
   *   { act: 'write', from, delay }：寫歌紙上那一首（從第 from 句）；毛筆正在寫別首時，這一句寫完就換
   *   { act: 'rotate' }：歌紙上那一首寫完了，歌紙換下一首（換好了下一次就寫新的那首）
   */
  function plan(s) {
    const none = { act: 'none' };
    if (!s || !s.live || !s.card || s.hold) return none;
    if (s.busy) {
      if (s.key === s.card || s.pendingKey === s.card) return none;
      return { act: 'write', from: 0, delay: 0 };
    }
    if (s.done && s.done.key === s.card) {
      if (s.canRotate) return { act: 'rotate' };
      return s.now - s.done.at >= BRUSH.restMs ? { act: 'write', from: 0, delay: 0 } : none;
    }
    const resume = Boolean(s.cut);
    const from = resume && s.cut.key === s.card ? Math.max(0, Math.floor(Number(s.cut.line) || 0)) : 0;
    return { act: 'write', from, delay: resume ? BRUSH.resumeDelay : BRUSH.firstDelay };
  }

  /** 一個 n 畫的字寫多久（毫秒） */
  function charMs(n) {
    return clamp(180 + 42 * (Math.max(1, Number(n) || 1)), 400, 950);
  }
  function polyLen(pts) {
    let d = 0;
    for (let i = 1; i < (pts || []).length; i++) {
      const a = pts[i - 1], b = pts[i];
      if (Array.isArray(a) && Array.isArray(b)) d += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    return d;
  }
  /** 每一畫刷多久：整個字 charMs(n)（扣掉筆畫之間、最後補滿）照每一畫的長短分（短的一畫也有基本的時間） */
  function strokeTimes(lens) {
    const list = Array.isArray(lens) ? lens.map((v) => Math.max(0, Number(v) || 0)) : [];
    const n = list.length;
    if (!n) return [];
    const avail = Math.max(n * 30, charMs(n) - (n - 1) * BRUSH.strokeGap - BRUSH.fill);
    const w = list.map((v) => v + 300);
    const tot = w.reduce((x, y) => x + y, 0);
    return w.map((v) => 30 + Math.round((avail - n * 30) * v / tot));   // 每一畫至少 30 ms，剩下的照長短分
  }

  /**
   * 文楷的字放進 1024 的格子：m 是 canvas 用 1024px 量的（measureText：width、fontBoundingBox*、actualBoundingBox*）。
   * 字身 EM、左右置中、上下照字身置中（每個字同一個大小，口不會比一大）→ { k, x, y（文字的原點）, ink: { x0, y0, x1, y1 }（墨跡範圍）}
   */
  function glyphFit(m) {
    const k = EM / 1024;
    const num = (v, d) => (v != null && v !== '' && isFinite(Number(v)) ? Number(v) : d);
    const adv = num(m && m.width, 1024);
    const asc = num(m && m.fontBoundingBoxAscent, 880), desc = num(m && m.fontBoundingBoxDescent, 144);
    const x = 512 - (k * adv) / 2;
    const y = 512 + (k * (asc - desc)) / 2;
    const ink = {
      x0: x - k * num(m && m.actualBoundingBoxLeft, 0), x1: x + k * num(m && m.actualBoundingBoxRight, adv),
      y0: y - k * num(m && m.actualBoundingBoxAscent, asc), y1: y + k * num(m && m.actualBoundingBoxDescent, desc),
    };
    return { k, x, y, ink };
  }

  /**
   * 刷子的路徑：hanzi-writer-data 的中線（y 往上、基線在 900）換成 y 往下，再對到文楷這個字的墨跡範圍
   * （照中心對齊、兩個方向各自縮放；一、丨 這種扁的、細的字那個方向不縮放）→ [{ d, len }]（d 是 SVG path）
   */
  function maskStrokes(data, ink) {
    const meds = data && Array.isArray(data.medians) ? data.medians : [];
    if (!meds.length || !ink) return [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const m of meds) for (const p of m || []) {
      if (!Array.isArray(p)) continue;
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]);
      y0 = Math.min(y0, 900 - p[1]); y1 = Math.max(y1, 900 - p[1]);
    }
    if (!isFinite(x0)) return [];
    const base = EM / 1024;
    const scale = (g, d) => (d > 150 && g > 0 ? clamp(g / d, 0.5 * base, 1.6 * base) : base);
    // 中線走在筆畫中間：墨跡範圍扣掉一個筆畫寬（約 80）才是中線的範圍
    const sx = scale(ink.x1 - ink.x0 - 80, x1 - x0), sy = scale(ink.y1 - ink.y0 - 80, y1 - y0);
    const gcx = (ink.x0 + ink.x1) / 2, gcy = (ink.y0 + ink.y1) / 2, dcx = (x0 + x1) / 2, dcy = (y0 + y1) / 2;
    return meds.map((m) => {
      const pts = (m || []).filter(Array.isArray).map((p) => [gcx + (p[0] - dcx) * sx, gcy + (900 - p[1] - dcy) * sy]);
      return { d: pts.length ? 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L') : '', len: Math.max(1, polyLen(pts)) };
    });
  }

  /** 這個字要不要去拿筆畫資料：一個基本平面（BMP）的漢字才拿；𪜶 之類的擴充字、標點、拉丁字母直接用字型 */
  function wantsFetch(ch) {
    const s = String(ch == null ? '' : ch);
    const cp = s.codePointAt(0);
    return Array.from(s).length === 1 && cp <= 0xFFFF && isHan(s);
  }
  function dataUrl(ch) {
    return DATA_BASE + encodeURIComponent(String(ch)) + '.json';
  }
  function validData(d) {
    return Boolean(d) && Array.isArray(d.strokes) && Array.isArray(d.medians) && d.strokes.length > 0 && d.strokes.length === d.medians.length;
  }

  /**
   * 一句的時間表（毫秒，從開始寫算）。strokes：每個字幾畫（null = 沒有筆畫資料，用字型刷，當 10 畫算）；
   * cells 的組（g）照 groups 分。→ { chars: [{ at, ms }], written, dissolveAt, end, total }（total 含下一句之前的間隔）
   */
  function lineTimeline(strokes, opt) {
    const list = Array.isArray(strokes) ? strokes : [];
    const reduced = Boolean(opt && opt.reduced);
    if (reduced) return { chars: list.map(() => ({ at: 0, ms: 0 })), written: 0, dissolveAt: BRUSH.staticMs, end: BRUSH.staticMs, total: BRUSH.staticMs + BRUSH.lineGap };
    const gs = groups(list.length);
    const chars = [];
    let t = 0, k = 0;
    gs.forEach((len, g) => {
      if (g > 0) t += BRUSH.groupGap;
      for (let i = 0; i < len; i++, k++) {
        const n = list[k];
        const ms = charMs(n == null ? 10 : n);
        chars.push({ at: t, ms });
        t += ms;
      }
    });
    const written = t;
    const dissolveAt = written + BRUSH.hold;
    const end = dissolveAt + BRUSH.dissolve;
    return { chars, written, dissolveAt, end, total: end + BRUSH.lineGap };
  }

  // ---------- 瀏覽器 ----------
  function create(layer, deps) {
    deps = deps || {};
    const doc = layer.ownerDocument;
    const win = doc.defaultView || root;
    const fetchFn = deps.fetch || (win.fetch ? win.fetch.bind(win) : null);
    const reduced = deps.reduced || (() => false);
    const keep = deps.keep || (() => true);
    const now = deps.now || (() => Date.now());
    const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));   // 測試換成手動的時鐘

    const cache = new Map();   // 字 → { p: Promise<data|null>, ok, at }
    let maskSeq = 0;
    let meter = null;   // 量文楷字形用的 canvas
    let token = 0, running = false, cur = null, pending = null;
    let done = null, cut = null;   // 最後寫完的一首 { key, at }、被 stop（或那一塊看不到）打斷的 { key, line }
    let size = sizeOf(deps.size);
    let shown = null;              // 畫面上正在寫的那一句 { chars, lay, ink }：換大小時照新的大小重新排

    function loadChar(ch) {
      if (!wantsFetch(ch) || !fetchFn) return Promise.resolve(null);
      const hit = cache.get(ch);
      if (hit && (hit.ok !== false || now() - hit.at < BRUSH.retryMs)) return hit.p;
      if (hit) cache.delete(ch);
      const entry = { ok: undefined, at: now(), p: null };
      entry.p = (async () => {
        const ctl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = setTimeout(() => { if (ctl) ctl.abort(); }, BRUSH.fetchTimeout);
        try {
          const res = await fetchFn(dataUrl(ch), ctl ? { signal: ctl.signal } : {});
          if (!res || res.status !== 200) throw new Error('status');
          const d = await res.json();
          if (!validData(d)) throw new Error('data');
          entry.ok = true;
          return d;
        } catch (e) {
          entry.ok = false;
          entry.at = now();
          return null;
        } finally {
          clearTimeout(timer);
        }
      })();
      cache.set(ch, entry);
      while (cache.size > BRUSH.cacheMax) cache.delete(cache.keys().next().value);
      return entry.p;
    }
    function prefetch(lines) {
      for (const l of Array.isArray(lines) ? lines : []) for (const ch of charsOf(l && typeof l === 'object' ? l.han : l)) loadChar(ch);
    }

    /** 寫一首（key：歌紙上那一首的鍵；opt = { delay, from, max }）。正在寫別首：這一句寫完、散掉就換這一首（只留最新的一首） */
    function write(key, lines, opt) {
      if (!key || !Array.isArray(lines)) return false;
      if ((running && cur && cur.key === key) || (pending && pending.key === key)) return false;
      const max = Math.max(1, Math.floor(Number(opt && opt.max) || 4));
      const list = lines.slice(0, max).map((l) => charsOf(l && typeof l === 'object' ? l.han : l)).filter((c) => c.length);
      if (!list.length) return false;
      const from = clamp(Math.floor(Number(opt && opt.from) || 0), 0, list.length - 1);
      const job = { key, lines: list, delay: Math.max(0, Number(opt && opt.delay) || 0), from, li: from, started: false };
      prefetch(lines.slice(0, max));
      if (running && cur && cur.started) {
        pending = job;
        return true;
      }
      run(job);   // 沒在寫，或還在等著開始（delay）：直接換這一首
      return true;
    }

    async function run(job) {
      const my = ++token;
      running = true;
      cur = job;
      pending = null;
      cut = null;
      try {
        if (job.delay) {
          await sleep(job.delay);
          if (my !== token) return;
        }
        while (cur) {
          const j = cur;
          j.started = true;
          let finished = true;
          for (let li = j.from || 0; li < j.lines.length; li++) {
            j.li = li;
            if (my !== token) return;
            if (!keep(j.key)) {   // 歌紙換了：不再往下寫
              finished = false;
              break;
            }
            const ok = await writeLine(j.lines[li], my);
            if (my !== token) return;
            if (!ok) {   // 那一塊看不到（大小是 0）：記著寫到哪一句，等看得到了再接著寫
              cut = { key: j.key, line: li };
              pending = null;   // 排著的也先不寫（plan 等一下照歌紙再排）
              return;
            }
            if (pending && li < j.lines.length - 1) {
              finished = false;
              break;
            }
          }
          if (finished && j.key) done = { key: j.key, at: now() };
          cur = pending;
          pending = null;
        }
      } catch (e) {
        if (my === token) {
          layer.replaceChildren();
          shown = null;
        }
      } finally {
        if (my === token) {
          running = false;
          cur = null;
        }
      }
    }

    /** 寫一句：寫完、停一下、散掉 → true；那一塊看不到（大小是 0）→ false（中途被 stop 的話呼叫的人看 token） */
    async function writeLine(chars, my) {
      const W = layer.clientWidth, H = layer.clientHeight;
      if (!W || !H) return false;
      const lay = layout(chars, W, H, size);
      const line = doc.createElement('div');
      line.className = 'brush-line';
      const ink = doc.createElement('div');
      ink.className = 'brush-ink';
      ink.style.setProperty('--brush-s', lay.s + 'px');
      ink.style.transformOrigin = '0 0';   // 換大小時整句從左上角等比例縮放（relayout）
      // 整句後面襯的暗霧（CSS 的 .brush-mist）：蓋住整句、四邊多 0.7 個字，跟著句子縮放、散掉
      const mist = doc.createElement('div');
      mist.className = 'brush-mist';
      const m = mistBox(lay);
      mist.style.cssText = `left:${m.x}px;top:${m.y}px;width:${m.w}px;height:${m.h}px`;
      ink.append(mist);
      const cells = lay.cells.map((c) => {
        const n = doc.createElement('div');
        n.className = 'brush-ch';
        n.style.cssText = `left:${c.x}px;top:${c.y}px;width:${lay.s}px;height:${lay.s}px`;
        ink.append(n);
        return n;
      });
      line.append(ink);
      // 筆畫資料：最多等 dataWait，拿不到的字由左上往右下刷（字型也先載好：刷到一半不換字型、量得到字形）
      const datas = chars.map(() => null);
      const quiet = reduced();
      if (!quiet) {
        await Promise.race([
          Promise.all(chars.map((ch, i) => loadChar(ch).then((d) => { datas[i] = d; }))),
          sleep(BRUSH.dataWait),
        ]);
      }
      if (my !== token) return;
      const useFont = chars.map((ch, i) => quiet || !datas[i]);
      if (doc.fonts && doc.fonts.load) {
        await Promise.race([doc.fonts.load(`700 ${lay.s}px "LXGW WenKai TC"`, chars.join('')).catch(() => null), sleep(BRUSH.fontWait)]);
        if (my !== token) return;
      }
      layer.append(line);
      if (!quiet && typeof mist.animate === 'function') mist.animate([{ opacity: 0 }, { opacity: 1 }], { duration: BRUSH.mistIn, easing: 'ease-out' });   // 暗霧慢慢浮現
      shown = { chars, lay, ink };
      relayout();   // 等筆畫資料、字型的時候大小變了：照現在的大小
      if (quiet) {
        // 減少動態：整句直接放上去，放一陣子就收
        chars.forEach((ch, i) => fontChar(cells[i], ch, false));
        await sleep(BRUSH.staticMs);
        if (my === token) {
          line.remove();
          if (shown && shown.ink === ink) shown = null;
        }
        return true;
      }
      for (let i = 0; i < chars.length; i++) {
        if (i > 0 && lay.cells[i].g !== lay.cells[i - 1].g) {
          await sleep(BRUSH.groupGap);
          if (my !== token) return;
        }
        if (useFont[i]) await fontChar(cells[i], chars[i], true);
        else await strokeChar(cells[i], chars[i], datas[i], lay.s, my);
        if (my !== token) return;
      }
      // 停一下；有新的一首在等（pending）就不停，馬上散掉換那一首
      for (let t = 0; t < BRUSH.hold && !pending; t += 100) await sleep(Math.min(100, BRUSH.hold - t));
      if (my !== token) return;
      // 散掉：淡掉、糊開、往上飄一點點
      if (typeof line.animate === 'function') {
        const a = line.animate([
          { opacity: 1, filter: 'blur(0)', transform: 'translateY(0)' },
          { opacity: 0, filter: `blur(${(lay.s * 0.08).toFixed(1)}px)`, transform: `translateY(${(-lay.s * 0.06).toFixed(1)}px)` },
        ], { duration: BRUSH.dissolve, easing: 'ease-in', fill: 'forwards' });
        await Promise.race([a.finished.catch(() => null), sleep(BRUSH.dissolve + 200)]);
      } else {
        await sleep(BRUSH.dissolve);
      }
      if (my !== token) return true;
      line.remove();
      if (shown && shown.ink === ink) shown = null;
      await sleep(BRUSH.lineGap);
      return true;
    }

    /** 影片那一塊的大小、字的大小變了：正在寫的那一句照新的大小重新排（整句等比例縮放、移到新的左上角），不收掉 */
    function relayout() {
      if (!shown) return;
      const W = layer.clientWidth, H = layer.clientHeight;
      if (!W || !H) return;   // 看不到（換成全螢幕）：不動，看得到了再排
      const t = fitTransform(shown.lay, layout(shown.chars, W, H, size));
      if (shown.ink.style.transform !== t) shown.ink.style.transform = t;
    }
    /** 工作人員調字的大小（0.5–1.5）：之後的句子照這個大小，正在寫的那一句馬上跟著變 → 實際用的大小 */
    function setSize(k) {
      size = sizeOf(k);
      relayout();
      return size;
    }
    let ro = null;
    try {
      if (typeof win.ResizeObserver === 'function') {
        ro = new win.ResizeObserver(() => relayout());
        ro.observe(layer);
      }
    } catch (e) { ro = null; }

    // 有筆畫資料：文楷的字蓋著遮罩，照中線一筆一筆刷開（不先描外框、不先顯示整個字），刷完補滿邊邊角角
    function measure(ch) {
      try {
        if (!meter) meter = doc.createElement('canvas').getContext('2d');
        meter.font = '700 1024px ' + FONT;
        return meter.measureText(ch);
      } catch (e) { return null; }
    }
    async function strokeChar(cell, ch, data, s, my) {
      const fit = glyphFit(measure(ch));
      const paths = maskStrokes(data, fit.ink);
      if (!paths.length || typeof doc.createElementNS !== 'function') return fontChar(cell, ch, true);
      const NS = 'http://www.w3.org/2000/svg';
      const el = (tag, attrs) => {
        const n = doc.createElementNS(NS, tag);
        for (const k in attrs) n.setAttribute(k, String(attrs[k]));
        return n;
      };
      const BIG = { x: -256, y: -256, width: 1536, height: 1536 };
      const id = 'xb-brush-' + (++maskSeq);
      const svg = el('svg', { width: s, height: s, viewBox: '0 0 1024 1024' });
      const mask = el('mask', { id, maskUnits: 'userSpaceOnUse', ...BIG });
      mask.append(el('rect', { ...BIG, fill: '#000' }));
      const defs = el('defs', {});
      defs.append(mask);
      const g = el('g', { mask: `url(#${id})` });
      const text = el('text', { x: fit.x.toFixed(1), y: fit.y.toFixed(1), fill: INK, 'font-size': EM, 'font-weight': 700, 'font-family': FONT.replace(/"/g, "'") });
      text.textContent = ch;
      g.append(text);
      svg.append(defs, g);
      cell.append(svg);
      const times = strokeTimes(paths.map((p) => p.len));
      for (let i = 0; i < paths.length; i++) {
        if (my !== token) return;
        if (i > 0) await sleep(BRUSH.strokeGap);
        const { d, len } = paths[i];
        const p = el('path', { d, fill: 'none', stroke: '#fff', 'stroke-width': MASK_W, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
          'stroke-dasharray': len + ' ' + len, 'stroke-dashoffset': len });
        mask.append(p);
        if (typeof p.animate === 'function') {
          p.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: times[i], easing: 'cubic-bezier(0.3, 0.05, 0.4, 1)', fill: 'forwards' });
        }
        await sleep(times[i]);
        p.setAttribute('stroke-dashoffset', '0');
      }
      if (my !== token) return;
      // 中線和文楷的筆畫差一點、漏掉的邊邊角角：最後補滿（很短，看起來是收筆）
      const all = el('rect', { ...BIG, fill: '#fff' });
      mask.append(all);
      if (typeof all.animate === 'function') all.animate([{ opacity: 0 }, { opacity: 1 }], { duration: BRUSH.fill, easing: 'ease-out' });
      await sleep(BRUSH.fill);
    }

    // 沒有筆畫資料：楷書字型，遮罩由左上往右下刷出來
    function fontChar(cell, ch, animate) {
      const sp = doc.createElement('span');
      sp.className = 'brush-font';
      sp.textContent = ch;
      cell.append(sp);
      if (!animate || typeof sp.animate !== 'function') return Promise.resolve();
      const ms = charMs(10);
      const a = sp.animate([
        { maskPosition: '0 100%', webkitMaskPosition: '0 100%' },
        { maskPosition: '0 0', webkitMaskPosition: '0 0' },
      ], { duration: ms, easing: 'cubic-bezier(0.45, 0.05, 0.35, 1)', fill: 'backwards' });
      return Promise.race([a.finished.catch(() => null), sleep(ms + 200)]);
    }

    /**
     * 新的一首要倒茶了（右邊茶壺浮上來、開始倒）：這一句寫完馬上散掉，舊的那首不再往下寫，
     * 新的一首上歌紙時（write）就從第一句開始，左邊寫的和右邊歌紙上的才對得上。
     * 還在等著開始寫（delay）的就不寫了（記著要從哪一句寫，茶壺沉下去、歌紙沒換的話 plan 從那一句接著寫）；
     * 排著的別首也換掉（不然茶壺浮著、倒茶時它會開始寫）
     */
    function wind() {
      if (running && cur && !cur.started) {
        if (cur.key) cut = { key: cur.key, line: cur.from || 0 };
        token++;
        running = false;
        cur = null;
        pending = null;
        return;
      }
      if (running) pending = { key: null, lines: [], delay: 0, from: 0, li: 0, started: false };
    }

    /** 馬上收掉（換成全螢幕、分頁看不到）：記住寫到哪一句（cut），回來的時候 plan 從那一句接著寫 */
    function stop() {
      const k = running && cur && cur.key ? cur.key : done ? done.key : cut ? cut.key : null;
      const line = running && cur && cur.key ? cur.li || 0 : cut && cut.key === k ? cut.line : 0;
      cut = k ? { key: k, line } : null;
      done = null;
      token++;
      running = false;
      cur = null;
      pending = null;
      shown = null;
      layer.replaceChildren();
    }

    return {
      write, prefetch, wind, stop, loadChar, setSize, relayout,
      busy: () => running,
      key: () => (cur ? cur.key : null),
      pendingKey: () => (pending ? pending.key : null),
      size: () => size,
      state: () => ({
        busy: running, key: cur ? cur.key : null, pendingKey: pending ? pending.key : null, line: cur ? cur.li : null,
        started: Boolean(cur && cur.started),
        done: done ? { key: done.key, at: done.at } : null, cut: cut ? { key: cut.key, line: cut.line } : null,
      }),
    };
  }

  const api = { DATA_VERSION, DATA_BASE, INK, FONT, BRUSH, SIZE_KEY, charsOf, groups, layout, sizeOf, fitTransform, mistBox, plan, charMs, strokeTimes, glyphFit, maskStrokes, EM, MASK_W, wantsFetch, dataUrl, validData, lineTimeline, create };

  root.XB = root.XB || {};
  root.XB.stageBrush = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
