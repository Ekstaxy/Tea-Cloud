/*
 * 精靈實驗室「自由實驗」（規格見 LAB-SPEC.md，規則見 LAB-RULES.md）：自由組合素材、融入程度、參考方式與押韻規則，
 * 跑一次「寫 → 檢查 → 修正」的小迴圈。只給本機的實驗室用（api/lab.js 的 action 'free'），正式的 compose.js 不受影響。
 *
 * - 規則用實驗室自己的一套（lab-rules.js）：系統指示（labSystemPrompt）分成「硬規則」與「軟規則」，
 *   附錄二是常用韻腳字典（lab-dict.js）。和正式版的系統指示（prompt.js）分開，改這裡不影響正式版。
 * - 輸出 schema 由這裡自己定（FREE_SCHEMA）：四句用固定欄位 l1–l4，沒有 why、words，改成 used（每個素材詞用成什麼、在第幾句）。
 * - 訊息只往後接（append-only），assistant 的內容原封不動接回去，錯誤送回修正（和 compose.js、tools/judge/generate.js 一樣）。
 * - 檢查只看硬規則（checkFree）：check.js 的逐句檢查（字數、2+2+3、台羅、華語詞、照抄）＋實驗室的韻式（AAAA 或 AABB）。
 *   軟規則（句尾聲調、口鼻最好分開、常用字典）不檢查，只在逐句分析裡列出來參考（聲調選「檢查」時才算硬規則）。
 * - 接受條件和正式版一樣（score.js 的 nextStep）：沒有 fatal、預估至少 3 分、押韻完整就當下交出，還有扣分的問題
 *   （例如一個華語詞）也一樣，不再修。實驗自己的硬規則（韻式、聲調當硬規則、素材全部用上…）不合是 fatal，照樣擋接受；
 *   「不要求押韻」時押韻不影響接不接受。修正用完還接受不了就是失敗（最後一次照樣交出來看）。
 */
'use strict';

const { transformJSONSchema } = require('@anthropic-ai/sdk/lib/transform-json-schema');
const DATA = require('./data.json');
const { QUESTIONS } = require('../../js/spirit-questions.js');
const filter = require('./filter.js');
const check = require('./check.js');
const { repairMessage, conditionSummary, firstStanza, lexiconTable } = require('./prompt.js');
const claude = require('./claude.js');
const score = require('./score.js');
const lab = require('./lab-rules.js');
const labDict = require('./lab-dict.js');

const SOURCES = ['answers', 'words'];
const BLENDS = ['inspire', 'most', 'all'];
const REFERENCES = ['none', 'loose', 'rewrite', 'multi'];
// 韻式（lab-rules.js 的 PATTERNS）：pair＝AAAA 或 AABB（預設）；all4＝只收 AAAA；none＝不要求押韻
const RHYMES = lab.PATTERNS;
const DEFAULTS = { source: 'answers', blend: 'most', reference: 'loose', rhyme: 'pair', effort: 'low', maxRepairs: 2, rules: lab.DEFAULT_RULES };
const MAX_REPAIRS = 3;
const MAX_WORDS = 30;
const MAX_WORD_CHARS = 10;
const MAX_EXTRA_CHARS = 300;
// 先照正式版算候選（filter.js 的 DEFAULT_LIMIT，compose.js 也用它），再取前幾首：loose 1 首、multi 3 首
const POOL = filter.DEFAULT_LIMIT;
const TAKE = { none: 0, loose: 1, rewrite: 1, multi: 3 };
// 剩下的時間不到這麼多就不再修正（和 compose.js 的作法一樣）
const REPAIR_MIN_MS = 15000;
const SONG_CHARS = check.LINE_CHARS * 4;
const TRANSLATION_CHARS = 120;
// 詞與詞之間的分隔：頓號、全形／半形逗號、空白、換行
const WORD_SPLIT = /[、，,\s]+/u;
const CONTROL_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const QUOTE_RE = /[「」『』]/g;
const HAN_RE = /\p{Script=Han}/u;
const ALL_HAN_RE = /^\p{Script=Han}+$/u;

/* ---------------- 輸出 schema ---------------- */

function obj(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}
const STR = { type: 'string' };
const LINE = obj({ han: STR, tailo: STR, split: STR });
const FREE_SCHEMA = obj({
  reference_id: STR,
  reference_note: STR,
  song: obj({
    title: STR,
    lines: obj({ l1: LINE, l2: LINE, l3: LINE, l4: LINE }),
    translation: STR,
  }),
  used: { type: 'array', items: obj({ input: STR, tw: STR, line: { type: 'integer' } }) },
});
const FREE_WIRE_SCHEMA = transformJSONSchema(FREE_SCHEMA);

/**
 * 這次送出去的完整請求參數：claude.js 的 request()（模型、max_tokens、快取、fallback 都一樣），只換掉輸出的 schema。
 * createModel 收到 schema: FREE_WIRE_SCHEMA 時送出去的就是這一份（測試會比對）。
 */
function freeRequest(system, messages, effort) {
  const p = claude.request(system, messages, { effort });
  const format = Object.assign({}, p.output_config.format, { schema: FREE_WIRE_SCHEMA });
  return Object.assign({}, p, { output_config: Object.assign({}, p.output_config, { format }) });
}

/* ---------------- 小工具 ---------------- */

function oneLine(s) {
  return String(s).replace(CONTROL_RE, ' ').replace(QUOTE_RE, '').replace(/\s+/g, ' ').trim();
}
function hanOnly(s) {
  return Array.from(String(s || '')).filter((c) => HAN_RE.test(c)).join('');
}
function pick(list, v, dflt) {
  return list.includes(v) ? v : dflt;
}
function len(s) {
  return Array.from(s).length;
}

/* ---------------- 選項 ---------------- */

/** 一大段文字（或字串陣列）→ { words（去掉重複，保留順序）, errors }。用 、，, 空白或換行分開；最多 30 個詞，每個最多 10 字 */
function parseWords(raw) {
  const parts = Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [typeof raw === 'string' ? raw : ''];
  const words = [];
  const seen = new Set();
  for (const p of parts.flatMap((x) => x.split(WORD_SPLIT))) {
    const w = oneLine(p).replace(/\s+/g, '');
    if (!w || seen.has(w)) continue;
    seen.add(w);
    words.push(w);
  }
  const errors = [];
  const long = words.filter((w) => len(w) > MAX_WORD_CHARS);
  if (long.length) errors.push(`每個詞最多 ${MAX_WORD_CHARS} 個字：${long.map((w) => `「${w}」`).join('')}太長了`);
  if (words.length > MAX_WORDS) errors.push(`最多 ${MAX_WORDS} 個詞，這次是 ${words.length} 個`);
  return { words, errors };
}

