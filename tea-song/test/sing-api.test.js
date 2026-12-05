/*
 * 演唱者字卡（/sing）的歌單：lib/spirit/sing.js、GET /api/sing、後台的 sing_* 動作（CENTRAL-SPEC.md「演唱者字卡的歌單」）
 * 執行：node --test test/sing-api.test.js
 *
 * store 用記憶體版、時鐘可以撥快；不連網、不連 Redis、不叫模型。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const lib = (f) => require(path.join(ROOT, 'lib', 'spirit', f));
const sing = lib('sing.js');
const central = lib('central.js');
const { createMemoryStore } = lib('store.js');
const BOOK = require(path.join(ROOT, 'js', 'sing-songs.js'));
const singApi = require(path.join(ROOT, 'api', 'sing.js'));
const adminApi = require(path.join(ROOT, 'api', 'admin.js'));

const { KEY } = central;
const ADMIN_KEY = 'test-admin-key-123';
const ENV = { SPIRIT_ADMIN_KEY: ADMIN_KEY };
const BOOK_KEYS = ['book:B01', 'book:B02', 'book:B03', 'book:B04', 'book:B05', 'book:B06'];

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
function call(url, method, body, opts) {
  const o = opts || {};
  const headers = { 'x-forwarded-for': o.ip || '203.0.113.9' };
  const key = o.key === undefined ? ADMIN_KEY : o.key;
  if (key !== null) headers['x-admin-key'] = key;
  if (method === 'POST') headers['content-type'] = 'application/json';
  return fetch(url, { method, headers, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body || {})) : undefined });
}
const get = (url, opts) => call(url, 'GET', null, opts);
const post = (url, body, opts) => call(url, 'POST', body, opts);
function routes(store, c) {
  return {
    '/api/admin': adminApi.createHandler({ env: ENV, store, now: c.now, model: async () => { throw new Error('不叫模型'); } }),
    '/api/sing': singApi.createHandler({ store, now: c.now }),
  };
}
const keysOf = (body) => body.items.map((x) => x.key);

/** 一首合格的自己的歌（四句；第二句有襯字） */
const MINE = {
  title: '茶山的歌',
  role: '妹',
  lines: [
    { han: '透早起來去挽茶', tailo: 'Thàu-tsá khí-lâi khì bán tê' },
    { han: '茶山（是）霧罩白紗', tailo: 'Tê-suann (sī) bū tà pe̍h se' },
    { han: '阿兄唱歌予娘聽', tailo: 'A-hiann tshiùnn-kua hōo niû thiann' },
    { han: '歡喜挽甲日落山', tailo: 'Huann-hí bán kah ji̍t lo̍h suann' },
  ],
  translation: '一早起來去採茶，茶山上霧像白紗。',
  notes: ['挽茶：採茶。', '予：給。'],
};

/** 投影幕的一首（central 的形狀） */
const STAGE = {
  song: {
    title: '透早的茶山',
    lines: [
      { han: '透早上山來挽茶', tailo: 'thàu tsá tsiūnn suann lâi bán tê', split: '透早／上山／來挽茶' },
      { han: '雲霧圍山若白紗', tailo: 'hûn bū uî suann ná pe̍h se', split: '' },
      { han: '心肝想欲講一下', tailo: 'sim kuann siūnn beh kóng tsi̍t ē', split: '' },
      { han: '歌聲送到你的家', tailo: 'kua siann sàng kàu lí ê ke', split: '' },
    ],
    translation: '一早上山採茶；雲霧像白紗圍著山；心裡想說一說；把歌聲送到你家。',
    rhyme: 'e',
  },
  wordsUsed: [{ han: '透早' }, '雲'],
  reference: { id: 'x', title: '參考歌' },
  at: 1_699_999_000_000,
};
async function putStage(store, entry, where) {
  const raw = JSON.stringify(entry);
  if (where === 'current') await store.set(KEY.central, raw);
  else if (where === 'recent') await store.set(KEY.recent, JSON.stringify([entry]));
  await store.lpush(KEY.archive, raw);
}

/* ------------------------------------------------------------------ */
/* 一格一音                                                             */
/* ------------------------------------------------------------------ */

test('一格一音：書上的六首都照規則（音節數＝格數－合音，襯字對到括號）；B06 的「今仔」合成一個音節', () => {
  for (const s of BOOK.SONGS) {
    const v = sing.validateSong(s);
    assert.deepEqual(v.problems, [], s.id);
    for (const l of s.lines) {
      const c = sing.cellsOf(l.han);
      const y = sing.syllablesOf(l.tailo);
      const a = sing.alignOf(c.cells, y.syllables, sing.joinOf(l.join));
      assert.ok(a.ok, s.id + ' ' + l.han);
    }
  }
  const b6 = BOOK.byId('book:B06').lines[0];
  const c = sing.cellsOf(b6.han).cells;
  assert.deepEqual(c.map((x) => x.ch).join(''), '講今仔日講歇睏穡無做');
  assert.deepEqual(c.map((x) => x.pad), [true, false, false, false, true, false, false, false, false, false]);
  const y = sing.syllablesOf(b6.tailo).syllables;
  assert.deepEqual(y.map((x) => x.text), ['kóng', 'Kiann', 'ji̍t', 'kóng', 'hioh', 'khùn', 'sit', 'bô', 'tsò']);
  const a = sing.alignOf(c, y, [1]);
  assert.deepEqual(a.map, [0, 1, 1, 2, 3, 4, 5, 6, 7, 8], '今、仔都配到 Kiann');
});

