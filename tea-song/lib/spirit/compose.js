/*
 * 精靈寫歌的流程：篩歌 → 呼叫模型 → 檢查 → 修正（最多 2 次）。
 * 模型呼叫由 opts.model 注入：async ({ system, messages, deadline }) → API 回應；測試時換成假的。
 *
 * 每次檢查後（score.js 的 nextStep）：接受得了（沒有 fatal、預估至少 3 分、四句同韻或前二後二）就直接交出，
 * 還有扣分的問題也不再修（速度要緊），標成接受（result.checks.accepted）；接受不了、還能修 → 把 fatal 與 quality 送回修正；
 * 修正次數或時間用完 → 失敗；修正時的呼叫出錯（截斷、壞 JSON、拒絕、API 錯誤、時間預算到了）→ 照原本的錯失敗。
 * keepBest 與 rescue（交出之前可以接受的版本）留著當保險：接受得了的嘗試都當下交出，所以照現在的 nextStep 碰不到。
 */
'use strict';

const DATA = require('./data.json');
const { conditionFrom, candidates, scoreParts, DEFAULT_LIMIT } = require('./filter.js');
const { checkSong, normalizeTailo } = require('./check.js');
const { systemPrompt, userMessage, repairMessage } = require('./prompt.js');
const { readReply, SpiritError, describeError } = require('./claude.js');
const { nextStep, repairList, keepBest, better } = require('./score.js');
const { shownPlace } = require('./glyphs.js');
const { chipOf } = require('../../js/spirit-questions.js');

/**
 * 精靈判斷觀眾的答案不適合（schema 的 unsuitable：題目 id）→ 丟 SpiritError('blocked_answer', { question })；
 * 只算觀眾真的有答、而且不是選項的答案（選項是固定的字，防精靈誤判）。不修正、不重試
 */
function screenAnswers(out, answers) {
  const ids = out && Array.isArray(out.unsuitable) ? out.unsuitable : [];
  const flagged = Object.keys(answers || {}).filter((id) => ids.includes(id) && !chipOf(id, answers[id]));
  if (flagged.length) throw new SpiritError('blocked_answer', { question: flagged[0] });
}

const MAX_REPAIRS = 2;
const CANDIDATES = DEFAULT_LIMIT;
// 剩下的時間不夠再跑一次模型就不修了，免得函式被平台砍掉、收不到錯誤
//（模型呼叫本身也會在 deadline 被 AbortSignal 中止，見 claude.js）。
// 手機的個人歌整個流程最多 20 秒（原本的 api/spirit.js，2026-12-04 拿掉了），一次呼叫約 12–18 秒，所以手機實際上不修正；中央、實驗室的預算是 110 秒，照樣會修
const REPAIR_MIN_MS = 20000;
// 投影幕的歌合格但前二後二時，請精靈改成四句同韻一次，剩下的時間要比較多（一次呼叫常要 12–20 秒；同 duet.js）
const UPGRADE_MIN_MS = 35000;

function trim(s) {
  return String(s).trim();
}

/**
 * 交出的那次嘗試 { out, report, attempt } → result.checks：
 *   attempts 一共試了幾次；attempt 交出的是第幾次；score 那一次的預估分數（通過時 max 4）；
 *   accepted 帶著扣分的問題（一、兩個華語詞）接受的，或修正時出錯改交之前的版本
 */
function checksOf(pick, attempts, step) {
  const r = pick.report;
  return { attempts, attempt: pick.attempt, warnings: r.warnings, score: r.score, accepted: step === 'accept', issues: r.issues };
}

/** 一句的 split（readReply 已經轉成各段的陣列）→「早起／上山／來挽茶」 */
function splitText(v) {
  return Array.isArray(v) ? v.join('／') : v ? trim(v) : '';
}

/** rhymePattern（AAAA｜AABB）與 rhymingLines（押韻的句子，1 起算）給手機、投影幕標韻腳 */
function songOf(out, report) {
  return {
    title: trim(out.song.title),
    lines: out.song.lines.map((l) => ({ han: trim(l.han), tailo: normalizeTailo(l.tailo), split: splitText(l.split) })),
    translation: trim(out.song.translation),
    rhyme: report.rhyme,
    rhymePattern: report.rhymePattern,
    rhymingLines: report.rhymingLines,
  };
}

