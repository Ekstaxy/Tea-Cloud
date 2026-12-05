'use strict';

/*
 * 華語詞 → 台語詞的對照表（lib/spirit/taigi-words.js），以及觀眾的茶葉（takeText、POST /api/word）、
 * 工作人員給的詞（addStaffWords）怎麼用它（2026-12-05 使用者：「上傳是中文然後不是台語」，開心要變成歡喜）。不碰網路以外的服務。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const lib = (f) => require(path.join(ROOT, 'lib', 'spirit', f));
const { TAIGI_WORDS, SIMPLIFIED, taigiWord, taigiTailo, lookupKey } = lib('taigi-words.js');
const { renderable } = lib('glyphs.js');
const { isBlockedWord } = lib('blocklist.js');
const { syllableInfo, splitSyllables } = lib('tailo-ext.js');
const { TAIWANESE_OK, MANDARIN_WORDS, VARIANTS, mandarinWords, isMandarinWord } = lib('mandarin.js');
const central = lib('central.js');
const { createMemoryStore } = lib('store.js');
const wordApi = require(path.join(ROOT, 'api', 'word.js'));
const { KEY } = central;

const HAN_RE = /^\p{Script=Han}+$/u;
const len = (s) => Array.from(s).length;

function clock(start) {
  const c = { t: start || 1_700_000_000_000 };
  c.now = () => c.t;
  c.add = (ms) => { c.t += ms; };
  return c;
}

async function withServer(handler, fn) {
  const server = http.createServer((req, res) => handler(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}/api/word`);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify(body) });
}

/* ---------- 表本身 ---------- */

test('對照表：每一條都是漢字、字型畫得出來、不雅詞名單不擋、茶葉與後台的檢查都過、台羅音節數和字數一樣而且每個音節都合法', () => {
  assert.ok(TAIGI_WORDS.length >= 150 && TAIGI_WORDS.length <= 400, `收了 ${TAIGI_WORDS.length} 條`);
  for (const entry of TAIGI_WORDS) {
    assert.equal(entry.length, 3, JSON.stringify(entry));
    const [m, han, tailo] = entry;
    assert.match(m, HAN_RE, m);
    assert.match(han, HAN_RE, han);
    assert.ok(renderable(m) && renderable(han), `${m} → ${han} 畫得出來`);
    assert.equal(isBlockedWord(han, {}, { mode: 'visitor' }), false, `${han} 不擋`);
    assert.equal(central.leafProblem(han, central.STAFF_WORD_MAX_CHARS), null, `${han} 過得了後台的檢查`);
    assert.equal(central.wordProblem({ han, mandarin: m }), null, `${han}（${m}）上得了投影幕`);
    assert.ok(len(m) <= central.STAFF_WORD_MAX_CHARS, `${m} 最多 4 個字（後台的上限）`);
    assert.ok(len(han) <= Math.max(3, len(m)), `${m} → ${han}：換成的詞最多 3 個字（4 個字的華語詞除外）`);
    assert.notEqual(m, han, `${m} 不能對到自己`);
    assert.equal(tailo, tailo.trim().normalize('NFC'), `${tailo} 是 NFC、沒有頭尾空白`);
    assert.doesNotMatch(tailo, /--|\s|[A-Z]/, `${tailo}：音節只用一個連字號接、全部小寫`);
    const syl = splitSyllables(tailo);
    assert.equal(syl.length, len(han), `${han} ${tailo}：音節數和字數一樣`);
    for (const s of syl) assert.ok(syllableInfo(s), `${han} ${tailo}：「${s}」是合法的音節`);
  }
});

