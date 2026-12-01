/*
 * 投影端只放右半邊（stage.html 的 ?half=right）：網址參數、茶壺什麼時候浮上來、歌紙一定放得夠久、一般版面不受影響
 * 執行：node --test test/stage-half.test.js
 *
 * 場地的關係，投影的左半邊可能要全黑（前面放一棵真的茶樹）。stage.html「右半邊的參數」那一段是純計算，
 * 單獨拿出來跑；版面看原始碼：只放右半邊的 CSS 全部掛在 html.half 底下，JS 的每個入口都先看 HALF.on。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const STAGE = fs.readFileSync(path.join(__dirname, '..', 'stage.html'), 'utf8');

/** stage.html「右半邊的參數」那一段 → { halfOptions, halfWant, halfPeriodicDue, leafPeekMs, HALF_PEEK_MS, HALF_POUR_HOLD_MS, HALF_READ_MS } */
function halfSection() {
  const a = STAGE.indexOf('// ---------- 右半邊的參數（');
  const b = STAGE.indexOf('// ---------- 右半邊的參數到這裡');
  assert.ok(a >= 0 && b > a, 'stage.html 要有「右半邊的參數」那一段');
  return new Function(`'use strict'; ${STAGE.slice(a, b)}
    return { halfOptions, halfWant, halfPeriodicDue, leafPeekMs, HALF_PEEK_MS, HALF_POUR_HOLD_MS, HALF_READ_MS };`)();
}
const opts = (q) => halfSection().halfOptions(new URLSearchParams(q));

/** 樣式表後面那一小段 script（畫出任何東西以前就換版面） */
function earlyScript() {
  const a = STAGE.indexOf('</style>');
  const s = STAGE.indexOf('<script>', a);
  const e = STAGE.indexOf('</script>', s);
  assert.ok(a > 0 && s > a && e > s, '樣式表後面要有一小段 script');
  return { src: STAGE.slice(s + '<script>'.length, e), start: s, end: e + '</script>'.length };
}
/** 用假的 location／document 跑那一小段 → { half: 有沒有加 class, black: --black } */
function runEarly(q) {
  const cls = new Set(), style = {};
  const document = { documentElement: { classList: { add: (c) => cls.add(c) }, style: { setProperty: (k, v) => { style[k] = v; } } } };
  new Function('location', 'document', 'URLSearchParams', earlyScript().src)({ search: '?' + q }, document, URLSearchParams);
  return { half: cls.has('half'), black: style['--black'] || null };
}

/** 只放右半邊的那一段 CSS */
function halfCss() {
  const a = STAGE.indexOf('/* ---------- 只放右半邊（?half=right');
  const b = STAGE.indexOf('/* ---------- 只放右半邊到這裡');
  assert.ok(a >= 0 && b > a, 'stage.html 要有「只放右半邊」那一段 CSS');
  return { css: STAGE.slice(a, b), a, b };
}
/** 一段 CSS 裡所有規則的選擇器（去掉註解；@media 裡面的也算） */
function selectors(css) {
  const out = [];
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{};]+)\{/g;
  let m;
  while ((m = re.exec(src))) {
    const sel = m[1].trim();
    if (sel.startsWith('@')) continue;
    out.push(...sel.split(',').map((s) => s.trim()).filter(Boolean));
  }
  return out;
}

test('只放右半邊：?half=right 才打開（大小寫、前後空白不拘）；沒有參數或別的值就是原本的版面', () => {
  assert.equal(opts('').on, false);
  assert.equal(opts('demo=1').on, false);
  assert.equal(opts('half=right').on, true);
  assert.equal(opts('half=Right').on, true);
  assert.equal(opts('half=%20right%20').on, true);
  for (const v of ['left', '1', '', 'true', 'rightt']) assert.equal(opts('half=' + v).on, false, v);
  // 和其他參數一起用
  const o = opts('demo=fail&half=right&every=10&start=10:00&show=3&finale=2&pot=1&black=40');
  assert.deepEqual(o, { on: true, black: 40, potMs: 60000 });
});

