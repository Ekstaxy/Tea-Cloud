/*
 * 投影幕葉子那一塊右下角給手機掃的 QR code（2026-12-05 使用者：「幫我在大概紅圈的位置再補上個 "/meet" 的 qrcode，然後要能縮放大小 葉子碰到一樣會彈走」）：
 *   js/stage-qr.js 的 scaleOf／showOf／cardBox（大小、位置、上下限）、stage.html 的 qrLayout／qrSet（只放右半邊時才有、連到 origin + '/meet'、
 *   記在這台、交給葉子當障礙物）、js/stage-video.js 的 qr 訊息、後台「QR code 大小」「顯示 QR code」、
 *   js/stage-leaves.js 的障礙物（葉子不疊上去、碰到彈開、不從它底下吐、卡變大時被推出去）。
 * QR code 本身（編碼對不對）在 test/stage-qr.test.js；這裡畫出來的那張也用 test/helpers/qr-decode.js 掃回來比對。
 * 執行：node --test test/stage-qr-card.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SQ = require('../js/stage-qr.js');
const SL = require('../js/stage-leaves.js');
const SV = require('../js/stage-video.js');
const { decode } = require('./helpers/qr-decode.js');

const ROOT = path.join(__dirname, '..');
const STAGE = fs.readFileSync(path.join(ROOT, 'stage.html'), 'utf8');
const ADMIN = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
const README = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');

function fnBody(src, name) {
  const a = src.indexOf('function ' + name + '(');
  assert.ok(a > 0, '要有 ' + name);
  return src.slice(a, src.indexOf('\n  }\n', a) + 4);
}
function seeded(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** 投影幕葉子那一塊的大小（和 CSS 的 --film-h 一樣算：沒有影片時 16:9、放大 1.085，最高 max(72vh, 不放大的高)、75vh） */
function bed(screenW, screenH, black) {
  const bw = screenW * black / 100;
  const filmH = Math.min(bw * 0.5625 * 1.085, Math.max(0.72 * screenH, bw * 0.5625), 0.75 * screenH);
  return { W: bw, H: screenH - filmH, filmH };
}
/** SQ.svg 畫出來的 <svg> → 格子（一段一段的 M x y h n v1 h -n z）→ 用另外寫的解碼器掃回來 */
function scanSvg(svg) {
  const vb = Number(svg.match(/viewBox="0 0 (\d+) \1"/)[1]);
  const quiet = 4, n = vb - 2 * quiet;
  const m = Array.from({ length: n }, () => Array(n).fill(false));
  for (const [, x, y, len] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let i = 0; i < Number(len); i++) m[Number(y) - quiet][Number(x) - quiet + i] = true;
  }
  return decode(m);
}

/* ---------- 大小、位置（js/stage-qr.js） ---------- */

test('scaleOf／showOf：50–200 %、一格 5 %，沒有或壞掉 → 100 %；只有存了 0 才收起來', () => {
  assert.equal(SQ.scaleOf(null), 1);
  assert.equal(SQ.scaleOf(''), 1);
  assert.equal(SQ.scaleOf('abc'), 1);
  assert.equal(SQ.scaleOf(true), 1);
  assert.equal(SQ.scaleOf('1.5'), 1.5);
  assert.equal(SQ.scaleOf(0.1), 0.5);
  assert.equal(SQ.scaleOf(9), 2);
  assert.equal(SQ.scaleOf(1.33), 1.35);
  assert.equal(SQ.scaleOf(1 + 3 * SQ.CARD.sizeStep), 1.15, '按三下 . 是 115 %，沒有浮點的尾巴');
  assert.deepEqual([SQ.CARD.sizeMin, SQ.CARD.sizeMax, SQ.CARD.sizeStep], [0.5, 2, 0.05]);
  // 後台、BroadcastChannel 那邊（js/stage-video.js 的 qrOf）是同一個範圍
  assert.deepEqual([SV.QR_MIN, SV.QR_MAX], [SQ.CARD.sizeMin, SQ.CARD.sizeMax]);
  for (const v of [0, 0.42, 0.5, 0.77, 1, 1.33, 1.999, 2, 5]) assert.equal(SV.qrOf(v), SQ.scaleOf(v), String(v));
  assert.equal(SV.qrOf('1'), null);
  assert.equal(SQ.showOf(null), true, '沒存過：顯示');
  assert.equal(SQ.showOf('1'), true);
  assert.equal(SQ.showOf('garbage'), true);
  assert.equal(SQ.showOf('0'), false);
  assert.equal(SQ.SIZE_KEY, 'xb:stage:qr');
  assert.equal(SQ.SHOW_KEY, 'xb:stage:qr-show');
});

