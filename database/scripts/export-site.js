#!/usr/bin/env node
/*
 * 把 database/songs.json 與 tea-song/js/dict.js 整理成相褒歌精靈用的 tea-song/lib/spirit/data.json：
 *   songs     可以當參考範本的歌（tags.reference_ok）；有襯字的句子另附 core／tailo_core（去掉襯字的七字與台羅）
 *   lines     資料庫每一句歌詞（去掉襯字），檢查精靈有沒有照抄用
 *   rhymes    韻腳 → 該韻常見字與讀音（讀音只在某個詞裡才這樣讀時，第三個元素是那個詞）
 *   readings  字 → 讀音
 *   lexicon   dict.js 的 [華語, 台語, 台羅]
 * assemble.js 結束時會自動呼叫；也可以單獨跑：node database/scripts/export-site.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const DB = path.join(__dirname, '..');
const SITE = path.join(DB, '..', 'tea-song');
const OUT = path.join(SITE, 'lib', 'spirit', 'data.json');
const dict = require(path.join(SITE, 'js', 'dict.js'));
const tailo = require(path.join(SITE, 'js', 'tailo.js'));
const { syllableInfo, splitSyllables, DIALECT_FINALS } = require(path.join(SITE, 'lib', 'spirit', 'tailo-ext.js'));
const { hanChars } = require('./assemble.js');
// 不放進韻腳表的字（粗話、借音字、地名…）：精靈的聲韻調索引也用同一份
const { RHYME_SKIP } = require(path.join(SITE, 'lib', 'spirit', 'rhyme-index.js'));

const RHYME_LIMIT = 16;
const HAN_RE = /^\p{Script=Han}$/u;

function lyricLines(songs) {
  return songs.flatMap((s) => s.stanzas.flat()).filter((l) => l.han && !l.placeholder);
}

/** 歌詞逐字配讀音；漢字數與音節數不同的句子對不上，回傳 null */
function alignLine(l) {
  const chars = hanChars(l.han);
  const syls = splitSyllables(l.tailo);
  return chars.length && chars.length === syls.length ? { chars, syls } : null;
}

/** 計數器：key → Map(value → 次數)，保留第一次出現的順序當同次數時的次序 */
function tally() {
  const m = new Map();
  return {
    add(key, value, n = 1) {
      if (!m.has(key)) m.set(key, new Map());
      const inner = m.get(key);
      inner.set(value, (inner.get(value) || 0) + n);
    },
    map: m,
  };
}

function byCount(inner) {
  return [...inner.entries()].sort((a, b) => b[1] - a[1]);
}

/**
 * 有襯字的句子 → { core, tailo_core }：去掉襯字的漢字，與對應的台羅音節。
 * 由左到右把 han_core 的字對進 han，留下對上的位置的音節；沒有襯字或對不上回傳 null。
 */
function coreLine(l) {
  const a = alignLine(l);
  const core = hanChars(l.han_core);
  if (!a || !core.length || core.length === a.chars.length) return null;
  const syls = [];
  let j = 0;
  for (let i = 0; i < a.chars.length && j < core.length; i++) {
    if (a.chars[i] === core[j]) { syls.push(a.syls[i]); j++; }
  }
  return j === core.length ? { core: core.join(''), tailo_core: syls.join(' ') } : null;
}

function siteLine(l) {
  const out = { han: l.han, tailo: l.tailo, rhyme: l.rhyme || null };
  const c = coreLine(l);
  return c ? Object.assign(out, c) : out;
}

function siteSong(s) {
  const t = s.tags || {};
  return {
    id: s.id,
    title: s.title,
    region: s.region,
    place: s.place || null,
    singer: { gender: s.singer ? s.singer.gender : null, age: s.singer ? s.singer.age : null },
    tags: {
      voice: t.voice, persona_age: t.persona_age, job: t.job,
      types: t.types || [], moods: t.moods || [], imagery: t.imagery || [],
      summary: t.summary || '', reference_ok: true,
    },
    stanzas: s.stanzas
      .map((st) => st.filter((l) => l.han && !l.placeholder).map(siteLine))
      .filter((st) => st.length),
    translation: s.translation_own || '',
    analysis: s.analysis_own || '',
    source: { book: s.book, pages: s.pages || [] },
  };
}

/** dict.chars 裡這個字的主要讀音（正規化）；沒有回傳 null */
function mainReading(d, char) {
  const own = Object.prototype.hasOwnProperty.call(d.chars || {}, char) ? d.chars[char] : null;
  const info = own ? syllableInfo(own) : null;
  return info ? info.syllable : null;
}

