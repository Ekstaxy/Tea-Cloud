/*
 * 硬規則分數：每首一筆（songMetrics），每個方法整體一筆（methodSummary），傳統歌一首一筆（lyricMetrics）。
 * 用 lib/spirit/check.js、lib/spirit/score.js（依評分標準預估的分數上限 rule_max）、lib/spirit/rhyme-rules.js（押韻類、句尾聲調）
 * 與 lib/spirit/data.json。
 */
'use strict';

const { normalizeTailo, checkLyrics, buildReport, rhymeFields } = require('../../lib/spirit/check.js');
const { LEVELS } = require('../../lib/spirit/score.js');
const rr = require('../../lib/spirit/rhyme-rules.js');
const { syllableInfo, splitSyllables } = require('../../lib/spirit/tailo-ext.js');

// Opus 5.5（每百萬 token，美元）。快取寫入：1 小時 TTL 是輸入的 2 倍、5 分鐘是 1.25 倍
const PRICE = { input: 4, output: 20, cache_read: 0.2, cache_write_1h: 8, cache_write_5m: 5 };

const ERROR_KINDS = ['length', 'rhyme', 'mandarin', 'copy', 'tailo', 'words', 'reference', 'other'];
const ERROR_NAMES = { length: '字數', rhyme: '押韻', mandarin: '華語詞', copy: '照抄', tailo: '台羅', words: 'words', reference: '參考歌', other: '其他' };

const HAN_RE = /^\p{Script=Han}$/u;
const OPENING_CHARS = 2;
const TRIGRAM = 3;
const SUBSTRING_MAX = 12;
const SCORES = [1, 2, 3, 4, 5];

function isHan(ch) {
  return HAN_RE.test(ch);
}
function hanChars(s) {
  return Array.from(typeof s === 'string' ? s : '').filter(isHan);
}

/** check.js 的錯誤訊息 → 種類。先拿掉「」裡引用的歌詞，免得歌詞裡的字干擾判斷 */
function errorKind(msg) {
  const m = String(msg).replace(/「[^」]*」/g, '「」');
  if (/^words/.test(m)) return 'words';
  if (/reference_id/.test(m)) return 'reference';
  if (/照抄|連續五個字/.test(m)) return 'copy';
  if (/華語詞/.test(m)) return 'mandarin';
  if (/韻腳|押韻/.test(m)) return 'rhyme';
  if (/台羅|音節/.test(m)) return 'tailo';
  if (/個字|四句|漢字以外/.test(m)) return 'length';
  return 'other';
}

function emptyCounts() {
  const o = {};
  for (const k of ERROR_KINDS) o[k] = 0;
  return o;
}

/** 單一音節的韻（和 check.js 一樣用 tailo-ext.js，泉腔 ir/er/ere 也算得出來） */
function rhymeOf(syl) {
  const info = syl ? syllableInfo(syl) : null;
  return info ? info.rhyme : null;
}

function syllablesOf(line) {
  return normalizeTailo(line && line.tailo ? String(line.tailo) : '').split(' ').filter(Boolean);
}

/**
 * 四句的句尾 → { rhymeCount（押韻類相同的最大一組的句數；前二後二也只有 2）, pattern（rhyme-rules.js 的韻式）,
 *   complete（押韻完整：四句同韻或前二後二）, fits: [第 1–4 句句尾聲調合不合講義的建議：true／false／null] }；
 * 不是四句回傳 null。第 1 句不限聲調，一律 null；讀不出聲調也是 null（不判）。聲調只是提醒，不算分
 */
function endings(lines) {
  if (!Array.isArray(lines) || lines.length !== 4) return null;
  const ends = lines.map((l) => {
    const s = splitSyllables(l && l.tailo);
    return s.length ? syllableInfo(s[s.length - 1]) : null;
  });
  const g = rr.rhymeGroups(ends.map((e) => (e ? e.rhyme : null)));
  return {
    rhymeCount: g ? g.count : null,
    pattern: g ? g.pattern : null,
    complete: Boolean(g && g.complete),
    fits: ends.map((e, i) => rr.toneFits(e ? e.tone : null, i)),
  };
}

function ratio(fit, n) {
  return { fit, n, rate: n ? fit / n : null };
}

/**
 * 很多首的句尾聲調合講義建議的比例 → { high（第 2、4 句在 1／5／8 聲）, low（第 3 句在 2／3／4／7 聲）, songs（三句都合） }，
 * 各是 { fit, n, rate }；讀不出聲調的句子不算進分母，整首有一句讀不出就不算進 songs
 */
