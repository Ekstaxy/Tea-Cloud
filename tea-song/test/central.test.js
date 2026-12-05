/*
 * 中央詞庫與投影端（第三階段，CENTRAL-SPEC.md）的單元測試（node:test）
 * 執行：node --test test/central.test.js
 *
 * store 用記憶體版（lib/spirit/store.js 的 createMemoryStore），模型用假的；不連網、不連 Redis。
 */
'use strict';

// 第 i 個（0 起算）手機與投影幕字型畫得出來的 CJK 字（從 U+4E00 往後數；畫不出來的詞不收，見 lib/spirit/glyphs.js）
const CJK_LIST = (() => { const g = require('../lib/spirit/glyphs.js'); const out = []; for (let c = 0x4e00; out.length < 200; c++) { const ch = String.fromCharCode(c); if (g.renderable(ch)) out.push(ch); } return out; })();
const cjk = (i) => CJK_LIST[i];

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const Anthropic = require('@anthropic-ai/sdk');

const ROOT = path.join(__dirname, '..');
const lib = (f) => require(path.join(ROOT, 'lib', 'spirit', f));
const data = lib('data.json');
const filter = lib('filter.js');
const { checkCentral, CENTRAL_REPEAT } = lib('check.js');
const { composeCentral } = lib('compose.js');
const claude = lib('claude.js');
const { centralSystemPrompt } = lib('prompt.js');
const storeLib = lib('store.js');
const gateLib = lib('gate.js');
const central = lib('central.js');
const duetApi = require(path.join(ROOT, 'api', 'duet.js'));
const meet = require(path.join(ROOT, 'js', 'meet.js'));
const wordApi = require(path.join(ROOT, 'api', 'word.js'));
const centralApi = require(path.join(ROOT, 'api', 'central.js'));

const { createMemoryStore } = storeLib;
const { KEY, CENTRAL_REFERENCES } = central;

/* ------------------------------------------------------------------ */
/* 共用材料                                                             */
/* ------------------------------------------------------------------ */

const ANSWERS = { mood: '開心', share: '另一半', identity: '茶農' };
const REF_ID = filter.candidates(data.songs, filter.conditionFrom(ANSWERS))[0].id;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 七字句照 2+2+3 切開（精靈要在 split 寫的切法） */
function split223(han) {
  const c = Array.from(han);
  return c.length === 7 ? `${c.slice(0, 2).join('')}／${c.slice(2, 4).join('')}／${c.slice(4).join('')}` : '';
}

/** 個人模式的合格歌（同 test/spirit.test.js） */
function personalSong() {
  return {
    reference_id: REF_ID,
    reference_note: '學它用眼前的茶園起興，再帶出心事。',
    song: {
      title: '茶山的歌',
      lines: [
        { han: '早起上山來挽茶', tailo: 'tsá khí tsiūnn suann lâi bán tê', split: '早起／上山／來挽茶' },
        { han: '雲霧圍山若白紗', tailo: 'hûn bū uî suann ná pe̍h se', split: '雲霧／圍山／若白紗' },
        { han: '心肝想欲講一下', tailo: 'sim kuann siūnn beh kóng tsi̍t ē', split: '心肝／想欲／講一下' },
        { han: '歌聲送到你的家', tailo: 'kua siann sàng kàu lí ê ke', split: '歌聲／送到／你的家' },
      ],
      translation: '一早上山採茶，雲霧像白紗圍著山；心裡想說一說，把歌聲送到你家。',
    },
    why: '你說現在很開心，有好消息第一個想告訴另一半。',
    words: [
      { han: '挽茶', tailo: 'bán-tê', mandarin: '採茶', why: '你說自己是茶農。' },
      { han: '雲霧', tailo: 'hûn-bū', mandarin: '雲霧', why: '坪林的早晨都是霧。' },
      { han: '歌聲', tailo: 'kua-siann', mandarin: '歌聲', why: '開心的事你想唱給另一半聽。' },
    ],
  };
}

const L = (han, tailo) => ({ han, tailo, split: split223(han) });
// 兩首合格的中央歌（四句都押 e 韻，第 2、4 句起懸調、第 3 句仄聲）
const SONG_A = {
  title: '透早的茶山',
  lines: [
    L('透早上山來挽茶', 'thàu tsá tsiūnn suann lâi bán tê'),
    L('雲霧圍山若白紗', 'hûn bū uî suann ná pe̍h se'),
    L('心肝想欲講一下', 'sim kuann siūnn beh kóng tsi̍t ē'),
    L('歌聲送到你的家', 'kua siann sàng kàu lí ê ke'),
  ],
  translation: '一早上山採茶；雲霧像白紗圍著山；心裡想說一說；把歌聲送到你家。',
};
const SONG_B = {
  title: '半暝數念',
  lines: [
    L('半暝數念茶山下', 'puànn mê siàu liām tê suann ē'),
    L('月娘照山若白紗', 'gue̍h niû tsiò suann ná pe̍h se'),
    L('心內想欲講一下', 'sim lāi siūnn beh kóng tsi̍t ē'),
    L('歌聲送轉阮的家', 'kua siann sàng tńg guán ê ke'),
  ],
  translation: '半夜想念茶山腳下；月亮照著山像白紗；心裡想說一說；把歌聲送回我家。',
};
// 用到 WORDS 最舊的 3 個（平安、數念、半暝）：照 seed(WORDS) 的順序，這 3 個是第一首一定要用的
const SONG_C = {
  title: '半暝數念',
  lines: [
    L('半暝數念茶山下', 'puànn mê siàu liām tê suann ē'),
    L('月娘照山若白紗', 'gue̍h niû tsiò suann ná pe̍h se'),
    L('心內想欲講一下', 'sim lāi siūnn beh kóng tsi̍t ē'),
    L('平安送轉阮的家', 'pîng an sàng tńg guán ê ke'),
  ],
  translation: '半夜想念茶山腳下；月亮照著山像白紗；心裡想說一說；把平安送回我家。',
};
// SONG_A 第 3 句換成有「數念」的：透早、雲、數念三個詞都在
const SONG_A3 = {
  title: '透早的茶山',
  lines: [
    SONG_A.lines[0],
    SONG_A.lines[1],
    L('心肝數念講一下', 'sim kuann siàu liām kóng tsi̍t ē'),
    SONG_A.lines[3],
  ],
  translation: '一早上山採茶；雲霧像白紗圍著山；心裡想念想說一說；把歌聲送到你家。',
};
const WORDS = [
  { han: '平安', tailo: 'pîng-an', mandarin: '平安' },
  { han: '數念', tailo: 'siàu-liām', mandarin: '想念' },
  { han: '半暝', tailo: 'puànn-mê', mandarin: '半夜' },
  { han: '雲', tailo: 'hûn', mandarin: '雲' },
  { han: '透早', tailo: 'thàu-tsá', mandarin: '清晨' },
];

function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

/** 精靈的回答（照送出去的 schema：l1–l4、u1–u14 固定欄位） */
function centralWire(song, used) {
  const u = used || [];
  return {
    song: { title: song.title, lines: { l1: song.lines[0], l2: song.lines[1], l3: song.lines[2], l4: song.lines[3] }, translation: song.translation },
    used: Object.fromEntries(claude.USED_KEYS.map((k, i) => [k, u[i] || ''])),
  };
}
// 這些測試看的是待寫佇列、鎖、怪詞的流程，詞庫只有幾個詞：一首至少 2 個觀眾詞（SPIRIT_CENTRAL_MIN_WORDS）。
// 預設的至少 10 個另外測（「一首至少 10 個觀眾詞」那幾個測試）
const MIN2 = { SPIRIT_CENTRAL_MIN_WORDS: '2' };
/** checkCentral 看的形狀（陣列） */
function centralOut(song, used) {
  return { song: clone(song), used: used || [] };
}

function fakeResponse(out, stopReason) {
  return {
    id: 'msg_fake', type: 'message', role: 'assistant', model: 'claude-opus-5-5',
    stop_reason: stopReason || 'end_turn', stop_details: null,
    content: [{ type: 'thinking', thinking: '', signature: 'fake-signature' }, { type: 'text', text: JSON.stringify(out) }],
    usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0 },
  };
}

/** 依序回傳 replies 的假模型，並記下每次收到的參數 */
function fakeModel(replies) {
  const calls = [];
  const fn = async (params) => {
    calls.push(params);
    const r = replies[Math.min(calls.length - 1, replies.length - 1)];
    return typeof r === 'function' ? r(params) : r;
  };
  fn.calls = calls;
  return fn;
}

/** 可以撥快的時鐘 */
function clock(start) {
  const c = { t: start || 1_700_000_000_000 };
  c.now = () => c.t;
  c.add = (ms) => { c.t += ms; };
  return c;
}

/** 每個方法都失敗的 store（Redis 連不上） */
function brokenStore(opts) {
  const fail = async () => { throw new storeLib.StoreError('down'); };
  const s = { kind: 'upstash' };
  for (const k of ['get', 'set', 'getdel', 'del', 'lpush', 'ltrim', 'lrange', 'llen', 'incr', 'zincrby', 'ztop', 'batch']) s[k] = fail;
  if (!opts || opts.limiter !== false) s.limiter = () => ({ limit: fail });
  return s;
}

/** 把錯誤 log 收起來（測試輸出保持乾淨），回傳收到的行 */
async function quiet(fn) {
  const lines = [];
  const err = console.error;
  const log = console.log;
  console.error = (l) => lines.push(String(l));
  console.log = () => {};
  try {
    await fn(lines);
  } finally {
    console.error = err;
    console.log = log;
  }
  return lines;
}

async function seed(store, words, at) {
  for (const w of words) await central.addWord(store, w, at);
}

/** 待寫的詞只留 hans（照順序送上來，最舊的在前）：其他的詞當作已經寫進之前的歌 */
async function pendingOnly(store, hans) {
  await store.del(KEY.pending);
  for (const h of hans) await store.lpush(KEY.pending, h);
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                 */
/* ------------------------------------------------------------------ */

async function withServer(routes, fn) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://localhost').pathname;
    const h = routes[p];
    if (!h) { res.writeHead(404); res.end(); return; }
    h(req, res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn(base);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

function postJson(url, body, ip, headers) {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip || '203.0.113.7', ...(headers || {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function ndjson(text) {
  return text.trim().split('\n').map((l) => JSON.parse(l));
}

// 手機（/meet，版本 E）送的請求：阿兄唱的開場歌，觀眾（姑娘）答三題
const MEET_OPENER = meet.openersFor('哥')[0];
const MEET_ANSWERS = [{ id: 'mood', answer: '開心' }, { id: 'wish', answer: '去旅行' }, { id: 'gift', answer: '茶' }];
/** 精靈替觀眾寫的那一葩（照 /api/duet answer 的 schema；SONG_A 四句同韻，一次就合格） */
function meetReply() {
  return { unsuitable: [], mine: { rhyme: 'e', lines: { l1: SONG_A.lines[0], l2: SONG_A.lines[1], l3: SONG_A.lines[2], l4: SONG_A.lines[3] }, translation: SONG_A.translation, keys: [] } };
}

async function meetDone(base, ip, device) {
  const r = await postJson(base + '/api/duet', { mode: 'answer', openerId: MEET_OPENER.id, answers: MEET_ANSWERS }, ip, device ? { 'x-spirit-device': device } : {});
  if (r.status !== 200) return { status: r.status };
  const lines = ndjson(await r.text());
  return { status: 200, last: lines[lines.length - 1] };
}

const dev = (i) => 'phone-' + String(i).padStart(12, '0');

/* ------------------------------------------------------------------ */
/* store                                                                */
/* ------------------------------------------------------------------ */

test('store：記憶體版的指令（EX 過期、NX、GETDEL、list、zset），batch 裡每個指令各算一個', async () => {
  const c = clock();
  const s = createMemoryStore({ now: c.now });
  assert.equal(s.kind, 'memory');
  assert.equal(await s.set('a', '1', { ex: 10 }), 'OK');
  assert.equal(await s.set('a', '2', { nx: true }), null, 'NX：已經有了就不設');
  assert.equal(await s.get('a'), '1');
  c.add(10_001);
  assert.equal(await s.get('a'), null, '過期');
  assert.equal(await s.set('a', '3', { nx: true, ex: 5 }), 'OK', '過期後 NX 拿得到');
  assert.equal(await s.getdel('a'), '3');
  assert.equal(await s.getdel('a'), null);
  for (const v of ['x', 'y', 'z']) await s.lpush('l', v);
  assert.deepEqual(await s.lrange('l', 0, -1), ['z', 'y', 'x']);
  await s.ltrim('l', 0, 1);
  assert.deepEqual(await s.lrange('l', 0, 9), ['z', 'y']);
  assert.equal(await s.llen('l'), 2);
  assert.equal(await s.incr('n'), 1);
  assert.equal(await s.incr('n'), 2);
  assert.equal(await s.get('n'), '2', '值一律是字串');
  await s.zincrby('z', 1, '茶');
  await s.zincrby('z', 2, '霧');
  await s.zincrby('z', 1, '茶');
  await s.zincrby('z', 1, '山');
  // 同分時和 Redis 的 ZRANGE … REV 一樣：成員字典序由大到小（霧 U+9727 在 茶 U+8336 前面）
  assert.deepEqual(await s.ztop('z', 2), [{ member: '霧', score: 2 }, { member: '茶', score: 2 }]);
  await s.zincrby('z', 1, '茶');
  assert.deepEqual(await s.ztop('z', 1), [{ member: '茶', score: 3 }]);
  const before = s.stats.commands;
  const res = await s.batch([['get', 'n'], ['lrange', 'l', 0, 0], ['incr', 'n']]);
  assert.deepEqual(res, ['2', ['z'], 3]);
  assert.equal(s.stats.commands - before, 3);
  assert.equal(s.limiter, undefined, '預設沒有 limiter：頻率限制用 api 的記憶體計數');
});

test('store：KV_REST_API_URL 和 KV_REST_API_TOKEN 都有才用 Upstash（建立時不連網）', () => {
  const both = { KV_REST_API_URL: 'https://example.invalid', KV_REST_API_TOKEN: 'not-a-real-token' };
  assert.equal(storeLib.createStore(both).kind, 'upstash');
  assert.equal(storeLib.createStore({ KV_REST_API_URL: both.KV_REST_API_URL }).kind, 'memory');
  assert.equal(storeLib.createStore({ KV_REST_API_TOKEN: both.KV_REST_API_TOKEN }).kind, 'memory');
  assert.equal(storeLib.createStore({}).kind, 'memory');
});

test('store：Upstash 版的指令對到 @upstash/redis（假的用戶端）、pipeline 一次送、逾時丟錯；ratelimit 的設定', async () => {
  const calls = [];
  const fakeRedis = {
    get: (k) => (k === 'slow' ? new Promise(() => {}) : (calls.push(['get', k]), Promise.resolve('v'))),
    set: async (...a) => { calls.push(['set', ...a]); return 'OK'; },
    getdel: async (k) => { calls.push(['getdel', k]); return null; },
    zrange: async (...a) => { calls.push(['zrange', ...a]); return ['茶', '3', '霧', '1']; },
    incr: async (k) => { calls.push(['incr', k]); return 7; },
    pipeline() {
      const cmds = [];
      const p = new Proxy({}, {
        get: (t, name) => (name === 'exec'
          ? async () => { calls.push(['exec', cmds.map((c) => c[0])]); return cmds.map((c) => (c[0] === 'incr' ? 5 : c[0] === 'zrange' ? ['甲', '2'] : 'x')); }
          : (...args) => { cmds.push([name, ...args]); return p; }),
      });
      return p;
    },
  };
  class FakeRatelimit {
    constructor(cfg) { FakeRatelimit.configs.push(cfg); }
    static slidingWindow(tokens, window) { return { tokens, window }; }
    async limit(id, o) { FakeRatelimit.calls.push([id, o]); return { success: true, remaining: 1 }; }
  }
  FakeRatelimit.configs = [];
  FakeRatelimit.calls = [];
  // 正式環境：key 照原樣（其他環境加前綴，見下一個測試）
  const s = storeLib.createUpstashStore({ KV_REST_API_URL: 'https://example.invalid', KV_REST_API_TOKEN: 'x', VERCEL_ENV: 'production' },
    { redis: fakeRedis, Ratelimit: FakeRatelimit, timeoutMs: 50 });
  assert.equal(await s.set('k', 'v', { ex: 150, nx: true }), 'OK');
  assert.deepEqual(calls.pop(), ['set', 'k', 'v', { ex: 150, nx: true }]);
  assert.deepEqual(await s.ztop('z', 2), [{ member: '茶', score: 3 }, { member: '霧', score: 1 }]);
  assert.deepEqual(calls.pop(), ['zrange', 'z', 0, 1, { rev: true, withScores: true }]);
  assert.equal(await s.incr('n'), 7);
  assert.deepEqual(await s.batch([['get', 'a'], ['incr', 'b'], ['ztop', 'z', 1]]), ['x', 5, [{ member: '甲', score: 2 }]]);
  assert.deepEqual(calls.pop(), ['exec', ['get', 'incr', 'zrange']], '一個 pipeline、一次 exec');
  await assert.rejects(s.get('slow'), (e) => e.name === 'StoreError' && e.code === 'timeout');

  const rl = s.limiter('spirit:key:1m', 3, 60000);
  assert.equal(s.limiter('spirit:key:1m', 3, 60000), rl, '同一個 limiter 重複用（ephemeral cache 才有效）');
  assert.deepEqual(await rl.limit('d:abc'), { success: true });
  await rl.limit('d:abc', { rate: -1 });
  const cfg = FakeRatelimit.configs[0];
  assert.equal(cfg.prefix, 'xb:rl:spirit:key:1m');
  assert.deepEqual(cfg.limiter, { tokens: 3, window: '60000 ms' });
  assert.equal(cfg.timeout, 0, '不要逾時就放行：逾時要退回記憶體計數');
  assert.equal(cfg.analytics, false);
  assert.deepEqual(FakeRatelimit.calls, [['d:abc', undefined], ['d:abc', { rate: -1 }]]);
});

/* ------------------------------------------------------------------ */
/* 參考歌                                                               */
/* ------------------------------------------------------------------ */

test('參考歌：程式從 data.json 選 8 首：坪林、reference_ok、有一段四句全押韻、不哀怨、不在排除名單、類型盡量不同；結果固定', () => {
  assert.equal(CENTRAL_REFERENCES.length, 8);
  assert.equal(new Set(CENTRAL_REFERENCES).size, 8);
  const byId = new Map(data.songs.map((s) => [s.id, s]));
  const types = new Set();
  for (const id of CENTRAL_REFERENCES) {
    const s = byId.get(id);
    assert.equal(s.region, '坪林');
    assert.equal(s.tags.reference_ok, true);
    assert.ok(!s.tags.moods.includes('哀怨'), `${id} 的情緒是哀怨`);
    assert.equal(central.CENTRAL_EXCLUDE[id], undefined, `${id} 在排除名單裡`);
    const i = central.rhymingStanza(s);
    assert.ok(i >= 0, id);
    const st = s.stanzas[i];
    assert.equal(st.length, 4);
    assert.ok(st.every((l) => l.rhyme === st[0].rhyme), id);
    s.tags.types.forEach((t) => types.add(t));
  }
  const pool = central.referencePool(data);
  const available = new Set(pool.flatMap((s) => s.tags.types));
  assert.deepEqual([...types].sort(), [...available].sort(), '可以選的類型都有選到');
  // 詛咒（pinglin-005）、生病（pinglin-008）、哀怨的歌都不在候選裡
  for (const id of ['pinglin-005', 'pinglin-008', 'pinglin-033', 'pinglin-039']) assert.ok(!pool.some((s) => s.id === id), id);
  assert.ok(pool.length >= 30, `候選還有 ${pool.length} 首`);
  assert.deepEqual(central.pickReferences(data, 8).map((s) => s.id), CENTRAL_REFERENCES, '同一份資料選出同樣的名單');
  // 依序輪流
  assert.equal(central.referenceFor(0).song.id, CENTRAL_REFERENCES[0]);
  assert.equal(central.referenceFor(9).song.id, CENTRAL_REFERENCES[1]);
});

/* ------------------------------------------------------------------ */
/* offer 與上傳                                                         */
/* ------------------------------------------------------------------ */

test('offer → 上傳 → 再上傳同一個 offer 回 410；詞庫、累計數、詞頻都更新；Redis 只存詞與時間', async () => {
  const store = createMemoryStore();
  const routes = {
    '/api/word': wordApi.createHandler({ env: {}, store }),
  };
  await withServer(routes, async (base) => {
    // 3 個詞的 offer（index 的那條路；/meet 送的是 text，見 test/duet.test.js）
    const offerId = await central.saveOffer(store, personalSong().words, Date.now());
    assert.match(offerId, UUID_RE);
    const offer = JSON.parse(store.peek(KEY.offer(offerId)));
    assert.deepEqual(offer.words.map((w) => w.han), ['挽茶', '雲霧', '歌聲']);
    assert.deepEqual(Object.keys(offer.words[0]).sort(), ['han', 'mandarin', 'tailo'], 'offer 只有詞，沒有 why 或答案');

    const r = await postJson(base + '/api/word', { offerId, index: 1 }, '198.51.100.10');
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.ok, true);
    assert.equal(body.total, 1);
    assert.equal(body.word.han, '雲霧');
    assert.equal(body.word.tailo, 'hûn-bū');
    assert.equal(body.word.mandarin, '雲霧');
    assert.equal(typeof body.word.at, 'number');

    const again = await postJson(base + '/api/word', { offerId, index: 0 }, '198.51.100.10');
    assert.equal(again.status, 410);
    assert.deepEqual(await again.json(), { error: '這組詞已經上傳過或過期了' });
  });
  assert.deepEqual(store.keys().sort(), [KEY.words, KEY.total, KEY.freq, KEY.pending, KEY.rev].sort(), 'offer 上傳後就刪掉');
  assert.equal(store.peek(KEY.rev), '1', '詞庫版本加一');
  // showAt：觀眾送的詞等 15 秒才上投影幕（at＋WORD_HOLD_MS）
  assert.deepEqual(store.peek(KEY.words).map((x) => Object.keys(JSON.parse(x)).sort()), [['at', 'han', 'mandarin', 'showAt', 'tailo']]);
  assert.equal(JSON.parse(store.peek(KEY.words)[0]).showAt - JSON.parse(store.peek(KEY.words)[0]).at, central.WORD_HOLD_MS);
  assert.deepEqual(store.peek(KEY.pending), ['雲霧'], '同時排進待寫（只存漢字）');
  assert.equal(store.peek(KEY.total), '1');
  assert.deepEqual([...store.peek(KEY.freq)], [['雲霧', 1]]);
  const everything = JSON.stringify(store.keys().map((k) => [k, store.peek(k) instanceof Map ? [...store.peek(k)] : store.peek(k)]));
  for (const secret of ['198.51.100.10', '開心', '另一半', '茶農', dev(1)]) assert.ok(!everything.includes(secret), `Redis 裡不該有 ${secret}`);
});

test('POST /api/word：index 越界或不是整數 400（offer 不會被用掉）；offerId 格式不對 400；不存在或過期 410；405、415', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const offerId = await central.saveOffer(store, WORDS.slice(0, 3), c.now());
  await withServer({ '/api/word': wordApi.createHandler({ env: {}, store, now: c.now }) }, async (base) => {
    const url = base + '/api/word';
    for (const index of [3, -1, '1', 1.5, null]) {
      const r = await postJson(url, { offerId, index });
      assert.equal(r.status, 400, `index ${JSON.stringify(index)}`);
      assert.equal(typeof (await r.json()).error, 'string');
    }
    assert.equal((await postJson(url, { index: 0 })).status, 400, '沒有 offerId');
    assert.equal((await postJson(url, { offerId: 'not-an-id', index: 0 })).status, 400);
    assert.equal((await postJson(url, '{"offerId":')).status, 400, '壞 JSON');
    assert.equal((await postJson(url, { offerId: '00000000-0000-4000-8000-000000000000', index: 0 })).status, 410, '不存在');
    assert.equal((await fetch(url)).status, 405);
    const plain = await fetch(url, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ offerId, index: 0 }) });
    assert.equal(plain.status, 415);
    const ok = await postJson(url, { offerId, index: 2 });
    assert.equal(ok.status, 200, '前面那些不合格的請求沒有把 offer 用掉');
    assert.equal((await ok.json()).word.han, '半暝');

    const old = await central.saveOffer(store, WORDS.slice(0, 3), c.now());
    c.add(3601 * 1000);
    assert.equal((await postJson(url, { offerId: old, index: 0 })).status, 410, '過期（EX 3600）');
  });
});

