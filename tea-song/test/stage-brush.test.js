/*
 * 投影幕左上角的毛筆字 js/stage-brush.js（XB.stageBrush）的純計算：一句怎麼拆成 2・2・3、字放在哪裡、多大、
 * 一個字寫多久、每一畫刷多久、文楷的字放在哪裡、中線怎麼對到字上、筆畫資料的網址（鎖版本）、哪些字不去拿。
 * 寫字本身（遮罩刷字、散掉）要在瀏覽器裡看，不在這裡測。
 * 執行：node --test test/stage-brush.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SB = require('../js/stage-brush.js');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'stage-brush.js'), 'utf8');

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
      assert.ok(s >= 28 && s <= 96, `black ${black}: s ${s}`);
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
  // 2026-12-03 試投影：比原本小（約七成；原本黑 50 % 一個字 96 px、黑 70 % 128 px）
  assert.equal(SB.layout(SB.charsOf('透早起來去挽茶'), 960, 540).s, 67, '黑 50 %：一個字 67 px');
  assert.equal(SB.layout(SB.charsOf('透早起來去挽茶'), 1344, 756).s, 90, '黑 70 %：一個字 90 px');
  assert.equal(SB.layout(SB.charsOf('透早起來去挽茶'), 960, 540, 1).s, 67, 'size 預設 1');
  assert.deepEqual(SB.layout([], 960, 540).cells, []);
  assert.deepEqual(SB.layout(SB.charsOf('茶'), 0, 540).cells, [], '看不到那一塊就不排');
});

test('layout 的大小（工作人員調的 50–150 %）：越大字越大；黑 30–70 %、16:9 和直的影片，7–9 個字的一句都放得進影片那一塊（右邊、底下也留邊）', () => {
  const lines = ['透早起來去挽茶', '阿君問我心按怎啦', '月娘浮出東爿山'];
  const boxes = { ...BOXES, '30 直': [576, 810], '70 直': [1344, 810], '40': [768, 432], '60': [1152, 648] };
  for (const [black, [W, H]] of Object.entries(boxes)) {
    for (const line of lines) {
      const chars = SB.charsOf(line);
      let prev = 0;
      for (let k = 0.5; k <= 1.5001; k += 0.05) {
        const lay = SB.layout(chars, W, H, k);
        assert.ok(lay.s >= prev, `black ${black} size ${k.toFixed(2)}：不會變小`);
        prev = lay.s;
        assert.ok(lay.s >= 20, '最小 20 px');
        for (const c of lay.cells) {
          assert.ok(c.x + lay.s <= W - lay.x0 + 1 && c.y + lay.s <= H - lay.y0 + 1,
            `black ${black} size ${k.toFixed(2)} ${line}：${c.ch} 在 ${c.x + lay.s}×${c.y + lay.s}，那一塊 ${W}×${H}`);
        }
      }
      assert.ok(SB.layout(chars, W, H, 1.5).s > SB.layout(chars, W, H, 0.5).s, `black ${black}：150 % 比 50 % 大`);
    }
  }
  // 預設大約是原本的七成（原本 = clamp(min(0.5·W/寬, 0.62·H/高), 40, 128)）
  assert.equal(SB.layout(SB.charsOf('透早起來去挽茶'), 960, 540, 1.5).s, 101);
  assert.equal(SB.layout(SB.charsOf('透早起來去挽茶'), 960, 540, 0.5).s, 34);
  // 大小不在範圍裡、壞掉的：照 sizeOf 夾好
  assert.equal(SB.layout(SB.charsOf('透早起來去挽茶'), 960, 540, 9).s, 101);
  assert.equal(SB.layout(SB.charsOf('透早起來去挽茶'), 960, 540, 'x').s, 67);
});

test('sizeOf：字的大小 0.5–1.5、0.05 一格；沒有、壞掉 → 1（localStorage 的字串也收）', () => {
  assert.equal(SB.sizeOf(null), 1);
  assert.equal(SB.sizeOf(undefined), 1);
  assert.equal(SB.sizeOf(''), 1);
  assert.equal(SB.sizeOf('abc'), 1);
  assert.equal(SB.sizeOf(NaN), 1);
  assert.equal(SB.sizeOf(true), 1);
  assert.equal(SB.sizeOf('0.75'), 0.75);
  assert.equal(SB.sizeOf(0.73), 0.75);
  assert.equal(SB.sizeOf(0.1), 0.5);
  assert.equal(SB.sizeOf(4), 1.5);
  assert.equal(SB.sizeOf(1.05), 1.05);
  assert.equal(SB.sizeOf(0.95 + 0.05), 1);
  for (let k = 0.5; k <= 1.5001; k += 0.05) assert.equal(SB.sizeOf(k), Math.round(k * 20) / 20, '浮點誤差不留下來');
  assert.equal(SB.SIZE_KEY, 'xb:stage:brush');
  assert.ok(!/localStorage/.test(SRC), '這支檔案不碰 localStorage（stage.html 讀寫）');
  // 和後台送的訊息（js/stage-video.js 的 brushOf）同一個範圍
  const SV = require('../js/stage-video.js');
  assert.equal(SV.BRUSH_MIN, SB.BRUSH.sizeMin);
  assert.equal(SV.BRUSH_MAX, SB.BRUSH.sizeMax);
  for (const v of [0.2, 0.5, 0.73, 1, 1.18, 1.5, 3]) assert.equal(SV.brushOf(v), SB.sizeOf(v), String(v));
});

test('fitTransform：正在寫的那一句換大小——整句等比例縮放、移到新的左上角（每個字的格子剛好落在新的排版上）', () => {
  const chars = SB.charsOf('透早起來去挽茶');
  const a = SB.layout(chars, 960, 540);
  assert.equal(SB.fitTransform(a, a), '', '一樣大不動');
  assert.equal(SB.fitTransform(null, a), '');
  assert.equal(SB.fitTransform(a, SB.layout([], 960, 540)), '');
  for (const [W, H, k] of [[1344, 756, 1], [576, 324, 1], [960, 540, 1.5], [960, 540, 0.5], [1152, 648, 1.2]]) {
    const b = SB.layout(chars, W, H, k);
    const t = SB.fitTransform(a, b);
    const m = t.match(/^translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)$/);
    assert.ok(m, t);
    const [tx, ty, sc] = m.slice(1).map(Number);
    a.cells.forEach((c, i) => {
      assert.ok(Math.abs(tx + c.x * sc - b.cells[i].x) <= 1.5, `${W}×${H} ${k}: x`);
      assert.ok(Math.abs(ty + c.y * sc - b.cells[i].y) <= 1.5, `${W}×${H} ${k}: y`);
      assert.ok(Math.abs(a.s * sc - b.s) < 0.01, '字的大小');
    });
  }
});

test('mistBox：暗霧蓋住整句、四邊多 0.7 個字；排不出來就是 0', () => {
  for (const [W, H, k] of [[960, 540, 1], [1344, 756, 1.5], [576, 324, 0.5]]) {
    const lay = SB.layout(SB.charsOf('透早起來去挽茶'), W, H, k);
    const m = SB.mistBox(lay);
    const pad = Math.round(lay.s * 0.7);
    assert.equal(m.x, lay.x0 - pad);
    assert.equal(m.y, lay.y0 - pad);
    for (const c of lay.cells) {
      assert.ok(c.x - m.x >= pad - 1 && m.x + m.w - (c.x + lay.s) >= pad - 1, `${W}: ${c.ch} 左右`);
      assert.ok(c.y - m.y >= pad - 1 && m.y + m.h - (c.y + lay.s) >= pad - 1, `${W}: ${c.ch} 上下`);
    }
  }
  assert.deepEqual(SB.mistBox(SB.layout([], 960, 540)), { x: 0, y: 0, w: 0, h: 0 });
  assert.deepEqual(SB.mistBox(null), { x: 0, y: 0, w: 0, h: 0 });
});

test('plan：毛筆字跟著歌紙——沒寫過的寫、寫完了換下一首或休息 10 秒再寫、被打斷的接著寫、茶壺浮著不開始、看不到不動', () => {
  const P = SB.plan;
  const base = { live: true, hold: false, card: 'A', busy: false, key: null, pendingKey: null, done: null, cut: null, canRotate: false, now: 100000 };
  const W = (from, delay) => ({ act: 'write', from, delay });
  // 歌紙上一首新的：浮現 1.5 秒後寫
  assert.deepEqual(P(base), W(0, SB.BRUSH.firstDelay));
  // 看不到、全螢幕、沒有歌、茶壺浮著（倒茶）：不動
  for (const k of [{ live: false }, { card: null }, { hold: true }]) assert.deepEqual(P({ ...base, ...k }), { act: 'none' }, JSON.stringify(k));
  assert.deepEqual(P(null), { act: 'none' });
  // 正在寫這一首（或排著）：不動
  assert.deepEqual(P({ ...base, busy: true, key: 'A' }), { act: 'none' });
  assert.deepEqual(P({ ...base, busy: true, key: 'B', pendingKey: 'A' }), { act: 'none' });
  // 正在寫別首（歌紙換了：放定稿、撤下）：排上去，那一句寫完就換
  assert.deepEqual(P({ ...base, busy: true, key: 'B' }), W(0, 0));
  assert.deepEqual(P({ ...base, busy: true, key: 'B', pendingKey: null }), W(0, 0));
  // 寫完了：能換下一首就換；不能換（只有一首、精靈在寫、放定稿）就休息 10 秒再寫
  const done = { key: 'A', at: 100000 };
  assert.deepEqual(P({ ...base, done, canRotate: true }), { act: 'rotate' });
  assert.deepEqual(P({ ...base, done, now: 100000 + SB.BRUSH.restMs - 1 }), { act: 'none' });
  assert.deepEqual(P({ ...base, done, now: 100000 + SB.BRUSH.restMs }), W(0, 0));
  assert.ok(SB.BRUSH.restMs >= 8000 && SB.BRUSH.restMs <= 12000, '休息 8–12 秒');
  // 寫完的是別首（歌紙換過了，或同一首輪回來）：寫
  assert.deepEqual(P({ ...base, done: { key: 'B', at: 100000 }, canRotate: true }), W(0, SB.BRUSH.firstDelay));
  // 被打斷（換版面、分頁看不到）：1 秒後從斷掉的那一句接著寫；歌紙換了就從第一句
  assert.deepEqual(P({ ...base, cut: { key: 'A', line: 2 } }), W(2, SB.BRUSH.resumeDelay));
  assert.deepEqual(P({ ...base, cut: { key: 'B', line: 2 } }), W(0, SB.BRUSH.resumeDelay));
  assert.ok(SB.BRUSH.resumeDelay <= 2000, '幾秒內就接著寫');
});

test('charMs／strokeTimes：一個字寫 0.4–0.95 秒（筆畫越多越久），照每一畫的長短分，加上筆畫之間、補滿剛好是 charMs', () => {
  assert.equal(SB.charMs(1), 400);
  assert.equal(SB.charMs(10), 600);
  assert.equal(SB.charMs(30), 950);
  for (let n = 1; n < 30; n++) assert.ok(SB.charMs(n + 1) >= SB.charMs(n));
  for (const lens of [[400, 400, 400], [100, 900, 300, 600, 50, 700, 800, 200, 400, 500], [600]]) {
    const t = SB.strokeTimes(lens);
    assert.equal(t.length, lens.length);
    const total = t.reduce((a, b) => a + b, 0) + (lens.length - 1) * SB.BRUSH.strokeGap + SB.BRUSH.fill;
    assert.ok(Math.abs(total - SB.charMs(lens.length)) <= lens.length, `${lens.length} 畫：${total} vs ${SB.charMs(lens.length)}`);
    for (const ms of t) assert.ok(ms >= 30);
  }
  const t = SB.strokeTimes([100, 900]);
  assert.ok(t[1] > t[0], '長的一畫刷比較久');
  assert.deepEqual(SB.strokeTimes([]), []);
  assert.deepEqual(SB.strokeTimes(null), []);
  // 很多畫的字也不會每一畫短到看不見
  assert.ok(SB.strokeTimes(new Array(30).fill(10)).every((ms) => ms >= 30));
});

test('glyphFit：文楷的字放在 1024 格子中間，每個字同一個字身大小（口不會比一大）；量不到就用預設', () => {
  const m = (left, right, up, down) => ({ width: 1000, fontBoundingBoxAscent: 880, fontBoundingBoxDescent: 120,
    actualBoundingBoxLeft: -left, actualBoundingBoxRight: right, actualBoundingBoxAscent: up, actualBoundingBoxDescent: down });
  const big = SB.glyphFit(m(60, 940, 800, 60));
  const small = SB.glyphFit(m(300, 700, 600, -200));
  assert.equal(big.k, small.k, '同一個大小');
  assert.equal(big.x, small.x);
  assert.equal(big.y, small.y);
  // 字身上下左右置中
  const k = SB.EM / 1024;
  assert.ok(Math.abs(big.x + (k * 1000) / 2 - 512) < 1e-9);
  assert.ok(Math.abs((big.y - k * 880 + big.y + k * 120) / 2 - 512) < 1e-9);
  assert.ok(big.ink.x0 < small.ink.x0 && big.ink.x1 > small.ink.x1, '墨跡範圍照實際的字');
  assert.ok(big.ink.y0 < big.ink.y1 && big.ink.x0 < big.ink.x1);
  for (const bad of [null, {}, { width: 'x' }]) {
    const f = SB.glyphFit(bad);
    for (const v of [f.x, f.y, f.ink.x0, f.ink.x1, f.ink.y0, f.ink.y1]) assert.ok(isFinite(v), JSON.stringify(bad));
    assert.ok(f.ink.x1 - f.ink.x0 > 500, '量不到：當整個字身');
  }
});

test('maskStrokes：中線（y 往上、基線 900）換成 y 往下，對到文楷的墨跡範圍；一這種扁的字那個方向不亂放大', () => {
  const ink = { x0: 100, x1: 900, y0: 120, y1: 920 };
  const data = { medians: [[[200, 700], [800, 700]], [[500, 850], [500, 0]]] };
  const p = SB.maskStrokes(data, ink);
  assert.equal(p.length, 2);
  const nums = (d) => d.slice(1).split(' L').map((s) => s.split(' ').map(Number));
  const [h, v] = p.map((q) => nums(q.d));
  assert.ok(h[0][1] === h[1][1], '橫還是橫');
  assert.ok(h[0][0] < h[1][0], '由左往右');
  assert.ok(v[0][1] < v[1][1], '豎由上往下（y 往下）');
  // 中線的範圍 = 墨跡範圍扣掉一個筆畫寬，中心對齊
  const xs = [...h, ...v].map((q) => q[0]), ys = [...h, ...v].map((q) => q[1]);
  assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 500) < 1, '左右置中');
  assert.ok(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - 520) < 1, '上下置中');
  assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - 720) < 1);
  assert.ok(Math.abs(p[0].len - (h[1][0] - h[0][0])) < 0.5, 'len 是路徑長');
  // 一：中線沒有高度，上下不縮放、放在墨跡中間
  const one = SB.maskStrokes({ medians: [[[100, 400], [900, 400]]] }, { x0: 60, x1: 960, y0: 470, y1: 540 });
  const pts = nums(one[0].d);
  assert.equal(pts[0][1], 505);
  assert.ok(pts.every((q) => isFinite(q[0]) && isFinite(q[1])));
  assert.deepEqual(SB.maskStrokes(null, ink), []);
  assert.deepEqual(SB.maskStrokes({ medians: [] }, ink), []);
  assert.deepEqual(SB.maskStrokes(data, null), []);
  assert.ok(SB.MASK_W >= 90 && SB.MASK_W <= 150, '刷子比文楷的筆畫寬一點');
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
  for (const u of urls) assert.ok(u.startsWith('https://cdn.jsdelivr.net/npm/hanzi-writer-data@') || u === 'http://www.w3.org/2000/svg', u);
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

test('瀏覽器的部分：字是霞鶩文楷（紙的米白），照中線把遮罩一筆一筆刷開、最後補滿；拿不到筆畫就由左上往右下刷；不再用 Hanzi Writer', () => {
  assert.equal(SB.INK, '#F4F1EA');
  assert.match(SB.FONT, /^"LXGW WenKai TC"/);
  assert.ok(!/HanziWriter/.test(SRC), '不再用 Hanzi Writer');
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'js', 'hanzi-writer.min.js')), 'Hanzi Writer 拿掉了');
  assert.match(SRC, /'stroke-dasharray': len \+ ' ' \+ len, 'stroke-dashoffset': len/, '刷子沿著中線刷開');
  assert.match(SRC, /mask: `url\(#\$\{id\}\)`/);
  assert.match(SRC, /'font-weight': 700/);
  assert.match(SRC, /mist\.className = 'brush-mist';/, '整句後面襯暗霧');
  assert.match(SRC, /mist\.animate\(\[\{ opacity: 0 \}, \{ opacity: 1 \}\], \{ duration: BRUSH\.mistIn/, '暗霧慢慢浮現（減少動態不動）');
  assert.match(SRC, /fontChar\(/);
  assert.match(SRC, /LXGW WenKai TC/);
  assert.match(SRC, /AbortController/);
  assert.ok(!/opacity: 0[^.]/.test(SRC.slice(SRC.indexOf('function fontChar'))), '字型的字用遮罩刷出來，不是淡入');
});

/* ---------- 瀏覽器的部分（假的 DOM、手動的時鐘；減少動態的寫法：每句直接放上去、等 staticMs） ---------- */

