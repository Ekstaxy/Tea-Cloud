#!/usr/bin/env node
/*
 * 版本 E（茶園相逢）的開場老歌：lib/spirit/meet-openers.json ＋ lib/spirit/data.json → js/meet-openers.js（XB.meetOpeners）。
 * 用法：node tools/build-meet-openers.js
 *
 * meet-openers.json 是人挑過的清單：[{ id（data.json 的歌 id）, stanza（第幾葩，從 0 算）, translation（那四句的白話） }]。
 * 歌詞（漢字、台羅）、誰唱（tags.voice：男聲 → 哥、女聲 → 妹）、歌名與出處都從 data.json 取，不手抄；
 * 找不到歌、找不到那一葩、不是四句、口吻不是男聲／女聲、白話不是四句、
 * 歌名、歌詞或白話有手機字型畫不出來的字（lib/spirit/glyphs.js，例如「𬦰」）→ 直接丟錯，不產生檔案。
 * 地名畫不出來（石𥕢）就改用區域（坪林）。
 * 改了清單或 data.json 之後要重跑；test/meet.test.js 會檢查 js/meet-openers.js 是不是最新的。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LIST_FILE = path.join(ROOT, 'lib', 'spirit', 'meet-openers.json');
const DATA_FILE = path.join(ROOT, 'lib', 'spirit', 'data.json');
const OUT_FILE = path.join(ROOT, 'js', 'meet-openers.js');
const VOICE_ROLE = { 男聲: '哥', 女聲: '妹' };
const { unrenderable, shownPlace } = require('../lib/spirit/glyphs.js');

/** 清單的一筆 → XB.meetOpeners 的一筆（同 lib/spirit/duet.js 的 songEntry，多了白話、可以指定第幾葩） */
function entry(item, data) {
  const where = `meet-openers.json 的 ${JSON.stringify(item && item.id)}`;
  if (!item || typeof item.id !== 'string' || !Number.isInteger(item.stanza) || item.stanza < 0) throw new Error(`${where}：要有 id 與 stanza（從 0 算的整數）`);
  const song = (data.songs || []).find((s) => s.id === item.id);
  if (!song) throw new Error(`${where}：data.json 沒有這首歌`);
  const stanza = Array.isArray(song.stanzas) ? song.stanzas[item.stanza] : null;
  if (!Array.isArray(stanza)) throw new Error(`${where}：沒有第 ${item.stanza} 葩`);
  if (stanza.length !== 4) throw new Error(`${where}：第 ${item.stanza} 葩不是四句（${stanza.length} 句）`);
  if (stanza.some((l) => !l || typeof l.han !== 'string' || !l.han || typeof l.tailo !== 'string' || !l.tailo)) throw new Error(`${where}：有一句缺漢字或台羅`);
  const voice = song.tags && song.tags.voice;
  if (!Object.prototype.hasOwnProperty.call(VOICE_ROLE, voice)) throw new Error(`${where}：口吻要是男聲或女聲（現在是 ${JSON.stringify(voice)}）`);
  const translation = typeof item.translation === 'string' ? item.translation.trim() : '';
  if (translation.split('；').filter((c) => c.trim()).length !== 4) throw new Error(`${where}：白話要四句，用「；」隔開`);
  const bad = unrenderable([song.title, ...stanza.map((l) => l.han), translation].join(''));
  if (bad.length) throw new Error(`${where}：有手機字型畫不出來的字「${bad.join('」「')}」，換一首`);
  return {
    id: 'song:' + song.id,
    role: VOICE_ROLE[voice],
    lines: stanza.map((l) => ({ han: l.han, tailo: l.tailo })),
    translation,
    old: { title: song.title, region: song.region, place: shownPlace(song), source: song.source },
  };
}

/** 值 → JavaScript 的寫法（字串用單引號，和 js/ 其他檔案一樣；物件的鍵都是簡單的名字） */
function lit(v) {
  if (typeof v === 'string') return "'" + JSON.stringify(v).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'") + "'";
  if (Array.isArray(v)) return '[' + v.map(lit).join(', ') + ']';
  if (v && typeof v === 'object') return '{ ' + Object.keys(v).map((k) => `${k}: ${lit(v[k])}`).join(', ') + ' }';
  return JSON.stringify(v === undefined ? null : v);
}

/** 清單 ＋ data.json → js/meet-openers.js 的內容（純函式，測試拿來比對檔案是不是最新的） */
function render(list, data) {
  if (!Array.isArray(list) || !list.length) throw new Error('meet-openers.json 要是一個不是空的陣列');
  const entries = list.map((item) => entry(item, data));
  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.id)) throw new Error(`meet-openers.json 的 ${e.id} 重複了`);
    seen.add(e.id);
  }
  const s = lit;
  const body = entries.map((e) => [
    '    {',
    `      id: ${s(e.id)},`,
    `      role: ${s(e.role)},`,
    '      lines: [',
    ...e.lines.map((l, i) => `        { han: ${s(l.han)}, tailo: ${s(l.tailo)} }${i < e.lines.length - 1 ? ',' : ''}`),
    '      ],',
    `      translation: ${s(e.translation)},`,
    `      old: ${s(e.old)}`,
    '    }',
  ].join('\n')).join(',\n');
  return [
    '/*',
    ' * XB.meetOpeners — 版本 E（茶園相逢）開場時，系統唱給觀眾聽的老歌（傳統相褒歌的一葩四句，都是談情的歌）',
    ' *',
    ' * 這個檔案是產生出來的，不要直接改：',
    ' *   清單與白話改 lib/spirit/meet-openers.json，歌詞在 lib/spirit/data.json，',
    ' *   改完執行 node tools/build-meet-openers.js 重新產生（test/meet.test.js 會檢查是不是最新的）。',
    ' *',
    ' * 每一筆 { id: \'song:\' + 歌的 id, role: \'哥\'（男聲）｜\'妹\'（女聲）, lines: [{ han, tailo } ×4], translation（白話，四句用「；」隔開）,',
    ' *          old: { title, region, place, source } }',
    ' *',
    ' * 純 ES2020、無 import/export；瀏覽器以 <script> 載入，Node 以 require 載入。',
    ' */',
    '(function (root) {',
    '  \'use strict\';',
    '',
    '  const OPENERS = [',
    body,
    '  ];',
    '',
    '  root.XB = root.XB || {};',
    '  root.XB.meetOpeners = OPENERS;',
    '  if (typeof module !== \'undefined\' && module.exports) module.exports = OPENERS;',
    '})(typeof globalThis !== \'undefined\' ? globalThis : this);',
    '',
  ].join('\n');
}

function main() {
  const list = JSON.parse(fs.readFileSync(LIST_FILE, 'utf8'));
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  const text = render(list, data);
  fs.writeFileSync(OUT_FILE, text);
  console.log(`js/meet-openers.js：${list.length} 首（${path.relative(ROOT, OUT_FILE)}）`);
}

if (require.main === module) main();

module.exports = { render, entry, LIST_FILE, DATA_FILE, OUT_FILE };
