/*
 * 精靈實驗室（api/lab.js）與它用到的觀察工具（compose 的 onTrace、check 的逐句分析、filter 的 scoreParts）的測試。
 * 執行：node --test test/lab.test.js
 *
 * 模型一律用假的，不連網。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const data = require(path.join(ROOT, 'lib', 'spirit', 'data.json'));
const filter = require(path.join(ROOT, 'lib', 'spirit', 'filter.js'));
const check = require(path.join(ROOT, 'lib', 'spirit', 'check.js'));
const { compose } = require(path.join(ROOT, 'lib', 'spirit', 'compose.js'));
const { systemPrompt } = require(path.join(ROOT, 'lib', 'spirit', 'prompt.js'));
const lab = require(path.join(ROOT, 'api', 'lab.js'));

/* ------------------------------------------------------------------ */
/* 共用材料                                                             */
/* ------------------------------------------------------------------ */

// 鍵照題目順序寫：API 會用 cleanAnswers 重排，篩歌的同分打散種子才會和這裡一樣
const ANSWERS = { mood: '開心', identity: '茶農', share: '另一半' };
const NATURAL = filter.candidates(data.songs, filter.conditionFrom(filter.cleanAnswers(ANSWERS)));

// 第 1、2、4 句押 e、第 3 句押 ik（只押三句），沒有 split：給逐句分析用
const LINES = [
  { han: '早起上山來挽茶', tailo: 'tsá khí tsiūnn suann lâi bán tê' },
  { han: '雲霧圍山若白紗', tailo: 'hûn bū uî suann ná pe̍h se' },
  { han: '心肝想欲唱一曲', tailo: 'sim kuann siūnn beh tshiùnn tsi̍t khik' },
  { han: '歌聲送到你的家', tailo: 'kua siann sàng kàu lí ê ke' },
];
// 合格的四句（RULES-SPEC.md：四句都押、每句附 split）
const GOOD_LINES = [
  { ...LINES[0], split: '早起／上山／來挽茶' },
  { ...LINES[1], split: '雲霧／圍山／若白紗' },
  { han: '心肝想欲講一下', tailo: 'sim kuann siūnn beh kóng tsi̍t ē', split: '心肝／想欲／講一下' },
  { ...LINES[3], split: '歌聲／送到／你的家' },
];

function goodSong(refId) {
  return {
    reference_id: refId,
    reference_note: '學它用眼前的茶園起興，再帶出心事。',
    song: { title: '茶山的歌', lines: GOOD_LINES.map((l) => ({ ...l })), translation: '一早上山採茶；雲霧像白紗；心裡想說一說；把歌聲送到你家。' },
    why: '你說現在很開心，精靈就把茶山的晨霧送給你。',
    words: [
      { han: '挽茶', tailo: 'bán-tê', mandarin: '採茶', why: '你說自己是茶農。' },
      { han: '雲霧', tailo: 'hûn-bū', mandarin: '雲霧', why: '坪林的早晨都是霧。' },
      { han: '歌聲', tailo: 'kua-siann', mandarin: '歌聲', why: '開心的事你想唱給另一半聽。' },
    ],
  };
}

function badSong(refId) {
  const s = goodSong(refId);
  s.song.lines[1] = { han: '雲霧圍山親像白紗', tailo: 'hûn bū uî suann tshin tshiūnn pe̍h se' };
  return s;
}

const USAGE = {
  input_tokens: 1200,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 30000,
  cache_creation: { ephemeral_1h_input_tokens: 25000, ephemeral_5m_input_tokens: 5000 },
  output_tokens: 900,
};

function fakeResponse(out, stopReason) {
  return {
    id: 'msg_fake', type: 'message', role: 'assistant', model: 'claude-opus-5-5',
    stop_reason: stopReason || 'end_turn', stop_details: null,
    content: [{ type: 'thinking', thinking: '', signature: 'fake' }, { type: 'text', text: JSON.stringify(out) }],
    usage: USAGE,
  };
}

/** 假的模型工廠：記下 effort 與每次收到的參數，依序回 replies（函式就呼叫它） */
function fakeFactory(replies) {
  const f = (opts) => {
    f.opts.push(opts);
    return async (params) => {
      f.calls.push(params);
      const r = replies[Math.min(f.calls.length - 1, replies.length - 1)];
      return typeof r === 'function' ? r(params) : r;
    };
  };
  f.opts = [];
  f.calls = [];
  return f;
}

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

async function ndjson(res) {
  return (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** 不經過網路直接呼叫 handler：給「不是本機」這種用 fetch 做不出來的情況 */
function callDirect(handler, req) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 0, headers: {}, body: '',
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers || {}); },
      end(chunk) { if (chunk) this.body += chunk; resolve(this); },
      write(chunk) { this.body += chunk; },
      on() {},
    };
    handler(Object.assign({ method: 'POST', headers: {}, socket: { remoteAddress: '127.0.0.1' }, on() {} }, req), res);
  });
}

/* ------------------------------------------------------------------ */
/* 觀察工具：不改變原本的行為                                           */
/* ------------------------------------------------------------------ */

test('scoreParts 的總分和 scoreSong 一樣', () => {
  const conds = [ANSWERS, { self: '開朗', age: '65 歲以上', gender: '女生', gift: '茶' }, { identity: '學生', wish: '遇到對的人', daily: '見到某個人' }]
    .map(filter.conditionFrom);
  const recent = new Set([data.songs[0].id]);
  for (const c of conds) {
    for (const s of data.songs) {
      const p = filter.scoreParts(s, c, recent);
      assert.equal(p.total, filter.scoreSong(s, c, recent), s.id);
    }
  }
});

// RULES-SPEC.md 改了行為：第 3 句沒押韻（只押三句）從警告變成 quality 錯誤
test('checkSong 預設行為不變；lyricsOnly 只看歌詞與歌名', () => {
  const song = { song: { title: '茶山的歌', lines: GOOD_LINES } };
  const full = check.checkSong(song, { data });
  assert.ok(full.errors.some((e) => e.includes('words 要剛好 3 個')));
  assert.ok(full.errors.some((e) => e.includes('reference_id')));
  const only = check.checkSong(song, { data, lyricsOnly: true });
  assert.equal(only.ok, true, only.errors.join('\n'));
  assert.equal(only.rhyme, 'e');
  const three = check.checkSong({ song: { title: '茶山的歌', lines: LINES } }, { data, lyricsOnly: true });
  assert.equal(three.ok, false);
  assert.ok(three.errors.some((e) => e.startsWith('第 3 句韻腳')));
  // 歌名的華語詞在 lyricsOnly 也照抓
  const t = check.checkSong({ song: { title: '我們的茶', lines: LINES } }, { data, lyricsOnly: true });
  assert.ok(t.errors.some((e) => e.includes('歌名') && e.includes('我們')));
});

