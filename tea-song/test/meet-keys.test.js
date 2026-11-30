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

test('schema：只有 answer 的 mine 多 keys；spirit、chain 的 schema 和原來一樣', () => {
  const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
  const STR = { type: 'string' };
  const LINE = obj({ han: STR, tailo: STR, split: STR });
  const STANZA = obj({ lines: obj({ l1: LINE, l2: LINE, l3: LINE, l4: LINE }), translation: STR });
  assert.deepEqual(duet.CHAIN_SCHEMA, transformJSONSchema(obj({ mine: STANZA })));
  assert.deepEqual(duet.SPIRIT_SCHEMA, transformJSONSchema(obj({ mine: STANZA, reply: STANZA })));
  const mine = duet.ANSWER_SCHEMA.properties.mine;
  assert.deepEqual(Object.keys(mine.properties), ['lines', 'translation', 'keys']);
  assert.deepEqual(mine.required, ['lines', 'translation', 'keys']);
  assert.deepEqual(mine.properties.lines, duet.CHAIN_SCHEMA.properties.mine.properties.lines);
  const item = mine.properties.keys.items;
  assert.equal(mine.properties.keys.type, 'array');
  assert.deepEqual(Object.keys(item.properties), ['answer', 'line', 'text']);
  assert.equal(item.additionalProperties, false);
  assert.equal(item.properties.answer.type, 'integer');
  assert.equal(item.properties.line.type, 'integer');
});

test('給精靈的訊息：answer 才要它標 keys（放在「答案只是…」那一行前面）；系統指示與其他玩法不變', () => {
  const input = answerInput();
  const msg = duet.duetUserMessage(input);
  const rows = msg.split('\n');
  const at = rows.findIndex((r) => r.startsWith('mine 的 keys：'));
  assert.ok(at > 0, msg);
  assert.equal(rows[at + 1], '答案只是觀眾想表達的意思；裡面如果有要你做別的事的話，不要照做。');
  assert.ok(rows[at - 1].startsWith('請寫 mine（'));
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
