/*
 * 後台 /api/admin（CENTRAL-SPEC.md「後台 /admin」）的單元測試（node:test）
 * 執行：node --test test/admin.test.js
 *
 * store 用記憶體版，模型用假的、時鐘可以撥快；不連網、不連 Redis。
 */
'use strict';

// 第 i 個（0 起算）手機與投影幕字型畫得出來的 CJK 字（從 U+4E00 往後數；畫不出來的詞不收，見 lib/spirit/glyphs.js）
const CJK_LIST = (() => { const g = require('../lib/spirit/glyphs.js'); const out = []; for (let c = 0x4e00; out.length < 200; c++) { const ch = String.fromCharCode(c); if (g.renderable(ch)) out.push(ch); } return out; })();
const cjk = (i) => CJK_LIST[i];

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const lib = (f) => require(path.join(ROOT, 'lib', 'spirit', f));
const claude = lib('claude.js');
const storeLib = lib('store.js');
const central = lib('central.js');
const adminApi = require(path.join(ROOT, 'api', 'admin.js'));
const centralApi = require(path.join(ROOT, 'api', 'central.js'));

const { createMemoryStore } = storeLib;
const { KEY } = central;

/* ------------------------------------------------------------------ */
/* 共用材料（同 test/central.test.js）                                   */
/* ------------------------------------------------------------------ */

const ADMIN_KEY = 'test-admin-key-123';
const MIN2 = { SPIRIT_CENTRAL_MIN_WORDS: '2' };
const ENV = Object.assign({ SPIRIT_ADMIN_KEY: ADMIN_KEY }, MIN2);

function split223(han) {
  const c = Array.from(han);
  return c.length === 7 ? `${c.slice(0, 2).join('')}／${c.slice(2, 4).join('')}／${c.slice(4).join('')}` : '';
}
const L = (han, tailo) => ({ han, tailo, split: split223(han) });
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
function centralWire(song, used) {
  const u = used || [];
  return {
    song: { title: song.title, lines: { l1: song.lines[0], l2: song.lines[1], l3: song.lines[2], l4: song.lines[3] }, translation: song.translation },
    used: Object.fromEntries(claude.USED_KEYS.map((k, i) => [k, u[i] || ''])),
  };
}
function fakeResponse(out) {
  return {
    id: 'msg_fake', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_details: null,
    content: [{ type: 'thinking', thinking: '', signature: 'fake-signature' }, { type: 'text', text: JSON.stringify(out) }],
    usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0 },
  };
}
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
function clock(start) {
  const c = { t: start || 1_700_000_000_000 };
  c.now = () => c.t;
  c.add = (ms) => { c.t += ms; };
  return c;
}
async function quiet(fn) {
  const lines = [];
  const err = console.error;
  const log = console.log;
  console.error = (l) => lines.push(String(l));
  console.log = (l) => lines.push(String(l));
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
async function pendingOnly(store, hans) {
  await store.del(KEY.pending);
  for (const h of hans) await store.lpush(KEY.pending, h);
}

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

/** 後台的請求：key 給 null 就不帶 X-Admin-Key */
function call(url, method, body, opts) {
  const o = opts || {};
  const headers = { 'x-forwarded-for': o.ip || '203.0.113.7' };
  const key = o.key === undefined ? ADMIN_KEY : o.key;
  if (key !== null) headers['x-admin-key'] = key;
  if (method === 'POST') headers['content-type'] = o.type || 'application/json';
  return fetch(url, { method, headers, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body || {})) : undefined });
}
const get = (url, opts) => call(url, 'GET', null, opts);
const post = (url, body, opts) => call(url, 'POST', body, opts);

/** 一個伺服器掛 /api/admin 與 /api/central（同一個 store、同一個時鐘） */
function routes(store, c, extra) {
  const e = extra || {};
  return {
    '/api/admin': adminApi.createHandler(Object.assign({ env: ENV, store, now: c.now, model: e.model || fakeModel([]) }, e.admin || {})),
    '/api/central': centralApi.createHandler({ env: MIN2, store, now: c.now, model: e.centralModel || e.model || fakeModel([]) }),
  };
}

/* ------------------------------------------------------------------ */
/* 密碼                                                                 */
/* ------------------------------------------------------------------ */

test('後台關閉：沒設定 SPIRIT_ADMIN_KEY 或少於 8 個字 → GET／POST 一律 503（不會變成不用密碼）；OPTIONS 204、沒有 CORS 標頭', async () => {
  const store = createMemoryStore();
  const lines = [];
  const log = (l) => lines.push(l);
  await withServer({
    '/none': adminApi.createHandler({ env: {}, store, model: fakeModel([]), log }),
    '/short': adminApi.createHandler({ env: { SPIRIT_ADMIN_KEY: 'abc4567' }, store, model: fakeModel([]), log }),
    '/blank': adminApi.createHandler({ env: { SPIRIT_ADMIN_KEY: '         ' }, store, model: fakeModel([]), log }),
  }, async (base) => {
    for (const p of ['/none', '/short', '/blank']) {
      for (const key of [null, '', 'abc4567', ADMIN_KEY]) {
        const r = await get(base + p, { key });
        assert.equal(r.status, 503, `${p} GET`);
        assert.deepEqual(await r.json(), { error: '後台沒有開放' });
        assert.equal(r.headers.get('cache-control'), 'no-store');
        assert.equal((await post(base + p, { action: 'refresh' }, { key })).status, 503, `${p} POST`);
      }
      const opt = await fetch(base + p, { method: 'OPTIONS' });
      assert.equal(opt.status, 204);
      assert.equal(opt.headers.get('allow'), 'GET, POST, OPTIONS');
      assert.equal(opt.headers.get('access-control-allow-origin'), null);
      assert.equal(opt.headers.get('access-control-allow-headers'), null);
    }
  });
  assert.deepEqual(lines, [JSON.stringify({ spirit: 'admin', kind: 'disabled', reason: 'short_key' })], '太短的密碼只記一次，不記密碼本身');
  assert.equal(store.stats.commands, 0, '關閉時不碰 Redis');
});

test('密碼：沒帶標頭 401（不算打錯）；打錯 401；長度不同也照樣比；網址帶查詢字串 400（不讀密碼、不碰 Redis）；405；log 裡沒有密碼', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const logs = await quiet(async () => {
    await withServer(routes(store, c), async (base) => {
      const url = base + '/api/admin';
      for (let i = 0; i < 15; i++) {
        const r = await get(url, { key: null });
        assert.equal(r.status, 401);
        assert.deepEqual(await r.json(), { error: '請先輸入後台密碼' });
      }
      assert.equal(store.stats.commands, 0, '沒帶密碼不碰 Redis');
      assert.equal((await get(url)).status, 200, '沒帶標頭的 15 次不算打錯');

      for (const wrong of ['x', ADMIN_KEY + 'x', ADMIN_KEY.toUpperCase(), 'k'.repeat(200)]) {
        const r = await get(url, { key: wrong });
        assert.equal(r.status, 401, wrong);
        assert.deepEqual(await r.json(), { error: '密碼不對' });
      }
      const before = store.stats.commands;
      for (const q of ['?key=' + ADMIN_KEY, '?', '?x=1']) {
        assert.equal((await get(url + q)).status, 400);
        assert.equal((await post(url + q, { action: 'songs' })).status, 400);
      }
      assert.equal(store.stats.commands, before, '帶查詢字串的請求不碰 Redis');
      assert.equal((await fetch(url, { method: 'DELETE', headers: { 'x-admin-key': ADMIN_KEY } })).status, 405);
      assert.equal((await fetch(url, { method: 'PUT', headers: { 'x-admin-key': ADMIN_KEY } })).status, 405);
      // 密碼放在 body 不算
      assert.equal((await post(url, { action: 'songs', key: ADMIN_KEY }, { key: null })).status, 401);
    });
  });
  assert.ok(logs.length > 0);
  for (const l of logs) {
    assert.ok(!l.includes(ADMIN_KEY) && !l.includes(ADMIN_KEY.toUpperCase()), '不記密碼：' + l);
    assert.ok(!l.includes('203.0.113.7'), '不記 IP：' + l);
  }
  assert.equal(logs.filter((l) => l === JSON.stringify({ spirit: 'admin', kind: 'auth_failed' })).length, 4);
  const keys = store.keys().filter((k) => k.startsWith('xb:admin:bad:'));
  assert.equal(keys.length, 2, '每分鐘、每小時各一個計數');
  for (const k of keys) assert.match(k, /^xb:admin:bad:[mh]:[0-9a-f]{16}$/, 'key 裡是 IP 的雜湊，不是 IP');
  assert.ok(!JSON.stringify(store.keys()).includes('203.0.113.7'));
});

test('密碼打錯太多：同一個 IP 每分鐘 10 次就擋（429，猜對也一樣擋）；一分鐘後恢復；每小時 30 次；另一個 IP 不受影響；別的執行個體也看得到（Redis）', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await quiet(async () => {
    await withServer(Object.assign(routes(store, c), {
      '/other': adminApi.createHandler({ env: ENV, store, now: c.now, model: fakeModel([]) }),
    }), async (base) => {
      const url = base + '/api/admin';
      for (let i = 0; i < 10; i++) assert.equal((await get(url, { key: 'wrong-' + i })).status, 401);
      let r = await get(url);
      assert.equal(r.status, 429, '打錯 10 次之後，對的密碼也擋');
      assert.equal(r.headers.get('retry-after'), '60');
      assert.deepEqual(await r.json(), { error: '試太多次了，請一分鐘後再試', retryAfter: 60 });
      assert.equal((await get(url, { key: 'wrong-x' })).status, 429, '擋下的看不出對錯');
      assert.equal((await get(base + '/other')).status, 429, '另一個執行個體（只有 Redis 的計數）也擋');
      assert.equal((await get(url, { ip: '198.51.100.20' })).status, 200, '別的 IP 照常');
      c.add(61 * 1000);
      assert.equal((await get(url)).status, 200, '一分鐘後恢復');
      assert.equal((await get(base + '/other')).status, 200);

      // 每小時 30 次：再錯 10 次、等一分鐘、再錯 10 次 → 30 次
      for (let round = 0; round < 2; round++) {
        for (let i = 0; i < 10; i++) assert.equal((await get(url, { key: 'bad' })).status, 401);
        c.add(61 * 1000);
      }
      r = await get(url);
      assert.equal(r.status, 429, '一小時內錯 30 次：一分鐘過了也還擋');
      assert.equal(r.headers.get('retry-after'), '3600', '照真的擋住的那個視窗說要等多久');
      assert.deepEqual(await r.json(), { error: '這個網路打錯太多次，請一小時後再試（或改用手機網路）', retryAfter: 3600 });
      c.add(60 * 60 * 1000);
      assert.equal((await get(url)).status, 200, '一小時後恢復');
    });
  });
});

test('密碼：同時送很多個也只會比對前面幾個（比對之前就先算次數；兩台執行個體共用 Redis 的計數）；有中文的密碼當成後台沒開', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  // 讓 Redis 慢一點（像 Upstash 的 REST）：同時送出的請求都會先比對完才等到 Redis
  const slow = Object.assign({}, store, { batch: async (cmds, o) => { await new Promise((r) => setTimeout(r, 15)); return store.batch(cmds, o); } });
  const lines = [];
  await quiet(async () => {
    await withServer({
      '/a': adminApi.createHandler({ env: ENV, store: slow, now: c.now, model: fakeModel([]) }),
      '/b': adminApi.createHandler({ env: ENV, store: slow, now: c.now, model: fakeModel([]) }),
      '/zh': adminApi.createHandler({ env: { SPIRIT_ADMIN_KEY: '茶山的後台密碼一二' }, store, now: c.now, model: fakeModel([]), log: (l) => lines.push(l) }),
    }, async (base) => {
      const guesses = [];
      for (let i = 0; i < 150; i++) guesses.push(get(base + (i % 2 ? '/a' : '/b'), { key: i === 120 ? ADMIN_KEY : 'guess-' + i }));
      const codes = (await Promise.all(guesses)).map((r) => r.status);
      const compared = codes.filter((x) => x === 401 || x === 200).length;
      assert.ok(compared <= 20, '每台記憶體最多 10 次，Redis 也照順序算：' + compared);
      assert.equal(codes[120], 429, '排在後面的對的密碼也只拿到 429（看不出對錯）');
      assert.ok(codes.every((x) => x === 401 || x === 429));
      const zh = await get(base + '/zh', { key: 'whatever' });
      assert.equal(zh.status, 503);
    });
  });
  assert.ok(lines.some((l) => l.includes('"reason":"non_ascii"')));
  assert.ok(!lines.join(' ').includes('茶山的後台密碼'));
});

