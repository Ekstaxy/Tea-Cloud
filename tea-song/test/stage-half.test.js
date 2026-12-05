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

/** stage.html「右半邊的參數」那一段 → { halfOptions, halfWant, HALF_POUR_HOLD_MS, HALF_READ_MS } */
function halfSection() {
  const a = STAGE.indexOf('// ---------- 右半邊的參數（');
  const b = STAGE.indexOf('// ---------- 右半邊的參數到這裡');
  assert.ok(a >= 0 && b > a, 'stage.html 要有「右半邊的參數」那一段');
  return new Function(`'use strict'; ${STAGE.slice(a, b)}
    return { halfOptions, halfWant, HALF_POUR_HOLD_MS, HALF_READ_MS };`)();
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
  assert.deepEqual(o, { on: true, black: 40 }, '?pot 不再用（茶壺只在寫歌時浮上來）');
});

test('只放右半邊：?black 黑色區塊的寬度 30–70 %（預設 50）；?pot 不再用', () => {
  assert.equal(opts('half=right').black, 50);
  assert.equal(opts('half=right&black=35').black, 35);
  assert.equal(opts('half=right&black=10').black, 30);
  assert.equal(opts('half=right&black=95').black, 70);
  assert.equal(opts('half=right&black=').black, 50);
  assert.equal(opts('half=right&black=abc').black, 50);
  assert.equal(opts('half=right&black=55.5').black, 55.5);
  for (const q of ['pot=0', 'pot=3', 'pot=x']) assert.deepEqual(opts('half=right&' + q), { on: true, black: 50 }, q);
  assert.ok(!/potMs/.test(STAGE), '茶壺不再定時浮');
});

