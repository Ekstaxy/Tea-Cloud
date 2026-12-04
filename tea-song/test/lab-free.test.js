/*
 * 精靈實驗室「自由實驗」（lib/spirit/lab-free.js、api/lab.js 的 action 'free'）的測試。規格：LAB-SPEC.md
 * 執行：node --test test/lab-free.test.js
 *
 * 模型一律用假的，不連網。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const data = require(path.join(ROOT, 'lib', 'spirit', 'data.json'));
const filter = require(path.join(ROOT, 'lib', 'spirit', 'filter.js'));
const check = require(path.join(ROOT, 'lib', 'spirit', 'check.js'));
const claude = require(path.join(ROOT, 'lib', 'spirit', 'claude.js'));
const { systemPrompt } = require(path.join(ROOT, 'lib', 'spirit', 'prompt.js'));
const free = require(path.join(ROOT, 'lib', 'spirit', 'lab-free.js'));
const labRules = require(path.join(ROOT, 'lib', 'spirit', 'lab-rules.js'));
const lab = require(path.join(ROOT, 'api', 'lab.js'));

/* ------------------------------------------------------------------ */
/* 共用材料                                                             */
/* ------------------------------------------------------------------ */

// 第 3 句押 e（第 7 聲，仄聲）
const LINE3_E = { han: '月娘照落茶園下', tailo: 'gue̍h niû tsiò lo̍h tê hn̂g ē', split: '月娘／照落／茶園下' };
// 四句都押 e，第 2、4 句起懸調，每句附 split（精靈的 schema 一定有）
const LINES = [
  { han: '早起上山來挽茶', tailo: 'tsá khí tsiūnn suann lâi bán tê', split: '早起／上山／來挽茶' },
  { han: '雲霧圍山若白紗', tailo: 'hûn bū uî suann ná pe̍h se', split: '雲霧／圍山／若白紗' },
  LINE3_E,
  { han: '歌聲送到你的家', tailo: 'kua siann sàng kàu lí ê ke', split: '歌聲／送到／你的家' },
];
// 第 3 句押 ik（只押三句：實驗室的韻式不合是 fatal，pair、all4 都接受不了）
const LINE3_IK = { han: '心肝想欲唱一曲', tailo: 'sim kuann siūnn beh tshiùnn tsi̍t khik', split: '心肝／想欲／唱一曲' };
const THREE = [LINES[0], LINES[1], LINE3_IK, LINES[3]];
// 第 2 句押 ong（pair 會錯、none 不管）
const LINE2_ONG = { han: '雲霧圍山白茫茫', tailo: 'hûn bū uî suann pe̍h bông bông', split: '雲霧／圍山／白茫茫' };
// 押 ong 的第 3 句（AABB 用：第 1、2 句 e，第 3、4 句 ong）
const LINE3_ONG = { han: '茶山頂懸起大風', tailo: 'tê suann tíng kuân khí tuā hong', split: '茶山／頂懸／起大風' };
const AABB = [LINES[0], LINES[1], LINE3_ONG, LINE2_ONG];
const ABAB = [LINES[0], LINE2_ONG, LINES[2], LINE3_ONG];
// 第 4 句有一個華語詞「我們」（quality，最多 3 分）／兩個「我們」「知道」（最多 2 分），四句照樣押 e
const LINE4_ONE = { han: '我們送到你的家', tailo: 'guán lâng sàng kàu lí ê ke', split: '我們／送到／你的家' };
const LINE4_TWO = { han: '我們知道你的家', tailo: 'guán lâng tsai iánn lí ê ke', split: '我們／知道／你的家' };
const ONE_WORD = [LINES[0], LINES[1], LINES[2], LINE4_ONE];
const TWO_WORDS = [LINES[0], LINES[1], LINES[2], LINE4_TWO];
// 2026-11-15 的決定：規則與指示裡不留從資料庫得出的說法（頻率、統計、正格／少見）
const DB_CLAIMS = /幾乎都|少見|正格|九成|9 成|資料庫驗證/;

/** 七字句照 2+2+3 切開（傳統歌沒有 split，拿來測時補上） */
function split223(han) {
  const c = Array.from(han);
  return c.length === 7 ? `${c.slice(0, 2).join('')}／${c.slice(2, 4).join('')}／${c.slice(4).join('')}` : '';
}

function reply(lines, opts) {
  const o = opts || {};
  const [l1, l2, l3, l4] = lines;
  return {
    reference_id: o.ref == null ? 'none' : o.ref,
    reference_note: '學它用眼前的景物起興。',
    song: { title: o.title == null ? '茶山的歌' : o.title, lines: { l1, l2, l3, l4 }, translation: '一早上山採茶；雲霧像白紗；心裡想唱歌；把歌聲送到你家。' },
    used: o.used || [],
  };
}

function fakeResponse(out, model) {
  return {
    id: 'msg_fake', type: 'message', role: 'assistant', model: model || 'claude-opus-5-5',
    stop_reason: 'end_turn', stop_details: null,
    content: [{ type: 'thinking', thinking: '', signature: 'fake' }, { type: 'text', text: JSON.stringify(out) }],
    usage: { input_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 500 },
  };
}

/** 假模型：依序回 replies（最後一個重複用），記下每次收到的參數 */
function fakeModel(replies) {
  const calls = [];
  const m = async (params) => {
    calls.push(params);
    return replies[Math.min(calls.length - 1, replies.length - 1)];
  };
  m.calls = calls;
  return m;
}

function opts(body) {
  const r = free.cleanOptions(body, data);
  assert.deepEqual(r.errors, []);
  return r.options;
}

