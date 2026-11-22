/*
 * 評分系統（tools/judge/）與 tools/ 的其他離線工具（quality.js、remove-word.js）的測試（node:test）
 * 執行：node --test test/judge.test.js
 *
 * 模型一律用假的，不連網、不需要金鑰；跑 run.js 的子程序也把 ANTHROPIC_API_KEY 拿掉。remove-word.js 只用記憶體的 store。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Anthropic = require('@anthropic-ai/sdk');

const ROOT = path.join(__dirname, '..');
const J = path.join(ROOT, 'tools', 'judge');
const data = require(path.join(ROOT, 'lib', 'spirit', 'data.json'));
const spirit = require(path.join(ROOT, 'js', 'spirit-questions.js'));
const filter = require(path.join(ROOT, 'lib', 'spirit', 'filter.js'));
const { checkSong, issue } = require(path.join(ROOT, 'lib', 'spirit', 'check.js'));
const { acceptable } = require(path.join(ROOT, 'lib', 'spirit', 'score.js'));
const { systemPrompt, userMessage, repairMessage } = require(path.join(ROOT, 'lib', 'spirit', 'prompt.js'));

const profiles = require(path.join(J, 'profiles.json'));
const { METHODS, selectMethods, keywordsOf } = require(path.join(J, 'methods.js'));
const metrics = require(path.join(J, 'metrics.js'));
const { generate, isSettled, applyWaivers } = require(path.join(J, 'generate.js'));
const judge = require(path.join(J, 'judge.js'));
const { withRetry, retryAfterMs } = require(path.join(J, 'model.js'));
const { createFakeModels, SONGS, WORDS, BREAKS } = require(path.join(J, 'fake.js'));
const { estimate } = require(path.join(J, 'estimate.js'));
const report = require(path.join(J, 'report.js'));
const { main } = require(path.join(J, 'run.js'));
const { shuffled } = require(path.join(J, 'util.js'));

const RUN = path.join(J, 'run.js');

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tea-judge-'));
}
function noKeyEnv() {
  const env = Object.assign({}, process.env);
  delete env.ANTHROPIC_API_KEY;
  return env;
}
function candidatesOf(p) {
  return filter.candidates(data.songs, filter.conditionFrom(filter.cleanAnswers(p.answers)), { limit: 15 });
}
function apiResponse(out, stopReason) {
  return {
    id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5',
    stop_reason: stopReason || 'end_turn', stop_details: null,
    content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: JSON.stringify(out) }],
    usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 },
  };
}
/** 沒給 split 的句子照 2／2／3 個字切（RULES-SPEC.md：精靈寫的歌每句都要附切法，生成流程沒有就退回） */
function autoSplit(han) {
  const c = Array.from(han);
  return [c.slice(0, 2), c.slice(2, 4), c.slice(4)].map((p) => p.join('')).join('／');
}
function songOut(lines, refId) {
  return {
    reference_id: refId,
    reference_note: '學它的起興。',
    song: { title: '茶山的歌', lines: lines.map(([han, tailo, split]) => ({ han, tailo, split: split || autoSplit(han) })), translation: '翻譯。' },
    why: '因為你說你是茶農。',
    words: WORDS.slice(0, 3),
  };
}
/** 依序回傳 replies 的模型，記下每次收到的參數 */
function scripted(replies) {
  const calls = [];
  const fn = async (params) => {
    calls.push(params);
    const r = replies[Math.min(calls.length - 1, replies.length - 1)];
    return typeof r === 'function' ? r(params) : r;
  };
  fn.calls = calls;
  return fn;
}
function counting(models) {
  const n = { generate: 0, judge: 0 };
  return {
    n,
    models: {
      generate: (a) => { n.generate++; return models.generate(a); },
      judge: (a) => { n.judge++; return models.judge(a); },
    },
  };
}
const P1 = profiles[0];
const C1 = candidatesOf(P1);
const GOOD = SONGS[0].lines;
const BAD8 = [GOOD[0], ['雲霧圍山若白紗紗', 'hûn bū uî suann ná pe̍h se se'], GOOD[2], GOOD[3]];
// 只押三句（第 3 句 khik 不押 e）：quality，預估最多 3 分
const THREE = [GOOD[0], GOOD[1], ['心肝想欲唱一曲', 'sim kuann siūnn beh tshiùnn tsi̍t khik'], GOOD[3]];
// 一個華語詞「我們」：quality，預估最多 3 分
const ONE_WORD = [GOOD[0], GOOD[1], ['我們想欲講一下', 'guá bûn siūnn beh kóng tsi̍t ē'], GOOD[3]];
// 只押三句以外的另一種押韻：前二後二（第 1、2 句 e 韻，第 3、4 句 ang 韻），和四句同韻一樣算押韻完整
const AABB = [GOOD[0], GOOD[1], SONGS[1].lines[2], SONGS[1].lines[3]];
// 只有句尾聲調和講義的建議不同（第 4 句 tsí 是第 2 聲）：note，只提醒
const TONE_OFF = [...SONGS[2].lines.slice(0, 3), ['等你轉來過日子', 'tán lí tńg lâi kuè ji̍t tsí']];
const SPLIT_CTX = (ids) => ({ data, candidateIds: ids, requireSplit: true });

/* ------------------------------------------------------------------ */
/* 觀眾                                                                 */
/* ------------------------------------------------------------------ */

test('觀眾：20 位、id 不重複、答案都是合法題目且已經是清理過的樣子', () => {
  assert.equal(profiles.length, 20);
  assert.equal(new Set(profiles.map((p) => p.id)).size, 20);
  const ids = new Set(spirit.QUESTIONS.map((q) => q.id));
  for (const p of profiles) {
    assert.ok(p.who, p.id + ' 要有描述');
    for (const k of Object.keys(p.answers)) assert.ok(ids.has(k), `${p.id} 的 ${k} 不是題目`);
    assert.deepEqual(filter.cleanAnswers(p.answers), p.answers, p.id + ' 的答案要已經是清理過的');
    assert.ok(Object.keys(p.answers).length >= filter.MIN_ANSWERS, p.id + ' 至少 3 題');
  }
});

test('觀眾：一半只用選項、一半有自己寫的字；身分與心情有差異', () => {
  const chipOnly = profiles.filter((p) => Object.entries(p.answers).every(([id, a]) => spirit.chipOf(id, a)));
  const withFree = profiles.filter((p) => filter.conditionFrom(p.answers).free.length > 0);
  assert.equal(chipOnly.length, 10);
  assert.equal(withFree.length, 10);
  // 前兩位一位只用選項、一位有自己寫的，--n 2 也兩種都測得到
  assert.ok(chipOnly.includes(profiles[0]) && withFree.includes(profiles[1]));
  const who = profiles.map((p) => p.who + p.answers.identity).join('');
  for (const w of ['學生', '上班族', '茶農', '退休', '照顧', '遊客']) assert.ok(who.includes(w), '缺少 ' + w);
  const moods = new Set(profiles.map((p) => p.answers.mood));
  for (const m of ['開心', '疲累', '平靜', '期待', '想念', '煩惱']) assert.ok(moods.has(m), '心情缺少 ' + m);
});

/* ------------------------------------------------------------------ */
/* 方法                                                                 */
/* ------------------------------------------------------------------ */

test('方法：四個 id、介面一致，系統指示就是 prompt.js 的 systemPrompt', () => {
  assert.deepEqual(METHODS.map((m) => m.id), ['refer-single-full', 'refer-multi-full', 'blankfill-single-full', 'refer-single-words']);
  for (const m of METHODS) {
    assert.equal(typeof m.describe, 'string');
    const b = m.buildMessages(P1, C1, data);
    assert.equal(b.system, systemPrompt(data), m.id);
    assert.equal(b.messages.length, 1);
    assert.equal(b.messages[0].role, 'user');
    assert.ok(b.candidateIds.length >= 1);
    assert.ok(b.candidateIds.every((id) => C1.some((s) => s.id === id)));
  }
  assert.deepEqual(selectMethods('all').map((m) => m.id), METHODS.map((m) => m.id));
  assert.deepEqual(selectMethods('refer-multi-full,refer-single-full').map((m) => m.id), ['refer-multi-full', 'refer-single-full']);
  assert.throws(() => selectMethods('nope'), /不認得的方法/);
});

test('方法：refer-single-full 就是網站的使用者訊息；multi 只給 3 首；blankfill 有填空指示', () => {
  const answers = filter.cleanAnswers(P1.answers);
  const [single, multi, blank] = METHODS.map((m) => m.buildMessages(P1, C1, data));
  assert.equal(single.messages[0].content, userMessage(answers, filter.conditionFrom(answers), C1));
  assert.equal(single.candidateIds.length, 15);
  assert.deepEqual(multi.candidateIds, C1.slice(0, 3).map((s) => s.id));
  assert.ok(multi.messages[0].content.includes('# 這次的寫法'));
  assert.ok(!multi.messages[0].content.includes(C1[3].id), '第 4 首候選不該出現');
  assert.ok(blank.messages[0].content.includes('填空') && blank.messages[0].content.includes('2–4 個詞'));
  assert.equal(METHODS[2].check.allowCopy, true);
});

