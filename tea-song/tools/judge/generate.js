/*
 * 評分系統自己的小流程（和 lib/spirit/compose.js 的作法一致，評審量到的才是觀眾拿到的）：
 * 篩歌 → 方法組訊息 → 呼叫模型 → check.js 檢查 → 有問題就送回去重寫（最多 2 次）。
 * 每次檢查後照 score.js 的 nextStep：
 *   'pass'   沒有 fatal／quality → 通過，交出這一次；
 *   'accept' 還有扣分的問題，但接受得了（沒有 fatal、預估至少 3 分、押韻完整：四句同韻或前二後二）→ 當下交出，
 *            標成接受（accepted），不再修正；
 *   'repair' 接受不了、還能修 → 送回修正（句尾聲調只是提醒，不送回）；
 *   'fail'   接受不了、修正用完 → 沒通過，留最後一次的歌給評審看。
 * 紀錄的 attempt 是交出（或留下）的是第幾次；attempts 是每次呼叫一筆，出錯的那次也算（同 compose 的 checks.attempts）。
 * 訊息只往後接（append-only），assistant 的內容原封不動接回去。
 *
 * model：async ({ system, messages, meta }) → API 回應。真的模型忽略 meta；假模型用它決定要回什麼。
 */
'use strict';

const { conditionFrom, candidates, cleanAnswers } = require('../../lib/spirit/filter.js');
const { checkSong, buildReport, rhymeFields } = require('../../lib/spirit/check.js');
const { nextStep, repairList, keepBest } = require('../../lib/spirit/score.js');
const { repairMessage } = require('../../lib/spirit/prompt.js');
const { readReply, describeError } = require('../../lib/spirit/claude.js');

const MAX_REPAIRS = 2;
const CANDIDATES = 15;
// 這些錯誤是連線、金鑰或額度的問題，不是歌的問題；--resume 時會重跑
const RETRYABLE = new Set(['rate_limit', 'timeout', 'connection', 'api', 'auth', 'internal']);

function genKey(methodId, profileId) {
  return `gen:${methodId}:${profileId}`;
}

/**
 * 方法允許照抄（填空法）時，把照抄的問題拿掉、重算報告（含預估分數），訊息移到 waived。
 * 押韻欄位整組帶著（rhymeFields），前二後二的理由才會寫「前二後二」
 */
function applyWaivers(report, method) {
  const copies = method.check && method.check.allowCopy ? report.issues.filter((i) => i.code === 'copy') : [];
  if (!copies.length) return Object.assign({}, report, { waived: [] });
  const rest = report.issues.filter((i) => i.code !== 'copy');
  return Object.assign(buildReport(rest, rhymeFields(report)), { waived: copies.map((i) => i.message) });
}

/**
 * 一位觀眾 × 一個方法 → 紀錄（寫進 results.jsonl 的一行）
 * opts：{ method, profile, data, model, now }
 */
async function generate(opts) {
  const { method, profile, data, model } = opts;
  const now = opts.now || Date.now;
  const answers = cleanAnswers(profile.answers);
  const condition = conditionFrom(answers);
  const cands = candidates(data.songs, condition, { limit: CANDIDATES });
  const built = method.buildMessages(profile, cands, data);
  // 和網站一樣：精靈寫的歌每句都要附 2+2+3 的切法
  const ctx = { data, candidateIds: built.candidateIds, requireSplit: true };
  const messages = built.messages.slice();
  const attempts = [];
  let final = null;
  let best = null;
  let error = null;
  const t0 = now();

  for (let attempt = 1; attempt <= MAX_REPAIRS + 1; attempt++) {
    const ta = now();
    let res;
    try {
      // 每次給一份新的陣列：之前的訊息一律不改，只往後接
      res = await model({
        system: built.system,
        messages: messages.slice(),
        meta: { kind: 'generate', method: method.id, profile: profile.id, attempt, candidateIds: built.candidateIds },
      });
    } catch (err) {
      error = describeError(err);
      // 呼叫本身出錯（連線、逾時、5xx、429）也算一次嘗試，次數才和 compose 的 checks.attempts 一樣
      attempts.push({ attempt, ms: now() - ta, model: null, stop_reason: null, usage: null, error });
      break;
    }
    const rec = { attempt, ms: now() - ta, model: res.model || null, stop_reason: res.stop_reason || null, usage: res.usage || null };
    attempts.push(rec);
    let out;
    try {
      out = readReply(res);
    } catch (err) {
      rec.error = describeError(err);
      error = rec.error;
      break;
    }
    const report = applyWaivers(checkSong(out, ctx), method);
    const step = nextStep(report, { canRepair: attempt <= MAX_REPAIRS });
    Object.assign(rec, {
      output: out, ok: report.ok, step, errors: report.errors, warnings: report.warnings, waived: report.waived,
    }, rhymeFields(report), { score: report.score, issues: report.issues });
    final = rec;
    if (step === 'pass') break;
    best = keepBest(best, { report, rec });
    if (step !== 'repair') break;
    messages.push({ role: 'assistant', content: res.content });
    messages.push({ role: 'user', content: repairMessage(repairList(report)) });
  }

  const passed = !!final && final.step === 'pass';
  const pick = passed ? final : best ? best.rec : final;
  // 觀眾拿到的是之前堪用的那一版，所以不算失敗（--resume 也不重跑）；出錯的經過留在 repair_error
  const repairError = !passed && best && error ? error : null;
  return {
    type: 'gen',
    key: genKey(method.id, profile.id),
    method: method.id,
    profile: profile.id,
    at: new Date().toISOString(),
    candidateIds: built.candidateIds,
    keywords: built.keywords || null,
    attempts,
    attempt: pick ? pick.attempt : null,
    passed: passed || !!best,
    accepted: !passed && !!best,
    output: pick ? pick.output : null,
    error: repairError ? null : error,
    repair_error: repairError,
    latency_ms: now() - t0,
  };
}

/** 這筆紀錄算完成了嗎（--resume 跳過）；連線或額度問題造成的失敗不算 */
function isSettled(rec) {
  return !!rec && (!rec.error || !RETRYABLE.has(rec.error.kind));
}

module.exports = { generate, genKey, isSettled, applyWaivers, MAX_REPAIRS, CANDIDATES };
