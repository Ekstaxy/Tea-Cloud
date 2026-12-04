/*
 * 投影幕的 QR code js/stage-qr.js（XB.stageQr）：固定圖形（三個角的定位圖、時序線、深色模組、校正圖）、
 * 格式資訊（BCH 15,5 ＋ 0x5412）、版本 7 起的版本資訊、每個版本 / 容錯的容量邊界、Reed–Solomon、遮罩挑最低扣分、
 * 一樣的字畫出一樣的圖、中文（UTF-8）、SVG path。
 * 每張圖都用另外寫的解碼器 test/helpers/qr-decode.js 掃回來比對（表格照規格另抄一份，不共用編碼器的程式）。
 * 執行：node --test test/stage-qr.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const QR = require('../js/stage-qr.js');
const { decode, FORMAT_TABLE, VERSION_TABLE, ALIGN } = require('./helpers/qr-decode.js');

const MEET = 'https://tea-song.vercel.app/meet';
const ECCS = ['L', 'M', 'Q', 'H'];
// 規格表：位元組模式最多幾個位元組（版本 1–10）
const CAP = {
  L: [17, 32, 53, 78, 106, 134, 154, 192, 230, 271],
  M: [14, 26, 42, 62, 84, 106, 122, 152, 180, 213],
  Q: [11, 20, 32, 46, 60, 74, 86, 108, 130, 151],
  H: [7, 14, 24, 34, 44, 58, 64, 84, 98, 119],
};
const str = (n, c = 'a') => c.repeat(n);
const roundTrip = (text, opt) => {
  const qr = QR.encode(text, opt);
  const d = decode(qr.modules);
  assert.equal(d.text, text);
  assert.equal(d.version, qr.version);
  assert.equal(d.ecc, qr.ecc);
  assert.equal(d.mask, qr.mask);
  return qr;
};

test('/meet 的網址：版本 3、容錯 M、29×29，掃得回來', () => {
  const qr = roundTrip(MEET);
  assert.equal(qr.version, 3);
  assert.equal(qr.ecc, 'M');
  assert.equal(qr.size, 29);
  assert.equal(qr.modules.length, 29);
  assert.ok(qr.modules.every((r) => r.length === 29 && r.every((c) => typeof c === 'boolean')));
  // 本機的網址也一樣掃得回來
  roundTrip('http://localhost:5183/meet');
});

test('三個角的定位圖（7×7）和外面一圈白邊；右下角沒有', () => {
  for (const text of [MEET, str(120), str(200)]) {
    const { modules: m, size: n } = QR.encode(text);
    const finder = (x0, y0) => {
      for (let dy = 0; dy < 7; dy++) {
        for (let dx = 0; dx < 7; dx++) {
          const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
          assert.equal(m[y0 + dy][x0 + dx], ring !== 2, `定位圖 (${x0},${y0}) 的 (${dx},${dy})`);
        }
      }
    };
    finder(0, 0); finder(n - 7, 0); finder(0, n - 7);
    for (let i = 0; i < 8; i++) {
      assert.equal(m[7][i], false); assert.equal(m[i][7], false);             // 左上的白邊
      assert.equal(m[7][n - 1 - i], false); assert.equal(m[i][n - 8], false); // 右上
      assert.equal(m[n - 8][i], false); assert.equal(m[n - 1 - i][7], false); // 左下
    }
    // 右下角不是定位圖
    let same = true;
    for (let dy = 0; dy < 7; dy++) for (let dx = 0; dx < 7; dx++) {
      if (m[n - 7 + dy][n - 7 + dx] !== (Math.max(Math.abs(dx - 3), Math.abs(dy - 3)) !== 2)) same = false;
    }
    assert.equal(same, false);
  }
});

test('時序線（第 6 列、第 6 欄）深淺交錯，深色模組在 (8, 4V+9)', () => {
  for (let v = 1; v <= 10; v++) {
    const qr = QR.encode(str(CAP.M[v - 1]));
    assert.equal(qr.version, v);
    const { modules: m, size: n } = qr;
    for (let i = 8; i < n - 8; i++) {
      assert.equal(m[6][i], i % 2 === 0, `v${v} 時序列 x=${i}`);
      assert.equal(m[i][6], i % 2 === 0, `v${v} 時序欄 y=${i}`);
    }
    assert.equal(m[4 * v + 9][8], true, `v${v} 深色模組`);
    assert.equal(n - 8, 4 * v + 9);
  }
});

test('校正圖：位置照規格表，5×5 深淺深', () => {
  for (let v = 1; v <= 10; v++) {
    assert.deepEqual(QR.alignmentPositions(v), ALIGN[v], `v${v}`);
    const { modules: m, size: n } = QR.encode(str(CAP.M[v - 1]));
    const p = ALIGN[v];
    for (const cy of p) for (const cx of p) {
      if ((cx < 9 && cy < 9) || (cx > n - 9 && cy < 9) || (cx < 9 && cy > n - 9)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        assert.equal(m[cy + dy][cx + dx], Math.max(Math.abs(dx), Math.abs(dy)) !== 1, `v${v} 校正圖 (${cx},${cy})`);
      }
    }
  }
});

test('格式資訊：32 個值跟規格表一樣，BCH(15,5) 驗得過，讀出來是選的容錯＋遮罩', () => {
  const ECC_BITS = { L: 1, M: 0, Q: 3, H: 2 };
  for (const e of ECCS) {
    for (let mask = 0; mask < 8; mask++) {
      const f = QR.formatBits(e, mask);
      assert.equal(f.toString(2).padStart(15, '0'), FORMAT_TABLE[e][mask], `${e}${mask}`);
      // 去掉 0x5412 以後是 0x537 的倍數（GF(2) 多項式），前 5 位元就是容錯＋遮罩
      let r = f ^ 0x5412;
      const data = r >> 10;
      for (let i = 14; i >= 10; i--) if ((r >> i) & 1) r ^= 0x537 << (i - 10);
      assert.equal(r, 0);
      assert.equal(data, (ECC_BITS[e] << 3) | mask);
    }
  }
  for (const e of ECCS) {
    const qr = QR.encode(MEET, { ecc: e });
    const d = decode(qr.modules);
    assert.equal(d.format[0], FORMAT_TABLE[e][qr.mask]);
    assert.equal(d.format[1], d.format[0]);
  }
});

test('版本資訊：版本 7–10 兩份（右上 6×3、左下 3×6）都對，版本 6 以下沒有', () => {
  for (let v = 7; v <= 10; v++) assert.equal(QR.versionBits(v), VERSION_TABLE[v], `v${v}`);
  const qr = QR.encode(str(110)); // 107–122 個位元組 → 版本 7（M）
  assert.equal(qr.version, 7);
  assert.equal(qr.size, 45);
  const n = qr.size;
  for (let i = 0; i < 18; i++) {
    const bit = ((VERSION_TABLE[7] >> i) & 1) === 1;
    assert.equal(qr.modules[Math.floor(i / 3)][n - 11 + (i % 3)], bit, `右上第 ${i} 位元`);
    assert.equal(qr.modules[n - 11 + (i % 3)][Math.floor(i / 3)], bit, `左下第 ${i} 位元`);
  }
  assert.equal(decode(qr.modules).text, str(110));
});

test('容量邊界：剛好放滿還是這個版本，多一個位元組就換下一版；版本 10 放不下會丟錯', () => {
  for (const e of ECCS) {
    for (let v = 1; v <= 10; v++) {
      assert.equal(QR.capacity(v, e), CAP[e][v - 1], `${e} v${v} 容量`);
      const full = roundTrip(str(CAP[e][v - 1], 'x'), { ecc: e });
      assert.equal(full.version, v, `${e} v${v} 放滿`);
      if (v < 10) assert.equal(QR.encode(str(CAP[e][v - 1] + 1, 'x'), { ecc: e }).version, v + 1, `${e} v${v} 多一個`);
    }
    assert.throws(() => QR.encode(str(CAP[e][9] + 1), { ecc: e }), /放不進版本 10/);
  }
  // 空字串也可以（版本 1）
  assert.equal(roundTrip('').version, 1);
});

test('每個版本、每種容錯、每種遮罩都掃得回來', () => {
  const texts = ['A', MEET, '茶園相褒 https://tea-song.vercel.app/meet?x=1'];
  for (const e of ECCS) {
    for (let v = 1; v <= 10; v++) {
      const n = Math.max(1, CAP[e][v - 1] - 3);
      roundTrip(Array.from({ length: n }, (_, i) => String.fromCharCode(33 + ((i * 7) % 90))).join(''), { ecc: e });
    }
    for (const t of texts) for (let mask = 0; mask < 8; mask++) {
      const qr = roundTrip(t, { ecc: e, mask });
      assert.equal(qr.mask, mask);
    }
  }
});

test('自動挑的遮罩是 8 種裡扣分最低的（同分取編號小的）', () => {
  for (const t of [MEET, 'http://localhost:5183/meet', str(60, 'z'), '茶山的歌']) {
    const auto = QR.encode(t);
    const scores = [0, 1, 2, 3, 4, 5, 6, 7].map((mask) => QR.penalty(QR.encode(t, { mask }).modules));
    const min = Math.min(...scores);
    assert.equal(auto.mask, scores.indexOf(min), `${t}：${scores}`);
    assert.deepEqual(auto.modules, QR.encode(t, { mask: auto.mask }).modules);
  }
});

test('扣分規則：全白 / 棋盤格的分數', () => {
  // 21×21 全白：規則 1 每列每欄 3+16=19 → 42×19；規則 2 每個 2×2 → 400×3；規則 4 深色 0 % → 9×10
  const white = Array.from({ length: 21 }, () => new Array(21).fill(false));
  assert.equal(QR.penalty(white), 42 * 19 + 400 * 3 + 90);
  // 棋盤格：沒有連續、沒有 2×2、沒有 1:1:3:1:1，深色 221/441 ≈ 50.1 % → 0
  const chess = Array.from({ length: 21 }, (_, y) => Array.from({ length: 21 }, (_, x) => (x + y) % 2 === 0));
  assert.equal(QR.penalty(chess), 0);
  // 一條線：像定位圖的 1011101 接 4 個白 +40，兩邊都接白算兩個（超出邊界當白，等於外面的留白）
  const L = (bits) => QR.linePenalty([...bits].map((c) => c === '1'));
  assert.equal(L('110111010000'), 40);
  assert.equal(L('000010111010000'), 80);
  assert.equal(L('1011101'), 80);
  assert.equal(L('1001011101001'), 0);
  assert.equal(L('1111100'), 3);
  assert.equal(L('00000001'), 5);
});

test('Reed–Solomon：規格附錄的 1-M "HELLO WORLD" 例子', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(QR.rsEncode(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('塊的切法跟規格表一樣（短塊在前）', () => {
  const { BLOCKS } = require('./helpers/qr-decode.js');
  for (let v = 1; v <= 10; v++) for (const e of ECCS) {
    const [ecPer, g1, d1, g2 = 0, d2 = 0] = BLOCKS[v][e];
    const lay = QR.blockLayout(v, e);
    assert.equal(lay.ecPer, ecPer, `v${v}${e}`);
    assert.deepEqual(lay.blocks, [...new Array(g1).fill(d1), ...new Array(g2).fill(d2)], `v${v}${e}`);
  }
});

test('一樣的字畫出一模一樣的圖', () => {
  const a = QR.encode(MEET);
  const b = QR.encode(MEET);
  assert.deepEqual(a, b);
  assert.equal(QR.toSvgPath(a).d, QR.toSvgPath(b).d);
  assert.notDeepEqual(QR.encode(MEET + '?').modules, a.modules);
});

test('中文走 UTF-8：每個字 3 個位元組、emoji 4 個，掃回來一樣', () => {
  assert.deepEqual(QR.utf8('茶'), [0xe8, 0x8c, 0xb6]);
  assert.deepEqual(QR.utf8('é'), [0xc3, 0xa9]);
  assert.deepEqual(QR.utf8('🍵'), [0xf0, 0x9f, 0x8d, 0xb5]);
  assert.deepEqual(QR.utf8('茶園相褒 tea'), [...Buffer.from('茶園相褒 tea', 'utf8')]);
  const t = '茶園相褒：月娘光光照茶山🍵';
  const qr = roundTrip(t);
  assert.deepEqual(decode(qr.modules).bytes, [...Buffer.from(t, 'utf8')]);
  // 14 個位元組剛好放進 1-M：4 個中文字 = 12 + 2 個英文
  assert.equal(QR.encode('茶園相褒ab').version, 1);
  assert.equal(QR.encode('茶園相褒abc').version, 2);
});

test('解碼器真的會抓錯（改一格資料就掃不回來）', () => {
  const qr = QR.encode(MEET);
  const m = qr.modules.map((r) => r.slice());
  m[qr.size - 1][qr.size - 1] = !m[qr.size - 1][qr.size - 1]; // 右下角是第一個資料位元
  assert.throws(() => decode(m), /Reed–Solomon|模式|字數|結尾|補齊/);
  const f = qr.modules.map((r) => r.slice());
  f[0][8] = !f[0][8]; // 格式資訊
  assert.throws(() => decode(f), /格式資訊/);
});

test('參數不對會丟錯', () => {
  assert.throws(() => QR.encode('a', { ecc: 'X' }), /容錯等級/);
  assert.throws(() => QR.encode('a', { mask: 8 }), /遮罩/);
  assert.throws(() => QR.encode('a', { mask: 1.5 }), /遮罩/);
  assert.equal(QR.encode('a', { ecc: 'h' }).ecc, 'H');
});

test('SVG path：整數座標、每段一個長方形、面積等於深色模組數，四周留白 4 格', () => {
  const qr = QR.encode(MEET);
  const { d, size } = QR.toSvgPath(qr);
  assert.equal(size, 29 + 8);
  assert.match(d, /^(M\d+ \d+h\d+v1h-\d+z)+$/);
  let area = 0, minX = Infinity, minY = Infinity, maxX = 0, maxY = 0;
  const cover = Array.from({ length: qr.size }, () => new Array(qr.size).fill(false));
  for (const [, x, y, w] of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) {
    const X = +x, Y = +y, W = +w;
    area += W;
    minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X + W); maxY = Math.max(maxY, Y + 1);
    for (let i = 0; i < W; i++) cover[Y - 4][X - 4 + i] = true;
  }
  const dark = qr.modules.flat().filter(Boolean).length;
  assert.equal(area, dark);
  assert.deepEqual(cover, qr.modules);
  assert.deepEqual([minX, minY, maxX, maxY], [4, 4, 33, 33]);
  assert.equal(QR.toSvgPath(qr, { quiet: 0 }).size, 29);
  assert.match(QR.toSvgPath(qr, { quiet: 2 }).d, /^M2 2h7v1h-7z/); // 左上定位圖第一列 7 格
});

test('svg()：紙色底、墨色模組、viewBox、crispEdges，網址有跳脫', () => {
  const s = QR.svg(MEET, { paper: '#fff8e7', ink: '#1d1a16' });
  assert.match(s, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 37 37" shape-rendering="crispEdges"/);
  assert.match(s, /<rect width="37" height="37" fill="#fff8e7"\/>/);
  assert.match(s, /<path d="M[^"]+" fill="#1d1a16"\/><\/svg>$/);
  assert.match(QR.svg('a"<b>&'), /aria-label="a&quot;&lt;b&gt;&amp;"/);
});

test('瀏覽器：<script> 載入以後在 XB.stageQr', () => {
  assert.equal(globalThis.XB.stageQr, QR);
});

// ── 第二個、對抗式的解碼器測試 ─────────────────────────────────────────────
// 另一個人照規格從頭寫的解碼器（INDEP），沒看編碼器內部、也不共用 test/helpers/qr-decode.js：
// 自己的版本 / 容錯分塊表、校正圖位置表、BCH、GF(256) 症狀值（syndrome）全部重寫一份。
// 嚴格檢查：固定圖形、兩份格式資訊、兩份版本資訊、剩餘位元為 0、每塊 RS 症狀值全 0、結尾與 0xEC/0x11 補齊。

const INDEP = (() => {
  // 獨立解碼器（只看矩陣，不碰編碼器）：照 ISO/IEC 18004 自己寫的表格與流程。
  const ECC_OF_BITS = { 1: 'L', 0: 'M', 3: 'Q', 2: 'H' };
  const BITS_OF_ECC = { L: 1, M: 0, Q: 3, H: 2 };
  // [blocks, totalPerBlock, dataPerBlock] groups（規格表 9，版本 1–10）
  const BLOCKS = {
    1: { L: [[1, 26, 19]], M: [[1, 26, 16]], Q: [[1, 26, 13]], H: [[1, 26, 9]] },
    2: { L: [[1, 44, 34]], M: [[1, 44, 28]], Q: [[1, 44, 22]], H: [[1, 44, 16]] },
    3: { L: [[1, 70, 55]], M: [[1, 70, 44]], Q: [[2, 35, 17]], H: [[2, 35, 13]] },
    4: { L: [[1, 100, 80]], M: [[2, 50, 32]], Q: [[2, 50, 24]], H: [[4, 25, 9]] },
    5: { L: [[1, 134, 108]], M: [[2, 67, 43]], Q: [[2, 33, 15], [2, 34, 16]], H: [[2, 33, 11], [2, 34, 12]] },
    6: { L: [[2, 86, 68]], M: [[4, 43, 27]], Q: [[4, 43, 19]], H: [[4, 43, 15]] },
    7: { L: [[2, 98, 78]], M: [[4, 49, 31]], Q: [[2, 32, 14], [4, 33, 15]], H: [[4, 39, 13], [1, 40, 14]] },
    8: { L: [[2, 121, 97]], M: [[2, 60, 38], [2, 61, 39]], Q: [[4, 40, 18], [2, 41, 19]], H: [[4, 40, 14], [2, 41, 15]] },
    9: { L: [[2, 146, 116]], M: [[3, 58, 36], [2, 59, 37]], Q: [[4, 36, 16], [4, 37, 17]], H: [[4, 36, 12], [4, 37, 13]] },
    10: { L: [[2, 86, 68], [2, 87, 69]], M: [[4, 69, 43], [1, 70, 44]], Q: [[6, 43, 19], [2, 44, 20]], H: [[6, 43, 15], [2, 44, 16]] },
  };
  const TOTAL_CW = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
  const ALIGN_POS = {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34],
    7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
  };
  const REMAINDER = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];

  // GF(256)，本原多項式 0x11D
  const EXP = new Array(512), LOG = new Array(256);
  (() => { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; })();
  const gmul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

  function syndromes(cw, nEcc) {
    const s = [];
    for (let i = 0; i < nEcc; i++) {
      const a = EXP[i]; let v = 0;
      for (const c of cw) v = gmul(v, a) ^ c;
      s.push(v);
    }
    return s;
  }

  function bch(value, poly, polyDeg) { // 回傳餘式
    let v = value << polyDeg;
    const top = 31 - Math.clz32(poly);
    for (let i = 31 - Math.clz32(v); i >= top; i--) if ((v >> i) & 1) v ^= poly << (i - top);
    return v;
  }
  const formatWord = (eccBits, mask) => { const d = (eccBits << 3) | mask; return ((d << 10) | bch(d, 0x537, 10)) ^ 0x5412; };
  const versionWord = (v) => (v << 12) | bch(v, 0x1f25, 12);

  const MASKS = [
    (i, j) => (i + j) % 2 === 0,
    (i) => i % 2 === 0,
    (i, j) => j % 3 === 0,
    (i, j) => (i + j) % 3 === 0,
    (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
    (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
    (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
    (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0,
  ];

  class DecodeError extends Error { constructor(stage, msg) { super(`[${stage}] ${msg}`); this.stage = stage; } }

  function decode(m, opts = {}) {
    const fail = (stage, msg) => { throw new DecodeError(stage, msg); };
    const size = m.length;
    if (!size || m.some((r) => r.length !== size)) fail('shape', 'not square');
    if ((size - 17) % 4 !== 0) fail('shape', `bad size ${size}`);
    const version = (size - 17) / 4;
    if (version < 1 || version > 10) fail('shape', `version ${version} out of 1..10`);
    const at = (x, y) => !!m[y][x];
    const fn = Array.from({ length: size }, () => new Array(size).fill(false));
    const expect = (x, y, dark, stage) => { fn[y][x] = true; if (dark !== undefined && at(x, y) !== dark) fail(stage, `module (x=${x},y=${y}) should be ${dark ? 'dark' : 'light'}`); };

    // 定位圖＋白邊
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        expect(x, y, d !== 2 && d !== 4, 'finder');
      }
    }
    // 時序線
    for (let i = 8; i < size - 8; i++) { expect(i, 6, i % 2 === 0, 'timing'); expect(6, i, i % 2 === 0, 'timing'); }
    // 校正圖
    const al = ALIGN_POS[version];
    for (const ay of al) for (const ax of al) {
      if ((ax === 6 && ay === 6) || (ax === 6 && ay === size - 7) || (ax === size - 7 && ay === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) expect(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1, 'alignment');
    }
    // 深色模組
    expect(8, size - 8, true, 'dark-module');

    // 格式資訊（兩份）
    const fA = [], fB = [];
    for (let i = 0; i <= 5; i++) fA[i] = [8, i];
    fA[6] = [8, 7]; fA[7] = [8, 8]; fA[8] = [7, 8];
    for (let i = 9; i < 15; i++) fA[i] = [14 - i, 8];
    for (let i = 0; i < 8; i++) fB[i] = [size - 1 - i, 8];
    for (let i = 8; i < 15; i++) fB[i] = [8, size - 15 + i];
    const readBits = (pos) => pos.reduce((acc, [x, y], i) => { fn[y][x] = true; return acc | ((at(x, y) ? 1 : 0) << i); }, 0);
    const fa = readBits(fA), fb = readBits(fB);
    if (fa !== fb) fail('format', `two copies differ: ${fa.toString(2)} vs ${fb.toString(2)}`);
    let ecc = null, mask = null;
    for (let e = 0; e < 4; e++) for (let k = 0; k < 8; k++) if (formatWord(e, k) === fa) { ecc = ECC_OF_BITS[e]; mask = k; }
    if (ecc === null) fail('format', `not a valid BCH format word: ${fa.toString(2).padStart(15, '0')}`);

    // 版本資訊（7 起，兩份）
    if (version >= 7) {
      let va = 0, vb = 0;
      for (let i = 0; i < 18; i++) {
        const a = size - 11 + (i % 3), b = Math.floor(i / 3);
        fn[b][a] = true; fn[a][b] = true;
        if (at(a, b)) va |= 1 << i; // 右上：x=a, y=b
        if (at(b, a)) vb |= 1 << i; // 左下：x=b, y=a
      }
      if (va !== vb) fail('version-info', `copies differ ${va.toString(2)} vs ${vb.toString(2)}`);
      if (va !== versionWord(version)) fail('version-info', `got ${va.toString(16)} want ${versionWord(version).toString(16)}`);
    }

    // 蛇行讀出（解遮罩）
    const mf = MASKS[mask];
    const bits = [];
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right + 1) & 2) === 0;
      for (let v = 0; v < size; v++) {
        const y = upward ? size - 1 - v : v;
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          if (fn[y][x]) continue;
          bits.push((at(x, y) !== mf(y, x)) ? 1 : 0);
        }
      }
    }
    const total = TOTAL_CW[version];
    if (bits.length !== total * 8 + REMAINDER[version]) fail('placement', `data module count ${bits.length} != ${total * 8 + REMAINDER[version]}`);
    const cws = [];
    for (let i = 0; i < total; i++) { let b = 0; for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k]; cws.push(b); }
    const rem = bits.slice(total * 8);
    const remainderNonZero = rem.some((b) => b);
    if (remainderNonZero && opts.strictRemainder !== false) fail('remainder', `remainder bits not zero: ${rem.join('')}`);

    // 拆塊
    const blocks = [];
    for (const [n, tot, dat] of BLOCKS[version][ecc]) for (let i = 0; i < n; i++) blocks.push({ dat, ecc: tot - dat, d: [], e: [] });
    const sum = blocks.reduce((s, b) => s + b.dat + b.ecc, 0);
    if (sum !== total) fail('table', `my table bug v${version}${ecc}`);
    let p = 0;
    const maxD = Math.max(...blocks.map((b) => b.dat));
    for (let i = 0; i < maxD; i++) for (const b of blocks) if (i < b.dat) b.d.push(cws[p++]);
    const ne = blocks[0].ecc;
    for (let i = 0; i < ne; i++) for (const b of blocks) b.e.push(cws[p++]);
    blocks.forEach((b, bi) => {
      const s = syndromes(b.d.concat(b.e), b.ecc);
      if (s.some((x) => x)) fail('reed-solomon', `block ${bi} syndromes nonzero: ${s.join(',')}`);
    });

    // 位元串
    const data = blocks.flatMap((b) => b.d);
    const dbits = [];
    for (const c of data) for (let k = 7; k >= 0; k--) dbits.push((c >> k) & 1);
    let q = 0;
    const take = (n) => { if (q + n > dbits.length) fail('bitstream', 'ran off end'); let v = 0; for (let i = 0; i < n; i++) v = v * 2 + dbits[q++]; return v; };
    const mode = take(4);
    if (mode !== 0b0100) fail('bitstream', `mode ${mode.toString(2)} is not byte mode`);
    const count = take(version <= 9 ? 8 : 16);
    const bytes = [];
    for (let i = 0; i < count; i++) bytes.push(take(8));
    // 結尾 0000（若還有位置，最多 4 位）
    const term = Math.min(4, dbits.length - q);
    if (take(term) !== 0) fail('bitstream', 'terminator not zero');
    while (q % 8) if (take(1) !== 0) fail('bitstream', 'byte-align padding not zero');
    for (let i = 0; q < dbits.length; i++) {
      const pad = take(8);
      if (pad !== (i % 2 === 0 ? 0xec : 0x11)) fail('bitstream', `pad byte ${i} = ${pad.toString(16)}`);
    }
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes)); } catch (e) { fail('utf8', 'invalid UTF-8'); }
    return { text, version, ecc, mask, bytes, blocks: blocks.length, remainderNonZero };
  }

  // 資料模組的位置（照蛇行順序回傳 [x, y]），給破壞測試、換遮罩用
  function dataModulePositions(m) {
    const size = m.length;
    const version = (size - 17) / 4;
    const fn = Array.from({ length: size }, () => new Array(size).fill(false));
    const mark = (x, y) => { if (x >= 0 && y >= 0 && x < size && y < size) fn[y][x] = true; };
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy);
    for (let i = 0; i < size; i++) { mark(i, 6); mark(6, i); }
    const al = ALIGN_POS[version];
    for (const ay of al) for (const ax of al) {
      if ((ax === 6 && ay === 6) || (ax === 6 && ay === size - 7) || (ax === size - 7 && ay === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(ax + dx, ay + dy);
    }
    for (let i = 0; i < 9; i++) { mark(8, i); mark(i, 8); }
    for (let i = 0; i < 8; i++) { mark(size - 1 - i, 8); mark(8, size - 1 - i); }
    if (version >= 7) for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), b = Math.floor(i / 3); mark(a, b); mark(b, a); }
    const out = [];
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right + 1) & 2) === 0;
      for (let v = 0; v < size; v++) { const y = upward ? size - 1 - v : v; for (let j = 0; j < 2; j++) { const x = right - j; if (!fn[y][x]) out.push([x, y]); } }
    }
    return out;
  }

  // 獨立的扣分（兩種常見解讀的規則 3）
  function penaltyScore(m, outsideLight) {
    const n = m.length; let s = 0;
    const lines = [];
    for (let y = 0; y < n; y++) lines.push(m[y].map(Boolean));
    for (let x = 0; x < n; x++) lines.push(m.map((r) => !!r[x]));
    for (const L of lines) {
      let run = 1;
      for (let i = 1; i <= n; i++) {
        if (i < n && L[i] === L[i - 1]) run++;
        else { if (run >= 5) s += 3 + (run - 5); run = 1; }
      }
      // 規則 3：1011101 前後有 4 個白
      const get = (i) => (i < 0 || i >= n ? (outsideLight ? false : null) : L[i]);
      const pat = [true, false, true, true, true, false, true];
      for (let i = -4; i < n + 4; i++) {
        const ok = (off, val) => get(i + off) === val;
        let core = true; for (let k = 0; k < 7; k++) if (!ok(k, pat[k])) { core = false; break; }
        if (!core) continue;
        let before = true, after = true;
        for (let k = 1; k <= 4; k++) { if (!ok(-k, false)) before = false; if (!ok(6 + k, false)) after = false; }
        if (before) s += 40;
        if (after) s += 40;
      }
    }
    for (let y = 0; y + 1 < n; y++) for (let x = 0; x + 1 < n; x++) { const c = !!m[y][x]; if (!!m[y][x + 1] === c && !!m[y + 1][x] === c && !!m[y + 1][x + 1] === c) s += 3; }
    let dark = 0; for (const r of m) for (const c of r) if (c) dark++;
    const total = n * n;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    s += Math.max(0, k) * 10;
    return s;
  }

  // 把已解碼的矩陣改成用遮罩 k（重寫資料區與格式資訊），用來比較 8 種遮罩的扣分
  function remask(m, fromMask, toMask, ecc) {
    const size = m.length; const out = m.map((r) => r.map(Boolean));
    for (const [x, y] of dataModulePositions(m)) out[y][x] = out[y][x] !== MASKS[fromMask](y, x) !== MASKS[toMask](y, x);
    const fw = formatWord(BITS_OF_ECC[ecc], toMask);
    const fA = [], fB = [];
    for (let i = 0; i <= 5; i++) fA[i] = [8, i];
    fA[6] = [8, 7]; fA[7] = [8, 8]; fA[8] = [7, 8];
    for (let i = 9; i < 15; i++) fA[i] = [14 - i, 8];
    for (let i = 0; i < 8; i++) fB[i] = [size - 1 - i, 8];
    for (let i = 8; i < 15; i++) fB[i] = [8, size - 15 + i];
    for (const P of [fA, fB]) P.forEach(([x, y], i) => { out[y][x] = !!((fw >> i) & 1); });
    return out;
  }

    return { decode, DecodeError, dataModulePositions, penaltyScore, remask, formatWord, versionWord, BLOCKS, TOTAL_CW, ALIGN_POS, syndromes };
})();

const INDEP_CAP = { // 規格表 7：位元組模式容量（版本 1–10）
  L: [17, 32, 53, 78, 106, 134, 154, 192, 230, 271],
  M: [14, 26, 42, 62, 84, 106, 122, 152, 180, 213],
  Q: [11, 20, 32, 46, 60, 74, 86, 108, 130, 151],
  H: [7, 14, 24, 34, 44, 58, 64, 84, 98, 119],
};
const indepRoundTrip = (text, opt = {}) => {
  const qr = QR.encode(text, opt);
  const d = INDEP.decode(qr.modules);
  const tag = `${JSON.stringify(text.slice(0, 24))}（${Buffer.byteLength(text)} 位元組）${JSON.stringify(opt)}`;
  assert.equal(d.text, text, tag);
  assert.equal(d.version, qr.version, tag);
  assert.equal(d.ecc, qr.ecc, tag);
  assert.equal(d.mask, qr.mask, tag);
  if (opt.ecc) assert.equal(d.ecc, opt.ecc, tag);
  if (opt.mask !== undefined) assert.equal(d.mask, opt.mask, tag);
  return { qr, d };
};
// 固定種子的亂數，每次跑都一樣
const indepRand = (seed) => () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);

test('獨立解碼器：自己的常數對得上規格的例子', () => {
  assert.equal(INDEP.formatWord(0, 0), 0x5412);           // M、遮罩 0
  assert.equal(INDEP.formatWord(1, 0), 0x77c4);           // L、遮罩 0 = 111011111000100
  assert.equal(INDEP.versionWord(7), 0x07c94);
  assert.equal(INDEP.versionWord(10), 0x0a4d3);
  for (let v = 1; v <= 10; v++) for (const e of ECCS) {
    const sum = INDEP.BLOCKS[v][e].reduce((s, [n, tot]) => s + n * tot, 0);
    assert.equal(sum, INDEP.TOTAL_CW[v], `v${v}${e} 的分塊加起來要等於總碼字數`);
  }
});

test('獨立解碼器：/meet 兩個網址、四種容錯都掃得回來', () => {
  const { qr } = indepRoundTrip(MEET);
  assert.deepEqual([qr.version, qr.ecc, qr.size], [3, 'M', 29]);
  for (const u of [MEET, 'http://localhost:5183/meet']) for (const ecc of ECCS) indepRoundTrip(u, { ecc });
});

test('獨立解碼器：空字串、一個字、中文 / emoji', () => {
  for (const s of ['', 'a', '0', ' ', '茶', '🍵', '茶歌：大家一起來唱', '台語 Tâi-gí 茶 🍵 song', '一'.repeat(39)]) {
    for (const ecc of ECCS) if (Buffer.byteLength(s) <= INDEP_CAP[ecc][9]) indepRoundTrip(s, { ecc });
  }
});

test('獨立解碼器：版本 1–10 × L/M/Q/H 的容量邊界（含 8 種強制遮罩），超過版本 10 會丟錯', () => {
  for (const ecc of ECCS) for (let v = 1; v <= 10; v++) {
    const cap = INDEP_CAP[ecc][v - 1];
    for (const len of [cap - 1, cap]) {
      const want = v > 1 && len <= INDEP_CAP[ecc][v - 2] ? v - 1 : v;
      const { qr } = indepRoundTrip('x'.repeat(len), { ecc });
      assert.equal(qr.version, want, `${len} 位元組 ${ecc} 應該是版本 ${want}`);
      for (let mask = 0; mask < 8; mask++) indepRoundTrip('x'.repeat(len), { ecc, mask });
    }
    if (v < 10) assert.equal(indepRoundTrip('x'.repeat(cap + 1), { ecc }).qr.version, v + 1);
    else assert.throws(() => QR.encode('x'.repeat(cap + 1), { ecc }), /版本 10/);
    indepRoundTrip('茶'.repeat(Math.floor(cap / 3)), { ecc }); // 三位元組的中文剛好塞滿
  }
});

test('獨立解碼器：200 個隨機 ASCII 字串、100 個隨機 Unicode 字串', () => {
  const rnd = indepRand(12345);
  for (let i = 0; i < 200; i++) {
    const ecc = ECCS[Math.floor(rnd() * 4)];
    const len = Math.floor(rnd() * (INDEP_CAP[ecc][9] + 1));
    let s = '';
    for (let k = 0; k < len; k++) s += String.fromCharCode(32 + Math.floor(rnd() * 95));
    indepRoundTrip(s, { ecc });
  }
  for (let i = 0; i < 100; i++) {
    const ecc = ECCS[Math.floor(rnd() * 4)];
    let s = '';
    for (let k = Math.floor(rnd() * 30); k > 0; k--) {
      const cp = Math.floor(rnd() * 0x110000);
      if (cp < 0xd800 || cp >= 0xe000) s += String.fromCodePoint(cp);
    }
    if (Buffer.byteLength(s) <= INDEP_CAP[ecc][9]) indepRoundTrip(s, { ecc });
  }
});

test('獨立解碼器：RS 檢查不是擺好看的——每個碼字翻一個位元都會被抓到', () => {
  for (const [s, ecc] of [[MEET, 'M'], ['x'.repeat(150), 'Q'], ['茶'.repeat(30), 'H'], ['a', 'L']]) {
    const qr = QR.encode(s, { ecc });
    const pos = INDEP.dataModulePositions(qr.modules);
    const total = INDEP.TOTAL_CW[qr.version];
    const flip = (cells) => { const m = qr.modules.map((r) => r.slice()); for (const [x, y] of cells) m[y][x] = !m[y][x]; return m; };
    for (let cw = 0; cw < total; cw++) {
      assert.throws(() => INDEP.decode(flip([pos[cw * 8 + (cw % 8)]])), /\[reed-solomon\]/, `v${qr.version}${ecc} 第 ${cw} 個碼字`);
    }
    assert.throws(() => INDEP.decode(flip(pos.slice(24, 32))), /\[reed-solomon\]/); // 整個碼字換掉
    if (pos.length > total * 8) assert.throws(() => INDEP.decode(flip([pos[total * 8]])), /\[remainder\]/);
    assert.throws(() => INDEP.decode(flip([[0, 8]])), /\[format\]/);
  }
});

test('獨立解碼器：自動挑的遮罩，用另外寫的扣分算也是最低', () => {
  for (const s of [MEET, 'http://localhost:5183/meet', 'hello', 'x'.repeat(100), '茶歌']) for (const ecc of ECCS) {
    const qr = QR.encode(s, { ecc });
    const scores = [];
    for (let k = 0; k < 8; k++) {
      const mm = INDEP.remask(qr.modules, qr.mask, k, qr.ecc);
      assert.deepEqual(mm, QR.encode(s, { ecc, mask: k }).modules, `換成遮罩 ${k} 要跟直接指定一樣`);
      scores.push(INDEP.penaltyScore(mm, true)); // 規則 3：符號外面當成白的
    }
    assert.equal(qr.mask, scores.indexOf(Math.min(...scores)), `${s} ${ecc} 的扣分 ${scores}`);
  }
});

test('獨立解碼器：把 toSvgPath 的 path 自己柵格化，白邊全白、裡面掃得回來', () => {
  const raster = (d, size) => {
    const polys = []; let cx = 0, cy = 0, sx = 0, sy = 0, cur = null;
    for (const [, c, args] of d.matchAll(/([MmHhVvLlZz])([^MmHhVvLlZz]*)/g)) {
      const n = args.trim().split(/[\s,]+/).filter(Boolean).map(Number);
      if (c === 'M' || c === 'm') { cx = c === 'M' ? n[0] : cx + n[0]; cy = c === 'M' ? n[1] : cy + n[1]; sx = cx; sy = cy; polys.push((cur = [[cx, cy]])); }
      else if (c === 'h' || c === 'H') { cx = c === 'h' ? cx + n[0] : n[0]; cur.push([cx, cy]); }
      else if (c === 'v' || c === 'V') { cy = c === 'v' ? cy + n[0] : n[0]; cur.push([cx, cy]); }
      else if (c === 'l' || c === 'L') { cx = c === 'l' ? cx + n[0] : n[0]; cy = c === 'l' ? cy + n[1] : n[1]; cur.push([cx, cy]); }
      else { cx = sx; cy = sy; }
    }
    return Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => {
      const px = x + 0.5, py = y + 0.5; let w = 0; // 非零環繞，取每格中心
      for (const P of polys) for (let i = 0; i < P.length; i++) {
        const [x1, y1] = P[i], [x2, y2] = P[(i + 1) % P.length];
        const side = (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1);
        if (y1 <= py && y2 > py && side > 0) w++;
        else if (y1 > py && y2 <= py && side < 0) w--;
      }
      return w !== 0;
    }));
  };
  for (const [s, quiet] of [[MEET, 4], ['http://localhost:5183/meet', 2], ['x'.repeat(200), 4]]) {
    const qr = QR.encode(s);
    const p = QR.toSvgPath(qr, { quiet });
    assert.equal(p.size, qr.size + 2 * quiet);
    const g = raster(p.d, p.size);
    g.forEach((row, y) => row.forEach((dark, x) => {
      const inside = x >= quiet && y >= quiet && x < quiet + qr.size && y < quiet + qr.size;
      if (!inside) assert.equal(dark, false, `白邊 (${x},${y})`);
    }));
    const crop = qr.modules.map((r, y) => r.map((_, x) => g[y + quiet][x + quiet]));
    assert.equal(INDEP.decode(crop).text, s);
  }
});