/** 這次檢查的進度事件：通過或接受 ok: true；要修正或失敗時附上要送回去的問題 */
function checkEvent(step, repairs) {
  if (step === 'pass') return { stage: 'check', ok: true };
  if (step === 'accept') return { stage: 'check', ok: true, accepted: true };
  return { stage: 'check', ok: false, errors: repairs };
}

/**
 * 檢查之後怎麼走 → { step（score.js 的 nextStep）, repairs（要送回去的問題）, failCode（step 是 fail 時的錯誤代碼） }
 * 修正次數用完（still_invalid）先於時間不夠（out_of_time）
 */
function decide(report, attempt, maxRepairs, deadline) {
  const exhausted = attempt > maxRepairs;
  const late = !exhausted && Boolean(deadline) && deadline - Date.now() < REPAIR_MIN_MS;
  const step = nextStep(report, { canRepair: !exhausted && !late });
  return { step, repairs: repairList(report), failCode: exhausted ? 'still_invalid' : 'out_of_time' };
}

/**
 * 這次的模型呼叫或讀回應丟錯時：之前已經有可以接受的嘗試（best）就不丟，記一行 log、trace、送出「接受」的進度事件，
 * 呼叫端改交出 best。沒有可以接受的，或呼叫端中止了（手機斷線，交出也沒人收）→ 照舊丟出原本的錯（錯誤代碼不變）。
 * flow：{ signal, onEvent, trace, log }
 */
function rescue(err, best, attempt, flow) {
  if (!best || (flow.signal && flow.signal.aborted)) throw err;
  const error = describeError(err);
  flow.log(JSON.stringify(Object.assign({ spirit: 'recovered', attempt, pick: best.attempt }, error)));
  if (flow.trace) flow.trace({ type: 'recover', attempt, pick: best.attempt, error });
  flow.onEvent(checkEvent('accept'));
}

/** opts.maxRepairs → 這次最多修正幾次（不是 0–MAX_REPAIRS 的整數就用 MAX_REPAIRS） */
function repairsOf(n) {
  return Number.isInteger(n) ? Math.max(0, Math.min(MAX_REPAIRS, n)) : MAX_REPAIRS;
}

function buildResult(pick, cands, attempts, step) {
  const out = pick.out;
  const ref = cands.find((s) => s.id === out.reference_id);
  return {
    song: songOf(out, pick.report),
    why: trim(out.why),
    reference: {
      id: ref.id,
      title: ref.title,
      region: ref.region,
      place: shownPlace(ref),
      singer: ref.singer,
      stanzas: ref.stanzas.slice(0, 1),
      translation: ref.translation,
      source: ref.source,
      note: trim(out.reference_note),
    },
    words: out.words.map((w) => ({
      han: trim(w.han),
      tailo: normalizeTailo(w.tailo).replace(/ /g, '-'),
      mandarin: trim(w.mandarin),
      why: trim(w.why),
    })),
    checks: checksOf(pick, attempts, step),
  };
}

/** 回應裡最後一個文字區塊（給 onTrace 看原文；解析失敗時也看得到模型寫了什麼） */
function lastText(res) {
  const texts = res && Array.isArray(res.content) ? res.content.filter((b) => b && b.type === 'text') : [];
  return texts.length ? texts[texts.length - 1].text : null;
}

/**
 * input：{ answers（已清理）, recent }
 * opts：{ model, data, onEvent, deadline（毫秒時間戳）, signal（AbortSignal：手機斷線時中止，不再修正）,
 *         onTrace（選填，精靈實驗室用：流程每一步的完整紀錄，見下）,
 *         maxRepairs（選填，0–MAX_REPAIRS，預設 MAX_REPAIRS；實驗室用，修正用完時的接受條件照樣套用）,
 *         log（選填，修正時呼叫出錯、改交之前可以接受的版本的那一行 log；預設 console.error） }
 * 成功回傳 result；失敗丟錯（模型拒絕、修不好、時間不夠、被中止…）。
 * 之前已經有可以接受的嘗試時，之後的呼叫出錯（中止除外）不丟錯，改交出那一次（checks.accepted、checks.attempt 指向它），
 * checks.attempts 算到出錯的那一次；最後一個進度事件是 { stage: 'check', ok: true, accepted: true }。
 *
 * onTrace 依序收到（只是觀察，不改變流程）：
 *   { type: 'condition', condition }
 *   { type: 'candidates', candidates: [{ id, title, region, score: scoreParts(…) }] }   給模型的順序
 *   { type: 'prompt', system, user }                                                   系統指示與第一則使用者訊息
 *   每次呼叫模型後：
 *   { type: 'response', attempt, latencyMs, model, stopReason, usage, blocks, text }  text 是最後一個文字區塊的原文
 *   { type: 'attempt', attempt, output, report }                                       解析好的 JSON 與 checkSong 的結果（含 issues、score）
 *   { type: 'repair', attempt, message }                                               要送回去的修正訊息
 *   { type: 'recover', attempt, pick, error }                                          第 attempt 次出錯（error 是 describeError），改交第 pick 次
 */
