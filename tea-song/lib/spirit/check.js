/*
 * 檢查精靈寫的歌（純函式）。錯誤訊息直接拿來當修正指示，所以要寫得具體。
 *
 * 每個問題都標上等級（等級的意思見 score.js）：
 *   issues: [{ code, level, line?, detail, message }]
 * 原本的字串照樣產生：errors 是 fatal 與 quality（要送回修正的），warnings 是 note（只提醒，句尾聲調也在這裡）。
 */
'use strict';

const { syllableInfo, splitSyllables } = require('./tailo-ext.js');
const rr = require('./rhyme-rules.js');
const rindex = require('./rhyme-index.js');
const { ISSUE_CODES, estimateScore } = require('./score.js');
const { blockedTerm, blockedInProse } = require('./blocklist.js');
const { unrenderable } = require('./glyphs.js');
const {
  MANDARIN, FORBIDDEN, VARIANTS, TAIWANESE_OK, MANDARIN_WORDS, MANDARIN_CHARS, mandarinWords, isMandarinWord,
} = require('./mandarin.js');

// 全首三個以上華語詞就是骨架錯（評分標準）
const MANDARIN_FATAL = 3;
const LINE_CHARS = 7;
const COPY_LEN = 5;
// 2+2+3：前四個字兩兩成詞，後三個字一個意思單位
const SPLIT_SIZES = [2, 2, 3];
const SPLIT_EXAMPLE = '透早／上山／踏茶路';
// 精靈寫的 split 用「／」分開；手打的也接受半形 / 與空白
const SPLIT_SEP = /[／/\s]+/u;
// 襯字放寬（實驗室「檢查」）：8、9 個字的句子只提醒
const PADDING_MAX = 9;
// 襯字的標記（實驗室「檢查」）：〔〕或（）包起來的字
const PAD_OPEN = '〔（(';
const PAD_CLOSE = '〕）)';
const HAN_RE = /^\p{Script=Han}$/u;

function isHan(ch) {
  return HAN_RE.test(ch);
}
function text(v) {
  return typeof v === 'string' ? v.trim() : '';
}
function hanOnly(s) {
  return Array.from(text(s)).filter(isHan).join('');
}

// 字型畫不出來的字 → 建議的寫法（修正訊息用）
const GLYPH_HINTS = { '𬦰': '爬', '𪜶': '怹」或「伊' };

function glyphHint(chars) {
  const tips = chars.filter((c) => GLYPH_HINTS[c]).map((c) => `「${c}」可以寫「${GLYPH_HINTS[c]}」`);
  return tips.length ? `（${tips.join('，')}）` : '';
}

/** where（「第 2 句「…」」「歌名「…」」）的文字有沒有字型畫不出來的字 → glyph 問題｜null */
function glyphIssue(where, value, line, field) {
  const bad = unrenderable(value);
  if (!bad.length) return null;
  const shown = bad.map((c) => `「${c}」`).join('');
  return issue('glyph', `${where}的${shown}在手機和投影幕上顯示不出來（字型沒有這個字），請換一個常用的字或換個說法${glyphHint(bad)}`,
    line, Object.assign({ chars: bad }, field ? { field } : {}));
}

/**
 * 給觀眾看的白話（翻譯、why、reference_note、詞卡的 why）：不雅詞（blockedInProse）與畫不出來的字
 * fields：[[名稱, 文字]]
 */
function proseIssues(fields, env) {
  const out = [];
  for (const [label, value] of fields) {
    const t = text(value);
    if (!t) continue;
    const bad = blockedInProse(t, env);
    if (bad) out.push(issue('blocked', `${label}有不適合給觀眾看的「${bad}」，請換一個說法`, null, { term: bad, field: label }));
    const g = glyphIssue(label, t, null, label);
    if (g) out.push(g);
  }
  return out;
}

/**
 * 最後一道關（api/duet.js 在 done 之前；原本的 api/spirit.js 2026-12-04 拿掉了；投影端存歌之前）：要給人看的每個欄位再看一次
 * 不雅詞與字型畫不出來的字 → 第一個有問題的欄位名稱｜null。
 * fields：[[名稱, 文字, 種類]]；種類 'lyric'（歌詞、歌名：文字模式）｜'prose'（白話：blockedInProse）｜'word'（送上茶山的詞：觀眾模式）
 */
function shownProblem(fields, env) {
  for (const [name, value, kind] of fields) {
    const t = text(value);
    if (!t) continue;
    const bad = kind === 'prose' ? blockedInProse(t, env) : blockedTerm(t, env, kind === 'word' ? { mode: 'visitor' } : undefined);
    if (bad || unrenderable(t).length) return name;
  }
  return null;
}

/** 個人的歌（原本 /api/spirit 的 result，2026-12-04 拿掉了）要給觀眾看的欄位（參考的老歌不算：篩歌時就挑過） */
function spiritShown(result) {
  const r = result || {};
  const song = r.song || {};
  return [
    ['title', song.title, 'lyric'],
    ...(song.lines || []).map((l, i) => [`line${i + 1}`, l && l.han, 'lyric']),
    ['translation', song.translation, 'prose'],
    ['why', r.why, 'prose'],
    ['note', r.reference && r.reference.note, 'prose'],
    ...(r.words || []).flatMap((w, i) => [[`word${i + 1}`, w && w.han, 'word'], [`word${i + 1}.mandarin`, w && w.mandarin, 'word'], [`word${i + 1}.why`, w && w.why, 'prose']]),
  ];
}

/** 對褒（/api/duet 的 result）要給觀眾看的欄位：mine、reply 的歌詞與白話 */
function duetShown(result) {
  const r = result || {};
  const out = [];
  for (const p of ['mine', 'reply']) {
    const st = r[p];
    if (!st) continue;
    (st.lines || []).forEach((l, i) => out.push([`${p}.line${i + 1}`, l && l.han, 'lyric']));
    out.push([`${p}.translation`, st.translation, 'prose']);
  }
  return out;
}