/** 第一段剛好四句、照抄檢查關掉就通過、開著就會被判照抄的參考歌（給 rewrite 用） */
function rewritableSong() {
  for (const s of data.songs) {
    const st = (s.stanzas[0] || []).map((l) => (l.core && l.tailo_core ? { han: l.core, tailo: l.tailo_core } : { han: l.han, tailo: l.tailo }))
      .map((l) => Object.assign(l, { split: split223(l.han) }));
    if (st.length !== 4) continue;
    const off = free.buildPlan(opts({ source: 'words', words: '茶', blend: 'inspire', reference: 'rewrite', referenceId: s.id }), data);
    const on = free.buildPlan(opts({ source: 'words', words: '茶', blend: 'inspire', reference: 'rewrite', referenceId: s.id, copyCheck: true }), data);
    const out = { reference_id: s.id, reference_note: 'x', song: { title: '茶山的歌', lines: st, translation: 't' }, used: [] };
    if (free.checkFree(out, off, data).ok && !free.checkFree(out, on, data).ok) return { song: s, lines: st };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* 選項                                                                 */
/* ------------------------------------------------------------------ */

test('parseWords：、，, 空白、換行都能分開，去掉重複；超過 10 字或 30 個詞會報錯', () => {
  assert.deepEqual(free.parseWords('茶、霧，月娘, 溪水\n阿嬤\t思念　山歌 茶').words, ['茶', '霧', '月娘', '溪水', '阿嬤', '思念', '山歌']);
  assert.deepEqual(free.parseWords(['茶 霧', '「月娘」']).words, ['茶', '霧', '月娘']);
  assert.deepEqual(free.parseWords('茶').errors, []);
  assert.equal(free.parseWords('一二三四五六七八九十一').errors.length, 1);
  const many = Array.from({ length: 31 }, (_, i) => '詞' + i).join('、');
  assert.ok(free.parseWords(many).errors.some((e) => e.includes('30')));
});

test('cleanOptions：預設值、rewrite 預設關照抄檢查、修正次數 0–3、額外指示最多 300 字', () => {
  const d = opts({ source: 'words', words: '茶' });
  assert.equal(d.blend, 'most');
  assert.equal(d.reference, 'loose');
  assert.equal(d.rhyme, 'pair');
  assert.deepEqual(d.rules, labRules.DEFAULT_RULES);
  assert.equal(d.copyCheck, true);
  assert.equal(d.effort, 'low');
  assert.equal(d.maxRepairs, 2);
  const id = data.songs[0].id;
  assert.equal(opts({ source: 'words', words: '茶', reference: 'rewrite', referenceId: id }).copyCheck, false);
  assert.equal(opts({ source: 'words', words: '茶', reference: 'rewrite', referenceId: id, copyCheck: true }).copyCheck, true);
  assert.equal(opts({ source: 'words', words: '茶', reference: 'none', copyCheck: false }).copyCheck, false);
  assert.equal(opts({ source: 'words', words: '茶', maxRepairs: 9 }).maxRepairs, 3);
  assert.equal(opts({ source: 'words', words: '茶', maxRepairs: -1 }).maxRepairs, 0);
  // 舊版的 124 不認得：用預設 pair
  assert.equal(opts({ source: 'words', words: '茶', rhyme: 124 }).rhyme, 'pair');
  const r = opts({ source: 'words', words: '茶', rules: { medial: 'ignore', nasal: 'split', checkedH: 'bogus', tone: 'hard', dict: 'off', mandarin: false } }).rules;
  assert.deepEqual(r, { medial: 'ignore', nasal: 'split', checkedH: 'merge', tone: 'hard', dict: 'off', mandarin: false });
  assert.equal(opts({ source: 'words', words: '茶', effort: 'max' }).effort, 'low');

  assert.ok(free.cleanOptions({ source: 'words', words: '茶', reference: 'rewrite' }).errors.some((e) => e.includes('指定')));
  assert.ok(free.cleanOptions({ source: 'words', words: '茶', reference: 'rewrite', referenceId: 'no-such' }).errors.length);
  assert.ok(free.cleanOptions({ source: 'words', words: '' }).errors.length);
  assert.ok(free.cleanOptions({ source: 'answers', answers: {} }).errors.length);
  assert.ok(free.cleanOptions({ source: 'words', words: '茶', extra: '字'.repeat(301) }).errors.some((e) => e.includes('300')));
  assert.equal(free.cleanOptions({ source: 'words', words: '茶', extra: '字'.repeat(300) }).errors.length, 0);
});

test('freeRequest：和 claude.js 的 request() 一樣，只換掉 schema；createModel 送出去的就是這一份', async () => {
  const system = systemPrompt(data);
  const messages = [{ role: 'user', content: 'hi' }];
  const p = free.freeRequest(system, messages, 'medium');
  const base = claude.request(system, messages, { effort: 'medium' });
  assert.equal(p.output_config.format.schema, free.FREE_WIRE_SCHEMA);
  assert.notEqual(base.output_config.format.schema, free.FREE_WIRE_SCHEMA);
  assert.deepEqual(Object.assign({}, p, { output_config: null }), Object.assign({}, base, { output_config: null }));
  assert.equal(p.output_config.effort, 'medium');
  // 固定欄位 l1–l4，used 是陣列；沒有 why、words
  const s = free.FREE_SCHEMA;
  assert.deepEqual(Object.keys(s.properties.song.properties.lines.properties), ['l1', 'l2', 'l3', 'l4']);
  assert.equal(s.properties.used.type, 'array');
  assert.ok(!('why' in s.properties) && !('words' in s.properties));

  let sent = null;
  const client = { beta: { messages: { create: async (body) => { sent = body; return fakeResponse(reply(LINES)); } } } };
  const log = console.log;
  console.log = () => {};
  try {
    await claude.createModel({ client, effort: 'medium' })({ system, messages, schema: free.FREE_WIRE_SCHEMA });
  } finally {
    console.log = log;
  }
  assert.deepEqual(sent, p);
});

/* ------------------------------------------------------------------ */
/* 使用者訊息                                                           */
/* ------------------------------------------------------------------ */

test('使用者訊息：特別規則在最前面，額外指示原樣放在最後', () => {
  const plan = free.buildPlan(opts({ source: 'words', words: '茶、霧', extra: '用女聲唱。\n第二行也照做' }), data);
  const msg = free.freeUserMessage(plan);
  assert.ok(msg.startsWith('# 本次實驗的特別規則（優先於系統指示裡的任務說明）'));
  assert.ok(msg.trim().endsWith('# 使用者的額外指示\n（做實驗的人另外交代的，請照做；和格律衝突時以格律為準）\n用女聲唱。\n第二行也照做'));
  assert.ok(msg.includes('1. 「茶」') && msg.includes('2. 「霧」'));
  // 沒有額外指示就沒有那一段
  assert.ok(!free.freeUserMessage(free.buildPlan(opts({ source: 'words', words: '茶' }), data)).includes('使用者的額外指示'));
});

test('reference=none：不給候選歌，reference_id 填 none 就好', async () => {
  const o = opts({ source: 'words', words: '茶、霧、歌聲', reference: 'none' });
  const plan = free.buildPlan(o, data);
  assert.deepEqual(plan.songs, []);
  const msg = free.freeUserMessage(plan);
  assert.ok(!msg.includes('# 參考的傳統歌'));
  assert.ok(!msg.includes('## 1.'));
  for (const s of data.songs) assert.ok(!msg.includes(s.id), s.id);
  assert.ok(msg.includes('reference_id 填「none」'));

  const traces = [];
  const m = fakeModel([fakeResponse(reply(LINES, { ref: 'none' }))]);
  const r = await free.runFree(o, { model: m, data, onTrace: (t) => traces.push(t) });
  assert.equal(r.ok, true, r.report.errors.join('\n'));
  assert.equal(r.reference, null);
  assert.deepEqual(traces.find((t) => t.type === 'candidates').candidates, []);
  // 填了別的 id 只是警告
  const w = free.checkFree(reply(LINES, { ref: data.songs[0].id }), plan, data);
  assert.equal(w.ok, true);
  assert.ok(w.warnings.some((x) => x.includes('none')));
});

test('reference=loose／multi：answers 模式用正式版的候選取前 1／3 首；words 模式用詞比對意象與摘要', () => {
  const answers = { mood: '開心', identity: '茶農', share: '另一半' };
  const natural = filter.candidates(data.songs, filter.conditionFrom(filter.cleanAnswers(answers)), { limit: 15 });
  const loose = free.buildPlan(opts({ source: 'answers', answers, reference: 'loose' }), data);
  assert.deepEqual(loose.songIds, [natural[0].id]);
  const multi = free.buildPlan(opts({ source: 'answers', answers, reference: 'multi' }), data);
  assert.deepEqual(multi.songIds, natural.slice(0, 3).map((s) => s.id));
  assert.equal(multi.songs[0].score.total, filter.scoreSong(natural[0], filter.conditionFrom(filter.cleanAnswers(answers)), new Set()));
  const msg = free.freeUserMessage(multi);
  assert.ok(msg.includes('# 觀眾的答案') && msg.includes('「茶農」'));
  for (const id of multi.songIds) assert.ok(msg.includes(id));
  // answers 模式的素材是每一題的答案
  assert.deepEqual(multi.material, ['開心', '茶農', '另一半']);

  // words 模式：意象或摘要有這些詞的歌排前面
  const w = free.buildPlan(opts({ source: 'words', words: '茶園、春茶、採茶', reference: 'multi' }), data);
  assert.equal(w.songs.length, 3);
  for (const x of w.songs) assert.ok(x.score.imagery + x.score.summary > 0, x.song.id);
  const top = free.wordCandidates(data.songs, ['茶園', '春茶', '採茶'], 50).map((r) => r.score.total);
  assert.deepEqual(top, top.slice().sort((a, b) => b - a));
});

/* ------------------------------------------------------------------ */
/* 檢查                                                                 */
/* ------------------------------------------------------------------ */

// 只押三句在實驗室是韻式不合（fatal）：和正式版的接受條件一樣擋接受，修正用完就失敗
test('韻式：pair 收 AAAA 與 AABB，all4 只收 AAAA，none 不管押韻；只押三句修正用完也失敗', async () => {
  const plan = (rhyme, rules) => free.buildPlan(opts({ source: 'words', words: '茶', reference: 'none', blend: 'inspire', rhyme, rules }), data);
  const ok = free.checkFree(reply(LINES), plan('pair'), data);
  assert.equal(ok.ok, true, ok.errors.join('\n'));
  assert.deepEqual([ok.rhyme, ok.lab.pattern, ok.rhymeCount, ok.score.max], ['e', 'AAAA', 4, 4]);
  const aabb = free.checkFree(reply(AABB), plan('pair'), data);
  assert.equal(aabb.ok, true, aabb.errors.join('\n'));
  assert.deepEqual([aabb.rhyme, aabb.lab.pattern, aabb.rhymeCount, aabb.score.max], ['e／ong', 'AABB', 4, 4]);
  const abab = free.checkFree(reply(ABAB), plan('pair'), data);
  assert.equal(abab.ok, false);
  assert.equal(abab.lab.pattern, 'other');
  assert.ok(abab.issues.some((i) => i.code === 'rhyme_pattern' && i.level === 'fatal'));
  const three = free.checkFree(reply(THREE), plan('pair'), data);
  assert.equal(three.ok, false);
  assert.ok(three.errors.some((e) => e.includes('第 3 句韻腳 khik')), three.errors.join('\n'));
  assert.equal(three.score.max, 3, '預估分數照評分標準（只押三句）');

  const all4 = free.checkFree(reply(AABB), plan('all4'), data);
  assert.equal(all4.ok, false);
  assert.ok(all4.errors.some((e) => e.includes('這次四句都要押同一個韻')), all4.errors.join('\n'));
  assert.equal(free.checkFree(reply(LINES), plan('all4'), data).ok, true);

  // 修正用完（maxRepairs 0）：只押三句是韻式不合（fatal），接受不了
  const run = (rhyme) => free.runFree(opts({ source: 'words', words: '茶', reference: 'none', blend: 'inspire', rhyme, maxRepairs: 0 }), { model: fakeModel([fakeResponse(reply(THREE))]), data });
  for (const rhyme of ['pair', 'all4']) {
    const r = await run(rhyme);
    assert.deepEqual([r.ok, r.accepted, r.kind], [false, false, 'still_invalid'], rhyme);
  }

  const offRhyme = [LINES[0], LINE2_ONG, LINE3_IK, LINES[3]];
  assert.equal(free.checkFree(reply(offRhyme), plan('pair'), data).ok, false);
  const none = free.checkFree(reply(offRhyme), plan('none'), data);
  assert.equal(none.ok, true, none.errors.join('\n'));
  assert.equal(none.rhyme, null);
  assert.ok(!none.warnings.some((w) => w.includes('韻腳')));
});

test('押韻判定的設定：口鼻（merge／split）、句尾聲調（soft 不檢查／hard 檢查）、華語詞只提醒', () => {
  const plan = (rules) => free.buildPlan(opts({ source: 'words', words: '茶', reference: 'none', blend: 'inspire', rules }), data);
  // 第 4 句押 暝 mê（鼻音聲母：聽起來是 enn）
  const NASAL = [LINES[0], LINES[1], LINES[2], { han: '歌聲送阮過三暝', tailo: 'kua siann sàng guán kuè sann mê', split: '歌聲／送阮／過三暝' }];
  const merged = free.checkFree(reply(NASAL), plan({ nasal: 'merge' }), data);
  assert.equal(merged.ok, true, merged.errors.join('\n'));
  const split = free.checkFree(reply(NASAL), plan({ nasal: 'split' }), data);
  assert.equal(split.ok, false);
  assert.ok(split.errors.some((e) => e.includes('第 4 句韻腳 mê（enn）') && e.includes('口音韻和鼻化韻分開押')), split.errors.join('\n'));

  // 第 3 句句尾用起懸調（tê 第 5 聲）：soft 通過，hard 退回
  const TONE = [LINES[0], LINES[1], LINES[0], LINES[3]];
  const soft = free.checkFree(reply(TONE), plan({ tone: 'soft' }), data);
  assert.equal(soft.ok, true, soft.errors.join('\n'));
  assert.equal(soft.toneOk, false);
  assert.ok(!soft.issues.some((i) => i.code.startsWith('tone')), '軟規則不產生聲調的問題');
  const hard = free.checkFree(reply(TONE), plan({ tone: 'hard' }), data);
  assert.equal(hard.ok, false);
  assert.ok(hard.issues.some((i) => i.code === 'tone_3' && i.level === 'fatal' && i.line === 3));

  const MAND = [LINES[0], LINES[1], LINES[2], { han: '我們送到你的家', tailo: 'guán lâng sàng kàu lí ê ke', split: '我們／送到／你的家' }];
  const on = free.checkFree(reply(MAND), plan({ mandarin: true }), data);
  assert.ok(on.issues.some((i) => i.code === 'mandarin_word' && i.level !== 'note'), JSON.stringify(on.issues));
  const off = free.checkFree(reply(MAND), plan({ mandarin: false }), data);
  const words = off.issues.filter((i) => i.code === 'mandarin_word');
  assert.ok(words.length && words.every((i) => i.level === 'note'));
});

test('系統指示：實驗室自己的一份，分硬規則、軟規則；跟著設定變；和正式版的系統指示分開', () => {
  const sys = (body) => free.labSystemPrompt(data, opts(Object.assign({ source: 'words', words: '茶' }, body)));
  const d = sys({});
  assert.notEqual(d, systemPrompt(data));
  assert.ok(d.includes('# 硬規則') && d.includes('# 軟規則') && d.includes('# 附錄二：常用韻腳字典'));
  assert.ok(d.includes('AABB'));
  assert.ok(d.includes('介音要一樣'));
  // 使用者的決定改了行為：句尾聲調預設不寫進寫歌的指示（只在評分時看）；選「寫進指示當建議」才放進軟規則
  assert.ok(!/第 2、4 句的句尾用起懸調/.test(d) && !d.includes('給第 2、4 句的句尾') && !d.includes('起懸調」欄挑'), '聲調預設不寫進指示');
  assert.ok(/# 軟規則[\s\S]*第 2、4 句的句尾用起懸調/.test(sys({ rules: { tone: 'soft' } })), '選 soft 才寫成建議');
  assert.ok(!sys({ rules: { dict: 'off' } }).includes('# 附錄二'));
  assert.ok(sys({ rules: { medial: 'ignore' } }).includes('a 前面的介音 i、u 不算'));
  assert.ok(/# 硬規則[\s\S]*句尾聲調：[\s\S]*# 軟規則/.test(sys({ rules: { tone: 'hard' } })));
  assert.ok(sys({ rhyme: 'all4' }).includes('四句都押同一個韻（AAAA），第 3 句也要押'));
  const none = sys({ rhyme: 'none' });
  assert.ok(!none.includes('5. 押韻判定') && !none.includes('韻式：'));
  assert.ok(!none.includes('口音韻和鼻化韻最好分開押'), '不要求押韻時不給押韻的軟規則');
  // 同樣的設定每次都一樣（吃得到 prompt cache）
  assert.equal(sys({}), d);
  // 2026-11-15：沒有從資料庫得出的說法；AAAA、AABB 不分高下（指示不推 AAAA、不說 AABB 少見）
  const variants = [{}, { rhyme: 'all4' }, { rhyme: 'none' }, { rules: { nasal: 'split' } }, { rules: { tone: 'hard', dict: 'off' } }, { rules: { medial: 'ignore', checkedH: 'split' } }];
  for (const v of variants) {
    const text = sys(v);
    assert.ok(!DB_CLAIMS.test(text), `${JSON.stringify(v)}：${(text.match(DB_CLAIMS) || [])[0]}`);
    assert.ok(!/比較推薦|AABB 是/.test(text), JSON.stringify(v));
    assert.ok(!DB_CLAIMS.test(free.freeUserMessage(free.buildPlan(opts(Object.assign({ source: 'words', words: '茶' }, v)), data))), JSON.stringify(v));
  }
  assert.ok(d.includes('口音韻和鼻化韻（i 和 inn、a 和 ann）算押；講義建議挑得到就分開押'), '口鼻：算押，講義建議分開');
});

test('照抄開著時，逐句的硬規則（字數、2+2+3、台羅、華語詞、照抄）和正式版 checkSong 一樣；押韻、聲調用實驗室的', () => {
  const plan = free.buildPlan(opts({ source: 'words', words: '茶', reference: 'none', blend: 'inspire' }), data);
  const s = data.songs.find((x) => x.stanzas[0].length === 4 && x.stanzas[0].every((l) => !l.core));
  const cases = [
    LINES,
    [LINES[0], LINE2_ONG, LINES[2], LINES[3]],
    THREE,
    [LINES[0], { han: '雲霧圍山親像白紗', tailo: 'hûn bū uî suann tshin tshiūnn pe̍h se' }, LINES[2], { han: '我們知道你的家', tailo: 'guán tsai iánn lí ê ke', split: '我們／知道／你的家' }],
    s.stanzas[0].map((l) => ({ han: l.han, tailo: l.tailo })),
  ];
  for (const lines of cases) {
    const want = check.checkSong({ song: { title: '茶山的歌', lines } }, { data, lyricsOnly: true, requireSplit: true, rhyme: 'none' });
    const got = free.checkFree(reply(lines), plan, data);
    const lyric = (r) => r.issues.filter((i) => !['rhyme_pattern', 'tone_2_4', 'tone_3'].includes(i.code)).map((i) => [i.code, i.level, i.message]);
    assert.deepEqual(lyric(got), lyric(want));
    assert.ok(!got.issues.some((i) => i.code.startsWith('tone') && i.level !== 'note'), '聲調是軟規則，不會送回修正');
  }
});

test('rewrite：預設關照抄檢查，照著原歌寫也會過；手動打開就判照抄', async () => {
  const found = rewritableSong();
  assert.ok(found, '要找得到一首可以拿來測的參考歌');
  const { song, lines } = found;
  const base = { source: 'words', words: '茶', blend: 'inspire', reference: 'rewrite', referenceId: song.id, maxRepairs: 0 };
  const out = { reference_id: song.id, reference_note: '保留句型', song: { title: '茶山的歌', lines: { l1: lines[0], l2: lines[1], l3: lines[2], l4: lines[3] }, translation: 't' }, used: [] };

  const plan = free.buildPlan(opts(base), data);
  assert.deepEqual(plan.songIds, [song.id]);
  const msg = free.freeUserMessage(plan);
  assert.ok(msg.includes('# 要照著改寫的傳統歌') && msg.includes(song.id) && msg.includes('照著改寫'));
  assert.ok(msg.includes('這次不檢查和傳統歌連續五個字相同'));

  const r = await free.runFree(opts(base), { model: fakeModel([fakeResponse(out)]), data });
  assert.equal(r.ok, true, r.report.errors.join('\n'));
  assert.equal(r.reference.id, song.id);
  assert.equal(r.reference.note, '保留句型');
  // 最像的句子還是照列（只當參考）
  assert.ok(r.analysis.lines[0].longest.length >= check.COPY_LEN);

  const strict = await free.runFree(opts(Object.assign({}, base, { copyCheck: true })), { model: fakeModel([fakeResponse(out)]), data });
  assert.equal(strict.ok, false);
  assert.equal(strict.kind, 'still_invalid');
  assert.ok(strict.report.errors.some((e) => e.includes('照抄')));
  // reference_id 要是指定的那首
  const wrong = free.checkFree(Object.assign({}, out, { reference_id: 'none', song: { title: 't', lines, translation: 't' } }), plan, data);
  assert.ok(wrong.errors.some((e) => e.includes('reference_id')));
});

test('blendReport：照精靈回報的寫法找；沒列但原樣出現也算；說錯句子、寫法找不到都會註明', () => {
  const lines = LINES;
  const r = free.blendReport(['茶', '霧', '月亮', '坪林', '思念', '歌聲'], [
    { input: '霧', tw: '雲霧', line: 3 },
    { input: '月亮', tw: '月娘', line: 3 },
    { input: '坪林', tw: '坪林', line: 4 },
    { input: '思念', tw: '', line: 0 },
  ], lines);
  const by = Object.fromEntries(r.items.map((i) => [i.input, i]));
  assert.equal(by['茶'].used, true);
  assert.equal(by['茶'].how, 'literal');
  assert.equal(by['茶'].line, 1);
  assert.equal(by['霧'].line, 2);
  assert.ok(by['霧'].note.includes('第 3 句'));
  assert.deepEqual([by['月亮'].used, by['月亮'].tw, by['月亮'].line, by['月亮'].how], [true, '月娘', 3, 'reported']);
  assert.equal(by['坪林'].used, false);
  assert.ok(by['坪林'].note.includes('找不到'));
  assert.equal(by['思念'].used, false);
  assert.equal(by['歌聲'].used, true);
  assert.equal(r.usedCount, 4);
  assert.equal(r.total, 6);
  assert.deepEqual(r.missing, ['坪林', '思念']);
});

/* ------------------------------------------------------------------ */
/* 寫 → 檢查 → 修正                                                     */
/* ------------------------------------------------------------------ */

test('words 模式＋blend=all：缺詞會送回修正（訊息只往後接），補上之後通過，融入報告全部用上', async () => {
  const o = opts({ source: 'words', words: '茶、霧、歌聲、月娘', blend: 'all', reference: 'none', rhyme: 'all4' });
  const first = reply(THREE, { used: [{ input: '茶', tw: '茶', line: 1 }, { input: '霧', tw: '雲霧', line: 2 }, { input: '歌聲', tw: '歌聲', line: 4 }, { input: '月娘', tw: '', line: 0 }] });
  const second = reply(LINES, { used: [{ input: '茶', tw: '茶', line: 1 }, { input: '霧', tw: '雲霧', line: 2 }, { input: '歌聲', tw: '歌聲', line: 4 }, { input: '月娘', tw: '月娘', line: 3 }] });
  const r1 = fakeResponse(first);
  const m = fakeModel([r1, fakeResponse(second)]);
  const traces = [];
  const events = [];
  const r = await free.runFree(o, { model: m, data, onTrace: (t) => traces.push(t), onEvent: (e) => events.push(e.stage) });

  assert.equal(r.ok, true, r.report.errors.join('\n'));
  assert.equal(r.attempts, 2);
  assert.deepEqual(events, ['filter', 'write', 'check', 'repair', 'check']);
  assert.deepEqual(traces.map((t) => t.type), ['condition', 'candidates', 'prompt', 'response', 'attempt', 'repair', 'response', 'attempt']);
  const firstReport = traces[4].report;
  assert.ok(firstReport.errors.some((e) => e.startsWith('『月娘』沒有用進歌裡')));
  // 第 3 句不押（all4）也一起送回
  assert.ok(firstReport.errors.some((e) => e.includes('第 3 句韻腳')));
  assert.equal(firstReport.blend.usedCount, 3);

  assert.equal(m.calls.length, 2);
  for (const c of m.calls) assert.equal(c.schema, free.FREE_WIRE_SCHEMA);
  assert.equal(m.calls[0].system, free.labSystemPrompt(data, o));
  assert.equal(m.calls[1].messages.length, 3);
  assert.equal(m.calls[1].messages[0].content, m.calls[0].messages[0].content);
  assert.equal(m.calls[1].messages[1].role, 'assistant');
  assert.equal(m.calls[1].messages[1].content, r1.content);
  assert.ok(m.calls[1].messages[2].content.includes('『月娘』沒有用進歌裡'));

  assert.equal(r.blend.usedCount, 4);
  assert.equal(r.blend.ratio, 1);
  assert.deepEqual(r.blend.items.find((i) => i.input === '月娘'), { input: '月娘', used: true, tw: '月娘', line: 3, how: 'reported', claimed: { tw: '月娘', line: 3 }, note: '' });
  assert.equal(r.song.rhyme, 'e');
  assert.equal(r.analysis.lines.length, 4);
  assert.equal(r.song.lines[0].tailo, check.normalizeTailo(LINES[0].tailo));
});

test('blend=most 缺詞只警告、inspire 不管；maxRepairs 控制最多呼叫幾次', async () => {
  const used = [{ input: '茶', tw: '茶', line: 1 }];
  const most = free.checkFree(reply(LINES, { used }), free.buildPlan(opts({ source: 'words', words: '茶、坪林', blend: 'most', reference: 'none' }), data), data);
  assert.equal(most.ok, true);
  assert.ok(most.warnings.some((w) => w.includes('坪林')));
  const inspire = free.checkFree(reply(LINES, { used }), free.buildPlan(opts({ source: 'words', words: '茶、坪林', blend: 'inspire', reference: 'none' }), data), data);
  assert.equal(inspire.ok, true);
  assert.ok(!inspire.warnings.some((w) => w.includes('坪林')));

  const bad = fakeResponse(reply(LINES, { used }));
  for (const n of [0, 1, 3]) {
    const m = fakeModel([bad]);
    const r = await free.runFree(opts({ source: 'words', words: '茶、坪林', blend: 'all', reference: 'none', maxRepairs: n }), { model: m, data });
    assert.equal(r.ok, false);
    assert.equal(r.kind, 'still_invalid');
    assert.equal(m.calls.length, n + 1);
    assert.equal(r.attempts, n + 1);
  }
});

test('模型拒絕、時間不夠修正：拒絕丟 SpiritError；時間不夠回 out_of_time', async () => {
  const refusal = Object.assign(fakeResponse(reply(LINES)), { stop_reason: 'refusal', content: [] });
  await assert.rejects(free.runFree(opts({ source: 'words', words: '茶' }), { model: fakeModel([refusal]), data }), (e) => e.code === 'refusal');
  const r = await free.runFree(opts({ source: 'words', words: '茶、坪林', blend: 'all', reference: 'none' }), {
    model: fakeModel([fakeResponse(reply(LINES))]), data, deadline: Date.now() + 1000,
  });
  assert.equal(r.kind, 'out_of_time');
  assert.equal(r.attempts, 1);
});

test('接受條件和正式版一樣：AAAA＋一個華語詞（3 分）第一次就接受，不再修；兩個華語詞（2 分）、只押三句照樣送回修正', async () => {
  const base = { source: 'words', words: '茶', reference: 'none', blend: 'inspire', maxRepairs: 2 };
  // 一個華語詞：沒有 fatal、最多 3 分、四句同韻 → 呼叫 1 次就接受（accepted），進度事件和 compose 一樣
  const m = fakeModel([fakeResponse(reply(ONE_WORD)), fakeResponse(reply(LINES))]);
  const events = [];
  const r = await free.runFree(opts(base), { model: m, data, onEvent: (e) => events.push(e) });
  assert.equal(m.calls.length, 1);
  assert.deepEqual([r.ok, r.accepted, r.kind, r.attempts, r.attempt], [true, true, null, 1, 1]);
  assert.equal(r.score.max, 3);
  assert.ok(r.report.issues.some((i) => i.code === 'mandarin_word' && i.level === 'quality'));
  assert.deepEqual(r.report.acceptance, { ok: true, reasons: [] });
  assert.deepEqual(events.filter((e) => e.stage === 'check'), [{ stage: 'check', ok: true, accepted: true }]);
  assert.ok(!events.some((e) => e.stage === 'repair'));
  // 沒有扣分的問題：pass，不是 accept
  const clean = await free.runFree(opts(base), { model: fakeModel([fakeResponse(reply(LINES))]), data });
  assert.deepEqual([clean.ok, clean.accepted], [true, false]);

  // 兩個華語詞：最多 2 分，接受不了 → 送回修正（訊息裡有兩個詞），第 2 次通過
  const m2 = fakeModel([fakeResponse(reply(TWO_WORDS)), fakeResponse(reply(LINES))]);
  const r2 = await free.runFree(opts(base), { model: m2, data });
  assert.equal(m2.calls.length, 2);
  assert.deepEqual([r2.ok, r2.accepted, r2.attempts], [true, false, 2]);
  assert.ok(m2.calls[1].messages[2].content.includes('我們') && m2.calls[1].messages[2].content.includes('知道'));

  // 只押三句（AAA）：韻式不合（fatal）照樣送回修正；第 2 次換成一個華語詞的 AAAA → 接受
  const m3 = fakeModel([fakeResponse(reply(THREE)), fakeResponse(reply(ONE_WORD))]);
  const r3 = await free.runFree(opts(base), { model: m3, data });
  assert.equal(m3.calls.length, 2);
  assert.ok(m3.calls[1].messages[2].content.includes('第 3 句韻腳 khik'));
  assert.deepEqual([r3.ok, r3.accepted, r3.attempts, r3.attempt], [true, true, 2, 2]);

  // 修正用完的最後一次接受得了也算接受（maxRepairs 0）
  const last = await free.runFree(opts(Object.assign({}, base, { maxRepairs: 0 })), { model: fakeModel([fakeResponse(reply(ONE_WORD))]), data });
  assert.deepEqual([last.ok, last.accepted, last.kind], [true, true, null]);
});

test('接受條件跟著實驗的設定：只收 AAAA 時 AABB 送回；聲調當硬規則時聲調不合送回；不要求押韻時押韻不擋；華語詞只提醒時不擋', async () => {
  const run = async (body, lines, n) => {
    const m = fakeModel([fakeResponse(reply(lines)), fakeResponse(reply(LINES))]);
    const r = await free.runFree(opts(Object.assign({ source: 'words', words: '茶', reference: 'none', blend: 'inspire', maxRepairs: 1 }, body)), { model: m, data });
    assert.equal(m.calls.length, n, JSON.stringify(body));
    return r;
  };
  // AABB：pair 第一次就通過；all4 是 fatal，送回
  assert.deepEqual([(await run({}, AABB, 1)).ok, (await run({ rhyme: 'all4' }, AABB, 2)).attempts], [true, 2]);
  // 一個華語詞＋第 3 句聲調不合：聲調是軟規則時接受；當硬規則（fatal）時送回
  const toneOne = [LINES[0], LINES[1], LINES[0], LINE4_ONE];
  const soft = await run({}, toneOne, 1);
  assert.deepEqual([soft.ok, soft.accepted], [true, true]);
  const hard = await run({ rules: { tone: 'hard' } }, toneOne, 2);
  assert.deepEqual([hard.ok, hard.accepted, hard.attempts], [true, false, 2]);
  // 不要求押韻：不押韻＋一個華語詞照樣接受
  const loose = await run({ rhyme: 'none' }, [LINES[0], LINE2_ONG, LINE3_IK, LINE4_ONE], 1);
  assert.deepEqual([loose.ok, loose.accepted], [true, true]);
  // 華語詞只提醒：兩個華語詞（評分標準照算 2 分）也不擋接受、不送回
  const off = await run({ rules: { mandarin: false } }, TWO_WORDS, 1);
  assert.deepEqual([off.ok, off.accepted, off.score.max], [true, false, 2]);
  assert.equal(off.report.acceptance.ok, true);
});

test('acceptance（每次嘗試的報告）和 labStep 同一個判斷，接受不了時寫出原因', () => {
  const plan = (body) => free.buildPlan(opts(Object.assign({ source: 'words', words: '茶', reference: 'none', blend: 'inspire' }, body)), data);
  const cases = [
    [{}, LINES], [{}, ONE_WORD], [{}, TWO_WORDS], [{}, THREE], [{}, AABB], [{}, ABAB], [{ rhyme: 'all4' }, AABB],
    [{ rhyme: 'none' }, ABAB], [{ rules: { mandarin: false } }, TWO_WORDS], [{ rules: { tone: 'hard' } }, [LINES[0], LINES[1], LINES[0], LINES[3]]],
    [{ blend: 'all', words: '茶、坪林' }, LINES],
  ];
  for (const [body, lines] of cases) {
    const p = plan(body);
    const rep = free.checkFree(reply(lines), p, data);
    const step = free.labStep(rep, false, p.options);
    assert.equal(rep.acceptance.ok, step !== 'fail', JSON.stringify(body));
    assert.equal(rep.acceptance.ok, rep.acceptance.reasons.length === 0, JSON.stringify([body, rep.acceptance]));
  }
  const two = free.checkFree(reply(TWO_WORDS), plan({}), data).acceptance;
  assert.deepEqual(two, { ok: false, reasons: ['預估最多 2 分，不到 3 分'] });
  const three = free.checkFree(reply(THREE), plan({}), data).acceptance;
  assert.ok(three.reasons.some((x) => x.includes('fatal')) && three.reasons.some((x) => x.includes('押韻不完整')), three.reasons.join('；'));
  // 選項沒給時當成要求押韻
  assert.equal(free.labStep(free.checkFree(reply(ONE_WORD), plan({}), data), true), 'accept');
});

/* ------------------------------------------------------------------ */
/* API：action 'free'                                                   */
/* ------------------------------------------------------------------ */

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
}

function post(base, body) {
  return fetch(base + '/api/lab', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

/** 第一個 API 測試的選項（系統指示跟著韻式與押韻設定變） */
function done0Options() {
  return free.cleanOptions({ source: 'words', words: '茶', rhyme: 'all4' }, data).options;
}

async function ndjson(res) {
  return (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** 假的模型工廠（api/lab.js 的 makeModel）：記下 effort 與每次收到的參數 */
function fakeFactory(replies) {
  const f = (o) => {
    f.opts.push(o);
    return async (params) => {
      f.calls.push(params);
      return replies[Math.min(f.calls.length - 1, replies.length - 1)];
    };
  };
  f.opts = [];
  f.calls = [];
  return f;
}

test('API free：串流進度與 trace，最後 done 帶結果、融入報告、逐句分析與每次的花費', async () => {
  const used = [{ input: '茶', tw: '茶', line: 1 }, { input: '霧', tw: '雲霧', line: 2 }, { input: '月娘', tw: '月娘', line: 3 }];
  const f = fakeFactory([
    fakeResponse(reply(THREE, { used: used.slice(0, 2) })),
    fakeResponse(reply(LINES, { used })),
  ]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const res = await post(base, { action: 'free', source: 'words', words: '茶、霧、月娘', blend: 'all', reference: 'none', rhyme: 'all4', effort: 'medium', extra: '用女聲唱' });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /ndjson/);
    const lines = await ndjson(res);
    assert.deepEqual(f.opts, [{ effort: 'medium' }]);
    assert.equal(f.calls.length, 2);
    for (const c of f.calls) assert.equal(c.schema, free.FREE_WIRE_SCHEMA);
    assert.ok(f.calls[0].messages[0].content.trim().endsWith('用女聲唱'));

    assert.deepEqual(lines.filter((l) => l.stage).map((l) => l.stage), ['filter', 'write', 'check', 'repair', 'check', 'done']);
    assert.deepEqual(lines.filter((l) => l.trace).map((l) => l.trace.type), ['condition', 'candidates', 'prompt', 'response', 'attempt', 'repair', 'response', 'attempt']);
    const prompt = lines.find((l) => l.trace && l.trace.type === 'prompt').trace;
    assert.equal(prompt.systemChars, Array.from(free.labSystemPrompt(data, done0Options())).length);
    assert.equal(prompt.user, f.calls[0].messages[0].content);
    const firstAttempt = lines.find((l) => l.trace && l.trace.type === 'attempt').trace;
    assert.ok(firstAttempt.report.errors.some((e) => e.startsWith('『月娘』沒有用進歌裡')));

    const done = lines[lines.length - 1];
    assert.equal(done.stage, 'done');
    assert.equal(done.ok, true);
    assert.equal(done.result.attempts, 2);
    assert.equal(done.blend.usedCount, 3);
    assert.equal(done.blend.total, 3);
    assert.equal(done.analysis.lines.length, 4);
    assert.equal(done.options.rhyme, 'all4');
    assert.equal(done.attempts.length, 2);
    assert.equal(done.attempts[0].cost.tokens.output, 500);
    assert.ok(Math.abs(done.total.usd - 2 * (1000 * 4 + 500 * 20) / 1e6) < 1e-12);
  });
});

test('API free：沒通過也是 done（ok:false），附最後一次的檢查與融入報告', async () => {
  const f = fakeFactory([fakeResponse(reply(LINES))]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'free', source: 'words', words: '茶、坪林', blend: 'all', reference: 'none', maxRepairs: 0 }));
    assert.equal(f.calls.length, 1);
    const done = lines[lines.length - 1];
    assert.equal(done.stage, 'done');
    assert.equal(done.ok, false);
    assert.equal(done.kind, 'still_invalid');
    assert.ok(done.message.includes('不修正'));
    assert.deepEqual(done.blend.missing, ['坪林']);
    assert.ok(done.report.errors.some((e) => e.startsWith('『坪林』')));
  });
});

test('API free：每次嘗試與結果都帶預估分數、acceptance 與實驗室的押韻判定；只押三句修正用完是失敗（接受不了）', async () => {
  const run = async (rhyme, reply1) => {
    const f = fakeFactory([fakeResponse(reply1)]);
    let lines;
    await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
      lines = await ndjson(await post(base, { action: 'free', source: 'words', words: '茶', blend: 'inspire', reference: 'none', rhyme, maxRepairs: 0 }));
    });
    assert.equal(f.calls.length, 1);
    return lines;
  };
  const a = await run('pair', reply(THREE));
  const attempt = a.find((l) => l.trace && l.trace.type === 'attempt').trace;
  assert.equal(attempt.report.score.max, 3);
  assert.ok(attempt.report.issues.some((i) => i.code === 'rhyme_pattern' && i.level === 'fatal' && i.line === 3));
  assert.equal(attempt.report.acceptance.ok, false);
  const done = a[a.length - 1];
  assert.deepEqual([done.stage, done.ok, done.result.accepted, done.kind], ['done', false, false, 'still_invalid']);
  assert.ok(done.message.includes('第一次就接受不了') && done.message.includes('韻式合格'), done.message);
  assert.deepEqual(done.report.score, done.result.score);
  assert.deepEqual(done.analysis.lines[2].split, ['心肝', '想欲', '唱一曲']);
  assert.equal(done.analysis.lines[2].lab.inPattern, false);
  assert.ok(done.result.rules.hard.some((h) => h.id === 'rhyme'));

  const b = await run('pair', reply(AABB));
  const doneB = b[b.length - 1];
  assert.deepEqual([doneB.ok, doneB.result.song.rhyme, doneB.analysis.lab.pattern], [true, 'e／ong', 'AABB']);
  assert.deepEqual(doneB.analysis.lines.map((l) => l.lab.group), ['A', 'A', 'B', 'B']);

  // 一個華語詞的 AAAA：第一次就接受，done 的 ok 與 result.accepted 都是 true，check 事件帶 accepted
  const c = await run('pair', reply(ONE_WORD));
  const doneC = c[c.length - 1];
  assert.deepEqual([doneC.ok, doneC.result.accepted, doneC.kind, doneC.message, doneC.result.attempts], [true, true, null, null, 1]);
  assert.deepEqual(c.filter((l) => l.stage === 'check').map((l) => l.accepted), [true]);
  assert.deepEqual(doneC.report.acceptance, { ok: true, reasons: [] });
  // 修正幾次還是接受不了：訊息寫修正次數
  const f = fakeFactory([fakeResponse(reply(THREE))]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'free', source: 'words', words: '茶', blend: 'inspire', reference: 'none', maxRepairs: 1 }));
    assert.equal(f.calls.length, 2);
    assert.ok(lines[lines.length - 1].message.startsWith('修正 1 次還是接受不了'), lines[lines.length - 1].message);
  });
});