test('方法：refer-single-words 只給 3–6 個關鍵詞，不給完整答案', () => {
  for (const p of profiles) {
    const kw = keywordsOf(filter.cleanAnswers(p.answers));
    assert.ok(kw.length >= 3 && kw.length <= 6, `${p.id} 有 ${kw.length} 個關鍵詞`);
    assert.equal(new Set(kw).size, kw.length);
    const b = METHODS[3].buildMessages(p, candidatesOf(p), data);
    assert.deepEqual(b.keywords, kw);
    const msg = b.messages[0].content;
    for (const k of kw) assert.ok(msg.includes(`「${k}」`));
    for (const q of spirit.QUESTIONS) assert.ok(!msg.includes(q.prompt), `${p.id} 的訊息不該有題目「${q.prompt}」`);
    const missing = Object.values(p.answers).filter((a) => !kw.includes(a) && msg.includes(`「${a}」`));
    assert.deepEqual(missing, [], '關鍵詞以外的答案不該出現');
    // 候選歌那一段和網站的使用者訊息一字不差
    const site = userMessage(filter.cleanAnswers(p.answers), filter.conditionFrom(filter.cleanAnswers(p.answers)), candidatesOf(p));
    assert.ok(msg.includes(site.slice(site.indexOf('# 候選傳統歌'))), p.id);
  }
  assert.deepEqual(keywordsOf(filter.cleanAnswers(P1.answers)).slice(0, 2), ['茶農', '家庭']);
});

/* ------------------------------------------------------------------ */
/* 硬規則分數                                                           */
/* ------------------------------------------------------------------ */

// RULES-SPEC.md 改了行為：要附 2+2+3 的切法、四句都押，假模型的歌跟著改。句尾聲調只是提醒（note，不送回、不扣分），
// 假模型的歌照講義的建議寫，免得多出提醒
test('假模型的歌與詞都通過 check.js（切法、四句都押、句尾聲調沒有提醒），預估 4 分', () => {
  for (const s of SONGS) {
    const r = checkSong(songOut(s.lines, C1[0].id), SPLIT_CTX([C1[0].id]));
    assert.deepEqual(r.errors, [], s.title);
    assert.ok(!r.issues.some((i) => i.code.startsWith('tone')), s.title);
    assert.equal(r.rhyme, s.rhyme);
    assert.equal(r.rhymeCount, 4, s.title);
    assert.equal(r.toneOk, true, s.title);
    assert.equal(r.score.max, 4, s.title);
  }
});

// 使用者的決定改了行為：只押三句（押韻不完整）接受不了；一個華語詞（3 分）接受得了
test('假模型寫壞的三種樣子 check.js 都抓得到；後兩種只有 quality：一個華語詞接受得了，只押三句接受不了', () => {
  const broken = (s, k) => {
    const lines = s.lines.map(([han, tailo, split]) => ({ han, tailo, split }));
    BREAKS[k](lines);
    return checkSong(songOut(lines.map((l) => [l.han, l.tailo, l.split]), C1[0].id), SPLIT_CTX([C1[0].id]));
  };
  for (const s of SONGS) {
    const r0 = broken(s, 0);
    assert.ok(r0.issues.some((i) => i.code === 'length' && i.level === 'fatal'), s.title);
    assert.equal(acceptable(r0), false);
    const r1 = broken(s, 1);
    assert.deepEqual(r1.issues.filter((i) => i.level !== 'note').map((i) => i.code), ['mandarin_word'], s.title);
    assert.equal(acceptable(r1), true);
    // 第 4 句換成 sin pinn（inn）：口音韻和鼻化韻算押以後，i 韻的歌（等你轉來）這樣寫還是四句都押
    const r2 = broken(s, 2);
    const nasalOk = s.rhyme === 'i';
    assert.deepEqual(r2.issues.filter((i) => i.level !== 'note').map((i) => i.code), nasalOk ? [] : ['rhyme_3'], s.title);
    assert.equal(acceptable(r2), nasalOk);
  }
});

test('錯誤分類：check.js 的各種錯誤都分得出來', () => {
  const ctx = { data, candidateIds: [C1[0].id] };
  const kinds = (lines, patch) => {
    const out = songOut(lines, C1[0].id);
    if (patch) patch(out);
    return checkSong(out, ctx).errors.map(metrics.errorKind);
  };
  assert.ok(kinds(BAD8).includes('length'));
  assert.ok(kinds([GOOD[0], GOOD[1], GOOD[2], ['歌聲送到你身邊', 'kua siann sàng kàu lí sin pinn']]).includes('rhyme'));
  // RULES-SPEC.md 改了行為：單字的華語字（很）只提醒，兩字以上的華語詞才是錯誤
  assert.ok(kinds([GOOD[0], GOOD[1], ['心肝我們唱一曲', 'sim kuann guá bûn tshiùnn tsi̍t khik'], GOOD[3]]).includes('mandarin'));
  assert.ok(kinds([GOOD[0], ['雲霧圍山若白紗', 'hûn bū uî suann ná pe̍h'], GOOD[2], GOOD[3]]).includes('tailo'));
  const trad = data.songs.find((s) => s.stanzas[0].length >= 1 && Array.from(s.stanzas[0][0].han).length === 7).stanzas[0][0];
  assert.ok(kinds([[trad.han, trad.tailo], GOOD[1], GOOD[2], GOOD[3]]).includes('copy'));
  assert.ok(kinds(GOOD, (o) => { o.words = o.words.slice(0, 2); }).includes('words'));
  assert.ok(kinds(GOOD, (o) => { o.reference_id = 'nope'; }).includes('reference'));
  assert.ok(kinds([GOOD[0], GOOD[1], GOOD[2]]).includes('length'));
});

// 使用者的決定改了行為：前二後二和四句同韻一樣算押韻完整，所以「四句全押」（rhyme_all4）改成「押韻完整」（rhyme_complete）
test('硬規則：押韻完整（四句同韻或前二後二）、已知讀音比例、最大重疊、費用', () => {
  const rec = (lines, passed) => ({ attempts: [{ ok: passed, errors: [], usage: { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6 } }], passed, output: songOut(lines, 'x'), latency_ms: 10 });
  const all4 = metrics.songMetrics(rec(SONGS[3].lines, true), data); // au 韻四句都押
  assert.deepEqual([all4.rhyme_complete, all4.rhyme_pattern, all4.rhyme_count], [true, 'AAAA', 4]);
  assert.equal(all4.pass_first, true);
  const aabb = metrics.songMetrics(rec(AABB, true), data); // 改版前的紀錄沒有預估分數：照句尾的韻算
  assert.deepEqual([aabb.rhyme_complete, aabb.rhyme_pattern, aabb.rhyme_count], [true, 'AABB', 2]);
  const three = metrics.songMetrics(rec(THREE, true), data); // 第 3 句 khik 不押 e
  assert.deepEqual([three.rhyme_complete, three.rhyme_pattern], [false, 'AAA']);
  assert.equal(three.rhyme_count, 3);
  assert.equal(metrics.methodSummary([rec(SONGS[3].lines, true), rec(AABB, true), rec(THREE, true), rec(THREE, true)], data).rhyme_complete, 0.5);
  assert.ok(three.known_reading_ratio > 0.5 && three.known_reading_ratio <= 1);
  assert.ok(three.max_overlap < 5);
  assert.ok(Math.abs(three.cost_usd - (4 + 20 + 0.2)) < 1e-9);
  // 泉腔也算得出韻
  assert.equal(metrics.rhymeOf('tsír'), 'ir');
  assert.equal(metrics.rhymeOf('hér'), 'er');
  assert.equal(metrics.rhymeOf('hue'), 'ue');
  // 資料庫原句：重疊 7
  const line = data.lines.find((l) => Array.from(l).length === 7);
  assert.equal(metrics.lineOverlap(line, data), 7);
  // 快取寫入依 TTL 計價
  assert.ok(Math.abs(metrics.costOf({ cache_creation_input_tokens: 1e6, cache_creation: { ephemeral_1h_input_tokens: 1e6, ephemeral_5m_input_tokens: 0 } }) - 8) < 1e-9);
});

