/*
 * 生成方法的登記表。每個方法：{ id, describe, check?, buildMessages(profile, candidates, data) }
 *   buildMessages → { system, messages, candidateIds, keywords? }
 *   - system 一律是 lib/spirit/prompt.js 的 systemPrompt(data)，一個字都不改（四個方法共用同一份 prompt cache）
 *   - 不同的只有使用者訊息：參考幾首、怎麼寫（「這次的寫法」那一段）、給完整答案或只給關鍵詞
 *   - candidateIds：這次讓精靈挑的參考歌，check.js 用它檢查 reference_id
 *   - check.allowCopy：這個方法本來就保留原歌句型，照抄檢查不算錯（只記在 waived，看 max_overlap）
 */
'use strict';

const { systemPrompt, userMessage } = require('../../lib/spirit/prompt.js');
const { conditionFrom, cleanAnswers } = require('../../lib/spirit/filter.js');

const MULTI_REFS = 3;
const KEYWORDS_MIN = 3;
const KEYWORDS_MAX = 6;
const KEYWORD_TAGS_MAX = 2;
const KEYWORD_MAX_CHARS = 10;
// 抽關鍵詞時答案的先後：身分、心情、送坪林的字、環境、願望……（越前面越能代表這個人）
const KEYWORD_ORDER = ['identity', 'mood', 'gift', 'environment', 'wish', 'daily', 'time', 'self', 'emotion', 'nostalgia', 'rhythm', 'share'];
const KEYWORD_SKIP = new Set(['都可以', '自己']);

function answersOf(profile) {
  return cleanAnswers(profile && profile.answers);
}

function topKey(counts) {
  const e = Object.entries(counts || {}).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return e.length ? e[0][0] : null;
}

/**
 * 答案 → 3–6 個關鍵詞：先放 filter.js 條件裡最強的標籤（工作、類型、情緒，最多 2 個），
 * 再依 KEYWORD_ORDER 補答案原文（10 字以內、去重）。
 */
function keywordsOf(answers) {
  const c = conditionFrom(answers);
  const out = [];
  const add = (w) => {
    const t = typeof w === 'string' ? w.trim() : '';
    if (t && !out.includes(t)) out.push(t);
  };
  [c.job, topKey(c.types), topKey(c.moods)].filter(Boolean).slice(0, KEYWORD_TAGS_MAX).forEach(add);
  for (const id of KEYWORD_ORDER) {
    if (out.length >= KEYWORDS_MAX) break;
    const a = answers[id];
    if (!a || KEYWORD_SKIP.has(a) || Array.from(a).length > KEYWORD_MAX_CHARS) continue;
    add(a);
  }
  return out.slice(0, KEYWORDS_MAX);
}

const CANDIDATE_HEADING = '# 候選傳統歌';

/**
 * 候選歌那一段直接取 prompt.js 的 userMessage（給空的答案），所以格式永遠和網站一樣；
 * 只把前面的觀眾答案與條件摘要換成關鍵詞。
 */
function candidateSection(cands) {
  const full = userMessage({}, conditionFrom({}), cands);
  const i = full.indexOf(CANDIDATE_HEADING);
  if (i < 0) throw new Error('prompt.js 的 userMessage 找不到「# 候選傳統歌」那一段，methods.js 要跟著改');
  return full.slice(i);
}

function wordsMessage(keywords, cands) {
  return [
    '# 觀眾的關鍵詞',
    '這次只給從觀眾答案整理出來的幾個關鍵詞，沒有完整的答案：',
    keywords.map((k) => `「${k}」`).join('、'),
    '',
    candidateSection(cands),
    '關鍵詞只是靈感，不要原封不動塞進歌裡；要讓觀眾讀得出這首歌是在唱他。why 請提到一兩個關鍵詞。',
  ].join('\n');
}