test('analyzeSong：逐字讀音、韻腳、和第 1 句同韻的句子、最像的資料庫句子', () => {
  const a = check.analyzeSong(LINES, data);
  assert.equal(a.lines.length, 4);
  assert.equal(a.firstRhyme, 'e');
  assert.deepEqual(a.rhymingWithFirst, [2, 4]);
  const l2 = a.lines[1];
  assert.equal(l2.hanCount, 7);
  assert.equal(l2.syllableCount, 7);
  assert.equal(l2.cells[4].char, '若');
  assert.equal(l2.cells[4].syllable, 'ná');
  assert.equal(l2.cells[4].reading, 'other');
  assert.equal(l2.cells[0].reading, 'ok');
  assert.equal(a.lines[2].rhymesWithFirst, false);
  for (const l of a.lines) assert.ok(l.longest.length < check.COPY_LEN);
  // 一字一音節對不上、非漢字、華語詞、「不」
  const b = check.analyzeLine({ han: '我們不知1', tailo: 'guán bô tsai' }, data);
  assert.equal(b.charCount, 5);
  assert.equal(b.hanCount, 4);
  assert.equal(b.syllableCount, 3);
  assert.equal(b.cells[3].syllable, null);
  assert.equal(b.cells[4].han, false);
  assert.deepEqual(b.mandarin.map((m) => m[0]), ['我們']);
  assert.equal(b.hasBu, true);
});

test('analyzeSong 的押韻基準和 checkSong 一樣：第 1 句押錯或算不出時，以 2、4 句的韻為準', () => {
  // 第 1 句改成 ue 韻，2、4 句是 e 韻 → checkSong 點名第 1 句，基準是第 2 句
  const odd = [{ han: '早起上山來挽花', tailo: 'tsá khí tsiūnn suann lâi bán hue' }, ...LINES.slice(1)];
  const report = check.checkSong({ song: { title: '', lines: odd } }, { data, lyricsOnly: true });
  assert.equal(report.rhyme, 'e');
  assert.ok(report.errors.some((e) => e.includes('第 1 句韻腳是 ue，和第 2 句的 e 不押韻')), report.errors.join('\n'));
  const a = check.analyzeSong(odd, data);
  assert.equal(a.target, report.rhyme);
  assert.equal(a.anchor, 2);
  assert.deepEqual(a.rhymingWithTarget, [2, 4]);
  assert.equal(a.lines[0].rhymesWithTarget, false);
  assert.equal(a.lines[1].isAnchor, true);
  assert.equal(a.lines[3].rhymesWithTarget, true);
  assert.equal(a.lines[2].rhymesWithTarget, false);
  // 和第 1 句同韻的仍照實回報（只是參考）
  assert.equal(a.firstRhyme, 'ue');
  assert.deepEqual(a.rhymingWithFirst, []);

  // 第 1 句台羅最後一個音節不合法 → 算不出韻腳，不點名第 1 句押錯；基準還是第 2 句
  //（RULES-SPEC.md 改了行為：第 3 句不押韻也會點名，所以只看第 1 句）
  const broken = [{ han: LINES[0].han, tailo: 'tsá khí tsiūnn suann lâi bán qqq' }, ...LINES.slice(1)];
  const r2 = check.checkSong({ song: { title: '', lines: broken } }, { data, lyricsOnly: true });
  assert.ok(!r2.errors.some((e) => e.startsWith('第 1 句韻腳')), r2.errors.join('\n'));
  const b = check.analyzeSong(broken, data);
  assert.equal(b.target, 'e');
  assert.equal(b.anchor, 2);
  assert.equal(b.lines[0].rhymesWithTarget, null);
  assert.deepEqual(b.rhymingWithTarget, [2, 4]);

  // 原本的歌：第 1 句就是基準
  const c = check.analyzeSong(LINES, data);
  assert.equal(c.target, 'e');
  assert.equal(c.anchor, 1);
  assert.equal(c.lines[0].isAnchor, true);
  assert.deepEqual(c.rhymingWithTarget, [1, 2, 4]);
  // 不是四句不判押韻（和 checkSong 一樣）
  assert.equal(check.analyzeSong(LINES.slice(0, 3), data).target, null);
});

test('costOf：回應的模型不是 Opus 5.5 時標成估算', () => {
  assert.equal(lab.costOf(USAGE, 'claude-opus-5-5').estimated, false);
  assert.equal(lab.costOf(USAGE).estimated, false);
  const other = lab.costOf(USAGE, 'claude-sonnet-5');
  assert.equal(other.estimated, true);
  assert.equal(other.model, 'claude-sonnet-5');
  assert.equal(other.usd, lab.costOf(USAGE, 'claude-opus-5-5').usd);
});

test('analyzeSong：傳統歌的句子找得到出處，長度和照抄檢查一致', () => {
  const s = data.songs.find((x) => x.stanzas[0].length === 4 && x.stanzas[0].every((l) => !l.core));
  const lines = s.stanzas[0].map((l) => ({ han: l.han, tailo: l.tailo }));
  const a = check.analyzeSong(lines, data);
  for (const [i, l] of a.lines.entries()) {
    assert.ok(l.longest.length >= check.COPY_LEN);
    assert.ok(l.longest.source, `第 ${i + 1} 句要找得到出處`);
    assert.equal(l.longest.line, lines[i].han);
  }
  const report = check.checkSong({ song: { title: s.title, lines } }, { data, lyricsOnly: true });
  assert.ok(report.errors.some((e) => e.includes('照抄')));
});

test('compose 的 onTrace 只是觀察：結果一樣，紀錄的順序與內容完整', async () => {
  const refId = NATURAL[0].id;
  const replies = () => [fakeResponse(badSong(refId)), fakeResponse(goodSong(refId))];
  const r1 = replies();
  let i = 0;
  const plain = await compose({ answers: ANSWERS }, { model: async () => r1[i++] });
  const r2 = replies();
  let j = 0;
  const traces = [];
  const traced = await compose({ answers: ANSWERS }, { model: async () => r2[j++], onTrace: (t) => traces.push(t) });
  assert.deepEqual(traced, plain);
  assert.deepEqual(traces.map((t) => t.type), ['condition', 'candidates', 'prompt', 'response', 'attempt', 'repair', 'response', 'attempt']);
  const cands = traces[1].candidates;
  assert.deepEqual(cands.map((c) => c.id), NATURAL.map((s) => s.id));
  for (const c of cands) assert.equal(typeof c.score.total, 'number');
  assert.equal(traces[2].system, systemPrompt(data));
  assert.ok(traces[2].user.includes(refId));
  assert.equal(traces[3].attempt, 1);
  assert.deepEqual(traces[3].usage, USAGE);
  assert.equal(typeof traces[3].latencyMs, 'number');
  assert.equal(traces[4].report.ok, false);
  assert.ok(traces[5].message.includes('七個字'));
  assert.equal(traces[7].report.ok, true);
});

/* ------------------------------------------------------------------ */
/* API：本機限定                                                        */
/* ------------------------------------------------------------------ */