test('句尾聲調（講義的建議，只提醒）：第 2、4 句 1／5／8 聲、第 3 句 2／3／4／7 聲、第 1 句不限', () => {
  const asLines = (ls) => ls.map(([han, tailo]) => ({ han, tailo }));
  const e = metrics.endings(asLines(GOOD));
  assert.equal(e.rhymeCount, 4);
  assert.deepEqual(e.fits, [null, true, true, true]);
  assert.deepEqual(metrics.endings(asLines(TONE_OFF)).fits, [null, true, true, false]);
  assert.equal(metrics.endings(asLines(GOOD.slice(0, 3))), null);
  const t = metrics.toneSummary([asLines(GOOD), asLines(TONE_OFF), asLines(THREE)]);
  assert.deepEqual([t.high.fit, t.high.n], [5, 6]);
  assert.deepEqual([t.low.fit, t.low.n], [3, 3]); // THREE 的第 3 句 khik 是第 4 聲，也合
  assert.deepEqual([t.songs.fit, t.songs.n], [2, 3]);
  // 決定 3：不再拿資料庫算聲調的比例
  assert.equal(metrics.databaseStanzas, undefined);
});

// 使用者的決定改了行為：前二後二（AABB）和四句同韻一樣是 4 分；拿掉幾個 issue 重算報告時押韻欄位要整組帶著
test('前二後二：交出的那一版、傳統歌對照組、填空法免檢照抄後重算，都是押韻完整、4 分，理由寫「前二後二」', async () => {
  const r = checkSong(songOut(AABB, C1[0].id), SPLIT_CTX([C1[0].id]));
  assert.deepEqual([r.rhymePattern, r.rhymeComplete, r.score.max], ['AABB', true, 4]);

  const g = await generate({ method: METHODS[0], profile: P1, data, model: scripted([apiResponse(songOut(AABB, C1[0].id))]) });
  assert.deepEqual([g.passed, g.accepted, g.attempts.length], [true, false, 1]);
  assert.deepEqual([g.attempts[0].rhymePattern, g.attempts[0].rhymeComplete], ['AABB', true], '每次嘗試記下韻式');
  const m = metrics.songMetrics(g, data);
  assert.deepEqual([m.rule_max, m.rhyme_complete, m.rhyme_pattern], [4, true, 'AABB']);
  assert.ok(m.rule_reasons.some((x) => x.includes('前二後二')), m.rule_reasons.join());

  const lyric = metrics.lyricMetrics(AABB.map(([han, tailo]) => ({ han, tailo })), data);
  assert.deepEqual([lyric.rule_max, lyric.rhyme_complete, lyric.rhyme_pattern], [4, true, 'AABB']);
  assert.ok(lyric.rule_reasons.some((x) => x.includes('前二後二')), lyric.rule_reasons.join());

  // 填空法：照抄拿掉後重算，韻式沒有掉
  const withCopy = Object.assign({}, r, { issues: [...r.issues, issue('copy', '第 1 句和傳統歌連續五字相同', 1)] });
  const waived = applyWaivers(withCopy, { check: { allowCopy: true } });
  assert.deepEqual(waived.waived, ['第 1 句和傳統歌連續五字相同']);
  assert.deepEqual([waived.rhymePattern, waived.rhymeComplete, waived.score.max], ['AABB', true, 4]);
  assert.ok(waived.score.reasons.some((x) => x.includes('前二後二')), waived.score.reasons.join());
  assert.equal(acceptable(waived), true);
});

test('硬規則：每首附上 estimateScore 的上限（rule_max）與問題統計；傳統歌不算照抄、不判 2+2+3', () => {
  const recOf = (lines) => {
    const r = checkSong(songOut(lines, 'x'), SPLIT_CTX(['x']));
    return { attempts: [{ ok: r.ok, output: songOut(lines, 'x'), errors: r.errors, issues: r.issues, score: r.score }], passed: r.ok, output: songOut(lines, 'x') };
  };
  const good = metrics.songMetrics(recOf(GOOD), data);
  assert.equal(good.rule_max, 4);
  assert.deepEqual(good.levels, { fatal: 0, quality: 0, note: good.levels.note });
  const one = metrics.songMetrics(recOf(ONE_WORD), data);
  assert.equal(one.rule_max, 3);
  assert.equal(one.mandarin_words, 1);
  assert.equal(one.issue_codes.mandarin_word, 1);
  const two = metrics.songMetrics(recOf([GOOD[0], GOOD[1], ONE_WORD[2], ['歌聲送到你身邊', 'kua siann sàng kàu lí sin pinn']]), data);
  assert.equal(two.rule_max, 2, '一個華語詞＋只押三句：再降一級');
  assert.ok(two.rule_reasons.some((x) => /再降一級/.test(x)));
  const bad = metrics.songMetrics(recOf(BAD8), data);
  assert.equal(bad.rule_max, 1);
  assert.equal(bad.levels.fatal >= 1, true);

  const sum = metrics.methodSummary([recOf(GOOD), recOf(ONE_WORD), recOf(BAD8)], data);
  assert.deepEqual([sum.rule.n, sum.rule.dist[4], sum.rule.dist[3], sum.rule.dist[1]], [3, 1, 1, 1]);
  assert.equal(sum.issue_codes.mandarin_word, 1);
  assert.equal(sum.attempt_codes.length >= 1, true);

  const controls = judge.controlSongs(data, 4, 'tea-song');
  for (const c of controls) {
    const m = metrics.lyricMetrics(c.lines, data);
    assert.ok(!m.issue_codes.copy, c.id + ' 是資料庫裡的歌，不算照抄');
    assert.ok(!m.issue_codes.split, c.id + ' 沒有切法，不判 2+2+3');
    assert.ok(m.rule_max >= 3, `${c.id} 的程式上限 ${m.rule_max}`);
  }
});

test('多樣性：不同開頭與重複三字詞', () => {
  const outs = [songOut(SONGS[0].lines, 'x'), songOut(SONGS[0].lines, 'x'), songOut(SONGS[1].lines, 'x'), null];
  const d = metrics.diversity(outs);
  assert.equal(d.songs, 3);
  assert.equal(d.distinct_openings, 2);
  assert.ok(d.repeated_trigrams > 0);
  assert.equal(metrics.diversity([songOut(SONGS[0].lines, 'x'), songOut(SONGS[1].lines, 'x')]).repeated_trigrams, 0);
});

/* ------------------------------------------------------------------ */
/* 生成流程                                                             */
/* ------------------------------------------------------------------ */

test('流程：第一次壞、第二次好 → 嘗試 2 次；訊息只往後接，第一次的回應原封不動接回去', async () => {
  const first = apiResponse(songOut(BAD8, C1[0].id));
  const model = scripted([first, apiResponse(songOut(GOOD, C1[0].id))]);
  const rec = await generate({ method: METHODS[0], profile: P1, data, model });
  assert.equal(rec.passed, true);
  assert.equal(rec.attempts.length, 2);
  assert.equal(rec.attempts[0].ok, false);
  assert.equal(model.calls.length, 2);
  const [a, b] = model.calls;
  assert.equal(a.system, b.system);
  assert.equal(a.messages.length, 1);
  assert.equal(b.messages.length, 3);
  assert.deepEqual(b.messages[0], a.messages[0]);
  assert.equal(b.messages[1].role, 'assistant');
  assert.equal(b.messages[1].content, first.content, '要是同一份 content（原封不動）');
  assert.equal(b.messages[2].content, repairMessage(rec.attempts[0].errors));
  assert.equal(rec.key, 'gen:refer-single-full:p01');
});

test('流程：連續三次壞 → 沒通過；拒絕 → 失敗不重試；API 錯誤可以 --resume 重跑', async () => {
  const bad = scripted([apiResponse(songOut(BAD8, C1[0].id))]);
  const r1 = await generate({ method: METHODS[0], profile: P1, data, model: bad });
  assert.equal(r1.passed, false);
  assert.equal(r1.attempts.length, 3);
  assert.equal(bad.calls[2].messages.length, 5);
  assert.ok(r1.output, '最後一次的歌還是留著');
  assert.equal(isSettled(r1), true);

  const refusal = scripted([Object.assign(apiResponse({}), { stop_reason: 'refusal', content: [] })]);
  const r2 = await generate({ method: METHODS[0], profile: P1, data, model: refusal });
  assert.equal(r2.passed, false);
  assert.equal(r2.error.kind, 'refusal');
  assert.equal(refusal.calls.length, 1);
  assert.equal(isSettled(r2), true);

  const down = async () => { throw new Anthropic.APIConnectionError({ message: 'down' }); };
  const r3 = await generate({ method: METHODS[0], profile: P1, data, model: down });
  assert.equal(r3.error.kind, 'connection');
  assert.equal(isSettled(r3), false);
});

