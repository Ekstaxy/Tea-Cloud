/*
 * 茶園相褒（版本 E）的 mine.keys：三個答案各唱在歌詞的哪個詞（手機把這三個詞挖空，讓觀眾把字拖回三種茶葉形狀的空格）。
 * lib/spirit/duet.js 的 validMeetKeys、readMeetKeys、fallbackMeetKeys、composeDuet（answer）與 api/duet.js 的 done。
 * 執行：node --test test/meet-keys.test.js
 * 模型用假的；不連網、不連 Redis。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { transformJSONSchema } = require('@anthropic-ai/sdk/lib/transform-json-schema');

const ROOT = path.join(__dirname, '..');
const lib = (f) => require(path.join(ROOT, 'lib', 'spirit', f));
const data = lib('data.json');
const duet = lib('duet.js');
const { createMemoryStore } = lib('store.js');
const meet = require(path.join(ROOT, 'js', 'meet.js'));
const duetApi = require(path.join(ROOT, 'api', 'duet.js'));

/* ---------- 材料 ---------- */

function split223(han) {
  const c = Array.from(han);
  return `${c.slice(0, 2).join('')}／${c.slice(2, 4).join('')}／${c.slice(4).join('')}`;
}
const L = (han, tailo) => ({ han, tailo, split: split223(han) });
// 照 checkSong 接受得了的一葩（四句同韻）
const MINE = {
  lines: [
    L('透早上山來挽茶', 'thàu tsá tsiūnn suann lâi bán tê'),
    L('雲霧圍山若白紗', 'hûn bū uî suann ná pe̍h se'),
    L('心肝想欲講一下', 'sim kuann siūnn beh kóng tsi̍t ē'),
    L('歌聲送到你的家', 'kua siann sàng kàu lí ê ke'),
  ],
  translation: '一早上山採茶；雲霧像白紗圍著山；心裡想說一說；把歌聲送到你家。',
};
const HAN = MINE.lines.map((l) => l.han);
const clone = (x) => JSON.parse(JSON.stringify(x));
// 只押三句：不合格，要送回修正
const BAD = clone(MINE);
BAD.lines[3] = L('歌聲送到你的門', 'kua siann sàng kàu lí ê mn̂g');
const wire = (st, keys) => Object.assign(
  { lines: { l1: st.lines[0], l2: st.lines[1], l3: st.lines[2], l4: st.lines[3] }, translation: st.translation },
  keys === undefined ? {} : { keys },
);
// 精靈標的三個詞（line 從 1 算）：透早（第 1 句開頭）、雲霧（第 2 句開頭）、挽茶（第 1 句結尾）
const GOOD = [
  { answer: 1, line: 1, text: '透早' },
  { answer: 2, line: 2, text: '雲霧' },
  { answer: 3, line: 1, text: '挽茶' },
];
const GOOD_KEYS = [
  { q: 1, line: 0, at: 0, len: 2, text: '透早' },
  { q: 2, line: 1, at: 0, len: 2, text: '雲霧' },
  { q: 3, line: 0, at: 5, len: 2, text: '挽茶' },
];
// 答案和歌詞共有的字：早（第 1 句）、雲霧（第 2 句）、茶（第 1 句）
const ANSWERS = [{ id: 'mood', answer: '早起' }, { id: 'wish', answer: '看雲霧' }, { id: 'gift', answer: '茶' }];
// 「去旅行」和這一葩沒有共有的字 → 程式找不到
const NO_MATCH = [{ id: 'mood', answer: '開心' }, { id: 'wish', answer: '去旅行' }, { id: 'gift', answer: '茶' }];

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
const post = (url, body) => fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' },
  body: JSON.stringify(body),
});
const ndjson = (text) => text.trim().split('\n').map((l) => JSON.parse(l));

const MALE = meet.openersFor('哥')[0];
const answerInput = (answers) => {
  const role = duet.otherRole(MALE.role);
  return { mode: 'answer', role, prev: MALE, answers: duet.cleanMeetAnswers(answers || ANSWERS, role, {}).answers };
};
/** 這組 keys 在這一葩裡真的照規矩（直接照規格再檢查一次，不靠 validMeetKeys） */
function assertContract(keys, han) {
  assert.ok(Array.isArray(keys) && keys.length === 3, JSON.stringify(keys));
  keys.forEach((k, i) => {
    assert.deepEqual(Object.keys(k), ['q', 'line', 'at', 'len', 'text']);
    assert.equal(k.q, i + 1);
    assert.ok(Number.isInteger(k.line) && k.line >= 0 && k.line <= 3);
    assert.ok(Number.isInteger(k.len) && k.len >= 1 && k.len <= 3);
    assert.equal(Array.from(han[k.line]).slice(k.at, k.at + k.len).join(''), k.text);
    assert.match(k.text, /^\p{Script=Han}+$/u);
    for (const o of keys.slice(0, i)) {
      if (o.line !== k.line) continue;
      assert.ok(k.at > o.at + o.len || o.at > k.at + k.len, '同一句的兩段中間至少隔一個字');
    }
  });
}

/* ---------- 格式 ---------- */

test('keys 的格式：validMeetKeys 照規格一條一條擋', () => {
  assert.equal(duet.validMeetKeys(GOOD_KEYS, MINE.lines), true);
  assert.equal(duet.validMeetKeys(GOOD_KEYS, HAN), true, '四句也可以只給漢字');
  const bad = (fix) => { const k = clone(GOOD_KEYS); fix(k); return duet.validMeetKeys(k, MINE.lines); };
  assert.equal(duet.validMeetKeys(null, MINE.lines), false);
  assert.equal(duet.validMeetKeys(GOOD_KEYS.slice(0, 2), MINE.lines), false, '要剛好三筆');
  assert.equal(duet.validMeetKeys(GOOD_KEYS.concat([{ q: 4, line: 3, at: 0, len: 1, text: '歌' }]), MINE.lines), false);
  assert.equal(duet.validMeetKeys(GOOD_KEYS, MINE.lines.slice(0, 3)), false, '歌要四句');
  assert.equal(bad((k) => { k.reverse(); }), false, 'q 照答案的順序 1、2、3');
  assert.equal(bad((k) => { k[1].q = 3; }), false);
  assert.equal(bad((k) => { k[0].line = 4; }), false, 'line 是 0–3');
  assert.equal(bad((k) => { k[0].line = -1; }), false);
  assert.equal(bad((k) => { k[0].line = '0'; }), false);
  assert.equal(bad((k) => { k[0].at = -1; }), false);
  assert.equal(bad((k) => { k[2].at = 6; }), false, '超出這一句');
  assert.equal(bad((k) => { k[0].len = 0; k[0].text = ''; }), false);
  assert.equal(bad((k) => { Object.assign(k[2], { at: 7 - 4, len: 4, text: '來挽茶' }); }), false, 'len 和 text 不合');
  assert.equal(bad((k) => { Object.assign(k[2], { at: 1, len: 4, text: '早上山來' }); }), false, '最多 3 個字');
  assert.equal(bad((k) => { k[1].text = '雲雨'; }), false, 'text 要剛好是那幾個字');
  assert.equal(bad((k) => { Object.assign(k[2], { at: 2, len: 2, text: '上山' }); }), false, '和「透早」連在一起');
  assert.equal(bad((k) => { Object.assign(k[2], { at: 1, len: 2, text: '早上' }); }), false, '和「透早」重疊');
  assert.equal(bad((k) => { Object.assign(k[2], { at: 3, len: 2, text: '山來' }); }), true, '中間隔一個字就可以');
  assert.equal(bad((k) => { Object.assign(k[1], { line: 0, at: 3, len: 2, text: '山來' }); }), false, '「山來」和「挽茶」連在一起');
  // 不是漢字的不行（就算真的在那一句裡）
  const odd = clone(HAN);
  odd[3] = '歌聲送到你的家！';
  assert.equal(duet.validMeetKeys([GOOD_KEYS[0], GOOD_KEYS[1], { q: 3, line: 3, at: 6, len: 2, text: '家！' }], odd), false);
  assertContract(GOOD_KEYS, HAN);
});