test('API free：模型拒絕 → error 行說明原因', async () => {
  const refusal = Object.assign(fakeResponse(reply(LINES)), { stop_reason: 'refusal', content: [] });
  const f = fakeFactory([refusal]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'free', source: 'words', words: '茶' }));
    const last = lines[lines.length - 1];
    assert.equal(last.stage, 'error');
    assert.equal(last.error.kind, 'refusal');
    assert.ok(last.message.includes('拒絕'));
  });
});

test('API free：修正時模型拒絕 → error 行，附最後一次嘗試的報告與實驗室的逐句分析', async () => {
  const refusal = Object.assign(fakeResponse(reply(LINES)), { stop_reason: 'refusal', content: [] });
  const f = fakeFactory([fakeResponse(reply(THREE)), refusal]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'free', source: 'words', words: '茶', blend: 'inspire', reference: 'none', maxRepairs: 2 }));
    assert.equal(f.calls.length, 2);
    assert.ok(!lines.some((l) => l.trace && l.trace.type === 'recover'));
    const last = lines[lines.length - 1];
    assert.deepEqual([last.stage, last.error.kind], ['error', 'refusal']);
    assert.equal(last.report.score.max, 3);
    assert.equal(last.analysis.lines[2].han, LINE3_IK.han);
    assert.equal(last.analysis.lab.pattern, 'other');
  });
});