test('有 VERCEL 環境變數時一律 404', async () => {
  const h = lab.createHandler({ env: { VERCEL: '1' } });
  await withServer(h, async (base) => {
    const res = await post(base, { action: 'rules' });
    assert.equal(res.status, 404);
  });
});

test('只收本機：別的 IP、轉發標頭、不是 localhost 的 Host／Origin 都 403', async () => {
  const h = lab.createHandler({ env: {} });
  const json = { 'content-type': 'application/json', host: 'localhost:5183' };
  let r = await callDirect(h, { headers: json, socket: { remoteAddress: '192.168.1.20' } });
  assert.equal(r.statusCode, 403);
  r = await callDirect(h, { headers: { ...json, 'x-forwarded-for': '203.0.113.9' } });
  assert.equal(r.statusCode, 403);
  r = await callDirect(h, { headers: { ...json, host: 'evil.example' } });
  assert.equal(r.statusCode, 403);
  r = await callDirect(h, { headers: { ...json, origin: 'http://evil.example' } });
  assert.equal(r.statusCode, 403);
  assert.equal(lab.isLocal({ headers: { host: '[::1]:5183' }, socket: { remoteAddress: '::1' } }), true);
  assert.equal(lab.isLocal({ headers: { host: 'localhost:5183', origin: 'http://localhost:5183' }, socket: { remoteAddress: '::ffff:127.0.0.1' } }), true);

  // 走真的連線：Host 被改成別的網域（DNS rebinding）
  await withServer(h, async (base) => {
    const port = new URL(base).port;
    const status = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/lab', method: 'POST', headers: { host: 'rebind.example', 'content-type': 'application/json' } }, (res) => { res.resume(); resolve(res.statusCode); });
      req.on('error', reject);
      req.end('{"action":"rules"}');
    });
    assert.equal(status, 403);
  });
});

test('只收 POST 與 application/json', async () => {
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    assert.equal((await fetch(base + '/api/lab')).status, 405);
    const res = await fetch(base + '/api/lab', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"action":"rules"}' });
    assert.equal(res.status, 415);
    assert.equal((await post(base, { action: 'nope' })).status, 400);
  });
});

/* ------------------------------------------------------------------ */
/* API：songs／rules／check                                             */
/* ------------------------------------------------------------------ */

test('songs：每首參考歌的 id、歌名、地區、摘要與第一段', async () => {
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const j = await (await post(base, { action: 'songs' })).json();
    assert.equal(j.songs.length, data.songs.length);
    const s = j.songs[0];
    for (const k of ['id', 'title', 'region', 'summary', 'types', 'moods', 'stanza']) assert.ok(k in s, k);
    // 有襯字的句子給去掉襯字的版本
    const withCore = data.songs.find((x) => x.stanzas[0].some((l) => l.core && l.tailo_core));
    const got = j.songs.find((x) => x.id === withCore.id);
    const k = withCore.stanzas[0].findIndex((l) => l.core && l.tailo_core);
    assert.equal(got.stanza[k].han, withCore.stanzas[0][k].core);
    assert.equal(got.stanza[k].sung, withCore.stanzas[0][k].han);
  });
});

test('rules：禁用詞、押韻、華台對照、讀音、完整系統指示、預設 effort，不含金鑰', async () => {
  const env = { ANTHROPIC_API_KEY: 'sk-ant-secret-for-test', SPIRIT_EFFORT: 'medium' };
  await withServer(lab.createHandler({ env }), async (base) => {
    const res = await post(base, { action: 'rules' });
    const raw = await res.text();
    assert.ok(!raw.includes('sk-ant-secret-for-test'));
    const j = JSON.parse(raw);
    assert.equal(j.forbidden.length, check.FORBIDDEN.length);
    assert.ok(j.forbidden.find((f) => f.word === '什麼').variants.includes('甚麼'));
    assert.deepEqual(j.taiwaneseOk, check.TAIWANESE_OK);
    assert.deepEqual(j.rhymes, data.rhymes);
    assert.equal(j.lexicon.length, data.lexicon.length);
    assert.deepEqual(j.readings['花'], data.readings['花']);
    assert.equal(j.syllableRhymes.hue, 'ue');
    assert.equal(j.system, systemPrompt(data));
    assert.equal(j.systemChars, Array.from(j.system).length);
    assert.equal(j.effortDefault, 'medium');
    assert.equal(j.effortBuiltIn, 'low');
    assert.equal(j.hasKey, true);
    assert.equal(j.model, 'claude-opus-5-5');
    // 候選數和 compose 一樣；手機上每題的字數上限
    assert.equal(j.candidates, require(path.join(ROOT, 'lib', 'spirit', 'compose.js')).CANDIDATES);
    assert.equal(j.visitorAnswerChars, filter.VISITOR_ANSWER_CHARS);
  });
});

test('check：檢查報告＋逐句分析，不要求 words／reference_id', async () => {
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const j = await (await post(base, { action: 'check', lines: GOOD_LINES, title: '茶山的歌' })).json();
    assert.equal(j.report.ok, true, j.report.errors.join('\n'));
    assert.equal(j.analysis.lines.length, 4);
    assert.deepEqual(j.analysis.rhymingWithFirst, [2, 3, 4]);
    assert.equal(j.analysis.target, j.report.rhyme);
    assert.equal(j.analysis.anchor, 1);
    assert.equal(j.analysis.lines[0].cells.length, 7);
    assert.equal(j.copyLen, check.COPY_LEN);

    const bad = await (await post(base, { action: 'check', lines: [LINES[0], { han: '雲霧圍山親像白紗', tailo: 'hûn bū' }] })).json();
    assert.equal(bad.report.ok, false);
    assert.ok(bad.report.errors.some((e) => e.includes('四句')));
    assert.ok(bad.report.errors.some((e) => e.includes('8 個字')));
    assert.equal(bad.analysis.lines[1].syllableCount, 2);
  });
});

test('check：預估分數；沒填切法只提醒，填錯是骨架錯', async () => {
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const good = await (await post(base, { action: 'check', lines: GOOD_LINES })).json();
    assert.equal(good.report.score.max, 4);
    // 使用者的決定改了評分：整句華語語法程式判斷不了，也要人看
    assert.deepEqual(good.report.score.needsJudge, ['語意', '整句華語語法', '5 分']);
    assert.deepEqual(good.options, { padding: true, paddingLoose: false, copyCheck: true });

    const noSplit = GOOD_LINES.map(({ split, ...l }) => l);
    const ns = await (await post(base, { action: 'check', lines: noSplit })).json();
    assert.equal(ns.report.ok, true, ns.report.errors.join('\n'));
    assert.equal(ns.report.issues.filter((i) => i.code === 'split_missing' && i.level === 'note').length, 4);
    assert.equal(ns.report.score.max, 4);
    assert.equal(ns.analysis.lines[0].splitOk, null);

    const wrong = GOOD_LINES.map((l, i) => (i === 0 ? { ...l, split: '早起上山／來挽茶' } : l));
    const w = await (await post(base, { action: 'check', lines: wrong })).json();
    assert.ok(w.report.issues.some((i) => i.code === 'split' && i.level === 'fatal' && i.line === 1));
    assert.equal(w.report.score.max, 1);
  });
});