/** 假的寫字那一塊：記著畫面上有哪些句子；sleep 每一次都排隊，step() 放行一個 */
function fakeBrush(opt) {
  opt = opt || {};
  const mk = (tag) => {
    const n = {
      tag, className: '', children: [], parent: null, textContent: '',
      style: { cssText: '', transform: '', transformOrigin: '', vars: {}, setProperty(k, v) { this.vars[k] = v; } },
      append(...kids) { for (const k of kids) { k.parent = n; n.children.push(k); } },
      remove() { if (n.parent) n.parent.children = n.parent.children.filter((k) => k !== n); n.parent = null; },
      closest() { return null; },
    };
    return n;
  };
  const doc = { createElement: mk, defaultView: {} };
  const layer = mk('div');
  layer.ownerDocument = doc;
  layer.clientWidth = opt.W == null ? 960 : opt.W;
  layer.clientHeight = opt.H == null ? 540 : opt.H;
  layer.replaceChildren = () => { layer.children = []; };
  const waits = [];
  const sleep = (ms) => new Promise((r) => waits.push({ ms, r }));
  let card = opt.card || null;
  const brush = SB.create(layer, { reduced: () => true, keep: (k) => card === null || k === card, sleep, now: () => 1000 });
  const flush = () => new Promise((r) => setImmediate(r));
  return {
    brush, layer, waits,
    setCard(k) { card = k; },
    async step(n) {
      for (let i = 0; i < (n || 1); i++) {
        await flush();
        const w = waits.shift();
        if (w) w.r();
        await flush();
      }
    },
    flush,
    shown: () => layer.children.map((l) => l.children[0].children.map((c) => c.children.map((s) => s.textContent).join('')).join('')),
    ink: () => (layer.children[0] ? layer.children[0].children[0] : null),
  };
}
const SONG = ['透早起來去挽茶', '茶園霧水沃茶芽', '阿娘歌聲軟又細', '唱甲月娘落山下'].map((han) => ({ han }));
const SONG_B = ['雲對山頂慢慢飛', '茶園開滿白茶花', '阿君問我心按怎', '親像茶湯滿一碗'].map((han) => ({ han }));

