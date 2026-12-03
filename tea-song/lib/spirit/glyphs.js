/*
 * 手機與投影幕的字型（Google Fonts 的 Noto Sans TC、Noto Serif TC、Noto Sans）畫得出哪些字。
 * 字型涵蓋的範圍在 glyph-ranges.json（tools/build-glyphs.js 從字型 CSS 的 unicode-range 算出來）。
 * 畫不出來的字會變成方框（豆腐），例如〈坪林相褒歌〉的「𬦰」（U+2C9B0）。用在：
 *   - 給觀眾看的老歌（E 的開場歌、C/D 的老歌第一段、A/B 的參考歌、投影幕的參考歌）：有畫不出來的字就不用那首
 *   - 精靈寫的歌詞、歌名、翻譯、詞卡與茶葉（check.js 的 glyph 問題，會修正）
 * 觀眾自己打的答案不看（他的手機打得出來）。
 * 不管 CSS 怎麼寫，這些一律當作畫不出來：私用區（PUA）、漢字結構描述字元（⿰ 這類 IDS）、單獨的代理字元、U+FFFD。
 */
'use strict';

const RAW = require('./glyph-ranges.json');

let table = null;

/** 差值編碼 → 扁平的 [start, end, start, end, …]（每個 process 解一次） */
function ranges() {
  if (table) return table;
  const r = RAW.ranges;
  const out = [];
  let prevEnd = -1;
  for (let k = 0; k + 1 < r.length; k += 2) {
    const start = prevEnd < 0 ? r[k] : prevEnd + 1 + r[k];
    const end = start + r[k + 1];
    out.push(start, end);
    prevEnd = end;
  }
  table = out;
  return table;
}

function never(cp) {
  return (cp >= 0xE000 && cp <= 0xF8FF) || cp >= 0xF0000          // 私用區
    || (cp >= 0x2FF0 && cp <= 0x2FFF) || cp === 0x31EF            // IDS
    || (cp >= 0xD800 && cp <= 0xDFFF) || cp === 0xFFFD;
}

/** 這個字碼字型裡有沒有 */
function covered(cp) {
  if (never(cp)) return false;
  const t = ranges();
  let lo = 0;
  let hi = t.length / 2 - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (cp < t[2 * m]) hi = m - 1;
    else if (cp > t[2 * m + 1]) lo = m + 1;
    else return true;
  }
  return false;
}

/** 文字 → 畫不出來的字（不重複，照出現順序）；空白、控制字元、零寬字元不算 */
function unrenderable(text) {
  const out = [];
  for (const ch of String(text == null ? '' : text)) {
    if (/[\s\p{Cc}​-‍⁠﻿︀-️]/u.test(ch)) continue;
    if (!covered(ch.codePointAt(0)) && !out.includes(ch)) out.push(ch);
  }
  return out;
}

function renderable(text) {
  return unrenderable(text).length === 0;
}

function stanzaHan(st) {
  return (Array.isArray(st) ? st : []).map((l) => (l && l.han) || '').join('');
}

/** 老歌在手機上給人看的部分（歌名、第 stanzaIdx 段的漢字、整首的翻譯）都畫得出來 */
function songShown(song, stanzaIdx) {
  if (!song) return false;
  const st = Array.isArray(song.stanzas) ? song.stanzas[stanzaIdx || 0] : null;
  return renderable(song.title) && renderable(stanzaHan(st)) && renderable(song.translation || '');
}

/** 地名畫不出來（石𥕢、鰎魚窟）就改用區域（坪林、三峽） */
function shownPlace(song) {
  const place = song && song.place;
  return place && renderable(place) ? place : (song && song.region) || '';
}

module.exports = { unrenderable, renderable, songShown, shownPlace, covered, ranges, meta: { css: RAW.css, count: RAW.count } };