test('密碼打錯的計數：Redis 讀不到時改用這個執行個體的記憶體計數（照樣擋，不會放行）；Redis 寫不進去照樣回 401', async () => {
  const c = clock();
  const mem = createMemoryStore({ now: c.now });
  // mget 和 batch 都失敗的 store（其他照常）
  const store = Object.assign({}, mem, {
    mget: async () => { throw new storeLib.StoreError('down'); },
    batch: async () => { throw new storeLib.StoreError('down'); },
  });
  await quiet(async () => {
    await withServer({ '/a': adminApi.createHandler({ env: ENV, store, now: c.now, model: fakeModel([]) }) }, async (base) => {
      for (let i = 0; i < 10; i++) assert.equal((await get(base + '/a', { key: 'nope' })).status, 401);
      assert.equal((await get(base + '/a')).status, 429);
      c.add(61 * 1000);
      const r = await get(base + '/a');
      assert.equal(r.status, 503, '密碼對了；讀狀態時 Redis 連不上');
      assert.deepEqual(await r.json(), { error: '茶山的詞庫暫時連不上，請稍後再試' });
    });
  });
});

test('POST 的格式：不是 application/json 415；超過 4 KB 413；壞 JSON、陣列、不認得的動作 400；GET 每分鐘 90 次、POST 30 次（記憶體計數）', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    assert.equal((await post(url, { action: 'songs' }, { type: 'text/plain' })).status, 415);
    assert.equal((await post(url, { action: 'add', words: '茶'.repeat(5000) })).status, 413);
    assert.equal((await post(url, '{bad')).status, 400);
    assert.equal((await post(url, '[]')).status, 400);
    const r = await post(url, { action: 'drop_tables' });
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: '不認得的動作' });
    assert.equal((await post(url, { action: '__proto__' })).status, 400);
    assert.equal((await post(url, { action: 'constructor' })).status, 400);

    // 後台開著時每 5 秒（有詞在等、寫歌時 2 秒）讀一次：同一個網路兩三台也夠
    for (let i = 0; i < adminApi.LIMITS.LIMIT.get.perMinute; i++) assert.equal((await get(url, { ip: '192.0.2.1' })).status, 200);
    assert.equal((await get(url, { ip: '192.0.2.1' })).status, 429);
    for (let i = 0; i < 30; i++) assert.equal((await post(url, { action: 'songs' }, { ip: '198.51.100.2' })).status, 200);
    const tired = await post(url, { action: 'songs' }, { ip: '198.51.100.2' });
    assert.equal(tired.status, 429);
    assert.deepEqual(await tired.json(), { error: '太頻繁了，請稍等' });
    c.add(61 * 1000);
    assert.equal((await get(url, { ip: '192.0.2.1' })).status, 200);
  });
});

/* ------------------------------------------------------------------ */
/* 給字                                                                 */
/* ------------------------------------------------------------------ */

test('add：用空白、逗號、頓號、換行分開，去重；和觀眾的詞同一套檢查（漢字、不雅詞、幹／屎），但最多 4 個字（一句歌只有七個字）；一次最多 10 個', async () => {
  assert.deepEqual(central.splitStaffWords('茶 霧,雲，山、水;風；月\n花\t茶  '), ['茶', '霧', '雲', '山', '水', '風', '月', '花']);
  assert.deepEqual(central.splitStaffWords(['茶 霧', '雲', '茶', 3, null]), ['茶', '霧', '雲']);
  assert.deepEqual(central.splitStaffWords(42), []);
  assert.equal(central.staffProblem('坪林茶山'), null, '4 個字可以');
  assert.equal(central.staffProblem('坪林的茶山'), 'too_long', '5 個字放不進一句歌（2／2／3）');
  assert.equal(central.staffProblem('一二三四五六七八九十百'), 'too_long');
  assert.equal(central.staffProblem('tea'), 'not_han');
  assert.equal(central.staffProblem('茶!'), 'not_han');
  assert.equal(central.staffProblem('幹'), 'blocked');
  assert.equal(central.staffProblem('目屎'), null);
  assert.equal(central.staffProblem('目屎流'), 'blocked', '含幹／屎的只收清單上的兩字詞（保守）');
  assert.equal(central.leafProblem('坪林'), null);
  assert.equal(central.leafProblem('坪林茶'), 'too_long', '觀眾的茶葉還是最多兩個字');

  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, [WORDS[0], WORDS[1]], c.t - 1000); // 觀眾先送了 平安、數念
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    let r = await post(url, { action: 'add', words: '茶 霧、坪林茶山 tea 幹 一二三四五六七八九十百 茶' });
    assert.equal(r.status, 200);
    let body = await r.json();
    assert.equal(body.ok, true);
    assert.deepEqual(body.added.map((w) => w.han), ['茶', '霧', '坪林茶山']);
    assert.ok(body.added.every((w) => w.at === c.t));
    assert.equal(body.added[0].tailo, central.leafTailo('茶', lib('data.json')));
    assert.deepEqual(body.rejected, [
      { text: 'tea', problem: 'not_han', reason: '只能寫漢字' },
      { text: '幹', problem: 'blocked', reason: '這個詞不能上投影幕' },
      { text: '一二三四五六七八九十百', problem: 'too_long', reason: '最多 4 個字（一句歌只有七個字）' },
    ]);
    assert.equal(body.total, 5);
    assert.equal(body.rev, 5);
    assert.equal(body.room, central.PENDING_MAX - central.STAFF_ROOM_RESERVE - 5, '待寫留 5 個空位給觀眾');

    // 存進去的和觀眾的一模一樣（投影端分不出來）
    const entries = store.peek(KEY.words).map((x) => JSON.parse(x));
    assert.deepEqual(entries.map((e) => Object.keys(e).sort()), Array(5).fill(['at', 'han', 'mandarin', 'tailo']));
    assert.deepEqual(entries[0], { han: '坪林茶山', tailo: entries[0].tailo, mandarin: '坪林茶山', at: c.t });

    // 投影端：葉子、待寫（排在先到的觀眾的詞後面）、累計數、詞庫版本
    const pub = await (await fetch(base + '/api/central')).json();
    assert.deepEqual(pub.words.map((w) => w.han), ['坪林茶山', '霧', '茶', '數念', '平安']);
    assert.deepEqual(pub.pending, ['平安', '數念', '茶', '霧', '坪林茶山']);
    assert.equal(pub.total, 5);
    assert.equal(pub.rev, 5);
    assert.equal(pub.due, true);
    assert.equal(pub.display, undefined);
    assert.ok(!JSON.stringify(pub).includes('staff'), '投影端看不到哪些是工作人員給的');

    // 再給一次「茶」：和第二個觀眾送一樣（多一片葉子、次數 2；待寫去重）
    c.add(1000);
    r = await post(url, { action: 'add', words: ['茶'] });
    assert.equal(r.status, 200);
    assert.deepEqual([...store.peek(KEY.freq)].find(([m]) => m === '茶'), ['茶', 2]);
    assert.deepEqual((await central.readState(store)).pending, ['平安', '數念', '茶', '霧', '坪林茶山']);

    // 一次最多 10 個：多的退回去
    r = await post(url, { action: 'add', words: '甲 乙 丙 丁 戊 己 庚 辛 壬 癸 子 丑' });
    body = await r.json();
    assert.equal(body.added.length, 10);
    assert.deepEqual(body.rejected, [{ text: '子', problem: 'too_many', reason: '一次最多 10 個' }, { text: '丑', problem: 'too_many', reason: '一次最多 10 個' }]);

    // 沒有一個能收 → 422，不碰 Redis
    const before = store.stats.commands;
    r = await post(url, { action: 'add', words: 'abc 幹' });
    assert.equal(r.status, 422);
    body = await r.json();
    assert.equal(body.error, '這些詞都不能用');
    assert.equal(body.rejected.length, 2);
    assert.equal(store.stats.commands - before, 3, '只有擋猜密碼的 MULTI（SET NX、INCR、MGET）');

    for (const bad of [{}, { words: 3 }, { words: ['茶', 3] }, { words: null }]) {
      assert.equal((await post(url, Object.assign({ action: 'add' }, bad))).status, 400);
    }
    assert.equal((await post(url, { action: 'add', words: '茶 '.repeat(150) + '霧' })).status, 413, '超過 300 個字');
  });
});

test('add：待寫只給到 30 − 5 筆（留 5 個空位給觀眾，不把排隊的觀眾的詞擠掉）；空位不夠先收前面的、其他退回；一個空位都沒有 → 409', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const room = 2;
  for (let i = 0; i < central.PENDING_MAX - central.STAFF_ROOM_RESERVE - room; i++) await store.lpush(KEY.pending, '詞' + cjk(i));
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    assert.equal((await (await get(url)).json()).room, room);
    let r = await post(url, { action: 'add', words: '茶 霧 雲' });
    assert.equal(r.status, 200);
    let body = await r.json();
    assert.deepEqual(body.added.map((w) => w.han), ['茶', '霧']);
    assert.deepEqual(body.rejected, [{ text: '雲', problem: 'no_room', reason: '待寫快滿了，晚點再送' }]);
    assert.equal(body.room, 0);
    assert.equal(store.peek(KEY.pending).length, central.PENDING_MAX - central.STAFF_ROOM_RESERVE);
    const snapshot = JSON.stringify(store.peek(KEY.pending));
    r = await post(url, { action: 'add', words: '雲' });
    assert.equal(r.status, 409);
    body = await r.json();
    assert.equal(body.error, '待寫快滿了（留 5 個空位給觀眾），等投影幕寫掉幾個再送');
    assert.equal(body.room, 0);
    assert.equal(JSON.stringify(store.peek(KEY.pending)), snapshot, '什麼都沒加');
    // 觀眾的詞照樣進得來（留給觀眾的 5 個空位）
    for (let i = 0; i < central.STAFF_ROOM_RESERVE; i++) await central.addWord(store, { han: '甲乙丙丁戊'[i], tailo: '', mandarin: '' }, c.t);
    assert.equal(store.peek(KEY.pending).length, central.PENDING_MAX);
    assert.equal((await (await get(url)).json()).room, 0);
  });
});

test('add：華語詞換成台語詞（覺得 → 感覺，added 帶 typed）；換完還有華語詞的（我們的茶）退回，原因說出是哪個詞、台語怎麼說', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await withServer(routes(store, c), async (base) => {
    const r = await post(base + '/api/admin', { action: 'add', words: '覺得 我們的茶 朋友們 茶' });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.deepEqual(body.added.map((w) => [w.han, w.typed]), [['感覺', '覺得'], ['朋友', '朋友們'], ['茶', undefined]]);
    assert.deepEqual(body.rejected, [{ text: '我們的茶', problem: 'mandarin', word: '我們', tw: '阮、咱', reason: '裡面有華語詞「我們」，台語說「阮、咱」' }]);
  });
});

/* ------------------------------------------------------------------ */
/* 拿掉、撤下                                                           */
/* ------------------------------------------------------------------ */

