/*
 * 對褒（lib/spirit/duet.js、api/duet.js）與觀眾自己寫的茶葉（api/word.js 的 text）的單元測試（node:test）
 * 執行：node --test test/duet.test.js
 * store 用記憶體版，模型用假的；不連網、不連 Redis。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const lib = (f) => require(path.join(ROOT, 'lib', 'spirit', f));
const data = lib('data.json');
const duet = lib('duet.js');
const central = lib('central.js');
const { createMemoryStore } = lib('store.js');
const duetApi = require(path.join(ROOT, 'api', 'duet.js'));
const wordApi = require(path.join(ROOT, 'api', 'word.js'));

/* ---------- 材料 ---------- */

function split223(han) {
  const c = Array.from(han);
  return `${c.slice(0, 2).join('')}／${c.slice(2, 4).join('')}／${c.slice(4).join('')}`;
}
const L = (han, tailo) => ({ han, tailo, split: split223(han) });
// 兩葩都照 checkSong 接受得了（四句同韻）
const MINE = {
  lines: [
    L('透早上山來挽茶', 'thàu tsá tsiūnn suann lâi bán tê'),
    L('雲霧圍山若白紗', 'hûn bū uî suann ná pe̍h se'),
    L('心肝想欲講一下', 'sim kuann siūnn beh kóng tsi̍t ē'),
    L('歌聲送到你的家', 'kua siann sàng kàu lí ê ke'),
  ],
  translation: '一早上山採茶；雲霧像白紗圍著山；心裡想說一說；把歌聲送到你家。',
};
const REPLY = {
  lines: [
    L('月娘浮出東爿山', 'gue̍h niû phû tshut tang pîng suann'),
    L('溪水清清予人看', 'khe tsuí tshing tshing hōo lâng khuànn'),
    L('一條歌仔唱袂煞', 'tsi̍t tiâu kua á tshiùnn bē suah'),
    L('唱予茶山暖心肝', 'tshiùnn hōo tê suann luán sim kuann'),
  ],
  translation: '月亮從東邊山頭升起；溪水清澈給人看；一首歌唱不完；唱給茶山暖了心。',
};
const wire = (st) => ({ lines: { l1: st.lines[0], l2: st.lines[1], l3: st.lines[2], l4: st.lines[3] }, translation: st.translation });
const clone = (x) => JSON.parse(JSON.stringify(x));

function fakeResponse(out) {
  return {
    id: 'msg_fake', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_details: null,
    content: [{ type: 'text', text: JSON.stringify(out) }],
    usage: { input_tokens: 10, output_tokens: 10 },
  };
}
function fakeModel(replies) {
  const calls = [];
  const fn = async (params) => {
    calls.push(params);
    return replies[Math.min(calls.length - 1, replies.length - 1)];
  };
  fn.calls = calls;
  return fn;
}
async function quiet(fn) {
  const err = console.error;
  const log = console.log;
  console.error = () => {};
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.error = err;
    console.log = log;
  }
}
async function withServer(routes, fn) {
  const server = http.createServer((req, res) => {
    const h = routes[new URL(req.url, 'http://localhost').pathname];
    if (!h) { res.writeHead(404); res.end(); return; }
    h(req, res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((r) => server.close(r));
  }
}
const post = (url, body, ip) => fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-forwarded-for': ip || '203.0.113.9' },
  body: JSON.stringify(body),
});
const ndjson = (text) => text.trim().split('\n').map((l) => JSON.parse(l));

/* ---------- 請求的清理 ---------- */

test('對褒：觀眾說的話要有、最多 20 個字（空白不算）、不能有不雅詞', () => {
  assert.equal(duet.sayProblem('', {}), 'missing_say');
  assert.equal(duet.sayProblem(null, {}), 'missing_say');
  assert.equal(duet.sayProblem('我 想 你', {}), null);
  assert.equal(duet.sayProblem('想'.repeat(20), {}), null);
  assert.equal(duet.sayProblem('想'.repeat(21), {}), 'say_too_long');
  assert.equal(duet.sayProblem('去死', {}), 'blocked_say');
});

