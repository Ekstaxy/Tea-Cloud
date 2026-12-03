/*
 * XB.stageBrush — 投影幕左上角的毛筆字（stage.html 只放右半邊時）：右邊來了一首新歌，左邊影片那一塊的左上角
 * 把歌一句一句寫出來。一句拆成 2・2・3（像樓梯：前兩個字在左上，接著兩個字往右下一格，最後三個字再往右下一格），
 * 一筆一筆寫出來（不是從透明淡入），整句寫完停一下、散掉，再寫下一句；四句寫完就停。
 *
 * 筆畫：Hanzi Writer（js/hanzi-writer.min.js，MIT，放在專案裡）照 hanzi-writer-data 的筆畫一筆一筆畫。
 *   筆畫資料（Make Me a Hanzi，Arphic Public License，楷書的 AR PL UKai）不放在專案裡：每個字第一次要寫的時候
 *   從 jsDelivr 拿（DATA_VERSION 鎖版本，瀏覽器快取一年），4 秒拿不到、沒有這個字（佇、𪜶 之類的台語字）、
 *   Hanzi Writer 沒載到，那個字就改用楷書字型（LXGW WenKai TC，Google Fonts）由左上往右下刷出來（遮罩，不是淡入）。
 *   拿不到網路、出任何錯都不擋投影幕：最差就是全部用字型刷。
 *
 * 時間（BRUSH）：一個字 n 畫寫 charMs(n) 毫秒（筆畫之間 20 ms）；兩組之間停 200 ms；整句寫完停 1.4 秒，0.9 秒散掉，
 *   隔 0.3 秒寫下一句。一句大約 7 秒，一首約 28–30 秒（右邊歌紙一首放 30 秒，寫完再換）。寫到一半又來新的一首：這一句寫完不停、
 *   馬上散掉，換新的那首。減少動態：不寫、不散，每句直接用楷書字型放 6 秒。
 *
 * 什麼時候寫由 stage.html 決定（新的一首上歌紙時 write()；寫到一半又來新的一首：這一句寫完、散掉，從新的那首第一句開始；
 *   每句開始前問 deps.keep(key)，放定稿、歌被撤下就停）。換成全螢幕、分頁看不到時 stop()：馬上收掉，不接著寫。
 *
 * 純計算（Node 也能跑，test/stage-brush.test.js）：
 *   charsOf(han)                → 一句裡的漢字（標點、空白不算）
 *   groups(n)                   → [2, 2, 3] 之類（n 個字怎麼分組）
 *   layout(chars, W, H)         → { s, cells: [{ ch, g, i, x, y }] }：字的大小、每個字的位置（W×H 是影片那一塊）
 *   charMs(n) / speedFor(data)  → 一個字寫多久、給 Hanzi Writer 的 strokeAnimationSpeed
 *   dataUrl(ch) / wantsFetch(ch) → 筆畫資料的網址、這個字要不要去拿
 *   lineTimeline(strokes)       → 一句的時間表（每個字幾點開始、寫多久、什麼時候散、整句多久）
 * 瀏覽器：create(layer, deps) → { write(key, lines, opt), prefetch(lines), wind()（新歌要來了：這一句寫完就停）, stop(), loadChar(ch), busy(), key() }
 *   deps = { HanziWriter, fetch, reduced: () => bool, keep: (key) => bool, now }（都可以不給）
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
    strokeGap: 20,       // 筆畫之間（Hanzi Writer 的 delayBetweenStrokes）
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
    firstDelay: 1500,    // 開頁時第一首：歌紙開始浮現 1.5 秒後才寫
    dx: 1.0,             // 下一組往右移幾個字
    dy: 1.22,            // 下一組往下移幾個字
    minS: 40,
    maxS: 128,
  };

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

  /**
   * 字的大小與位置（W×H 是寫字那一塊，影片的大小）：第 g 組從 (x0 + g·dx·s, y0 + g·dy·s) 開始，組裡的字一個 s 寬。
   * s = clamp(min(0.50·W/寬幾個字, 0.62·H/高幾個字), 40, 128)，左上角留 max(16, 4.5% W)、max(12, 6% H)
   */
  function layout(chars, W, H) {
    const list = Array.isArray(chars) ? chars : charsOf(chars);
    const gs = groups(list.length);
    if (!gs.length || !(W > 0) || !(H > 0)) return { s: 0, cells: [], w: 0, h: 0 };
    const G = gs.length;
    let wU = 0;
    gs.forEach((len, g) => { wU = Math.max(wU, g * BRUSH.dx + len); });
    const hU = (G - 1) * BRUSH.dy + 1;
    const s = Math.round(clamp(Math.min(0.5 * W / wU, 0.62 * H / hU), BRUSH.minS, BRUSH.maxS));
    const x0 = Math.round(Math.max(16, 0.045 * W));
    const y0 = Math.round(Math.max(12, 0.06 * H));
    const cells = [];
    let k = 0;
    gs.forEach((len, g) => {
      for (let i = 0; i < len; i++) {
        cells.push({ ch: list[k++], g, i, x: Math.round(x0 + (g * BRUSH.dx + i) * s), y: Math.round(y0 + g * BRUSH.dy * s) });
      }
    });
    return { s, cells, w: Math.round(x0 + wU * s), h: Math.round(y0 + hU * s) };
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
  /**
   * 給 Hanzi Writer 的 strokeAnimationSpeed：它一畫寫 (筆畫長 + 600) / (3 × speed) 毫秒（長度是 1024 格的字框裡中線的長），
   * 讓整個字差不多寫 charMs(n)；1–12
   */
  function speedFor(data) {
    const meds = data && Array.isArray(data.medians) ? data.medians : [];
    const n = meds.length;
    if (!n) return 3;
    let total = 0;
    for (const m of meds) total += polyLen(m) + 600;
    const avail = Math.max(100, charMs(n) - (n - 1) * BRUSH.strokeGap);
    return clamp(total / (3 * avail), 1, 12);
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
    const HW = () => deps.HanziWriter || win.HanziWriter || null;
    const fetchFn = deps.fetch || (win.fetch ? win.fetch.bind(win) : null);
    const reduced = deps.reduced || (() => false);
    const keep = deps.keep || (() => true);
    const now = deps.now || (() => Date.now());
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    const cache = new Map();   // 字 → { p: Promise<data|null>, ok, at }
    const writers = new Set();
    let token = 0, running = false, cur = null, pending = null;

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

    function write(key, lines, opt) {
      if (!key || !Array.isArray(lines)) return false;
      if ((cur && cur.key === key) || (pending && pending.key === key)) return false;
      const job = {
        key,
        lines: lines.slice(0, 4).map((l) => charsOf(l && typeof l === 'object' ? l.han : l)).filter((c) => c.length),
        delay: Math.max(0, Number(opt && opt.delay) || 0),
      };
      if (!job.lines.length) return false;
      prefetch(lines);
      if (running) {
        pending = job;   // 這一句寫完、散掉就換這一首（只留最新的一首）
        return true;
      }
      run(job);
      return true;
    }

    async function run(job) {
      const my = ++token;
      running = true;
      cur = job;
      try {
        if (job.delay) {
          await sleep(job.delay);
          if (my !== token) return;
        }
        while (cur) {
          const lines = cur.lines;
          for (let li = 0; li < lines.length; li++) {
            if (my !== token || !keep(cur.key)) break;
            await writeLine(lines[li], my);
            if (my !== token || pending) break;
          }
          if (my !== token) return;
          cur = pending;
          pending = null;
        }
      } catch (e) {
        if (my === token) layer.replaceChildren();
      } finally {
        if (my === token) {
          running = false;
          cur = null;
        }
      }
    }

    async function writeLine(chars, my) {
      const W = layer.clientWidth, H = layer.clientHeight;
      if (!W || !H) return;
      const lay = layout(chars, W, H);
      const line = doc.createElement('div');
      line.className = 'brush-line';
      const ink = doc.createElement('div');
      ink.className = 'brush-ink';
      ink.style.setProperty('--brush-s', lay.s + 'px');
      const cells = lay.cells.map((c) => {
        const n = doc.createElement('div');
        n.className = 'brush-ch';
        n.style.cssText = `left:${c.x}px;top:${c.y}px;width:${lay.s}px;height:${lay.s}px`;
        ink.append(n);
        return n;
      });
      line.append(ink);
      // 筆畫資料：最多等 dataWait，拿不到的字用字型（字型也先載好，刷到一半不換字型）
      const datas = chars.map(() => null);
      const quiet = reduced();
      if (!quiet) {
        await Promise.race([
          Promise.all(chars.map((ch, i) => loadChar(ch).then((d) => { datas[i] = d; }))),
          sleep(BRUSH.dataWait),
        ]);
      }
      if (my !== token) return;
      const hw = HW();
      const useFont = chars.map((ch, i) => quiet || !hw || !datas[i]);
      const fontChars = chars.filter((ch, i) => useFont[i]).join('');
      if (fontChars && doc.fonts && doc.fonts.load) {
        await Promise.race([doc.fonts.load(`700 ${lay.s}px "LXGW WenKai TC"`, fontChars).catch(() => null), sleep(BRUSH.fontWait)]);
        if (my !== token) return;
      }
      layer.append(line);
      if (quiet) {
        // 減少動態：整句直接放上去，放一陣子就收
        chars.forEach((ch, i) => fontChar(cells[i], ch, false));
        await sleep(BRUSH.staticMs);
        if (my === token) line.remove();
        return;
      }
      for (let i = 0; i < chars.length; i++) {
        if (i > 0 && lay.cells[i].g !== lay.cells[i - 1].g) {
          await sleep(BRUSH.groupGap);
          if (my !== token) return;
        }
        if (useFont[i]) await fontChar(cells[i], chars[i], true);
        else await strokeChar(cells[i], chars[i], datas[i], lay.s, hw);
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
      for (const w of [...writers]) if (w._xbLine === line) { writers.delete(w); }
      if (my !== token) return;
      line.remove();
      await sleep(BRUSH.lineGap);
    }

    // 有筆畫資料：Hanzi Writer 一筆一筆畫（不先描外框、不先顯示整個字）
    function strokeChar(cell, ch, data, s, hw) {
      return new Promise((resolve) => {
        let done = false, w = null;
        const n = data.strokes.length;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(guard);
          resolve();
        };
        const guard = setTimeout(() => {
          // 太久沒寫完（分頁被節流之類）：直接把整個字放上去，往下寫
          try { if (w) w.showCharacter({ duration: 0 }); } catch (e) { /* 算了 */ }
          finish();
        }, charMs(n) + 800);
        try {
          w = hw.create(cell, ch, {
            width: s, height: s, padding: Math.round(s * 0.04), renderer: 'svg',
            showOutline: false, showCharacter: false, strokeColor: INK, strokeFadeDuration: 0,
            delayBetweenStrokes: BRUSH.strokeGap, strokeAnimationSpeed: speedFor(data),
            charDataLoader: () => data,
            onLoadCharDataError: () => { cell.replaceChildren(); fontChar(cell, ch, true).then(finish); },
          });
          w._xbLine = cell.closest('.brush-line');
          writers.add(w);
          const p = w.animateCharacter({ onComplete: finish });
          if (p && typeof p.catch === 'function') p.catch(() => finish());
        } catch (e) {
          cell.replaceChildren();
          fontChar(cell, ch, true).then(finish);
        }
      });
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
     * 新的一首要來了（右邊茶壺浮上來、準備倒茶）：這一句寫完馬上散掉，舊的那首不再往下寫，
     * 新的一首上歌紙時（write）就從第一句開始，左邊寫的和右邊歌紙上的才對得上
     */
    function wind() {
      if (running && !pending) pending = { key: null, lines: [], delay: 0 };
    }

    /** 馬上收掉（換成全螢幕、分頁看不到）：不接著寫 */
    function stop() {
      token++;
      running = false;
      cur = null;
      pending = null;
      for (const w of writers) {
        try { w.pauseAnimation(); } catch (e) { /* 算了 */ }
      }
      writers.clear();
      layer.replaceChildren();
    }

    return {
      write, prefetch, wind, stop, loadChar,
      busy: () => running,
      key: () => (cur ? cur.key : null),
      pendingKey: () => (pending ? pending.key : null),
    };
  }

  const api = { DATA_VERSION, DATA_BASE, INK, FONT, BRUSH, charsOf, groups, layout, charMs, speedFor, wantsFetch, dataUrl, validData, lineTimeline, create };

  root.XB = root.XB || {};
  root.XB.stageBrush = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