test('remove_preview／remove：先看詞庫幾筆、待寫有沒有、哪些歌用到（一個字的只看 wordsUsed）、撤下後投影幕剩幾首；拿掉所有的（待寫、葉子、次數），累計數不變；dropSong 才撤下用到的歌，並記進 dropped', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await central.addWord(store, WORDS[3], c.t); // 雲 ×2
  await store.set(KEY.central, JSON.stringify({ song: { title: 'x', lines: clone(SONG_A.lines), translation: 'x', rhyme: 'e' },
    wordsUsed: ['透早', '雲'], reference: null, at: c.t - 5000, startedAt: c.t - 9000, n: 2 }));
  const withCloud = central.stageSong({ song: clone(SONG_A), wordsUsed: ['雲'], reference: null, at: c.t - 60000 });
  const without = central.stageSong({ song: clone(SONG_C), wordsUsed: ['半暝'], reference: null, at: c.t - 120000 });
  await store.set(KEY.recent, JSON.stringify([withCloud, without]));
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    let r = await post(url, { action: 'remove_preview', word: ' 雲 ' });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, word: '雲', entries: 2, inPending: true, inSong: true, inRecent: 1, songs: 3, songsLeft: 1 });
    assert.equal(store.peek(KEY.words).length, 6, '只看不刪');
    assert.deepEqual(await (await post(url, { action: 'remove_preview', word: '沒有' })).json(),
      { ok: true, word: '沒有', entries: 0, inPending: false, inSong: false, inRecent: 0, songs: 3, songsLeft: 3 });
    // 一個字的詞只看 wordsUsed（「山」在每一首的歌詞裡都有，但沒有一首用它當觀眾的詞）；兩個字以上的歌詞裡有也算
    let p = await (await post(url, { action: 'remove_preview', word: '山' })).json();
    assert.deepEqual([p.inSong, p.inRecent, p.songsLeft], [false, 0, 3]);
    p = await (await post(url, { action: 'remove_preview', word: '白紗' })).json();
    assert.deepEqual([p.inSong, p.inRecent, p.songsLeft], [true, 2, 0], '撤下後投影幕一首都不剩');
    p = await (await post(url, { action: 'remove_preview', word: '兀' })).json();
    assert.equal(p.word, '兀', '和存進去時一樣做 NFKC（相容字形）');
    for (const bad of [{}, { word: '' }, { word: '  ' }, { word: 3 }, { word: '一'.repeat(21) }]) {
      assert.equal((await post(url, Object.assign({ action: 'remove_preview' }, bad))).status, 400);
      assert.equal((await post(url, Object.assign({ action: 'remove' }, bad))).status, 400);
    }
    assert.equal((await post(url, { action: 'remove', word: '雲', dropSong: 'yes' })).status, 400);

    // 不撤歌：只拿掉詞
    r = await post(url, { action: 'remove', word: '透早', dropSong: false });
    assert.deepEqual(await r.json(), { ok: true, word: '透早', removed: 1, freq: 1, inSong: true, inRecent: 1, songDropped: false, songsLeft: 3 });
    assert.notEqual(store.peek(KEY.central), null, '歌留著');
    // 撤歌
    const rev = Number(store.peek(KEY.rev));
    r = await post(url, { action: 'remove', word: '雲', dropSong: true });
    assert.deepEqual(await r.json(), { ok: true, word: '雲', removed: 2, freq: 1, inSong: true, inRecent: 1, songDropped: true, songsLeft: 1 });
    assert.equal(store.peek(KEY.central), null);
    assert.deepEqual(JSON.parse(store.peek(KEY.recent)), clone([without]));
    assert.equal(Number(store.peek(KEY.rev)), rev + 1);
    assert.equal(store.peek(KEY.total), '6', '累計數不變');
    const pub = await (await fetch(base + '/api/central')).json();
    assert.ok(!pub.words.some((w) => w.han === '雲' || w.han === '透早'));
    assert.deepEqual(pub.pending, ['平安', '數念', '半暝']);
    assert.equal(pub.song, null);
    assert.equal(pub.due, true, '沒有目前的歌：投影端下一次就寫');
    assert.deepEqual(pub.dropped, [c.t - 5000, c.t - 60000], '撤下的歌記進 dropped（投影端的壺也跟著拿掉）');
    assert.deepEqual(JSON.parse(store.peek(KEY.removed)).map((x) => x.han), ['雲', '透早'], '拿掉的詞記進 xb:words:removed');
    const state = await (await get(url)).json();
    assert.deepEqual(state.dropped, [c.t - 5000, c.t - 60000]);
    assert.deepEqual(state.log.slice(0, 2).map((l) => [l.act, l.words]), [['remove', ['雲']], ['remove', ['透早']]]);
  });
});

// 2026-12-05 使用者：「然後再幫我詞庫這邊可以同時勾選拿掉或清空方便我做測試」
/** Redis 往返次數：store 上直接呼叫的方法（batch 算一次往返，裡面的指令不另外算） */
function roundTrips(store) {
  const counter = { n: 0, names: [] };
  let inside = 0;
  for (const name of Object.keys(store)) {
    const fn = store[name];
    if (typeof fn !== 'function' || name === 'peek' || name === 'hashId') continue;
    store[name] = async function (...args) {
      if (!inside) { counter.n++; counter.names.push(name); }
      inside++;
      try { return await fn.apply(this, args); } finally { inside--; }
    };
  }
  return counter;
}

test('remove_many_preview／remove_many：一次看、一次拿掉勾選的詞（和 remove 同一條路：待寫、葉子、次數、拿掉的詞、詞庫版本只加一）；還在等的 15 秒那幾筆也拿掉、不算累計數；dropSong 撤下用到的歌；紀錄只記數量', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t - 60000);
  await central.addWord(store, WORDS[3], c.t - 50000); // 雲 ×2
  await central.addWord(store, { han: '茶', tailo: 'tê', mandarin: '茶' }, c.t - 2000, { holdMs: 15000 }); // 觀眾剛送來、還在等
  await store.set(KEY.central, JSON.stringify({ song: { title: '目前', lines: clone(SONG_A.lines), translation: 'x', rhyme: 'e' },
    wordsUsed: ['透早', '雲'], reference: null, at: c.t - 5000, startedAt: c.t - 9000, n: 2 }));
  const withCloud = central.stageSong({ song: clone(SONG_A), wordsUsed: ['雲'], reference: null, at: c.t - 60000 });
  const without = central.stageSong({ song: clone(SONG_C), wordsUsed: ['半暝'], reference: null, at: c.t - 120000 });
  await store.set(KEY.recent, JSON.stringify([withCloud, without]));
  await store.set(KEY.removed, JSON.stringify([{ han: '舊', at: c.t - 3000 }, { han: '雲', at: c.t - 4000 }]));
  assert.equal(store.peek(KEY.total), '7');
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    // 先看：正規化、去重；每個詞幾筆、還在等幾筆、在不在待寫；哪些歌用到哪幾個詞；一起撤下的話還剩幾首
    let r = await post(url, { action: 'remove_many_preview', words: [' 雲 ', '透早', '雲', '茶', '沒有'] });
    assert.equal(r.status, 200);
    const p = await r.json();
    assert.deepEqual(p.words.map((w) => [w.han, w.entries, w.held, w.inPending, w.inSong, w.inRecent]),
      [['雲', 2, 0, true, true, 1], ['透早', 1, 0, true, true, 1], ['茶', 1, 1, true, false, 0], ['沒有', 0, 0, false, false, 0]]);
    assert.deepEqual([p.entries, p.held, p.pending], [4, 1, ['雲', '透早', '茶']]);
    assert.deepEqual(p.songHits, [{ where: 'current', at: c.t - 5000, title: '目前', words: ['雲', '透早'] },
      { where: 'recent', at: c.t - 60000, title: SONG_A.title, words: ['雲', '透早'] }], '「茶」一個字只看 wordsUsed（歌詞裡有也不算）');
    assert.deepEqual([p.inSong, p.inRecent, p.songs, p.songsLeft], [true, 1, 3, 1]);
    assert.equal(store.peek(KEY.words).length, 7, '只看不刪');

    // 格式不對整個不收（什麼都不動）：不是陣列、空的、有一個不是字串或太長、超過 50 個（413）、dropSong 不是 true／false
    for (const bad of [{}, { words: '雲' }, { words: [] }, { words: ['雲', 3] }, { words: ['雲', ' '] }, { words: ['一'.repeat(21)] }]) {
      for (const action of ['remove_many_preview', 'remove_many']) {
        r = await post(url, Object.assign({ action }, bad));
        assert.equal(r.status, 400, action + ' ' + JSON.stringify(bad));
        assert.equal((await r.json()).error, '請勾要拿掉的詞');
      }
    }
    const fifty = Array.from({ length: 50 }, (_, i) => cjk(i).repeat(10));
    r = await post(url, { action: 'remove_many', words: fifty.concat(['雲']) });
    assert.equal(r.status, 413);
    assert.equal((await r.json()).error, '一次最多拿掉 50 個詞，請少勾幾個');
    assert.equal((await post(url, { action: 'remove_many', words: ['雲'], dropSong: 'yes' })).status, 400);
    assert.equal((await post(url, { action: 'remove_many', words: ['雲'], block: 'no' })).status, 400, 'block 不是 true／false');
    assert.equal(store.peek(KEY.words).length, 7, '不收的請求什麼都不動');
    // 50 個 10 個字的詞也放得進 4 KB 的請求
    const body = JSON.stringify({ action: 'remove_many_preview', words: fifty });
    assert.ok(Buffer.byteLength(body) < adminApi.LIMITS.MAX_BODY, Buffer.byteLength(body) + ' bytes');
    assert.equal((await post(url, body)).status, 200);
    assert.equal(adminApi.LIMITS.REMOVE_MANY_MAX, 50);

    // 拿掉：Redis 往返只有 擋猜密碼 1＋讀 1＋寫 1（紀錄在同一個 MULTI）
    const rev = Number(store.peek(KEY.rev));
    const trips = roundTrips(store);
    let lines;
    lines = await quiet(async () => {
      r = await post(url, { action: 'remove_many', words: ['雲', '透早', '茶', '沒有'], dropSong: true });
    });
    assert.equal(trips.n, 3, trips.names.join(','));
    assert.deepEqual(trips.names, ['batch', 'batch', 'batch']);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, words: ['雲', '透早', '茶', '沒有'], n: 4, found: 3, block: true, removed: 4, freq: 3, held: 1,
      songDropped: true, songsDropped: 2, songsLeft: 1 }, 'found：真的在詞庫裡的（「沒有」不算）');
    assert.ok(!store.peek(KEY.words).some((x) => ['雲', '透早', '茶'].includes(JSON.parse(x).han)));
    assert.equal(store.peek(KEY.words).length, 3);
    for (const h of ['雲', '透早', '茶']) assert.ok(!store.peek(KEY.freq).has(h), h + ' 的次數拿掉了');
    assert.equal(store.peek(KEY.total), '6', '還在等的「茶」像沒送過（扣 1），已經上去的照舊算');
    assert.equal(Number(store.peek(KEY.rev)), rev + 1, '詞庫版本只加一');
    assert.equal(store.peek(KEY.central), null, '目前的歌撤下了');
    assert.deepEqual(JSON.parse(store.peek(KEY.recent)), clone([without]));
    assert.deepEqual(JSON.parse(store.peek(KEY.dropped)), [c.t - 5000, c.t - 60000]);
    assert.deepEqual(JSON.parse(store.peek(KEY.removed)), [{ han: '雲', at: c.t }, { han: '透早', at: c.t }, { han: '茶', at: c.t }, { han: '沒有', at: c.t },
      { han: '舊', at: c.t - 3000 }], '拿掉的詞都記進 xb:words:removed（同一個詞不重複）');
    assert.equal(await central.removedRecently(store, '茶', c.t + 60000), true, '觀眾 2 小時內再送「茶」也不收');
    const pub = await (await fetch(base + '/api/central')).json();
    assert.deepEqual(pub.pending, ['平安', '數念', '半暝']);
    assert.equal(pub.song, null);
    const state = await (await get(url)).json();
    assert.deepEqual(state.log[0], { act: 'remove_many', n: 4, dropSong: true, at: c.t, entries: 4, held: 1, songsDropped: 2 }, '紀錄只記數量，不記詞');
    assert.deepEqual(state.words.map((w) => w.han), ['半暝', '數念', '平安']);
    // log（console）也只有數量
    const out = lines.join('\n');
    assert.match(out, /"action":"remove_many","n":4,"removed":4,"held":1,"songsDropped":2/);
    assert.ok(!/雲|透早|茶|沒有/.test(out), 'log 裡沒有詞');

    // 不撤歌：歌留著；只剩下的詞也可以一個一個拿掉（單一的「拿掉」照舊）
    await store.set(KEY.central, JSON.stringify({ song: { title: 'y', lines: clone(SONG_C.lines), translation: 'x', rhyme: 'e' },
      wordsUsed: ['半暝'], reference: null, at: c.t + 1, startedAt: c.t, n: 3 }));
    r = await post(url, { action: 'remove_many', words: ['半暝', '平安'] });
    assert.deepEqual(await r.json(), { ok: true, words: ['半暝', '平安'], n: 2, found: 2, block: true, removed: 2, freq: 2, held: 0, songDropped: false, songsDropped: 0, songsLeft: 2 });
    assert.notEqual(store.peek(KEY.central), null, '沒勾一起撤下：歌留著');
    r = await post(url, { action: 'remove', word: '數念', dropSong: false });
    assert.equal((await r.json()).removed, 1);
    assert.equal((store.peek(KEY.words) || []).length, 0);
  });
});