test('瀏覽器的部分：一句一句寫完一首 → 記得寫完了（done）；同一首正在寫不重寫', async () => {
  const f = fakeBrush();
  assert.equal(f.brush.write('A', SONG, { delay: 0 }), true);
  await f.flush();
  assert.deepEqual(f.shown(), ['透早起來去挽茶']);
  assert.equal(f.brush.state().line, 0);
  assert.equal(f.brush.write('A', SONG), false, '正在寫這一首');
  for (let i = 1; i < 4; i++) {
    await f.step();
    assert.deepEqual(f.shown(), [SONG[i].han], '第 ' + (i + 1) + ' 句');
    assert.equal(f.brush.state().line, i);
  }
  await f.step();
  const st = f.brush.state();
  assert.equal(st.busy, false);
  assert.deepEqual(st.done, { key: 'A', at: 1000 });
  assert.deepEqual(f.shown(), []);
  // 寫完了再寫一次（休息完）：照樣從第一句
  f.brush.write('A', SONG);
  await f.flush();
  assert.deepEqual(f.shown(), [SONG[0].han]);
});

test('瀏覽器的部分：stop() 馬上收掉、記住寫到第幾句（cut）；接著寫從那一句開始（from），等 delay 才寫', async () => {
  const f = fakeBrush();
  f.brush.write('A', SONG);
  await f.flush();
  await f.step();   // 第 2 句
  f.brush.stop();
  let st = f.brush.state();
  assert.equal(st.busy, false);
  assert.deepEqual(st.cut, { key: 'A', line: 1 });
  assert.equal(st.done, null);
  assert.deepEqual(f.shown(), [], '馬上收掉');
  await f.step(3);
  assert.deepEqual(f.shown(), [], '收掉以後不再寫（舊的計時都作廢）');
  // plan 說從第 2 句、1 秒後
  const p = SB.plan({ live: true, card: 'A', busy: false, done: st.done, cut: st.cut, now: 2000 });
  assert.deepEqual(p, { act: 'write', from: 1, delay: SB.BRUSH.resumeDelay });
  f.brush.write('A', SONG, p);
  await f.flush();
  assert.equal(f.brush.busy(), true);
  assert.deepEqual(f.shown(), [], '先等 1 秒');
  assert.equal(f.waits[0].ms, SB.BRUSH.resumeDelay);
  await f.step();
  assert.deepEqual(f.shown(), [SONG[1].han], '從斷掉的那一句接著寫');
  assert.equal(f.brush.state().cut, null);
  // 寫完了才 stop（休息中被打斷）：回來從第一句
  await f.step(3);
  assert.equal(f.brush.state().done.key, 'A');
  f.brush.stop();
  assert.deepEqual(f.brush.state().cut, { key: 'A', line: 0 });
  assert.equal(f.brush.state().done, null, '打斷以後不算寫完（不用等休息）');
});