test('一格一音：標點不算格；半形括號換成全形、空白拿掉；台羅的全形括號換成半形；頭尾標點、輕聲 -- 都是分隔', () => {
  assert.equal(sing.normHan(' 茶山 (是) 好， '), '茶山（是）好，');
  assert.equal(sing.normTailo('  tê-suann  （sī）  hó, '), 'tê-suann (sī) hó,');
  assert.deepEqual(sing.cellsOf('茶山，（是）好！').cells.map((x) => x.ch + (x.pad ? '*' : '')), ['茶', '山', '是*', '好']);
  assert.deepEqual(sing.syllablesOf('Tê-suann, (sī) hó--ah!').syllables.map((x) => x.text + (x.pad ? '*' : '')), ['Tê', 'suann', 'sī*', 'hó', 'ah']);
  assert.equal(sing.cellsOf('（是好）').badPad, true, '一個括號只能一個字');
  assert.equal(sing.cellsOf('好）').badPad, true);
  assert.equal(sing.cellsOf('（，）').badPad, true);
  assert.equal(sing.cellsOf('茶a').bad, 'a');
  assert.equal(sing.syllablesOf('(sī').badPad, true);
  assert.equal(sing.syllablesOf('((sī))').badPad, true);
  assert.equal(sing.syllablesOf('tê qqq').bad, 'qqq');
  assert.deepEqual(sing.syllablesOf('Guá tīr kèr lír berh').syllables.length, 5, '泉腔的 ir、er 也認得（tailo-ext）');
});

/* ------------------------------------------------------------------ */
/* 檢查一首自己的歌                                                       */
/* ------------------------------------------------------------------ */

test('validateSong：合格的歌正規化好（空白、括號）；誰唱 哥／妹／不指定；注釋空的拿掉', () => {
  const v = sing.validateSong(Object.assign({}, MINE, {
    title: ' 茶山 的歌 ', role: '',
    lines: [{ han: '透早 起來去挽茶', tailo: ' Thàu-tsá   khí-lâi khì bán tê ' }, { han: '茶山(是)霧罩白紗', tailo: 'Tê-suann （sī） bū tà pe̍h se' }],
    notes: ['挽茶：採茶。', '  ', ''],
  }));
  assert.deepEqual(v.problems, []);
  assert.equal(v.song.title, '茶山的歌');
  assert.equal(v.song.role, null);
  assert.deepEqual(v.song.lines, [{ han: '透早起來去挽茶', tailo: 'Thàu-tsá khí-lâi khì bán tê' }, { han: '茶山（是）霧罩白紗', tailo: 'Tê-suann (sī) bū tà pe̍h se' }]);
  assert.deepEqual(v.song.notes, ['挽茶：採茶。']);
  assert.deepEqual(Object.keys(v.song).sort(), ['lines', 'notes', 'role', 'title', 'translation']);
  assert.equal(sing.validateSong(Object.assign({}, MINE, { role: '哥' })).song.role, '哥');
});

test('validateSong：每一種問題都有工作人員看得懂的中文原因，帶 field 與第幾句', () => {
  const one = (change) => sing.validateSong(Object.assign({}, MINE, change)).problems[0];
  const line = (han, tailo, extra) => one({ lines: [Object.assign({ han, tailo }, extra || {})] });
  assert.deepEqual(one({ title: '' }), { field: 'title', reason: '請寫歌名' });
  assert.equal(one({ title: '茶'.repeat(17) }).reason, '歌名最多 16 個字');
  assert.equal(one({ title: 'Tea 山' }).reason, '歌名只能寫漢字和標點');
  assert.equal(one({ role: '阿兄' }).reason, '誰唱只能選採茶姑娘、採茶阿兄或不指定');
  assert.equal(one({ lines: [] }).reason, '至少要有一句歌詞');
  assert.equal(one({ lines: Array(9).fill(MINE.lines[0]) }).reason, '一首最多 8 句');
  assert.deepEqual(line('', 'tê'), { field: 'han', reason: '第 1 句還沒寫漢字', line: 0 });
  assert.equal(line('茶山ok', 'tê suann').reason, '第 1 句只能寫漢字和標點（看到「o」）');
  assert.equal(line('茶（山山）', 'tê suann').reason, '第 1 句的襯字要寫成（是）這樣：一個括號裡剛好一個字');
  assert.equal(line('茶'.repeat(13), 'tê '.repeat(13)).reason, '第 1 句有 13 個字，最多 12 個（含襯字）');
  assert.equal(line('茶山', '').reason, '第 1 句還沒寫台羅');
  assert.equal(line('茶山', 'tê qwrt').reason, '第 1 句的台羅「qwrt」拼法不對（例：tsit、bô、tê-suann）');
  assert.deepEqual(line('茶山好', 'tê suann'), { field: 'tailo', reason: '第 1 句有 3 個字（含襯字），台羅有 2 個音節：一個字配一個音節，要一樣多', line: 0 });
  assert.equal(line('茶（是）山', 'tê sī suann').reason, '第 1 句的襯字（是）在台羅也要用括號，例如 (sī)');
  assert.equal(line('茶是山', 'tê (sī) suann').reason, '第 1 句的台羅「sī」有括號，但對到的「是」不是襯字：漢字那邊也要用括號');
  assert.equal(line('今仔日', 'Kiann-ji̍t').reason, '第 1 句有 3 個字（含襯字），台羅有 2 個音節：一個字配一個音節，要一樣多');
  assert.equal(line('今仔日', 'Kiann ji̍t tsit', { join: [0] }).reason, '第 1 句有 3 個字（含襯字），台羅有 3 個音節：一個字配一個音節，要一樣多（合音 1 組，所以要 2 個）');
  assert.equal(sing.validateSong(Object.assign({}, MINE, { lines: [{ han: '今仔日', tailo: 'Kiann-ji̍t', join: [0] }] })).problems.length, 0, '合音：今仔共用 Kiann');
  assert.deepEqual(sing.validateSong(Object.assign({}, MINE, { lines: [{ han: '今仔日', tailo: 'Kiann-ji̍t', join: [0, 0] }] })).song.lines[0].join, [0], '去重、排好');
  assert.equal(line('今仔日', 'Kiann', { join: [2] }).reason, '第 1 句的合音（join）位置不對', '最後一個字後面沒有字可以合');
  assert.equal(line('今仔日', 'Kiann', { join: [0, 1] }).reason, '第 1 句的合音（join）位置不對', '相連的兩組不行');
  assert.equal(line('今仔日', 'Kiann', { join: 'x' }).field, 'join');
  const second = sing.validateSong(Object.assign({}, MINE, { lines: [MINE.lines[0], { han: '茶山', tailo: 'tê' }] })).problems[0];
  assert.deepEqual(second, { field: 'tailo', reason: '第 2 句有 2 個字（含襯字），台羅有 1 個音節：一個字配一個音節，要一樣多', line: 1 });
  assert.equal(one({ translation: '茶'.repeat(201) }).reason, '翻譯最多 200 個字');
  assert.equal(one({ notes: '挽茶：採茶' }).reason, '注釋要是一條一條的文字');
  assert.equal(one({ notes: Array(13).fill('茶') }).reason, '注釋最多 12 條');
  assert.equal(one({ notes: ['茶', '茶'.repeat(61)] }).reason, '注釋一條最多 60 個字（第 2 條太長）');
  assert.equal(one({ notes: Array(6).fill('茶'.repeat(55)) }).reason, '注釋全部加起來最多 300 個字');
});