/** 額外指示：保留換行，其他控制字元換成空白，去頭尾空白 */
function cleanExtra(v) {
  if (typeof v !== 'string') return '';
  return v.replace(/\r\n?/g, '\n').replace(CONTROL_RE, (c) => (c === '\n' ? '\n' : ' ')).trim();
}

/**
 * 請求 → { options, errors }（errors 不是空的就不要跑）
 * options：{ source, answers, words, blend, reference, referenceId, rhyme（韻式）, rules（lab-rules.js 的 cleanRules）,
 *            copyCheck, extra, effort, maxRepairs }
 *   copyCheck 沒給時：rewrite 預設關（保留句型本來就會和原歌重疊），其他預設開
 *   rhyme 不認得的值（例如舊版的 124）用預設 pair
 */
function cleanOptions(body, data) {
  const b = body && typeof body === 'object' ? body : {};
  const d = data || DATA;
  const errors = [];
  const source = pick(SOURCES, b.source, DEFAULTS.source);
  let answers = {};
  let words = [];
  if (source === 'answers') {
    answers = filter.cleanAnswers(b.answers);
    if (!Object.keys(answers).length) errors.push('至少要回答 1 題');
  } else {
    const p = parseWords(b.words);
    words = p.words;
    errors.push(...p.errors);
    if (!words.length) errors.push('至少要給 1 個詞');
  }
  const reference = pick(REFERENCES, b.reference, DEFAULTS.reference);
  let referenceId = null;
  if (reference === 'rewrite') {
    const id = typeof b.referenceId === 'string' ? b.referenceId.trim() : '';
    const song = id ? d.songs.find((s) => s.id === id) : null;
    if (song) referenceId = song.id;
    else errors.push(id ? `找不到參考歌「${Array.from(id).slice(0, 40).join('')}」` : '「照著改寫」要指定一首參考歌');
  }
  const extra = cleanExtra(b.extra);
  if (len(extra) > MAX_EXTRA_CHARS) errors.push(`額外指示最多 ${MAX_EXTRA_CHARS} 字，這次是 ${len(extra)} 字`);
  const options = {
    source, answers, words,
    blend: pick(BLENDS, b.blend, DEFAULTS.blend),
    reference, referenceId,
    rhyme: pick(RHYMES, String(b.rhyme == null ? '' : b.rhyme), DEFAULTS.rhyme),
    rules: lab.cleanRules(b.rules),
    copyCheck: typeof b.copyCheck === 'boolean' ? b.copyCheck : reference !== 'rewrite',
    extra,
    effort: pick(claude.EFFORTS, b.effort, DEFAULTS.effort),
    maxRepairs: Number.isInteger(b.maxRepairs) ? Math.max(0, Math.min(MAX_REPAIRS, b.maxRepairs)) : DEFAULTS.maxRepairs,
  };
  return { options, errors };
}

/** 這次的素材（融入檢查一項一項比對的東西）：words 模式是詞，answers 模式是每一題的答案（照題目順序，去掉重複） */
function materialOf(options) {
  if (options.source === 'words') return options.words.slice();
  return [...new Set(QUESTIONS.map((q) => options.answers[q.id]).filter(Boolean))];
}

/* ---------------- 參考歌 ---------------- */

function firstLine(song) {
  const st = (song.stanzas || [])[0] || [];
  return st[0] ? st[0].han : '';
}

/**
 * words 模式的分數（給精靈實驗室看分數怎麼來的）：
 *   imagery  每個意象：含有某個詞（或被某個詞包含）+2，只是有同一個字 +1
 *   summary  每個詞原樣出現在摘要裡 +2
 *   region   坪林的歌 +1（活動在坪林，和正式版一樣）
 */
function wordScore(song, words) {
  const t = song.tags || {};
  const hans = words.map(hanOnly).filter(Boolean);
  const chars = new Set(Array.from(hans.join('')));
  let imagery = 0;
  for (const item of t.imagery || []) {
    const h = hanOnly(item);
    if (!h) continue;
    if (hans.some((w) => h.includes(w) || w.includes(h))) imagery += 2;
    else if (Array.from(h).some((c) => chars.has(c))) imagery += 1;
  }
  const summary = 2 * hans.filter((w) => String(t.summary || '').includes(w)).length;
  const region = song.region === '坪林' ? 1 : 0;
  return { imagery, summary, region, total: imagery + summary + region };
}

