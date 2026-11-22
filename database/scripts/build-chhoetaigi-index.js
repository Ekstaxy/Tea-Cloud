#!/usr/bin/env node
/*
 * 把 ChhoeTaigi 九本辭典（database/sources/chhoetaigi/*.csv，來源與授權見同目錄 SOURCES.md）整理成韻腳索引：
 *   database/chhoetaigi-index.json          每一筆「有漢字、有台羅」的詞條（含又音），附最後一個音節的韻腳與聲調
 *   database/chhoetaigi-rhymes.json         給 app 查的精簡表：韻腳 → 聲調 → 1–3 音節的詞；另附華語 → 台語對照 zh2tw
 *   database/chhoetaigi-rhymes.public.json  同上，但只用授權允許放上公開網站的辭典（public_ok）
 * 用法：node database/scripts/build-chhoetaigi-index.js
 * 只讀 tea-song/js/tailo.js 與 tea-song/lib/spirit/tailo-ext.js，不改它們。
 *
 * 讀音
 *   一律用辭典自己的台羅欄：KipUnicode（主讀音）、KipUnicodeOthers（又音）、甘字典的 HanbunImKipUnicode（漢文音）。
 *   九本都有台羅欄，也沒有「有白話字、沒台羅」的列，所以沒有做白話字 → 台羅轉換；
 *   萬一有這種列（poj_only），會警告並跳過，不會自己猜。
 *   清理：去零寬字元；(白)(文)(替)(俗)(泉)(漳)(又唸作)(ST)(CT) 這類短註記移到 note，其他括號內容
 *   （台日的 (**hīnn)、Maryknoll 的 (a-bú)、甘字典的 [2]）與 ##、標點都去掉；斜線分開的讀音拆成多筆，
 *   第一個是主讀音，其餘、又音欄、漢文音都標 alt。dotless ı 當 i。
 *   tailo 欄保留辭典的寫法（大小寫、空白、連字號、輕聲 --）；syllables 是正規化後的小寫台羅。
 * 韻腳、聲調
 *   用 tailo-ext.js 的 syllableInfo（含泉腔 ir／er／ere），所以和 assemble.js、精靈算的一致。
 *   syllableInfo 不認得的音節韻腳是 null，聲調仍用 tailo.js 的 parse 試；輕聲（-- 後面）的 last 標 neutral。
 * 漢字
 *   台華、台日、教育部、iTaigi 用 HanLoTaibunKip；甘字典、植物名彙用 HanLoTaibunPoj（甘字典只取漢字，
 *   去掉「(匿Lek8[Lek])」裡的白話字；「?」是缺字）。斜線或頓號分開的寫法拆成多筆。
 *   Maryknoll、Embree、台灣白話基礎語句沒有台文漢字欄，HoaBun 是華語翻譯（ám-bê「稀飯，粥」），不能直接當台語漢字。
 *   只有當翻譯裡某個詞逐字都對得上讀音才收（字 → 讀音表由有漢字欄的辭典建出），han_from 標 gloss：
 *   kiat-àn「結案」收，àm-tsēnn「暗中」不收。公開版的字音表只用 public_ok 的辭典建。
 *   aligned：漢字（不算標點空白）每個都是漢字，而且字數 = 音節數。
 * 韻腳表 rhymes：只收 aligned、整串都是漢字、1–3 音節、韻腳認得、最後一個音節不是輕聲的詞；
 *   以「漢字＋正規化台羅」去重，dicts 是收錄的辭典、n 是合併的筆數，依辭典數排序（越多越常見）。
 * 華語釋義 gloss_zh
 *   台華、教育部、iTaigi 的 HoaBun 是華語對應詞；Maryknoll、Embree、白話基礎語句的 HoaBun 是華語翻譯。
 *   台日、甘字典的解說是台文，植物名彙沒有釋義，這三本不給 gloss_zh。
 * zh2tw（華語 → 台語）
 *   取主讀音、aligned、6 音節以內的詞條，把 gloss_zh 用「、，,；;／/|」切開，每段整段都是漢字（1–8 字）才當華語詞；
 *   一個華語詞最多 8 個台語詞，排序：提供這組對應的辭典數 → 筆數 → 這個台語詞出現在幾本辭典。
 *   han_from gloss 的詞條不提供「華語詞 = 自己」的對應（漢字本來就是從翻譯挑的，是循環證據）。
 *   品質限制：台華一列一個華語，有時是解釋（「還是沒有」）；教育部是一串近義詞，裡面也有台語詞本身；
 *   iTaigi 是群眾提供，有流行語、外語名、玩笑；台語詞若有台羅混寫（á無）或缺字就不會出現；
 *   對應只代表「辭典把這兩個詞放在一起」，不保證意思、語體相同，用在翻譯前要人工看。
 * public_ok（能不能放上公開網站，見 SOURCES.md 與 DICTS 的 public_ok_reason）
 *   CC BY-SA 4.0、CC0 → true；本索引是改作（抽欄、拆讀音、加韻腳、合併），要以 CC BY-SA 4.0 釋出並署名、註明修改。
 *   CC BY-NC-SA 3.0 TW → false：網站將來可能商業化，而且它的相同方式分享與 BY-SA 4.0 互不相容，不能併成一份。
 *   CC BY-ND 3.0 TW（教育部）→ false：禁止改作；重新拆分、加韻腳、與他書合併計數都算改作，只能原樣轉載。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const DB = path.join(__dirname, '..');
const SRC = path.join(DB, 'sources', 'chhoetaigi');
const SITE = path.join(DB, '..', 'tea-song');
const TAILO_JS = path.join(SITE, 'js', 'tailo.js');
const TAILO_EXT_JS = path.join(SITE, 'lib', 'spirit', 'tailo-ext.js');
const tailo = require(TAILO_JS);
const { syllableInfo } = require(TAILO_EXT_JS);

const OUT_INDEX = path.join(DB, 'chhoetaigi-index.json');
const OUT_RHYMES = path.join(DB, 'chhoetaigi-rhymes.json');
const OUT_PUBLIC = path.join(DB, 'chhoetaigi-rhymes.public.json');

const RHYME_MAX_SYLLABLES = 3;
const ZH_MAX_SYLLABLES = 6;
const ZH_MAX_CANDIDATES = 8;

const OK_SA = '可：CC BY-SA 4.0 允許公開（含商業）與改作；本索引屬改作，須署名、附授權連結、註明修改，並以 CC BY-SA 4.0 釋出。';
const OK_CC0 = '可：CC0 公眾領域，無條件（仍建議註明來源）。';
const NO_NC = '不可：只限非商業，網站將來若有廣告、付費或營利就不符合；而且 BY-NC-SA 3.0 TW 與 BY-SA 4.0 的相同方式分享互不相容，'
  + '不能和公開辭典併成一份改作。若網站確定永遠非商業，可另做只含這四本（同授權）的檔，以 BY-NC-SA 3.0 TW 釋出。';
const NO_ND = '不可：禁止改作。本索引重新拆分讀音、加上韻腳與聲調、篩選並與其他辭典合併計數，屬改作，不能公開；'
  + '只做格式轉換的原樣轉載（署名＋授權連結）才可以。';

/**
 * han：台文漢字欄；沒有的話 null，改用 gloss 欄驗證過的華語詞（見開頭說明）。
 * readings：主讀音欄；others：又音欄；literary：漢文音欄。
 */