/** 一個問題；level 沒給就用 score.js 的預設等級 */
function issue(code, message, line, detail, level) {
  const out = { code, level: level || ISSUE_CODES[code].level };
  if (Number.isInteger(line)) out.line = line;
  out.detail = detail || {};
  out.message = message;
  return out;
}

/** 問題清單 → 檢查報告 { ok（沒有 fatal、quality）, errors, warnings, issues, …extra, score } */
function buildReport(issues, extra) {
  const msgs = (levels) => issues.filter((i) => levels.includes(i.level)).map((i) => i.message);
  const r = Object.assign({
    ok: !issues.some((i) => i.level === 'fatal' || i.level === 'quality'),
    errors: msgs(['fatal', 'quality']),
    warnings: msgs(['note']),
    issues,
  }, extra || {});
  r.score = estimateScore(r);
  return r;
}

// 每份資料只建一次「五字片段 → 原句」索引
const copyIndexes = new WeakMap();
function copyIndex(data) {
  if (!data || typeof data !== 'object') return new Map();
  if (copyIndexes.has(data)) return copyIndexes.get(data);
  const idx = new Map();
  for (const line of data.lines || []) {
    const chars = Array.from(line).filter(isHan);
    for (let i = 0; i + COPY_LEN <= chars.length; i++) {
      const w = chars.slice(i, i + COPY_LEN).join('');
      if (!idx.has(w)) idx.set(w, line);
    }
  }
  copyIndexes.set(data, idx);
  return idx;
}

/** 台羅整理成標準寫法、音節以空白分隔；不合法的音節原樣保留 */
function normalizeTailo(s) {
  return splitSyllables(s).map((x) => { const i = syllableInfo(x); return i ? i.syllable : x; }).join(' ');
}

/** split（「透早／上山／踏茶路」或 ['透早', '上山', '踏茶路']）→ 各段（去掉空白）；沒有寫回傳 null */
function splitParts(v) {
  const list = Array.isArray(v) ? v.filter((x) => typeof x === 'string') : typeof v === 'string' ? v.split(SPLIT_SEP) : [];
  const parts = list.map((x) => x.replace(/\s+/g, '')).filter(Boolean);
  return parts.length ? parts : null;
}

/** split 的各段（splitCore 的結果）合不合 2+2+3、接起來是不是這一句 → 'ok'｜'shape'｜'mismatch' */
function splitVerdict(cores, core) {
  if (cores.map((p) => Array.from(p).length).join() !== SPLIT_SIZES.join()) return 'shape';
  return cores.join('') === core.join('') ? 'ok' : 'mismatch';
}

/**
 * 一句的漢字 → [{ ch, pad }]；padding 時〔〕（）包起來的字是襯字，括號本身拿掉。
 * state：括號深度，split 的各段共用一份（括號可能跨過「／」）
 */
function tokensOf(han, padding, state) {
  const st = state || { depth: 0 };
  const out = [];
  for (const ch of Array.from(han)) {
    if (padding && PAD_OPEN.includes(ch)) { st.depth++; continue; }
    if (padding && PAD_CLOSE.includes(ch) && st.depth) { st.depth--; continue; }
    out.push({ ch, pad: st.depth > 0 });
  }
  return out;
}

/**
 * split 的各段 → 拿來比 2+2+3 的各段（只留漢字；padding 時襯字不算，括號規則和歌詞一樣）。
 * 整段都是襯字的（「（啊）／早起／上山／來挽茶」的「（啊）」）不算一段：襯字不參與 2+2+3
 */
function splitCore(parts, padding) {
  const state = { depth: 0 };
  return parts.map((p) => tokensOf(p, padding, state))
    .filter((toks) => !(padding && toks.every((t) => t.pad)))
    .map((toks) => toks.filter((t) => !t.pad && isHan(t.ch)).map((t) => t.ch).join(''));
}

/**
 * 一句的基本資料：字、襯字、音節、韻腳（最後一個不是襯字的字的音節）、聲調、split。
 * 一字一音節對不上時，韻腳取最後一個音節。
 */
function lineFacts(l, opts) {
  const o = opts || {};
  const han = text(l && l.han);
  const toks = tokensOf(han, o.padding);
  const chars = toks.map((t) => t.ch);
  const core = toks.filter((t) => !t.pad && isHan(t.ch)).map((t) => t.ch);
  // 一個漢字（含襯字）對一個音節；標點、空白這些非漢字字元由 chars 另外報，不佔音節
  const hanAt = chars.map((c, i) => (isHan(c) ? i : -1)).filter((i) => i >= 0);
  const syls = splitSyllables(l && l.tailo);
  const infos = syls.map(syllableInfo);
  const aligned = syls.length === hanAt.length;
  let lastIdx = toks.length - 1;
  while (lastIdx >= 0 && (toks[lastIdx].pad || !isHan(toks[lastIdx].ch))) lastIdx--;
  const k = aligned && lastIdx >= 0 ? hanAt.indexOf(lastIdx) : infos.length - 1;
  const last = k >= 0 ? infos[k] : null;
  const split = splitParts(l && l.split);
  return {
    han,
    toks,
    chars,
    core,
    hanAt,
    plain: toks.filter((t) => !t.pad).map((t) => t.ch).join(''),
    others: [...new Set(chars.filter((c) => !isHan(c)))],
    syls,
    infos,
    bad: syls.filter((s, i) => !infos[i]),
    aligned,
    rhyme: last ? last.rhyme : null,
    tone: last ? last.tone : null,
    lastChar: k >= 0 && k < hanAt.length ? chars[hanAt[k]] : null,
    lastSyllable: last ? last.syllable : null,
    split,
    splitCore: split ? splitCore(split, o.padding) : null,
  };
}

/** 華語詞（mandarinWords 的結果）以外還有沒有「不」：不要、不是已經算成華語詞，不再另外提醒 */
function hasStrayBu(plain, words) {
  return words.reduce((s, [w]) => s.split(w).join(''), plain).includes('不');
}

