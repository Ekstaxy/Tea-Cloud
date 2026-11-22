/*
 * 實驗室的常用韻腳字典（lab-rhyme-dict.json，tools/build-lab-rhyme-dict.js 產生）→ 依這次的押韻設定併成韻腳鍵的表。
 * 用在：實驗室系統指示的附錄二（軟規則，只是建議）、修正訊息裡的建議字。只給本機實驗室用。
 */
'use strict';

const lab = require('./lab-rules.js');

let cached = null;
/** 讀字典；檔案不存在（還沒跑 build）時回傳空的 */
function load() {
  if (cached) return cached;
  try {
    cached = require('./lab-rhyme-dict.json');
  } catch (err) {
    cached = { meta: { missing: true }, entries: [] };
  }
  return cached;
}

function entryOf(e) {
  return { han: e[0], tailo: e[1], final: e[2], tone: e[3], song: e[4], dicts: e[5] };
}
const byUse = (a, b) => b.song - a.song || b.dicts - a.dicts;

const tables = new WeakMap();
/**
 * 字典 → [{ key（韻腳鍵）, label, finals, song（傳統歌句尾總次數）, high: { chars, words }, low: { chars, words } }]
 * 依傳統歌句尾總次數排（常押的韻在前）。limits：{ chars, words }（每一欄最多幾個，預設不限）
 */
function table(dict, rules, limits) {
  const d = dict || load();
  const r = lab.cleanRules(rules);
  const lim = limits || {};
  const memoKey = `${r.medial}|${r.nasal}|${r.checkedH}|${lim.chars || ''}|${lim.words || ''}`;
  if (!tables.has(d)) tables.set(d, new Map());
  const memo = tables.get(d);
  if (memo.has(memoKey)) return memo.get(memoKey);

  const rows = new Map();
  for (const raw of d.entries || []) {
    const e = entryOf(raw);
    const key = lab.keyOfFinal(e.final, r);
    const group = lab.toneGroup(e.tone);
    if (!key || !group) continue;
    if (!rows.has(key)) rows.set(key, { key, finals: new Set(), song: 0, high: { chars: [], words: [] }, low: { chars: [], words: [] } });
    const row = rows.get(key);
    row.finals.add(e.final);
    row.song += e.song;
    row[group][Array.from(e.han).length === 1 ? 'chars' : 'words'].push(e);
  }
  // 同一欄同一個字（不同讀音）只留最常用的一個，免得一個字佔兩格（按怎 àn-tsuánn／án-tsuánn）
  const uniq = (list) => { const seen = new Set(); return list.filter((e) => !seen.has(e.han) && seen.add(e.han)); };
  const cut = (list, n) => { const u = uniq(list.sort(byUse)); return n ? u.slice(0, n) : u; };
  const out = [...rows.values()].map((row) => {
    const finals = [...row.finals].sort((a, b) => (a === row.key ? -1 : b === row.key ? 1 : a < b ? -1 : 1));
    return {
      key: row.key, finals, label: lab.keyLabel(row.key, finals), song: row.song,
      high: { chars: cut(row.high.chars, lim.chars), words: cut(row.high.words, lim.words) },
      low: { chars: cut(row.low.chars, lim.chars), words: cut(row.low.words, lim.words) },
    };
  }).sort((a, b) => b.song - a.song || (a.key < b.key ? -1 : 1));
  memo.set(memoKey, out);
  return out;
}

const text = (e) => `${e.han} ${e.tailo}`;

/** 系統指示的附錄二：每個韻腳鍵一行「ia 韻（含 iah）｜起懸調：…｜仄聲：…」 */
function promptTable(dict, rules, limits) {
  const lim = Object.assign({ chars: 10, words: 4 }, limits || {});
  const col = (c) => {
    const parts = [...c.chars.map(text), ...c.words.map(text)];
    return parts.length ? parts.join('、') : '（沒有）';
  };
  return table(dict, rules, lim).map((row) => `${row.label} 韻｜起懸調：${col(row.high)}｜仄聲：${col(row.low)}`).join('\n');
}

/**
 * 修正訊息的建議字：韻腳鍵 key、聲調規則 rule（'high'｜'low'｜null：兩欄都給）→「（可以用：茶 tê、家 ke…）」；沒有就回傳 ''
 */
function hint(dict, rules, key, rule, count) {
  const row = table(dict, rules).find((x) => x.key === key);
  if (!row) return '';
  const n = count || 8;
  const pick = (c) => [...c.chars.slice(0, n), ...c.words.slice(0, 2)];
  const list = rule === 'high' ? pick(row.high) : rule === 'low' ? pick(row.low) : [...pick(row.high), ...pick(row.low)];
  return list.length ? `（${row.label} 韻的常用字：${list.map(text).join('、')}）` : '';
}

/** 韻腳鍵的標示（和附錄二同一行的寫法，例如「ua（含 uah、uann）」）；字典裡沒有就用鍵本身 */
function labelOf(dict, rules, key) {
  const row = table(dict, rules).find((x) => x.key === key);
  return row ? row.label : key;
}

module.exports = { load, table, promptTable, hint, labelOf };
