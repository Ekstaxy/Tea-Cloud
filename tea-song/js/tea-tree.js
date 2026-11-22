/* =============================================================================
 * XB.TeaTree ── 茶樹文字雲視覺模組
 *
 * 把觀眾提出的字詞畫成一欉茶樹上的葉片：
 *   - <canvas> 畫靜態背景：柔和地面、短樹幹、幾根枝條、以許多小葉筆觸鋪成的
 *     圓潤茂密樹冠；右下角有茶壺與茶杯（倒茶時會動）。
 *   - 每個字詞是一個 <div class="xb-leaf">，絕對定位在樹冠內的錨點上，
 *     顯示 台語漢字（大）／台羅（中）／原輸入（小，僅在與台語漢字不同時）。
 *   - 排版像文字雲：越新的字詞越大、越靠樹冠中心，舊的沿螺旋往外、越來越小；
 *     新詞長出時其他葉子會平滑地往外移、縮小（FLIP）。塞不下時整體縮小，
 *     縮到下限仍塞不下，最舊的葉子才暫時藏起來（資料仍保留）。
 *     新舊順序：createdAt 大的較新；createdAt 相同時，執行中 sprout 進來的較新，
 *     再依 setWords 傳入順序（越前面越靠中心）。
 *   - 動畫：sprout（長出新葉）、pluck（摘葉飛進茶壺）、brew（傾壺倒茶、蒸氣）、
 *     restore（被摘的葉子長回）。葉片用 Web Animations API，畫布用 rAF，
 *     畫布沒有東西在動時不佔用 rAF；泡好茶後的閒置蒸氣只以約 30fps 重畫杯子附近。
 *   - 風：樹看得見時，每幀依陣風設定每片葉子外層（.xb-leaf-sway）的 transform，
 *     強陣風會吹落幾片小葉（.xb-drift）；減少動畫時全部停止。
 *
 * 公開 API（create 回傳的物件）：
 *   setWords(words)          同步整理葉片（補上缺的、移除多的、依序排版），不播動畫
 *   sprout(word)             長出一片新葉                      → Promise
 *   pluck(ids)               摘下葉子飛進茶壺                   → Promise
 *   brew()                   傾壺倒茶、蒸氣升起                 → Promise
 *   restore()                被摘的葉子在原錨點長回             → Promise
 *   setReducedMotion(flag)   開關減少動畫（開啟時動畫直接到結尾）
 *   destroy()                移除 DOM、取消 rAF、解除所有監聽
 *   另有 refresh()、getWords()、isReducedMotion()、element（容器）
 *   四個動畫方法會排隊依序執行，永遠回傳 Promise、永不 reject、永不丟出例外。
 *
 * 顏色全部讀自容器上的 CSS 變數（找不到就用 DEFAULT_COLORS）：
 *   --xb-leaf-1/2/3  葉片底色    --xb-leaf-ink  葉片主文字    --xb-leaf-sub  原輸入小字
 *   --xb-ink-2/3/4   其他葉片的文字色（與 leaf-ink 輪替，讓文字雲有層次）
 *   --xb-leaf-new    最新一片的底色   --xb-ink-new 最新一片的文字色
 *   --xb-trunk       樹幹枝條    --xb-canopy-1/2/3 樹冠筆觸（暗→亮）
 *   --xb-ground      地面        --xb-pot 茶壺   --xb-cup 茶杯   --xb-steam 蒸氣   --xb-tea 茶水
 *
 * 純 ES2020、無外部程式庫、無網路、無圖片字型；樣式以 CSSOM 注入，嚴格 CSP
 * （style-src 不含 'unsafe-inline'）下也能運作。可在 Node 以 require() 載入
 * （載入時不碰 DOM，只有 create() 會）。
 * ========================================================================== */