const DICTS = [
  { id: 'taihoa', file: 'ChhoeTaigi_TaihoaSoanntengTuichiautian.csv', han: 'HanLoTaibunKip', gloss: 'HoaBun', others: ['KipUnicodeOthers'], public_ok: true, public_ok_reason: OK_SA },
  { id: 'taijit', file: 'ChhoeTaigi_TaijitToaSutian.csv', han: 'HanLoTaibunKip', gloss: null, others: ['KipUnicodeOthers'], public_ok: false, public_ok_reason: NO_NC },
  { id: 'maryknoll', file: 'ChhoeTaigi_MaryknollTaiengSutian.csv', han: null, gloss: 'HoaBun', others: [], public_ok: false, public_ok_reason: NO_NC },
  { id: 'embree', file: 'ChhoeTaigi_EmbreeTaiengSutian.csv', han: null, gloss: 'HoaBun', others: [], public_ok: false, public_ok_reason: NO_NC },
  { id: 'moe', file: 'ChhoeTaigi_KauiokpooTaigiSutian.csv', han: 'HanLoTaibunKip', gloss: 'HoaBun', others: ['KipUnicodeOthers'], public_ok: false, public_ok_reason: NO_ND },
  { id: 'kam', file: 'ChhoeTaigi_KamJitian.csv', han: 'HanLoTaibunPoj', hanCharsOnly: true, gloss: null, others: [], literary: 'HanbunImKipUnicode', public_ok: false, public_ok_reason: NO_NC },
  { id: 'itaigi', file: 'ChhoeTaigi_iTaigiHoataiTuichiautian.csv', han: 'HanLoTaibunKip', gloss: 'HoaBun', others: [], public_ok: true, public_ok_reason: OK_CC0 },
  { id: 'kichhoo', file: 'ChhoeTaigi_TaioanPehoeKichhooGiku.csv', han: null, gloss: 'HoaBun', others: ['KipUnicodeOthers'], public_ok: true, public_ok_reason: OK_SA },
  { id: 'sitbut', file: 'ChhoeTaigi_TaioanSitbutMialui.csv', han: 'HanLoTaibunPoj', gloss: null, others: [], public_ok: true, public_ok_reason: OK_SA },
];
// 有白話字卻沒有台羅的欄位組合（要轉換才用得到；目前資料裡是 0 筆）
const POJ_KIP_PAIRS = [['PojUnicode', 'KipUnicode'], ['PojUnicodeOthers', 'KipUnicodeOthers'], ['HanbunImPojUnicode', 'HanbunImKipUnicode']];