test('validateSong：不雅詞擋（歌名、歌詞用文字模式、括號隔開也擋；翻譯、注釋用白話）；字型畫不出來的字只提醒', () => {
  const one = (change) => sing.validateSong(Object.assign({}, MINE, change)).problems[0];
  assert.match(one({ title: '幹你娘' }).reason, /^歌名有不能上投影幕的字詞「/);
  assert.match(one({ lines: [{ han: '去死', tailo: 'khì sí' }] }).reason, /^第 1 句有不能上投影幕的字詞「/);
  assert.match(one({ translation: '你去死吧' }).reason, /^翻譯有不能上投影幕的字詞「/);
  assert.match(one({ notes: ['好', '狗屎'] }).reason, /^注釋有不能上投影幕的字詞「/);
  const b6 = sing.validateSong(BOOK.byId('book:B06'));
  assert.deepEqual(b6.problems, []);
  assert.equal(b6.warnings.length, 1);
  assert.match(b6.warnings[0], /可能顯示不出來/);
});

test('4 KB：每一欄都寫到上限的自己的歌（8 句、注釋 12 條 300 字、翻譯 200 字），整個 sing_custom 請求還在後台的 4 KB 以內', () => {
  const L = sing.LIMITS;
  // 漢字欄：12 格裡 6 個是襯字（括號也算字）→ 24 個字；台羅：每個音節都有調號（UTF-8 比較長）
  const han = '（是）茶'.repeat(6);
  assert.equal(Array.from(han).length, L.hanChars);
  const syl = ['(sī)', 'tê'];
  let tailo = '';
  for (let i = 0; i < 12; i++) tailo += (i ? ' ' : '') + syl[i % 2];
  const lines = Array.from({ length: L.lines }, () => ({ han, tailo }));
  const song = { title: '茶'.repeat(L.title), role: '妹', lines, translation: '茶'.repeat(L.translation),
    notes: Array(L.notes).fill('茶'.repeat(L.notesTotal / L.notes)) };
  assert.deepEqual(sing.validateSong(song).problems, [], '合格');
  // 最壞的情況：台羅寫滿 80 個字、每個字都是兩個位元組、每句 3 組合音；注釋 12 條加起來 300 字（條數越多引號越多）
  const worst = Object.assign({}, song, {
    lines: lines.map((l) => ({ han: l.han, tailo: 'ā'.repeat(L.tailoChars), join: [0, 2, 4] })),
    notes: Array(L.notes).fill('茶'.repeat(L.notesTotal / L.notes)),
  });
  assert.equal(worst.notes.reduce((t, n) => t + Array.from(n).length, 0), L.notesTotal);
  const body = JSON.stringify({ action: 'sing_custom', id: 'abcdefghijkl', song: worst, rev: 123456 });
  assert.ok(Buffer.byteLength(body) <= adminApi.LIMITS.MAX_BODY, `最壞 ${Buffer.byteLength(body)} bytes`);
});

/* ------------------------------------------------------------------ */
/* 歌單（純函式）                                                         */
/* ------------------------------------------------------------------ */