test('對褒：之前的對褒只收格式對的（角色、四句、都是漢字），最多 6 葩', () => {
  const ok = { role: '哥', lines: MINE.lines.map((l) => l.han) };
  const got = duet.cleanHistory([
    ok,
    { role: '爸', lines: ok.lines },
    { role: '妹', lines: ok.lines.slice(0, 3) },
    { role: '妹', lines: ['abc', ...ok.lines.slice(1)] },
    { role: '妹', lines: MINE.lines },   // 物件也收（取 han）
  ], {});
  assert.deepEqual(got.map((h) => h.role), ['哥', '妹']);
  assert.equal(duet.cleanHistory(Array(10).fill(ok), {}).length, duet.HISTORY_MAX);
  assert.deepEqual(duet.cleanHistory('x', {}), []);
});

test('對褒：參考歌挑同口吻的情歌；接歌鏈的開頭有老歌可以用', () => {
  const ref = duet.pickReference(data, '妹', 'seed');
  assert.ok(ref.tags.types.includes('愛情'));
  assert.equal(ref.tags.voice, '女聲');
  assert.equal(duet.pickReference(data, '哥', 'seed').tags.voice, '男聲');
  const seeds = duet.seedEntries(data);
  assert.ok(seeds.length > 10);
  for (const e of seeds) {
    assert.ok(duet.isRole(e.role) && e.lines.length === 4 && e.id.startsWith('song:') && e.old.title);
  }
});

test('對褒：給精靈的訊息帶觀眾的角色、想說的話；接歌時帶要接的那一葩', () => {
  const spirit = duet.duetUserMessage({ mode: 'spirit', role: '妹', say: '我想你', history: [{ role: '哥', lines: MINE.lines.map((l) => l.han) }] });
  assert.match(spirit, /採茶阿妹/);
  assert.match(spirit, /「我想你」/);
  assert.match(spirit, /採茶阿哥：透早上山來挽茶／/);
  assert.match(spirit, /reply/);
  const prev = duet.seedEntries(data)[0];
  const chain = duet.duetUserMessage({ mode: 'chain', role: duet.otherRole(prev.role), say: '等我', prev });
  assert.ok(chain.includes(prev.lines[0].han));
  assert.ok(!/reply/.test(chain.split('# 觀眾')[1]), '接歌只寫 mine');
  assert.match(duet.duetSystemPrompt(data), /對褒/);
});

/* ---------- 流程 ---------- */

test('對褒流程：兩葩都接受得了就交出；精靈的回褒是另一個角色', async () => {
  const model = fakeModel([fakeResponse({ mine: wire(MINE), reply: wire(REPLY) })]);
  const events = [];
  const r = await duet.composeDuet({ mode: 'spirit', role: '妹', say: '我想你', history: [] }, { model, data, env: {}, onEvent: (e) => events.push(e) });
  assert.equal(r.mine.role, '妹');
  assert.equal(r.mine.roleName, '採茶阿妹');
  assert.equal(r.reply.role, '哥');
  assert.equal(r.mine.lines.length, 4);
  assert.equal(r.mine.rhymePattern, 'AAAA');
  assert.ok(r.reference && r.reference.title);
  assert.deepEqual(events.map((e) => e.stage), ['write', 'check']);
  assert.equal(model.calls[0].schema, duet.SPIRIT_SCHEMA);
});