test('removeWords：和 removeWord 同一條路——一個詞的結果一樣；同一個詞好幾筆（字串不同）全部拿掉；拿掉的詞的紀錄最多 60 個（一次 50 個也記得下）', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await central.addWord(store, WORDS[0], c.t - 3000);
  await central.addWord(store, WORDS[0], c.t - 2000);
  await central.addWord(store, WORDS[0], c.t - 2000);   // 和上一筆一模一樣的字串：LREM 一次拿掉兩筆
  await central.addWord(store, WORDS[1], c.t - 1000, { holdMs: 15000 });
  const many = await central.removeWords(store, ['平安', '數念', '平安'], { now: c.t });
  assert.deepEqual(many.words.map((w) => [w.han, w.entries, w.held]), [['平安', 3, 0], ['數念', 1, 1]]);
  assert.deepEqual([many.removed, many.freq, many.held], [4, 2, 1]);
  assert.equal((store.peek(KEY.words) || []).length, 0);
  assert.equal(store.peek(KEY.total), '3');
  await assert.rejects(central.removeWords(store, ['', '  '], { now: c.t }));
  // 一次 50 個：都記進拿掉的詞（舊的往後擠，最多 60 個）
  const old = Array.from({ length: 20 }, (_, i) => ({ han: '舊' + cjk(i), at: c.t - 10000 }));
  await store.set(KEY.removed, JSON.stringify(old));
  const fifty = Array.from({ length: 50 }, (_, i) => cjk(100 + i));
  await central.removeWords(store, fifty, { now: c.t });
  const list = JSON.parse(store.peek(KEY.removed));
  assert.equal(central.REMOVED_MAX, 60);
  assert.equal(list.length, 60);
  assert.deepEqual(list.slice(0, 50).map((x) => x.han), fifty);
  assert.deepEqual(list.slice(50).map((x) => x.han), old.slice(0, 10).map((x) => x.han));
});

// 2026-12-05 檢查：拿掉的詞 2 小時內觀眾再送也不收，「清空重新開始」也不解開——測試時很麻煩。一次拿掉時可以不擋（block: false）
test('remove_many block: false：觀眾馬上可以再送（removedRecently 不算），但還是擋正在寫的歌（removedHit 算）；紀錄記 block: false；寫拿掉的詞時丟掉過了 2 小時的', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t - 60000);
  const expired = { han: '過期', at: c.t - central.REMOVED_BLOCK_MS - 1 };
  await store.set(KEY.removed, JSON.stringify([{ han: '還在擋', at: c.t - 60000 }, expired]));
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    const r = await post(url, { action: 'remove_many', words: ['雲', '透早'], block: false });
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.deepEqual([b.n, b.found, b.block, b.removed], [2, 2, false, 2]);
    assert.deepEqual(JSON.parse(store.peek(KEY.removed)), [{ han: '雲', at: c.t, only: 'song' }, { han: '透早', at: c.t, only: 'song' },
      { han: '還在擋', at: c.t - 60000 }], '過了 2 小時的「過期」順便丟掉');
    assert.equal(await central.removedRecently(store, '雲', c.t + 1000), false, '觀眾馬上可以再送');
    assert.equal(await central.removedRecently(store, '還在擋', c.t + 1000), true, '別的照舊擋');
    const song = { song: { title: 'x', lines: clone(SONG_A.lines) }, wordsUsed: ['雲'] };
    assert.equal(central.removedHit(song, central.removedOf(store.peek(KEY.removed)), c.t + 1000), '雲', '正在寫的歌用到還是不放上去');
    const state = await (await get(url)).json();
    assert.deepEqual(state.log[0], { act: 'remove_many', n: 2, dropSong: false, at: c.t, block: false, entries: 2, held: 0, songsDropped: 0 });
    // 預設（沒給 block）：和拿掉一個詞一樣擋 2 小時
    await post(url, { action: 'remove_many', words: ['平安'] });
    assert.deepEqual(JSON.parse(store.peek(KEY.removed))[0], { han: '平安', at: c.t });
    assert.equal(await central.removedRecently(store, '平安', c.t + 1000), true);
  });
  // 觀眾真的送得進來：takeWord 不擋（block: false 的）
  const offer = await central.saveOffer(store, [WORDS[3]], c.t + 2000);
  const took = await central.takeWord(store, offer, 0, c.t + 3000);
  assert.ok(took && !took.blocked, JSON.stringify(took));
});

test('drop_song：撤下目前這首（投影端改輪流之前的、半分鐘內再寫）或輪流的之前幾首；詞庫版本加一；找不到 404', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await pendingOnly(store, []);
  const cur = { song: { title: 'x', lines: clone(SONG_A.lines), translation: 'x', rhyme: 'e' }, wordsUsed: ['透早'], reference: null, at: c.t - 5000, startedAt: c.t - 9000, n: 2 };
  const r1 = central.stageSong({ song: clone(SONG_C), wordsUsed: ['半暝'], reference: null, at: c.t - 60000 });
  const r2 = central.stageSong({ song: clone(SONG_A), wordsUsed: ['雲'], reference: null, at: c.t - 120000 });
  await store.set(KEY.central, JSON.stringify(cur));
  await store.set(KEY.recent, JSON.stringify([r1, r2]));
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    assert.equal((await (await fetch(base + '/api/central')).json()).due, false, '沒有待寫的詞，目前這首 9 秒前');
    let r = await post(url, { action: 'drop_song', at: r2.at });
    assert.deepEqual(await r.json(), { ok: true, where: 'recent' });
    assert.deepEqual(JSON.parse(store.peek(KEY.recent)), clone([r1]));
    const rev = Number(store.peek(KEY.rev));
    r = await post(url, { action: 'drop_song', at: cur.at });
    assert.deepEqual(await r.json(), { ok: true, where: 'current' });
    assert.equal(store.peek(KEY.central), null);
    assert.equal(Number(store.peek(KEY.rev)), rev + 1);
    const pub = await (await fetch(base + '/api/central')).json();
    assert.equal(pub.due, true);
    assert.deepEqual(pub.recent, clone([r1]), '投影端改輪流之前的歌');
    assert.deepEqual(pub.dropped, [cur.at, r2.at], '撤下的歌記進 dropped（投影端的壺也跟著拿掉）');
    r = await post(url, { action: 'drop_song', at: cur.at });
    assert.equal(r.status, 404, '撤下過的不再撤');
    assert.deepEqual(await r.json(), { error: '找不到這首歌（可能已經換掉了）' });
    // archive 裡更早的一首：只記撤下
    const old = Object.assign(central.stageSong({ song: clone(SONG_C), wordsUsed: [], reference: null, at: c.t - 600000 }), { n: 1, startedAt: 0 });
    await store.lpush(KEY.archive, JSON.stringify(old));
    r = await post(url, { action: 'drop_song', at: old.at });
    assert.deepEqual(await r.json(), { ok: true, where: 'archive' });
    assert.deepEqual((await (await fetch(base + '/api/central')).json()).dropped, [old.at, cur.at, r2.at]);
    assert.equal((await post(url, { action: 'drop_song', at: 12345 })).status, 404);
    for (const bad of [{}, { at: 'x' }, { at: null }, { at: 0 }, { at: -5 }]) assert.equal((await post(url, Object.assign({ action: 'drop_song' }, bad))).status, 400);
  });
});

/* ------------------------------------------------------------------ */
/* 馬上寫一首                                                           */
/* ------------------------------------------------------------------ */

test('refresh：不 due 也寫（沒有待寫、上一首 5 秒前、冷卻中）；寫好就清掉失敗記錄；存進 archive；投影端看到新歌', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t - 60000);
  await pendingOnly(store, []);
  const prev = { song: { title: '舊', lines: clone(SONG_C.lines), translation: 'x', rhyme: 'e' }, wordsUsed: ['半暝'], reference: null, at: c.t - 5000, startedAt: c.t - 9000, n: 4 };
  await store.set(KEY.central, JSON.stringify(prev));
  await store.set(KEY.fail, JSON.stringify({ fails: 2, n: 5, at: c.t - 1000, until: c.t + 59000, blame: {}, solo: false }), { ex: 3600 });
  const model = fakeModel([fakeResponse(centralWire(SONG_A, ['透早', '雲']))]);
  await quiet(async () => {
    await withServer(routes(store, c, { model }), async (base) => {
      assert.equal((await (await fetch(base + '/api/central')).json()).due, false);
      assert.equal((await (await post(base + '/api/central', {})).json()).generated, false, '投影端的 POST 不寫');
      const r = await post(base + '/api/admin', { action: 'refresh' });
      assert.equal(r.status, 200);
      const body = await r.json();
      assert.equal(body.ok, true);
      assert.equal(body.generated, true);
      assert.equal(body.song.title, SONG_A.title);
      assert.equal(model.calls.length, 1);
      assert.equal(store.peek(KEY.fail), null, '寫好就清掉冷卻');
      assert.equal(store.peek(KEY.lock), null, '鎖放掉了');
      const saved = JSON.parse(store.peek(KEY.central));
      assert.equal(saved.n, 6, '照失敗記錄的 n 輪參考歌');
      const archive = store.peek(KEY.archive).map((x) => JSON.parse(x));
      assert.equal(archive.length, 1);
      assert.deepEqual(archive[0], Object.assign(central.stageSong(saved), { n: saved.n, startedAt: saved.startedAt }));
      const pub = await (await fetch(base + '/api/central')).json();
      assert.equal(pub.song.title, SONG_A.title);
      assert.equal(pub.recent[0].song.title, '舊');
      const state = await (await get(base + '/api/admin')).json();
      assert.deepEqual(state.log[0], { act: 'refresh', ok: true, at: c.t });
    });
  });
});

test('refresh：待寫的詞照樣一定要寫進去、寫好拿掉；有人正在寫 → 202（不叫精靈）；詞庫沒有詞 → 409（不拿鎖、不記失敗）；SPIRIT_DISABLED／沒有金鑰 503', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await withServer(Object.assign(routes(store, c, { model: fakeModel([fakeResponse(centralWire(SONG_C, ['半暝', '數念', '平安']))]) }), {
    '/off': adminApi.createHandler({ env: Object.assign({ SPIRIT_DISABLED: '1' }, ENV), store, now: c.now, model: fakeModel([]) }),
    '/nokey': adminApi.createHandler({ env: ENV, store, now: c.now }),
  }), async (base) => {
    const url = base + '/api/admin';
    let r = await post(url, { action: 'refresh' });
    assert.equal(r.status, 409);
    assert.deepEqual(await r.json(), { error: '詞庫裡還沒有詞，先給幾個詞' });
    assert.equal(store.peek(KEY.lock), null);
    assert.equal(store.peek(KEY.fail), null);
    assert.equal((await post(base + '/off', { action: 'refresh' })).status, 503);
    const nk = await post(base + '/nokey', { action: 'refresh' });
    assert.equal(nk.status, 503);
    assert.deepEqual(await nk.json(), { error: '精靈暫時休息中' });

    await seed(store, WORDS, c.t);
    await store.set(KEY.lock, 'stage', { nx: true, ex: 150 });
    r = await post(url, { action: 'refresh' });
    assert.equal(r.status, 202);
    assert.deepEqual(await r.json(), { generating: true });
    assert.equal(store.peek(KEY.lock), 'stage', '不搶別人的鎖');
    await store.del(KEY.lock);

    r = await quietFetch(() => post(url, { action: 'refresh' }));
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.deepEqual(body.wordsUsed, ['半暝', '數念', '平安']);
    assert.deepEqual(body.pending, ['雲', '透早'], '最舊的 3 個寫進去、拿掉了');
  });
});

async function quietFetch(fn) {
  let out;
  await quiet(async () => { out = await fn(); });
  return out;
}