test('/api/duet：offer 存不了（Redis 連不上）時照樣回歌，offerId 為 null；頻率限制退回記憶體計數', async () => {
  const model = fakeModel([fakeResponse(meetReply())]);
  const lines = await quiet(async () => {
    await withServer({ '/api/duet': duetApi.createHandler({ model, env: {}, store: brokenStore() }) }, async (base) => {
      for (let i = 0; i < 3; i++) {
        const { status, last } = await meetDone(base, '198.51.100.20', dev(2));
        assert.equal(status, 200);
        assert.equal(last.stage, 'done');
        assert.equal(last.result.offerId, null);
        assert.equal(last.result.mine.lines.length, 4);
      }
      assert.equal((await meetDone(base, '198.51.100.20', dev(2))).status, 429, '記憶體計數：每支手機每分鐘 3 次');
    });
  });
  assert.ok(lines.some((l) => /"op":"ratelimit".*fallback_memory/.test(l)));
  assert.ok(lines.some((l) => /"op":"duet"/.test(l)), 'offer 存不了記一行 log');
});

/* ------------------------------------------------------------------ */
/* due 與 GET /api/central                                              */
/* ------------------------------------------------------------------ */

// 使用者的決定改了 due：有新詞就寫（投影端每 30 秒問一次），不再等 3 個新詞或 10 分鐘。
// 2026-12-04 再改：「大螢幕改每兩分鐘出一首新歌」，選了「有新詞才寫」——距上一首開始寫至少 2 分鐘（誤差留 5 秒）
test('due：有待寫的詞、距上一首開始寫 ≥ 1:55（2 分鐘減 5 秒誤差）；有人正在寫、冷卻中不 due；還沒有歌時詞庫有詞就寫', () => {
  const t = 1_700_000_000_000;
  const s = 1000;
  const song = (ago, startedAgo) => Object.assign({ at: t - ago }, startedAgo == null ? {} : { startedAt: t - startedAgo });
  const st = (c, pending, extra) => Object.assign({ central: c, pending, total: 10, fail: null, locked: false }, extra);
  const cases = [
    [st(null, [], { total: 0 }), false, '還沒有歌、詞庫是空的'],
    [st(null, [], { total: 1 }), true, '還沒有歌（例如被工作人員刪掉）、詞庫有詞：馬上寫'],
    [st(null, ['茶']), true, '還沒有歌、有待寫的詞：馬上寫'],
    [st(song(10 * s, 30 * s), ['茶']), false, '上一首 30 秒前開始寫（以前這樣就 due）'],
    [st(song(60 * s, 114 * s), ['茶']), false, '上一首 1:54 前開始寫'],
    [st(song(60 * s, 115 * s), ['茶']), true, '上一首 1:55 前開始寫（誤差 5 秒：每 30 秒問的那一次剛好落在 2 分鐘前一點也算）'],
    [st(song(90 * s, 120 * s), ['茶']), true, '上一首剛好 2 分鐘前開始寫'],
    [st(song(60 * 60 * s, 60 * 60 * s), []), false, '很久了但沒有待寫的詞：投影端自己輪流之前的歌'],
    [st(song(116 * s), ['茶']), true, '舊的紀錄沒有 startedAt 就看 at'],
    [st(song(114 * s), ['茶']), false, '舊的紀錄沒有 startedAt 就看 at（還不到）'],
    [st(song(3 * 60 * s, 3 * 60 * s), ['茶'], { locked: true }), false, '有人正在寫'],
    [st(song(3 * 60 * s, 3 * 60 * s), ['茶'], { fail: { until: t + 1 } }), false, '寫失敗後的冷卻中'],
    [st(song(3 * 60 * s, 3 * 60 * s), ['茶'], { fail: { until: t } }), true, '冷卻剛好結束'],
  ];
  for (const [state, want, label] of cases) assert.equal(central.isDue(state, t), want, label);
  assert.deepEqual(central.DUE, { gapMs: 120000, slackMs: 5000 });
  // 環境變數 SPIRIT_CENTRAL_GAP_S 改間隔（gapMs 傳進來）：30 秒 → 25 秒就 due
  assert.equal(central.isDue(st(song(10 * s, 25 * s), ['茶']), t, 30000), true);
  assert.equal(central.isDue(st(song(10 * s, 24 * s), ['茶']), t, 30000), false);
  assert.equal(central.isDue(st(song(10 * s, 200 * s), ['茶']), t, 300000), false, '5 分鐘');
  assert.equal(central.isDue(st(song(10 * s, 115 * s), ['茶']), t, undefined), true, '沒給就是 2 分鐘');
});

test('SPIRIT_CENTRAL_GAP_S：整數秒，夾在 30–600；不是整數就用預設 2 分鐘', () => {
  const gap = (v) => central.centralGapOf({ SPIRIT_CENTRAL_GAP_S: v });
  assert.equal(central.centralGapOf({}), 120000);
  assert.equal(gap('90'), 90000);
  assert.equal(gap(' 180 '), 180000);
  assert.equal(gap('30'), 30000);
  assert.equal(gap('600'), 600000);
  assert.equal(gap('10'), 30000, '太短夾到 30 秒（每 IP 每分鐘只收 2 次 POST）');
  assert.equal(gap('0'), 30000);
  assert.equal(gap('3600'), 600000, '太長夾到 10 分鐘');
  for (const bad of ['', '  ', '1.5', '-60', 'abc', '2m']) assert.equal(gap(bad), 120000, JSON.stringify(bad));
  assert.equal(central.centralGapOf({ SPIRIT_CENTRAL_GAP_S: undefined }), 120000);
  assert.deepEqual(central.GAP_RANGE_S, [30, 600]);
});

test('dueAt：上一首開始寫＋2 分鐘（冷卻更晚就照冷卻）；只在有待寫的詞、有歌、沒人在寫時才有', () => {
  const t = 1_700_000_000_000;
  const st = (extra) => Object.assign({ central: { at: t - 50000, startedAt: t - 80000 }, pending: ['茶'], total: 3, fail: null, locked: false }, extra);
  assert.equal(central.dueAtOf(st(), undefined), t - 80000 + 120000);
  assert.equal(central.dueAtOf(st(), 90000), t - 80000 + 90000, 'gapMs');
  assert.equal(central.dueAtOf(st({ central: { at: t - 50000 } })), t - 50000 + 120000, '舊的紀錄沒有 startedAt 就看 at');
  assert.equal(central.dueAtOf(st({ fail: { until: t + 5 * 60000 } })), t + 5 * 60000, '冷卻比 2 分鐘晚');
  assert.equal(central.dueAtOf(st({ fail: { until: t - 1 } })), t + 40000, '冷卻早就過了');
  assert.equal(central.dueAtOf(st({ pending: [] })), null, '沒有待寫的詞：不寫，沒有 dueAt');
  assert.equal(central.dueAtOf(st({ central: null })), null, '還沒有歌：有詞就馬上 due，不用 dueAt');
  assert.equal(central.dueAtOf(st({ locked: true })), null, '有人正在寫：寫好以後才知道下一首的時間');
  // 到了 dueAt 一定已經 due（門檻早 5 秒）
  const s = st();
  const at = central.dueAtOf(s);
  assert.equal(central.isDue(s, at), true);
  assert.equal(central.isDue(s, at - 5000), true);
  assert.equal(central.isDue(s, at - 5001), false);
});

test('GET /api/central：狀態的形狀、Cache-Control、3 個 Redis 指令；待寫的詞最舊的在前、去重；之前幾首；有人正在寫時 generating', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await withServer({ '/api/central': centralApi.createHandler({ env: {}, store, now: c.now }) }, async (base) => {
    const url = base + '/api/central';
    let r = await fetch(url);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), {
      song: null, wordsUsed: [], reference: null, at: null, recent: [], words: [], total: 0, rev: 0, pending: [], generating: false, due: false,
    });

    for (let i = 0; i < 50; i++) await central.addWord(store, { han: '詞' + cjk(i), tailo: 'sû', mandarin: '詞' }, c.t + i);
    await pendingOnly(store, ['茶', '霧', '茶', '雲']); // 茶送了兩次：留最早的位置
    const record = { song: { title: '茶山', lines: clone(SONG_A.lines), translation: SONG_A.translation, rhyme: 'e' }, wordsUsed: ['透早', '雲'],
      reference: { id: CENTRAL_REFERENCES[0], title: '…' }, at: c.t, startedAt: c.t - 8000, n: 2 };
    const older = central.stageSong({ song: Object.assign(clone(SONG_B), { rhyme: 'e', rhymePattern: 'AAAA', rhymingLines: [1, 2, 3, 4] }),
      wordsUsed: ['半暝'], reference: { id: CENTRAL_REFERENCES[1], title: '…' }, at: c.t - 60000, startedAt: c.t - 70000, n: 1 });
    await store.set(KEY.central, JSON.stringify(record));
    await store.set(KEY.recent, JSON.stringify([older]));

    const before = store.stats.commands;
    r = await fetch(url);
    assert.equal(store.stats.commands - before, 3, 'GET 一次 3 個 Redis 指令（MGET、兩個 LRANGE）');
    assert.deepEqual(store.stats.log.slice(-3), ['mget', 'lrange', 'lrange']);
    assert.equal(r.headers.get('cache-control'), 'public, s-maxage=5, stale-while-revalidate=10');
    assert.match(r.headers.get('content-type'), /^application\/json/);
    const body = await r.json();
    assert.deepEqual(Object.keys(body).sort(), ['at', 'due', 'dueAt', 'generating', 'pending', 'recent', 'reference', 'rev', 'song', 'total', 'words', 'wordsUsed']);
    assert.equal(body.rev, 50, '送上 50 個詞，詞庫版本 50');
    assert.equal(central.STAGE_WORDS, 40, '茶壺最多放 40 片葉子');
    assert.equal(body.words.length, central.STAGE_WORDS, `最新 ${central.STAGE_WORDS} 個`);
    assert.equal(body.words[0].han, '詞' + cjk(49), '新的在前');
    assert.equal(body.total, 50);
    assert.deepEqual(body.song, record.song);
    assert.deepEqual(body.wordsUsed, ['透早', '雲']);
    assert.deepEqual(body.pending, ['茶', '霧', '雲'], '最舊的在前、去重');
    assert.deepEqual(body.recent, [older]);
    assert.deepEqual(Object.keys(body.recent[0].song.lines[0]).sort(), ['han', 'tailo'], '之前幾首只留畫面用得到的');
    assert.equal(body.generating, false);
    assert.equal(body.due, false, '上一首 8 秒前才開始寫');
    assert.equal(body.dueAt, c.t - 8000 + 120000, 'dueAt：上一首開始寫＋2 分鐘');
    c.add(17 * 1000);
    assert.equal((await (await fetch(url)).json()).due, false, '上一首開始寫 25 秒（以前這樣就 due）');
    c.add(90 * 1000);
    const ready = await (await fetch(url)).json();
    assert.equal(ready.due, true, '上一首開始寫 1:55 了，有待寫的詞');
    assert.equal(ready.dueAt, record.startedAt + 120000);

    await store.set(KEY.lock, '1', { nx: true, ex: 150 });
    const busy = await (await fetch(url)).json();
    assert.equal(busy.generating, true, '生成鎖在：有人正在寫');
    assert.equal(busy.due, false);
    assert.ok(!('dueAt' in busy), '有人正在寫：沒有 dueAt');
  });
  // SPIRIT_CENTRAL_GAP_S 改間隔：GET 的 due、dueAt 跟著改，指令數不變
  const store2 = createMemoryStore({ now: c.now });
  await central.addWord(store2, { han: '茶', tailo: 'tê', mandarin: '茶' }, c.t);
  await store2.set(KEY.central, JSON.stringify({ song: { title: '茶山', lines: clone(SONG_A.lines), translation: SONG_A.translation, rhyme: 'e' },
    wordsUsed: [], reference: null, at: c.t - 20000, startedAt: c.t - 40000, n: 1 }));
  await withServer({ '/api/central': centralApi.createHandler({ env: { SPIRIT_CENTRAL_GAP_S: '45' }, store: store2, now: c.now }) }, async (base) => {
    const before = store2.stats.commands;
    const b = await (await fetch(base + '/api/central')).json();
    assert.equal(store2.stats.commands - before, 3);
    assert.equal(b.dueAt, c.t - 40000 + 45000);
    assert.equal(b.due, true, '40 秒 ≥ 45 − 5');
    assert.deepEqual(b.pending, ['茶']);
  });
});

/* ------------------------------------------------------------------ */
/* POST /api/central                                                    */
/* ------------------------------------------------------------------ */

test('POST /api/central：最舊的 3 個待寫詞一定要寫進去；寫好就從待寫拿掉、上一首排進 recent；參考歌依序輪流；2 分鐘內、沒有新詞都不寫', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await central.addWord(store, WORDS[3], c.t); // 雲 被送了兩次
  // 待寫（最舊的在前）：平安 數念 半暝 雲 透早 → 第一首一定要用 平安、數念、半暝
  const model = fakeModel([fakeResponse(centralWire(SONG_C, ['半暝', '數念', '平安'])), fakeResponse(centralWire(SONG_A, ['透早', '雲']))]);
  await withServer({ '/api/central': centralApi.createHandler({ model, env: MIN2, store, now: c.now }) }, async (base) => {
    const url = base + '/api/central';
    let r = await postJson(url, {});
    assert.equal(r.status, 200);
    let body = await r.json();
    assert.equal(body.generated, true);
    assert.deepEqual(body.song.lines.map((l) => l.han), SONG_C.lines.map((l) => l.han));
    assert.equal(body.song.rhyme, 'e');
    assert.deepEqual(body.song.rhymingLines, [1, 2, 3, 4], '投影端照這個標韻腳');
    assert.deepEqual(body.wordsUsed, ['半暝', '數念', '平安']);
    assert.equal(body.reference.id, CENTRAL_REFERENCES[0]);
    assert.equal(body.total, 6);
    assert.deepEqual(body.pending, ['雲', '透早'], '用掉的 3 個從待寫拿掉，其他的留著');
    assert.deepEqual(body.recent, [], '第一首：之前沒有歌');
    assert.equal(body.generating, false);
    assert.equal(body.due, false, '剛開始寫，不到 2 分鐘');
    assert.equal(body.dueAt, c.t + 120000, '還有待寫的詞：下一首最早 2 分鐘後');

    const call = model.calls[0];
    assert.equal(call.system, centralSystemPrompt(data));
    assert.equal(call.schema, claude.CENTRAL_WIRE_SCHEMA, '中央模式用自己的 schema');
    const user = call.messages[0].content;
    for (const w of ['平安 pîng-an（平安）', '數念 siàu-liām（想念）', '半暝 puànn-mê（半夜）']) assert.ok(user.includes('- ' + w + '【一定要用】'), w);
    assert.ok(user.includes('- 雲 hûn（雲） ×2\n'), '被送兩次的詞標出次數；不是這次一定要用的');
    assert.ok(user.trim().endsWith('「平安」「數念」「半暝」是觀眾剛送來的，一定要用。'), user);
    const ref = data.songs.find((s) => s.id === CENTRAL_REFERENCES[0]);
    assert.ok(user.includes(`〈${ref.title}〉`), '參考歌');
    assert.ok(user.includes('還沒有唱過'));

    const saved = JSON.parse(store.peek(KEY.central));
    assert.equal(saved.n, 1);
    assert.equal(saved.at, c.t);
    assert.equal(saved.startedAt, c.t, 'due 從開始寫的時間算');
    assert.equal(store.peek(KEY.lock), null, '鎖放掉了');
    assert.deepEqual(store.peek(KEY.history).map((h) => JSON.parse(h).lines), [SONG_C.lines.map((l) => l.han)]);

    // 馬上再按一次：上一首剛開始寫 → 不 due，不呼叫精靈
    r = await postJson(url, {}, '203.0.113.71');
    body = await r.json();
    assert.equal(r.status, 200);
    assert.equal(body.generated, false);
    assert.equal(model.calls.length, 1);

    // 1 分鐘後：還不到 2 分鐘，不寫（以前 30 秒就寫）
    c.add(60 * 1000);
    body = await (await postJson(url, {}, '203.0.113.74')).json();
    assert.equal(body.generated, false);
    assert.equal(model.calls.length, 1);
    // 2 分鐘：還有 雲、透早 在等 → 第二首一定要用這兩個；上一首排進 recent
    c.add(60 * 1000);
    r = await postJson(url, {}, '203.0.113.72');
    body = await r.json();
    assert.equal(body.generated, true);
    assert.equal(body.reference.id, CENTRAL_REFERENCES[1], '參考歌輪到下一首');
    const second = model.calls[1].messages[0].content;
    assert.ok(second.trim().endsWith('「雲」「透早」是觀眾剛送來的，一定要用。'), second);
    assert.ok(second.includes(SONG_C.lines.map((l) => l.han).join('／')), '精靈看得到上一首');
    assert.deepEqual(body.pending, []);
    assert.ok(!('dueAt' in body), '沒有待寫的詞：沒有 dueAt');
    assert.equal(body.recent.length, 1);
    assert.deepEqual(body.recent[0], clone(central.stageSong(saved)), '上一首（只留畫面用得到的）');
    assert.deepEqual(body.recent[0].wordsUsed, ['半暝', '數念', '平安']);
    assert.equal(JSON.parse(store.peek(KEY.central)).n, 2);
    assert.equal(store.peek(KEY.history).length, 2);

    // 沒有新詞：一直不寫（投影端自己輪流之前的歌，不呼叫精靈）
    c.add(10 * 60 * 1000);
    assert.equal((await (await fetch(url)).json()).due, false);
    assert.equal((await (await postJson(url, {}, '203.0.113.73')).json()).generated, false);
    assert.equal(model.calls.length, 2);
    // 有人送詞上來：已經超過 2 分鐘，馬上 due
    await central.addWord(store, WORDS[0], c.t);
    assert.equal((await (await fetch(url)).json()).due, true);
  });
});

