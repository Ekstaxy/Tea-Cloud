/*
 * POST /api/spirit：觀眾的答案 → 精靈寫的相褒歌。
 * 回應是 application/x-ndjson，一行一個事件（filter → write → check → repair → … → done／error），給手機顯示進度。
 * 手機只會看到固定的中文訊息與錯誤代碼（error 行的 code，見 MSG），內部錯誤只記在伺服器 log。
 * 生成成功後把 3 個詞存成 offer（xb:offer:<offerId>，一小時內可以挑一個上傳到 /api/word），result 帶 offerId；
 * 存不了（Redis 連不上）就照樣回歌，offerId 為 null。
 */
'use strict';

const { MIN_ANSWERS, VISITOR_ANSWER_CHARS, cleanAnswers, answerProblem, cleanRecent } = require('../lib/spirit/filter.js');
const { compose } = require('../lib/spirit/compose.js');
const { createModel, describeError, SpiritError } = require('../lib/spirit/claude.js');
const { shownProblem, spiritShown } = require('../lib/spirit/check.js');
const { createLimiter, createAdmission, createGate } = require('../lib/spirit/gate.js');
const { isJson, readJson } = require('../lib/spirit/http.js');
const { createStore, defaultStore } = require('../lib/spirit/store.js');
const { saveOffer } = require('../lib/spirit/central.js');

const MAX_BODY = 4096;
// 整個流程最多 20 秒（2026-11-25 使用者的原則：手機的個人歌低於 20 秒；對褒、投影端不受限，照舊 110 秒）。
// 一般速度一次呼叫約 12–18 秒，所以實際上只寫一次：接受不了就回錯誤，不修正（剩不到 REPAIR_MIN_MS 就不修，見 lib/spirit/compose.js）
const TIME_BUDGET_MS = 20000;
const NDJSON = 'application/x-ndjson; charset=utf-8';
// 錯誤代碼 → 固定的訊息；手機照代碼換成自己的說法（answer_too_long、blocked_answer 另外帶 question：哪一題）
const MSG = {
  failed: '精靈暫時唱不出來，請再試一次',
  unavailable: '精靈暫時唱不出來，請再試一次',
  rate_limited: '精靈有點累了，請稍等一分鐘再試',
  too_few_answers: '請至少回答三題',
  answer_too_long: `每個答案最多 ${VISITOR_ANSWER_CHARS} 個字`,
  blocked_answer: '這個答案有不適合的字，請換個說法',
  bad_request: '請求的格式不對',
  too_large: '請求太大了',
  method_not_allowed: '只接受 POST',
};
// 頻率限制（CENTRAL-SPEC.md）：
//   有 X-Spirit-Device：每支手機每分鐘 3 次、每小時 20 次；另外同一個 IP 每分鐘總共 10 次、每小時 60 次
//   （活動現場大家共用 Wi-Fi；手機 id 是手機自己給的，換 id 就能繞過單機限制，所以 IP 的每分鐘上限一定要有）
//   沒有這個標頭（或格式不對）：每個 IP 每分鐘 3 次、每小時 20 次（也算進 IP 的總量）
const PER_DEVICE = { perMinute: 3, perHour: 20 };
const PER_IP = { perMinute: 10, perHour: 60 };

/** extra：error 行另外帶的欄位（question、max） */
function reply(res, status, code, headers, extra) {
  res.writeHead(status, Object.assign({ 'Content-Type': NDJSON, 'Cache-Control': 'no-store' }, headers || {}));
  res.end(JSON.stringify(Object.assign({ stage: 'error', code, message: MSG[code] }, extra || {})) + '\n');
}

/**
 * opts（測試用）：
 *   model     假的模型呼叫
 *   env       環境變數（預設 process.env；有給時 store 用這份 env 建一份新的）
 *   now       頻率限制與 offer 時間用的時鐘
 *   store     lib/spirit/store.js 的 store（預設：KV_REST_API_URL／KV_REST_API_TOKEN 都有就是 Upstash，否則記憶體）
 *   limiter、ipLimiter   記憶體計數用的每支手機／IP 與每個 IP 總量（createLimiter）
 *   gateTimeoutMs        等 Upstash ratelimit 的上限
 */