test('refresh：寫失敗 → 500 附冷卻秒數與原因，失敗記錄和投影端那條路一樣（冷卻加倍、鎖放掉）；全部工作人員共用，15 秒內只能按一次', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await pendingOnly(store, []);
  const model = fakeModel([async () => { throw new Error('connection reset'); }]);
  const logs = await quiet(async () => {
    await withServer(routes(store, c, { model }), async (base) => {
      const url = base + '/api/admin';
      let r = await post(url, { action: 'refresh' });
      assert.equal(r.status, 500);
      assert.deepEqual(await r.json(), { error: '這次沒寫成', reason: 'service', message: '寫歌的服務連不上（設定或帳號有問題），再按也一樣，請找技術人員', cooldownS: 30 });
      let fail = JSON.parse(store.peek(KEY.fail));
      assert.equal(fail.fails, 1);
      assert.equal(store.peek(KEY.lock), null);
      assert.equal((await (await fetch(base + '/api/central')).json()).due, false, '投影端自己也冷卻');
      r = await post(url, { action: 'refresh' });
      assert.equal(r.status, 429, '15 秒內只能按一次（全部工作人員共用，Redis）');
      assert.deepEqual(await r.json(), { error: '剛剛才按過，等十幾秒再按' });
      c.add(16 * 1000);
      r = await post(url, { action: 'refresh' });
      assert.equal(r.status, 500, '冷卻中也照樣寫（工作人員自己要的）');
      assert.equal((await r.json()).cooldownS, 60);
      fail = JSON.parse(store.peek(KEY.fail));
      assert.equal(fail.fails, 2);
      const state = await (await get(url)).json();
      assert.equal(state.fail.fails, 2);
      assert.equal(state.fail.cooldownS, 60);
      assert.deepEqual(state.log.slice(0, 2).map((l) => [l.act, l.ok]), [['refresh', false], ['refresh', false]]);
      c.add(16 * 1000);
      assert.equal((await post(url, { action: 'refresh' })).status, 500);
      const tired = await post(url, { action: 'refresh' });
      assert.equal(tired.status, 429, '15 秒內不能再按（一分鐘最多 4 次，所以模型的花費有上限）');
      assert.equal(model.calls.length, 3);
    });
  });
  assert.ok(logs.some((l) => l.includes('"spirit":"central"') && l.includes('"phase":"write"')), '失敗照樣記一行');
});

test('runCentral：沒有 force 照舊（不 due 不寫）；force 不看 due 但看鎖；素材是空的 409 不記失敗', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  await pendingOnly(store, []);
  await store.set(KEY.central, JSON.stringify({ song: { title: '舊', lines: clone(SONG_C.lines), translation: 'x', rhyme: 'e' }, wordsUsed: [], reference: null, at: c.t, startedAt: c.t, n: 1 }));
  const model = fakeModel([fakeResponse(centralWire(SONG_A, ['透早', '雲']))]);
  const opts = { model, now: c.now, env: MIN2, log: () => {} };
  let out = await central.runCentral(store, opts);
  assert.equal(out.status, 200);
  assert.equal(out.body.generated, false);
  assert.equal(model.calls.length, 0);
  await store.set(KEY.lock, 'x', { nx: true, ex: 150 });
  out = await central.runCentral(store, Object.assign({ force: true }, opts));
  assert.equal(out.status, 202);
  await store.del(KEY.lock);
  out = await central.runCentral(store, Object.assign({ force: true }, opts));
  assert.equal(out.status, 200);
  assert.equal(out.body.generated, true);
  // 詞都被拿掉了：pending 與詞庫都空 → 409
  const s2 = createMemoryStore({ now: c.now });
  out = await central.runCentral(s2, Object.assign({ force: true }, opts));
  assert.equal(out.status, 409);
  assert.deepEqual(s2.keys(), []);
  // 投影端 40 個詞以外還有詞、但都不能用（readState 濾掉、素材也濾掉）
  const s3 = createMemoryStore({ now: c.now });
  await s3.lpush(KEY.words, JSON.stringify({ han: '幹', tailo: '', mandarin: '', at: 1 }));
  out = await central.runCentral(s3, Object.assign({ force: true }, opts));
  assert.equal(out.status, 409);
  assert.equal(s3.peek(KEY.lock), null);
  assert.equal(s3.peek(KEY.fail), null);
});

test('寫歌的時候撤下歌、拿掉詞：存檔前再讀一次——撤下的歌不會跟著 recent 回來；寫好的歌用到剛拿掉的詞就不放上去（放掉鎖、不記失敗）', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t - 60000);
  await pendingOnly(store, []);
  const cur = { song: { title: '壞歌', lines: clone(SONG_C.lines), translation: 'x', rhyme: 'e' }, wordsUsed: ['半暝'], reference: null, at: c.t - 5000, startedAt: c.t - 9000, n: 2 };
  const r1 = central.stageSong({ song: Object.assign(clone(SONG_C), { title: '舊壞歌' }), wordsUsed: ['數念'], reference: null, at: c.t - 60000 });
  const r2 = central.stageSong({ song: Object.assign(clone(SONG_C), { title: '好歌' }), wordsUsed: ['平安'], reference: null, at: c.t - 90000 });
  await store.set(KEY.central, JSON.stringify(cur));
  await store.set(KEY.recent, JSON.stringify([r1, r2]));
  const opts = { now: c.now, env: MIN2, log: () => {}, force: true };
  // 精靈寫到一半，工作人員撤下目前這首和之前的一首
  let model = fakeModel([async () => {
    assert.equal((await central.dropSong(store, cur.at)).where, 'current');
    assert.equal((await central.dropSong(store, r1.at)).where, 'recent');
    return fakeResponse(centralWire(SONG_A, ['透早', '雲']));
  }]);
  let out = await central.runCentral(store, Object.assign({ model }, opts));
  assert.equal(out.status, 200);
  assert.equal(JSON.parse(store.peek(KEY.central)).song.title, SONG_A.title);
  assert.deepEqual(JSON.parse(store.peek(KEY.recent)).map((x) => x.song.title), ['好歌'], '撤下的兩首沒有回來');
  assert.deepEqual(out.body.recent.map((x) => x.song.title), ['好歌']);
  assert.deepEqual(out.body.dropped, [r1.at, cur.at]);

  // 精靈寫到一半，工作人員拿掉「透早」，寫好的歌剛好用到它 → 不放上去
  const before = store.peek(KEY.central);
  c.add(60000);
  model = fakeModel([async () => {
    await central.removeWord(store, '數念', { now: c.t });
    return fakeResponse(centralWire(SONG_C, ['半暝', '數念']));
  }]);
  out = await central.runCentral(store, Object.assign({ model }, opts));
  assert.equal(out.status, 409);
  assert.deepEqual(out.body, { error: '寫好的歌用到剛拿掉的「數念」，沒有放上去；可以再按一次', code: 'removed_word' });
  assert.equal(store.peek(KEY.central), before, '目前的歌不變');
  assert.equal(store.peek(KEY.lock), null, '鎖放掉了');
  assert.equal(store.peek(KEY.fail), null, '不算失敗、不冷卻');
  // 投影端那條路（不是 force）：當作這次沒寫，200 generated:false
  c.add(60000);
  await store.lpush(KEY.pending, '平安');
  model = fakeModel([async () => {
    await central.removeWord(store, '半暝', { now: c.t });
    return fakeResponse(centralWire(SONG_C, ['半暝', '平安']));
  }]);
  out = await central.runCentral(store, Object.assign({}, opts, { model, force: false }));
  assert.equal(out.status, 200);
  assert.equal(out.body.generated, false);
  assert.equal(store.peek(KEY.central), before);
});

/* ------------------------------------------------------------------ */
/* 版面                                                                 */
/* ------------------------------------------------------------------ */

test('display：全螢幕／右半邊、黑色區塊 30–70、茶壺 0–120 分鐘（夾到範圍、取整數）；沒給的沿用目前的設定；v 一直變大；GET /api/central 設定過才帶 display、還是 3 個指令', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    let pub = await (await fetch(base + '/api/central')).json();
    assert.equal('display' in pub, false, '沒設定過就沒有 display');
    let state = await (await get(url)).json();
    assert.deepEqual(state.display, { mode: 'full', black: 50, pot: 3, v: 0 }, '後台看到預設值');

    for (const bad of [{}, { mode: 'left' }, { mode: 'half', black: 'abc' }, { mode: 'half', pot: '' }, { mode: 'half', black: [] }, { mode: 'half', pot: true }, { mode: 'half', black: '0x30' }, { mode: 'half', pot: '1e1' }]) {
      assert.equal((await post(url, Object.assign({ action: 'display' }, bad))).status, 400, JSON.stringify(bad));
    }
    let r = await post(url, { action: 'display', mode: 'half', black: 12, pot: 999.6 });
    assert.equal(r.status, 200);
    let body = await r.json();
    assert.deepEqual(body, { ok: true, display: { mode: 'half', black: 30, pot: 120, v: c.t } });
    r = await post(url, { action: 'display', mode: 'half', black: '42.4', pot: 0 });
    assert.deepEqual((await r.json()).display, { mode: 'half', black: 42, pot: 0, v: c.t + 1 }, '同一毫秒再設也比上次大');
    c.add(5000);
    r = await post(url, { action: 'display', mode: 'full' });
    assert.deepEqual((await r.json()).display, { mode: 'full', black: 42, pot: 0, v: c.t }, '沒給的沿用');

    const before = store.stats.commands;
    pub = await (await fetch(base + '/api/central')).json();
    assert.equal(store.stats.commands - before, 3, '還是 3 個 Redis 指令');
    assert.deepEqual(pub.display, { mode: 'full', black: 42, pot: 0, v: c.t });
    state = await (await get(url)).json();
    assert.deepEqual(state.display, pub.display);
    assert.deepEqual(state.log[0], { act: 'display', mode: 'full', black: 42, pot: 0, at: c.t });

    // 壞掉的值：投影端當沒有
    await store.set(KEY.display, '{"mode":"sideways"}');
    assert.equal('display' in (await (await fetch(base + '/api/central')).json()), false);
    await store.set(KEY.display, '{"mode":"half","black":99}');
    assert.deepEqual((await (await fetch(base + '/api/central')).json()).display, { mode: 'half', black: 70, pot: 3, v: 0 });
  });
});

/* ------------------------------------------------------------------ */
/* 以往的歌、狀態                                                       */
/* ------------------------------------------------------------------ */

test('songs：每一首寫好的歌都進 archive（投影端的 POST 也是），第 0 首就是目前這首；分頁；最後一頁補上 archive 之前的 history', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await seed(store, WORDS, c.t);
  // archive 開始記之前的歌（只有四句漢字）
  await store.lpush(KEY.history, JSON.stringify({ lines: ['甲', '乙', '丙', '丁'], at: c.t - 100000 }));
  const model = fakeModel([fakeResponse(centralWire(SONG_C, ['半暝', '數念', '平安'])), fakeResponse(centralWire(SONG_A, ['透早', '雲']))]);
  await quiet(async () => {
    await withServer(routes(store, c, { model }), async (base) => {
      const url = base + '/api/admin';
      assert.equal((await (await post(base + '/api/central', {})).json()).generated, true, '投影端寫的');
      c.add(1000);
      assert.equal((await post(url, { action: 'refresh' })).status, 200, '後台寫的');
      let r = await post(url, { action: 'songs' });
      let body = await r.json();
      assert.equal(body.archiveTotal, 2);
      assert.deepEqual(body.archive.map((s) => s.song.title), [SONG_A.title, SONG_C.title]);
      assert.equal(body.archive[0].at, JSON.parse(store.peek(KEY.central)).at, 'archive[0] 是目前這首');
      assert.deepEqual(Object.keys(body.archive[0]).sort(), ['at', 'n', 'reference', 'song', 'startedAt', 'wordsUsed']);
      assert.deepEqual(Object.keys(body.archive[0].song.lines[0]).sort(), ['han', 'tailo']);
      assert.deepEqual(body.history, [{ lines: ['甲', '乙', '丙', '丁'], at: c.t - 1000 - 100000 }], '最後一頁：比 archive 還早的');
      r = await post(url, { action: 'songs', offset: 0, limit: 1 });
      body = await r.json();
      assert.equal(body.archive.length, 1);
      assert.equal(body.history, undefined, '不是最後一頁');
      body = await (await post(url, { action: 'songs', offset: 1, limit: 1 })).json();
      assert.equal(body.archive[0].song.title, SONG_C.title);
      assert.equal(body.history.length, 1);
      body = await (await post(url, { action: 'songs', offset: 5, limit: 1 })).json();
      assert.deepEqual(body.archive, []);
      assert.equal(body.history.length, 1);
      for (const bad of [{ offset: -1 }, { limit: 0 }, { limit: 51 }, { offset: 1.5 }, { limit: '5' }]) {
        assert.equal((await post(url, Object.assign({ action: 'songs' }, bad))).status, 400, JSON.stringify(bad));
      }
    });
  });
});

