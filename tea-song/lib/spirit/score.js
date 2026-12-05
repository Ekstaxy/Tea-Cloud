/*
 * 依「相褒歌評分標準（2026-10-28 版）」從檢查報告預估分數，以及生成流程每次檢查後「接不接受」。
 * 核心原則：分數看「要花多少工夫才能變堪用」，4 分＝堪用。
 * 程式只看得到硬規則；「語意怪」（最多 2 分）、「整句華語語法」（1 分）與「寫得較好」（5 分）要人或評審判斷。
 *
 * 問題的等級：
 *   fatal    骨架錯：一律 1 分。格式錯（歌名、台羅、照抄、不雅詞、words、參考歌、缺欄位…）：評分標準只評這一葩的歌詞，
 *            不算分，列在 blocked。兩種都不接受，要送回修正
 *   quality  一個、兩個華語詞，只押三句：扣分；有修正次數就送回修正
 *   note     只提醒，不送回、不扣分（句尾聲調、單字華語字、讀音表沒有的讀音、沒有提供切法…）
 *
 * 接受（acceptable）：沒有 fatal、預估至少 3 分、押韻完整（四句同韻或前二後二）。
 * 每次檢查後只要接受得了就直接交出，不再修正（速度要緊，3 分也一樣）。
 */
'use strict';

const { COMPLETE_PATTERNS } = require('./rhyme-rules.js');

const LEVELS = ['fatal', 'quality', 'note'];
// 這幾級要送回修正
const REPAIR_LEVELS = ['fatal', 'quality'];
// 接受的最低預估分數
const ACCEPT_MIN = 3;

// 程式與評審共用的評分表（照評分標準原文；4 分補上使用者的決定：前二後二也算四句都押）
const RUBRIC = [
  { score: 1, label: '一律 1 分', text: '骨架錯：沒照 2+2+3 構句／四句押韻不到三句／三個以上華語詞，或整句華語語法' },
  { score: 2, label: '最多 2 分', text: '兩個華語詞，或語意怪' },
  { score: 3, label: '最多 3 分', text: '一個華語詞，或只押三句' },
  { score: 4, label: '4 分', text: '以上都沒問題，四句都押（四句同韻，或前二後二）＝堪用的相褒歌' },
  { score: 5, label: '5 分', text: '寫得較好（例如起興、比喻、對答扣題）' },
];
const RUBRIC_NOTES = [
  '同一葩有兩項問題，再降一級',
  '單字寫成華語字（吃→食、不→毋）不扣分；兩字以上成詞才算華語詞',
  '教育部辭典有收，或標「臺華共同詞」的，不算華語詞',
  '押韻用台語音讀判斷；-h 入聲字跟同韻字算押；鼻化跟非鼻化算押；-iau 跟 -io 不押；同一個字押兩次不扣',
  '一句超過七字，照字面算破 2+2+3',
];
// 5 分的條件：程式判斷不了，要人看
const FIVE_POINT = ['起興', '比喻', '對答扣題'];

// 問題代碼 → { level（預設等級）, label（中文名）, format（不是這一葩歌詞的骨架：擋接受，但不算分） }。
// mandarin_word 一、兩個是 quality，三個以上是 fatal
const ISSUE_CODES = {
  length: { level: 'fatal', label: '字數或句數不對' },
  chars: { level: 'fatal', label: '有漢字以外的字元', format: true },
  split: { level: 'fatal', label: '沒照 2+2+3 構句' },
  split_missing: { level: 'note', label: '沒有提供切法' },
  tailo: { level: 'fatal', label: '台羅不對', format: true },
  rhyme_lt3: { level: 'fatal', label: '四句押韻不到三句' },
  rhyme_3: { level: 'quality', label: '只押三句' },
  mandarin_word: { level: 'quality', label: '華語詞' },
  mandarin_char: { level: 'note', label: '單字華語字' },
  mandarin_title: { level: 'fatal', label: '歌名用了華語詞', format: true },
  copy: { level: 'fatal', label: '和傳統歌連續五字相同', format: true },
  blocked: { level: 'fatal', label: '不適合的字詞', format: true },
  glyph: { level: 'fatal', label: '手機和投影幕顯示不出來的字', format: true },
  tone_2_4: { level: 'note', label: '句尾聲調和傳統不同（第 2、4 句）' },
  tone_3: { level: 'note', label: '句尾聲調和傳統不同（第 3 句）' },
  reading: { level: 'note', label: '讀音表裡沒有這個讀音' },
  padding_maybe: { level: 'note', label: '可能有襯字' },
  words: { level: 'fatal', label: 'words 不合格', format: true },
  reference: { level: 'fatal', label: '參考歌不對', format: true },
  missing: { level: 'fatal', label: '缺少欄位', format: true },
  used: { level: 'fatal', label: '觀眾的詞沒用好', format: true },
  repeat: { level: 'fatal', label: '和之前唱過的歌重複', format: true },
  blend: { level: 'fatal', label: '素材沒用上', format: true },
};
const ISSUE_LABELS = Object.fromEntries(Object.entries(ISSUE_CODES).map(([k, v]) => [k, v.label]));
// 韻式 → 押在一起的句數
const PATTERN_LINES = { AAAA: 4, AABB: 4, AAA: 3, ABAB: 2, ABBA: 2, AA: 2, none: 1 };