test('POST /api/central：歌裡少了一定要用的詞 → 送回修正（格式錯）→ 寫進去了才存；沒輪到的待寫詞留著等下一首', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await pendingOnly(store, ['雲', '透早', '數念', '半暝']);
  const model = fakeModel([fakeResponse(centralWire(SONG_A, ['透早', '雲'])), fakeResponse(centralWire(SONG_A3, ['透早', '雲', '數念']))]);
  await withServer({ '/api/central': centralApi.createHandler({ model, env: MIN2, store, now: c.now }) }, async (base) => {
    const r = await postJson(base + '/api/central', {});
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.generated, true);
    assert.deepEqual(body.wordsUsed, ['透早', '雲', '數念']);
    assert.deepEqual(body.pending, ['半暝'], '第 4 個待寫詞等下一首');
  });
  assert.equal(model.calls.length, 2);
  assert.ok(model.calls[1].messages[2].content.includes('這次一定要用觀眾剛送來的「數念」'), model.calls[1].messages[2].content);
  assert.ok(!model.calls[0].messages[0].content.includes('半暝 puànn-mê（半夜）【一定要用】'), '一首最多 3 個一定要用');
});

test('POST /api/central：鎖拿不到回 202（不呼叫精靈）；鎖過期後就能寫', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await pendingOnly(store, ['透早', '雲']);
  await store.set(KEY.lock, 'someone', { nx: true, ex: 150 });
  const model = fakeModel([fakeResponse(centralWire(SONG_A, ['透早', '雲']))]);
  await withServer({ '/api/central': centralApi.createHandler({ model, env: MIN2, store, now: c.now }) }, async (base) => {
    const r = await postJson(base + '/api/central', {});
    assert.equal(r.status, 202);
    assert.deepEqual(await r.json(), { generating: true });
    assert.equal(model.calls.length, 0);
    c.add(151 * 1000);
    const ok = await postJson(base + '/api/central', {}, '203.0.113.99');
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).generated, true);
  });
});

test('POST /api/central：精靈一直沒用到觀眾的詞 → 修 2 次還是不行 → 500，鎖放掉、原本的歌不變', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  const old = JSON.stringify({ song: { title: '舊歌', lines: clone(SONG_B.lines), translation: 'x', rhyme: 'e' }, wordsUsed: ['半暝'],
    reference: { id: CENTRAL_REFERENCES[3], title: '…' }, at: c.t - 20 * 60 * 1000, totalAtGen: 0, n: 3 });
  await store.set(KEY.central, old);
  // 「茶米」不是觀眾送來的詞，「平安」沒有出現在歌詞裡
  const model = fakeModel([fakeResponse(centralWire(SONG_A, ['茶米', '平安']))]);
  const logs = await quiet(async () => {
    await withServer({ '/api/central': centralApi.createHandler({ model, env: MIN2, store, now: c.now }) }, async (base) => {
      const r = await postJson(base + '/api/central', {});
      assert.equal(r.status, 500);
      assert.deepEqual(await r.json(), { error: '精靈這次沒唱好' });
    });
  });
  assert.equal(model.calls.length, 3, '第一次＋修正 2 次');
  const repair = model.calls[1].messages[2].content;
  assert.ok(repair.includes('「茶米」不是觀眾送來的詞'));
  assert.ok(repair.includes('「平安」沒有出現在歌詞裡'));
  assert.equal(store.peek(KEY.central), old);
  assert.equal(store.peek(KEY.lock), null);
  assert.ok(logs.some((l) => /"spirit":"central"/.test(l) && /still_invalid/.test(l)));
});

// 使用者的決定改了行為：只差聲調的歌不再送回修正，接受得了就第一次交出；修正時出錯，之前的嘗試都接受不了
test('POST /api/central：只差聲調的歌第一次就存（200，不修正）；第 1 次接受不了、修正時連線錯誤 → 500、記失敗', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await pendingOnly(store, ['透早', '雲']);
  // 第 2 句句尾第 2 聲：只差聲調（只提醒），預估 4 分
  const toneBad = clone(SONG_A);
  toneBad.lines[1] = L('雲霧圍山若溪底', 'hûn bū uî suann ná khe té');
  const down = () => { throw new Anthropic.APIConnectionError({ message: 'socket hang up' }); };
  const model = fakeModel([fakeResponse(centralWire(toneBad, ['透早', '雲'])), down]);
  const logs = await quiet(async () => {
    await withServer({ '/api/central': centralApi.createHandler({ model, env: MIN2, store, now: c.now }) }, async (base) => {
      const r = await postJson(base + '/api/central', {});
      assert.equal(r.status, 200);
      const body = await r.json();
      assert.equal(body.generated, true);
      assert.equal(body.song.lines[1].han, '雲霧圍山若溪底');
    });
  });
  assert.equal(model.calls.length, 1);
  assert.equal(store.peek(KEY.fail), null, '沒有記失敗');
  assert.equal(store.peek(KEY.lock), null);
  assert.equal(JSON.parse(store.peek(KEY.central)).n, 1);
  assert.ok(!logs.some((l) => /"spirit":"recovered"/.test(l)), logs.join('\n'));

  // 第 1 次就接受不了（「茶米」不是觀眾的詞）、第 2 次連線錯誤 → 照舊 500、記失敗
  const store2 = createMemoryStore({ now: c.now });
  await seed(store2, WORDS, c.t);
  const bad = fakeModel([fakeResponse(centralWire(SONG_A, ['茶米', '平安'])), down]);
  const logs2 = await quiet(async () => {
    await withServer({ '/api/central': centralApi.createHandler({ model: bad, env: MIN2, store: store2, now: c.now }) }, async (base) => {
      assert.equal((await postJson(base + '/api/central', {}, '203.0.113.8')).status, 500);
    });
  });
  assert.equal(bad.calls.length, 2);
  assert.equal(JSON.parse(store2.peek(KEY.fail)).fails, 1);
  assert.ok(logs2.some((l) => /"phase":"write"/.test(l) && /"kind":"connection"/.test(l)), logs2.join('\n'));
});

test('POST /api/central：沒有金鑰或 SPIRIT_DISABLED 時 503（GET 照常）；不是 application/json 415；405', async () => {
  const store = createMemoryStore();
  await withServer({
    '/a': centralApi.createHandler({ env: {}, store }),
    '/b': centralApi.createHandler({ env: { SPIRIT_DISABLED: '1' }, store, model: fakeModel([]) }),
    '/c': centralApi.createHandler({ env: {}, store, model: fakeModel([]) }),
  }, async (base) => {
    assert.equal((await postJson(base + '/a', {})).status, 503);
    assert.equal((await fetch(base + '/a')).status, 200);
    assert.equal((await postJson(base + '/b', {})).status, 503);
    assert.equal((await fetch(base + '/c', { method: 'POST', body: '{}' })).status, 415);
    assert.equal((await fetch(base + '/c', { method: 'DELETE' })).status, 405);
  });
});

test('Redis 連不上：GET／POST /api/central 與 /api/word 回 503（固定訊息）', async () => {
  const store = brokenStore();
  await quiet(async () => {
    await withServer({
      '/api/central': centralApi.createHandler({ env: {}, store, model: fakeModel([]) }),
      '/api/word': wordApi.createHandler({ env: {}, store }),
    }, async (base) => {
      const g = await fetch(base + '/api/central');
      assert.equal(g.status, 503);
      assert.equal(g.headers.get('cache-control'), 'no-store', '錯誤不要被 CDN 快取');
      assert.deepEqual(await g.json(), { error: '茶山的詞庫暫時連不上，請稍後再試' });
      assert.equal((await postJson(base + '/api/central', {})).status, 503);
      const w = await postJson(base + '/api/word', { offerId: '00000000-0000-4000-8000-000000000000', index: 0 });
      assert.equal(w.status, 503);
    });
  });
});

/* ------------------------------------------------------------------ */
/* 檢查與流程                                                           */
/* ------------------------------------------------------------------ */

test('checkCentral：合格的歌通過；沒用到 wordsUsed 的詞、不是觀眾的詞、個數不對、重複 → 錯誤', () => {
  const offered = WORDS.map((w) => w.han);
  const ctx = { data, offered, history: [], env: MIN2 };
  assert.equal(checkCentral(centralOut(SONG_A, ['透早', '雲']), ctx).ok, true);
  const errs = (used, c) => checkCentral(centralOut(SONG_A, used), c || ctx).errors;
  assert.ok(errs(['透早', '平安']).some((e) => e.includes('「平安」沒有出現在歌詞裡')));
  assert.ok(errs(['透早', '茶米']).some((e) => e.includes('「茶米」不是觀眾送來的詞')));
  assert.ok(errs(['透早']).some((e) => e.includes('2–14 個')), '少於 2 個');
  assert.ok(errs([]).some((e) => e.includes('這次是 0 個')), 'wordsUsed 沒填');
  assert.ok(errs(['透早', '透早']).some((e) => e.includes('重複')));
  const many = Array.from({ length: 15 }, (_, i) => '詞' + cjk(i));
  assert.ok(errs(many).some((e) => e.includes('這次是 15 個')), '多於 14 個');
  // 詞庫只有一個不同的詞時，用一個就夠
  assert.equal(checkCentral(centralOut(SONG_A, ['雲']), { data, offered: ['雲'], history: [], minUsed: 1 }).ok, true);
  // 格律照個人模式檢查
  const bad = centralOut(SONG_A, ['透早', '雲']);
  bad.song.lines[3] = L('歌聲送到你的厝', 'kua siann sàng kàu lí ê tshù');
  assert.ok(checkCentral(bad, ctx).errors.some((e) => e.includes('不押韻')));
});

test('checkCentral：第 1 句和最近 20 首的任何一句相同、或任何一句和最近 20 首完全相同 → 錯誤；20 首以前的不算', () => {
  const offered = WORDS.map((w) => w.han);
  const a = SONG_A.lines.map((l) => l.han);
  const other = ['山頂白雲飛過來', '溪水清清流袂停', '茶園青青一大片', '鳥仔啼聲滿山崙'];
  // 第一句和上一首的第 3 句一樣
  const s1 = centralOut(SONG_B, ['半暝', '數念']);
  s1.song.lines[0] = clone(SONG_A.lines[2]);
  const e1 = checkCentral(s1, { data, offered, history: [{ lines: a }], env: MIN2 }).errors;
  assert.ok(e1.some((e) => e.startsWith(`第 1 句「${SONG_A.lines[2].han}」和之前唱過的歌一模一樣，開頭要換新的`)), e1.join('\n'));
  // 第 2 句和之前的歌一模一樣
  const s2 = centralOut(SONG_B, ['半暝', '數念']);
  s2.song.lines[1] = L('雲霧圍山若白紗', 'hûn bū uî suann ná pe̍h se');
  const e2 = checkCentral(s2, { data, offered, history: [{ lines: other }, { lines: a }], env: MIN2 }).errors;
  assert.ok(e2.some((e) => e.startsWith('第 2 句「雲霧圍山若白紗」和之前唱過的歌一模一樣')), e2.join('\n'));
  // 比對最近 20 首；第 21 首以前的不算
  const history = Array.from({ length: CENTRAL_REPEAT }, () => ({ lines: other }));
  assert.equal(CENTRAL_REPEAT, 20);
  assert.equal(checkCentral(centralOut(SONG_A, ['透早', '雲']), { data, offered, history: [...history, { lines: a }], env: MIN2 }).ok, true);
  assert.equal(checkCentral(centralOut(SONG_A, ['透早', '雲']), { data, offered, history: [...history.slice(1), { lines: a }], env: MIN2 }).ok, false);
});

test('checkCentral：required（一定要用的詞）要原樣寫進歌裡、也填進 used；不在 offered 裡也算可以用的詞', () => {
  const offered = WORDS.map((w) => w.han);
  const ctx = (required) => ({ data, offered, history: [], required, env: MIN2 });
  const used = (r) => r.issues.filter((i) => i.code === 'used');
  assert.equal(checkCentral(centralOut(SONG_A, ['透早', '雲']), ctx(['雲'])).ok, true);
  const missing = checkCentral(centralOut(SONG_A, ['透早', '雲']), ctx(['數念']));
  assert.deepEqual(used(missing).map((i) => [i.level, i.message]), [['fatal', '這次一定要用觀眾剛送來的「數念」：把這個詞原樣寫進其中一句，也填進 used']]);
  assert.ok(missing.score.blocked.includes('觀眾的詞沒用好'));
  const unlisted = checkCentral(centralOut(SONG_A, ['透早']), Object.assign(ctx(['雲']), { minUsed: 1 }));
  assert.deepEqual(used(unlisted).map((i) => i.message), ['「雲」寫進歌裡了，used 也要填它']);
  // 剛送來、還不在素材裡的詞：填進 used 不算「不是觀眾送來的詞」
  const fresh = checkCentral(centralOut(SONG_A, ['透早', '雲']), { data, offered: ['透早'], history: [], required: ['雲'], env: MIN2 });
  assert.equal(fresh.ok, true, fresh.errors.join('\n'));
});

test('checkCentral：歌詞與歌名碰到不雅詞名單是 blocked（格式錯），送回修正', () => {
  const offered = WORDS.map((w) => w.han);
  const out = centralOut(SONG_A, ['透早', '雲']);
  out.song.title = '靠北茶山';
  const r = checkCentral(out, { data, offered, history: [], env: {} });
  assert.deepEqual(r.issues.filter((i) => i.code === 'blocked').map((i) => i.level), ['fatal']);
  assert.equal(r.ok, false);
});

test('composeCentral：開頭重複 → 修正一次 → attempts 2；修正時之前的訊息原封不動、只往後接', async () => {
  const first = clone(SONG_B);
  first.lines[0] = clone(SONG_A.lines[0]); // 和上一首的第一句一樣
  const model = fakeModel([fakeResponse(centralWire(first, ['半暝', '數念'])), fakeResponse(centralWire(SONG_B, ['半暝', '數念']))]);
  const material = WORDS.map((w) => Object.assign({ count: 1 }, w));
  const out = await composeCentral({ material, reference: central.referenceFor(0), history: [{ lines: SONG_A.lines.map((l) => l.han) }] }, { model, data, env: MIN2 });
  assert.equal(out.checks.attempts, 2);
  assert.deepEqual(out.wordsUsed, ['半暝', '數念']);
  assert.equal(out.reference.id, CENTRAL_REFERENCES[0]);
  const [c1, c2] = model.calls;
  assert.equal(c1.messages.length, 1);
  assert.equal(c2.messages.length, 3);
  assert.deepEqual(c2.messages[0], c1.messages[0]);
  assert.deepEqual(c2.messages[1], { role: 'assistant', content: fakeResponse(centralWire(first, ['半暝', '數念'])).content }, '第一次的回應原封不動接回');
  assert.ok(c2.messages[2].content.includes('第 1 句「透早上山來挽茶」和之前唱過的歌一模一樣'));
  // 系統指示固定（才吃得到 prompt cache）：每次呼叫都一樣，素材只在使用者訊息裡
  const sys = centralSystemPrompt(data);
  assert.equal(c1.system, sys);
  assert.equal(c2.system, sys);
  assert.ok(!sys.includes('觀眾送來的詞（') && c1.messages[0].content.includes('觀眾送來的詞（5 個'));
  assert.ok(sys.indexOf('</rhymes>') < sys.indexOf('# 任務'), '兩份附錄在前、規則在後');
  assert.ok(!/\bAI\b/.test(sys + c1.messages[0].content));
});

test('composeCentral：input.required（一定要用的詞）標在使用者訊息裡；沒用上就送回修正，用上了才交出', async () => {
  const material = WORDS.map((w) => Object.assign({ count: 1 }, w));
  const model = fakeModel([fakeResponse(centralWire(SONG_B, ['半暝', '數念'])), fakeResponse(centralWire(SONG_A, ['透早', '雲']))]);
  const out = await composeCentral({ material, reference: central.referenceFor(0), history: [], required: ['雲'] }, { model, data, env: MIN2 });
  assert.equal(out.checks.attempts, 2);
  assert.deepEqual(out.wordsUsed, ['透早', '雲']);
  const first = model.calls[0].messages[0].content;
  assert.ok(first.includes('- 雲') && /- 雲[^\n]*【一定要用】/.test(first), first);
  assert.ok(first.trim().endsWith('「雲」是觀眾剛送來的，一定要用。'));
  assert.ok(model.calls[1].messages[2].content.includes('這次一定要用觀眾剛送來的「雲」'));
  // 不在素材裡的詞也列出來
  const prompt = lib('prompt.js');
  const msg = prompt.centralUserMessage(material.slice(0, 2), central.referenceFor(0), [], { minUsed: 2, required: ['茶芳'] });
  assert.ok(msg.includes('- 茶芳【一定要用】') && msg.includes('觀眾送來的詞（3 個'));
  // 規則只在系統指示裡：使用者訊息不再重複「交出前再確認」
  assert.ok(!first.includes('交出前再確認'));
});

test('claude.js：中央模式的 schema 是固定欄位（l1–l4、u1–u14），request 與 createModel 帶得進去', async () => {
  assert.deepEqual(claude.CENTRAL_SCHEMA.properties.song.properties.lines.required, ['l1', 'l2', 'l3', 'l4']);
  assert.deepEqual(claude.CENTRAL_SCHEMA.properties.used.required, Array.from({ length: 14 }, (_, i) => 'u' + (i + 1)));
  (function walk(s) {
    if (s.type === 'object') {
      assert.equal(s.additionalProperties, false);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
      Object.values(s.properties).forEach(walk);
    }
    assert.notEqual(s.type, 'array', '不用長度要緊的陣列');
  })(claude.CENTRAL_WIRE_SCHEMA);
  const msgs = [{ role: 'user', content: '嗨' }];
  assert.equal(claude.request('系統', msgs, { env: {} }).output_config.format.schema, claude.WIRE_SCHEMA, '沒給 schema 照舊');
  const body = claude.request('系統', msgs, { env: {}, schema: claude.CENTRAL_WIRE_SCHEMA });
  assert.equal(body.output_config.format.schema, claude.CENTRAL_WIRE_SCHEMA);
  assert.equal(body.output_config.effort, 'low');
  assert.equal(body.model, 'claude-opus-5-5');

  const Anthropic = require('@anthropic-ai/sdk');
  let sent = null;
  const fetchFn = async (url, init) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify(fakeResponse(centralWire(SONG_A, ['透早', '雲']))), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const client = new Anthropic({ apiKey: 'fake-key-for-tests', fetch: fetchFn, maxRetries: 0 });
  await quiet(async () => {
    await claude.createModel({ client })({ system: '系統', messages: msgs, schema: claude.CENTRAL_WIRE_SCHEMA });
  });
  assert.deepEqual(sent.output_config.format.schema, JSON.parse(JSON.stringify(claude.CENTRAL_WIRE_SCHEMA)));
  const out = claude.readReply(fakeResponse(centralWire(SONG_A, ['透早', '雲'])));
  assert.deepEqual(out.song.lines.map((l) => l.han), SONG_A.lines.map((l) => l.han), 'l1–l4 轉回陣列');
});

/* ------------------------------------------------------------------ */
/* 頻率限制                                                             */
/* ------------------------------------------------------------------ */

// 手機（/api/duet）的頻率限制，數字同 api/duet.js 的 PER_DEVICE、PER_IP
const PER_DEVICE = { perMinute: 3, perHour: 20 };
const PER_IP = { perMinute: 10, perHour: 60 };