// 第 3、4 句押 ai（前二後二）；第 4 句押 enn（口鼻算押）；第 2 句句尾第 4 聲（聲調只提醒）
const AI_3 = { han: '心肝想欲等你來', tailo: 'sim kuann siūnn beh tán lí lâi', split: '心肝／想欲／等你來' };
const AI_4 = { han: '歌聲送到茶山內', tailo: 'kua siann sàng kàu tê suann lāi', split: '歌聲／送到／茶山內' };
const ENN_4 = { han: '茶園一片綠青青', tailo: 'tê hn̂g tsi̍t phìnn li̍k tshenn tshenn', split: '茶園／一片／綠青青' };
const TONE_2 = { han: '雲霧圍山若白雪', tailo: 'hûn bū uî suann ná pe̍h seh', split: '雲霧／圍山／若白雪' };

test('check：報告帶 acceptance（沒有 fatal、預估至少 3 分、押韻完整），和 score.acceptable 一樣', async () => {
  const score = require(path.join(ROOT, 'lib', 'spirit', 'score.js'));
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const run = async (lines) => (await (await post(base, { action: 'check', lines })).json()).report;
    const good = await run(GOOD_LINES);
    assert.deepEqual(good.acceptance, { ok: true, reasons: [] });

    // 前二後二和四句同韻一樣：押韻完整、4 分、接受得了
    const aabb = await run([GOOD_LINES[0], GOOD_LINES[1], AI_3, AI_4]);
    assert.equal(aabb.rhymePattern, 'AABB');
    assert.equal(aabb.rhymeComplete, true);
    assert.deepEqual(aabb.rhymingLines, [1, 2, 3, 4]);
    assert.equal(aabb.score.max, 4);
    assert.equal(aabb.acceptance.ok, true);

    // 口音韻和鼻化韻算押（e 和 enn）
    const nasal = await run([GOOD_LINES[0], GOOD_LINES[1], GOOD_LINES[2], ENN_4]);
    assert.equal(nasal.rhymePattern, 'AAAA');
    assert.equal(nasal.acceptance.ok, true);

    // 交叉押：押韻不到三句，一律 1 分，接受不了（兩個原因都列出來）
    const abab = await run([GOOD_LINES[0], AI_3, GOOD_LINES[1], AI_4]);
    assert.equal(abab.rhymePattern, 'ABAB');
    assert.equal(abab.score.max, 1);
    assert.equal(abab.acceptance.ok, false);
    assert.ok(abab.acceptance.reasons.some((r) => r.includes('fatal')), abab.acceptance.reasons.join('；'));
    assert.ok(abab.acceptance.reasons.some((r) => r.includes('押韻不完整')));

    // 只押三句：3 分，但押韻不完整，接受不了
    const three = await run(GOOD_LINES.map((l, i) => (i === 2 ? { ...LINES[2], split: '心肝／想欲／唱一曲' } : l)));
    assert.equal(three.rhymePattern, 'AAA');
    assert.equal(three.score.max, 3);
    assert.deepEqual(three.acceptance, { ok: false, reasons: ['押韻不完整（要四句同韻，或前二後二）'] });

    // 句尾聲調和傳統不同只是提醒：不扣分、照樣接受得了
    const tone = await run([GOOD_LINES[0], TONE_2, GOOD_LINES[2], GOOD_LINES[3]]);
    assert.ok(tone.issues.some((i) => i.code === 'tone_2_4' && i.level === 'note' && i.line === 2));
    assert.equal(tone.score.max, 4);
    assert.equal(tone.acceptance.ok, true);

    for (const r of [good, aabb, nasal, abab, three, tone]) assert.equal(r.acceptance.ok, score.acceptable(r));
  });
});

test('check：照抄是格式錯（不算分，但接受不了）', async () => {
  const s = data.songs.find((x) => x.stanzas[0].length === 4 && x.stanzas[0].every((l) => !l.core));
  const lines = s.stanzas[0].map((l) => ({ han: l.han, tailo: l.tailo }));
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const on = (await (await post(base, { action: 'check', lines })).json()).report;
    const off = (await (await post(base, { action: 'check', lines, copyCheck: false })).json()).report;
    assert.ok(on.score.blocked.includes('和傳統歌連續五字相同'));
    assert.equal(on.score.max, off.score.max);
    assert.equal(on.acceptance.ok, false);
    assert.ok(on.acceptance.reasons[0].includes('fatal'));
  });
});

test('check：〔〕（）包起來的字是襯字（不算字數、不參與 2+2+3、不當韻腳）；襯字放寬時 8、9 字只提醒', async () => {
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    // 第 2 句加襯字「啊」、第 4 句句尾加襯字「喔」：韻腳還是看「家」
    const padded = [
      GOOD_LINES[0],
      { han: '雲霧〔啊〕圍山若白紗', tailo: 'hûn bū a uî suann ná pe̍h se', split: '雲霧／圍山／若白紗' },
      GOOD_LINES[2],
      { han: '歌聲送到你的家（喔）', tailo: 'kua siann sàng kàu lí ê ke ooh', split: '歌聲／送到／你的家' },
    ];
    const j = await (await post(base, { action: 'check', lines: padded })).json();
    assert.equal(j.report.ok, true, j.report.errors.join('\n'));
    assert.equal(j.report.rhyme, 'e');
    const l2 = j.analysis.lines[1];
    assert.deepEqual([l2.hanCount, l2.paddingCount, l2.cells[2].padding, l2.cells[2].char, l2.splitOk], [7, 1, true, '啊', true]);
    assert.equal(j.analysis.lines[3].rhyme, 'e');
    assert.equal(j.analysis.rhymeCount, 4);

    // 沒標襯字的 8 字句：預設是骨架錯；勾「襯字放寬」變成提醒
    const eight = [GOOD_LINES[0], { han: '雲霧圍山親像白紗', tailo: 'hûn bū uî suann tshin tshiūnn pe̍h se' }, GOOD_LINES[2], GOOD_LINES[3]];
    const strict = await (await post(base, { action: 'check', lines: eight })).json();
    assert.ok(strict.report.issues.some((i) => i.code === 'length' && i.level === 'fatal' && i.line === 2));
    const loose = await (await post(base, { action: 'check', lines: eight, paddingLoose: true })).json();
    assert.equal(loose.options.paddingLoose, true);
    assert.ok(!loose.report.issues.some((i) => i.code === 'length'));
    assert.ok(loose.report.issues.some((i) => i.code === 'padding_maybe' && i.level === 'note' && i.line === 2));
    assert.equal(loose.report.ok, true, loose.report.errors.join('\n'));
  });
});