(function (root) {
  'use strict';

  const STYLE_ID = 'xb-tea-tree-style';
  const CANOPY_SEED = 20251031;                      // 樹冠筆觸的固定亂數種子
  // 文字雲大小：第 r 新的葉子字級倍數 = RANK_MIN + (RANK_MAX - RANK_MIN)·e^(−r/RANK_DECAY)
  // （最新 2.1 倍、第 7 新約 1.2 倍、第 30 新約 0.65 倍）
  const RANK_MAX = 2.1;
  const RANK_MIN = 0.6;
  const RANK_DECAY = 7;
  const FIT_MIN = 0.42;                              // 整體最多縮到幾成；再塞不下就藏最舊的
  const FIT_ATTEMPTS = 14;                           // 縮小重排最多幾次
  // 風：陣風由左往右掃過樹冠。每片葉子被壓斜、自己抖動（有輕有重），整片樹冠也跟著陣風左右輕擺。
  // 兩個角度再乘上 windWeight（小葉約 1.1、最新的大字 0.6），碰撞框會把這個角度算進去。
  const WIND_LEAN_DEG = 1.8;                         // 陣風把葉子壓斜的角度（無風時往反方向回彈同樣角度）
  const WIND_FLUTTER_DEG = 1.2;                      // 葉子自己抖動的角度
  // 擺動：同一個位置的葉子一起動、相鄰的只差一點點，所以不必另外留空隙（留了 80 個詞只放得下 62 個）
  const WIND_SWAY = 0.2;                             // 左右擺動：基準字級的幾成（1080p 約 ±6px）
  const WIND_LIFT = 0.06;                            // 陣風把葉子微微托起：基準字級的幾成
  const WIND_TRAVEL_S = 0.9;                         // 陣風從樹冠左緣吹到右緣要幾秒
  const DRIFT_MAX = 4;                               // 同時被吹落、飄在空中的小葉最多幾片
  const FLIP_MS = 750;                               // 葉子換位置／大小的過場時間

  /** 容器上未設定對應 CSS 變數（--xb-*）時的預設色：茶山配色 */
  const DEFAULT_COLORS = {
    'leaf-1': '#dbe8c0',
    'leaf-2': '#c9dda6',
    'leaf-3': '#b5cf8e',
    'leaf-ink': '#22401f',
    'ink-2': '#5a3a1e',
    'ink-3': '#1f5248',
    'ink-4': '#6b4a12',
    'leaf-new': '#f2e2ae',
    'ink-new': '#8a2b1b',
    'leaf-sub': '#3e5236',
    'trunk': '#6f4b2c',
    'canopy-1': '#3b6a33',
    'canopy-2': '#58893f',
    'canopy-3': '#80ad55',
    'ground': '#cdbb98',
    'pot': '#8a5a3b',
    'cup': '#f3ece0',
    'steam': '#a8b8bd',
    'tea': '#c4802e'
  };

  /**
   * 注入文件一次的樣式（葉片、圖層、搖曳動畫）。
   * 每個元素是一條完整規則：嚴格 CSP 會擋掉 <style> 的內文，但不會擋 CSSOM 的
   * insertRule／constructable stylesheet，所以以規則為單位注入。
   */
  const CSS_RULES = [
    '.xb-tea-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;}',
    '.xb-leaf-layer{position:absolute;inset:0;overflow:visible;pointer-events:none;' +
      'font-size:calc(var(--xb-leaf-base,16px) * var(--xb-leaf-scale,1));font-family:inherit;}',
    /* width:max-content：量尺寸時不受「離右邊界多遠」影響，文字永遠不會被截斷 */
    /* 位置與大小的變化用 FLIP（WAAPI transform）做過場，所以這裡不設 left/top 的 transition */
    '.xb-leaf{position:absolute;left:0;top:0;width:max-content;transform-origin:50% 50%;will-change:transform;pointer-events:auto;}',
    '.xb-leaf[data-hidden="1"],.xb-leaf[data-overflow="1"]{visibility:hidden;}',
    /* 風吹的擺動寫在這一層：每幀改它的 transform 只重算這個空殼，不用重算帶文字和 CSS 變數的葉片 */
    '.xb-leaf-sway{will-change:transform;}',
    '.xb-leaf-body{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
      'padding:.5em 1em .55em;border-radius:55% 10% 55% 10%;' +
      'background:var(--_bg,#c9dda6);color:var(--_ink,var(--xb-leaf-ink,#22401f));' +
      'box-shadow:inset -.35em -.35em .9em rgba(40,70,30,.10),inset .25em .25em .6em rgba(255,255,255,.35),0 .25em .6em rgba(40,60,30,.18);' +
      'white-space:nowrap;line-height:1.15;text-align:center;transform:rotate(var(--_rot,-7deg));}',
    /* 最新的一片：暖色底＋細框，像文字雲裡最大、最醒目的那個字 */
    '.xb-leaf[data-newest="1"] .xb-leaf-body{box-shadow:0 0 0 .14em rgba(138,43,27,.55),inset -.35em -.35em .9em rgba(120,80,20,.12),' +
      'inset .25em .25em .6em rgba(255,255,255,.45),0 .3em .8em rgba(80,50,20,.25);}',
    /* 葉脈：沿葉片長軸（左下尖端到右上尖端）的一條淡線 */
    '.xb-leaf-body::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;opacity:.55;' +
      'background:linear-gradient(to top right,transparent 49.2%,rgba(20,55,20,.3) 49.2%,rgba(20,55,20,.3) 50.8%,transparent 50.8%);}',
    '.xb-leaf-tw{position:relative;font-size:1.5em;font-weight:700;letter-spacing:.06em;}',
    '.xb-leaf-tailo{position:relative;font-size:.82em;font-weight:500;margin-top:.08em;letter-spacing:.01em;}',
    '.xb-leaf-input{position:relative;font-size:.8em;margin-top:.18em;color:var(--xb-leaf-sub,#3e5236);opacity:.95;}',
    /* 被風吹落的小葉：在文字葉片底下飛過，不會擋住字 */
    '.xb-drift-layer{position:absolute;inset:0;overflow:hidden;pointer-events:none;}',
    '.xb-drift{position:absolute;left:0;top:0;border-radius:55% 10% 55% 10%;opacity:0;will-change:transform,opacity;' +
      'box-shadow:inset -.1em -.1em .25em rgba(20,50,20,.25);}'
  ];

  /* ---------------------------------------------------------------- 小工具 */

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  /** FNV-1a 字串雜湊（無號 32 位元）：讓每片葉子的傾斜、顏色、螺旋起點固定不變 */
  function hashStr(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
  }
  function smooth(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); } // smoothstep

  /** 陣風強度 0..1（t 秒）：三個週期互不整除的正弦疊加，忽強忽弱、不會規律重複 */
  function gustAt(t) {
    const s = 0.5 * Math.sin(t * Math.PI * 2 / 7.3) +
      0.3 * Math.sin(t * Math.PI * 2 / 3.1 + 1.7) +
      0.2 * Math.sin(t * Math.PI * 2 / 1.9 + 0.6);
    return clamp(0.5 + 0.62 * s, 0, 1);
  }
  /** 風吹得動多少（0.6～1.1）：字級倍數越大（越新、越中心）越重，最新的大字只輕輕晃，保持好讀 */
  function windWeight(size) { return clamp(1.25 - 0.3 * (size || 1), 0.6, 1.1); }

  /** mulberry32：固定種子的亂數，讓樹冠每次重畫長得一樣 */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** 解析 #rgb / #rgba / #rrggbb / #rrggbbaa / rgb() / rgba() 成 [r,g,b]；其他格式回 null */
  function parseColor(color) {
    const s = String(color == null ? '' : color).trim();
    let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
    if (m) {
      let h = m[1];
      if (h.length <= 4) h = h.split('').map(ch => ch + ch).join('');
      const n = parseInt(h.slice(0, 6), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    m = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)/i.exec(s);
    if (m) return [m[1], m[2], m[3]].map(v => clamp(Math.round(+v), 0, 255));
    return null;
  }

  /** 把顏色加上透明度；解析不了就用 fallback，再不行原樣回傳（會是不透明） */
  function withAlpha(color, alpha, fallback) {
    const rgb = parseColor(color) || parseColor(fallback);
    if (!rgb) return color;
    return 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + alpha + ')';
  }

  /** matchMedia 監聽：新舊 API 都支援（舊 Safari 只有 addListener） */
  function mqOn(mq, fn) {
    if (!mq) return;
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', fn);
    else if (typeof mq.addListener === 'function') mq.addListener(fn);
  }
  function mqOff(mq, fn) {
    if (!mq) return;
    if (typeof mq.removeEventListener === 'function') mq.removeEventListener('change', fn);
    else if (typeof mq.removeListener === 'function') mq.removeListener(fn);
  }

  /** 已注入樣式的 root（Document 或 ShadowRoot） */
  const styledRoots = typeof WeakSet === 'function' ? new WeakSet() : null;

  /**
   * 注入樣式，依序嘗試：
   *   1. constructable stylesheet（adoptedStyleSheets）── 純 CSSOM，不受 CSP style-src 限制
   *   2. 空的 <style> + sheet.insertRule ── 同樣是 CSSOM 操作
   *   3. 直接寫 textContent ── 需要 CSP 允許 inline style 或正確的 nonce
   */
  function ensureStyle(doc, rootNode, nonce) {
    const target = rootNode || doc;
    if (!target) return;
    if (styledRoots && styledRoots.has(target)) return;
    if (typeof target.getElementById === 'function' && target.getElementById(STYLE_ID)) {
      if (styledRoots) styledRoots.add(target);
      return;
    }
    const win = doc.defaultView || root;
    let ok = false;
    try {
      if (typeof win.CSSStyleSheet === 'function' && Array.isArray(target.adoptedStyleSheets)) {
        const sheet = new win.CSSStyleSheet();
        if (typeof sheet.replaceSync === 'function') {
          sheet.replaceSync(CSS_RULES.join('\n'));
          target.adoptedStyleSheets = target.adoptedStyleSheets.concat([sheet]);
          ok = true;
        }
      }
    } catch (e) { ok = false; }
    if (!ok) {
      const style = doc.createElement('style');
      style.id = STYLE_ID;
      if (nonce) style.setAttribute('nonce', String(nonce));
      const host = target.nodeType === 11 ? target : (doc.head || doc.documentElement); // 11 = ShadowRoot
      host.appendChild(style);
      let inserted = 0;
      try {
        const sheet = style.sheet;
        if (sheet && typeof sheet.insertRule === 'function') {
          for (const rule of CSS_RULES) { sheet.insertRule(rule, sheet.cssRules.length); inserted++; }
        }
      } catch (e) { /* 走第三種 */ }
      if (inserted < CSS_RULES.length) style.textContent = CSS_RULES.join('\n');
    }
    if (styledRoots) styledRoots.add(target);
  }

  function readColors(container, win) {
    const out = {};
    let cs = null;
    try { cs = win.getComputedStyle(container); } catch (e) { cs = null; }
    for (const key of Object.keys(DEFAULT_COLORS)) {
      let v = '';
      if (cs) v = (cs.getPropertyValue('--xb-' + key) || '').trim();
      out[key] = v || DEFAULT_COLORS[key];
    }
    return out;
  }

  /* --------------------------------------------------------- 場景幾何計算 */

  /** 樹冠輪廓：以主橢圓為單位（u,v ∈ [-1,1]）的幾個圓瓣，聯集成圓潤茶欉 */
  const CANOPY_LOBES = [
    { u: 0.00, v: 0.04, a: 1.00, b: 0.90 },   // 主體
    { u: -0.05, v: -0.22, a: 0.66, b: 0.78 }, // 頂部
    { u: -0.50, v: 0.12, a: 0.47, b: 0.68 },  // 左瓣
    { u: 0.52, v: 0.10, a: 0.46, b: 0.66 },   // 右瓣
    { u: 0.30, v: -0.16, a: 0.50, b: 0.70 },  // 右上
    { u: -0.36, v: -0.14, a: 0.48, b: 0.70 }  // 左上
  ];

  function inCanopyNorm(u, v) {
    for (const L of CANOPY_LOBES) {
      const du = (u - L.u) / L.a, dv = (v - L.v) / L.b;
      if (du * du + dv * dv <= 1) return true;
    }
    return false;
  }

  /** 依容器寬高算出整個場景的佈局 */
  function computeGeo(W, H) {
    const groundY = H * 0.86;
    const cx = W / 2;
    const rx = Math.min(W * 0.46, H * 0.72);
    const ry = Math.min(H * 0.33, W * 0.42);
    const cy = Math.min(H * 0.46, groundY - ry - H * 0.06); // 保留看得見的樹幹
    const trunkW = clamp(rx * 0.07, 10, 40);
    const s = clamp(Math.min(W, H) * 0.14, 46, 120);         // 茶壺尺寸
    const potX = W - s * 1.0;
    return {
      W, H, groundY, cx, cy, rx, ry, trunkW,
      // 葉片方框四個角都必須落在這個橢圓裡（略小於樹冠輪廓）
      inner: { cx, cy: cy + ry * 0.02, rx: rx * 0.95, ry: ry * 0.90 },
      pot: { x: potX, y: groundY, s },
      cup: { x: potX - s * 1.35, y: groundY, c: s * 0.5 }
    };
  }

  /* -------------------------------------------------------------- create */

  /**
   * 建立茶樹。container 需為 DOM 元素；opts：
   *   reducedMotion  boolean  強制指定是否減少動畫（省略則跟隨系統設定並持續監聽）
   *   nonce          string   嚴格 CSP 下退回 <style> 注入時使用的 nonce
   */
  function create(container, opts) {
    if (!container || typeof container.appendChild !== 'function') {
      throw new TypeError('XB.TeaTree.create：需要一個 DOM 容器元素');
    }
    opts = opts || {};
    const doc = container.ownerDocument || root.document;
    const win = (doc && doc.defaultView) || root;
    let rootNode = null;
    try { rootNode = typeof container.getRootNode === 'function' ? container.getRootNode() : null; } catch (e) { rootNode = null; }
    if (!rootNode || !(rootNode.nodeType === 9 || (rootNode.nodeType === 11 && rootNode.host))) rootNode = doc;
    ensureStyle(doc, rootNode, opts.nonce);

    try {
      if (win.getComputedStyle(container).position === 'static') container.style.position = 'relative';
    } catch (e) { /* 忽略 */ }
    if (!container.style.overflow) container.style.overflow = 'hidden';

    const canvas = doc.createElement('canvas');
    canvas.className = 'xb-tea-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    const driftLayer = doc.createElement('div');
    driftLayer.className = 'xb-drift-layer';
    driftLayer.setAttribute('aria-hidden', 'true');
    const layer = doc.createElement('div');
    layer.className = 'xb-leaf-layer';
    container.appendChild(canvas);
    container.appendChild(driftLayer);
    container.appendChild(layer);
    let ctx = null, bctx = null;
    try { ctx = canvas.getContext('2d'); } catch (e) { ctx = null; }
    const bg = doc.createElement('canvas');      // 離屏：地面、樹幹、樹冠（只在尺寸改變時重畫）
    try { bctx = bg.getContext('2d'); } catch (e) { bctx = null; }

    const perf = win.performance;
    const nowMs = () => (perf && typeof perf.now === 'function') ? perf.now() : Date.now();
    const raf = typeof win.requestAnimationFrame === 'function'
      ? (fn) => win.requestAnimationFrame(fn)
      : (fn) => win.setTimeout(() => fn(nowMs()), 16);
    const caf = typeof win.cancelAnimationFrame === 'function'
      ? (id) => win.cancelAnimationFrame(id)
      : (id) => win.clearTimeout(id);

    let rmMq = null;
    try {
      rmMq = typeof win.matchMedia === 'function' ? win.matchMedia('(prefers-reduced-motion: reduce)') : null;
    } catch (e) { rmMq = null; }
    const hasOverride = typeof opts.reducedMotion === 'boolean';

    const st = {
      W: 0, H: 0, dpr: 1,
      geo: null,
      colors: readColors(container, win),
      words: [],
      leaves: new Map(),          // id → leaf 物件
      anims: new Set(),           // 進行中的 WAAPI 動畫
      reduced: hasOverride ? opts.reducedMotion : !!(rmMq && rmMq.matches),
      reducedOverride: hasOverride, // 一旦由程式指定，就不再跟隨系統設定
      destroyed: false,
      rafId: 0, lastT: 0,
      idleTimer: 0,               // 閒置蒸氣用的 ~30fps 計時器（到時才排一次 rAF）
      seq: 0,                     // sprout 進來的順序（createdAt 相同時，越晚 sprout 越新）
      fullRender: true,           // 下一次 render 必須整張重畫（而不是只畫杯子附近）
      // 畫布動態狀態
      brew: null,                 // { start, dur, resolve }
      pour: 0, stream: 0,         // 傾壺程度 0..1、茶水柱可見度 0..1
      cupLevel: 0,                // 杯中茶水 0..1
      steamIdle: false,           // 泡好之後的閒置蒸氣
      particles: [], steamAcc: 0,
      bumpAt: 0,                  // 葉子落進壺裡時的輕微震動
      potLeaves: 0,               // 壺裡有幾片葉
      // 風
      windRaf: 0, windLast: 0,
      base: 16,                   // 葉片基準字級 px（layout 設定），樹冠擺動幅度以它為單位
      gusting: false,             // 樹冠中央正吹著強陣風（每陣強風只吹落一次葉子）
      drifts: 0                   // 飄在空中的落葉數
    };
    const windRng = mulberry32(CANOPY_SEED ^ 0x5eed);
    layer.setAttribute('data-reduced', st.reduced ? '1' : '0');

    /* ----------------------------------------------------------- 顏色 */

    /** 讀目前顏色並加透明度（解析不了時退回預設色） */
    function alpha(key, a) { return withAlpha(st.colors[key], a, DEFAULT_COLORS[key]); }

    /* ----------------------------------------------------------- 尺寸 */

    function resize(W, H) {
      W = Math.round(W); H = Math.round(H);
      // 容器被藏起來（display:none）時葉子量到的尺寸都是 0，這段期間排出來的位置不能用；
      // 忘掉舊尺寸，重新顯示時（即使大小沒變）才會整個重排
      if (!W || !H) { st.W = 0; st.H = 0; return; }
      const dpr = clamp(win.devicePixelRatio || 1, 1, 3);
      if (W === st.W && H === st.H && dpr === st.dpr) return;
      st.W = W; st.H = H; st.dpr = dpr;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
      bg.width = canvas.width; bg.height = canvas.height;
      st.geo = computeGeo(W, H);
      st.colors = readColors(container, win);
      paintStatic();
      layout(false);
      st.fullRender = true;
      render(nowMs());
      startWind();
    }
    /** 以 clientWidth/Height（padding box）量，與 inset:0 的畫布對齊 */
    function measureAndResize() {
      if (st.destroyed) return;
      resize(container.clientWidth, container.clientHeight);
    }

    let ro = null;
    if (typeof win.ResizeObserver === 'function') {
      try {
        ro = new win.ResizeObserver(() => measureAndResize());
        ro.observe(container);
      } catch (e) { ro = null; }
    }
    if (!ro) win.addEventListener('resize', measureAndResize);

    // DPR 改變（視窗搬到另一個螢幕、縮放）時 ResizeObserver 不一定會觸發，另外監聽
    let dprMq = null;
    function onDprChange() { if (st.destroyed) return; measureAndResize(); watchDpr(); }
    function watchDpr() {
      if (typeof win.matchMedia !== 'function') return;
      try {
        if (dprMq) mqOff(dprMq, onDprChange);
        dprMq = win.matchMedia('(resolution: ' + (win.devicePixelRatio || 1) + 'dppx)');
        mqOn(dprMq, onDprChange);
      } catch (e) { dprMq = null; }
    }
    watchDpr();

    // 系統「減少動畫」設定改變時跟著切換（除非程式已明確指定）
    function onRmChange(ev) {
      if (st.destroyed || st.reducedOverride) return;
      applyReducedMotion(!!(ev && ev.matches));
    }
    mqOn(rmMq, onRmChange);

    // 網頁字型（楷書、台羅用的拉丁字）載入後字寬會變：重量一次、立即重排，免得葉子互相蓋住
    const fontSet = doc.fonts && typeof doc.fonts.addEventListener === 'function' ? doc.fonts : null;
    function onFontsLoaded() { if (!st.destroyed) layout(false); }
    if (fontSet) {
      fontSet.addEventListener('loadingdone', onFontsLoaded);
      if (fontSet.ready && typeof fontSet.ready.then === 'function') fontSet.ready.then(onFontsLoaded, () => undefined);
    }

    measureAndResize();

    /* ------------------------------------------------- 靜態背景（離屏） */

    function paintStatic() {
      const g = st.geo, col = st.colors, c = bctx;
      if (!g || !c) return;
      c.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
      c.clearRect(0, 0, g.W, g.H);

      // 地面：下方淡色地帶 + 柔和的地平線 + 樹下陰影
      c.fillStyle = alpha('ground', 0.16);
      c.fillRect(0, g.groundY, g.W, g.H - g.groundY);
      const lineGrad = c.createLinearGradient(0, 0, g.W, 0);
      lineGrad.addColorStop(0, alpha('ground', 0));
      lineGrad.addColorStop(0.12, alpha('ground', 0.9));
      lineGrad.addColorStop(0.88, alpha('ground', 0.9));
      lineGrad.addColorStop(1, alpha('ground', 0));
      c.strokeStyle = lineGrad; c.lineWidth = Math.max(2, g.H * 0.004); c.lineCap = 'round';
      c.beginPath(); c.moveTo(0, g.groundY); c.lineTo(g.W, g.groundY); c.stroke();
      c.fillStyle = alpha('ground', 0.45);
      c.beginPath(); c.ellipse(g.cx, g.groundY + 1, g.rx * 0.9, Math.max(4, g.H * 0.018), 0, 0, Math.PI * 2); c.fill();

      // 樹冠底色（幾個圓瓣聯集成的茶欉輪廓）
      c.fillStyle = col['canopy-1'];
      for (const L of CANOPY_LOBES) {
        c.beginPath();
        c.ellipse(g.cx + L.u * g.rx, g.cy + L.v * g.ry, L.a * g.rx, L.b * g.ry, 0, 0, Math.PI * 2);
        c.fill();
      }

      // 樹幹（上窄下寬、略帶弧度）與枝條；畫在底色之上、筆觸之下，枝條會從葉隙間露出
      const tw = g.trunkW, tTop = g.cy + g.ry * 0.45, tBot = g.groundY + 2;
      c.fillStyle = col.trunk;
      c.beginPath();
      c.moveTo(g.cx - tw * 0.78, tBot);
      c.quadraticCurveTo(g.cx - tw * 0.52, (tTop + tBot) / 2, g.cx - tw * 0.42, tTop);
      c.lineTo(g.cx + tw * 0.42, tTop);
      c.quadraticCurveTo(g.cx + tw * 0.52, (tTop + tBot) / 2, g.cx + tw * 0.78, tBot);
      c.closePath(); c.fill();
      c.strokeStyle = col.trunk; c.lineCap = 'round';
      const branches = [
        [-0.62, -0.02, -0.35, 0.35], [-0.30, -0.48, -0.2, 0.0], [0.04, -0.66, 0.0, -0.2],
        [0.36, -0.42, 0.25, 0.0], [0.64, 0.02, 0.4, 0.35]
      ];
      for (const b of branches) {
        c.lineWidth = tw * 0.3;
        c.beginPath();
        c.moveTo(g.cx, tTop + tw * 0.2);
        c.quadraticCurveTo(g.cx + b[2] * g.rx, g.cy + b[3] * g.ry, g.cx + b[0] * g.rx, g.cy + b[1] * g.ry);
        c.stroke();
      }

      // 樹冠筆觸：許多小葉形橢圓，上方偏亮、下方偏暗；靠近底部較稀疏，讓枝條露出
      const rng = mulberry32(CANOPY_SEED);
      const unit = clamp(Math.min(g.rx, g.ry) * 0.075, 8, 26);
      const count = clamp(Math.round((Math.PI * g.rx * g.ry) / (unit * unit * 0.85)), 240, 1500);
      const greens = [col['canopy-1'], col['canopy-2'], col['canopy-3']];
      let drawn = 0, tries = 0;
      while (drawn < count && tries < count * 6) {
        tries++;
        const u = (rng() * 2 - 1) * 1.02, v = (rng() * 2 - 1) * 1.02;
        if (!inCanopyNorm(u, v)) continue;
        if (v > 0.55 && rng() < 0.45) continue;           // 底部留空隙
        const light = (0.5 - v * 0.5) + (rng() - 0.5) * 0.55; // 越上面越亮
        const color = light > 0.72 ? greens[2] : light > 0.36 ? greens[1] : greens[0];
        const rxs = unit * (0.5 + rng() * 0.5), rys = rxs * (0.38 + rng() * 0.14);
        c.fillStyle = color;
        c.beginPath();
        c.ellipse(g.cx + u * g.rx, g.cy + v * g.ry, rxs, rys, rng() * Math.PI, 0, Math.PI * 2);
        c.fill();
        drawn++;
      }
      // 頂部一點柔光
      const glow = c.createRadialGradient(g.cx - g.rx * 0.25, g.cy - g.ry * 0.5, 0, g.cx - g.rx * 0.25, g.cy - g.ry * 0.5, g.rx * 0.7);
      glow.addColorStop(0, 'rgba(255,255,230,0.14)');
      glow.addColorStop(1, 'rgba(255,255,230,0)');
      c.fillStyle = glow;
      c.beginPath(); c.ellipse(g.cx, g.cy, g.rx * 1.02, g.ry * 1.02, 0, 0, Math.PI * 2); c.fill();
    }

    /* ------------------------------------------------- 動態部分：壺與杯 */

    /** 茶壺變換：k 為傾倒程度 0..1；倒茶時抬高並逆時針旋轉（壺嘴朝左下的茶杯） */
    function potMatrix(k) {
      const p = st.geo.pot, s = p.s;
      return {
        tx: p.x - 0.42 * s * k,
        ty: p.y - 0.78 * s * k,
        ang: -0.62 * k,
        pivot: { x: 0, y: -0.42 * s }
      };
    }
    function potPoint(m, lx, ly) {
      const dx = lx - m.pivot.x, dy = ly - m.pivot.y;
      const cs = Math.cos(m.ang), sn = Math.sin(m.ang);
      return { x: m.tx + m.pivot.x + dx * cs - dy * sn, y: m.ty + m.pivot.y + dx * sn + dy * cs };
    }
    /** 壺口在畫面上的位置（摘下的葉子飛向這裡） */
    function potMouth() {
      const s = st.geo.pot.s;
      return potPoint(potMatrix(st.pour), 0, -0.9 * s);
    }

    function drawPot(c, now) {
      const g = st.geo, col = st.colors, s = g.pot.s;
      const m = potMatrix(st.pour);
      // 葉子落進壺裡的小震動
      let bump = 0;
      if (st.bumpAt && now - st.bumpAt < 360) bump = Math.sin(Math.PI * (now - st.bumpAt) / 360);
      c.save();
      c.translate(m.tx + m.pivot.x, m.ty + m.pivot.y);
      c.rotate(m.ang);
      c.scale(1 + 0.07 * bump, 1 - 0.05 * bump);
      c.translate(-m.pivot.x, -m.pivot.y);

      // 壺底影子
      c.fillStyle = 'rgba(60,40,20,0.18)';
      c.beginPath(); c.ellipse(0, -0.02 * s, 0.42 * s, 0.07 * s, 0, 0, Math.PI * 2); c.fill();
      // 把手（右側）
      c.strokeStyle = col.pot; c.lineWidth = 0.09 * s; c.lineCap = 'round';
      c.beginPath(); c.arc(0.52 * s, -0.5 * s, 0.3 * s, -Math.PI / 2, Math.PI / 2); c.stroke();
      // 壺嘴（左側，往左上收尖）
      c.fillStyle = col.pot;
      c.beginPath();
      c.moveTo(-0.40 * s, -0.62 * s);
      c.quadraticCurveTo(-0.76 * s, -0.64 * s, -0.86 * s, -0.96 * s);
      c.lineTo(-0.72 * s, -0.96 * s);
      c.quadraticCurveTo(-0.66 * s, -0.62 * s, -0.36 * s, -0.40 * s);
      c.closePath(); c.fill();
      // 壺身
      c.beginPath(); c.ellipse(0, -0.42 * s, 0.54 * s, 0.41 * s, 0, 0, Math.PI * 2); c.fill();
      // 壺身陰影與反光
      c.fillStyle = 'rgba(0,0,0,0.16)';
      c.beginPath(); c.ellipse(0.12 * s, -0.3 * s, 0.4 * s, 0.26 * s, 0.3, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.22)';
      c.beginPath(); c.ellipse(-0.2 * s, -0.6 * s, 0.17 * s, 0.1 * s, -0.5, 0, Math.PI * 2); c.fill();
      // 壺蓋 + 蓋鈕（有葉子時蓋子微微掀起）
      const lidLift = (st.potLeaves > 0 ? 0.04 * s : 0) + bump * 0.05 * s;
      c.fillStyle = col.pot;
      c.beginPath(); c.ellipse(0, -0.80 * s - lidLift, 0.31 * s, 0.09 * s, 0, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(0, -0.92 * s - lidLift, 0.07 * s, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.18)';
      c.beginPath(); c.ellipse(-0.08 * s, -0.83 * s - lidLift, 0.16 * s, 0.035 * s, 0, 0, Math.PI * 2); c.fill();
      // 壺裡的葉子：從蓋緣探出幾片小葉
      if (st.potLeaves > 0) {
        c.fillStyle = col['canopy-3'];
        const n = Math.min(3, st.potLeaves);
        for (let i = 0; i < n; i++) {
          const x = (-0.18 + i * 0.18) * s;
          c.beginPath(); c.ellipse(x, -0.80 * s - lidLift * 0.5, 0.075 * s, 0.03 * s, -0.5 + i * 0.5, 0, Math.PI * 2); c.fill();
        }
      }
      c.restore();
    }

    function drawCup(c) {
      const g = st.geo, col = st.colors, cup = g.cup, k = cup.c;
      c.save();
      c.translate(cup.x, cup.y);
      // 杯托
      c.fillStyle = col.cup;
      c.beginPath(); c.ellipse(0, -0.03 * k, 0.8 * k, 0.14 * k, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(60,40,20,0.14)';
      c.beginPath(); c.ellipse(0, -0.03 * k, 0.8 * k, 0.14 * k, 0, 0, Math.PI); c.fill();
      // 杯把（右側）
      c.strokeStyle = col.cup; c.lineWidth = 0.09 * k; c.lineCap = 'round';
      c.beginPath(); c.arc(0.58 * k, -0.45 * k, 0.2 * k, -Math.PI / 2, Math.PI / 2); c.stroke();
      c.strokeStyle = 'rgba(60,40,20,0.18)'; c.lineWidth = 0.03 * k;
      c.beginPath(); c.arc(0.58 * k, -0.45 * k, 0.23 * k, -Math.PI / 2, Math.PI / 2); c.stroke();
      // 杯身（上寬下窄）
      c.fillStyle = col.cup;
      c.beginPath();
      c.moveTo(-0.52 * k, -0.78 * k);
      c.lineTo(0.52 * k, -0.78 * k);
      c.quadraticCurveTo(0.5 * k, -0.12 * k, 0.36 * k, -0.04 * k);
      c.lineTo(-0.36 * k, -0.04 * k);
      c.quadraticCurveTo(-0.5 * k, -0.12 * k, -0.52 * k, -0.78 * k);
      c.closePath(); c.fill();
      c.fillStyle = 'rgba(60,40,20,0.10)';
      c.beginPath();
      c.moveTo(0.2 * k, -0.78 * k); c.lineTo(0.52 * k, -0.78 * k);
      c.quadraticCurveTo(0.5 * k, -0.12 * k, 0.36 * k, -0.04 * k);
      c.lineTo(0.1 * k, -0.04 * k); c.closePath(); c.fill();
      // 杯口與杯中茶水
      c.fillStyle = col.cup;
      c.beginPath(); c.ellipse(0, -0.78 * k, 0.52 * k, 0.14 * k, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(60,40,20,0.22)';
      c.beginPath(); c.ellipse(0, -0.78 * k, 0.44 * k, 0.10 * k, 0, 0, Math.PI * 2); c.fill();
      if (st.cupLevel > 0) {
        c.fillStyle = alpha('tea', 0.35 + 0.65 * st.cupLevel);
        c.beginPath(); c.ellipse(0, -0.78 * k, 0.44 * k * (0.6 + 0.4 * st.cupLevel), 0.10 * k * (0.6 + 0.4 * st.cupLevel), 0, 0, Math.PI * 2); c.fill();
        c.fillStyle = 'rgba(255,255,255,0.25)';
        c.beginPath(); c.ellipse(-0.12 * k, -0.8 * k, 0.14 * k, 0.03 * k, 0, 0, Math.PI * 2); c.fill();
      }
      c.restore();
    }

    /** 從壺嘴到杯口的茶水柱 */
    function drawStream(c) {
      if (st.stream <= 0) return;
      const g = st.geo, col = st.colors, s = g.pot.s;
      const m = potMatrix(st.pour);
      const tip = potPoint(m, -0.8 * s, -0.95 * s);
      const target = { x: g.cup.x, y: g.cup.y - 0.78 * g.cup.c };
      c.save();
      c.globalAlpha = st.stream;
      c.strokeStyle = col.tea; c.lineCap = 'round'; c.lineWidth = 0.055 * s;
      c.beginPath();
      c.moveTo(tip.x, tip.y);
      c.quadraticCurveTo(tip.x - 0.06 * s, tip.y + (target.y - tip.y) * 0.4, target.x, target.y);
      c.stroke();
      // 落點的小水花
      c.fillStyle = alpha('tea', 0.55);
      c.beginPath(); c.ellipse(target.x, target.y, 0.1 * s, 0.035 * s, 0, 0, Math.PI * 2); c.fill();
      c.restore();
    }

    /* ---------------------------------------------------------- 蒸氣 */

    function spawnSteam(dt, interval, rate) {
      st.steamAcc += dt;
      const cup = st.geo.cup, k = cup.c;
      while (st.steamAcc >= interval) {
        st.steamAcc -= interval * (0.7 + Math.random() * 0.6);
        if (st.particles.length > 48) break;
        for (let i = 0; i < rate; i++) {
          st.particles.push({
            x: cup.x + (Math.random() - 0.5) * 0.5 * k,
            y: cup.y - 0.86 * k,
            vy: -(0.9 + Math.random() * 0.6) * k,
            r0: 0.07 * k, r1: (0.22 + Math.random() * 0.14) * k,
            phase: Math.random() * Math.PI * 2,
            age: 0, life: 1.7 + Math.random() * 0.9
          });
        }
      }
    }

    function updateSteam(dt) {
      const k = st.geo.cup.c;
      for (let i = st.particles.length - 1; i >= 0; i--) {
        const p = st.particles[i];
        p.age += dt;
        if (p.age >= p.life) { st.particles.splice(i, 1); continue; }
        p.y += p.vy * dt;
        p.x += Math.sin(p.age * 2.6 + p.phase) * 0.28 * k * dt;
      }
    }

    function drawSteam(c) {
      const col = st.colors;
      if (st.reduced) {
        // 減少動畫：用三道靜態的蒸氣曲線表示「茶泡好了」
        if (!st.steamIdle) return;
        const cup = st.geo.cup, k = cup.c;
        c.save();
        c.strokeStyle = alpha('steam', 0.6); c.lineWidth = Math.max(1.5, 0.06 * k); c.lineCap = 'round';
        for (let i = -1; i <= 1; i++) {
          const x = cup.x + i * 0.22 * k, y0 = cup.y - 1.0 * k;
          c.beginPath();
          c.moveTo(x, y0);
          c.bezierCurveTo(x - 0.18 * k, y0 - 0.35 * k, x + 0.18 * k, y0 - 0.65 * k, x, y0 - (1.0 + 0.15 * Math.abs(i)) * k);
          c.stroke();
        }
        c.restore();
        return;
      }
      if (!st.particles.length) return;
      c.save();
      c.fillStyle = col.steam;
      for (const p of st.particles) {
        const t = p.age / p.life;
        const r = p.r0 + (p.r1 - p.r0) * t;
        c.globalAlpha = Math.sin(Math.PI * t) * 0.42;
        c.beginPath(); c.arc(p.x, p.y, r, 0, Math.PI * 2); c.fill();
        c.globalAlpha = Math.sin(Math.PI * t) * 0.25;
        c.beginPath(); c.arc(p.x, p.y, r * 1.7, 0, Math.PI * 2); c.fill();
      }
      c.restore();
    }

    /** 閒置蒸氣會畫到的範圍（杯子上方）：只重畫這一塊，省下整張畫布的拷貝 */
    function steamRegion() {
      const g = st.geo, cup = g.cup, k = cup.c;
      const x0 = Math.floor(clamp(cup.x - 1.9 * k, 0, g.W));
      const y0 = Math.floor(clamp(cup.y - 5.8 * k, 0, g.H));
      const x1 = Math.ceil(clamp(cup.x + 1.9 * k, 0, g.W));
      const y1 = Math.ceil(clamp(cup.y + 0.4 * k, 0, g.H));
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }

    /* -------------------------------------------------------- 主迴圈 */

    /**
     * 重畫畫布。region 給了（且不需要整張重畫）就只清除並重畫那個矩形：
     * 先把離屏背景對應的那塊貼回來，再把壺、杯、蒸氣畫在裁切區內。
     */
    function render(now, region) {
      if (!st.geo || !ctx) return;
      const g = st.geo;
      ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
      let clipped = false;
      if (region && !st.fullRender && region.w > 0 && region.h > 0) {
        ctx.save();
        ctx.beginPath(); ctx.rect(region.x, region.y, region.w, region.h); ctx.clip();
        ctx.clearRect(region.x, region.y, region.w, region.h);
        ctx.drawImage(bg,
          region.x * st.dpr, region.y * st.dpr, region.w * st.dpr, region.h * st.dpr,
          region.x, region.y, region.w, region.h);
        clipped = true;
      } else {
        ctx.clearRect(0, 0, g.W, g.H);
        ctx.drawImage(bg, 0, 0, g.W, g.H);
        st.fullRender = false;
      }
      drawCup(ctx);
      drawStream(ctx);
      drawPot(ctx, now);
      drawSteam(ctx);
      if (clipped) ctx.restore();
    }

    /** 立刻排一幀（有事要動時）；會取消等待中的閒置計時器 */
    function wake() {
      if (st.destroyed || st.rafId) return;
      if (st.idleTimer) { win.clearTimeout(st.idleTimer); st.idleTimer = 0; }
      st.rafId = raf(tick);
    }
    /** 閒置蒸氣：約 30fps 就夠，用計時器隔 33ms 再排一幀，不佔滿 60fps 的 rAF */
    function scheduleIdle() {
      if (st.destroyed || st.rafId || st.idleTimer) return;
      st.idleTimer = win.setTimeout(() => { st.idleTimer = 0; wake(); }, 33);
    }

    function tick(now) {
      st.rafId = 0;
      if (st.destroyed) return;
      const bumping = !!(st.bumpAt && now - st.bumpAt < 360);
      const idleOnly = !st.brew && !bumping;   // 只有閒置蒸氣在動：低頻率、只重畫杯子上方
      const dt = st.lastT ? clamp((now - st.lastT) / 1000, 0, 0.05) : 0.016;
      st.lastT = now;
      let busy = false;

      if (st.brew) {
        const t = clamp((now - st.brew.start) / st.brew.dur, 0, 1);
        // 0–22% 傾壺、22–78% 倒茶、78–100% 放回
        st.pour = t < 0.22 ? smooth(t / 0.22) : t < 0.78 ? 1 : 1 - smooth((t - 0.78) / 0.22);
        st.stream = (t > 0.2 && t < 0.8) ? clamp(Math.min((t - 0.2) / 0.06, (0.8 - t) / 0.06), 0, 1) : 0;
        st.cupLevel = clamp((t - 0.24) / 0.5, 0, 1);
        if (t > 0.4) spawnSteam(dt, 0.07, 1);
        busy = true;
        if (t >= 1) finishBrew();
      } else if (st.steamIdle && !st.reduced) {
        spawnSteam(dt, 0.42, 1);
        busy = true;
      }

      updateSteam(dt);
      if (st.particles.length) busy = true;
      if (bumping) busy = true;

      render(now, idleOnly ? steamRegion() : null);
      if (!busy) st.lastT = 0;
      else if (idleOnly) scheduleIdle();
      else st.rafId = raf(tick);
    }

    function finishBrew() {
      const b = st.brew;
      st.brew = null;
      st.pour = 0; st.stream = 0; st.cupLevel = 1;
      st.steamIdle = true;            // 泡好之後維持閒置蒸氣，直到下一次摘葉
      st.potLeaves = 0;               // 葉子已泡成茶
      st.fullRender = true;           // 壺已放回原位，下一幀整張重畫一次
      if (b) b.resolve();
    }

    /* ----------------------------------------------------------- 葉片 */

    function makeLeaf(word) {
      const id = String(word.id);
      const el = doc.createElement('div');
      el.className = 'xb-leaf';
      el.setAttribute('data-id', id);
      el.setAttribute('role', 'img');
      const sway = doc.createElement('div');
      sway.className = 'xb-leaf-sway';
      const body = doc.createElement('div');
      body.className = 'xb-leaf-body';
      sway.appendChild(body);
      el.appendChild(sway);
      layer.appendChild(el);
      // placed：已經在樹上有位置（FLIP 只對這種葉子做）；overflow：塞不下暫時藏起來
      const h = hashStr(id), hw = hashStr(id + '~wind');
      const lf = {
        id, word, el, sway, body, w: 0, h: 0, x: 0, y: 0, hidden: false, overflow: false, placed: false,
        seq: 0, order: 0, flip: null,
        rot: -11 + (h % 1000) / 1000 * 14,          // 每片固定的傾斜角 −11°～+3°
        theta0: ((h >>> 10) % 360) * Math.PI / 180, // 每片在螺旋上的起始方向
        inkKey: ['leaf-ink', 'ink-2', 'ink-3', 'ink-4'][(h >>> 4) % 4],
        bgKey: 'leaf-' + (1 + (h >>> 7) % 3),      // 底色也固定（跟排名走的話每長一片新葉，全部葉子都會換色）
        size: 1,                                    // 字級倍數（layout 設定），決定葉子多重、風吹得動多少
        gust: null,                                 // 這片葉子感受到的風（0..1，有慣性地跟著陣風）
        flFreq: 0.55 + (hw % 500) / 1000,           // 自己抖動的頻率 0.55～1.05 Hz
        flPhase: ((hw >>> 9) % 1000) / 1000 * Math.PI * 2
      };
      body.style.setProperty('--_rot', lf.rot.toFixed(1) + 'deg');
      fillLeafText(lf);
      st.leaves.set(id, lf);
      return lf;
    }

    function fillLeafText(lf) {
      const w = lf.word;
      const tw = (w.tw || w.input || '').toString();
      const tailo = (w.tailo || '').toString();
      const input = (w.input || '').toString();
      lf.body.textContent = '';
      const twEl = doc.createElement('span'); twEl.className = 'xb-leaf-tw'; twEl.textContent = tw;
      const tlEl = doc.createElement('span'); tlEl.className = 'xb-leaf-tailo'; tlEl.textContent = tailo;
      lf.body.appendChild(twEl);
      if (tailo) lf.body.appendChild(tlEl);
      if (input && input !== tw) {
        const inEl = doc.createElement('span'); inEl.className = 'xb-leaf-input'; inEl.textContent = input;
        lf.body.appendChild(inEl);
      }
      lf.el.setAttribute('aria-label', tw + (tailo ? '（' + tailo + '）' : '') + (input && input !== tw ? '，原輸入：' + input : ''));
    }

    function hideLeaf(lf) { lf.hidden = true; lf.el.setAttribute('data-hidden', '1'); }
    function showLeaf(lf) { lf.hidden = false; lf.el.removeAttribute('data-hidden'); }

    /** 依 words 順序列出葉子（同一 id 只取一次，免得自己跟自己相撞） */
    function orderedLeaves() {
      const seen = new Set();
      const out = [];
      for (const w of st.words) {
        const id = String(w.id);
        const lf = st.leaves.get(id);
        if (lf && !seen.has(id)) { seen.add(id); out.push(lf); }
      }
      return out;
    }

    /** 由新到舊：createdAt 大的在前；相同時晚 sprout 的在前；再依 words 順序 */
    function rankedLeaves() {
      const leaves = orderedLeaves();
      leaves.forEach((lf, i) => { lf.order = i; });
      const t = (lf) => { const v = Number(lf.word && lf.word.createdAt); return isFinite(v) ? v : 0; };
      return leaves.sort((a, b) => (t(b) - t(a)) || (b.seq - a.seq) || (a.order - b.order));
    }

    /** 第 rank 新的葉子的字級倍數 */
    function rankSize(rank) {
      return RANK_MIN + (RANK_MAX - RANK_MIN) * Math.exp(-rank / RANK_DECAY);
    }

    /**
     * 文字雲排版：
     *   1. 依新舊排名給每片葉子字級倍數（越新越大）
     *   2. 估一個整體縮放 S，讓總面積大約放得進樹冠
     *   3. 由新到舊，從樹冠中心沿橢圓螺旋往外找第一個不重疊、四角都在樹冠內的位置
     *   4. 有葉子放不下就把 S 縮小再排；縮到 FIT_MIN 仍放不下，最舊放不下的那些先藏起來
     *   5. animate 為 true 時，原本就在樹上的葉子用 FLIP 從舊位置／舊大小滑到新的
     */
    function layout(animate) {
      const g = st.geo;
      if (!g) return;
      const ranked = rankedLeaves();
      const n = ranked.length;
      // 以容器短邊的 4.5% 為基準字級（1080p 投影約 30px）
      const base = clamp(Math.min(g.W, g.H) * 0.045, 13, 34);
      layer.style.setProperty('--xb-leaf-base', base + 'px');
      st.base = base;
      if (!n) return;

      // 記下舊的位置與大小，給 FLIP 用（先停掉上一輪還沒跑完的 FLIP，量到的才是真正的位置）
      for (const lf of ranked) {
        if (lf.flip) { try { lf.flip.cancel(); } catch (e) { /* 忽略 */ } lf.flip = null; }
        lf.prev = lf.placed && !lf.overflow ? { x: lf.x, y: lf.y, w: lf.w, h: lf.h } : null;
      }

      ranked.forEach((lf, r) => { lf.size = rankSize(r); lf.el.style.fontSize = lf.size.toFixed(3) + 'em'; });

      // 初估：以 S=1 量一次總面積，對照樹冠面積的 55%
      const inner = g.inner;
      layer.style.setProperty('--xb-leaf-scale', '1');
      let total = 0;
      for (const lf of ranked) total += lf.el.offsetWidth * lf.el.offsetHeight;
      const usable = Math.PI * inner.rx * inner.ry * 0.55;
      let S = clamp(total > 0 ? Math.sqrt(usable / total) : 1, FIT_MIN, 1);

      let result = null;
      for (let attempt = 0; attempt < FIT_ATTEMPTS; attempt++) {
        layer.style.setProperty('--xb-leaf-scale', S.toFixed(3));
        result = placeCloud(ranked, inner, base * S);
        if (!result.failed || S <= FIT_MIN + 1e-6) break;
        // 失敗的越多縮越快
        S = Math.max(FIT_MIN, S * (result.failed > n * 0.2 ? 0.84 : 0.92));
      }

      ranked.forEach((lf, r) => {
        const p = result.pos[r];
        lf.w = p.w; lf.h = p.h;
        const wasOverflow = lf.overflow;
        lf.overflow = !p.ok;
        if (lf.overflow) lf.el.setAttribute('data-overflow', '1'); else lf.el.removeAttribute('data-overflow');
        // 塞不下的葉子也要清掉舊的 data-newest（原本最新的一片被擠到藏起來時不能留著）
        const newest = r === 0;
        if (newest) lf.el.setAttribute('data-newest', '1'); else lf.el.removeAttribute('data-newest');
        if (!p.ok) return;
        lf.x = p.x; lf.y = p.y;
        lf.el.style.left = (p.x - p.w / 2).toFixed(1) + 'px';
        lf.el.style.top = (p.y - p.h / 2).toFixed(1) + 'px';
        lf.el.style.zIndex = String(n - r);                 // 越新的疊在越上面
        lf.body.style.setProperty('--_bg', newest ? st.colors['leaf-new'] : st.colors[lf.bgKey]);
        lf.body.style.setProperty('--_ink', newest ? st.colors['ink-new'] : st.colors[lf.inkKey]);
        if (animate && !st.reduced && lf.prev && !wasOverflow && !lf.hidden) flipFrom(lf, lf.prev);
        lf.placed = true;
      });
    }

    /** 從舊位置／舊大小平滑過渡到現在的位置（transform 只在過場期間存在） */
    function flipFrom(lf, prev) {
      const dx = prev.x - lf.x, dy = prev.y - lf.y;
      const k = lf.w > 0 ? prev.w / lf.w : 1;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(k - 1) < 0.01) return;
      const anim = animate(lf.el, [
        { transform: 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px) scale(' + k.toFixed(3) + ')' },
        { transform: 'translate(0px,0px) scale(1)' }
      ], { duration: FLIP_MS, easing: 'cubic-bezier(.25,.8,.3,1)' });
      if (!anim) return;
      lf.flip = anim;
      waitAnim(anim).then(() => { if (lf.flip === anim) lf.flip = null; });
    }

    /**
     * 依排名把葉子放進樹冠：回傳 { pos: [{x,y,w,h,ok}]（與 ranked 同順序）, failed: 放不下的數量 }
     * 碰撞框用「旋轉後（含風吹的角度）的外接矩形」，所以葉子被風吹斜也不會互相蓋住。
     */
    function placeCloud(ranked, inner, fontPx) {
      // 先一次量完（寫完字級後只觸發一次 reflow）
      const sizes = ranked.map(lf => ({ w: lf.el.offsetWidth, h: lf.el.offsetHeight }));
      const gap = Math.max(1, fontPx * 0.08);
      const placed = [];          // 已放好的碰撞框 {l,t,r,b}
      const pos = [];
      let failed = 0;
      const R = Math.max(inner.rx, inner.ry);
      for (let r = 0; r < ranked.length; r++) {
        const lf = ranked[r], s = sizes[r];
        const k = windWeight(lf.size);
        const a = Math.abs(lf.rot) + k * (WIND_LEAN_DEG + WIND_FLUTTER_DEG);
        const rad = a * Math.PI / 180, cs = Math.cos(rad), sn = Math.sin(rad);
        const bw = s.w * cs + s.h * sn, bh = s.w * sn + s.h * cs;   // 旋轉後外接矩形
        const hw = bw / 2 + gap / 2, hh = bh / 2 + gap / 2;
        const spot = r === 0 ? tryAt(inner.cx, inner.cy) : spiralSearch(lf.theta0);
        if (spot) {
          placed.push({ l: spot.x - hw, t: spot.y - hh, r: spot.x + hw, b: spot.y + hh });
          pos.push({ x: spot.x, y: spot.y, w: s.w, h: s.h, ok: true });
        } else {
          failed++;
          pos.push({ x: inner.cx, y: inner.cy, w: s.w, h: s.h, ok: false });
        }

        function tryAt(x, y) {
          if (!boxInEllipse(x, y, hw, hh, inner)) return null;
          const l = x - hw, t = y - hh, rr = x + hw, b = y + hh;
          for (const q of placed) {
            if (l < q.r && rr > q.l && t < q.b && b > q.t) return null;
          }
          return { x, y };
        }
        /** 橢圓阿基米德螺旋：ρ（0→1，樹冠的相對半徑）隨角度線性變大 */
        function spiralSearch(theta0) {
          const turnGap = 0.035;                       // 每繞一圈 ρ 增加多少
          const pxStep = Math.max(3, fontPx * 0.35);   // 沿螺旋每步大約走幾 px
          let theta = 0, rho = 0.02;
          while (rho <= 1) {
            const x = inner.cx + rho * inner.rx * Math.cos(theta + theta0);
            const y = inner.cy + rho * inner.ry * Math.sin(theta + theta0);
            const hit = tryAt(x, y);
            if (hit) return hit;
            const dTheta = clamp(pxStep / (rho * R), 0.04, 0.6);
            theta += dTheta;
            rho += turnGap * dTheta / (Math.PI * 2);
          }
          return null;
        }
      }
      return { pos, failed };
    }

    /** 方框（中心 x,y、半寬 hw、半高 hh）的四個角是否都在橢圓內 */
    function boxInEllipse(x, y, hw, hh, e) {
      if (e.rx <= 0 || e.ry <= 0) return false;
      const X = Math.abs(x - e.cx) + hw, Y = Math.abs(y - e.cy) + hh;
      return (X * X) / (e.rx * e.rx) + (Y * Y) / (e.ry * e.ry) <= 1;
    }

    /** 追蹤一個 WAAPI 動畫，結束（或被取消）時 resolve，永不 reject */
    function waitAnim(anim) {
      if (!anim || !anim.finished || typeof anim.finished.then !== 'function') return Promise.resolve();
      st.anims.add(anim);
      const done = () => { st.anims.delete(anim); };
      return anim.finished.then(done, done);
    }
    function animate(el, keyframes, options) {
      try {
        if (typeof el.animate !== 'function') return null;
        return el.animate(keyframes, options);
      } catch (e) { return null; }
    }

    /* ----------------------------------------------------------- 風 */

    /** 這片葉子在風裡的位置：從左緣 0 到右緣 1（陣風依序吹到） */
    function windU(x) {
      const g = st.geo;
      return clamp((x - (g.cx - g.rx)) / (2 * g.rx), 0, 1);
    }

    /** 每一幀：算出每片葉子感受到的風，寫進 transform（只動 transform，不觸發重排） */
    function windTick(now) {
      st.windRaf = 0;
      if (st.destroyed || st.reduced) return;
      const t = now / 1000;
      const dt = st.windLast ? clamp(t - st.windLast, 0, 0.1) : 0;
      st.windLast = t;
      if (st.geo && st.W) {
        for (const lf of st.leaves.values()) {
          if (lf.hidden || lf.overflow || !lf.placed) continue;
          const here = gustAt(t - windU(lf.x) * WIND_TRAVEL_S);
          // 傾斜有慣性：大葉重、跟得慢（時間常數約 0.2～0.5 秒），陣風來時不會整棵一起抽動
          const tau = 0.1 + 0.18 * lf.size;
          lf.gust = lf.gust == null || !dt ? here : lf.gust + (here - lf.gust) * (1 - Math.exp(-dt / tau));
          const k = windWeight(lf.size);
          const lean = 2 * lf.gust - 1;                         // −1 回彈 … 1 被壓向下風（右邊）
          const ph = 2 * Math.PI * lf.flFreq * t + lf.flPhase;
          const fl = (Math.sin(ph) + 0.35 * Math.sin(2.3 * ph + 1.1)) / 1.35;  // −1..1，不規則的抖
          const amp = 0.35 + 0.65 * lf.gust;                    // 風越大抖得越兇
          // 葉片本身的固定傾斜 rotate(var(--_rot)) 繞同一個中心，兩個角度直接相加
          const deg = k * (WIND_LEAN_DEG * lean + WIND_FLUTTER_DEG * amp * fl);
          // 擺動只看位置、不看葉子本身：同一處的葉子一起動，波浪由左往右傳過去
          const dx = WIND_SWAY * st.base * (2 * here - 1);
          const dy = -WIND_LIFT * st.base * here;
          lf.sway.style.transform = 'translate(' + dx.toFixed(2) + 'px,' + dy.toFixed(2) + 'px) rotate(' + deg.toFixed(2) + 'deg)';
        }
        // 強陣風吹過樹冠中央時，吹落一兩片小葉
        const mid = gustAt(t - 0.5 * WIND_TRAVEL_S);
        if (!st.gusting && mid > 0.78) {
          st.gusting = true;
          spawnDrift();
          if (windRng() < 0.5) spawnDrift();
        } else if (st.gusting && mid < 0.5) {
          st.gusting = false;
        }
      }
      // 樹被藏起來（量到 0）就先停；重新顯示時 resize() 會再開
      if (st.geo && st.W) st.windRaf = raf(windTick);
    }

    function startWind() {
      if (st.destroyed || st.reduced || st.windRaf) return;
      st.windLast = 0;
      st.windRaf = raf(windTick);
    }
    /** 停風：葉子回到固定傾斜角（CSS 的 rotate(var(--_rot))） */
    function stopWind() {
      if (st.windRaf) { caf(st.windRaf); st.windRaf = 0; }
      for (const lf of st.leaves.values()) { lf.sway.style.transform = ''; lf.gust = null; }
    }

    /** 一片小葉從樹冠上半部被吹落：往右下飄、邊飄邊翻面，最後淡出 */
    function spawnDrift() {
      const g = st.geo;
      if (!g || st.drifts >= DRIFT_MAX) return;
      let u = 0, v = 0, tries = 0;
      do { u = -0.9 + windRng() * 1.2; v = -0.85 + windRng() * 0.9; tries++; } while (!inCanopyNorm(u, v) && tries < 12);
      const size = clamp(Math.min(g.rx, g.ry) * 0.085, 9, 28);
      const x0 = g.cx + u * g.rx - size / 2, y0 = g.cy + v * g.ry - size / 4;
      const dist = g.W * (0.3 + windRng() * 0.35);
      const fall = g.H * (0.08 + windRng() * 0.18);
      const wob = size * (0.8 + windRng() * 1.2);
      const spin = (windRng() < 0.5 ? -1 : 1) * (200 + windRng() * 300);
      const flips = 1.6 + windRng() * 1.6;
      const el = doc.createElement('div');
      el.className = 'xb-drift';
      el.style.width = size.toFixed(1) + 'px';
      el.style.height = (size * 0.5).toFixed(1) + 'px';
      el.style.background = st.colors[windRng() < 0.5 ? 'canopy-3' : 'leaf-3'];
      driftLayer.appendChild(el);
      const frames = [], steps = 18;
      for (let i = 0; i <= steps; i++) {
        const p = i / steps;
        const x = x0 + dist * Math.pow(p, 0.85);
        const y = y0 + fall * p * p + wob * Math.sin(p * Math.PI * 2 * 1.3);
        const flip = 0.25 + 0.75 * Math.abs(Math.cos(p * Math.PI * flips));   // 翻面時變扁
        const op = p < 0.1 ? p / 0.1 * 0.9 : p > 0.7 ? 0.9 * (1 - p) / 0.3 : 0.9;
        frames.push({
          offset: p,
          transform: 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) rotate(' + (spin * p).toFixed(1) + 'deg) scale(1,' + flip.toFixed(3) + ')',
          opacity: op.toFixed(3)
        });
      }
      st.drifts++;
      const anim = animate(el, frames, { duration: 3200 + windRng() * 2000, easing: 'linear', fill: 'both' });
      waitAnim(anim).then(() => { st.drifts--; el.remove(); });
    }

    startWind();

    /* ----------------------------------------------- 公開動作（排隊） */

    let chain = Promise.resolve();
    function enqueue(task) {
      const run = chain.then(() => (st.destroyed ? undefined : task())).catch(() => undefined);
      chain = run;
      return run;
    }

    /** 同步整理葉片：補上缺的、移除多的、依傳入順序排列；不播動畫 */
    function reconcile(words) {
      const list = Array.isArray(words) ? words.filter(w => w && w.id != null) : [];
      const keep = new Set(list.map(w => String(w.id)));
      for (const [id, lf] of Array.from(st.leaves.entries())) {
        if (!keep.has(id)) { lf.el.remove(); st.leaves.delete(id); }
      }
      const seen = new Set();
      st.words = [];
      for (const w of list) {
        const id = String(w.id);
        if (seen.has(id)) continue;                 // 重複的 id 只留第一筆
        seen.add(id);
        const lf = st.leaves.get(id);
        if (!lf) makeLeaf(w);
        else if (lf.word !== w) { lf.word = w; fillLeafText(lf); }
        st.words.push(w);
      }
      layout(false);
    }

    async function doSprout(word) {
      if (!word || word.id == null) return;
      const id = String(word.id);
      let lf = st.leaves.get(id);
      if (lf && !lf.hidden) return;             // 已經在樹上
      if (!lf) { st.words.push(word); lf = makeLeaf(word); lf.seq = ++st.seq; }
      showLeaf(lf);
      layout(true);                             // 新葉排到中心，其他葉子往外滑、縮小
      if (st.reduced) return;
      const anim = animate(lf.el, [
        { transform: 'scale(0) rotate(-25deg)', opacity: 0 },
        { transform: 'scale(1.14) rotate(4deg)', opacity: 1, offset: 0.68 },
        { transform: 'scale(1) rotate(0deg)', opacity: 1 }
      ], { duration: 900, easing: 'cubic-bezier(.22,.9,.3,1)' });
      await waitAnim(anim);
    }

    /** 從葉片中心沿上拱的曲線飛進壺口的關鍵影格 */
    function flightKeyframes(lf, target) {
      const sx = lf.x, sy = lf.y, ex = target.x, ey = target.y;
      const dist = Math.hypot(ex - sx, ey - sy);
      const cpx = (sx + ex) / 2 + (ex - sx) * 0.08;
      const cpy = Math.min(sy, ey) - dist * 0.3 - 30;
      const frames = [], steps = 26;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps, mt = 1 - t;
        const x = mt * mt * sx + 2 * mt * t * cpx + t * t * ex;
        const y = mt * mt * sy + 2 * mt * t * cpy + t * t * ey;
        const sc = 1 - 0.86 * Math.pow(t, 1.35);
        const rot = -t * 170;
        const op = t < 0.86 ? 1 : 1 - (t - 0.86) / 0.14;
        frames.push({
          offset: t,
          transform: 'translate(' + (x - sx).toFixed(1) + 'px,' + (y - sy).toFixed(1) + 'px) rotate(' + rot.toFixed(1) + 'deg) scale(' + sc.toFixed(3) + ')',
          opacity: op.toFixed(3)
        });
      }
      return frames;
    }

    async function doPluck(ids) {
      const list = Array.isArray(ids) ? ids : [ids];
      const targets = [];
      const seen = new Set();
      for (const raw of list) {
        if (raw == null) continue;
        const id = String(raw);
        const lf = st.leaves.get(id);
        // 塞不下而藏起來的舊葉子不在樹上，就不飛了
        if (lf && !lf.hidden && !lf.overflow && !seen.has(id)) { seen.add(id); targets.push(lf); }
      }
      if (!targets.length) return;
      // 新的一輪：杯子清空、閒置蒸氣停止
      st.steamIdle = false; st.cupLevel = 0; st.particles.length = 0; st.steamAcc = 0;
      st.fullRender = true;
      render(nowMs());
      if (st.reduced || !st.geo) {
        targets.forEach(hideLeaf);
        st.potLeaves += targets.length;
        render(nowMs());
        return;
      }
      const mouth = potMouth();
      await Promise.all(targets.map((lf, i) => {
        // 飛行用相對位移：先停掉還在跑的換位過場（FLIP），並疊到最上層
        if (lf.flip) { try { lf.flip.cancel(); } catch (e) { /* 忽略 */ } lf.flip = null; }
        const savedZ = lf.el.style.zIndex;
        lf.el.style.zIndex = String(1000 + i);
        const anim = animate(lf.el, flightKeyframes(lf, mouth), {
          duration: 1200, delay: i * 120, easing: 'cubic-bezier(.42,0,.58,1)', fill: 'both'
        });
        return waitAnim(anim).then(() => {
          hideLeaf(lf);
          try { if (anim) anim.cancel(); } catch (e) { /* 忽略 */ }
          lf.el.style.zIndex = savedZ;
          st.potLeaves++;
          if (!st.reduced) st.bumpAt = nowMs();
          st.fullRender = true;
          wake();
        });
      }));
    }

    function doBrew() {
      return new Promise((resolve) => {
        if (!st.geo || st.reduced) {
          st.brew = { start: 0, dur: 1, resolve };
          finishBrew();
          render(nowMs());
          return;
        }
        st.brew = { start: nowMs(), dur: 2000, resolve };
        st.steamIdle = false;
        st.fullRender = true;
        wake();
      });
    }

    async function doRestore() {
      const hidden = Array.from(st.leaves.values()).filter(lf => lf.hidden);
      if (!hidden.length) return;
      hidden.forEach(showLeaf);
      if (st.reduced) return;
      // fill:'backwards'：延遲期間停在第一格（看不見），不會先閃出整片葉子
      await Promise.all(hidden.map((lf, i) => waitAnim(animate(lf.el, [
        { transform: 'scale(0) rotate(-20deg)', opacity: 0 },
        { transform: 'scale(1.08) rotate(2deg)', opacity: 1, offset: 0.7 },
        { transform: 'scale(1) rotate(0deg)', opacity: 1 }
      ], { duration: 700, delay: Math.min(i * 40, 240), easing: 'cubic-bezier(.22,.9,.3,1)', fill: 'backwards' }))));
    }

    function applyReducedMotion(flag) {
      st.reduced = !!flag;
      layer.setAttribute('data-reduced', st.reduced ? '1' : '0');
      st.fullRender = true;
      if (st.reduced) {
        stopWind();
        // 進行中的動畫直接跳到結尾（被吹落的小葉也會跟著結束、移除）
        for (const anim of Array.from(st.anims)) { try { anim.finish(); } catch (e) { /* 忽略 */ } }
        if (st.brew) finishBrew();
        st.particles.length = 0;
        st.bumpAt = 0;
        render(nowMs());
      } else {
        startWind();
        if (st.steamIdle) wake(); else render(nowMs());
      }
    }

    function destroy() {
      if (st.destroyed) return;
      st.destroyed = true;
      if (st.rafId) { caf(st.rafId); st.rafId = 0; }
      if (st.idleTimer) { win.clearTimeout(st.idleTimer); st.idleTimer = 0; }
      if (st.windRaf) { caf(st.windRaf); st.windRaf = 0; }
      if (ro) { try { ro.disconnect(); } catch (e) { /* 忽略 */ } ro = null; }
      else win.removeEventListener('resize', measureAndResize);
      mqOff(dprMq, onDprChange); dprMq = null;
      mqOff(rmMq, onRmChange);
      if (fontSet) fontSet.removeEventListener('loadingdone', onFontsLoaded);
      for (const anim of Array.from(st.anims)) { try { anim.cancel(); } catch (e) { /* 忽略 */ } }
      st.anims.clear();
      if (st.brew) { const b = st.brew; st.brew = null; b.resolve(); }
      st.leaves.clear();
      st.words = [];
      st.particles.length = 0;
      layer.remove();
      driftLayer.remove();
      canvas.remove();
    }

    const tree = {
      /** 同步整理葉片，不播動畫 */
      setWords(words) { try { reconcile(words); } catch (e) { /* 永不丟出 */ } },
      /** 長出一片新葉（約 900ms） */
      sprout(word) { return enqueue(() => doSprout(word)); },
      /** 摘下葉子飛進茶壺（約 1200ms，每片間隔 120ms） */
      pluck(wordIds) { return enqueue(() => doPluck(wordIds)); },
      /** 傾壺倒茶、蒸氣升起（約 2000ms），之後維持閒置蒸氣 */
      brew() { return enqueue(() => doBrew()); },
      /** 被摘的葉子在原錨點長回（約 700ms） */
      restore() { return enqueue(() => doRestore()); },
      /** 開關減少動畫；開啟時進行中的動畫立刻跳到結尾 */
      setReducedMotion(flag) {
        try { st.reducedOverride = true; applyReducedMotion(flag); } catch (e) { /* 永不丟出 */ }
      },
      destroy() { try { destroy(); } catch (e) { /* 永不丟出 */ } },
      /** 重新讀取顏色並重新排版（例如換主題後） */
      refresh() {
        try {
          if (st.destroyed || !st.geo) return;
          st.colors = readColors(container, win);
          paintStatic(); layout(false); st.fullRender = true; render(nowMs());
        } catch (e) { /* 永不丟出 */ }
      },
      getWords() { return st.words.slice(); },
      isReducedMotion() { return st.reduced; },
      get element() { return container; }
    };
    return tree;
  }

  const api = { create, DEFAULT_COLORS };
  root.XB = root.XB || {};
  root.XB.TeaTree = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