test('stateOf：沒有或壞掉 → 書上的六首（rev 0）；order 裡找不到、重複、格式不對的 key 拿掉；custom／stage 壞掉的拿掉', () => {
  for (const raw of [null, '', '{', '[]', '{"order":3}']) {
    assert.deepEqual(sing.stateOf(raw), { rev: 0, updatedAt: 0, order: BOOK_KEYS, custom: {}, stage: {} }, String(raw));
  }
  const s = sing.stateOf(JSON.stringify({
    rev: 4, updatedAt: 9, order: ['book:B02', 'book:B02', 'book:B09', 'custom:aa', 'custom:zz', 'stage:12', 'nope', 'custom:BAD'],
    custom: { aa: MINE, zz: { title: 'x' }, BAD: MINE }, stage: { 12: MINE, x: MINE },
  }));
  assert.deepEqual(s.order, ['book:B02', 'custom:aa', 'stage:12']);
  assert.deepEqual(Object.keys(s.custom), ['aa']);
  assert.deepEqual(Object.keys(s.stage), ['12']);
  assert.equal(s.rev, 4);
  assert.deepEqual(sing.itemsOf(s).map((x) => [x.key, x.kind]), [['book:B02', 'book'], ['custom:aa', 'custom'], ['stage:12', 'stage']]);
  assert.deepEqual(sing.kindOf('stage:0'), null);
  assert.deepEqual(sing.kindOf('custom:' + 'a'.repeat(13)), null);
  assert.deepEqual(sing.kindOf('book:B07'), null);
});

test('書上的歌照 js/sing-songs.js 給（字不動、join、注釋、出處），改了回傳的不會改到原本的', () => {
  const s = sing.bookSong('book:B06');
  const b = BOOK.byId('book:B06');
  assert.deepEqual(s, { title: b.title, role: '哥', lines: b.lines.map((l) => Object.assign({}, l)), translation: b.translation, notes: b.notes, source: b.source });
  s.lines[0].join.push(5);
  s.notes.push('x');
  assert.deepEqual(BOOK.byId('book:B06').lines[0].join, [1]);
  assert.equal(BOOK.byId('book:B06').notes.includes('x'), false);
});

test('setOrder／upsertCustom／addStage／removeKey：上限與錯誤', () => {
  const st = sing.defaultState();
  assert.deepEqual(sing.setOrder(st, 'x'), { error: 'keys' });
  assert.deepEqual(sing.setOrder(st, Array(41).fill('book:B01')), { error: 'many' });
  assert.deepEqual(sing.setOrder(st, ['book:B01', 'book:B01']), { error: 'dup', key: 'book:B01' });
  assert.deepEqual(sing.setOrder(st, ['custom:abc']), { error: 'unknown', key: 'custom:abc' });
  assert.deepEqual(sing.setOrder(st, []).next.order, [], '可以一首都不唱');
  assert.deepEqual(st.order, BOOK_KEYS, '不改原本的');

  const c1 = sing.upsertCustom(st, undefined, MINE, () => 'abc');
  assert.deepEqual([c1.id, c1.key, c1.created], ['abc', 'custom:abc', true]);
  assert.deepEqual(c1.next.order, BOOK_KEYS.concat('custom:abc'));
  assert.deepEqual(sing.upsertCustom(st, 'zzz', MINE), { error: 'notFound' });
  const full = Object.assign(sing.defaultState(), { order: Array.from({ length: 40 }, (x, i) => 'stage:' + (i + 1)) });
  for (let i = 1; i <= 40; i++) full.stage[i] = MINE;
  assert.deepEqual(sing.upsertCustom(full, undefined, MINE), { error: 'full' });
  assert.deepEqual(sing.addStage(full, 99, STAGE), { error: 'full' });
  full.order = [];
  assert.deepEqual(sing.addStage(full, 99, STAGE), { error: 'stageFull' });
  assert.equal(sing.addStage(full, 1, null).key, 'stage:1', '抄過的不用再找');
  const many = sing.defaultState();
  for (let i = 0; i < 20; i++) many.custom['c' + i] = MINE;
  assert.deepEqual(sing.upsertCustom(many, undefined, MINE), { error: 'customFull' });

  assert.deepEqual(sing.removeKey(st, 'x'), { error: 'key' });
  assert.deepEqual(sing.removeKey(st, 'custom:nope'), { error: 'notFound' });
  const r = sing.removeKey(st, 'book:B03');
  assert.deepEqual(r.next.order, ['book:B01', 'book:B02', 'book:B04', 'book:B05', 'book:B06']);
  assert.deepEqual(sing.removeKey(Object.assign({}, st, { order: [] }), 'book:B03'), { error: 'notFound' });
  const id = sing.newCustomId({ custom: {} });
  assert.match(id, /^[a-z0-9]{8}$/);
});

test('addStage：抄投影幕的一首（只留字卡要的：歌名、四句、翻譯；注釋空的；出處記參考歌與用到的詞；at）；不合格的不收', () => {
  const r = sing.addStage(sing.defaultState(), STAGE.at, STAGE, '哥');
  assert.equal(r.copied, true);
  assert.deepEqual(r.next.stage[String(STAGE.at)], {
    title: '透早的茶山', role: '哥',
    lines: STAGE.song.lines.map((l) => ({ han: l.han, tailo: l.tailo })),
    translation: STAGE.song.translation, notes: [],
    source: { from: 'stage', reference: '參考歌', wordsUsed: ['透早', '雲'] }, at: STAGE.at,
  });
  assert.deepEqual(r.next.order.slice(-1), ['stage:' + STAGE.at]);
  const again = sing.addStage(Object.assign(sing.defaultState(), r.next), STAGE.at, STAGE);
  assert.deepEqual(again, { key: 'stage:' + STAGE.at, already: true });
  const broken = JSON.parse(JSON.stringify(STAGE));
  broken.song.lines[1].tailo = 'hûn bū';
  const bad = sing.addStage(sing.defaultState(), STAGE.at, broken);
  assert.equal(bad.error, 'invalid');
  assert.equal(bad.problems[0].line, 1);
  assert.equal(sing.addStage(sing.defaultState(), 5, null).error, 'gone');
  // 拿掉後再加回來（2026-12-06：後台從以往的歌挑、每首選誰唱）：有說誰唱就照新的改（null＝不指定），沒說照舊；已經在清單裡不改
  const out = Object.assign(sing.defaultState(), r.next, { order: [] });
  assert.equal(sing.addStage(out, STAGE.at, null).next.stage[String(STAGE.at)].role, '哥', '沒說照舊');
  assert.equal(sing.addStage(out, STAGE.at, null, '妹').next.stage[String(STAGE.at)].role, '妹');
  const none = sing.addStage(out, STAGE.at, null, null);
  assert.equal(none.next.stage[String(STAGE.at)].role, null, 'null＝不指定');
  assert.equal(none.copied, false);
  assert.equal(out.stage[String(STAGE.at)].role, '哥', '不改原本的');
  assert.deepEqual(sing.addStage(Object.assign(sing.defaultState(), r.next), STAGE.at, null, '妹'), { key: 'stage:' + STAGE.at, already: true });
});

