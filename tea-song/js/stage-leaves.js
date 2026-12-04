/*
 * XB.stageLeaves — 投影幕左下的葉子（stage.html 只放右半邊時，影片底下到畫面底那一塊）：觀眾送上來的每個詞包在一片茶葉裡，
 * 從底下「吐」出來，在這一塊裡慢慢漂、碰到邊或別的葉子就彈開；詞越多葉子越擠（佔的面積越來越大，太擠才整批縮小一點，最多 40 片）。
 *
 * 葉子的樣子和手機「送進茶壺」那片一樣（meet.html 的 .done-leaf：viewBox 220×132 的葉身＋葉柄），平的色塊：
 *   剛吐出來的是蜜桃粉、葉柄紅褐，20 秒後慢慢變回茶菁綠（三片裡一片淺綠，照詞決定）；字是宋體粗字、墨色、微微往左歪。
 *
 * 物理：每片葉子當一個橫躺的膠囊（半長 a、半徑 r = 0.40h），葉尖可以稍微疊到。
 *   慢慢漂：巡航速度 24–40 px/s（越擠越慢），方向隨機慢慢轉；碰到邊（彈性 0.90）、碰到別片（0.85）就彈開，彈完照新的方向走。
 *   吐出來：從底下中間一帶往上射（300–400 px/s，左右 ±35 %），前 1.5 秒多一點阻力，前 1.2 秒比較重、還沒整片進來以前不撞底；
 *     變大 0.35 → 1.12 → 1.0，噴口一圈赭金色的環。
 *   一次來好幾個詞：排隊，每 clamp(20 秒 / 排隊數, 0.7, 2.5) 秒吐一片。拿掉的詞縮小淡掉；換一壺時舊葉子在 4 秒內一片一片淡掉。
 *   第一次（開頁、剛換成右半邊）：直接排好（不吐），一片一片淡入。減少動態：不動、不吐，直接排好；變了就重新排。
 *   障礙物（2026-12-05 使用者：「幫我在大概紅圈的位置再補上個 "/meet" 的 qrcode，然後要能縮放大小 葉子碰到一樣會彈走」）：
 *     右下角那張 QR code 的卡（stage.html 照 js/stage-qr.js 的 cardBox 排好，setBlock 交過來，這一塊的座標）。葉子碰到它和碰到邊一樣彈開
 *     （碰邊用的框、彈性 0.90），每一小步走完都推乾淨（不會停在卡上）；從底下吐出來的不從它底下吐。卡變大、剛放出來時，擋葉子的長方形
 *     照卡的 CSS 一樣的時間、一樣的曲線長到新的大小（blockMoveS 0.4 秒；剛放出來 blockInS 0.45 秒、從右下角 0.15 倍長出來），
 *     蓋到的葉子被邊推著滑出來：一秒最多推 blockPushV（600 px × u），一下推不完的那幾步可以暫時有一點在卡底下（卡畫在葉子上面），不跳。
 *     （2026-12-05 檢查：卡上面那條縫放不下葉子時，原本一步就把葉子往左推 260–290 px，看起來是瞬間移動。）
 *     推的方向挑疊得最少、而且那一邊放得下這片葉子的那一邊。排位置、算擠不擠都扣掉卡的面積。卡收起來（null）就沒有障礙物。
 *
 * 純計算（Node 也能跑，test/stage-leaves.test.js）：
 *   zoneUnit(W, H)            → u（1 = 960×540 那麼大的一塊）
 *   leafBox(n, h)             → { h, f, L }：n 個字的葉子：高 h、字級 f、寬 L
 *   crowdScale(W, H, ns, h0)  → k：整批縮多少（0.66–1），讓葉子大約佔這一塊的 fillFor(片數)（幾片 0.40，40 片 0.64：越送越擠）
 *   capCount(W, H, ns, h0)    → 放得下幾片（最多 40；縮到 0.66 還太擠就少放最舊的）
 *   capsuleHit(p, q)          → null 或 { nx, ny, depth }（法線從 q 指向 p）
 *   wallHit(b, W, H, e, open) → 有沒有碰到邊（會改 b 的位置、速度）
 *   blockOf(rect)             → { x0, y0, x1, y1 } 或 null（rect = { x, y, w, h }，cardBox 的格式）
 *   blockHit(b, k, W, H, e, maxPush) → 有沒有碰到障礙物 k（會改 b 的位置、速度；maxPush：這一步最多推幾 px，沒給 = 一次推乾淨）
 *   aimBlock(w, k, instant)   → 障礙物換成 k（{ x0, y0, x1, y1 } 或 null）：instant 直接換，不然 step 裡照卡的 CSS 長過去
 *   easeOut(p)                → stage.html 的 --ease-out（cubic-bezier(0.2, 0.75, 0.25, 1)）在 p（0–1）的值
 *   overlapOf(b, k)           → 葉子的碰邊框和障礙物疊到多少（px，0 = 沒疊到；測試用）
 *   spawnX(W, k, half, r)     → 從底下吐葉子的 x（底下中間一帶，避開障礙物；r 是 0–1 的亂數）
 *   freeArea(w)               → 這一塊扣掉障礙物的面積
 *   makeWorld / addBody / step(world, dt, rnd) / settle(world, steps) / emitInterval(queued) / hashOf(key)
 * 瀏覽器：create(container, deps) → { sync(list, opt), reset(), relayout(), setBlock(rect), count() }
 *   list = [{ key, text }]（新 → 舊），opt = { pot }（換一壺時舊的一起淡掉）；deps = { reduced, rnd }
 *
 * 純 ES2020、無 import/export；瀏覽器以 <script> 載入（root.XB.stageLeaves），Node 以 require 載入。
 */
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;

  const PARAMS = {
    max: 40,             // 最多幾片（伺服器的 STAGE_WORDS）
    hBase: 80,           // 葉子的高（u = 1 時，px）
    fill: 0.40, fillMax: 0.64, // 葉子大約佔這一塊的多少（照這個縮）：幾片時 0.40，越多越擠，40 片時 0.64
    kMin: 0.66,          // 最多縮到多小
    capFill: 0.78,       // 縮到最小還超過這麼多：最舊的先不放
    areaK: 0.72,         // 一片葉子的面積 ≈ 0.72·L·h
    vMin: 24, vMax: 40,  // 巡航速度（px/s，乘 u）：從遠處看得出在漂（審查：14–28 看起來幾乎不動）
    crowdSlow: 0.5,      // 越擠越慢：× (1 − 0.5·擠的程度)
    vCap: 2.8,           // 吐出來以後（不在剛吐出來那 1.5 秒裡）最快是巡航速度的幾倍
    wander: 0.5,         // 方向隨機轉：θ += N(0, 0.5)·√dt
    steer: 0.6,          // 速度往巡航速度靠：每秒 0.6
    eWall: 0.90, eLeaf: 0.85,
    corr: 0.8, corrMax: 4,   // 疊到時一次推開 80 %，最多 4u px
    substeps: 2, dtMax: 1 / 30,
    r: 0.40, capA: 0.55,     // 膠囊：半徑 0.40h，半長 max(0, L/2 − 0.55h)
    wallX: 0.47, wallY: 0.46, // 碰邊用的半寬（×L）、半高（×h）：看起來是葉子碰到邊
    emitV: [300, 400], emitSide: 0.35, emitDrag: 0.9, emitDragS: 1.5, emitHeavyS: 1.2, emitMass: 4, emitGrowS: 0.5,
    tiltMax: 9, swayDeg: 2, swayW: 0.4, emitTilt: 35,
    kEaseS: 0.5,         // 整批縮放的時間常數（約 1.5 秒換好）
    fadeS: 0.6, potFadeS: 4, fadeInS: 0.6, fadeInStep: 0.03,
    freshS: 20,          // 剛吐出來的蜜桃粉放多久
    settleSteps: 300, relaxSteps: 60,
    // 障礙物（QR code 的卡）換大小：和 stage.html .qrcard 一樣——換大小 0.4 秒（transition），剛放出來 0.45 秒、從 0.15 倍長出來（qr-in），曲線都是 --ease-out
    blockMoveS: 0.4, blockInS: 0.45, blockInScale: 0.15,
    blockPushV: 600,     // 卡長大蓋到的葉子：一秒最多推出去 600 px（乘 u；一小步 = 600·u·dt），慢慢滑出來，不一下跳走
  };
  const LEAF_BODY = 'M14 74 C 48 22 128 4 212 22 C 184 96 104 130 24 86 Z';
  const LEAF_STEM = 'M24 86 q -10 2 -20 12';

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function zoneUnit(W, H) {
    return W > 0 && H > 0 ? Math.sqrt(W * H) / 720 : 1;
  }
  /**
   * n 個字的葉子：高 h → 字級 f、寬 L（1–4 個字是 1.6h、1.76h、2.07h、2.33h）。
   * 5 個字以上（詞最多 10 個字）：字 0.28h，葉子跟著變長，最長 3.2h；再長就把字縮到放得下
   */
  function leafBox(n, h) {
    n = Math.max(1, Math.floor(Number(n) || 1));
    const LMAX = 3.2;
    const k = n <= 2 ? 0.40 : n === 3 ? 0.36 : n === 4 ? 0.33 : Math.min(0.28, (LMAX - 0.9) / (1.08 * n));
    const f = h * k;
    const L = Math.min(LMAX * h, Math.max(1.6 * h, n * f * 1.08 + 0.9 * h));
    return { h, f, L };
  }
  const areaOf = (n, h) => PARAMS.areaK * leafBox(n, h).L * h;
  /** 葉子要佔這一塊的多少：片數越多越擠（0.40 → 40 片時 0.64） */
  function fillFor(count) {
    return PARAMS.fill + (PARAMS.fillMax - PARAMS.fill) * clamp((count || 0) / PARAMS.max, 0, 1);
  }
  /** 整批縮多少：葉子加起來大約佔這一塊的 fillFor(片數)（0.66–1） */
  function crowdScale(W, H, ns, h0) {
    let sum = 0;
    for (const n of ns || []) sum += areaOf(n, h0);
    if (!sum || !(W > 0) || !(H > 0)) return 1;
    return clamp(Math.sqrt(fillFor((ns || []).length) * W * H / sum), PARAMS.kMin, 1);
  }
  /** 放得下幾片（新 → 舊排好的 ns）：最多 max；縮到 kMin 還超過 capFill 就少放最舊的 */
  function capCount(W, H, ns, h0) {
    const list = (ns || []).slice(0, PARAMS.max);
    const room = PARAMS.capFill * W * H, k = PARAMS.kMin;
    let sum = 0, i = 0;
    for (; i < list.length; i++) {
      const a = areaOf(list[i], h0 * k);
      if (i > 0 && sum + a > room) break;
      sum += a;
    }
    return i;
  }
  /** 一次來 queued 個詞，隔多久吐一片（毫秒） */
  function emitInterval(queued) {
    return Math.round(clamp(20000 / Math.max(1, queued || 1), 700, 2500));
  }
  /** 字串 → 0 ≤ x < 1（同一個詞每次都一樣：顏色、歪的角度） */
  function hashOf(key, salt) {
    let h = 2166136261 ^ (salt || 0);
    const s = String(key);
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
  }

  /** 兩個橫躺的膠囊（{ x, y, a, r }）有沒有疊到 → null 或 { nx, ny, depth }（法線從 q 指向 p） */
  function capsuleHit(p, q) {
    const dx = p.x - q.x, dy = p.y - q.y;
    const gx = Math.max(0, Math.abs(dx) - (p.a + q.a));
    const R = p.r + q.r;
    if (gx >= R || Math.abs(dy) >= R) return null;
    const d = Math.hypot(gx, dy);
    if (d >= R) return null;
    if (d > 1e-6) return { nx: (dx < 0 ? -1 : 1) * gx / d, ny: dy / d, depth: R - d };
    if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6) return { nx: 0, ny: dy < 0 ? -1 : 1, depth: R - Math.abs(dy) };
    return { nx: 1, ny: 0, depth: R + p.a + q.a };
  }
  /** 碰邊：b = { x, y, vx, vy, hx, hy }，open = 底下先不擋（剛吐出來還沒整片進來）→ 有沒有碰到 */
  function wallHit(b, W, H, e, open) {
    const er = e == null ? PARAMS.eWall : e;
    let hit = false;
    if (b.x - b.hx < 0) { b.x = Math.min(b.hx, W / 2); if (b.vx < 0) b.vx = -b.vx * er; hit = true; }
    else if (b.x + b.hx > W) { b.x = Math.max(W - b.hx, W / 2); if (b.vx > 0) b.vx = -b.vx * er; hit = true; }
    if (b.y - b.hy < 0) { b.y = Math.min(b.hy, H / 2); if (b.vy < 0) b.vy = -b.vy * er; hit = true; }
    else if (!open && b.y + b.hy > H) { b.y = Math.max(H - b.hy, H / 2); if (b.vy > 0) b.vy = -b.vy * er; hit = true; }
    return hit;
  }

  /** 障礙物：{ x, y, w, h }（cardBox）→ { x0, y0, x1, y1 }；沒有、壞掉 → null */
  function blockOf(r) {
    if (!r || typeof r !== 'object') return null;
    const x = Number(r.x), y = Number(r.y), w = Number(r.w), h = Number(r.h);
    if (![x, y, w, h].every(isFinite) || !(w > 0) || !(h > 0)) return null;
    return { x0: x, y0: y, x1: x + w, y1: y + h };
  }
  /** 葉子的碰邊框（和碰邊一樣：中心 ± hx、hy）和障礙物疊到多少：四個方向推出去要推的距離裡最短的，沒疊到 → 0 */
  function overlapOf(b, k) {
    if (!k) return 0;
    const l = b.x + b.hx - k.x0, r = k.x1 - (b.x - b.hx), t = b.y + b.hy - k.y0, d = k.y1 - (b.y - b.hy);
    return l > 0 && r > 0 && t > 0 && d > 0 ? Math.min(l, r, t, d) : 0;
  }
  /**
   * 碰到障礙物 k（{ x0, y0, x1, y1 }）：和碰邊一樣，推回去、往那一邊的速度反過來乘 e。
   * 推的方向：四邊裡要推得最少、而且那一邊和這一塊的邊之間放得下這片葉子的（卡貼著右下角，右邊、底下那條縫放不下，就往左或往上）；
   * → 有沒有碰到
   */
  function blockHit(b, k, W, H, e, maxPush) {
    if (!k) return false;
    const er = e == null ? PARAMS.eWall : e;
    const l = b.x + b.hx - k.x0, r = k.x1 - (b.x - b.hx), t = b.y + b.hy - k.y0, d = k.y1 - (b.y - b.hy);
    if (!(l > 0 && r > 0 && t > 0 && d > 0)) return false;
    const sides = [
      { depth: l, nx: -1, ny: 0, room: k.x0 >= 2 * b.hx },
      { depth: r, nx: 1, ny: 0, room: W - k.x1 >= 2 * b.hx },
      { depth: t, nx: 0, ny: -1, room: k.y0 >= 2 * b.hy },
      { depth: d, nx: 0, ny: 1, room: H - k.y1 >= 2 * b.hy },
    ];
    const ok = sides.filter((s) => s.room);
    const pick = (ok.length ? ok : sides.slice(0, 1).concat(sides.slice(2, 3))).reduce((a, s) => (s.depth < a.depth ? s : a));
    // 平常碰到只疊一點點，一次推乾淨；卡長大蓋到很深時一步只推 maxPush（滑出來，不一下跳走）
    const push = maxPush > 0 ? Math.min(pick.depth, maxPush) : pick.depth;
    b.x += pick.nx * push;
    b.y += pick.ny * push;
    if (pick.nx && b.vx * pick.nx < 0) b.vx = -b.vx * er;
    if (pick.ny && b.vy * pick.ny < 0) b.vy = -b.vy * er;
    return true;
  }
  /**
   * 從底下吐葉子的 x：底下中間一帶（W 的 25–75 %），避開障礙物正下方（左右再各讓 half，葉子一半的寬）；
   * 中間一帶整段都被擋住時，挑障礙物旁邊放得下的地方（左邊優先）
   */
  function spawnX(W, k, half, r) {
    const lo = W * 0.25, hi = W * 0.75;
    const x = lo + (hi - lo) * r;
    if (!k) return x;
    const a = k.x0 - half, c = k.x1 + half;
    if (x <= a || x >= c) return x;
    const left = Math.max(0, Math.min(hi, a) - lo), right = Math.max(0, hi - Math.max(lo, c));
    if (left + right > 0) {
      const s = r * (left + right);
      return s <= left && left > 0 ? lo + s : Math.max(lo, c) + Math.min(right, s - left);
    }
    if (a >= half) return a;
    if (c <= W - half) return c;
    return half;
  }

  /** stage.html 的 --ease-out：cubic-bezier(0.2, 0.75, 0.25, 1)，p（0–1，時間）→ 走了多少（0–1） */
  function easeOut(p) {
    p = clamp(Number(p) || 0, 0, 1);
    if (p === 0 || p === 1) return p;
    const bz = (a, b, s) => 3 * a * s * (1 - s) * (1 - s) + 3 * b * s * s * (1 - s) + s * s * s;
    let lo = 0, hi = 1, s = p;
    for (let i = 0; i < 24; i++) {
      s = (lo + hi) / 2;
      if (bz(0.2, 0.25, s) < p) lo = s; else hi = s;
    }
    return bz(0.75, 1, s);
  }
  /**
   * 障礙物換成 k：instant（排位置、減少動態、量到新的大小）直接換；不然 step 裡照卡的 CSS 長過去：
   * 從現在的樣子 blockMoveS 秒到新的大小；剛放出來（原本沒有）從右下角 blockInScale 倍、blockInS 秒長出來。曲線都是 easeOut
   */
  function aimBlock(w, k, instant) {
    w.blockTarget = k ? { x0: k.x0, y0: k.y0, x1: k.x1, y1: k.y1 } : null;
    w.blockFrom = null;
    if (!k) w.block = null;
    else if (instant) w.block = Object.assign({}, w.blockTarget);
    else {
      let from = w.block, dur = PARAMS.blockMoveS;
      if (!from) {
        const s = PARAMS.blockInScale;
        from = { x0: k.x1 - (k.x1 - k.x0) * s, y0: k.y1 - (k.y1 - k.y0) * s, x1: k.x1, y1: k.y1 };
        dur = PARAMS.blockInS;
      }
      w.blockFrom = Object.assign({}, from);
      w.blockT0 = w.t;
      w.blockDur = dur;
      w.block = Object.assign({}, from);
    }
    return w;
  }
  function easeBlock(w) {
    const k = w.blockTarget, f = w.blockFrom;
    if (!k || !f) return;
    const p = clamp((w.t - w.blockT0) / (w.blockDur || 1), 0, 1);
    if (p >= 1) { w.block = Object.assign({}, k); w.blockFrom = null; return; }
    const e = easeOut(p);
    for (const c of ['x0', 'y0', 'x1', 'y1']) w.block[c] = f[c] + (k[c] - f[c]) * e;
  }

  function seeded(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(rnd) {
    let u = 0, v = 0;
    while (u === 0) u = rnd();
    while (v === 0) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** 一個世界：W×H 這一塊，k 是整批縮放（往 kTarget 慢慢靠） */
  function makeWorld(W, H) {
    const u = zoneUnit(W, H);
    return { W, H, u, h0: PARAMS.hBase * u, k: 1, kTarget: 1, phi: 0, t: 0, bodies: [], block: null, blockTarget: null, blockFrom: null, blockT0: 0, blockDur: 0 };
  }
  /**
   * 放一片葉子進世界。opt = { x, y, emit: { vx, vy }（從底下吐出來）, rnd }
   * b.n 幾個字、b.lr = L/h；b.s 吐出來時的大小（0.35 → 1）
   */
  function addBody(w, key, text, opt) {
    opt = opt || {};
    const rnd = opt.rnd || Math.random;
    const n = Math.max(1, Array.from(String(text || '')).length);
    const box = leafBox(n, 1);
    const b = {
      key: String(key), text: String(text || ''), n, lr: box.L, fr: box.f,
      x: opt.x != null ? opt.x : w.W / 2, y: opt.y != null ? opt.y : w.H / 2, vx: 0, vy: 0,
      th: rnd() * Math.PI * 2, v0: (PARAMS.vMin + rnd() * (PARAMS.vMax - PARAMS.vMin)) * w.u,
      tilt: (hashOf(key, 7) * 2 - 1) * PARAMS.tiltMax, phase: hashOf(key, 11) * Math.PI * 2,
      born: w.t, emit: false, inside: true, s: 1, gone: false, goneAt: 0, h: 0, a: 0, r: 0, hx: 0, hy: 0, m: 1, hit: false,
    };
    if (opt.emit) {
      b.emit = true;
      b.inside = false;
      b.vx = opt.emit.vx;
      b.vy = opt.emit.vy;
      b.th = Math.atan2(b.vy, b.vx);
      b.s = 0.35;
    } else {
      b.vx = Math.cos(b.th) * b.v0;
      b.vy = Math.sin(b.th) * b.v0;
    }
    shape(b, w);
    w.bodies.push(b);
    return b;
  }
  /** 吐出來時的大小：0.35 → 1.12（60 %）→ 1.0 */
  function emitScale(age) {
    const T = PARAMS.emitGrowS;
    if (age >= T) return 1;
    const p = Math.max(0, age) / T;
    return p < 0.6 ? 0.35 + (1.12 - 0.35) * (p / 0.6) : 1.12 - 0.12 * ((p - 0.6) / 0.4);
  }
  function shape(b, w) {
    const h = w.h0 * w.k * b.s;
    b.h = h;
    b.r = PARAMS.r * h;
    b.a = Math.max(0, (b.lr / 2 - PARAMS.capA) * h);
    b.hx = PARAMS.wallX * b.lr * h;
    b.hy = PARAMS.wallY * h;
    b.m = b.lr * h * h * (b.emit && w.t - b.born < PARAMS.emitHeavyS ? PARAMS.emitMass : 1);
  }
  /** 這一塊扣掉障礙物（只算在這一塊裡的部分）的面積 */
  function freeArea(w) {
    const all = Math.max(0, w.W) * Math.max(0, w.H), k = w.blockTarget || w.block;
    if (!k) return all;
    const bw = Math.max(0, Math.min(w.W, k.x1) - Math.max(0, k.x0)), bh = Math.max(0, Math.min(w.H, k.y1) - Math.max(0, k.y0));
    return Math.max(all * 0.2, all - bw * bh);   // 卡再大也留兩成給葉子算（卡最多只到這一塊的高減上下的邊）
  }
  /** 擠的程度：葉子加起來佔這一塊（扣掉障礙物）的多少（0–1） */
  function crowding(w) {
    let sum = 0;
    for (const b of w.bodies) if (!b.gone) sum += PARAMS.areaK * b.lr * b.h * b.h;
    const A = freeArea(w);
    return A > 0 ? Math.min(1, sum / A) : 0;
  }

  function collide(w, onlyPositions) {
    const bs = w.bodies, cmax = PARAMS.corrMax * w.u;
    for (let i = 0; i < bs.length; i++) {
      const p = bs[i];
      if (p.gone && w.t >= p.goneAt) continue;   // 還沒開始淡（換壺時一片一片淡）的照樣會撞
      for (let j = i + 1; j < bs.length; j++) {
        const q = bs[j];
        if (q.gone && w.t >= q.goneAt) continue;
        if (Math.abs(p.x - q.x) > p.a + q.a + p.r + q.r || Math.abs(p.y - q.y) > p.r + q.r) continue;
        const c = capsuleHit(p, q);
        if (!c) continue;
        const ip = 1 / p.m, iq = 1 / q.m, is = ip + iq;
        const corr = onlyPositions ? c.depth * 0.5 * 2 : Math.min(PARAMS.corr * c.depth, cmax);
        p.x += c.nx * corr * ip / is; p.y += c.ny * corr * ip / is;
        q.x -= c.nx * corr * iq / is; q.y -= c.ny * corr * iq / is;
        if (onlyPositions) continue;
        const vn = (p.vx - q.vx) * c.nx + (p.vy - q.vy) * c.ny;
        if (vn < 0) {
          const jn = -(1 + PARAMS.eLeaf) * vn / is;
          p.vx += jn * ip * c.nx; p.vy += jn * ip * c.ny;
          q.vx -= jn * iq * c.nx; q.vy -= jn * iq * c.ny;
        }
        p.hit = q.hit = true;
      }
    }
  }

  function substep(w, dt, rnd) {
    w.t += dt;
    easeBlock(w);
    w.k += (w.kTarget - w.k) * Math.min(1, dt / PARAMS.kEaseS);
    for (const b of w.bodies) {
      const age = w.t - b.born;
      if (b.emit) b.s = emitScale(age);
      shape(b, w);
    }
    w.phi = crowding(w);
    const slow = 1 - PARAMS.crowdSlow * w.phi;
    for (const b of w.bodies) {
      b.hit = false;
      const age = w.t - b.born;
      b.th += gauss(rnd) * PARAMS.wander * Math.sqrt(dt);
      const v0 = b.v0 * slow;
      b.vx += (v0 * Math.cos(b.th) - b.vx) * PARAMS.steer * dt;
      b.vy += (v0 * Math.sin(b.th) - b.vy) * PARAMS.steer * dt;
      if (b.emit && age < PARAMS.emitDragS) {
        const k = Math.max(0, 1 - PARAMS.emitDrag * dt);
        b.vx *= k;
        b.vy *= k;
      } else {
        // 被剛吐出來的葉子撞到也不會飛太快：最快巡航速度的 vCap 倍
        const v = Math.hypot(b.vx, b.vy), cap = PARAMS.vCap * b.v0;
        if (v > cap) { b.vx *= cap / v; b.vy *= cap / v; }
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }
    collide(w, false);
    for (const b of w.bodies) {
      if (!b.inside && (b.y + b.hy <= w.H || w.t - b.born > 3)) b.inside = true;   // 3 秒還沒整片進來（被擠住）也照樣擋
      if (wallHit(b, w.W, w.H, PARAMS.eWall, !b.inside)) b.hit = true;
      if (w.block && blockHit(b, w.block, w.W, w.H, PARAMS.eWall, PARAMS.blockPushV * w.u * dt)) b.hit = true;
      if (b.hit) b.th = Math.atan2(b.vy, b.vx);
    }
  }
  /** 往前走 dt 秒（最多 1/30 秒，分兩小步）；rnd 給同樣的種子就走出一樣的結果 */
  function step(w, dt, rnd) {
    dt = clamp(Number(dt) || 0, 0, PARAMS.dtMax);
    const n = PARAMS.substeps;
    for (let i = 0; i < n; i++) substep(w, dt / n, rnd || Math.random);
    return w;
  }
  /**
   * 排好：照一樣的物理跑 steps 步（每步 1/30 秒、葉子互相彈開，像搖一搖），最後再推開還疊著的；時間不往前走
   * （淡入、淡出照原本的時間）。開頁時排好一批葉子、換了大小以後整理一下、減少動態時排位置都用這個
   */
  function settle(w, steps, rnd) {
    rnd = rnd || seeded(20261203);
    const t0 = w.t;
    w.k = w.kTarget;
    if (w.blockTarget) { w.block = Object.assign({}, w.blockTarget); w.blockFrom = null; }
    for (const b of w.bodies) { b.emit = false; b.s = 1; b.inside = true; }
    const n = steps == null ? PARAMS.settleSteps : steps;
    for (let s = 0; s < n; s++) substep(w, PARAMS.dtMax, rnd);
    for (let s = 0; s < 200; s++) {
      collide(w, true);
      for (const b of w.bodies) {
        wallHit(b, w.W, w.H, 0, false);
        if (w.block) blockHit(b, w.block, w.W, w.H, 0);
      }
    }
    w.t = t0;
    w.phi = crowding(w);
    return w;
  }
  function retarget(w) {
    // 卡佔掉的面積不算（crowdScale 只看面積：高換成扣掉以後的）
    w.kTarget = crowdScale(w.W, w.W > 0 ? freeArea(w) / w.W : 0, w.bodies.filter((b) => !b.gone).map((b) => b.n), w.h0);
  }

  // ---------- 瀏覽器 ----------
  function create(box, deps) {
    deps = deps || {};
    const doc = box.ownerDocument;
    const win = doc.defaultView || root;
    const reduced = deps.reduced || (() => false);
    const rnd = deps.rnd || Math.random;
    const NS = 'http://www.w3.org/2000/svg';
    let w = makeWorld(0, 0);
    let first = true, pot = null, queue = [], nextEmit = 0, frame = 0, last = 0, hb = 0;
    let block = null;   // 障礙物（QR code 的卡；setBlock），換世界（量到新的大小、reset）時帶著
    const els = new Map();   // body → element

    function measure() {
      const W = box.clientWidth, H = box.clientHeight;
      if (!W || !H) return false;
      if (W === w.W && H === w.H) return true;
      const old = w;
      w = makeWorld(W, H);
      w.t = old.t;
      w.bodies = old.bodies;
      // 卡的長方形還是舊的大小的座標：先照比例縮放（和葉子一樣），等 stage.html 的 qrLayout（另一個 ResizeObserver，比這個晚）交新的過來再長過去
      if (block && old.W && old.H) {
        const sx = W / old.W, sy = H / old.H;
        block = { x0: block.x0 * sx, y0: block.y0 * sy, x1: block.x1 * sx, y1: block.y1 * sy };
      }
      aimBlock(w, block, true);
      if (old.W && old.H) for (const b of w.bodies) { b.x *= W / old.W; b.y *= H / old.H; }
      retarget(w);
      w.k = old.W ? w.kTarget : 1;
      sizeAll();
      return true;
    }
    function leafEl(b) {
      const d = doc.createElement('div');
      d.className = 'leaf' + (hashOf(b.key, 3) < 1 / 3 ? ' light' : '');
      const svg = doc.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 220 132');
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('aria-hidden', 'true');
      const body = doc.createElementNS(NS, 'path');
      body.setAttribute('class', 'leaf-body');
      body.setAttribute('d', LEAF_BODY);
      const stem = doc.createElementNS(NS, 'path');
      stem.setAttribute('class', 'leaf-stem');
      stem.setAttribute('d', LEAF_STEM);
      svg.append(body, stem);
      const t = doc.createElement('span');
      t.textContent = b.text;
      d.append(svg, t);
      size(d, b);
      return d;
    }
    // 元素照沒縮放的大小（h0）畫一次，之後只用 transform 縮放（不重排版）
    function size(d, b) {
      const h = w.h0 || PARAMS.hBase;
      d.style.width = (b.lr * h).toFixed(1) + 'px';
      d.style.height = h.toFixed(1) + 'px';
      d.lastChild.style.fontSize = (b.fr * h).toFixed(1) + 'px';
    }
    function sizeAll() {
      if (hb === w.h0) return;
      hb = w.h0;
      for (const [b, d] of els) size(d, b);
    }
    function draw(b, d) {
      const h0 = w.h0;
      let s = w.k * b.s, op = 1;
      if (b.gone) {
        const p = clamp((w.t - b.goneAt) / PARAMS.fadeS, 0, 1);
        op = 1 - p;
        s *= 1 - 0.4 * p;
      } else if (b.fadeInAt != null) {
        op = clamp((w.t - b.fadeInAt) / PARAMS.fadeInS, 0, 1);
        if (op >= 1) b.fadeInAt = null;
      }
      const age = w.t - b.born;
      let tilt = b.tilt;
      if (b.emit && age < PARAMS.emitGrowS) tilt = b.emitTilt + (b.tilt - b.emitTilt) * clamp(age / PARAMS.emitGrowS, 0, 1);
      if (!reduced()) tilt += PARAMS.swayDeg * Math.sin(w.t * PARAMS.swayW + b.phase);
      d.style.transform = `translate3d(${(b.x - b.lr * h0 / 2).toFixed(1)}px, ${(b.y - h0 / 2).toFixed(1)}px, 0) rotate(${tilt.toFixed(2)}deg) scale(${s.toFixed(4)})`;
      d.style.opacity = op < 1 ? op.toFixed(3) : '';
      if (b.fresh && age > PARAMS.freshS) {
        b.fresh = false;
        d.classList.remove('fresh');
      }
    }
    function drawAll() {
      for (const [b, d] of els) draw(b, d);
    }
    function prune() {
      const keepB = [];
      for (const b of w.bodies) {
        if (b.gone && w.t - b.goneAt >= PARAMS.fadeS) {
          const d = els.get(b);
          if (d) d.remove();
          els.delete(b);
        } else {
          keepB.push(b);
        }
      }
      if (keepB.length !== w.bodies.length) {
        w.bodies = keepB;
        retarget(w);
      }
    }
    function place(b) {
      const d = leafEl(b);
      els.set(b, d);
      box.append(d);
      return d;
    }
    // 找一個空一點的位置（試幾次，挑離別的葉子最遠的）
    function freeSpot() {
      let best = null, bestD = -1;
      for (let i = 0; i < 12; i++) {
        const x = w.W * (0.08 + 0.84 * rnd()), y = w.H * (0.12 + 0.76 * rnd());
        const k = w.blockTarget, hx = 0.8 * w.h0 * w.k, hy = 0.5 * w.h0 * w.k;
        if (k && x > k.x0 - hx && x < k.x1 + hx && y > k.y0 - hy && y < k.y1 + hy) continue;   // 卡上面不放
        let dmin = Infinity;
        for (const b of w.bodies) if (!b.gone) dmin = Math.min(dmin, Math.hypot((b.x - x) / 1.8, b.y - y));
        if (dmin > bestD) { bestD = dmin; best = { x, y }; }
      }
      return best;
    }
    function emit(item) {
      const u = w.u;
      const sp = (PARAMS.emitV[0] + rnd() * (PARAMS.emitV[1] - PARAMS.emitV[0])) * u;
      let side = (rnd() * 2 - 1) * PARAMS.emitSide * sp;
      const n = Math.max(1, Array.from(String(item.text || '')).length);
      const half = PARAMS.wallX * leafBox(n, 1).L * w.h0 * w.k;
      const k = w.blockTarget;
      const x = spawnX(w.W, k, half, rnd());
      // 吐在卡的左邊：不往卡那邊歪（右邊也一樣）
      if (k && x < k.x0 && side > 0) side = -side;
      else if (k && x > k.x1 && side < 0) side = -side;
      const b = addBody(w, item.key, item.text, { x, y: w.H + w.h0 * w.k, emit: { vx: side, vy: -sp }, rnd });
      b.emitTilt = (rnd() < 0.5 ? -1 : 1) * PARAMS.emitTilt;
      b.fresh = true;
      const d = place(b);
      d.classList.add('fresh');
      retarget(w);
      // 噴口：一圈赭金色的環，從底下中間散開
      if (typeof d.animate === 'function') {
        const ring = doc.createElement('i');
        ring.className = 'leaf-spout';
        const r = 0.6 * w.h0 * w.k;
        ring.style.cssText = `left:${(x - r).toFixed(1)}px;top:${(w.H - r).toFixed(1)}px;width:${(2 * r).toFixed(1)}px;height:${(2 * r).toFixed(1)}px`;
        box.append(ring);
        const a = ring.animate([{ transform: 'scale(0)', opacity: 1 }, { transform: 'scale(1)', opacity: 0 }], { duration: 600, easing: 'ease-out' });
        a.onfinish = () => ring.remove();
        a.oncancel = () => ring.remove();
      }
    }

    function loop(ts) {
      frame = 0;
      if (reduced()) { last = 0; return; }
      const dt = last ? (ts - last) / 1000 : 0;
      last = ts;
      if (measure()) {
        if (queue.length && ts >= nextEmit) {
          emit(queue.shift());
          nextEmit = ts + emitInterval(queue.length + 1);
        }
        step(w, dt, rnd);
        prune();
        drawAll();
      }
      if (w.bodies.length || queue.length) frame = win.requestAnimationFrame(loop);
      else last = 0;
    }
    function kick() {
      if (reduced()) {
        if (frame) { win.cancelAnimationFrame(frame); frame = 0; }
        last = 0;
        return;
      }
      if (!frame && (w.bodies.length || queue.length)) frame = win.requestAnimationFrame(loop);
    }
    // 減少動態：不動，變了就整批重新排好
    function still() {
      while (queue.length) {
        const it = queue.shift();
        const s = freeSpot() || { x: w.W / 2, y: w.H / 2 };
        place(addBody(w, it.key, it.text, Object.assign({ rnd }, s)));
      }
      for (const b of w.bodies) if (b.gone) b.goneAt = -1e9;
      prune();
      for (const b of w.bodies) { b.vx = 0; b.vy = 0; b.fadeInAt = null; }
      retarget(w);
      settle(w, PARAMS.settleSteps);
      drawAll();
    }

    /** list：新 → 舊的 [{ key, text }]；opt.pot：這一壺（換了就整批淡掉） */
    function sync(list, opt) {
      if (!measure()) return;
      const items = (Array.isArray(list) ? list : []).filter((x) => x && x.key != null && x.text);
      const ns = items.slice(0, PARAMS.max).map((x) => Math.max(1, Array.from(String(x.text)).length));
      const shown = items.slice(0, capCount(w.W, freeArea(w) / w.W, ns, w.h0));   // 卡佔掉的不算
      const want = new Set(shown.map((x) => String(x.key)));
      const newPot = opt && opt.pot !== undefined && pot !== null && opt.pot !== pot;
      if (opt && opt.pot !== undefined) pot = opt.pot;
      // 拿掉的（工作人員撤下、擠不下的最舊那幾片、換了一壺）：縮小淡掉
      const leaving = w.bodies.filter((b) => !b.gone && !want.has(b.key));
      leaving.forEach((b, i) => {
        b.gone = true;
        b.goneAt = w.t + (newPot && leaving.length > 1 ? (PARAMS.potFadeS - PARAMS.fadeS) * i / (leaving.length - 1) : 0);
      });
      queue = queue.filter((q) => want.has(q.key));
      const have = new Set(w.bodies.filter((b) => !b.gone).map((b) => b.key).concat(queue.map((q) => q.key)));
      const fresh = shown.filter((x) => !have.has(String(x.key))).map((x) => ({ key: String(x.key), text: String(x.text) }));
      if (first) {
        // 第一次：直接排好，一片一片淡入（舊的在下、新的在上）
        first = false;
        fresh.reverse().forEach((it, i) => {
          const s = freeSpot();
          const b = addBody(w, it.key, it.text, Object.assign({ rnd }, s));
          b.fadeInAt = reduced() ? null : w.t + i * PARAMS.fadeInStep;
          place(b);
        });
        retarget(w);
        settle(w, PARAMS.settleSteps);
        drawAll();
      } else if (fresh.length) {
        queue.push(...fresh.reverse());   // 舊的先吐，最新的最後出來
      }
      if (leaving.length) retarget(w);
      if (reduced()) still();
      else kick();
    }
    /** 換成全螢幕：全部收掉，下次 sync 當第一次 */
    function reset() {
      if (frame) win.cancelAnimationFrame(frame);
      frame = 0;
      last = 0;
      queue = [];
      pot = null;
      first = true;
      nextEmit = 0;
      for (const d of els.values()) d.remove();
      els.clear();
      box.replaceChildren();
      w = makeWorld(0, 0);
      aimBlock(w, block, true);
      hb = 0;
    }
    /** 這一塊的大小變了（ResizeObserver）：位置照比例縮放、重新算縮放、整理一下 */
    function relayout() {
      const before = w.W + 'x' + w.H;
      if (!measure()) return;
      if (before === w.W + 'x' + w.H) return;
      settle(w, PARAMS.relaxSteps);
      drawAll();
      kick();
    }
    /** 障礙物（QR code 的卡，這一塊的座標 { x, y, w, h }；null = 收起來了）：變了才動，蓋到的葉子慢慢推出去 */
    function setBlock(rect) {
      const nb = blockOf(rect);
      const same = nb && block ? nb.x0 === block.x0 && nb.y0 === block.y0 && nb.x1 === block.x1 && nb.y1 === block.y1 : nb === block;
      if (same) return;
      block = nb;
      aimBlock(w, nb, !w.W || !w.H || reduced());
      if (!w.W || !w.H) return;
      retarget(w);
      if (reduced()) {
        if (w.bodies.length) { settle(w, PARAMS.relaxSteps); drawAll(); }
      } else {
        kick();
      }
    }
    let ro = null;
    if (typeof win.ResizeObserver === 'function') {
      ro = new win.ResizeObserver(() => relayout());
      ro.observe(box);
    }
    return {
      sync, reset, relayout, kick, setBlock,
      count: () => w.bodies.filter((b) => !b.gone).length,
      queued: () => queue.length,
      world: () => w,
    };
  }

  const api = {
    PARAMS, LEAF_BODY, LEAF_STEM,
    zoneUnit, leafBox, fillFor, crowdScale, capCount, emitInterval, hashOf, capsuleHit, wallHit,
    blockOf, blockHit, overlapOf, aimBlock, easeOut, spawnX, freeArea,
    makeWorld, addBody, emitScale, step, settle, crowding, retarget, create,
  };

  root.XB = root.XB || {};
  root.XB.stageLeaves = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