test('瀏覽器的部分：歌紙換了（keep 說不寫了）→ 這一句寫完就停、不算寫完；寫到一半排了別首 → 這一句寫完換那一首（第一句起）', async () => {
  const f = fakeBrush({ card: 'A' });
  f.brush.write('A', SONG);
  await f.flush();
  f.setCard('B');
  await f.step();
  assert.equal(f.brush.busy(), false);
  assert.equal(f.brush.state().done, null);
  // 排別首
  f.setCard(null);
  f.brush.write('A', SONG);
  await f.flush();
  assert.equal(f.brush.write('B', SONG_B), true);
  assert.equal(f.brush.state().pendingKey, 'B');
  assert.deepEqual(f.shown(), [SONG[0].han], '這一句照樣寫完');
  await f.step();
  assert.equal(f.brush.state().key, 'B');
  assert.deepEqual(f.shown(), [SONG_B[0].han]);
  // 還在等著開始（delay）的時候來了別首：直接換，不用等
  const g = fakeBrush();
  g.brush.write('A', SONG, { delay: 1500 });
  await g.flush();
  g.brush.write('B', SONG_B, { delay: 0 });
  await g.flush();
  assert.equal(g.brush.state().key, 'B');
  assert.deepEqual(g.shown(), [SONG_B[0].han]);
});