/* ------------------------------------------------------------------ */
/* GET /api/sing                                                       */
/* ------------------------------------------------------------------ */

test('GET /api/sing：還沒存過 → 書上的六首（rev 0）；no-store；1 個 Redis 指令；查詢字串 400、POST 405、OPTIONS 204；沒有 CORS', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/sing';
    const before = store.stats.commands;
    const r = await fetch(url);
    assert.equal(store.stats.commands - before, 1);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    const b = await r.json();
    assert.deepEqual(Object.keys(b).sort(), ['items', 'rev', 'updatedAt']);
    assert.deepEqual([b.rev, b.updatedAt], [0, 0]);
    assert.deepEqual(keysOf(b), BOOK_KEYS);
    assert.ok(b.items.every((x) => x.kind === 'book'));
    assert.deepEqual(b.items[5].song, JSON.parse(JSON.stringify(sing.bookSong('book:B06'))));
    const n = store.stats.commands;
    assert.equal((await fetch(url + '?x=1')).status, 400);
    assert.equal(store.stats.commands, n, '查詢字串不碰 Redis');
    const p = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(p.status, 405);
    assert.equal(p.headers.get('allow'), 'GET, OPTIONS');
    const o = await fetch(url, { method: 'OPTIONS' });
    assert.equal(o.status, 204);
    assert.equal(o.headers.get('access-control-allow-origin'), null);
  });
});

test('GET /api/sing：Redis 連不上 → 503 { error }（log 只記代號）；每個 IP 每分鐘 240 次（場地 Wi-Fi 共用 IP，約 40 台 /sing）', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const broken = Object.assign({}, store, { get: async () => { const e = new Error('x'); e.code = 'timeout'; throw e; } });
  await withServer({ '/api/sing': singApi.createHandler({ store: broken, now: c.now }), '/ok': singApi.createHandler({ store, now: c.now }) }, async (base) => {
    const lines = await quiet(async () => {
      const r = await fetch(base + '/api/sing');
      assert.equal(r.status, 503);
      assert.deepEqual(await r.json(), { error: '字卡的歌單暫時連不上，請稍後再試' });
    });
    assert.deepEqual(lines, [JSON.stringify({ spirit: 'store', op: 'sing_get', kind: 'failed', error: 'timeout' })]);
    assert.ok(singApi.LIMITS.PER_IP.perMinute >= 240, '約 40 台 /sing（每台每分鐘約 6 次）共用一個 IP 也不會被擋');
    for (let i = 0; i < singApi.LIMITS.PER_IP.perMinute; i++) assert.equal((await fetch(base + '/ok')).status, 200);
    assert.equal((await fetch(base + '/ok')).status, 429);
    c.add(61 * 1000);
    assert.equal((await fetch(base + '/ok')).status, 200);
  });
});

/* ------------------------------------------------------------------ */
/* 後台的 sing_* 動作                                                    */
/* ------------------------------------------------------------------ */

test('後台 sing_*：都要密碼（沒帶 401、打錯 401，什麼都不動）；GET /api/admin 帶 sing（存著的全部＋書上的六首＋上限），9 個 Redis 指令', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    for (const body of [{ action: 'sing_order', keys: [] }, { action: 'sing_add_stage', at: 1 }, { action: 'sing_custom', song: MINE }, { action: 'sing_remove', key: 'book:B01' }]) {
      assert.equal((await post(url, body, { key: null })).status, 401, body.action);
      assert.equal((await post(url, body, { key: 'wrong-key-wrong', ip: '198.51.100.40' })).status, 401, body.action);
    }
    assert.equal(store.peek(sing.KEY.sing), null, '沒動到歌單');
    const before = store.stats.commands;
    const r = await get(url);
    assert.equal(store.stats.commands - before, 9, '擋猜密碼 3＋狀態 5＋歌單 1');
    const s = (await r.json()).sing;
    assert.deepEqual(Object.keys(s).sort(), ['book', 'custom', 'limits', 'order', 'rev', 'stage', 'updatedAt']);
    assert.deepEqual(s.order, BOOK_KEYS);
    assert.deepEqual(s.book.map((b) => [b.key, b.no, b.song.title]), BOOK.SONGS.map((b) => [b.id, b.no, b.title]));
    assert.deepEqual(s.limits, sing.LIMITS);
    assert.deepEqual([s.rev, s.custom, s.stage], [0, {}, {}]);
  });
});