/** 一句的逐句檢查（字數、非漢字、一字一音節、合法台羅、華語詞、照抄、不雅詞、2+2+3、「不」、讀音表）→ 問題陣列 */
function lineIssues(f, n, ctx) {
  const data = ctx.data || {};
  const out = [];
  const { han } = f;
  if (f.others.length) {
    out.push(issue('chars', `第 ${n} 句「${han}」有漢字以外的字元（${f.others.map((c) => (/\s/.test(c) ? '空白' : `「${c}」`)).join('')}），只能寫七個漢字`, n));
  }
  const count = f.core.length;
  const loose = ctx.paddingLoose && count > LINE_CHARS && count <= PADDING_MAX;
  if (loose) out.push(issue('padding_maybe', `第 ${n} 句「${han}」是 ${count} 個字，可能有襯字（襯字放寬：8、9 個字只提醒）`, n, { count }));
  else if (count !== LINE_CHARS) out.push(issue('length', `第 ${n} 句「${han}」是 ${count} 個字，要剛好七個字`, n, { count }));

  if (!f.aligned) out.push(issue('tailo', `第 ${n} 句「${han}」的台羅有 ${f.syls.length} 個音節，漢字有 ${f.hanAt.length} 個，要一字一音節`, n));
  if (f.bad.length) out.push(issue('tailo', `第 ${n} 句台羅「${f.bad.join('」「')}」不是合法的台羅音節`, n));

  const words = mandarinWords(f.plain);
  for (const [w, tw] of words) {
    if (isMandarinWord(w)) out.push(issue('mandarin_word', `第 ${n} 句「${han}」用了華語詞「${w}」，台語說「${tw}」`, n, { word: w, tw }));
    else out.push(issue('mandarin_char', `第 ${n} 句「${han}」用了華語字「${w}」，台語寫「${tw}」比較道地（單字只提醒，不會退回）`, n, { word: w, tw }));
  }

  const idx = copyIndex(data);
  for (let i = 0; i + COPY_LEN <= f.core.length; i++) {
    const w = f.core.slice(i, i + COPY_LEN).join('');
    if (idx.has(w)) {
      out.push(issue('copy', `第 ${n} 句「${han}」和傳統歌「${idx.get(w)}」有連續五個字「${w}」相同，不要照抄，請自己寫`, n, { run: w, line: idx.get(w) }));
      break;
    }
  }
  const bad = blockedTerm(f.plain, ctx.env);
  if (bad) out.push(issue('blocked', `第 ${n} 句「${han}」有不適合在活動現場唱的「${bad}」，請換一個說法`, n, { term: bad }));
  const g = glyphIssue(`第 ${n} 句「${han}」`, han, n);
  if (g) out.push(g);

  if (!f.split) {
    if (ctx.requireSplit) out.push(issue('split', `第 ${n} 句沒有寫 split：要寫出 2+2+3 的切法，用「／」分開，例如「${SPLIT_EXAMPLE}」`, n));
    else out.push(issue('split_missing', `第 ${n} 句沒有提供切法，沒有檢查 2+2+3`, n));
  } else if (count === LINE_CHARS) {
    const shown = f.split.join('／');
    const v = splitVerdict(f.splitCore, f.core);
    if (v === 'shape') {
      out.push(issue('split', `第 ${n} 句的 split「${shown}」要切成 2／2／3 個字（前四個字兩兩成詞，後三個字是一個意思單位），例如「${SPLIT_EXAMPLE}」；照這個切法重寫這一句，或改正 split`, n, { split: f.split }));
    } else if (v === 'mismatch') {
      out.push(issue('split', `第 ${n} 句的 split「${shown}」接起來是「${f.splitCore.join('')}」，和歌詞「${f.core.join('')}」不一樣`, n, { split: f.split }));
    }
  }

  if (hasStrayBu(f.plain, words)) out.push(issue('mandarin_char', `第 ${n} 句用了「不」，台語通常說「毋」「袂」「無」`, n, { word: '不', tw: '毋、袂、無' }));
  if (f.aligned && !f.bad.length) {
    const readings = data.readings || {};
    f.hanAt.forEach((j, k) => {
      const c = f.chars[j];
      const known = Object.prototype.hasOwnProperty.call(readings, c) ? readings[c] : null;
      const syl = f.infos[k].syllable;
      if (!known) out.push(issue('reading', `第 ${n} 句「${c}」讀音表裡沒有這個字（寫 ${syl}），請確認讀音`, n, { char: c, syllable: syl }));
      else if (!known.includes(syl)) out.push(issue('reading', `第 ${n} 句「${c}」寫 ${syl}，讀音表裡是 ${known.join('、')}`, n, { char: c, syllable: syl, readings: known }));
    });
  }
  return out;
}

/** 全首的華語詞：三個以上每一個都是 fatal（骨架錯），一、兩個是 quality */
function levelMandarin(issues) {
  const words = issues.filter((i) => i.code === 'mandarin_word');
  if (words.length >= MANDARIN_FATAL) for (const i of words) { i.level = 'fatal'; i.detail.total = words.length; }
}

/** 第 i 句（0 起算）該用的聲調（第 1 句不限：null） */
function tonesFor(i) {
  return rr.tonesOf(rr.toneRuleOf(i));
}

/**
 * 押韻不完整時要改的句子（0 起算）→ [{ line, target（要改押的押韻類）, anchor（當基準的句子）, pair（照前二後二改） }]
 * 平常照最大的一組改成四句同韻；前二後二要改的句子比較少時（例如 e、e、a、b 只要改第 4 句）照前二後二改
 */
function rhymeMisses(g) {
  const all = g.off.map((i) => ({ line: i, target: g.target, anchor: g.anchor, pair: false }));
  if (g.unknown.length) return all;
  const c = g.classes;
  const pairs = [[0, 1], [2, 3]].filter(([a, b]) => c[a] !== c[b]).map(([a, b]) => ({ line: b, target: c[a], anchor: a, pair: true }));
  return pairs.length < all.length ? pairs : all;
}