async function compose(input, opts) {
  const answers = input.answers;
  const o = opts || {};
  const data = o.data || DATA;
  const onEvent = o.onEvent || (() => {});
  const trace = typeof o.onTrace === 'function' ? o.onTrace : null;
  const condition = conditionFrom(answers);
  if (trace) trace({ type: 'condition', condition });
  const cands = candidates(data.songs, condition, { recent: input.recent || [], limit: CANDIDATES });
  onEvent({ stage: 'filter', count: cands.length });
  if (trace) {
    const recent = new Set(input.recent || []);
    trace({ type: 'candidates', candidates: cands.map((s) => ({ id: s.id, title: s.title, region: s.region, score: scoreParts(s, condition, recent) })) });
  }

  const ctx = { data, candidateIds: cands.map((s) => s.id), requireSplit: true };
  const maxRepairs = repairsOf(o.maxRepairs);
  const system = systemPrompt(data);
  const messages = [{ role: 'user', content: userMessage(answers, condition, cands) }];
  if (trace) trace({ type: 'prompt', system, user: messages[0].content });
  onEvent({ stage: 'write' });

  const signal = o.signal || null;
  const flow = { signal, onEvent, trace, log: o.log || ((line) => console.error(line)) };
  let best = null;
  for (let attempt = 1; ; attempt++) {
    if (signal && signal.aborted) throw new SpiritError('aborted');
    const started = Date.now();
    let res;
    let out;
    try {
      // 每次給一份新的陣列：之前的訊息一律不改，只往後接（prompt cache 與 thinking 區塊都要前綴不變）
      res = await o.model({ system, messages: messages.slice(), deadline: o.deadline || null, signal });
      if (trace) {
        trace({
          type: 'response', attempt, latencyMs: Date.now() - started,
          model: res && res.model, stopReason: res && res.stop_reason, usage: (res && res.usage) || null,
          blocks: res && Array.isArray(res.content) ? res.content.map((b) => b && b.type) : [], text: lastText(res),
        });
      }
      if (signal && signal.aborted) throw new SpiritError('aborted');
      out = readReply(res);
    } catch (err) {
      rescue(err, best, attempt, flow);
      return buildResult(best, cands, attempt, 'accept');
    }
    screenAnswers(out, answers);
    const report = checkSong(out, ctx);
    if (trace) trace({ type: 'attempt', attempt, output: out, report });
    const { step, repairs, failCode } = decide(report, attempt, maxRepairs, o.deadline);
    onEvent(checkEvent(step, repairs));
    const cur = { out, report, attempt };
    if (step === 'pass' || step === 'accept') return buildResult(cur, cands, attempt, step);
    best = keepBest(best, cur);
    if (step !== 'repair') {
      if (best) return buildResult(best, cands, attempt, 'accept');
      throw failCode === 'still_invalid' ? new SpiritError(failCode, report.errors) : new SpiritError(failCode);
    }
    messages.push({ role: 'assistant', content: res.content });
    const repair = repairMessage(repairs);
    messages.push({ role: 'user', content: repair });
    if (trace) trace({ type: 'repair', attempt, message: repair });
    onEvent({ stage: 'repair', attempt });
  }
}

/* ---------- 中央模式（投影端）：同一套「寫 → 檢查 → 修正」，素材是觀眾上傳的詞 ---------- */

const { checkCentral, centralTarget, centralMinOf } = require('./check.js');
const { centralSystemPrompt, centralUserMessage } = require('./prompt.js');
const { CENTRAL_WIRE_SCHEMA, USED_KEYS } = require('./claude.js');

