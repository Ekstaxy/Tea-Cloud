/*
 * 演唱者字卡（/sing）的歌單：伺服器這一半（2026-12-06 使用者：「幫我多做一個網頁，是單純呈現字卡……在後台能編排順序以及數量」）。
 * 規格：CENTRAL-SPEC.md「演唱者字卡的歌單」。用在 api/sing.js（公開的 GET）與 api/admin.js（sing_* 四個動作、GET 帶 sing）。
 *
 * Key（store 會在正式環境以外加上環境前綴，見 store.js）：
 *   xb:sing        string（JSON），不過期：{ rev, updatedAt, order: [key], custom: { [id]: Song }, stage: { [at]: Song } }
 *                  沒有這個 key（還沒存過）→ 預設：書上的六首照順序（rev 0、updatedAt 0）。
 *                  後台「清空重新開始」不清它（RESET_KEYS 沒有它）：歌單是演出用的，和投影幕的歌、詞庫分開。
 *   xb:sing:lock   string，NX EX 5：改歌單的短鎖（讀→改→寫之間別的工作人員不會蓋掉；store 沒有 WATCH）。
 *                  拿不到 → 409「別的工作人員正在改」，按一次再試就好
 *
 * key 的寫法：
 *   book:B01…      書上的歌（js/sing-songs.js，不存進 Redis，讀的時候照 id 找）
 *   custom:<id>    我們自己的歌（id 是 [a-z0-9]{1,12}，伺服器給的 8 個字）
 *   stage:<at>     投影幕寫的歌（at 是那首中央歌的 at，毫秒）。加進來時把歌「抄」一份進 xb:sing.stage，
 *                  之後投影幕換歌、撤歌、清空重新開始都不會讓歌單少一首
 * order 決定「唱哪幾首、什麼順序」（最多 40 首）。從清單拿掉（sing_order 沒有它）時 custom／stage 的內容留著（可以再加回來）；
 * sing_remove 才真的刪掉內容。custom 最多 20 首、stage 最多 40 首（存著的，不管在不在清單裡）。
 *
 * Song（存的、給出去的都是這個形狀）：
 *   { title, role: '哥'|'妹'|null, lines: [{ han, tailo, join? }]（1–8 句）, translation: string（可以是 ''）, notes: [string],
 *     source?: object（書：{ book, part, no, pages }；投影幕：{ from: 'stage', reference, wordsUsed }）, at?: number（投影幕的歌才有） }
 *
 * ★ 一格一音的規則（頁面 /sing 要照這個對齊；這裡的 cellsOf／syllablesOf／alignOf 是唯一的寫法，頁面照抄同一套）：
 *   漢字（han）：只看漢字（\p{Script=Han}）。全形括號（）裡是襯字：一個括號剛好一個字，襯字也算一格。
 *     標點（，。、！？；：「」…）不算格、也不能放在括號裡。半形 ( ) 存檔前換成全形，空白拿掉。
 *   台羅（tailo）：空白、半形連字號（-、--）與各式連字號都是分隔；半形括號 ( ) 包住的音節是襯字的音。
 *     音節頭尾的標點（, . ! ? ; : 和全形的）不算。全形（）存檔前換成半形。大小寫照寫的（句首大寫），比對時不分大小寫。
 *   join（選填）：[k, …]（0 起算、不算括號、算襯字），第 k、k+1 格共用一個音節（今仔日唱成 Kiann-ji̍t）。和 js/meet-openers.js 一樣。
 *   規則：音節數 ＝ 格數 − join 的組數；而且照順序配好以後，襯字的格要配到括號裡的音節（（是）↔ (sī)），不是襯字的配到不是的。
 *   書上的六首都照這個規則（test/sing-api.test.js 檢查）。
 *
 * 我們自己的歌（sing_custom）的檢查：給工作人員看得懂、照著改得好的中文原因（PROBLEM 的 reason），每一個問題帶 field（title、
 * role、lines、han、tailo、join、translation、notes）與 line（第幾句，0 起算）。字型畫不出來的字只提醒（warnings），不擋。
 * 不雅詞：歌名、歌詞用 blockedTerm（文字模式），翻譯、注釋用 blockedInProse（和精靈寫的歌同一套）。
 *
 * 長度上限（LIMITS）照後台 4 KB 的請求算過：8 句（每句最多 24 個字、台羅最多 80 個字）、歌名 16 個字、翻譯 200 個字、
 * 注釋 12 條（每條 60 個字、全部 300 個字）全部寫滿，加上 action、id，一個請求還在 4 KB 以內（test/sing-api.test.js 算給你看）。
 *
 * 這個檔不載入 central.js（公開的 GET /api/sing 冷啟動要快，不用把寫歌的程式都載進來）：
 * 要讀投影幕的歌（findStageSong）、記後台紀錄（updateSing 的 logCommands）時，由 api/admin.js 把 central 的 key 與指令傳進來。
 */