test('sing_order：排順序、決定唱哪幾首；rev 加一、updatedAt；/api/sing 馬上照新的；格式不對、重複、超過 40 首 400；找不到、rev 不對 409（附最新的 sing）；紀錄只記數量', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    const logs = await quiet(async () => {
      const r = await post(url, { action: 'sing_order', keys: ['book:B03', 'book:B01'], rev: 0 });
      assert.equal(r.status, 200);
      const b = await r.json();
      assert.equal(b.ok, true);
      assert.equal(b.rev, 1);
      assert.deepEqual(b.sing.order, ['book:B03', 'book:B01']);
      assert.equal(b.sing.updatedAt, c.t);
    });
    assert.deepEqual(logs, [JSON.stringify({ spirit: 'admin', action: 'sing_order', n: 2 })]);
    const g = await (await fetch(base + '/api/sing')).json();
    assert.deepEqual([g.rev, g.updatedAt, keysOf(g)], [1, c.t, ['book:B03', 'book:B01']]);
    assert.deepEqual(JSON.parse(store.peek(KEY.adminLog)[0]), { act: 'sing_order', n: 2, at: c.t });

    const bad = async (body, status, error) => {
      const r = await post(url, Object.assign({ action: 'sing_order' }, body));
      assert.equal(r.status, status, JSON.stringify(body));
      const j = await r.json();
      assert.equal(j.error, error);
      return j;
    };
    await bad({ keys: 'book:B01' }, 400, '清單的格式不對');
    await bad({ keys: ['book:B01', 3] }, 400, '清單的格式不對');
    await bad({ keys: ['drop:all'] }, 400, '清單的格式不對');
    await bad({ keys: Array.from({ length: 41 }, (x, i) => 'stage:' + (i + 1)) }, 400, '清單最多 40 首');
    await bad({ keys: ['book:B01', 'book:B01'] }, 400, '清單裡有重複的歌');
    await bad({ keys: ['book:B01'], rev: 'x' }, 400, '請求的格式不對');
    const unknown = await bad({ keys: ['custom:nope'] }, 409, '清單裡有找不到的歌（可能剛被別人刪掉了），已經重新整理，請再排一次');
    assert.equal(unknown.key, 'custom:nope');
    assert.deepEqual(unknown.sing.order, ['book:B03', 'book:B01']);
    const stale = await bad({ keys: BOOK_KEYS, rev: 0 }, 409, '別的工作人員剛改過清單，已經換成最新的，請再按一次');
    assert.equal(stale.sing.rev, 1);
    assert.equal(JSON.parse(store.peek(sing.KEY.sing)).rev, 1, '沒寫');
    assert.equal(store.peek(sing.KEY.lock), null, '鎖放掉了');

    const empty = await post(url, { action: 'sing_order', keys: [] });
    assert.equal(empty.status, 200);
    assert.deepEqual(keysOf(await (await fetch(base + '/api/sing')).json()), [], '一首都不唱也可以');
  });
});

test('改歌單的短鎖：別人正在改（xb:sing:lock 在）→ 409 請再按一次，什麼都不動；5 秒後自己過期', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await store.set(sing.KEY.lock, '1', { nx: true, ex: sing.LOCK_S });
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    for (const body of [{ action: 'sing_order', keys: [] }, { action: 'sing_custom', song: MINE }, { action: 'sing_remove', key: 'book:B01' }]) {
      const r = await post(url, body);
      assert.equal(r.status, 409, body.action);
      assert.deepEqual(await r.json(), { error: '別的工作人員正在改字卡清單，請再按一次' });
    }
    assert.equal(store.peek(sing.KEY.sing), null);
    c.add(6000);
    assert.equal((await post(url, { action: 'sing_order', keys: [] })).status, 200);
  });
});