/** used 的固定欄位 u1–u14 → 陣列（去空白、丟掉空字串）；已經是陣列就照舊 */
function usedList(v) {
  const list = Array.isArray(v) ? v : v && typeof v === 'object' ? USED_KEYS.map((k) => v[k]) : [];
  return list.filter((x) => typeof x === 'string').map(trim).filter(Boolean);
}

/**
 * 合格但前二後二的投影幕歌 → 請精靈改成四句同韻的修正訊息：先說這首已經合格、只差押韻，
 * 再照 checkCentral 的 rhyme 'four'（只有四句同韻算押韻完整）列出要換句尾的句子與同韻可用的字；
 * 接受得了、但還有扣分的問題（例如一個華語詞）也照實列出，一起改
 */
function upgradeRepairs(out, report, ctx) {
  const four = checkCentral(out, Object.assign({}, ctx, { rhyme: 'four' }));
  const rhyme = four.issues.filter((i) => i.code === 'rhyme_lt3' || i.code === 'rhyme_3').map((i) => i.message);
  const also = repairList(report);
  const lead = (also.length ? '這首接受得了，只是押韻是前二後二' : '這首其他都合格，只是押韻是前二後二')
    + '。投影幕的歌盡量四句押同一個韻：照下面換句尾的字，四句都押同一個韻'
    + (also.length ? '，也把其他問題一起改' : '，其他句子不用動') + '，意思照舊；觀眾的詞照樣要原樣寫在歌裡，used 照改好的歌詞填。'
    + '真的湊不出四句同韻，就交回原來那首（前二後二也可以）';
  return [lead, ...rhyme, ...also];
}

/**
 * 中央模式：把觀眾上傳的詞織進一首歌。參考歌由 lib/spirit/central.js 選好，不經過篩歌。
 * input：{ material: [{ han, tailo, mandarin, count }], reference: { song, stanza }, history: [{ lines: [四句漢字] }]（新的在前）,
 *         required（選填：這次一定要寫進歌裡的詞（漢字），例如上一首之後觀眾新送來的；最多 CENTRAL_MAX_USED 個，要在 material 裡） }
 * opts：{ model, data, onEvent, deadline, signal, onTrace, maxRepairs, log }（同 compose；模型呼叫多帶 schema: CENTRAL_WIRE_SCHEMA）,
 *       env（選填，預設 process.env：SPIRIT_CENTRAL_MIN_WORDS 一首至少幾個觀眾詞、SPIRIT_BLOCKED_WORDS，見 check.js）
 * 成功回傳 { song: { title, lines, translation, rhyme, rhymePattern, rhymingLines }, wordsUsed, reference: { id, title },
 *            checks: { attempts, attempt, warnings, score, accepted, issues } }；
 * 失敗丟錯（修不好、時間不夠、被中止、模型拒絕…）；之前已經有可以接受的嘗試時，之後的呼叫出錯改交出它（同 compose）。
 * 檢查完才失敗的（still_invalid、out_of_time）錯誤另外帶 issues：最後一版 checkCentral 的問題清單。
 * 押韻盡量四句同韻（2026-12-05 使用者：「兩個兩個也可以…但就是盡量先 4 個」）：合格但前二後二、還有修正次數、
 *   剩下的時間 ≥ UPGRADE_MIN_MS（沒有 deadline 不限）→ 先留著它（fallback），送一次「改成四句同韻」（upgradeRepairs；
 *   事件照樣是 check（ok: false）→ repair）。改好的合格、四句同韻、分數不比它低才換，不然（不合格、還是前二後二、
 *   分數比較低、呼叫出錯或逾時、被拒絕）交出 fallback，不算失敗。
 */