test('頻率限制（記憶體計數，/api/duet）：每支手機每分鐘 3 次；同一個 IP 換手機 id 也只能每分鐘 10 次；沒帶 id 用 IP 每分鐘 3 次', async () => {
  const src = require('node:fs').readFileSync(path.join(ROOT, 'api', 'duet.js'), 'utf8');
  assert.match(src, /\nconst PER_DEVICE = \{ perMinute: 3, perHour: 20 \};/);
  assert.match(src, /\nconst PER_IP = \{ perMinute: 10, perHour: 60 \};/);
  const c = clock();
  const model = fakeModel([fakeResponse(meetReply())]);
  const handler = duetApi.createHandler({ model, env: {}, store: createMemoryStore(), now: c.now });
  await withServer({ '/api/duet': handler }, async (base) => {
    const ip = '198.51.100.30';
    for (let k = 0; k < 3; k++) assert.equal((await meetDone(base, ip, dev(0))).status, 200);
    assert.equal((await meetDone(base, ip, dev(0))).status, 429, '同一支手機第 4 次');
    // 換 id 繞過單機限制：同一個 IP 一分鐘內總共 10 次（被擋下的那次不算）
    let ok = 3;
    for (let i = 1; i <= 12; i++) if ((await meetDone(base, ip, dev(i))).status === 200) ok++;
    assert.equal(ok, 10);
    assert.equal((await meetDone(base, '198.51.100.31', dev(99))).status, 200, '別的 IP 不受影響');
    c.add(61 * 1000);
    assert.equal((await meetDone(base, ip, dev(50))).status, 200, '過一分鐘又可以');
    // 沒帶 id：用 IP 每分鐘 3 次
    const bare = '198.51.100.32';
    for (let k = 0; k < 3; k++) assert.equal((await meetDone(base, bare)).status, 200);
    assert.equal((await meetDone(base, bare)).status, 429);
    assert.equal((await meetDone(base, bare, 'short')).status, 429, '格式不對的 id 當作沒帶');
  });
});

/** 照手機 API（api/duet.js）的規則建的閘門 */
function spiritGate(store) {
  return gateLib.createGate({ name: 'duet', key: PER_DEVICE, ip: PER_IP, store });
}
const reqOf = (ip, device) => ({ headers: { 'x-forwarded-for': ip, ...(device ? { 'x-spirit-device': device } : {}) }, socket: {} });

for (const [label, make] of [
  ['記憶體計數', () => ({ store: createMemoryStore() })],
  ['Upstash（模擬 @upstash/ratelimit）', (c) => ({ store: createMemoryStore({ now: c.now, ratelimit: true }) })],
]) {
  test(`頻率限制（${label}）：每支手機每小時 20 次；換手機 id 每分鐘 10 次、每小時 60 次；被擋下的不吃額度`, async () => {
    const c = clock();
    const { store } = make(c);
    const admit = spiritGate(store);
    const at = () => c.t;
    let ok = 0;
    for (let i = 0; i < 25; i++, c.add(61 * 1000)) if (await admit(reqOf('192.0.2.1', dev(0)), at())) ok++;
    assert.equal(ok, 20, '同一支手機每小時 20 次');

    // 同一個 IP，每分鐘換 12 支手機：每分鐘只過 10 次，一小時最多 60 次
    c.add(2 * 60 * 60 * 1000);
    ok = 0;
    let firstMinute = 0;
    for (let m = 0; m < 8; m++, c.add(61 * 1000)) {
      for (let d = 0; d < 12; d++) {
        if (await admit(reqOf('192.0.2.2', dev(m * 100 + d)), at())) { ok++; if (m === 0) firstMinute++; }
      }
    }
    assert.equal(firstMinute, 10, '每分鐘 10 次');
    assert.equal(ok, 60, '每小時 60 次');

    // 手機自己的額度用完時被擋下，不會吃掉 IP 的額度
    c.add(2 * 60 * 60 * 1000);
    for (let k = 0; k < 6; k++) await admit(reqOf('192.0.2.3', dev(1)), at());
    let rest = 0;
    for (let d = 2; d < 20; d++) if (await admit(reqOf('192.0.2.3', dev(d)), at())) rest++;
    assert.equal(rest, 7, '10 − 手機 1 真的用掉的 3 次');
    if (store.limitHits) {
      const ids = [...store.limitHits.values()].flatMap((m) => [...m.keys()]).join(' ');
      assert.ok(!ids.includes('192.0.2') && !ids.includes('phone-'), 'Redis 裡只有 IP／手機 id 的雜湊');
      assert.ok(/[di]:[0-9a-f]{16}/.test(ids));
    }
  });
}

test('頻率限制：Upstash 出錯或逾時就退回記憶體計數，請求照樣處理', async () => {
  const throwing = Object.assign(createMemoryStore(), { limiter: () => ({ limit: async () => { throw new Error('ECONNRESET'); } }) });
  const hanging = Object.assign(createMemoryStore(), { limiter: () => ({ limit: () => new Promise(() => {}) }) });
  for (const store of [throwing, hanging]) {
    const lines = [];
    const admit = gateLib.createGate({ name: 'spirit', key: PER_DEVICE, ip: PER_IP, store, timeoutMs: 30, log: (l) => lines.push(l) });
    const results = [];
    for (let k = 0; k < 4; k++) results.push(await admit(reqOf('192.0.2.9', dev(7)), 1000));
    assert.deepEqual(results, [true, true, true, false], '記憶體計數：每支手機每分鐘 3 次');
    // 第 4 次在記憶體的前置過濾就擋下了，不會再去問 Upstash（也就不會再退回一次）
    assert.equal(lines.length, 3);
    assert.ok(lines.every((l) => /fallback_memory/.test(l)));
  }
  // 透過 /api/duet：ratelimit 卡住也照樣生成
  const model = fakeModel([fakeResponse(meetReply())]);
  await quiet(async () => {
    await withServer({ '/api/duet': duetApi.createHandler({ model, env: {}, store: hanging, gateTimeoutMs: 30 }) }, async (base) => {
      const { status, last } = await meetDone(base, '192.0.2.10', dev(8));
      assert.equal(status, 200);
      assert.equal(last.stage, 'done');
      assert.match(last.result.offerId, UUID_RE, '其他指令正常時照樣存 offer');
    });
  });
});

test('頻率限制：/api/word 每個 IP 每分鐘 10 次；POST /api/central 每個 IP 每分鐘 2 次', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const empty = createMemoryStore({ now: c.now }); // 沒有詞：POST /api/central 不 due，直接回 200
  await withServer({
    '/api/word': wordApi.createHandler({ env: {}, store, now: c.now }),
    '/api/central': centralApi.createHandler({ env: {}, store: empty, now: c.now, model: fakeModel([]) }),
  }, async (base) => {
    const statuses = [];
    for (let i = 0; i < 11; i++) {
      const offerId = await central.saveOffer(store, WORDS.slice(0, 3), c.t);
      statuses.push((await postJson(base + '/api/word', { offerId, index: 0 }, '192.0.2.20')).status);
    }
    assert.deepEqual(statuses, [...Array(10).fill(200), 429]);
    const p = [];
    for (let i = 0; i < 3; i++) p.push((await postJson(base + '/api/central', {}, '192.0.2.21')).status);
    assert.deepEqual(p, [200, 200, 429]);
    c.add(61 * 1000);
    assert.equal((await postJson(base + '/api/central', {}, '192.0.2.21')).status, 200);
  });
});

/* ------------------------------------------------------------------ */
/* 審查後補的：失敗冷卻、同時觸發、Upstash 指令、花費、環境分開、詞的管理       */
/* ------------------------------------------------------------------ */

const crypto = require('node:crypto');
const titleOf = (id) => data.songs.find((s) => s.id === id).title;
const usesReference = (call, id) => call.messages[0].content.includes(`〈${titleOf(id)}〉`);

// 使用者的決定改了冷卻：30 秒起跳、最多 5 分鐘（新詞不要等太久）；同一個詞連續 2 次沒寫進歌裡就拿掉（審查後：只怪漏掉的詞）
test('POST /api/central：寫失敗 → 冷卻 30 秒（GET 不 due、馬上再 POST 不呼叫精靈）；重試換下一首參考歌；再失敗冷卻加倍；同一個漏掉的詞連續 2 次就從待寫拿掉；寫好就清掉失敗記錄', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await pendingOnly(store, ['平安', '透早', '雲']);
  const old = { song: { title: '舊歌', lines: clone(SONG_B.lines), translation: 'x', rhyme: 'e' }, wordsUsed: ['半暝'],
    reference: { id: CENTRAL_REFERENCES[3], title: '…' }, at: c.t - 20 * 60 * 1000, startedAt: c.t - 20 * 60 * 1000 - 9000, n: 3 };
  await store.set(KEY.central, JSON.stringify(old));
  let good = false;
  // 不好的版本：「茶米」不是觀眾的詞、一定要用的「平安」沒寫進去
  const model = fakeModel([() => fakeResponse(good ? centralWire(SONG_A, ['透早', '雲']) : centralWire(SONG_A, ['茶米', '平安']))]);
  const logs = await quiet(async () => {
    await withServer({ '/api/central': centralApi.createHandler({ model, env: MIN2, store, now: c.now }) }, async (base) => {
      const url = base + '/api/central';
      const state = async () => (await fetch(url)).json();
      assert.equal((await state()).due, true);
      let r = await postJson(url, {}, '192.0.2.40');
      assert.equal(r.status, 500);
      assert.equal(model.calls.length, 3, '第一次＋修正 2 次');
      assert.ok(usesReference(model.calls[0], CENTRAL_REFERENCES[3]), '第 4 首（n 是 3）');
      let fail = JSON.parse(store.peek(KEY.fail));
      assert.deepEqual(fail, { fails: 1, n: 4, at: c.t, until: c.t + 30 * 1000, blame: { 平安: 1 }, solo: false },
        '只怪漏掉的「平安」；透早、雲寫進歌詞了（只是沒填 used）不怪');
      assert.equal(store.peek(KEY.lock), null, '鎖放掉了（冷卻靠失敗記錄）');
      assert.deepEqual(JSON.parse(store.peek(KEY.central)), old, '原本的歌不變');
      assert.deepEqual((await state()).pending, ['平安', '透早', '雲'], '失敗一次，待寫的詞都還在');

      // 冷卻中：GET 不 due；別的 IP 馬上再 POST 也不會呼叫精靈
      assert.equal((await state()).due, false);
      r = await postJson(url, {}, '192.0.2.41');
      assert.equal(r.status, 200);
      let body = await r.json();
      assert.equal(body.generated, false);
      assert.equal(body.due, false);
      assert.deepEqual(body.song, old.song);
      assert.equal(model.calls.length, 3);

      // 30 秒後再寫：換下一首參考歌；又是「平安」害的 → 從待寫拿掉，冷卻 1 分鐘
      c.add(31 * 1000);
      assert.equal((await state()).due, true);
      r = await postJson(url, {}, '192.0.2.42');
      assert.equal(r.status, 500);
      assert.equal(model.calls.length, 6);
      assert.ok(usesReference(model.calls[3], CENTRAL_REFERENCES[4]), '重試換下一首參考歌');
      fail = JSON.parse(store.peek(KEY.fail));
      assert.equal(fail.fails, 2);
      assert.equal(fail.n, 5);
      assert.equal(fail.until - c.t, 60 * 1000);
      assert.deepEqual(fail.blame, {});
      assert.deepEqual((await state()).pending, ['透早', '雲'], '佇列不會一直卡在「平安」');
      c.add(31 * 1000);
      assert.equal((await (await postJson(url, {}, '192.0.2.43')).json()).generated, false, '還在冷卻');
      assert.equal(model.calls.length, 6);

      // 冷卻結束，這次寫好：失敗記錄刪掉，n 接著往下，舊歌排進 recent
      c.add(30 * 1000);
      good = true;
      r = await postJson(url, {}, '192.0.2.44');
      assert.equal(r.status, 200);
      body = await r.json();
      assert.equal(body.generated, true);
      assert.equal(body.reference.id, CENTRAL_REFERENCES[5]);
      assert.deepEqual(body.pending, []);
      assert.deepEqual(body.recent, [clone(central.stageSong(old))]);
      assert.equal(store.peek(KEY.fail), null);
      assert.equal(store.peek(KEY.lock), null);
      assert.equal(JSON.parse(store.peek(KEY.central)).n, 6);
    });
  });
  assert.ok(logs.some((l) => /"phase":"write"/.test(l) && /"cooldownS":30/.test(l) && /still_invalid/.test(l)), logs.join('\n'));
  assert.ok(logs.some((l) => /"cooldownS":60/.test(l) && /"dropped":\["平安"\]/.test(l)), logs.join('\n'));
  assert.deepEqual([1, 2, 3, 4, 5, 6, 9].map(central.failCooldownMs), [30, 60, 120, 240, 300, 300, 300].map((s) => s * 1000), '最多 5 分鐘');
});

test('POST /api/central：連不上、API 出錯的失敗不怪詞，也不打斷連續次數；沒漏詞的失敗只有一個詞時才怪它', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await pendingOnly(store, ['平安', '透早']);
  let mode = 'down';
  const down = () => { throw new Anthropic.APIConnectionError({ message: 'socket hang up' }); };
  // 沒寫「平安」：修不好（still_invalid）
  const model = fakeModel([() => (mode === 'down' ? down() : fakeResponse(centralWire(SONG_A, ['透早', '雲'])))]);
  const fail = () => JSON.parse(store.peek(KEY.fail));
  const logs = await quiet(async () => {
    await withServer({ '/api/central': centralApi.createHandler({ model, env: MIN2, store, now: c.now }) }, async (base) => {
      const post = (ip) => postJson(base + '/api/central', {}, ip).then((r) => r.status);
      assert.equal(await post('192.0.2.80'), 500);
      assert.deepEqual([fail().fails, fail().blame, fail().solo], [1, {}, false], '連不上：不怪詞');
      c.add(31 * 1000);
      mode = 'bad';
      assert.equal(await post('192.0.2.81'), 500);
      assert.deepEqual([fail().fails, fail().blame, fail().solo], [2, { 平安: 1 }, false]);
      c.add(61 * 1000);
      mode = 'down';
      assert.equal(await post('192.0.2.82'), 500);
      assert.deepEqual([fail().fails, fail().blame, fail().solo], [3, { 平安: 1 }, false], 'API 出錯夾在中間：次數不變');
      c.add(121 * 1000);
      mode = 'bad';
      assert.equal(await post('192.0.2.83'), 500);
      assert.deepEqual([fail().fails, fail().blame, fail().solo], [4, {}, false]);
    });
  });
  assert.deepEqual(await central.readState(store).then((s) => s.pending), ['透早'], '「平安」連續漏了 2 次，拿掉');
  assert.equal(logs.filter((l) => /"dropped"/.test(l)).length, 1, logs.join('\n'));
  // 沒漏詞的失敗（例如押韻修不好）：只要求一個詞時才怪它；之前被怪的別的詞不受影響
  const ctx = { fail: { fails: 1, n: 2, blame: { 平安: 1 } }, required: ['透早'], count: 2 };
  assert.deepEqual(central.nextFail(ctx, new claude.SpiritError('still_invalid'), 0), {
    fail: { fails: 2, n: 3, at: 0, until: 60000, blame: { 平安: 1, 透早: 1 }, solo: true }, drop: [],
  });
  assert.deepEqual(central.nextFail({ fail: null, required: [], count: 0 }, new claude.SpiritError('no_words'), 0).fail.blame, {}, '沒有待寫的詞');
  // 舊格式的失敗記錄（word、wordFails）：當作沒有怪過誰
  assert.deepEqual(central.nextFail({ fail: { fails: 1, word: '透早', wordFails: 1 }, required: ['透早', '雲'], count: 0 },
    new claude.SpiritError('bad_json'), 0).drop, []);
});

/** 精靈的回答：把 SONG_A 的第 2 句換成沒有「雲」的（透早還在，平安、數念放進第 3、4 句） */
const SONG_NO_CLOUD = {
  title: '透早的茶山',
  lines: [
    SONG_A.lines[0],
    L('茶園霧水沃茶芽', 'tê hn̂g bū tsuí ak tê gê'),
    L('平安數念講一下', 'pîng an siàu liām kóng tsi̍t ē'),
    SONG_A.lines[3],
  ],
  translation: '一早上山採茶；茶園的霧水滋潤新芽；說一說平安和想念；把歌聲送到你家。',
};

test('POST /api/central：寫失敗只怪最後一版漏掉的詞（不是排在最前面的那個）；別的觀眾的詞照樣留著、下一首就寫進去', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await pendingOnly(store, ['平安', '雲', '透早']);
  // 精靈每次都漏掉第 2 個一定要用的「雲」；「雲」拿掉之後同一版就接受得了
  const model = fakeModel([fakeResponse(centralWire(SONG_NO_CLOUD, ['平安', '透早']))]);
  const logs = await quiet(async () => {
    await withServer({ '/api/central': centralApi.createHandler({ model, env: MIN2, store, now: c.now }) }, async (base) => {
      const post = (ip) => postJson(base + '/api/central', {}, ip);
      let r = await post('192.0.2.90');
      assert.equal(r.status, 500);
      let fail = JSON.parse(store.peek(KEY.fail));
      assert.deepEqual([fail.blame, fail.solo], [{ 雲: 1 }, false], '只怪「雲」，不怪最前面的「平安」');
      assert.deepEqual((await central.readState(store)).pending, ['平安', '雲', '透早']);

      c.add(31 * 1000);
      r = await post('192.0.2.91');
      assert.equal(r.status, 500);
      fail = JSON.parse(store.peek(KEY.fail));
      assert.deepEqual(fail.blame, {}, '「雲」連續漏了 2 次：拿掉，記錄清掉');
      assert.deepEqual((await central.readState(store)).pending, ['平安', '透早'], '「平安」沒有被拿掉');

      c.add(61 * 1000);
      r = await post('192.0.2.92');
      assert.equal(r.status, 200);
      const body = await r.json();
      assert.equal(body.generated, true);
      assert.deepEqual(body.wordsUsed, ['平安', '透早'], '送「平安」的人看得到自己的詞');
      assert.deepEqual(body.pending, []);
    });
  });
  assert.equal(model.calls.length, 3 + 3 + 1, '兩次失敗（各修 2 次）＋一次寫好');
  assert.ok(logs.some((l) => /"dropped":\["雲"\]/.test(l)), logs.join('\n'));
  assert.ok(!logs.some((l) => /"dropped":\["平安"\]/.test(l)), logs.join('\n'));
});

test('POST /api/central：沒漏詞的失敗（押韻修不好）不怪任何一個詞，下一次只要求最舊的一個；它一個也寫不成才怪它；寫好就恢復每首 3 個', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await pendingOnly(store, ['平安', '雲', '透早']);
  // 三個詞都寫進去了，但第 3 句不押韻：修不好
  const offRhyme = clone(SONG_NO_CLOUD);
  offRhyme.lines[1] = L('雲霧圍山若白紗', 'hûn bū uî suann ná pe̍h se');
  offRhyme.lines[2] = L('平安數念欲按怎', 'pîng an siàu liām beh án tsuánn');
  let good = false;
  const model = fakeModel([() => fakeResponse(good ? centralWire(SONG_C, ['平安', '數念', '半暝']) : centralWire(offRhyme, ['平安', '雲', '透早']))]);
  const required = (call) => call.messages[0].content.split('\n').filter((l) => l.includes('【一定要用】'));
  await quiet(async () => {
    await withServer({ '/api/central': centralApi.createHandler({ model, env: MIN2, store, now: c.now }) }, async (base) => {
      const post = (ip) => postJson(base + '/api/central', {}, ip);
      assert.equal((await post('192.0.2.95')).status, 500);
      let fail = JSON.parse(store.peek(KEY.fail));
      assert.deepEqual([fail.blame, fail.solo], [{}, true], '不怪詞，下一次只要求最舊的一個');
      assert.equal(required(model.calls[0]).length, 3);

      c.add(31 * 1000);
      assert.equal((await post('192.0.2.96')).status, 500);
      assert.equal(required(model.calls[3]).length, 1, '只要求「平安」');
      assert.ok(required(model.calls[3])[0].includes('平安'));
      fail = JSON.parse(store.peek(KEY.fail));
      assert.deepEqual([fail.blame, fail.solo], [{ 平安: 1 }, true], '「平安」自己一個也寫不成：怪它');
      assert.deepEqual((await central.readState(store)).pending, ['平安', '雲', '透早'], '還沒拿掉任何詞');

      c.add(61 * 1000);
      good = true;
      const r = await post('192.0.2.97');
      assert.equal(r.status, 200);
      assert.equal(store.peek(KEY.fail), null, '寫好了：失敗記錄（連同 solo）清掉');
      assert.deepEqual((await r.json()).pending, ['雲', '透早']);
    });
  });
  const ctx = await central.prepareCentral(store);
  assert.deepEqual(ctx.required, ['雲', '透早'], '恢復每首最多 3 個');
});