test('只放右半邊：?black 全黑的寬度 30–70 %（預設 50）；?pot 幾分鐘浮一次（預設 3；0 = 不定時浮）', () => {
  assert.equal(opts('half=right').black, 50);
  assert.equal(opts('half=right&black=35').black, 35);
  assert.equal(opts('half=right&black=10').black, 30);
  assert.equal(opts('half=right&black=95').black, 70);
  assert.equal(opts('half=right&black=').black, 50);
  assert.equal(opts('half=right&black=abc').black, 50);
  assert.equal(opts('half=right&black=55.5').black, 55.5);
  assert.equal(opts('half=right').potMs, 180000);
  assert.equal(opts('half=right&pot=0').potMs, 0);
  assert.equal(opts('half=right&pot=0.2').potMs, 12000);
  assert.equal(opts('half=right&pot=-3').potMs, 0);
  assert.equal(opts('half=right&pot=x').potMs, 180000);
  assert.equal(opts('half=right&pot=1000').potMs, 120 * 60000);
});

test('只放右半邊：版面在畫出任何東西以前就換好（樣式表後面、山和版面的標記前面），判斷和 halfOptions 一樣', () => {
  const { start, end } = earlyScript();
  assert.ok(end < STAGE.indexOf('<div class="sky"'), '在山的標記前面');
  assert.ok(end < STAGE.indexOf('<div class="stage"'), '在版面的標記前面');
  const qs = ['', 'demo=1', 'half=right', 'half=Right', 'half=%20right%20', 'half=left', 'half=', 'half=rightt',
    'half=right&black=35', 'half=right&black=10', 'half=right&black=95', 'half=right&black=', 'half=right&black=abc',
    'half=right&black=55.5', 'half=right&black=%20', 'black=40', 'demo=finale&half=right&black=65&pot=0'];
  for (const q of qs) {
    const o = opts(q), got = runEarly(q);
    assert.equal(got.half, o.on, q);
    assert.equal(got.black, o.on ? o.black + 'vw' : null, q);
  }
  // 主程式不再自己換一次（只有一個地方）
  const main = STAGE.slice(end);
  assert.ok(!/classList\.add\('half'\)/.test(main));
  assert.ok(start > 0);
});

test('只放右半邊：茶壺浮著＝寫歌、等著倒茶、倒茶、新葉子、「浮上來看一下」；放定稿時一律不浮；倒完先沉', () => {
  const { halfWant } = halfSection();
  const base = { finale: false, up: false, sink: false, gen: false, pour: false, pourWait: false, leaves: false, peekUntil: 0, now: 50000, readUntil: 0 };
  assert.equal(halfWant(base), false);
  for (const k of ['gen', 'pour', 'pourWait', 'leaves']) {
    assert.equal(halfWant({ ...base, [k]: true }), true, k);
    assert.equal(halfWant({ ...base, finale: true, [k]: true }), false, '定稿：' + k);
  }
  assert.equal(halfWant({ ...base, peekUntil: 50001 }), true);
  assert.equal(halfWant({ ...base, peekUntil: 50000 }), false, '時間到就沉');
  assert.equal(halfWant({ ...base, finale: true, peekUntil: 90000 }), false);
  // 倒完茶一定先沉下去，就算精靈又開始寫下一首（剛倒的那一首要先上歌紙）
  assert.equal(halfWant({ ...base, up: true, sink: true, gen: true }), false);
  assert.equal(halfWant({ ...base, up: true, sink: true, pourWait: true, leaves: true, peekUntil: 90000 }), false);
});

test('只放右半邊：歌紙一定放得夠久——放夠以前什麼都不讓茶壺浮上來（倒茶中除外），已經浮著的照樣浮著', () => {
  const { halfWant, HALF_READ_MS } = halfSection();
  assert.equal(HALF_READ_MS, 12000, '浮現完以後至少再放 12 秒');
  const base = { finale: false, up: false, sink: false, gen: false, pour: false, pourWait: false, leaves: false, peekUntil: 0, now: 50000, readUntil: 60000 };
  for (const k of ['gen', 'pourWait', 'leaves']) {
    assert.equal(halfWant({ ...base, [k]: true }), false, '歌紙還沒放夠：' + k + ' 先等');
    assert.equal(halfWant({ ...base, [k]: true, now: 60000 }), true, '放夠了：' + k + ' 才浮');
    assert.equal(halfWant({ ...base, [k]: true, up: true }), true, '已經浮著：' + k + ' 繼續浮');
  }
  assert.equal(halfWant({ ...base, peekUntil: 70000 }), false);
  assert.equal(halfWant({ ...base, pour: true }), true, '倒茶中一定浮著');
});