test('對褒流程：有一葩不合格 → 標明是哪一葩送回修正；修正用完還不行就失敗', async () => {
  const bad = clone(MINE);
  bad.lines[3] = L('歌聲送到你的門', 'kua siann sàng kàu lí ê mn̂g');   // 只押三句
  const model = fakeModel([fakeResponse({ mine: wire(MINE), reply: wire(bad) }), fakeResponse({ mine: wire(MINE), reply: wire(REPLY) })]);
  const events = [];
  const r = await duet.composeDuet({ mode: 'spirit', role: '哥', say: '跟我走', history: [] }, { model, data, env: {}, onEvent: (e) => events.push(e) });
  assert.equal(r.reply.role, '妹');
  assert.deepEqual(events.map((e) => e.stage), ['write', 'check', 'repair', 'check']);
  const repair = model.calls[1].messages[2].content;
  assert.match(repair, /【reply：你回褒的那一葩】/);
  assert.ok(!/【mine/.test(repair), '合格的那一葩不用改');

  const always = fakeModel([fakeResponse({ mine: wire(bad) })]);
  await assert.rejects(
    duet.composeDuet({ mode: 'chain', role: '妹', say: '等我', prev: duet.seedEntries(data)[0] }, { model: always, data, env: {} }),
    (e) => e.code === 'still_invalid',
  );
  assert.equal(always.calls.length, duet.MAX_REPAIRS + 1);
  assert.equal(always.calls[0].schema, duet.CHAIN_SCHEMA);
});

/* ---------- API ---------- */

test('/api/duet：和精靈對褒 → done 帶兩葩與一份可以送茶葉的 offer；格式不對的請求不吃次數', async () => {
  const store = createMemoryStore();
  const model = fakeModel([fakeResponse({ mine: wire(MINE), reply: wire(REPLY) })]);
  const handler = duetApi.createHandler({ model, store, env: {} });
  await withServer({ '/api/duet': handler }, async (base) => {
    const bad = await post(base + '/api/duet', { mode: 'spirit', role: '哥', say: '' });
    assert.equal(bad.status, 400);
    assert.equal(ndjson(await bad.text())[0].code, 'missing_say');
    const noRole = await post(base + '/api/duet', { mode: 'spirit', say: '我想你' });
    assert.equal(ndjson(await noRole.text())[0].code, 'bad_role');
    const r = await quiet(() => post(base + '/api/duet', { mode: 'spirit', role: '哥', say: '我想你', history: [] }));
    assert.equal(r.status, 200);
    const lines = ndjson(await r.text());
    const done = lines[lines.length - 1];
    assert.equal(done.stage, 'done');
    assert.equal(done.result.mine.role, '哥');
    assert.equal(done.result.reply.role, '妹');
    assert.ok(central.isOfferId(done.result.offerId));
    assert.equal(done.result.entryId, null, '和精靈對褒不進接歌鏈');
  });
  assert.equal(model.calls.length, 1);
});

test('/api/duet：接觀眾的歌 → GET 給一葩（沒人留歌時是老歌），回完存進接歌鏈，下一位就接這一葩', async () => {
  const store = createMemoryStore();
  const model = fakeModel([fakeResponse({ mine: wire(MINE) })]);
  const handler = duetApi.createHandler({ model, store, env: {}, rnd: () => 0 });
  await withServer({ '/api/duet': handler }, async (base) => {
    const first = await (await fetch(base + '/api/duet')).json();
    assert.ok(first.prev.id.startsWith('song:'));
    assert.ok(first.prev.old.title);
    const gone = await post(base + '/api/duet', { mode: 'chain', prevId: 'c:00000000-0000-0000-0000-000000000000', say: '等我' });
    assert.equal(ndjson(await gone.text())[0].code, 'prev_gone');
    const r = await quiet(() => post(base + '/api/duet', { mode: 'chain', prevId: first.prev.id, say: '等我' }));
    const done = ndjson(await r.text()).pop();
    assert.equal(done.stage, 'done');
    assert.equal(done.result.role, duet.otherRole(first.prev.role), '觀眾演另一個角色');
    assert.equal(done.result.reply, null);
    assert.equal(done.result.prev.id, first.prev.id);
    assert.ok(done.result.entryId.startsWith('c:'));
    const next = await (await fetch(base + '/api/duet')).json();
    assert.equal(next.prev.id, done.result.entryId, '下一位接剛剛那一葩');
    assert.equal(next.prev.role, done.result.role);
    assert.equal(next.prev.old, null);
  });
});