test('POST /api/central：寫歌途中 Redis 出錯 → 500，鎖不放（150 秒內不會再寫），原本的歌不變', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await pendingOnly(store, ['透早', '雲']);
  const model = fakeModel([fakeResponse(centralWire(SONG_A, ['透早', '雲']))]);
  const batch = store.batch;
  store.batch = async (cmds, o) => {
    if (cmds.some(([name, key]) => name === 'set' && key === KEY.central)) throw new storeLib.StoreError('down');
    return batch(cmds, o);
  };
  const logs = await quiet(async () => {
    await withServer({ '/api/central': centralApi.createHandler({ model, env: MIN2, store, now: c.now }) }, async (base) => {
      assert.equal((await postJson(base + '/api/central', {}, '192.0.2.45')).status, 500);
      assert.equal((await postJson(base + '/api/central', {}, '192.0.2.46')).status, 202, '鎖還在');
      assert.equal(model.calls.length, 1);
    });
  });
  assert.equal(store.peek(KEY.central), null);
  assert.notEqual(store.peek(KEY.lock), null);
  assert.ok(logs.some((l) => /"phase":"save"/.test(l) && /"lock":"kept"/.test(l)));
});

test('POST /api/central：同時來 4 個 POST（不同 IP），精靈只被叫一次；另外 3 個拿不到鎖回 202', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await pendingOnly(store, ['透早', '雲']);
  const reply = fakeResponse(centralWire(SONG_A, ['透早', '雲']));
  const model = fakeModel([() => new Promise((resolve) => setTimeout(() => resolve(reply), 200))]);
  await withServer({ '/api/central': centralApi.createHandler({ model, env: MIN2, store, now: c.now }) }, async (base) => {
    const rs = await Promise.all([0, 1, 2, 3].map((i) => postJson(base + '/api/central', {}, '192.0.2.5' + i)));
    const bodies = await Promise.all(rs.map((r) => r.json()));
    assert.equal(model.calls.length, 1);
    assert.equal(rs.filter((r, i) => r.status === 200 && bodies[i].generated === true).length, 1);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 202, 202, 202]);
  });
  assert.equal(store.peek(KEY.history).length, 1);
  assert.equal(store.peek(KEY.lock), null);
});

test('GET /api/central：帶查詢字串 400（不碰 Redis、不給 CDN 快取）；同一個 IP 每分鐘最多 30 次（記憶體計數）', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await withServer({ '/api/central': centralApi.createHandler({ env: {}, store, now: c.now }) }, async (base) => {
    const url = base + '/api/central';
    for (const q of ['?x=1', '?_=' + Date.now(), '?a&b']) {
      const r = await fetch(url + q);
      assert.equal(r.status, 400, q);
      assert.equal(r.headers.get('cache-control'), 'no-store');
    }
    assert.equal(store.stats.commands, 0, '帶查詢字串的請求一個 Redis 指令都沒花');
    const get = (ip) => fetch(url, { headers: { 'x-forwarded-for': ip } }).then((r) => r.status);
    const statuses = [];
    for (let i = 0; i < 32; i++) statuses.push(await get('192.0.2.60'));
    assert.deepEqual(statuses, [...Array(30).fill(200), 429, 429]);
    assert.equal(store.stats.commands, 30 * 3, '每次 GET 3 個 Redis 指令；被擋下的不花');
    assert.equal(await get('192.0.2.61'), 200, '別的 IP 不受影響');
    c.add(61 * 1000);
    assert.equal(await get('192.0.2.60'), 200);
  });
});

test('頻率限制（Upstash）：被擋下還一直送的請求不花 Redis 指令（記憶體前置過濾；被 Upstash 擋下的記到 reset）', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now, ratelimit: true });
  const rlCount = () => store.stats.log.filter((x) => x === 'ratelimit').length;
  const ip = '192.0.2.70';
  // 同一個執行個體：放行 3 次之後，第 4 次起記憶體就擋下，不問 Upstash
  const a = spiritGate(store);
  for (let k = 0; k < 3; k++) assert.equal(await a(reqOf(ip, dev(1)), c.t), true);
  assert.equal(rlCount(), 3 * 4, '帶手機 id：4 個視窗（手機 1m／1h、IP 1m／1h）');
  for (let k = 0; k < 20; k++) assert.equal(await a(reqOf(ip, dev(1)), c.t), false);
  assert.equal(rlCount(), 12, '被擋下的 20 次一個 Redis 指令都沒花');

  // 另一個執行個體（記憶體是空的）：第一次問 Upstash 被擋（4 個視窗＋退回 3 個），之後記到 reset 不再問
  const b = spiritGate(store);
  assert.equal(await b(reqOf(ip, dev(1)), c.t), false);
  assert.equal(rlCount(), 12 + 7);
  for (let k = 0; k < 20; k++) assert.equal(await b(reqOf(ip, dev(1)), c.t), false);
  assert.equal(rlCount(), 19, '記得被擋到 reset');
  assert.equal(await b(reqOf(ip, dev(2)), c.t), true, '同一個 IP 的別支手機照樣可以（被擋那次已經退回 IP 的額度）');
  c.add(61 * 1000);
  assert.equal(await b(reqOf(ip, dev(1)), c.t), true, '過了 reset 又可以');
});