test('check：split 照歌詞寫進襯字也算對（襯字不參與 2+2+3）；不是七字的句子不判切法，splitOk 是 null', async () => {
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const padded = [
      GOOD_LINES[0],
      { han: '雲霧〔啊〕圍山若白紗', tailo: 'hûn bū a uî suann ná pe̍h se', split: '雲霧〔啊〕／圍山／若白紗' },
      GOOD_LINES[2],
      { han: '歌聲送到你的家（喔）', tailo: 'kua siann sàng kàu lí ê ke ooh', split: ['歌聲', '送到', '你的家（喔）'] },
    ];
    const j = await (await post(base, { action: 'check', lines: padded })).json();
    assert.ok(!j.report.issues.some((i) => i.code === 'split'), j.report.errors.join('\n'));
    assert.deepEqual(j.analysis.lines.map((l) => l.splitOk), [true, true, true, true]);
    assert.deepEqual(j.analysis.lines[1].split, ['雲霧〔啊〕', '圍山', '若白紗']);
    assert.deepEqual(j.analysis.lines[1].splitCore, ['雲霧', '圍山', '若白紗']);
    // 襯字拿掉以後還是切錯，照樣是骨架錯
    const bad = padded.map((l, i) => (i === 1 ? { ...l, split: '雲霧〔啊〕圍／山／若白紗' } : l));
    const b = await (await post(base, { action: 'check', lines: bad })).json();
    assert.ok(b.report.issues.some((i) => i.code === 'split' && i.level === 'fatal' && i.line === 2));
    assert.equal(b.analysis.lines[1].splitOk, false);

    // 沒標襯字的 8 字句附切法：放寬時只提醒可能有襯字、不判切法；不放寬時是字數錯，也不判切法
    const eight = [GOOD_LINES[0], { han: '雲霧圍山親像白紗', tailo: 'hûn bū uî suann tshin tshiūnn pe̍h se', split: '雲霧／圍山／親像白紗' }, GOOD_LINES[2], GOOD_LINES[3]];
    for (const paddingLoose of [true, false]) {
      const r = await (await post(base, { action: 'check', lines: eight, paddingLoose })).json();
      assert.ok(!r.report.issues.some((i) => i.code === 'split'), r.report.errors.join('\n'));
      assert.equal(r.analysis.lines[1].splitOk, null);
      assert.deepEqual(r.analysis.lines[1].split, ['雲霧', '圍山', '親像白紗']);
    }
  });
});

test('check：copyCheck false 不判照抄（看傳統歌照評分標準幾分），最像的句子照列', async () => {
  const s = data.songs.find((x) => x.stanzas[0].length === 4 && x.stanzas[0].every((l) => !l.core));
  const lines = s.stanzas[0].map((l) => ({ han: l.han, tailo: l.tailo }));
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const on = await (await post(base, { action: 'check', lines })).json();
    assert.ok(on.report.issues.some((i) => i.code === 'copy'));
    const off = await (await post(base, { action: 'check', lines, copyCheck: false })).json();
    assert.equal(off.options.copyCheck, false);
    assert.ok(!off.report.issues.some((i) => i.code === 'copy'));
    for (const l of off.analysis.lines) assert.ok(l.longest.length >= check.COPY_LEN);
  });
});

test('songs：有襯字的句子另外帶照唱的台羅（sungTailo），去掉襯字的字是照唱原文的子序列', async () => {
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const j = await (await post(base, { action: 'songs' })).json();
    const padded = j.songs.flatMap((s) => s.stanza.filter((l) => l.sung));
    assert.ok(padded.length > 0);
    for (const l of padded) {
      assert.equal(typeof l.sungTailo, 'string');
      const sung = Array.from(l.sung);
      let k = 0;
      for (const c of sung) if (k < Array.from(l.han).length && c === Array.from(l.han)[k]) k++;
      assert.equal(k, Array.from(l.han).length, l.sung);
    }
  });
});

test('rules：評分標準、問題等級、押韻判定與句尾聲調的設定、依押韻類合併的押韻表', async () => {
  const score = require(path.join(ROOT, 'lib', 'spirit', 'score.js'));
  const rr = require(path.join(ROOT, 'lib', 'spirit', 'rhyme-rules.js'));
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const j = await (await post(base, { action: 'rules' })).json();
    assert.deepEqual(j.score.rubric, score.RUBRIC);
    assert.deepEqual(j.score.notes, score.RUBRIC_NOTES);
    // 使用者的決定改了規則：句尾聲調只提醒（note），沒有 style 這一級；口音韻和鼻化韻算押
    assert.deepEqual(j.score.levels, ['fatal', 'quality', 'note']);
    assert.equal(j.score.codes.tone_2_4.level, 'note');
    assert.equal(j.score.codes.split_missing.level, 'note');
    assert.equal(j.score.acceptMin, 3);
    assert.equal(j.score.mandarinFatal, 3);
    // 使用者的決定改了規則：押韻完整＝四句同韻或前二後二；5 分只剩程式判斷不了的條件
    assert.deepEqual(j.score.completePatterns, ['AAAA', 'AABB']);
    assert.deepEqual(j.rhymeRules.completePatterns, ['AAAA', 'AABB']);
    assert.ok(!('acceptRhymes' in j.score));
    assert.ok(!j.score.fivePoint.includes('聲調合傳統'));
    assert.equal(j.score.codes.copy.format, true);
    assert.deepEqual(j.rhymeRules.settings, { checkedH: true, nasal: true, iauIo: false, tonesHigh: [1, 5, 8], tonesLow: [2, 3, 4, 7] });
    assert.deepEqual(j.rhymeRules.rules, rr.describeRules());
    assert.deepEqual(j.rhymeRules.tones, rr.describeTones());
    assert.deepEqual(j.rhymeRules.preferences, rr.describePreferences());
    // 押韻表：每一組的韻腳都化簡成同一個押韻類，全部的韻腳都在
    const members = j.rhymeRules.groups.flatMap((g) => g.members);
    assert.deepEqual(members.slice().sort(), Object.keys(data.rhymes).sort());
    for (const g of j.rhymeRules.groups) for (const m of g.members) assert.equal(rr.rhymeClass(m), g.key, m);
    assert.ok(j.rhymeRules.classes.some((c) => c.cls === 'ai' && c.label.startsWith('ai 韻')));
    assert.equal(j.syllableTones.hue, 1);
    assert.equal(j.syllableTones['lâi'], 5);
  });
});