test('cardBox：使用者的螢幕（2000×1250、黑 70 %）上 100 % 大約就是紅圈（右下角、螢幕高的 17 %），QR code 四周 4 格白邊、底下一行小字', () => {
  const z = bed(2000, 1250, 70);
  const b = SQ.cardBox({ W: z.W, H: z.H, vh: 1250, k: 1 });
  assert.ok(Math.abs(b.h - 0.17 * 1250) <= 2, '高約螢幕高的 17 %：' + b.h);
  assert.ok(b.font >= 12 && b.font <= 16, '小字 ' + b.font + ' px');
  assert.equal(b.w, b.side);
  assert.equal(b.x + b.w + b.m, Math.round(z.W), '靠右邊（留 m）');
  assert.equal(Math.round(z.H - b.y - b.h), b.m, '靠底（留 m）');
  assert.ok(b.m >= 8 && b.m <= 24);
  // 換成整個螢幕的座標：紅圈大約是 x 1150–1440、y 1030–1250
  const sx0 = b.x, sx1 = b.x + b.w, sy0 = z.filmH + b.y, sy1 = z.filmH + b.y + b.h;
  assert.ok(sx0 >= 1130 && sx1 <= 1400 && sy0 >= 1000 && sy1 <= 1250, `在紅圈裡：${sx0}–${sx1} × ${Math.round(sy0)}–${Math.round(sy1)}`);
  // 一格至少 4 px（37 格含白邊）：投影出來手機掃得到
  assert.ok(b.side / 37 >= 4);
});

test('cardBox：調大調小——最高到葉子那一塊的高減上下的邊、最寬到寬減左右的邊；太小不放小字；放不下 → null', () => {
  for (const [sw, sh, black] of [[2000, 1250, 70], [1920, 1080, 50], [1920, 1080, 30], [1280, 720, 70], [2000, 1250, 50]]) {
    const z = bed(sw, sh, black);
    let prev = 0;
    for (let k = 0.5; k <= 2.0001; k += 0.05) {
      const b = SQ.cardBox({ W: z.W, H: z.H, vh: sh, k });
      assert.ok(b, `${sw}×${sh} 黑 ${black}：${k}`);
      assert.ok(b.h <= z.H - 2 * b.m + 1e-9, '不比葉子那一塊高');
      assert.ok(b.w <= z.W - 2 * b.m + 1e-9, '不比葉子那一塊寬');
      assert.ok(b.x >= b.m - 1 && b.y >= b.m - 1, '整張在葉子那一塊裡');
      assert.ok(b.h >= prev, '越調越大（碰到上限就停住）');
      assert.ok(b.side >= SQ.CARD.minSide);
      assert.ok(b.font === 0 || b.font >= SQ.CARD.capMin, '小字要嘛不放、要嘛 ≥ 10 px');
      if (b.font) {
        assert.ok(b.h - b.side >= b.font * 1.5, '小字那一行在 QR code 底下（不吃到白邊）');
        assert.ok(11 * b.font <= b.side, '11 個字放得進卡的寬');
      }
      prev = b.h;
    }
  }
  // 使用者的螢幕：200 % 時碰到上限（葉子那一塊 396 px 高）
  const z = bed(2000, 1250, 70);
  const big = SQ.cardBox({ W: z.W, H: z.H, vh: 1250, k: 2 });
  assert.ok(big.h >= Math.floor(z.H - 2 * big.m) - 2 && big.h <= z.H - 2 * big.m, '碰到上限：' + big.h);
  const small = SQ.cardBox({ W: z.W, H: z.H, vh: 1250, k: 0.5 });
  assert.equal(small.font, 0, '50 % 時字太小，不放小字');
  assert.equal(small.h, small.side);
  // 很窄的葉子那一塊：照寬度
  const narrow = SQ.cardBox({ W: 150, H: 500, vh: 1080, k: 2 });
  assert.ok(narrow.w <= 150 - 2 * narrow.m);
  assert.equal(SQ.cardBox({ W: 400, H: 60, vh: 1080, k: 1 }), null, '放不下（太小掃不到）');
  assert.equal(SQ.cardBox({ W: 0, H: 0, vh: 1080, k: 1 }), null, '全螢幕版面（葉子那一塊是 0×0）');
  assert.equal(SQ.cardBox(null), null);
});

/* ---------- 投影幕（stage.html） ---------- */