test('對照表：華語詞不重複；換成的詞不會又是表裡的華語詞；華語詞不是 mandarin.js 列的道地台語詞', () => {
  const keys = TAIGI_WORDS.map((e) => e[0]);
  assert.equal(new Set(keys).size, keys.length, '沒有重複的華語詞：' + keys.filter((k, i) => keys.indexOf(k) !== i).join('、'));
  for (const [m, han] of TAIGI_WORDS) {
    assert.equal(taigiWord(han), null, `${m} → ${han}：${han} 不能再換一次`);
    assert.ok(!TAIWANESE_OK.includes(m), `${m} 是道地的台語詞，不換`);
  }
  // 同一個台語詞的台羅都一樣（歡喜 huann-hí 不會有兩種寫法）
  const tl = new Map();
  for (const [, han, tailo] of TAIGI_WORDS) {
    if (tl.has(han)) assert.equal(tailo, tl.get(han), han);
    tl.set(han, tailo);
  }
});

test('對照表：本來就是台語的詞不換（辭典的詞目）；常見的幾個照辭典換', () => {
  for (const w of ['快樂', '幸福', '可愛', '美麗', '朋友', '思念', '溫暖', '加油', '茶', '山', '雲', '霧', '茶山', '平安', '數念', '看', '聽', '愛', '哥哥', '冬天'])
    assert.equal(taigiWord(w), null, `${w} 本來就是台語`);
  const want = {
    開心: ['歡喜', 'huann-hí'], 喜歡: ['佮意', 'kah-ì'], 漂亮: ['媠', 'suí'], 聊天: ['開講', 'khai-káng'], 睡覺: ['睏', 'khùn'],
    生氣: ['受氣', 'siū-khì'], 想念: ['數念', 'siàu-liām'], 謝謝: ['多謝', 'to-siā'], 小孩: ['囡仔', 'gín-á'], 爸爸: ['阿爸', 'a-pah'],
    媽媽: ['阿母', 'a-bú'], 今天: ['今仔日', 'kin-á-ji̍t'], 月亮: ['月娘', 'gue̍h-niû'], 採茶: ['挽茶', 'bán-tê'], 吃: ['食', 'tsia̍h'],
    大家: ['逐家', 'ta̍k-ke'], 走路: ['行路', 'kiânn-lōo'],
  };
  for (const [m, [han, tailo]] of Object.entries(want)) assert.deepEqual(taigiWord(m), { han, tailo }, m);
});

test('查表：整個詞才換（不拆開）；空白、相容漢字、簡體字都查得到；回傳新的物件', () => {
  assert.equal(taigiWord('開心果'), null, '只比整個詞');
  assert.equal(taigiWord('心'), null);
  assert.equal(taigiWord(''), null);
  assert.equal(taigiWord(null), null);
  assert.deepEqual(taigiWord(' 開 心 '), { han: '歡喜', tailo: 'huann-hí' });
  for (const s of ['开心', '谢谢', '睡觉', '妈妈', '喜欢', '这样', '为什么', '后天', '干净', '没关系', '头发', '漂亮'])
    assert.ok(taigiWord(s), `${s} 查得到`);
  assert.equal(lookupKey('开心'), '開心');
  assert.equal(taigiWord('台風'), null, '「台」不當「颱」（台風是另一個詞）');
  const a = taigiWord('開心');
  a.han = 'x';
  assert.equal(taigiWord('開心').han, '歡喜', '改回傳的物件不會改到表');
  for (const [s, t] of Object.entries(SIMPLIFIED)) {
    assert.notEqual(s, t, `${s} 不用列`);
    assert.ok(TAIGI_WORDS.some(([m]) => m.includes(t)), `${s} → ${t}：表裡有用到`);
  }
});