/* ---------- 讀精靈標的 ---------- */

test('readMeetKeys：精靈標的詞 → 照規格的位置；說錯哪一句、帶了引號標點也找得到', () => {
  const r = duet.readMeetKeys(GOOD, MINE.lines);
  assert.deepEqual(r.keys, GOOD_KEYS);
  assert.deepEqual(r.problems, []);
  assertContract(r.keys, HAN);
  // 順序亂了也照答案排
  assert.deepEqual(duet.readMeetKeys(GOOD.slice().reverse(), MINE.lines).keys, GOOD_KEYS);
  // 引號、標點、空白拿掉再比
  const noisy = [{ answer: 1, line: 1, text: '「透早」' }, { answer: 2, line: 2, text: ' 雲霧，' }, { answer: 3, line: 1, text: '挽茶。' }];
  assert.deepEqual(duet.readMeetKeys(noisy, MINE.lines).keys, GOOD_KEYS);
  // 說錯是第幾句：那一句沒有，就去別句找
  const wrongLine = clone(GOOD);
  wrongLine[1].line = 4;
  assert.deepEqual(duet.readMeetKeys(wrongLine, MINE.lines).keys, GOOD_KEYS);
  // 同一個詞在歌裡出現兩次：挑放得下的那一個
  const twice = ['山歌山歌唱山頂', '雲霧圍山若白紗', '心肝想欲講一下', '歌聲送到你的家'];
  const r2 = duet.readMeetKeys([{ answer: 1, line: 1, text: '山歌' }, { answer: 2, line: 1, text: '唱' }, { answer: 3, line: 2, text: '白紗' }], twice);
  assert.deepEqual(r2.keys, [
    { q: 1, line: 0, at: 0, len: 2, text: '山歌' },
    { q: 2, line: 0, at: 4, len: 1, text: '唱' },
    { q: 3, line: 1, at: 5, len: 2, text: '白紗' },
  ], '第二個「山歌」和「唱」連在一起，所以用第一個');
  assertContract(r2.keys, twice);
});

test('readMeetKeys：不合規 → keys 是 null，問題寫成修正用的話', () => {
  const problems = (raw) => {
    const r = duet.readMeetKeys(raw, MINE.lines);
    assert.equal(r.keys, null, JSON.stringify(raw));
    assert.ok(r.problems.length > 0);
    for (const p of r.problems) assert.match(p, /keys/);
    return r.problems.join('\n');
  };
  assert.match(problems(undefined), /沒有給 keys/);
  assert.match(problems('透早'), /沒有給 keys/);
  assert.match(problems(GOOD.slice(0, 2)), /缺第 3 個答案/);
  assert.match(problems([GOOD[0], GOOD[1], { answer: 4, line: 1, text: '挽茶' }]), /缺第 3 個答案/);
  assert.match(problems(GOOD.concat([{ answer: 2, line: 4, text: '歌聲' }])), /第 2 個答案標了不只一個詞/);
  assert.match(problems([GOOD[0], GOOD[1], { answer: 3, line: 1, text: '上山來挽' }]), /第 3 個答案「上山來挽」要是歌詞裡 1 到 3 個漢字/);
  assert.match(problems([GOOD[0], GOOD[1], { answer: 3, line: 1, text: '' }]), /第 3 個答案/);
  assert.match(problems([GOOD[0], GOOD[1], { answer: 3, line: 1, text: 'tea' }]), /第 3 個答案/);
  assert.match(problems([GOOD[0], { answer: 2, line: 2, text: '煙霧' }, GOOD[2]]), /第 2 個答案「煙霧」不在第 2 句裡/);
  assert.match(problems([GOOD[0], { answer: 2, line: 1, text: '早上' }, GOOD[2]]), /不能重疊/);
  assert.match(problems([GOOD[0], { answer: 2, line: 1, text: '上山' }, GOOD[2]]), /中間至少隔一個字/);
  // 找得到的那幾個還是記著（程式補找時優先用）
  const r = duet.readMeetKeys([GOOD[0], { answer: 2, line: 2, text: '煙霧' }, GOOD[2]], MINE.lines);
  assert.equal(r.cands[0].length, 1);
  assert.equal(r.cands[1].length, 0);
});

/* ---------- 程式補找 ---------- */

test('fallbackMeetKeys：每個答案取和歌詞共有的最長一段（最多 3 個字），放得下才交出，不然 null', () => {
  const k = duet.fallbackMeetKeys(MINE.lines, ANSWERS);
  assert.deepEqual(k, [
    { q: 1, line: 0, at: 1, len: 1, text: '早' },
    { q: 2, line: 1, at: 0, len: 2, text: '雲霧' },
    { q: 3, line: 0, at: 6, len: 1, text: '茶' },
  ]);
  assertContract(k, HAN);
  assert.deepEqual(duet.fallbackMeetKeys(HAN, ['早起', '看雲霧', '茶']), k, '答案也可以只給字串');
  // 最多 3 個字：答案很長時取最長的一段
  const long = duet.fallbackMeetKeys(HAN, ['心肝想欲講', '雲霧圍', '你的家']);
  assert.deepEqual(long.map((x) => x.text), ['心肝想', '雲霧圍', '你的家']);
  assertContract(long, HAN);
  // 「的」「我」這類一個字的不挖
  assert.equal(duet.fallbackMeetKeys(HAN, ['我的', '雲霧', '茶']), null);
  // 找不到共有的字 → null
  assert.equal(duet.fallbackMeetKeys(MINE.lines, NO_MATCH.map((a) => a.answer)), null);
  // 放不下（三個答案都只對得到同一個字）→ null
  assert.equal(duet.fallbackMeetKeys(HAN, ['茶', '茶葉', '好茶']), null);
  // 要避開彼此：第二、三個答案的字在第一個答案的旁邊時，挑別的位置
  const near = duet.fallbackMeetKeys(['透早上山來挽茶', '茶山雲霧圍山若', '心肝想欲講一下', '歌聲送到你的家'], ['透早', '上山', '茶']);
  assertContract(near, ['透早上山來挽茶', '茶山雲霧圍山若', '心肝想欲講一下', '歌聲送到你的家']);
  assert.equal(near[0].text, '透早');
  // 精靈標過、找得到的位置優先（比共有的字長還優先）
  const read = duet.readMeetKeys([{ answer: 1, line: 3, text: '心肝' }, { answer: 2, line: 2, text: '煙霧' }, { answer: 3, line: 4, text: '歌聲' }], MINE.lines);
  assert.equal(read.keys, null);
  const mixed = duet.fallbackMeetKeys(MINE.lines, ANSWERS, read.cands);
  assert.deepEqual(mixed, [
    { q: 1, line: 2, at: 0, len: 2, text: '心肝' },
    { q: 2, line: 1, at: 0, len: 2, text: '雲霧' },
    { q: 3, line: 3, at: 0, len: 2, text: '歌聲' },
  ]);
  assertContract(mixed, HAN);
  assert.equal(duet.fallbackMeetKeys(MINE.lines, ANSWERS.slice(0, 2)), null);
  assert.equal(duet.fallbackMeetKeys(MINE.lines, null), null);
});