test('瀏覽器的部分：wind()（要倒新的一首了）→ 這一句寫完就停，不算寫完；還在等著開始的就不寫了', async () => {
  const f = fakeBrush();
  f.brush.write('A', SONG);
  await f.flush();
  f.brush.wind();
  assert.equal(f.brush.pendingKey(), null);
  await f.step();
  assert.equal(f.brush.busy(), false);
  assert.equal(f.brush.state().done, null);
  assert.deepEqual(f.shown(), []);
  const g = fakeBrush();
  g.brush.write('A', SONG, { delay: 1500 });
  await g.flush();
  assert.equal(g.brush.state().started, false, '還在等著開始');
  g.brush.wind();
  assert.equal(g.brush.busy(), false);
  assert.deepEqual(g.brush.state().cut, { key: 'A', line: 0 }, '記著從哪一句寫（茶壺沉下去、歌紙沒換的話接著寫）');
  await g.step(2);
  assert.deepEqual(g.shown(), []);
  // 接著寫的那一句還在等著開始：wind 以後記著是那一句
  const r = fakeBrush();
  r.brush.write('A', SONG, { from: 2, delay: 1000 });
  await r.flush();
  r.brush.wind();
  assert.deepEqual(r.brush.state().cut, { key: 'A', line: 2 });
  // 寫到一半、已經排了別首（審查：茶壺浮著、倒茶時那一首會開始寫）→ 換掉，這一句寫完就停
  const h = fakeBrush({ card: null });
  h.brush.write('A', SONG, { delay: 0 });
  await h.flush();
  assert.equal(h.brush.state().started, true);
  h.brush.write('B', SONG_B);
  assert.equal(h.brush.pendingKey(), 'B');
  h.brush.wind();
  assert.equal(h.brush.pendingKey(), null, '排著的別首換掉');
  await h.step();
  assert.equal(h.brush.busy(), false);
  assert.deepEqual(h.shown(), [], 'B 沒開始寫');
  // 有新的一首在等（pending）就不停，馬上散掉
  assert.match(SRC, /for \(let t = 0; t < BRUSH\.hold && !pending; t \+= 100\)/);
});

