/*
 * 手機端（spirit.html、js/spirit-questions.js）的測試（node:test）
 * 執行：node --test test/phone.test.js
 *
 * 題目組用 js/spirit-questions.js；頁面裡不碰畫面的那一段（「純函式」兩行註解之間）單獨拿出來跑；
 * 其餘的版面只看 HTML 的結構。不連網、不呼叫模型。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const spirit = require(path.join(ROOT, 'js', 'spirit-questions.js'));
const tailo = require(path.join(ROOT, 'js', 'tailo.js'));
const filter = require(path.join(ROOT, 'lib', 'spirit', 'filter.js'));
const api = require(path.join(ROOT, 'api', 'spirit.js'));

const HTML = fs.readFileSync(path.join(ROOT, 'spirit.html'), 'utf8');
const SCRIPT = (HTML.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '';

/** 頁面裡「純函式」那一段 → 裡面定義的常數與函式 */
function pure() {
  const a = SCRIPT.indexOf('// ---------- 純函式（');
  const b = SCRIPT.indexOf('// ---------- 純函式到這裡');
  assert.ok(a >= 0 && b > a, 'spirit.html 要有「純函式」那一段');
  const block = SCRIPT.slice(a, b);
  return new Function(`'use strict';\n${block}\nreturn { MSG, ERROR_TEXT, errorOf, rhymeMarks, legendOf };`)();
}
const P = pure();

/** HTML 裡 id 是 id 的那個開始標籤 */
function tagOf(id) {
  const m = HTML.match(new RegExp(`<[a-z]+[^>]*\\sid="${id}"[^>]*>`));
  assert.ok(m, `找不到 #${id}`);
  return m[0];
}
/** id 那個元素從開始標籤到對應的結束標籤（同名標籤有巢狀也算得對） */
function elementOf(id) {
  const open = tagOf(id);
  const name = open.match(/^<([a-z]+)/)[1];
  const start = HTML.indexOf(open);
  const re = new RegExp(`<${name}[\\s>]|</${name}>`, 'g');
  re.lastIndex = start + open.length;
  let depth = 1;
  for (let m; (m = re.exec(HTML));) {
    depth += m[0].startsWith('</') ? -1 : 1;
    if (!depth) return HTML.slice(start, m.index + m[0].length);
  }
  throw new Error(`#${id} 沒有結束標籤`);
}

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