'use strict';

const crypto = require('crypto');
const BOOK_SONGS = require('../../js/sing-songs.js');
const { blockedTerm, blockedInProse } = require('./blocklist.js');
const { unrenderable } = require('./glyphs.js');
const { syllableInfo } = require('./tailo-ext.js');

const KEY = { sing: 'xb:sing', lock: 'xb:sing:lock' };
const LOCK_S = 5;
const LIMITS = {
  lines: 8,          // 一首最多幾句（至少 1 句）
  cells: 12,         // 一句最多幾格（含襯字）
  hanChars: 24,      // 一句漢字欄最多幾個字（含括號、標點）
  tailoChars: 80,    // 一句台羅最多幾個字
  title: 16,
  translation: 200,
  notes: 12,
  noteChars: 60,
  notesTotal: 300,
  join: 3,           // 一句最多幾組合音
  order: 40,         // 清單最多幾首
  custom: 20,        // 我們自己的歌最多存幾首
  stage: 40,         // 投影幕的歌最多抄幾首
};
const ROLES = ['哥', '妹'];
const ROLE_NAME = { 哥: '採茶阿兄', 妹: '採茶姑娘' };
const CUSTOM_ID_RE = /^[a-z0-9]{1,12}$/;
const KEY_RE = /^(book|custom|stage):(.+)$/;
const HAN_RE = /^\p{Script=Han}$/u;
// 漢字欄可以有的標點（不算格）
const HAN_PUNCT_RE = /^[，。、！？；：「」『』…—～·．,.!?;:~\-]$/u;
// 台羅音節頭尾可以帶的標點（不算音節）
const TAILO_EDGE_RE = /^[,.!?;:，。！？；：、「」"']+|[,.!?;:，。！？；：、「」"']+$/gu;
// 台羅的分隔：空白、半形連字號（含輕聲的 --）、各式連字號／破折號（同 lib/spirit/tailo-ext.js）
const TAILO_SEP_RE = /[\s\-‐-―]+/;

const BOOK_KEYS = BOOK_SONGS.SONGS.map((s) => s.id);

/* ---------- 一格一音（頁面照抄同一套） ---------- */

/** 漢字欄的正規化：NFC、拿掉空白、半形括號換成全形 */
function normHan(s) {
  return String(s == null ? '' : s).normalize('NFC').replace(/\s+/gu, '').replace(/\(/g, '（').replace(/\)/g, '）');
}
/** 台羅欄的正規化：NFC、全形括號換成半形、空白收成一個、頭尾空白拿掉 */
function normTailo(s) {
  return String(s == null ? '' : s).normalize('NFC').replace(/（/g, '(').replace(/）/g, ')').replace(/\s+/gu, ' ').trim();
}

/**
 * 漢字 → { cells: [{ ch, pad }], bad?: 第一個不能用的字, badPad?: true（括號不是剛好包一個字） }
 * cells 只有漢字（襯字 pad: true）；標點跳過
 */
function cellsOf(han) {
  const chars = Array.from(normHan(han));
  const cells = [];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (c === '（') {
      if (!HAN_RE.test(chars[i + 1] || '') || chars[i + 2] !== '）') return { cells, badPad: true };
      cells.push({ ch: chars[i + 1], pad: true });
      i += 2;
    } else if (c === '）') {
      return { cells, badPad: true };
    } else if (HAN_RE.test(c)) {
      cells.push({ ch: c, pad: false });
    } else if (!HAN_PUNCT_RE.test(c)) {
      return { cells, bad: c };
    }
  }
  return { cells };
}

