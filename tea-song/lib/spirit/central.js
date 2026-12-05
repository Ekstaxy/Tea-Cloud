/*
 * 中央詞庫與投影端的歌（第三階段，CENTRAL-SPEC.md）。
 * 所有 Redis 存取都經過 lib/spirit/store.js 的 store；這裡只存觀眾選上傳的那一個詞與時間，
 * 不存表單答案、IP、年紀、性別。
 *
 * Key（store 會在正式環境以外加上環境前綴，見 store.js）：
 *   xb:offer:<offerId>   string（JSON），EX 3600：/api/duet 給的 offer（沒有詞，觀眾送自己寫的字；原本 /api/spirit 給 3 個詞，2026-12-04 拿掉了）；上傳一次後刪除
 *   xb:words             list：上傳的詞 {"han","tailo","mandarin","at","showAt"?}（JSON），新的在前，最多 500 個。
 *                        觀眾送的詞多一個 showAt（at＋15 秒，WORD_HOLD_MS）：在那之前只有後台看得到（可以取消），
 *                        投影端、待寫、累計數與寫歌的素材都當它還沒送來（讀的時候照 now 濾，Redis 不用多存東西）。
 *                        後台給的詞與以前的詞沒有 showAt，馬上看得到。
 *                        觀眾、工作人員寫的華語詞（開心）換成台語詞（歡喜）再存（leafWord、lib/spirit/taigi-words.js）：
 *                        han、tailo 是台語詞的，mandarin 是原本寫的；其他的詞 mandarin 和 han 一樣。
 *                        表裡沒有的「…們」去掉「們」再查（朋友們 → 朋友、孩子們 → 囡仔；台語不用「們」）
 *   xb:words:total      counter：累計上傳數
 *   xb:words:rev         counter：詞庫的版本，送上一個詞或工作人員拿掉一個詞就加一（投影端靠它分辨 CDN 的舊快取）
 *   xb:wordfreq          sorted set：詞（han）→ 次數
 *   xb:words:pending     list：送上來、還沒寫進中央歌的詞（只存漢字），新的在前，最多 30 筆；
 *                        同一個詞可以有好幾筆（讀的時候去重、留最早的位置），寫進歌裡就整個 LREM 掉
 *   xb:central           string（JSON）：目前投影的歌 { song, wordsUsed, reference: {id,title}, at, startedAt, n }
 *   xb:central:recent    string（JSON）：目前這首之前的幾首（投影端輪流顯示），新的在前，最多 9 首
 *   xb:central:history   list：過去的中央歌（只存四句漢字與時間），最多 50 首
 *   xb:central:lock      string，NX EX 150：生成鎖（值是開始寫的時間；後台「清空重新開始」清空的那幾秒裡也拿著它，值是 reset）
 *   xb:central:fail      string（JSON），EX 3600：上次寫失敗 { fails（連續失敗幾次）, n（下次輪到第幾首參考歌）, at, until,
 *                        blame（詞 → 連續被怪幾次）, solo（下一次只要求最舊的一個詞） }；until 之前不 due；寫成功就刪掉
 *   xb:central:archive   list：每一首寫好的中央歌（stageSong 的形狀＋n、startedAt），新的在前，最多 500 首；後台「以往的歌」用，
 *                        投影端不讀。第 0 筆就是目前這首
 *   xb:stage:display     string（JSON）：後台選的投影幕版面 { mode: 'full'|'half', black（30–70）, pot（分鐘 0–120）, v（設定的時間） }
 *   xb:central:dropped   string（JSON）：撤下的歌的 at（數字陣列，新的在前，最多 100 個）。投影端照它把自己 localStorage
 *                        的壺裡的那幾首也拿掉；寫歌存檔前也照它把 recent 裡撤下的再濾一次（撤下時剛好有人在寫歌）
 *   xb:words:removed     string（JSON）：最近拿掉的詞 [{ han, at, only? }]（新的在前，最多 60 個：後台一次最多拿掉 50 個，2026-12-05 從 30 改；
 *                        寫的時候順便丟掉過了 2 小時的）。寫好的歌存檔前，15 分鐘內拿掉的詞
 *                        如果出現在歌裡（wordsUsed，或兩個字以上的出現在歌詞裡），這首就不放上去；觀眾 2 小時內再送也不收，
 *                        only: 'song' 的除外（後台一次拿掉時沒勾「兩小時內觀眾再送也不收」，測試用）
 *   xb:admin:log         list：後台做過的事 { act, words?, mode?, ok?, at }，新的在前，最多 100 筆（不存 IP、不存密碼）
 *   xb:admin:try:<h>     counter，EX 60：這個 IP 一分鐘內帶密碼的請求數（對的錯的都算）
 *   xb:admin:bad:m:<h>   counter，EX 60；xb:admin:bad:h:<h> counter，EX 3600：後台密碼打錯的次數（h 是 IP 的 HMAC，見 api/admin.js）
 *   xb:admin:refresh     string，NX EX 15：後台「馬上寫一首」剛按過（全部工作人員共用，不管哪一台執行個體）
 *   xb:reset             string（JSON），不過期：後台最近一次「清空重新開始」{ at, songsAt, wordsAt, backup }（2026-12-05）。
 *                        songsAt／wordsAt：最近一次清掉歌、清掉詞的時間（沒清過是 0；只清一邊時另一邊沿用上一次的）。
 *                        GET /api/central 在原本那個 MGET 裡一起讀（還是 3 個指令），帶給投影端 reset { at, songsAt, wordsAt }：
 *                        投影端把自己 localStorage 壺裡 songsAt 以前的歌、葉子數的基準忘掉。寫歌讀素材時、存檔前都讀它：
 *                        兩次不一樣（寫歌時清空了）這首就不放上去（不會把清掉的舊歌跟著 recent 帶回來）
 *   xb:admin:reset       string，NX EX 60：後台「清空重新開始」剛按過（全部工作人員共用：兩個人同時按只會清一次）
 *   xb:backup:<id>       string（JSON），EX 30 天：清空前的備份目錄 { id, at, songs, words, strings: { 原本的 key → 原始字串 },
 *                        lists: { 原本的 key → 筆數 }, wordfreq（筆數）, wordfreqTruncated?（超過 1 萬個詞只備份前 1 萬個） }；
 *                        字串型的 key 直接放在 strings 裡
 *   xb:sing、xb:sing:lock  演唱者字卡（/sing）的歌單與改歌單的短鎖：key 與讀寫都在 lib/spirit/sing.js（2026-12-06）。
 *                        不在 RESET_KEYS 裡：「清空重新開始」不清歌單
 *   xb:backup:<id>:<原本的 key>  list，EX 30 天：清單型的 key（archive、history、words、pending）照 LRANGE 0 -1 的順序 RPUSH 的副本；
 *                        xb:backup:<id>:xb:wordfreq 是 string（JSON）[[詞, 次數], …]。怎麼還原見 CENTRAL-SPEC.md「清空重新開始」
 */
'use strict';

const crypto = require('crypto');
const DATA = require('./data.json');
const { composeCentral } = require('./compose.js');
const { CENTRAL_REPEAT } = require('./check.js');
const { SpiritError } = require('./claude.js');
const { isBlockedWord, normalizeChars, nfkc } = require('./blocklist.js');
const { renderable } = require('./glyphs.js');
const { shownProblem } = require('./check.js');
const { taigiWord, taigiTailo } = require('./taigi-words.js');
const { mandarinWords, isMandarinWord } = require('./mandarin.js');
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
  archive: 'xb:central:archive',
  display: 'xb:stage:display',
  adminLog: 'xb:admin:log',
  dropped: 'xb:central:dropped',
  removed: 'xb:words:removed',
  adminRefresh: 'xb:admin:refresh',
  reset: 'xb:reset',
  adminReset: 'xb:admin:reset',
  backup: (id, key) => (key ? `xb:backup:${id}:${key}` : `xb:backup:${id}`),
};
const OFFER_TTL_S = 3600;
const WORDS_MAX = 500;
const WORD_MAX_CHARS = VISITOR_ANSWER_CHARS; // 和觀眾自己打的答案一樣最多 10 個字
// 一首一定帶最舊的 3 個（歌裡用到的其他待寫詞也一起拿掉）→ 兩分鐘一首時 30 筆最多約 20 分鐘的量；再多就丟最舊的（等太久的人多半已經不在投影幕前）
const PENDING_MAX = 30;
const REQUIRED_PER_SONG = 3;     // 一首一定要寫進幾個待寫的詞（最舊的先）；另外留一個位置給精靈自己挑
const RECENT_MAX = 9;            // 投影端輪流的：目前這首＋之前 9 首
const HISTORY_MAX = 50;
const ARCHIVE_MAX = 500;         // 後台「以往的歌」：最快兩分鐘一首，至少約 16 小時，實際上是好幾天
const ADMIN_LOG_MAX = 100;
const STAFF_MAX_WORDS = 10;      // 後台一次最多給幾個詞
// 後台一個詞最多幾個字：一句歌只有七個字（2／2／3），太長的詞放不進去，會讓投影端連續寫失敗、冷卻好幾分鐘；
// 茶壺裡的葉子也會比觀眾的（最多兩個字）寬很多
const STAFF_WORD_MAX_CHARS = 4;
const STAFF_ROOM_RESERVE = 5;    // 待寫留 5 個空位給觀眾（後台給字和觀眾同時送時，不會把排隊的觀眾的詞擠掉）
const DROPPED_MAX = 100;
const REMOVED_MAX = 60;          // 後台一次最多拿掉 50 個詞（api/admin.js 的 REMOVE_MANY_MAX），再多留 10 個更早拿掉的
const REMOVED_WINDOW_MS = 15 * 60 * 1000;
// 工作人員拿掉、取消的詞：這段時間裡觀眾再送一樣的詞也不收（422，和不雅詞一樣的訊息）
const REMOVED_BLOCK_MS = 2 * 60 * 60 * 1000;
const FEW_WORDS = 8;             // 詞庫不到 8 個不同的詞時，後台提醒先多給幾個（一首要用 4 個以上）
const ARCHIVE_DROP_SCAN = 200;  // 撤下更早的歌：只找 archive 最新的 200 首（投影端的壺最多留三壺，15 分鐘一壺約 45 分鐘）
// 投影幕版面（後台設定；網址上的 half／black／pot 另外優先，見 stage.html）
const DISPLAY_DEFAULT = { mode: 'full', black: 50, pot: 3 };
const DISPLAY_RANGE = { black: [30, 70], pot: [0, 120] };
const LOCK_TTL_S = 150;
const STAGE_WINDOW = 80;        // GET /api/central 讀 xb:words 的前幾筆：濾掉還在等的觀眾詞以後，再取最新的 STAGE_WORDS 個（等的詞很多時，已經上去的詞不會被擠掉）
const STAGE_WORDS = 40;          // 投影端顯示最新幾個詞（茶壺最多放 40 片葉子：stage.html 的 LEAF_MAX）
const RECENT_MATERIAL = 16;      // 素材：最新 16 個詞
const TOP_MATERIAL = 8;          // ＋最常被上傳的 8 個（去重）
const REFERENCE_COUNT = 8;
// due：有待寫的詞，而且距上一首開始寫至少 2 分鐘（2026-12-04 使用者：大螢幕改每兩分鐘出一首新歌，有新詞才寫）。
// 投影端在 dueAt（上一首開始寫＋2 分鐘）多問一次；平常每 30 秒問的那一次剛好落在 1:55–2:00 也算（誤差留 5 秒）。
// 環境變數 SPIRIT_CENTRAL_GAP_S（整數秒，夾在 30–600）可以改間隔，見 centralGapOf
const DUE = { gapMs: 120 * 1000, slackMs: 5 * 1000 };
const GAP_RANGE_S = [30, 600];
// 寫失敗之後的冷卻：第 1 次 30 秒，之後每次加倍，最多 5 分鐘（新詞不要等太久）；失敗記錄留 1 小時
const FAIL = { cooldownS: 30, maxCooldownS: 300, ttlS: 3600, dropAfter: 2 };
// 觀眾送來的詞先等 15 秒才上投影幕（後台可以在這段時間取消）；環境變數 SPIRIT_WORD_HOLD_S（0–120 秒）可以改，見 api/word.js
const WORD_HOLD_MS = 15000;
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