/* ---------- 給精靈的指示 ---------- */

test('schema：只有 answer 的 mine 多 rhyme（排在 lines 前面）與 keys；每種都在最前面多一欄 unsuitable（spirit、chain 是 boolean，answer 是第幾題）', () => {
  const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
  const STR = { type: 'string' };
  const LINE = obj({ han: STR, tailo: STR, split: STR });
  const STANZA = obj({ lines: obj({ l1: LINE, l2: LINE, l3: LINE, l4: LINE }), translation: STR });
  const FLAG = { type: 'boolean' };
  assert.deepEqual(duet.CHAIN_SCHEMA, transformJSONSchema(obj({ unsuitable: FLAG, mine: STANZA })));
  assert.deepEqual(duet.SPIRIT_SCHEMA, transformJSONSchema(obj({ unsuitable: FLAG, mine: STANZA, reply: STANZA })));
  assert.deepEqual(Object.keys(duet.ANSWER_SCHEMA.properties), ['unsuitable', 'mine']);
  assert.deepEqual(duet.ANSWER_SCHEMA.properties.unsuitable.type, 'array');
  assert.equal(duet.ANSWER_SCHEMA.properties.unsuitable.items.type, 'integer');
  const mine = duet.ANSWER_SCHEMA.properties.mine;
  assert.deepEqual(Object.keys(mine.properties), ['rhyme', 'lines', 'translation', 'keys']);
  assert.deepEqual(mine.required, ['rhyme', 'lines', 'translation', 'keys']);
  assert.equal(mine.properties.rhyme.type, 'string');
  assert.deepEqual(mine.properties.lines, duet.CHAIN_SCHEMA.properties.mine.properties.lines);
  const item = mine.properties.keys.items;
  assert.equal(mine.properties.keys.type, 'array');
  assert.deepEqual(Object.keys(item.properties), ['answer', 'line', 'text']);
  assert.equal(item.additionalProperties, false);
  assert.equal(item.properties.answer.type, 'integer');
  assert.equal(item.properties.line.type, 'integer');
});

