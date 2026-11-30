/*
 * 中央詞庫與投影端的歌（第三階段，CENTRAL-SPEC.md）。
 * 所有 Redis 存取都經過 lib/spirit/store.js 的 store；這裡只存觀眾選上傳的那一個詞與時間，
 * 不存表單答案、IP、年紀、性別。
 *
 * Key（store 會在正式環境以外加上環境前綴，見 store.js）：
 *   xb:offer:<offerId>   string（JSON），EX 3600：/api/spirit 給的 3 個詞；上傳一次後刪除
 *   xb:words             list：上傳的詞 {"han","tailo","mandarin","at"}（JSON），新的在前，最多 500 個
 *   xb:words:total       counter：累計上傳數
 *   xb:words:rev         counter：詞庫的版本，送上一個詞或工作人員拿掉一個詞就加一（投影端靠它分辨 CDN 的舊快取）
 *   xb:wordfreq          sorted set：詞（han）→ 次數
 *   xb:words:pending     list：送上來、還沒寫進中央歌的詞（只存漢字），新的在前，最多 30 筆；
 *                        同一個詞可以有好幾筆（讀的時候去重、留最早的位置），寫進歌裡就整個 LREM 掉
 *   xb:central           string（JSON）：目前投影的歌 { song, wordsUsed, reference: {id,title}, at, startedAt, n }
 *   xb:central:recent    string（JSON）：目前這首之前的幾首（投影端輪流顯示），新的在前，最多 9 首
 *   xb:central:history   list：過去的中央歌（只存四句漢字與時間），最多 50 首
 *   xb:central:lock      string，NX EX 150：生成鎖
 *   xb:central:fail      string（JSON），EX 3600：上次寫失敗 { fails（連續失敗幾次）, n（下次輪到第幾首參考歌）, at, until,
 *                        blame（詞 → 連續被怪幾次）, solo（下一次只要求最舊的一個詞） }；until 之前不 due；寫成功就刪掉
 */
'use strict';

const crypto = require('crypto');
const DATA = require('./data.json');
const { composeCentral } = require('./compose.js');
const { CENTRAL_REPEAT } = require('./check.js');
const { SpiritError } = require('./claude.js');
const { isBlockedWord, normalizeChars, nfkc, BLOCKED_EXACT } = require('./blocklist.js');
const { VISITOR_ANSWER_CHARS } = require('./filter.js');

const KEY = {
  offer: (id) => `xb:offer:${id}`,
  words: 'xb:words',
  total: 'xb:words:total',
  rev: 'xb:words:rev',
  freq: 'xb:wordfreq',
  pending: 'xb:words:pending',
  central: 'xb:central',
  recent: 'xb:central:recent',
  history: 'xb:central:history',
  lock: 'xb:central:lock',
  fail: 'xb:central:fail',
};
const OFFER_TTL_S = 3600;
const WORDS_MAX = 500;
const WORD_MAX_CHARS = VISITOR_ANSWER_CHARS; // 和觀眾自己打的答案一樣最多 10 個字
// 一首最多帶 3 個 → 30 筆約是 5 分鐘的量；再多就丟最舊的（等太久的人多半已經不在投影幕前）
const PENDING_MAX = 30;
const REQUIRED_PER_SONG = 3;     // 一首一定要寫進幾個待寫的詞（最舊的先）；另外留一個位置給精靈自己挑
const RECENT_MAX = 9;            // 投影端輪流的：目前這首＋之前 9 首
const HISTORY_MAX = 50;
const LOCK_TTL_S = 150;
const STAGE_WORDS = 40;          // 投影端顯示最新幾個詞（茶壺最多放 40 片葉子：stage.html 的 LEAF_MAX）
const RECENT_MATERIAL = 16;      // 素材：最新 16 個詞
const TOP_MATERIAL = 8;          // ＋最常被上傳的 8 個（去重）
const REFERENCE_COUNT = 8;
// due：有待寫的詞，而且距上一首開始寫至少 30 秒（投影端每 30 秒問一次，計時器誤差留 5 秒）
const DUE = { gapMs: 30 * 1000, slackMs: 5 * 1000 };
// 寫失敗之後的冷卻：第 1 次 30 秒，之後每次加倍，最多 5 分鐘（新詞不要等太久）；失敗記錄留 1 小時
const FAIL = { cooldownS: 30, maxCooldownS: 300, ttlS: 3600, dropAfter: 2 };
const OFFER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function parse(raw) {
  if (raw == null) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}
function str(v) {
  return typeof v === 'string' ? v.trim() : '';
}

/* ---------- 參考歌 ---------- */