// rhyme 'four'（投影幕的歌合格但前二後二、請精靈改成四句同韻時）押韻不完整時加在修正訊息裡
const FOUR_ONLY_HINT = '（要四句押同一個韻）';

/** 照前二後二改時的說明（rhymeMisses 的 pair）：另一對已經押了才說「已經押」，不然兩對都要改 */
function pairHint(g, m) {
  const other = m.line === 1 ? 2 : 0;
  if (g.classes[other] !== g.classes[other + 1]) return '（前二後二：第 1、2 句押同一個韻、第 3、4 句押同一個韻）';
  return `（前二後二：第 ${other + 1}、${other + 2} 句已經押 ${g.classes[other]}，第 ${m.anchor + 1}、${m.line + 1} 句押同一個韻就好）`;
}

/**
 * 押韻與句尾聲調（剛好四句才判）→
 * { issues, rhyme（押韻類；前二後二是第 1、2 句的）, rhymeCount（同一類最多幾句）, rhymePattern（rhyme-rules.js 的韻式）,
 *   rhymeComplete（四句同韻或前二後二）, rhymingLines（押在韻式裡的句子，1 起算）, toneOk（第 2–4 句的句尾聲調都合講義的建議；只提醒，不算分） }
 * 押韻不完整是 rhyme_3（剛好三句同韻）或 rhyme_lt3；句尾聲調只提醒（note）。
 * mode 'none'：不判押韻與聲調，只算韻式（預估分數照評分標準算）
 * mode 'four'：只有四句同韻（AAAA）算押韻完整；前二後二也照最大的一組改成四句同韻
 *   （投影幕的歌合格但前二後二時，compose.js 的 upgradeRepairs 拿它寫「改成四句同韻」的修正訊息）
 */
function rhymeIssues(facts, data, mode) {
  const out = [];
  const g = facts.length === 4 ? rr.rhymeGroups(facts.map((f) => f.rhyme)) : null;
  const empty = { issues: out, rhyme: null, rhymeCount: null, rhymePattern: null, rhymeComplete: false, rhymingLines: [], toneOk: null };
  if (!g) return empty;
  const four = mode === 'four';
  const complete = four ? g.pattern === 'AAAA' : g.complete;
  const rhyming = complete ? [0, 1, 2, 3] : (four ? g.lines : g.rhyming);
  const shape = { rhymeCount: g.count, rhymePattern: g.pattern, rhymeComplete: complete, rhymingLines: rhyming.map((i) => i + 1) };
  if (mode === 'none') return Object.assign(empty, shape);

  const code = g.count >= 3 ? 'rhyme_3' : 'rhyme_lt3';
  let misses = [];
  if (!complete) misses = four ? g.off.map((i) => ({ line: i, target: g.target, anchor: g.anchor, pair: false })) : rhymeMisses(g);
  for (const m of misses) {
    const f = facts[m.line];
    const why = rr.whyNot(f.rhyme, m.target);
    const msg = `第 ${m.line + 1} 句韻腳是 ${f.rhyme}，和第 ${m.anchor + 1} 句的 ${m.target} 不押韻${why ? `（${why}）` : ''}${m.pair ? pairHint(g, m) : ''}${four ? FOUR_ONLY_HINT : ''}${rindex.hint(data, m.target, null)}`; // 句尾聲調不寫進寫歌的指示（只在評分時看），建議字不分聲調
    out.push(issue(code, msg, m.line + 1, { rhyme: f.rhyme, target: m.target, anchor: m.anchor + 1, count: g.count, pattern: g.pattern }));
  }

  let toneOk = true;
  for (const i of [1, 2, 3]) {
    const f = facts[i];
    const fits = rr.toneFits(f.tone, i);
    if (fits === null) { if (toneOk) toneOk = null; continue; }
    if (fits) continue;
    toneOk = false;
    if (misses.some((m) => m.line === i)) continue;
    const tones = tonesFor(i);
    const want = rr.toneRuleOf(i) === 'high' ? `第 2、4 句的句尾用起懸調（${rr.toneText(tones)}）` : `第 3 句的句尾用仄聲（${rr.toneText(tones)}）`;
    out.push(issue(i === 2 ? 'tone_3' : 'tone_2_4', `第 ${i + 1} 句句尾「${f.lastChar || ''}」${f.lastSyllable || ''} 是第 ${f.tone} 聲；講義建議${want}（只提醒，不會退回）`, i + 1, { tone: f.tone, tones }));
  }
  return Object.assign({ issues: out, rhyme: g.target, toneOk }, shape);
}

// 報告裡跟著押韻走的欄位。拿掉幾個 issue 重算報告（buildReport）時要整組帶著，只帶 rhymeCount 會分不出前二後二
const RHYME_FIELDS = ['rhyme', 'rhymeCount', 'rhymePattern', 'rhymeComplete', 'rhymingLines', 'toneOk'];
function rhymeFields(p) {
  return Object.fromEntries(RHYME_FIELDS.map((k) => [k, p[k]]));
}

/**
 * 歌詞的檢查（句數、逐句、押韻、聲調）→ { issues, facts, …rhymeIssues 的押韻欄位 }
 * ctx：見 checkSong
 */
function lyricParts(lines, ctx) {
  const c = ctx || {};
  const list = Array.isArray(lines) ? lines : [];
  const issues = [];
  if (list.length !== 4) issues.push(issue('length', `歌要剛好四句，這次是 ${list.length} 句`, null, { count: list.length }));
  const facts = list.map((l) => lineFacts(l, c));
  facts.forEach((f, i) => issues.push(...lineIssues(f, i + 1, c)));
  levelMandarin(issues);
  const rh = rhymeIssues(facts, c.data, c.rhyme);
  issues.push(...rh.issues);
  return Object.assign({ issues, facts }, rhymeFields(rh));
}