/**
 * 台羅 → { syllables: [{ text, pad }], bad?: 拼法不對的那個, badPad?: true（括號沒有配好） }
 * text 是照寫的（大小寫、調號都不動），頭尾的標點與括號拿掉
 */
function syllablesOf(tailo) {
  const out = [];
  let depth = 0;
  for (const raw of normTailo(tailo).split(TAILO_SEP_RE)) {
    let t = raw.replace(TAILO_EDGE_RE, '');
    if (!t) continue;
    let open = 0, close = 0;
    while (t.startsWith('(')) { open++; t = t.slice(1); }
    while (t.endsWith(')')) { close++; t = t.slice(0, -1); }
    t = t.replace(TAILO_EDGE_RE, '');
    if (/[()]/.test(t) || open > 1 || close > 1) return { syllables: out, badPad: true };
    depth += open;
    if (depth > 1) return { syllables: out, badPad: true };
    if (!t) return { syllables: out, badPad: true };
    if (!syllableInfo(t) && !syllableInfo(t.toLowerCase())) return { syllables: out, bad: t };
    out.push({ text: t, pad: depth > 0 });
    depth -= close;
    if (depth < 0) return { syllables: out, badPad: true };
  }
  if (depth !== 0) return { syllables: out, badPad: true };
  return { syllables: out };
}

/** join 正規化：沒有 → []；不是整數陣列 → null */
function joinOf(join) {
  if (join === undefined || join === null) return [];
  if (!Array.isArray(join) || !join.every((k) => Number.isInteger(k))) return null;
  return [...new Set(join)].sort((a, b) => a - b);
}

/**
 * 一句的格與音節怎麼配：→ { ok, cells, syllables, need（應該有幾個音節）, map: 每一格配到第幾個音節, padMismatch?: 第幾格 }
 * join 已經正規化（joinOf）
 */
function alignOf(cells, syllables, join) {
  const j = join || [];
  const need = cells.length - j.length;
  const map = [];
  let s = -1;
  for (let i = 0; i < cells.length; i++) {
    if (!j.includes(i - 1)) s++;
    map.push(s);
  }
  if (syllables.length !== need) return { ok: false, cells, syllables, need, map };
  for (let i = 0; i < cells.length; i++) {
    if (cells[i].pad !== syllables[map[i]].pad) return { ok: false, cells, syllables, need, map, padMismatch: i };
  }
  return { ok: true, cells, syllables, need, map };
}

/* ---------- 檢查一首歌 ---------- */

const lineName = (i) => `第 ${i + 1} 句`;
const len = (s) => Array.from(s).length;

/** 不雅詞（歌名、歌詞：文字模式；翻譯、注釋：白話）→ 碰到的字詞｜null */
function blockedLyric(text) {
  return text ? blockedTerm(text) : null;
}

/**
 * 一首歌（後台送來的，或投影幕的抄本）→ { song（正規化好的）, problems: [{ field, line?, reason }], warnings: [string] }
 * problems 是空的才能存。opts.kind：'custom'（預設）｜'stage'（投影幕的歌：沒有注釋也可以、歌名可以空著）
 */
