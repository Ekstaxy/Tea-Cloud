/*
 * 測試用的 QR 解碼器（只給 test/stage-qr.test.js 用）：跟 js/stage-qr.js 分開寫、不共用任何程式，
 * 表格照 ISO/IEC 18004 另外抄一份，用來確認編碼器畫出來的東西真的掃得回原來的字。
 *
 *   decode(modules) → { text, bytes, version, ecc, mask, format: [左上, 另一份], blocks }
 *     讀兩份格式資訊（對照規格表的 32 個合法值，要一模一樣）、版本 7 起讀兩份版本資訊、
 *     去遮罩、蛇行讀出整串字、照表拆回每一塊，每塊用 syndrome（在 α⁰…α^(n−1) 代值都要是 0）確認 Reed–Solomon 對、
 *     再讀位元組模式的字數與內容、結尾 0000 和補齊的 0xEC / 0x11。有一點不對就丟 Error。
 */
'use strict';

// 規格表的格式資訊（已 XOR 0x5412），字串最左邊是第 14 位元
const FORMAT_TABLE = {
  L: ['111011111000100', '111001011110011', '111110110101010', '111100010011101', '110011000101111', '110001100011000', '110110001000001', '110100101110110'],
  M: ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'],
  Q: ['011010101011111', '011000001101000', '011111100110001', '011101000000110', '010010010110100', '010000110000011', '010111011011010', '010101111101101'],
  H: ['001011010001001', '001001110111110', '001110011100111', '001100111010000', '000011101100010', '000001001010101', '000110100001100', '000100000111011'],
};
// 版本資訊（版本 7–10）
const VERSION_TABLE = { 7: 0x07c94, 8: 0x085bc, 9: 0x09a99, 10: 0x0a4d3 };
// 校正圖中心
const ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
// 每塊糾錯字數、第一組塊數、每塊資料字、第二組塊數、每塊資料字
const BLOCKS = {
  1: { L: [7, 1, 19], M: [10, 1, 16], Q: [13, 1, 13], H: [17, 1, 9] },
  2: { L: [10, 1, 34], M: [16, 1, 28], Q: [22, 1, 22], H: [28, 1, 16] },
  3: { L: [15, 1, 55], M: [26, 1, 44], Q: [18, 2, 17], H: [22, 2, 13] },
  4: { L: [20, 1, 80], M: [18, 2, 32], Q: [26, 2, 24], H: [16, 4, 9] },
  5: { L: [26, 1, 108], M: [24, 2, 43], Q: [18, 2, 15, 2, 16], H: [22, 2, 11, 2, 12] },
  6: { L: [18, 2, 68], M: [16, 4, 27], Q: [24, 4, 19], H: [28, 4, 15] },
  7: { L: [20, 2, 78], M: [18, 4, 31], Q: [18, 2, 14, 4, 15], H: [26, 4, 13, 1, 14] },
  8: { L: [24, 2, 97], M: [22, 2, 38, 2, 39], Q: [22, 4, 18, 2, 19], H: [26, 4, 14, 2, 15] },
  9: { L: [30, 2, 116], M: [22, 3, 36, 2, 37], Q: [20, 4, 16, 4, 17], H: [24, 4, 12, 4, 13] },
  10: { L: [18, 2, 68, 2, 69], M: [26, 4, 43, 1, 44], Q: [24, 6, 19, 2, 20], H: [28, 6, 15, 2, 16] },
};
// 遮罩條件（i = 列、j = 欄，規格的寫法）
const MASK = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (i, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0,
];

// GF(256)，0x11D
const EXP = [];
const LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = (x * 2) ^ (x >= 128 ? 0x11d : 0); }
const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[(LOG[a] + LOG[b]) % 255]);

/** 格式資訊兩份的座標（第 14 位元先） */
function formatCoords(n) {
  const a = [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]];
  const b = [];
  for (let y = n - 1; y >= n - 7; y--) b.push([8, y]);
  for (let x = n - 8; x <= n - 1; x++) b.push([x, 8]);
  return [a, b];
}

/** 哪些格子不是資料（固定圖形、格式、版本資訊） */
function reserved(v) {
  const n = 17 + 4 * v;
  const r = Array.from({ length: n }, () => new Array(n).fill(false));
  const box = (x0, y0, w, h) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (x >= 0 && y >= 0 && x < n && y < n) r[y][x] = true; };
  box(0, 0, 9, 9); box(n - 8, 0, 8, 9); box(0, n - 8, 9, 8); // 定位圖＋白邊＋格式資訊
  box(6, 0, 1, n); box(0, 6, n, 1);                          // 時序線
  const p = ALIGN[v];
  for (const cy of p) for (const cx of p) {
    if ((cx < 9 && cy < 9) || (cx > n - 9 && cy < 9) || (cx < 9 && cy > n - 9)) continue;
    box(cx - 2, cy - 2, 5, 5);
  }
  if (v >= 7) { box(n - 11, 0, 3, 6); box(0, n - 11, 6, 3); }
  return r;
}