/**
 * 只檢查四句歌詞（不看歌名、words、reference_id）→ 檢查報告（同 checkSong）。
 * ctx：同 checkSong，另外 rhyme：'none' 時不判押韻與聲調（實驗室「自由實驗」不要求押韻時）
 */
function checkLyrics(lines, ctx) {
  const p = lyricParts(lines, ctx);
  return buildReport(p.issues, rhymeFields(p));
}

/**
 * 只做逐句的檢查（和 checkSong 每一句的檢查一樣：字數、非漢字、一字一音節、合法台羅、華語詞、照抄、不雅詞、2+2+3、「不」、讀音表），
 * 不檢查句數、押韻與歌名 → { errors, warnings, issues, rhymes（每句最後一個音節的韻，算不出為 null）, tones }。
 * ctx 同 checkSong
 */
function checkLines(lines, ctx) {
  const c = ctx || {};
  const facts = (Array.isArray(lines) ? lines : []).map((l) => lineFacts(l, c));
  const issues = [];
  facts.forEach((f, i) => issues.push(...lineIssues(f, i + 1, c)));
  levelMandarin(issues);
  const r = buildReport(issues);
  return { errors: r.errors, warnings: r.warnings, issues, rhymes: facts.map((f) => f.rhyme), tones: facts.map((f) => f.tone) };
}

function titleIssues(title, env) {
  const t = text(title);
  const out = mandarinWords(t).map(([m, tw]) => (isMandarinWord(m)
    ? issue('mandarin_title', `歌名「${t}」用了華語詞「${m}」，台語說「${tw}」`, null, { word: m, tw })
    : issue('mandarin_char', `歌名「${t}」用了華語字「${m}」，台語寫「${tw}」比較道地（單字只提醒，不會退回）`, null, { word: m, tw })));
  const bad = blockedTerm(t, env);
  if (bad) out.push(issue('blocked', `歌名「${t}」有不適合在活動現場唱的「${bad}」，請換一個歌名`, null, { term: bad }));
  const g = glyphIssue(`歌名「${t}」`, t);
  if (g) out.push(g);
  return out;
}

/** 詞卡和送上茶山時一樣看漢字與華語意思（觀眾模式；api/word.js 會擋的詞，手機上就送不出去），也看畫不出來的字 */
function blockedWordIssues(words, env) {
  const out = [];
  words.forEach((w, i) => {
    const han = text(w && w.han);
    const mandarin = text(w && w.mandarin);
    const g = glyphIssue(`words 第 ${i + 1} 個「${han}」`, han + mandarin);
    if (g) out.push(g);
    const inHan = blockedTerm(han, env, { mode: 'visitor' });
    const bad = inHan || blockedTerm({ mandarin }, env, { mode: 'visitor' });
    if (!bad) return;
    const where = inHan ? '' : `的華語意思「${mandarin}」`;
    out.push(issue('blocked', `words 第 ${i + 1} 個「${han}」${where}有不適合的「${bad}」，送不上茶山，請換一個`, null, { term: bad, word: i + 1 }));
  });
  return out;
}

function wordIssues(words) {
  const out = [];
  const bad = (msg) => out.push(issue('words', msg));
  if (words.length !== 3) bad(`words 要剛好 3 個，這次是 ${words.length} 個`);
  const seen = new Set();
  words.forEach((w, i) => {
    const han = text(w && w.han);
    const chars = Array.from(han);
    const label = `words 第 ${i + 1} 個「${han}」`;
    if (!chars.length || chars.length > 2 || chars.some((c) => !isHan(c))) bad(`${label}要是 1–2 個漢字`);
    if (han && seen.has(han)) bad(`${label}重複了，三個詞要不同`);
    seen.add(han);
    const tailo = text(w && w.tailo);
    const syls = splitSyllables(tailo);
    if (syls.length !== chars.length) bad(`${label}的台羅「${tailo}」有 ${syls.length} 個音節，要和字數一樣`);
    else if (syls.some((s) => !syllableInfo(s))) bad(`${label}的台羅「${tailo}」不是合法的台羅`);
    // 送給觀眾的詞：單字的華語字也不行
    for (const [m, tw] of mandarinWords(han)) bad(`${label}是華語詞「${m}」，台語說「${tw}」`);
    if (!text(w && w.mandarin) || !text(w && w.why)) bad(`${label}缺少華語意思或說明`);
  });
  return out;
}

/**
 * 檢查精靈的整份回答 →
 * { ok, errors, warnings, issues, rhyme（押韻類）, rhymeCount, rhymePattern, rhymeComplete, rhymingLines, toneOk, score }
 *   ok：沒有 fatal、quality；score：score.js 的 estimateScore（接不接受看 score.js 的 acceptable）
 * ctx：{ data（lib/spirit/data.json）, candidateIds（這次候選歌的 id）,
 *        lyricsOnly（true：只檢查歌詞與歌名，不要求 words、reference_id、翻譯與說明；精靈實驗室手打歌詞用）,
 *        requireSplit（true：每句一定要有 split，沒有就是 fatal；精靈寫的歌都要給 true。沒給時沒有 split 只提醒）,
 *        padding（true：〔〕（）包起來的字是襯字，不算字數、不參與 2+2+3；實驗室「檢查」用）,
 *        paddingLoose（true：8、9 個字的句子只提醒「可能有襯字」；實驗室「襯字放寬」）,
 *        rhyme（'none'：不判押韻與聲調；'four'：只有四句同韻算押韻完整，前二後二也要改）,
 *        env（不雅詞名單另外加的詞 SPIRIT_BLOCKED_WORDS 從這裡讀；預設 process.env） }
 * 歌詞、歌名、詞卡碰到不雅詞名單是 blocked（格式錯）。翻譯、why、reference_note、詞卡的 why 用白話的規則（blockedInProse：
 * 「想得要死」這類單字不擋，詞照擋）。任何一處有字型畫不出來的字是 glyph（格式錯）
 */