/** words 模式的候選：分數高的在前，同分以詞為種子打散，同一首歌收在兩本書時只留一首（和 filter.candidates 一樣） */
function wordCandidates(songs, words, limit) {
  const seed = JSON.stringify(words);
  const ranked = (songs || [])
    .filter((s) => s.tags && s.tags.reference_ok === true)
    .map((s) => ({ s, score: wordScore(s, words), tie: filter.fnv1a(seed + '|' + s.id) }))
    .sort((a, b) => b.score.total - a.score.total || a.tie - b.tie);
  const out = [];
  const seen = new Set();
  for (const r of ranked) {
    const keys = [r.s.tags.summary, firstLine(r.s)].filter(Boolean);
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}

/** 一句台羅的最後一個音節 → lab-rules.js 的 syllableKey（算不出為 null） */
function lastKey(tailoText, rules) {
  const syl = (check.normalizeTailo(tailoText) || '').split(/[\s-]+/).filter(Boolean);
  return syl.length ? lab.syllableKey(syl[syl.length - 1], rules) : null;
}

/** 韻式判定 → 給人看的韻，例如「an」（AAAA）、「an／o」（AABB）；其他排法回傳最大一組的韻 */
function patternLabel(j) {
  if (!j || !j.target) return null;
  if (j.pattern === 'AABB') return `${j.groups[0].key}／${j.groups[1].key}`;
  return j.target;
}

/** 一首歌第一段的韻（rewrite 告訴模型原歌押什麼韻，用這次的押韻判定）：「an（四句同韻）」「an／o（AABB）」；算不出為 null */
function stanzaRhyme(song, rules) {
  const st = ((song.stanzas || [])[0] || []).map((l) => (l.core && l.tailo_core ? l.tailo_core : l.tailo));
  if (st.length !== 4) return null;
  const j = lab.judgePattern(st.map((t) => { const k = lastKey(t, rules); return k && k.key; }), 'pair');
  if (!j.target) return null;
  if (j.pattern === 'AAAA') return `${j.target}（四句同韻）`;
  if (j.pattern === 'AABB') return `${patternLabel(j)}（AABB）`;
  return `${j.target}（${j.largest} 句同韻）`;
}

/**
 * 選項 → 這次的計畫：{ material, condition（answers 模式才有）, songs: [{ song, score }], songIds, referenceRhyme, notes }
 */
function buildPlan(options, data) {
  const d = data || DATA;
  const material = materialOf(options);
  const condition = options.source === 'answers' ? filter.conditionFrom(options.answers) : null;
  let songs = [];
  if (options.reference === 'rewrite') {
    const s = d.songs.find((x) => x.id === options.referenceId);
    songs = s ? [{ song: s, score: null }] : [];
  } else if (TAKE[options.reference]) {
    const n = TAKE[options.reference];
    if (condition) {
      songs = filter.candidates(d.songs, condition, { limit: POOL }).slice(0, n)
        .map((s) => ({ song: s, score: filter.scoreParts(s, condition, new Set()) }));
    } else {
      songs = wordCandidates(d.songs, options.words, n).map((r) => ({ song: r.s, score: r.score }));
    }
  }
  const notes = [];
  const chars = material.reduce((n, w) => n + len(hanOnly(w) || w), 0);
  if (options.blend === 'all' && options.source === 'words' && chars > SONG_CHARS) {
    notes.push(`素材加起來有 ${chars} 個字，四句只有 ${SONG_CHARS} 個字，全部用上幾乎不可能`);
  }
  return {
    options,
    material,
    condition,
    songs,
    songIds: songs.map((x) => x.song.id),
    referenceRhyme: options.reference === 'rewrite' && songs[0] ? stanzaRhyme(songs[0].song, options.rules) : null,
    notes,
  };
}

/* ---------------- 使用者訊息 ---------------- */

function brief(s) {
  const chars = Array.from(s || '');
  return chars.length > TRANSLATION_CHARS ? chars.slice(0, TRANSLATION_CHARS).join('') + '…' : chars.join('');
}

/** 參考歌一首（和 prompt.js 給正式版候選歌的格式一樣） */
function songBlock(s, i) {
  const t = s.tags || {};
  const where = [s.region, s.place].filter(Boolean).join('・');
  const stanza = ((s.stanzas || [])[0] || []).map((l) => (l.core && l.tailo_core ? `${l.core}｜${l.tailo_core}` : `${l.han}｜${l.tailo}`)).join('\n');
  return [
    `## ${i + 1}. ${s.id}〈${s.title}〉（${where}）`,
    `標籤：${[t.voice, t.persona_age, t.job].join('、')}；類型 ${(t.types || []).join('、')}；情緒 ${(t.moods || []).join('、')}；意象 ${(t.imagery || []).join('、')}`,
    `摘要：${t.summary || ''}`,
    '歌詞第一段（已盡量去掉襯字）：',
    stanza,
    `白話：${brief(firstStanza(s.translation, (s.stanzas || []).length))}`,
  ].join('\n');
}

const RULE_TEXT = {
  source: {
    answers: '素材：觀眾回答了幾個關於自己的問題（見下面「觀眾的答案」），請為他寫歌；素材就是他的每一個答案。',
    words: '素材：這次沒有觀眾的答案，只有一串詞（見下面「素材」）。不用猜是誰在唱，用這些詞寫一首相褒歌，口吻自己決定。',
  },
  blend: {
    inspire: '融入：素材只當靈感，抓得到畫面與心情就好，不必把詞寫進歌裡。',
    most: '融入：盡量把素材用進四句裡（可以換成道地的台語說法，例如 月亮→月娘、聊天→開講），但句子通順、像相褒歌比較重要，硬塞不進去的可以放掉。',
    all: '融入：每一項素材都要用進四句裡，一項都不能少（可以換成道地的台語說法，例如 月亮→月娘；答案是一句話時，寫進它最關鍵的詞）。程式會逐一檢查，少一項就退回重寫。四句只有 28 個字，素材多的時候要把幾個詞放在同一句、用最短的說法。',
  },
  rhyme: {
    pair: '押韻：照系統指示的硬規則，四句同韻（AAAA）或兩兩押（AABB）。',
    all4: '押韻：這次只收四句同韻（AAAA），AABB 也不合格。',
    none: '押韻：這次不要求押韻（系統指示裡的韻式與押韻判定這次不檢查），以把素材寫進去、句子自然為優先。',
  },
};

/* ---------------- 系統指示（實驗室自己的一份） ---------------- */

const DICT_INTRO = [
  '三峽、坪林相褒歌的句尾字，加上常用辭典（教育部台語辭典等九本）裡常見的字詞，依這次的押韻判定分組。',
  '每一行是一個韻，同一行的字都押韻（「含」是併進來一起押的韻母，例如 io 韻含 ioh）。',
  `每一行分兩欄：「起懸調」是${lab.toneText(lab.TONES_HIGH)}；「仄聲」是${lab.toneText(lab.TONES_LOW)}。`,
  '字典只是建議，排越前面越常用；不在字典裡的字，只要照押韻判定算押，一樣可以用。',
].join('');

/**
 * 實驗室的系統指示：附錄（華台對照、常用韻腳字典）→ 硬規則 → 軟規則 → 寫法 → 輸出。
 * 只跟著押韻設定與韻式變（同樣的設定每次都一樣，吃得到 prompt cache）；素材、參考、融入、照抄寫在使用者訊息。
 */
function labSystemPrompt(data, options) {
  const d = data || DATA;
  const o = options || {};
  const r = lab.cleanRules(o.rules);
  const pattern = RHYMES.includes(o.rhyme) ? o.rhyme : DEFAULTS.rhyme;
  const sum = lab.ruleSummary(r, { pattern, copyCheck: true });
  const out = [
    '你是負責生成以及改寫台灣相褒歌的創作家。',
    '相褒歌是台灣北部茶山傳統的七字仔歌謠：採茶、做工的人一人一葩（一葩四句）對唱，有起興、有調侃、有情意。',
    '這是一次寫歌實驗。下面先附參考資料，接著是規則：「硬規則」程式會逐條檢查，不合格就退回重寫；「軟規則」是寫得道地的建議，程式不檢查。',
    '',
    '# 附錄一：華台對照表（華語→台語漢字 台羅）',
    '歌詞和歌名裡遇到表中的華語，一定要轉換成對應的台語寫法。',
    '<lexicon>',
    lexiconTable(d.lexicon || []),
    '</lexicon>',
    '',
  ];
  if (r.dict === 'on') {
    out.push('# 附錄二：常用韻腳字典', DICT_INTRO, '<rhymes>', labDict.promptTable(null, r), '</rhymes>', '');
  }
  out.push(
    '# 硬規則（程式逐條檢查，不合格會退回重寫）',
    '1. 剛好四句，每句剛好七個漢字，不要加唱的時候才補的襯字（啊、噢、兮、唉…）。參考歌少數句子照唱的記，會有八、九個字，你寫的每一句都要剛好七個字。',
    `2. 每句照 2+2+3 構句：前四個字兩兩成詞（2＋2），後三個字是一個意思單位（3）。每一句的 split 寫出切法，用「／」分開，例如「${check.SPLIT_EXAMPLE}」；三段接起來要和那一句一模一樣。`,
    '3. 每句附台羅：教育部臺灣台語羅馬字拼音方案，一字一音節，音節之間用一個半形空白，聲調用附加符號（á à â ā a̍），不要用數字調。讀音以附錄為準：字或詞在附錄裡查得到台羅，就照附錄的讀音寫；查不到的，才寫每個字的本調（字典上的聲調），不要寫連讀變調，預設用通行腔；坪林、三峽是泉州腔，確定讀法時也可以用 ir、er、ere。',
  );
  if (pattern !== 'none') {
    out.push(`4. 韻式：${lab.patternText(pattern)}`, '5. 押韻判定：', ...lab.describeRhyme(r).map((t) => `   - ${t}`));
  }
  let n = pattern === 'none' ? 4 : 6;
  if (r.tone === 'hard') out.push(`${n++}. 句尾聲調：`, ...lab.describeTones().map((t) => `   - ${t}`));
  if (r.mandarin) {
    out.push(`${n++}. 不可以用這些兩個字以上的華語詞（歌詞和歌名都不行）：${check.MANDARIN_WORDS.join('、')}，還有其他帶「們」的詞（他們、人們…）；簡體、異體寫法也一樣。${check.TAIWANESE_OK.join('、')} 是台語詞，不算。`);
  }
  out.push(`${n}. 其他（照抄、素材有沒有用上、參考歌）照使用者訊息的「本次實驗的特別規則」。`, '');

  out.push('# 軟規則（寫得道地的建議，程式不檢查）');
  for (const t of sum.prompt) out.push(`- ${t}`);
  out.push(
    '- 單字的華語字也改成台語字：不→毋、吃→食、他→伊…（單字不會被退回，但寫成台語字才道地）。',
    '- 華語的虛詞最容易溜進歌裡，台語這樣說：要→欲 beh；在（某處）→佇 tī；都→攏 lóng；也→嘛 mā；一起→做伙 tsò-hué；這裡→遮 tsia；誰→啥人 siánn-lâng；回家→轉去 tńg-khì；再→閣 koh；如果→若 nā；像→親像 tshin-tshiūnn。其他查附錄一。',
    '- 口吻：女聲自稱阮、娘、妹，稱對方君、哥；男聲自稱阮、哥，稱對方娘、阿娘、小妹。新寫的歌要溫和，適合在活動現場唱。',
    '',
    '# 寫法',
    '1. 從素材抓兩、三個最有畫面的重點。',
    pattern === 'none'
      ? '2. 這次不要求押韻，可以自由挑句尾字。'
      : `2. 先決定韻式與韻：${pattern === 'all4' ? '選一個韻' : '四句同韻（AAAA）選一個韻；兩兩押（AABB）選兩個不同的韻'}。${r.dict === 'on' ? '從附錄二同一行挑句尾字。' : '句尾字先寫出台羅，確定押韻再寫句子。'}`,
    '3. 寫四句：前兩句寫眼前的景物（起興），後兩句帶出心事；每句照 2+2+3 寫，並在 split 寫出切法。',
    `4. 交出去前逐句檢查硬規則：七個字、七個音節、split 是 2／2／3 而且接起來和那一句一樣${pattern === 'none' ? '' : `、${pattern === 'all4' ? '四句最後一個音節同韻' : '四句同韻或 AABB'}（照押韻判定，介音要一樣）`}${r.tone === 'hard' ? '、句尾聲調' : ''}${r.mandarin ? '、沒有禁用詞' : ''}。`,
    '',
    '# 輸出',
    `只輸出一個符合 schema 的 JSON 物件，不要有其他文字。song.lines 每一句：han（七個漢字）、tailo（台羅）、split（2+2+3 的切法，例如「${check.SPLIT_EXAMPLE}」）。song.title：台語歌名，4–7 個漢字。song.translation：整首歌的白話翻譯（華語），一句對一句，用「；」隔開。`,
  );
  return out.join('\n');
}

function referenceRule(plan) {
  const o = plan.options;
  if (o.reference === 'none') return '參考：這次不參考任何傳統歌，也沒有候選歌，請自己寫；reference_id 填「none」，reference_note 填「沒有參考」。';
  if (o.reference === 'loose') return `參考：下面只給一首傳統歌。只學它的語氣、起興手法與用字，不要學它的句型，也不要沿用它的句子；reference_id 填「${plan.songIds[0]}」，reference_note 說你學了它什麼。`;
  if (o.reference === 'multi') return `參考：下面給 ${plan.songIds.length} 首傳統歌，可以自由取材（意象、句型、起興都可以混著用）；reference_id 填影響最大的那一首的 id，reference_note 說你從哪幾首各學了什麼。`;
  const rhyme = plan.referenceRhyme ? `（原歌的韻：${plan.referenceRhyme}）` : '';
  return `參考：下面給一首傳統歌，請「照著改寫」它的第一段：保留每一句的句型（句子的骨架、虛詞、起興的位置）和它的韻${rhyme}，把內容換成這次的素材；reference_id 填「${plan.songIds[0]}」，reference_note 說你保留了什麼、換掉了什麼。`;
}

function copyRule(plan) {
  if (plan.options.copyCheck) return '照抄：和系統指示一樣，不可以和傳統歌連續五個字相同（程式會檢查）。';
  return plan.options.reference === 'rewrite'
    ? '照抄：這次不檢查和傳統歌連續五個字相同；照著改寫時，原歌的句型與虛詞可以保留。'
    : '照抄：這次不檢查和傳統歌連續五個字相同。';
}

function finalCheck(plan) {
  const o = plan.options;
  const r = lab.cleanRules(o.rules);
  const rhyme = o.rhyme === 'none' ? '' : o.rhyme === 'all4' ? '四句同韻（AAAA）' : '四句同韻（AAAA）或兩兩押（AABB）';
  const parts = ['四句', '每句七字', '2+2+3 寫進 split', '台羅一字一音節', rhyme, r.tone === 'hard' ? '句尾聲調' : '',
    r.mandarin ? '沒有禁用詞' : '', o.blend === 'all' ? '每一項素材都用上了，而且 used 的 tw 和歌詞一字不差' : ''];
  return `請照上面的特別規則寫一首新的相褒歌。交出前再確認一次：${parts.filter(Boolean).join('、')}。`;
}

/** 這次的使用者訊息：特別規則 → 素材 → 參考歌 → 最後的提醒 →（有的話）使用者的額外指示 */
function freeUserMessage(plan) {
  const o = plan.options;
  const out = [
    '# 本次實驗的特別規則（優先於系統指示裡的任務說明）',
    '系統指示裡的硬規則與軟規則照舊；下面幾條是這次的素材、參考與檢查方式，和系統指示不同時以這裡為準。',
    `- ${RULE_TEXT.source[o.source]}`,
    `- ${RULE_TEXT.blend[o.blend]}`,
    `- ${referenceRule(plan)}`,
    `- ${RULE_TEXT.rhyme[o.rhyme]}`,
    `- ${copyRule(plan)}`,
    '- 輸出：這次的 JSON 沒有 why 和 words，改成 used：素材的每一項都列一筆（照下面的順序）。input 填素材原文；tw 填它在歌裡實際的台語寫法（要和四句漢字裡的字一模一樣，可以只填最關鍵的詞）；line 填它在第幾句（1–4）。沒用上的 tw 填空字串、line 填 0。',
    '',
  ];
  if (o.source === 'answers') {
    const c = plan.condition;
    out.push('# 觀眾的答案');
    for (const q of QUESTIONS) {
      const a = o.answers[q.id];
      if (a) out.push(`- ${q.prompt} → 「${a}」${c.free.includes(a) ? '（自己寫的）' : ''}`);
    }
    out.push('', '# 條件摘要（從觀眾點選的選項整理出來的）', conditionSummary(c), '');
  } else {
    out.push(`# 素材（${plan.material.length} 個詞）`, ...plan.material.map((w, i) => `${i + 1}. 「${w}」`), '');
  }
  if (plan.songs.length) {
    const title = o.reference === 'rewrite' ? '# 要照著改寫的傳統歌' : `# 參考的傳統歌（${plan.songs.length} 首）`;
    out.push(title, '', plan.songs.map((x, i) => songBlock(x.song, i)).join('\n\n'), '');
  }
  out.push(finalCheck(plan));
  if (o.extra) out.push('', '# 使用者的額外指示', '（做實驗的人另外交代的，請照做；和格律衝突時以格律為準）', o.extra);
  return out.join('\n');
}

/* ---------------- 檢查 ---------------- */

// 照抄檢查關掉時：同一份資料，只是沒有可以比對的歌詞（checkLines 的其他檢查照舊）
const noCopyData = new WeakMap();
function withoutCopy(data) {
  if (!noCopyData.has(data)) noCopyData.set(data, Object.assign({}, data, { lines: [] }));
  return noCopyData.get(data);
}

/** song.lines → 陣列：readReply 已經轉好的陣列照用；直接拿到模型原文（固定欄位 l1–l4）也接受 */
function linesOf(v) {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object') return ['l1', 'l2', 'l3', 'l4'].filter((k) => v[k] != null).map((k) => v[k]);
  return [];
}

function usedList(v) {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => x && typeof x === 'object').map((x) => ({
    input: typeof x.input === 'string' ? x.input.trim() : '',
    tw: typeof x.tw === 'string' ? x.tw.trim() : '',
    line: Number.isInteger(x.line) ? x.line : 0,
  }));
}