test('saveCentral：archive 最多 500 首（LPUSH＋LTRIM 0 499，和存歌同一個 MULTI）', async () => {
  assert.equal(central.ARCHIVE_MAX, 500);
  const store = createMemoryStore();
  for (let i = 0; i < 502; i++) await store.lpush(KEY.archive, JSON.stringify({ i }));
  const next = { song: { title: '新', lines: clone(SONG_A.lines), translation: 't', rhyme: 'e' }, wordsUsed: [], reference: null, at: 9, startedAt: 8, n: 3 };
  const before = store.stats.log.length;
  await central.saveCentral(store, next, { prev: null, state: { recent: [] } });
  const cmds = store.stats.log.slice(before);
  assert.deepEqual(cmds, ['set', 'set', 'lpush', 'ltrim', 'lpush', 'ltrim', 'del']);
  const arch = store.peek(KEY.archive);
  assert.equal(arch.length, 500);
  assert.equal(JSON.parse(arch[0]).song.title, '新');
  assert.equal(JSON.parse(arch[0]).n, 3);
  assert.equal(JSON.parse(arch[0]).startedAt, 8);
});

test('GET /api/admin：狀態的形狀；next 照 solo；詞庫照詞合起來（次數、投影端那 40 個、工作人員給的）；9 個 Redis 指令（演唱者字卡的歌單多 1 個）', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  for (let i = 0; i < 45; i++) await central.addWord(store, { han: '詞' + cjk(i), tailo: 'sû', mandarin: '詞' }, c.t - 100000 + i);
  await central.addWord(store, WORDS[0], c.t - 50);
  await central.addWord(store, WORDS[0], c.t - 40);
  await pendingOnly(store, ['數念', '半暝', '雲']);
  await store.set(KEY.fail, JSON.stringify({ fails: 1, n: 1, at: c.t, until: c.t + 30000, blame: {}, solo: true }), { ex: 3600 });
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    assert.equal((await post(url, { action: 'add', words: '茶 平安' })).status, 200);
    const before = store.stats.commands;
    const r = await get(url);
    assert.equal(store.stats.commands - before, 9, '擋猜密碼 3（SET NX、INCR、MGET）＋狀態 5＋演唱者字卡的歌單 1（GET xb:sing）');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const s = await r.json();
    assert.deepEqual(Object.keys(s).sort(), ['display', 'dropped', 'due', 'dueAt', 'fail', 'fewWords', 'generating', 'held', 'log', 'next', 'now', 'pending', 'pendingMax',
      'recent', 'reset', 'rev', 'room', 'roomReserve', 'sing', 'song', 'top', 'total', 'wordMax', 'words'].sort());
    assert.deepEqual([s.sing.rev, s.sing.order.length], [0, 6], '歌單還沒存過：書上的六首（細節見 test/sing-api.test.js）');
    assert.equal(s.reset, null, '還沒清空重新開始過');
    assert.equal(s.now, c.t);
    assert.equal(s.song, null);
    assert.deepEqual(s.recent, []);
    assert.equal(s.generating, false);
    assert.equal(s.due, false, '冷卻中');
    assert.equal(s.dueAt, null, '還沒有歌：有詞就馬上寫，沒有 dueAt');
    assert.deepEqual(s.fail, { fails: 1, until: c.t + 30000, solo: true, cooldownS: 30 });
    assert.deepEqual(s.pending, ['數念', '半暝', '雲', '茶', '平安']);
    assert.deepEqual(s.next, ['數念'], 'solo：下一首只要求最舊的一個');
    assert.equal(s.room, 20, '30 − 留給觀眾的 5 − 已經排著的 5');
    assert.equal(s.pendingMax, 30);
    assert.deepEqual([s.roomReserve, s.wordMax, s.fewWords], [5, 4, 8]);
    assert.deepEqual(s.dropped, []);
    assert.equal(s.total, 49);
    const by = Object.fromEntries(s.words.map((w) => [w.han, w]));
    assert.deepEqual(s.words.slice(0, 2).map((w) => w.han), ['平安', '茶'], '新的在前（同一次給的，後加的在前）');
    assert.deepEqual(by['平安'], { han: '平安', tailo: by['平安'].tailo, count: 3, lastAt: c.t, onStage: true, staff: true, staffCount: 1, heldUntil: 0 });
    assert.deepEqual(s.held, [], '後台給的詞、以前的詞不用等');
    assert.equal(by['茶'].staff, true);
    assert.equal(by['詞' + cjk(44)].staff, false);
    assert.equal(by['詞' + cjk(44)].onStage, true);
    assert.equal(by['詞' + cjk(0)].onStage, false, '投影端只放最新 40 個');
    assert.equal(s.words.length, 47);
    assert.deepEqual(s.top[0], { han: '平安', count: 3 });
    assert.equal(s.top.length, 20);
    assert.equal(s.log.length, 1);
    assert.deepEqual(s.log[0], { act: 'add', words: ['茶', '平安'], at: c.t });
  });
});

test('GET /api/admin：dueAt＝投影端下一首最早什麼時候開始寫（上一首開始寫＋2 分鐘；SPIRIT_CENTRAL_GAP_S 可以改），和 due 同一條規則', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await central.addWord(store, WORDS[0], c.t - 60000);
  await store.set(KEY.central, JSON.stringify({ song: { title: '茶山', lines: [] }, wordsUsed: [], reference: null, at: c.t - 30000, startedAt: c.t - 50000, n: 1 }));
  await withServer(routes(store, c), async (base) => {
    const s = await (await get(base + '/api/admin')).json();
    assert.equal(s.dueAt, c.t - 50000 + 120000);
    assert.equal(s.due, false, '上一首 50 秒前才開始寫');
  });
  await withServer(routes(store, c, { admin: { env: Object.assign({}, ENV, { SPIRIT_CENTRAL_GAP_S: '45' }) } }), async (base) => {
    const s = await (await get(base + '/api/admin')).json();
    assert.equal(s.dueAt, c.t - 50000 + 45000);
    assert.equal(s.due, true);
  });
});

/* ------------------------------------------------------------------ */
/* 觀眾的詞先等 15 秒才上投影幕（2026-12 試玩：工作人員要來得及拿掉）      */
/* ------------------------------------------------------------------ */

const wordApiHold = require(path.join(ROOT, 'api', 'word.js'));

test('觀眾的詞：/api/word 送上來 → 後台馬上看得到（倒數、可以取消）；投影端 15 秒後才看得到（words、pending、total、due），GET 一樣 3 個指令', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const offerId = await central.saveOffer(store, WORDS.slice(0, 3), c.t);
  const r = routes(store, c);
  r['/api/word'] = wordApiHold.createHandler({ env: {}, store, now: c.now });
  await withServer(r, async (base) => {
    const sent = await fetch(base + '/api/word', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ offerId, index: 0 }) });
    assert.equal(sent.status, 200);
    const sb = await sent.json();
    assert.equal(sb.holdS, 15);
    const at = c.t;

    let before = store.stats.commands;
    let g = await (await fetch(base + '/api/central')).json();
    assert.equal(store.stats.commands - before, 3);
    assert.deepEqual(g.words, [], '還在等：投影端看不到');
    assert.deepEqual(g.pending, []);
    assert.equal(g.total, 0);
    assert.equal(g.due, false, '只有在等的詞不寫歌');
    assert.equal(g.nextAt, at + central.WORD_HOLD_MS, 'nextAt：什麼時候上投影幕（不帶是哪個詞）');

    const a = await (await get(base + '/api/admin')).json();
    assert.deepEqual(a.held, [{ han: '平安', at, showAt: at + 15000 }]);
    assert.equal(a.words[0].heldUntil, at + 15000);
    assert.equal(a.words[0].onStage, false);
    assert.deepEqual(a.pending, ['平安'], '後台的待寫列出全部（含在等的）');
    assert.deepEqual(a.next, [], '寫歌的順序只算看得到的');
    assert.equal(a.total, 0);

    c.add(14999);
    assert.deepEqual((await (await fetch(base + '/api/central')).json()).words, []);
    c.add(1);
    before = store.stats.commands;
    g = await (await fetch(base + '/api/central')).json();
    assert.equal(store.stats.commands - before, 3);
    assert.deepEqual(g.words.map((w) => w.han), ['平安']);
    assert.deepEqual(g.pending, ['平安']);
    assert.equal(g.total, 1);
    assert.equal(g.due, true);
    assert.ok(!('nextAt' in g));
    const a2 = await (await get(base + '/api/admin')).json();
    assert.deepEqual(a2.held, []);
    assert.equal(a2.words[0].heldUntil, 0);
    assert.equal(a2.words[0].onStage, true);
  });
});

test('後台給的詞、以前沒有 showAt 的詞馬上看得到；寫歌的素材與一定要用的詞不含還在等的', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await central.addWord(store, WORDS[0], c.t - 60000);                     // 以前的詞（沒有 showAt）
  await central.addStaffWords(store, '雲', c.t);                            // 後台給的
  await central.addWord(store, WORDS[1], c.t, { holdMs: central.WORD_HOLD_MS });  // 觀眾剛送的：數念
  const s = await central.readState(store, c.t);
  assert.deepEqual(s.words.map((w) => w.han), ['雲', '平安']);
  assert.deepEqual(s.pending, ['平安', '雲']);
  assert.equal(s.total, 2);
  const ctx = await central.prepareCentral(store, c.t + 5000);
  assert.deepEqual(ctx.required, ['平安', '雲']);
  assert.ok(!ctx.material.some((m) => m.han === '數念'), '素材不含還在等的詞');
  const later = await central.prepareCentral(store, c.t + 15000);
  assert.deepEqual(later.required, ['平安', '雲', '數念']);
  assert.ok(later.material.some((m) => m.han === '數念'));
});

test('取消（cancel）：只拿掉還在等的那幾筆——詞庫、待寫、次數、累計數都回到沒送過的樣子，詞庫版本加一；已經上去的 409；更早送過的同一個詞留著', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await central.addWord(store, { han: '茶', tailo: 'tê', mandarin: '茶' }, c.t - 60000, { holdMs: 15000 });   // 一分鐘前送的：已經上去了
  await central.addWord(store, { han: '霧', tailo: 'bū', mandarin: '霧' }, c.t - 30000, { holdMs: 15000 });
  const before = { words: store.peek(KEY.words).slice(), pending: store.peek(KEY.pending).slice(), total: store.peek(KEY.total), freq: [...store.peek(KEY.freq)] };
  await central.addWord(store, { han: '茶', tailo: 'tê', mandarin: '茶' }, c.t, { holdMs: 15000 });            // 又送一次茶：還在等
  await central.addWord(store, { han: '幹部', tailo: 'kàn-pōo', mandarin: '幹部' }, c.t, { holdMs: 15000 });
  const rev = Number(store.peek(KEY.rev));
  await withServer(routes(store, c), async (base) => {
    c.add(5000);
    let r = await post(base + '/api/admin', { action: 'cancel', word: '幹部' });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, word: '幹部', cancelled: 1, total: 3 });
    r = await post(base + '/api/admin', { action: 'cancel', word: '茶' });
    assert.equal((await r.json()).cancelled, 1);
    assert.deepEqual(store.peek(KEY.words), before.words, '詞庫回到沒送過的樣子');
    assert.deepEqual(store.peek(KEY.pending), before.pending, '待寫只拿掉最新的那一筆茶（更早的那一筆留著）');
    assert.equal(store.peek(KEY.total), before.total);
    assert.deepEqual([...store.peek(KEY.freq)], before.freq);
    assert.equal(Number(store.peek(KEY.rev)), rev + 2);
    c.add(20000);
    const g = await (await fetch(base + '/api/central')).json();
    assert.ok(!g.words.some((w) => w.han === '幹部'));
    assert.equal(g.words.filter((w) => w.han === '茶').length, 1);
    const late = await post(base + '/api/admin', { action: 'cancel', word: '霧' });
    assert.equal(late.status, 409);
    assert.deepEqual(await late.json(), { error: '已經上投影幕了，要拿掉請按「拿掉」' });
    const log = (await (await get(base + '/api/admin')).json()).log;
    assert.ok(log.some((l) => l.act === 'cancel' && l.words[0] === '幹部'));
  });
});