function checkSong(out, ctx) {
  const c = ctx || {};
  const o = out && typeof out === 'object' ? out : {};
  const song = o.song && typeof o.song === 'object' ? o.song : {};
  const p = lyricParts(Array.isArray(song.lines) ? song.lines : [], c);
  const issues = p.issues;
  issues.push(...titleIssues(song.title, c.env));
  const extra = rhymeFields(p);
  if (c.lyricsOnly) return buildReport(issues, extra);
  const words = Array.isArray(o.words) ? o.words : [];
  issues.push(...wordIssues(words), ...blockedWordIssues(words, c.env));
  issues.push(...proseIssues([['白話翻譯', song.translation], ['why', o.why], ['reference_note', o.reference_note],
    ...words.map((w, i) => [`words 第 ${i + 1} 個的 why`, w && w.why])], c.env));

  const ids = new Set(c.candidateIds || []);
  if (!ids.has(o.reference_id)) {
    issues.push(issue('reference', `reference_id「${o.reference_id == null ? '' : o.reference_id}」不在這次的候選歌裡，請從候選歌挑一首`));
  }
  const missing = [['歌名', song.title], ['白話翻譯', song.translation], ['why', o.why], ['reference_note', o.reference_note]]
    .filter(([, v]) => !text(v)).map(([k]) => k);
  if (missing.length) issues.push(issue('missing', `缺少${missing.join('、')}`, null, { fields: missing }));
  return buildReport(issues, extra);
}

/* ---------- 逐句分析（精靈實驗室用；不影響 checkSong） ---------- */

// 每份資料只建一次：資料庫每一句（只留漢字，和照抄檢查一樣）＋它在參考歌裡的出處
const copySources = new WeakMap();
function copySourceList(data) {
  if (!data || typeof data !== 'object') return [];
  if (copySources.has(data)) return copySources.get(data);
  const where = new Map();
  for (const s of data.songs || []) {
    (s.stanzas || []).forEach((st, si) => st.forEach((l, li) => {
      const key = l.core || l.han;
      if (key && !where.has(key)) where.set(key, { id: s.id, title: s.title, region: s.region, stanza: si + 1, line: li + 1 });
    }));
  }
  const list = (data.lines || []).map((line) => ({ line, chars: Array.from(line).filter(isHan), source: where.get(line) || null }));
  copySources.set(data, list);
  return list;
}

/** 兩串字的最長連續相同片段 → { length, start（在 b 裡的位置） } */
function commonRun(a, b) {
  let best = 0;
  let end = 0;
  let prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) { best = cur[j]; end = j; }
      }
    }
    prev = cur;
  }
  return { length: best, start: end - best };
}

/**
 * 一句歌詞（只看漢字）和資料庫哪一句最像 → { length, text, line, source } | null
 * length ≥ COPY_LEN 時 checkSong 會判成照抄；source 是參考歌的出處（不在參考歌庫的句子為 null）
 */
function longestCopy(han, data) {
  const core = Array.from(text(han)).filter(isHan);
  let best = null;
  for (const e of copySourceList(data)) {
    const r = commonRun(e.chars, core);
    if (r.length && (!best || r.length > best.length)) {
      best = { length: r.length, text: core.slice(r.start, r.start + r.length).join(''), line: e.line, source: e.source };
    }
  }
  return best;
}

/**
 * 一句的逐字分析（和 checkSong 用同樣的規則）：
 * { han, tailo, cells: [{ char, han, padding, syllable, valid, rhyme, rhymeClass, tone, readings, reading }],
 *   charCount, hanCount（不含襯字）, paddingCount, syllableCount, invalid, rhyme, rhymeClass, tone（句尾的聲調）,
 *   mandarin, hasBu, unknownReadings, otherReadings, longest,
 *   split（寫的各段，原樣含襯字｜null）, splitCore（拿來比 2+2+3 的各段：只留漢字、去掉襯字｜null）,
 *   splitOk（true／false；沒有 split、或不是剛好七個字（不判）為 null） }
 * reading：'ok' 讀音表裡有這個讀音｜'other' 讀音表有這個字、但不是這個讀音｜'unknown' 讀音表沒有這個字｜null 對不上
 * opts：{ padding }（同 checkSong）
 */
function analyzeLine(l, data, opts) {
  const f = lineFacts(l, opts);
  const mandarin = mandarinWords(f.plain);
  const readings = (data && data.readings) || {};
  // 和 lineFacts 一樣，音節依序對到漢字，非漢字字元沒有音節；多出來的音節接在後面（char 為 null）
  const sylAt = new Map(f.hanAt.map((j, s) => [j, s]));
  const slots = f.chars.map((ch, j) => [j, sylAt.has(j) ? sylAt.get(j) : null]);
  for (let s = f.hanAt.length; s < f.syls.length; s++) slots.push([null, s]);
  const cells = slots.map(([j, s]) => {
    const ch = j === null ? null : f.chars[j];
    const raw = s !== null && s < f.syls.length ? f.syls[s] : null;
    const info = raw ? f.infos[s] : null;
    const isH = ch !== null && isHan(ch);
    const known = isH && Object.prototype.hasOwnProperty.call(readings, ch) ? readings[ch] : null;
    let reading = null;
    if (isH && info) reading = !known ? 'unknown' : known.includes(info.syllable) ? 'ok' : 'other';
    return {
      char: ch, han: isH, padding: Boolean(j !== null && f.toks[j].pad),
      syllable: info ? info.syllable : raw, valid: raw === null ? null : Boolean(info),
      rhyme: info ? info.rhyme : null, rhymeClass: info ? rr.rhymeClass(info.rhyme) : null, tone: info ? info.tone : null,
      readings: known, reading,
    };
  });
  return {
    han: f.han,
    tailo: text(l && l.tailo),
    cells,
    charCount: f.chars.length,
    hanCount: f.core.length,
    paddingCount: f.toks.filter((t) => t.pad && isHan(t.ch)).length,
    syllableCount: f.syls.length,
    invalid: f.bad,
    rhyme: f.rhyme,
    rhymeClass: rr.rhymeClass(f.rhyme),
    tone: f.tone,
    mandarin,
    hasBu: hasStrayBu(f.plain, mandarin),
    unknownReadings: cells.filter((c) => c.reading === 'unknown').map((c) => c.char),
    otherReadings: cells.filter((c) => c.reading === 'other').map((c) => ({ char: c.char, syllable: c.syllable, readings: c.readings })),
    longest: longestCopy(f.core.join(''), data),
    split: f.split,
    splitCore: f.splitCore,
    // 和 checkSong 一樣：不是剛好七個字的句子不判 2+2+3（字數另外報）
    splitOk: f.split && f.core.length === LINE_CHARS ? splitVerdict(f.splitCore, f.core) === 'ok' : null,
  };
}