function isFormat(i) {
  return Boolean(ISSUE_CODES[i.code] && ISSUE_CODES[i.code].format);
}

function issuesOf(report) {
  if (Array.isArray(report)) return report;
  return report && Array.isArray(report.issues) ? report.issues : [];
}

function linesText(list) {
  const ns = [...new Set(list.map((i) => i.line).filter(Number.isInteger))].sort((a, b) => a - b);
  return ns.length ? `（第 ${ns.join('、')} 句）` : '';
}

/**
 * 押韻的狀況 → { pattern（韻式，算不出為 null）, complete（押韻完整）, lines（押在一起的句數，算不出為 null）,
 *   unread（報告說有判韻式、但一句韻腳都讀不出來） }
 * 報告有 rhymePattern 就用它（check.js、lab-free.js 都會給）；沒有時只看 issues 裡的押韻問題。
 * rhymeCount 是最大一組的句數，前二後二也只有 2，分不出 AABB 和 ABAB，所以不拿它判斷押韻完不完整
 */
function rhymeOf(report, issues) {
  const r = report && !Array.isArray(report) ? report : {};
  if (r.rhymePattern !== undefined) {
    const pattern = r.rhymePattern;
    // 報告自己說押韻不完整（投影幕的歌只收四句同韻：check.js 的 rhyme 'four'）時照它；前二後二這時算只押兩句
    const complete = r.rhymeComplete === false ? false : COMPLETE_PATTERNS.includes(pattern);
    const lines = pattern ? (!complete && pattern === 'AABB' ? 2 : PATTERN_LINES[pattern] || null) : null;
    return { pattern, complete, lines, unread: !pattern };
  }
  const lt3 = issues.find((i) => i.code === 'rhyme_lt3');
  if (lt3) return { pattern: null, complete: false, lines: Number.isInteger(lt3.detail && lt3.detail.count) ? lt3.detail.count : 2 };
  if (issues.some((i) => i.code === 'rhyme_3')) return { pattern: null, complete: false, lines: 3 };
  // 沒有押韻資訊、也沒有押韻問題：當成押韻沒問題
  return { pattern: null, complete: true, lines: null };
}

/**
 * 檢查報告（或 issues 陣列）→
 * { max（1–4）, reasons, needsJudge, blocked, counts: { fatal, quality, note }, mandarinWords, rhymeLines, rhymePattern, rhymeComplete }
 *   骨架錯（不是四句、某句不是七個漢字、沒照 2+2+3、押韻不到三句（四句的韻腳都讀不出來也算）、三個以上華語詞）→ 1；
 *   兩個華語詞 → 最多 2；一個華語詞、只押三句 → 最多 3；同一葩有兩項問題再降一級；都沒有、押韻完整 → 4。
 *   前二後二（AABB）和四句同韻一樣算押韻完整。句尾聲調、單字華語字不影響分數。
 *   needsJudge：程式判斷不了、還要人看的項目（max ≥ 2 時「語意」「整句華語語法」；max 4 時再加「5 分」）。
 *   blocked：格式錯（ISSUE_CODES 的 format）的名稱：不算分，但一樣擋接受（acceptable）。
 */
