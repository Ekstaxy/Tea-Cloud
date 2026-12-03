/*
 * 投影幕左上角的毛筆字 js/stage-brush.js（XB.stageBrush）的純計算：一句怎麼拆成 2・2・3、字放在哪裡、多大、
 * 一個字寫多久、筆畫資料的網址（鎖版本）、哪些字不去拿；另外檢查放在專案裡的 Hanzi Writer 帶著 MIT 授權。
 * 寫字本身（Hanzi Writer、遮罩刷字、散掉）要在瀏覽器裡看，不在這裡測。
 * 執行：node --test test/stage-brush.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SB = require('../js/stage-brush.js');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'stage-brush.js'), 'utf8');
const HW = fs.readFileSync(path.join(__dirname, '..', 'js', 'hanzi-writer.min.js'), 'utf8');

// 影片那一塊（16:9，靠上）：黑色區塊 30 / 50 / 70 %，投影機 1920×1080
const BOXES = { 30: [576, 324], 50: [960, 540], 70: [1344, 756] };

test('groups：一句拆成 2・2・3 的樓梯（字多的放最後一組）', () => {
  assert.deepEqual(SB.groups(0), []);
  assert.deepEqual(SB.groups(1), [1]);
  assert.deepEqual(SB.groups(2), [2]);
  assert.deepEqual(SB.groups(3), [2, 1]);
  assert.deepEqual(SB.groups(4), [2, 2]);
  assert.deepEqual(SB.groups(5), [2, 3]);
  assert.deepEqual(SB.groups(6), [2, 2, 2]);
  assert.deepEqual(SB.groups(7), [2, 2, 3]);
  assert.deepEqual(SB.groups(8), [2, 2, 4]);
  assert.deepEqual(SB.groups(9), [2, 2, 5]);
  for (let n = 1; n <= 12; n++) assert.equal(SB.groups(n).reduce((a, b) => a + b, 0), n);
});

test('charsOf：只留漢字（標點、空白、拉丁字母不寫），擴充區的字算一個字', () => {
  assert.deepEqual(SB.charsOf('透早起來去挽茶，'), Array.from('透早起來去挽茶'));
  assert.deepEqual(SB.charsOf(' 𪜶 佇 abc 遐！'), ['𪜶', '佇', '遐']);
  assert.deepEqual(SB.charsOf(null), []);
});

test('layout：樓梯（每一組往右一個字、往下 1.22 個字），字不重疊，整句放得進影片那一塊（黑 30／50／70 %，7 字、9 字）', () => {
  for (const [black, [W, H]] of Object.entries(BOXES)) {
    for (const line of ['透早起來去挽茶', '阿君問我心按怎啦']) {
      const chars = SB.charsOf(line);
      const { s, cells } = SB.layout(chars, W, H);
      assert.equal(cells.length, chars.length);
      assert.ok(s >= 40 && s <= 128, `black ${black}: s ${s}`);
      assert.deepEqual(cells.map((c) => c.ch), chars);
      for (const c of cells) {
        assert.ok(c.x >= 16 && c.y >= 12, '左上角留邊');
        assert.ok(c.x + s <= W && c.y + s <= H, `black ${black} ${line}: ${c.ch} 超出 ${c.x + s}×${c.y + s} > ${W}×${H}`);
      }
      for (let i = 0; i < cells.length; i++) {
        for (let j = i + 1; j < cells.length; j++) {
          const a = cells[i], b = cells[j];
          const apart = Math.abs(a.x - b.x) >= s - 1 || Math.abs(a.y - b.y) >= s - 1;
          assert.ok(apart, `${a.ch} 和 ${b.ch} 疊到了`);
        }
      }
      // 樓梯：第 g 組比第 g−1 組低、右移一個字
      const first = (g) => cells.find((c) => c.g === g);
      for (let g = 1; g < SB.groups(chars.length).length; g++) {
        assert.equal(first(g).x - first(g - 1).x, s, '往右一個字');
        assert.ok(Math.abs(first(g).y - first(g - 1).y - 1.22 * s) <= 1, '往下 1.22 個字');
      }
      // 同一組在同一個高度
      for (const c of cells) assert.equal(c.y, first(c.g).y);
      // 放在左上：整句不超過那一塊的一半寬
      assert.ok(Math.max(...cells.map((c) => c.x + s)) <= W * 0.62, '在左上角');
    }
  }
  assert.equal(SB.layout(SB.charsOf('透早起來去挽茶'), 960, 540).s, 96, '黑 50 %：一個字 96 px');
  assert.equal(SB.layout(SB.charsOf('透早起來去挽茶'), 1344, 756).s, 128, '黑 70 %：最大 128 px');
  assert.deepEqual(SB.layout([], 960, 540).cells, []);
  assert.deepEqual(SB.layout(SB.charsOf('茶'), 0, 540).cells, [], '看不到那一塊就不排');
});

test('charMs／speedFor：一個字寫 0.4–0.95 秒（筆畫越多越久），給 Hanzi Writer 的速度在 1–12 之間', () => {
  assert.equal(SB.charMs(1), 400);
  assert.equal(SB.charMs(10), 600);
  assert.equal(SB.charMs(30), 950);
  for (let n = 1; n < 30; n++) assert.ok(SB.charMs(n + 1) >= SB.charMs(n));
  // 一個 3 畫的字，每畫中線長 400：(400+600)×3 / (3 × (charMs(3) − 2×20))
  const med = [[0, 0], [400, 0]];
  const sp = SB.speedFor({ strokes: ['a', 'b', 'c'], medians: [med, med, med] });
  assert.ok(Math.abs(sp - 3000 / (3 * (SB.charMs(3) - 40))) < 1e-9, String(sp));
  // Hanzi Writer 一畫寫 (長 + 600) / (3·speed) 毫秒：整個字差不多 charMs
  const total = 3 * (1000 / (3 * sp)) + 2 * SB.BRUSH.strokeGap;
  assert.ok(Math.abs(total - SB.charMs(3)) < 1);
  assert.equal(SB.speedFor({ medians: [[[0, 0], [1e7, 0]]] }), 12, '最快 12');
  assert.equal(SB.speedFor({ medians: [[[0, 0], [1, 0]]] }), 1, '最慢 1');
  assert.equal(SB.speedFor(null), 3);
});

test('筆畫資料：jsDelivr 的 hanzi-writer-data 鎖在 2.0.1、字要編碼；擴充區的字、非漢字不去拿', () => {
  assert.equal(SB.DATA_VERSION, '2.0.1');
  assert.equal(SB.dataUrl('茶'), 'https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1/%E8%8C%B6.json');
  assert.equal(SB.wantsFetch('茶'), true);
  assert.equal(SB.wantsFetch('佇'), true);
  assert.equal(SB.wantsFetch('𪜶'), false, '擴充區（astral）');
  assert.equal(SB.wantsFetch('a'), false);
  assert.equal(SB.wantsFetch('，'), false);
  assert.equal(SB.wantsFetch('茶園'), false, '一次一個字');
  assert.equal(SB.wantsFetch(''), false);
  assert.equal(SB.validData({ strokes: ['M0 0'], medians: [[[0, 0], [1, 1]]] }), true);
  assert.equal(SB.validData({ strokes: [], medians: [] }), false);
  assert.equal(SB.validData({ strokes: ['a'] }), false);
  // 網路只用在這裡：沒有別的網址
  const urls = SRC.match(/https?:\/\/[^\s'"`]+/g) || [];
  for (const u of urls) assert.ok(u.startsWith('https://cdn.jsdelivr.net/npm/hanzi-writer-data@'), u);
});

test('lineTimeline：一句 7 個字約 4–5 秒寫完、停 1.4 秒、0.9 秒散掉（一首四句 30 秒內）；減少動態每句放 6 秒', () => {
  const tl = SB.lineTimeline([10, 9, 8, 10, 11, 9, 9]);
  assert.equal(tl.chars.length, 7);
  assert.equal(tl.chars[0].at, 0);
  assert.equal(tl.chars[2].at, tl.chars[1].at + tl.chars[1].ms + SB.BRUSH.groupGap, '兩組之間停一下');
  assert.equal(tl.chars[1].at, tl.chars[0].at + tl.chars[0].ms, '同一組接著寫');
  assert.ok(tl.written >= 4000 && tl.written <= 5000, String(tl.written));
  assert.equal(tl.dissolveAt, tl.written + 1400);
  assert.equal(tl.end, tl.dissolveAt + 900);
  assert.ok(tl.total >= 6500 && tl.total <= 7500, '一句 6.5–7.5 秒');
  assert.ok(4 * tl.total <= 30000, '一首寫得完，右邊歌紙還沒換');
  const fallback = SB.lineTimeline([null, null]);
  assert.equal(fallback.chars[0].ms, SB.charMs(10), '沒有筆畫資料的字當 10 畫');
  const quiet = SB.lineTimeline([10, 9], { reduced: true });
  assert.equal(quiet.end, 6000);
});

test('Hanzi Writer v3.7.3 放在專案裡（js/hanzi-writer.min.js），開頭帶著完整的 MIT 授權', () => {
  const head = HW.slice(0, 2500);
  assert.match(head, /Hanzi Writer v3\.7\.3/);
  assert.match(head, /MIT License/);
  assert.match(head, /Copyright \(c\) 2014 David Chanin/);
  assert.match(head, /Permission is hereby granted, free of charge/);
  assert.match(head, /THE SOFTWARE IS PROVIDED "AS IS"/);
  assert.match(HW, /var HanziWriter=function\(\)/);
  assert.ok(!HW.includes('//# sourceMappingURL'), '沒有指向不存在的 .map');
});

test('瀏覽器的部分：Hanzi Writer 不先描外框、不先顯示整個字、筆畫顏色是紙的米白；拿不到就用楷書字型；出錯不往外丟', () => {
  assert.match(SRC, /showOutline: false, showCharacter: false, strokeColor: INK/);
  assert.equal(SB.INK, '#F4F1EA');
  assert.match(SRC, /win\.HanziWriter/, '用的時候才看 Hanzi Writer 載好了沒（async 載入）');
  assert.match(SRC, /fontChar\(/);
  assert.match(SRC, /LXGW WenKai TC/);
  assert.match(SRC, /AbortController/);
  assert.ok(!/opacity: 0[^.]/.test(SRC.slice(SRC.indexOf('function fontChar'))), '字型的字用遮罩刷出來，不是淡入');
});

test('新的一首要來了（茶壺浮上來）：wind() 讓舊的那首寫完這一句就停，不再往下寫；投影端在 halfPour 的 brushPrefetch 叫它', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const SRC2 = fs.readFileSync(path.join(__dirname, '..', 'js', 'stage-brush.js'), 'utf8');
  assert.match(SRC2, /function wind\(\) \{\s*if \(running && !pending\) pending = \{ key: null, lines: \[\], delay: 0 \};\s*\}/);
  assert.match(SRC2, /write, prefetch, wind, stop, loadChar,/);
  // 有新的一首在等（pending）就不停，馬上散掉
  assert.match(SRC2, /for \(let t = 0; t < BRUSH\.hold && !pending; t \+= 100\)/);
  const STAGE = fs.readFileSync(path.join(__dirname, '..', 'stage.html'), 'utf8');
  assert.match(STAGE, /function brushPrefetch\(\) \{\s*try \{\s*if \(brush\) brush\.wind\(\);/);
});