test('sing_custom：新增（給 id、加在最後面）、修改（位置不動）；檢查不過 422 帶 problems（field、第幾句）；字型的提醒；找不到 id 404；滿了 409；Redis 出錯 503 並放掉鎖', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    const logs = await quiet(async () => {
      const r = await post(url, { action: 'sing_custom', song: MINE });
      assert.equal(r.status, 200);
      const b = await r.json();
      assert.match(b.id, /^[a-z0-9]{8}$/);
      assert.equal(b.key, 'custom:' + b.id);
      assert.deepEqual([b.created, b.rev, b.warnings], [true, 1, []]);
      assert.deepEqual(b.sing.order, BOOK_KEYS.concat(b.key));
      assert.deepEqual(b.sing.custom[b.id], sing.validateSong(MINE).song);
      const g = await (await fetch(base + '/api/sing')).json();
      assert.deepEqual(g.items[6], { key: b.key, kind: 'custom', song: sing.validateSong(MINE).song });

      // 修改：位置不動
      await post(url, { action: 'sing_order', keys: [b.key, 'book:B01'] });
      const e = await post(url, { action: 'sing_custom', id: b.id, song: Object.assign({}, MINE, { title: '改過的歌', role: null }) });
      assert.equal(e.status, 200);
      const eb = await e.json();
      assert.deepEqual([eb.created, eb.rev, eb.sing.order], [false, 3, [b.key, 'book:B01']]);
      assert.equal(eb.sing.custom[b.id].title, '改過的歌');
      assert.equal(eb.sing.custom[b.id].role, null);
      assert.equal(JSON.parse(store.peek(KEY.adminLog)[0]).act, 'sing_custom');
      assert.deepEqual(JSON.parse(store.peek(KEY.adminLog)[0]), { act: 'sing_custom', created: false, n: 2, at: c.t }, '紀錄不記歌名、歌詞');
    });
    assert.ok(logs.every((l) => !/茶山|改過的歌|Thàu/.test(l)), 'log 裡沒有歌名、歌詞');
    assert.ok(logs.every((l) => /"action":"sing_/.test(l)));

    const v = await post(url, { action: 'sing_custom', song: Object.assign({}, MINE, { lines: [MINE.lines[0], { han: '茶山（是）好', tailo: 'tê suann sī hó' }] }) });
    assert.equal(v.status, 422);
    const vb = await v.json();
    assert.equal(vb.error, '第 2 句的襯字（是）在台羅也要用括號，例如 (sī)');
    assert.deepEqual(vb.problems, [{ field: 'tailo', reason: vb.error, line: 1 }]);
    assert.deepEqual(vb.warnings, []);
    const two = await (await post(url, { action: 'sing_custom', song: Object.assign({}, MINE, { title: '', translation: '茶'.repeat(201) }) })).json();
    assert.deepEqual(two.problems.map((p) => p.field), ['title', 'translation'], '一次列出全部的問題');

    const w = await post(url, { action: 'sing_custom', song: Object.assign({}, MINE, { lines: [{ han: '挽𫝛部', tailo: 'bán sāng phō' }] }) });
    assert.equal(w.status, 200);
    const wb = await w.json();
    assert.equal(wb.warnings.length, 1);
    assert.match(wb.warnings[0], /^「𫝛」在有些手機或螢幕上可能顯示不出來/);

    assert.equal((await post(url, { action: 'sing_custom', id: 'nope', song: MINE })).status, 404);
    assert.deepEqual(await (await post(url, { action: 'sing_custom', id: 'BAD!', song: MINE })).json(), { error: '找不到這首歌（可能剛被別人刪掉了）' });
    assert.equal((await post(url, { action: 'sing_custom' })).status, 400);
    assert.equal((await post(url, { action: 'sing_custom', song: [MINE] })).status, 400);
  });
  // 滿了：自己的歌最多 20 首
  const st = JSON.parse(store.peek(sing.KEY.sing));
  for (let i = 0; i < 20; i++) st.custom['x' + i] = sing.validateSong(MINE).song;
  await store.set(sing.KEY.sing, JSON.stringify(st));
  await withServer(routes(store, c), async (base) => {
    const r = await post(base + '/api/admin', { action: 'sing_custom', song: MINE });
    assert.equal(r.status, 409);
    assert.deepEqual(await r.json(), { error: '我們自己的歌最多存 20 首，先刪掉幾首不用的' });
  });
  // Redis 寫不進去 → 503，鎖放掉
  const flaky = Object.assign({}, store, { batch: async () => { throw Object.assign(new Error('x'), { code: 'down' }); } });
  flaky.stats = store.stats;
  const h = adminApi.createHandler({ env: ENV, store: Object.assign(flaky, { batch: async (cmds, o) => (cmds[0][0] === 'set' && cmds[0][1] === sing.KEY.sing ? Promise.reject(Object.assign(new Error('x'), { code: 'down' })) : store.batch(cmds, o)) }), now: c.now, model: async () => {} });
  await store.set(sing.KEY.sing, JSON.stringify(Object.assign(st, { custom: {} })));
  await withServer({ '/api/admin': h }, async (base) => {
    await quiet(async () => {
      const r = await post(base + '/api/admin', { action: 'sing_custom', song: MINE });
      assert.equal(r.status, 503);
    });
  });
  assert.equal(store.peek(sing.KEY.lock), null, '出錯也放掉鎖');
});