/**
 * 韻腳 → [[字, 讀音], …]；讀音和字典的主要讀音不同時（年 liân、笑 siàu），
 * 多放第三個元素：那個讀音出現的兩字詞（少年、見笑），讓模型知道只有在那個詞裡才這樣讀。
 */
function buildRhymes(allSongs, d) {
  // rhyme → char → reading → 次數
  const counts = new Map();
  // 「字 讀音」→ 句尾的兩字詞 → 次數
  const words = tally();
  function add(char, syllable, word) {
    if (RHYME_SKIP.has(char)) return;
    const info = syllableInfo(syllable);
    if (!info || !info.rhyme || !HAN_RE.test(char)) return;
    if (!counts.has(info.rhyme)) counts.set(info.rhyme, tally());
    counts.get(info.rhyme).add(char, info.syllable);
    if (word) words.add(char + ' ' + info.syllable, word);
  }
  for (const l of lyricLines(allSongs)) {
    const a = alignLine(l);
    const core = hanChars(l.han_core);
    if (!a || !core.length) continue;
    // 押韻看最後一個非襯字的字（與 assemble.js 的 buildLine 相同）
    const last = core[core.length - 1];
    const prev = core.length > 1 ? core[core.length - 2] : null;
    // 疊字的句尾（直溜溜、吱吱）不是押韻用的字
    if (prev === last) continue;
    let idx = a.chars.length - 1;
    while (idx >= 0 && a.chars[idx] !== last) idx--;
    if (idx >= 0) add(last, a.syls[idx], prev && HAN_RE.test(prev) ? prev + last : null);
  }
  for (const e of Object.values(d.entries)) {
    if (Array.from(e.tw).length === 1 && splitSyllables(e.tailo).length === 1) add(e.tw, e.tailo);
  }
  const out = {};
  for (const rhyme of [...counts.keys()].sort()) {
    const chars = [...counts.get(rhyme).map.entries()].map(([char, readings]) => {
      const sorted = byCount(readings);
      return { char, reading: sorted[0][0], n: sorted.reduce((k, r) => k + r[1], 0) };
    });
    chars.sort((a, b) => b.n - a.n);
    out[rhyme] = chars.slice(0, RHYME_LIMIT).map((c) => {
      const main = mainReading(d, c.char);
      const from = words.map.get(c.char + ' ' + c.reading);
      // 泉腔的 ir／er／ere 讀法是腔調不同，不是只在某個詞裡才這樣讀，不附詞
      if (!main || main === c.reading || !from || DIALECT_FINALS.has(rhyme)) return [c.char, c.reading];
      return [c.char, c.reading, byCount(from)[0][0]];
    });
  }
  return out;
}

function buildReadings(allSongs, d) {
  const t = tally();
  function add(char, syllable) {
    const info = syllableInfo(syllable);
    if (info && HAN_RE.test(char)) t.add(char, info.syllable);
  }
  for (const l of lyricLines(allSongs)) {
    const a = alignLine(l);
    if (a) a.chars.forEach((c, i) => add(c, a.syls[i]));
  }
  for (const [char, syl] of Object.entries(d.chars)) add(char, syl);
  for (const e of Object.values(d.entries)) {
    for (const c of tailo.charsOf(e.tw, e.tailo) || []) add(c.han, c.tailo);
  }
  const out = {};
  for (const char of [...t.map.keys()].sort()) out[char] = byCount(t.map.get(char)).map((r) => r[0]);
  return out;
}

/** songs.json 的內容 → data.json 的內容 */
function buildSiteData(doc, d = dict) {
  const all = doc.songs || [];
  const lines = [...new Set(lyricLines(all).map((l) => l.han_core).filter(Boolean))];
  return {
    generated: new Date().toISOString(),
    songs: all.filter((s) => s.tags && s.tags.reference_ok === true).map(siteSong),
    lines,
    rhymes: buildRhymes(all, d),
    readings: buildReadings(all, d),
    lexicon: Object.entries(d.entries).map(([input, e]) => [input, e.tw, e.tailo]),
  };
}

function exportSite(doc) {
  const data = buildSiteData(doc);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(data) + '\n');
  console.log(
    `lib/spirit/data.json：${data.songs.length} 首參考歌、${data.lines.length} 句歌詞、` +
    `${Object.keys(data.rhymes).length} 個韻、${Object.keys(data.readings).length} 字讀音、${data.lexicon.length} 筆詞`,
  );
  return data;
}

if (require.main === module) exportSite(JSON.parse(fs.readFileSync(path.join(DB, 'songs.json'), 'utf8')));
module.exports = { buildSiteData, exportSite };