test('stage.html：卡只在只放右半邊時出現（CSS 掛在 html.half 底下、平常 display: none）；在葉子和茶山上面、紙紋和紙條下面', () => {
  assert.match(STAGE, /\n\.qrcard \{ display: none; \}/);
  const a = STAGE.indexOf('/* ---------- 只放右半邊（?half=right');
  const b = STAGE.indexOf('/* ---------- 只放右半邊到這裡');
  const half = STAGE.slice(a, b);
  assert.match(half, /html\.half \.qrcard \{\s*display: block; position: fixed; left: 0; top: 0; z-index: 3;/);
  assert.match(half, /html\.half \.leafbed \{[^}]*z-index: 2;/);
  assert.match(half, /html\.half \.leafhill \{[^}]*z-index: 2;/);
  assert.match(STAGE, /\.film-note \{[^}]*z-index: 10;/, '紙條在上面');
  assert.match(half, /background: var\(--paper\)/);
  assert.match(half, /html\.half \.qrcard\.bare \.qr-cap \{ display: none; \}/);
  assert.ok(!/box-shadow|border:/.test(half.slice(half.indexOf('html.half .qrcard {'), half.indexOf('html.half .qrcard.bare'))), '平的：沒有邊、沒有影子');
  // 標記：葉子那一塊後面、山前面；一開始藏著（JS 排好才放出來）
  const card = STAGE.indexOf('<div class="qrcard" id="qrcard" aria-hidden="true" hidden>');
  assert.ok(card > STAGE.indexOf('<div class="leafbed"') && card < STAGE.indexOf('<div class="sky"'));
  const cap = STAGE.slice(card, STAGE.indexOf('</div></div>', card));
  assert.match(cap, /<p class="qr-cap">手機掃一下，來茶園相褒<\/p>/);
  assert.ok(!/\bAI\b|阿山/.test(cap));
  // js/stage-qr.js 在主程式前面載入（build-site 照這個把它複製進 site/js）
  assert.ok(STAGE.indexOf('<script src="js/stage-qr.js"></script>') > STAGE.indexOf('<div class="stage"'));
  assert.ok(STAGE.indexOf('<script src="js/stage-qr.js"></script>') < STAGE.indexOf('<script src="js/stage-video.js"></script>'));
});

/** stage.html 的 qrInit、qrLayout、qrSet 拿出來跑：假的 DOM、localStorage、葉子 */
function stageQr(o) {
  o = o || {};
  const store = new Map(Object.entries(o.store || {}));
  const card = { hidden: true, style: {}, classList: { set: new Set(), toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); } } };
  const qrCode = { innerHTML: '' };
  const bedEl = { clientWidth: o.W, clientHeight: o.H, getBoundingClientRect: () => ({ left: 0, top: o.filmH || 0 }) };
  const blocks = [];
  const keys = [];
  const env = {
    SQ, HALF: { on: o.half !== false },
    $: (s) => ({ '#qrcard': card, '#leafbed': bedEl, '#qr-code': qrCode })[s],
    window: { innerHeight: o.vh, addEventListener() {} },
    location: { origin: o.origin || 'https://tea-song.vercel.app' },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    leaves: o.noLeaves ? null : { setBlock: (b) => blocks.push(b) },
    film: null, filmStatus: () => {},
    document: { addEventListener: (t, f) => keys.push(f) },
    ResizeObserver: undefined,
  };
  const names = Object.keys(env);
  const src = ['qrInit', 'qrLayout', 'qrSet'].map((n) => fnBody(STAGE, n)).join('\n');
  const api = new Function(...names, `let qrSize = 1, qrShown = true, qrDrawn = false;\n${src}\nreturn { qrInit, qrLayout, qrSet, get size() { return qrSize; }, get shown() { return qrShown; } };`)(...names.map((k) => env[k]));
  api.qrInit();
  const press = (key, more) => keys.forEach((f) => f(Object.assign({ key, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, repeat: false }, more)));
  return { api, card, qrCode, blocks, store, env, press };
}