test('流程：填空法不套用照抄檢查（其他錯誤照樣要修），其他方法照抄就退回', async () => {
  const blank = METHODS.find((m) => m.id === 'blankfill-single-full');
  const ids = blank.buildMessages(P1, C1, data).candidateIds;
  // 找一首第一段四句、只會被抓到照抄的傳統歌
  const trad = data.songs.map((s) => s.stanzas[0]).find((st) => {
    if (st.length !== 4) return false;
    const r = checkSong(songOut(st.map((l) => [l.han, l.tailo]), ids[0]), { data, candidateIds: ids });
    return r.errors.length && r.errors.every((e) => metrics.errorKind(e) === 'copy');
  });
  assert.ok(trad, '資料庫裡要有這樣的歌');
  const copied = apiResponse(songOut(trad.map((l) => [l.han, l.tailo]), ids[0]));
  const rb = await generate({ method: blank, profile: P1, data, model: scripted([copied]) });
  assert.equal(rb.passed, true);
  assert.ok(rb.attempts[0].waived.length >= 1);
  assert.equal(metrics.songMetrics(rb, data).max_overlap, 7);
  const rs = await generate({ method: METHODS[0], profile: P1, data, model: scripted([copied]) });
  assert.equal(rs.passed, false);
  assert.ok(metrics.songMetrics(rs, data).errors.copy >= 3);
  // 使用者的決定改了評分：照抄是格式錯（不算分，但一樣擋接受）
  assert.equal(metrics.songMetrics(rs, data).rule_max, 4);
  assert.ok(metrics.songMetrics(rs, data).rule_blocked.includes('和傳統歌連續五字相同'));
  assert.ok(metrics.songMetrics(rb, data).rule_max >= 3, '填空法免檢照抄後重算預估分數');
});

// 使用者的決定改了行為：接受得了（3 分以上、押韻完整）就當下交出，不再修正
test('流程：接受得了就當下交出（一個華語詞 3 分不再修正）；2 分、沒附切法照樣沒通過', async () => {
  const one = scripted([apiResponse(songOut(ONE_WORD, C1[0].id))]);
  const r1 = await generate({ method: METHODS[0], profile: P1, data, model: one });
  assert.equal(one.calls.length, 1, '接受得了就不再修正');
  assert.deepEqual(r1.attempts.map((a) => a.step), ['accept']);
  assert.equal(r1.passed, true);
  assert.equal(r1.accepted, true);
  assert.equal(r1.attempts[0].score.max, 3);
  assert.equal(metrics.songMetrics(r1, data).rule_max, 3);

  const two = scripted([apiResponse(songOut([GOOD[0], GOOD[1], ONE_WORD[2], ['歌聲送到你身邊', 'kua siann sàng kàu lí sin pinn']], C1[0].id))]);
  const r2 = await generate({ method: METHODS[0], profile: P1, data, model: two });
  assert.equal(r2.passed, false, '兩項問題再降一級變 2 分，不接受');
  assert.equal(r2.accepted, false);
  assert.equal(two.calls.length, 3);

  const noSplit = songOut(GOOD, C1[0].id);
  noSplit.song.lines.forEach((l) => { delete l.split; });
  const r3 = await generate({ method: METHODS[0], profile: P1, data, model: scripted([apiResponse(noSplit)]) });
  assert.equal(r3.passed, false, '和網站一樣，沒附切法是 fatal');
  assert.ok(r3.attempts[0].issues.some((i) => i.code === 'split' && i.level === 'fatal'));
});

// 使用者的決定改了行為：句尾聲調只提醒，不送回修正
test('流程：只有句尾聲調不合（只提醒）第一次就通過，不送回修正、不扣分', async () => {
  const m = scripted([apiResponse(songOut(TONE_OFF, C1[0].id)), apiResponse(songOut(GOOD, C1[0].id))]);
  const r1 = await generate({ method: METHODS[0], profile: P1, data, model: m });
  assert.equal(m.calls.length, 1);
  assert.deepEqual(r1.attempts.map((a) => [a.ok, a.step]), [[true, 'pass']]);
  assert.equal(r1.passed, true);
  assert.equal(r1.accepted, false);
  assert.ok(r1.attempts[0].issues.some((i) => i.code === 'tone_2_4' && i.level === 'note'));
  assert.equal(metrics.songMetrics(r1, data).rule_max, 4);
  assert.deepEqual(metrics.songMetrics(r1, data).tone_fits, [null, true, true, false]);
});

const replies = (...songs) => scripted(songs.map((l) => apiResponse(songOut(l, C1[0].id))));

// 使用者的決定改了行為：接受得了就當下交出，所以交出的一定是通過或接受的那一次
test('流程：和 compose.js 一樣，接受得了就當下交出；紀錄交出的是第幾次', async () => {
  const r1 = await generate({ method: METHODS[0], profile: P1, data, model: replies(TONE_OFF, ONE_WORD, BAD8) });
  assert.deepEqual([r1.attempts.length, r1.passed, r1.accepted, r1.attempt], [1, true, false, 1]);
  const m1 = metrics.songMetrics(r1, data);
  assert.equal(m1.rule_max, 4);
  assert.equal(m1.levels.fatal, 0);
  assert.equal(m1.issue_codes.tone_2_4, 1);

  // 只押三句接受不了 → 修成一個華語詞（3 分）就接受，交出第 2 次
  const r2 = await generate({ method: METHODS[0], profile: P1, data, model: replies(THREE, ONE_WORD, BAD8) });
  assert.deepEqual(r2.attempts.map((a) => a.step), ['repair', 'accept']);
  assert.deepEqual([r2.passed, r2.accepted, r2.attempt], [true, true, 2]);
  assert.equal(r2.output.song.lines[2].han, ONE_WORD[2][0]);
  assert.equal(metrics.songMetrics(r2, data).rule_max, 3);
  // 一次都接受不了：沒通過，留最後一次的歌給評審看
  const r4 = await generate({ method: METHODS[0], profile: P1, data, model: replies(BAD8) });
  assert.equal(r4.passed, false);
  assert.equal(r4.attempt, 3);
  const r3 = await generate({ method: METHODS[0], profile: P1, data, model: replies(THREE) });
  assert.deepEqual([r3.passed, r3.attempt], [false, 3]);
  assert.equal(metrics.songMetrics(r3, data).issue_codes.rhyme_3, 1);
  // 通過的那次直接交出
  const r5 = await generate({ method: METHODS[0], profile: P1, data, model: replies(THREE, GOOD) });
  assert.deepEqual([r5.passed, r5.accepted, r5.attempt], [true, false, 2]);
});

// 使用者的決定改了行為：接受得了就當下交出，所以修正時出錯，之前都沒有可以交出的版本
test('流程：修正時模型出錯 → 沒通過（之前的都接受不了）；連線錯誤可以 --resume 重跑，拒絕不重跑', async () => {
  const down = () => { throw new Anthropic.APIConnectionError({ message: 'down' }); };
  const r1 = await generate({ method: METHODS[0], profile: P1, data, model: scripted([apiResponse(songOut(ONE_WORD, C1[0].id)), down]) });
  assert.deepEqual([r1.passed, r1.accepted, r1.attempt, r1.error, r1.attempts.length], [true, true, 1, null, 1], '接受得了的不會再呼叫');

  const refusal = Object.assign(apiResponse({}), { stop_reason: 'refusal', content: [] });
  const r2 = await generate({ method: METHODS[0], profile: P1, data, model: scripted([apiResponse(songOut(THREE, C1[0].id)), refusal]) });
  assert.deepEqual([r2.passed, r2.accepted, r2.error.kind, r2.repair_error], [false, false, 'refusal', null]);
  assert.equal(isSettled(r2), true);

  const r3 = await generate({ method: METHODS[0], profile: P1, data, model: scripted([apiResponse(songOut(BAD8, C1[0].id)), down]) });
  assert.equal(r3.passed, false);
  assert.equal(r3.error.kind, 'connection');
  assert.equal(r3.repair_error, null);
  assert.equal(isSettled(r3), false);
  assert.equal(r3.attempt, 1);
  assert.equal(r2.attempts.length, 2, '出錯的那次呼叫也算一次嘗試');
  assert.equal(r3.attempts.length, 2);
});

