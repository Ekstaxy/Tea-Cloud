/*
 * 評分系統共用的小工具：可重現的亂數、洗牌、並行池、時間戳。
 */
'use strict';

/** 32 位元 FNV-1a，再加 murmur3 的 fmix32 收尾（FNV 的低位元很弱，取餘數會偏） */
function hash32(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** 以字串為種子的亂數（mulberry32），回傳 0 ≤ x < 1 */
function rng(seed) {
  let a = hash32(seed);
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 洗牌（不改原陣列）；同樣的種子得同樣的順序 */
function shuffled(arr, seed) {
  const out = arr.slice();
  const r = rng(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 最多 limit 個同時跑；worker 丟錯會讓整個 pool 丟錯 */
async function pool(items, limit, worker) {
  let next = 0;
  const n = Math.max(1, Math.min(limit || 1, items.length || 1));
  async function lane() {
    while (next < items.length) {
      const i = next++;
      await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: n }, lane));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/** 本地時間 → 20261108-093012（當資料夾名稱） */
function stamp(d) {
  const t = d || new Date();
  return `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}`;
}

/** 訊息內容（字串或內容區塊陣列）的文字長度，估 token 用 */
function textLength(content) {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((n, b) => n + (b && typeof b.text === 'string' ? b.text.length : 0) +
    (b && typeof b.thinking === 'string' ? b.thinking.length : 0), 0);
}

module.exports = { hash32, rng, shuffled, pool, sleep, stamp, textLength };