test('寫歌檢查的華語詞（mandarin.js 兩個字以上的，連簡體寫法）整個寫在茶葉上都會換掉：上投影幕的詞不會又被 check.js 算成華語詞', () => {
  const mandarinIn = (han) => mandarinWords(han).filter(([w]) => isMandarinWord(w)).map(([w]) => w);
  const typed = [...MANDARIN_WORDS, ...VARIANTS.map(([v]) => v).filter((v) => len(v) >= 2)];
  assert.ok(typed.includes('覺得') && typed.includes('那個') && typed.includes('这个'));
  for (const t of typed) {
    assert.equal(central.leafProblem(t, central.STAFF_WORD_MAX_CHARS), null, `${t} 過得了後台的檢查`);
    const w = central.leafWord(t);
    assert.notEqual(w.han, t, `${t} 要換`);
    assert.deepEqual(mandarinIn(w.han), [], `${t} → ${w.han} 不是華語詞`);
    assert.ok(w.tailo, `${t} → ${w.han} 有台羅`);
    assert.equal(w.mandarin, t);
  }
  const want = { 覺得: ['感覺', 'kám-kak'], 那樣: ['彼款', 'hit-khuán'], 這個: ['這个', 'tsit-ê'], 那個: ['彼个', 'hit-ê'], 他們: ['怹', 'in'], 她們: ['怹', 'in'], 那个: ['彼个', 'hit-ê'] };
  for (const [m, [han, tailo]] of Object.entries(want)) assert.deepEqual(central.leafWord(m), { han, tailo, mandarin: m }, m);
});

test('「…們」：表裡沒有的去掉「們」再查（朋友們 → 朋友、孩子們 → 囡仔）；只有「們」不收；去掉「們」以後要過得了茶葉的檢查', () => {
  const tl = (t) => central.leafTailo(t, lib('data.json'));
  assert.deepEqual(central.leafWord('人們'), { han: '人', tailo: tl('人'), mandarin: '人們' });
  assert.deepEqual(central.leafWord('朋友們'), { han: '朋友', tailo: tl('朋友'), mandarin: '朋友們' });
  assert.deepEqual(central.leafWord('孩子們'), { han: '囡仔', tailo: 'gín-á', mandarin: '孩子們' });
  assert.deepEqual(central.leafWord('他们'), { han: '怹', tailo: 'in', mandarin: '他们' });
  for (const t of ['人們', '朋友們', '孩子們', '同學們', '他们']) {
    const w = central.leafWord(t);
    assert.deepEqual(mandarinWords(w.han).filter(([m]) => isMandarinWord(m)), [], `${t} → ${w.han}`);
    assert.equal(central.typedOf(w), t, '後台看得到原本寫的');
  }
  assert.equal(central.leafProblem('們'), 'blocked', '只有「們」不是一個詞');
  assert.equal(central.leafProblem('们'), 'blocked');
  assert.equal(central.leafProblem('們們'), 'blocked');
  assert.equal(central.leafProblem('屁們'), 'blocked', '去掉「們」剩下的字照樣檢查');
  assert.equal(central.leafProblem('人們'), null);
  assert.equal(central.staffProblem('小朋友們'), null, '後台最多 4 個字照「們」算');
  assert.deepEqual(central.leafWord('小朋友們'), { han: '囡仔', tailo: 'gín-á', mandarin: '小朋友們' });
});

test('寫的本來就是表裡的台語詞（這个、歡喜）：不算換過，台羅和換過來的一樣', () => {
  assert.equal(taigiWord('這个'), null, '「个」是台語的推薦用字');
  assert.equal(taigiWord('彼个'), null);
  assert.deepEqual(taigiWord('这个'), { han: '這个', tailo: 'tsit-ê' }, '簡體的「这个」照樣換');
  assert.deepEqual(central.leafWord('這个'), { han: '這个', tailo: 'tsit-ê', mandarin: '這个' });
  assert.equal(central.typedOf(central.leafWord('這个')), null);
  assert.equal(taigiTailo('歡喜'), 'huann-hí');
  assert.equal(taigiTailo('茶'), '');
  for (const [, han, tailo] of TAIGI_WORDS) assert.equal(central.leafWord(han).tailo, tailo, han);
});

/* ---------- 觀眾的茶葉 ---------- */