function validateSong(input, opts) {
  const kind = (opts && opts.kind) || 'custom';
  const problems = [];
  const warnings = [];
  const bad = (field, reason, line) => problems.push(Object.assign({ field, reason }, line === undefined ? {} : { line }));
  const v = input && typeof input === 'object' && !Array.isArray(input) ? input : {};

  // 歌名
  const title = typeof v.title === 'string' ? v.title.normalize('NFC').replace(/\s+/gu, '') : '';
  if (v.title !== undefined && typeof v.title !== 'string') bad('title', '歌名要是文字');
  else if (!title && kind === 'custom') bad('title', '請寫歌名');
  else if (len(title) > LIMITS.title) bad('title', `歌名最多 ${LIMITS.title} 個字`);
  else if (title && !Array.from(title).every((c) => HAN_RE.test(c) || HAN_PUNCT_RE.test(c) || c === '（' || c === '）')) bad('title', '歌名只能寫漢字和標點');
  else if (title && !Array.from(title).some((c) => HAN_RE.test(c))) bad('title', '歌名至少要有一個漢字');
  else {
    const hit = blockedLyric(title);
    if (hit) bad('title', `歌名有不能上投影幕的字詞「${hit}」`);
  }

  // 誰唱
  let role = null;
  if (v.role === undefined || v.role === null || v.role === '') role = null;
  else if (ROLES.includes(v.role)) role = v.role;
  else bad('role', '誰唱只能選採茶姑娘、採茶阿兄或不指定');

  // 歌詞
  const lines = [];
  if (!Array.isArray(v.lines) || !v.lines.length) bad('lines', '至少要有一句歌詞');
  else if (v.lines.length > LIMITS.lines) bad('lines', `一首最多 ${LIMITS.lines} 句`);
  else {
    v.lines.forEach((raw, i) => {
      const l = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      const han = typeof l.han === 'string' ? normHan(l.han) : '';
      const tailo = typeof l.tailo === 'string' ? normTailo(l.tailo) : '';
      const join = joinOf(l.join);
      const line = { han, tailo };
      if (join && join.length) line.join = join;
      lines.push(line);
      if (!han) return bad('han', `${lineName(i)}還沒寫漢字`, i);
      if (len(han) > LIMITS.hanChars) return bad('han', `${lineName(i)}太長了（漢字欄最多 ${LIMITS.hanChars} 個字，含括號和標點）`, i);
      const c = cellsOf(han);
      if (c.bad) return bad('han', `${lineName(i)}只能寫漢字和標點（看到「${c.bad}」）`, i);
      if (c.badPad) return bad('han', `${lineName(i)}的襯字要寫成（是）這樣：一個括號裡剛好一個字`, i);
      if (!c.cells.length) return bad('han', `${lineName(i)}還沒寫漢字`, i);
      if (c.cells.length > LIMITS.cells) return bad('han', `${lineName(i)}有 ${c.cells.length} 個字，最多 ${LIMITS.cells} 個（含襯字）`, i);
      const hit = blockedLyric(han) || blockedLyric(c.cells.map((x) => x.ch).join(''));
      if (hit) return bad('han', `${lineName(i)}有不能上投影幕的字詞「${hit}」`, i);
      if (!tailo) return bad('tailo', `${lineName(i)}還沒寫台羅`, i);
      if (len(tailo) > LIMITS.tailoChars) return bad('tailo', `${lineName(i)}的台羅太長了（最多 ${LIMITS.tailoChars} 個字）`, i);
      const s = syllablesOf(tailo);
      if (s.bad) return bad('tailo', `${lineName(i)}的台羅「${s.bad}」拼法不對（例：tsit、bô、tê-suann）`, i);
      if (s.badPad) return bad('tailo', `${lineName(i)}的台羅括號沒配好：襯字的音寫成 (sī) 這樣，一個括號一個音節`, i);
      if (join === null) return bad('join', `${lineName(i)}的合音（join）格式不對`, i);
      if (join.length > LIMITS.join || join.some((k, n) => k < 0 || k >= c.cells.length - 1 || (n && join[n - 1] === k - 1))) {
        return bad('join', `${lineName(i)}的合音（join）位置不對`, i);
      }
      const a = alignOf(c.cells, s.syllables, join);
      if (a.syllables.length !== a.need) {
        return bad('tailo', `${lineName(i)}有 ${c.cells.length} 個字（含襯字），台羅有 ${s.syllables.length} 個音節：一個字配一個音節，要一樣多` +
          (join.length ? `（合音 ${join.length} 組，所以要 ${a.need} 個）` : ''), i);
      }
      if (a.padMismatch !== undefined) {
        const cell = c.cells[a.padMismatch];
        return bad('tailo', cell.pad
          ? `${lineName(i)}的襯字（${cell.ch}）在台羅也要用括號，例如 (sī)`
          : `${lineName(i)}的台羅「${s.syllables[a.map[a.padMismatch]].text}」有括號，但對到的「${cell.ch}」不是襯字：漢字那邊也要用括號`, i);
      }
      return undefined;
    });
  }

  // 翻譯
  const translation = typeof v.translation === 'string' ? v.translation.normalize('NFC').trim() : '';
  if (v.translation !== undefined && v.translation !== null && typeof v.translation !== 'string') bad('translation', '翻譯要是文字');
  else if (len(translation) > LIMITS.translation) bad('translation', `翻譯最多 ${LIMITS.translation} 個字`);
  else {
    const hit = translation && blockedInProse(translation);
    if (hit) bad('translation', `翻譯有不能上投影幕的字詞「${hit}」`);
  }

  // 注釋
  let notes = [];
  if (v.notes !== undefined && v.notes !== null && !(Array.isArray(v.notes) && v.notes.every((n) => typeof n === 'string'))) bad('notes', '注釋要是一條一條的文字');
  else {
    notes = (v.notes || []).map((n) => n.normalize('NFC').replace(/\s+/gu, ' ').trim()).filter(Boolean);
    if (notes.length > LIMITS.notes) bad('notes', `注釋最多 ${LIMITS.notes} 條`);
    else if (notes.some((n) => len(n) > LIMITS.noteChars)) bad('notes', `注釋一條最多 ${LIMITS.noteChars} 個字（第 ${notes.findIndex((n) => len(n) > LIMITS.noteChars) + 1} 條太長）`);
    else if (notes.reduce((t, n) => t + len(n), 0) > LIMITS.notesTotal) bad('notes', `注釋全部加起來最多 ${LIMITS.notesTotal} 個字`);
    else {
      for (const n of notes) {
        const hit = blockedInProse(n);
        if (hit) { bad('notes', `注釋有不能上投影幕的字詞「${hit}」`); break; }
      }
    }
  }

  // 字型畫不出來的字：只提醒
  const missing = unrenderable([title, ...lines.map((l) => l.han), translation, ...notes].join(''));
  if (missing.length) warnings.push(`「${missing.join('')}」在有些手機或螢幕上可能顯示不出來（變成方框），可以換個寫法`);

  const song = { title, role, lines, translation, notes };
  return { song, problems, warnings };
}