// 歌要溫和、歡喜：情緒是哀怨的不選；另外這幾首內容不適合（看過原文）
const EXCLUDED_MOODS = ['哀怨'];
const CENTRAL_EXCLUDE = {
  'pinglin-005': '回罵對方半路著烏痧（詛咒）',
  'pinglin-008': '頭痛腹痛、叫先生煎藥（生病）',
  'pinglin-010': '蒼蠅被皺紋夾死',
  'pinglin-029': '笑作田人駝背、怕生駝背的囝',
  'pinglin-049': '相思病重、醫生講無望',
  'pinglin-054': '出海遇風險險無命',
};

/** 一段四句、全部押同一個韻 */
function fullyRhymes(stanza) {
  return Array.isArray(stanza) && stanza.length === 4 && stanza.every((l) => l && l.rhyme && l.rhyme === stanza[0].rhyme);
}
/** 這首歌第一個四句全押韻的段（0 起算）；沒有回傳 -1 */
function rhymingStanza(song) {
  return (song.stanzas || []).findIndex(fullyRhymes);
}
function sevenCount(stanza) {
  return stanza.filter((l) => Array.from(l.core || l.han).filter((c) => /\p{Script=Han}/u.test(c)).length === 7).length;
}
/** 陣列逐項比大小：a 比 b 小 */
function lexLess(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/** 可以當中央參考歌的：坪林、reference_ok、有一段四句全押韻、情緒不是哀怨、不在 CENTRAL_EXCLUDE；照 id 排 */
function referencePool(data) {
  return (data.songs || [])
    .filter((s) => s.region === '坪林' && s.tags && s.tags.reference_ok === true && rhymingStanza(s) >= 0)
    .filter((s) => !(s.tags.moods || []).some((m) => EXCLUDED_MOODS.includes(m)) && !CENTRAL_EXCLUDE[s.id])
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * 由程式從 data.json 選中央模式的參考歌（referencePool 裡）；types 盡量不同，取 n 首。
 * 每一步挑「和已選的歌類型重疊最少」的（再看完全相同的類型組合、情緒重疊、那一段剛好七字的句數、id），結果固定。
 */
function pickReferences(data, n) {
  const pool = referencePool(data);
  const picked = [];
  const types = {};
  const moods = {};
  const combos = {};
  while (picked.length < n && pool.length) {
    let best = null;
    for (const s of pool) {
      const t = s.tags.types || [];
      const st = s.stanzas[rhymingStanza(s)];
      const key = [
        t.reduce((a, x) => a + (types[x] || 0), 0),
        combos[[...t].sort().join('+')] || 0,
        (s.tags.moods || []).reduce((a, x) => a + (moods[x] || 0), 0),
        -sevenCount(st),
      ];
      if (!best || lexLess(key, best.key)) best = { s, key }; // 同分時 id 小的先（pool 已照 id 排）
    }
    picked.push(best.s);
    pool.splice(pool.indexOf(best.s), 1);
    for (const x of best.s.tags.types || []) types[x] = (types[x] || 0) + 1;
    for (const x of best.s.tags.moods || []) moods[x] = (moods[x] || 0) + 1;
    const c = [...(best.s.tags.types || [])].sort().join('+');
    combos[c] = (combos[c] || 0) + 1;
  }
  return picked;
}

// 之後評分系統可以直接把這份名單換成固定的 id 陣列
const CENTRAL_REFERENCES = pickReferences(DATA, REFERENCE_COUNT).map((s) => s.id);

/** 第 count 首中央歌（0 起算）用哪一首參考歌：依序輪流 → { song, stanza } */
function referenceFor(count, opts) {
  const o = opts || {};
  const data = o.data || DATA;
  const ids = o.references || CENTRAL_REFERENCES;
  const byId = new Map((data.songs || []).map((s) => [s.id, s]));
  const list = ids.map((id) => byId.get(id)).filter(Boolean);
  if (!list.length) throw new SpiritError('no_reference');
  const song = list[((count % list.length) + list.length) % list.length];
  return { song, stanza: Math.max(0, rhymingStanza(song)) };
}

/* ---------- offer 與上傳 ---------- */

function cleanWord(w) {
  return { han: str(w && w.han), tailo: str(w && w.tailo), mandarin: str(w && w.mandarin) };
}

/** 詞（字串或 { han, mandarin }）能不能上投影幕 → null｜'empty'｜'too_long'（超過 10 個字，空白不算）｜'blocked' */
function wordProblem(w) {
  const han = typeof w === 'string' ? str(w) : str(w && w.han);
  if (!han) return 'empty';
  if (Array.from(han.replace(/\s/g, '')).length > WORD_MAX_CHARS) return 'too_long';
  if (isBlockedWord(typeof w === 'string' ? han : w)) return 'blocked';
  return null;
}

/** /api/spirit 生成成功後：把 3 個詞存成 offer（EX 3600）→ offerId */
async function saveOffer(store, words, now) {
  const id = crypto.randomUUID();
  const list = (Array.isArray(words) ? words : []).map(cleanWord);
  await store.set(KEY.offer(id), JSON.stringify({ words: list, at: now }), { ex: OFFER_TTL_S });
  return id;
}

function isOfferId(v) {
  return typeof v === 'string' && OFFER_ID_RE.test(v);
}

/**
 * 一個詞進詞庫，也排進待寫（LPUSH、LTRIM、INCR total、ZINCRBY wordfreq、LPUSH／LTRIM pending、INCR rev；
 * MULTI，一次往返、不會只寫一半）→ { word, total }。不能上投影幕的詞（空的、超過 10 個字、lib/spirit/blocklist.js）不收，回傳 null。
 */
async function addWord(store, word, now) {
  const entry = Object.assign(cleanWord(word), { at: now });
  if (wordProblem(entry)) return null;
  const res = await store.batch([
    ['lpush', KEY.words, JSON.stringify(entry)],
    ['ltrim', KEY.words, 0, WORDS_MAX - 1],
    ['incr', KEY.total],
    ['zincrby', KEY.freq, 1, entry.han],
    ['lpush', KEY.pending, entry.han],
    ['ltrim', KEY.pending, 0, PENDING_MAX - 1],
    ['incr', KEY.rev],
  ], { atomic: true });
  return { word: entry, total: Number(res[2]) };
}

/** 把拿出來的 offer 放回去（只用剩下的時間；已經有人放回去或過期就算了）。盡力就好，失敗不丟錯 */
async function restoreOffer(store, offerId, raw, offer, now) {
  const left = Math.ceil(OFFER_TTL_S - (now - Number(offer && offer.at)) / 1000);
  if (!(left > 0)) return;
  await store.set(KEY.offer(offerId), raw, { ex: Math.min(OFFER_TTL_S, left), nx: true }).catch(() => {});
}

/**
 * 上傳 offer 裡的第 index 個詞：
 *   offer 不存在、過期或已經上傳過 → null
 *   這個詞不能上投影幕 → { blocked: true }；超過 10 個字 → { tooLong: true }（都把 offer 放回去，可以改挑別的詞）
 *   否則 → { word, total }
 * offer 用 GETDEL 拿（同一組詞連按兩次只會上傳一次）；拿到之後寫詞庫失敗（Redis 出錯）就把 offer 放回去再丟錯，
 * 觀眾重試時不會變成 410。少數情況（寫進去了但回應逾時）重試會多上傳一次，可以接受。
 */
async function takeWord(store, offerId, index, now) {
  const raw = await store.getdel(KEY.offer(offerId));
  const offer = parse(raw);
  if (!offer) return null;
  const w = Array.isArray(offer.words) ? offer.words[index] : null;
  if (!w || !str(w.han)) {
    await restoreOffer(store, offerId, raw, offer, now);
    return null;
  }
  const problem = wordProblem(cleanWord(w));
  if (problem) {
    await restoreOffer(store, offerId, raw, offer, now);
    return problem === 'too_long' ? { tooLong: true } : { blocked: true };
  }
  try {
    return await addWord(store, w, now);
  } catch (err) {
    await restoreOffer(store, offerId, raw, offer, now);
    throw err;
  }
}

/* ---------- 觀眾自己寫的一片茶葉（手機 ?v=love 與對褒頁） ---------- */

const LEAF_MAX_CHARS = 2;   // 茶葉上寫一個字（最多兩個字）

// 一般的 CJK 統一漢字（基本區、擴充 A、擴充 B 以後）。相容漢字、康熙部首做完 NFKC 還留著的、々〇〆 這類都不收
const LEAF_CHAR_RE = /^[㐀-䶿一-鿿\u{20000}-\u{3134F}]$/u;
// 含「幹」「屎」的兩字茶葉：只收這些正常的詞（「幹幹」「屎屎」「幹啦」這類一律擋；單獨一個字本來就擋）
const LEAF_EXACT_OK = ['目屎', '能幹', '樹幹', '骨幹', '才幹', '主幹', '枝幹', '軀幹', '精幹', '實幹', '苦幹', '幹部', '幹線', '幹事', '幹活', '幹勁', '幹練', '幹嘛'];

/** 觀眾寫的字 → 要存的寫法（去掉空白、NFKC；簡體照原樣） */
function leafText(text) {
  return Array.from(str(text).replace(/\s/g, '')).map(nfkc).join('');
}

/** 觀眾寫的字 → null（可以收）｜'empty'｜'not_han'（不是漢字）｜'too_long'（超過兩個字）｜'blocked' */
function leafProblem(text) {
  const t = leafText(text);
  if (!t) return 'empty';
  const chars = Array.from(t);
  if (!chars.every((c) => LEAF_CHAR_RE.test(c))) return 'not_han';
  if (chars.length > LEAF_MAX_CHARS) return 'too_long';
  if (isBlockedWord(t)) return 'blocked';
  const norm = normalizeChars(chars);
  if (norm.some((c) => BLOCKED_EXACT.includes(c)) && !LEAF_EXACT_OK.includes(norm.join(''))) return 'blocked';
  return null;
}

/** 字 → 台羅（每個字取讀音表的第一個讀音，用連字號接起來；有一個字查不到就留空，投影端照樣顯示漢字） */
function leafTailo(text, data) {
  const readings = (data && data.readings) || {};
  const syl = Array.from(text).map((ch) => (Object.prototype.hasOwnProperty.call(readings, ch) && readings[ch][0]) || '');
  return syl.every(Boolean) ? syl.join('-') : '';
}

/**
 * 上傳觀眾自己寫的字（offer 只用來證明他真的寫過一首歌，一份 offer 只能送一次）：
 *   offer 不存在、過期或已經用過 → null；字不合格 → { problem }（offer 放回去，可以改字再送）；成功 → { word, total }
 */
async function takeText(store, offerId, text, now, data) {
  const raw = await store.getdel(KEY.offer(offerId));
  const offer = parse(raw);
  if (!offer) return null;
  const problem = leafProblem(text);
  if (problem) {
    await restoreOffer(store, offerId, raw, offer, now);
    return { problem };
  }
  const han = leafText(text);
  try {
    return await addWord(store, { han, tailo: leafTailo(han, data || DATA), mandarin: han }, now);
  } catch (err) {
    await restoreOffer(store, offerId, raw, offer, now);
    throw err;
  }
}

/** 這首中央歌（xb:central 或 recent 的一筆）有沒有用到 han（wordsUsed 或歌詞裡有） */
function usesWord(c, han) {
  return Boolean(c && ((Array.isArray(c.wordsUsed) && c.wordsUsed.includes(han))
    || (c.song && Array.isArray(c.song.lines) && c.song.lines.some((l) => l && typeof l.han === 'string' && l.han.includes(han)))));
}

/**
 * 工作人員拿掉一個詞（tools/remove-word.js）：xb:words 裡所有這個詞（LREM）、xb:wordfreq 的次數（ZREM）、待寫的（LREM），
 * 詞庫版本加一（開著的投影端才會照新的詞庫換掉畫面上的詞，就算拿掉的是最新的那個）。
 * 累計上傳數不變。dropSong：目前的中央歌用到這個詞（wordsUsed 或歌詞裡有）就一起刪掉，投影端會再寫一首；
 * 投影端輪流的之前幾首用到的也一起拿掉。
 * dryRun：只看不刪。→ { entries（詞庫裡有幾筆）, removed, freq（ZREM 刪掉的數量）, inSong, inRecent（之前幾首裡用到的首數）, songDropped }
 */
async function removeWord(store, han, opts) {
  const o = opts || {};
  const target = str(han);
  if (!target) throw new Error('沒有給要拿掉的詞');
  const [all, values] = await store.batch([
    ['lrange', KEY.words, 0, WORDS_MAX - 1],
    ['mget', KEY.central, KEY.recent],
  ]);
  const [centralRaw, recentRaw] = Array.isArray(values) ? values : [];
  const raws = [...new Set((all || []).filter((r) => { const w = parse(r); return w && w.han === target; }))];
  const entries = (all || []).filter((r) => raws.includes(r)).length;
  const inSong = usesWord(parse(centralRaw), target);
  const recent = recentOf(recentRaw);
  const keep = recent.filter((r) => !usesWord(r, target));
  const inRecent = recent.length - keep.length;
  if (o.dryRun) return { entries, removed: 0, freq: 0, inSong, inRecent, songDropped: false };
  const cmds = raws.map((r) => ['lrem', KEY.words, 0, r]);
  cmds.push(['zrem', KEY.freq, target], ['lrem', KEY.pending, 0, target]);
  const dropSong = Boolean(o.dropSong && inSong);
  if (dropSong) cmds.push(['del', KEY.central]);
  if (o.dropSong && inRecent) cmds.push(['set', KEY.recent, JSON.stringify(keep)]);
  cmds.push(['incr', KEY.rev]);
  const res = await store.batch(cmds, { atomic: true });
  const removed = res.slice(0, raws.length).reduce((a, n) => a + (Number(n) || 0), 0);
  return { entries, removed, freq: Number(res[raws.length]) || 0, inSong, inRecent, songDropped: dropSong };
}

/* ---------- 狀態 ---------- */

/** xb:central:recent 的原始字串 → 陣列（壞掉或不是陣列就當沒有） */
function recentOf(raw) {
  const v = parse(raw);
  return Array.isArray(v) ? v.filter((r) => r && r.song && Array.isArray(r.song.lines)) : [];
}

/** xb:words:pending（新的在前，可能重複）→ 待寫的詞：最舊的在前、去重（留最早的位置）；不能上投影幕的不算 */
function pendingOf(raws) {
  const out = [];
  for (const r of [...(raws || [])].reverse()) {
    const han = str(r);
    if (!out.includes(han) && !wordProblem(han)) out.push(han);
  }
  return out;
}

/** 投影端輪流顯示的一首（存進 xb:central:recent）：只留畫面用得到的，一首不到 1 KB */
function stageSong(c) {
  if (!c || !c.song || !Array.isArray(c.song.lines)) return null;
  const s = c.song;
  return {
    song: {
      title: s.title,
      lines: s.lines.map((l) => ({ han: l && l.han, tailo: l && l.tailo })),
      translation: s.translation,
      rhyme: s.rhyme,
      rhymePattern: s.rhymePattern,
      rhymingLines: s.rhymingLines,
    },
    wordsUsed: Array.isArray(c.wordsUsed) ? c.wordsUsed : [],
    reference: c.reference || null,
    at: c.at,
  };
}

/** Redis 讀回來的原始值 → 狀態 { central, fail, total, rev, recent, locked, words, pending } */
function stateFrom(v) {
  return {
    central: parse(v.central),
    fail: parse(v.fail),
    total: Number(v.total) || 0,
    rev: Number(v.rev) || 0,
    recent: recentOf(v.recent),
    locked: v.lock != null,
    words: (v.words || []).map(parse).filter((w) => w && !wordProblem(w)),
    pending: pendingOf(v.pending),
  };
}

/**
 * GET /api/central 要的全部狀態：一個 pipeline、3 個 Redis 指令（MGET xb:central xb:central:fail xb:words:total
 * xb:central:lock xb:central:recent xb:words:rev、LRANGE xb:words 0 23、LRANGE xb:words:pending 0 29）。
 * 歌和詞庫版本在同一個 MGET 裡讀，投影端拿版本判斷整份回應新舊時，歌也跟著對得上。
 */
async function readState(store) {
  const [values, words, pending] = await store.batch([
    ['mget', KEY.central, KEY.fail, KEY.total, KEY.lock, KEY.recent, KEY.rev],
    ['lrange', KEY.words, 0, STAGE_WORDS - 1],
    ['lrange', KEY.pending, 0, PENDING_MAX - 1],
  ]);
  const [central, fail, total, lock, recent, rev] = Array.isArray(values) ? values : [];
  return stateFrom({ central, fail, total, lock, recent, rev, words, pending });
}

/**
 * 該不該寫新的中央歌（state 是 readState 的結果）：
 *   有待寫的詞（還沒有中央歌時，詞庫裡有詞也算），而且距上一首「開始寫」至少 25 秒（30 秒減 5 秒誤差）；
 *   有人正在寫（生成鎖）、寫失敗後的冷卻中（fail.until 之前）一律不 due
 */
function isDue(state, now) {
  const s = state || {};
  if (s.locked) return false;
  if (s.fail && Number(s.fail.until) > now) return false;
  const waiting = Array.isArray(s.pending) && s.pending.length > 0;
  const c = s.central;
  if (!c) return waiting || s.total > 0;
  const started = Number(c.startedAt) || Number(c.at) || 0;
  return waiting && now - started >= DUE.gapMs - DUE.slackMs;
}

/** readState → 投影端看到的形狀 */
function publicState(state, now) {
  const c = state.central;
  return {
    song: c ? c.song : null,
    wordsUsed: c && Array.isArray(c.wordsUsed) ? c.wordsUsed : [],
    reference: c ? c.reference : null,
    at: c ? c.at : null,
    recent: state.recent || [],
    words: state.words,
    total: state.total,
    rev: state.rev || 0,
    pending: state.pending || [],
    generating: Boolean(state.locked),
    due: isDue(state, now),
  };
}

/* ---------- 生成 ---------- */

/**
 * 素材：最新 16 個不同的詞＋最常被上傳的 8 個（去重），附次數；required（這次一定要用的待寫詞）不在裡面就補在最後。
 * 不能上投影幕的詞不放。all：xb:words 的全部（新的在前）；top：[{ member, score }]
 */
function buildMaterial(all, top, required) {
  const latest = new Map();
  for (const w of all) if (w && w.han && !latest.has(w.han) && !wordProblem(w)) latest.set(w.han, w);
  const counts = new Map(top.map((t) => [t.member, t.score]));
  const out = [];
  const seen = new Set();
  const push = (han, w) => {
    if (!han || seen.has(han) || wordProblem(w || han)) return;
    seen.add(han);
    out.push({ han, tailo: (w && w.tailo) || '', mandarin: (w && w.mandarin) || '', count: Number(counts.get(han)) || 1 });
  };
  for (const [han, w] of [...latest.entries()].slice(0, RECENT_MATERIAL)) push(han, w);
  for (const t of top.slice(0, TOP_MATERIAL)) push(t.member, latest.get(t.member));
  for (const han of required || []) push(han, latest.get(han));
  return out;
}

/** 連續失敗 fails 次之後要冷卻多久（毫秒） */
function failCooldownMs(fails) {
  return Math.min(FAIL.cooldownS * 2 ** (Math.max(1, fails) - 1), FAIL.maxCooldownS) * 1000;
}

/** 最後一版歌詞裡沒寫進去的一定要用的詞（composeCentral 丟的 SpiritError 帶著最後一版的 issues） */
function missingWords(err, required) {
  const issues = err && Array.isArray(err.issues) ? err.issues : [];
  return required.filter((w) => issues.some((i) => i && i.code === 'used' && i.detail
    && i.detail.required === w && i.detail.inLyrics === false));
}

/**
 * 寫失敗之後要存的 xb:central:fail → { fail, drop（這次要從待寫拿掉的詞，陣列） }
 * 只有精靈交了東西卻接受不了、拒絕或時間不夠（SpiritError）才怪詞；連不上、API 出錯不算，也不打斷連續次數。
 *   - 最後一版漏了哪幾個一定要用的詞，就只怪那幾個（別的觀眾的詞不受牽連）
 *   - 沒有漏詞的失敗（押韻、壞 JSON、拒絕…）不怪任何一個詞，改成下一次只要求最舊的一個（solo，寫成功就恢復）；
 *     只要求一個詞時還是這樣失敗，才怪它（它自己一個也寫不成）
 * 同一個詞連續被怪 2 次就從待寫拿掉。這次一定要用、但沒被怪的詞重新算（它這次寫進去了）。
 */
function nextFail(ctx, err, t) {
  const prev = ctx.fail || {};
  const fails = (Number(prev.fails) || 0) + 1;
  const required = ctx.required || [];
  const blame = Object.assign({}, prev.blame && typeof prev.blame === 'object' ? prev.blame : {});
  let solo = prev.solo === true;
  if (err instanceof SpiritError && required.length) {
    const missing = missingWords(err, required);
    const guilty = missing.length ? missing : required.length === 1 ? required : [];
    if (!missing.length) solo = true;
    for (const w of required) {
      if (guilty.includes(w)) blame[w] = (Number(blame[w]) || 0) + 1;
      else delete blame[w];
    }
  }
  const drop = Object.keys(blame).filter((w) => blame[w] >= FAIL.dropAfter);
  for (const w of drop) delete blame[w];
  return { fail: { fails, n: ctx.count + 1, at: t, until: t + failCooldownMs(fails), blame, solo }, drop };
}

/**
 * 寫歌前要讀的東西（一個 pipeline、6 個指令）→ { state（同 readState，但不看生成鎖）, prev, fail, total, required, material, history, count }
 * required：最舊的 3 個待寫詞，這首一定要寫進去；上次沒漏詞卻寫失敗（fail.solo，見 nextFail）只要最舊的 1 個。
 * count：這次是第幾首（決定參考歌）。先看 xb:central:fail 的 n（上次失敗時已經往前輪一首），
 * 再看 xb:central 的 n（history 只留 50 首，長度到頂就不會再變），都沒有時用 history 的長度。
 */
async function prepareCentral(store) {
  const [values, pendingRaw, allRaw, top, historyRaw, historyLen] = await store.batch([
    ['mget', KEY.central, KEY.fail, KEY.total, KEY.recent, KEY.rev],
    ['lrange', KEY.pending, 0, PENDING_MAX - 1],
    ['lrange', KEY.words, 0, WORDS_MAX - 1],
    ['ztop', KEY.freq, TOP_MATERIAL],
    ['lrange', KEY.history, 0, CENTRAL_REPEAT - 1],
    ['llen', KEY.history],
  ]);
  const [central, fail, total, recent, rev] = Array.isArray(values) ? values : [];
  const all = allRaw || [];
  const state = stateFrom({ central, fail, total, recent, rev, words: all.slice(0, STAGE_WORDS), pending: pendingRaw });
  const prev = state.central;
  const required = state.pending.slice(0, state.fail && state.fail.solo === true ? 1 : REQUIRED_PER_SONG);
  const count = state.fail && Number.isInteger(state.fail.n) ? state.fail.n
    : prev && Number.isInteger(prev.n) ? prev.n
      : Number(historyLen) || 0;
  return {
    state,
    prev,
    fail: state.fail,
    total: state.total,
    required,
    material: buildMaterial(all.map(parse), top || [], required),
    history: (historyRaw || []).map(parse).filter((h) => h && Array.isArray(h.lines)),
    count,
  };
}

/**
 * 請精靈寫（ctx 是 prepareCentral 的結果；ctx.required 一定要寫進去）→ { central（要存的那一筆）, checks, reference }
 * opts.startedAt：開始寫的時間（due 從這裡算 30 秒）；沒給就是現在
 */
async function writeCentral(ctx, opts) {
  const o = opts || {};
  const now = o.now || Date.now;
  const data = o.data || DATA;
  const startedAt = Number.isFinite(o.startedAt) ? o.startedAt : now();
  if (!ctx.material.length) throw new SpiritError('no_words');
  const reference = referenceFor(ctx.count, { data, references: o.references });
  const result = await composeCentral({ material: ctx.material, reference, history: ctx.history, required: ctx.required || [] }, {
    model: o.model, data, deadline: o.deadline, signal: o.signal, onEvent: o.onEvent, onTrace: o.onTrace, log: o.log, env: o.env,
  });
  const central = {
    song: result.song,
    wordsUsed: result.wordsUsed,
    reference: result.reference,
    at: now(),
    startedAt,
    n: ctx.count + 1,
  };
  return { central, checks: result.checks, reference };
}

/**
 * 存新歌（MULTI 一次寫進去）：SET xb:central、SET xb:central:recent（上一首排到最前面）、LPUSH／LTRIM history、
 * DEL xb:central:fail、用到的詞從待寫 LREM 掉（＋extra）→ 新的 recent
 */
async function saveCentral(store, central, ctx, extra) {
  const c = ctx || {};
  const recent = [stageSong(c.prev), ...((c.state && c.state.recent) || [])].filter(Boolean).slice(0, RECENT_MAX);
  const used = [...new Set(central.wordsUsed || [])];
  await store.batch([
    ['set', KEY.central, JSON.stringify(central)],
    ['set', KEY.recent, JSON.stringify(recent)],
    ['lpush', KEY.history, JSON.stringify({ lines: central.song.lines.map((l) => l.han), at: central.at })],
    ['ltrim', KEY.history, 0, HISTORY_MAX - 1],
    ['del', KEY.fail],
    ...used.map((w) => ['lrem', KEY.pending, 0, w]),
    ...(extra || []),
  ], { atomic: true });
  return recent;
}

/**
 * 寫一首新的中央歌並存起來（不看 due、不拿鎖；tools/samples.js 用）。最舊的 3 個待寫詞一定要寫進去，寫好就從待寫拿掉。
 * opts：{ model, now, data, references, deadline, signal, onEvent, onTrace, env（選填，預設 process.env；見 composeCentral） }
 * → { central（存進 xb:central 的那一筆）, checks, material, required, reference }
 */
async function generateCentral(store, opts) {
  const ctx = await prepareCentral(store);
  const out = await writeCentral(ctx, opts);
  await saveCentral(store, out.central, ctx);
  return { central: out.central, checks: out.checks, material: ctx.material, required: ctx.required, reference: out.reference };
}

/**
 * POST /api/central 的流程 → { status, body }
 *   不 due（沒有待寫的詞、上一首開始寫還不到 25 秒、有人正在寫、寫失敗後的冷卻中）→ 200（目前狀態，generated: false）
 *   拿不到鎖 → 202 { generating: true }
 *   寫好了 → 200（新狀態，generated: true）；存歌、待寫詞拿掉和放鎖在同一個 MULTI
 *   失敗 → 500，原本的歌不變：
 *     - 精靈寫不好（修不好、時間不夠、模型出錯…）：記 xb:central:fail（冷卻 30 秒、1、2、4、最多 5 分鐘，下次換下一首參考歌；
 *       只怪最後一版漏掉的詞，同一個詞連續被怪 2 次就拿掉，見 nextFail），和放鎖在同一個 MULTI。冷卻中 GET 的 due 是 false，投影端不會再請；
 *       記不起來（Redis 出錯）就不放鎖，鎖過期前也算冷卻。
 *     - Redis 在寫歌前後出錯：不放鎖，最多 150 秒後鎖自己過期（也算冷卻）。
 * 拿鎖之前（讀狀態、SET NX）Redis 就出錯的話直接丟出去，呼叫端回 503。
 * opts：同 generateCentral，另外 { log（記失敗的那一行）, describe（錯誤 → 可以記錄的摘要） }
 */
async function runCentral(store, opts) {
  const o = opts || {};
  const now = o.now || Date.now;
  const log = o.log || ((line) => console.error(line));
  const state = await readState(store);
  // 生成鎖交給下面的 SET NX 判斷，有人正在寫時回 202（GET 的 due 才把鎖算進去）
  if (!isDue(Object.assign({}, state, { locked: false }), now())) {
    return { status: 200, body: Object.assign(publicState(state, now()), { generated: false }) };
  }
  const startedAt = now();
  const got = await store.set(KEY.lock, String(startedAt), { nx: true, ex: LOCK_TTL_S });
  if (got !== 'OK') return { status: 202, body: { generating: true } };
  let phase = 'read';
  let ctx = null;
  let done;
  let recent;
  try {
    // 拿到鎖之後再看一次（和素材一起讀）：別台可能剛寫好、剛放掉鎖
    ctx = await prepareCentral(store);
    if (!isDue(ctx.state, now())) {
      await store.del(KEY.lock).catch(() => {});
      return { status: 200, body: Object.assign(publicState(ctx.state, now()), { generated: false }) };
    }
    phase = 'write';
    done = await writeCentral(ctx, Object.assign({}, o, { startedAt }));
    phase = 'save';
    recent = await saveCentral(store, done.central, ctx, [['del', KEY.lock]]);
  } catch (err) {
    const line = { spirit: 'central', kind: 'failed', phase };
    if (phase === 'write') {
      const t = now();
      const { fail, drop } = nextFail(ctx, err, t);
      const cmds = [['set', KEY.fail, JSON.stringify(fail), { ex: FAIL.ttlS }], ['del', KEY.lock]];
      for (const w of drop) cmds.push(['lrem', KEY.pending, 0, w]);
      try {
        await store.batch(cmds, { atomic: true });
        line.cooldownS = Math.round((fail.until - t) / 1000);
        line.fails = fail.fails;
        if (drop.length) line.dropped = drop;
      } catch (e) {
        line.lock = 'kept';
      }
    } else {
      line.lock = 'kept';
    }
    log(JSON.stringify(Object.assign(line, o.describe ? o.describe(err) : { error: err && err.message })));
    return { status: 500, body: { error: '精靈這次沒唱好' } };
  }
  let fresh;
  try {
    fresh = await readState(store);
  } catch (e) {
    const used = done.central.wordsUsed || [];
    fresh = Object.assign({}, ctx.state, { central: done.central, recent, fail: null, locked: false, pending: ctx.state.pending.filter((w) => !used.includes(w)) });
  }
  return { status: 200, body: Object.assign(publicState(fresh, now()), { generated: true }) };
}

module.exports = {
  KEY, OFFER_TTL_S, WORDS_MAX, WORD_MAX_CHARS, PENDING_MAX, REQUIRED_PER_SONG, RECENT_MAX, HISTORY_MAX, LOCK_TTL_S,
  STAGE_WORDS, RECENT_MATERIAL, TOP_MATERIAL, DUE, FAIL,
  CENTRAL_REFERENCES, CENTRAL_EXCLUDE, EXCLUDED_MOODS, referencePool, pickReferences, rhymingStanza, referenceFor,
  saveOffer, isOfferId, wordProblem, addWord, takeWord, removeWord, leafProblem, leafText, leafTailo, takeText, LEAF_MAX_CHARS,
  readState, isDue, publicState, pendingOf, stageSong, buildMaterial, failCooldownMs, nextFail,
  prepareCentral, writeCentral, saveCentral, generateCentral, runCentral,
};