test('頻率限制：IPv6 以 /64 計（換位址不能繞過 IP 上限）、IPv4-mapped 當 IPv4；Redis 裡的 id 是加了金鑰的雜湊', async () => {
  const { ipBucket } = gateLib;
  assert.equal(ipBucket('192.0.2.5'), '192.0.2.5');
  assert.equal(ipBucket('::ffff:192.0.2.5'), '192.0.2.5');
  assert.equal(ipBucket('::ffff:c000:205'), '192.0.2.5');
  assert.equal(ipBucket('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
  assert.equal(ipBucket('2001:DB8:1:2:bbbb:cccc:dddd:eeee'), '2001:db8:1:2::/64');
  assert.equal(ipBucket('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(ipBucket('[2001:db8:1:2::9]'), '2001:db8:1:2::/64');
  assert.equal(ipBucket('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.equal(ipBucket('unknown'), 'unknown');

  const c = clock();
  for (const store of [createMemoryStore(), createMemoryStore({ now: c.now, ratelimit: true })]) {
    const admit = spiritGate(store);
    let ok = 0;
    for (let i = 0; i < 15; i++) if (await admit(reqOf(`2001:db8:1:2:${(i + 1).toString(16)}::1`, dev(200 + i)), c.t)) ok++;
    assert.equal(ok, 10, `${store.limiter ? 'Upstash' : '記憶體'}：同一個 /64 換 15 個位址也只算一個 IP`);
    assert.equal(await admit(reqOf('2001:db8:1:3::1', dev(300)), c.t), true, '別的 /64 不受影響');
    if (store.limitHits) {
      const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
      const ids = [...store.limitHits.values()].flatMap((m) => [...m.keys()]);
      assert.ok(ids.includes('i:' + store.hashId('2001:db8:1:2::/64')));
      assert.ok(!ids.includes('i:' + sha('2001:db8:1:2::/64')), '不是單純的 SHA-256（沒有金鑰就算不回來）');
    }
  }
  // Upstash 版的金鑰：同一個資料庫的每個執行個體都一樣；換資料庫（金鑰）就不同；SPIRIT_ID_SECRET 可以自己給
  const env = { KV_REST_API_URL: 'https://example.invalid', KV_REST_API_TOKEN: 'token-a-not-real' };
  const h = (e) => storeLib.createUpstashStore(e).hashId('192.0.2.5');
  assert.match(h(env), /^[0-9a-f]{16}$/);
  assert.equal(h(env), h({ ...env }));
  assert.notEqual(h(env), h({ ...env, KV_REST_API_TOKEN: 'token-b-not-real' }));
  assert.notEqual(h(env), h({ ...env, SPIRIT_ID_SECRET: 'a-long-enough-secret-value' }));
  assert.notEqual(h(env), crypto.createHash('sha256').update('192.0.2.5').digest('hex').slice(0, 16));
});

/** 攔下 fetch，記下 @upstash/redis 送出去的每個請求，回假的結果 */
async function withFakeUpstash(fn) {
  const sent = [];
  const realFetch = globalThis.fetch;
  const one = (cmd) => {
    const name = String(cmd[0]).toLowerCase();
    if (name === 'set') return 'OK';
    if (name === 'mget') return cmd.slice(1).map(() => null);
    if (name === 'lrange' || name === 'zrange') return [];
    if (name === 'zincrby') return '1';
    if (['incr', 'lpush', 'del', 'llen', 'lrem', 'zrem'].includes(name)) return 1;
    return null;
  };
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    const body = JSON.parse(init.body);
    sent.push({ path: u.pathname, body });
    const result = u.pathname === '/' ? { result: one(body) } : body.map((cmd) => ({ result: one(cmd) }));
    return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    return await fn(sent);
  } finally {
    globalThis.fetch = realFetch;
  }
}

test('store：真的 @upstash/redis（攔下 fetch）送出去的指令：SET … NX EX 150、ZRANGE 0 7 REV WITHSCORES、GET 一個 /pipeline、寫入用 /multi-exec；正式環境以外加前綴', async () => {
  const base = { KV_REST_API_URL: 'https://kv.example.invalid', KV_REST_API_TOKEN: 'token-not-real' };
  await withFakeUpstash(async (sent) => {
    // 單一指令：@upstash/redis 1.41 預設 auto-pipelining，同一個 tick 的指令會併成一個 /pipeline；這裡只有一個
    const single = (e) => {
      assert.ok(e.path === '/' || e.path === '/pipeline', e.path);
      const cmds = e.path === '/' ? [e.body] : e.body;
      assert.equal(cmds.length, 1);
      return cmds[0];
    };
    const s = storeLib.createUpstashStore({ ...base, VERCEL_ENV: 'production' });
    assert.equal(s.namespace, '');
    assert.equal(await s.set(KEY.lock, '1', { nx: true, ex: 150 }), 'OK');
    assert.deepEqual(single(sent.pop()), ['set', 'xb:central:lock', '1', 'nx', 'ex', 150]);
    assert.deepEqual(await s.ztop(KEY.freq, central.TOP_MATERIAL), []);
    assert.deepEqual(single(sent.pop()), ['zrange', 'xb:wordfreq', 0, 7, 'rev', 'withscores']);

    const state = await central.readState(s);
    assert.deepEqual(state, { central: null, fail: null, total: 0, rev: 0, recent: [], locked: false, words: [], pending: [], held: [] });
    assert.equal(sent.length, 0 + 1, 'GET /api/central 的狀態：一次往返');
    assert.deepEqual(sent.pop(), { path: '/pipeline', body: [
      // 後台選的投影幕版面（xb:stage:display）、撤下的歌（xb:central:dropped）與清空重新開始的時間（xb:reset，2026-12-05）
      // 也在同一個 MGET 裡：還是 3 個指令
      ['mget', 'xb:central', 'xb:central:fail', 'xb:words:total', 'xb:central:lock', 'xb:central:recent', 'xb:words:rev', 'xb:stage:display', 'xb:central:dropped', 'xb:reset'],
      // 多讀到 80 筆：還在等的觀眾詞很多時，已經上投影幕的詞照樣列得出來（再取最新的 40 個）
      ['lrange', 'xb:words', 0, central.STAGE_WINDOW - 1],
      ['lrange', 'xb:words:pending', 0, 29],
    ] });

    const added = await central.addWord(s, WORDS[0], 1000);
    assert.equal(added.total, 1);
    const multi = sent.pop();
    assert.equal(multi.path, '/multi-exec', '上傳的 7 個指令用 MULTI，不會只寫一半');
    assert.deepEqual(multi.body.map((cmd) => cmd[0]), ['lpush', 'ltrim', 'incr', 'zincrby', 'lpush', 'ltrim', 'incr']);
    assert.deepEqual(multi.body[2], ['incr', 'xb:words:total']);
    assert.deepEqual(multi.body.slice(4), [['lpush', 'xb:words:pending', '平安'], ['ltrim', 'xb:words:pending', 0, 29], ['incr', 'xb:words:rev']]);
    assert.equal(sent.length, 0);

    // 預覽、本機（沒有 VERCEL_ENV）：key 前面加上環境名稱，不會寫到正式的詞庫
    for (const [env, prefix] of [[{ ...base, VERCEL_ENV: 'preview' }, 'preview:'], [base, 'local:'], [{ ...base, VERCEL_ENV: 'development' }, 'development:']]) {
      const p = storeLib.createUpstashStore(env);
      assert.equal(p.namespace, prefix);
      await central.readState(p);
      assert.deepEqual(sent.pop().body.map((cmd) => cmd[1]), [prefix + 'xb:central', prefix + 'xb:words', prefix + 'xb:words:pending']);
      await p.getdel(KEY.offer('00000000-0000-4000-8000-000000000000'));
      assert.deepEqual(single(sent.pop()), ['getdel', prefix + 'xb:offer:00000000-0000-4000-8000-000000000000']);
    }
  });
  assert.equal(storeLib.namespaceOf({ VERCEL_ENV: 'Production' }), '');
  assert.equal(storeLib.namespaceOf({ VERCEL_ENV: 'bad env!' }), 'local:');
});

test('store：記憶體版的 MGET、LREM（0／正／負）、ZREM', async () => {
  const s = createMemoryStore();
  await s.set('a', '1');
  await s.lpush('l', 'x');
  assert.deepEqual(await s.mget('a', 'nope', 'l'), ['1', null, null], '不是字串的 key 回 null');
  for (const v of ['x', 'y', 'x', 'z', 'x', 'x']) await s.lpush('m', v); // x x z x y x（新的在前）
  assert.equal(await s.lrem('m', 1, 'x'), 1, '正數：從頭刪');
  assert.deepEqual(await s.lrange('m', 0, -1), ['x', 'z', 'x', 'y', 'x']);
  assert.equal(await s.lrem('m', -1, 'x'), 1, '負數：從尾刪');
  assert.deepEqual(await s.lrange('m', 0, -1), ['x', 'z', 'x', 'y']);
  assert.equal(await s.lrem('m', 0, 'x'), 2, '0：全部');
  assert.deepEqual(await s.lrange('m', 0, -1), ['z', 'y']);
  await s.zincrby('f', 2, '茶');
  assert.equal(await s.zrem('f', '茶'), 1);
  assert.equal(await s.zrem('f', '茶'), 0);
  assert.deepEqual(await s.ztop('f', 3), []);
});

test('不能上投影幕的詞：POST /api/word 回 422（offer 留著，可以改挑別的）；投影端與素材也濾掉；SPIRIT_BLOCKED_WORDS 可以臨時加詞', async () => {
  const { isBlockedWord } = lib('blocklist.js');
  for (const w of ['幹', '幹恁', '去死', '雞掰', '番仔', '白癡', '屎', '姦']) assert.equal(isBlockedWord(w, {}), true, w);
  for (const w of ['樹幹', '能幹', '目屎', '雞卵', '操煩', '茶米', '半暝', '數念']) assert.equal(isBlockedWord(w, {}), false, w);
  assert.equal(isBlockedWord({ han: '山', mandarin: '去 死' }, {}), true, '華語意思也看');
  assert.equal(isBlockedWord('茶米', { SPIRIT_BLOCKED_WORDS: '霧，茶米 雲' }), true);

  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const offerId = await central.saveOffer(store, [{ han: '幹恁', tailo: 'kàn lín', mandarin: '罵人' }, WORDS[0], WORDS[1]], c.t);
  await withServer({ '/api/word': wordApi.createHandler({ env: {}, store, now: c.now }) }, async (base) => {
    const url = base + '/api/word';
    const r = await postJson(url, { offerId, index: 0 });
    assert.equal(r.status, 422);
    assert.deepEqual(await r.json(), { error: '這個詞不能送上茶山，請換一個' });
    assert.equal(store.peek(KEY.words), null, '沒有進詞庫');
    const ok = await postJson(url, { offerId, index: 1 });
    assert.equal(ok.status, 200, 'offer 還在，可以改挑別的詞');
    assert.equal((await ok.json()).word.han, '平安');
    assert.equal((await postJson(url, { offerId, index: 2 })).status, 410, '上傳過一次就沒了');
  });
  assert.equal(await central.addWord(store, { han: '白癡', tailo: 'pe̍h tshi', mandarin: '笨' }, c.t), null, 'addWord 也不收');

  // 已經在詞庫裡的（之後才加進名單的詞）：投影端與素材都看不到
  await store.lpush(KEY.words, JSON.stringify({ han: '霧', tailo: 'bū', mandarin: '霧', at: c.t }));
  await store.zincrby(KEY.freq, 5, '霧');
  const saved = process.env.SPIRIT_BLOCKED_WORDS;
  process.env.SPIRIT_BLOCKED_WORDS = '霧';
  try {
    assert.deepEqual((await central.readState(store)).words.map((w) => w.han), ['平安']);
    const ctx = await central.prepareCentral(store);
    assert.deepEqual(ctx.material.map((w) => w.han), ['平安']);
  } finally {
    if (saved === undefined) delete process.env.SPIRIT_BLOCKED_WORDS;
    else process.env.SPIRIT_BLOCKED_WORDS = saved;
  }
  assert.deepEqual((await central.readState(store)).words.map((w) => w.han), ['霧', '平安']);
});

test('POST /api/word：寫進詞庫時 Redis 出錯 → 503，offer 放回去（只用剩下的時間），重試就成功、不會變成 410', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const batch = store.batch;
  let failures = 0;
  store.batch = async (cmds, o) => {
    if (failures > 0) { failures--; throw new storeLib.StoreError('down'); }
    return batch(cmds, o);
  };
  const a = await central.saveOffer(store, WORDS.slice(0, 3), c.t);
  const b = await central.saveOffer(store, WORDS.slice(0, 3), c.t);
  await quiet(async () => {
    await withServer({ '/api/word': wordApi.createHandler({ env: {}, store, now: c.now }) }, async (base) => {
      const url = base + '/api/word';
      c.add(10 * 60 * 1000);
      failures = 1;
      assert.equal((await postJson(url, { offerId: a, index: 0 })).status, 503);
      assert.notEqual(store.peek(KEY.offer(a)), null, 'offer 放回去了');
      const ok = await postJson(url, { offerId: a, index: 0 });
      assert.equal(ok.status, 200);
      assert.equal((await ok.json()).total, 1, '只上傳一次');

      failures = 1;
      assert.equal((await postJson(url, { offerId: b, index: 0 })).status, 503);
      c.add(50 * 60 * 1000 + 1000);
      assert.equal(store.peek(KEY.offer(b)), null, '放回去的 offer 不會多活：原本的一小時到了就過期');
    });
  });
});

test('removeWord（tools/remove-word.js）：拿掉詞庫裡所有這個詞、詞頻與待寫，累計數不變；dropSong 時目前的歌與輪流的舊歌用到就一起刪；dryRun 只看', async () => {
  const store = createMemoryStore();
  await seed(store, WORDS, 1);
  await central.addWord(store, WORDS[3], 2); // 雲 ×2
  await store.set(KEY.central, JSON.stringify({ song: { title: 'x', lines: clone(SONG_A.lines), translation: 'x', rhyme: 'e' },
    wordsUsed: ['透早', '雲'], reference: null, at: 1, startedAt: 1, n: 2 }));
  const withCloud = clone(central.stageSong({ song: clone(SONG_A), wordsUsed: ['雲'], reference: null, at: 0 }));
  const without = clone(central.stageSong({ song: clone(SONG_B), wordsUsed: ['半暝'], reference: null, at: 0 }));
  await store.set(KEY.recent, JSON.stringify([withCloud, without]));
  assert.deepEqual(await central.removeWord(store, '雲', { dryRun: true }), { entries: 2, removed: 0, freq: 0, inSong: true, inRecent: 1, songDropped: false });
  assert.equal(store.peek(KEY.words).length, 6);
  assert.deepEqual((await central.readState(store)).pending, ['平安', '數念', '半暝', '雲', '透早']);
  assert.deepEqual(await central.removeWord(store, '雲', { dropSong: true }), { entries: 2, removed: 2, freq: 1, inSong: true, inRecent: 1, songDropped: true });
  assert.ok(!store.peek(KEY.words).some((r) => JSON.parse(r).han === '雲'));
  assert.equal(store.peek(KEY.words).length, 4);
  assert.ok(!store.peek(KEY.freq).has('雲'));
  assert.equal(store.peek(KEY.total), '6', '累計上傳數不變');
  assert.equal(store.peek(KEY.central), null);
  assert.deepEqual(JSON.parse(store.peek(KEY.recent)), [without], '輪流的舊歌用到的也拿掉');
  assert.deepEqual((await central.readState(store)).pending, ['平安', '數念', '半暝', '透早'], '不會再要求下一首用它');
  assert.deepEqual(await central.removeWord(store, '平安'), { entries: 1, removed: 1, freq: 1, inSong: false, inRecent: 0, songDropped: false });
  assert.deepEqual(await central.removeWord(store, '半暝'), { entries: 1, removed: 1, freq: 1, inSong: false, inRecent: 1, songDropped: false });
  assert.deepEqual(JSON.parse(store.peek(KEY.recent)), [without], '沒有 dropSong：舊歌不動');
  assert.deepEqual(await central.removeWord(store, '沒有'), { entries: 0, removed: 0, freq: 0, inSong: false, inRecent: 0, songDropped: false });
});

/* ------------------------------------------------------------------ */
/* 待寫的詞、輪流的舊歌、詞的長度（使用者 2026-11-15 的決定）            */
/* ------------------------------------------------------------------ */

test('待寫的詞：送上來就排進去；讀的時候去重、留最早的位置；最多 30 筆（丟最舊的）；不雅詞、超過 10 個字的不收；之後才加進名單的也濾掉', async () => {
  const store = createMemoryStore();
  const W = (han) => ({ han, tailo: 'x', mandarin: 'x' });
  for (const han of ['茶', '霧', '茶', '雲']) assert.ok(await central.addWord(store, W(han), 1));
  assert.deepEqual((await central.readState(store)).pending, ['茶', '霧', '雲']);
  assert.equal(await central.addWord(store, W('去死'), 1), null, '不雅詞不收');
  assert.equal(await central.addWord(store, W('一二三四五六七八九十一'), 1), null, '11 個字不收');
  assert.ok(await central.addWord(store, W('一二三四五六七八九十'), 1), '10 個字可以');
  assert.ok(await central.addWord(store, W('一二三四五 六七八九十'), 1), '空白不算字數');
  assert.deepEqual((await central.readState(store)).pending, ['茶', '霧', '雲', '一二三四五六七八九十', '一二三四五 六七八九十']);
  assert.deepEqual(['', '  ', '一二三四五六七八九十一', '去死', '茶'].map(central.wordProblem), ['empty', 'empty', 'too_long', 'blocked', null]);
  assert.equal(central.wordProblem({ han: '山', mandarin: '去 死' }), 'blocked', '華語意思也看');

  const saved = process.env.SPIRIT_BLOCKED_WORDS;
  process.env.SPIRIT_BLOCKED_WORDS = '霧';
  try {
    assert.ok(!(await central.readState(store)).pending.includes('霧'), '之後才加進名單的詞：待寫也看不到');
  } finally {
    if (saved === undefined) delete process.env.SPIRIT_BLOCKED_WORDS;
    else process.env.SPIRIT_BLOCKED_WORDS = saved;
  }

  const big = createMemoryStore();
  for (let i = 0; i < 40; i++) await central.addWord(big, W('詞' + cjk(i)), i);
  assert.equal(big.peek(KEY.pending).length, central.PENDING_MAX);
  const pending = (await central.readState(big)).pending;
  assert.equal(pending.length, 30);
  assert.equal(pending[0], '詞' + cjk(10), '太多時丟最舊的');
  assert.equal(pending[29], '詞' + cjk(39));
  assert.equal(big.peek(KEY.words).length, 40, '詞庫照樣全收');
});

test('POST /api/word：詞超過 10 個字回 422（offer 留著，可以改挑別的）', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const offerId = await central.saveOffer(store, [{ han: '一二三四五六七八九十一', tailo: 'x', mandarin: 'x' }, WORDS[0], WORDS[1]], c.t);
  await withServer({ '/api/word': wordApi.createHandler({ env: {}, store, now: c.now }) }, async (base) => {
    const url = base + '/api/word';
    const r = await postJson(url, { offerId, index: 0 });
    assert.equal(r.status, 422);
    assert.deepEqual(await r.json(), { error: '這個詞太長了（最多 10 個字），請換一個' });
    assert.equal(store.peek(KEY.words), null);
    assert.equal(store.peek(KEY.pending), null, '沒有排進待寫');
    const ok = await postJson(url, { offerId, index: 1 });
    assert.equal(ok.status, 200);
    assert.deepEqual(store.peek(KEY.pending), ['平安']);
  });
});

test('saveCentral：上一首排到 recent 最前面，最多 9 首（投影端輪流目前這首＋之前 9 首）；只留畫面用得到的欄位；用到的詞從待寫拿掉', async () => {
  const store = createMemoryStore();
  for (const han of ['茶', '霧', '雲', '茶']) await store.lpush(KEY.pending, han);
  const rec = (i) => ({ song: { title: '歌' + i, lines: clone(SONG_A.lines), translation: 't', rhyme: 'e', rhymePattern: 'AAAA', rhymingLines: [1, 2, 3, 4] },
    wordsUsed: ['茶'], reference: { id: 'x', title: 'y' }, at: i, startedAt: i - 1, n: i });
  const prev = rec(10);
  const recent = Array.from({ length: 9 }, (_, i) => clone(central.stageSong(rec(9 - i))));
  const next = Object.assign(rec(11), { wordsUsed: ['茶', '雲'] });
  const out = await central.saveCentral(store, next, { prev, state: { recent } });
  assert.equal(out.length, central.RECENT_MAX);
  assert.equal(central.RECENT_MAX, 9);
  const saved = JSON.parse(store.peek(KEY.recent));
  assert.deepEqual(saved, out);
  assert.deepEqual(saved.map((r) => r.song.title), ['歌10', '歌9', '歌8', '歌7', '歌6', '歌5', '歌4', '歌3', '歌2']);
  assert.deepEqual(Object.keys(saved[0]).sort(), ['at', 'reference', 'song', 'wordsUsed']);
  assert.deepEqual(Object.keys(saved[0].song).sort(), ['lines', 'rhyme', 'rhymePattern', 'rhymingLines', 'title', 'translation']);
  assert.deepEqual(Object.keys(saved[0].song.lines[0]).sort(), ['han', 'tailo'], '不要 split');
  assert.ok(JSON.stringify(saved[0]).length < 1000, '一首不到 1 KB');
  assert.deepEqual(store.peek(KEY.pending), ['霧'], '茶（兩筆）和雲寫進歌裡了');
  assert.deepEqual(JSON.parse(store.peek(KEY.central)), next);

  // 第一首（之前沒有歌）：recent 照舊
  const s2 = createMemoryStore();
  assert.deepEqual(await central.saveCentral(s2, next, { prev: null, state: { recent: [] } }), []);
});

test('generateCentral（tools/samples.js）：一首接一首，每首都帶最舊的待寫詞，寫好就拿掉', async () => {
  const store = createMemoryStore();
  await seed(store, WORDS, 1);
  const model = fakeModel([fakeResponse(centralWire(SONG_C, ['半暝', '數念', '平安'])), fakeResponse(centralWire(SONG_A, ['透早', '雲']))]);
  const first = await central.generateCentral(store, { model, now: () => 1000, env: MIN2 });
  assert.deepEqual(first.required, ['平安', '數念', '半暝']);
  const second = await central.generateCentral(store, { model, now: () => 2000, env: MIN2 });
  assert.deepEqual(second.required, ['雲', '透早']);
  assert.deepEqual(second.central.wordsUsed, ['透早', '雲']);
  assert.deepEqual((await central.readState(store)).pending, []);
  assert.equal(JSON.parse(store.peek(KEY.recent))[0].song.title, SONG_C.title);
});

test('素材：一定要用的待寫詞不在最新 16 個或最常見的 8 個裡，就補在最後（附台羅與華語）', () => {
  const all = Array.from({ length: 20 }, (_, i) => ({ han: '詞' + cjk(i), tailo: 'sû', mandarin: '詞' }));
  all.push({ han: '茶芳', tailo: 'tê-phang', mandarin: '茶香' }); // 最舊的
  const m = central.buildMaterial(all, [], ['茶芳', '詞' + cjk(0)]);
  assert.equal(m.length, 17);
  assert.deepEqual(m[16], { han: '茶芳', tailo: 'tê-phang', mandarin: '茶香', count: 1 });
  assert.deepEqual(central.buildMaterial(all, [], ['不在詞庫']).slice(-1), [{ han: '不在詞庫', tailo: '', mandarin: '', count: 1 }]);
  assert.equal(central.buildMaterial(all, [], ['去死']).length, 16, '不雅詞一樣不放');
});

/* ------------------------------------------------------------------ */
/* 投影端 stage.html（審查後補的）：合併狀態那一段單獨拿出來跑，其他看原始碼   */
/* ------------------------------------------------------------------ */

const fs = require('node:fs');
const { acceptable } = lib('score.js');
const STAGE = fs.readFileSync(path.join(ROOT, 'stage.html'), 'utf8');

/** stage.html「合併伺服器的狀態」那一段 → { view, apply, rotation, wait() }（每次一份新的 view） */
function stageMerge() {
  const a = STAGE.indexOf('// ---------- 合併伺服器的狀態');
  const b = STAGE.indexOf('// ---------- 合併到這裡');
  assert.ok(a >= 0 && b > a, 'stage.html 要有「合併伺服器的狀態」那一段');
  const rotateMax = Number((STAGE.match(/const ROTATE_MAX = (\d+)/) || [])[1]);
  return new Function(`'use strict';
    const ROTATE_MAX = ${rotateMax};
    let waitUntil = 1;
    const view = { central: null, recent: [], showIdx: 0, words: [], pending: [], total: 0, rev: 0, generating: false, note: '' };
    ${STAGE.slice(a, b)}
    return { view, apply, rotation, wait: () => waitUntil };`)();
}

const stageSongAt = (at, first) => ({ song: { title: 't' + at, lines: [{ han: first, tailo: 'x' }] }, wordsUsed: [], reference: null, at });
/** GET /api/central 的回應（只放 apply 看得到的欄位） */
function stageState(rev, song, words, extra) {
  return Object.assign({
    song: song ? song.song : null, wordsUsed: [], reference: null, at: song ? song.at : null,
    recent: [], words, total: words.length, rev, pending: [], generating: false, due: false,
  }, extra || {});
}

test('投影端：工作人員拿掉最新的詞 → 畫面上跟著消失；CDN 的舊快取（rev 比較舊）整份不用', () => {
  const s = stageMerge();
  const song = stageSongAt(1000, '甲');
  s.apply(stageState(2, song, [{ han: '壞詞', at: 3000 }, { han: '茶', at: 2000 }]));
  assert.deepEqual(s.view.words.map((w) => w.han), ['壞詞', '茶']);
  s.apply(stageState(3, song, [{ han: '茶', at: 2000 }]));
  assert.deepEqual(s.view.words.map((w) => w.han), ['茶'], '最新的詞被拿掉，也照伺服器的換掉');
  const stale = s.apply(stageState(2, song, [{ han: '壞詞', at: 3000 }, { han: '茶', at: 2000 }], { pending: ['壞詞'] }));
  assert.deepEqual(stale, { arrived: false, current: false });
  assert.deepEqual(s.view.words.map((w) => w.han), ['茶'], '舊快取不會把它帶回來');
  assert.deepEqual(s.view.pending, []);
  // 同一個 rev：詞照伺服器（之後才加進不雅詞名單的詞被濾掉，rev 不會變）
  s.apply(stageState(3, song, []));
  assert.deepEqual(s.view.words, []);
});

test('投影端：目前的歌被刪掉（remove-word --drop-song）→ 不再放它，改輪流之前的歌、印章不寫「新歌」；舊快取不會把它帶回來', () => {
  const s = stageMerge();
  const cur = stageSongAt(2000, '甲');
  const older = stageSongAt(1000, '乙');
  s.apply(stageState(5, cur, [{ han: '雲', at: 1500 }], { recent: [older] }));
  assert.equal(s.view.central.song.lines[0].han, '甲');
  const got = s.apply(stageState(6, null, [], { recent: [older] }));
  assert.equal(got.current, true);
  assert.equal(s.view.central, null);
  assert.deepEqual(s.rotation().map((c) => c.song.lines[0].han), ['乙']);
  s.apply(stageState(5, cur, [{ han: '雲', at: 1500 }], { recent: [older] }));
  assert.equal(s.view.central, null, 'rev 5 的舊快取（還有那首歌）不用');
  assert.match(STAGE, /const isCentral = Boolean\(c\) && view\.showIdx === 0 && Boolean\(view\.central\) && songKey\(c\) === songKey\(view\.central\);\s*const latest = !carry && isCentral;/,
    '目前的歌被刪掉時，這一壺最新的一泡不寫「剛泡好」');

  // 同一個 rev 下歌只往前走：新歌照放；回應裡沒有歌（舊快取）不會把手上的歌清掉
  const next = stageSongAt(3000, '丙');
  assert.equal(s.apply(stageState(6, next, [])).arrived, true);
  assert.equal(s.wait(), 0, '新歌到了就不用再等別台');
  const blank = s.apply(stageState(6, null, []));
  assert.equal(blank.current, false);
  assert.equal(s.view.central.song.lines[0].han, '丙');
  assert.equal(s.apply(stageState(6, cur, [])).arrived, false, '比手上舊的歌不放');

  // 舊版伺服器（沒有 rev）：照以前看時間
  const old = stageMerge();
  old.apply({ song: cur.song, at: 2000, words: [{ han: '壞詞', at: 3000 }], total: 1, recent: [], pending: [] });
  old.apply({ song: cur.song, at: 2000, words: [{ han: '茶', at: 2000 }], total: 1, recent: [], pending: [] });
  assert.deepEqual(old.view.words.map((w) => w.han), ['壞詞'], '沒有 rev 時分不出快取，照以前只往前走');
});

// 測試裡的時間從上一壺開始算（T0 = 上一壺、T0 + 20 分 = 這一壺）：茶壺只留這一壺和前兩壺，太舊的時間會被清掉
const T0 = Math.floor(Date.now() / 1200000) * 1200000 - 1200000;

/** stage.html 合併狀態＋「一壺一壺的茶」兩段（20 分鐘一壺，從 0 開始算；示範模式不碰 localStorage） */
function stagePots(everyMin) {
  const a = STAGE.indexOf('// ---------- 合併伺服器的狀態');
  const b = STAGE.indexOf('// ---------- 合併到這裡');
  const c = STAGE.indexOf('// ---------- 一壺一壺的茶');
  const d = STAGE.indexOf('// ---------- 輪詢');
  assert.ok(a >= 0 && b > a && c > b && d > c, 'stage.html 要有「一壺一壺的茶」那一段');
  const rotateMax = Number((STAGE.match(/const ROTATE_MAX = (\d+)/) || [])[1]);
  return new Function(`'use strict';
    const ROTATE_MAX = ${rotateMax}, DEMO = '1', ANCHOR = 0;
    const EVERY_MS = ${everyMin} * 60000;
    let waitUntil = 1;
    const view = { central: null, recent: [], showIdx: 0, words: [], pending: [], total: 0, rev: 0, generating: false, note: '' };
    ${STAGE.slice(a, b)}
    ${STAGE.slice(c, d)}
    return { view, take, potSongs, leafCount, cycle, cardSongs, strengthOf, brewColor, potStartOf };`)();
}

test('投影端茶壺：歌照時間收進各自的那一壺；伺服器只留 10 首也記得這壺更早的泡；被刪掉的歌跟著拿掉', () => {
  const MIN = 60000;
  const s = stagePots(20);
  const at = (m) => T0 + m * MIN;
  // 上一壺（0–20 分）兩首，這一壺（20–40 分）三首
  const songs = [at(5), at(15), at(21), at(25), at(30)].map((t, i) => stageSongAt(t, '句' + i));
  const state = (rev, list) => stageState(rev, list[list.length - 1], [], { recent: list.slice(0, -1).reverse() });
  s.take(state(1, songs));
  assert.deepEqual(s.potSongs(T0).map((c) => c.at), [at(5), at(15)]);
  assert.deepEqual(s.potSongs(at(20)).map((c) => c.at), [at(21), at(25), at(30)], '舊 → 新');
  // 伺服器之後只剩最新的兩首：更早的那幾泡照樣留著
  s.take(state(2, songs.slice(3)));
  assert.equal(s.potSongs(at(20)).length, 3);
  assert.equal(s.potSongs(T0).length, 2);
  // 最新那首被工作人員刪掉（remove-word --drop-song）：還在伺服器範圍裡卻不見了 → 拿掉
  s.take(stageState(3, songs[3], [], { recent: [] }));
  assert.deepEqual(s.potSongs(at(20)).map((c) => c.at), [at(21), at(25)]);
  // CDN 的舊快取（rev 比較舊）不會把它帶回來
  s.take(state(2, songs.slice(3)));
  assert.deepEqual(s.potSongs(at(20)).map((c) => c.at), [at(21), at(25)]);
});

test('投影端茶壺：後台撤下的歌（dropped）不管在哪一壺都拿掉，伺服器只留 10 首也一樣；伺服器一首都沒有時不清掉這台的紀錄', () => {
  const MIN = 60000;
  const s = stagePots(20);
  const at = (m) => T0 + m * MIN;
  const songs = [at(5), at(15), at(21), at(25), at(30)].map((t, i) => stageSongAt(t, '句' + i));
  const state = (rev, list, extra) => stageState(rev, list[list.length - 1], [], Object.assign({ recent: list.slice(0, -1).reverse() }, extra));
  s.take(state(1, songs));
  // 伺服器只剩最新兩首；後台撤下了上一壺的第一首（伺服器的範圍以外）
  s.take(state(2, songs.slice(3), { dropped: [at(5)] }));
  assert.deepEqual(s.potSongs(T0).map((c) => c.at), [at(15)]);
  assert.equal(s.potSongs(at(20)).length, 3);
  // 目前這首也撤下、伺服器一首都沒有：這台壺裡的其他歌留著
  s.take(stageState(4, null, [], { recent: [], dropped: [at(30), at(5)] }));
  assert.deepEqual(s.potSongs(at(20)).map((c) => c.at), [at(21), at(25)]);
  assert.deepEqual(s.potSongs(T0).map((c) => c.at), [at(15)]);
});

test('投影端茶壺：葉子數＝第一次看到這壺時記下基準，之後用累計上傳數相減；葉子越多茶越濃', () => {
  const MIN = 60000;
  const s = stagePots(20);
  const start = T0 + 20 * MIN;
  const w = (han, m) => ({ han, at: T0 + m * MIN });
  assert.equal(s.leafCount(start), 0, '還沒拿到伺服器的狀態：只算看得到的');
  // 累計 100 個，最新 24 個裡有 3 個是這一壺（20 分以後）送的
  const words = [w('茶', 25), w('霧', 22), w('山', 21), w('雲', 19), w('風', 10)];
  s.take(stageState(1, null, words, { total: 100 }));
  assert.equal(s.leafCount(start), 3);
  // 又來 30 個：最新 24 個全是這壺的，葉子數照累計數算
  const more = Array.from({ length: 24 }, (_, i) => w('葉' + i, 26 + i * 0.1)).reverse();
  s.take(stageState(2, null, more, { total: 130 }));
  assert.equal(s.leafCount(start), 33);
  // 工作人員拿掉詞，累計數變少：重新記基準，不會變成負的
  s.take(stageState(3, null, [w('茶', 25)], { total: 5 }));
  assert.equal(s.leafCount(start), 1);
  assert.equal(s.leafCount(T0 + 40 * MIN), 0, '下一壺從 0 開始');
  // 茶色：越多越濃
  assert.ok(s.strengthOf(0) === 0 && s.strengthOf(5) < s.strengthOf(20) && s.strengthOf(60) < 1);
  assert.notEqual(s.brewColor(0), s.brewColor(1));
  // 不分壺（?every=0）：全部同一壺
  const one = stagePots(0);
  assert.equal(one.potStartOf(123456789), 0);
  assert.deepEqual(Object.keys(one.cycle()).sort(), ['now', 'start'], '沒有倒數（next）、沒有定稿（live、finale）');
});

test('投影端茶壺（2026-12-04）：拿掉「下一場對褒」倒數和「對褒時間」定稿；換壺照樣看 ?every、?start', () => {
  for (const p of ['every', 'start']) assert.match(STAGE, new RegExp(`\\?${p}=`), `註解寫了 ?${p}`);
  assert.ok(!/numParam\('(show|finale)'/.test(STAGE), '?show、?finale 不看了');
  assert.ok(!/SHOW_MS|FINALE_MAX|renderFinale|renderCycle/.test(STAGE));
  assert.match(STAGE, /const on = view\.generating;/, '寫歌動畫照 view.generating，沒有定稿的例外');
  assert.ok(!/id="words"/.test(STAGE), '右欄換成茶壺，不再有詞的清單');
});

test('投影端茶壺（2026-12-04）：新的一壺還沒有歌時，歌紙輪流上一壺的歌（carry）；第一泡來了就換回這一壺；上一壺也沒有就是空的', () => {
  const MIN = 60000;
  const s = stagePots(20);
  const at = (m) => T0 + m * MIN;
  const now = { start: at(20) };   // 這一壺（20–40 分）
  // 上一壺（0–20 分）兩首，這一壺還沒有
  const old = [at(5), at(15)].map((t, i) => stageSongAt(t, '舊' + i));
  s.take(stageState(1, old[1], [], { recent: [old[0]] }));
  let card = s.cardSongs(now);
  assert.equal(card.carry, true);
  assert.deepEqual(card.list.map((c) => c.at), [at(5), at(15)], '上一壺的，舊 → 新（showIdx 0 是最新的那首）');
  assert.deepEqual(s.potSongs(now.start), [], '這一壺照樣是空的：第幾泡從 1 開始');
  // 這一壺的第一泡來了：只輪流這一壺的
  const first = stageSongAt(at(22), '新');
  s.take(stageState(2, first, [], { recent: [old[1], old[0]] }));
  card = s.cardSongs(now);
  assert.equal(card.carry, false);
  assert.deepEqual(card.list.map((c) => c.at), [at(22)]);
  // 上一壺也沒有歌（一天的第一壺、新的機器）：空的
  assert.deepEqual(s.cardSongs({ start: at(60) }), { list: [], carry: false });
  // 不分壺（?every=0）：不會 carry
  const one = stagePots(0);
  one.take(stageState(1, old[1], [], { recent: [old[0]] }));
  assert.equal(one.cardSongs({ start: 0 }).carry, false);
  assert.equal(one.cardSongs({ start: 0 }).list.length, 2);
});

test('投影端茶壺（2026-12-04）：換壺時葉子數、茶色、第幾泡照樣從頭算（歌紙上放上一壺的歌也一樣）', () => {
  const MIN = 60000;
  const s = stagePots(20);
  const at = (m) => T0 + m * MIN;
  const w = (han, m) => ({ han, at: at(m) });
  // 上一壺送了 6 個詞、泡了一首；這一壺還沒有詞
  const words = ['茶', '霧', '山', '雲', '風', '月'].map((h, i) => w(h, 2 + i * 2)).reverse();
  s.take(stageState(1, stageSongAt(at(15), '舊'), words, { total: 6 }));
  assert.equal(s.leafCount(at(0)), 6);
  assert.equal(s.leafCount(at(20)), 0, '新的一壺沒有葉子');
  assert.equal(s.brewColor(s.strengthOf(s.leafCount(at(20)))), s.brewColor(0), '茶色回到最淡');
  assert.equal(s.potSongs(at(20)).length, 0, '新的一壺還沒泡出歌');
  assert.equal(s.cardSongs({ start: at(20) }).carry, true, '歌紙上放上一壺的');
  // 這一壺來了一個詞：從 1 片算
  s.take(stageState(2, stageSongAt(at(15), '舊'), [w('露', 21), ...words], { total: 7 }));
  assert.equal(s.leafCount(at(20)), 1);
});

/** 同 stagePots，另外拿得到 dropped、resetSeen、leafEpoch（後台「清空重新開始」）。storage：假的 localStorage（給了就不是示範模式） */
function stageReset(everyMin, storage) {
  const a = STAGE.indexOf('// ---------- 合併伺服器的狀態');
  const b = STAGE.indexOf('// ---------- 合併到這裡');
  const c = STAGE.indexOf('// ---------- 一壺一壺的茶');
  const d = STAGE.indexOf('// ---------- 輪詢');
  const rotateMax = Number((STAGE.match(/const ROTATE_MAX = (\d+)/) || [])[1]);
  return new Function('localStorage', `'use strict';
    const ROTATE_MAX = ${rotateMax}, DEMO = ${storage ? "''" : "'1'"}, ANCHOR = 0;
    const EVERY_MS = ${everyMin} * 60000;
    let waitUntil = 1;
    const view = { central: null, recent: [], showIdx: 0, words: [], pending: [], total: 0, rev: 0, generating: false, note: '' };
    ${STAGE.slice(a, b)}
    ${STAGE.slice(c, d)}
    return { view, take, potSongs, leafCount, cardSongs, dropped: () => dropped, resetSeen: () => resetSeen, leafEpoch: () => leafEpoch };`)(storage || null);
}

/** 假的 localStorage（只有 getItem、setItem） */
function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, map: m };
}

// 2026-12-05 使用者：「然後看能不能有幫我清掉歷史紀錄的鈕 不然這些都舊的」
test('投影端：後台清空重新開始（reset）→ 壺裡清空以前的歌、撤下的紀錄、葉子數的基準都忘掉，歌紙變成空的；同一次不再處理；之後寫的歌照常收', () => {
  const MIN = 60000;
  const s = stageReset(20);
  const at = (m) => T0 + m * MIN;
  const w = (han, m) => ({ han, at: at(m) });
  // 上一壺兩首、這一壺兩首；撤下過一首；這一壺 5 片葉子（累計 50）
  const songs = [at(5), at(15), at(21), at(25)].map((t, i) => stageSongAt(t, '句' + i));
  const words = ['茶', '霧', '山', '雲', '風'].map((h, i) => w(h, 21 + i));
  s.take(stageState(10, songs[3], words, { recent: [songs[2], songs[1], songs[0]], total: 50, dropped: [at(1)] }));
  assert.equal(s.potSongs(at(20)).length, 2);
  assert.equal(s.leafCount(at(20)), 5);
  assert.deepEqual([...s.dropped()], [at(1)]);
  assert.equal(s.cardSongs({ start: at(20) }).list.length, 2);

  // 清空（歌和詞）：伺服器的歌、詞、撤下的紀錄都沒了；詞庫版本加一
  const R = at(26);
  const reset = { at: R, songsAt: R, wordsAt: R };
  const got = s.take(stageState(11, null, [], { recent: [], total: 0, reset }));
  assert.equal(got.current, true);
  assert.deepEqual(got.reset, { songsAt: R, wordsAt: R });
  assert.equal(s.resetSeen(), R);
  assert.equal(s.view.central, null);
  assert.equal(s.potSongs(at(20)).length, 0, '這一壺的歌忘掉了');
  assert.equal(s.potSongs(T0).length, 0, '上一壺的也忘掉了（歌紙不會 carry 舊歌）');
  assert.deepEqual(s.cardSongs({ start: at(20) }), { list: [], carry: false }, '歌紙是空的「新的一壺茶」');
  assert.equal(s.dropped().size, 0, '撤下的紀錄清掉');
  assert.equal(s.leafCount(at(20)), 0, '茶壺沒有葉子');
  assert.equal(s.leafEpoch(), R, '左下的葉子整批淡掉');
  assert.deepEqual(s.view.words, []);

  // 清空以後：新詞、新歌照常；同一次 reset 不再處理（之後的歌不會被當成舊的拿掉）
  const fresh = stageSongAt(at(27), '新');
  const again = s.take(stageState(13, fresh, [w('露', 26.5)], { recent: [], total: 1, reset }));
  assert.equal(again.reset, undefined, '同一次不再處理');
  assert.deepEqual(s.potSongs(at(20)).map((c) => c.at), [at(27)]);
  assert.equal(s.leafCount(at(20)), 1, '葉子從 1 片算');
  // CDN 的舊快取（清空以前的 rev、還有舊歌）整份不用
  assert.deepEqual(s.take(stageState(10, songs[3], words, { recent: [songs[2]], total: 50 })), { arrived: false, current: false });
  assert.deepEqual(s.potSongs(at(20)).map((c) => c.at), [at(27)]);

  // 只清歌：葉子數的基準留著、葉子不淡掉；這次之前的歌拿掉，之後的留著
  const R2 = at(28);
  const s2 = s.take(stageState(14, null, [w('露', 26.5)], { recent: [], total: 1, reset: { at: R2, songsAt: R2, wordsAt: R } }));
  assert.deepEqual(s2.reset, { songsAt: R2 });
  assert.equal(s.potSongs(at(20)).length, 0);
  assert.equal(s.leafEpoch(), R, '詞沒清：左下的葉子照舊');
  assert.equal(s.leafCount(at(20)), 1);
  // 只清詞：歌留著
  const song3 = stageSongAt(at(29), '三');
  s.take(stageState(15, song3, [w('月', 28.5), w('露', 26.5)], { recent: [], total: 2, reset: { at: R2, songsAt: R2, wordsAt: R } }));
  const R3 = at(30);
  const s3 = s.take(stageState(16, song3, [], { recent: [], total: 0, reset: { at: R3, songsAt: R2, wordsAt: R3 } }));
  assert.deepEqual(s3.reset, { wordsAt: R3 });
  assert.deepEqual(s.potSongs(at(20)).map((c) => c.at), [at(29)], '只清詞：歌留著');
  assert.equal(s.leafEpoch(), R3);
  assert.equal(s.leafCount(at(20)), 0);
});

test('投影端：這台第一次看到的 reset（剛打開、或清空時關著）也照做——清空以前存在 localStorage 的歌拿掉、之後的留著；處理到哪一次記在 localStorage', () => {
  const MIN = 60000;
  const s = stageReset(20);
  const at = (m) => T0 + m * MIN;
  const before = stageSongAt(at(22), '舊');
  const after = stageSongAt(at(24), '新');
  s.take(stageState(3, before, [], { recent: [] }));
  // 這台沒看到清空的那一刻：下一次拿到的已經是清空後又寫了一首
  const got = s.take(stageState(9, after, [], { recent: [], reset: { at: at(23), songsAt: at(23), wordsAt: 0 } }));
  assert.deepEqual(got.reset, { songsAt: at(23) });
  assert.deepEqual(s.potSongs(at(20)).map((c) => c.at), [at(24)]);
  // 原始碼：resetSeen 存在 localStorage（xb:stage:reset；示範模式不存），開頁時讀回來；左下的葉子照 leafEpoch 換壺
  assert.match(STAGE, /const RESET_KEY = 'xb:stage:reset';/);
  assert.match(STAGE, /localStorage\.setItem\(RESET_KEY, String\(resetSeen\)\)/);
  assert.match(STAGE, /const n = Number\(localStorage\.getItem\(RESET_KEY\)\);\s*if \(isFinite\(n\) && n > 0\) resetSeen = n;/);
  assert.match(STAGE, /\{ pot: LEAF_SCOPE === 'pot' \? start : leafEpoch \}/);
  assert.match(STAGE, /const got = apply\(data\);\s*if \(got\.reset\) forget\(got\.reset\);\s*syncPots\(got\.current\);/);
  // 舊的回應（沒有 reset）照舊
  const old = stageReset(20);
  assert.equal(old.take(stageState(1, null, [], {})).reset, undefined);
});

test('投影端（2026-12-05 檢查）：重新整理以後（localStorage 裡記著處理過的那次 reset）同一次不再處理——清空以後寫的歌留在壺裡；更新的一次才再清', () => {
  const MIN = 60000;
  const at = (m) => T0 + m * MIN;
  const ls = fakeStorage();
  const s = stageReset(20, ls);
  const before = stageSongAt(at(21), '舊');
  s.take(stageState(3, before, [], { recent: [] }));
  const R = at(22);
  const reset = { at: R, songsAt: R, wordsAt: R };
  s.take(stageState(4, null, [], { recent: [], total: 0, reset }));
  assert.equal(ls.getItem('xb:stage:reset'), String(R), '處理到哪一次存起來了');
  const after = stageSongAt(at(23), '新');
  s.take(stageState(5, after, [], { recent: [], total: 0, reset }));
  assert.deepEqual(s.potSongs(at(20)).map((c) => c.at), [at(23)]);
  // 重新整理：從 localStorage 讀回壺和 resetSeen；伺服器照樣帶著同一次 reset
  const again = stageReset(20, ls);
  assert.equal(again.resetSeen(), R);
  assert.deepEqual(again.potSongs(at(20)).map((c) => c.at), [at(23)], '壺從 localStorage 讀回來');
  const got = again.take(stageState(5, after, [], { recent: [], total: 0, reset }));
  assert.equal(got.reset, undefined, '同一次不再處理');
  assert.deepEqual(again.potSongs(at(20)).map((c) => c.at), [at(23)], '清空以後寫的歌還在');
  // 更新的一次：再清
  const R2 = at(24);
  const got2 = again.take(stageState(6, null, [], { recent: [], total: 0, reset: { at: R2, songsAt: R2, wordsAt: R } }));
  assert.deepEqual(got2.reset, { songsAt: R2 });
  assert.deepEqual(again.potSongs(at(20)), []);
  assert.equal(ls.getItem('xb:stage:reset'), String(R2));
});

/** stage.html 的「茶壺的形狀」那一段（純計算，不碰畫面） */
function stageGeometry() {
  const a = STAGE.indexOf('// ---------- 茶壺的形狀（');
  const b = STAGE.indexOf('// ---------- 茶壺的形狀到這裡');
  assert.ok(a >= 0 && b > a, 'stage.html 要有「茶壺的形狀」那一段');
  return new Function(`'use strict'; ${STAGE.slice(a, b)}
    return { spanAt, spanOf, packLeaves, layoutLeaves, pourGeometry, tiltPoint, toSmall, leafWidth, BODY_POLY, TILT_POLY, LEAF_MAX, LEAF_FONTS,
      LEAF_HALF_H, LEAF_PAD, GLASS, TEA_LOW, TEA_HIGH, SMALL, TILT_DEG, DRAIN, TILT_SCALES };`)();
}

/** 點在多邊形裡（射線法） */
function inPoly(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

test('投影端茶壺：葉子排在壺身裡（連攪拌晃動的幅度都不碰壺壁）、不重疊；比以前多放很多片，最新的在最上面一列中間', () => {
  const g = stageGeometry();
  assert.equal(g.LEAF_MAX, central.STAGE_WORDS, '伺服器給幾個詞，壺裡就最多放幾片');
  const check = (counts, level) => {
    const { fs, spots } = g.layoutLeaves(counts, level);
    assert.ok(g.LEAF_FONTS.includes(fs));
    const boxes = spots.map((p, i) => {
      const w = g.leafWidth(counts[i], fs);
      return { l: p.x - w / 2, r: p.x + w / 2, t: p.y - fs * g.LEAF_HALF_H, b: p.y + fs * g.LEAF_HALF_H };
    });
    boxes.forEach((bx, i) => {
      assert.ok(bx.t > level, `第 ${i + 1} 片在茶面下`);
      // 攪拌時左右晃 0.4 字（CSS 的 swirl）：加上去也還在玻璃裡
      const swing = fs * 0.4;
      for (const y of [bx.t, bx.b]) {
        const s = g.spanAt(y);
        assert.ok(s && bx.l - swing >= s[0] + g.GLASS && bx.r + swing <= s[1] - g.GLASS, `第 ${i + 1} 片（${counts[i]} 個字）在壺身裡：y=${y.toFixed(1)}`);
      }
      for (let j = 0; j < i; j++) {
        const o = boxes[j];
        assert.ok(bx.r <= o.l || bx.l >= o.r || bx.b <= o.t || bx.t >= o.b, `第 ${i + 1} 片和第 ${j + 1} 片不重疊`);
      }
    });
    if (spots.length > 1) {
      assert.ok(spots.every((p) => p.y >= spots[0].y), '最新的在最上面一列');
      const row = spots.filter((p) => p.y === spots[0].y);
      const mid = (Math.min(...row.map((p) => p.x)) + Math.max(...row.map((p) => p.x))) / 2;
      const dist = (p) => Math.abs(p.x - mid);
      assert.ok(row.every((p) => dist(spots[0]) <= dist(p) + 1e-9), '最新的在那一列中間');
    }
    return spots.length;
  };
  for (const level of [g.TEA_LOW, g.TEA_HIGH]) {
    assert.equal(check(Array(40).fill(1), level), 40, '40 片一個字的葉子全部放得下');
    assert.ok(check(Array(40).fill(2), level) >= 30, '兩個字的也放得下 30 片以上（以前只有 11 片）');
    assert.equal(check([2, 1, 10, 3, 1, 2, 1, 1, 4, 2, 1, 2], level), 12, '十個字的長詞也排得進去');
    assert.equal(check([], level), 0);
  }
  assert.equal(g.layoutLeaves(Array(20).fill(2), g.TEA_LOW).fs, 14, '葉子少時字大一點，多了才換小一號');
  assert.equal(g.layoutLeaves(Array(8).fill(2), g.TEA_LOW).fs, 16);
});

test('投影端茶壺：倒茶傾斜時葉子跟著茶——字保持水平、待在降下來的茶面下、在傾斜的壺身裡；漂過去的途中也不被壺壁切到', () => {
  const g = stageGeometry();
  const cases = [Array(40).fill(1), Array(40).fill(2), Array(24).fill(2), Array(8).fill(3), [2, 1, 10, 3, 1, 2, 1, 1, 4, 2, 1, 2], [1]];
  for (const level of [g.TEA_LOW, g.TEA_HIGH]) {
    for (const counts of cases) {
      const { fs, spots, tilted } = g.layoutLeaves(counts, level);
      assert.ok(g.TILT_SCALES.includes(tilted.k));
      assert.equal(tilted.spots.length, spots.length, `${counts.length} 片（${counts[0]} 個字）傾斜時也全部排得下`);
      const tfs = fs * tilted.k;
      const boxes = tilted.spots.map((p, i) => {
        const w = g.leafWidth(counts[i], tfs), h = tfs * g.LEAF_HALF_H;
        return { l: p.x - w / 2, r: p.x + w / 2, t: p.y - h, b: p.y + h };
      });
      boxes.forEach((bx, i) => {
        assert.ok(bx.t > level + g.DRAIN, `傾斜時第 ${i + 1} 片在降下來的茶面下`);
        for (const y of [bx.t, bx.b]) {
          const s = g.spanOf(g.TILT_POLY, y);
          assert.ok(s && bx.l >= s[0] + g.GLASS && bx.r <= s[1] - g.GLASS, `傾斜時第 ${i + 1} 片在壺身裡：y=${y.toFixed(1)}`);
        }
        for (let j = 0; j < i; j++) {
          const o = boxes[j];
          assert.ok(bx.r <= o.l || bx.l >= o.r || bx.b <= o.t || bx.t >= o.b, `傾斜時第 ${i + 1} 片和第 ${j + 1} 片不重疊`);
        }
      });
      // 漂過去的途中：茶面那一層轉 e 的角度時，葉子也走了 e（CSS 兩邊同一個時間、同一條曲線），四個角都在那時候的壺身裡
      for (let step = 1; step < 20; step++) {
        const e = step / 20;
        const body = g.BODY_POLY.map((p) => g.tiltPoint(p, g.TILT_DEG * e));
        spots.forEach((p, i) => {
          const q = tilted.spots[i], k = 1 + (tilted.k - 1) * e;
          const x = p.x + (q.x - p.x) * e, y = p.y + (q.y - p.y) * e;
          const w = g.leafWidth(counts[i], fs) * k / 2, h = fs * g.LEAF_HALF_H * k;
          assert.ok(y - h > level, `途中第 ${i + 1} 片在茶面下`);
          for (const [cx, cy] of [[x - w, y - h], [x + w, y - h], [x - w, y + h], [x + w, y + h]]) {
            assert.ok(inPoly(body, cx, cy), `途中（${Math.round(e * 100)}%）第 ${i + 1} 片在壺身裡`);
          }
        });
      }
    }
  }
  // 傾斜時的壺身就是壺身繞著同一點轉過去
  assert.deepEqual(g.TILT_POLY[0], g.tiltPoint(g.BODY_POLY[0], g.TILT_DEG));
  // HTML、CSS：葉子在茶面那一層裡（和茶一起反著轉）；漂過去和轉壺同樣 0.8 秒、同一條曲線；茶面降的高度用同一個數字
  assert.match(STAGE, /<g class="tea-level">[\s\S]*?<g id="pot-leaves"><\/g><\/g>/, '葉子在 .tea-level 裡');
  assert.match(STAGE, /\.pot-tilt, \.tea-level \{ transform: rotate\(0deg\); transition: transform 0\.8s cubic-bezier\(0\.45, 0, 0\.3, 1\); \}/);
  assert.match(STAGE, /\.pot\.small \.pleaf \{ transition: transform 0\.8s cubic-bezier\(0\.45, 0, 0\.3, 1\)/);
  assert.match(STAGE, /\.pot\.tilted \.pleaf \{ transform: translate\(var\(--tx\), var\(--ty\)\) scale\(var\(--tk\)\); \}/);
  assert.match(STAGE, /\.pot\.streaming \.tea-drain \{ transform: translateY\(var\(--drain\)\); \}/);
  assert.match(STAGE, /pot\.style\.setProperty\('--drain', DRAIN \+ 'px'\);/);
});

test('投影端茶壺：倒茶時壺縮到左邊，茶從傾斜的壺嘴流進右邊的茶杯；茶杯在畫面裡、不和壺重疊', () => {
  const g = stageGeometry();
  const p = g.pourGeometry();
  assert.match(p.stream, new RegExp(`^M${p.tip[0].toFixed(1)} ${p.tip[1].toFixed(1)}Q`), '茶流從壺嘴尖端開始');
  const land = p.stream.split(' ').slice(-2).map(Number);
  assert.ok(p.cup.top > p.tip[1] && land[0] > p.cup.left + 8 && land[0] < p.cup.right - 8 && land[1] > p.cup.top, '茶杯在壺嘴下方，茶流落進杯子裡');
  assert.ok(p.cup.right <= 400 && p.cup.bottom <= 280, '茶杯在畫面裡');
  // 縮小、傾斜後的壺身全部在茶杯左邊（或比杯口高）
  for (const q of g.BODY_POLY) {
    const [x, y] = g.toSmall(g.tiltPoint(q, g.TILT_DEG));
    assert.ok(x < p.cup.left || y < p.cup.top, `壺身 (${q.map(Math.round)}) 不碰到茶杯`);
  }
  // CSS 用同一組數字：縮小、傾斜的角度由 setupPot 設成變數；茶面反著轉，倒茶時一直是水平的
  assert.match(STAGE, /\.pot\.tilted \.pot-tilt \{ transform: rotate\(var\(--tilt\)\); \}/);
  assert.match(STAGE, /\.pot\.tilted \.tea-level \{ transform: rotate\(calc\(var\(--tilt\) \* -1\)\); \}/);
  assert.match(STAGE, /node\.style\.transformOrigin = `\$\{PIVOT\[0\]\}px \$\{PIVOT\[1\]\}px`/, '壺和茶面繞同一點轉');
  // 舊的 QR code（全螢幕版面頁尾那張 .qr-card、從 CDN 載的 qrcode-generator）、頁首的「每一片…」拿掉了；茶杯平常收起來。
  // 2026-12-05 起只放右半邊時葉子那一塊右下角有新的 QR code（.qrcard、js/stage-qr.js，test/stage-qr-card.test.js），不是這一張
  assert.ok(!/qrcode-generator|window.qrcode|qr-card|class="lede"/.test(STAGE));
  assert.match(STAGE, /\.cup-wrap \{ opacity: 0;/);
});

test('投影端：「這次沒寫成」的提醒在新歌來了、或已經沒有要再試的時候收起來', () => {
  const s = stageMerge();
  s.apply(stageState(1, stageSongAt(1000, '甲'), [{ han: '茶', at: 1 }], { pending: ['茶'] }));
  s.view.note = '精靈這次沒寫成，等一下會再試';
  s.apply(stageState(1, stageSongAt(1000, '甲'), [{ han: '茶', at: 1 }], { pending: ['茶'] }));
  assert.notEqual(s.view.note, '', '還有待寫的詞：等一下會再試');
  s.apply(stageState(1, stageSongAt(2000, '乙'), [{ han: '茶', at: 1 }], { pending: [] }));
  assert.equal(s.view.note, '', '新歌來了（不管是哪一台請的）');
  s.view.note = '精靈這次沒寫成，等一下會再試';
  s.apply(stageState(2, stageSongAt(2000, '乙'), [{ han: '茶', at: 1 }], { pending: [] }));
  assert.equal(s.view.note, '', '待寫的詞沒了（例如被拿掉）：沒有要再試的');
  const first = stageMerge();
  first.view.note = '精靈這次沒寫成，等一下會再試';
  first.apply(stageState(1, null, [{ han: '茶', at: 1 }], { pending: [] }));
  assert.notEqual(first.view.note, '', '還沒有第一首、詞庫裡有詞：伺服器冷卻完會再寫');
});

test('投影端：計時從每一次開始時算（有請寫歌就從請的那一刻），不是寫完才算；閒置時也每 30 秒問一次', () => {
  assert.match(STAGE, /const began = Date\.now\(\);/);
  // 觀眾的詞到了（nextAt）多問的那一次（peeking）不算：照原本 30 秒的節奏
  assert.match(STAGE, /const anchor = peeking \? Math\.max\(lastFetchAt, lastPostAt\) : Math\.max\(began, lastPostAt\);\s*schedule\(waitUntil \? WAIT_POLL_MS : Math\.max\(1000, anchor \+ TICK_MS - Date\.now\(\)\)\);/);
  assert.match(STAGE, /lastPostAt = Date\.now\(\);\s*postBlockedUntil = lastPostAt \+ TICK_MS;/, '下一次剛好過了兩次請寫歌的最短間隔');
  assert.ok(!/IDLE_FETCH_MS|每 60 秒/.test(STAGE), '沒有閒置時放慢');
});

test('投影端：一首只掛一個「來自觀眾」、一個「新採的詞」（10 個以上的觀眾詞每個都掛會蓋住歌詞）', () => {
  assert.match(STAGE, /let tagged = false, freshTagged = false;/);
  assert.match(STAGE, /\} else if \(m\.first && !tagged\) \{\s*tagged = true;\s*group\.append\(el\('em', 'aud-tag', '來自觀眾'\)\);/);
  assert.match(STAGE, /if \(!freshTagged\) \{\s*freshTagged = true;\s*group\.append\(el\('em', 'aud-tag fresh-tag', '新採的詞'\)\);/);
});

test('投影端：前二後二的第 3、4 句畫綠圈；示範的歌都接受得了，韻式和程式算的一樣', () => {
  assert.match(STAGE, /\.cell\.rhyme\.rhyme-b::after \{[^}]*border:[^}]*var\(--tea\)/);
  assert.match(STAGE, /pairB && li >= 2\) cell\.classList\.add\('rhyme-b'\)/);
  const a = STAGE.indexOf('const SONGS = [');
  const b = STAGE.indexOf('\n    ];', a);
  assert.ok(a >= 0 && b > a);
  const songs = new Function(`const L = (han, tailo) => ({ han, tailo }); ${STAGE.slice(a, b + 7)} return SONGS;`)();
  assert.equal(songs.length, 3);
  assert.ok(songs.some((s) => s.song.rhymePattern === 'AABB'), '至少一首前二後二');
  for (const s of songs) {
    const out = { song: { title: s.song.title, lines: s.song.lines.map((l) => L(l.han, l.tailo)), translation: s.song.translation }, used: s.wordsUsed };
    // 一首至少 10 個觀眾詞（預設）：示範的歌也照這個寫
    assert.ok(s.wordsUsed.length >= 10, s.song.title);
    const report = checkCentral(out, { data, offered: s.wordsUsed, history: [], env: {}, requireSplit: true });
    assert.ok(acceptable(report), `〈${s.song.title}〉：${report.errors.join('；')}`);
    assert.equal(s.song.rhymePattern, report.rhymePattern, s.song.title);
    assert.deepEqual(s.song.rhymingLines, report.rhymingLines, s.song.title);
  }
});

/* ------------------------------------------------------------------ */
/* 一首至少 10 個觀眾詞（2026-11-25）                                     */
/* ------------------------------------------------------------------ */

// 24 個詞的詞庫（一個字、兩個字都有，同投影端的示範詞）
const POOL24 = ['茶', '霧', '月娘', '山', '雲', '茶花', '暗暝', '茶湯', '透早', '溪水', '歌', '心肝',
  '歡喜', '阿母', '好天', '厝', '相思', '日頭', '風', '朋友', '啉茶', '鳥仔', '平安', '露水'];

test('一首至少 10 個觀眾詞：centralTarget 照詞數與字數算；SPIRIT_CENTRAL_MIN_WORDS 可以調', () => {
  const { centralTarget, centralMinOf, CENTRAL_MIN_USED, CENTRAL_MAX_USED, CENTRAL_CHAR_BUDGET } = lib('check.js');
  assert.equal(CENTRAL_MIN_USED, 10);
  assert.equal(CENTRAL_MAX_USED, 14);
  assert.equal(claude.USED_KEYS.length, CENTRAL_MAX_USED, 'schema 的 u1–u14 和上限一樣');
  assert.equal(centralTarget(POOL24, []), 10, '詞夠多：至少 10 個');
  assert.equal(centralTarget(POOL24, ['月娘', '茶花', '心肝']), 10, '一定要用的詞算在 10 個裡');
  assert.equal(centralTarget(['茶', '霧', '雲'], []), 3, '詞不到 10 個：全部用');
  assert.equal(centralTarget([], []), 0);
  // 都是兩個字的詞：10 個剛好 20 字；三個字的詞塞不下 10 個
  const two = Array.from({ length: 12 }, (_, i) => '茶' + cjk(i));
  assert.equal(centralTarget(two, []), 10);
  const three = Array.from({ length: 12 }, (_, i) => '茶山' + cjk(i));
  assert.equal(centralTarget(three, []), Math.floor(CENTRAL_CHAR_BUDGET / 3), '觀眾詞最多占 20 個字');
  // 很長的一定要用的詞：一定算進去，不會因為字數變成 0
  assert.equal(centralTarget(['茶山的歌聲真好聽'], ['茶山的歌聲真好聽']), 1);
  // 工作人員可以調低（或調高到 14）；不認得的值照預設
  assert.equal(centralMinOf({}), 10);
  assert.equal(centralMinOf({ SPIRIT_CENTRAL_MIN_WORDS: '6' }), 6);
  assert.equal(centralMinOf({ SPIRIT_CENTRAL_MIN_WORDS: ' 14 ' }), 14);
  for (const bad of ['0', '15', '-3', '3.5', 'abc', '']) assert.equal(centralMinOf({ SPIRIT_CENTRAL_MIN_WORDS: bad }), 10, bad);
  assert.equal(centralTarget(POOL24, [], centralMinOf({ SPIRIT_CENTRAL_MIN_WORDS: '6' })), 6);
});

test('一首至少 10 個觀眾詞：checkCentral 預設擋下只用 3 個詞的歌；composeCentral 要精靈挑 10–14 個，交出 10 個以上才收', async () => {
  const offered = POOL24;
  const few = checkCentral(centralOut(SONG_A, ['透早', '雲']), { data, offered, history: [], env: {} });
  assert.ok(few.errors.some((e) => e.includes('used 要填 10–14 個織進歌裡的觀眾詞，這次是 2 個')), few.errors.join('\n'));
  assert.ok(few.score.blocked.includes('觀眾的詞沒用好'));

  // 十個詞都在歌裡，四句都押 ue 韻（前二後二會多請精靈改一次）
  const TEN = {
    title: '雲對山頂飛',
    lines: [
      L('雲對山頂慢慢飛', 'hûn tuì suann tíng bān bān pue'),
      L('茶園開滿白茶花', 'tê hn̂g khui buán pe̍h tê hue'),
      L('阿君問我心內話', 'a kun mn̄g guá sim lāi uē'),
      L('茶湯一碗來相陪', 'tê thng tsi̍t uánn lâi siong puê'),
    ],
    translation: '雲從山頂慢慢飄過；茶園開滿白色的茶花；心上人問我心裡的話；一碗茶湯來陪伴。',
  };
  const tenWords = ['雲', '山', '茶', '茶花', '茶湯', '心', '飛', '滿', '一碗', '慢慢'];
  const material = [...POOL24, '心', '飛', '滿', '一碗', '慢慢'].map((han) => ({ han, tailo: '', mandarin: '', count: 1 }));
  const model = fakeModel([fakeResponse(centralWire(SONG_A, ['透早', '雲'])), fakeResponse(centralWire(TEN, tenWords))]);
  const out = await composeCentral({ material, reference: central.referenceFor(0), history: [], required: ['雲'] }, { model, data, env: {} });
  assert.equal(out.checks.attempts, 2, '只用 2 個詞的那一版送回修正');
  assert.deepEqual(out.wordsUsed, tenWords);
  const first = model.calls[0].messages[0].content;
  assert.ok(first.trim().endsWith('請挑 10–14 個觀眾送來的詞，織進一首新的相褒歌，填進 used。「雲」是觀眾剛送來的，一定要用。'), first);
  assert.ok(model.calls[1].messages[2].content.includes('used 要填 10–14 個'), '修正訊息說要幾個');
  assert.ok(centralSystemPrompt(data).includes('通常至少 10 個、最多 14 個'));
  assert.ok(centralSystemPrompt(data).includes('used 的 u1–u14'));
});

test('時間上限：手機（/api/duet）、投影端、實驗室 110 秒，手機與投影端等 130 秒（2026-11-25 使用者的原則；20 秒的舊精靈首頁 2026-12-04 拿掉了）', () => {
  const fs = require('node:fs');
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const f of ['api/duet.js', 'api/central.js', 'api/lab.js']) assert.match(read(f), /\nconst TIME_BUDGET_MS = 110000;/, f);
  assert.match(read('meet.html'), /\nconst CLIENT_TIMEOUT_MS = 130000;/);
  assert.match(STAGE, /const POST_TIMEOUT_MS = 130000;/);
  // 剩不到 20 秒就不修：中央、手機（版本 E）照樣修
  for (const f of ['lib/spirit/compose.js', 'lib/spirit/duet.js']) assert.match(read(f), /\nconst REPAIR_MIN_MS = 20000;/, f);
});

/* ---------- 2026-12 試玩：存起來的歌也再濾一次；茶葉畫不出來的字 ---------- */

test('存起來的中央歌（目前這首、輪流的之前幾首）翻譯或歌詞有不雅詞 → GET 看不到，due 變成 true（再寫一首）', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t - 100000);
  const bad = { song: Object.assign(clone(SONG_A), { translation: '一早上山採茶；兩個人做愛；心裡想說；送到你家。' }), wordsUsed: ['透早'], reference: null, at: c.t - 1000, startedAt: c.t - 2000, n: 3 };
  const badOld = central.stageSong({ song: Object.assign(clone(SONG_B), { title: '男優的歌' }), wordsUsed: [], at: c.t - 90000 });
  const good = central.stageSong({ song: clone(SONG_B), wordsUsed: [], at: c.t - 80000 });
  await store.set(KEY.central, JSON.stringify(bad));
  await store.set(KEY.recent, JSON.stringify([good, badOld]));
  const s = central.publicState(await central.readState(store, c.t), c.t);
  assert.equal(s.song, null);
  assert.deepEqual(s.recent.map((r) => r.at), [good.at]);
  assert.equal(s.due, true);
});

test('POST /api/word 的茶葉：投影幕的字型畫不出來的字 → 422，offer 留著可以改字再送', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const offerId = await central.saveOffer(store, [], c.t);
  await withServer({ '/api/word': wordApi.createHandler({ env: {}, store, now: c.now }) }, async (base) => {
    const r = await postJson(base + '/api/word', { offerId, text: '𪜶' });
    assert.equal(r.status, 422);
    assert.deepEqual(await r.json(), { error: '這個字投影幕顯示不出來，請換一個字' });
    const ok = await postJson(base + '/api/word', { offerId, text: '茶' });
    assert.equal(ok.status, 200, 'offer 還在');
    const bad = await postJson(base + '/api/word', { offerId: await central.saveOffer(store, [], c.t), text: '尻' });
    assert.equal(bad.status, 422, '單獨的「尻」擋');
  });
  assert.equal(central.leafProblem('尻川'), null, '尻川是正常的台語');
  assert.equal(central.leafProblem('依靠'), null);
  assert.equal(central.leafProblem('自慰'), 'blocked');
});