/**
 * 整首的逐句分析 →
 * { lines: [analyzeLine＋{ rhymesWithTarget, isAnchor, rhymesWithFirst, toneRule（'high'｜'low'｜null）, toneOk }],
 *   target（全首要押的押韻類，和 checkSong 的 rhyme 一樣；不是四句時為 null）, anchor（當基準的句號，1 起算）,
 *   rhymeCount（同一類最多幾句）, rhymePattern、rhymeComplete、rhymingLines（同 checkSong）,
 *   rhymingWithTarget（押 target 的句號，1 起算）, toneOk（第 2–4 句的聲調都合講義的建議）,
 *   firstRhyme, rhymingWithFirst（和第 1 句同一個押韻類的句號，只是參考） }
 * opts：{ padding }（同 checkSong）
 */
function analyzeSong(lines, data, opts) {
  const list = (Array.isArray(lines) ? lines : []).map((l) => analyzeLine(l, data, opts));
  const first = list.length ? list[0].rhyme : null;
  const firstCls = rr.rhymeClass(first);
  // 和 checkSong 一樣：剛好四句才判押韻與聲調
  const four = list.length === 4;
  const g = four ? rr.rhymeGroups(list.map((a) => a.rhyme)) : null;
  const target = g ? g.target : null;
  list.forEach((a, i) => {
    a.rhymesWithTarget = target && a.rhymeClass ? a.rhymeClass === target : null;
    a.isAnchor = Boolean(g && g.anchor === i);
    a.rhymesWithFirst = i === 0 ? null : Boolean(firstCls && a.rhymeClass === firstCls);
    a.toneRule = four ? rr.toneRuleOf(i) : null;
    a.toneOk = four ? rr.toneFits(a.tone, i) : null;
  });
  const tones = four ? list.slice(1).map((a) => a.toneOk) : [];
  return {
    lines: list,
    target,
    anchor: g ? g.anchor + 1 : null,
    rhymeCount: g ? g.count : null,
    rhymePattern: g ? g.pattern : null,
    rhymeComplete: Boolean(g && g.complete),
    rhymingLines: g ? g.rhyming.map((i) => i + 1) : [],
    rhymingWithTarget: list.map((a, i) => (a.rhymesWithTarget ? i + 1 : 0)).filter(Boolean),
    toneOk: !four ? null : tones.includes(false) ? false : tones.includes(null) ? null : true,
    firstRhyme: first,
    rhymingWithFirst: list.map((a, i) => (i > 0 && a.rhymesWithFirst ? i + 1 : 0)).filter(Boolean),
  };
}

/* ---------- 中央模式（投影端，lib/spirit/central.js）：觀眾的詞、和之前的中央歌重複 ---------- */

const CENTRAL_REPEAT = 20; // 和最近幾首中央歌比對
// 一首至少織進 10 個觀眾詞（2026-11-25 使用者：投影的歌裡觀眾詞的比例太低，至少要 10 個），最多 14 個（schema 的 u1–u14）。
// 詞不夠 10 個就全部用；詞太長、四句 28 個字塞不下時，照 centralTarget 少要幾個
const CENTRAL_MIN_USED = 10;
const CENTRAL_MAX_USED = 14;
// 觀眾詞最多占四句（28 字）裡的幾個字：centralTarget 照這個上限算最少要幾個詞
const CENTRAL_CHAR_BUDGET = 20;
const OFFERED_HINTS = 24;

/**
 * 一首至少幾個觀眾詞：環境變數 SPIRIT_CENTRAL_MIN_WORDS（1–CENTRAL_MAX_USED 的整數；現場覺得太難寫時工作人員可以調低）→ 預設 CENTRAL_MIN_USED
 */
function centralMinOf(env) {
  const raw = (env || process.env).SPIRIT_CENTRAL_MIN_WORDS;
  const s = String(raw == null ? '' : raw).trim();
  const n = /^\d+$/.test(s) ? Number(s) : NaN;
  return n >= 1 && n <= CENTRAL_MAX_USED ? n : CENTRAL_MIN_USED;
}

/**
 * 這一首最少要織進幾個觀眾詞：最多 min（預設 CENTRAL_MIN_USED；呼叫端照 centralMinOf 給）個。一定要用的詞先算，再從最短的詞往上加，
 * 加到觀眾詞的總字數會超過 CENTRAL_CHAR_BUDGET 就停。一定要用的詞都算進去；有詞時至少 1 個，沒有詞是 0。
 * words：可以用的詞（漢字）；required：一定要用的詞
 */
function centralTarget(words, required, min) {
  const goal = Number.isInteger(min) && min >= 1 ? Math.min(min, CENTRAL_MAX_USED) : CENTRAL_MIN_USED;
  const len = (w) => Array.from(hanOnly(w)).length || 1;
  const must = [...new Set((required || []).map(text).filter(Boolean))];
  const rest = [...new Set((words || []).map(text).filter(Boolean))].filter((w) => !must.includes(w)).sort((a, b) => len(a) - len(b));
  let n = Math.min(must.length, goal);
  let chars = must.slice(0, n).reduce((t, w) => t + len(w), 0);
  for (const w of rest) {
    if (n >= goal || chars + len(w) > CENTRAL_CHAR_BUDGET) break;
    n++;
    chars += len(w);
  }
  return n || (rest.length ? 1 : 0);
}