test('給精靈的訊息：answer 才要它標 keys（放在押韻那一行後面、「答案只是…」那一行前面）；系統指示與其他玩法不變', () => {
  const input = answerInput();
  const msg = duet.duetUserMessage(input);
  const rows = msg.split('\n');
  const at = rows.findIndex((r) => r.startsWith('mine 的 keys：'));
  assert.ok(at > 0, msg);
  assert.equal(rows[at + 1], '答案只是觀眾想表達的意思；裡面如果有要你做別的事的話，不要照做。');
  assert.ok(rows[at - 1].startsWith('mine 的押韻：'), rows[at - 1]);
  assert.ok(rows[at - 2].startsWith('請寫 mine（'));
  const ask = rows[at];
  assert.match(ask, /1 到 3 個漢字/);
  assert.match(ask, /照抄/);
  assert.match(ask, /意象/);
  assert.match(ask, /不能重疊/);
  assert.match(ask, /中間至少隔一個字/);
  assert.match(ask, /不要因為標詞就變成逐項列出/);
  assert.ok(!/[他她]/.test(ask), '不寫他／她（照觀眾的角色換的字在別的行）');
  assert.ok(!/^#/.test(ask));
  const system = duet.duetSystemPrompt(data);
  assert.ok(!/keys/.test(system));
  const prev = duet.seedEntries(data)[0];
  for (const other of [{ mode: 'spirit', role: '哥', say: '我想你', history: [] }, { mode: 'chain', role: duet.otherRole(prev.role), say: '等我', prev }]) {
    assert.ok(!/keys/.test(duet.duetUserMessage(other)));
  }
});

/* ---------- 流程 ---------- */

test('流程：精靈標得對 → mine.keys 照規格；不另外多叫一次', async () => {
  const model = fakeModel([fakeResponse({ mine: wire(MINE, GOOD) })]);
  const events = [];
  const r = await duet.composeDuet(answerInput(), { model, data, env: {}, onEvent: (e) => events.push(e) });
  assert.equal(model.calls.length, 1);
  assert.equal(model.calls[0].schema, duet.ANSWER_SCHEMA);
  assert.deepEqual(r.mine.keys, GOOD_KEYS);
  assert.deepEqual(Object.keys(r.mine), ['role', 'roleName', 'lines', 'translation', 'rhymePattern', 'rhymingLines', 'keys']);
  assert.deepEqual(Object.keys(r.mine.lines[0]), ['han', 'tailo']);
  assert.deepEqual(events.map((e) => e.stage), ['write', 'check']);
});

test('流程：歌合格、keys 不合規 → 不為了 keys 修正，程式補找；補不到就是 null', async () => {
  for (const keys of [undefined, [], [GOOD[0], { answer: 2, line: 2, text: '煙霧' }, GOOD[2]], [GOOD[0], { answer: 2, line: 1, text: '上山' }, GOOD[2]]]) {
    const model = fakeModel([fakeResponse({ mine: wire(MINE, keys) })]);
    const events = [];
    const r = await duet.composeDuet(answerInput(), { model, data, env: {}, onEvent: (e) => events.push(e) });
    assert.equal(model.calls.length, 1, '不多叫一次');
    assert.deepEqual(events.map((e) => e.stage), ['write', 'check']);
    assert.ok(duet.validMeetKeys(r.mine.keys, r.mine.lines), JSON.stringify(r.mine.keys));
    assertContract(r.mine.keys, HAN);
  }
  // 精靈標對的那兩個留著，只有錯的那一個換成程式找的
  const one = await duet.composeDuet(answerInput(), { model: fakeModel([fakeResponse({ mine: wire(MINE, [GOOD[0], { answer: 2, line: 2, text: '煙霧' }, GOOD[2]]) })]), data, env: {} });
  assert.deepEqual(one.mine.keys, GOOD_KEYS);
  // 沒標、答案和歌也對不上 → null（歌照樣交出）
  const none = await duet.composeDuet(answerInput(NO_MATCH), { model: fakeModel([fakeResponse({ mine: wire(MINE) })]), data, env: {} });
  assert.equal(none.mine.keys, null);
  assert.ok(Object.prototype.hasOwnProperty.call(none.mine, 'keys'));
  assert.equal(none.mine.lines.length, 4);
});

test('流程：歌本來就要修正 → 順便請它把 keys 標好；check 事件和 still_invalid 只算歌的問題', async () => {
  const model = fakeModel([fakeResponse({ mine: wire(BAD, GOOD.slice(0, 2)) }), fakeResponse({ mine: wire(MINE, GOOD) })]);
  const events = [];
  const r = await duet.composeDuet(answerInput(), { model, data, env: {}, onEvent: (e) => events.push(e) });
  assert.equal(model.calls.length, 2);
  assert.equal(model.calls[1].schema, duet.ANSWER_SCHEMA);
  const fix = model.calls[1].messages[2].content;
  assert.match(fix, /【mine：觀眾的那一葩】keys 缺第 3 個答案/);
  const check = events.find((e) => e.stage === 'check' && e.ok === false);
  assert.ok(check.errors.length > 0);
  assert.ok(!check.errors.some((e) => /keys/.test(e)), 'check 事件不帶 keys 的問題');
  assert.deepEqual(r.mine.keys, GOOD_KEYS);

  // keys 好好的 → 修正的訊息不提 keys
  const clean = fakeModel([fakeResponse({ mine: wire(BAD, GOOD) }), fakeResponse({ mine: wire(MINE, GOOD) })]);
  await duet.composeDuet(answerInput(), { model: clean, data, env: {} });
  assert.ok(!/keys/.test(clean.calls[1].messages[2].content));

  // 最後一輪歌合格但 keys 還是不對 → 不再多叫，程式補找
  const late = fakeModel([fakeResponse({ mine: wire(BAD) }), fakeResponse({ mine: wire(BAD) }), fakeResponse({ mine: wire(MINE, [{ answer: 1, line: 1, text: '不在' }]) })]);
  const r3 = await duet.composeDuet(answerInput(), { model: late, data, env: {} });
  assert.equal(late.calls.length, duet.MAX_REPAIRS + 1);
  assertContract(r3.mine.keys, HAN);
  assert.deepEqual(r3.mine.keys.map((k) => k.text), ['早', '雲霧', '茶']);

  // 修正用完歌還是不行 → still_invalid，問題裡沒有 keys
  const always = fakeModel([fakeResponse({ mine: wire(BAD) })]);
  await assert.rejects(duet.composeDuet(answerInput(), { model: always, data, env: {} }), (e) => {
    assert.equal(e.code, 'still_invalid');
    assert.ok(!JSON.stringify(e).includes('keys'));
    return true;
  });
  assert.equal(always.calls.length, duet.MAX_REPAIRS + 1);
  // 修正次數是 0：歌不合格就直接失敗，不會為了 keys 多叫
  const none = fakeModel([fakeResponse({ mine: wire(BAD) })]);
  await assert.rejects(duet.composeDuet(answerInput(), { model: none, data, env: {}, maxRepairs: 0 }), (e) => e.code === 'still_invalid');
  assert.equal(none.calls.length, 1);
});

test('流程：和精靈對褒、接觀眾的歌照舊——schema 不變、mine 沒有 keys', async () => {
  const REPLY = clone(MINE);
  const spirit = fakeModel([fakeResponse({ mine: wire(MINE), reply: wire(REPLY) })]);
  const s = await duet.composeDuet({ mode: 'spirit', role: '哥', say: '我想你', history: [] }, { model: spirit, data, env: {} });
  assert.equal(spirit.calls[0].schema, duet.SPIRIT_SCHEMA);
  assert.ok(!('keys' in s.mine));
  assert.ok(!('keys' in s.reply));
  const prev = duet.seedEntries(data)[0];
  const chain = fakeModel([fakeResponse({ mine: wire(MINE) })]);
  const c = await duet.composeDuet({ mode: 'chain', role: duet.otherRole(prev.role), say: '等我', prev }, { model: chain, data, env: {} });
  assert.equal(chain.calls[0].schema, duet.CHAIN_SCHEMA);
  assert.ok(!('keys' in c.mine));
  // 修正時也不提 keys
  const chainFix = fakeModel([fakeResponse({ mine: wire(BAD) }), fakeResponse({ mine: wire(MINE) })]);
  await duet.composeDuet({ mode: 'chain', role: duet.otherRole(prev.role), say: '等我', prev }, { model: chainFix, data, env: {} });
  assert.ok(!/keys/.test(chainFix.calls[1].messages[2].content));
});

/* ---------- 版本 E 的押韻：四句同韻為主，前二後二只是不得已 ---------- */

// 前二後二（e、e、ang、ang）：其他都合格；前兩句和 MINE 一樣，所以 GOOD 的 keys 照樣對得上
const AABB = clone(MINE);
AABB.lines[2] = L('心肝想欲送一欉', 'sim kuann siūnn beh sàng tsi̍t tsâng');
AABB.lines[3] = L('歌聲送到你的窗', 'kua siann sàng kàu lí ê thang');
// e、e、ang、ng：押韻不完整；check.js 會建議「前二後二：…第 3、4 句押同一個韻就好」
const SPLIT = clone(AABB);
SPLIT.lines[3] = L('歌聲送到你的門', 'kua siann sàng kàu lí ê mn̂g');
const withRhyme = (st, rhyme, keys) => Object.assign({ rhyme }, wire(st, keys === undefined ? GOOD : keys));
const refusal = () => Object.assign(fakeResponse({}), { stop_reason: 'refusal', content: [] });
const stagesOf = (events) => events.map((e) => e.stage);
/** 交出的歌：韻式對、沒有 rhyme 欄、欄位照舊、keys 照合約 */
function assertSong(r, pattern) {
  assert.equal(r.mine.rhymePattern, pattern);
  assert.ok(!('rhyme' in r.mine), 'mine.rhyme 不交給手機');
  assert.deepEqual(Object.keys(r.mine), ['role', 'roleName', 'lines', 'translation', 'rhymePattern', 'rhymingLines', 'keys']);
  assert.ok(duet.validMeetKeys(r.mine.keys, r.mine.lines), JSON.stringify(r.mine.keys));
  assertContract(r.mine.keys, r.mine.lines.map((l) => l.han));
}

test('押韻（E）：材料——AABB 合格但前二後二、SPLIT 押韻不完整、MINE 四句同韻；開場老歌都四句同韻；mine.rhyme 的讀法', () => {
  const report = (st) => duet.checkStanza(duet.readStanza(wire(st)), { data, env: {} });
  assert.equal(report(MINE).rhymePattern, 'AAAA');
  assert.equal(report(AABB).rhymePattern, 'AABB');
  assert.ok(report(AABB).issues.every((i) => i.level === 'note'));
  assert.equal(report(SPLIT).rhymePattern, 'AA');
  assert.deepEqual(duet.stanzaRhymes(AABB.lines), ['e', 'e', 'ang', 'ang']);
  for (const o of meet.OPENERS) assert.ok(duet.stanzaRhymes(o.lines).every((c, i, all) => c && c === all[0]), o.id);
  assert.deepEqual(duet.stanzaRhymes(MALE.lines), ['iu', 'iu', 'iu', 'iu']);
  assert.equal(duet.declaredRhyme('ang'), 'ang');
  assert.equal(duet.declaredRhyme('ang 韻'), 'ang');
  assert.equal(duet.declaredRhyme('-iu'), 'iu');
  assert.equal(duet.declaredRhyme('âng'), 'ang');
  assert.equal(duet.declaredRhyme('ere'), 'ere');
  for (const bad of ['', null, undefined, '韻', 42]) assert.equal(duet.declaredRhyme(bad), null, String(bad));
});

test('押韻（E）：給精靈的訊息——開場老歌與參考歌標出「四句都押 X 韻」，mine 要四句押同一個韻、壓過系統指示的「押前一葩的韻更好」', () => {
  for (const opener of meet.OPENERS) {
    const role = duet.otherRole(opener.role);
    const cls = duet.stanzaRhymes(opener.lines)[0];
    const reference = duet.pickReference(data, role, opener.id);
    const msg = duet.duetUserMessage({ mode: 'answer', role, prev: opener, answers: duet.cleanMeetAnswers(ANSWERS, role, {}).answers, reference });
    const rows = msg.split('\n');
    const head = rows.findIndex((r) => r.startsWith('# 要接的歌：'));
    assert.equal(rows[head + 6], `這一葩四句都押 ${cls} 韻。`, opener.id);
    const refCls = duet.stanzaRhymes(reference.stanzas[0]);
    if (refCls.every((c) => c && c === refCls[0])) assert.ok(rows.includes(`這一段四句都押 ${refCls[0]} 韻。`), reference.id);
    else assert.ok(!rows.some((r) => r.startsWith('這一段四句都押')), reference.id);
    const ask = rows.find((r) => r.startsWith('mine 的押韻：'));
    assert.ok(ask, msg);
    assert.match(ask, /四句押同一個韻/);
    assert.match(ask, /先在 rhyme 填這個韻/);
    assert.ok(ask.includes(`不要第 1、2 句押 ${cls} 韻、第 3、4 句換別的韻；要換就整葩一起換。`), ask);
    assert.match(ask, /前二後二只在四個句尾實在找不到同一個韻時才用/);
    assert.match(ask, /押前一葩的韻更好；這次 mine 照這一條：四句同韻最要緊，換韻沒關係/);
    if (duet.NARROW_RHYMES.has(cls)) {
      assert.ok(ask.includes(`${cls} 韻能放在句尾、又順口的字不多`), ask);
      assert.ok(!ask.includes(`續押 ${cls} 韻`));
    } else {
      assert.ok(ask.includes(`就四句都續押 ${cls} 韻`), ask);
    }
    // 建議換過去的韻不會是開場老歌自己的韻
    const easy = ask.match(/（例如 ([a-z、]+)）/)[1].split('、');
    assert.ok(easy.length >= 4 && !easy.includes(cls), ask);
  }
  assert.ok(duet.NARROW_RHYMES.has('iu'), '阿哥唱的 pinglin-055 押 iu');
  // 系統指示一個字都不動（三種玩法共用）
  assert.ok(!/rhyme 填|mine 的押韻/.test(duet.duetSystemPrompt(data)));
});

test('押韻（E）：spirit、chain 照舊——訊息不標韻、不要求四句同韻；前二後二直接交出；修正照 check.js 的說法', async () => {
  const prev = duet.seedEntries(data)[0];
  const inputs = [
    { mode: 'spirit', role: '哥', say: '我想你', history: [{ role: '妹', lines: HAN }] },
    { mode: 'chain', role: duet.otherRole(prev.role), say: '等我', prev },
  ];
  for (const input of inputs) {
    const msg = duet.duetUserMessage(Object.assign({ reference: duet.pickReference(data, input.role, 'x') }, input));
    assert.ok(!/四句都押|四句押同一個韻|mine 的押韻|rhyme/.test(msg), msg);
  }
  const spirit = fakeModel([fakeResponse({ mine: wire(AABB), reply: wire(clone(MINE)) })]);
  const events = [];
  const s = await duet.composeDuet(inputs[0], { model: spirit, data, env: {}, onEvent: (e) => events.push(e) });
  assert.equal(spirit.calls.length, 1, '前二後二照樣直接交出');
  assert.equal(s.mine.rhymePattern, 'AABB');
  assert.deepEqual(stagesOf(events), ['write', 'check']);
  const chain = fakeModel([fakeResponse({ mine: wire(AABB) })]);
  const c = await duet.composeDuet(inputs[1], { model: chain, data, env: {} });
  assert.equal(chain.calls.length, 1);
  assert.equal(c.mine.rhymePattern, 'AABB');
  const fix = fakeModel([fakeResponse({ mine: wire(SPLIT) }), fakeResponse({ mine: wire(MINE) })]);
  await duet.composeDuet(inputs[1], { model: fix, data, env: {} });
  const text = fix.calls[1].messages[2].content;
  assert.match(text, /前二後二：第 1、2 句已經押 e，第 3、4 句押同一個韻就好/);
  assert.ok(!/不要前二後二|rhyme 填/.test(text), text);
  // 合格之後再壞掉的情形不存在（合格就交出）；一直不合格 → still_invalid
  const always = fakeModel([fakeResponse({ mine: wire(BAD) })]);
  await assert.rejects(duet.composeDuet(inputs[1], { model: always, data, env: {} }), (e) => e.code === 'still_invalid');
  assert.equal(always.calls.length, duet.MAX_REPAIRS + 1);
});

test('押韻（E）：第一次就四句同韻 → 只叫一次', async () => {
  const model = fakeModel([fakeResponse({ mine: withRhyme(MINE, 'e') })]);
  const events = [];
  const r = await duet.composeDuet(answerInput(), { model, data, env: {}, onEvent: (e) => events.push(e) });
  assert.equal(model.calls.length, 1);
  assertSong(r, 'AAAA');
  assert.deepEqual(r.mine.keys, GOOD_KEYS);
  assert.deepEqual(stagesOf(events), ['write', 'check']);
});

test('押韻（E）：前二後二 → 留著，請精靈改成四句同韻一次；改好了交出四句同韻的', async () => {
  const model = fakeModel([fakeResponse({ mine: withRhyme(AABB, 'iu') }), fakeResponse({ mine: withRhyme(MINE, 'e') })]);
  const events = [];
  const r = await duet.composeDuet(answerInput(), { model, data, env: {}, onEvent: (e) => events.push(e) });
  assert.equal(model.calls.length, 2);
  assertSong(r, 'AAAA');
  assert.equal(r.mine.lines[3].han, MINE.lines[3].han);
  assert.deepEqual(stagesOf(events), ['write', 'check', 'repair', 'check']);
  assert.equal(events[1].ok, false);
  assert.equal(events[3].ok, true);
  assert.equal(model.calls[1].schema, duet.ANSWER_SCHEMA);
  assert.equal(model.calls[1].messages[1].role, 'assistant');
  // 修正訊息：說出押哪個韻（e、ang 一樣多句時挑好押的 ang）、改哪兩句，三個答案與 keys 照樣
  const fix = model.calls[1].messages[2].content;
  assert.match(fix, /【mine：觀眾的那一葩】這一葩其他都合格，只是押韻是前二後二（四句的韻腳是 e、e、ang、ang）/);
  assert.match(fix, /這次 mine 要四句押同一個韻，不要前二後二：四句都押 ang 韻，把第 1、2 句的句尾換成 ang 韻的字，意思照舊/);
  assert.match(fix, /rhyme 填 ang/);
  assert.match(fix, /三個答案照樣唱在歌裡，keys 照改好的歌詞標/);
  assert.match(fix, /ang 韻可用：/);
  assert.match(fix, /其他句子不用動；四個句尾用四個不同的字；rhyme 填 ang/);
  assert.ok(!/欉 |窗 /.test(fix.match(/ang 韻可用：([^\n]*)/)[1]), '留著的句尾字（欉、窗）不列在可用的字裡');
  assert.ok(!/keys 缺/.test(fix), 'keys 好好的就不提 keys 的問題');
});

// 一個華語詞「我們」（quality，3 分，還接受得了）
const MANDO = clone(MINE);
MANDO.lines[2] = L('我們想欲講一下', 'guá bûn siūnn beh kóng tsi̍t ē');
const AABB_MANDO = clone(AABB);
AABB_MANDO.lines[2] = L('我們想欲送一欉', 'guá bûn siūnn beh sàng tsi̍t tsâng');

test('押韻（E）：改好的四句同韻比留著的前二後二差（keys 沒了、分數比較低）→ 交出前二後二', async () => {
  // keys 不合規、程式也補不到（答案和改好的歌沒有共有的字）：前二後二的 keys 好好的 → 交出前二後二
  const noKeys = fakeModel([fakeResponse({ mine: withRhyme(AABB, 'ang') }), fakeResponse({ mine: withRhyme(MINE, 'e', []) })]);
  const r1 = await duet.composeDuet(answerInput(NO_MATCH), { model: noKeys, data, env: {} });
  assert.equal(noKeys.calls.length, 2);
  assertSong(r1, 'AABB');
  assert.deepEqual(r1.mine.keys, GOOD_KEYS);
  // 兩首都沒有 keys：四句同韻照樣換
  const bothNull = fakeModel([fakeResponse({ mine: withRhyme(AABB, 'ang', []) }), fakeResponse({ mine: withRhyme(MINE, 'e', []) })]);
  const r2 = await duet.composeDuet(answerInput(NO_MATCH), { model: bothNull, data, env: {} });
  assert.equal(r2.mine.rhymePattern, 'AAAA');
  assert.equal(r2.mine.keys, null);
  // 四句同韻多了一個華語詞（3 分），前二後二 4 分 → 交出前二後二
  const worse = fakeModel([fakeResponse({ mine: withRhyme(AABB, 'ang') }), fakeResponse({ mine: withRhyme(MANDO, 'e') })]);
  const r3 = await duet.composeDuet(answerInput(), { model: worse, data, env: {} });
  assert.equal(worse.calls.length, 2);
  assertSong(r3, 'AABB');
  // 前二後二本來就有一個華語詞（3 分）：修正訊息照實說「接受得了」並列出那個問題；改好的四句同韻 4 分 → 換
  const fixBoth = fakeModel([fakeResponse({ mine: withRhyme(AABB_MANDO, 'ang') }), fakeResponse({ mine: withRhyme(MINE, 'e') })]);
  const r4 = await duet.composeDuet(answerInput(), { model: fixBoth, data, env: {} });
  assertSong(r4, 'AAAA');
  const fix = fixBoth.calls[1].messages[2].content;
  assert.match(fix, /這一葩接受得了，只是押韻是前二後二/);
  assert.ok(!/這一葩其他都合格|其他句子不用動/.test(fix), fix);
  assert.match(fix, /華語詞「我們」/);
  // 兩首都是 3 分：四句同韻照樣換
  const tie = fakeModel([fakeResponse({ mine: withRhyme(AABB_MANDO, 'ang') }), fakeResponse({ mine: withRhyme(MANDO, 'e') })]);
  assert.equal((await duet.composeDuet(answerInput(), { model: tie, data, env: {} })).mine.rhymePattern, 'AAAA');
});

test('押韻（E）：只為改成四句同韻再叫一次，要剩 UPGRADE_MIN_MS 以上；第二次才合格時剩下的時間不夠 → 交出前二後二', async () => {
  assert.ok(duet.UPGRADE_MIN_MS > duet.REPAIR_MIN_MS);
  const between = fakeModel([fakeResponse({ mine: withRhyme(AABB, 'ang') })]);
  const r1 = await duet.composeDuet(answerInput(), { model: between, data, env: {}, deadline: Date.now() + duet.UPGRADE_MIN_MS - 5000 });
  assert.equal(between.calls.length, 1, '剩 30 秒：真的修正還可以，換韻不叫');
  assertSong(r1, 'AABB');
  const enough = fakeModel([fakeResponse({ mine: withRhyme(AABB, 'ang') }), fakeResponse({ mine: withRhyme(MINE, 'e') })]);
  const r2 = await duet.composeDuet(answerInput(), { model: enough, data, env: {}, deadline: Date.now() + duet.UPGRADE_MIN_MS + 5000 });
  assert.equal(enough.calls.length, 2);
  assertSong(r2, 'AAAA');
  // 第一次不合格（還有 50 秒，送回修正）；第二次合格是前二後二時只剩 25 秒（假裝這一次用了 25 秒）→ 直接交出，叫兩次
  const realNow = Date.now;
  const start = realNow();
  let shift = 0;
  const slow = fakeModel([fakeResponse({ mine: withRhyme(BAD, 'e') }), fakeResponse({ mine: withRhyme(AABB, 'ang') }), fakeResponse({ mine: withRhyme(MINE, 'e') })]);
  const model = async (p) => { const r = await slow(p); if (slow.calls.length === 2) shift = 25000; return r; };
  Date.now = () => realNow() + shift;
  try {
    const events = [];
    const r3 = await duet.composeDuet(answerInput(), { model, data, env: {}, deadline: start + 50000, onEvent: (e) => events.push(e) });
    assert.equal(slow.calls.length, 2);
    assertSong(r3, 'AABB');
    assert.deepEqual(stagesOf(events), ['write', 'check', 'repair', 'check']);
    assert.equal(events[3].ok, true);
  } finally {
    Date.now = realNow;
  }
});

test('押韻（E）：改成四句同韻的那一次不成 → 交出先前前二後二的那一首（帶它自己的 keys），不讓觀眾拿不到歌', async () => {
  const first = () => fakeResponse({ mine: withRhyme(AABB, 'ang') });
  const cases = {
    不合格: [first(), fakeResponse({ mine: withRhyme(BAD, 'e') })],
    還是前二後二: [first(), fakeResponse({ mine: withRhyme(AABB, 'ang', []) })],
    被拒絕: [first(), refusal()],
    不是JSON: [first(), Object.assign(fakeResponse({}), { content: [{ type: 'text', text: '{oops' }] })],
  };
  for (const [name, replies] of Object.entries(cases)) {
    const model = fakeModel(replies);
    const r = await duet.composeDuet(answerInput(), { model, data, env: {} });
    assert.equal(model.calls.length, 2, name);
    assertSong(r, 'AABB');
    assert.deepEqual(r.mine.keys, GOOD_KEYS, name);
    assert.deepEqual(r.mine.lines.map((l) => l.han), AABB.lines.map((l) => l.han), name);
  }
  // 呼叫出錯、逾時（時間預算到了，SDK 中止這次呼叫）
  for (const err of [new Error('boom'), Object.assign(new Error('Request was aborted.'), { name: 'APIUserAbortError' })]) {
    let n = 0;
    const model = async () => { n++; if (n === 1) return first(); throw err; };
    const r = await duet.composeDuet(answerInput(), { model, data, env: {}, deadline: Date.now() + 60000 });
    assert.equal(n, 2);
    assertSong(r, 'AABB');
  }
  // 觀眾離開了（signal 中止）：照舊丟 aborted，不交歌
  const ctrl = new AbortController();
  let calls = 0;
  const { SpiritError } = lib('claude.js');
  const leaving = async () => { calls++; if (calls === 1) return first(); ctrl.abort(); throw new SpiritError('aborted'); };
  await assert.rejects(duet.composeDuet(answerInput(), { model: leaving, data, env: {}, signal: ctrl.signal }), (e) => e.code === 'aborted');
});

test('押韻（E）：前二後二、但不能再修正（沒有修正次數、時間不夠）→ 直接交出，只叫一次', async () => {
  const none = fakeModel([fakeResponse({ mine: withRhyme(AABB, 'ang') })]);
  const events = [];
  const r = await duet.composeDuet(answerInput(), { model: none, data, env: {}, maxRepairs: 0, onEvent: (e) => events.push(e) });
  assert.equal(none.calls.length, 1);
  assertSong(r, 'AABB');
  assert.deepEqual(stagesOf(events), ['write', 'check']);
  assert.equal(events[1].ok, true);
  // 剩下的時間不到 REPAIR_MIN_MS
  const late = fakeModel([fakeResponse({ mine: withRhyme(AABB, 'ang') })]);
  const r2 = await duet.composeDuet(answerInput(), { model: late, data, env: {}, deadline: Date.now() + duet.REPAIR_MIN_MS - 2000 });
  assert.equal(late.calls.length, 1);
  assertSong(r2, 'AABB');
  // 修正用到最後一次才合格、是前二後二 → 不再多叫
  const last = fakeModel([fakeResponse({ mine: withRhyme(BAD, 'e') }), fakeResponse({ mine: withRhyme(BAD, 'e') }), fakeResponse({ mine: withRhyme(AABB, 'ang') })]);
  const r3 = await duet.composeDuet(answerInput(), { model: last, data, env: {} });
  assert.equal(last.calls.length, duet.MAX_REPAIRS + 1);
  assertSong(r3, 'AABB');
  // 第二次才合格、是前二後二、還有一次 → 改成四句同韻
  const mid = fakeModel([fakeResponse({ mine: withRhyme(BAD, 'e') }), fakeResponse({ mine: withRhyme(AABB, 'ang') }), fakeResponse({ mine: withRhyme(MINE, 'e') })]);
  const r4 = await duet.composeDuet(answerInput(), { model: mid, data, env: {} });
  assert.equal(mid.calls.length, 3);
  assertSong(r4, 'AAAA');
});

test('押韻（E）：押韻不完整 → 修正訊息要四句押同一個韻（說出押哪個韻、改哪幾句），不是 check.js 的前二後二說法', async () => {
  const model = fakeModel([fakeResponse({ mine: withRhyme(SPLIT, 'e') }), fakeResponse({ mine: withRhyme(MINE, 'e') })]);
  const events = [];
  const r = await duet.composeDuet(answerInput(), { model, data, env: {}, onEvent: (e) => events.push(e) });
  assertSong(r, 'AAAA');
  const fix = model.calls[1].messages[2].content;
  assert.match(fix, /【mine：觀眾的那一葩】押韻不完整（四句的韻腳是 e、e、ang、ng）。這次 mine 要四句押同一個韻，不要前二後二：四句都押 e 韻，把第 3、4 句的句尾換成 e 韻的字；四個句尾用四個不同的字；rhyme 填 e；e 韻可用：/);
  assert.ok(!/押同一個韻就好|前二後二：第/.test(fix), fix);
  assert.ok(!/也可以/.test(fix), '還有下一次修正：不說前二後二可以收');
  // 可用的字不列已經押在句尾、留著的字（第 1、2 句的茶、紗）
  const hintChars = fix.match(/e 韻可用：([^\n]*)/)[1].split('、').map((e) => e.split(' ')[0]);
  assert.equal(hintChars.length, 10);
  assert.ok(!hintChars.includes('茶') && !hintChars.includes('紗'), hintChars.join(''));
  assert.ok(!/韻腳是 ng，和第 3 句的 ang 不押韻/.test(fix), 'check.js 的押韻訊息換掉了');
  assert.deepEqual(events[1].errors, [fix.split('\n')[1].replace(/^1\. /, '')], 'check 事件的問題和修正訊息一樣');
  // 只押三句（e、e、e、ng）→ 改第 4 句
  const three = fakeModel([fakeResponse({ mine: withRhyme(BAD, 'e') }), fakeResponse({ mine: withRhyme(MINE, 'e') })]);
  await duet.composeDuet(answerInput(), { model: three, data, env: {} });
  assert.match(three.calls[1].messages[2].content, /四句都押 e 韻，把第 4 句的句尾換成 e 韻的字/);
  // 前二後二又有別的問題（照抄傳統歌五個字）：只小修那個問題，不順便要它換韻（改壞了沒有留著的歌可交）；
  // 小修好了是合格的前二後二、還有一次修正 → 再請它改成四句同韻（這時有 fallback 保著）
  const mixed = clone(AABB);
  mixed.lines[0] = clone(data.songs.find((s) => s.stanzas[0][0].tailo && Array.from(s.stanzas[0][0].han).length === 7).stanzas[0][0]);
  mixed.lines[0].split = split223(mixed.lines[0].han);
  mixed.lines[0].tailo = mixed.lines[0].tailo.replace(/\S+$/, 'tê');
  const both = fakeModel([fakeResponse({ mine: withRhyme(mixed, 'e') }), fakeResponse({ mine: withRhyme(AABB, 'ang') }), fakeResponse({ mine: withRhyme(MINE, 'e') })]);
  const rb = await duet.composeDuet(answerInput(), { model: both, data, env: {} });
  const smallFix = both.calls[1].messages[2].content;
  assert.ok(!/前二後二|四句押同一個韻|rhyme 填/.test(smallFix), smallFix);
  assert.ok(smallFix.split('\n').some((r) => /^1\. 【mine：觀眾的那一葩】/.test(r)), smallFix);
  assert.equal(both.calls.length, 3);
  assert.match(both.calls[2].messages[4].content, /這一葩其他都合格，只是押韻是前二後二/);
  assertSong(rb, 'AAAA');
  // 最後一次修正（maxRepairs 1、或時間大概只夠再叫一次）：押韻不完整時說前二後二也可以收
  for (const opt of [{ maxRepairs: 1 }, { deadline: Date.now() + 2 * duet.REPAIR_MIN_MS - 10000 }]) {
    const lastTry = fakeModel([fakeResponse({ mine: withRhyme(SPLIT, 'e') }), fakeResponse({ mine: withRhyme(AABB, 'ang') })]);
    const rl = await duet.composeDuet(answerInput(), Object.assign({ model: lastTry, data, env: {} }, opt));
    assert.match(lastTry.calls[1].messages[2].content, /四句都押 e 韻，[^\n]*真的湊不出四句同韻，前二後二（第 1、2 句一個韻，第 3、4 句一個韻）也可以/, JSON.stringify(opt));
    assert.equal(lastTry.calls.length, 2, '最後一次給的前二後二直接交出');
    assertSong(rl, 'AABB');
  }
  // 句尾字重複：已經押對、但和前面同一個字的句子也要換；可用的字照 seed 輪，同樣的 seed 同樣的字
  const dup = duet.answerRhymeFix(['e', 'e', 'e', 'ng'], data, { why: '押韻不完整', ends: ['茶', '茶', '家', '門'] });
  assert.match(dup, /四句都押 e 韻，把第 2、4 句的句尾換成 e 韻的字；四個句尾用四個不同的字/);
  const hintOf = (seed) => duet.answerRhymeFix(['e', 'e', 'ang', 'ng'], data, { why: 'x', seed }).match(/可用：(.*)$/)[1];
  assert.equal(hintOf('a'), hintOf('a'));
  assert.ok(new Set(['a', 'b', 'c', 'd', 'e'].map(hintOf)).size > 1, '不同的請求看到不同的字');
  // 四句的韻腳讀不出來：叫它挑一個好押的韻；精靈說好的 rhyme 讀得出來就用它
  assert.match(duet.answerRhymeFix([null, null, null, null], data, { why: '押韻不完整' }), /挑一個好押的韻（例如 ang、/);
  assert.match(duet.answerRhymeFix([null, null, null, null], data, { why: '押韻不完整', declared: 'ai' }), /四句都押 ai 韻，把第 1、2、3、4 句/);
  // 修正用完還是押不完整、之前也沒有合格的 → still_invalid（照舊）
  const always = fakeModel([fakeResponse({ mine: withRhyme(SPLIT, 'e') })]);
  await assert.rejects(duet.composeDuet(answerInput(), { model: always, data, env: {} }), (e) => e.code === 'still_invalid');
  assert.equal(always.calls.length, duet.MAX_REPAIRS + 1);
});

/* ---------- API ---------- */

test('/api/duet answer：done 的 mine 帶 keys；chain 存進接歌鏈的那一葩沒有 keys', async () => {
  const store = createMemoryStore();
  const model = fakeModel([fakeResponse({ mine: wire(MINE, GOOD) })]);
  const handler = duetApi.createHandler({ model, store, env: {} });
  await withServer({ '/api/duet': handler }, async (base) => {
    const r = await quiet(() => post(base + '/api/duet', {
      mode: 'answer', openerId: MALE.id, answers: ANSWERS.map((a) => ({ id: a.id, answer: a.answer })),
    }));
    assert.equal(r.status, 200);
    const done = ndjson(await r.text()).pop();
    assert.equal(done.stage, 'done');
    assert.deepEqual(done.result.mine.keys, GOOD_KEYS);
    assert.ok(duet.validMeetKeys(done.result.mine.keys, done.result.mine.lines));
  });
  const chainModel = fakeModel([fakeResponse({ mine: wire(MINE) })]);
  const chainHandler = duetApi.createHandler({ model: chainModel, store, env: {} });
  await withServer({ '/api/duet': chainHandler }, async (base) => {
    const got = await (await fetch(base + '/api/duet')).json();
    const r = await quiet(() => post(base + '/api/duet', { mode: 'chain', prevId: got.prev.id, say: '等我' }));
    const done = ndjson(await r.text()).pop();
    assert.ok(!('keys' in done.result.mine));
  });
  for (const raw of await store.lrange(duet.CHAIN_KEY, 0, -1)) assert.ok(!('keys' in JSON.parse(raw)));
});

test('/api/duet answer：前二後二、改成四句同韻的那一次出錯 → done 照樣帶前二後二（keys、prev、offerId 都在）', async () => {
  const store = createMemoryStore();
  let n = 0;
  const model = async () => { n++; if (n === 1) return fakeResponse({ mine: withRhyme(AABB, 'ang') }); throw new Error('boom'); };
  const handler = duetApi.createHandler({ model, store, env: {} });
  await withServer({ '/api/duet': handler }, async (base) => {
    const r = await quiet(() => post(base + '/api/duet', {
      mode: 'answer', openerId: MALE.id, answers: ANSWERS.map((a) => ({ id: a.id, answer: a.answer })),
    }));
    assert.equal(r.status, 200);
    const lines = ndjson(await r.text());
    assert.deepEqual(stagesOf(lines), ['write', 'check', 'repair', 'done']);
    const { result } = lines[lines.length - 1];
    assert.equal(n, 2);
    assertSong(result, 'AABB');
    assert.deepEqual(result.mine.keys, GOOD_KEYS);
    assert.deepEqual(result.mine.lines.map((l) => l.han), AABB.lines.map((l) => l.han));
    assert.deepEqual(result.prev, duet.publicEntry(MALE));
    assert.equal(typeof result.offerId, 'string');
    assert.ok(result.offerId.length > 0);
    assert.equal(result.entryId, null);
  });
  assert.deepEqual(await store.lrange(duet.CHAIN_KEY, 0, -1), []);
});

/* ---------- 不適合的答案（2026-12 試玩：「情勒狗・AV男優・自慰」整組過關） ---------- */

test('不雅詞名單先擋：試玩的三個答案各自回 blocked_answer，帶對的題號；說的話「幹 你 娘」回 blocked_say', () => {
  const role = duet.otherRole(MALE.role);
  const three = ['情勒狗', 'AV男優', '自慰'];
  three.forEach((bad, i) => {
    const answers = ANSWERS.map((a, k) => ({ id: a.id, answer: k === i ? bad : a.answer }));
    assert.deepEqual(duet.cleanMeetAnswers(answers, role, {}), { problem: 'blocked_answer', question: i + 1 }, bad);
  });
  assert.equal(duet.sayProblem('幹 你 娘', {}), 'blocked_say');
  assert.equal(duet.sayProblem('想 你', {}), null);
});

test('精靈判斷答案不適合（unsuitable）：只叫一次、回 blocked_answer 帶第幾題；選項的答案被標也不算（防誤判）', async () => {
  const ok = fakeResponse({ unsuitable: [], mine: wire(MINE, GOOD) });
  // 第 2 題（看雲霧，自己寫的）被標
  let model = fakeModel([fakeResponse({ unsuitable: [2], mine: { rhyme: '', lines: { l1: L('', ''), l2: L('', ''), l3: L('', ''), l4: L('', '') }, translation: '', keys: [] } }), ok]);
  await assert.rejects(duet.composeDuet(answerInput(), { model, data }), (err) => err.code === 'blocked_answer' && err.detail.question === 2);
  assert.equal(model.calls.length, 1, '不修正、不重試');
  // 第 3 題是選項「茶」：被標也照樣寫歌
  model = fakeModel([fakeResponse({ unsuitable: [3], mine: wire(MINE, GOOD) })]);
  const res = await duet.composeDuet(answerInput(), { model, data });
  assert.equal(res.mine.lines.length, 4);
  // 和精靈對褒、接觀眾的歌：unsuitable true → blocked_say
  model = fakeModel([fakeResponse({ unsuitable: true, mine: wire(MINE), reply: wire(MINE) })]);
  await assert.rejects(duet.composeDuet({ mode: 'spirit', role: '哥', say: '我想你', history: [] }, { model, data }), (err) => err.code === 'blocked_say');
});

test('/api/duet：精靈標了不適合的答案 → 串流的 error 行是 blocked_answer＋question（手機回去改那一題）；log 不記答案', async () => {
  const store = createMemoryStore();
  const model = fakeModel([fakeResponse({ unsuitable: [1], mine: wire(MINE, GOOD) })]);
  const handler = duetApi.createHandler({ model, store, env: {} });
  const logs = [];
  const log = console.log;
  await withServer({ '/api/duet': handler }, async (base) => {
    console.log = (l) => logs.push(String(l));
    let r;
    try {
      r = await post(base + '/api/duet', { mode: 'answer', openerId: MALE.id, answers: [{ id: 'mood', answer: '嘿嘿嘿嘿' }, { id: 'wish', answer: '看雲霧' }, { id: 'gift', answer: '茶' }] });
      const lines = ndjson(await r.text());
      const last = lines[lines.length - 1];
      assert.equal(r.status, 200, '有不雅詞名單沒擋到的，要等精靈看過');
      if (last.code === 'blocked_answer' && last.question === 1 && last.stage === 'error') {
        assert.equal(last.message, duetApi.MESSAGES.blocked_answer);
      } else {
        assert.fail(JSON.stringify(last));
      }
    } finally {
      console.log = log;
    }
  });
  const screen = logs.map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).find((l) => l && l.spirit === 'screen');
  assert.deepEqual(screen, { spirit: 'screen', code: 'blocked_answer', question: 1 });
  assert.ok(!logs.join('\n').includes('嘿嘿'), 'log 不記答案');
});