test('只放右半邊：一直有人送詞（每 30 秒請寫一首）時，每一首新歌都完整浮現、再放至少 12 秒才被茶壺蓋住', () => {
  // 用 halfWant／halfPeriodicDue 和頁面上的節奏模擬：每 30 秒（從上一次請寫歌算）請寫一首，寫 G 秒；
  // 浮上來 1.4 秒、倒茶 4.6 秒、沉下去以後歌一字一字浮現約 6.2 秒
  const { halfWant, halfPeriodicDue, HALF_READ_MS, HALF_POUR_HOLD_MS } = halfSection();
  const RISE = 1400, REVEAL = 6200, TICK = 30000;
  for (const G of [8000, 15000, 24000, 34000, 60000]) {
    const s = { up: false, upAt: 0, downAt: 0, sink: false, gen: false, pour: false, pourAt: 0, pourWait: false, peekUntil: 0, shownAt: 0 };
    let nextPost = 5000, genEnd = Infinity, reveals = [];
    for (let now = 0; now < 600000; now += 100) {
      if (now >= nextPost && !s.gen) { s.gen = true; genEnd = now + G; }
      if (s.gen && now >= genEnd) { s.gen = false; s.pourWait = true; nextPost = Math.max(genEnd - G + TICK, now + 1000); }
      if (s.pour && now >= s.pourAt + HALF_POUR_HOLD_MS) { s.pour = false; s.sink = true; }
      if (s.sink && !s.up) s.sink = false;
      const readUntil = Math.max(s.shownAt + REVEAL, s.downAt + RISE) + HALF_READ_MS;
      if (halfPeriodicDue({ potMs: 180000, up: s.up, finale: false, downAt: s.downAt, now, readUntil })) s.peekUntil = now + 12000;
      const want = halfWant({ finale: false, up: s.up, sink: s.sink, gen: s.gen, pour: s.pour, pourWait: s.pourWait, leaves: false, peekUntil: s.peekUntil, now, readUntil });
      if (want !== s.up) {
        s.up = want;
        if (want) {
          s.upAt = now;
          if (reveals.length) reveals[reveals.length - 1].coveredAt = now;
        } else {
          s.downAt = now; s.sink = false; s.peekUntil = 0;
          if (!s.pourWait && !s.pour && s.lastPoured) { s.shownAt = now; reveals.push({ at: now }); s.lastPoured = false; }
        }
      }
      if (s.up && now >= s.upAt + RISE && s.pourWait) { s.pourWait = false; s.pour = true; s.pourAt = now; s.lastPoured = true; }
    }
    assert.ok(reveals.length >= 3, `G=${G / 1000}s：新歌有上歌紙（${reveals.length} 首）`);
    for (const r of reveals) {
      if (r.coveredAt == null) continue;
      assert.ok(r.coveredAt - r.at >= REVEAL + HALF_READ_MS, `G=${G / 1000}s：歌紙只放了 ${(r.coveredAt - r.at) / 1000} 秒`);
    }
  }
});