test('/api/word 的 text：觀眾自己寫的字（1–2 個漢字）送進茶壺，台羅從讀音表查；不合格的字不用掉 offer', async () => {
  const store = createMemoryStore();
  const handler = wordApi.createHandler({ store, env: {} });
  await withServer({ '/api/word': handler }, async (base) => {
    const offerId = await central.saveOffer(store, [], Date.now());
    for (const [text, status] of [['ab', 422], ['等你等你', 422], ['死', 422], ['', 422]]) {
      const r = await post(base + '/api/word', { offerId, text });
      assert.equal(r.status, status, text);
      assert.ok((await r.json()).error);
    }
    const ok = await post(base + '/api/word', { offerId, text: '茶' });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.word.han, '茶');
    assert.equal(body.word.tailo, data.readings['茶'][0]);
    const again = await post(base + '/api/word', { offerId, text: '茶' });
    assert.equal(again.status, 410, '一份 offer 只能送一次');
  });
  assert.equal(central.leafProblem('等'), null);
  assert.equal(central.leafProblem('相思'), null);
  assert.equal(central.leafProblem('a'), 'not_han');
  assert.equal(central.leafTailo('茶山', data), `${data.readings['茶'][0]}-${data.readings['山'][0]}`);
});

test('茶葉：相容字、康熙部首、異體字、重複的粗話擋得住；目屎、能幹、樹幹照收；存的是 NFKC 後的字', () => {
  for (const w of ['殺', '殺', '\u{2F8F5}', '⼲', '⼲你', '⼫', '鷄掰', '幹幹', '幹啦', '屎屎', '幹', '殺']) {
    assert.notEqual(central.leafProblem(w), null, JSON.stringify(w));
  }
  for (const w of ['目屎', '能幹', '樹幹', '等', '數念', '茶園']) assert.equal(central.leafProblem(w), null, w);
  assert.equal(central.leafProblem('々'), 'not_han');
  assert.equal(central.leafProblem('〇'), 'not_han');
  assert.equal(central.leafText(' 茶 '), '茶');
  const { blockedTerm, blockedInProse } = lib('blocklist.js');
  assert.equal(blockedTerm('殺', {}), '殺', '投影端與詞庫再濾一次時也認得相容字');
  assert.equal(blockedInProse('想你想得要死', {}), null, '華語說法不誤擋');
  assert.equal(blockedInProse('你去死', {}), '去死');
  assert.equal(blockedInProse('殺死你這個婊子', {}), '殺');
});

test('接歌鏈：白話翻譯有不雅詞 → 送回修正；有問題的一葩不存、也不拿給下一位', async () => {
  const bad = clone(MINE);
  bad.translation = '我去死好了';
  const report = duet.checkStanza(bad, { data, env: {} });
  assert.ok(report.issues.some((i) => i.code === 'blocked'), JSON.stringify(report.issues));
  assert.equal(duet.checkStanza(clone(MINE), { data, env: {} }).issues.some((i) => i.code === 'blocked'), false);

  const store = createMemoryStore();
  assert.equal(await duet.saveChain(store, { role: '妹', roleName: '採茶阿妹', lines: MINE.lines, translation: '我去死好了' }, 'song:x', 1), null);
  assert.equal((await duet.readChain(store)).length, 0);
  await store.lpush(duet.CHAIN_KEY, JSON.stringify({ id: 'c:00000000-0000-4000-8000-000000000000', role: '妹', lines: MINE.lines, translation: '狗屎' }));
  assert.equal((await duet.readChain(store)).length, 0, '已經在鏈裡的壞資料也不給人接');
});