test('自己寫的答案：輸入框不設 maxLength、旁邊看得到上限與計數，超過不截短而是提示', () => {
  // maxLength 算 UTF-16 code unit 又算空白：十個擴充區 B 的字它只收五個，十個漢字之後的字不出聲地被吃掉
  assert.ok(!/maxLength\s*=/.test(SCRIPT), '輸入框不能設 maxLength');
  assert.ok(!/maxlength=/i.test(elementOf('q-stage')), '題目區不能有 maxlength 屬性');
  const extB = '𪜶𠢕𤆬𪜶𠢕𤆬𪜶𠢕𤆬𪜶';
  assert.equal(extB.length, 20);
  assert.equal(spirit.answerLength(extB), spirit.ANSWER_MAX, '十個擴充區 B 的字剛好是上限');
  assert.equal(spirit.answerLength('𪜶𪜶 愛 茶 山 雲 霧'), 7);
  assert.match(SCRIPT, /count\.classList\.toggle\('over', n > FREE_MAX\)/);
  assert.match(SCRIPT, /if \(answerLength\(v\) > FREE_MAX\) \{\n\s*hintHere\(`最多 \$\{FREE_MAX\} 個字，請改短一點`\);/);
  assert.match(SCRIPT, /你的答案（最多 \$\{FREE_MAX\} 個字，點上面的詞也可以再改）：/);
  assert.match(SCRIPT, /count\.textContent = `\$\{n\}／\$\{FREE_MAX\}`/);
  assert.match(SCRIPT, /const FREE_MAX = \(XB\.spirit && XB\.spirit\.ANSWER_MAX\) \|\| 10;/);
  assert.ok(!/\.slice\(0, FREE_MAX\)/.test(SCRIPT), '答案不能偷偷截短（伺服器是整個退回）');
});

/* ------------------------------------------------------------------ */
/* 召喚（等待畫面）                                                       */
/* ------------------------------------------------------------------ */

test('等待畫面：經過秒數旁邊只寫「精靈正在寫」，還沒實測以前不估要幾秒', () => {
  assert.ok(tagOf('s-time'));
  assert.match(SCRIPT, /setText\(\$\('#s-time'\), [^\n]*`已經 \$\{sec\} 秒・精靈正在寫`\);/);
  assert.ok(!/通常要|二、三十秒/.test(SCRIPT), '不寫「通常要幾秒」');
});

/* ------------------------------------------------------------------ */
/* 錯誤代碼                                                             */
/* ------------------------------------------------------------------ */

const SET = spirit.questionSet('standard').questions;

test('錯誤代碼：api/spirit.js 的每個代碼手機都有自己的說法，畫面上沒有 AI、模型', () => {
  for (const code of Object.keys(api.MESSAGES)) {
    const e = P.errorOf({ stage: 'error', code, message: 'SERVER-' + code, question: SET[1].id, max: 10 }, SET, 10);
    assert.ok(e.message && !e.message.startsWith('SERVER-'), `${code} 沒有對應的說法`);
    assert.ok(!/\bAI\b|模型/.test(e.message), `${code}：${e.message}`);
  }
  for (const v of Object.values(P.ERROR_TEXT)) assert.ok(!/\bAI\b|模型/.test(v), v);
  assert.equal(P.errorOf({ code: 'rate_limited' }, SET, 10).message, '精靈有點累了，請稍等一分鐘再試');
  assert.equal(P.errorOf({ code: 'failed' }, SET, 10).fix, null);
});

test('錯誤代碼：答案太長、有不雅詞 → 指出第幾題，要回去改那一題（不是再試一次）', () => {
  const long = P.errorOf({ code: 'answer_too_long', question: SET[2].id, max: 10 }, SET, 10);
  assert.equal(long.message, '第 3 題的答案超過 10 個字了，請改短一點');
  assert.deepEqual(long.fix, { index: 2, hint: '最多 10 個字，請改短一點' });
  const blocked = P.errorOf({ code: 'blocked_answer', question: SET[0].id }, SET, 10);
  assert.equal(blocked.message, '第 1 題的答案有不適合的字，請換個說法');
  assert.deepEqual(blocked.fix, { index: 0, hint: '這個答案有不適合的字，請換個說法' });
  // 伺服器給的 max 優先；沒給用手機的上限
  assert.equal(P.errorOf({ code: 'answer_too_long', question: SET[0].id, max: 8 }, SET, 10).fix.hint, '最多 8 個字，請改短一點');
  assert.equal(P.errorOf({ code: 'answer_too_long', question: SET[0].id }, SET, 10).fix.hint, '最多 10 個字，請改短一點');
  // 不在這一組的題目：說清楚是什麼問題，回到最後一題
  const other = P.errorOf({ code: 'answer_too_long', question: 'nope' }, SET, 10);
  assert.equal(other.fix, null);
  assert.match(other.message, /最多 10 個字/);
});

test('錯誤代碼：認不得的代碼用伺服器的訊息；什麼都沒有用「暫時唱不出來」', () => {
  assert.equal(P.errorOf({ stage: 'error', code: 'new_code', message: ' 新的訊息 ' }, SET, 10).message, '新的訊息');
  assert.equal(P.errorOf({ stage: 'error', message: '連不上精靈，請檢查網路再試一次' }, SET, 10).message, '連不上精靈，請檢查網路再試一次');
  assert.equal(P.errorOf({ stage: 'error' }, SET, 10).message, P.MSG.fail);
  assert.equal(P.errorOf(null, SET, 10).message, P.MSG.fail);
  assert.equal(P.errorOf({ code: 'toString' }, SET, 10).message, P.MSG.fail, '原型上的名字不算代碼');
});

/* ------------------------------------------------------------------ */
/* 韻腳記號                                                             */
/* ------------------------------------------------------------------ */

const keyOf = tailo.rhymeKey;
const LINES_AAAA = [
  { han: '茶山早起霧咧飛', tailo: 'tê suann tsá khí bū leh pue' },
  { han: '想你親像茶開花', tailo: 'siūnn lí tshin tshiūnn tê khui hue' },
  { han: '四季攏咧等你回', tailo: 'sì kuì lóng leh tán lí huê' },
  { han: '等你轉來啉一杯', tailo: 'tán lí tńg lâi lim tsi̍t pue' },
];
const LINES_AABB = [LINES_AAAA[0], LINES_AAAA[1],
  { han: '一年四季攏咧等', tailo: 'tsi̍t nî sì kuì lóng leh tán' },
  { han: '等你轉來心就安', tailo: 'tán lí tńg lâi sim tō an' },
];

test('韻腳記號：照伺服器的韻式標，AAAA 四句同一種記號，AABB 前兩句一種、後兩句另一種', () => {
  assert.deepEqual(P.rhymeMarks({ lines: LINES_AAAA, rhymePattern: 'AAAA', rhymingLines: [1, 2, 3, 4] }, keyOf), { pattern: 'AAAA', marks: ['a', 'a', 'a', 'a'] });
  assert.deepEqual(P.rhymeMarks({ lines: LINES_AABB, rhymePattern: 'AABB', rhymingLines: [1, 2, 3, 4] }, keyOf), { pattern: 'AABB', marks: ['a', 'a', 'b', 'b'] });
  // 伺服器說了算：台羅看起來不同韻（例如鼻化韻、-h 併進來）也照伺服器標
  const merged = [LINES_AAAA[0], LINES_AAAA[1], { han: '心肝想欲共你借', tailo: 'sim kuann siūnn beh kā lí tsioh' }, LINES_AAAA[3]];
  assert.deepEqual(P.rhymeMarks({ lines: merged, rhymePattern: 'AAAA', rhymingLines: [1, 2, 3, 4] }, keyOf).marks, ['a', 'a', 'a', 'a']);
  // 不是完整韻式（例如實驗室或之後的規則）：只標 rhymingLines
  assert.deepEqual(P.rhymeMarks({ lines: LINES_AAAA, rhymePattern: 'AAA', rhymingLines: [1, 2, 4] }, keyOf).marks, ['a', 'a', '', 'a']);
  assert.deepEqual(P.rhymeMarks({ lines: LINES_AAAA, rhymePattern: 'none', rhymingLines: [] }, keyOf).marks, ['', '', '', '']);
  assert.deepEqual(P.rhymeMarks({ lines: LINES_AAAA, rhymePattern: 'AAAA', rhymingLines: [0, 5, '2', 'x'] }, keyOf).marks, ['', 'a', '', ''], '超出範圍的句子不標');
});

test('韻腳記號：舊的結果沒有韻式，就用台羅自己算', () => {
  assert.deepEqual(P.rhymeMarks({ lines: LINES_AAAA }, keyOf), { pattern: 'AAAA', marks: ['a', 'a', 'a', 'a'] });
  assert.deepEqual(P.rhymeMarks({ lines: LINES_AABB, rhyme: 'ue' }, keyOf), { pattern: 'AABB', marks: ['a', 'a', 'b', 'b'] });
  const three = [LINES_AAAA[0], LINES_AAAA[1], LINES_AABB[2], LINES_AAAA[3]];
  assert.deepEqual(P.rhymeMarks({ lines: three }, keyOf).marks, ['a', 'a', '', 'a']);
  assert.deepEqual(P.rhymeMarks({ lines: [{ han: '一', tailo: '' }, { han: '二' }] }, keyOf).marks, ['', '']);
});

test('韻腳記號：下面那一行說明跟著韻式', () => {
  assert.deepEqual(P.legendOf('AAAA', ['a', 'a', 'a', 'a']), { marks: ['a'], text: '紅點是押韻的字：四句押同一個韻' });
  assert.deepEqual(P.legendOf('AABB', ['a', 'a', 'b', 'b']), { marks: ['a', 'b'], text: '紅點、綠圈是兩組韻：前兩句押一個韻，後兩句押另一個韻' });
  assert.deepEqual(P.legendOf('AAA', ['a', 'a', '', 'a']), { marks: ['a'], text: '紅點是押韻的字' });
  assert.equal(P.legendOf('', ['', '', '', '']), null);
});

/* ------------------------------------------------------------------ */
/* 結果畫面的結構                                                        */
/* ------------------------------------------------------------------ */

test('結果：你的歌、參考的老歌是同一區的兩個分頁（tablist／tab／tabpanel），一開始只顯示你的歌', () => {
  const card = elementOf('r-card');
  assert.match(tagOf('r-tabs'), /role="tablist"/);
  const tabs = [...card.matchAll(/<button[^>]*role="tab"[^>]*>([^<]*)<\/button>/g)];
  assert.deepEqual(tabs.map((m) => m[1]), ['你的歌', '參考的老歌']);
  const selected = tabs.filter((m) => /aria-selected="true"/.test(m[0]));
  assert.equal(selected.length, 1);
  assert.match(selected[0][0], /id="tab-song"/);
  for (const [tag] of tabs) {
    const panelId = tag.match(/aria-controls="([^"]+)"/)[1];
    const tabId = tag.match(/id="([^"]+)"/)[1];
    const panel = tagOf(panelId);
    assert.match(panel, /role="tabpanel"/);
    assert.match(panel, new RegExp(`aria-labelledby="${tabId}"`));
    assert.ok(card.includes(panel), `#${panelId} 要和分頁在同一區`);
    const on = /aria-selected="true"/.test(tag);
    assert.equal(/\shidden[\s>]/.test(panel), !on, `#${panelId} 一開始${on ? '要顯示' : '要藏起來'}`);
    if (!on) assert.match(tag, /tabindex="-1"/);
  }
  const song = elementOf('panel-song');
  for (const id of ['r-title', 'r-lines', 'r-legend', 'r-trans']) assert.ok(song.includes(`id="${id}"`), `你的歌要有 #${id}`);
  const ref = elementOf('panel-ref');
  for (const id of ['r-ref-title', 'r-ref-meta', 'r-ref-lines', 'r-ref-trans', 'r-ref-note']) assert.ok(ref.includes(`id="${id}"`), `參考的老歌要有 #${id}`);
  for (const id of ['r-why', 'r-wcards', 'send', 'r-postcard']) assert.ok(!card.includes(`id="${id}"`), `#${id} 要在分頁區的下面，不在分頁裡`);
});