test('API free：dryRun 只回送出去的訊息與候選，不呼叫模型、不需要金鑰；選項不對直接 400', async () => {
  const f = fakeFactory([fakeResponse(reply(LINES))]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const id = data.songs[0].id;
    const res = await post(base, { action: 'free', dryRun: true, source: 'words', words: '茶、霧', reference: 'rewrite', referenceId: id, extra: '慢慢唱' });
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.dryRun, true);
    assert.equal(j.options.copyCheck, false);
    assert.deepEqual(j.material, ['茶', '霧']);
    assert.deepEqual(j.candidates.map((c) => c.id), [id]);
    assert.ok(j.user.includes(id) && j.user.trim().endsWith('慢慢唱'));
    assert.equal(j.system, free.labSystemPrompt(data, j.options));
    assert.equal(j.systemChars, Array.from(j.system).length);
    assert.ok(j.rules.hard.length && j.rules.prompt.length && j.rules.rhyme.length);

    const bad = await post(base, { action: 'free', source: 'words', words: '', reference: 'rewrite' });
    assert.equal(bad.status, 400);
    const e = await bad.json();
    assert.ok(e.errors.length >= 2);
  });
  assert.equal(f.calls.length, 0);
  // 沒有金鑰：dryRun 照樣可以，真的跑就 503
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    assert.equal((await post(base, { action: 'free', dryRun: true, source: 'words', words: '茶' })).status, 200);
    assert.equal((await post(base, { action: 'free', source: 'words', words: '茶' })).status, 503);
  });
});