function decode(modules) {
  const n = modules.length;
  if ((n - 17) % 4 || n < 21 || modules.some((row) => row.length !== n)) throw new Error(`尺寸不對：${n}`);
  const v = (n - 17) / 4;
  if (!BLOCKS[v]) throw new Error(`這個解碼器只看版本 1–10，拿到 ${v}`);
  const at = (x, y) => modules[y][x] === true;

  // 格式資訊
  const fmt = formatCoords(n).map((cs) => cs.map(([x, y]) => (at(x, y) ? '1' : '0')).join(''));
  if (fmt[0] !== fmt[1]) throw new Error(`兩份格式資訊不一樣：${fmt[0]} / ${fmt[1]}`);
  let ecc = null, mask = -1;
  for (const k of Object.keys(FORMAT_TABLE)) { const m = FORMAT_TABLE[k].indexOf(fmt[0]); if (m >= 0) { ecc = k; mask = m; } }
  if (!ecc) throw new Error(`格式資訊不是合法值：${fmt[0]}`);
  if (!at(8, n - 8)) throw new Error('深色模組不是深色');

  // 版本資訊：右上那塊 (n−11+i%3, ⌊i/3⌋) 與左下對稱
  if (v >= 7) {
    let tr = 0, bl = 0;
    for (let i = 17; i >= 0; i--) {
      const a = n - 11 + (i % 3), b = Math.floor(i / 3);
      tr = tr * 2 + (at(a, b) ? 1 : 0);
      bl = bl * 2 + (at(b, a) ? 1 : 0);
    }
    if (tr !== VERSION_TABLE[v] || bl !== VERSION_TABLE[v]) throw new Error(`版本資訊不對：${tr.toString(16)} / ${bl.toString(16)}`);
  }

  // 蛇行讀出位元（去遮罩）
  const res = reserved(v);
  const bits = [];
  let up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let k = 0; k < n; k++) {
      const y = up ? n - 1 - k : k;
      for (const x of [col, col - 1]) {
        if (res[y][x]) continue;
        bits.push((at(x, y) !== MASK[mask](y, x)) ? 1 : 0);
      }
    }
    up = !up;
  }
  const [ecPer, g1, d1, g2 = 0, d2 = 0] = BLOCKS[v][ecc];
  const totalCw = g1 * (d1 + ecPer) + g2 * (d2 + ecPer);
  if (Math.floor(bits.length / 8) !== totalCw) throw new Error(`資料模組 ${bits.length} 個，跟表上 ${totalCw} 個字對不起來`);
  const rem = bits.slice(totalCw * 8);
  if (rem.some((b) => b)) throw new Error('剩下的位元要是 0');
  const cw = [];
  for (let i = 0; i < totalCw; i++) { let b = 0; for (let j = 0; j < 8; j++) b = b * 2 + bits[i * 8 + j]; cw.push(b); }

  // 拆塊
  const lens = [...new Array(g1).fill(d1), ...new Array(g2).fill(d2)];
  const blocks = lens.map((len) => ({ d: new Array(len), e: new Array(ecPer) }));
  let p = 0;
  for (let i = 0; i < Math.max(...lens); i++) for (const b of blocks) if (i < b.d.length) b.d[i] = cw[p++];
  for (let i = 0; i < ecPer; i++) for (const b of blocks) b.e[i] = cw[p++];
  blocks.forEach((b, bi) => {
    const all = b.d.concat(b.e);
    for (let i = 0; i < ecPer; i++) {
      let s = 0;
      for (const c of all) s = mul(s, EXP[i]) ^ c; // Horner：在 αⁱ 代值
      if (s !== 0) throw new Error(`第 ${bi} 塊的 Reed–Solomon 不對（S${i} = ${s}）`);
    }
  });
  const data = blocks.flatMap((b) => b.d);

  // 位元組模式
  const db = [];
  for (const byte of data) for (let j = 7; j >= 0; j--) db.push((byte >> j) & 1);
  let q = 0;
  const read = (len) => { let x = 0; for (let i = 0; i < len; i++) x = x * 2 + db[q++]; return x; };
  const mode = read(4);
  if (mode !== 4) throw new Error(`模式不是位元組（0100），是 ${mode.toString(2)}`);
  const count = read(v <= 9 ? 8 : 16);
  if (q + count * 8 > db.length) throw new Error(`字數 ${count} 超過資料區`);
  const bytes = [];
  for (let i = 0; i < count; i++) bytes.push(read(8));
  const term = Math.min(4, db.length - q);
  if (read(term) !== 0) throw new Error('結尾不是 0000');
  while (q % 8) if (db[q++]) throw new Error('補到整位元組的位元要是 0');
  for (let k = 0; q < db.length; k++) {
    const pad = read(8);
    if (pad !== (k % 2 ? 0x11 : 0xec)) throw new Error(`補齊字不對：${pad.toString(16)}`);
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
  return { text, bytes, version: v, ecc, mask, format: fmt, blocks: lens.length };
}

module.exports = { decode, FORMAT_TABLE, VERSION_TABLE, ALIGN, BLOCKS };