test('結果：分頁區下面依序是精靈的話、三張詞卡和送到茶山；鍵盤可以換分頁', () => {
  const order = ['r-card', 'r-talk', 'r-wcards', 'send'].map((id) => HTML.indexOf(tagOf(id)));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.match(elementOf('r-talk'), /精靈的話/);
  assert.match(elementOf('send'), />送到茶山</);
  assert.match(SCRIPT, /ArrowRight[\s\S]*ArrowLeft[\s\S]*Home[\s\S]*End/);
  assert.match(SCRIPT, /\$\('#r-tabs'\)\.addEventListener\('keydown', tabKey\)/);
  assert.match(SCRIPT, /tab\.setAttribute\('aria-selected', String\(on\)\)/);
});

test('結果：送出成功後顯示「可以前往填寫茶葉，獲得一張明信片」，一直留著', () => {
  const box = elementOf('r-postcard');
  assert.match(box, /可以前往填寫茶葉，獲得一張明信片/);
  assert.match(tagOf('r-postcard'), /\shidden[\s>]/, '還沒送出時藏起來');
  assert.ok(elementOf('r-send').includes(box), '在送一個詞到茶山那一段裡');
  assert.match(SCRIPT, /\$\('#r-postcard'\)\.hidden = u\.status !== 'sent';/);
  assert.match(tagOf('r-sent'), /aria-describedby="r-postcard-text"/, '焦點移到「已經送到」時一起念出來');
});

