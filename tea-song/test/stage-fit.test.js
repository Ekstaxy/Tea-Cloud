/*
 * 投影端右半邊海報的檢查台（tools/stage-fit-check.js）裡的純計算：case 照 lib/spirit 的上限、量到的位置怎麼判成「截掉／藏起來／蓋到」
 * 執行：node --test test/stage-fit.test.js
 *
 * 2026-12-06 使用者：「幫我多做幾次測試 可能 10次 確認主畫面的右邊註釋完全呈現，然後底下用到什麼字不要被截掉」。
 * 真的量要開瀏覽器（node tools/stage-fit-check.js，再開 /__fit/）；這裡只測不用瀏覽器的部分。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const F = require('../tools/stage-fit-check.js');
const check = require('../lib/spirit/check.js');
const central = require('../lib/spirit/central.js');

const STAGE = fs.readFileSync(path.join(__dirname, '..', 'stage.html'), 'utf8');
const chars = (s) => Array.from(String(s)).filter((c) => c.trim());

test('示範的三首歌從 stage.html 的 demoApi 拿得到', () => {
  const demo = F.demoSongs(STAGE);
  assert.equal(demo.length, 3);
  for (const s of demo) {
    assert.equal(s.song.lines.length, 4);
    assert.ok(s.song.translation && s.wordsUsed.length >= 10);
  }
});

test('人造的 case 照 lib/spirit 的上限：每句 7（襯字最多 9）個字、一字一音節、觀眾詞最多 14 個、每個最多 4 個字、都寫在歌詞裡', () => {
  for (const c of F.synthetic()) {
    const { song, wordsUsed } = c.central;
    assert.equal(song.lines.length, 4, c.id);
    assert.ok(wordsUsed.length <= check.CENTRAL_MAX_USED, c.id);
    for (const w of wordsUsed) {
      assert.ok(chars(w).length <= central.STAFF_WORD_MAX_CHARS, `${c.id}：${w}`);
      assert.ok(song.lines.some((l) => l.han.includes(w)), `${c.id}：「${w}」要在歌詞裡`);
    }
    for (const l of song.lines) {
      const n = chars(l.han).length;
      assert.ok(n === check.LINE_CHARS || (c.id.includes('9char') || c.id === 'syn-worst') && n <= check.PADDING_MAX, `${c.id}：${l.han}`);
      if (c.id !== 'syn-tlline') assert.equal(l.tailo.split(/\s+/).length, n, `${c.id}：${l.tailo}`);
    }
  }
  const ids = F.synthetic().map((c) => c.id);
  assert.ok(ids.includes('syn-14words') && ids.includes('syn-hugetr') && ids.includes('syn-gen'));
  assert.ok(F.synthetic().some((c) => c.central.wordsUsed.length === check.CENTRAL_MAX_USED && c.central.wordsUsed.some((w) => chars(w).length === 4)));
});

test('正式站的回應：每一首一個 case，比它舊的當輪流的舊歌', () => {
  const s = (t) => ({ song: { title: t, lines: [{ han: '一二三四五六七', tailo: 'a a a a a a a' }], translation: 'x' }, wordsUsed: ['一'], at: 1 });
  const cases = F.liveCases(Object.assign(s('新'), { recent: [s('中'), s('舊'), { song: null }] }));
  assert.deepEqual(cases.map((c) => c.central.song.title), ['新', '中', '舊']);
  assert.deepEqual(cases[0].recent.map((r) => r.song.title), ['中', '舊']);
  assert.equal(cases[2].recent.length, 0);
  assert.deepEqual(F.liveCases(null), []);
});

test('回合：main 是每個 case × 5 種解析度 × 黑 30/50/70，再加 16:10 兩種（黑 70）', () => {
  const cases = F.buildCases({ central: null, stageSrc: STAGE });
  assert.equal(F.runsFor('main', cases).length, cases.length * (F.VIEWPORTS.length * F.BLACKS.length + F.WIDE.length));
  assert.equal(F.runsFor('quick', cases).length, cases.length);
  assert.ok(F.runsFor('extras', cases).some((r) => r.qr) && F.runsFor('extras', cases).some((r) => r.still === 0));
  assert.deepEqual(F.BLACKS, [30, 50, 70]);
  assert.deepEqual(central.DISPLAY_RANGE.black, [30, 70], '黑色寬度的範圍和後台一樣');
});

test('包成網頁：shim 在 stage.html 的任何 script 前面，shim 本身是合法的 JS', () => {
  const html = F.wrapStage(STAGE);
  const shim = html.indexOf('/__fit/shim.js');
  assert.ok(shim > 0 && shim < html.indexOf('<script>') && shim < html.indexOf('js/stage-brush.js'));
  assert.ok(html.startsWith('<!doctype html>'));
  assert.doesNotThrow(() => new Function(F.shimSource()));
});

// ---------- analyze ----------
const area = { name: 'main.song-area', l: 100, t: 100, r: 500, b: 700 };
const base = (items, extra) => Object.assign({
  ready: true, vw: 1000, vh: 800, items, overlays: [], tr: { scrollH: 100, clientH: 100 },
  box: { offsetH: 600 }, area: { clientH: 600 },
}, extra);
const item = (kind, rects, clips, more) => Object.assign({ kind, i: 0, line: 0, text: kind, rects, clips: clips || [area] }, more);

test('analyze：都在框裡 → 沒有問題', () => {
  assert.deepEqual(F.analyze(base([item('used', [{ l: 120, t: 650, r: 480, b: 690 }])])), []);
});

test('analyze：最下面那行切到一部分 → clipped（哪一層、哪一邊、幾 px）', () => {
  const out = F.analyze(base([item('used', [{ l: 120, t: 680, r: 480, b: 712 }])]));
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { kind: 'clipped', what: 'used', by: 'main.song-area（下）', px: 12 });
});

test('analyze：整行在外面 → hidden，只算最裡面藏起它的那一層', () => {
  const tr = { name: 'p.translation', l: 120, t: 400, r: 480, b: 500 };
  const out = F.analyze(base([item('translation', [{ l: 120, t: 470, r: 480, b: 500 }, { l: 120, t: 500, r: 480, b: 530 }, { l: 120, t: 690, r: 480, b: 720 }], [tr, area])],
    { tr: { scrollH: 160, clientH: 100 } }));
  assert.deepEqual(out.map((x) => x.kind).sort(), ['clamped', 'hidden']);
  assert.equal(out.find((x) => x.kind === 'hidden').by, 'p.translation（下）');
  assert.equal(out.find((x) => x.kind === 'clamped').px, 60);
});

test('analyze：被紙條蓋到、超出畫面、超出米白紙', () => {
  const m = base([item('used', [{ l: 120, t: 760, r: 480, b: 790 }], [])], {
    vh: 780,
    overlays: [{ name: '紙條（寫歌中）', l: 400, t: 740, r: 600, b: 800 }],
    paper: [[100, 100], [500, 100], [500, 770], [100, 770]],
  });
  const kinds = F.analyze(m).map((x) => x.kind + ':' + x.by);
  assert.ok(kinds.includes('clipped:畫面（下）'));
  assert.ok(kinds.includes('covered:紙條（寫歌中）'));
  assert.ok(kinds.includes('off-paper:米白紙外'));
});

test('analyze：相鄰的台羅疊在一起、標籤壓到歌名、歌比歌區高、還沒排好', () => {
  const tl = (l, r) => item('tailo', [{ l, t: 300, r, b: 312 }], null, { line: 2 });
  const out = F.analyze(base([
    tl(120, 170), tl(165, 210),
    item('title', [{ l: 120, t: 120, r: 300, b: 150 }]), item('tag', [{ l: 130, t: 140, r: 200, b: 160 }], null, { text: '來自觀眾' }),
  ], { box: { offsetH: 640 } }));
  const by = Object.fromEntries(out.map((x) => [x.kind + ':' + x.what, x.px]));
  assert.equal(by['overlap:tailo 第2句'], 5);
  assert.equal(by['overlap:tag「來自觀眾」'], 10);
  assert.equal(by['taller:#song'], 40);
  assert.equal(F.analyze({ ready: false })[0].kind, 'not-ready');
});

test('結果表：一格一個代號（被切到 u、整行藏起來 U、翻譯截掉 t、標籤伸出去 g；圖章轉 6 度多出的 1–2 px 不算）', () => {
  const c = (issues, ready) => F.cellCode(issues, ready);
  assert.equal(c([{ kind: 'clipped', what: 'seal', by: 'x', px: 1.5 }]), '.');
  assert.equal(c([{ kind: 'clipped', what: 'used', by: 'x', px: 5.4 }]), 'u5');
  assert.equal(c([{ kind: 'hidden', what: 'used', by: 'x', px: 40 }, { kind: 'clipped', what: 'fresh', by: 'x', px: 3 }]), 'U40');
  assert.equal(c([{ kind: 'clamped', what: 'translation', by: 'x', px: 34 }, { kind: 'clipped', what: 'tag 第1句「來自觀眾」', by: 'x', px: 2 }]), 't34g');
  assert.equal(c([{ kind: 'taller', what: '#song', by: 'x', px: 3 }]), 'h');
  assert.equal(c([], false), '?');
  const table = F.summarize([
    { caseId: 'a', w: 1920, h: 1080, black: 70, issues: [], ready: true },
    { caseId: 'a', w: 1280, h: 720, black: 70, issues: [{ kind: 'hidden', what: 'used', by: 'x', px: 22 }], ready: true },
    { caseId: 'b', w: 1920, h: 1080, black: 70, qr: 1, issues: [], ready: true },
  ]).split('\n');
  assert.match(table[0], /^case \| 1920x1080\/70 \| 1280x720\/70 \| 1920x1080\/70 QR$/);
  assert.match(table[1], /^a +\| \. +\| U22 +\| -/);
});