/**
 * 融入報告：素材一項一項 → { items: [{ input, used, tw, line, how, claimed, note }], usedCount, total, ratio, missing }
 *   精靈在 used 回報的 tw 真的出現在四句漢字裡才算用上（how 'reported'）；
 *   used 沒列、但素材本身（全是漢字）原樣出現在歌裡也算用上（how 'literal'）。
 *   line 是實際找到的句子（1 起算），和精靈說的不一樣時 note 會寫出來。
 */
function blendReport(material, used, lines) {
  const list = usedList(used);
  const hans = (Array.isArray(lines) ? lines : []).map((l) => hanOnly(l && l.han));
  const find = (h) => (h ? hans.findIndex((x) => x.includes(h)) : -1);
  const squash = (s) => String(s).replace(/\s+/g, '');
  const items = material.map((input) => {
    const entry = list.find((u) => squash(u.input) === squash(input))
      || list.find((u) => hanOnly(u.input) && hanOnly(u.input) === hanOnly(input)) || null;
    const claimed = entry ? { tw: entry.tw, line: entry.line } : null;
    const ctw = entry ? hanOnly(entry.tw) : '';
    let tw = null;
    let line = 0;
    let how = null;
    if (ctw) {
      const k = entry.line >= 1 && entry.line <= hans.length && hans[entry.line - 1].includes(ctw) ? entry.line - 1 : find(ctw);
      if (k >= 0) { tw = ctw; line = k + 1; how = 'reported'; }
    }
    if (!tw && ALL_HAN_RE.test(input)) {
      const k = find(input);
      if (k >= 0) { tw = input; line = k + 1; how = 'literal'; }
    }
    let note = '';
    if (how === 'reported' && entry.line !== line) note = entry.line ? `精靈說在第 ${entry.line} 句，其實在第 ${line} 句` : '精靈說沒用上，其實有';
    else if (how === 'literal') note = ctw ? `精靈說寫成「${entry.tw}」但找不到；素材原樣出現在歌裡` : 'used 沒有列它，但素材原樣出現在歌裡';
    else if (!tw && ctw) note = `精靈說寫成「${entry.tw}」，但四句裡找不到`;
    else if (!tw && !entry) note = 'used 沒有列它';
    return { input, used: Boolean(tw), tw, line, how, claimed, note };
  });
  const usedCount = items.filter((i) => i.used).length;
  return {
    items,
    usedCount,
    total: items.length,
    ratio: items.length ? usedCount / items.length : 0,
    missing: items.filter((i) => !i.used).map((i) => i.input),
  };
}

