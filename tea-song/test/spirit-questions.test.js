/*
 * js/spirit-questions.js 的題目組與答案長度（node:test）
 * 執行：node --test test/spirit-questions.test.js
 *
 * 原本在 test/phone.test.js（測舊的精靈首頁 spirit.html）；2026-12-04 拿掉那一頁時，
 * 只留下測題目組與答案長度的這幾個：題目組現在給精靈實驗室（/lab）挑，答案長度和 /meet、伺服器共用。
 * 不連網、不呼叫模型。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const spirit = require(path.join(ROOT, 'js', 'spirit-questions.js'));
const filter = require(path.join(ROOT, 'lib', 'spirit', 'filter.js'));

const skippable = (q) => q.prompt.includes('（可略過）');

/* ------------------------------------------------------------------ */
/* 題目組                                                               */
/* ------------------------------------------------------------------ */

test('題目組：精簡、標準、完整三組，加上談情版（?v=love）；預設是其中一組；網址給錯的組名就用預設', () => {
  assert.deepEqual(Object.keys(spirit.SETS), ['short', 'standard', 'full', 'love']);
  assert.ok(spirit.SETS[spirit.DEFAULT_SET], 'DEFAULT_SET 要是 SETS 裡的一組');
  const sizes = Object.keys(spirit.SETS).map((k) => spirit.questionSet(k).questions.length);
  assert.ok(sizes[0] >= 4 && sizes[0] <= 6, `精簡大約 5 題，現在 ${sizes[0]}`);
  assert.ok(sizes[1] > sizes[0] && sizes[1] < sizes[2], '標準介於兩者之間');
  assert.equal(sizes[2], spirit.QUESTIONS.filter((q) => !q.id.startsWith('love_')).length, '完整＝原本的全部題目（不含談情版的 love_*）');
  assert.equal(sizes[3], 4, '談情版 4 題');
  assert.equal(spirit.questionSet('love').questions[0].id, 'love_role', '談情版先選採茶阿哥或阿妹');
  for (const bad of [null, undefined, '', 'SHORT', 'toString', '__proto__', 3]) {
    assert.equal(spirit.questionSet(bad).key, spirit.DEFAULT_SET, String(bad));
  }
});

test('題目組：只挑原本的題目（同一個物件、不重複），照原本的順序，可略過的排在最後', () => {
  const order = spirit.QUESTIONS.map((q) => q.id);
  for (const key of Object.keys(spirit.SETS)) {
    const set = spirit.questionSet(key);
    assert.equal(set.key, key);
    assert.ok(set.label, key + ' 要有中文名稱');
    const ids = set.questions.map((q) => q && q.id);
    assert.equal(new Set(ids).size, ids.length, key + ' 有重複的題目');
    set.questions.forEach((q, i) => assert.equal(q, spirit.question(ids[i]), `${key}：${ids[i]} 不是原本的題目`));
    const pos = ids.map((id) => order.indexOf(id));
    assert.deepEqual(pos, [...pos].sort((a, b) => a - b), key + ' 的順序要和 QUESTIONS 一樣');
    const firstSkip = set.questions.findIndex(skippable);
    if (firstSkip >= 0) assert.ok(set.questions.slice(firstSkip).every(skippable), key + '：可略過的題目要排在最後');
  }
});

test('題目組：每一組都有帶類型、情緒、年紀或工作、口吻標籤的題目，必答的題目夠伺服器的下限', () => {
  for (const key of Object.keys(spirit.SETS)) {
    const qs = spirit.questionSet(key).questions;
    const has = (pred) => qs.some((q) => q.chips.some((c) => c.tags && pred(c.tags)));
    assert.ok(has((t) => t.types), key + '：沒有帶類型（types）的題目');
    assert.ok(has((t) => t.moods), key + '：沒有帶情緒（moods）的題目');
    assert.ok(has((t) => t.age || t.job), key + '：沒有帶年紀或工作（age／job）的題目');
    assert.ok(has((t) => t.voice), key + '：沒有帶口吻（voice）的題目');
    const required = qs.filter((q) => !skippable(q)).length;
    assert.ok(required >= filter.MIN_ANSWERS, `${key}：必答 ${required} 題，伺服器至少要 ${filter.MIN_ANSWERS} 題`);
  }
});

test('題目組：每一組都答得出類型、情緒、年紀或工作、口吻（照伺服器的 conditionFrom 算）', () => {
  for (const key of Object.keys(spirit.SETS)) {
    const qs = spirit.questionSet(key).questions;
    // 每題點第一個帶標籤的選項（沒有帶標籤的選項就點第一個）
    const answers = {};
    for (const q of qs) answers[q.id] = (q.chips.find((c) => c.tags) || q.chips[0]).label;
    const clean = filter.cleanAnswers(answers);
    assert.deepEqual(Object.keys(clean).sort(), qs.map((q) => q.id).sort(), key + '：每一題的答案伺服器都認得');
    assert.equal(filter.answerProblem(answers, {}), null, key);
    const c = filter.conditionFrom(clean);
    assert.ok(Object.keys(c.types).length, key + '：條件沒有類型');
    assert.ok(Object.keys(c.moods).length, key + '：條件沒有情緒');
    assert.ok(c.age || c.job, key + '：條件沒有年紀或工作');
    assert.ok(c.voice, key + '：條件沒有口吻');
  }
});

/* ------------------------------------------------------------------ */
/* 觀眾自己寫的答案                                                       */
/* ------------------------------------------------------------------ */

test('自己寫的答案：上限和伺服器一樣是 10 個字，算法也一樣（空白不算、罕用字算一個）', () => {
  assert.equal(spirit.ANSWER_MAX, 10);
  assert.equal(spirit.ANSWER_MAX, filter.VISITOR_ANSWER_CHARS);
  const cases = ['一二三四五六七八九十', '一二三四五六七八九十一', ' 一二三 四五六 七八九十 ', '🍵🍵🍵🍵🍵🍵🍵🍵🍵🍵', '🍵🍵🍵🍵🍵🍵🍵🍵🍵🍵🍵', '𠀋'.repeat(10), '𠀋'.repeat(11), 'tea time 10', '', '   '];
  for (const s of cases) {
    const tooLong = spirit.answerLength(s) > spirit.ANSWER_MAX;
    const p = filter.answerProblem({ self: s }, {});
    assert.equal(tooLong, !!(p && p.code === 'answer_too_long'), JSON.stringify(s));
  }
  assert.equal(spirit.answerLength(null), 0);
  for (const q of spirit.QUESTIONS) {
    for (const c of q.chips) assert.ok(spirit.answerLength(c.label) <= spirit.ANSWER_MAX, `${q.id}／${c.label}`);
  }
});
