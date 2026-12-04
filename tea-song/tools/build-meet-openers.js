#!/usr/bin/env node
/*
 * 版本 E（茶園相逢）的開場老歌：lib/spirit/meet-openers.json ＋ lib/spirit/data.json → js/meet-openers.js（XB.meetOpeners）。
 * 用法：node tools/build-meet-openers.js
 *
 * meet-openers.json 是人挑過的清單：[{ id（data.json 的歌 id）, stanza（第幾葩，從 0 算）, translation（那四句的白話）,
 *   role?（只有對唱的歌要寫：這一葩是誰唱的，'哥'｜'妹'）, join?（合音，見下面） }]。
 * 歌詞（漢字、台羅）、誰唱（tags.voice：男聲 → 哥、女聲 → 妹）、歌名與出處都從 data.json 取，不手抄；
 * 對唱的歌（tags.voice 是「對唱」）要自己寫 role，照 data.json 的白話標的（男）（女）；男聲、女聲的歌寫了 role 就要和口吻一樣。
 *
 * join：兩個字合成一個音節（合音，例如「下昏」念 i̋ng）。{ "3": [0] } 是第 4 句（從 0 算）的第 0、1 個字共用一個音節；
 *   一句可以有好幾組（[0, 4]），兩組不能重疊。產生出來的那一句多一欄 join: [0]（沒有合音的句子沒有這一欄）：
 *   手機的字卡把這兩個字畫成一格（佔兩個字的寬），台羅置中寫在兩個字下面。
 * 每一句的台羅音節數要剛好等於格子數（字數 − 合音的組數）；對不上就丟錯——寧可在這裡擋下來，也不要在手機上擠成一團。
 *
 * 找不到歌、找不到那一葩、不是四句、口吻不是男聲／女聲（對唱沒寫 role）、白話不是四句、音節數和格子數對不上、join 寫錯、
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
const ROLES = ['哥', '妹'];
const { unrenderable, shownPlace } = require('../lib/spirit/glyphs.js');

/** 一句台羅 → 音節（空白或連字號隔開；和 meet.html 的 syllables 相同） */
function syllables(tailo) {
  return String(tailo || '').trim().split(/[\s\-\u2010-\u2015]+/).filter(Boolean);
}
/** 一句漢字 → 一個字一格（空白不算；補充區的字算一個） */
function hanChars(han) {
  return Array.from(String(han || '')).filter((c) => c.trim());
}

/**
 * 清單上的 join（{ "第幾句": [第幾個字, …] }）→ 每一句的合音 [[k, …] ×4]（照字的順序、不重複）。
 * 寫錯（不是物件、句子或字的編號不對、兩組重疊）就丟錯；音節數和格子數對不上也丟錯
 */
function joinsOf(item, stanza, where) {
  const raw = item.join;
  if (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))) throw new Error(`${where}：join 要是 { "第幾句（從 0 算）": [第幾個字, …] }`);
  const out = stanza.map(() => []);
  for (const key of Object.keys(raw || {})) {
    const li = /^[0-3]$/.test(key) ? Number(key) : -1;
    if (li < 0 || li >= stanza.length) throw new Error(`${where}：join 的句子「${key}」不對（0–3）`);
    const ks = raw[key];
    const n = hanChars(stanza[li].han).length;
    if (!Array.isArray(ks) || !ks.length) throw new Error(`${where}：join["${li}"] 要是一串字的編號`);
    const sorted = ks.slice().sort((a, b) => a - b);
    sorted.forEach((k, i) => {
      if (!Number.isInteger(k) || k < 0 || k >= n - 1) throw new Error(`${where}：join["${li}"] 的「${k}」不對（0–${n - 2}，和下一個字合成一個音節）`);
      if (i && k - sorted[i - 1] < 2) throw new Error(`${where}：join["${li}"] 的兩組合音重疊了（${sorted[i - 1]}、${k}）`);
    });
    out[li] = sorted;
  }
  stanza.forEach((l, li) => {
    const cells = hanChars(l.han).length - out[li].length;
    const syl = syllables(l.tailo).length;
    if (syl !== cells) {
      throw new Error(`${where}：第 ${li + 1} 句「${l.han}」有 ${cells} 格、台羅 ${syl} 個音節，對不上`
        + (out[li].length ? '（join 標錯了？）' : '（是合音就用 join 標出來，不然換一首）'));
    }
  });
  return out;
}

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
  if (item.role !== undefined && !ROLES.includes(item.role)) throw new Error(`${where}：role 要是「哥」或「妹」`);
  let role;
  if (Object.prototype.hasOwnProperty.call(VOICE_ROLE, voice)) {
    role = VOICE_ROLE[voice];
    if (item.role !== undefined && item.role !== role) throw new Error(`${where}：這首是${voice}，role 要是「${role}」或不寫`);
  } else if (voice === '對唱' && item.role !== undefined) {
    role = item.role;
  } else {
    throw new Error(`${where}：口吻要是男聲或女聲（現在是 ${JSON.stringify(voice)}；對唱的歌要寫 role）`);
  }
  const translation = typeof item.translation === 'string' ? item.translation.trim() : '';
  if (translation.split('；').filter((c) => c.trim()).length !== 4) throw new Error(`${where}：白話要四句，用「；」隔開`);
  const bad = unrenderable([song.title, ...stanza.map((l) => l.han), translation].join(''));
  if (bad.length) throw new Error(`${where}：有手機字型畫不出來的字「${bad.join('」「')}」，換一首`);
  const joins = joinsOf(item, stanza, where);
  return {
    id: 'song:' + song.id,
    role,
    lines: stanza.map((l, li) => (joins[li].length ? { han: l.han, tailo: l.tailo, join: joins[li] } : { han: l.han, tailo: l.tailo })),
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
    ...e.lines.map((l, i) => `        { han: ${s(l.han)}, tailo: ${s(l.tailo)}${l.join ? `, join: ${s(l.join)}` : ''} }${i < e.lines.length - 1 ? ',' : ''}`),
    '      ],',
    `      translation: ${s(e.translation)},`,
    `      old: ${s(e.old)}`,
    '    }',
  ].join('\n')).join(',\n');
  return [
    '/*',
    ' * XB.meetOpeners — 版本 E（茶園相逢）開場時，系統唱給觀眾聽的老歌（傳統相褒歌的一葩四句，都是唱給對方聽的情歌或褒來褒去的歌）',
    ' *',
    ' * 這個檔案是產生出來的，不要直接改：',
    ' *   清單與白話改 lib/spirit/meet-openers.json，歌詞在 lib/spirit/data.json，',
    ' *   改完執行 node tools/build-meet-openers.js 重新產生（test/meet.test.js 會檢查是不是最新的）。',
    ' *',
    ' * 每一筆 { id: \'song:\' + 歌的 id, role: \'哥\'（男聲；對唱裡男生那一葩）｜\'妹\'（女聲；對唱裡女生那一葩）, lines: [{ han, tailo, join? } ×4], translation（白話，四句用「；」隔開）,',
    ' *          old: { title, region, place, source } }',
    ' * join（有合音的句子才有）：[k, …]，第 k、k+1 個字共用一個台羅音節（例如「下昏」念 i̋ng），字卡把這兩個字畫成一格。',
    ' * 每一句的台羅音節數＝字數 − join 的組數（產生的時候檢查過）。',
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

module.exports = { render, entry, syllables, LIST_FILE, DATA_FILE, OUT_FILE };