test('瀏覽器的部分：大小變了（setSize、影片那一塊變大變小）→ 正在寫的那一句照新的大小重新排，不收掉；那一塊看不到就記著、等一下再寫', async () => {
  const f = fakeBrush();
  f.brush.write('A', SONG);
  await f.flush();
  const ink = f.ink();
  assert.equal(ink.style.transformOrigin, '0 0');
  assert.equal(ink.style.transform, '');
  assert.equal(f.brush.setSize(1.5), 1.5);
  assert.match(ink.style.transform, /scale\(1\.5\d*\)/);
  assert.deepEqual(f.shown(), [SONG[0].han], '照樣在畫面上');
  // 換黑色寬度（ResizeObserver → relayout）
  f.layer.clientWidth = 1344;
  f.layer.clientHeight = 756;
  f.brush.relayout();
  const k = SB.layout(SB.charsOf(SONG[0].han), 1344, 756, 1.5).s / SB.layout(SB.charsOf(SONG[0].han), 960, 540, 1).s;
  assert.ok(ink.style.transform.includes('scale(' + k.toFixed(4) + ')'), ink.style.transform);
  // 換成全螢幕（那一塊不見了）：不動
  const before = ink.style.transform;
  f.layer.clientWidth = 0;
  f.brush.relayout();
  assert.equal(ink.style.transform, before);
  // 下一句照新的大小排（不用再縮放）
  f.layer.clientWidth = 1344;
  await f.step();
  assert.equal(f.ink().style.transform, '');
  assert.equal(f.ink().style.vars['--brush-s'], SB.layout(SB.charsOf(SONG[1].han), 1344, 756, 1.5).s + 'px');
  assert.equal(f.brush.size(), 1.5);
  // 那一塊看不到（大小是 0）：不寫，記著寫到哪一句
  const g = fakeBrush({ W: 0 });
  g.brush.write('A', SONG, { from: 2 });
  await g.flush();
  assert.equal(g.brush.busy(), false);
  assert.deepEqual(g.brush.state().cut, { key: 'A', line: 2 });
  assert.equal(g.brush.state().done, null);
  // 一開始就給大小
  const SB2 = SB.create(Object.assign(fakeBrush().layer, {}), { size: 0.6, reduced: () => true });
  assert.equal(SB2.size(), 0.6);
});

test('瀏覽器的部分：API（投影端用到的）', () => {
  assert.match(SRC, /write, prefetch, wind, stop, loadChar, setSize, relayout,/);
  assert.match(SRC, /new win\.ResizeObserver\(\(\) => relayout\(\)\)/, '影片那一塊變大變小時重新排');
});