/**
 * 實驗室的逐句分析：check.analyzeSong（字數、台羅、華語詞、最像的句子…和「檢查」分頁一樣）再加上實驗室的押韻與聲調：
 *   每句 lab：{ syllable（句尾音節）, final（聽起來的韻母）, key（韻腳鍵）, tone, group（AAAA 都是 A、AABB 是 A／B，其他為 null）,
 *              inPattern（這句有沒有押在韻式裡）, toneRule, toneOk（軟規則：只列出來，tone 選 hard 才檢查） }
 *   整首 lab：lab-rules.js 的 judgePattern 結果＋{ mode（韻式選項）, rules, label（給人看的韻，例如 an、an／o）, toneMode, four }
 */
function labAnalysis(lines, data, options) {
  const o = options || {};
  const rules = lab.cleanRules(o.rules);
  const mode = RHYMES.includes(o.rhyme) ? o.rhyme : DEFAULTS.rhyme;
  const an = check.analyzeSong(lines, data || DATA);
  const four = an.lines.length === 4;
  an.lines.forEach((l, i) => {
    // 最後一個漢字（襯字不算）的音節；那個音節不合法就算不出韻腳，不往前找別的字
    const cells = l.cells.filter((c) => c.char !== null && c.han && !c.padding);
    const lastCell = cells.length ? cells[cells.length - 1] : null;
    const last = lastCell && lastCell.valid ? lastCell.syllable : null;
    const k = last ? lab.syllableKey(last, rules) : null;
    l.lab = {
      syllable: k ? k.syllable : null, final: k ? k.final : null, key: k ? k.key : null, tone: k ? k.tone : null,
      toneRule: four ? lab.toneRuleOf(i) : null, toneOk: four && k ? lab.toneFits(k.tone, i) : null,
    };
  });
  const j = lab.judgePattern(an.lines.map((l) => l.lab.key), mode);
  an.lines.forEach((l, i) => {
    // 韻式合格才標 A／B（只收 AAAA 時，AABB 不合格，不標）
    let group = null;
    if (j.ok && j.pattern === 'AAAA') group = 'A';
    else if (j.ok && j.pattern === 'AABB') group = i < 2 ? 'A' : 'B';
    l.lab.group = group;
    l.lab.inPattern = !four || mode === 'none' || !l.lab.key ? null : j.ok ? true : !j.fix.some((f) => f.line === i);
  });
  an.lab = Object.assign({}, j, { mode, rules, label: patternLabel(j), toneMode: rules.tone, four });
  return an;
}