test('API free：有 VERCEL 環境變數時 404、不是本機 403（和其他 action 一樣）', async () => {
  await withServer(lab.createHandler({ env: { VERCEL: '1' } }), async (base) => {
    assert.equal((await post(base, { action: 'free', dryRun: true, source: 'words', words: '茶' })).status, 404);
  });
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const port = new URL(base).port;
    const status = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/lab', method: 'POST', headers: { host: 'rebind.example', 'content-type': 'application/json' } }, (r) => { r.resume(); resolve(r.statusCode); });
      req.on('error', reject);
      req.end(JSON.stringify({ action: 'free', dryRun: true, source: 'words', words: '茶' }));
    });
    assert.equal(status, 403);
  });
});

test('.vercelignore 也排除 lib/spirit/lab-free.js；正式的 api/duet.js、compose.js 不會載入它', () => {
  const fs = require('node:fs');
  const ignore = fs.readFileSync(path.join(ROOT, '.vercelignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
  assert.ok(ignore.includes('lib/spirit/lab-free.js'));
  for (const f of ['api/duet.js', 'lib/spirit/compose.js']) {
    assert.ok(!fs.readFileSync(path.join(ROOT, f), 'utf8').includes('lab-free'), f);
  }
});

test('API rules：附上自由實驗的預設值與上限', async () => {
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const j = await (await post(base, { action: 'rules' })).json();
    assert.deepEqual(j.free.defaults, free.DEFAULTS);
    assert.equal(j.free.maxWords, 30);
    assert.equal(j.free.maxExtraChars, 300);
    assert.equal(j.free.maxRepairs, 3);
  });
});