test('只放右半邊：版面在畫出任何東西以前就換好（樣式表後面、山和版面的標記前面），判斷和 halfOptions 一樣', () => {
  const { start, end } = earlyScript();
  assert.ok(end < STAGE.indexOf('<div class="sky"'), '在山的標記前面');
  assert.ok(end < STAGE.indexOf('<div class="stage"'), '在版面的標記前面');
  const qs = ['', 'demo=1', 'half=right', 'half=Right', 'half=%20right%20', 'half=left', 'half=', 'half=rightt',
    'half=right&black=35', 'half=right&black=10', 'half=right&black=95', 'half=right&black=', 'half=right&black=abc',
    'half=right&black=55.5', 'half=right&black=%20', 'black=40', 'demo=carry&half=right&black=65&pot=0'];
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

test('只放右半邊：茶壺只有寫歌、等著倒茶、倒茶時浮上來；倒完先縮回角落（2026-12-04 起沒有定稿，舊的 finale 欄位不理）', () => {
  const { halfWant } = halfSection();
  const base = { up: false, dock: false, gen: false, pour: false, pourWait: false, now: 50000, readUntil: 0 };
  assert.equal(halfWant(base), false, '平常縮在角落');
  for (const k of ['gen', 'pour', 'pourWait']) {
    assert.equal(halfWant({ ...base, [k]: true }), true, k);
    assert.equal(halfWant({ ...base, finale: true, [k]: true }), true, '沒有定稿了：' + k + ' 照樣浮');
  }
  // 不再定時浮、新葉子也不讓它浮（舊的欄位傳進來也不理）
  assert.equal(halfWant({ ...base, leaves: true, peekUntil: 90000 }), false);
  assert.equal(halfWant({ ...base, up: true }), false, '沒事就縮回去');
  // 倒完茶一定先縮回角落，就算精靈又開始寫下一首（剛倒的那一首要先上歌紙）
  assert.equal(halfWant({ ...base, up: true, dock: true, gen: true }), false);
  assert.equal(halfWant({ ...base, up: true, dock: true, pourWait: true }), false);
});

test('只放右半邊：歌紙一定放得夠久——放夠以前什麼都不讓茶壺浮上來（倒茶中除外），已經浮著的照樣浮著', () => {
  const { halfWant, HALF_READ_MS } = halfSection();
  assert.equal(HALF_READ_MS, 12000, '浮現完以後至少再放 12 秒');
  const base = { up: false, dock: false, gen: false, pour: false, pourWait: false, now: 50000, readUntil: 60000 };
  for (const k of ['gen', 'pourWait']) {
    assert.equal(halfWant({ ...base, [k]: true }), false, '歌紙還沒放夠：' + k + ' 先等');
    assert.equal(halfWant({ ...base, [k]: true, now: 60000 }), true, '放夠了：' + k + ' 才浮');
    assert.equal(halfWant({ ...base, [k]: true, up: true }), true, '已經浮著：' + k + ' 繼續浮');
  }
  assert.equal(halfWant({ ...base, pour: true }), true, '倒茶中一定浮著');
});

test('只放右半邊：每 30 秒就寫一首新歌時（最快的情況：SPIRIT_CENTRAL_GAP_S=30，或工作人員一直按「馬上寫一首」），每一首新歌都完整浮現、再放至少 12 秒才被茶壺蓋住；沒在寫歌時茶壺一直在角落', () => {
  // 用 halfWant 和頁面上的節奏模擬：每 30 秒（從上一次請寫歌算）請寫一首，寫 G 秒；
  // 浮上來 1.4 秒、倒茶 4.6 秒、縮回去以後歌一字一字浮現約 6.2 秒
  const { halfWant, HALF_READ_MS, HALF_POUR_HOLD_MS } = halfSection();
  const RISE = 1400, REVEAL = 6200, TICK = 30000;
  for (const G of [8000, 15000, 24000, 34000, 60000]) {
    const s = { up: false, upAt: 0, downAt: 0, dock: false, gen: false, pour: false, pourAt: 0, pourWait: false, shownAt: 0 };
    let nextPost = 5000, genEnd = Infinity, reveals = [], idleUp = 0;
    for (let now = 0; now < 600000; now += 100) {
      if (now >= nextPost && !s.gen) { s.gen = true; genEnd = now + G; }
      if (s.gen && now >= genEnd) { s.gen = false; s.pourWait = true; nextPost = Math.max(genEnd - G + TICK, now + 1000); }
      if (s.pour && now >= s.pourAt + HALF_POUR_HOLD_MS) { s.pour = false; s.dock = true; }
      if (s.dock && !s.up) s.dock = false;
      const readUntil = Math.max(s.shownAt + REVEAL, s.downAt + RISE) + HALF_READ_MS;
      const want = halfWant({ up: s.up, dock: s.dock, gen: s.gen, pour: s.pour, pourWait: s.pourWait, now, readUntil });
      if (want !== s.up) {
        s.up = want;
        if (want) {
          s.upAt = now;
          if (reveals.length) reveals[reveals.length - 1].coveredAt = now;
        } else {
          s.downAt = now; s.dock = false;
          if (!s.pourWait && !s.pour && s.lastPoured) { s.shownAt = now; reveals.push({ at: now }); s.lastPoured = false; }
        }
      }
      if (s.up && !s.gen && !s.pourWait && !s.pour && !s.dock) idleUp++;
      if (s.up && now >= s.upAt + RISE && s.pourWait) { s.pourWait = false; s.pour = true; s.pourAt = now; s.lastPoured = true; }
    }
    assert.ok(reveals.length >= 3, `G=${G / 1000}s：新歌有上歌紙（${reveals.length} 首）`);
    assert.equal(idleUp, 0, `G=${G / 1000}s：沒在寫歌、倒茶時茶壺不浮著`);
    for (const r of reveals) {
      if (r.coveredAt == null) continue;
      assert.ok(r.coveredAt - r.at >= REVEAL + HALF_READ_MS, `G=${G / 1000}s：歌紙只放了 ${(r.coveredAt - r.at) / 1000} 秒`);
    }
  }
});

test('只放右半邊：沒有定時浮、新葉子不讓茶壺浮（那些常數和函式都拿掉了）；浮上來的時間和 CSS 一樣長', () => {
  for (const gone of ['HALF_PEEK_MS', 'halfPeriodicDue', 'leafPeekMs', 'leafDropMs', 'halfWaitLeaves', 'peekUntil', 'dropUntil', 'potMs']) {
    assert.ok(!STAGE.includes(gone), '還有 ' + gone);
  }
  // 浮上來的時間和 CSS 的轉場一樣長（歌紙先淡 0.3 秒，再放大 1.1 秒；減少動態 0.3 秒＋歌紙淡入 0.8 秒）
  assert.match(STAGE, /const halfRiseMs = \(\) => \(reduced\(\) \? 1100 : 1400\);/);
  const { css } = halfCss();
  assert.match(css, /html\.half \.stage\.pot-up \.pot-panel \{ transform: none; transition: transform 1\.1s var\(--ease-out\) 0\.3s; \}/);
});

test('只放右半邊：茶壺平常縮在頁尾右下角（computeDock 量的 --dock），浮上來時放大回歌紙的位置，不再沉到畫面下面', () => {
  const { css, a, b } = halfCss();
  assert.match(css, /html\.half \.pot-panel \{[^}]*transform-origin: var\(--dock-origin, 50% 50%\); transform: var\(--dock, scale\(0\.15\)\);/);
  assert.match(css, /html\.half \.pot-panel \{[^}]*transition: transform 1s cubic-bezier\(0\.5, 0, 0\.3, 1\);/);
  assert.ok(!css.includes('translateY(calc(100% + 30vh))'), '不再沉到畫面下面');
  assert.ok(!/visibility: hidden/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), '縮在角落時看得到');
  assert.match(css, /html\.half \.stage:not\(\.pot-up\) \.pot-head, html\.half \.stage:not\(\.pot-up\) \.drift \{ opacity: 0;/, '縮小時標題和飄的葉子收起來');
  assert.match(css, /html\.half \.pot-panel\.measuring \{ transform: none !important; transition: none !important; \}/);
  // 角落那一格在頁尾裡（最後一個），一般版面不顯示；頁尾右邊留位置給它，紙條和「按 F」都在它左邊
  const foot = STAGE.slice(STAGE.indexOf('<footer class="foot">'), STAGE.indexOf('</footer>'));
  assert.match(foot, /<span class="pot-dock" aria-hidden="true"><\/span>\s*$/);
  const outside = (STAGE.slice(0, a) + STAGE.slice(b, STAGE.indexOf('</style>'))).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(outside, /\.pot-dock \{ display: none; \}/);
  assert.match(css, /html\.half \.pot-dock \{ display: block; position: absolute; right: 0; bottom: 0; width: var\(--dock-w\); aspect-ratio: 400 \/ 280;/);
  assert.match(css, /html\.half \.foot \{[^}]*padding-right: calc\(var\(--dock-w\) \+ 1vw\);/);
  assert.match(css, /html\.half \.hint \{[^}]*right: calc\(var\(--dock-w\) \+ 1vw\);/);
  assert.match(css, /html\.half \.stage > \.conjure \{\s*position: absolute; inset: auto calc\(var\(--rw\) \* 0\.045 \+ var\(--dock-w\) \+ 1vw\)/);
  // computeDock：用版面上的位置（offsetLeft／offsetTop）量，不受 transform 影響、不觸發轉場；設在 #stage
  const body = STAGE.slice(STAGE.indexOf('function computeDock()'), STAGE.indexOf('\n  }\n', STAGE.indexOf('function computeDock()')));
  assert.match(body, /offsetLeft/);
  assert.ok(!/getBoundingClientRect/.test(body));
  assert.match(body, /setProperty\('--dock-origin',/);
  assert.match(body, /setProperty\('--dock', `translate\(/);
  // 倒完茶縮回角落（dock），不是沉下去；縮在角落時壺裡的葉子安靜地換（不落下）
  assert.match(STAGE, /function halfPoured\(\) \{\s*half\.pour = false;\s*half\.dock = true;/);
  assert.match(STAGE, /if \(HALF\.on && !half\.up\) return;/);
});

test('只放右半邊：倒茶的計時和原本一樣，倒完（POUR_AT.done）茶壺才縮回角落、歌紙才回來；茶流進杯子時才算多一泡', () => {
  const { HALF_POUR_HOLD_MS } = halfSection();
  const done = Number((STAGE.match(/const POUR_AT = \{[^}]*done: (\d+) \}/) || [])[1]);
  assert.equal(HALF_POUR_HOLD_MS, done);
  assert.match(STAGE, /const hold = HALF\.on \? HALF_POUR_HOLD_MS : POUR_HOLD_MS;\s*pourHoldUntil = Date\.now\(\) \+ hold;/);
  assert.match(STAGE, /at\(hold \+ 30, \(\) => \{ if \(HALF\.on\) halfPoured\(\); render\(\); \}\);/);
  assert.match(STAGE, /if \(HALF\.on\) at\(POUR_AT\.stream \+ 30, renderPot\);/);
  assert.match(STAGE, /return half\.pourWait \|\| \(half\.pour && Date\.now\(\) < half\.pourAt \+ POUR_AT\.stream\);/);
  assert.match(STAGE, /const POUR_HOLD_MS = 3500;/, '一般版面的倒茶不變');
});

test('只放右半邊的 CSS 全部掛在 html.half 底下；左邊黑色區塊：底色 #000，山、紙紋、版面都從 --black 開始', () => {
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
  // 2026-12-04 起頁首沒有倒數的藥丸：也沒有為它收起線稿的規則
  assert.ok(!/\.cycle/.test(css), '右半邊沒有 .cycle 的樣式');
});

test('只放右半邊：JS 的每個入口都先看 HALF.on（沒有 ?half=right 時一行都不跑）', () => {
  assert.match(STAGE, /const HALF = halfOptions\(params\);/);
  const guarded = [
    /if \(HALF\.on\) renderHalf\(\);/,
    /\(HALF\.on \? halfPour : pour\)\(\);/,
    /if \(HALF\.on && halfHoldSong\(key\)\) return;/,
    /if \(HALF\.on && half\.held\) return;/,
    /if \(HALF\.on && !half\.up\) return;/,
    /const unpoured = HALF\.on && halfUnpoured\(\) && Boolean\(view\.central\) && potStartOf\(view\.central\.at\) === cyc\.start;/,
    /if \(HALF\.on && box\.classList\.contains\('poem'\)\) \{\s*fitHalf\(box, area\);/,
    /if \(HALF\.on\) setupHalf\(\);/,
  ];
  for (const re of guarded) assert.match(STAGE, re);
  // 只放右半邊的函式：除了定義和上面那幾個入口（以及它們彼此之間），沒有別的地方叫
  const a = STAGE.indexOf('// ---------- 只放右半邊（?half=right）：茶壺平常縮在角落');
  const b = STAGE.indexOf('function setupHalf()');
  assert.ok(a > 0 && b > a);
  const outside = STAGE.slice(0, a) + STAGE.slice(STAGE.indexOf('\n  }\n', b));
  const calls = (name) => (outside.match(new RegExp(`\\b${name}\\b`, 'g')) || []).length;
  assert.equal(calls('renderHalf'), 1);
  assert.equal(calls('halfPour'), 1);
  assert.equal(calls('halfPoured'), 1);
  assert.equal(calls('halfUnpoured'), 1);
  assert.equal(calls('halfHoldSong'), 1);
  assert.equal(calls('computeDock'), 0, '只在 setupHalf 和它的 ResizeObserver 裡叫');
  assert.equal(calls('setupHalf'), 1);
  assert.equal((outside.match(/\bfitHalf\(/g) || []).length, 2, '一個入口＋定義');
  assert.ok(!STAGE.includes('fitSongWidth'), '2026-12-06 起寬度也在 fitHalf 裡一起找');
  // 寫歌中的紙條只有右半邊才搬到最外層
  assert.match(STAGE, /function setupHalf\(\) \{[\s\S]*?\$\('#stage'\)\.append\(\$\('#conjure'\)\);/);
  // 茶壺的角落：開右半邊時量一次，大小變了再量（ResizeObserver 裡也先看 HALF.on）
  const setup = STAGE.slice(b, STAGE.indexOf('\n  }\n', b));
  assert.match(setup, /computeDock\(\);[\s\S]*new ResizeObserver\(\(\) => \{ if \(HALF\.on\) computeDock\(\); \}\)/);
  // 一般版面原本的判斷都還在
  assert.match(STAGE, /const on = view\.generating;/);
  assert.match(STAGE, /if \(Date\.now\(\) < pourHoldUntil\) return;/);
  // 平常的輪換照舊等歌紙放滿 28 秒；只有左上的毛筆寫完了才 force（brushFollow）
  assert.match(STAGE, /if \(n < 2 \|\| \(!force && Date\.now\(\) - shownAt < TICK_MS - 2000\)\) return;/);
  assert.equal((STAGE.match(/rotate\(true\)/g) || []).length, 1, '只有 brushFollow 叫 rotate(true)');
  assert.match(fnBody('brushFollow'), /rotate\(true\);/);
});

test('只放右半邊：參數寫在註解裡；畫面上不提（沒有「右半邊」「half」之類的字給觀眾看）', () => {
  for (const p of ['half=right', 'black=50']) assert.ok(STAGE.includes('?' + p), '註解寫了 ?' + p);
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

test('後台選的版面：網址優先、一個參數一個參數看（?half=right／?half=full 鎖版面，?black 鎖寬度；pot 不再用）', () => {
  const { displayOptions } = displaySection();
  const o = (q, saved) => displayOptions(new URLSearchParams(q), saved);
  const half = { mode: 'half', black: 40, pot: 5, v: 10 };
  const full = { mode: 'full', black: 60, pot: 1, v: 10 };
  // 沒有後台的設定：和以前一樣
  assert.deepEqual(o('', null), { on: false, black: 50, lock: { mode: false, black: false } });
  // 網址沒指定 → 照後台
  assert.deepEqual(o('', half), { on: true, black: 40, lock: { mode: false, black: false } });
  assert.equal(o('', full).on, false);
  assert.equal(o('half=left', half).on, true, '別的值 = 照後台');
  // 網址鎖住版面
  assert.equal(o('half=right', full).on, true);
  assert.equal(o('half=full', half).on, false);
  assert.equal(o('half=FULL', half).lock.mode, true);
  // ?black 鎖住寬度；?pot 不理
  assert.deepEqual(o('half=right&black=35', half), { on: true, black: 35, lock: { mode: true, black: true } });
  assert.deepEqual(o('pot=0', half), { on: true, black: 40, lock: { mode: false, black: false } });
  // 後台的數字也夾在範圍裡；壞掉的就用預設
  assert.deepEqual(o('', { mode: 'half', black: 99, pot: -4 }).black, 70);
  assert.equal(o('', { mode: 'half', black: '40', pot: null }).black, 50);
  assert.equal(o('', { mode: 'weird', black: 40 }).on, false);
  // halfOptions（只看網址）和以前一樣
  const { halfOptions } = displaySection();
  assert.deepEqual(halfOptions(new URLSearchParams('half=right&black=40&pot=1')), { on: true, black: 40 });
  assert.deepEqual(halfOptions(new URLSearchParams('half=full')), { on: false, black: 50 });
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
  assert.match(STAGE, /if \(!halfTicker\) halfTicker = setInterval\(\(\) => \{ if \(HALF\.on\) \{ renderHalf\(\); brushFollow\(\); \} \}, 500\);/);
});

/* ---------- 左邊的影片（js/stage-video.js；工作人員選的、存在這台瀏覽器裡） ---------- */

/** 一個函式的本體（到第一個縮排兩格的 }） */
function fnBody(name) {
  const a = STAGE.indexOf('function ' + name + '(');
  assert.ok(a > 0, '要有 ' + name);
  return STAGE.slice(a, STAGE.indexOf('\n  }\n', a));
}

test('左邊的影片：標記在樣式表後面那一小段 script 和山的中間；<video> 循環、不自己播、沒有控制列、沒有 src', () => {
  const { end } = earlyScript();
  const a = STAGE.indexOf('<div class="film" id="film"');
  assert.ok(a > end && a < STAGE.indexOf('<div class="sky"'), '在樣式表後面那一小段 script 和山的中間');
  const box = STAGE.slice(a, STAGE.indexOf('</div>', a));
  // 兩支輪流（2026-12-06）：影片 1、影片 2 各一個 <video>，都一樣（JS 照有幾支設 loop）
  const tags = box.match(/<video[^>]*>/g);
  assert.equal(tags.length, 2);
  assert.match(tags[0], /id="film-video"/);
  assert.match(tags[1], /id="film-video-2"/);
  for (const tag of tags) {
    assert.match(tag, /\bloop\b/);
    assert.match(tag, /\bplaysinline\b/);
    assert.match(tag, /\bpreload="auto"/);
    assert.ok(!/\bautoplay\b|\bcontrols\b|\bsrc=/.test(tag), tag);
  }
  assert.match(STAGE, /<input type="file" id="film-pick" accept="video\/\*,\.mov,\.mp4,\.m4v,\.webm" hidden>/);
  // 給工作人員的紙條：說按一下就有聲音（觀眾看到也看得懂，不提版面）
  assert.match(STAGE, /<p class="film-tip" id="film-tip" hidden>按一下這裡或任一鍵開聲音<\/p>/);
});

// 2026-12-04 使用者：「把影片再放大一些 可以裁掉旁邊一點沒關係 到大概紅線的地方」
test('左邊的影片：CSS——平常不顯示；只放右半邊、有影片（.on）時在黑色區塊上面靠頂、一樣寬，放大 1.085 倍、左右裁一點、上下不裁', () => {
  const { css, a, b } = halfCss();
  assert.match(css, /html\.half \.film\.on \{[^}]*position: fixed; inset: 0 auto auto 0; width: var\(--black\); height: var\(--film-h\);[^}]*background: #000; overflow: hidden;/);
  // 影片靠頂：高度 = min(黑色寬度 × 影片的高寬比 × 放大倍數, max(72vh, 沒放大的高), 75vh)（JS 照影片設 --film-ar，預設 16:9）：
  // 放大不會讓 16:9、黑 70 % 的葉子少於 28vh（沒放大就已經更高的照舊）
  assert.match(css, /html\.half \{ --film-ar: 0\.5625; --film-zoom: 1\.085; --film-h: min\(calc\(var\(--black\) \* var\(--film-ar\) \* var\(--film-zoom\)\), max\(72vh, calc\(var\(--black\) \* var\(--film-ar\)\)\), 75vh\); \}/);
  // 影片照自己的比例和影片區一樣高（上下不裁）、左右置中，寬出來的左右被 .film 剪掉；畫面靠上對齊
  assert.match(css, /html\.half \.film video \{ position: absolute; top: 0; left: 50%; width: calc\(var\(--film-h\) \/ var\(--film-ar\)\); max-width: none; height: 100%; transform: translateX\(-50%\); object-fit: cover; object-position: 50% 0; \}/);
  // 使用者的 16:10（2000×1250）、黑 70 %：到紅線（約 855）
  const zoom = Number(css.match(/--film-zoom: ([\d.]+);/)[1]);
  assert.ok(Math.abs(2000 * 0.7 * 0.5625 * zoom - 855) < 3, '到紅線');
  // ?filmzoom 在樣式表後面那一小段 script：1–1.3，不合的不設
  const zoomOf = (q) => {
    const style = {};
    const document = { documentElement: { classList: { add() {} }, style: { setProperty: (k, v) => { style[k] = v; } } } };
    new Function('location', 'document', 'URLSearchParams', earlyScript().src)({ search: '?' + q }, document, URLSearchParams);
    return style['--film-zoom'] || null;
  };
  assert.equal(zoomOf('half=right&black=70'), null, '沒給照 CSS 的預設');
  assert.equal(zoomOf('half=right&filmzoom=1.2'), '1.2');
  assert.equal(zoomOf('half=right&filmzoom=0.5'), '1');
  assert.equal(zoomOf('half=right&filmzoom=9'), '1.3');
  assert.equal(zoomOf('half=right&filmzoom=abc'), null);
  assert.equal(zoomOf('half=right&filmzoom='), null);
  assert.equal(zoomOf('filmzoom=1.1'), '1.1', '開頁以後才由後台換成右半邊也照這個');
  assert.match(fnBody('filmAspect'), /setProperty\('--film-ar', \(h \/ w\)\.toFixed\(4\)\)/);
  assert.match(fnBody('filmAspect'), /removeProperty\('--film-ar'\)/);
  // 比例照正在放的那一支（兩支輪流時換過去就跟著換）；沒有在放的 → 預設 16:9
  assert.match(fnBody('filmShow'), /filmAspect\(s\.el\.videoWidth, s\.el\.videoHeight\);/);
  assert.match(fnBody('filmLeave'), /film\.box\.classList\.remove\('on'\);\s*filmAspect\(0, 0\);/);
  assert.match(fnBody('filmClear'), /filmLeave\(n\);/);
  assert.match(fnBody('filmError'), /filmLeave\(s\.n\);/);
  const outside = (STAGE.slice(0, a) + STAGE.slice(b, STAGE.indexOf('</style>'))).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(outside, /\.film \{ display: none; \}/);
  assert.match(outside, /\.film video:not\(\.cur\) \{ visibility: hidden; \}/, '只看得到正在放的那一個（另一個停在開頭、畫面解好了）');
  assert.ok(!/display: none/.test((css.match(/html\.half \.film video \{[^}]*\}/) || [''])[0]), '等著的那一個不能 display: none（換過去會先黑一下）');
  assert.match(outside, /\.film video \{[^}]*object-fit: contain;/);
  assert.ok(!/object-fit: cover/.test(outside), '一般版面不裁切');
});

test('左邊的影片：js/stage-video.js 在版面標記後面、主程式前面載入（樣式表後面那一小段還是第一段 <script>）', () => {
  const tag = '<script src="js/stage-video.js"></script>';
  const s = STAGE.indexOf(tag);
  assert.ok(s > STAGE.indexOf('<div class="stage"'), '在版面標記後面');
  const main = STAGE.indexOf('<script>', s);
  assert.ok(main > s && /^\s*<script>\s*\(function \(\) \{/.test(STAGE.slice(s + tag.length)), '緊接著主程式');
  assert.ok(earlyScript().end < STAGE.indexOf('<div class="film"'));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'js', 'stage-video.js')));
});

test('左邊的影片：示範模式不放、不開頻道；換版面時跟著停／放，但從不換 src、不重新載入（影片不會重頭放）', () => {
  assert.match(fnBody('filmInit'), /^function filmInit\(\) \{\s*if \(DEMO \|\| !SV\) return;/);
  assert.match(STAGE, /let film = null;/);
  assert.match(fnBody('applyDisplay'), /root\.classList\.toggle\('half', d\.on\);\s*filmSync\(\);/);
  assert.match(fnBody('applyDisplay'), /if \(widthChanged\) fitSong\(\);\s*filmPreviewDone\(\);\s*return;/);
  const sync = fnBody('filmSync');
  assert.match(sync, /^function filmSync\(\) \{\s*if \(!film\) return;/);
  assert.ok(!/\.src\s*=[^=]|\.load\(/.test(sync), 'filmSync 不換 src、不 load()');
  assert.ok(!/\.src\s*=[^=]|\.load\(/.test(fnBody('filmBlack')), '換黑色寬度不碰影片');
  assert.match(fnBody('filmBlack'), /setProperty\('--black', b \+ 'vw'\);\s*refit\(\);/);
  // 開始的時候：refit 定義好以後才 filmInit；影片出事（丟出錯誤）不能拖垮投影幕
  const start = STAGE.indexOf('// ---------- 開始 ----------');
  assert.ok(STAGE.indexOf('filmInit();', start) > STAGE.indexOf('const refit = ', start));
  assert.match(STAGE.slice(start), /try \{\s*filmInit\(\);\s*\} catch \(e\) \{\s*film = null;/);
  // applyDisplay 裡叫的兩個也自己接住錯誤（版面不會換到一半）
  assert.match(sync, /if \(!film\) return;\s*try \{/);
  assert.match(fnBody('filmPreviewDone'), /if \(!film\) return;\s*try \{/);
  // 後台套用的版面（同一個瀏覽器）走原本的 takeDisplay（比手上新才收、記在這台、倒茶中先不換）
  assert.match(fnBody('filmMsg'), /m\.type === 'display'\) \{[\s\S]*?takeDisplay\(m\.display\);/);
});

test('左邊的影片：按鍵——F 全螢幕原封不動；V 選影片、M 靜音，按著 Ctrl／Alt／⌘、輸入法組字、按住不放都不算；第一次按任一鍵開聲音、不擋事件', () => {
  assert.match(STAGE, /if \(\(e\.key === 'f' \|\| e\.key === 'F'\) && !e\.ctrlKey && !e\.metaKey && !e\.altKey\) toggleFull\(\);/);
  const key = fnBody('filmKey');
  assert.match(key, /if \(!film \|\| e\.repeat \|\| e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey \|\| e\.isComposing\) return;/);
  assert.match(key, /e\.key === 'v' \|\| e\.key === 'V'/);
  // 紙條說「任一鍵開聲音」：用來開聲音的那一下 M 不再切回靜音（不然按 M 開聲音反而記成靜音）
  assert.match(key, /\(e\.key === 'm' \|\| e\.key === 'M'\) && film\.unblockedBy !== e\)/);
  assert.match(fnBody('filmGesture'), /film\.unblockedBy = e;/);
  assert.match(STAGE, /window\.addEventListener\('keydown', filmGesture, true\);/);
  assert.match(STAGE, /window\.addEventListener\('pointerdown', filmGesture, true\);/);
  assert.ok(!/preventDefault/.test(fnBody('filmGesture')) && !/preventDefault/.test(key));
  // 拖檔案進來一定擋掉預設（不然 Chrome 會離開投影幕）
  assert.match(STAGE, /window\.addEventListener\('drop', \(e\) => \{\s*if \(!files\(e\)\) return;\s*e\.preventDefault\(\);/);
});

test('左邊的影片：音量只記在投影幕（SV.SOUND_KEY），預覽不改 HALF.black、不寫 localStorage；film 的程式不在「右半邊的參數」那一段', () => {
  assert.ok(!STAGE.includes("'xb:stage:sound'"), '用 SV.SOUND_KEY，不另外寫一份');
  assert.match(STAGE, /localStorage\.getItem\(SV\.SOUND_KEY\)/);
  assert.match(STAGE, /localStorage\.setItem\(SV\.SOUND_KEY,/);
  for (const name of ['filmBlack', 'filmMsg', 'filmPreviewDone']) {
    const body = fnBody(name);
    assert.ok(!/HALF\.black\s*=[^=]|localStorage|pendingDisplay\s*=[^=]/.test(body), name);
  }
  const a = STAGE.indexOf('// ---------- 右半邊的參數（');
  const b = STAGE.indexOf('// ---------- 右半邊的參數到這裡');
  assert.ok(!/\bfilm[A-Z]|\bSV\./.test(STAGE.slice(a, b)));
  assert.ok(STAGE.indexOf('// ---------- 左邊的影片（') > STAGE.indexOf('function setupHalf()'));
});

test('左邊的影片：自己停下來時照 SV.pauseAction 決定（Chrome 不准出聲 → 靜音接著放；媒體鍵等外面停的 → 接著放，有次數上限）；關掉時說再見後不再報狀態', () => {
  const paused = fnBody('filmPaused');
  assert.match(paused, /SV\.pauseAction\(\{/);
  assert.match(paused, /act === 'block'\) \{\s*v\.muted = true;\s*film\.blocked = !film\.snd\.muted;/);
  assert.match(paused, /act === 'resume'\)/);
  assert.match(paused, /film\.resumes\.length < 5/);
  // 兩支輪流：只有正在放的那一個（film.cur）的事件算數；error 兩個都接
  const bind = fnBody('filmBind');
  assert.match(bind, /const mine = \(\) => film\.cur === s\.n;/);
  assert.match(bind, /v\.addEventListener\('pause', \(\) => \{ if \(mine\(\)\) filmPaused\(\); \}\);/);
  assert.match(bind, /v\.addEventListener\('ended', \(\) => \{ if \(mine\(\)\) filmEnded\(\); \}\);/);
  assert.match(bind, /v\.addEventListener\('error', \(\) => filmError\(s\)\);/);
  assert.match(fnBody('filmInit'), /for \(const n of SV\.SLOTS\) filmBind\(film\.slots\[n\]\);/);
  assert.match(paused, /hidden: document\.hidden, muted: v\.muted, unlocked: filmUnlocked\(\), ended: v\.ended,/, '放到最後停下來不是被停');
  // 媒體鍵、Windows 的媒體控制不能停投影幕上的影片
  assert.match(STAGE, /for \(const a of \['pause', 'stop'\]\) ms\.setActionHandler\(a, \(\) => \{\}\);/);
  // 關掉時：先 bye，之後 filmPost 什麼都不送（關的時候影片停一下發的狀態不會讓後台以為還開著）
  assert.match(STAGE, /filmPost\(\{ type: 'bye', id: film\.id \}\);\s*film\.gone = true;/);
  assert.match(fnBody('filmPost'), /if \(!film \|\| !film\.chan \|\| film\.gone\) return;/);
  // 後台開聲音：直接試，不准的話 Chrome 會停下影片、由 filmPaused 改回靜音（用 --autoplay-policy 開的 Chrome 也開得了）
  const sound = fnBody('filmSound');
  assert.match(sound, /\} else if \(v\.muted\) \{[\s\S]*?film\.blocked = false;\s*v\.muted = false;/);
  // 換影片：設好新網址就放掉舊的（新的放不出來也不會一直佔著）
  assert.match(fnBody('filmUse'), /v\.src = url;\s*if \(old\) URL\.revokeObjectURL\(old\);/);
});

// 2026-12-05 使用者：「會有播一播聲音被卡掉的問題，修復下，像現在就沒有聲音」
test('左邊的影片：看門狗——每 SV.STATUS_MS 照 SV.watchAction 救一下（停著就放、卡住跳一下或重新載入、聲音改回來）；出錯時隔一分鐘以上可以再重試', () => {
  assert.match(STAGE, /setInterval\(\(\) => \{ filmBlack\(\); filmWatch\(\); filmStatus\(\); \}, SV\.STATUS_MS\);/);
  const watch = fnBody('filmWatch');
  assert.match(watch, /^function filmWatch\(\) \{\s*if \(!film\) return;\s*try \{/, '出事不拖垮投影幕');
  assert.match(watch, /SV\.watchAction\(\{/);
  assert.match(watch, /webkitAudioDecodedByteCount/);
  assert.match(watch, /act === 'play'\) \{\s*filmPlay\(\);/);
  assert.match(watch, /v\.currentTime = t;/, '原地跳一下');
  assert.match(watch, /act === 'reload'\) \{\s*filmReload\(s, t\);/);
  assert.match(watch, /act === 'unblock'\) \{[\s\S]*?film\.blocked = false;\s*v\.muted = film\.snd\.muted;/);
  assert.match(watch, /act === 'sound'\) \{[\s\S]*?v\.volume = film\.snd\.volume;\s*v\.muted = film\.snd\.muted;/);
  // 兩支輪流：只看正在放的那一個；放完停在最後是換下一支（'next'），不是卡住、不是停著
  assert.match(watch, /const s = filmCur\(\);\s*if \(!s\) return;\s*const v = film\.video,/);
  assert.match(watch, /ended: v\.ended && !v\.loop,/);
  assert.match(watch, /if \(act === 'next'\) \{\s*filmEnded\(\);/);
  // 聲音的資料只看解出過聲音的影片（沒有聲軌的不會每分鐘被跳一下）；有沒有聲軌、聲軌在哪裡結束記在各自的位置
  assert.match(watch, /if \(aud > 0\) s\.hasAudio = true;/);
  assert.match(watch, /hasAudio: s\.hasAudio && !\(s\.audEndT != null && t >= s\.audEndT\),/);
  assert.match(fnBody('filmUse'), /played: false, hasAudio: false, audEndT: null \}\);/);
  // 聲軌比畫面早結束（片尾沒有聲音）：跳過一下聲音還是沒進來，就記下聲軌在哪裡結束，之後每一圈都不再為了聲音跳（不會每一圈片尾頓一下）
  assert.match(watch, /else Object\.assign\(film, \{ audNudgedAt: now, audNudgeT: t, audNudgeAud: aud \}\);/);
  assert.match(watch, /if \(film\.audNudgeT != null && advancing && t > film\.audNudgeT \+ 3\) \{\s*if \(aud === film\.audNudgeAud\) s\.audEndT = Math\.min\(/);
  // 換到另一支：看門狗的計時、聲音的資料重新算（換的時候不會誤判卡住）
  assert.match(fnBody('filmShow'), /Object\.assign\(film, \{ stuckT: -1, stuckAt: now, nudged: false, aud: -1, audAt: now, audNudgeT: null \}\);/);
  // 出錯：照 SV.retryIn（以前只試一次、馬上又錯就整場全黑）；每一支各自算；重新載入共用 filmReload，從壞掉的地方接著放
  const err = fnBody('filmError');
  assert.match(err, /const wait = SV\.retryIn\(now, s\.retryAt, s\.played\);/);
  assert.match(err, /if \(wait === 0\) \{[^\n]*\n\s*s\.retryAt = now;/);
  assert.match(err, /filmLeave\(s\.n, true\);/, '正在放的壞了：另一支放得出來就先換過去（沒有就留著等重新載入）');
  assert.match(err, /if \(wait > 0\) \{\s*s\.retryTimer = setTimeout\(\(\) => \{\s*if \(s\.url !== url \|\| !s\.error\) return;\s*s\.retryAt = Date\.now\(\);\s*s\.error = null;\s*filmReload\(s, t\);\s*\}, wait\);/, '放出來過的：隔一陣子再試');
  assert.equal((err.match(/filmReload\(s, t\)/g) || []).length, 2);
  assert.match(fnBody('filmBind'), /v\.addEventListener\('playing', \(\) => \{ s\.played = true; \}\);/);
  assert.match(fnBody('filmUse'), /clearTimeout\(s\.retryTimer\);/, '換影片：舊的重試不再跑');
  assert.match(fnBody('filmClear'), /clearTimeout\(s\.retryTimer\);/);
  assert.ok(!/retried/.test(STAGE.slice(STAGE.indexOf('// ---------- 左邊的影片（'))), '不再只試一次');
  const reload = fnBody('filmReload');
  assert.match(reload, /v\.addEventListener\('loadedmetadata', \(\) => \{\s*if \(s\.url !== url\) return;\s*s\.loading = false;\s*s\.ready = true;\s*try \{ v\.currentTime = t; \}/);
  assert.match(reload, /v\.src = url;/);
  assert.match(reload, /if \(film\.cur === s\.n \|\| !filmOn\(\)\) filmShow\(s\.n\);/, '出錯回到全黑的，讀好了再亮出來（filmShow 設比例、加 on、照版面放）');
  // 全黑那一次（或在旁邊等著的那一支）重新載入 20 秒還讀不好：看門狗看不到，記成出錯、隔 SV.RETRY_GAP_MS 再試（不會一直黑著、後台也看得到）
  assert.match(reload, /if \(film\.cur !== s\.n \|\| !film\.box\.classList\.contains\('on'\)\) \{\s*s\.error = 'decode';\s*clearTimeout\(s\.retryTimer\);\s*s\.retryTimer = setTimeout\(\(\) => \{\s*if \(s\.url !== url \|\| s\.error !== 'decode'\) return;\s*s\.retryAt = Date\.now\(\);\s*s\.error = null;\s*filmReload\(s, t\);\s*\}, SV\.RETRY_GAP_MS\);/);
  assert.match(fnBody('filmUse'), /retryAt: 0, error: null,/);
  // 開始不了（'play'）之後再試成功：錯誤收掉
  assert.equal((fnBody('filmPlay').match(/if \(s\.error === 'play'\) s\.error = null;/g) || []).length, 2);
  // 開聲音的紙條：大、不透明（工作人員在投影幕前一眼看得到）
  const tip = STAGE.match(/\.film-tip \{ position: absolute;[^}]*\}/)[0];
  assert.ok(!/opacity/.test(tip), tip);
  assert.match(tip, /font-size: clamp\(16px, 3\.4vh, 44px\);/);
});

// 2026-12-06 使用者：「我的影片要改兩個影片輪流播，幫我能新增上傳兩個影片輪流播」
test('左邊的影片：兩支輪流——放完（ended）換另一個 <video> 從頭放、剛放完的回到開頭；只有一支就循環；聲音照 film.snd、被擋就靜音', () => {
  // 兩支都放得出來才不循環
  assert.match(fnBody('filmLoop'), /const two = filmReady\(\)\.length > 1;\s*for \(const n of SV\.SLOTS\) film\.slots\[n\]\.el\.loop = !two;/);
  const ended = fnBody('filmEnded');
  assert.match(ended, /const next = SV\.nextSlot\(filmReady\(\), film\.cur\);/);
  assert.match(ended, /if \(next && next !== film\.cur\) \{\s*filmShow\(next, true\);/);
  assert.match(ended, /else \{\s*try \{ s\.el\.currentTime = 0; \}[^\n]*\n\s*filmLoop\(\);\s*filmPlay\(\);/, '下一支還沒好：這一支從頭再放');
  const show = fnBody('filmShow');
  assert.match(show, /film\.cur = n;\s*film\.video = s\.el;/);
  assert.match(show, /for \(const k of SV\.SLOTS\) film\.slots\[k\]\.el\.classList\.toggle\('cur', k === n\);/);
  assert.match(show, /if \(old && old !== s\) \{\s*if \(!old\.el\.paused\) old\.el\.pause\(\);/);
  assert.match(show, /old\.el\.currentTime = 0;/, '剛放完的回到開頭等下一輪');
  assert.match(show, /s\.el\.currentTime = 0;/, '換過來的從頭放');
  assert.match(show, /if \(play && HALF\.on\) filmPlay\(\);\s*else filmSync\(\);/, '放完接著放（這一頁看不到時也放，和以前循環一樣）');
  assert.ok(!/\.src\s*=[^=]|\.load\(/.test(show) && !/\.src\s*=[^=]|\.load\(/.test(ended), '換支不重新載入（另一個 <video> 早就讀好了）');
  // 快放完時先把下一支跳到開頭一次（解碼器先準備好）
  assert.match(fnBody('filmWarm'), /if \(v\.loop \|\| !\(v\.duration > 0\) \|\| v\.duration - v\.currentTime > 1\.5\) return;/);
  assert.match(fnBody('filmBind'), /if \(mine\(\)\) filmWarm\(\);/);
  // 新換過來的 <video>：音量、靜音照工作人員要的；Chrome 擋著聲音就靜音放（不准的話照以前改靜音、貼紙條、後台紅字）
  assert.match(fnBody('filmPlay'), /v\.volume = film\.snd\.volume;\s*v\.muted = film\.blocked \|\| film\.snd\.muted;/);
  // 沒在放的那一個一定停著
  assert.match(fnBody('filmSync'), /if \(o !== v && !o\.paused\) o\.pause\(\);/);
  // 讀影片：兩個位置各自比，同一支不動（換另一支時正在放的不會被打斷）；開頁時從影片 1 開始
  const load = fnBody('filmLoad');
  assert.match(load, /metas = await SV\.slots\(\);/);
  assert.match(load, /if \(s\.stored && s\.meta && s\.meta\.id === m\.id\) continue;/);
  assert.match(load, /got = await SV\.load\(n\);/);
  assert.match(fnBody('filmUse'), /const wait1 = n === 2 && film\.slots\[1\]\.url && film\.slots\[1\]\.loading;/);
  assert.match(fnBody('filmMsg'), /m\.type === 'video'\) \{\s*filmLoad\(\);/);
  // 投影幕上按 V、拖檔案：SV.pickSlot 決定存到哪一支，紙條說是哪一支；告訴後台哪一個位置
  const save = fnBody('filmSave');
  assert.match(save, /const n = SV\.pickSlot\(have, filmOn\(\) \? film\.cur : null\);/);
  assert.match(save, /filmNote\('存影片 ' \+ n \+ '：' \+ pct \+ '%'\);/);
  assert.match(save, /\}, n\);/, 'SV.save 帶位置');
  assert.match(save, /filmPost\(\{ type: 'video', id: meta\.id, slot: n \}\);/);
  // 報給後台：正在放影片幾、兩個位置各是哪一支、各自的錯
  const st = fnBody('filmStatus');
  assert.match(st, /slot: has \? film\.cur : null,/);
  // 放完停在最後、馬上換下一支的那一下不報「停住了」（實測：沒有這個，每換一次後台狀態列閃一下紅色）
  assert.match(st, /paused: v\.paused && !\(v\.ended && !v\.loop\),/);
  assert.match(st, /videos: SV\.SLOTS\.map\(\(n\) => filmInfo\(film\.slots\[n\]\)\),/);
});

/* ---------- 歌紙分上下（大字的歌、小字的註解）、左邊留給毛筆字和葉子的位置 ---------- */

test('歌紙：只放右半邊時上面大字的歌、下面小字的註解，不畫分隔線；註解和歌一樣寬、左邊對齊；一般版面不變', () => {
  const { css, a, b } = halfCss();
  // 一首歌（不是定稿、不是空的）才有 .poem；翻譯、參考、觀眾的詞包在 .notes 裡
  const song = fnBody('renderSong');
  assert.match(song, /box\.classList\.add\('poem'\);/);
  assert.ok(song.indexOf("classList.add('poem')") > song.indexOf('if (!c) {'), '空的時候沒有 .poem');
  assert.match(song, /const notes = el\('div', 'notes'\);/);
  assert.match(song, /notes\.append\(el\('p', 'translation after', song\.translation\)\);/);
  assert.match(song, /if \(meta\.childNodes\.length\) notes\.append\(meta\);/);
  assert.ok(!STAGE.includes('function renderFinale('), '2026-12-04 起沒有定稿');
  // 一般版面：.notes 不另外排（display: contents），看起來和以前一樣
  const outside = (STAGE.slice(0, a) + STAGE.slice(b, STAGE.indexOf('</style>'))).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(outside, /\.notes \{ display: contents; \}/);
  assert.ok(!/\.poem/.test(outside), '.poem 的排法只在右半邊');
  // 右半邊：歌的區塊置中、和最長的那句一樣寬、裡面靠左；註解貼著紙的下緣、不撐寬、和歌左邊對齊
  assert.match(css, /html\.half \.song-area \{[^}]*align-content: stretch;/);
  assert.match(css, /html\.half \.song\.poem \{[^}]*flex-direction: column; align-items: flex-start;[^}]*width: fit-content; max-width: 100%; min-height: 100%; margin-inline: auto;/);
  // 2026-12-04 使用者：「翻譯可以往上一點填補空白，字體稍微大一點 目前太小了 來自觀眾的詞可以留在下面」——
  // 註解那一塊撐滿歌下面剩下的高度：翻譯緊接在歌下面（隔半個字）、字放大、墨色；只有 .meta（參考、觀眾的詞）貼著紙的下緣
  const notes = css.match(/html\.half \.song\.poem \.notes \{[^}]*\}/)[0];
  assert.match(notes, /display: flex; flex-direction: column;[^}]*flex: 1 0 auto;/);
  assert.match(notes, /margin-top: 0; padding-top: calc\(var\(--han\) \* 0\.5\);/);
  assert.match(notes, /align-self: stretch; contain: inline-size;/);
  assert.ok(!/margin-top: auto/.test(notes), '註解不再整塊貼底');
  const tr = css.match(/html\.half \.song\.poem \.translation \{[^}]*\}/)[0];
  assert.match(tr, /text-align: left;/);
  // 基本比原本的 max(16px, han × 0.24) 大；下面還有空時 fitSong（growTranslation）把 --tr 放大到最多 1.6 倍
  assert.match(tr, /font-size: calc\(max\(var\(--tr-min, 21px\), calc\(var\(--han\) \* 0\.34\)\) \* var\(--tr, 1\)\);/, '比原本的 max(16px, han × 0.24) 大');
  // 2026-12-06 起整段翻譯都排出來；fitHalf 縮到 FIT_MIN 還放不下才用 --tr-lines 少放幾行
  assert.match(tr, /-webkit-line-clamp: var\(--tr-lines, none\); color: var\(--ink\);/);
  // 有新採的詞時：參考、新採的詞、來自觀眾的詞各一行
  assert.match(css, /html\.half \.song\.poem \.meta \.used\.fresh \{ flex-basis: 100%; \}/);
  const fn = (name) => {
    const a = STAGE.indexOf('function ' + name + '(');
    assert.ok(a > 0, name);
    return STAGE.slice(a, STAGE.indexOf('\n  }\n', a));
  };
  assert.match(fn('fitSong'), /for \(const p of \['--fit', '--tr', '--tr-lines', '--song-pad'\]\) box\.style\.removeProperty\(p\);\s*box\.classList\.remove\('wide', 'tight', 'tiny'\);[\s\S]*if \(HALF\.on\) growTranslation\(\);\s*tagsFit\(\);/);
  const grow = fn('growTranslation');
  assert.match(STAGE, /const TR_MAX = 1\.6, TR_SHRINK_PX = 4;/);
  // 2026-12-05 使用者：翻譯小幾個 px：放到最大之後再小 4px，不小過基本字級
  assert.match(grow, /Math\.max\(1, lo - TR_SHRINK_PX \/ base\)/);
  // 歌永遠是紙上最大的字：翻譯放大也不大過歌的字（小 HAN_OVER）
  assert.match(grow, /if \(base && han\) fit = Math\.min\(fit, \(han - HAN_OVER\) \/ base\);/);
  // 放大的條件：整首不超出歌區、翻譯沒被截掉、和參考那一行之間至少一個翻譯的字高（量 offsetTop，不受浮現動畫影響）
  assert.match(grow, /const clamped = \(\) => tr\.scrollHeight > tr\.clientHeight \+ 1;/);
  assert.match(grow, /box\.getBoundingClientRect\(\)\.height <= roomH \+ 0\.05\s*&& \(!meta \|\| meta\.offsetTop - \(tr\.offsetTop \+ tr\.offsetHeight\) >= \(parseFloat\(getComputedStyle\(tr\)\.fontSize\) \|\| 0\)\)/);
  assert.match(grow, /const ok = \(\) => !clamped\(\) && room\(\);\s*if \(!ok\(\)\) return;/);
  assert.ok(!/--tr-lines/.test(grow), '翻譯的行數只有 fitHalf 管');
  assert.match(css, /html\.half \.song\.poem \.meta \{ margin-top: auto; justify-content: flex-start; font-size: max\(var\(--meta-min, 15px\), calc\(var\(--han\) \* 0\.22\)\);/);
  // 2026-12-06 使用者：「確認主畫面的右邊註釋完全呈現，然後底下用到什麼字不要被截掉」——fitHalf 保證整首放得進歌區
  const half = fn('fitHalf');
  assert.match(STAGE, /const FIT_MIN = 0\.5, FIT_FLOOR = 0\.3, HAN_OVER = 1, NARROW_KEEP = 0\.9, TR_MIN_PX = 21;/);
  assert.match(half, /const roomH = songRoomH\(area\);\s*const fits = \(\) => box\.getBoundingClientRect\(\)\.height <= roomH \+ 0\.05 && widest\(\) <= area\.clientWidth \+ 0\.5;/);
  assert.match(fn('songRoomH'), /area\.getBoundingClientRect\(\)\.height - \(parseFloat\(cs\.paddingTop\) \|\| 0\) - \(parseFloat\(cs\.paddingBottom\) \|\| 0\)/, '量小數，不漏掉半 px 的超出');
  assert.match(half, /if \(!area\.clientHeight \|\| fits\(\)\) return;/, '照原本的排法放得下就不動');
  // 最小縮到歌的字比翻譯的下限大 HAN_OVER（不小於 FIT_MIN）：歌永遠是紙上最大的字
  assert.match(half, /const trMin = \(\) => parseFloat\(getComputedStyle\(box\)\.getPropertyValue\('--tr-min'\)\) \|\| TR_MIN_PX;/);
  assert.match(half, /const lowest = \(\) => Math\.min\(1, Math\.max\(FIT_MIN, han1 \? \(trMin\(\) \+ HAN_OVER\) \/ han1 : FIT_MIN\)\);/);
  // 原本的排法、放寬各找一次；原本的排法縮得和放寬差不多（九成以上）就照原本的（1080p 黑 30、50 % 和以前一樣）
  assert.match(half, /const lo = lowest\(\);\s*const narrow = search\(lo, 1\);\s*if \(narrow >= NARROW_KEEP\) return;\s*box\.classList\.add\('wide'\);\s*const wide = search\(lo, 1\);\s*if \(narrow && narrow >= wide \* NARROW_KEEP\) \{\s*box\.classList\.remove\('wide'\);\s*box\.style\.removeProperty\('--song-pad'\);\s*setFit\(narrow\);\s*return;\s*\}\s*if \(wide\) return;/);
  assert.match(half, /if \(wide\) return;\s*\/\/[^\n]*\n\s*box\.classList\.add\('tight'\);\s*const loT = lowest\(\);\s*if \(search\(loT, 1\)\) return;/, '先降字級下限，翻譯才少放幾行');
  assert.match(half, /box\.style\.setProperty\('--tr-lines', String\(n\)\);\s*if \(fits\(\)\) return;/);
  assert.match(half, /if \(fits\(\)\) return;\s*\}\s*\}\s*box\.classList\.add\('tiny'\);\s*if \(!search\(FIT_FLOOR, 1\)\) setFit\(FIT_FLOOR\);/);
  // 歌區變大變小（頁尾那行變多行）也重排：歌區上的 ResizeObserver
  assert.match(fn('setupHalf'), /fitWatch = new ResizeObserver\(\(\) => \{ if \(HALF\.on\) refit\(\); \}\);\s*fitWatch\.observe\(\$\('\.song-area'\)\);/);
  // 台羅比一格寬：橫向壓窄（scale，不和浮現動畫的 transform 打架）
  assert.match(fn('fitSong'), /fitHalf\(box, area\);\s*squeezeTailo\(box\);/);
  assert.match(fn('squeezeTailo'), /tl\.style\.scale = `\$\{\(room \/ w\)\.toFixed\(3\)\} 1`;/);
  // 放寬的小字區：歌照樣置中，小字區從歌的左邊放到歌區右緣
  assert.match(css, /html\.half \.song\.poem\.wide \{ width: calc\(100% - var\(--song-pad, 0px\)\); max-width: none; margin-inline: var\(--song-pad, 0px\) 0; \}/);
  assert.match(css, /html\.half \.song\.poem\.tight \{ --tr-min: 18px; --meta-min: 13px; \}/);
  assert.match(css, /html\.half \.song\.poem\.tiny \{ --tr-min: min\(18px, calc\(var\(--han\) \* 0\.9\)\); --meta-min: min\(13px, calc\(var\(--han\) \* 0\.7\)\); \}/);
  // 行首、行尾的標籤靠邊；台羅的下限平常照樣 10px，只有 .tight（放不下）才降到 8px（比一格寬的由 squeezeTailo 壓窄，不疊在一起）
  assert.match(css, /html\.half \.cells > \.aud:first-child \.aud-tag \{ left: 0; --tag-x: 0px; \}/);
  assert.match(css, /html\.half \.cells > \.aud:last-child \.aud-tag \{ left: auto; right: 0; --tag-x: 0px; \}/);
  assert.match(css, /html\.half \.song\.poem\.tight \.cell \.tl, html\.half \.song\.poem\.tight \.tl-line \{ font-size: max\(8px, calc\(var\(--han\) \* 0\.25\)\); \}/);
  assert.ok(!/html\.half \.cell \.tl, html\.half \.tl-line \{/.test(css), '放得下的歌台羅照樣 10px');
  assert.match(css, /html\.half \.cell \{ grid-template-columns: minmax\(0, 1fr\); \}/, '長的台羅以格子為中心往兩邊超出');
  assert.match(css, /html\.half \.song-head \{ margin-bottom: max\(26px, calc\(var\(--han\) \* 0\.4\)\); \}/);
  assert.match(css, /html\.half \.song \{ --han: calc\(min\(8\.2vh, 9\.9cqi\) \* var\(--fit\)\); \}/, '歌的字比以前大一點');
  // 不畫線：註解那一塊沒有邊框、底色
  const notesRule = css.match(/html\.half \.song\.poem \.notes \{[^}]*\}/)[0];
  assert.ok(!/border|background|box-shadow|outline/.test(notesRule), notesRule);
});

test('左邊：影片那一塊上面留給毛筆字（.brush）、影片底下到畫面底留給觀眾的葉子（.leafbed）；平常不顯示', () => {
  const { css, a, b } = halfCss();
  const { end } = earlyScript();
  const brush = STAGE.indexOf('<div class="brush" id="brush" aria-hidden="true"></div>');
  const bed = STAGE.indexOf('<div class="leafbed" id="leafbed" aria-hidden="true"></div>');
  assert.ok(brush > STAGE.indexOf('<div class="film"') && bed > brush && bed < STAGE.indexOf('<div class="sky"'), '在影片後面、山前面');
  assert.ok(brush > end);
  const outside = (STAGE.slice(0, a) + STAGE.slice(b, STAGE.indexOf('</style>'))).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(outside, /\.brush, \.leafbed \{ display: none; \}/);
  assert.match(css, /html\.half \.brush \{ display: block; position: fixed; left: 0; top: 0; width: var\(--black\); height: var\(--film-h\); z-index: 3; pointer-events: none;/);
  assert.match(css, /html\.half \.leafbed \{ display: block; position: fixed; left: 0; top: var\(--film-h\); width: var\(--black\); bottom: 0;/);
});

/* ---------- 左邊的葉子（js/stage-leaves.js）和毛筆字（js/stage-brush.js） ---------- */

test('左邊的葉子、毛筆字：stage-brush → stage-leaves → stage-video → 主程式；文楷跟著 Google Fonts 載；不再載 Hanzi Writer', () => {
  const order = ['<script src="js/stage-brush.js"></script>',
    '<script src="js/stage-leaves.js"></script>', '<script src="js/stage-video.js"></script>'];
  const at = order.map((t) => STAGE.indexOf(t));
  assert.ok(at.every((x) => x > 0), '三支都有');
  for (let i = 1; i < at.length; i++) assert.ok(at[i] > at[i - 1], order[i] + ' 的順序');
  assert.ok(at[0] > STAGE.indexOf('<div class="stage"'), '在版面標記後面');
  assert.ok(!STAGE.includes('hanzi-writer'), '不再載 Hanzi Writer');
  for (const f of ['stage-brush.js', 'stage-leaves.js']) assert.ok(fs.existsSync(path.join(__dirname, '..', 'js', f)), f);
  assert.match(STAGE, /fonts\.googleapis\.com\/css2\?[^"]*family=LXGW\+WenKai\+TC:wght@700/);
});

test('左邊的葉子、毛筆字：每個入口都先看 HALF.on；兩個都包在 try 裡（出事不拖垮投影幕）；示範模式也有', () => {
  assert.match(STAGE, /if \(HALF\.on\) leftSync\(\);[^\n]*\n\s*if \(HALF\.on\) renderHalf\(\);\s*applyDisplay\(\);[^\n]*\n\s*if \(HALF\.on\) brushFollow\(\);/);
  assert.match(fnBody('halfPour'), /brushPrefetch\(\);/, '倒茶前先拿筆畫資料');
  // 換成全螢幕：葉子、毛筆字收掉
  const apply = fnBody('applyDisplay');
  assert.match(apply, /\} else \{[\s\S]*leftStop\(\);/);
  const init = fnBody('leftInit');
  // 分頁看不到時馬上收掉（只在右半邊，記住寫到哪一句）；看得到了接著寫
  assert.match(init, /if \(document\.hidden && HALF\.on && brush\) brush\.stop\(\);/);
  assert.match(init, /else if \(!document\.hidden && HALF\.on\) brushFollow\(\);/);
  assert.match(init, /try \{\s*if \(SL\) leaves = SL\.create\(\$\('#leafbed'\), \{ reduced \}\);\s*\} catch \(e\) \{ leaves = null; \}/);
  assert.match(init, /try \{\s*if \(SB\) brush = SB\.create\(\$\('#brush'\), \{ reduced, keep: brushKeep, size: brushSize \}\);\s*\} catch \(e\) \{ brush = null; \}/);
  assert.match(init, /brushSize = SB \? SB\.sizeOf\(localStorage\.getItem\(SB\.SIZE_KEY\)\) : 1;/, '字的大小記在這台');
  assert.ok(!/DEMO/.test(init), '示範模式也有葉子和毛筆字');
  assert.match(STAGE, /leftInit\(\);\s*operator\(\);/);
  for (const name of ['leftSync', 'leftStop', 'brushFollow', 'brushPrefetch', 'brushWind', 'brushResize']) assert.match(fnBody(name), /try \{/, name + ' 包在 try 裡');
  // 葉子：第一次拿到伺服器的詞以前不排；這一壺的詞、最多 40 個
  assert.match(fnBody('leftSync'), /if \(!leaves \|\| !synced\) return;/);
  assert.match(fnBody('leftSync'), /potWords\(start\)/);
  // 換壺、放定稿時葉子不清空（審查：每 20 分鐘左下整塊變黑）：最新的 40 個詞，不分壺
  assert.match(STAGE, /const LEAF_SCOPE = 'all';/);
  // 左上還在寫這一首時歌紙不輪換（寫的和歌紙上的對得上）
  assert.ok(fnBody('rotate').includes('if (HALF.on && brush && brush.busy()) return;'));
  // 毛筆字跟著歌紙：歌紙上放什麼（剛泡好的、輪流的、重新浮現的、定稿）就寫什麼；歌紙換了這一首就不往下寫
  assert.match(fnBody('brushKeep'), /return HALF\.on && !document\.hidden && key === bcard\.key;/);
  assert.match(fnBody('renderSong'), /brushCard\(songKey\(c\), lines\);/);
  assert.ok(!/latest\) brushCard/.test(STAGE), '不只剛泡好的那一首');
  assert.match(fnBody('renderSong'), /if \(!c\) \{\s*brushCard\(null, null\);/);
  assert.ok(!/brushSong|brushKey/.test(STAGE), '舊的「同一首只寫一次」拿掉了');
  // 要倒新的一首了（茶壺為了倒茶浮上來、開始倒）：這一句寫完就停；倒茶前先拿筆畫資料
  const rh = fnBody('renderHalf');
  assert.match(rh, /if \(half\.pourWait \|\| half\.pour\) brushWind\(\);/);
  assert.match(rh, /brushWind\(\);\s*\/\/[^\n]*\n\s*pour\(\);/);
  assert.match(fnBody('brushWind'), /brush\.wind\(\)/);
  assert.ok(!/wind/.test(fnBody('brushPrefetch')), '拿筆畫資料時還不停（茶壺可能還要等一陣子才浮上來）');
});

/** stage.html 的 brushFollow 拿出來跑：假的毛筆（記下 write）、假的歌紙 */
function runFollow(o) {
  const calls = [];
  const SBmod = require('../js/stage-brush.js');
  const st = Object.assign({ busy: false, key: null, pendingKey: null, line: null, done: null, cut: null }, o.state);
  const brush = { state: () => st, write: (...a) => { calls.push(['write', ...a]); return true; }, wind: () => calls.push(['wind']) };
  const view = { showIdx: 0 };
  const env = {
    brush, SB: SBmod, HALF: { on: o.half !== false }, half: Object.assign({ up: false, pour: false, held: false }, o.halfState),
    bcard: o.card === undefined ? { key: 'A', lines: [{ han: '透早起來去挽茶' }] } : o.card,
    view, document: { hidden: Boolean(o.hidden) },
    brushCanRotate: () => Boolean(o.canRotate),
    rotate: (force) => { calls.push(['rotate', force]); if (o.rotates !== false) view.showIdx = 1; },
    render: () => calls.push(['render']),
    brushNext: () => calls.push(['next']),
  };
  const src = fnBody('brushFollow') + '\n  }';
  const names = Object.keys(env);
  const fn = new Function(...names, `let following = false; ${src}; return brushFollow;`)(...names.map((k) => env[k]));
  fn();
  return calls;
}

test('brushFollow（stage.html）：照 SB.plan 寫歌紙上那一首、讓歌紙換下一首；看不到、全螢幕、茶壺浮著不動', () => {
  const lines = [{ han: '透早起來去挽茶' }];
  // 歌紙上一首、毛筆沒在寫：寫（整首，從第一句，1.5 秒後）
  let c = runFollow({});
  assert.deepEqual(c, [['write', 'A', lines, { from: 0, delay: 1500, max: 1 }]]);
  // 被打斷過：從那一句接著寫、1 秒後
  c = runFollow({ state: { cut: { key: 'A', line: 3 } }, card: { key: 'A', lines: [1, 2, 3, 4].map(() => lines[0]) } });
  assert.deepEqual(c[0].slice(0, 2), ['write', 'A']);
  assert.deepEqual(c[0][3], { from: 3, delay: 1000, max: 4 });
  // 正在寫這一首：不動（先拿下一首的筆畫資料）
  assert.deepEqual(runFollow({ state: { busy: true, key: 'A', started: true } }), [['next']]);
  // 正在寫別首（歌紙換了，排著）：不拿
  assert.deepEqual(runFollow({ state: { busy: true, key: 'B', pendingKey: 'A', started: true } }), []);
  // 寫完了、這一壺有兩首以上：歌紙馬上換下一首（force：不管歌紙放了多久）、重畫（重畫時會再叫一次 brushFollow，寫新的那首）
  assert.deepEqual(runFollow({ state: { done: { key: 'A', at: Date.now() } }, canRotate: true }), [['rotate', true], ['render']]);
  assert.deepEqual(runFollow({ state: { done: { key: 'A', at: Date.now() } }, canRotate: true, rotates: false }), [['rotate', true]], '還換不了（茶壺等著倒茶、毛筆還在寫）就不重畫');
  // 寫完了、只有一首：休息，10 秒後再寫
  assert.deepEqual(runFollow({ state: { done: { key: 'A', at: Date.now() } } }), []);
  assert.equal(runFollow({ state: { done: { key: 'A', at: Date.now() - 10000 } } })[0][0], 'write');
  // 看不到、全螢幕、茶壺浮著、正在倒茶、歌紙上沒有歌：不動
  assert.deepEqual(runFollow({ hidden: true }), []);
  assert.deepEqual(runFollow({ half: false }), []);
  assert.deepEqual(runFollow({ halfState: { up: true } }), []);
  assert.deepEqual(runFollow({ halfState: { pour: true } }), []);
  // 茶壺浮著、倒茶中，還在等著開始寫（delay）的那一首：先不寫（wind 會記著從哪一句寫）；已經在寫的那一句寫完（不 wind）
  assert.deepEqual(runFollow({ halfState: { up: true }, state: { busy: true, key: 'A', started: false } }), [['next'], ['wind']]);
  assert.deepEqual(runFollow({ halfState: { pour: true }, state: { busy: true, key: 'B', started: false } }), [['wind']]);
  assert.deepEqual(runFollow({ halfState: { up: true }, state: { busy: true, key: 'A', started: true } }), [['next']]);
  assert.deepEqual(runFollow({ card: { key: null, lines: null } }), []);
  // 能不能換下一首：和 rotate 的條件一樣
  const can = fnBody('brushCanRotate');
  assert.match(can, /return !view\.generating && !half\.held && cardSongs\(cycle\(\)\)\.list\.length >= 2;/, '歌紙輪流的歌（新的一壺還沒有歌時是上一壺的）');
});

/** stage.html 的 rotate 拿出來跑（歌紙放了多久 age 毫秒） */
function runRotate(o) {
  const view = { showIdx: 0 };
  const env = {
    view, HALF: { on: true }, half: { held: Boolean(o.held) }, TICK_MS: 30000, shownAt: Date.now() - o.age,
    brush: { busy: () => Boolean(o.busy) }, cycle: () => ({ start: 0 }), cardSongs: () => ({ list: new Array(o.n == null ? 3 : o.n), carry: Boolean(o.carry) }),
    pourHoldUntil: o.pouring ? Date.now() + 2000 : 0,
  };
  const src = fnBody('rotate') + '\n  }';
  const names = Object.keys(env);
  new Function(...names, `${src}; return rotate;`)(...names.map((k) => env[k]))(o.force);
  return view.showIdx;
}

test('rotate（審查：換版面以後歌紙重新浮現、shownAt 重設，左上寫完了卻要空等二十幾秒）：毛筆寫完了（force）就換，不管歌紙放了多久', () => {
  // 換成全螢幕又換回來：歌紙 2 秒前重新浮現、毛筆從第 4 句接著寫完了
  assert.equal(runRotate({ age: 2000 }), 0, '平常的 30 秒輪換：放不夠久不換');
  assert.equal(runRotate({ age: 2000, force: true }), 1, '毛筆寫完了：馬上換');
  assert.equal(runRotate({ age: 29000 }), 1);
  // force 也照樣等：茶壺等著倒茶、毛筆還在寫、只有一首
  assert.equal(runRotate({ age: 2000, force: true, held: true }), 0);
  assert.equal(runRotate({ age: 2000, force: true, busy: true }), 0);
  assert.equal(runRotate({ age: 2000, force: true, n: 1 }), 0);
  // 倒茶中（剛泡好的那首還沒浮現）：放多久、force 都不換
  assert.equal(runRotate({ age: 60000, pouring: true }), 0);
  assert.equal(runRotate({ age: 2000, force: true, pouring: true }), 0);
});

test('brushNext（stage.html）：正在寫的時候先拿歌紙下一首（往回數一泡）的筆畫資料，同一首只拿一次；不能換就不拿', () => {
  const got = [];
  const song = (k) => ({ key: k, song: { lines: [{ han: k + '1' }, { han: k + '2' }, { han: k + '3' }, { han: k + '4' }, { han: k + '5' }] } });
  const list = [song('a'), song('b'), song('c')];   // 舊 → 新；showIdx 0 = c，下一首是 b
  let can = true;
  const view = { showIdx: 0 };
  const env = {
    view, brush: { prefetch: (l) => got.push(l.map((x) => x.han).join()) }, brushCanRotate: () => can,
    cycle: () => ({ start: 0 }), cardSongs: () => ({ list, carry: false }), songKey: (c) => c.key,
  };
  const src = fnBody('brushNext') + '\n  }';
  const names = Object.keys(env);
  const fn = new Function(...names, `let nextFetched = null; ${src}; return brushNext;`)(...names.map((k) => env[k]));
  fn();
  fn();
  assert.deepEqual(got, ['b1,b2,b3,b4'], '只拿前四句、只拿一次');
  view.showIdx = 2;   // 現在是 a，下一首轉回 c
  fn();
  assert.deepEqual(got.at(-1), 'c1,c2,c3,c4');
  can = false;
  view.showIdx = 0;
  fn();
  assert.equal(got.length, 2, '不能換（放定稿、精靈在寫、只有一首）就不拿');
  assert.match(fnBody('brushNext'), /try \{/);
});

test('左上毛筆字的大小：投影幕上按 [ ]（- =）調、後台送 brush 訊息調；記在這台的 localStorage、報給後台', () => {
  const init = fnBody('leftInit');
  assert.match(init, /e\.key === '\[' \|\| e\.key === '-' \? -1 : e\.key === '\]' \|\| e\.key === '=' \? 1 : 0/);
  assert.match(init, /if \(!SB \|\| e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey \|\| e\.isComposing\) return;/, 'Ctrl + - 是瀏覽器的縮放，不搶');
  assert.match(init, /brushResize\(brushSize \+ step \* SB\.BRUSH\.sizeStep\)/);
  const rs = fnBody('brushResize');
  assert.match(rs, /brushSize = SB\.sizeOf\(k\);/);
  assert.match(rs, /brush\.setSize\(brushSize\)/);
  assert.match(rs, /localStorage\.setItem\(SB\.SIZE_KEY, String\(brushSize\)\);/);
  assert.match(rs, /if \(film\) filmStatus\(\);/);
  assert.match(fnBody('filmMsg'), /\} else if \(m\.type === 'brush'\) \{\s*brushResize\(m\.size\);/);
  assert.match(fnBody('filmStatus'), /brush: brushSize,/);
  // 鍵列在影片那一段的說明裡
  assert.match(STAGE, /V：選影片　M：靜音／開聲音[^\n]*\[ \]（- =）：左上毛筆字小一點／大一點/);
});

test('茶壺縮在角落時，壺裡的葉子和字收起來（太小看不清楚）；浮上來才放進去。全螢幕版面不變', () => {
  const { css } = halfCss();
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(plain, /html\.half \.stage:not\(\.pot-up\) #pot-leaves \{ opacity: 0;/);
  assert.match(plain, /html\.half #pot-leaves \{ transition: opacity 0\.5s ease 0\.9s; \}/, '放大到快好了才放進去');
  // 一般版面沒有收葉子的規則
  const { a, b } = halfCss();
  const rest = (STAGE.slice(0, a) + STAGE.slice(b, STAGE.indexOf('</style>'))).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/#pot-leaves/.test(rest));
});

test('左下葉子區的背景：很淡的茶山（inline SVG，不用圖片、不連網），照比例蓋滿、靠底，在葉子後面；平常不顯示', () => {
  const { css, a, b } = halfCss();
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const at = STAGE.indexOf('<div class="leafhill" aria-hidden="true">');
  const bed = STAGE.indexOf('<div class="leafbed" id="leafbed"');
  assert.ok(at > STAGE.indexOf('<div class="brush"') && at < bed, '在毛筆字和葉子中間（葉子蓋在上面）');
  const block = STAGE.slice(at, bed);
  // 往上多留 400：葉子區窄高的時候（黑 30–50 %）看得到遠山，影片底下不再是一條黑的（第三次審查）
  assert.match(block, /<svg viewBox="0 -400 1600 1000" preserveAspectRatio="xMidYMax slice">/);
  assert.ok(!/<image|href="http|url\(|<script|<animate/.test(block), '不用圖片、不連網、不動');
  assert.ok(block.length < 8000, '小小一段：' + block.length);
  for (const cls of ['lh-far3', 'lh-far2', 'lh-far', 'lh-mid', 'lh-near', 'lh-front', 'lh-mist', 'lh-rows']) assert.ok(block.includes(cls), cls);
  // 霧是放射漸層（看不到邊），不是一片一片有邊的灰
  assert.match(block, /<radialGradient id="lh-fog"><stop offset="0" class="lh-fog0"\/><stop offset="1" class="lh-fog1"\/><\/radialGradient>/);
  assert.ok((block.match(/class="lh-mist"/g) || []).length >= 4);
  // 和葉子同一塊、同一層，在 DOM 裡比葉子前面；葉子那一塊變透明。底色是很暗的綠色天，不是純黑
  assert.match(plain, /html\.half \.leafhill \{ display: block; position: fixed; left: 0; top: var\(--film-h\); width: var\(--black\); bottom: 0; z-index: 2;[^}]*background: linear-gradient\(color-mix\(in srgb, var\(--green-deep\) 10%, #000\), color-mix\(in srgb, var\(--green-deep\) 16%, #000\) 60%\); contain: strict; pointer-events: none; \}/);
  assert.match(plain, /html\.half \.leafbed \{[^}]*background: transparent;/);
  assert.match(plain, /html\.half \.leafhill svg \{ position: absolute; inset: 0; width: 100%; height: 100%;/);
  // 很暗：茶菁綠的深色混進黑色，最亮的那一層也不到六成
  const mixes = [...plain.matchAll(/\.leafhill [^{]*\{[^}]*color-mix\(in srgb, var\(--green-deep\) (\d+)%, #000\)/g)].map((m) => Number(m[1]));
  assert.ok(mixes.length >= 8, String(mixes));
  for (const p of mixes) assert.ok(p <= 60, String(p));
  assert.match(plain, /html\.half \.leafhill \.lh-mist \{ fill: url\(#lh-fog\); \}/);
  assert.match(plain, /html\.half \.leafhill \.lh-fog0 \{ stop-color: var\(--paper\); stop-opacity: 0\.06; \}/);
  assert.match(plain, /html\.half \.leafhill \.lh-fog1 \{ stop-color: var\(--paper\); stop-opacity: 0; \}/);
  // 平常不顯示
  const outside = (STAGE.slice(0, a) + STAGE.slice(b, STAGE.indexOf('</style>'))).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(outside, /\.leafhill \{ display: none; \}/);
});

test('左邊的葉子、毛筆字：CSS 都在只放右半邊那一段（html.half）；葉子平的（沒有邊、沒有影子），毛筆字是米白、柔和陰影、後面襯暗霧（不描邊）', () => {
  const { css } = halfCss();
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(plain, /html\.half \.brush-ink \{[^}]*color: var\(--paper\);/);
  assert.ok(!/drop-shadow\(0\.03em 0 0/.test(plain), '不再描深色的邊');
  assert.match(plain, /html\.half \.brush-ch \{[^}]*filter: drop-shadow\(0 0 0\.05em rgba\(30, 24, 16, 0\.55\)\)/);
  assert.match(plain, /html\.half \.brush-mist \{[^}]*background: radial-gradient\(closest-side, rgba\(24, 22, 18, 0\.42\)/);
  assert.match(plain, /html\.half \.brush-font \{[^}]*mask-image: linear-gradient\(160deg/);
  assert.match(plain, /html\.half \.leafbed \.leaf-body \{ fill: var\(--green\);/);
  assert.match(plain, /html\.half \.leafbed \.leaf\.light \.leaf-body \{ fill: var\(--green-2\); \}/);
  assert.match(plain, /html\.half \.leafbed \.leaf\.fresh \.leaf-body \{ fill: var\(--peach\); \}/);
  assert.match(plain, /html\.half \.leafbed \.leaf\.fresh \.leaf-stem \{ stroke: var\(--rose\); \}/);
  const leafRules = plain.match(/html\.half \.leafbed \.leaf[^{]*\{[^}]*\}/g) || [];
  assert.ok(leafRules.length >= 6);
  for (const r of leafRules) assert.ok(!/box-shadow|drop-shadow|gradient/.test(r), r);
  // 一般版面：沒有左下葉子、毛筆字的規則
  const styleEnd = STAGE.indexOf('</style>');
  const { a, b } = halfCss();
  const rest = (STAGE.slice(0, a) + STAGE.slice(b, styleEnd)).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/\.leafbed \.leaf|\.leaf-|\.brush-/.test(rest));
  // 茶壺裡的葉子（.pleaf .leaf，SVG）是另一種：左下的葉子的規則都掛在 .leafbed 底下，不會套到茶壺裡
  for (const sel of selectors(css)) if (/\.leaf\b/.test(sel)) assert.ok(sel.includes('.leafbed .leaf'), sel);
});


// 2026-12-04：新歌改成最快兩分鐘一首（有新詞才寫）——多問的那一次 due 也馬上請寫歌（安靜了兩分鐘以上之後的第一個詞一上去就寫）；
// 時間怎麼排見 test/stage-due.test.js
test('觀眾的詞（nextAt）：到時候 GET 一次、隔 6 秒再一次（CDN），due 就請寫歌，也不打亂 30 秒的節奏', () => {
  assert.ok(STAGE.includes('const PEEK_AFTER_MS = [1000, 7000];'));
  const tick = fnBody('tick');
  assert.ok(tick.includes('watch(data);'));
  assert.ok(fnBody('watch').includes("if (typeof data.nextAt === 'number') peekAt(data.nextAt);"));
  assert.ok(tick.includes('if (data.due === true && !view.generating && Date.now() >= postBlockedUntil)'), '多問的那一次 due 也請寫歌（照樣守 postBlockedUntil）');
  assert.ok(tick.includes('if (!peeking) lastFetchAt = Date.now();'), '不算進 30 秒的那一次');
  const pa = fnBody('peekAt');
  assert.ok(pa.includes('nextAt === peekFor) return;'), '同一個 nextAt 只排一次');
  assert.ok(pa.includes('Math.min(Math.max(nextAt - Date.now(), 0), 20000)'));
  assert.ok(fnBody('peek').includes('if (document.hidden) return;'));
});