/* ---------- 2026-12 修正（審查之後） ---------- */

test('SPIRIT_WORD_HOLD_S：0–120 的整數秒才用（以前少一個反斜線，永遠是 15 秒）', async () => {
  const c = clock();
  for (const [v, want] of [['30', 30], ['0', 0], ['121', 15], ['abc', 15], [undefined, 15]]) {
    const store = createMemoryStore({ now: c.now });
    const offerId = await central.saveOffer(store, [], c.t);
    const env = v === undefined ? {} : { SPIRIT_WORD_HOLD_S: v };
    await withServer({ '/api/word': wordApi.createHandler({ env, store, now: c.now }) }, async (base) => {
      const r = await postJson(base + '/api/word', { offerId, text: '茶' });
      assert.equal(r.status, 200);
      const body = await r.json();
      assert.equal(body.holdS, want, `SPIRIT_WORD_HOLD_S=${v}`);
      assert.equal(body.word.showAt === undefined ? 0 : body.word.showAt - body.word.at, want * 1000);
    });
  }
});

test('工作人員拿掉、取消的詞：2 小時內觀眾再送一樣的詞 → 422（offer 留著）；取消也記進 xb:words:removed', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await central.addWord(store, { han: '霧', tailo: 'bū', mandarin: '霧' }, c.t - 60000);
  await central.removeWord(store, '霧', { now: c.t });
  await withServer({ '/api/word': wordApi.createHandler({ env: {}, store, now: c.now }) }, async (base) => {
    const offerId = await central.saveOffer(store, [{ han: '霧', tailo: 'bū', mandarin: '霧' }, { han: '茶', tailo: 'tê', mandarin: '茶' }], c.t);
    const again = await postJson(base + '/api/word', { offerId, text: '霧' });
    assert.equal(again.status, 422, '剛拿掉的字（茶葉）');
    const pick = await postJson(base + '/api/word', { offerId, index: 0 });
    assert.equal(pick.status, 422, '剛拿掉的詞（三選一）');
    const held = await postJson(base + '/api/word', { offerId, text: '雲' });
    assert.equal(held.status, 200, 'offer 一直留著');
    // 取消還在等的「雲」：記進拿掉的詞，再送也不收
    const r = await central.cancelWord(store, '雲', c.t + 2000);
    assert.equal(r.cancelled, 1);
    assert.ok(central.removedOf(await store.get(KEY.removed)).some((x) => x.han === '雲'));
    const offer2 = await central.saveOffer(store, [], c.t + 3000);
    assert.equal((await postJson(base + '/api/word', { offerId: offer2, text: '雲' })).status, 422);
    c.add(central.REMOVED_BLOCK_MS + 5000);
    const offer3 = await central.saveOffer(store, [], c.now());
    assert.equal((await postJson(base + '/api/word', { offerId: offer3, text: '霧' })).status, 200, '過了 2 小時又可以送');
  });
});