test('等待畫面：小知識照新的押韻規則（四句同韻或前二後二），不再說第一、二、四句', () => {
  assert.ok(!/第一、二、四句/.test(HTML));
  assert.match(SCRIPT, /四句押同一個韻，或是前兩句、後兩句各押一個韻/);
});

test('頁面：裡面的程式解析得了；題目從 js/spirit-questions.js 的題目組讀', () => {
  assert.doesNotThrow(() => new Function(SCRIPT));
  assert.match(HTML, /<script src="js\/spirit-questions\.js"><\/script>/);
  assert.match(SCRIPT, /XB\.spirit\.questionSet\(params\.get\('set'\)\)/);
});

/* ---------- 點選項只填進答案框，不換題（2026-12 試玩） ---------- */

function spiritFn(name) {
  const m = SCRIPT.match(new RegExp(`\\n(?:async )?function ${name}\\([^)]*\\) \\{\\n[\\s\\S]*?\\n\\}\\n`));
  assert.ok(m, `頁面要有 function ${name}`);
  return m[0];
}

test('spirit.html：點選項只填進答案框（可以再改字），不換題；按「下一題」才往下；空的可略過題照樣略過', () => {
  assert.ok(!/next\(/.test(spiritFn('choose')), 'choose 裡不能叫 next()');
  function node(tag) {
    const on = {};
    const attrs = {};
    const set = new Set();
    const n = {
      tag, textContent: '', value: '', dataset: {}, children: [],
      classList: { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c), toggle: (c, v) => (v ? set.add(c) : set.delete(c)) },
      setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return k in attrs ? attrs[k] : null; },
      append(...c) { n.children.push(...c); }, addEventListener(t, f) { (on[t] = on[t] || []).push(f); },
      fire(t, e) { (on[t] || []).forEach((f) => f(Object.assign({ preventDefault() {} }, e || {}))); }, focus() { n.focused = true; },
    };
    return n;
  }
  const el = (tag, cls, text) => { const n = node(tag); n.className = cls || ''; if (text != null) n.textContent = text; return n; };
  const all = (n) => [n, ...n.children.flatMap(all)];
  const QUESTIONS = [{ id: 'mood', prompt: '心情？', chips: [{ label: '開心' }, { label: '想念' }] }, { id: 'wish', prompt: '願望？（可略過）', chips: [{ label: '去旅行' }] }];
  const state = { index: 0, answers: {}, hint: '', revisit: false };
  const calls = { next: 0, skip: 0, save: 0 };
  let pane = null;
  const env = { el, state, QUESTIONS, $: (sel) => (sel === '#q-stage .q-pane:not(.leaving)' ? pane : null), FREE_MAX: 10, LAST: 1, MSG: P.MSG,
    answerLength: (t) => Array.from(String(t || '').replace(/\s/g, '')).length, skippable: (q) => q.prompt.includes('可略過'),
    promptText: (q) => q.prompt, requiredDone: () => false, render: () => {}, summon: () => {},
    next: () => { calls.next++; }, saveSession: () => { calls.save++; }, setTimeout: () => 0, clearTimeout: () => {} };
  const api = new Function('env', `'use strict';
    const { el, state, QUESTIONS, $, FREE_MAX, LAST, MSG, answerLength, skippable, promptText, requiredDone, render, summon, next, saveSession, setTimeout, clearTimeout } = env;
    function skip() { delete state.answers[QUESTIONS[state.index].id]; env.skipped = (env.skipped || 0) + 1; next(); }
    ${['choose', 'hintHere', 'submitFree', 'buildPane'].map(spiritFn).join('\n')}
    return { buildPane };`)(env);
  const open = (i) => {
    state.index = i;
    pane = api.buildPane(QUESTIONS[i], i);
    const nodes = all(pane);
    return { chip: (l) => nodes.find((x) => x.tag === 'button' && x.dataset.label === l), input: nodes.find((x) => x.tag === 'input'),
      form: nodes.find((x) => x.tag === 'form'), label: nodes.find((x) => x.tag === 'label') };
  };
  let p = open(0);
  assert.equal(p.label.textContent, '你的答案（最多 10 個字，點上面的詞也可以再改）：');
  p.chip('想念').fire('click');
  assert.equal(calls.next, 0, '點選項不換題');
  assert.equal(p.input.value, '想念');
  assert.equal(p.chip('想念').getAttribute('aria-pressed'), 'true');
  assert.ok(calls.save >= 1, '點了就存起來（重新整理還在）');
  p.input.value = '想念阿嬤';
  p.input.fire('input');
  assert.equal(p.chip('想念').getAttribute('aria-pressed'), 'false');
  p.form.fire('submit');
  assert.equal(calls.next, 1);
  assert.equal(state.answers.mood, '想念阿嬤', '送出去的是改過的字');
  p = open(1);
  p.form.fire('submit');
  assert.equal(env.skipped, 1, '空的可略過題照樣略過');
  assert.equal(calls.next, 2);
});