test('rhyme：聲韻調查詢（韻母或音節、勾選聲調、出處），和 rhyme-index.js 的 lookup 一樣', async () => {
  const rindex = require(path.join(ROOT, 'lib', 'spirit', 'rhyme-index.js'));
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const j = await (await post(base, { action: 'rhyme', rhyme: 'ai', tones: [1, 5, 8] })).json();
    const want = rindex.lookup(data, { rhyme: 'ai', tones: [1, 5, 8] });
    assert.equal(j.cls, 'ai');
    assert.deepEqual(j.tones, [1, 5, 8]);
    assert.ok(j.chars.length > 0 && j.words.length > 0);
    assert.deepEqual(j.chars, want.chars.slice(0, j.limit));
    assert.deepEqual(j.totals, { chars: want.chars.length, words: want.words.length });
    for (const e of [...j.chars, ...j.words]) assert.ok([1, 5, 8].includes(e.tone), e.han);

    // 音節也可以；-h 入聲併進同韻（e 類含 eh）
    assert.equal((await (await post(base, { action: 'rhyme', rhyme: 'lâi' })).json()).cls, 'ai');
    const e = await (await post(base, { action: 'rhyme', rhyme: 'eh', tones: [8] })).json();
    assert.equal(e.cls, 'e');
    assert.ok(e.members.includes('eh'));
    const dict = await (await post(base, { action: 'rhyme', rhyme: 'ing', source: 'dict' })).json();
    for (const x of [...dict.chars, ...dict.words]) assert.equal(x.source, 'dict');
    const none = await (await post(base, { action: 'rhyme', rhyme: '!!' })).json();
    assert.equal(none.cls, null);
    assert.deepEqual(none.chars, []);
  });
});

/* ------------------------------------------------------------------ */
/* API：generate（假模型）                                              */
/* ------------------------------------------------------------------ */

test('generate：串流進度事件＋流程紀錄，最後有結果、逐句分析與每次的花費', async () => {
  const refId = NATURAL[0].id;
  const f = fakeFactory([fakeResponse(badSong(refId)), fakeResponse(goodSong(refId))]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const res = await post(base, { action: 'generate', answers: ANSWERS, effort: 'medium' });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /ndjson/);
    const lines = await ndjson(res);
    assert.deepEqual(f.opts, [{ effort: 'medium' }]);
    assert.equal(f.calls.length, 2);

    const stages = lines.filter((l) => l.stage).map((l) => l.stage);
    assert.deepEqual(stages, ['filter', 'write', 'check', 'repair', 'check', 'done']);
    const traces = lines.filter((l) => l.trace).map((l) => l.trace.type);
    assert.deepEqual(traces, ['condition', 'candidates', 'prompt', 'response', 'attempt', 'repair', 'response', 'attempt']);
    for (const l of lines) assert.equal(typeof l.t, 'number');

    const cands = lines.find((l) => l.trace && l.trace.type === 'candidates').trace;
    assert.equal(cands.forced, null);
    assert.equal(cands.candidates[0].rank, 1);
    assert.equal(typeof cands.candidates[0].score.types, 'number');
    assert.ok(cands.candidates[0].summary);
    const prompt = lines.find((l) => l.trace && l.trace.type === 'prompt').trace;
    assert.equal(prompt.overridden, false);
    assert.equal(prompt.user, f.calls[0].messages[0].content);
    assert.equal(prompt.systemChars, Array.from(systemPrompt(data)).length);

    const done = lines[lines.length - 1];
    assert.equal(done.stage, 'done');
    assert.equal(done.result.checks.attempts, 2);
    assert.equal(done.result.reference.id, refId);
    assert.equal(done.analysis.lines.length, 4);
    assert.equal(done.report.ok, true);
    assert.equal(done.effort, 'medium');
    assert.equal(done.attempts.length, 2);
    const cost = done.attempts[0].cost;
    assert.deepEqual(cost.tokens, { input: 1200, cacheRead: 0, cacheWrite: 30000, cacheWrite1h: 25000, cacheWrite5m: 5000, output: 900 });
    // 1200×4 + 25000×8 + 5000×5 + 900×20（美元／百萬 token）
    assert.ok(Math.abs(cost.usd - 0.2478) < 1e-9, String(cost.usd));
    assert.ok(Math.abs(done.total.usd - 2 * 0.2478) < 1e-9);
    assert.equal(done.total.tokens.output, 1800);
    assert.equal(cost.estimated, false);
    assert.equal(done.total.estimated, false);
  });
});

test('generate：沒給 effort 時照 SPIRIT_EFFORT，再不然 low', async () => {
  const f = fakeFactory([fakeResponse(goodSong(NATURAL[0].id))]);
  await withServer(lab.createHandler({ env: { SPIRIT_EFFORT: 'high' }, makeModel: f }), async (base) => {
    await ndjson(await post(base, { action: 'generate', answers: ANSWERS }));
  });
  const g = fakeFactory([fakeResponse(goodSong(NATURAL[0].id))]);
  await withServer(lab.createHandler({ env: {}, makeModel: g }), async (base) => {
    await ndjson(await post(base, { action: 'generate', answers: ANSWERS, effort: 'max' }));
  });
  assert.deepEqual(f.opts, [{ effort: 'high' }]);
  assert.deepEqual(g.opts, [{ effort: 'low' }]);
});

test('generate：指定不在候選裡的參考歌 → 排第 1 首、訊息裡請精靈用它、檢查也認得', async () => {
  const natural = new Set(NATURAL.map((s) => s.id));
  const forced = data.songs.find((s) => !natural.has(s.id) && s.region === '三峽');
  assert.ok(forced);
  const f = fakeFactory([fakeResponse(goodSong(forced.id))]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'generate', answers: ANSWERS, referenceId: forced.id }));
    const cands = lines.find((l) => l.trace && l.trace.type === 'candidates').trace;
    assert.equal(cands.forced, forced.id);
    assert.equal(cands.candidates[0].id, forced.id);
    assert.equal(cands.candidates[0].forced, true);
    assert.equal(cands.candidates.length, NATURAL.length);
    const sent = f.calls[0].messages[0].content;
    assert.ok(sent.includes(`## 1. ${forced.id}〈${forced.title}〉`));
    assert.ok(sent.trim().endsWith(`reference_id 請填「${forced.id}」。`));
    const prompt = lines.find((l) => l.trace && l.trace.type === 'prompt').trace;
    assert.equal(prompt.overridden, true);
    assert.equal(prompt.user, sent);
    const done = lines[lines.length - 1];
    assert.equal(done.stage, 'done', JSON.stringify(done));
    assert.equal(done.result.reference.id, forced.id);
    assert.equal(done.referenceId, forced.id);
  });
});

test('generate：指定的歌已在候選裡 → 換到第 1 首；修正時第一則訊息每次都一樣', async () => {
  const forced = NATURAL[5];
  const f = fakeFactory([fakeResponse(badSong(forced.id)), fakeResponse(goodSong(forced.id))]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'generate', answers: ANSWERS, referenceId: forced.id }));
    const cands = lines.find((l) => l.trace && l.trace.type === 'candidates').trace.candidates;
    assert.deepEqual(new Set(cands.map((c) => c.id)), new Set(NATURAL.map((s) => s.id)));
    assert.equal(cands[0].id, forced.id);
    assert.equal(f.calls.length, 2);
    assert.equal(f.calls[1].messages[0].content, f.calls[0].messages[0].content);
    assert.equal(f.calls[1].messages.length, 3);
    assert.equal(lines[lines.length - 1].stage, 'done');
  });
});