function estimateScore(report) {
  const issues = issuesOf(report);
  const counts = { fatal: 0, quality: 0, note: 0 };
  for (const i of issues) if (Object.prototype.hasOwnProperty.call(counts, i.level)) counts[i.level]++;
  const mandarinWords = issues.filter((i) => i.code === 'mandarin_word').length;
  const rhyme = rhymeOf(report, issues);
  const blocked = [...new Set(issues.filter((i) => i.level === 'fatal' && isFormat(i)).map((i) => ISSUE_LABELS[i.code]))];
  const base = { counts, mandarinWords, rhymeLines: rhyme.lines, rhymePattern: rhyme.pattern, rhymeComplete: rhyme.complete, blocked };

  const ones = new Map();
  const one = (code, list) => { if (!ones.has(code)) ones.set(code, []); ones.get(code).push(...list); };
  for (const i of issues) if (i.level === 'fatal' && !isFormat(i)) one(i.code, [i]);
  if (!rhyme.complete && rhyme.lines !== null && rhyme.lines < 3) one('rhyme_lt3', issues.filter((i) => i.code === 'rhyme_lt3'));
  // 剛好四句、韻腳卻一句都讀不出來：看不出有三句押韻，照評分標準算押韻不到三句（不是四句時句數已經是 1 分）
  const fourLines = !issues.some((i) => i.code === 'length' && !Number.isInteger(i.line));
  if (rhyme.unread && fourLines) one('rhyme_unread', []);
  if (mandarinWords >= 3) one('mandarin_word', []);
  if (ones.size) {
    const reasons = [...ones].map(([code, list]) => {
      if (code === 'rhyme_unread') return '讀不出韻腳，看不出有三句押韻：一律 1 分';
      const label = code === 'mandarin_word' ? `${mandarinWords} 個華語詞（三個以上）` : (ISSUE_LABELS[code] || '其他骨架問題');
      return `${label}${code === 'mandarin_word' ? '' : linesText(list)}：一律 1 分`;
    });
    return Object.assign({ max: 1, reasons, needsJudge: [] }, base);
  }

  const caps = [];
  if (mandarinWords === 2) caps.push([2, '兩個華語詞：最多 2 分']);
  if (mandarinWords === 1) caps.push([3, '一個華語詞：最多 3 分']);
  if (!rhyme.complete && rhyme.lines === 3) caps.push([3, '只押三句：最多 3 分']);
  // 之後新增的 quality 問題：至少當成一項扣到 3 分的問題
  for (const i of issues) {
    if (i.level === 'quality' && i.code !== 'mandarin_word' && i.code !== 'rhyme_3' && !isFormat(i)) caps.push([3, `${ISSUE_LABELS[i.code] || i.code}：最多 3 分`]);
  }
  const judge = ['語意', '整句華語語法'];
  if (!caps.length) {
    const how = rhyme.pattern === 'AABB' ? '前二後二' : '四句都押';
    return Object.assign({ max: 4, reasons: [`以上都沒問題，${how}：4 分（堪用）`], needsJudge: [...judge, '5 分'] }, base);
  }
  let max = Math.min(...caps.map((c) => c[0]));
  const reasons = caps.map((c) => c[1]);
  if (caps.length >= 2) {
    max = Math.max(1, max - 1);
    reasons.push('同一葩有兩項問題：再降一級');
  }
  return Object.assign({ max, reasons, needsJudge: max >= 2 ? judge : [] }, base);
}

/** 還有沒有要送回修正的問題（fatal、quality） */
function needsRepair(report) {
  return issuesOf(report).some((i) => REPAIR_LEVELS.includes(i.level));
}

/** 要送回修正的訊息：fatal 與 quality（句尾聲調等 note 不送） */
function repairList(report) {
  return issuesOf(report).filter((i) => REPAIR_LEVELS.includes(i.level)).map((i) => i.message);
}

/**
 * 接不接受：沒有 fatal（骨架錯、格式錯、不雅詞）、預估至少 ACCEPT_MIN 分、押韻完整（四句同韻或前二後二）。
 * opts.requireRhyme：false 時押韻不影響接不接受，分數也不看押韻（實驗室「不要求押韻」）
 */
function acceptable(report, opts) {
  const o = opts || {};
  const issues = issuesOf(report);
  if (issues.some((i) => i.level === 'fatal')) return false;
  if (o.requireRhyme === false) return estimateScore(issues.filter((i) => i.code !== 'rhyme_3')).max >= ACCEPT_MIN;
  const s = estimateScore(report);
  return s.rhymeComplete && s.max >= ACCEPT_MIN;
}

/**
 * 每次檢查之後下一步 → 'pass'（沒有要修的）｜'accept'（還有扣分的問題，但接受得了：直接交出，不再修）｜
 * 'repair'（接受不了，還能修）｜'fail'（接受不了，也不能再修）
 * opts：{ canRepair（還有修正次數與時間）, requireRhyme（同 acceptable） }
 */
function nextStep(report, opts) {
  const o = opts || {};
  if (acceptable(report, o)) return needsRepair(report) ? 'accept' : 'pass';
  return o.canRepair ? 'repair' : 'fail';
}

/** 報告 a 比 b 好：預估分數高的好，一樣高時 quality 問題少的好 */
function better(a, b) {
  const sa = a.score || estimateScore(a);
  const sb = b.score || estimateScore(b);
  if (sa.max !== sb.max) return sa.max > sb.max;
  return sa.counts.quality < sb.counts.quality;
}

/**
 * 到目前為止最好的可接受嘗試（修正時呼叫出錯、或修正把歌改壞時交出它）。
 * best：之前記住的 { report, … }（或 null）；cand：這次的 { report, … } → 新的 best（接受不了就不換；一樣好時換成後來的）
 * opts：同 acceptable
 */
function keepBest(best, cand, opts) {
  if (!acceptable(cand.report, opts)) return best;
  return best && better(best.report, cand.report) ? best : cand;
}

module.exports = {
  LEVELS, REPAIR_LEVELS, ACCEPT_MIN, RUBRIC, RUBRIC_NOTES, FIVE_POINT, ISSUE_CODES, ISSUE_LABELS,
  estimateScore, needsRepair, repairList, acceptable, nextStep, better, keepBest,
};