test('sing_add_stage：抄投影幕的歌（目前的、輪流的、archive 裡的）加在最後面；撤下、清空重新開始之後歌單裡的那首還在；已經在清單 200 already；拿掉後再加不用再找；找不到 404', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await putStage(store, STAGE, 'current');
  const older = JSON.parse(JSON.stringify(STAGE));
  older.at = STAGE.at - 600000;
  older.song.title = '較早的歌';
  for (let i = 0; i < 230; i++) {
    const filler = JSON.parse(JSON.stringify(STAGE));
    filler.at = STAGE.at - 1000000 - i;
    if (i === 0) await store.lpush(KEY.archive, JSON.stringify(older));
    await store.rpush(KEY.archive, JSON.stringify(filler));
  }
  const deep = STAGE.at - 1000000 - 225;   // archive 第 200 首以後
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    const r = await post(url, { action: 'sing_add_stage', at: STAGE.at, role: '妹' });
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.deepEqual([b.key, b.already, b.rev], ['stage:' + STAGE.at, false, 1]);
    assert.deepEqual(b.sing.order, BOOK_KEYS.concat('stage:' + STAGE.at));
    assert.equal(b.sing.stage[String(STAGE.at)].role, '妹');
    assert.equal(b.sing.stage[String(STAGE.at)].at, STAGE.at);
    assert.deepEqual(JSON.parse(store.peek(KEY.adminLog)[0]), { act: 'sing_add_stage', n: 7, at: c.t });

    const again = await post(url, { action: 'sing_add_stage', at: STAGE.at });
    assert.equal(again.status, 200);
    const ab = await again.json();
    assert.deepEqual([ab.already, ab.rev], [true, 1], '已經在清單裡：不寫');

    const o = await post(url, { action: 'sing_add_stage', at: older.at });
    assert.equal(o.status, 200);
    assert.equal((await o.json()).sing.stage[String(older.at)].title, '較早的歌', 'archive 裡的');
    const d = await post(url, { action: 'sing_add_stage', at: deep });
    assert.equal(d.status, 200, 'archive 第 200 首以後的也找得到');

    // 撤下、清空重新開始：歌單裡抄的那首還在
    assert.equal((await post(url, { action: 'drop_song', at: STAGE.at })).status, 200);
    const reset = await post(url, { action: 'reset', songs: true, words: true, confirm: '清空' });
    assert.equal(reset.status, 200);
    assert.equal(store.peek(KEY.central), null);
    const g = await (await fetch(base + '/api/sing')).json();
    const item = g.items.find((x) => x.key === 'stage:' + STAGE.at);
    assert.equal(item.kind, 'stage');
    assert.equal(item.song.title, '透早的茶山');
    assert.deepEqual(item.song.lines[0], { han: '透早上山來挽茶', tailo: 'thàu tsá tsiūnn suann lâi bán tê' });

    // 從清單拿掉（sing_order）→ 內容留著 → 再加回來不用找（投影幕已經清空了）
    const keep = g.items.map((x) => x.key).filter((k) => k !== 'stage:' + STAGE.at);
    assert.equal((await post(url, { action: 'sing_order', keys: keep })).status, 200);
    const back = await post(url, { action: 'sing_add_stage', at: STAGE.at });
    assert.equal(back.status, 200);
    const bb = await back.json();
    assert.deepEqual(bb.sing.order.slice(-1), ['stage:' + STAGE.at]);
    assert.equal(bb.sing.stage[String(STAGE.at)].role, '妹', '沒帶 role：誰唱照舊');
    // 再拿掉、改選誰唱加回來（後台的「加進字卡」都帶 role，不指定是 null）
    assert.equal((await post(url, { action: 'sing_order', keys: keep })).status, 200);
    const hb = await (await post(url, { action: 'sing_add_stage', at: STAGE.at, role: '哥' })).json();
    assert.equal(hb.sing.stage[String(STAGE.at)].role, '哥');
    assert.equal((await post(url, { action: 'sing_order', keys: keep })).status, 200);
    const nb = await (await post(url, { action: 'sing_add_stage', at: STAGE.at, role: null })).json();
    assert.equal(nb.sing.stage[String(STAGE.at)].role, null, 'null＝不指定');
    const keepRole = await (await post(url, { action: 'sing_add_stage', at: STAGE.at, role: '妹' })).json();
    assert.deepEqual([keepRole.already, keepRole.sing.stage[String(STAGE.at)].role], [true, null], '已經在清單裡：不改誰唱');

    const gone = await post(url, { action: 'sing_add_stage', at: 12345 });
    assert.equal(gone.status, 404);
    assert.deepEqual(await gone.json(), { error: '找不到這首投影幕的歌（可能已經清空了）' });
    for (const at of [0, -1, 1.5, '12', null]) assert.equal((await post(url, { action: 'sing_add_stage', at })).status, 400, String(at));
    assert.equal((await post(url, { action: 'sing_add_stage', at: 5, role: '阿兄' })).status, 400);
  });
});

test('sing_add_stage：投影幕那首的台羅和字數對不上 → 422 說哪一句', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const broken = JSON.parse(JSON.stringify(STAGE));
  broken.song.lines[2].tailo = 'sim kuann';
  await putStage(store, broken, 'recent');
  await withServer(routes(store, c), async (base) => {
    const r = await post(base + '/api/admin', { action: 'sing_add_stage', at: STAGE.at });
    assert.equal(r.status, 422);
    const b = await r.json();
    assert.equal(b.error, '這首投影幕的歌放不進字卡：第 3 句有 7 個字（含襯字），台羅有 2 個音節：一個字配一個音節，要一樣多');
    assert.equal(b.problems[0].line, 2);
  });
});

test('sing_remove：書上的歌從清單拿掉（之後可以再加回來）；自己的歌、投影幕的抄本連內容一起刪；不在的 404；格式不對 400', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await putStage(store, STAGE, 'current');
  await withServer(routes(store, c), async (base) => {
    const url = base + '/api/admin';
    const mine = await (await post(url, { action: 'sing_custom', song: MINE })).json();
    await post(url, { action: 'sing_add_stage', at: STAGE.at });
    const r = await post(url, { action: 'sing_remove', key: 'book:B02' });
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.deepEqual([b.key, b.rev], ['book:B02', 3]);
    assert.ok(!b.sing.order.includes('book:B02'));
    assert.deepEqual(JSON.parse(store.peek(KEY.adminLog)[0]), { act: 'sing_remove', kind: 'book', n: 7, at: c.t });
    assert.equal((await post(url, { action: 'sing_remove', key: 'book:B02' })).status, 404);
    const back = await post(url, { action: 'sing_order', keys: b.sing.order.concat('book:B02') });
    assert.equal(back.status, 200, '書上的歌可以再加回來');

    // 自己的歌：先從清單拿掉（內容還在），再刪
    await post(url, { action: 'sing_order', keys: BOOK_KEYS });
    const del = await (await post(url, { action: 'sing_remove', key: mine.key })).json();
    assert.deepEqual(del.sing.custom, {});
    const ds = await (await post(url, { action: 'sing_remove', key: 'stage:' + STAGE.at })).json();
    assert.deepEqual(ds.sing.stage, {});
    assert.equal((await post(url, { action: 'sing_remove', key: mine.key })).status, 404);
    const nf = await post(url, { action: 'sing_remove', key: 'custom:zzz' });
    assert.deepEqual(await nf.json(), { error: '清單裡沒有這首歌（可能剛被別人拿掉了）' });
    for (const key of [undefined, '', 'book:B99', 'stage:abc', 3]) assert.equal((await post(url, { action: 'sing_remove', key })).status, 400, String(key));
  });
});