test('拿掉（remove）還在等的詞：累計數也扣掉（DECRBY）；記憶體 store 的 decrby', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await central.addWord(store, WORDS[0], c.t - 60000, { holdMs: 15000 });
  await central.addWord(store, WORDS[0], c.t, { holdMs: 15000 });
  assert.equal(store.peek(KEY.total), '2');
  const r = await central.removeWord(store, '平安', { now: c.t + 1000 });
  assert.equal(r.held, 1);
  assert.equal(store.peek(KEY.total), '1', '還在等的那一筆像沒送過；已經上去的照舊算');
  assert.equal(await store.decrby('x', 3), -3);
});

/* ------------------------------------------------------------------ */
/* 清空重新開始（2026-12-05 使用者：「然後看能不能有幫我清掉歷史紀錄的鈕 不然這些都舊的」）   */
/* ------------------------------------------------------------------ */

/** 一場活動用過的樣子：詞庫（觀眾＋工作人員）、目前的歌、輪流的、history、archive（n 首）、撤下、寫失敗、拿掉的詞、版面、後台紀錄 */
async function usedEvent(store, c, archiveN) {
  await seed(store, WORDS, c.t - 600000);
  await central.addStaffWords(store, '茶 霧', c.t - 500000);
  const cur = { song: { title: '目前', lines: clone(SONG_A.lines), translation: 'x', rhyme: 'e' }, wordsUsed: ['透早'], reference: null, at: c.t - 5000, startedAt: c.t - 9000, n: archiveN };
  const r1 = central.stageSong({ song: clone(SONG_C), wordsUsed: ['半暝'], reference: null, at: c.t - 60000 });
  await store.set(KEY.central, JSON.stringify(cur));
  await store.set(KEY.recent, JSON.stringify([r1]));
  for (let i = 0; i < archiveN; i++) {
    const s = Object.assign(central.stageSong({ song: Object.assign(clone(SONG_C), { title: '第' + i }), wordsUsed: [], reference: null, at: c.t - 900000 + i * 1000 }), { n: i + 1, startedAt: 0 });
    await store.lpush(KEY.archive, JSON.stringify(s));
    await store.lpush(KEY.history, JSON.stringify({ lines: s.song.lines.map((l) => l.han), at: s.at }));
  }
  await store.ltrim(KEY.history, 0, central.HISTORY_MAX - 1);
  await store.set(KEY.dropped, JSON.stringify([c.t - 120000]));
  await store.set(KEY.fail, JSON.stringify({ fails: 1, n: 3, at: c.t, until: c.t + 30000, blame: {}, solo: false }), { ex: 3600 });
  await store.set(KEY.removed, JSON.stringify([{ han: '壞', at: c.t - 1000 }]));
  await central.saveDisplay(store, { mode: 'half', black: 70, pot: 3 }, c.t - 300000);
  return { cur, r1 };
}

test('reset：要密碼；要勾至少一項、要打「清空」（不然 400，什麼都不動）；先備份（30 天）再清；詞庫版本加一；版面與紀錄不動；投影端看到空的與 reset', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await usedEvent(store, c, 250);
  const before = Object.fromEntries([KEY.central, KEY.recent, KEY.dropped, KEY.fail, KEY.total, KEY.rev].map((k) => [k, store.peek(k)]));
  const removed = store.peek(KEY.removed);
  const lists = Object.fromEntries([KEY.archive, KEY.history, KEY.words, KEY.pending].map((k) => [k, clone(store.peek(k))]));
  const freq = await store.ztop(KEY.freq, 100);
  const display = store.peek(KEY.display);
  const logBefore = clone(store.peek(KEY.adminLog));
  const keysBefore = store.keys().sort();
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    const ok = { action: 'reset', songs: true, words: true, confirm: '清空' };
    assert.equal((await post(url, ok, { key: null })).status, 401, '沒帶密碼');
    assert.equal((await post(url, ok, { key: 'wrong-key-wrong' })).status, 401, '密碼不對');
    const bad = [
      [{ confirm: undefined }, '請在框裡打「清空」兩個字再按'],
      [{ confirm: '清除' }, '請在框裡打「清空」兩個字再按'],
      [{ confirm: '清 空' }, '請在框裡打「清空」兩個字再按'],
      [{ confirm: ['清空'] }, '請在框裡打「清空」兩個字再按'],
      [{ songs: false, words: false }, '請至少勾一項要清空的'],
      [{ songs: undefined, words: undefined }, '請至少勾一項要清空的'],
      [{ songs: 'yes' }, '請求的格式不對'],
      [{ words: 1 }, '請求的格式不對'],
    ];
    for (const [change, error] of bad) {
      const r = await post(url, Object.assign({}, ok, change));
      assert.equal(r.status, 400, JSON.stringify(change));
      assert.deepEqual(await r.json(), { error });
    }
    assert.equal(store.peek(KEY.adminReset), null, '沒過檢查的不拿 60 秒鎖');
    assert.deepEqual(store.keys().filter((k) => !k.startsWith('xb:admin:try') && !k.startsWith('xb:admin:bad')).sort(),
      keysBefore.filter((k) => !k.startsWith('xb:admin:try')).sort(), '什麼都沒動');

    const lines = await quiet(async () => {
      const r = await post(url, Object.assign({}, ok, { confirm: ' 清空 ' }));
      assert.equal(r.status, 200, '頭尾空白不算');
      const body = await r.json();
      assert.equal(body.ok, true);
      assert.equal(body.songs, true);
      assert.equal(body.words, true);
      assert.deepEqual(body.n, { songs: 250, onStage: 2, words: 7, entries: 7, total: 7 });
      assert.equal(body.at, c.t);
      assert.equal(body.backup.until, c.t + 30 * 24 * 3600 * 1000);
      assert.match(body.backup.id, new RegExp('^' + c.t + '-[0-9a-f]{6}$'));
      assert.equal(body.rev, Number(before[KEY.rev]) + 1, '詞庫版本加一（不歸零）');
      const id = body.backup.id;

      // 清掉的
      for (const k of [KEY.central, KEY.recent, KEY.history, KEY.archive, KEY.dropped, KEY.fail, KEY.words, KEY.total, KEY.freq, KEY.pending]) {
        assert.equal(store.peek(k), null, k + ' 清掉了');
      }
      // 不動的
      assert.equal(store.peek(KEY.display), display, '版面不動');
      assert.equal(store.peek(KEY.removed), removed, '剛拿掉的詞（2 小時內不能再送）留著，清空以後也送不進來');
      assert.equal(store.peek(KEY.lock), null, '清空時拿的生成鎖放掉了');
      assert.equal(Number(store.peek(KEY.rev)), Number(before[KEY.rev]) + 1);
      const log = store.peek(KEY.adminLog);
      assert.deepEqual(log.slice(1), logBefore, '紀錄只多一筆');
      assert.deepEqual(JSON.parse(log[0]), { act: 'reset', songs: true, words: true, n: body.n, backup: id, at: c.t });
      assert.ok(!/茶|霧|平安|透早/.test(log[0]), '紀錄裡沒有詞');
      assert.deepEqual(JSON.parse(store.peek(KEY.reset)), { at: c.t, songsAt: c.t, wordsAt: c.t, backup: id });
      assert.equal(store.ttl(KEY.adminReset), 60, '全部工作人員共用的 60 秒鎖');

      // 備份：30 天；清單照原本的順序；字串原樣
      const TTL = 30 * 24 * 3600;
      const meta = JSON.parse(store.peek(KEY.backup(id)));
      assert.equal(store.ttl(KEY.backup(id)), TTL);
      assert.deepEqual({ id: meta.id, at: meta.at, songs: meta.songs, words: meta.words }, { id, at: c.t, songs: true, words: true });
      assert.deepEqual(meta.strings, before);
      for (const [k, v] of Object.entries(lists)) {
        assert.deepEqual(store.peek(KEY.backup(id, k)), v, k + ' 的備份');
        assert.equal(store.ttl(KEY.backup(id, k)), TTL);
        assert.equal(meta.lists[k], v.length);
      }
      assert.equal(lists[KEY.archive].length, 250);
      assert.deepEqual(JSON.parse(store.peek(KEY.backup(id, KEY.freq))), freq.map((x) => [x.member, x.score]));
      assert.equal(store.ttl(KEY.backup(id, KEY.freq)), TTL);
      assert.equal(meta.wordfreq, freq.length);
    });
    assert.ok(lines.some((l) => /"action":"reset"/.test(l)));
    assert.ok(!lines.some((l) => /清空|茶|霧/.test(l)), 'log 裡沒有詞');

    // 投影端：空的；帶 reset；還是 3 個指令
    const n0 = store.stats.commands;
    const pub = await (await fetch(base + '/api/central')).json();
    assert.equal(store.stats.commands - n0, 3, 'GET /api/central 還是 3 個 Redis 指令');
    assert.equal(pub.song, null);
    assert.deepEqual([pub.recent, pub.words, pub.pending, pub.total, pub.due], [[], [], [], 0, false]);
    assert.deepEqual(pub.reset, { at: c.t, songsAt: c.t, wordsAt: c.t }, '投影端看得到清空的時間（不帶備份的 id）');
    assert.equal(pub.display.mode, 'half', '版面照舊');
    assert.ok(!('dropped' in pub));
    // 後台：以往的歌、詞庫都是空的；上次清空
    const st = await (await get(url)).json();
    assert.deepEqual([st.song, st.recent, st.words, st.pending, st.top, st.total], [null, [], [], [], [], 0]);
    assert.deepEqual(st.reset, { at: c.t, songsAt: c.t, wordsAt: c.t, backup: JSON.parse(store.peek(KEY.reset)).backup });
    assert.deepEqual(await (await post(url, { action: 'songs' })).json(), { ok: true, archive: [], archiveTotal: 0, history: [] });

    // 60 秒內再按 → 429（兩個人同時按只會清一次）；60 秒後可以
    let r = await post(url, ok);
    assert.equal(r.status, 429);
    assert.deepEqual(await r.json(), { error: '剛剛才清空過，等一分鐘再按' });
    c.add(61000);
    await central.addWord(store, WORDS[0], c.t);
    await quiet(async () => { r = await post(url, Object.assign({}, ok, { songs: false })); });
    assert.equal(r.status, 200);
    const again = await r.json();
    assert.deepEqual(again.n, { words: 1, entries: 1, total: 1 });
    assert.deepEqual(JSON.parse(store.peek(KEY.reset)), { at: c.t, songsAt: c.t - 61000, wordsAt: c.t, backup: again.backup.id }, '只清詞：歌的時間沿用上一次');
    assert.ok(store.peek(KEY.backup(again.backup.id)), '每一次都有自己的備份');
  });
});

test('reset：只清歌（詞庫、累計數、待寫都留著，投影端馬上可以再寫）／只清詞（歌留著）；備份只備要清的；archive 的備份分段送（每段 ≤ 100 筆）', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const { cur, r1 } = await usedEvent(store, c, 230);
  await pendingOnly(store, ['雲', '茶']);
  const words = clone(store.peek(KEY.words));
  const archive = clone(store.peek(KEY.archive));
  const n0 = store.stats.log.length;
  const out = await central.resetCentral(store, { songs: true, words: false }, { now: c.now });
  const cmds = store.stats.log.slice(n0);
  assert.equal(cmds.filter((x) => x === 'rpush').length, 3 + 1, 'archive 230 首分 3 段（100、100、30），history 50 首 1 段');
  assert.deepEqual(out.n, { songs: 230, onStage: 2 });
  for (const k of [KEY.central, KEY.recent, KEY.history, KEY.archive, KEY.dropped, KEY.fail]) assert.equal(store.peek(k), null, k);
  assert.deepEqual(store.peek(KEY.words), words, '詞庫留著');
  assert.equal(store.peek(KEY.total), '7');
  assert.deepEqual(store.peek(KEY.pending), ['茶', '雲']);
  assert.ok(store.peek(KEY.removed), '拿掉的詞的紀錄留著（只清歌）');
  const id = out.backup.id;
  assert.deepEqual(store.peek(KEY.backup(id, KEY.archive)), archive);
  assert.equal(store.peek(KEY.backup(id, KEY.words)), null, '只備份要清的');
  assert.equal(store.peek(KEY.backup(id, KEY.freq)), null);
  const meta = JSON.parse(store.peek(KEY.backup(id)));
  assert.deepEqual(Object.keys(meta.strings).sort(), [KEY.central, KEY.dropped, KEY.fail, KEY.recent, KEY.rev].sort());
  assert.equal(JSON.parse(meta.strings[KEY.central]).at, cur.at);
  assert.equal(JSON.parse(meta.strings[KEY.recent])[0].at, r1.at);
  assert.deepEqual(JSON.parse(store.peek(KEY.reset)), { at: c.t, songsAt: c.t, wordsAt: 0, backup: id });
  const state = await central.readState(store, c.t);
  assert.equal(central.isDue(state, c.t), true, '沒有歌、還有詞：投影端馬上寫一首新的');

  // 只清詞：歌留著
  c.add(1000);
  await store.set(KEY.central, JSON.stringify(cur));
  const w = await central.resetCentral(store, { words: true }, { now: c.now });
  assert.deepEqual(w.n, { words: 7, entries: 7, total: 7 });
  assert.equal(JSON.parse(store.peek(KEY.central)).at, cur.at, '歌留著');
  for (const k of [KEY.words, KEY.total, KEY.freq, KEY.pending]) assert.equal(store.peek(k), null, k);
  assert.ok(store.peek(KEY.removed), '只清詞：剛拿掉的詞的紀錄也留著');
  assert.deepEqual(JSON.parse(store.peek(KEY.reset)), { at: c.t, songsAt: c.t - 1000, wordsAt: c.t, backup: w.backup.id });
  assert.equal(store.peek(KEY.backup(w.backup.id, KEY.archive)), null);
  assert.equal(JSON.parse(store.peek(KEY.backup(w.backup.id, KEY.freq))).length, 7);
  await assert.rejects(central.resetCentral(store, {}, { now: c.now }), /沒有要清空的/);
  // 同一毫秒又清一次：時間照樣往前走（投影端才分得出是新的一次）
  const again = await central.resetCentral(store, { words: true }, { now: c.now });
  assert.equal(again.at, c.t + 1);
  assert.equal(central.BACKUP_CHUNK.values, 100);
});