/** 韻式不合格 → 送回修正的訊息（要改的每一句一則，帶句子編號；建議字取自常用韻腳字典） */
function patternIssues(an, rules) {
  const j = an.lab;
  const out = [];
  if (j.ok || !j.four || j.pattern === 'unknown') return out;
  const L = an.lines.map((l) => l.lab);
  const name = (key) => `${labDict.labelOf(null, rules, key)} 韻`;
  const want = j.mode === 'all4' ? '這次四句都要押同一個韻（AAAA）' : '韻式要是四句同韻（AAAA）或兩兩押（AABB：第 1、2 句同韻，第 3、4 句同韻）';
  const pairFix = j.fix.length === 1 && j.fix[0].pair;
  if (pairFix) {
    const [a, b] = j.fix[0].pair; // 這一對要同韻
    const other = a === 0 ? 2 : 0; // 已經同韻的那一對的第一句
    const why = lab.whyNot(L[a].final, L[b].final, rules);
    const hint = labDict.hint(null, rules, L[a].key, rules.tone === 'hard' ? lab.toneRuleOf(b) : null);
    out.push(check.issue('rhyme_pattern',
      `${want}。第 ${other + 1}、${other + 2} 句押 ${name(L[other].key)}；第 ${a + 1} 句（${L[a].syllable}，${L[a].final}）和第 ${b + 1} 句（${L[b].syllable}，${L[b].final}）不押${why ? `（${why}）` : ''}。請把第 ${b + 1} 句改成和第 ${a + 1} 句同韻${hint}，或把第 ${a + 1}、${b + 1} 句都改押 ${name(L[other].key)}變成四句同韻`,
      b + 1, { pattern: j.pattern, key: L[b].key, target: L[a].key }, 'fatal'));
    return out;
  }
  for (const f of j.fix) {
    const l = L[f.line];
    const anchor = L.findIndex((x) => x.key === f.key);
    const why = anchor >= 0 ? lab.whyNot(l.final, L[anchor].final, rules) : '';
    const hint = labDict.hint(null, rules, f.key, rules.tone === 'hard' ? lab.toneRuleOf(f.line) : null);
    out.push(check.issue('rhyme_pattern',
      `${want}。第 ${f.line + 1} 句韻腳 ${l.syllable}（${l.final}）和第 ${anchor + 1} 句的 ${name(f.key)}不押${why ? `（${why}）` : ''}，請換成押 ${name(f.key)}的句尾${hint}`,
      f.line + 1, { pattern: j.pattern, key: l.key, target: f.key }, 'fatal'));
  }
  return out;
}

/** 句尾聲調（tone 選 hard 時才檢查）：第 2、4 句起懸調、第 3 句仄聲 */
function toneIssues(an, rules) {
  const out = [];
  if (rules.tone !== 'hard' || !an.lab.four) return out;
  an.lines.forEach((l, i) => {
    if (l.lab.toneOk !== false) return;
    const rule = l.lab.toneRule;
    const tones = lab.tonesOf(rule);
    const hint = labDict.hint(null, rules, l.lab.key, rule);
    out.push(check.issue(i === 2 ? 'tone_3' : 'tone_2_4',
      `第 ${i + 1} 句句尾 ${l.lab.syllable} 是第 ${l.lab.tone} 聲；這次聲調是硬規則：第 ${rule === 'high' ? '2、4' : '3'} 句的句尾要用${rule === 'high' ? '起懸調' : '仄聲'}（${lab.toneText(tones)}），請換一個同韻的字${hint}`,
      i + 1, { tone: l.lab.tone, tones }, 'fatal'));
  });
  return out;
}

/**
 * 檢查這次的回答（只看硬規則）→ 檢查報告（同 check.buildReport：{ ok, errors, warnings, issues, rhyme, rhymeCount, rhymePattern, toneOk, score }）
 *   ＋ blend（融入報告）＋ lab（韻式判定）＋ acceptance（acceptanceOf：接不接受、為什麼不行）
 *   歌詞：check.checkSong 的 lyricsOnly（字數、2+2+3、台羅、華語詞、照抄依開關、不雅詞）；押韻與聲調不用正式版的
 *   押韻：實驗室的韻式（AAAA 或 AABB，見 lab-rules.js），不合格是 fatal；rhyme 為 none 時不判
 *   聲調：軟規則，不檢查；rules.tone 為 hard 時不合是 fatal
 *   華語詞：rules.mandarin 為 false 時降成 note（只提醒）
 *   融入：all 時每項素材都要用上（見 blendReport），沒用上的當 fatal 送回修正；most 只提醒
 *   reference_id：none 時應該填 none（只提醒）；其他要是這次給的參考歌之一
 *   rhymeCount（評分標準的預估分數用）：韻式是 AAAA 或 AABB 算 4 句，不然是同韻最多的句數
 */