test('觀眾的茶葉寫華語詞（開心）：存成台語詞（歡喜 huann-hí），mandarin 留原本寫的；投影端、待寫、寫歌的素材都是台語詞；回應多帶 mandarin', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await withServer(wordApi.createHandler({ env: {}, store, now: c.now, holdMs: 0 }), async (url) => {
    const r = await postJson(url, { offerId: await central.saveOffer(store, [], c.t), text: '開心' });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.deepEqual(body.word, { han: '歡喜', tailo: 'huann-hí', mandarin: '開心', at: c.t });
    assert.equal(body.total, 1);
    // 不在表裡的照舊（mandarin 和 han 一樣，台羅從讀音表查）
    const tea = await (await postJson(url, { offerId: await central.saveOffer(store, [], c.t), text: '茶' })).json();
    assert.deepEqual(tea.word, { han: '茶', tailo: central.leafTailo('茶', lib('data.json')), mandarin: '茶', at: c.t });
    // 簡體字也換
    const simp = await (await postJson(url, { offerId: await central.saveOffer(store, [], c.t), text: '开心' })).json();
    assert.equal(simp.word.han, '歡喜');
    assert.equal(simp.word.mandarin, '开心');
  });
  const state = await central.readState(store, c.t);
  assert.deepEqual(state.words.map((w) => w.han), ['歡喜', '茶', '歡喜']);
  assert.deepEqual(state.pending, ['歡喜', '茶'], '同一個台語詞只排一次');
  const ctx = await central.prepareCentral(store, c.t);
  const m = ctx.material.find((w) => w.han === '歡喜');
  assert.equal(m.tailo, 'huann-hí');
  assert.ok(['開心', '开心'].includes(m.mandarin), '寫歌時華語意思是觀眾寫的');
  assert.equal(m.count, 2);
});

test('茶葉的檢查照觀眾寫的字（最多兩個字）：換成的詞比較長也收（今天 → 今仔日）；三個字的華語詞照樣太長', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const out = await central.takeText(store, await central.saveOffer(store, [], c.t), '今天', c.t, undefined, { holdMs: 0 });
  assert.deepEqual(out.word, { han: '今仔日', tailo: 'kin-á-ji̍t', mandarin: '今天', at: c.t });
  const long = await central.takeText(store, await central.saveOffer(store, [], c.t), '小朋友', c.t, undefined, { holdMs: 0 });
  assert.deepEqual(long, { problem: 'too_long' });
});

test('換完還有華語詞的茶葉不收（「們好」：「們」不在最後，表裡也沒有）→ 422「請換成台語的講法」，offer 留著', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const offerId = await central.saveOffer(store, [], c.t);
  assert.deepEqual(await central.takeText(store, offerId, '們好', c.t, undefined, { holdMs: 0 }), { problem: 'mandarin' });
  const ok = await central.takeText(store, offerId, '喝', c.t, undefined, { holdMs: 0 });
  assert.equal(ok.word.han, '喝', '單字華語字照舊收（寫歌檢查只提醒）；offer 還在');
  await withServer(wordApi.createHandler({ env: {}, store, now: c.now, holdMs: 0 }), async (url) => {
    const r = await postJson(url, { offerId: await central.saveOffer(store, [], c.t), text: '們好' });
    assert.equal(r.status, 422);
    assert.equal((await r.json()).error, '這是華語的寫法，請換成台語的講法');
  });
});

test('工作人員拿掉「歡喜」以後：觀眾再送「開心」也不收（422）；拿掉以前存的「開心」（舊資料）也擋「開心」', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  await central.addWord(store, { han: '歡喜', tailo: 'huann-hí', mandarin: '開心' }, c.t - 60000);
  await central.removeWord(store, '歡喜', { now: c.t });
  await withServer(wordApi.createHandler({ env: {}, store, now: c.now, holdMs: 0 }), async (url) => {
    const offerId = await central.saveOffer(store, [], c.t);
    assert.equal((await postJson(url, { offerId, text: '開心' })).status, 422);
    assert.equal((await postJson(url, { offerId, text: '高興' })).status, 422, '高興也換成歡喜');
    assert.equal((await postJson(url, { offerId, text: '茶' })).status, 200, 'offer 留著');
  });
  const s2 = createMemoryStore({ now: c.now });
  await s2.set(KEY.removed, JSON.stringify([{ han: '開心', at: c.t }]));
  const out = await central.takeText(s2, await central.saveOffer(s2, [], c.t), '開心', c.t, undefined, { holdMs: 0 });
  assert.deepEqual(out, { problem: 'blocked' });
});