// RULES-SPEC.md 改了行為：maxRepairs 直接交給 compose（修正用完時的接受條件和正式版一樣），
// 所以修不好的錯誤代碼從實驗室自己的 repair_limit 變成 compose 的 still_invalid，也不會再有「沒送出的修正訊息」
test('generate：maxRepairs 0 → 第一次不合格就停，不再呼叫模型；錯誤行附上已花的錢、預估分數與逐句分析', async () => {
  const f = fakeFactory([fakeResponse(badSong(NATURAL[0].id))]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'generate', answers: ANSWERS, maxRepairs: 0 }));
    assert.equal(f.calls.length, 1);
    assert.ok(!lines.some((l) => l.trace && l.trace.type === 'repair'));
    const last = lines[lines.length - 1];
    assert.equal(last.stage, 'error');
    assert.equal(last.error.kind, 'still_invalid');
    assert.ok(last.message.includes('不修正'), last.message);
    assert.equal(last.attempts.length, 1);
    assert.ok(last.total.usd > 0);
    assert.equal(last.report.ok, false);
    assert.equal(last.report.score.max, 1);
    assert.equal(last.analysis.lines[1].hanCount, 8);
  });
});

test('generate：不是七字的句子附了切法，逐句分析也不判（splitOk null），和報告一致', async () => {
  const s = badSong(NATURAL[0].id);
  s.song.lines[1].split = '雲霧／圍山／親像白紗';
  const f = fakeFactory([fakeResponse(s)]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'generate', answers: ANSWERS, maxRepairs: 0 }));
    const last = lines[lines.length - 1];
    assert.equal(last.stage, 'error');
    assert.ok(last.report.issues.some((i) => i.code === 'length' && i.line === 2));
    assert.ok(!last.report.issues.some((i) => i.code === 'split' && i.line === 2));
    assert.equal(last.analysis.lines[1].splitOk, null);
    assert.equal(last.analysis.lines[0].splitOk, true);
  });
});

// 使用者的決定改了行為：只押三句接受不了（修正用完就失敗）；一個華語詞（3 分、四句都押）第一次就接受
test('generate：只押三句接受不了（maxRepairs 0 就失敗）；一個華語詞（3 分）第一次就接受，done 帶著分數與扣分的問題', async () => {
  const s = goodSong(NATURAL[0].id);
  s.song.lines[2] = { ...LINES[2], split: '心肝／想欲／唱一曲' };
  const f = fakeFactory([fakeResponse(s)]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'generate', answers: ANSWERS, maxRepairs: 0 }));
    assert.equal(f.calls.length, 1);
    const last = lines[lines.length - 1];
    assert.equal(last.stage, 'error');
    assert.equal(last.error.kind, 'still_invalid');
    assert.ok(last.report.issues.some((i) => i.code === 'rhyme_3' && i.level === 'quality' && i.line === 3));
    assert.equal(last.report.score.max, 3);
  });

  const w = goodSong(NATURAL[0].id);
  w.song.lines[2] = { han: '我們想欲講一下', tailo: 'guá bûn siūnn beh kóng tsi̍t ē', split: '我們／想欲／講一下' };
  const g = fakeFactory([fakeResponse(w), fakeResponse(goodSong(NATURAL[0].id))]);
  await withServer(lab.createHandler({ env: {}, makeModel: g }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'generate', answers: ANSWERS }));
    assert.equal(g.calls.length, 1, '接受得了就不再修正');
    assert.deepEqual(lines.filter((l) => l.stage).map((l) => l.stage), ['filter', 'write', 'check', 'done']);
    assert.equal(lines.find((l) => l.stage === 'check').accepted, true);
    const done = lines[lines.length - 1];
    assert.equal(done.result.checks.accepted, true);
    assert.equal(done.result.checks.score.max, 3);
    assert.ok(done.report.issues.some((i) => i.code === 'mandarin_word' && i.level === 'quality' && i.line === 3));
    // 逐句分析是交出的那首歌（結果的每句帶著 split），看得到切法
    assert.deepEqual(done.analysis.lines[0].split, ['早起', '上山', '來挽茶']);
    assert.equal(done.analysis.lines[0].splitOk, true);
    assert.equal(done.analysis.rhymeCount, 4);
  });
});

/** 只押三句的歌（預估最多 3 分，修正用完時堪用） */
function threeRhymeSong(refId) {
  const s = goodSong(refId);
  s.song.lines[2] = { ...LINES[2], split: '心肝／想欲／唱一曲' };
  return s;
}

// 使用者的決定改了行為：接受得了的嘗試當下就交出，所以「修正把歌改壞、交出前面那一次」不會再發生
test('generate：第 1 次只押三句、第 2 次八個字（maxRepairs 1）→ 失敗，錯誤行的報告與逐句分析是最後一次', async () => {
  const refId = NATURAL[0].id;
  const f = fakeFactory([fakeResponse(threeRhymeSong(refId)), fakeResponse(badSong(refId))]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'generate', answers: ANSWERS, maxRepairs: 1 }));
    assert.equal(f.calls.length, 2);
    const last = lines[lines.length - 1];
    assert.equal(last.stage, 'error', JSON.stringify(last));
    assert.equal(last.error.kind, 'still_invalid');
    assert.ok(last.report.issues.some((i) => i.code === 'length' && i.line === 2));
    assert.equal(last.analysis.lines[1].hanCount, 8);
  });
});

// 使用者的決定改了行為：修正時出錯，之前的嘗試都接受不了（接受得了的早就交出了），照舊是錯誤
test('generate：修正時的呼叫出錯（max_tokens）→ 錯誤行說明原因，沒有 recover 紀錄', async () => {
  const refId = NATURAL[0].id;
  const truncated = fakeResponse(goodSong(refId), 'max_tokens');
  const f = fakeFactory([fakeResponse(threeRhymeSong(refId)), fakeResponse(badSong(refId)), truncated]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'generate', answers: ANSWERS }));
    assert.equal(f.calls.length, 3);
    assert.deepEqual(lines.filter((l) => l.stage).map((l) => l.stage), ['filter', 'write', 'check', 'repair', 'check', 'repair', 'error']);
    assert.ok(!lines.some((l) => l.trace && l.trace.type === 'recover'));
    const last = lines[lines.length - 1];
    assert.equal(last.error.kind, 'max_tokens');
    assert.equal(last.attempts.length, 3);
  });
});

test('generate：模型拒絕 → 錯誤行說明原因', async () => {
  const refusal = { ...fakeResponse(goodSong(NATURAL[0].id), 'refusal'), content: [] };
  const f = fakeFactory([refusal]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'generate', answers: ANSWERS }));
    const last = lines[lines.length - 1];
    assert.equal(last.stage, 'error');
    assert.equal(last.error.kind, 'refusal');
    assert.equal(lines.find((l) => l.trace && l.trace.type === 'response').trace.stopReason, 'refusal');
  });
});