function checkFree(out, plan, data) {
  const d = data || DATA;
  const o = plan.options;
  const rules = lab.cleanRules(o.rules);
  const res = out && typeof out === 'object' ? out : {};
  const song = res.song && typeof res.song === 'object' ? res.song : {};
  const lines = linesOf(song.lines);

  const base = check.checkSong({ song: { title: song.title, lines } }, {
    data: o.copyCheck ? d : withoutCopy(d), lyricsOnly: true, requireSplit: true, rhyme: 'none',
  });
  const issues = base.issues.map((i) => ((i.code === 'mandarin_word' || i.code === 'mandarin_title') && !rules.mandarin
    ? Object.assign({}, i, { level: 'note', message: `${i.message}（這次華語詞只提醒）` })
    : i));
  const missing = [['歌名', song.title], ['白話翻譯', song.translation]].filter(([, v]) => !(typeof v === 'string' && v.trim())).map(([k]) => k);
  if (missing.length) issues.push(check.issue('missing', `缺少${missing.join('、')}`, null, { fields: missing }));

  const an = labAnalysis(lines.map((l) => ({ han: l && l.han, tailo: l && l.tailo, split: l && l.split })), d, o);
  if (o.rhyme !== 'none') issues.push(...patternIssues(an, rules));
  issues.push(...toneIssues(an, rules));

  const rid = typeof res.reference_id === 'string' ? res.reference_id.trim() : '';
  if (o.reference === 'none') {
    if (rid !== 'none') issues.push(check.issue('reference', `這次不參考傳統歌，reference_id 應該填 none（這次填了「${rid}」）`, null, {}, 'note'));
  } else if (!plan.songIds.includes(rid)) {
    issues.push(check.issue('reference', `reference_id「${rid}」不是這次給的參考歌，請填 ${plan.songIds.join('、')}${plan.songIds.length > 1 ? ' 其中一個' : ''}`));
  }

  const blend = blendReport(plan.material, res.used, lines);
  for (const it of blend.items) {
    if (it.used || o.blend !== 'all') continue;
    const why = it.claimed && hanOnly(it.claimed.tw) ? `（used 說寫成「${it.claimed.tw}」，但四句裡找不到這幾個字）` : '';
    issues.push(check.issue('blend', `『${it.input}』沒有用進歌裡${why}，請把它或它的台語說法原樣寫進其中一句，並在 used 填上歌裡的寫法和第幾句`, null, { input: it.input }));
  }
  if (o.blend === 'most' && blend.missing.length) {
    issues.push(check.issue('blend', `素材有 ${blend.missing.length} 項沒用上：${blend.missing.map((w) => `「${w}」`).join('')}`, null, { missing: blend.missing }, 'note'));
  }
  const j = an.lab;
  const rhymeCount = !j.four ? null : (j.pattern === 'AAAA' || j.pattern === 'AABB') ? 4 : (j.largest || null);
  const toneVals = j.four ? an.lines.slice(1).map((l) => l.lab.toneOk) : [];
  const toneOk = !j.four ? null : toneVals.includes(false) ? false : toneVals.includes(null) ? null : true;
  // 評分標準看的韻式（score.js）：AAAA、AABB 押韻完整，剛好三句同韻是只押三句
  const rhymePattern = !j.four ? null : (j.pattern === 'AAAA' || j.pattern === 'AABB') ? j.pattern
    : j.largest >= 3 ? 'AAA' : j.largest === 2 ? 'AA' : j.largest === 1 ? 'none' : null;
  const report = check.buildReport(issues, { rhyme: o.rhyme === 'none' ? null : j.label, rhymeCount, rhymePattern, toneOk });
  // 預估分數照評分標準算（不是照 gate），看押韻句數：AAAA、AABB 算四句都押（只收 AAAA 時的 AABB 也一樣），
  // 只押三句「最多 3 分」、不到三句 1 分；聲調不扣分
  const rubricIssues = issues.flatMap((i) => {
    if (i.code === 'rhyme_pattern') {
      if (rhymeCount === 4) return [];
      return [Object.assign({}, i, rhymeCount === 3 ? { code: 'rhyme_3', level: 'quality' } : { code: 'rhyme_lt3', level: 'fatal' })];
    }
    if (i.code === 'tone_2_4' || i.code === 'tone_3') return [Object.assign({}, i, { level: 'note' })];
    return [i];
  });
  report.score = score.estimateScore({ issues: rubricIssues, rhymePattern, toneOk });
  report.blend = blend;
  report.lab = Object.assign({}, j, { lines: an.lines.map((l) => l.lab) });
  report.acceptance = acceptanceOf(report, o, rubricIssues.filter((i) => !offMandarin(i)));
  return report;
}

/* ---------------- 接不接受 ---------------- */

/** 這次的韻式有沒有要求押韻（「不要求押韻」時押韻不影響接不接受，同 score.js 的 requireRhyme） */
function requireRhyme(options) {
  return !options || options.rhyme !== 'none';
}

/** 「華語詞檢查」關掉時降成 note 的華語詞：只提醒，不擋接受（顯示的預估分數照評分標準，還是算它） */
function offMandarin(i) {
  return i.code === 'mandarin_word' && i.level === 'note';
}

/** 判斷接不接受用的報告：拿掉 offMandarin；其他照 checkFree 的等級（這次的硬規則不合是 fatal） */
function forAcceptance(report) {
  const issues = Array.isArray(report && report.issues) ? report.issues : [];
  return issues.some(offMandarin) ? Object.assign({}, report, { issues: issues.filter((i) => !offMandarin(i)) }) : report;
}

/**
 * 接不接受（score.js 的 acceptable，和 labStep 同一個判斷）＋接受不了的原因 → { ok, reasons }（同 api/lab.js 的 acceptanceOf）。
 * fatal 照 checkFree 的等級數（韻式不合、聲調當硬規則、素材沒用上…都是 fatal）；
 * 原因裡的分數照評分標準（rubric：checkFree 換算過的問題，拿掉 offMandarin），不要求押韻時不看押韻
 */
function acceptanceOf(report, options, rubric) {
  const r = forAcceptance(report);
  const rhyme = requireRhyme(options);
  const s = rhyme
    ? score.estimateScore({ issues: rubric, rhymePattern: r.rhymePattern, toneOk: r.toneOk })
    : score.estimateScore(rubric.filter((i) => i.code !== 'rhyme_3'));
  const fatal = (r.issues || []).filter((i) => i.level === 'fatal').length;
  const reasons = [];
  if (fatal) reasons.push(`有 ${fatal} 個骨架錯、格式錯或這次的硬規則沒過（fatal）`);
  if (s.max < score.ACCEPT_MIN) reasons.push(`預估最多 ${s.max} 分，不到 ${score.ACCEPT_MIN} 分`);
  if (rhyme && !s.rhymeComplete) reasons.push('押韻不完整（要四句同韻，或前二後二）');
  return { ok: score.acceptable(r, { requireRhyme: rhyme }), reasons };
}

/**
 * 每次檢查之後的下一步（score.js 的 nextStep，接受條件和正式版一樣）→ 'pass'（沒有要修的）｜
 * 'accept'（還有扣分的問題，但接受得了：當下交出，不再修）｜'repair'｜'fail'。
 * options：這次實驗的選項（cleanOptions 的結果：rhyme 為 none 時押韻不影響接不接受）
 * 接受不了、卻沒有可以送回去的問題（fatal、quality 都沒有，例如韻腳讀不出來、check.js 又沒報台羅錯）時修也沒得修，算 'fail'
 */
function labStep(report, canRepair, options) {
  const r = forAcceptance(report);
  const step = score.nextStep(r, { canRepair, requireRhyme: requireRhyme(options) });
  return step === 'repair' && !score.needsRepair(r) ? 'fail' : step;
}

/* ---------------- 寫 → 檢查 → 修正 ---------------- */

function lastText(res) {
  const texts = res && Array.isArray(res.content) ? res.content.filter((b) => b && b.type === 'text') : [];
  return texts.length ? texts[texts.length - 1].text : null;
}