/**
 * 可以當中央參考歌的：坪林、reference_ok、有一段四句全押韻、情緒不是哀怨、不在 CENTRAL_EXCLUDE、
 * 歌名與那一段畫得出來（投影幕顯示歌名；精靈學了畫不出來的字也會照寫）；照 id 排
 */
function referencePool(data) {
  return (data.songs || [])
    .filter((s) => s.region === '坪林' && s.tags && s.tags.reference_ok === true && rhymingStanza(s) >= 0)
    .filter((s) => renderable(s.title + s.stanzas[rhymingStanza(s)].map((l) => l.han).join('')))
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

/**
 * 詞（字串或 { han, mandarin }）能不能上投影幕 → null｜'empty'｜'too_long'（超過 10 個字，空白不算）｜'blocked'｜'glyph'
 * 不雅詞用觀眾模式（blocklist.js：拆字、注音、符號、英文都看）；glyph：投影幕的字型畫不出來的字
 */
function wordProblem(w) {
  const han = typeof w === 'string' ? str(w) : str(w && w.han);
  if (!han) return 'empty';
  if (Array.from(han.replace(/\s/g, '')).length > WORD_MAX_CHARS) return 'too_long';
  if (isBlockedWord(typeof w === 'string' ? han : w, undefined, { mode: 'visitor' })) return 'blocked';
  if (!renderable(han)) return 'glyph';
  return null;
}

/** 這一筆詞庫的詞現在看不看得到（觀眾送的詞 showAt 之前看不到；沒有 showAt 的一律看得到） */
function visible(w, now) {
  return !(Number(w && w.showAt) > now);
}

/** 觀眾的詞要等多久（毫秒）：opts.holdMs（0–120000 的整數）→ 預設 WORD_HOLD_MS */
function holdOf(opts) {
  const h = opts && opts.holdMs;
  return Number.isInteger(h) && h >= 0 && h <= 120000 ? h : WORD_HOLD_MS;
}

/** 存一組 offer（EX 3600）→ offerId。/api/duet 給的 offer 沒有詞（words: []），觀眾送自己寫的字；
 *  原本給 3 個詞的 /api/spirit 2026-12-04 拿掉了 */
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
/** 一個詞進詞庫、排進待寫的 7 個指令（觀眾的詞與後台給的詞走同一條路） */
function addCommands(entry) {
  return [
    ['lpush', KEY.words, JSON.stringify(entry)],
    ['ltrim', KEY.words, 0, WORDS_MAX - 1],
    ['incr', KEY.total],
    ['zincrby', KEY.freq, 1, entry.han],
    ['lpush', KEY.pending, entry.han],
    ['ltrim', KEY.pending, 0, PENDING_MAX - 1],
    ['incr', KEY.rev],
  ];
}

/** opts.holdMs：觀眾的詞要等多久才上投影幕（> 0 才加 showAt；takeWord、takeText 給，後台的詞不給） */
async function addWord(store, word, now, opts) {
  const hold = opts && Number(opts.holdMs) > 0 ? Number(opts.holdMs) : 0;
  const entry = Object.assign(cleanWord(word), { at: now }, hold ? { showAt: now + hold } : {});
  if (wordProblem(entry)) return null;
  const res = await store.batch(addCommands(entry), { atomic: true });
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
 *   投影幕的字型畫不出來 → { glyph: true }（一樣放回去）
 *   否則 → { word, total }（opts.holdMs：等多久才上投影幕，預設 WORD_HOLD_MS）
 * offer 用 GETDEL 拿（同一組詞連按兩次只會上傳一次）；拿到之後寫詞庫失敗（Redis 出錯）就把 offer 放回去再丟錯，
 * 觀眾重試時不會變成 410。少數情況（寫進去了但回應逾時）重試會多上傳一次，可以接受。
 */
async function takeWord(store, offerId, index, now, opts) {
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
    return problem === 'too_long' ? { tooLong: true } : problem === 'glyph' ? { glyph: true } : { blocked: true };
  }
  try {
    if (await removedRecently(store, cleanWord(w).han, now)) {
      await restoreOffer(store, offerId, raw, offer, now);
      return { blocked: true };
    }
    return await addWord(store, w, now, { holdMs: holdOf(opts) });
  } catch (err) {
    await restoreOffer(store, offerId, raw, offer, now);
    throw err;
  }
}

/* ---------- 觀眾自己寫的一片茶葉（手機 ?v=love 與對褒頁） ---------- */

const LEAF_MAX_CHARS = 2;   // 茶葉上寫一個字（最多兩個字）

// 一般的 CJK 統一漢字（基本區、擴充 A、擴充 B 以後）。相容漢字、康熙部首做完 NFKC 還留著的、々〇〆 這類都不收
const LEAF_CHAR_RE = /^[㐀-䶿一-鿿\u{20000}-\u{3134F}]$/u;
// 一個字單獨出現才擋的字裡，茶葉要另外小心的：含「幹」「屎」的兩字茶葉只收 LEAF_EXACT_OK
// （「操」「靠」「尻」這些單獨一個字時 blocklist.js 就擋了；兩個字的「依靠」「操煩」「尻川」是正常的詞）
const LEAF_STRICT = ['幹', '屎'];
// 含「幹」「屎」的兩字茶葉：只收這些正常的詞（「幹幹」「屎屎」「幹啦」這類一律擋；單獨一個字本來就擋）
const LEAF_EXACT_OK = ['目屎', '能幹', '樹幹', '骨幹', '才幹', '主幹', '枝幹', '軀幹', '精幹', '實幹', '苦幹', '幹部', '幹線', '幹事', '幹活', '幹勁', '幹練', '幹嘛'];
// 茶葉只有一兩個字、直接上投影幕：這些整片剛好是它就不收（當答案、寫在句子裡不一定是那個意思，所以不放進 blocklist.js）
const LEAF_BAD = ['舔', '屁', '尿', '臀', '老二', '內褲', '胸部', '胸罩', '奶罩', '內衣', '好色', '性感', '鳥鳥', '咪咪', '屁股', '屁屁', '放屁', '大便',
  '下體', '私處', '色圖', '上床', '硬了', '濕了', '強上', '被操', '操爆', '老母', '波霸'];
// 華語的複數詞尾：台語不用（「們」單獨出現、或接在詞後面，寫歌檢查 lib/spirit/mandarin.js 一律算華語詞）
const PLURAL_MEN = ['們', '们'];

/** 觀眾寫的字 → 要存的寫法（去掉空白、NFKC；簡體照原樣） */
function leafText(text) {
  return Array.from(str(text).replace(/\s/g, '')).map(nfkc).join('');
}

/**
 * 觀眾寫的字 → null（可以收）｜'empty'｜'not_han'（不是漢字）｜'glyph'（投影幕的字型畫不出來）｜'too_long'（超過 max 個字，預設兩個）｜'blocked'
 * 後台給的詞也用這個檢查，max 是 4（STAFF_WORD_MAX_CHARS）。含「幹」「屎」的詞只收 LEAF_EXACT_OK 裡的，所以三個字以上的（例如「目屎流」）一律不收。
 * 「們」：只有「們」（們、們們）→ 'blocked'（不是一個詞，寫歌檢查又一定算華語詞）；「…們」去掉「們」照樣要過得了這些檢查
 * （leafWord 會換成去掉「們」的詞：「屁們」→ 'blocked'）
 */
function leafProblem(text, max) {
  const t = leafText(text);
  if (!t) return 'empty';
  const chars = Array.from(t);
  if (!chars.every((c) => LEAF_CHAR_RE.test(c))) return 'not_han';
  if (!renderable(t)) return 'glyph';
  if (chars.length > (max || LEAF_MAX_CHARS)) return 'too_long';
  if (isBlockedWord(t, undefined, { mode: 'visitor' })) return 'blocked';
  const norm = normalizeChars(chars);
  if (LEAF_BAD.includes(norm.join(''))) return 'blocked';
  // 「干」不當「幹」看（豆干、筍干、干焦、若干、相干；單獨的「干」「干你」blocklist.js 已經擋了）
  const strict = chars.map((c, i) => (nfkc(c) === '干' ? '干' : norm[i]));
  if (strict.some((c) => LEAF_STRICT.includes(c)) && !LEAF_EXACT_OK.includes(norm.join(''))) return 'blocked';
  if (PLURAL_MEN.includes(chars[chars.length - 1])) {
    if (chars.every((c) => PLURAL_MEN.includes(c))) return 'blocked';
    return leafProblem(chars.slice(0, -1).join(''), max);
  }
  return null;
}

/** 字 → 台羅（每個字取讀音表的第一個讀音，用連字號接起來；有一個字查不到就留空，投影端照樣顯示漢字） */
function leafTailo(text, data) {
  const readings = (data && data.readings) || {};
  const syl = Array.from(text).map((ch) => (Object.prototype.hasOwnProperty.call(readings, ch) && readings[ch][0]) || '');
  return syl.every(Boolean) ? syl.join('-') : '';
}

/**
 * 寫的字（leafText 之後）要換成的台語詞 → { han, tailo }（tailo 是 null：照讀音表查）｜null（不用換）：
 *   1. 整個詞是 lib/spirit/taigi-words.js 表裡的華語詞 → 表裡的台語詞（開心 → 歡喜 huann-hí；他們 → 怹 in）
 *   2. 表裡沒有的「…們」→ 去掉「們」，剩下的再查表（孩子們 → 囡仔），查不到就是剩下的字（朋友們 → 朋友、人們 → 人）。
 *      剩下的字 leafProblem 已經檢查過（「…們」的規則）
 */
function leafTaigi(typed) {
  const tw = taigiWord(typed);
  if (tw) return tw;
  const chars = Array.from(typed);
  if (chars.length < 2 || !PLURAL_MEN.includes(chars[chars.length - 1]) || PLURAL_MEN.includes(chars[chars.length - 2])) return null;
  const base = chars.slice(0, -1).join('');
  return taigiWord(base) || { han: base, tailo: null };
}

/**
 * 觀眾或工作人員寫的字（已經過 leafProblem 檢查）→ 要存的詞 { han, tailo, mandarin }：
 * 華語詞換成台語詞（leafTaigi：開心 → 歡喜 huann-hí，台羅照表；朋友們 → 朋友，台羅從讀音表查）；
 * 其他的照原樣：寫的本來就是表裡的台語詞（歡喜、這个）台羅照表（taigiTailo，和換過來的同一個寫法），不然從讀音表查（leafTailo）。mandarin 一律是原本寫的（leafText 之後的寫法），
 * 寫歌時當作這個詞的華語意思給精靈看（例如「huann-hí（開心）」）
 */
function leafWord(text, data) {
  const typed = leafText(text);
  const tw = leafTaigi(typed);
  const han = tw ? tw.han : typed;
  return { han, tailo: (tw && tw.tailo) || taigiTailo(han) || leafTailo(han, data || DATA), mandarin: typed };
}

/**
 * 上傳觀眾自己寫的字（offer 只用來證明他真的寫過一首歌，一份 offer 只能送一次）：
 *   offer 不存在、過期或已經用過 → null；字不合格 → { problem }（offer 放回去，可以改字再送）；成功 → { word, total }
 * 華語詞換成台語詞（leafWord：開心 → 歡喜），word.han 是換過的、word.mandarin 是觀眾寫的。
 * 工作人員 2 小時內拿掉、取消過的詞不收（換過的台語詞或觀眾寫的那個，有一個是就不收：拿掉「歡喜」以後送「開心」也不收）
 * opts.holdMs：等多久才上投影幕（預設 WORD_HOLD_MS）
 */
async function takeText(store, offerId, text, now, data, opts) {
  const raw = await store.getdel(KEY.offer(offerId));
  const offer = parse(raw);
  if (!offer) return null;
  const problem = leafProblem(text);
  if (problem) {
    await restoreOffer(store, offerId, raw, offer, now);
    return { problem };
  }
  const word = leafWord(text, data);
  // 換完還有華語詞（表裡沒有、也不是「…們」的，例如「們好」）：不收，請觀眾換台語的講法（和 addStaffWords 的 'mandarin' 同一個檢查）
  if (mandarinWords(word.han).some(([m]) => isMandarinWord(m))) {
    await restoreOffer(store, offerId, raw, offer, now);
    return { problem: 'mandarin' };
  }
  try {
    if (await removedRecently(store, [word.han, word.mandarin], now)) {
      await restoreOffer(store, offerId, raw, offer, now);
      return { problem: 'blocked' };
    }
    return await addWord(store, word, now, { holdMs: holdOf(opts) });
  } catch (err) {
    await restoreOffer(store, offerId, raw, offer, now);
    throw err;
  }
}

/* ---------- 後台（api/admin.js）：工作人員給的詞 ---------- */

/** 後台給的詞（字串或字串陣列）→ 去掉頭尾空白、照順序、不重複的一串字；用空白、逗號、頓號、分號、換行分開 */
function splitStaffWords(input) {
  const list = Array.isArray(input) ? input.filter((x) => typeof x === 'string') : typeof input === 'string' ? [input] : [];
  const out = [];
  const seen = new Set();
  for (const part of list.join('\n').split(/[\s,，、;；]+/u)) {
    const t = part.trim();
    const k = leafText(t) || t;
    if (!t || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

/** 後台給的詞能不能收：和觀眾的茶葉同一套檢查（只收漢字、不雅詞名單、幹／屎的規則），但最多 4 個字（STAFF_WORD_MAX_CHARS） */
function staffProblem(text) {
  return leafProblem(text, STAFF_WORD_MAX_CHARS);
}

/** 後台還能給幾個詞：待寫最多 30 筆，留 5 個給觀眾 */
function staffRoom(pendingLen) {
  return Math.max(0, PENDING_MAX - STAFF_ROOM_RESERVE - (Number(pendingLen) || 0));
}

/** 後台紀錄（xb:admin:log）的 2 個指令 */
function adminLogCommands(entry) {
  return [['lpush', KEY.adminLog, JSON.stringify(entry)], ['ltrim', KEY.adminLog, 0, ADMIN_LOG_MAX - 1]];
}

/**
 * 工作人員一次給幾個詞（最多 10 個）：每個詞和觀眾送上來的一樣進詞庫、排進待寫（addCommands），全部在同一個 MULTI，
 * 另外記一筆後台紀錄（同一個 at，後台靠 (han, at) 認出哪些是工作人員給的；詞庫本身不標記，投影端分不出來）。
 * 待寫只給到 30 − 5 筆（staffRoom：留 5 個空位給觀眾，不然 LTRIM 會把排最久的觀眾的詞擠掉）：
 *   一個空位都沒有 → { full: true, room: 0, rejected }
 *   空位比詞少 → 先收前面幾個，其他的退回（problem 'no_room'）
 * 華語詞和觀眾的茶葉一樣換成台語詞（leafWord：開心 → 歡喜；換過以後一樣的詞只收一次），存的 mandarin 是工作人員寫的。
 * 換過以後裡面還有華語詞的（三、四個字的詞只有一部分是華語：「我們的茶」）→ 退回（problem 'mandarin'，word 是那個華語詞、
 * tw 是 lib/spirit/mandarin.js 給的台語說法）：不然投影幕上是華語詞，下一首歌又非用它不可，check.js 一定挑出 mandarin_word。
 * 觀眾的茶葉最多兩個字，整個詞換完就不會有（test/taigi-words.test.js 檢查），所以只有後台要擋。
 * → { added: [{ han, tailo, at, typed?（換過的才有：工作人員原本寫的） }], rejected: [{ text, problem, word?, tw? }], total, rev, room（加完還剩幾個空位） }
 * 沒有一個能收的 → added 是空的，不碰 Redis
 */
async function addStaffWords(store, input, now, data) {
  const rejected = [];
  const valid = [];
  for (const text of splitStaffWords(input)) {
    const problem = staffProblem(text);
    if (problem) { rejected.push({ text, problem }); continue; }
    const w = leafWord(text, data);
    const mw = mandarinWords(w.han).find(([m]) => isMandarinWord(m));
    if (mw) { rejected.push({ text, problem: 'mandarin', word: mw[0], tw: mw[1] }); continue; }
    if (valid.some((v) => v.han === w.han)) continue;
    if (valid.length >= STAFF_MAX_WORDS) rejected.push({ text, problem: 'too_many' });
    else valid.push(w);
  }
  if (!valid.length) return { added: [], rejected, total: null, rev: null, room: null };
  const room = staffRoom(await store.llen(KEY.pending));
  if (!room) return { full: true, room, rejected };
  for (const w of valid.splice(room)) rejected.push({ text: w.mandarin, problem: 'no_room' });
  const entries = valid.map((w) => Object.assign({}, w, { at: now }));
  const cmds = entries.flatMap(addCommands);
  cmds.push(...adminLogCommands({ act: 'add', words: entries.map((e) => e.han), at: now }));
  const res = await store.batch(cmds, { atomic: true });
  const last = (entries.length - 1) * 7;
  return {
    added: entries.map((e) => Object.assign({ han: e.han, tailo: e.tailo, at: e.at }, e.mandarin !== e.han ? { typed: e.mandarin } : {})),
    rejected,
    total: Number(res[last + 2]),
    rev: Number(res[last + 6]),
    room: room - valid.length,
  };
}

/**
 * 這首中央歌（xb:central 或 recent 的一筆）有沒有用到 han：wordsUsed 裡有，或（兩個字以上的詞）原樣出現在歌詞裡。
 * 一個字的詞只看 wordsUsed：不然拿掉「水」「山」會把幾乎每一首都算進去（歌詞裡到處都有這些字）。
 */
function usesWord(c, han) {
  return Boolean(c && ((Array.isArray(c.wordsUsed) && c.wordsUsed.includes(han))
    || (Array.from(han).length >= 2 && c.song && Array.isArray(c.song.lines)
      && c.song.lines.some((l) => l && typeof l.han === 'string' && l.han.includes(han)))));
}

/** xb:central:dropped 的原始字串 → 撤下的歌的 at（數字陣列，新的在前） */
function droppedOf(raw) {
  const v = parse(raw);
  return Array.isArray(v) ? v.filter((x) => typeof x === 'number' && Number.isFinite(x) && x > 0).slice(0, DROPPED_MAX) : [];
}
/**
 * 工作人員 REMOVED_BLOCK_MS 內拿掉或取消過這個詞嗎（觀眾再送一次時看；多 1 個 GET）。
 * han 可以是一個詞或幾個寫法的陣列（換過的台語詞＋觀眾寫的華語詞），有一個拿掉過就算。
 * 後台一次拿掉勾選的詞時沒勾「兩小時內觀眾再送也不收」的（only: 'song'）不算：只擋正在寫的歌，觀眾馬上可以再送（測試用，2026-12-05）
 */
async function removedRecently(store, han, now) {
  const hans = (Array.isArray(han) ? han : [han]).filter(Boolean);
  return removedOf(await store.get(KEY.removed)).some((r) => hans.includes(r.han) && r.only !== 'song' && now - r.at < REMOVED_BLOCK_MS);
}
/** 記進 xb:words:removed 的新清單：新的放前面，同一個詞舊的那筆拿掉，過了 REMOVED_BLOCK_MS 的也拿掉（一次拿掉 50 個時才不會把還在擋的擠掉），最多 REMOVED_MAX 筆 */
function removedListWith(removedRaw, add, now) {
  const hans = new Set(add.map((x) => x.han));
  return [...add, ...removedOf(removedRaw).filter((x) => !hans.has(x.han) && now - x.at < REMOVED_BLOCK_MS)].slice(0, REMOVED_MAX);
}

/** xb:words:removed 的原始字串 → [{ han, at }] */
function removedOf(raw) {
  const v = parse(raw);
  return Array.isArray(v) ? v.filter((x) => x && typeof x.han === 'string' && x.han && Number.isFinite(x.at)).slice(0, REMOVED_MAX) : [];
}
/** 把這幾首撤下的 at 記進 xb:central:dropped 的指令（已經有的不重複）；沒有要記的 → null */
function droppedCommand(prevRaw, ats) {
  const prev = droppedOf(prevRaw);
  const add = [...new Set(ats.filter((x) => typeof x === 'number' && Number.isFinite(x) && x > 0 && !prev.includes(x)))];
  if (!add.length) return null;
  return ['set', KEY.dropped, JSON.stringify([...add, ...prev].slice(0, DROPPED_MAX))];
}

/**
 * 工作人員拿掉一個詞（tools/remove-word.js、後台）：xb:words 裡所有這個詞（LREM）、xb:wordfreq 的次數（ZREM）、待寫的（LREM），
 * 詞庫版本加一（開著的投影端才會照新的詞庫換掉畫面上的詞，就算拿掉的是最新的那個）。
 * 累計上傳數不變；只有還在等（15 秒，還沒上投影幕）的那幾筆從累計數扣掉（DECRBY），和取消一樣當作沒送過。dropSong：目前的中央歌用到這個詞（usesWord：wordsUsed，或兩個字以上的詞出現在歌詞裡）就一起刪掉，
 * 投影端會再寫一首；投影端輪流的之前幾首用到的也一起拿掉，撤下的歌的 at 記進 xb:central:dropped（投影端的壺也跟著拿掉）。
 * 不管 dropSong，這個詞都記進 xb:words:removed（正在寫的那一首如果用到它，就不放上去，見 runCentral）。
 * dryRun：只看不刪。→ { entries（詞庫裡有幾筆）, removed, freq（ZREM 刪掉的數量）, inSong, inRecent（之前幾首裡用到的首數）, songDropped }
 * opts.detail：另外帶 { songs（投影端現在輪流的首數）, songsLeft（照 dropSong 撤下後還剩幾首） }（後台用）
 * opts.now：記進 xb:words:removed 的時間（預設 Date.now()）
 * 和後台一次拿掉好幾個詞（removeWords）走同一條路，只是只有一個詞。
 */
async function removeWord(store, han, opts) {
  const target = str(han);
  if (!target) throw new Error('沒有給要拿掉的詞');
  const o = opts || {};
  const r = await removeWords(store, [target], { dryRun: o.dryRun, dropSong: o.dropSong, now: o.now });
  const w = r.words[0];
  return Object.assign({ entries: w.entries, removed: r.removed, freq: r.freq, inSong: w.inSong, inRecent: w.inRecent, songDropped: r.songDropped },
    o.detail ? { songs: r.songs, songsLeft: r.songsLeft } : {}, r.held && !o.dryRun ? { held: r.held } : {});
}

/**
 * 後台一次拿掉好幾個詞（「拿掉勾選的詞」，2026-12-05 使用者：「詞庫這邊可以同時勾選拿掉或清空方便我做測試」）：
 * 每個詞都和 removeWord 一樣——詞庫裡所有的筆數（LREM）、次數（ZREM）、待寫（LREM）、記進 xb:words:removed（2 小時內觀眾再送也不收，
 * 正在寫的歌用到就不放上去）、還在等（15 秒）的那幾筆從累計數扣掉（像取消一樣當作沒送過，不用先按「取消」）；
 * dropSong：目前的歌、輪流的之前幾首只要用到其中一個詞就一起撤下（記進 xb:central:dropped）。詞庫版本只加一次。
 * Redis：讀一次（一個 pipeline：LRANGE xb:words＋MGET 歌、輪流的、撤下的、拿掉的詞；opts.pending 另外 LRANGE 待寫）、
 * 寫一次（一個 MULTI；opts.log 給了就把那筆後台紀錄也放進同一個 MULTI，補上 entries、held、songsDropped 三個數量）。
 * hans：要拿掉的詞（已經正規化；重複的只算一次）。opts：{ dryRun, dropSong, now, pending, log, block }
 * opts.block === false：記進 xb:words:removed 時標 only: 'song'——還是擋正在寫的歌（runCentral），但觀眾馬上可以再送（removedRecently 不算；後台測試用）
 * → { words: [{ han, entries, held, inPending?（opts.pending 才有）, inSong, inRecent }],
 *     entries, held（還在等的筆數）, removed, freq, inSong（目前的歌用到其中一個）, inRecent（之前幾首裡用到的首數）,
 *     songHits: [{ where: 'current'|'recent', at, title, words }]（用到這些詞的歌）, songDropped（目前的歌撤下了嗎）, songsDropped（撤下幾首）,
 *     songs（投影端現在輪流的首數）, songsLeft（照 dropSong 撤下後還剩幾首；dryRun 時是「一起撤下的話」） }
 */
async function removeWords(store, hans, opts) {
  const o = opts || {};
  const targets = [...new Set((Array.isArray(hans) ? hans : []).map(str).filter(Boolean))];
  if (!targets.length) throw new Error('沒有給要拿掉的詞');
  const reads = [['lrange', KEY.words, 0, WORDS_MAX - 1], ['mget', KEY.central, KEY.recent, KEY.dropped, KEY.removed]];
  if (o.pending) reads.push(['lrange', KEY.pending, 0, PENDING_MAX - 1]);
  const [allRaw, values, pendingRaw] = await store.batch(reads);
  const all = allRaw || [];
  const [centralRaw, recentRaw, droppedRaw, removedRaw] = Array.isArray(values) ? values : [];
  const at = Number.isFinite(o.now) ? o.now : Date.now();
  const pendingSet = new Set((pendingRaw || []).map(str));
  const c = parse(centralRaw);
  const recent = recentOf(recentRaw);
  // 每個詞：詞庫裡的原始字串（LREM 要一模一樣的字串）、筆數、還在等的筆數
  const byHan = new Map(targets.map((t) => [t, { raws: new Set(), entries: 0, held: 0 }]));
  for (const r of all) {
    const w = parse(r);
    const row = w && typeof w.han === 'string' ? byHan.get(w.han) : null;
    if (!row) continue;
    row.raws.add(r);
    row.entries++;
    if (!visible(w, at)) row.held++;
  }
  // 哪些歌用到（usesWord：wordsUsed，或兩個字以上的詞出現在歌詞裡）
  const hitsOf = (song) => targets.filter((t) => usesWord(song, t));
  const songHits = [];
  const curHits = c ? hitsOf(c) : [];
  if (curHits.length) songHits.push({ where: 'current', at: c.at, title: str(c.song && c.song.title), words: curHits });
  const keep = [];
  for (const r of recent) {
    const hit = hitsOf(r);
    if (hit.length) songHits.push({ where: 'recent', at: r.at, title: str(r.song && r.song.title), words: hit });
    else keep.push(r);
  }
  const inSong = curHits.length > 0;
  const inRecent = recent.length - keep.length;
  const words = targets.map((t) => {
    const row = byHan.get(t);
    return Object.assign({ han: t, entries: row.entries, held: row.held }, o.pending ? { inPending: pendingSet.has(t) } : {},
      { inSong: curHits.includes(t), inRecent: recent.filter((r) => usesWord(r, t)).length });
  });
  const entries = words.reduce((a, w) => a + w.entries, 0);
  const held = words.reduce((a, w) => a + w.held, 0);
  const dropSong = Boolean(o.dropSong && inSong);
  const songs = (c ? 1 : 0) + recent.length;
  const base = { words, entries, held, inSong, inRecent, songHits, songs };
  if (o.dryRun) {
    return Object.assign(base, { removed: 0, freq: 0, songDropped: false, songsDropped: 0, songsLeft: (c && !inSong ? 1 : 0) + keep.length });
  }
  const raws = targets.flatMap((t) => [...byHan.get(t).raws]);
  const cmds = raws.map((r) => ['lrem', KEY.words, 0, r]);
  for (const t of targets) cmds.push(['zrem', KEY.freq, t]);
  for (const t of targets) cmds.push(['lrem', KEY.pending, 0, t]);
  const gone = [];
  if (dropSong) { cmds.push(['del', KEY.central]); gone.push(c.at); }
  if (o.dropSong && inRecent) {
    cmds.push(['set', KEY.recent, JSON.stringify(keep)]);
    for (const r of recent) if (!keep.includes(r)) gone.push(r.at);
  }
  const tomb = droppedCommand(droppedRaw, gone);
  if (tomb) cmds.push(tomb);
  if (held) cmds.push(['decrby', KEY.total, held]);
  const removedList = removedListWith(removedRaw, targets.map((t) => (o.block === false ? { han: t, at, only: 'song' } : { han: t, at })), at);
  cmds.push(['set', KEY.removed, JSON.stringify(removedList)]);
  cmds.push(['incr', KEY.rev]);
  const songsDropped = (dropSong ? 1 : 0) + (o.dropSong ? inRecent : 0);
  // 後台紀錄：呼叫端給的那筆，再補上數量（筆數、還在等的、撤下幾首；不記詞）
  if (o.log) cmds.push(...adminLogCommands(Object.assign({}, o.log, { entries, held, songsDropped })));
  const res = await store.batch(cmds, { atomic: true });
  const removed = res.slice(0, raws.length).reduce((a, n) => a + (Number(n) || 0), 0);
  const freq = res.slice(raws.length, raws.length + targets.length).reduce((a, n) => a + (Number(n) || 0), 0);
  return Object.assign(base, { removed, freq, songDropped: dropSong, songsDropped,
    songsLeft: (c && !dropSong ? 1 : 0) + (o.dropSong ? keep.length : recent.length) });
}

/**
 * 後台「取消」剛送來、還在等（showAt > now）的觀眾詞：只拿掉還在等的那幾筆，像沒送過一樣——
 * 詞庫裡那幾筆（LREM）、待寫裡最新的同樣筆數（LREM count>0 從頭拿，頭是最新的；更早送來、已經上去的同一個詞留著）、
 * 次數（ZINCRBY −n；這個詞已經沒有別的筆就 ZREM）、累計數（DECRBY n）、詞庫版本加一、記一筆後台紀錄。
 * 讀 1 個指令＋一個 MULTI。→ { cancelled（拿掉幾筆）, total? }；沒有還在等的（已經上投影幕了、或根本沒有）→ { cancelled: 0 }
 */
async function cancelWord(store, han, now) {
  const target = str(han);
  if (!target) throw new Error('沒有給要取消的詞');
  const [allRaw, removedRaw] = await store.batch([['lrange', KEY.words, 0, WORDS_MAX - 1], ['get', KEY.removed]]);
  const all = allRaw || [];
  const mine = all.filter((r) => { const w = parse(r); return w && w.han === target; });
  const held = mine.filter((r) => !visible(parse(r), now));
  if (!held.length) return { cancelled: 0 };
  const left = mine.length - held.length;
  const cmds = [...new Set(held)].map((r) => ['lrem', KEY.words, 0, r]);
  cmds.push(['lrem', KEY.pending, held.length, target]);
  cmds.push(left ? ['zincrby', KEY.freq, -held.length, target] : ['zrem', KEY.freq, target]);
  // 記進拿掉的詞：正在寫的歌用到它就不放上去，觀眾 2 小時內再送一樣的詞也不收
  cmds.push(['set', KEY.removed, JSON.stringify(removedListWith(removedRaw, [{ han: target, at: now }], now))]);
  cmds.push(['decrby', KEY.total, held.length]);
  cmds.push(['incr', KEY.rev]);
  cmds.push(...adminLogCommands({ act: 'cancel', words: [target], at: now }));
  const res = await store.batch(cmds, { atomic: true });
  return { cancelled: held.length, total: Number(res[res.length - 4]) };
}

/**
 * 後台「撤下這首」：
 *   at 是目前這首 → DEL xb:central（投影端改輪流之前的歌，沒有中央歌就 due，半分鐘內再寫一首）
 *   是輪流的之前幾首之一 → 從 recent 拿掉
 *   是 archive 裡更早的一首（最近 200 首）→ 只記撤下（投影端 localStorage 的壺裡如果還有，會跟著拿掉）
 * 三種都把 at 記進 xb:central:dropped（剛好有人在寫歌時，存檔前會再濾一次，撤下的歌不會跟著 recent 回來），
 * 詞庫版本加一（投影端才會接受「這首不見了」）。history 與 archive 都留著。
 * → { where: 'current' | 'recent' | 'archive' }；找不到或已經撤下過 → null
 */
async function dropSong(store, at) {
  const [centralRaw, recentRaw, droppedRaw] = await store.mget(KEY.central, KEY.recent, KEY.dropped);
  const c = parse(centralRaw);
  const cmds = [];
  let where;
  if (c && c.at === at) {
    cmds.push(['del', KEY.central]);
    where = 'current';
  } else {
    const recent = recentOf(recentRaw);
    const keep = recent.filter((r) => r.at !== at);
    if (keep.length !== recent.length) {
      cmds.push(['set', KEY.recent, JSON.stringify(keep)]);
      where = 'recent';
    } else {
      if (droppedOf(droppedRaw).includes(at)) return null;
      const archive = (await store.lrange(KEY.archive, 0, ARCHIVE_DROP_SCAN - 1)).map(parse);
      if (!archive.some((x) => x && x.at === at)) return null;
      where = 'archive';
    }
  }
  const tomb = droppedCommand(droppedRaw, [at]);
  if (tomb) cmds.push(tomb);
  cmds.push(['incr', KEY.rev]);
  await store.batch(cmds, { atomic: true });
  return { where };
}

/* ---------- 投影幕版面（後台設定） ---------- */

function clampRound(v, range) {
  return Math.round(Math.min(range[1], Math.max(range[0], v)));
}

/** xb:stage:display 的原始字串 → { mode, black, pot, v }；壞掉、mode 不是 full／half 就當沒有（null） */
function displayOf(raw) {
  const d = parse(raw);
  if (!d || typeof d !== 'object' || (d.mode !== 'full' && d.mode !== 'half')) return null;
  const num = (v, k) => (typeof v === 'number' && Number.isFinite(v) ? clampRound(v, DISPLAY_RANGE[k]) : DISPLAY_DEFAULT[k]);
  return { mode: d.mode, black: num(d.black, 'black'), pot: num(d.pot, 'pot'), v: Number.isFinite(d.v) ? d.v : 0 };
}

/**
 * 後台送來的版面 → { display: { mode, black, pot } } | { error: 'mode' | 'black' | 'pot' }
 * mode 一定要是 full 或 half；black／pot 沒給就用 prev（目前的設定）或預設；給了一定要是有限的數字（或數字字串），
 * 超出範圍就夾到範圍裡（black 30–70、pot 0–120），取整數
 */
function displayInput(body, prev) {
  const b = body || {};
  if (b.mode !== 'full' && b.mode !== 'half') return { error: 'mode' };
  const base = prev || DISPLAY_DEFAULT;
  const out = { mode: b.mode };
  for (const k of ['black', 'pot']) {
    if (b[k] === undefined || b[k] === null) { out[k] = base[k]; continue; }
    // 數字字串只收十進位（不收 0x30、1e1 這種）
    const v = typeof b[k] === 'string' ? (/^\s*-?\d+(\.\d+)?\s*$/.test(b[k]) ? Number(b[k]) : NaN) : b[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) return { error: k };
    out[k] = clampRound(v, DISPLAY_RANGE[k]);
  }
  return { display: out };
}

/** 存後台選的版面；v 一定比上一次大（投影端靠它分辨 CDN 的舊快取）→ 存進去的那一份。prev：已經讀過的目前設定（省一次 GET） */
async function saveDisplay(store, display, now, prev) {
  const p = prev === undefined ? displayOf(await store.get(KEY.display)) : prev;
  const d = { mode: display.mode, black: display.black, pot: display.pot, v: Math.max(now, p ? p.v + 1 : 0) };
  await store.batch([['set', KEY.display, JSON.stringify(d)], ...adminLogCommands({ act: 'display', mode: d.mode, black: d.black, pot: d.pot, at: now })], { atomic: true });
  return d;
}

/* ---------- 狀態 ---------- */

/**
 * 存起來的中央歌（xb:central 或 recent 的一筆）能不能給人看：歌名、歌詞（文字模式）、白話（blockedInProse）沒有不雅詞、
 * 字型都畫得出來。之後才加進名單的詞，已經存起來的歌也跟著不放（讀的時候濾，不改 Redis）。
 * 結果照 at＋歌名＋SPIRIT_BLOCKED_WORDS 記著（GET 每次都讀同樣的幾首）
 */
const SHOWN_CACHE_MAX = 200;
const shownCache = new Map();
function songShowable(c) {
  if (!c || !c.song || !Array.isArray(c.song.lines)) return false;
  const song = c.song;
  const key = [c.at, song.title, song.translation, song.lines.map((l) => l && l.han).join('/'), process.env.SPIRIT_BLOCKED_WORDS || ''].join('|');
  if (shownCache.has(key)) return shownCache.get(key);
  const ok = !shownProblem([
    ['title', song.title, 'lyric'],
    ...song.lines.map((l, i) => [`line${i + 1}`, l && l.han, 'lyric']),
    ['translation', song.translation, 'prose'],
  ]);
  if (shownCache.size >= SHOWN_CACHE_MAX) shownCache.delete(shownCache.keys().next().value);
  shownCache.set(key, ok);
  return ok;
}

/** xb:central:recent 的原始字串 → 陣列（壞掉或不是陣列就當沒有；不能給人看的歌濾掉，見 songShowable） */
function recentOf(raw) {
  const v = parse(raw);
  return Array.isArray(v) ? v.filter((r) => r && r.song && Array.isArray(r.song.lines) && songShowable(r)) : [];
}

/**
 * xb:words:pending（新的在前，可能重複）→ 待寫的詞：最舊的在前、去重（留最早的位置）；不能上投影幕的不算。
 * entries（選填，xb:words 讀到的那一段，已 parse）＋now：還在等的詞（showAt > now）不算——
 * 那一段裡有這個詞、而且每一筆都還在等，才當它還在等（之前已經上去過的詞，再送一次照樣算待寫：它已經公開了）；
 * 那一段裡沒有這個詞（很舊）就算看得到。
 */
function pendingOf(raws, entries, now) {
  const heldHan = new Set();
  if (Array.isArray(entries) && Number.isFinite(now)) {
    const seen = new Map();
    for (const w of entries) {
      if (!w || !w.han) continue;
      const v = visible(w, now);
      seen.set(w.han, (seen.get(w.han) || false) || v);
    }
    for (const [han, anyVisible] of seen) if (!anyVisible) heldHan.add(han);
  }
  const out = [];
  for (const r of [...(raws || [])].reverse()) {
    const han = str(r);
    if (!out.includes(han) && !heldHan.has(han) && !wordProblem(han)) out.push(han);
  }
  return out;
}

/** xb:words 讀到的那一段（已 parse）裡還在等的詞 → [{ han, at, showAt, typed? }]，最舊的在前（typed：換成台語詞以前觀眾寫的，見 typedOf） */
function heldOf(entries, now) {
  return (entries || []).filter((w) => w && w.han && !visible(w, now) && !wordProblem(w))
    .map((w) => Object.assign({ han: w.han, at: Number(w.at) || 0, showAt: Number(w.showAt) }, typedOf(w) ? { typed: typedOf(w) } : {}))
    .reverse();
}

/**
 * 詞庫的一筆是從華語詞換成台語詞的嗎 → 原本寫的華語詞（開心）；不是 → null。
 * 只認得 leafTaigi 換得出來的（mandarin 換過剛好是 han）：以前精靈給的詞 mandarin 是華語意思（「雲和霧」），不算
 */
function typedOf(w) {
  const m = str(w && w.mandarin);
  if (!m || m === w.han) return null;
  const tw = leafTaigi(m);
  return tw && tw.han === w.han ? m : null;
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

/**
 * Redis 讀回來的原始值 → 狀態 { central, fail, total, rev, recent, locked, words, pending, held, display?（後台設定過才有）,
 *   dropped?（撤下過歌才有）, reset?（清空重新開始過才有，resetOf） }
 * now：還在等的觀眾詞（showAt > now）不放進 words、pending，total 也先不算它們（held 列出來給後台）。
 * v.window（選填）：拿來判斷待寫的詞還在不在等的 xb:words 那一段（原始字串；預設 v.words）
 * 不能給人看的中央歌（songShowable）當作沒有：central 是 null，投影端就會再寫一首
 */
function stateFrom(v, now) {
  const t = Number.isFinite(now) ? now : Date.now();
  const display = displayOf(v.display);
  const dropped = droppedOf(v.dropped);
  const reset = resetOf(v.reset);
  const entries = (v.words || []).map(parse).filter((w) => w && !wordProblem(w));
  const window = v.window ? v.window.map(parse) : entries;
  const held = heldOf(window, t);
  const central = parse(v.central);
  return Object.assign({
    central: central && songShowable(central) ? central : null,
    fail: parse(v.fail),
    total: Math.max(0, (Number(v.total) || 0) - held.length),
    rev: Number(v.rev) || 0,
    recent: recentOf(v.recent),
    locked: v.lock != null,
    words: entries.filter((w) => visible(w, t)).slice(0, STAGE_WORDS),
    pending: pendingOf(v.pending, window, t),
    held,
  }, display ? { display } : {}, dropped.length ? { dropped } : {}, reset ? { reset } : {});
}

/**
 * GET /api/central 要的全部狀態：一個 pipeline、3 個 Redis 指令（MGET xb:central xb:central:fail xb:words:total
 * xb:central:lock xb:central:recent xb:words:rev xb:stage:display xb:central:dropped xb:reset、LRANGE xb:words 0 79、LRANGE xb:words:pending 0 29）。
 * 歌和詞庫版本在同一個 MGET 裡讀，投影端拿版本判斷整份回應新舊時，歌也跟著對得上。
 * 「清空重新開始」的時間（xb:reset，2026-12-05）也放進同一個 MGET：多讀一個 key 不多算一個指令
 * now：還在等的觀眾詞照它濾掉（見 stateFrom）；沒給就是現在
 */
async function readState(store, now) {
  const [values, words, pending] = await store.batch([
    ['mget', KEY.central, KEY.fail, KEY.total, KEY.lock, KEY.recent, KEY.rev, KEY.display, KEY.dropped, KEY.reset],
    ['lrange', KEY.words, 0, STAGE_WINDOW - 1],
    ['lrange', KEY.pending, 0, PENDING_MAX - 1],
  ]);
  const [central, fail, total, lock, recent, rev, display, dropped, reset] = Array.isArray(values) ? values : [];
  return stateFrom({ central, fail, total, lock, recent, rev, display, dropped, reset, words, pending }, now);
}

/**
 * 兩首中央歌至少隔多久（毫秒）：環境變數 SPIRIT_CENTRAL_GAP_S（整數秒；小於 30 當 30、大於 600 當 600）→ 預設 DUE.gapMs（2 分鐘）。
 * 不是整數（空的、小數、字、負數）就用預設
 */
function centralGapOf(env) {
  const raw = (env || process.env).SPIRIT_CENTRAL_GAP_S;
  const s = String(raw == null ? '' : raw).trim();
  if (!/^\d+$/.test(s)) return DUE.gapMs;
  return Math.min(GAP_RANGE_S[1], Math.max(GAP_RANGE_S[0], Number(s))) * 1000;
}
const gapOf = (gapMs) => (Number.isFinite(gapMs) && gapMs > 0 ? gapMs : DUE.gapMs);

/**
 * 該不該寫新的中央歌（state 是 readState 的結果；gapMs 是 centralGapOf 的結果，沒給就是 2 分鐘）：
 *   有待寫的詞（還沒有中央歌時，詞庫裡有詞也算：馬上寫），而且距上一首「開始寫」至少 gapMs 減 5 秒誤差（預設 1:55）；
 *   有人正在寫（生成鎖）、寫失敗後的冷卻中（fail.until 之前）一律不 due
 */
function isDue(state, now, gapMs) {
  const s = state || {};
  if (s.locked) return false;
  if (s.fail && Number(s.fail.until) > now) return false;
  const waiting = Array.isArray(s.pending) && s.pending.length > 0;
  const c = s.central;
  if (!c) return waiting || s.total > 0;
  const started = Number(c.startedAt) || Number(c.at) || 0;
  return waiting && now - started >= gapOf(gapMs) - DUE.slackMs;
}

/**
 * 下一首最早什麼時候開始寫（毫秒時間戳）：上一首開始寫＋gapMs；寫失敗後的冷卻更晚就照冷卻（fail.until）。
 * 只在有待寫的詞、已經有中央歌、沒有人正在寫時才有，其他時候是 null；只用已經讀到的狀態，不多花 Redis 指令。
 * 投影端在這個時間多問一次（due 的門檻早 5 秒，所以伺服器到了這時一定已經 due）
 */
function dueAtOf(state, gapMs) {
  const s = state || {};
  const c = s.central;
  if (!c || s.locked || !Array.isArray(s.pending) || !s.pending.length) return null;
  const started = Number(c.startedAt) || Number(c.at) || 0;
  const until = s.fail ? Number(s.fail.until) || 0 : 0;
  return Math.max(started + gapOf(gapMs), until);
}

/**
 * readState → 投影端看到的形狀；後台設定過版面才有 display { mode, black, pot, v }；
 * 後台撤下過歌才有 dropped（撤下的歌的 at，投影端把自己壺裡的那幾首也拿掉）；
 * 有觀眾的詞還在等（15 秒）才有 nextAt：最早的那一個什麼時候上投影幕（毫秒時間戳；不帶是哪個詞），投影端可以那時再問一次。
 * 有待寫的詞、已經有中央歌、沒有人正在寫時才有 dueAt（dueAtOf）：下一首最早什麼時候開始寫，投影端那時再問一次、due 就請寫歌。
 * 後台「清空重新開始」過才有 reset { at, songsAt, wordsAt }（不帶備份的 id）：投影端看到比自己處理過的新的，
 * 就把自己壺裡 songsAt 以前的歌拿掉、wordsAt 以後葉子數重新算（2026-12-05）。
 * words、pending、total 都不含還在等的詞。
 * opts.gapMs：兩首至少隔多久（centralGapOf(env)；沒給就是 2 分鐘）
 */
function publicState(state, now, opts) {
  const gapMs = opts && opts.gapMs;
  const dueAt = dueAtOf(state, gapMs);
  const c = state.central;
  return Object.assign({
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
    due: isDue(state, now, gapMs),
  }, state.display ? { display: state.display } : {}, state.dropped && state.dropped.length ? { dropped: state.dropped } : {},
  state.held && state.held.length ? { nextAt: Math.min(...state.held.map((h) => h.showAt)) } : {},
  dueAt == null ? {} : { dueAt },
  state.reset ? { reset: { at: state.reset.at, songsAt: state.reset.songsAt, wordsAt: state.reset.wordsAt } } : {});
}

/* ---------- 生成 ---------- */

/**
 * 素材：最新 16 個不同的詞＋最常被上傳的 8 個（去重），附次數；required（這次一定要用的待寫詞）不在裡面就補在最後。
 * 不能上投影幕的詞不放。all：xb:words 的全部（新的在前）；top：[{ member, score }]
 * now：還在等的觀眾詞（showAt > now）不放；最常被上傳的詞如果詞庫裡每一筆都還在等，也不放（required 本來就不含它們）
 */
function buildMaterial(all, top, required, now) {
  const t = Number.isFinite(now) ? now : Date.now();
  const latest = new Map();
  const heldOnly = new Set();
  for (const w of all) {
    if (!w || !w.han || wordProblem(w)) continue;
    if (!visible(w, t)) { if (!latest.has(w.han)) heldOnly.add(w.han); continue; }
    heldOnly.delete(w.han);
    if (!latest.has(w.han)) latest.set(w.han, w);
  }
  const counts = new Map(top.map((x) => [x.member, x.score]));
  const out = [];
  const seen = new Set();
  const push = (han, w) => {
    if (!han || seen.has(han) || heldOnly.has(han) || wordProblem(w || han)) return;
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
 * 寫歌前要讀的東西（一個 pipeline、6 個指令）→ { state（同 readState，但不看生成鎖）, prev, fail, total, required, material, history, count, resetAt }
 * required：最舊的 3 個待寫詞，這首一定要寫進去；上次沒漏詞卻寫失敗（fail.solo，見 nextFail）只要最舊的 1 個。
 * count：這次是第幾首（決定參考歌）。先看 xb:central:fail 的 n（上次失敗時已經往前輪一首），
 * 再看 xb:central 的 n（history 只留 50 首，長度到頂就不會再變），都沒有時用 history 的長度。
 */
async function prepareCentral(store, now) {
  const [values, pendingRaw, allRaw, top, historyRaw, historyLen] = await store.batch([
    ['mget', KEY.central, KEY.fail, KEY.total, KEY.recent, KEY.rev, KEY.reset],
    ['lrange', KEY.pending, 0, PENDING_MAX - 1],
    ['lrange', KEY.words, 0, WORDS_MAX - 1],
    ['ztop', KEY.freq, TOP_MATERIAL],
    ['lrange', KEY.history, 0, CENTRAL_REPEAT - 1],
    ['llen', KEY.history],
  ]);
  const [central, fail, total, recent, rev, reset] = Array.isArray(values) ? values : [];
  const all = allRaw || [];
  const t = Number.isFinite(now) ? now : Date.now();
  const state = stateFrom({ central, fail, total, recent, rev, words: all.slice(0, STAGE_WORDS), window: all, pending: pendingRaw }, t);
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
    material: buildMaterial(all.map(parse), top || [], required, t),
    history: (historyRaw || []).map(parse).filter((h) => h && Array.isArray(h.lines)),
    count,
    // 讀素材時最近一次「清空重新開始」的 at（沒清過是 0）：runCentral 存檔前再讀一次，不一樣就是寫歌時清空了
    resetAt: resetAtOf(reset),
  };
}

/**
 * 請精靈寫（ctx 是 prepareCentral 的結果；ctx.required 一定要寫進去）→ { central（要存的那一筆）, checks, reference }
 * opts.startedAt：開始寫的時間（due 從這裡算兩分鐘）；沒給就是現在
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
 * LPUSH／LTRIM archive（後台的「以往的歌」，完整的一首）、DEL xb:central:fail、用到的詞從待寫 LREM 掉（＋extra）→ 新的 recent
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
    ['lpush', KEY.archive, JSON.stringify(Object.assign(stageSong(central), { n: central.n, startedAt: central.startedAt }))],
    ['ltrim', KEY.archive, 0, ARCHIVE_MAX - 1],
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
  const ctx = await prepareCentral(store, ((opts && opts.now) || Date.now)());
  const out = await writeCentral(ctx, opts);
  await saveCentral(store, out.central, ctx);
  return { central: out.central, checks: out.checks, material: ctx.material, required: ctx.required, reference: out.reference };
}

/**
 * 寫好的歌用到 15 分鐘內拿掉的詞（xb:words:removed）嗎 → 那個詞｜null。
 * wordsUsed 裡有就算；兩個字以上的詞原樣出現在歌詞裡也算（一個字的到處都有，只看 wordsUsed）
 */
function removedHit(central, removed, t) {
  const used = central.wordsUsed || [];
  const lines = ((central.song && central.song.lines) || []).map((l) => (l && typeof l.han === 'string' ? l.han : ''));
  for (const r of removed) {
    if (t - r.at > REMOVED_WINDOW_MS) continue;
    if (used.includes(r.han) || (Array.from(r.han).length >= 2 && lines.some((l) => l.includes(r.han)))) return r.han;
  }
  return null;
}

/** 存檔前把撤下的歌（xb:central:dropped）從 ctx 的上一首與 recent 濾掉，撤下的歌才不會跟著新的 recent 回來 */
function withoutDropped(ctx, dropped) {
  if (!dropped.length) return ctx;
  const gone = (c) => Boolean(c && dropped.includes(c.at));
  return Object.assign({}, ctx, {
    prev: gone(ctx.prev) ? null : ctx.prev,
    state: Object.assign({}, ctx.state, { recent: (ctx.state.recent || []).filter((r) => !gone(r)) }),
  });
}

/**
 * 寫失敗的原因（給後台看，投影端的回應不帶）→ { kind, words? }
 *   service：寫歌的服務本身有問題（金鑰、帳號、設定、程式出錯）——再按也沒用，要找技術人員
 *   busy：服務太忙、連不上、時間不夠——等一下再按
 *   word：某個詞連續兩次放不進歌裡，已經從待寫拿掉（words）
 *   missing：這次一定要用的詞沒寫進去（words）；再一次還是不行就會拿掉
 *   few：詞庫的詞太少（不到 8 個不同的詞），湊不出一首
 *   retry：其他（押韻、格律…）——再按一次通常就好
 */
function failReason(err, described, ctx, dropped) {
  const kind = described && described.kind;
  if (kind === 'auth' || kind === 'internal' || (kind === 'api' && [400, 401, 403, 404].includes(described.status))) return { kind: 'service' };
  if (kind === 'rate_limit' || kind === 'connection' || kind === 'timeout' || kind === 'api' || kind === 'out_of_time' || kind === 'aborted') return { kind: 'busy' };
  if (dropped && dropped.length) return { kind: 'word', words: dropped };
  const missing = ctx ? missingWords(err, ctx.required || []) : [];
  if (missing.length) return { kind: 'missing', words: missing };
  if (ctx && Array.isArray(ctx.material) && ctx.material.length < FEW_WORDS) return { kind: 'few' };
  return { kind: 'retry' };
}

/**
 * POST /api/central 的流程 → { status, body }
 *   不 due（沒有待寫的詞、上一首開始寫還不到 1:55（SPIRIT_CENTRAL_GAP_S 減 5 秒）、有人正在寫、寫失敗後的冷卻中）→ 200（目前狀態，generated: false）
 *   拿不到鎖 → 202 { generating: true }
 *   寫好了 → 200（新狀態，generated: true）；存歌、待寫詞拿掉和放鎖在同一個 MULTI
 *   失敗 → 500，原本的歌不變：
 *     - 精靈寫不好（修不好、時間不夠、模型出錯…）：記 xb:central:fail（冷卻 30 秒、1、2、4、最多 5 分鐘，下次換下一首參考歌；
 *       只怪最後一版漏掉的詞，同一個詞連續被怪 2 次就拿掉，見 nextFail），和放鎖在同一個 MULTI。冷卻中 GET 的 due 是 false，投影端不會再請；
 *       記不起來（Redis 出錯）就不放鎖，鎖過期前也算冷卻。
 *     - Redis 在寫歌前後出錯：不放鎖，最多 150 秒後鎖自己過期（也算冷卻）。
 * 拿鎖之前（讀狀態、SET NX）Redis 就出錯的話直接丟出去，呼叫端回 503。
 * opts：同 generateCentral，另外 { log（記失敗的那一行）, describe（錯誤 → 可以記錄的摘要）,
 *   force（後台「馬上寫一首」：不看 due——不管兩分鐘、有沒有待寫的詞、寫失敗後的冷卻——但照樣要拿生成鎖；
 *          詞庫和待寫都沒有詞 → 409，不拿鎖、不記失敗） }
 * 失敗時回傳的物件另外帶 cooldownS（記得起來時）與 reason（failReason）；都不在 body 裡，投影端拿到的回應不變。
 * 存檔前再讀 xb:central:dropped 與 xb:words:removed（寫歌時工作人員撤下的歌、拿掉的詞）：撤下的歌不會跟著 recent 回來；
 * 寫好的歌用到剛拿掉的詞就不放上去（放掉鎖、不記失敗）→ force 時 409 { code: 'removed_word' }，否則 200 generated:false。
 * 同一個 MGET 也讀 xb:reset：和讀素材時（ctx.resetAt）不是同一次清空，就是寫歌時後台清空重新開始過，這首也不放上去
 * （放掉鎖、不記失敗）→ force 時 409 { code: 'reset' }，否則 200 generated:false（清空後的狀態）。
 * 比的是哪一次清空（xb:reset 的 at），不比時鐘：清空和寫歌在不同的機器上，時鐘可能差一點（2026-12-05 檢查時發現）。
 * 寫失敗時也一樣：寫歌時清空過就不記 xb:central:fail（清空剛清掉它，舊的失敗次數、怪過的詞不會跟著回來），只放鎖。
 * 清空本身也拿生成鎖（resetCentral）：清空的那幾秒裡投影端請寫歌只會拿到 202。
 */
async function runCentral(store, opts) {
  const o = opts || {};
  const now = o.now || Date.now;
  const log = o.log || ((line) => console.error(line));
  const force = o.force === true;
  const gapMs = centralGapOf(o.env);
  const empty = { status: 409, body: { error: '詞庫裡還沒有詞，先給幾個詞' } };
  const state = await readState(store, now());
  // 生成鎖交給下面的 SET NX 判斷，有人正在寫時回 202（GET 的 due 才把鎖算進去）
  if (!force && !isDue(Object.assign({}, state, { locked: false }), now(), gapMs)) {
    return { status: 200, body: Object.assign(publicState(state, now(), { gapMs }), { generated: false }) };
  }
  if (force && !state.words.length && !state.pending.length) return empty;
  const startedAt = now();
  const got = await store.set(KEY.lock, String(startedAt), { nx: true, ex: LOCK_TTL_S });
  if (got !== 'OK') return { status: 202, body: { generating: true } };
  let phase = 'read';
  let ctx = null;
  let done;
  let recent;
  let cooldownS;
  let dropped = [];
  try {
    // 拿到鎖之後再看一次（和素材一起讀）：別台可能剛寫好、剛放掉鎖
    ctx = await prepareCentral(store, now());
    if (!force && !isDue(ctx.state, now(), gapMs)) {
      await store.del(KEY.lock).catch(() => {});
      return { status: 200, body: Object.assign(publicState(ctx.state, now(), { gapMs }), { generated: false }) };
    }
    // 素材是空的（詞都被拿掉了）：不要讓 writeCentral 丟 no_words、變成一次失敗與冷卻
    if (force && !ctx.material.length) {
      await store.del(KEY.lock).catch(() => {});
      return empty;
    }
    phase = 'write';
    done = await writeCentral(ctx, Object.assign({}, o, { startedAt }));
    phase = 'save';
    // 寫歌的這段時間裡工作人員可能撤下了歌、拿掉了詞、清空重新開始：存檔前再讀一次（1 個指令）
    const [droppedRaw, removedRaw, resetRaw] = await store.mget(KEY.dropped, KEY.removed, KEY.reset);
    // 開始寫以後才清空的（2026-12-05）：素材與 recent 是清空前讀的，存下去會把清掉的舊歌、舊詞帶回來 → 不放上去
    if (resetAtOf(resetRaw) !== ctx.resetAt) {
      await store.del(KEY.lock).catch(() => {});
      log(JSON.stringify({ spirit: 'central', kind: 'discarded', reason: 'reset' }));
      if (force) return { status: 409, body: { error: '寫歌的時候剛好清空重新開始了，這首沒有放上去；可以再按一次', code: 'reset' } };
      const after = await readState(store, now()).catch(() => ctx.state);
      return { status: 200, body: Object.assign(publicState(after, now(), { gapMs }), { generated: false }) };
    }
    const hit = removedHit(done.central, removedOf(removedRaw), now());
    // 最後一道關：歌名、歌詞、白話再看一次（不雅詞、畫不出來的字）；不放上去，和用到剛拿掉的詞一樣處理
    if (!hit && !songShowable(done.central)) {
      // 記一次失敗（冷卻，和寫失敗一樣慢慢拉長）：不然一直寫出過不了關的歌時，每兩分鐘都會再花一次寫歌的錢
      const { fail } = nextFail(ctx, new Error('gate'), now());
      await store.batch([['set', KEY.fail, JSON.stringify(fail), { ex: FAIL.ttlS }], ['del', KEY.lock]], { atomic: true })
        .catch(() => store.del(KEY.lock).catch(() => {}));
      log(JSON.stringify({ spirit: 'central', kind: 'discarded', reason: 'gate' }));
      if (force) return { status: 409, body: { error: '寫好的歌有不適合的字，沒有放上去；可以再按一次', code: 'gate' } };
      return { status: 200, body: Object.assign(publicState(ctx.state, now(), { gapMs }), { generated: false }) };
    }
    if (hit) {
      await store.del(KEY.lock).catch(() => {});
      log(JSON.stringify({ spirit: 'central', kind: 'discarded', reason: 'removed_word' }));
      if (force) return { status: 409, body: { error: `寫好的歌用到剛拿掉的「${hit}」，沒有放上去；可以再按一次`, code: 'removed_word' } };
      return { status: 200, body: Object.assign(publicState(ctx.state, now(), { gapMs }), { generated: false }) };
    }
    recent = await saveCentral(store, done.central, withoutDropped(ctx, droppedOf(droppedRaw)), [['del', KEY.lock]]);
  } catch (err) {
    const line = { spirit: 'central', kind: 'failed', phase };
    // 寫歌時清空重新開始過（多讀 1 個指令；讀不到就當沒有）：不記失敗，只放鎖
    const wiped = phase === 'write' && await store.get(KEY.reset).then((r) => resetAtOf(r) !== ctx.resetAt, () => false);
    if (wiped) {
      await store.del(KEY.lock).catch(() => {});
      line.reset = true;
    } else if (phase === 'write') {
      const t = now();
      const { fail, drop } = nextFail(ctx, err, t);
      const cmds = [['set', KEY.fail, JSON.stringify(fail), { ex: FAIL.ttlS }], ['del', KEY.lock]];
      for (const w of drop) cmds.push(['lrem', KEY.pending, 0, w]);
      try {
        await store.batch(cmds, { atomic: true });
        line.cooldownS = Math.round((fail.until - t) / 1000);
        cooldownS = line.cooldownS;
        line.fails = fail.fails;
        if (drop.length) line.dropped = drop;
        dropped = drop;
      } catch (e) {
        line.lock = 'kept';
      }
    } else {
      line.lock = 'kept';
    }
    const described = o.describe ? o.describe(err) : { error: err && err.message };
    log(JSON.stringify(Object.assign(line, described)));
    return Object.assign({ status: 500, body: { error: '精靈這次沒唱好' } }, cooldownS === undefined ? {} : { cooldownS },
      phase === 'write' ? { reason: failReason(err, described, ctx, dropped) } : { reason: { kind: 'store' } });
  }
  let fresh;
  try {
    fresh = await readState(store, now());
  } catch (e) {
    const used = done.central.wordsUsed || [];
    fresh = Object.assign({}, ctx.state, { central: done.central, recent, fail: null, locked: false, pending: ctx.state.pending.filter((w) => !used.includes(w)) });
  }
  return { status: 200, body: Object.assign(publicState(fresh, now(), { gapMs }), { generated: true }) };
}

/* ---------- 後台的狀態與以往的歌 ---------- */

const ADMIN_WORDS = 100;   // 後台詞庫最多列幾個不同的詞
const ADMIN_TOP = 20;
const ADMIN_TYPED = 5;     // 後台詞庫一個詞最多列幾個原本寫的華語詞（typed）
const ADMIN_LOG_SHOWN = 20;

/**
 * GET /api/admin 的狀態：一個 pipeline、5 個 Redis 指令（MGET 8 個 key、LRANGE xb:words 0 499、LRANGE pending 0 29、
 * ZTOP wordfreq 20、LRANGE xb:admin:log 0 99）。
 * words：詞庫照詞合起來（新的在前，最多 100 個）{ han, tailo, count, lastAt, onStage（在投影端那 40 個裡、已經上投影幕）, staff, staffCount,
 *   heldUntil（還在等的那幾筆裡最晚上投影幕的時間；沒有在等的是 0）, typed?（換成台語詞以前原本寫的華語詞，例如歡喜的 ['開心', '高興']；
 *   沒有換過的詞不帶，見 typedOf） }；
 * staff 是從後台紀錄的 (han, at) 認出來的（詞庫本身不標記）。
 * held：還在等的觀眾詞 [{ han, at, showAt }]（最舊的在前）；pending 列出全部的待寫（含還在等的），next、due、dueAt、total 只算看得到的。
 * dueAt：投影端下一首最早什麼時候開始寫（dueAtOf；沒有就是 null）。opts.gapMs：兩首至少隔多久（centralGapOf(env)，沒給就是 2 分鐘）
 * reset：最近一次「清空重新開始」{ at, songsAt, wordsAt, backup }（沒清過是 null；xb:reset 在同一個 MGET 裡，還是 5 個指令）
 */
async function readAdmin(store, now, opts) {
  const gapMs = opts && opts.gapMs;
  const [values, allRaw, pendingRaw, top, logRaw] = await store.batch([
    ['mget', KEY.central, KEY.fail, KEY.total, KEY.lock, KEY.recent, KEY.rev, KEY.display, KEY.dropped, KEY.reset],
    ['lrange', KEY.words, 0, WORDS_MAX - 1],
    ['lrange', KEY.pending, 0, PENDING_MAX - 1],
    ['ztop', KEY.freq, ADMIN_TOP],
    ['lrange', KEY.adminLog, 0, ADMIN_LOG_MAX - 1],
  ]);
  const [central, fail, total, lock, recent, rev, display, dropped, resetRaw] = Array.isArray(values) ? values : [];
  const all = allRaw || [];
  const state = stateFrom({ central, fail, total, lock, recent, rev, display, dropped, words: all.slice(0, STAGE_WORDS), window: all, pending: pendingRaw }, now);
  const log = (logRaw || []).map(parse).filter((x) => x && typeof x === 'object');
  const staffKeys = new Set();
  for (const l of log) if (l.act === 'add' && Array.isArray(l.words)) for (const w of l.words) staffKeys.add(w + '\u0000' + l.at);
  const byHan = new Map();
  all.forEach((raw, i) => {
    const w = parse(raw);
    if (!w || !str(w.han) || wordProblem(w)) return;
    let row = byHan.get(w.han);
    if (!row) {
      if (byHan.size >= ADMIN_WORDS) return;
      row = { han: w.han, tailo: str(w.tailo), count: 0, lastAt: Number(w.at) || 0, onStage: false, staff: false, staffCount: 0, heldUntil: 0 };
      byHan.set(w.han, row);
    }
    row.count++;
    const typed = typedOf(w);
    if (typed && !(row.typed || []).includes(typed)) row.typed = (row.typed || []).concat(typed).slice(0, ADMIN_TYPED);
    if (!visible(w, now)) row.heldUntil = Math.max(row.heldUntil, Number(w.showAt));
    else if (i < STAGE_WORDS) row.onStage = true;
    if (staffKeys.has(w.han + '\u0000' + w.at)) { row.staff = true; row.staffCount++; }
  });
  const f = state.fail;
  const t = now;
  return {
    now: t,
    song: state.central,
    recent: state.recent,
    generating: state.locked,
    due: isDue(state, t, gapMs),
    dueAt: dueAtOf(state, gapMs),
    fail: f ? { fails: Number(f.fails) || 0, until: Number(f.until) || 0, solo: f.solo === true,
      cooldownS: Math.max(0, Math.ceil(((Number(f.until) || 0) - t) / 1000)) } : null,
    pending: pendingOf(pendingRaw),
    held: state.held,
    next: state.pending.slice(0, f && f.solo === true ? 1 : REQUIRED_PER_SONG),
    room: staffRoom((pendingRaw || []).length),
    pendingMax: PENDING_MAX,
    roomReserve: STAFF_ROOM_RESERVE,
    wordMax: STAFF_WORD_MAX_CHARS,
    fewWords: FEW_WORDS,
    dropped: state.dropped || [],
    words: [...byHan.values()],
    top: (top || []).map((x) => ({ han: x.member, count: Number(x.score) || 0 })),
    total: state.total,
    rev: state.rev,
    display: state.display || Object.assign({}, DISPLAY_DEFAULT, { v: 0 }),
    reset: resetOf(resetRaw, true),
    log: log.slice(0, ADMIN_LOG_SHOWN),
  };
}

/**
 * 後台「以往的歌」：archive 的第 offset 首起 limit 首（完整，附台羅）＋總數；翻到最後一頁時另外給 history 裡
 * 比 archive 最舊的那首還早的（只有四句漢字；archive 開始記之前的歌）。2 個 Redis 指令，最後一頁 3 個。
 * → { archive, archiveTotal, history?: [{ lines, at }] }
 */
async function readSongs(store, offset, limit) {
  const [raws, len] = await store.batch([
    ['lrange', KEY.archive, offset, offset + limit - 1],
    ['llen', KEY.archive],
  ]);
  const archive = (raws || []).map(parse).filter((x) => x && x.song && Array.isArray(x.song.lines));
  const archiveTotal = Number(len) || 0;
  const out = { archive, archiveTotal };
  if (offset + limit >= archiveTotal) {
    // 這一頁有東西就是最後幾首（最舊的在最後）；翻過頭了才另外讀
    const oldest = archive.length ? archive[archive.length - 1]
      : archiveTotal ? parse((await store.lrange(KEY.archive, archiveTotal - 1, archiveTotal - 1))[0]) : null;
    const hist = (await store.lrange(KEY.history, 0, HISTORY_MAX - 1)).map(parse).filter((h) => h && Array.isArray(h.lines));
    const before = oldest && Number.isFinite(oldest.at) ? oldest.at : Infinity;
    out.history = hist.filter((h) => Number(h.at) < before).map((h) => ({ lines: h.lines, at: h.at }));
  }
  return out;
}

/* ---------- 後台「清空重新開始」（2026-12-05 使用者：「然後看能不能有幫我清掉歷史紀錄的鈕 不然這些都舊的」） ---------- */

const BACKUP_TTL_S = 30 * 24 * 3600;   // 備份留 30 天
// 備份清單一次 RPUSH 最多幾筆、大約幾個位元組（Upstash 一個請求最大 1 MB；archive 最多 500 首、一首不到 1 KB，分幾次送）
const BACKUP_CHUNK = { values: 100, bytes: 200 * 1024 };
const ARCHIVE_PAGE = 100;              // 讀 archive 一次讀幾首（一次讀完 500 首的回應太大）
const FREQ_BACKUP_MAX = 10000;         // 次數（wordfreq）最多備份幾個詞
// 清掉的 key：歌（目前的歌、輪流的之前幾首、只記漢字的 history、以往的歌 archive、撤下的紀錄、寫失敗的紀錄）與詞（詞庫、累計數、次數、待寫）。
// 拿掉的詞（xb:words:removed）不清：那是工作人員剛拿掉、2 小時內不能再送的詞（每一筆自己過期，畫面上也看不到），
// 清空以後觀眾才不會馬上又送進來（2026-12-05 檢查時決定）。測試時想讓觀眾馬上再送：一次拿掉勾選的詞時不勾「兩小時內觀眾再送也不收」
const RESET_KEYS = {
  songs: { strings: [KEY.central, KEY.recent, KEY.dropped, KEY.fail], lists: [KEY.history, KEY.archive] },
  words: { strings: [KEY.total], lists: [KEY.words, KEY.pending], zsets: [KEY.freq] },
};

/**
 * xb:reset 的原始字串 → { at, songsAt, wordsAt }（withBackup：另外帶 backup，後台用）；沒有或壞掉 → null
 */
function resetOf(raw, withBackup) {
  const r = parse(raw);
  const pos = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  if (!r || typeof r !== 'object' || !pos(r.at)) return null;
  return Object.assign({ at: r.at, songsAt: pos(r.songsAt), wordsAt: pos(r.wordsAt) },
    withBackup ? { backup: typeof r.backup === 'string' ? r.backup : null } : {});
}

/** xb:reset 的原始字串 → 那一次清空的 at（沒清過、壞掉 → 0）：runCentral 用來認「是不是同一次清空」 */
function resetAtOf(raw) {
  const r = resetOf(raw);
  return r ? r.at : 0;
}

/** 一串值切成好幾段（每段最多 BACKUP_CHUNK.values 筆、大約 BACKUP_CHUNK.bytes 位元組；一筆太大也自己一段） */
function chunksOf(values) {
  const out = [];
  let cur = [], size = 0;
  for (const v of values) {
    const n = Buffer.byteLength(String(v), 'utf8');
    if (cur.length && (cur.length >= BACKUP_CHUNK.values || size + n > BACKUP_CHUNK.bytes)) { out.push(cur); cur = []; size = 0; }
    cur.push(v);
    size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * 後台「清空重新開始」：parts { songs, words }（至少一個 true）。
 *   0. 拿生成鎖（SET xb:central:lock reset NX EX 150）：拿不到（投影幕正在寫歌）→ { busy: true }，什麼都不動（寫好再清）。
 *      拿到了，清空的這幾秒裡投影端、後台都開始不了新的一首（拿不到鎖）；清完在同一個 MULTI 放掉，中途出錯也放掉
 *   1. 讀（一個 pipeline）：要清的字串型 key、上一次的 xb:reset、清單（archive 另外每 100 首讀一次）、次數
 *   2. 備份：清單照 LRANGE 0 -1 的順序 RPUSH 到 xb:backup:<id>:<原本的 key>（每段 ≤ 100 筆、約 200 KB，和 EXPIRE 30 天同一次送），
 *      次數存成 xb:backup:<id>:xb:wordfreq（JSON，最多 1 萬個詞；超過的話目錄裡 wordfreqTruncated: true），
 *      最後寫目錄 xb:backup:<id>（字串型的 key 原樣放在裡面，EX 30 天）。
 *      備份寫不進去就丟錯，什麼都還沒刪
 *   3. 一個 MULTI：DEL 要清的 key、詞庫版本加一（投影端才會接受新的狀態，CDN 的舊快取不會把舊的帶回來）、
 *      SET xb:reset { at, songsAt, wordsAt, backup }、記一筆後台紀錄 { act: 'reset', songs, words, n（各清了幾筆；不記詞）, backup, at }、放掉生成鎖
 *   xb:stage:display、xb:admin:log、xb:words:removed、頻率與密碼的計數、xb:offer:*（自己過期）都不碰。
 * 寫到一半的歌（鎖過期了還在寫的）：runCentral 存檔前再讀 xb:reset，和讀素材時不是同一次就不放上去。
 * 讀和 MULTI 之間（幾秒）剛送進來的詞會一起清掉，但不在備份裡。
 * opts.now：時鐘（函式，預設 Date.now）；at 取在 MULTI 之前，一定比上一次的 at 大
 * → { busy: true } | { backup: { id, until }, songs, words, n: { songs, onStage, words, entries, total }, rev, at }
 */
async function resetCentral(store, parts, opts) {
  const o = opts || {};
  const clock = typeof o.now === 'function' ? o.now : Date.now;
  const songs = Boolean(parts && parts.songs === true);
  const words = Boolean(parts && parts.words === true);
  if (!songs && !words) throw new Error('沒有要清空的');
  const strings = [...(songs ? RESET_KEYS.songs.strings : []), ...(words ? RESET_KEYS.words.strings : [])];
  const lists = [...(songs ? RESET_KEYS.songs.lists : []), ...(words ? RESET_KEYS.words.lists : [])].filter((k) => k !== KEY.archive);
  const got = await store.set(KEY.lock, 'reset', { nx: true, ex: LOCK_TTL_S });
  if (got !== 'OK') return { busy: true };
  try {
    return await resetLocked(store, songs, words, strings, lists, clock);
  } catch (err) {
    await store.del(KEY.lock).catch(() => {});
    throw err;
  }
}

/** resetCentral 拿到生成鎖以後的 1–3 步 */
async function resetLocked(store, songs, words, strings, lists, clock) {
  const read = await store.batch([
    ['mget', KEY.reset, KEY.rev, ...strings],
    ...lists.map((k) => ['lrange', k, 0, -1]),
    ...(words ? [['ztop', KEY.freq, FREQ_BACKUP_MAX]] : []),
  ]);
  const [prevRaw, revRaw, ...stringVals] = Array.isArray(read[0]) ? read[0] : [];
  const listVals = Object.fromEntries(lists.map((k, i) => [k, read[1 + i] || []]));
  const freq = words ? read[1 + lists.length] || [] : [];
  if (songs) {
    const all = [];
    for (let off = 0; off < ARCHIVE_MAX * 2; off += ARCHIVE_PAGE) {
      const page = await store.lrange(KEY.archive, off, off + ARCHIVE_PAGE - 1);
      all.push(...page);
      if (page.length < ARCHIVE_PAGE) break;
    }
    listVals[KEY.archive] = all;
  }

  // 備份
  const t0 = clock();
  const id = `${t0}-${crypto.randomBytes(3).toString('hex')}`;
  for (const [k, vals] of Object.entries(listVals)) {
    for (const chunk of chunksOf(vals)) {
      await store.batch([['rpush', KEY.backup(id, k), ...chunk], ['expire', KEY.backup(id, k), BACKUP_TTL_S]], { atomic: true });
    }
  }
  if (words && freq.length) {
    await store.set(KEY.backup(id, KEY.freq), JSON.stringify(freq.map((x) => [x.member, x.score])), { ex: BACKUP_TTL_S });
  }
  const meta = {
    id, at: t0, songs, words,
    strings: Object.fromEntries(strings.map((k, i) => [k, stringVals[i] == null ? null : stringVals[i]]).concat([[KEY.rev, revRaw == null ? null : revRaw]])),
    lists: Object.fromEntries(Object.entries(listVals).map(([k, v]) => [k, v.length])),
    wordfreq: freq.length,
  };
  if (freq.length >= FREQ_BACKUP_MAX) meta.wordfreqTruncated = true;
  await store.set(KEY.backup(id), JSON.stringify(meta), { ex: BACKUP_TTL_S });

  // 清
  const prev = resetOf(prevRaw);
  const at = Math.max(clock(), prev ? prev.at + 1 : 0);
  const stage = parse(stringVals[strings.indexOf(KEY.central)]);
  const n = {};
  if (songs) {
    n.songs = Math.max(listVals[KEY.archive].length, listVals[KEY.history].length);
    n.onStage = (stage ? 1 : 0) + recentOf(stringVals[strings.indexOf(KEY.recent)]).length;
  }
  if (words) {
    n.words = new Set(listVals[KEY.words].map((r) => { const w = parse(r); return w && w.han; }).filter(Boolean)).size;
    n.entries = listVals[KEY.words].length;
    n.total = Math.max(0, Number(stringVals[strings.indexOf(KEY.total)]) || 0);
  }
  const record = { at, songsAt: songs ? at : prev ? prev.songsAt : 0, wordsAt: words ? at : prev ? prev.wordsAt : 0, backup: id };
  const cmds = [...strings, ...lists, ...(songs ? [KEY.archive] : []), ...(words ? RESET_KEYS.words.zsets : [])].map((k) => ['del', k]);
  const revAt = cmds.push(['incr', KEY.rev]) - 1;
  cmds.push(['set', KEY.reset, JSON.stringify(record)]);
  cmds.push(...adminLogCommands({ act: 'reset', songs, words, n, backup: id, at }));
  cmds.push(['del', KEY.lock]);
  const res = await store.batch(cmds, { atomic: true });
  return { backup: { id, until: at + BACKUP_TTL_S * 1000 }, songs, words, n, rev: Number(res[revAt]), at };
}

module.exports = {
  KEY, OFFER_TTL_S, WORDS_MAX, WORD_HOLD_MS, visible, heldOf, cancelWord, songShowable, WORD_MAX_CHARS, PENDING_MAX, REQUIRED_PER_SONG, RECENT_MAX, HISTORY_MAX, LOCK_TTL_S,
  STAGE_WORDS, STAGE_WINDOW, RECENT_MATERIAL, TOP_MATERIAL, DUE, GAP_RANGE_S, centralGapOf, dueAtOf, FAIL,
  ARCHIVE_MAX, ADMIN_LOG_MAX, STAFF_MAX_WORDS, STAFF_WORD_MAX_CHARS, STAFF_ROOM_RESERVE, DISPLAY_DEFAULT, DISPLAY_RANGE,
  DROPPED_MAX, REMOVED_MAX, REMOVED_WINDOW_MS, REMOVED_BLOCK_MS, FEW_WORDS, removedRecently, removedHit,
  addCommands, splitStaffWords, staffProblem, staffRoom, addStaffWords, adminLogCommands, dropSong, usesWord, droppedOf, removedOf, removedListWith, failReason,
  displayOf, displayInput, saveDisplay, readAdmin, readSongs,
  resetCentral, resetOf, BACKUP_TTL_S, BACKUP_CHUNK, RESET_KEYS,
  CENTRAL_REFERENCES, CENTRAL_EXCLUDE, EXCLUDED_MOODS, referencePool, pickReferences, rhymingStanza, referenceFor,
  saveOffer, isOfferId, wordProblem, addWord, takeWord, removeWord, removeWords, leafProblem, leafText, leafTailo, leafWord, typedOf, takeText, LEAF_MAX_CHARS,
  readState, isDue, publicState, pendingOf, stageSong, buildMaterial, failCooldownMs, nextFail,
  prepareCentral, writeCentral, saveCentral, generateCentral, runCentral,
};