/**
 * 檢查中央模式的歌 → 檢查報告（同 checkSong）
 * out：{ song: { title, lines: [{ han, tailo, split }], translation }, used: [織進歌裡的觀眾詞] }
 * ctx：{ data, offered: [這次給精靈挑的詞（漢字）], history: [{ lines: [四句漢字] }]（新的在前，只看前 20 首）,
 *        required（選填：這次一定要寫進歌裡的詞，例如觀眾剛送來的；不在 offered 裡也算可以用的詞）,
 *        minUsed（選填，預設照 centralMinOf(env)；呼叫端照 centralTarget 給）, requireSplit、env、rhyme（同 checkSong） }
 * 格律、押韻、華語詞、照抄、不雅詞和個人的歌一樣（checkSong 的 lyricsOnly），另外：
 *   - used 要 minUsed–CENTRAL_MAX_USED 個不重複、都是 offered 裡的詞，而且原樣出現在某一句裡
 *   - required 的每一個詞都要原樣出現在某一句裡，也要填進 used
 *   - 第 1 句不得和最近 20 首的任何一句相同；其他句也不得和最近 20 首的任何一句完全相同
 */
function checkCentral(out, ctx) {
  const c = ctx || {};
  const base = checkSong(out, { data: c.data, lyricsOnly: true, requireSplit: c.requireSplit, env: c.env, rhyme: c.rhyme });
  const issues = base.issues.slice();
  const o = out && typeof out === 'object' ? out : {};
  const song = o.song && typeof o.song === 'object' ? o.song : {};
  const lines = (Array.isArray(song.lines) ? song.lines : []).map((l) => hanOnly(l && l.han));

  const required = [...new Set((c.required || []).map(text).filter(Boolean))];
  const offered = [...new Set([...required, ...(c.offered || []).map(text).filter(Boolean)])];
  const minUsed = Math.max(1, Math.min(c.minUsed == null ? centralMinOf(c.env) : c.minUsed, CENTRAL_MAX_USED));
  const used = (Array.isArray(o.used) ? o.used : []).map(text).filter(Boolean);
  const hint = offered.slice(0, OFFERED_HINTS).join('、');
  const range = minUsed === CENTRAL_MAX_USED ? `${minUsed}` : `${minUsed}–${CENTRAL_MAX_USED}`;
  if (used.length < minUsed || used.length > CENTRAL_MAX_USED) {
    issues.push(issue('used', `used 要填 ${range} 個織進歌裡的觀眾詞，這次是 ${used.length} 個；可以用的詞：${hint}`));
  }
  const seen = new Set();
  for (const w of used) {
    if (seen.has(w)) { issues.push(issue('used', `used 的「${w}」重複了，每個詞只填一次`)); continue; }
    seen.add(w);
    if (!offered.includes(w)) issues.push(issue('used', `used 的「${w}」不是觀眾送來的詞，只能從這些詞挑：${hint}`));
    else if (!lines.some((l) => l.includes(hanOnly(w)))) issues.push(issue('used', `used 的「${w}」沒有出現在歌詞裡，要把這個詞原樣寫進其中一句`));
  }
  // inLyrics：投影端寫失敗時只怪真的沒寫進歌詞的詞（lib/spirit/central.js 的 nextFail），只漏填 used 不算那個詞的錯
  for (const w of required) {
    if (!lines.some((l) => l.includes(hanOnly(w)))) issues.push(issue('used', `這次一定要用觀眾剛送來的「${w}」：把這個詞原樣寫進其中一句，也填進 used`, null, { required: w, inLyrics: false }));
    else if (!seen.has(w)) issues.push(issue('used', `「${w}」寫進歌裡了，used 也要填它`, null, { required: w, inLyrics: true }));
  }

  // 和最近 20 首中央歌比：句子 → 第幾首（1 是最近的）
  const past = new Map();
  (Array.isArray(c.history) ? c.history : []).slice(0, CENTRAL_REPEAT).forEach((h, i) => {
    for (const l of (h && Array.isArray(h.lines) ? h.lines : [])) {
      const k = hanOnly(typeof l === 'string' ? l : l && l.han);
      if (k && !past.has(k)) past.set(k, i + 1);
    }
  });
  lines.forEach((l, i) => {
    if (!l || !past.has(l)) return;
    if (i === 0) issues.push(issue('repeat', `第 1 句「${l}」和之前唱過的歌一模一樣，開頭要換新的景物或說法`, 1));
    else issues.push(issue('repeat', `第 ${i + 1} 句「${l}」和之前唱過的歌一模一樣，請換一句`, i + 1));
  });

  const missing = [['歌名', song.title], ['白話翻譯', song.translation]].filter(([, v]) => !text(v)).map(([k]) => k);
  if (missing.length) issues.push(issue('missing', `缺少${missing.join('、')}`, null, { fields: missing }));
  // 投影幕也顯示翻譯
  issues.push(...proseIssues([['白話翻譯', song.translation]], c.env));
  return buildReport(issues, rhymeFields(base));
}

module.exports = {
  FORBIDDEN, MANDARIN, VARIANTS, TAIWANESE_OK, MANDARIN_WORDS, MANDARIN_CHARS, MANDARIN_FATAL,
  COPY_LEN, LINE_CHARS, SPLIT_SIZES, SPLIT_EXAMPLE, PADDING_MAX,
  checkSong, checkLyrics, checkLines, buildReport, issue, glyphIssue, proseIssues, shownProblem, spiritShown, duetShown, normalizeTailo, mandarinWords, splitParts, RHYME_FIELDS, rhymeFields,
  longestCopy, analyzeLine, analyzeSong,
  CENTRAL_REPEAT, CENTRAL_MIN_USED, CENTRAL_MAX_USED, CENTRAL_CHAR_BUDGET, centralMinOf, centralTarget, checkCentral,
};
