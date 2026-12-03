/*
 * 篩歌：觀眾的答案 → 條件 → 候選傳統歌（純函式）。
 */
'use strict';

const { QUESTIONS, chipOf } = require('../../js/spirit-questions.js');
const { blockedTerm } = require('./blocklist.js');
const { songShown } = require('./glyphs.js');

const MAX_ANSWER_CHARS = 40;
// 觀眾（手機）的每個答案最多幾個字（空白不算）；選項最長 6 個字（照顧家人的人、16–24 歲…），碰不到
const VISITOR_ANSWER_CHARS = 10;
const MIN_ANSWERS = 3;
const MAX_RECENT = 10;
// 候選歌幾首（compose.js 用這個數）：越少第一則訊息越短、精靈回得越快；6 首裡留 1 首給不同類型的歌
const DEFAULT_LIMIT = 6;
const HAN_RE = /\p{Script=Han}/gu;

function own(obj, key) {
  return obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

// 答案會放進使用者訊息的「…」裡：換行、tab 與其他控制／格式字元換成空白（才開不了新的一行、假裝成標題），
// 引號「」『』拿掉（才關不掉引號）
const CONTROL_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const QUOTE_RE = /[「」『』]/g;

function oneLine(v) {
  return v.replace(CONTROL_RE, ' ').replace(QUOTE_RE, '').replace(/\s+/g, ' ').trim();
}

/** 一個答案 → 單行、去頭尾空白、最多 40 字 */
function cleanText(v) {
  return Array.from(oneLine(v)).slice(0, MAX_ANSWER_CHARS).join('').trim();
}

/**
 * 觀眾的答案有沒有不能收的（手機用；實驗室不限）→ null，或 { code, question（題目 id）, max? }：
 *   answer_too_long  空白以外超過 10 個字（不截短，請觀眾自己改）
 *   blocked_answer   碰到不雅詞名單（blocklist.js 的觀眾模式：拆字、注音、符號、英文、簡體都看）
 * env：讀 SPIRIT_BLOCKED_WORDS，預設 process.env
 */
function answerProblem(raw, env) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  for (const q of QUESTIONS) {
    const v = own(raw, q.id);
    if (typeof v !== 'string') continue;
    const t = oneLine(v);
    if (Array.from(t.replace(/\s/g, '')).length > VISITOR_ANSWER_CHARS) return { code: 'answer_too_long', question: q.id, max: VISITOR_ANSWER_CHARS };
    if (t && blockedTerm(t, env, { mode: 'visitor' })) return { code: 'blocked_answer', question: q.id };
  }
  return null;
}

/** 請求裡的 answers → { 題目 id: 單行、去頭尾空白、最多 40 字 }；鍵依題目順序，未知的 id 與空答案丟掉 */
function cleanAnswers(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const q of QUESTIONS) {
    const v = own(raw, q.id);
    if (typeof v !== 'string') continue;
    const t = cleanText(v);
    if (t) out[q.id] = t;
  }
  return out;
}

/** 請求裡的 recent → 最多 10 個不重複的歌 id */
function cleanRecent(raw) {
  if (!Array.isArray(raw)) return [];
  const ids = raw.filter((x) => typeof x === 'string' && /^[a-z0-9-]{1,40}$/.test(x));
  return [...new Set(ids)].slice(0, MAX_RECENT);
}

/**
 * 答案 → 條件：{ moods: {歡喜: 2}, types: {…}, age, job, voice, free: [自己寫的答案], words: [所有答案], seed }
 * age／job／voice 依題目順序後蓋前，所以直接回答的「年紀」會蓋過「身分」推出來的年紀。
 */
function conditionFrom(answers) {
  const c = { moods: {}, types: {}, age: null, job: null, voice: null, free: [], words: [], seed: JSON.stringify(answers || {}) };
  for (const q of QUESTIONS) {
    const a = own(answers, q.id);
    if (typeof a !== 'string' || !a.trim()) continue;
    c.words.push(a.trim());
    const ch = chipOf(q.id, a);
    if (!ch) { c.free.push(a.trim()); continue; }
    const t = ch.tags || {};
    for (const m of t.moods || []) c.moods[m] = (c.moods[m] || 0) + 1;
    for (const ty of t.types || []) c.types[ty] = (c.types[ty] || 0) + 1;
    if (t.age) c.age = t.age;
    if (t.job) c.job = t.job;
    if (t.voice) c.voice = t.voice;
  }
  return c;
}

/** 32 位元 FNV-1a */
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function imageryHits(imagery, words) {
  const chars = new Set((words.join('').match(HAN_RE) || []));
  let n = 0;
  for (const item of imagery || []) {
    if ((String(item).match(HAN_RE) || []).some((ch) => chars.has(ch))) n++;
  }
  return n;
}