/* ---------- 工作人員給的詞 ---------- */

test('後台給華語詞：換成台語詞存（mandarin 留原本寫的），added 帶 typed；換過以後一樣的詞只收一次；後台紀錄記台語詞', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  const out = await central.addStaffWords(store, '開心 歡喜 漂亮 坪林茶山 高興 茶', c.t);
  assert.deepEqual(out.added, [
    { han: '歡喜', tailo: 'huann-hí', at: c.t, typed: '開心' },
    { han: '媠', tailo: 'suí', at: c.t, typed: '漂亮' },
    { han: '坪林茶山', tailo: central.leafTailo('坪林茶山', lib('data.json')), at: c.t },
    { han: '茶', tailo: central.leafTailo('茶', lib('data.json')), at: c.t },
  ]);
  assert.deepEqual(out.rejected, []);
  const entries = store.peek(KEY.words).map((x) => JSON.parse(x)).reverse();
  assert.deepEqual(entries.map((e) => [e.han, e.mandarin]), [['歡喜', '開心'], ['媠', '漂亮'], ['坪林茶山', '坪林茶山'], ['茶', '茶']]);
  assert.deepEqual(entries.map((e) => Object.keys(e).sort()), Array(4).fill(['at', 'han', 'mandarin', 'tailo']), '存的形狀和以前一樣');
  const log = JSON.parse(store.peek(KEY.adminLog)[0]);
  assert.deepEqual(log.words, ['歡喜', '媠', '坪林茶山', '茶'], '後台靠 (han, at) 認出工作人員給的詞');

  // 後台的詞庫：看得出是工作人員給的，也看得到原本寫的華語詞
  await central.addWord(store, { han: '歡喜', tailo: 'huann-hí', mandarin: '高興' }, c.t + 1);
  await central.addWord(store, { han: '雲', tailo: 'hûn', mandarin: '雲和霧' }, c.t + 2); // 以前精靈給的詞：mandarin 是華語意思，不算
  const a = await central.readAdmin(store, c.t + 10);
  const by = Object.fromEntries(a.words.map((w) => [w.han, w]));
  assert.equal(by['歡喜'].staff, true);
  assert.equal(by['歡喜'].count, 2);
  assert.deepEqual(by['歡喜'].typed, ['高興', '開心']);
  assert.deepEqual(by['媠'].typed, ['漂亮']);
  assert.equal('typed' in by['茶'], false);
  assert.equal('typed' in by['雲'], false);
});

test('後台：待寫的空位不夠時退回的詞照工作人員寫的字列出來；取消還在等的換過的詞用台語詞', async () => {
  const c = clock();
  const store = createMemoryStore({ now: c.now });
  for (let i = 0; i < central.PENDING_MAX - central.STAFF_ROOM_RESERVE - 1; i++) await store.lpush(KEY.pending, '詞' + i);
  const out = await central.addStaffWords(store, '茶 開心', c.t);
  assert.deepEqual(out.added.map((w) => w.han), ['茶']);
  assert.deepEqual(out.rejected, [{ text: '開心', problem: 'no_room' }]);

  const s2 = createMemoryStore({ now: c.now });
  await central.takeText(s2, await central.saveOffer(s2, [], c.t), '開心', c.t, undefined, { holdMs: 15000 });
  const a = await central.readAdmin(s2, c.t + 1000);
  assert.deepEqual(a.held, [{ han: '歡喜', at: c.t, showAt: c.t + 15000, typed: '開心' }]);
  assert.equal((await central.cancelWord(s2, '歡喜', c.t + 2000)).cancelled, 1);
  assert.equal((s2.peek(KEY.words) || []).length, 0);
});