function toneSummary(lineSets) {
  let hf = 0; let hn = 0; let lf = 0; let ln = 0; let sf = 0; let sn = 0;
  for (const lines of lineSets) {
    const e = endings(lines);
    if (!e) continue;
    for (const i of [1, 3]) if (e.fits[i] !== null) { hn++; if (e.fits[i]) hf++; }
    if (e.fits[2] !== null) { ln++; if (e.fits[2]) lf++; }
    const three = e.fits.slice(1);
    if (!three.includes(null)) { sn++; if (!three.includes(false)) sf++; }
  }
  return { high: ratio(hf, hn), low: ratio(lf, ln), songs: ratio(sf, sn) };
}

// 每份資料只建一次「資料庫歌詞的所有片段」
const substringSets = new WeakMap();
function substrings(data) {
  if (substringSets.has(data)) return substringSets.get(data);
  const set = new Set();
  for (const line of (data && data.lines) || []) {
    const c = hanChars(line);
    for (let i = 0; i < c.length; i++) {
      for (let k = 1; k <= SUBSTRING_MAX && i + k <= c.length; k++) set.add(c.slice(i, i + k).join(''));
    }
  }
  substringSets.set(data, set);
  return set;
}

/** 一句和資料庫任一句最長的連續相同字數 */
function lineOverlap(han, data) {
  const c = hanChars(han);
  const set = substrings(data);
  let best = 0;
  for (let i = 0; i < c.length; i++) {
    for (let k = best + 1; k <= SUBSTRING_MAX && i + k <= c.length; k++) {
      if (set.has(c.slice(i, i + k).join(''))) best = k;
      else break;
    }
  }
  return best;
}

/** 歌裡的字，讀音（台羅）在 data.readings 裡的比例；字數和音節數對不上的句子整句算不認得 */
function knownReadingRatio(lines, data) {
  const readings = (data && data.readings) || {};
  let known = 0;
  let total = 0;
  for (const l of lines) {
    const chars = Array.from(String((l && l.han) || '').trim());
    const syls = syllablesOf(l);
    const aligned = syls.length === chars.length;
    chars.forEach((c, k) => {
      if (!isHan(c)) return;
      total++;
      const list = Object.prototype.hasOwnProperty.call(readings, c) ? readings[c] : null;
      if (aligned && list && list.includes(syls[k])) known++;
    });
  }
  return total ? known / total : null;
}

function costOf(u) {
  const usage = u || {};
  const cc = usage.cache_creation || null;
  let write;
  if (cc && (cc.ephemeral_1h_input_tokens != null || cc.ephemeral_5m_input_tokens != null)) {
    write = (cc.ephemeral_1h_input_tokens || 0) * PRICE.cache_write_1h + (cc.ephemeral_5m_input_tokens || 0) * PRICE.cache_write_5m;
  } else {
    write = (usage.cache_creation_input_tokens || 0) * PRICE.cache_write_1h; // 不知道 TTL 時以較貴的 1 小時計
  }
  return ((usage.input_tokens || 0) * PRICE.input + (usage.output_tokens || 0) * PRICE.output +
    (usage.cache_read_input_tokens || 0) * PRICE.cache_read + write) / 1e6;
}

function sumUsage(usages) {
  const t = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cost_usd: 0 };
  for (const u of usages) {
    if (!u) continue;
    t.input_tokens += u.input_tokens || 0;
    t.output_tokens += u.output_tokens || 0;
    t.cache_read_input_tokens += u.cache_read_input_tokens || 0;
    t.cache_creation_input_tokens += u.cache_creation_input_tokens || 0;
    t.cost_usd += costOf(u);
  }
  return t;
}

function songLines(output) {
  const lines = output && output.song && Array.isArray(output.song.lines) ? output.song.lines : null;
  return lines && lines.length ? lines : null;
}

/** issues → { 代碼: 次數 } */
function countCodes(issues, into) {
  const o = into || {};
  for (const i of issues || []) o[i.code] = (o[i.code] || 0) + 1;
  return o;
}

function addCounts(into, from) {
  for (const [k, v] of Object.entries(from || {})) into[k] = (into[k] || 0) + v;
  return into;
}

/**
 * 檢查報告的預估分數 → { rule_max, rule_reasons, levels（各等級的問題數）, mandarin_words（華語詞數）,
 * rule_blocked（格式錯的名稱：不算分，但擋接受） }
 */
