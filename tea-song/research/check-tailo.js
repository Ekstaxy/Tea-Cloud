/*
 * 台羅抽查工具（研究用，會連網；網頁程式碼 js/ 不得引用本檔）
 * 以萌典（moedict.tw）的臺語 API 查教育部臺灣台語常用詞辭典的讀音。
 *
 * 執行（在專案根目錄）：
 *   node research/check-tailo.js --chars          逐一比對 js/songs.js 裡每個相異漢字與預設詞的讀音
 *   node research/check-tailo.js 挽茶 阿娘 客兄    查指定詞條
 *
 * 比對規則：歌詞標的是本調；萌典 trs 可能列多個讀音（以「/」分隔）或多個 heteronyms，
 * 只要歌詞讀音在其中任一個就算「符合」。不在的列為「待審」，查無詞條列為「無詞條」。
 */
'use strict';

const path = require('node:path');
const tailo = require(path.join(__dirname, '..', 'js', 'tailo.js'));
const db = require(path.join(__dirname, '..', 'js', 'songs.js'));

const API = 'https://www.moedict.tw/%27'; // 「'」前綴 = 臺語辭典

async function lookup(word) {
  const url = API + encodeURIComponent(word) + '.json';
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'tea-song research script' } });
    if (res.status === 404) return { word: word, readings: null };
    if (!res.ok) return { word: word, readings: null, error: 'HTTP ' + res.status };
    const data = await res.json();
    const readings = [];
    for (const h of data.heteronyms || []) {
      if (typeof h.trs !== 'string') continue;
      for (const r of h.trs.split('/')) {
        const t = r.trim();
        if (t && !readings.includes(t)) readings.push(t);
      }
    }
    return { word: word, readings: readings };
  } catch (e) {
    return { word: word, readings: null, error: String(e && e.message) };
  }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function norm(t) {
  return tailo.normalize(t);
}

/** 逐字比對：收集歌詞與預設詞裡每個相異「漢字 → 採用讀音集合」 */
function collectChars() {
  const map = new Map();
  function add(han, t, where) {
    if (!map.has(han)) map.set(han, { readings: new Set(), where: [] });
    const e = map.get(han);
    e.readings.add(norm(t));
    e.where.push(where);
  }
  for (const s of db.songs) {
    s.lines.forEach((ln, li) => ln.forEach((c, ci) => add(c.han, c.tailo, s.id + 'L' + li + '[' + ci + ']')));
  }
  for (const w of db.presets) w.chars.forEach((c, ci) => add(c.han, c.tailo, w.id + '[' + ci + ']'));
  return map;
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--chars') {
    const map = collectChars();
    const hans = Array.from(map.keys());
    console.log('相異漢字 ' + hans.length + ' 個，查詢中…');
    const results = await mapLimit(hans, 4, lookup);
    const groups = { 符合: [], 待審: [], 無詞條: [] };
    results.forEach((r, i) => {
      const e = map.get(r.word);
      const used = Array.from(e.readings);
      if (!r.readings) {
        groups.無詞條.push(r.word + ' ' + used.join('/') + (r.error ? ' (' + r.error + ')' : '') + '  @' + e.where.slice(0, 3).join(','));
        return;
      }
      const dict = r.readings.map(norm);
      const missing = used.filter((u) => !dict.includes(u));
      if (missing.length) {
        groups.待審.push(r.word + ' 採用 ' + used.join('/') + ' ｜ 萌典 ' + r.readings.join('/') + '  @' + e.where.slice(0, 3).join(','));
      } else {
        groups.符合.push(r.word + ' ' + used.join('/'));
      }
    });
    console.log('\n[符合] ' + groups.符合.length + ' 字：\n' + groups.符合.join('、'));
    console.log('\n[待審] ' + groups.待審.length + ' 字：\n' + groups.待審.join('\n'));
    console.log('\n[無詞條] ' + groups.無詞條.length + ' 字：\n' + groups.無詞條.join('\n'));
    return;
  }
  const words = args.length ? args : [];
  if (!words.length) {
    console.log('用法：node research/check-tailo.js --chars ｜ node research/check-tailo.js 詞 詞 …');
    return;
  }
  const results = await mapLimit(words, 4, lookup);
  for (const r of results) {
    console.log(r.word + '\t' + (r.readings ? (r.readings.length ? r.readings.join(' / ') : '(無 trs)') : '查無詞條' + (r.error ? ' ' + r.error : '')));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