function createHandler(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const now = o.now || Date.now;
  const store = o.store || (o.env ? createStore(o.env) : defaultStore());
  const admit = createGate({
    name: 'spirit',
    key: PER_DEVICE,
    ip: PER_IP,
    store,
    timeoutMs: o.gateTimeoutMs,
    // Upstash 不可用或出錯時的記憶體計數
    memory: createAdmission({
      limiter: o.limiter || createLimiter(PER_DEVICE),
      ipLimiter: o.ipLimiter || createLimiter(PER_IP),
    }),
  });
  const model = o.model || createModel();

  return async function spirit(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { Allow: 'POST, OPTIONS' });
      res.end();
      return;
    }
    if (req.method !== 'POST') return reply(res, 405, 'method_not_allowed', { Allow: 'POST, OPTIONS' });
    if (env.SPIRIT_DISABLED === '1') return reply(res, 503, 'unavailable');
    if (!o.model && !env.ANTHROPIC_API_KEY) return reply(res, 503, 'unavailable');
    if (!isJson(req)) return reply(res, 415, 'bad_request');

    const body = await readJson(req, MAX_BODY).catch(() => ({ invalid: true }));
    if (body.tooLarge) return reply(res, 413, 'too_large');
    if (body.invalid || !body.value || typeof body.value !== 'object') return reply(res, 400, 'bad_request');
    // 答案的檢查都在頻率限制之前：不合格的請求不吃觀眾的次數
    const problem = answerProblem(body.value.answers, env);
    if (problem) {
      return reply(res, 400, problem.code, null, Object.assign({ question: problem.question }, problem.max ? { max: problem.max } : {}));
    }
    const answers = cleanAnswers(body.value.answers);
    if (Object.keys(answers).length < MIN_ANSWERS) return reply(res, 400, 'too_few_answers');
    const recent = cleanRecent(body.value.recent);
    if (!(await admit(req, now()))) return reply(res, 429, 'rate_limited');

    // 手機斷線就中止：不再呼叫模型、不再修正（沒有人收得到）
    const aborter = new AbortController();
    res.on('close', () => { if (!res.writableEnded) aborter.abort(); });

    res.writeHead(200, { 'Content-Type': NDJSON, 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    const send = (ev) => { if (!aborter.signal.aborted) res.write(JSON.stringify(ev) + '\n'); };
    try {
      const result = await compose({ answers, recent }, {
        model, onEvent: send, deadline: Date.now() + TIME_BUDGET_MS, signal: aborter.signal,
      });
      // 最後一道關：要給觀眾看的欄位再看一次不雅詞與畫不出來的字（只記欄位名稱，不記內容）
      const field = shownProblem(spiritShown(result), env);
      if (field) throw new SpiritError('gate', { field });
      result.offerId = null;
      if (!aborter.signal.aborted) {
        try {
          result.offerId = await saveOffer(store, result.words, now());
        } catch (err) {
          console.error(JSON.stringify({ spirit: 'store', op: 'offer', kind: 'failed', error: err && (err.code || err.name) }));
        }
      }
      send({ stage: 'done', result });
    } catch (err) {
      // 精靈判斷答案不適合：照實告訴觀眾是哪一題（log 只記題目，不記答案）
      if (err && err.code === 'blocked_answer' && !aborter.signal.aborted) {
        const question = err.detail && err.detail.question;
        console.log(JSON.stringify({ spirit: 'screen', code: err.code, question }));
        send({ stage: 'error', code: 'blocked_answer', message: MSG.blocked_answer, question });
      } else {
        console.error(JSON.stringify({ spirit: 'error', ...(aborter.signal.aborted ? { kind: 'client_closed' } : describeError(err)) }));
        send({ stage: 'error', code: 'failed', message: MSG.failed });
      }
    }
    res.end();
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.createLimiter = createLimiter;
module.exports.createAdmission = createAdmission;
module.exports.LIMITS = { PER_DEVICE, PER_IP };
module.exports.MESSAGES = MSG;