test('流程：呼叫本身出錯也算一次嘗試；嘗試次數和 compose.js 的 checks.attempts 一致；報告的「共 M 次」照實際呼叫次數', async () => {
  const { compose } = require(path.join(ROOT, 'lib', 'spirit', 'compose.js'));
  const down = () => { throw new Anthropic.APIConnectionError({ message: 'down' }); };
  const busy = () => { throw new Anthropic.RateLimitError(429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }, 'slow down', new Headers()); };
  const refusal = Object.assign(apiResponse({}), { stop_reason: 'refusal', content: [] });
  const reply = (lines) => apiResponse(songOut(lines, C1[0].id));
  // 交得出歌的流程：次數和交出第幾次都和 compose 一樣
  for (const replies of [[reply(TONE_OFF)], [reply(THREE), reply(GOOD)], [reply(THREE), reply(ONE_WORD)]]) {
    const g = await generate({ method: METHODS[0], profile: P1, data, model: scripted(replies) });
    const c = await compose({ answers: P1.answers, recent: [] }, { model: scripted(replies), data, log: () => {} });
    assert.equal(g.attempts.length, replies.length);
    assert.equal(g.attempts.length, c.checks.attempts);
    assert.equal(g.attempt, c.checks.attempt);
  }
  // 呼叫丟錯（連線、429）和回應讀不出來（拒絕）：出錯的那次記下錯誤
  for (const replies of [[reply(THREE), down], [reply(THREE), reply(THREE), busy], [reply(BAD8), refusal]]) {
    const g = await generate({ method: METHODS[0], profile: P1, data, model: scripted(replies) });
    assert.equal(g.attempts.length, replies.length);
    assert.ok(g.attempts[replies.length - 1].error, '出錯的那次記下錯誤');
  }

  const g = await generate({ method: METHODS[0], profile: P1, data, model: scripted([reply(THREE), down]) });
  const last = g.attempts[1];
  assert.deepEqual([last.attempt, last.error.kind, last.output, last.usage], [2, 'connection', undefined, null]);
  const m = metrics.songMetrics(g, data);
  assert.equal(m.attempts, 2);
  const run = { config: { methods: [METHODS[0].id], n: 1, seed: 'tea-song', fake: true }, controls: [] };
  const md = report.buildReport({ run, records: new Map([[g.key, g]]), data, profiles });
  assert.ok(md.includes('嘗試 2 次；錯誤 connection'), '沒通過的清單照實際呼叫次數');

  // 第一次就出錯：沒有歌，但還是試了一次
  const r = await generate({ method: METHODS[0], profile: P1, data, model: scripted([down]) });
  assert.equal(r.attempts.length, 1);
  assert.equal(r.attempt, null);
  assert.equal(r.error.kind, 'connection');
  assert.equal(metrics.songMetrics(r, data).pass_first, false);
  assert.ok(report.buildReport({ run, records: new Map([[r.key, r]]), data, profiles }).includes('嘗試 1 次；錯誤 connection'));
});

test('報告：程式上限取自交出的那一版；格式錯不算分，另外算「有格式錯」', async () => {
  // 只押三句 → 修成一個華語詞（3 分）接受：上限取自交出的第 2 次
  const kept = await generate({ method: METHODS[0], profile: P1, data, model: replies(THREE, ONE_WORD) });
  assert.equal(metrics.songMetrics(kept, data).rule_max, 3);
  const noWords = songOut(GOOD, C1[0].id);
  noWords.words = noWords.words.slice(0, 2);
  const fmt = await generate({ method: METHODS[1], profile: P1, data, model: scripted([apiResponse(noWords)]) });
  assert.equal(fmt.passed, false, '格式錯照樣擋接受');
  const fm = metrics.songMetrics(fmt, data);
  assert.equal(fm.rule_max, 4, '這一葩歌詞沒問題');
  assert.deepEqual(fm.rule_blocked, ['words 不合格']);

  const run = { config: { methods: [METHODS[0].id, METHODS[1].id], n: 1, seed: 'tea-song', fake: true }, controls: [] };
  const md = report.buildReport({ run, records: new Map([kept, fmt].map((r) => [r.key, r])), data, profiles });
  const section = md.slice(md.indexOf('## 程式預估'), md.indexOf('## 評審與程式不一致'));
  assert.ok(section.includes('| 有格式錯（不算分） |'));
  assert.ok(section.includes(`| \`${METHODS[0].id}\` | 1 首 | 3.00 | 0 首（0%） | 1 首（100%） | 0 首 | 0 首 |`), section);
  assert.ok(section.includes(`| \`${METHODS[1].id}\` | 1 首 | 4.00 | 1 首（100%） | 1 首（100%） | 0 首 | 1 首 |`), section);
  assert.doesNotMatch(section, /格式問題也是 fatal，一律 1 分/);
  assert.match(section, /交出的那一版/);
  assert.match(md, /帶問題接受，交出第 2 次/);
  assert.match(md, /交出第 2 次（共 2 次）/);
});

/* ------------------------------------------------------------------ */
/* 評審                                                                 */
/* ------------------------------------------------------------------ */