/** 一首歌對這個條件的分數；同一個標籤被幾個答案選到就加幾次 */
function scoreSong(song, c, recent) {
  const t = song.tags || {};
  let s = 0;
  for (const ty of t.types || []) s += 3 * (c.types[ty] || 0);
  for (const m of t.moods || []) s += 2 * (c.moods[m] || 0);
  if (c.age && t.persona_age === c.age) s += 2;
  if (c.job && t.job !== '不明' && t.job === c.job) s += 2;
  if (c.voice && t.voice === c.voice) s += 1;
  if (song.region === '坪林') s += 1;   // 活動在坪林
  s += Math.min(2, imageryHits(t.imagery, c.words));
  if (recent && recent.has(song.id)) s -= 100;
  return s;
}

/**
 * scoreSong 的每一項加分（給精靈實驗室看分數怎麼來的）：
 * { types, moods, age, job, voice, region, imagery, recent, total }；total 一定等於 scoreSong（測試會比對）
 */
function scoreParts(song, c, recent) {
  const t = song.tags || {};
  const p = { types: 0, moods: 0, age: 0, job: 0, voice: 0, region: 0, imagery: 0, recent: 0 };
  for (const ty of t.types || []) p.types += 3 * (c.types[ty] || 0);
  for (const m of t.moods || []) p.moods += 2 * (c.moods[m] || 0);
  if (c.age && t.persona_age === c.age) p.age = 2;
  if (c.job && t.job !== '不明' && t.job === c.job) p.job = 2;
  if (c.voice && t.voice === c.voice) p.voice = 1;
  if (song.region === '坪林') p.region = 1;
  p.imagery = Math.min(2, imageryHits(t.imagery, c.words));
  if (recent && recent.has(song.id)) p.recent = -100;
  p.total = Object.values(p).reduce((a, b) => a + b, 0);
  return p;
}

function firstLine(song) {
  const st = (song.stanzas || [])[0] || [];
  return st[0] ? st[0].han : '';
}

/**
 * 這次最主要的類型：條件裡次數最多的類型（同次數時取排前面的歌比較多的那個）；
 * 條件沒有類型時，取排前面的歌最常見的類型。都沒有回傳 null。
 */
function topType(condition, top) {
  const inTop = {};
  for (const s of top) for (const ty of s.tags.types || []) inTop[ty] = (inTop[ty] || 0) + 1;
  const counts = condition.types || {};
  const pool = Object.keys(counts).length ? Object.keys(counts) : Object.keys(inTop);
  if (!pool.length) return null;
  const best = Math.max(...pool.map((k) => counts[k] || 0));
  return pool.filter((k) => (counts[k] || 0) === best).sort((a, b) => (inTop[b] || 0) - (inTop[a] || 0))[0];
}

/**
 * 候選歌（opts.limit 首，預設 DEFAULT_LIMIT）：分數高的在前，同分以答案為種子打散；同一首歌收在兩本書時只留一首。
 * 留 opts.diverse 個位子（預設每 5 首留 1 個，至少 1 個）給「不是最主要類型」裡分數最高的歌（例如答案以愛情為主時的勞動歌），
 * 讓精靈也看得到不同的起興；這幾首照分數排在後面。
 * 手機會顯示參考歌的歌名、第一段與整首的翻譯：裡面有字型畫不出來的字（glyphs.js）的歌不用。
 */
function candidates(songs, condition, opts) {
  const o = opts || {};
  const limit = o.limit || DEFAULT_LIMIT;
  const diverse = Math.min(o.diverse === undefined ? Math.max(1, Math.floor(limit / 5)) : o.diverse, Math.max(0, limit - 1));
  const recent = new Set(o.recent || []);
  const seed = condition.seed || '';
  const ranked = (songs || [])
    .filter((s) => s.tags && s.tags.reference_ok === true && songShown(s, 0))
    .map((s) => ({ s, score: scoreSong(s, condition, recent), tie: fnv1a(seed + '|' + s.id) }))
    .sort((a, b) => b.score - a.score || a.tie - b.tie);
  // 去掉兩本書重複的歌，保留排名順序
  const unique = [];
  const seen = new Set();
  for (const r of ranked) {
    const keys = [r.s.tags.summary, firstLine(r.s)].filter(Boolean);
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    unique.push(r.s);
  }
  const main = unique.slice(0, limit);
  const ty = diverse ? topType(condition, main) : null;
  if (!ty) return main;
  const others = unique.filter((s) => !recent.has(s.id) && !(s.tags.types || []).includes(ty));
  const picked = new Set(others.slice(0, diverse));
  const out = [];
  for (const s of unique) {
    if (out.length >= limit) break;
    // 前 limit − 已挑的不同類型 個位子照分數，剩下的給不同類型的歌
    if (picked.has(s) || out.filter((x) => !picked.has(x)).length < limit - picked.size) out.push(s);
  }
  return out;
}

module.exports = {
  MIN_ANSWERS, VISITOR_ANSWER_CHARS, DEFAULT_LIMIT,
  cleanAnswers, answerProblem, cleanRecent, conditionFrom, candidates, scoreSong, scoreParts, fnv1a, topType,
};