function ruleOf(report) {
  const s = report && report.score;
  if (!s) return { rule_max: null, rule_reasons: [], levels: null, mandarin_words: null, rule_blocked: [] };
  return { rule_max: s.max, rule_reasons: s.reasons, levels: s.counts, mandarin_words: s.mandarinWords, rule_blocked: s.blocked || [] };
}

/**
 * 紀錄交出的那次嘗試（generate.js 的 attempt：通過或接受得了的那一次；沒通過時是留給評審看的最後一版）。
 * 改版前的紀錄沒有 attempt，那時交出的就是最後一個有歌詞的版本
 */
function pickedAttempt(rec) {
  const attempts = (rec && rec.attempts) || [];
  if (Number.isInteger(rec && rec.attempt)) return attempts.find((a) => a.attempt === rec.attempt) || null;
  return attempts.slice().reverse().find((a) => a.output) || null;
}

/**
 * 押韻完不完整（四句同韻或前二後二）與韻式：取自檢查報告的 score（estimateScore 的 rhymeComplete、rhymePattern）；
 * 改版前的紀錄沒有這兩欄，就照句尾的韻（endings）算
 */
function rhymeShape(report, e) {
  const s = report && report.score;
  if (s && typeof s.rhymeComplete === 'boolean') return { rhyme_pattern: s.rhymePattern == null ? null : s.rhymePattern, rhyme_complete: s.rhymeComplete };
  return { rhyme_pattern: e ? e.pattern : null, rhyme_complete: e ? e.complete : false };
}

/** 一首（generate.js 的紀錄）→ 硬規則分數。rule_max、各等級問題數、押韻完不完整取自交出的那次嘗試（pickedAttempt） */
function songMetrics(rec, data) {
  const attempts = rec.attempts || [];
  const errors = emptyCounts();
  const attemptCodes = {};
  let waived = 0;
  for (const a of attempts) {
    for (const e of a.errors || []) errors[errorKind(e)]++;
    countCodes(a.issues, attemptCodes);
    waived += (a.waived || []).length;
  }
  const picked = pickedAttempt(rec);
  const lines = songLines(rec.output);
  const first = attempts[0];
  const m = Object.assign({
    pass_first: !!first && (first.step ? first.step === 'pass' : first.ok === true),
    attempts: attempts.length,
    passed: rec.passed === true,
    accepted: rec.accepted === true,
    errors,
    issue_codes: countCodes(picked && picked.issues),
    attempt_codes: attemptCodes,
    copy_waived: waived,
    rhyme_count: null,
    rhyme_pattern: null,
    rhyme_complete: null,
    tone_fits: null,
    known_reading_ratio: null,
    max_overlap: null,
    latency_ms: rec.latency_ms || 0,
  }, ruleOf(picked));
  if (lines) {
    const e = endings(lines);
    m.rhyme_count = e ? e.rhymeCount : null;
    Object.assign(m, rhymeShape(picked, e));
    m.tone_fits = e ? e.fits : null;
    m.known_reading_ratio = knownReadingRatio(lines, data);
    m.max_overlap = Math.max(0, ...lines.map((l) => lineOverlap(l && l.han, data)));
  }
  Object.assign(m, sumUsage(attempts.map((a) => a.usage)));
  return m;
}

/**
 * 傳統歌對照組的四句 → 和 songMetrics 同名的欄位：rule_max（checkLyrics 的預估分數）、issue_codes、押韻句數、韻式、
 * 押韻完不完整、句尾聲調。傳統歌沒有 2+2+3 的切法，程式不判 2+2+3（只記 note）；它本來就在資料庫裡，照抄檢查也不算。
 * 拿掉照抄重算報告時押韻欄位整組帶著（rhymeFields），前二後二才不會被當成只押兩句
 */
function lyricMetrics(lines, data) {
  const checked = checkLyrics(lines, { data });
  const report = buildReport(checked.issues.filter((i) => i.code !== 'copy'), rhymeFields(checked));
  const e = endings(lines);
  return Object.assign({
    issue_codes: countCodes(report.issues),
    rhyme_count: e ? e.rhymeCount : null,
    tone_fits: e ? e.fits : null,
  }, rhymeShape(report, e), ruleOf(report));
}