/* ------------------------------------------------------------------ */
/* CSV（RFC 4180：逗號分欄、雙引號包欄、"" 是引號、欄內可換行；去 BOM）  */
/* ------------------------------------------------------------------ */

function parseCSV(text) {
  const rows = [];
  const n = text.length;
  let row = [];
  let field = '';
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let quoted = false;
  let started = false; // 這一欄是否已有內容（引號只在欄首才算包欄）
  while (i < n) {
    if (quoted) {
      const j = text.indexOf('"', i);
      if (j < 0) throw new Error('CSV：引號沒有關上');
      field += text.slice(i, j);
      if (text[j + 1] === '"') { field += '"'; i = j + 2; } else { quoted = false; i = j + 1; }
      continue;
    }
    const c = text[i];
    if (c === '"' && !started) { quoted = true; started = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; started = false; i++; continue; }
    if (c === '\r' || c === '\n') {
      row.push(field); rows.push(row); row = []; field = ''; started = false;
      i += c === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    let j = i + 1;
    while (j < n) { const k = text.charCodeAt(j); if (k === 44 || k === 13 || k === 10) break; j++; }
    field += text.slice(i, j); started = true; i = j;
  }
  if (started || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

/* ------------------------------------------------------------------ */
/* 讀音                                                                 */
/* ------------------------------------------------------------------ */

const ZW_RE = /[​-‍⁠﻿�]/g;
const VS_RE = /[︀-️]|\uDB40[\uDD00-\uDDEF]/g;
const NOTE_RE = /[(（]([^()（）]*)[)）]|\[([^\]]*)\]/g;
// 留下的註記：單字（白、文、替、俗、泉、漳、同、浦…）、「又唸作」這類、Embree 的 ST／CT；台日的 (XX) 與 (翕像) 之類不留
const LABEL_RE = /^(?:\p{Script=Han}|\p{Script=Han}{0,2}唸作|(?!XX)[A-Z]{2,3})$/u;
const READING_JUNK_RE = /[*#.,?!;:"“”‘’…。，、？！；：$%&+=~<>{}|─＝()（）[\]]/g;
const SEP_CAPTURE_RE = /([\s\-‐-―]+)/;
const HYPHEN_RE = /[-‐-―]/g;
const HAN_CHAR_RE = /\p{Script=Han}/u;
const PURE_HAN_RE = /^\p{Script=Han}+$/u;
const NOT_A_CHAR_RE = /[\s\p{P}\p{S}]/u; // 漢字端對齊時不算的：空白、標點、符號

/**
 * 一個讀音寫法（已用 / 拆開）→ { tailo, syls: [{ raw, mark, neutral }], note }；沒有音節回傳 null。
 * tailo 保留大小寫與分隔方式（空白、-、輕聲 --），只去掉註記與標點。
 * 輕聲：-- 後面（mark）到這個詞結束（下一個空白）的音節都讀輕聲（neutral），教育部的寫法 pau--khí-lâi。
 */
function cleanReading(alt) {
  let s = String(alt || '').normalize('NFC').replace(ZW_RE, '').replace(/ı/g, 'i').replace(/－/g, '-');
  const notes = [];
  // 括號直接拿掉、不補空白：âng-hî(**hīnn)-á 要接回 âng-hî-á（補空白會把一個詞拆成兩個）
  s = s.replace(NOTE_RE, (m, a, b) => {
    const c = (a !== undefined ? a : b).trim();
    if (LABEL_RE.test(c)) notes.push(c);
    return '';
  });
  s = s.replace(READING_JUNK_RE, ' ');
  const parts = s.split(SEP_CAPTURE_RE);
  const syls = [];
  let text = '';
  let neutral = false;
  for (let i = 0; i < parts.length; i += 2) {
    const tok = parts[i];
    if (!tok || !/\p{L}/u.test(tok)) continue; // 沒有字母的殘渣（/、─）不算音節
    const sep = i > 0 ? parts[i - 1] : '';
    const mark = (sep.match(HYPHEN_RE) || []).length >= 2;
    neutral = mark || (neutral && !/\s/.test(sep));
    if (mark) text += '--';
    else if (syls.length) text += /\s/.test(sep) ? ' ' : '-';
    text += tok;
    syls.push({ raw: tok, mark, neutral });
  }
  if (!syls.length) return null;
  return { tailo: text, syls, note: notes.length ? [...new Set(notes)].join(',') : undefined };
}

const infoCache = new Map();
/** 單一音節 → { syl（正規化小寫）, rhyme（null＝不認得）, tone（null＝算不出） } */
function info(raw) {
  let r = infoCache.get(raw);
  if (r) return r;
  const si = syllableInfo(raw);
  if (si) r = { syl: si.syllable, rhyme: si.rhyme, tone: si.tone };
  else {
    const p = tailo.parse(raw);
    r = { syl: tailo.normalize(raw) || raw.normalize('NFC').toLowerCase(), rhyme: null, tone: p ? p.tone : null };
  }
  infoCache.set(raw, r);
  return r;
}

/** 正規化的讀音鍵：小寫音節以 - 連接，輕聲前面用 --（去重複與精簡表的 tailo 都用它） */
function readingKey(reading) {
  return reading.syls.map((s, i) => (s.mark ? '--' : i ? '-' : '') + info(s.raw).syl).join('');
}

/** 一列的所有讀音：主讀音欄（/ 拆開，第一個以外標 alt）、又音欄、漢文音欄；同讀音只留第一個。 */
function collectReadings(dict, rec) {
  const out = [];
  const seen = new Set();
  const add = (field, alt, extraNote) => {
    String(field || '').split('/').forEach((piece, k) => {
      const r = cleanReading(piece);
      if (!r) return;
      const key = readingKey(r);
      if (seen.has(key)) return;
      seen.add(key);
      if (extraNote) r.note = r.note ? r.note + ',' + extraNote : extraNote;
      out.push({ ...r, alt: alt || k > 0, primaryField: !alt, key });
    });
  };
  add(rec.KipUnicode, false);
  for (const col of dict.others) add(rec[col], true);
  if (dict.literary) add(rec[dict.literary], true, '文');
  return out;
}

/* ------------------------------------------------------------------ */
/* 漢字與華語                                                           */
/* ------------------------------------------------------------------ */

const EDGE_PUNCT_RE = /^[\s。，、？！；：.,?!;:]+|[\s。，、？！；：.,?!;:]+$/g;

/** 台文漢字欄 → 寫法陣列（/、頓號拆開，去括號註記；每個寫法至少要有一個漢字） */
function hanAlternatives(raw, charsOnly) {
  let s = String(raw || '').normalize('NFC').replace(ZW_RE, '').replace(VS_RE, '');
  s = s.replace(/\[[^\]]*\]|\{[^}]*\}/g, '');
  if (charsOnly) {
    const h = Array.from(s).filter((c) => HAN_CHAR_RE.test(c)).join('');
    return h ? [h] : [];
  }
  s = s.replace(/[(（][^()（）]*[)）]/g, '').replace(/[*#＝“”]/g, '');
  const out = [];
  for (const piece of s.split(/[/、]/)) {
    const h = piece.replace(/\s+/g, ' ').replace(EDGE_PUNCT_RE, '');
    if (h && HAN_CHAR_RE.test(h) && !out.includes(h)) out.push(h);
  }
  return out;
}

function cleanGloss(raw) {
  const s = String(raw || '').normalize('NFC').replace(ZW_RE, '').replace(/\s+/g, ' ').trim();
  return s || null;
}

/** 華語釋義 → 可當詞的段落（整段 1–8 個漢字） */
function glossTerms(gloss) {
  if (!gloss) return [];
  const out = [];
  for (const piece of gloss.split(/[、，,；;／/|｜]+/)) {
    const t = piece.trim().replace(/^[「『“"（(]+|[」』”"）)。．.！!？?]+$/g, '');
    if (/^\p{Script=Han}{1,8}$/u.test(t) && !out.includes(t)) out.push(t);
  }
  return out;
}

/** 字 → 讀音集合，用來驗證華語翻譯能不能當台語漢字 */
function addToCharTable(table, e) {
  if (!e.aligned || !PURE_HAN_RE.test(e.han)) return;
  Array.from(e.han).forEach((ch, i) => {
    let set = table.get(ch);
    if (!set) table.set(ch, (set = new Set()));
    set.add(e.syllables[i]);
  });
}

function verifiedTerm(terms, syllables, table) {
  return terms.find((t) => {
    const chars = Array.from(t);
    return chars.length === syllables.length && chars.every((ch, i) => (table.get(ch) || { has: () => false }).has(syllables[i]));
  });
}

/* ------------------------------------------------------------------ */
/* 詞條                                                                 */
/* ------------------------------------------------------------------ */

function makeEntry(dict, row, han, reading, alt, fromGloss) {
  const infos = reading.syls.map((s) => info(s.raw));
  const lastSyl = reading.syls[reading.syls.length - 1];
  const li = infos[infos.length - 1];
  const last = { rhyme: li.rhyme, tone: li.tone };
  if (lastSyl.neutral) last.neutral = true;
  const chars = Array.from(han).filter((c) => !NOT_A_CHAR_RE.test(c));
  const e = { han, tailo: reading.tailo, syllables: infos.map((x) => x.syl), last };
  if (row.gloss) e.gloss_zh = row.gloss;
  e.dict = dict.id;
  e.id = row.id;
  e.aligned = chars.length === infos.length && chars.every((c) => HAN_CHAR_RE.test(c));
  if (alt) e.alt = true;
  if (reading.note) e.note = reading.note;
  if (fromGloss) e.han_from = 'gloss';
  Object.defineProperty(e, '_key', { value: reading.key }); // 不寫進 JSON
  return e;
}

/** 有漢字欄的辭典：漢字寫法 × 讀音。寫法數 = 主讀音數（>1）時一對一配，否則全部讀音配第一個寫法、其他寫法配主讀音。 */
function pairHanRow(dict, row) {
  const { hans, readings } = row;
  const primary = readings.filter((r) => r.primaryField);
  const out = [];
  if (hans.length > 1 && hans.length === primary.length) {
    primary.forEach((r, i) => out.push(makeEntry(dict, row, hans[i], r, i > 0)));
    readings.filter((r) => !r.primaryField).forEach((r) => out.push(makeEntry(dict, row, hans[0], r, true)));
  } else {
    readings.forEach((r) => out.push(makeEntry(dict, row, hans[0], r, r.alt)));
    hans.slice(1).forEach((h) => out.push(makeEntry(dict, row, h, readings[0], true)));
  }
  return out;
}

/** 沒有漢字欄的辭典：每個讀音找翻譯裡逐字對得上的詞 */
function pairGlossRow(dict, row, table) {
  const terms = glossTerms(row.gloss);
  const out = [];
  for (const r of row.readings) {
    const syls = r.syls.map((s) => info(s.raw).syl);
    const t = verifiedTerm(terms, syls, table);
    if (t) out.push(makeEntry(dict, row, t, r, r.alt, true));
  }
  return out;
}

/** 讀一本辭典 → 每列的讀音、漢字、釋義（與授權組合無關的部分） */
function readDict(dict) {
  const buf = fs.readFileSync(path.join(SRC, dict.file));
  const rows = parseCSV(buf.toString('utf8'));
  const header = rows[0];
  const stat = { rows: rows.length - 1, bad_rows: 0, poj_only: 0, no_reading: 0, no_han: 0 };
  const parsed = [];
  for (const cells of rows.slice(1)) {
    if (cells.length !== header.length) { stat.bad_rows++; continue; }
    const rec = {};
    header.forEach((k, j) => { rec[k] = cells[j]; });
    if (POJ_KIP_PAIRS.some(([p, k]) => k in rec || p in rec ? (rec[p] || '').trim() && !(rec[k] || '').trim() : false)) stat.poj_only++;
    const readings = collectReadings(dict, rec);
    if (!readings.length) { stat.no_reading++; continue; }
    const row = { id: rec.DictWordID, readings, gloss: dict.gloss ? cleanGloss(rec[dict.gloss]) : null };
    if (dict.han) {
      row.hans = hanAlternatives(rec[dict.han], dict.hanCharsOnly);
      if (!row.hans.length) { stat.no_han++; continue; }
    }
    parsed.push(row);
  }
  return { dict, stat, rows: parsed, sha256: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length };
}

/** 用指定的辭典建詞條；字音表也只用這些辭典 */
function buildEntries(sources, ids) {
  const table = new Map();
  const byDict = new Map();
  for (const s of sources) {
    if (!ids.has(s.dict.id) || !s.dict.han) continue;
    const list = s.rows.flatMap((row) => pairHanRow(s.dict, row));
    list.forEach((e) => addToCharTable(table, e));
    byDict.set(s.dict.id, list);
  }
  for (const s of sources) {
    if (!ids.has(s.dict.id) || s.dict.han) continue;
    byDict.set(s.dict.id, s.rows.flatMap((row) => pairGlossRow(s.dict, row, table)));
  }
  return DICTS.filter((d) => byDict.has(d.id)).flatMap((d) => byDict.get(d.id));
}

/* ------------------------------------------------------------------ */
/* 精簡表                                                               */
/* ------------------------------------------------------------------ */

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const dictOrder = new Map(DICTS.map((d, i) => [d.id, i]));
const sortDicts = (set) => [...set].sort((a, b) => dictOrder.get(a) - dictOrder.get(b));

function itemOut(it) {
  const o = { han: it.han, tailo: it.tailo, dicts: sortDicts(it.dicts), n: it.n };
  if (it.primary === false) o.alt = true;
  if (it.notes && it.notes.size) o.note = [...it.notes];
  return o;
}

/** 韻腳 → 聲調 → [{ han, tailo, dicts, n, alt?, note? }]，依辭典數 → 主讀音優先 → 筆數 → 音節少 排序 */
function buildRhymes(entries) {
  const items = new Map();
  for (const e of entries) {
    const { rhyme, tone } = e.last;
    // 最後一個音節讀輕聲的（pau--khí-lâi）不收：本調不是實際唸的調，押韻位用不上
    if (!e.aligned || !rhyme || !(tone >= 1 && tone <= 9) || e.last.neutral) continue;
    if (e.syllables.length > RHYME_MAX_SYLLABLES || !PURE_HAN_RE.test(e.han)) continue;
    const k = e.han + '\t' + e._key;
    let it = items.get(k);
    if (!it) items.set(k, (it = { han: e.han, tailo: e._key, rhyme, tone, len: e.syllables.length, dicts: new Set(), n: 0, primary: false, notes: new Set() }));
    it.dicts.add(e.dict);
    it.n++;
    if (!e.alt) it.primary = true;
    if (e.note) e.note.split(',').forEach((x) => it.notes.add(x));
  }
  const groups = {};
  for (const it of items.values()) {
    const byTone = groups[it.rhyme] || (groups[it.rhyme] = {});
    (byTone[it.tone] || (byTone[it.tone] = [])).push(it);
  }
  const out = {};
  for (const rhyme of Object.keys(groups).sort()) {
    out[rhyme] = {};
    for (const tone of Object.keys(groups[rhyme]).sort()) {
      out[rhyme][tone] = groups[rhyme][tone]
        .sort((a, b) => b.dicts.size - a.dicts.size || b.primary - a.primary || b.n - a.n || a.len - b.len || cmp(a.han, b.han) || cmp(a.tailo, b.tailo))
        .map(itemOut);
    }
  }
  return { rhymes: out, items: items.size };
}

/** 華語 → 台語：見開頭說明 */
function buildZh2tw(entries) {
  const wordDicts = new Map(); // 台語詞出現在幾本辭典（同分時排序用）
  for (const e of entries) {
    if (!e.aligned) continue;
    const k = e.han + '\t' + e._key;
    (wordDicts.get(k) || wordDicts.set(k, new Set()).get(k)).add(e.dict);
  }
  const terms = new Map();
  for (const e of entries) {
    if (!e.gloss_zh || e.alt || !e.aligned || e.syllables.length > ZH_MAX_SYLLABLES) continue;
    for (const t of glossTerms(e.gloss_zh)) {
      // 漢字本來就是從翻譯挑出來的（han_from gloss），「華語詞 = 那個漢字」是循環證據，不算
      if (e.han_from && t === e.han) continue;
      const m = terms.get(t) || terms.set(t, new Map()).get(t);
      const k = e.han + '\t' + e._key;
      let it = m.get(k);
      if (!it) m.set(k, (it = { han: e.han, tailo: e._key, dicts: new Set(), n: 0, wd: wordDicts.get(k).size }));
      it.dicts.add(e.dict);
      it.n++;
    }
  }
  const out = {};
  for (const t of [...terms.keys()].sort(cmp)) {
    out[t] = [...terms.get(t).values()]
      .sort((a, b) => b.dicts.size - a.dicts.size || b.n - a.n || b.wd - a.wd || cmp(a.han, b.han) || cmp(a.tailo, b.tailo))
      .slice(0, ZH_MAX_CANDIDATES)
      .map(itemOut);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 授權（取自 SOURCES.md）                                              */
/* ------------------------------------------------------------------ */

function readSourcesMd() {
  const md = fs.readFileSync(path.join(SRC, 'SOURCES.md'), 'utf8').replace(/\r/g, '');
  const commit = (md.match(/commit `([0-9a-f]{40})`/) || [])[1] || null;
  const byFile = {};
  for (const sec of md.split(/^### /m).slice(1)) {
    // 「- 署名文字（非必要，建議）：…」這種鍵後面帶括號說明的也要抓到
    const get = (k) => { const m = sec.match(new RegExp('^- ' + k + '(?:（[^）]*）)?：(.+)$', 'm')); return m ? m[1].trim() : null; };
    const file = (get('檔名') || '').replace(/`/g, '');
    if (!file) continue;
    const license = get('授權') || '';
    byFile[file] = {
      title: sec.split('\n')[0].replace(/^\d+\.\s*/, '').trim(),
      license: license.split(/\s+—\s+/)[0],
      license_url: (license.match(/https?:\/\/\S+/) || [])[0] || null,
      attribution: get('署名文字'),
      public_use: get('公開網站'),
      sha256: (get('sha256') || '').replace(/`/g, ''),
    };
  }
  return { commit, byFile };
}

function licensesBlock(src, sources, ids, thisFile) {
  const dicts = {};
  for (const s of sources) {
    if (!ids.has(s.dict.id)) continue;
    const m = src.byFile[s.dict.file];
    dicts[s.dict.id] = {
      name: m.title, file: s.dict.file, license: m.license, license_url: m.license_url,
      attribution: m.attribution, public_use: m.public_use,
      public_ok: s.dict.public_ok, public_ok_reason: s.dict.public_ok_reason,
      sha256: s.sha256, sha256_ok: s.sha256 === m.sha256,
    };
  }
  return {
    source: 'database/sources/chhoetaigi/SOURCES.md',
    repository: 'https://github.com/ChhoeTaigi/ChhoeTaigiDatabase',
    commit: src.commit,
    site: 'ChhoeTaigi 找台語 https://chhoe.taigi.info/',
    this_file: thisFile,
    changes: '只取漢字、台羅讀音、華語釋義；去掉註記與標點；拆開斜線分隔的讀音與寫法；由讀音算出最後一個音節的韻腳與聲調；'
      + '沒有台文漢字欄的辭典只收華語翻譯逐字對得上讀音的詞；跨辭典合併去重並計數；由華語釋義整理出華語 → 台語對照。',
    dicts,
  };
}

const LICENSE_FULL = '本檔混合 CC BY-NC-SA 3.0 TW、CC BY-ND 3.0 TW、CC BY-SA 4.0、CC0 的資料，只供本機開發與研究，不可公開發布。';
const LICENSE_PUBLIC = '本檔改作自下列 public_ok 辭典，以 CC BY-SA 4.0 國際授權釋出（https://creativecommons.org/licenses/by-sa/4.0/deed.zh_TW）；'
  + '使用時須署名下列各辭典與 ChhoeTaigi 找台語、附授權連結、註明修改。iTaigi 部分為 CC0。';

/* ------------------------------------------------------------------ */
/* 輸出                                                                 */
/* ------------------------------------------------------------------ */

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function builtWith() {
  return {
    script: 'database/scripts/build-chhoetaigi-index.js',
    tailo_js_sha256: sha256File(TAILO_JS),
    tailo_ext_js_sha256: sha256File(TAILO_EXT_JS),
  };
}

function writeIndex(file, head, entries) {
  const parts = ['{', '"meta":' + JSON.stringify(head.meta) + ',', '"licenses":' + JSON.stringify(head.licenses) + ',', '"entries":['];
  entries.forEach((e, i) => parts.push(JSON.stringify(e) + (i < entries.length - 1 ? ',' : '')));
  parts.push(']}', '');
  fs.writeFileSync(file, parts.join('\n'));
}

function writeRhymes(file, doc) {
  const block = (obj) => {
    const keys = Object.keys(obj);
    return '{\n' + keys.map((k, i) => JSON.stringify(k) + ':' + JSON.stringify(obj[k]) + (i < keys.length - 1 ? ',' : '')).join('\n') + '\n}';
  };
  const text = '{\n"meta":' + JSON.stringify(doc.meta) + ',\n"licenses":' + JSON.stringify(doc.licenses)
    + ',\n"rhymes":' + block(doc.rhymes) + ',\n"zh2tw":' + block(doc.zh2tw) + '\n}\n';
  fs.writeFileSync(file, text);
}

function dictCounts(sources, entries) {
  const counts = {};
  for (const s of sources) {
    counts[s.dict.id] = { ...s.stat, rows_kept: 0, entries: 0, primary: 0, alt: 0, rhyme_ok: 0, aligned: 0 };
  }
  const rowsKept = new Map();
  for (const e of entries) {
    const c = counts[e.dict];
    c.entries++;
    if (e.alt) c.alt++; else c.primary++;
    if (e.last.rhyme) c.rhyme_ok++;
    if (e.aligned) c.aligned++;
    (rowsKept.get(e.dict) || rowsKept.set(e.dict, new Set()).get(e.dict)).add(e.id);
  }
  for (const [id, set] of rowsKept) counts[id].rows_kept = set.size;
  // 沒有漢字欄的辭典：翻譯裡找不到逐字對得上讀音的詞，也算沒有漢字
  for (const s of sources) {
    const c = counts[s.dict.id];
    if (!s.dict.han) c.no_han = c.rows - c.bad_rows - c.no_reading - c.rows_kept;
  }
  return counts;
}

const META_FIELDS = {
  index: {
    han: '漢字寫法（辭典原樣，去掉括號註記）', tailo: '台羅，辭典原本的寫法與分隔', syllables: '正規化小寫台羅音節',
    last: '最後一個音節 { rhyme（tailo-ext.js 的韻腳，認不得是 null）, tone（1–9）, neutral（輕聲） }',
    gloss_zh: '華語釋義（有的辭典才有）', dict: '辭典代號（見 licenses.dicts）', id: '辭典原本的 DictWordID',
    aligned: '漢字每個都是漢字且字數等於音節數', alt: '又音、異讀或第二種寫法', note: '辭典的讀音註記（白、文、替、泉、漳…）',
    han_from: 'gloss：辭典沒有台文漢字欄，漢字取自逐字對得上讀音的華語翻譯',
  },
  rhymes: {
    rhymes: '韻腳 → 聲調 → [{ han, tailo（正規化，輕聲用 --）, dicts（收錄的辭典）, n（合併的詞條筆數）, alt（只出現在又音）, note }]；'
      + `只收 1–${RHYME_MAX_SYLLABLES} 音節、整串漢字且字數等於音節數、最後一個音節不是輕聲的詞；依辭典數多到少排序（越多越常見）`,
    zh2tw: `華語詞 → 台語詞（最多 ${ZH_MAX_CANDIDATES} 個），dicts／n 是提供這組對應的辭典與筆數；只用主讀音、${ZH_MAX_SYLLABLES} 音節以內；品質限制見 build-chhoetaigi-index.js 開頭`,
  },
};

function main() {
  const src = readSourcesMd();
  for (const d of DICTS) if (!src.byFile[d.file]) throw new Error('SOURCES.md 沒有 ' + d.file);
  const sources = DICTS.map(readDict);
  for (const s of sources) {
    if (s.sha256 !== src.byFile[s.dict.file].sha256) console.warn(`警告：${s.dict.file} 的 sha256 與 SOURCES.md 不同`);
    if (s.stat.poj_only) console.warn(`警告：${s.dict.file} 有 ${s.stat.poj_only} 列只有白話字沒有台羅，已跳過（需要白話字轉台羅）`);
    if (s.stat.bad_rows) console.warn(`警告：${s.dict.file} 有 ${s.stat.bad_rows} 列欄數不對，已跳過`);
  }
  const allIds = new Set(DICTS.map((d) => d.id));
  const publicIds = new Set(DICTS.filter((d) => d.public_ok).map((d) => d.id));
  const built = builtWith();

  const full = buildEntries(sources, allIds);
  const fullCounts = dictCounts(sources, full);
  const lic = licensesBlock(src, sources, allIds, LICENSE_FULL);
  writeIndex(OUT_INDEX, { meta: { description: 'ChhoeTaigi 九本辭典的漢字＋台羅詞條，附最後一個音節的韻腳與聲調', built_with: built, fields: META_FIELDS.index, counts: fullCounts, entries: full.length }, licenses: lic }, full);

  const r = buildRhymes(full);
  writeRhymes(OUT_RHYMES, {
    meta: { description: 'ChhoeTaigi 韻腳表與華語 → 台語對照（全部辭典，只供本機）', built_with: built, fields: META_FIELDS.rhymes, items: r.items },
    licenses: lic, rhymes: r.rhymes, zh2tw: buildZh2tw(full),
  });

  const pub = buildEntries(sources, publicIds);
  const pr = buildRhymes(pub);
  writeRhymes(OUT_PUBLIC, {
    meta: { description: 'ChhoeTaigi 韻腳表與華語 → 台語對照（只含可公開的辭典）', built_with: built, fields: META_FIELDS.rhymes, items: pr.items, counts: dictCounts(sources.filter((s) => publicIds.has(s.dict.id)), pub) },
    licenses: licensesBlock(src, sources, publicIds, LICENSE_PUBLIC), rhymes: pr.rhymes, zh2tw: buildZh2tw(pub),
  });

  console.log('辭典       列數    無讀音  無漢字  詞條     又音    有韻腳   對齊');
  for (const [id, c] of Object.entries(fullCounts)) {
    console.log([id.padEnd(10), String(c.rows).padStart(6), String(c.no_reading).padStart(7), String(c.no_han).padStart(7),
      String(c.entries).padStart(8), String(c.alt).padStart(7), String(c.rhyme_ok).padStart(8), String(c.aligned).padStart(7)].join(' '));
  }
  console.log(`全部 ${full.length} 筆；韻腳表 ${r.items} 個詞；公開版 ${pub.length} 筆、${pr.items} 個詞`);
  for (const f of [OUT_INDEX, OUT_RHYMES, OUT_PUBLIC]) {
    const buf = fs.readFileSync(f);
    console.log(`${path.relative(path.join(DB, '..'), f)}: ${buf.length} bytes, gzip -9 ${zlib.gzipSync(buf, { level: 9 }).length} bytes`);
  }
}

module.exports = { parseCSV, cleanReading, readingKey, hanAlternatives, glossTerms, collectReadings, pairHanRow, pairGlossRow, buildRhymes, buildZh2tw, addToCharTable, DICTS };
if (require.main === module) main();