test('GET /api/central：等著的觀眾詞很多（超過 40 個）時，已經上投影幕的詞照樣列出來', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  for (let i = 0; i < 5; i++) await central.addWord(store, { han: cjk(i), tailo: '', mandarin: cjk(i) }, c.t - 100000 + i);
  for (let i = 0; i < 45; i++) await central.addWord(store, { han: cjk(20 + i), tailo: '', mandarin: cjk(20 + i) }, c.t - 1000, { holdMs: 15000 });
  const s = central.publicState(await central.readState(store, c.t), c.t);
  assert.deepEqual(s.words.map((w) => w.han), [4, 3, 2, 1, 0].map(cjk));
  assert.ok(s.nextAt > c.t);
});

test('茶葉：「干」不當「幹」（豆干、干焦、若干、相干收）；整片是不雅的一兩個字（屁股、老二、舔）不收', () => {
  for (const t of ['豆干', '筍干', '干焦', '若干', '相干', '干貝', '依靠', '尻川', '茶']) assert.equal(central.leafProblem(t), null, t);
  for (const t of ['干', '干你', '幹啦', '屁股', '老二', '內褲', '舔', '騷', '膦', '性感', '咪咪', '哭杯']) assert.equal(central.leafProblem(t), 'blocked', t);
});


test('store：rpush（一次好幾個、放在尾巴）與 expire（記憶體版與 @upstash/redis 送出去的指令；正式環境以外加前綴）——清空重新開始的備份用', async () => {
  const c = { t: 1000 };
  const s = createMemoryStore({ now: () => c.t });
  assert.equal(await s.rpush('l', 'a', 'b'), 2);
  assert.equal(await s.rpush('l', 'c'), 3);
  assert.deepEqual(await s.lrange('l', 0, -1), ['a', 'b', 'c']);
  assert.equal(s.ttl('l'), -1);
  assert.equal(await s.expire('l', 60), 1);
  assert.equal(await s.expire('nope', 60), 0);
  assert.equal(s.ttl('l'), 60);
  assert.equal(s.ttl('nope'), -2);
  c.t += 61000;
  assert.deepEqual(await s.lrange('l', 0, -1), [], '過期了');
  await withFakeUpstash(async (sent) => {
    const u = storeLib.createUpstashStore({ KV_REST_API_URL: 'https://kv.example.invalid', KV_REST_API_TOKEN: 'token-not-real', VERCEL_ENV: 'preview' });
    await u.batch([['rpush', 'xb:backup:1-ab:xb:central:archive', 'x', 'y'], ['expire', 'xb:backup:1-ab:xb:central:archive', 2592000]], { atomic: true });
    assert.deepEqual(sent.pop(), { path: '/multi-exec', body: [
      ['rpush', 'preview:xb:backup:1-ab:xb:central:archive', 'x', 'y'],
      ['expire', 'preview:xb:backup:1-ab:xb:central:archive', 2592000],
    ] });
  });
});