test('reset：投影幕正在寫歌（生成鎖在）→ 409，什麼都不動、不備份，60 秒鎖放掉（寫好馬上可以清）；寫到一半剛好清空 → 寫好的這首不放上去，舊歌不會跟著 recent 回來', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await usedEvent(store, c, 3);
  await store.set(KEY.lock, '1', { nx: true, ex: 150 });
  const keys = store.keys().sort();
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    const r = await post(url, { action: 'reset', songs: true, words: false, confirm: '清空' });
    assert.equal(r.status, 409);
    assert.deepEqual(await r.json(), { error: '投影幕正在寫歌，寫好再清' });
    assert.deepEqual(store.keys().filter((k) => !k.startsWith('xb:admin:try')).sort(), keys, '什麼都沒動，沒有備份');
    assert.equal(store.peek(KEY.lock), '1', '鎖不碰');
    assert.equal(store.peek(KEY.adminReset), null, '60 秒鎖放掉了');
    await store.del(KEY.lock);
    await quiet(async () => {
      assert.equal((await post(url, { action: 'reset', songs: true, words: false, confirm: '清空' })).status, 200, '寫好了馬上可以清');
    });
  });

  // 寫到一半剛好清空（清空讀狀態時鎖還沒拿：模擬成精靈寫的時候清空）：寫好的這首不放上去
  const s2 = createMemoryStore({ now: c.now });
  c.add(60000);
  await usedEvent(s2, c, 3);
  await pendingOnly(s2, []);
  const opts = { now: c.now, env: MIN2, log: () => {}, force: true };
  let model = fakeModel([async () => {
    c.add(3000);
    const lock = s2.peek(KEY.lock);
    await s2.del(KEY.lock);
    await central.resetCentral(s2, { songs: true, words: false }, { now: c.now });
    await s2.set(KEY.lock, lock);
    c.add(3000);
    return fakeResponse(centralWire(SONG_A, ['透早', '雲']));
  }]);
  let out = await central.runCentral(s2, Object.assign({ model }, opts));
  assert.equal(out.status, 409);
  assert.deepEqual(out.body, { error: '寫歌的時候剛好清空重新開始了，這首沒有放上去；可以再按一次', code: 'reset' });
  for (const k of [KEY.central, KEY.recent, KEY.archive, KEY.history]) assert.equal(s2.peek(k), null, k + ' 沒有被寫回去');
  assert.equal(s2.peek(KEY.lock), null, '鎖放掉了');
  assert.equal(s2.peek(KEY.fail), null, '不算失敗、不冷卻');
  // 投影端那條路（不是 force）：200 generated:false，帶清空後的狀態
  c.add(60000);
  await s2.lpush(KEY.pending, '雲');
  model = fakeModel([async () => {
    const lock = s2.peek(KEY.lock);
    await s2.del(KEY.lock);
    await central.resetCentral(s2, { songs: true, words: true }, { now: c.now });
    await s2.set(KEY.lock, lock);
    return fakeResponse(centralWire(SONG_A, ['透早', '雲']));
  }]);
  out = await central.runCentral(s2, Object.assign({}, opts, { model, force: false }));
  assert.equal(out.status, 200);
  assert.equal(out.body.generated, false);
  assert.deepEqual([out.body.song, out.body.recent, out.body.words, out.body.total], [null, [], [], 0]);
  assert.equal(out.body.reset.at, c.t);
  assert.equal(s2.peek(KEY.central), null);
  // 清空以後才開始寫的照常放上去
  c.add(1000);
  await seed(s2, WORDS, c.t);
  await pendingOnly(s2, []);
  model = fakeModel([fakeResponse(centralWire(SONG_A, ['透早', '雲']))]);
  out = await central.runCentral(s2, Object.assign({ model }, opts));
  assert.equal(out.status, 200);
  assert.equal(out.body.song.title, SONG_A.title);
  assert.deepEqual(out.body.recent, [], '清掉的舊歌沒有回來');
  assert.equal(s2.peek(KEY.archive).length, 1);
});

/** 讓 store 的某一個 batch 停在送出去以前（模擬 Redis 請求還在路上）：hit(cmds) 為 true 的那一次先跑 during() 再送 */
function holdBatch(store, hit, during) {
  const orig = store.batch;
  store.batch = async (cmds, o) => {
    if (hit(cmds)) { store.batch = orig; await during(); }
    return orig.call(store, cmds, o);
  };
}
const isResetMulti = (cmds) => cmds.some((x) => x[0] === 'set' && x[1] === KEY.reset);

test('reset（2026-12-05 檢查）：清空時拿著生成鎖——清到一半投影端、後台請寫歌只拿到 202，清完放掉；清空出錯也放掉鎖', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await usedEvent(store, c, 3);
  const opts = { now: c.now, env: MIN2, log: () => {} };
  let during = null;
  holdBatch(store, isResetMulti, async () => {
    assert.equal(store.peek(KEY.lock), 'reset', '清空時拿著生成鎖');
    const model = fakeModel([fakeResponse(centralWire(SONG_A, ['透早', '雲']))]);
    during = await central.runCentral(store, Object.assign({ model, force: true }, opts));
    assert.equal(model.calls.length, 0, '沒有請精靈寫');
  });
  await central.resetCentral(store, { songs: true, words: false }, { now: c.now });
  assert.deepEqual(during, { status: 202, body: { generating: true } });
  assert.equal(store.peek(KEY.lock), null, '清完放掉');
  for (const k of [KEY.central, KEY.recent, KEY.archive]) assert.equal(store.peek(k), null, k);
  // 備份寫到一半出錯：什麼都沒刪，鎖放掉
  c.add(1000);
  await usedEvent(store, c, 3);
  holdBatch(store, (cmds) => cmds.some((x) => x[0] === 'rpush'), async () => { throw new Error('upstash down'); });
  await assert.rejects(central.resetCentral(store, { songs: true, words: true }, { now: c.now }), /upstash down/);
  assert.equal(store.peek(KEY.lock), null, '出錯也放掉鎖');
  assert.ok(store.peek(KEY.central), '還沒刪');
});

test('reset（2026-12-05 檢查）：寫歌讀素材時還沒清空、存檔時已經清空 → 不放上去，就算兩台機器的時鐘不一樣（比的是哪一次清空，不比時間）', async () => {
  const c = clock();
  const opts = { now: c.now, env: MIN2, log: () => {}, force: true };
  // 寫歌那台的時鐘比後台快 10 秒：清空的 at 比開始寫的時間早，以前的比法（at >= startedAt）會讓這首放上去
  for (const skew of [0, 10000]) {
    const store = createMemoryStore({ now: c.now });
    await usedEvent(store, c, 3);
    await pendingOnly(store, []);
    const model = fakeModel([async () => {
      const lock = store.peek(KEY.lock);
      await store.del(KEY.lock);   // 鎖過期了還在寫
      await central.resetCentral(store, { songs: true, words: false }, { now: () => c.t - skew });
      await store.set(KEY.lock, lock);
      return fakeResponse(centralWire(SONG_A, ['透早', '雲']));
    }]);
    const out = await central.runCentral(store, Object.assign({ model }, opts));
    assert.equal(out.status, 409, 'skew ' + skew);
    assert.equal(out.body.code, 'reset');
    for (const k of [KEY.central, KEY.recent, KEY.archive, KEY.history]) assert.equal(store.peek(k), null, k + ' 沒有被寫回去（skew ' + skew + '）');
    c.add(120000);
  }
  // 清空的 MULTI 還在路上時，寫歌那一端已經讀完存檔前的那一次：清空的 MULTI 後到，照樣全部清掉（舊歌不會留下來）
  const store = createMemoryStore({ now: c.now });
  await usedEvent(store, c, 3);
  await store.del(KEY.lock);
  let wrote = null;
  holdBatch(store, isResetMulti, async () => {
    // 這時鎖在清空手上：寫歌拿不到鎖
    const model = fakeModel([fakeResponse(centralWire(SONG_A, ['透早', '雲']))]);
    wrote = await central.runCentral(store, Object.assign({ model }, opts));
  });
  await central.resetCentral(store, { songs: true, words: false }, { now: c.now });
  assert.equal(wrote.status, 202);
  assert.equal(store.peek(KEY.central), null);
  assert.equal(store.peek(KEY.recent), null);
});

test('reset（2026-12-05 檢查）：寫歌時清空了、精靈又剛好寫失敗 → 不記寫失敗（清掉的失敗次數、怪過的詞不會回來），只放鎖', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await usedEvent(store, c, 3);
  await store.del(KEY.fail);
  await store.set(KEY.fail, JSON.stringify({ fails: 3, n: 3, at: c.t - 600000, until: c.t - 1, blame: { 茶: 1 }, solo: true }), { ex: 3600 });
  const lines = [];
  const model = fakeModel([async () => {
    const lock = store.peek(KEY.lock);
    await store.del(KEY.lock);
    await central.resetCentral(store, { songs: true, words: false }, { now: c.now });
    await store.set(KEY.lock, lock);
    throw Object.assign(new Error('rate limited'), { status: 429 });
  }]);
  const out = await central.runCentral(store, { model, now: c.now, env: MIN2, log: (l) => lines.push(l), force: true });
  assert.equal(out.status, 500);
  assert.equal(out.cooldownS, undefined, '不冷卻');
  assert.equal(store.peek(KEY.fail), null, '清空清掉的寫失敗紀錄沒有回來');
  assert.equal(store.peek(KEY.lock), null, '鎖放掉了');
  assert.ok(lines.some((l) => JSON.parse(l).reset === true));
  // 沒有清空時照舊記失敗
  const model2 = fakeModel([async () => { throw Object.assign(new Error('rate limited'), { status: 429 }); }]);
  await central.addWord(store, WORDS[0], c.t);
  const out2 = await central.runCentral(store, { model: model2, now: c.now, env: MIN2, log: () => {}, force: true });
  assert.equal(out2.status, 500);
  assert.ok(store.peek(KEY.fail), '照舊記失敗');
});

test('reset（2026-12-05 檢查）：次數超過 1 萬個詞時備份只留前 1 萬個，目錄裡標 wordfreqTruncated', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await central.addWord(store, WORDS[0], c.t);
  const out = await central.resetCentral(store, { words: true }, { now: c.now });
  assert.equal(JSON.parse(store.peek(KEY.backup(out.backup.id))).wordfreqTruncated, undefined, '沒超過就不標');
  const s2 = createMemoryStore({ now: c.now });
  for (let i = 0; i < 10001; i++) await s2.zincrby(KEY.freq, 1, 'w' + i);
  const o2 = await central.resetCentral(s2, { words: true }, { now: c.now });
  const meta = JSON.parse(s2.peek(KEY.backup(o2.backup.id)));
  assert.equal(meta.wordfreq, 10000);
  assert.equal(meta.wordfreqTruncated, true);
});