function mean(xs) {
  const v = xs.filter((x) => typeof x === 'number' && !Number.isNaN(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** 平均與標準誤（樣本標準差 / √n） */
function meanSe(xs) {
  const v = xs.filter((x) => typeof x === 'number' && !Number.isNaN(x));
  const n = v.length;
  if (!n) return { mean: null, se: null, n: 0 };
  const mu = v.reduce((a, b) => a + b, 0) / n;
  if (n < 2) return { mean: mu, se: null, n };
  const variance = v.reduce((a, b) => a + (b - mu) * (b - mu), 0) / (n - 1);
  return { mean: mu, se: Math.sqrt(variance / n), n };
}

function rate(bools) {
  const v = bools.filter((b) => typeof b === 'boolean');
  return v.length ? v.filter(Boolean).length / v.length : null;
}

/**
 * 分數（1–5 的整數）→ 使用者評分標準文件的那幾欄：
 * { n, mean, se, usable（≥4 的首數）, five, one, dist: { 1–5: 首數 } }
 */
function scoreStats(scores) {
  const v = scores.filter((x) => SCORES.includes(x));
  const dist = Object.fromEntries(SCORES.map((s) => [s, v.filter((x) => x === s).length]));
  const ms = meanSe(v);
  return { n: v.length, mean: ms.mean, se: ms.se, usable: v.filter((x) => x >= 4).length, five: dist[5], one: dist[1], dist };
}

/** 多樣性：第一句有幾種不同開頭（前兩字）、在兩首以上出現的三字詞有幾個 */
function diversity(outputs) {
  const openings = new Set();
  const seenIn = new Map();
  let songs = 0;
  outputs.forEach((out) => {
    const lines = songLines(out);
    if (!lines) return;
    songs++;
    openings.add(hanChars(lines[0] && lines[0].han).slice(0, OPENING_CHARS).join(''));
    const mine = new Set();
    for (const l of lines) {
      const c = hanChars(l && l.han);
      for (let i = 0; i + TRIGRAM <= c.length; i++) mine.add(c.slice(i, i + TRIGRAM).join(''));
    }
    for (const g of mine) seenIn.set(g, (seenIn.get(g) || 0) + 1);
  });
  const repeated = [...seenIn.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]);
  return { songs, distinct_openings: openings.size, repeated_trigrams: repeated.length, top_repeated: repeated.slice(0, 5) };
}

/** 一個方法的所有紀錄 → 整體的硬規則分數 */
function methodSummary(recs, data) {
  const ms = recs.map((r) => songMetrics(r, data));
  const errors = emptyCounts();
  for (const m of ms) for (const k of ERROR_KINDS) errors[k] += m.errors[k];
  const levels = Object.fromEntries(LEVELS.map((l) => [l, ms.reduce((a, m) => a + ((m.levels && m.levels[l]) || 0), 0)]));
  return {
    count: recs.length,
    with_output: recs.filter((r) => songLines(r.output)).length,
    pass_rate: rate(ms.map((m) => m.passed)),
    accepted: ms.filter((m) => m.accepted).length,
    pass_first_rate: rate(ms.map((m) => m.pass_first)),
    attempts: mean(ms.map((m) => m.attempts)),
    rule: scoreStats(ms.map((m) => m.rule_max)),
    blocked: ms.filter((m) => m.rule_blocked.length).length,
    levels,
    issue_codes: ms.reduce((a, m) => addCounts(a, m.issue_codes), {}),
    attempt_codes: ms.reduce((a, m) => addCounts(a, m.attempt_codes), {}),
    rhyme_complete: rate(ms.map((m) => m.rhyme_complete)),
    tone: toneSummary(recs.map((r) => songLines(r.output)).filter(Boolean)),
    known_reading_ratio: mean(ms.map((m) => m.known_reading_ratio)),
    max_overlap_mean: mean(ms.map((m) => m.max_overlap)),
    max_overlap_max: ms.some((m) => m.max_overlap != null) ? Math.max(...ms.filter((m) => m.max_overlap != null).map((m) => m.max_overlap)) : null,
    errors,
    copy_waived: ms.reduce((a, m) => a + m.copy_waived, 0),
    diversity: diversity(recs.map((r) => r.output)),
    latency_ms: mean(ms.map((m) => m.latency_ms)),
    input_tokens: mean(ms.map((m) => m.input_tokens)),
    output_tokens: mean(ms.map((m) => m.output_tokens)),
    cache_read_input_tokens: mean(ms.map((m) => m.cache_read_input_tokens)),
    cost_mean: mean(ms.map((m) => m.cost_usd)),
    cost_total: ms.reduce((a, m) => a + m.cost_usd, 0),
  };
}

module.exports = {
  PRICE, ERROR_KINDS, ERROR_NAMES, SCORES,
  errorKind, rhymeOf, endings, toneSummary, lineOverlap, knownReadingRatio, costOf, sumUsage,
  songMetrics, lyricMetrics, methodSummary, diversity, mean, meanSe, rate, scoreStats, songLines, pickedAttempt,
};