test('審查修正：只收 AAAA 時 AABB 不標 A／B、分數照評分標準是 4；華語詞關掉時歌名也只提醒；最後一字台羅錯就不往前找韻腳', () => {
  const plan = (body) => free.buildPlan(opts(Object.assign({ source: 'words', words: '茶', reference: 'none', blend: 'inspire' }, body)), data);
  const all4 = free.checkFree(reply(AABB), plan({ rhyme: 'all4' }), data);
  assert.equal(all4.ok, false);
  assert.equal(all4.score.max, 4, 'AABB 四句都有押，評分標準給 4 分（只是這次的韻式不收）');
  const an = free.labAnalysis(AABB, data, plan({ rhyme: 'all4' }).options);
  assert.deepEqual(an.lines.map((l) => l.lab.group), [null, null, null, null]);
  assert.ok(an.lines.some((l) => l.lab.inPattern === false));

  const titled = free.checkFree(reply(LINES, { title: '我們的茶歌' }), plan({ rules: { mandarin: false } }), data);
  assert.equal(titled.ok, true, titled.errors.join('\n'));
  assert.ok(titled.issues.some((i) => i.code === 'mandarin_title' && i.level === 'note'));
  assert.equal(free.checkFree(reply(LINES, { title: '我們的茶歌' }), plan({}), data).ok, false);

  const broken = [LINES[0], LINES[1], LINES[2], Object.assign({}, LINES[3], { tailo: 'kua siann sàng kàu lí ê kex' })];
  const b = free.labAnalysis(broken, data, plan({}).options);
  assert.equal(b.lines[3].lab.key, null, '家 kex 不合法：不拿前一個字 的 ê 當韻腳');
  assert.equal(b.lab.pattern, 'unknown');
});