test('只放右半邊：定時浮從上一次沉下去算、也要等歌紙放夠；浮著、放定稿、?pot=0 都不算；新葉子浮 7–14 秒', () => {
  const { halfPeriodicDue, leafPeekMs, HALF_PEEK_MS } = halfSection();
  const s = { potMs: 180000, up: false, finale: false, downAt: 0, now: 180000, readUntil: 0 };
  assert.equal(halfPeriodicDue(s), true);
  assert.equal(halfPeriodicDue({ ...s, now: 179999 }), false);
  assert.equal(halfPeriodicDue({ ...s, readUntil: 180001 }), false, '歌紙還沒放夠');
  assert.equal(halfPeriodicDue({ ...s, up: true }), false);
  assert.equal(halfPeriodicDue({ ...s, finale: true }), false);
  assert.equal(halfPeriodicDue({ ...s, potMs: 0, now: 1e12 }), false);
  assert.equal(HALF_PEEK_MS, 12000, '定時浮上來停約 12 秒');
  assert.equal(leafPeekMs(1, 1400), 7000);
  assert.equal(leafPeekMs(3, 1400), 1400 + 2200 + 1000 + 3000);
  assert.equal(leafPeekMs(40, 1400), 14000);
  // 浮上來的時間和 CSS 的轉場一樣長（歌紙先淡 0.3 秒，再浮 1.1 秒；減少動態 0.3 秒＋淡入 0.8 秒）
  assert.match(STAGE, /const halfRiseMs = \(\) => \(reduced\(\) \? 1100 : 1400\);/);
  const { css } = halfCss();
  assert.match(css, /html\.half \.stage\.pot-up \.pot-panel \{[^}]*transition: transform 1\.1s var\(--ease-out\) 0\.3s;/);
  assert.match(css, /html\.half \.stage\.pot-up \.pot-panel \{ opacity: 1; transition: opacity 0\.8s ease 0\.3s !important; \}/);
});

test('只放右半邊：倒茶的計時和原本一樣，倒完（POUR_AT.done）茶壺才沉、歌紙才回來；茶流進杯子時才算多一泡', () => {
  const { HALF_POUR_HOLD_MS } = halfSection();
  const done = Number((STAGE.match(/const POUR_AT = \{[^}]*done: (\d+) \}/) || [])[1]);
  assert.equal(HALF_POUR_HOLD_MS, done);
  assert.match(STAGE, /const hold = HALF\.on \? HALF_POUR_HOLD_MS : POUR_HOLD_MS;\s*pourHoldUntil = Date\.now\(\) \+ hold;/);
  assert.match(STAGE, /at\(hold \+ 30, \(\) => \{ if \(HALF\.on\) halfPoured\(\); render\(\); \}\);/);
  assert.match(STAGE, /if \(HALF\.on\) at\(POUR_AT\.stream \+ 30, renderPot\);/);
  assert.match(STAGE, /return half\.pourWait \|\| \(half\.pour && Date\.now\(\) < half\.pourAt \+ POUR_AT\.stream\);/);
  assert.match(STAGE, /const POUR_HOLD_MS = 3500;/, '一般版面的倒茶不變');
});