function songInfo(s, score) {
  const t = s.tags || {};
  return {
    id: s.id, title: s.title, region: s.region, place: s.place,
    summary: t.summary || '', types: t.types || [], moods: t.moods || [], imagery: t.imagery || [],
    voice: t.voice, age: t.persona_age, job: t.job, score,
    stanza: ((s.stanzas || [])[0] || []).map((l) => (l.core && l.tailo_core ? { han: l.core, tailo: l.tailo_core, sung: l.han } : { han: l.han, tailo: l.tailo })),
  };
}

/**
 * 跑一次自由實驗。
 * options：cleanOptions 的結果（不要直接給請求的 body）
 * opts：{ model（async ({ system, messages, deadline, signal, schema }) → API 回應，例如 claude.createModel({ effort })）,
 *         data, onEvent（進度：{ stage: 'filter'|'write'|'check'|'repair' … }，同 compose）,
 *         onTrace（流程紀錄，種類同 compose 的 onTrace：condition、candidates、prompt、response、attempt、repair、recover）,
 *         deadline（毫秒時間戳）, signal（AbortSignal） }
 * 回傳 { ok（接受了：'pass' 或 'accept'）, accepted（'accept'：還有扣分的問題、接受得了就直接交出）,
 *        kind（沒接受時：'still_invalid' 到了修正上限｜'out_of_time'）, attempts（一共試了幾次）, attempt（output 以下是第幾次的）,
 *        output, report, score（依評分標準的預估，report.score）, song（lines 帶 split）, reference, references, blend,
 *        analysis（labAnalysis：逐句分析＋實驗室的押韻）, plan, system（這次的系統指示） }；
 * 模型拒絕、回應壞掉、被中止等丟 SpiritError（同 compose）。接受得了就當下交出，要修正時手上不會有接受得了的版本，
 * 所以修正時的呼叫出錯也照樣丟錯（不用 compose 的 recover）。
 */
async function runFree(options, opts) {
  const o = opts || {};
  const data = o.data || DATA;
  const onEvent = o.onEvent || (() => {});
  const trace = typeof o.onTrace === 'function' ? o.onTrace : () => {};
  const signal = o.signal || null;
  const plan = buildPlan(options, data);

  trace({ type: 'condition', source: options.source, material: plan.material, condition: plan.condition, notes: plan.notes });
  onEvent({ stage: 'filter', count: plan.songs.length });
  trace({ type: 'candidates', reference: options.reference, referenceRhyme: plan.referenceRhyme, candidates: plan.songs.map((x, i) => Object.assign({ rank: i + 1 }, songInfo(x.song, x.score))) });

  const system = labSystemPrompt(data, options);
  const messages = [{ role: 'user', content: freeUserMessage(plan) }];
  trace({ type: 'prompt', system, user: messages[0].content });
  onEvent({ stage: 'write' });

  for (let attempt = 1; ; attempt++) {
    if (signal && signal.aborted) throw new claude.SpiritError('aborted');
    const started = Date.now();
    let res;
    let out;
    // 每次給一份新的陣列：之前的訊息一律不改，只往後接（prompt cache 與 thinking 區塊都要前綴不變）
    res = await o.model({ system, messages: messages.slice(), deadline: o.deadline || null, signal, schema: FREE_WIRE_SCHEMA });
    trace({
      type: 'response', attempt, latencyMs: Date.now() - started,
      model: res && res.model, stopReason: res && res.stop_reason, usage: (res && res.usage) || null,
      blocks: res && Array.isArray(res.content) ? res.content.map((b) => b && b.type) : [], text: lastText(res),
    });
    if (signal && signal.aborted) throw new claude.SpiritError('aborted');
    out = claude.readReply(res);
    const report = checkFree(out, plan, data);
    trace({ type: 'attempt', attempt, output: out, report });

    const exhausted = attempt > options.maxRepairs;
    const late = !exhausted && Boolean(o.deadline) && o.deadline - Date.now() < REPAIR_MIN_MS;
    const step = labStep(report, !exhausted && !late, options);
    const repairs = score.repairList(report);
    // 進度事件和 compose 一樣：通過｜接受得了（accepted）｜要修的問題
    if (step === 'pass') onEvent({ stage: 'check', ok: true });
    else if (step === 'accept') onEvent({ stage: 'check', ok: true, accepted: true });
    else onEvent({ stage: 'check', ok: false, errors: repairs });
    const cur = { out, report, attempt };
    if (step === 'pass' || step === 'accept') return buildResult(cur, plan, attempt, null, data, step, system);
    if (step === 'fail') return buildResult(cur, plan, attempt, exhausted ? 'still_invalid' : 'out_of_time', data, step, system);

    messages.push({ role: 'assistant', content: res.content });
    const repair = repairMessage(repairs);
    messages.push({ role: 'user', content: repair });
    trace({ type: 'repair', attempt, message: repair });
    onEvent({ stage: 'repair', attempt });
  }
}

function buildResult(pick, plan, attempts, kind, data, step, system) {
  const { report } = pick;
  const o = pick.out && typeof pick.out === 'object' ? pick.out : {};
  const song = o.song && typeof o.song === 'object' ? o.song : {};
  const lines = linesOf(song.lines).map((l) => ({
    han: typeof (l && l.han) === 'string' ? l.han.trim() : '',
    tailo: check.normalizeTailo(l && l.tailo),
    split: check.splitParts(l && l.split),
  }));
  const rid = typeof o.reference_id === 'string' ? o.reference_id.trim() : '';
  const chosen = plan.songs.find((x) => x.song.id === rid);
  return {
    ok: step === 'pass' || step === 'accept',
    accepted: step === 'accept',
    kind,
    attempts,
    attempt: pick.attempt,
    output: o,
    report,
    score: report.score,
    song: { title: typeof song.title === 'string' ? song.title.trim() : '', lines, translation: typeof song.translation === 'string' ? song.translation.trim() : '', rhyme: report.rhyme },
    reference: chosen ? Object.assign(songInfo(chosen.song, chosen.score), { note: typeof o.reference_note === 'string' ? o.reference_note.trim() : '' }) : null,
    references: plan.songs.map((x) => x.song.id),
    blend: report.blend,
    analysis: labAnalysis(lines, data, plan.options),
    plan: { material: plan.material, notes: plan.notes, referenceRhyme: plan.referenceRhyme, options: plan.options },
    rules: lab.ruleSummary(plan.options.rules, { pattern: plan.options.rhyme, copyCheck: plan.options.copyCheck, blend: plan.options.blend }),
    systemChars: system ? Array.from(system).length : null,
  };
}

module.exports = {
  SOURCES, BLENDS, REFERENCES, RHYMES, DEFAULTS, MAX_REPAIRS, MAX_WORDS, MAX_WORD_CHARS, MAX_EXTRA_CHARS,
  FREE_SCHEMA, FREE_WIRE_SCHEMA, freeRequest,
  parseWords, cleanOptions, materialOf, wordScore, wordCandidates, buildPlan, freeUserMessage, labSystemPrompt,
  blendReport, labAnalysis, checkFree, acceptanceOf, labStep, runFree,
};