async function composeCentral(input, opts) {
  const o = opts || {};
  const data = o.data || DATA;
  const onEvent = o.onEvent || (() => {});
  const trace = typeof o.onTrace === 'function' ? o.onTrace : null;
  const material = input.material || [];
  const offered = material.map((w) => w.han);
  const required = [...new Set((input.required || []).filter((w) => typeof w === 'string').map(trim).filter(Boolean))];
  // 至少 10 個觀眾詞（詞不夠、或太長塞不下四句時少要幾個，見 check.js 的 centralTarget）
  const minUsed = centralTarget(offered, required, centralMinOf(o.env));
  if (!minUsed) throw new SpiritError('no_words');
  const ref = input.reference;
  const history = input.history || [];
  const ctx = { data, offered, required, history, minUsed, requireSplit: true, env: o.env };
  const maxRepairs = repairsOf(o.maxRepairs);
  const system = centralSystemPrompt(data);
  const messages = [{ role: 'user', content: centralUserMessage(material, ref, history, { minUsed, required }) }];
  if (trace) trace({ type: 'prompt', system, user: messages[0].content });
  onEvent({ stage: 'write' });

  const signal = o.signal || null;
  const result = (pick, attempts, step) => ({
    song: songOf(pick.out, pick.report),
    wordsUsed: pick.out.used,
    reference: { id: ref.song.id, title: ref.song.title },
    checks: checksOf(pick, attempts, step),
  });
  const flow = { signal, onEvent, trace, log: o.log || ((line) => console.error(line)) };
  let best = null;
  // 合格但前二後二、已經請精靈改成四句同韻時留著的那一次：{ cur, step }
  let fallback = null;
  for (let attempt = 1; ; attempt++) {
    if (signal && signal.aborted) throw new SpiritError('aborted');
    const started = Date.now();
    let res;
    let out;
    try {
      res = await o.model({ system, messages: messages.slice(), deadline: o.deadline || null, signal, schema: CENTRAL_WIRE_SCHEMA });
      if (trace) {
        trace({
          type: 'response', attempt, latencyMs: Date.now() - started,
          model: res && res.model, stopReason: res && res.stop_reason, usage: (res && res.usage) || null,
          blocks: res && Array.isArray(res.content) ? res.content.map((b) => b && b.type) : [], text: lastText(res),
        });
      }
      if (signal && signal.aborted) throw new SpiritError('aborted');
      out = readReply(res);
    } catch (err) {
      rescue(err, best, attempt, flow);
      // 改成四句同韻的那一次出錯：交出先留著的前二後二（照它自己通過或接受）
      return fallback ? result(fallback.cur, attempt, fallback.step) : result(best, attempt, 'accept');
    }
    if (out && typeof out === 'object') out.used = usedList(out.used);
    const report = checkCentral(out, ctx);
    if (trace) trace({ type: 'attempt', attempt, output: out, report });
    const { step, repairs, failCode } = decide(report, attempt, maxRepairs, o.deadline);
    const cur = { out, report, attempt };
    const fine = step === 'pass' || step === 'accept';
    if (fallback) {
      // 改好的要合格、四句同韻、分數不比先留著的低才換；不然交出先留著的那一首（不再修）
      const take = fine && report.rhymePattern === 'AAAA' && !better(fallback.cur.report, report);
      if (trace && !take) trace({ type: 'keep', attempt, pick: fallback.cur.attempt });
      onEvent(checkEvent(take ? step : fallback.step, []));
      return take ? result(cur, attempt, step) : result(fallback.cur, attempt, fallback.step);
    }
    const left = o.deadline ? o.deadline - Date.now() : Infinity;
    if (fine && report.rhymePattern === 'AABB' && attempt <= maxRepairs && left >= UPGRADE_MIN_MS) {
      fallback = { cur, step };
      best = cur;   // 改的那一次呼叫出錯時 rescue 交出它
      const fix = upgradeRepairs(out, report, ctx);
      onEvent(checkEvent('repair', fix));
      messages.push({ role: 'assistant', content: res.content });
      const msg = repairMessage(fix);
      messages.push({ role: 'user', content: msg });
      if (trace) trace({ type: 'repair', attempt, message: msg, upgrade: true });
      onEvent({ stage: 'repair', attempt });
      continue;
    }
    onEvent(checkEvent(step, repairs));
    if (fine) return result(cur, attempt, step);
    best = keepBest(best, cur);
    if (step !== 'repair') {
      if (best) return result(best, attempt, 'accept');
      const err = failCode === 'still_invalid' ? new SpiritError(failCode, report.errors) : new SpiritError(failCode);
      // 投影端只怪最後一版漏掉的詞（lib/spirit/central.js 的 nextFail），不怪排在最前面的那個
      err.issues = report.issues;
      throw err;
    }
    messages.push({ role: 'assistant', content: res.content });
    const repair = repairMessage(repairs);
    messages.push({ role: 'user', content: repair });
    if (trace) trace({ type: 'repair', attempt, message: repair });
    onEvent({ stage: 'repair', attempt });
  }
}

module.exports = { compose, MAX_REPAIRS, CANDIDATES, UPGRADE_MIN_MS };
module.exports.composeCentral = composeCentral;