test('generate：答案太少、參考歌不存在、沒有金鑰都直接擋下，不呼叫模型', async () => {
  const f = fakeFactory([fakeResponse(goodSong(NATURAL[0].id))]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    assert.equal((await post(base, { action: 'generate', answers: { mood: '開心' } })).status, 400);
    assert.equal((await post(base, { action: 'generate', answers: ANSWERS, referenceId: 'no-such-song' })).status, 400);
  });
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const res = await post(base, { action: 'generate', answers: ANSWERS });
    assert.equal(res.status, 503);
  });
  assert.equal(f.calls.length, 0);
});

test('generate：每次嘗試與最後的報告帶 acceptance；condition 紀錄帶 visitor', async () => {
  const refId = NATURAL[0].id;
  const f = fakeFactory([fakeResponse(badSong(refId)), fakeResponse(goodSong(refId))]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'generate', answers: ANSWERS }));
    assert.equal(lines.find((l) => l.trace && l.trace.type === 'condition').trace.visitor, null);
    const attempts = lines.filter((l) => l.trace && l.trace.type === 'attempt').map((l) => l.trace.report.acceptance);
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].ok, false);
    assert.ok(attempts[0].reasons.length > 0);
    assert.deepEqual(attempts[1], { ok: true, reasons: [] });
    assert.deepEqual(lines[lines.length - 1].report.acceptance, { ok: true, reasons: [] });
  });

  const g = fakeFactory([fakeResponse(badSong(refId))]);
  await withServer(lab.createHandler({ env: {}, makeModel: g }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'generate', answers: ANSWERS, maxRepairs: 0 }));
    const last = lines[lines.length - 1];
    assert.equal(last.stage, 'error');
    assert.equal(last.report.acceptance.ok, false);
  });
});

test('generate dryRun：條件、候選、第一則訊息和真的生成一樣，不呼叫模型、不需要金鑰', async () => {
  const f = fakeFactory([fakeResponse(goodSong(NATURAL[0].id))]);
  let sent;
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    await ndjson(await post(base, { action: 'generate', answers: ANSWERS }));
    sent = f.calls[0].messages[0].content;
  });
  await withServer(lab.createHandler({ env: {} }), async (base) => {
    const res = await post(base, { action: 'generate', answers: ANSWERS, dryRun: true });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /application\/json/);
    const j = await res.json();
    assert.equal(j.dryRun, true);
    assert.equal(j.user, sent);
    assert.deepEqual(j.candidates.map((c) => c.id), NATURAL.map((s) => s.id));
    assert.equal(j.candidates[0].rank, 1);
    assert.equal(typeof j.candidates[0].score.total, 'number');
    assert.deepEqual(j.condition, filter.conditionFrom(filter.cleanAnswers(ANSWERS)));
    assert.equal(j.systemChars, Array.from(systemPrompt(data)).length);
    assert.equal(j.visitor, null);
    assert.equal(j.forced, null);
  });
  assert.equal(f.calls.length, 1);
});

test('generate dryRun：指定參考歌時的訊息和真的生成送出的一樣（第 1 首＋最後一行指示）', async () => {
  const natural = new Set(NATURAL.map((s) => s.id));
  const forced = data.songs.find((s) => !natural.has(s.id) && s.region === '三峽');
  const f = fakeFactory([fakeResponse(goodSong(forced.id))]);
  await withServer(lab.createHandler({ env: {}, makeModel: f }), async (base) => {
    await ndjson(await post(base, { action: 'generate', answers: ANSWERS, referenceId: forced.id }));
    const j = await (await post(base, { action: 'generate', answers: ANSWERS, referenceId: forced.id, dryRun: true })).json();
    assert.equal(j.forced, forced.id);
    assert.equal(j.candidates[0].id, forced.id);
    assert.equal(j.candidates[0].forced, true);
    assert.equal(j.user, f.calls[0].messages[0].content);
  });
  assert.equal(f.calls.length, 1);
});

test('generate：手機上會被擋的答案（超過 10 字、不雅詞）只標出來（visitor），實驗室照樣跑', async () => {
  const env = { SPIRIT_BLOCKED_WORDS: '測試擋詞' };
  await withServer(lab.createHandler({ env }), async (base) => {
    const long = await (await post(base, { action: 'generate', answers: { ...ANSWERS, wish: '希望今年春茶大豐收全家平安' }, dryRun: true })).json();
    assert.equal(long.visitor.code, 'answer_too_long');
    assert.equal(long.visitor.question, 'wish');
    assert.equal(long.visitor.max, filter.VISITOR_ANSWER_CHARS);
    assert.ok(long.visitor.message.includes('wish'));
    const blocked = await (await post(base, { action: 'generate', answers: { ...ANSWERS, wish: '測試擋詞' }, dryRun: true })).json();
    assert.equal(blocked.visitor.code, 'blocked_answer');
    assert.ok(blocked.user.includes('測試擋詞'));
  });
  const f = fakeFactory([fakeResponse(goodSong(NATURAL[0].id))]);
  await withServer(lab.createHandler({ env, makeModel: f }), async (base) => {
    const lines = await ndjson(await post(base, { action: 'generate', answers: { ...ANSWERS, wish: '測試擋詞' } }));
    assert.equal(lines.find((l) => l.trace && l.trace.type === 'condition').trace.visitor.code, 'blocked_answer');
    assert.equal(lines[lines.length - 1].stage, 'done');
  });
});

/* ------------------------------------------------------------------ */
/* 不會部署                                                             */
/* ------------------------------------------------------------------ */

test('.vercelignore 排除 lab.html 與 api/lab.js；build-site 不收 lab.html', () => {
  const ignore = fs.readFileSync(path.join(ROOT, '.vercelignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
  assert.ok(ignore.includes('lab.html'));
  assert.ok(ignore.includes('api/lab.js'));
  const build = fs.readFileSync(path.join(ROOT, 'tools', 'build-site.js'), 'utf8');
  assert.ok(!build.includes('lab.html'));
  const html = fs.readFileSync(path.join(ROOT, 'lab.html'), 'utf8');
  assert.ok(html.startsWith('<!doctype html>'));
});

test('lab.html：頁面的程式解析得了；沒有已經拿掉的 style 等級', () => {
  const html = fs.readFileSync(path.join(ROOT, 'lab.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length > 0);
  for (const s of scripts) assert.doesNotThrow(() => new Function(s));
  assert.ok(!html.includes("lvBadge('style')"));
  // 音節只對漢字（含襯字）：逐字格線的音節數要和 hanCount＋paddingCount 比，不是 charCount（有標點的句子不會被標紅）
  assert.ok(!/syllableCount !== l\.charCount/.test(html));
  assert.ok(html.includes('l.syllableCount !== l.hanCount + (l.paddingCount || 0)'));
  // 自由實驗的每次嘗試也標接不接受（lab-free.js 的 acceptance）；不再說實驗室不帶著問題接受
  assert.ok(!html.includes('a && !free ? a.report.acceptance'));
  assert.ok(!html.includes('自由實驗沒有「接受」'));
});