test('評審：請求是 claude-opus-5-5、json_schema、fallbacks default 與對應的 beta', () => {
  const req = judge.judgeRequest(judge.judgeSystem(), [{ role: 'user', content: 'x' }]);
  assert.equal(req.model, 'claude-opus-5-5');
  assert.equal(req.fallbacks, 'default');
  assert.deepEqual(req.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(req.output_config.format.type, 'json_schema');
  assert.equal(req.output_config.format.schema.type, 'object');
  assert.equal(req.thinking, undefined);
  assert.equal(req.temperature, undefined);
  // RULES-SPEC.md 改了行為：評審改用使用者的評分表（逐項判斷＋1–5 分），取代原本的五項各 1–5 分
  const item = req.output_config.format.schema.properties.songs.items;
  // 使用者的決定改了行為：前二後二也算押韻完整，評審要另外判韻式（rhyme_pattern），押韻句數分不出 AABB 和 ABAB
  // 使用者的決定改了行為：句尾聲調不寫進寫歌的指示，改成評審要判的一項（line_end_tone，只記錄、不算分）
  const keys = ['label', 'skeleton_2_2_3', 'rhyme_lines', 'rhyme_pattern', 'mandarin_words', 'mandarin_grammar', 'semantic_odd', 'highlights', 'line_end_tone', 'reason', 'score'];
  assert.deepEqual(Object.keys(item.properties), keys, '逐項判斷在前、分數最後');
  assert.deepEqual(item.required.slice().sort(), keys.slice().sort());
  assert.equal(item.additionalProperties, false);
  assert.equal(item.properties.score.type, 'integer');
  assert.match(item.properties.score.description, /minimum: 1, maximum: 5/);
  assert.equal(item.properties.rhyme_lines.type, 'integer');
  assert.equal(item.properties.rhyme_pattern.type, 'string');
  assert.match(item.properties.rhyme_pattern.description, /enum: \["AAAA","AABB","AAA","other"\]/);
  assert.deepEqual(item.properties.skeleton_2_2_3.required, ['bad_lines', 'reason']);
  assert.deepEqual(item.properties.mandarin_words.items.required, ['line', 'word', 'taigi']);
  assert.deepEqual(item.properties.semantic_odd.required, ['odd', 'reason']);
  assert.deepEqual(item.properties.highlights.required, ['qixing', 'metaphor', 'reply']);
  // 評分表與押韻規則和程式共用同一份
  const sys = judge.judgeSystem();
  for (const w of ['骨架錯', '兩個華語詞，或語意怪', '再降一級', '臺華共同詞', '口音韻和鼻化韻算押', '-iau 和 -io 不押', '起興', '比喻', '對答扣題',
    '四句押同一個韻或前二後二', 'rhyme_pattern', 'AABB', '押韻完整（AAAA 或 AABB）']) assert.ok(sys.includes(w), '評審指示缺少 ' + w);
  // 決定 3：評審的指示不放從資料庫得出的說法或頻率
  assert.doesNotMatch(sys, /資料庫|九成|9 成|幾乎|大多|少見|傳統上多|常先/);
});

// 使用者的決定改了行為：上限看韻式（AAAA、AABB 押韻完整；AAA 最多 3；其他 1），不再只看押韻句數
test('評審：逐項判斷照評分表算上限（骨架錯 1、各項上限、兩項問題再降一級、亮點才有 5；前二後二算押韻完整）', () => {
  const j = (patch) => Object.assign({
    skeleton_2_2_3: { bad_lines: [], reason: '' }, rhyme_lines: 4, rhyme_pattern: 'AAAA', mandarin_words: [], mandarin_grammar: false,
    semantic_odd: { odd: false, reason: '' }, highlights: { qixing: false, metaphor: false, reply: false },
  }, patch);
  const w = (n) => Array.from({ length: n }, (_, i) => ({ line: 1, word: `華${i}`, taigi: '' }));
  assert.equal(judge.rubricCap(j({})), 4);
  assert.equal(judge.rubricCap(j({ highlights: { qixing: true, metaphor: false, reply: false } })), 5);
  assert.equal(judge.rubricCap(j({ skeleton_2_2_3: { bad_lines: [2], reason: 'x' } })), 1);
  assert.equal(judge.rubricCap(j({ rhyme_pattern: 'other', rhyme_lines: 2 })), 1);
  assert.equal(judge.rubricCap(j({ rhyme_pattern: 'AABB', rhyme_lines: 2 })), 4, '前二後二和四句同韻一樣');
  assert.equal(judge.rubricCap(j({ rhyme_pattern: 'AABB', rhyme_lines: 2, highlights: { qixing: false, metaphor: true, reply: false } })), 5);
  assert.equal(judge.rubricCap(j({ rhyme_pattern: 'AABB', rhyme_lines: 2, mandarin_words: w(1) })), 3);
  assert.equal(judge.rubricCap(j({ rhyme_pattern: 'AAA', rhyme_lines: 3 })), 3);
  // 改版前的評審紀錄沒有 rhyme_pattern：照押韻句數推
  assert.deepEqual([4, 3, 2].map((n) => judge.rubricCap(j({ rhyme_pattern: undefined, rhyme_lines: n }))), [4, 3, 1]);
  assert.deepEqual([4, 3, 2, 1].map((n) => judge.rhymePatternOf({ rhyme_lines: n })), ['AAAA', 'AAA', 'other', 'other']);
  assert.equal(judge.rubricCap(j({ mandarin_words: w(3) })), 1);
  assert.equal(judge.rubricCap(j({ mandarin_grammar: true })), 1);
  assert.equal(judge.rubricCap(j({ mandarin_words: w(2) })), 2);
  assert.equal(judge.rubricCap(j({ semantic_odd: { odd: true, reason: 'x' } })), 2);
  assert.equal(judge.rubricCap(j({ mandarin_words: w(1) })), 3);
  assert.equal(judge.rubricCap(j({ rhyme_pattern: 'AAA', rhyme_lines: 3, highlights: { qixing: true, metaphor: true, reply: true } })), 3);
  assert.equal(judge.rubricCap(j({ mandarin_words: w(1), rhyme_pattern: 'AAA', rhyme_lines: 3 })), 2, '兩項問題再降一級');
  assert.equal(judge.rubricCap(j({ semantic_odd: { odd: true, reason: 'x' }, mandarin_words: w(1) })), 1);
});

test('評審：看不到方法與傳統歌的身分，順序依觀眾打亂且可重現', () => {
  const controls = judge.controlSongs(data, 20, 'tea-song');
  assert.equal(controls.length, 20);
  assert.equal(new Set(controls.map((c) => c.id)).size, 20);
  assert.ok(new Set(controls.map((c) => c.region)).size === 2, '坪林、三峽都要有');
  for (const c of controls) {
    assert.equal(c.lines.length, 4);
    assert.ok(c.lines.every((l) => Array.from(l.han).length === 7));
  }
  const entries = METHODS.map((m, i) => ({ kind: 'gen', key: `gen:${m.id}:p01`, method: m.id, lines: SONGS[i].lines.map(([han, tailo]) => ({ han, tailo })) }))
    .concat([{ kind: 'control', control_id: controls[0].id, lines: controls[0].lines }]);
  const items = judge.buildBatch(P1, entries, 'tea-song');
  assert.deepEqual(items.map((i) => i.label), ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(judge.buildBatch(P1, entries, 'tea-song'), items, '同樣的種子同樣的順序');
  const orders = new Set(profiles.map((p) => judge.buildBatch(p, entries, 'tea-song').map((i) => i.kind + (i.method || '')).join()));
  assert.ok(orders.size > 5, '不同觀眾的順序要不一樣');
  const msg = judge.judgeMessage(P1, items);
  for (const m of METHODS) assert.ok(!msg.includes(m.id), '不該看到方法 ' + m.id);
  // 傳統歌的歌名可能就是第一句，歌詞本身當然看得到；看不到的是 id、翻譯、和「這是傳統歌」的字眼
  for (const w of [controls[0].id, controls[0].translation, 'refer', 'blankfill', '傳統歌', '對照', '資料庫']) assert.ok(!msg.includes(w), '不該看到 ' + w);
  assert.ok(!msg.includes('〈'), '不該有歌名');
  assert.ok(msg.includes(P1.answers.identity));
});

/** 評審回應的一首（新的 schema） */
function judgeRow(label, score, patch) {
  return Object.assign({
    label,
    skeleton_2_2_3: { bad_lines: [], reason: '' },
    rhyme_lines: 4,
    rhyme_pattern: 'AAAA',
    mandarin_words: [],
    mandarin_grammar: false,
    semantic_odd: { odd: false, reason: '' },
    highlights: { qixing: score === 5, metaphor: false, reply: false },
    reason: `給 ${score} 分。`,
    score,
  }, patch || {});
}

test('評審：回應少標號、分數超出 1–5、押韻句數超出 0–4、韻式不認得就不收；不合格會整批重評一次', async () => {
  const labels = ['A', 'B'];
  const row = judgeRow;
  assert.throws(() => judge.parseJudgment({ songs: [row('A', 3)] }, labels), /漏評/);
  assert.throws(() => judge.parseJudgment({ songs: [row('A', 3), row('B', 6)] }, labels), /不合法/);
  assert.throws(() => judge.parseJudgment({ songs: [row('A', 3), row('B', 0)] }, labels), /不合法/);
  assert.throws(() => judge.parseJudgment({ songs: [row('A', 3), row('B', 4, { rhyme_lines: 5 })] }, labels), /押韻句數不合法/);
  assert.throws(() => judge.parseJudgment({ songs: [row('A', 3), row('B', 4, { rhyme_pattern: 'ABAB' })] }, labels), /韻式不合法/);
  assert.throws(() => judge.parseJudgment({ songs: [row('A', 3), row('B', 4, { rhyme_pattern: undefined })] }, labels), /韻式不合法/);
  assert.throws(() => judge.parseJudgment({ songs: [row('A', 3), row('C', 3)] }, labels), /不認得/);
  assert.throws(() => judge.parseJudgment({ songs: [row('A', 3), row('A', 3)] }, labels), /重複/);
  const ok = judge.parseJudgment({ songs: [row('A', 3), row('B', 2, {
    skeleton_2_2_3: { bad_lines: [4, 2, 2, 9], reason: ' 第 2 句切不開 ' },
    mandarin_words: [{ line: 3, word: '我們', taigi: '阮' }, { line: 1, word: '' }],
    semantic_odd: { odd: true, reason: '第 3 句接不上' },
  })] }, labels);
  assert.equal(ok.B.score, 2);
  assert.deepEqual(ok.B.skeleton_2_2_3, { bad_lines: [2, 4], reason: '第 2 句切不開' }, '句號去重、排序，超出 1–4 的丟掉');
  assert.deepEqual(ok.B.mandarin_words, [{ line: 3, word: '我們', taigi: '阮' }], '空的詞丟掉');
  assert.equal(ok.B.semantic_odd.odd, true);
  assert.deepEqual(Object.keys(ok.A).sort(), ['highlights', 'line_end_tone', 'mandarin_grammar', 'mandarin_words', 'reason', 'rhyme_lines', 'rhyme_pattern', 'score', 'semantic_odd', 'skeleton_2_2_3']);
  // 句尾聲調：句號去重排序；沒有這一項（改版前的紀錄）就是空的
  // 使用者的決定改了行為：評審判出句尾聲調不合要扣分（算一項問題，最多 3 分）
  const toned = judge.parseJudgment({ songs: [row('A', 4, { line_end_tone: { bad_lines: [3, 3, 9], reason: ' 第 3 句是第 1 聲 ' } }), row('B', 4, { line_end_tone: undefined })] }, labels);
  assert.deepEqual(toned.A.line_end_tone, { bad_lines: [3], reason: '第 3 句是第 1 聲' });
  assert.deepEqual(toned.B.line_end_tone, { bad_lines: [], reason: '' });
  assert.equal(judge.rubricCap(toned.B), 4, '沒有聲調問題、押韻完整是 4 分');
  assert.equal(judge.rubricCap(toned.A), 3, '句尾聲調不合最多 3 分');
  const toneAndWord = Object.assign({}, toned.A, { mandarin_words: [{ line: 2, word: '我們', taigi: '阮' }] });
  assert.equal(judge.rubricCap(toneAndWord), 2, '聲調不合又有一個華語詞：兩項問題再降一級');
  assert.match(judge.judgeSystem(), /line_end_tone：句尾聲調[\s\S]*這首最多 3 分/);
  assert.equal(judge.parseJudgment({ songs: [row('A', 4, { rhyme_pattern: 'AABB', rhyme_lines: 2 }), row('B', 3)] }, labels).A.rhyme_pattern, 'AABB');

  const items = [{ label: 'A', kind: 'gen', key: 'k1', method: 'm', lines: [] }, { label: 'B', kind: 'control', control_id: 'c1', lines: [] }];
  const model = scripted([apiResponse({ songs: [row('A', 3)] }), apiResponse({ songs: [row('A', 3), row('B', 4)] })]);
  const rec = await judge.judgeBatch({ profile: P1, items, model });
  assert.equal(model.calls.length, 2);
  assert.equal(rec.scores.B.score, 4);
  assert.deepEqual(rec.covers, ['k1']);
  assert.equal(rec.items[1].control_id, 'c1');
  // 改版前的紀錄（五項各 1–5 分）不算評完：報告不採用，--resume 會重評
  assert.equal(judge.currentJudgment(rec), true);
  assert.equal(judge.currentJudgment({ scores: { A: { taigi: { score: 3, reason: '' }, mandarin_slip: false } } }), false);
  assert.equal(judge.currentJudgment({ scores: null }), false);
});

test('評審：假評審照新的 schema 回答，分數和它自己的逐項判斷一致', async () => {
  const fake = createFakeModels('tea-song');
  const labels = ['A', 'B', 'C', 'D', 'E'];
  const res = await fake.judge({ system: judge.judgeSystem(), messages: [{ role: 'user', content: 'x' }], meta: { labels } });
  const out = JSON.parse(res.content[1].text);
  const parsed = judge.parseJudgment(out, labels);
  for (const l of labels) assert.equal(parsed[l].score, judge.rubricCap(parsed[l]), l);
  for (const l of labels) assert.ok(judge.RHYME_PATTERNS.includes(parsed[l].rhyme_pattern), l);
});

/* ------------------------------------------------------------------ */
/* 429                                                                  */
/* ------------------------------------------------------------------ */

test('429：依 retry-after 等待後重試；其他錯誤直接丟出', async () => {
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); };
  let n = 0;
  const limited = () => new Anthropic.RateLimitError(429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow' } }, 'slow', new Headers({ 'retry-after': '2' }));
  const res = await withRetry(async () => { n++; if (n < 3) throw limited(); return 'ok'; }, { sleep });
  assert.equal(res, 'ok');
  assert.deepEqual(waits, [2000, 2000]);
  assert.equal(retryAfterMs({ headers: new Headers({ 'retry-after-ms': '1500' }) }), 1500);

  waits.length = 0;
  const bad = new Anthropic.BadRequestError(400, { type: 'error', error: { type: 'invalid_request_error', message: 'no' } }, 'no', new Headers());
  await assert.rejects(withRetry(async () => { throw bad; }, { sleep }), (e) => e === bad);
  assert.deepEqual(waits, []);

  let m = 0;
  const overloaded = new Anthropic.APIError(529, { type: 'error', error: { type: 'overloaded_error', message: 'busy' } }, 'busy', new Headers());
  assert.equal(await withRetry(async () => { m++; if (m < 2) throw overloaded; return 'ok'; }, { sleep }), 'ok');
  assert.equal(waits.length, 1);
});

/* ------------------------------------------------------------------ */
/* 預估與報告                                                           */
/* ------------------------------------------------------------------ */

test('預估：首數、呼叫次數，費用低估 ≤ 高估', () => {
  const est = estimate({ systemChars: 13000, genUserChars: [6000, 6000], judgeSystemChars: 1500, judgeBatches: [{ messageChars: 2000, songs: 5 }], concurrency: 3 });
  assert.equal(est.songs, 2);
  assert.deepEqual(est.genCalls, { min: 2, max: 6 });
  assert.deepEqual(est.judgeCalls, { min: 1, max: 2 });
  assert.equal(est.judgedSongs, 5);
  assert.ok(est.cost.low.total > 0 && est.cost.low.total <= est.cost.high.total);
});

// RULES-SPEC.md 改了行為：對照組改看評分標準的分數（平均、堪用比例），不再看 taigi／genre
test('報告：傳統歌平均或堪用比例不夠高就註明評審可信度存疑', () => {
  const low = report.controlVerdict(metrics.scoreStats([3, 4, 2, 3]));
  assert.equal(low.ok, false);
  assert.match(low.text, /評審可信度存疑/);
  assert.match(report.controlVerdict(metrics.scoreStats([5, 5, 1, 1, 1])).text, /存疑/, '平均夠、堪用不到六成也存疑');
  const ok = report.controlVerdict(metrics.scoreStats([4, 5, 4, 3]));
  assert.equal(ok.ok, true);
  assert.doesNotMatch(ok.text, /存疑/);
  assert.match(report.controlVerdict(metrics.scoreStats([])).text, /存疑/);
});

test('報告：分數欄位、分布長條照使用者文件的格式', () => {
  const st = metrics.scoreStats([1, 4, 4, 5, 2, 9, null]);
  assert.deepEqual([st.n, st.usable, st.five, st.one], [5, 3, 1, 1]);
  assert.equal(st.mean, 3.2);
  assert.deepEqual(st.dist, { 1: 1, 2: 1, 3: 0, 4: 2, 5: 1 });
  // 使用者文件：傳統歌 1 分 7/32＝22% 是「████████▊」；精靈版 1 分 49/120＝41% 是「████████████████▎」
  assert.equal(report.bar(7 / 32), '████████▊');
  assert.equal(report.bar(49 / 120), '████████████████▎');
  assert.equal(report.bar(0), '');
  assert.equal(report.bar(1), '█'.repeat(40));
  const block = report.distribution([{ name: '傳統歌', st: metrics.scoreStats([4, 4, 5, 1]) }, { name: 'm', st: metrics.scoreStats([1, 2]) }]);
  assert.equal(block[0], '```');
  assert.equal(block[block.length - 1], '```');
  assert.match(block[1], /傳統歌\s+m$/);
  assert.match(block[2], /^1 分 {2}█{10}\s+25%\s+█{20}\s+50%$/);
  assert.match(block[4], /^3 分 {2}\s+0%\s+0%$/);
  assert.match(block[5], /^4 分 {2}█{20}\s+50%\s+0%$/);
});

test('報告：評審和程式上限不一致的才列出來（評審較寬，或較嚴兩級以上）', () => {
  const rule = (max, extra) => Object.assign({ rule_max: max, rule_reasons: max < 4 ? ['字數或句數不對（第 2 句）：一律 1 分'] : [], rhyme_count: 4, mandarin_words: 0 }, extra);
  const e = (score, ruleMax, patch, extra) => ({ who: 'm', profile: 'p01', lines: [{ han: '早起上山來挽茶' }], judge: judgeRow('A', score, patch), rule: rule(ruleMax, extra) });
  const list = report.disagreements([
    e(4, 1), e(5, 4), e(4, 4), e(3, 4), e(2, 4, { semantic_odd: { odd: true, reason: '第 3 句接不上。' } }),
    e(1, 4, { rhyme_lines: 2 }), e(3, 3), e(3, 2, { mandarin_words: [{ line: 1, word: '我們', taigi: '阮' }] }, { mandarin_words: 2 }),
    { who: 'm', judge: null, rule: rule(1) },
  ]);
  assert.deepEqual(list.map((d) => [d.kind, d.judge.score, d.rule.rule_max]), [['high', 4, 1], ['low', 1, 4], ['low', 2, 4], ['high', 3, 2]]);
  assert.equal(report.ceiling(4), 5);
  assert.equal(report.ceiling(2), 2);
});

/* ------------------------------------------------------------------ */
/* 整個流程（假模型）                                                   */
/* ------------------------------------------------------------------ */

test('run.js：--fake --yes 跑完產生 report.md；--resume 不會重跑已完成的', async () => {
  const out = tmpdir();
  const logs = [];
  const c = counting(createFakeModels('tea-song'));
  const code = await main(['--methods', 'all', '--n', '2', '--fake', '--yes', '--out', out], { log: (s) => logs.push(s), env: {}, models: c.models });
  assert.equal(code, 0, logs.join('\n'));
  const dirs = fs.readdirSync(out);
  assert.equal(dirs.length, 1);
  const dir = path.join(out, dirs[0]);
  const lines = fs.readFileSync(path.join(dir, 'results.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.filter((r) => r.type === 'gen').length, 8);
  assert.equal(lines.filter((r) => r.type === 'judge').length, 2);
  assert.equal(c.n.judge, 2);
  assert.ok(c.n.generate >= 8);
  const md = fs.readFileSync(path.join(dir, 'report.md'), 'utf8');
  for (const m of METHODS) assert.ok(md.includes('`' + m.id + '`'));
  for (const h of ['## 硬規則分數', '## 精靈評審', '## 傳統歌對照組', '## 每個方法最好與最差的歌', '最好 1', '可信度有限', '假模型',
    '## 評分標準', '| 數量 | 平均分 | 堪用（≥4 分） | 5 分 | 1 分 |', '**傳統歌（對照組）**', '### 分數分布', '## 程式預估',
    '## 評審與程式不一致', '## 句尾聲調', '只提醒，不送回、不扣分。', '| 押韻判斷相同 |', '| 押韻完整 |', '## 問題（依等級）']) assert.ok(md.includes(h), '報告缺少 ' + h);
  // 決定 3：報告不放從資料庫算出的聲調比例；句尾聲調不是 style（送回修正）那一級
  for (const w of ['資料庫全部四句段落', 'style', '九成', '大多', '四句全押', '修正用完、帶問題接受']) assert.ok(!md.includes(w), '報告不該有 ' + w);
  const toneSection = md.slice(md.indexOf('## 句尾聲調'), md.indexOf('## 硬規則分數'));
  assert.ok(!toneSection.includes('傳統歌'), '句尾聲調表不放傳統歌的比例');
  assert.equal((md.match(/^```$/gm) || []).length, METHODS.length * 2, '每個方法一個分布長條區塊（和傳統歌並排）');
  assert.doesNotMatch(md, /\bAI\b/);
  const gens = lines.filter((r) => r.type === 'gen');
  for (const g of gens) {
    const last = g.attempts[g.attempts.length - 1];
    assert.ok(Number.isInteger(last.score.max) && Array.isArray(last.issues), g.key + ' 的每次嘗試要記預估分數與 issues');
  }
  for (const j of lines.filter((r) => r.type === 'judge')) {
    for (const s of Object.values(j.scores)) assert.ok(Number.isInteger(s.score) && Array.isArray(s.mandarin_words) && s.highlights);
  }
  const run = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
  assert.equal(run.controls.length, 2);
  assert.doesNotMatch(JSON.stringify(run) + fs.readFileSync(path.join(dir, 'results.jsonl'), 'utf8'), /sk-ant-/);

  const again = counting(createFakeModels('tea-song'));
  const code2 = await main(['--resume', dir, '--yes', '--out', out], { log: () => {}, env: {}, models: again.models });
  assert.equal(code2, 0);
  assert.deepEqual(again.n, { generate: 0, judge: 0 });
  assert.equal(fs.readdirSync(out).length, 1);
});

test('run.js：沒有 --yes 只印預估、不建資料夾；沒有金鑰就說明怎麼設定', () => {
  const out = tmpdir();
  const r = spawnSync(process.execPath, [RUN, '--methods', 'all', '--n', '2', '--fake', '--out', out], { encoding: 'utf8', env: noKeyEnv() });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /預估/);
  assert.match(r.stdout, /4 種方法 × 2 位觀眾 = 8 首/);
  assert.match(r.stdout, /US\$/);
  assert.match(r.stdout, /--yes/);
  assert.deepEqual(fs.readdirSync(out), []);

  const r2 = spawnSync(process.execPath, [RUN, '--methods', 'refer-single-full', '--n', '1', '--yes', '--out', out], { encoding: 'utf8', env: noKeyEnv() });
  assert.equal(r2.status, 2);
  assert.match(r2.stdout, /ANTHROPIC_API_KEY/);
  assert.match(r2.stdout, /set-key\.js/);
  assert.deepEqual(fs.readdirSync(out), []);

  const r3 = spawnSync(process.execPath, [RUN, '--n', '99'], { encoding: 'utf8', env: noKeyEnv() });
  assert.equal(r3.status, 2);
});

test('部署：tools/judge（含 out/）在 .vercelignore；提示文字不說 AI', () => {
  const ignore = fs.readFileSync(path.join(ROOT, '.vercelignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
  assert.ok(ignore.includes('tools/judge'));
  const texts = [judge.judgeSystem(), ...METHODS.map((m) => m.buildMessages(profiles[1], candidatesOf(profiles[1]), data).messages[0].content)];
  for (const t of texts) assert.doesNotMatch(t, /\bAI\b/);
  assert.ok(shuffled([1, 2, 3], 'x').length === 3);
});

/* ------------------------------------------------------------------ */
/* tools/ 的其他離線工具                                                */
/* ------------------------------------------------------------------ */

// 決定 1、3 改了行為：品質檢視不再有「句尾聲調合傳統」這一欄（聲調只提醒，也不拿資料庫算比例）；格式錯另外算
test('quality.js：品質檢視表沒有句尾聲調的比例；前二後二的傳統歌 4 分；舊紀錄的 bonus 不會印出來', () => {
  const q = require(path.join(ROOT, 'tools', 'quality.js'));
  const trad = q.traditional();
  const old = {
    who: '測試', answers: { identity: '茶農' }, ms: 1000, cost: 0.1,
    result: {
      song: { title: '茶山的歌', lines: GOOD.map(([han, tailo, split]) => ({ han, tailo, split })), translation: '翻譯。', rhyme: 'e' },
      reference: { title: '參考', place: '坪林', note: '筆記' },
      checks: { attempts: 1, score: { max: 4, reasons: ['以上都沒問題，四句都押：4 分（堪用）'], bonus: ['聲調合傳統'] }, issues: [{ level: 'note', message: '提醒一' }] },
    },
  };
  const { md, sums } = q.buildMarkdown({ pers: [old], cent: [], trad, effort: 'low', now: new Date(0), reused: true });
  assert.doesNotMatch(md, /聲調合傳統|bonus|style/);
  assert.match(md, /\| 數量 \| 程式預估平均 \| 堪用（4 分）\| 3 分 \| 2 分 \| 1 分 \| 有格式錯（不算分） \|/);
  assert.match(md, /沿用 quality\.json/);
  assert.match(md, /提醒：提醒一/);
  assert.deepEqual([sums[0].n, sums[2].n], [1, trad.length]);
  const aabb = trad.filter((r) => r.report.rhymePattern === 'AABB' && !r.report.issues.some((i) => i.level !== 'note'));
  assert.ok(aabb.length > 0, '資料庫裡要有前二後二、沒有其他問題的段落');
  for (const r of aabb) {
    assert.equal(r.score.max, 4, r.id);
    assert.ok(r.score.reasons.some((x) => x.includes('前二後二')), r.id);
  }
});

test('remove-word.js：--dry-run 只看筆數不刪（記憶體的 store，不連 Upstash）；印出目前的歌與輪流的舊歌用到幾首；--drop-song 一起拿掉', async () => {
  const { run } = require(path.join(ROOT, 'tools', 'remove-word.js'));
  const { createMemoryStore } = require(path.join(ROOT, 'lib', 'spirit', 'store.js'));
  const central = require(path.join(ROOT, 'lib', 'spirit', 'central.js'));
  const { KEY } = central;
  const store = createMemoryStore();
  for (const han of ['雲', '雲', '茶']) assert.ok(await central.addWord(store, { han, tailo: 'x', mandarin: 'x' }, 1));
  const song = (title, han, wordsUsed) => ({ song: { title, lines: [{ han, tailo: 'x' }], translation: '' }, wordsUsed, reference: null, at: 1 });
  await store.set(KEY.central, JSON.stringify(song('a', '雲霧圍山若白紗', ['雲'])));
  const keep = JSON.parse(JSON.stringify(central.stageSong(song('c', '透早出門風真涼', ['茶']))));
  await store.set(KEY.recent, JSON.stringify([central.stageSong(song('b', '雲霧圍山若白紗', ['雲'])), keep]));
  const go = async (argv, opts) => {
    const out = { log: [], error: [] };
    const code = await run(argv, Object.assign({ env: {}, log: (s) => out.log.push(s), error: (s) => out.error.push(s) }, opts));
    return Object.assign(out, { code });
  };

  const dry = await go(['雲', '--env', 'production', '--dry-run'], { store });
  assert.equal(dry.code, 0, dry.error.join());
  assert.match(dry.log[0], /詞庫裡有 2 筆「雲」/);
  assert.match(dry.log[0], /目前的中央歌用到這個詞、投影端輪流的舊歌有 1 首用到這個詞（加 --drop-song 會一起刪掉）/);
  assert.match(dry.log[0], /沒有刪任何東西/);
  assert.equal(store.peek(KEY.words).length, 3, 'dry-run 不刪');
  assert.ok(store.peek(KEY.central));
  assert.equal(JSON.parse(store.peek(KEY.recent)).length, 2);

  // 沒給 store、也沒有 Upstash 變數：停下來，不連線
  const noKv = await go(['雲', '--env', 'production', '--dry-run']);
  assert.equal(noKv.code, 2);
  assert.match(noKv.error[0], /KV_REST_API_URL/);
  assert.equal((await go(['雲', '--dry-run'], { store })).code, 2, '一定要給 --env');
  assert.equal((await go(['雲', '--env', 'production', '--nope'], { store })).code, 2);

  const tea = await go(['茶', '--env', 'preview'], { store });
  assert.equal(tea.code, 0);
  assert.match(tea.log[0], /^preview（key 前綴「preview:」）：拿掉 1 筆「茶」/);
  assert.match(tea.log[0], /注意：投影端輪流的舊歌有 1 首用到這個詞，還會輪到（要一起拿掉請加 --drop-song）/);
  assert.equal(JSON.parse(store.peek(KEY.recent)).length, 2, '沒有 --drop-song：舊歌不動');

  const cloud = await go(['雲', '--env', 'production', '--drop-song'], { store });
  assert.equal(cloud.code, 0);
  assert.match(cloud.log[0], /拿掉 2 筆「雲」/);
  assert.match(cloud.log[0], /目前的中央歌用到這個詞，已經刪掉/);
  assert.match(cloud.log[0], /投影端輪流的舊歌有 1 首用到這個詞，也一起拿掉了/);
  assert.equal(store.peek(KEY.central), null);
  assert.deepEqual(JSON.parse(store.peek(KEY.recent)), [keep]);
});