test('stage.html：qrLayout——右半邊才放；連到 location.origin + \'/meet\'（掃得回來）；位置是葉子那一塊的座標＋它在畫面上的位置；同一個長方形交給葉子', () => {
  const z = bed(2000, 1250, 70);
  const t = stageQr({ W: z.W, H: z.H, vh: 1250, filmH: z.filmH });
  const box = SQ.cardBox({ W: z.W, H: z.H, vh: 1250, k: 1 });
  assert.equal(t.card.hidden, false);
  assert.equal(t.card.style.left, box.x + 'px');
  assert.equal(t.card.style.top, (z.filmH + box.y) + 'px');
  assert.equal(t.card.style.width, box.w + 'px');
  assert.equal(t.card.style.height, box.h + 'px');
  assert.equal(t.card.style.fontSize, box.font + 'px');
  assert.deepEqual(t.blocks[t.blocks.length - 1], box, '葉子拿到一樣的長方形（葉子那一塊的座標）');
  // QR code：掃回來是 origin + '/meet'，4 格白邊，紙色底、墨色格子
  assert.match(t.qrCode.innerHTML, /^<svg [^>]*viewBox="0 0 37 37"/, 'https://tea-song.vercel.app/meet 是 29×29（版本 3），加白邊 37');
  assert.equal(scanSvg(t.qrCode.innerHTML).text, 'https://tea-song.vercel.app/meet');
  assert.match(t.qrCode.innerHTML, /<rect width="37" height="37" fill="#F4F1EA"\/><path d="[^"]+" fill="#332C1B"\/>/);
  // 本機（示範）：照當下的網址
  const local = stageQr({ W: z.W, H: z.H, vh: 1250, origin: 'http://127.0.0.1:5195' });
  assert.equal(scanSvg(local.qrCode.innerHTML).text, 'http://127.0.0.1:5195/meet');
  assert.match(fnBody(STAGE, 'qrLayout'), /SQ\.svg\(location\.origin \+ '\/meet', \{ ecc: 'M', quiet: 4,/);
  // 全螢幕版面：不放、葉子沒有障礙物
  const full = stageQr({ W: z.W, H: z.H, vh: 1250, half: false });
  assert.equal(full.card.hidden, true);
  assert.equal(full.qrCode.innerHTML, '', '沒放就不畫');
  assert.equal(full.blocks[full.blocks.length - 1], null);
  // 葉子那一塊是 0×0（剛換成全螢幕、display: none）：收起來
  const zero = stageQr({ W: 0, H: 0, vh: 1250 });
  assert.equal(zero.card.hidden, true);
  assert.equal(zero.blocks[zero.blocks.length - 1], null);
  // 換回全螢幕時 leftStop 叫 qrLayout；葉子那一塊變大變小時 ResizeObserver 叫
  assert.match(fnBody(STAGE, 'leftStop'), /qrLayout\(\);/);
  assert.match(fnBody(STAGE, 'qrInit'), /new ResizeObserver\(\(\) => qrLayout\(\)\)\.observe\(\$\('#leafbed'\)\);/);
  assert.match(fnBody(STAGE, 'leftInit'), /qrInit\(\);/);
  for (const n of ['qrInit', 'qrLayout']) assert.match(fnBody(STAGE, n), /try \{/, n + ' 包在 try 裡（出事不拖垮投影幕）');
});

test('stage.html：大小、要不要顯示記在這台（localStorage），開頁照記著的；後台送的、按鍵都經過 qrSet（夾在 50–200 %）、告訴後台', () => {
  const z = bed(1920, 1080, 50);
  const t = stageQr({ W: z.W, H: z.H, vh: 1080, store: { 'xb:stage:qr': '1.5', 'xb:stage:qr-show': '1' } });
  assert.equal(t.api.size, 1.5);
  assert.equal(t.card.style.height, SQ.cardBox({ W: z.W, H: z.H, vh: 1080, k: 1.5 }).h + 'px');
  t.api.qrSet({ size: 7 });
  assert.equal(t.api.size, 2, '夾在 200 %');
  assert.equal(t.store.get('xb:stage:qr'), '2');
  t.api.qrSet({ size: 0.01 });
  assert.equal(t.store.get('xb:stage:qr'), '0.5');
  t.api.qrSet({ show: false });
  assert.equal(t.store.get('xb:stage:qr-show'), '0');
  assert.equal(t.card.hidden, true);
  assert.equal(t.blocks[t.blocks.length - 1], null, '收起來：葉子沒有障礙物');
  // 重新整理：照記著的（收起來、50 %）
  const again = stageQr({ W: z.W, H: z.H, vh: 1080, store: Object.fromEntries(t.store) });
  assert.equal(again.api.shown, false);
  assert.equal(again.api.size, 0.5);
  assert.equal(again.card.hidden, true);
  // 壞掉的值 → 100 %、顯示
  const broken = stageQr({ W: z.W, H: z.H, vh: 1080, store: { 'xb:stage:qr': 'NaN', 'xb:stage:qr-show': 'x' } });
  assert.equal(broken.api.size, 1);
  assert.equal(broken.api.shown, true);
  // 按鍵：, < 小一點、. > 大一點（一次 5 %），Q 收起來／放出來；按著 Ctrl／Alt／⌘、輸入法組字不算；按住 Q 不放不會一直切
  const k = stageQr({ W: z.W, H: z.H, vh: 1080 });
  k.press('.'); k.press('>');
  assert.equal(k.api.size, 1.1);
  k.press(','); k.press(',', { ctrlKey: true }); k.press('<', { isComposing: true });
  assert.equal(k.api.size, 1.05);
  k.press('q');
  assert.equal(k.api.shown, false);
  k.press('Q', { repeat: true });
  assert.equal(k.api.shown, false, '按住不放不算');
  k.press('Q');
  assert.equal(k.api.shown, true);
  k.press('-'); k.press('='); k.press('['); k.press(']');
  assert.equal(k.api.size, 1.05, '[ ]（- =）是毛筆字的，不動 QR code');
  // 全螢幕版面看不到卡：按鍵不動（按錯 Q 也不會偷偷收起來）
  const fk = stageQr({ W: z.W, H: z.H, vh: 1080, half: false });
  fk.press('Q'); fk.press('.');
  assert.equal(fk.api.shown, true);
  assert.equal(fk.api.size, 1);
  assert.equal(fk.store.has('xb:stage:qr-show'), false, '沒寫進這台');
  // 投影幕列按鍵的那一行也寫了
  assert.ok(STAGE.includes('//   , .（< >）：右下 QR code 小一點／大一點　Q：QR code 收起來／放出來'));
  // 和毛筆字的鍵、F、V、M 不衝突
  const brushKeys = STAGE.match(/const step = e\.key === '\[' \|\| e\.key === '-' \? -1 : e\.key === '\]' \|\| e\.key === '=' \? 1 : 0;/);
  assert.ok(brushKeys, '毛筆字還是 [ ]（- =）');
  // 後台送的（BroadcastChannel 的 qr）、報給後台的狀態
  assert.match(STAGE, /\} else if \(m\.type === 'qr'\) \{\s*qrSet\(m\);/);
  assert.match(fnBody(STAGE, 'filmStatus'), /qr: qrSize, qrShow: qrShown,/);
  assert.match(fnBody(STAGE, 'qrSet'), /if \(film\) filmStatus\(\);/);
});

/* ---------- BroadcastChannel（js/stage-video.js） ---------- */

test('qr 訊息：後台 → 投影幕 { type: \'qr\', size?, show? }（至少一個、格式要對）；投影幕的狀態帶 qr、qrShow', () => {
  assert.deepEqual(SV.parseMsg({ type: 'qr', size: 1.5 }), { type: 'qr', size: 1.5 });
  assert.deepEqual(SV.parseMsg({ type: 'qr', size: 1.33 }), { type: 'qr', size: 1.35 });
  assert.deepEqual(SV.parseMsg({ type: 'qr', size: 99 }), { type: 'qr', size: 2 });
  assert.deepEqual(SV.parseMsg({ type: 'qr', show: false }), { type: 'qr', show: false });
  assert.deepEqual(SV.parseMsg({ type: 'qr', size: 1, show: true }), { type: 'qr', size: 1, show: true });
  assert.equal(SV.parseMsg({ type: 'qr' }), null);
  assert.equal(SV.parseMsg({ type: 'qr', size: '1.5' }), null);
  assert.equal(SV.parseMsg({ type: 'qr', show: 'no' }), null);
  assert.equal(SV.parseMsg({ type: 'qr', size: 1, show: 1 }), null);
  const st = SV.parseMsg({ type: 'status', id: 'abc', state: 'off', qr: 1.7, qrShow: false });
  assert.equal(st.qr, 1.7);
  assert.equal(st.qrShow, false);
  const old = SV.parseMsg({ type: 'status', id: 'abc', state: 'off' });
  assert.equal(old.qr, null, '舊的投影幕沒報：後台照自己手上的');
  assert.equal(old.qrShow, null);
});

/* ---------- 後台（admin.html） ---------- */

test('後台：「QR code 大小」50–200 %、一格 5 %、回到 100%，「顯示 QR code」勾勾；和毛筆字大小一樣即時送給投影幕、照投影幕報的顯示，沒有投影幕就不能調', () => {
  const at = ADMIN.indexOf('<div class="opt" id="qr-size-box">');
  assert.ok(at > ADMIN.indexOf('id="brush-size-box"') && at < ADMIN.indexOf('id="sec-past"'), '在「左邊的影片」卡、毛筆字大小下面');
  const box = ADMIN.slice(at, ADMIN.indexOf('</section>', at));
  assert.match(box, /<span>QR code 大小<\/span>/);
  assert.match(box, /<input type="range" id="qr-size" min="50" max="200" step="5" value="100" aria-label="QR code 大小" aria-describedby="qr-size-hint">/);
  assert.match(box, /<output id="qr-size-out" for="qr-size">100%<\/output>/);
  assert.match(box, /id="qr-size-reset" type="button">回到 100%<\/button>/);
  assert.match(box, /<label class="check"><input type="checkbox" id="qr-show" checked[^>]*>顯示 QR code<\/label>/);
  assert.match(box, /投影幕上按 , 或 \. 也可以調大小，按 Q 收起來／放出來/);
  assert.match(box, /連到 \/meet/);
  assert.ok(!/\bAI\b|阿山/.test(box));
  assert.match(ADMIN, /投影幕開著才調得到下面的聲音、毛筆字大小和 QR code/);
  const fn = fnBody(ADMIN, 'renderQr');
  assert.match(fn, /r\.disabled = !s;/);
  assert.match(fn, /show\.disabled = !s;/);
  assert.match(fn, /if \(s && s\.qr != null && !recent\) qrWish = s\.qr;/, '照投影幕報的大小');
  assert.match(fn, /if \(s && s\.qrShow != null && !recent\) qrShowWish = s\.qrShow;/);
  assert.match(fn, /if \(document\.activeElement !== r && !recent\)/, '拉著的時候不蓋掉');
  assert.match(fn, /\$\('#qr-size-out'\)\.textContent = r\.value \+ '%';/);
  assert.match(ADMIN, /tell\(\{ type: 'qr', size: qrWish \}\);/);
  assert.match(ADMIN, /tell\(\{ type: 'qr', show: qrShowWish \}\);/);
  assert.match(ADMIN, /function renderFilmLive\(\) \{\s*renderFilmNow\(\);\s*renderFilmSound\(\);\s*renderBrushSize\(\);\s*renderQr\(\);/);
  assert.match(ADMIN, /'#qr-size', '#qr-size-reset', '#qr-show'\]\) \$\(id\)\.disabled = true;/, '沒有 stage-video.js 時也不能調');
  // 回到 100%、勾勾：和毛筆字一樣的寫法
  assert.match(ADMIN, /\$\('#qr-size-reset'\)\.addEventListener\('click', \(\) => \{\s*qrTouchedAt = Date\.now\(\);\s*qrWish = 1;\s*\$\('#qr-size'\)\.value = '100';\s*sendQr\(\);\s*renderQr\(\);/);
  assert.match(ADMIN, /\$\('#qr-show'\)\.addEventListener\('change', \(\) => \{\s*qrTouchedAt = Date\.now\(\);\s*qrShowWish = \$\('#qr-show'\)\.checked;/);
});

test('文件：README 列出投影幕上的按鍵（, . Q）', () => {
  assert.match(README, /`,` 或 `<` QR code 小一點、`\.` 或 `>` 大一點/);
  assert.match(README, /Q 收起來／放出來/);
});

/* ---------- 葉子的障礙物（js/stage-leaves.js） ---------- */

function crowd(W, H, n, seed) {
  const rnd = seeded(seed || 7);
  const w = SL.makeWorld(W, H);
  for (let i = 0; i < n; i++) SL.addBody(w, 'k' + i, '茶'.repeat(1 + (i % 4)), { x: W * rnd(), y: H * rnd(), rnd });
  SL.retarget(w);
  SL.settle(w);
  return { w, rnd };
}
const maxBlockOverlap = (w, k) => Math.max(0, ...w.bodies.map((b) => SL.overlapOf(b, k || w.block)));

test('障礙物：blockOf／blockHit——碰到左邊往右走的彈回左邊、碰到上面往下走的彈回上面（速度 × 0.90），推到碰邊框剛好貼著', () => {
  assert.equal(SL.blockOf(null), null);
  assert.equal(SL.blockOf({ x: 1, y: 2, w: 0, h: 5 }), null);
  assert.deepEqual(SL.blockOf({ x: 10, y: 20, w: 100, h: 50 }), { x0: 10, y0: 20, x1: 110, y1: 70 });
  const k = { x0: 300, y0: 100, x1: 400, y1: 200 };
  // 從左邊撞上去
  const a = { x: 270, y: 150, vx: 30, vy: 5, hx: 40, hy: 20 };
  assert.equal(SL.blockHit(a, k, 600, 300), true);
  assert.equal(a.x, 300 - 40);
  assert.ok(a.vx < 0 && Math.abs(a.vx + 30 * SL.PARAMS.eWall) < 1e-9, '往左彈');
  assert.equal(a.vy, 5);
  // 從上面掉下來
  const b = { x: 350, y: 85, vx: -3, vy: 25, hx: 40, hy: 20 };
  assert.equal(SL.blockHit(b, k, 600, 300), true);
  assert.equal(b.y, 100 - 20);
  assert.ok(b.vy < 0, '往上彈');
  assert.equal(b.vx, -3);
  // 已經往外走的不反過來（和碰邊一樣）
  const c = { x: 270, y: 150, vx: -10, vy: 0, hx: 40, hy: 20 };
  SL.blockHit(c, k, 600, 300);
  assert.equal(c.vx, -10);
  // 沒碰到
  const d = { x: 200, y: 150, vx: 30, vy: 0, hx: 40, hy: 20 };
  assert.equal(SL.blockHit(d, k, 600, 300), false);
  assert.equal(d.x, 200);
  // 卡貼著右下角：右邊、底下的縫放不下葉子，就算往右推比較近也往左或往上
  const corner = { x0: 400, y0: 150, x1: 585, y1: 285 };
  const e = { x: 560, y: 220, vx: 0, vy: 0, hx: 40, hy: 20 };
  SL.blockHit(e, corner, 600, 300);
  assert.ok(e.x + 40 <= 400 + 1e-9 || e.y + 20 <= 150 + 1e-9, '推到左邊或上面');
  assert.equal(SL.overlapOf(e, corner), 0);
  assert.equal(SL.blockHit(e, null, 600, 300), false, '沒有卡：不擋');
});

test('障礙物：40 片葉子走 1500 步（約 25 秒），每一步走完都沒有葉子疊在卡上，還是會碰到它（彈開）；黑 30／50／70 %、QR code 50／100／200 %', () => {
  for (const [sw, sh, black] of [[1920, 1080, 30], [1920, 1080, 50], [2000, 1250, 70]]) {
    for (const k of [0.5, 1, 2]) {
      const z = bed(sw, sh, black);
      const { w, rnd } = crowd(z.W, z.H, 40, 11);
      const box = SQ.cardBox({ W: z.W, H: z.H, vh: sh, k });
      SL.aimBlock(w, SL.blockOf(box), true);
      SL.retarget(w);
      SL.settle(w, 60);
      assert.equal(maxBlockOverlap(w), 0, '排好以後不疊在卡上');
      let touches = 0;
      for (let s = 0; s < 1500; s++) {
        SL.step(w, 1 / 60, rnd);
        const o = maxBlockOverlap(w);
        assert.ok(o <= 1e-6, `${sw}×${sh} 黑 ${black}、${k * 100}%：第 ${s} 步疊在卡上 ${o.toFixed(3)} px`);
        for (const b of w.bodies) {
          // 貼著卡的邊（1 px 內）：碰到了
          if (b.x + b.hx > w.block.x0 - 1 && b.x - b.hx < w.block.x1 + 1 && b.y + b.hy > w.block.y0 - 1 && b.y - b.hy < w.block.y1 + 1) touches++;
        }
        for (const b of w.bodies) assert.ok(b.x >= 0 && b.x <= z.W && b.y >= 0 && b.y <= z.H, '還在葉子那一塊裡');
      }
      assert.ok(touches > 0, `${sw}×${sh} 黑 ${black}、${k * 100}%：葉子有碰到卡`);
    }
  }
});

/** 走 frames 個 1/60 秒：每一格每片葉子走了多遠（最大的）、每一格疊在 k 上最深的 */
function run(w, rnd, frames, k) {
  let maxMove = 0;
  const over = [];
  for (let f = 0; f < frames; f++) {
    const before = w.bodies.map((b) => [b.x, b.y]);
    SL.step(w, 1 / 60, rnd);
    w.bodies.forEach((b, i) => { maxMove = Math.max(maxMove, Math.hypot(b.x - before[i][0], b.y - before[i][1])); });
    over.push(maxBlockOverlap(w, k));
  }
  return { maxMove, over };
}

test('障礙物：卡變大（或剛放出來）蓋到葉子時，擋葉子的長方形照卡的 CSS 長過去（0.4 秒、--ease-out），葉子慢慢滑出來（一格最多走 30 px，不一下跳走），1.5 秒內都在卡外面；收起來就沒有障礙物', () => {
  const z = bed(2000, 1250, 70);
  const { w, rnd } = crowd(z.W, z.H, 40, 5);
  const small = SL.blockOf(SQ.cardBox({ W: z.W, H: z.H, vh: 1250, k: 0.5 }));
  SL.aimBlock(w, small, true);
  SL.settle(w, 60);
  const big = SL.blockOf(SQ.cardBox({ W: z.W, H: z.H, vh: 1250, k: 2 }));
  const covered = w.bodies.filter((b) => SL.overlapOf(b, big) > 0);
  assert.ok(covered.length >= 2, '調到 200 % 時有葉子被蓋到：' + covered.length);
  SL.aimBlock(w, big);
  assert.deepEqual(w.block, small, '不是一下就換成新的大小：從現在的樣子開始長');
  // 長方形照卡的 CSS（0.4 秒，cubic-bezier(0.2, 0.75, 0.25, 1)）：0.2 秒時走了 easeOut(0.5)
  const probe = SL.makeWorld(z.W, z.H);
  SL.aimBlock(probe, small, true);
  SL.aimBlock(probe, big);
  for (let i = 0; i < 12; i++) SL.step(probe, 1 / 60);
  const e = SL.easeOut(0.5);
  assert.ok(e > 0.75 && e < 0.95, 'ease-out 前面快：' + e);
  for (const c of ['x0', 'y0', 'x1', 'y1']) assert.ok(Math.abs(probe.block[c] - (small[c] + (big[c] - small[c]) * e)) < 1e-6, c);
  for (let i = 0; i < 13; i++) SL.step(probe, 1 / 60);
  assert.deepEqual(probe.block, big, '0.4 秒以後就是新的大小');
  assert.equal(SL.easeOut(0), 0);
  assert.equal(SL.easeOut(1), 1);
  // 葉子：一格最多走 30 px；1.5 秒內都推出去，之後每一步都不疊
  const r1 = run(w, rnd, 90, big);
  assert.ok(r1.maxMove <= 30, '一格最多走 30 px：' + r1.maxMove.toFixed(1));
  assert.ok(r1.over[89] <= 1e-6, '1.5 秒內都在卡外面：' + r1.over[89]);
  const r2 = run(w, rnd, 300, big);
  assert.ok(Math.max(...r2.over) <= 1e-6, '之後每一步都不疊在卡上');
  // 剛放出來：和卡的 qr-in 一樣，從右下角 0.15 倍長出來
  const w2 = SL.makeWorld(z.W, z.H);
  SL.aimBlock(w2, big);
  const s = SL.PARAMS.blockInScale;
  assert.equal(s, 0.15);
  assert.deepEqual(w2.block, { x0: big.x1 - (big.x1 - big.x0) * s, y0: big.y1 - (big.y1 - big.y0) * s, x1: big.x1, y1: big.y1 });
  // 收起來：沒有障礙物，葉子可以漂過去
  SL.aimBlock(w, null);
  assert.equal(w.block, null);
  assert.equal(w.blockTarget, null);
  // 排位置、減少動態（settle）直接用新的大小
  SL.aimBlock(w, small);
  SL.aimBlock(w, big);
  SL.settle(w, 10);
  assert.deepEqual(w.block, big);
  assert.equal(maxBlockOverlap(w, big), 0);
});

test('障礙物：卡上面那條縫放不下葉子時（2000×1250 黑 70 %，100 % → 200 %），卡上面的葉子被推到左邊也是慢慢滑過去，不會一格跳 260 px（2026-12-05 檢查）', () => {
  const z = bed(2000, 1250, 70);
  for (const [from, to] of [[1, 2], [1, 1.5], [null, 2]]) {
    for (let seed = 1; seed <= 8; seed++) {
      const rnd = seeded(seed);
      const w = SL.makeWorld(z.W, z.H);
      const a = from ? SL.blockOf(SQ.cardBox({ W: z.W, H: z.H, vh: 1250, k: from })) : null;
      const big = SL.blockOf(SQ.cardBox({ W: z.W, H: z.H, vh: 1250, k: to }));
      assert.ok(big.y0 < 2 * SL.PARAMS.wallY * w.h0, '卡上面的縫放不下一片葉子');
      // 葉子排在卡上面那一條（舊的卡的右上方）和旁邊，其他隨便放
      for (let i = 0; i < 24; i++) {
        const top = i < 8;
        const x = top ? big.x0 + (big.x1 - big.x0) * (0.15 + 0.7 * rnd()) : z.W * 0.7 * rnd();
        const y = top ? (a ? a.y0 : big.y1) * 0.5 * rnd() + 20 : z.H * rnd();
        SL.addBody(w, 'k' + i, '茶'.repeat(1 + (i % 3)), { x, y, rnd });
      }
      if (a) SL.aimBlock(w, a, true);
      SL.retarget(w);
      SL.settle(w, 30);
      SL.aimBlock(w, big);
      SL.retarget(w);
      const r = run(w, rnd, 150, big);
      assert.ok(r.maxMove <= 30, `${from}→${to} seed ${seed}：一格最多走 30 px，走了 ${r.maxMove.toFixed(1)}`);
      assert.ok(r.over[149] <= 1e-6, `${from}→${to} seed ${seed}：2.5 秒內都推出去：${r.over[149]}`);
    }
  }
});

test('障礙物：新的葉子不從卡底下吐（spawnX 避開卡的那一段，左右再讓半片葉子）；卡收起來照舊在底下中間一帶', () => {
  const W = 960;
  const k = { x0: 622, y0: 113, x1: 945, y1: 479 };
  for (let i = 0; i <= 100; i++) {
    const r = i / 100;
    const x = SL.spawnX(W, k, 60, r);
    assert.ok(x <= k.x0 - 60 || x >= k.x1 + 60, `r=${r}: x=${x} 在卡底下`);
    assert.ok(x >= W * 0.25 - 1e-9 && x <= W * 0.75, '還是在底下中間一帶');
    assert.equal(SL.spawnX(W, null, 60, r), W * 0.25 + W * 0.5 * r);
  }
  // 中間一帶整段都被擋住：挑卡左邊放得下的地方
  const wide = { x0: 100, y0: 0, x1: 900, y1: 400 };
  const x = SL.spawnX(W, wide, 40, 0.5);
  assert.ok(x <= wide.x0 - 40 && x >= 40, '卡的左邊：' + x);
  // 扣掉卡的面積算擠不擠（卡越大，葉子越早整批縮小）
  const w = SL.makeWorld(1400, 396);
  assert.equal(SL.freeArea(w), 1400 * 396);
  SL.aimBlock(w, { x0: 1000, y0: 0, x1: 1400, y1: 396 }, true);
  assert.equal(SL.freeArea(w), 1000 * 396);
});

test('瀏覽器：create() 有 setBlock；stage.html 照 cardBox 交過去（收起來、全螢幕時是 null）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'stage-leaves.js'), 'utf8');
  assert.match(src, /sync, reset, relayout, kick, setBlock,/);
  assert.match(src, /function setBlock\(rect\) \{/);
  assert.match(src, /aimBlock\(w, nb, !w\.W \|\| !w\.H \|\| reduced\(\)\);/, '減少動態：直接換');
  // 葉子那一塊換大小：葉子的 ResizeObserver 比 qrLayout 的早，卡的長方形先照比例縮放（不拿舊的大小的座標去排葉子）
  assert.match(src, /block = \{ x0: block\.x0 \* sx, y0: block\.y0 \* sy, x1: block\.x1 \* sx, y1: block\.y1 \* sy \};\s*\}\s*aimBlock\(w, block, true\);/);
  // 長大蓋到的葉子一步最多推 blockPushV·u·dt
  assert.match(src, /blockHit\(b, w\.block, w\.W, w\.H, PARAMS\.eWall, PARAMS\.blockPushV \* w\.u \* dt\)/);
  assert.match(fnBody(STAGE, 'qrLayout'), /if \(leaves\) leaves\.setBlock\(box\);/);
});
