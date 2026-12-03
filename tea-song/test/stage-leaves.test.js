/*
 * 投影幕左下的葉子 js/stage-leaves.js（XB.stageLeaves）的純計算：葉子多大、越多越擠（整批縮小）、最多幾片、
 * 膠囊碰撞、碰邊反彈、物理一步一步走（同樣的種子走出一樣的結果）、排好以後不疊、吐出來的間隔。
 * 畫面（DOM、動畫）要在瀏覽器裡看，不在這裡測。
 * 執行：node --test test/stage-leaves.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const SL = require('../js/stage-leaves.js');

function seeded(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// 影片底下的葉子區（16:9 的影片靠上）：黑色區塊 30 / 50 / 70 %，投影機 1920×1080
const ZONES = { 30: [576, 756], 50: [960, 540], 70: [1344, 324] };
const WORDS = ['茶', '月娘', '山頂風', '茶園相褒', '霧', '透早', '心肝', '溪水邊'];

function world(W, H, n, seed) {
  const rnd = seeded(seed || 1);
  const w = SL.makeWorld(W, H);
  for (let i = 0; i < n; i++) SL.addBody(w, 'k' + i, WORDS[i % WORDS.length], { x: rnd() * W, y: rnd() * H, rnd });
  SL.retarget(w);
  return { w, rnd };
}
function maxOverlap(w) {
  let m = 0;
  const bs = w.bodies.filter((b) => !b.gone);
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
    const c = SL.capsuleHit(bs[i], bs[j]);
    if (c) m = Math.max(m, c.depth);
  }
  return m;
}

test('capsuleHit：橫躺的膠囊——分開、上下疊、左右疊、斜角、重疊的中心', () => {
  const cap = (x, y, a, r) => ({ x, y, a, r });
  assert.equal(SL.capsuleHit(cap(0, 0, 10, 5), cap(100, 0, 10, 5)), null, '左右離很遠');
  assert.equal(SL.capsuleHit(cap(0, 0, 10, 5), cap(0, 10, 10, 5)), null, '剛好碰到不算');
  let c = SL.capsuleHit(cap(0, 0, 10, 5), cap(0, 8, 10, 5));
  assert.deepEqual([c.nx, c.ny], [0, -1], '上下疊：p 在上面，往上推');
  assert.ok(Math.abs(c.depth - 2) < 1e-9);
  c = SL.capsuleHit(cap(28, 0, 10, 5), cap(0, 0, 10, 5));
  assert.deepEqual([c.nx, c.ny], [1, 0], '左右疊（圓頭碰圓頭）：往右推');
  assert.ok(Math.abs(c.depth - 2) < 1e-9);
  c = SL.capsuleHit(cap(23, 4, 10, 5), cap(0, 0, 10, 5));
  assert.ok(c && Math.abs(c.nx - 0.6) < 1e-9 && Math.abs(c.ny - 0.8) < 1e-9, '斜角：單位法線（圓頭之間 3、4、5）');
  assert.ok(Math.abs(c.depth - (10 - 5)) < 1e-9);
  c = SL.capsuleHit(cap(5, 0, 10, 5), cap(0, 0, 10, 5));
  assert.equal(c.nx, 0, '橫的範圍疊在一起、同一個高度：上下推開');
  assert.ok(c.depth >= 10 - 1e-9);
  c = SL.capsuleHit(cap(0, 0, 10, 5), cap(0, 0, 10, 5));
  assert.deepEqual([c.nx, c.ny], [1, 0], '中心一樣：往右推');
  assert.ok(c.depth > 0);
  // 對稱：換邊法線反過來
  const a = SL.capsuleHit(cap(23, 3, 10, 5), cap(0, 0, 8, 4)), b = SL.capsuleHit(cap(0, 0, 8, 4), cap(23, 3, 10, 5));
  assert.ok(Math.abs(a.nx + b.nx) < 1e-9 && Math.abs(a.ny + b.ny) < 1e-9 && Math.abs(a.depth - b.depth) < 1e-9);
});

test('wallHit：碰到邊推回來、速度反過來乘 0.90；剛吐出來時底下不擋', () => {
  const b = { x: 5, y: 50, vx: -10, vy: 0, hx: 20, hy: 10 };
  assert.equal(SL.wallHit(b, 200, 100), true);
  assert.equal(b.x, 20);
  assert.ok(Math.abs(b.vx - 9) < 1e-9);
  const d = { x: 100, y: 120, vx: 0, vy: -50, hx: 20, hy: 10 };
  assert.equal(SL.wallHit(d, 200, 100, 0.9, true), false, '還沒整片進來：底下不擋');
  assert.equal(d.y, 120);
  assert.equal(SL.wallHit(d, 200, 100, 0.9, false), true);
  assert.equal(d.y, 90);
  const in_ = { x: 100, y: 50, vx: 3, vy: 3, hx: 20, hy: 10 };
  assert.equal(SL.wallHit(in_, 200, 100), false);
});

test('leafBox／zoneUnit：1–4 個字的葉子寬 1.6h、1.76h、2.07h、2.33h；長的詞最寬 3.2h；u 在黑 50 % 時是 1', () => {
  const L = [1, 2, 3, 4].map((n) => +SL.leafBox(n, 1).L.toFixed(2));
  assert.deepEqual(L, [1.6, 1.76, 2.07, 2.33]);
  assert.equal(SL.leafBox(2, 76).f, 76 * 0.4);
  for (let n = 5; n <= 10; n++) {
    const b = SL.leafBox(n, 1);
    assert.ok(b.L <= 3.2 + 1e-9 && n * b.f * 1.08 + 0.9 <= b.L + 1e-9, `${n} 個字放得進葉子`);
    assert.ok(b.f >= 0.2, '字不會太小');
  }
  assert.equal(SL.zoneUnit(960, 540), 1);
  assert.ok(Math.abs(SL.zoneUnit(576, 756) - 0.916) < 0.01);
  assert.ok(Math.abs(SL.zoneUnit(1344, 324) - 0.916) < 0.01);
});

test('crowdScale／capCount：葉子越多越擠（佔的面積 0.40 → 0.64），太擠才整批縮小（最小 0.66）；最多 40 片，縮到最小還太擠就少放最舊的', () => {
  const h0 = 80;
  assert.equal(SL.fillFor(0), 0.40);
  assert.equal(SL.fillFor(40), 0.64);
  assert.equal(SL.fillFor(80), 0.64);
  // 兩個字的詞在黑 50 %：10、20、40 片佔的面積一直變大（越送越擠），40 片還是原大小
  const cover = (n) => n * 0.72 * SL.leafBox(2, h0 * SL.crowdScale(960, 540, Array(n).fill(2), h0)).L * h0 * SL.crowdScale(960, 540, Array(n).fill(2), h0) / (960 * 540);
  assert.ok(cover(10) < cover(20) && cover(20) < cover(40) && cover(40) > 0.55, [10, 20, 40].map(cover).join(' '));
  assert.equal(SL.crowdScale(960, 540, [2, 2, 2, 2, 2], h0), 1, '幾片：原大小');
  const k20 = SL.crowdScale(960, 540, Array(20).fill(4), h0), k40 = SL.crowdScale(960, 540, Array(40).fill(4), h0);
  assert.ok(k40 < k20 && k20 <= 1, '四個字的詞：越多越小');
  assert.ok(k40 > 0.8, '40 片四個字的詞在黑 50 %：擠但還在動');
  assert.equal(SL.crowdScale(300, 200, Array(40).fill(4), h0), 0.66, '最小 0.66');
  assert.equal(SL.crowdScale(960, 540, [], h0), 1);
  assert.equal(SL.capCount(960, 540, Array(80).fill(2), h0), 40, '最多 40 片');
  const few = SL.capCount(500, 150, Array(40).fill(4), 80);
  assert.ok(few < 40 && few > 5, '葉子比這一塊大很多時：少放幾片 ' + few);
  // 葉子跟著這一塊的大小（h0 = 80u）時，40 片最長的詞縮到 0.66 也放得下（上限只是保險）
  for (const [W, H] of Object.values(ZONES)) assert.equal(SL.capCount(W, H, Array(40).fill(10), 80 * SL.zoneUnit(W, H)), 40);
});

test('emitInterval：一次來很多詞就吐快一點（0.7–2.5 秒一片）', () => {
  assert.equal(SL.emitInterval(1), 2500);
  assert.equal(SL.emitInterval(10), 2000);
  assert.equal(SL.emitInterval(20), 1000);
  assert.equal(SL.emitInterval(100), 700);
  assert.equal(SL.emitInterval(0), 2500);
});

test('物理：40 片葉子走 2000 步（約 33 秒）一直在葉子區裡；排好以後不疊（≤ 2u）；吐出來以後速度不超過巡航的 3 倍（黑 30／50／70 %）', () => {
  for (const [black, [W, H]] of Object.entries(ZONES)) {
    const { w, rnd } = world(W, H, 40, Number(black));
    SL.settle(w);
    assert.ok(maxOverlap(w) <= 2 * w.u, `black ${black}: 排好以後疊 ${maxOverlap(w).toFixed(2)}`);
    for (const b of w.bodies) {
      assert.ok(b.x - b.hx >= -1e-6 && b.x + b.hx <= W + 1e-6 && b.y - b.hy >= -1e-6 && b.y + b.hy <= H + 1e-6, '排好在區裡');
    }
    // 再吐 6 片
    for (let e = 0; e < 6; e++) {
      SL.addBody(w, 'e' + e, '新詞', { x: W * (0.25 + 0.5 * rnd()), y: H + 60, emit: { vx: (rnd() * 2 - 1) * 120, vy: -350 * w.u }, rnd });
    }
    SL.retarget(w);
    let fast = 0;
    for (let s = 0; s < 2000; s++) {
      SL.step(w, 1 / 60, rnd);
      for (const b of w.bodies) {
        if (b.inside) assert.ok(b.x >= 0 && b.x <= W && b.y >= 0 && b.y <= H, `black ${black}: 葉子跑出去了 ${b.x},${b.y}`);
        if (w.t - b.born > 2 && Math.hypot(b.vx, b.vy) > 3 * b.v0) fast++;
      }
    }
    assert.equal(fast, 0, `black ${black}: 太快`);
    assert.ok(w.bodies.every((b) => b.inside), '吐出來的都進來了');
    assert.ok(w.k >= 0.66 && w.k <= 1);
    assert.ok(maxOverlap(w) <= 4 * w.u, `black ${black}: 動的時候疊 ${maxOverlap(w).toFixed(2)}`);
  }
});

test('物理：吐出來的葉子往上衝、慢下來，1.5 秒內離開底邊；變大 0.35 → 1.12 → 1', () => {
  const rnd = seeded(5);
  const w = SL.makeWorld(960, 540);
  const b = SL.addBody(w, 'x', '茶園', { x: 480, y: 540 + 70, emit: { vx: 0, vy: -350 }, rnd });
  SL.retarget(w);
  assert.equal(b.s, 0.35);
  for (let i = 0; i < 90; i++) SL.step(w, 1 / 60, rnd);
  assert.ok(b.inside && b.y < 540 - b.hy, '整片進來了');
  assert.ok(Math.hypot(b.vx, b.vy) < 120, '慢下來了');
  assert.equal(SL.emitScale(0), 0.35);
  assert.ok(Math.abs(SL.emitScale(0.3) - 1.12) < 1e-9);
  assert.equal(SL.emitScale(0.5), 1);
  assert.equal(SL.emitScale(5), 1);
});

test('物理：同樣的種子走出一樣的結果；dt 最多 1/30 秒（分頁回來不會一步跳很遠）', () => {
  const run = () => {
    const { w, rnd } = world(960, 540, 20, 9);
    SL.settle(w);
    for (let i = 0; i < 300; i++) SL.step(w, 1 / 60, rnd);
    return w.bodies.map((b) => b.x.toFixed(6) + ',' + b.y.toFixed(6)).join(';');
  };
  assert.equal(run(), run());
  const { w, rnd } = world(960, 540, 1, 3);
  const t = w.t;
  SL.step(w, 5, rnd);
  assert.ok(Math.abs(w.t - t - 1 / 30) < 1e-9);
});

test('hashOf：同一個詞每次都一樣（顏色、歪的角度），0–1 之間', () => {
  assert.equal(SL.hashOf('茶園|123'), SL.hashOf('茶園|123'));
  assert.notEqual(SL.hashOf('茶園|123'), SL.hashOf('茶園|124'));
  for (const k of ['a', 'b', '茶', '月娘|1']) assert.ok(SL.hashOf(k) >= 0 && SL.hashOf(k) < 1);
  const { w } = world(960, 540, 30, 4);
  for (const b of w.bodies) assert.ok(Math.abs(b.tilt) <= SL.PARAMS.tiltMax);
});

test('葉子的形狀和手機「送進茶壺」那片一樣（meet.html 的 .done-leaf）', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const meet = fs.readFileSync(path.join(__dirname, '..', 'meet.html'), 'utf8');
  assert.ok(meet.includes(`d="${SL.LEAF_BODY}"`));
  assert.ok(meet.includes(`d="${SL.LEAF_STEM}"`));
});

test('換壺時排著要淡掉、還沒開始淡的葉子照樣會撞（不會穿過別片）；開始淡了才不撞', () => {
  const w = SL.makeWorld(960, 540);
  const rnd = seeded(7);
  const a = SL.addBody(w, 'a', '茶', { x: 470, y: 270, rnd });
  const b = SL.addBody(w, 'b', '山', { x: 490, y: 270, rnd });
  a.gone = true;
  a.goneAt = w.t + 2;
  SL.step(w, 1 / 60, rnd);
  assert.ok(Math.abs(a.x - b.x) > 20, '還沒淡：被推開');
  a.goneAt = w.t - 0.1;
  b.x = a.x + 5; b.y = a.y;
  const before = b.x;
  b.vx = 0; b.vy = 0;
  SL.step(w, 1 / 60, rnd);
  assert.ok(Math.abs(b.x - before) < 5, '開始淡了：不推');
});