const MULTI_NOTE = [
  '# 這次的寫法（以這一段為準）',
  `上面 ${MULTI_REFS} 首候選歌都是你的參考，不是只挑一首：把它們的起興手法、意象和語氣融合起來，重新創作一首屬於這位觀眾的新歌。`,
  'reference_id 填你最主要參考的那一首；reference_note 說你從這幾首各學到什麼。仍然不可以照抄任何一首的句子。',
].join('\n');

const BLANKFILL_NOTE = [
  '# 這次的寫法（以這一段為準）',
  '這次用「填空」的方式寫，不是整首重新創作：',
  '1. 從候選挑一首，在 reference_id 填它的 id。',
  '2. 以它歌詞第一段的四句為底，保留原來的句型、起興和大部分的字。',
  '3. 挖掉其中 2–4 個詞，換成從這位觀眾的答案延伸出來的台語詞，讓這首歌變成在唱他。',
  '4. 換完仍然要合格律：每句剛好七個字（原歌有襯字就拿掉）、照 2+2+3 構句並寫出 split、四句押同一個韻、台羅一字一音節。換到句尾的詞要押原來的韻，句尾聲調照系統指示。',
  '5. 這個寫法本來就會和原歌有相同的片段，系統指示裡「不可以照抄」那一條這次不適用；但至少要換掉 2 個詞。',
  'reference_note 寫你換了哪幾個詞、換成什麼。',
].join('\n');

function built(data, content, cands, extra) {
  return Object.assign({
    system: systemPrompt(data),
    messages: [{ role: 'user', content }],
    candidateIds: cands.map((s) => s.id),
  }, extra || {});
}

const METHODS = [
  {
    id: 'refer-single-full',
    describe: '從 15 首候選挑 1 首參考、重新創作；給全部答案（網站目前的作法）',
    buildMessages(profile, cands, data) {
      const answers = answersOf(profile);
      return built(data, userMessage(answers, conditionFrom(answers), cands), cands);
    },
  },
  {
    id: 'refer-multi-full',
    describe: `候選前 ${MULTI_REFS} 首都給精靈參考、重新創作；給全部答案`,
    buildMessages(profile, cands, data) {
      const answers = answersOf(profile);
      const top = cands.slice(0, MULTI_REFS);
      return built(data, userMessage(answers, conditionFrom(answers), top) + '\n\n' + MULTI_NOTE, top);
    },
  },
  {
    id: 'blankfill-single-full',
    describe: '從 15 首候選挑 1 首，保留原歌句型，把 2–4 個詞換成觀眾的詞（仍要合格律、押韻；不套用照抄檢查）；給全部答案',
    check: { allowCopy: true },
    buildMessages(profile, cands, data) {
      const answers = answersOf(profile);
      return built(data, userMessage(answers, conditionFrom(answers), cands) + '\n\n' + BLANKFILL_NOTE, cands);
    },
  },
  {
    id: 'refer-single-words',
    describe: '從 15 首候選挑 1 首參考、重新創作；只給從答案抽出的 3–6 個關鍵詞，不給完整答案',
    buildMessages(profile, cands, data) {
      const keywords = keywordsOf(answersOf(profile));
      return built(data, wordsMessage(keywords, cands), cands, { keywords });
    },
  },
];

/** '--methods' 的值 → 方法陣列；'all' 是全部，否則以逗號分隔 id */
function selectMethods(spec) {
  const s = String(spec == null ? 'all' : spec).trim();
  if (!s || s === 'all') return METHODS.slice();
  const ids = [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))];
  const unknown = ids.filter((id) => !METHODS.some((m) => m.id === id));
  if (unknown.length) throw new Error(`不認得的方法：${unknown.join('、')}。可用的方法：${METHODS.map((m) => m.id).join('、')}、all`);
  return ids.map((id) => METHODS.find((m) => m.id === id));
}

module.exports = { METHODS, selectMethods, keywordsOf, KEYWORDS_MIN, KEYWORDS_MAX, MULTI_REFS };