test('只放右半邊的 CSS 全部掛在 html.half 底下；左邊全黑：底色 #000，山、紙紋、版面都從 --black 開始', () => {
  const { css, a, b } = halfCss();
  const sels = selectors(css);
  assert.ok(sels.length > 20, '有抓到規則');
  for (const s of sels) assert.ok(s.startsWith('html.half'), '沒掛在 html.half 底下：' + s);
  // 其他地方的 CSS 不認得 half／pot-up（一般版面完全不受影響）
  const styleEnd = STAGE.indexOf('</style>');
  const rest = STAGE.slice(0, a) + STAGE.slice(b, styleEnd);
  assert.ok(!/\.half\b|pot-up/.test(rest.replace(/\/\*[\s\S]*?\*\//g, '')), '只放右半邊的規則跑到別段去了');
  assert.ok(b < styleEnd, '在 <style> 裡、而且在減少動態那一段之後（蓋得過它）');
  assert.ok(a > STAGE.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(css, /html\.half \{ --black: 50vw; --rw: calc\(100vw - var\(--black\)\); background: #000;/);
  assert.match(css, /html\.half body \{ background: #000;/);
  assert.match(css, /html\.half body::before, html\.half body::after \{ left: var\(--black\); \}/);
  assert.match(css, /html\.half \.sky \{ left: var\(--black\);/);
  assert.match(css, /html\.half \.stage \{\s*width: var\(--rw\); margin-left: var\(--black\); overflow: hidden;/);
  assert.match(css, /html\.half:has\(\.stage\.calm\)[^{]*\{ cursor: none; \}/, '滑鼠不動時黑的那邊也不顯示游標');
  // 寫歌時歌紙上的歌不淡下去；紙條固定在右下角
  assert.match(css, /html\.half \.song\.dim \{ opacity: 1; \}/);
  assert.match(css, /html\.half \.stage > \.conjure \{\s*position: absolute;/);
  // 放定稿時收起頁首的線稿，藥丸才不會擠到第二行
  assert.match(css, /html\.half \.head:has\(\.cycle\.live\) \.head-art \{ display: none; \}/);
});

test('只放右半邊：JS 的每個入口都先看 HALF.on（沒有 ?half=right 時一行都不跑）', () => {
  assert.match(STAGE, /const HALF = halfOptions\(params\);/);
  const guarded = [
    /if \(HALF\.on\) renderPot\(\);/,
    /if \(HALF\.on\) renderHalf\(\);/,
    /\(HALF\.on \? halfPour : pour\)\(\);/,
    /if \(HALF\.on && halfHoldSong\(key\)\) return;/,
    /if \(HALF\.on && half\.held\) return;/,
    /if \(HALF\.on && halfWaitLeaves\(leafKeys\(potWords\(cyc\.start\)\.slice\(0, LEAF_MAX\)\)\)\) return;/,
    /potSongs\(cyc\.start\)\.length - \(HALF\.on && halfUnpoured\(\) \? 1 : 0\);/,
    /if \(HALF\.on\) fitSongWidth\(fit\);/,
    /if \(HALF\.on\) setupHalf\(\);/,
  ];
  for (const re of guarded) assert.match(STAGE, re);
  // 只放右半邊的函式：除了定義和上面那幾個入口（以及它們彼此之間），沒有別的地方叫
  const a = STAGE.indexOf('// ---------- 只放右半邊（?half=right）：茶壺平常收在下面');
  const b = STAGE.indexOf('function setupHalf()');
  assert.ok(a > 0 && b > a);
  const outside = STAGE.slice(0, a) + STAGE.slice(STAGE.indexOf('\n  }\n', b));
  const calls = (name) => (outside.match(new RegExp(`\\b${name}\\b`, 'g')) || []).length;
  assert.equal(calls('renderHalf'), 1);
  assert.equal(calls('halfPour'), 1);
  assert.equal(calls('halfPoured'), 1);
  assert.equal(calls('halfUnpoured'), 1);
  assert.equal(calls('halfHoldSong'), 1);
  assert.equal(calls('halfWaitLeaves'), 1);
  assert.equal(calls('setupHalf'), 1);
  assert.equal(calls('fitSongWidth'), 2, '一個入口＋定義');
  // 寫歌中的紙條只有右半邊才搬到最外層
  assert.match(STAGE, /function setupHalf\(\) \{[\s\S]*?\$\('#stage'\)\.append\(\$\('#conjure'\)\);/);
  // 一般版面原本的判斷都還在
  assert.match(STAGE, /const on = view\.generating && !cycle\(\)\.finale;/);
  assert.match(STAGE, /if \(Date\.now\(\) < pourHoldUntil\) return;/);
  assert.match(STAGE, /if \(n < 2 \|\| Date\.now\(\) - shownAt < TICK_MS - 2000\) return;/);
});

test('只放右半邊：參數寫在註解裡；畫面上不提（沒有「右半邊」「half」之類的字給觀眾看）', () => {
  for (const p of ['half=right', 'black=50', 'pot=3']) assert.ok(STAGE.includes('?' + p), '註解寫了 ?' + p);
  const { end } = earlyScript();
  const html = STAGE.slice(end, STAGE.indexOf('<script>', end));
  assert.ok(html.includes('<div class="stage"'), '抓到版面的標記');
  assert.ok(!/half|右半邊|全黑/.test(html));
  assert.ok(!/阿山|\bAI\b/.test(STAGE));
});

/* ---------- 後台選的版面（/admin → GET /api/central 的 display） ---------- */

/** 「右半邊的參數」那一段的 displayOptions、newerDisplay */
function displaySection() {
  const a = STAGE.indexOf('// ---------- 右半邊的參數（');
  const b = STAGE.indexOf('// ---------- 右半邊的參數到這裡');
  return new Function(`'use strict'; ${STAGE.slice(a, b)} return { displayOptions, newerDisplay, halfOptions };`)();
}
/** 用假的 location／document／window 跑樣式表後面那一小段（http 開的頁面、這台存過後台的版面） */
function runEarlyWith(q, saved, opts) {
  const cls = new Set(), style = {};
  const document = { documentElement: { classList: { add: (c) => cls.add(c) }, style: { setProperty: (k, v) => { style[k] = v; } } } };
  const store = { 'xb:stage:display': saved === undefined ? null : JSON.stringify(saved) };
  const window = (opts && opts.noStorage) ? {} : { localStorage: { getItem: (k) => (k in store ? store[k] : null) } };
  const location = { search: '?' + q, protocol: (opts && opts.protocol) || 'https:' };
  new Function('location', 'document', 'URLSearchParams', 'window', earlyScript().src)(location, document, URLSearchParams, window);
  return { half: cls.has('half'), black: style['--black'] || null };
}

test('後台選的版面：網址優先、一個參數一個參數看（?half=right／?half=full 鎖版面，?black、?pot 各自鎖）', () => {
  const { displayOptions } = displaySection();
  const o = (q, saved) => displayOptions(new URLSearchParams(q), saved);
  const half = { mode: 'half', black: 40, pot: 5, v: 10 };
  const full = { mode: 'full', black: 60, pot: 1, v: 10 };
  // 沒有後台的設定：和以前一樣
  assert.deepEqual(o('', null), { on: false, black: 50, potMs: 180000, lock: { mode: false, black: false, pot: false } });
  // 網址沒指定 → 照後台
  assert.deepEqual(o('', half), { on: true, black: 40, potMs: 300000, lock: { mode: false, black: false, pot: false } });
  assert.equal(o('', full).on, false);
  assert.equal(o('half=left', half).on, true, '別的值 = 照後台');
  // 網址鎖住版面
  assert.equal(o('half=right', full).on, true);
  assert.equal(o('half=full', half).on, false);
  assert.equal(o('half=FULL', half).lock.mode, true);
  // ?black、?pot 各自鎖住
  assert.deepEqual(o('half=right&black=35', half), { on: true, black: 35, potMs: 300000, lock: { mode: true, black: true, pot: false } });
  assert.deepEqual(o('pot=0', half), { on: true, black: 40, potMs: 0, lock: { mode: false, black: false, pot: true } });
  // 後台的數字也夾在範圍裡；壞掉的就用預設
  assert.deepEqual(o('', { mode: 'half', black: 99, pot: -4 }).black, 70);
  assert.equal(o('', { mode: 'half', black: 99, pot: -4 }).potMs, 0);
  assert.equal(o('', { mode: 'half', black: '40', pot: null }).black, 50);
  assert.equal(o('', { mode: 'weird', black: 40 }).on, false);
  // halfOptions（只看網址）和以前一樣
  const { halfOptions } = displaySection();
  assert.deepEqual(halfOptions(new URLSearchParams('half=right&black=40&pot=1')), { on: true, black: 40, potMs: 60000 });
  assert.deepEqual(halfOptions(new URLSearchParams('half=full')), { on: false, black: 50, potMs: 180000 });
});

test('後台選的版面：只收比手上新的一份（CDN 回舊的一份不會把版面換回去）', () => {
  const { newerDisplay } = displaySection();
  assert.equal(newerDisplay({ mode: 'half', black: 50, pot: 3, v: 11 }, 10), true);
  assert.equal(newerDisplay({ mode: 'half', black: 50, pot: 3, v: 10 }, 10), false, '一樣的版本');
  assert.equal(newerDisplay({ mode: 'full', black: 50, pot: 3, v: 9 }, 10), false, '舊的');
  assert.equal(newerDisplay({ mode: 'half', v: 'x' }, 0), false);
  assert.equal(newerDisplay({ mode: 'left', v: 5 }, 0), false);
  assert.equal(newerDisplay(undefined, 0), false);
  assert.equal(newerDisplay(null, 0), false);
});

test('後台選的版面：開頁時照這台上次拿到的那一份先換好版面（網址有 half= 就照網址；示範、本機檔案不看）', () => {
  const saved = { mode: 'half', black: 40, pot: 3, v: 5 };
  assert.deepEqual(runEarlyWith('', saved), { half: true, black: '40vw' });
  assert.deepEqual(runEarlyWith('black=60', saved), { half: true, black: '60vw' }, '網址的 ?black 優先');
  assert.deepEqual(runEarlyWith('half=full', saved), { half: false, black: null });
  assert.deepEqual(runEarlyWith('demo=1', saved), { half: false, black: null });
  assert.deepEqual(runEarlyWith('', saved, { protocol: 'file:' }), { half: false, black: null });
  assert.deepEqual(runEarlyWith('', { mode: 'full', black: 40, v: 5 }), { half: false, black: null });
  assert.deepEqual(runEarlyWith('', { mode: 'half', black: 95, v: 5 }), { half: true, black: '70vw' });
  assert.deepEqual(runEarlyWith('', 'garbage'), { half: false, black: null });
  assert.deepEqual(runEarlyWith('', saved, { noStorage: true }), { half: false, black: null }, '沒有 localStorage 就和以前一樣');
  assert.deepEqual(runEarlyWith('half=right&black=35', { mode: 'full', v: 5 }), { half: true, black: '35vw' });
  assert.deepEqual(runEarlyWith('half=right', { mode: 'full', black: 45, v: 5 }), { half: true, black: '45vw' }, '?half 只鎖版面，黑色寬度照後台');
  // 和主程式的判斷一樣
  const { displayOptions } = displaySection();
  for (const [q, s] of [['', saved], ['black=60', saved], ['half=full', saved], ['half=right', { mode: 'full', black: 45, v: 1 }], ['', null]]) {
    const o = displayOptions(new URLSearchParams(q), s), got = runEarlyWith(q, s === null ? undefined : s);
    assert.equal(got.half, o.on, q);
    assert.equal(got.black, o.on ? o.black + 'vw' : null, q);
  }
});

test('後台選的版面：開著的投影幕不重新整理就換（GET 帶回來的才收、倒茶中先不換、換的時候右半邊的狀態從頭來）', () => {
  // 只有真的連伺服器時收（示範模式不看後台），收到就記在這台
  assert.match(STAGE, /takeDisplay\(r\.body\.display\);\s*return r\.body;/);
  assert.match(STAGE, /function takeDisplay\(d\) \{\s*if \(DEMO \|\| !newerDisplay\(d, displayV\)\) return;/);
  assert.match(STAGE, /localStorage\.setItem\(DISPLAY_KEY,/);
  // 倒茶中、等著倒茶時先不換；每次 render 再看一次
  const a = STAGE.indexOf('function applyDisplay()');
  const body = STAGE.slice(a, STAGE.indexOf('\n  }\n', a));
  assert.ok(a > 0);
  assert.match(body, /if \(half\.pour \|\| half\.pourWait \|\| Date\.now\(\) < pourHoldUntil\) return;/);
  assert.match(STAGE, /if \(HALF\.on\) renderHalf\(\);\s*applyDisplay\(\);/);
  // 換版面：計時器清掉、茶壺收回去、class 用 toggle（主程式不 add）、紙條搬回原位、目前的歌重新浮現
  assert.match(body, /clearTimeout\(half\.timer\);/);
  assert.match(body, /\$\('#stage'\)\.classList\.remove\('pot-up'\);/);
  assert.match(body, /root\.classList\.toggle\('half', d\.on\);/);
  assert.match(body, /\$\('\.song-area'\)\.append\(\$\('#conjure'\)\);/);
  assert.match(body, /shown\.songKey = null;/);
  assert.ok(!/location\.reload/.test(STAGE), '不重新整理（F 的全螢幕會掉）');
  // 右半邊的計時只開一次，全螢幕時不跑
  assert.match(STAGE, /if \(!halfTicker\) halfTicker = setInterval\(\(\) => \{ if \(HALF\.on\) renderHalf\(\); \}, 500\);/);
});