/* ---------- 歌單 ---------- */

function parse(raw) {
  if (raw == null) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

/** key → 'book'｜'custom'｜'stage'｜null（格式不對） */
function kindOf(key) {
  const m = typeof key === 'string' ? key.match(KEY_RE) : null;
  if (!m) return null;
  if (m[1] === 'book') return BOOK_KEYS.includes(key) ? 'book' : null;
  if (m[1] === 'custom') return CUSTOM_ID_RE.test(m[2]) ? 'custom' : null;
  return /^[1-9]\d{0,15}$/.test(m[2]) ? 'stage' : null;
}
const idOf = (key) => key.slice(key.indexOf(':') + 1);

/** 書上的一首 → Song（照 js/sing-songs.js，不動字） */
function bookSong(key) {
  const s = BOOK_SONGS.byId(key);
  if (!s) return null;
  return {
    title: s.title,
    role: s.role,
    lines: s.lines.map((l) => Object.assign({ han: l.han, tailo: l.tailo }, Array.isArray(l.join) ? { join: l.join.slice() } : {})),
    translation: s.translation,
    notes: s.notes.slice(),
    source: Object.assign({}, s.source),
  };
}

function defaultState() {
  return { rev: 0, updatedAt: 0, order: BOOK_KEYS.slice(), custom: {}, stage: {} };
}

/** 存著的 Song 看起來對不對（存之前檢查過；這裡只防壞掉的資料） */
function songLike(s) {
  return Boolean(s && typeof s === 'object' && Array.isArray(s.lines) && s.lines.length &&
    s.lines.every((l) => l && typeof l.han === 'string' && typeof l.tailo === 'string'));
}

/** xb:sing 的原始字串 → 狀態（沒有、壞掉 → 預設；order 裡找不到的 key 拿掉、重複的只留第一個） */
function stateOf(raw) {
  const v = parse(raw);
  if (!v || typeof v !== 'object' || !Array.isArray(v.order)) return defaultState();
  const custom = {};
  const stage = {};
  if (v.custom && typeof v.custom === 'object') {
    for (const [id, s] of Object.entries(v.custom)) if (CUSTOM_ID_RE.test(id) && songLike(s)) custom[id] = s;
  }
  if (v.stage && typeof v.stage === 'object') {
    for (const [at, s] of Object.entries(v.stage)) if (kindOf('stage:' + at) && songLike(s)) stage[at] = s;
  }
  const state = { rev: Number.isInteger(v.rev) && v.rev >= 0 ? v.rev : 0, updatedAt: Number(v.updatedAt) || 0, order: [], custom, stage };
  for (const k of v.order) if (!state.order.includes(k) && has(state, k) && state.order.length < LIMITS.order) state.order.push(k);
  return state;
}

/** 這個 key 找得到歌嗎 */
function has(state, key) {
  const kind = kindOf(key);
  if (kind === 'book') return true;
  if (kind === 'custom') return Object.prototype.hasOwnProperty.call(state.custom, idOf(key));
  if (kind === 'stage') return Object.prototype.hasOwnProperty.call(state.stage, idOf(key));
  return false;
}

function songOf(state, key) {
  const kind = kindOf(key);
  if (kind === 'book') return bookSong(key);
  if (kind === 'custom') return state.custom[idOf(key)] || null;
  if (kind === 'stage') return state.stage[idOf(key)] || null;
  return null;
}

/** 清單照順序 → [{ key, kind, song }] */
function itemsOf(state) {
  const out = [];
  for (const key of state.order) {
    const song = songOf(state, key);
    if (song) out.push({ key, kind: kindOf(key), song });
  }
  return out;
}

/** GET /api/sing 的回應 */
function publicSing(state) {
  return { rev: state.rev, updatedAt: state.updatedAt, items: itemsOf(state) };
}

/** GET /api/admin 的 sing：存著的全部＋書上的六首（後台不用另外載入 js/sing-songs.js）＋上限 */
function adminSing(state) {
  return {
    rev: state.rev,
    updatedAt: state.updatedAt,
    order: state.order.slice(),
    custom: state.custom,
    stage: state.stage,
    book: BOOK_KEYS.map((key) => ({ key, no: idOf(key), song: bookSong(key) })),
    limits: LIMITS,
  };
}

/** 讀歌單（1 個 Redis 指令） */
async function readSing(store) {
  return stateOf(await store.get(KEY.sing));
}

/**
 * 改歌單：拿短鎖（SET NX EX 5）→ 讀 → change(state)（同步的純函式）→ 寫（SET xb:sing＋後台紀錄＋放鎖，一個 MULTI）。
 * change 回 { next?（新的 { order, custom, stage }）, error?, log?（後台紀錄那一筆）, …其他照樣回傳 }；沒有 next 就不寫（放鎖）。
 * 寫的時候 rev 加一、updatedAt 是 now。opts.logCommands：entry → 指令（api/admin.js 給 central.adminLogCommands）
 * → { busy: true }（拿不到鎖）｜change 的回傳＋{ state（寫完的，或沒寫時讀到的） }。Redis 出錯照樣丟出去（先試著放鎖）
 */
async function updateSing(store, now, change, opts) {
  const logCommands = (opts && opts.logCommands) || (() => []);
  const got = await store.set(KEY.lock, String(now), { nx: true, ex: LOCK_S });
  if (got !== 'OK') return { busy: true };
  try {
    const state = await readSing(store);
    const out = change(state) || {};
    if (!out.next) {
      await store.del(KEY.lock);
      return Object.assign({}, out, { state });
    }
    const next = { rev: state.rev + 1, updatedAt: now, order: out.next.order, custom: out.next.custom, stage: out.next.stage };
    const cmds = [['set', KEY.sing, JSON.stringify(next)]];
    if (out.log) cmds.push(...logCommands(Object.assign({}, out.log, { at: now })));
    cmds.push(['del', KEY.lock]);
    await store.batch(cmds, { atomic: true });
    return Object.assign({}, out, { state: next });
  } catch (err) {
    await store.del(KEY.lock).catch(() => {});
    throw err;
  }
}

/* ---------- 四個動作（純函式：state → { next } | { error }） ---------- */

const copy = (state) => ({ order: state.order.slice(), custom: Object.assign({}, state.custom), stage: Object.assign({}, state.stage) });

/**
 * 排順序、決定唱哪幾首：keys 是完整的新清單。
 * → { next } | { error: 'keys'（不是字串陣列）｜'many'（超過 40）｜'dup'｜'unknown'（格式不對或找不到）, key? }
 */
function setOrder(state, keys) {
  if (!Array.isArray(keys) || !keys.every((k) => typeof k === 'string')) return { error: 'keys' };
  if (keys.length > LIMITS.order) return { error: 'many' };
  const seen = new Set();
  for (const k of keys) {
    if (seen.has(k)) return { error: 'dup', key: k };
    seen.add(k);
    if (!has(state, k)) return { error: 'unknown', key: k };
  }
  const next = copy(state);
  next.order = keys.slice();
  return { next };
}

/**
 * 投影幕的一首（central 的 { song, at, reference, wordsUsed }）→ 抄本 Song（不檢查）
 */
function stageCopy(c, role) {
  const s = c.song || {};
  return {
    title: typeof s.title === 'string' ? s.title : '',
    role: ROLES.includes(role) ? role : null,
    lines: (Array.isArray(s.lines) ? s.lines : []).map((l) => ({ han: String((l && l.han) || ''), tailo: String((l && l.tailo) || '') })),
    translation: typeof s.translation === 'string' ? s.translation : '',
    notes: [],
  };
}

/**
 * 把投影幕的一首加進清單（最後面）。entry：投影幕的那一首（已經抄過、在 state.stage 裡的話可以是 null）
 * role：'哥'｜'妹'｜null（不指定）｜undefined（沒說）。已經抄過、拿掉後再加回來時，有說誰唱（含 null）就照新的改，沒說就照舊
 * （2026-12-06 使用者：「那兩首我必須要能從生成的以往相褒歌中給」——後台從以往的歌挑、每首選誰唱）
 * → { next, key, copied } | { key, already: true }（已經在清單裡，不用寫）| { error: 'gone'｜'full'｜'stageFull'｜'invalid', problems? }
 */
function addStage(state, at, entry, role) {
  const key = 'stage:' + at;
  if (state.order.includes(key)) return { key, already: true };
  if (state.order.length >= LIMITS.order) return { error: 'full' };
  const next = copy(state);
  let copied = false;
  if (has(state, key)) {
    if (role !== undefined) next.stage[String(at)] = Object.assign({}, next.stage[String(at)], { role: ROLES.includes(role) ? role : null });
  } else {
    if (!entry) return { error: 'gone' };
    if (Object.keys(state.stage).length >= LIMITS.stage) return { error: 'stageFull' };
    const v = validateSong(stageCopy(entry, role), { kind: 'stage' });
    if (v.problems.length) return { error: 'invalid', problems: v.problems };
    next.stage[String(at)] = Object.assign(v.song, {
      source: { from: 'stage', reference: (entry.reference && entry.reference.title) || null,
        wordsUsed: (Array.isArray(entry.wordsUsed) ? entry.wordsUsed : []).map((w) => (typeof w === 'string' ? w : w && w.han)).filter(Boolean).slice(0, 12) },
      at,
    });
    copied = true;
  }
  next.order.push(key);
  return { next, key, copied };
}

/** 新的自己的歌的 id：8 個 [a-z0-9]，不和存著的重複 */
function newCustomId(state) {
  for (;;) {
    const id = BigInt('0x' + crypto.randomBytes(8).toString('hex')).toString(36).slice(0, 8).padStart(8, '0');
    if (!Object.prototype.hasOwnProperty.call(state.custom, id)) return id;
  }
}

/**
 * 新增（沒有 id：給新 id、加在清單最後面）或修改（有 id：清單的位置不動）我們自己的歌。song 已經檢查好（validateSong 的 song）
 * → { next, id, key, created } | { error: 'notFound'｜'full'｜'customFull' }
 */
function upsertCustom(state, id, song, makeId) {
  const next = copy(state);
  if (id !== undefined && id !== null) {
    if (!Object.prototype.hasOwnProperty.call(state.custom, id)) return { error: 'notFound' };
    next.custom[id] = song;
    return { next, id, key: 'custom:' + id, created: false };
  }
  if (Object.keys(state.custom).length >= LIMITS.custom) return { error: 'customFull' };
  if (state.order.length >= LIMITS.order) return { error: 'full' };
  const nid = (makeId || newCustomId)(state);
  next.custom[nid] = song;
  next.order.push('custom:' + nid);
  return { next, id: nid, key: 'custom:' + nid, created: true };
}

/**
 * 刪掉一首：從清單拿掉；自己的歌、投影幕的抄本連內容一起刪（書上的歌之後還可以再加回來）
 * → { next, key, kind } | { error: 'key'（格式不對）｜'notFound' }
 */
function removeKey(state, key) {
  const kind = kindOf(key);
  if (!kind) return { error: 'key' };
  const inOrder = state.order.includes(key);
  if (!inOrder && (kind === 'book' || !has(state, key))) return { error: 'notFound' };
  const next = copy(state);
  next.order = next.order.filter((k) => k !== key);
  if (kind === 'custom') delete next.custom[idOf(key)];
  if (kind === 'stage') delete next.stage[idOf(key)];
  return { next, key, kind };
}

/**
 * 投影幕的一首：目前這首、輪流的 recent、archive（最新的 500 首，先找前 200 首）裡 at 一樣的那一首；找不到 → null。
 * keys：central 的 KEY（central、recent、archive）
 */
async function findStageSong(store, at, keys) {
  const [cRaw, rRaw] = await store.mget(keys.central, keys.recent);
  const c = parse(cRaw);
  if (c && c.at === at && c.song) return c;
  const recent = parse(rRaw);
  const r = Array.isArray(recent) ? recent.find((x) => x && x.at === at && x.song) : null;
  if (r) return r;
  for (const [a, b] of [[0, 199], [200, 499]]) {
    const list = await store.lrange(keys.archive, a, b);
    for (const raw of list || []) {
      const x = parse(raw);
      if (x && x.at === at && x.song) return x;
    }
    if (!list || list.length < b - a + 1) break;
  }
  return null;
}

module.exports = {
  KEY, LOCK_S, LIMITS, ROLES, ROLE_NAME, BOOK_KEYS,
  normHan, normTailo, cellsOf, syllablesOf, joinOf, alignOf, validateSong,
  kindOf, bookSong, defaultState, stateOf, itemsOf, publicSing, adminSing, readSing, updateSing,
  setOrder, stageCopy, addStage, newCustomId, upsertCustom, removeKey, findStageSong,
};
