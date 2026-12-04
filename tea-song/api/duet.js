/*
 * /api/duet：茶園相逢（版本 E，手機 meet.html）。玩法與規則見 lib/spirit/duet.js。
 * 2026-12-04 拿掉了舊的玩法：GET（接歌鏈的下一葩）、POST 的 mode 'spirit'（版本 C）與 'chain'（版本 D）；
 *   現在 GET → 405 method_not_allowed，其他 mode → 400 bad_request（錯誤行的格式照舊）。
 *
 * POST → application/x-ndjson，一行一個事件（write → check → repair → … → done／error）：
 *   茶園相逢   { mode: 'answer', openerId, answers: [{ id, answer } ×3] }
 *              openerId 是 js/meet.js 開場老歌的 id（系統唱給觀眾聽的那一葩），觀眾的角色是唱的人的另一個；
 *              answers 是 XB.meet.POOL 裡不重複的三題，每個答案最多 10 個字（空白不算）。精靈只寫觀眾的那一葩。
 *   done 的 result：{ mode, role, mine, reply（null）, reference, prev（開場的老歌）,
 *                     entryId（null）, offerId（可以送一片茶葉，/api/word 的 text） }
 *              answer 的 mine 另外帶 keys：三個答案各唱在哪個詞 [{ q, line, at, len, text } ×3] 或 null
 *              （手機挖空做「把字放回茶葉」的小遊戲；格式見 lib/spirit/duet.js 的 validMeetKeys）
 * 錯誤代碼見 MSG；手機照代碼換成自己的說法。
 *   answer 的 missing_answer、answer_too_long、blocked_answer 另外帶 question：第幾題（從 1 算，照 answers 的順序）；
 *   blocked_answer 再帶 questions：有不適合的字的每一題（名單和精靈判斷的都是，一次列出來）。
 */
'use strict';

const duet = require('../lib/spirit/duet.js');
const { createModel, describeError, SpiritError } = require('../lib/spirit/claude.js');
const { shownProblem, duetShown } = require('../lib/spirit/check.js');
const { createLimiter, createAdmission, createGate } = require('../lib/spirit/gate.js');
const { isJson, readJson } = require('../lib/spirit/http.js');
const { createStore, defaultStore } = require('../lib/spirit/store.js');
const { saveOffer } = require('../lib/spirit/central.js');
const { VISITOR_ANSWER_CHARS } = require('../lib/spirit/filter.js');

const MAX_BODY = 4096;
const TIME_BUDGET_MS = 110000;
const NDJSON = 'application/x-ndjson; charset=utf-8';
const MSG = {
  failed: '精靈暫時唱不出來，請再試一次',
  unavailable: '精靈正在休息，請稍後再試',
  rate_limited: '精靈有點累了，請稍等一分鐘再試',
  missing_answer: '這一題還沒回答，選一個或自己寫',
  answer_too_long: `每個答案最多 ${VISITOR_ANSWER_CHARS} 個字`,
  blocked_answer: '這個答案有不適合的字，請換個說法',
  prev_gone: '要接的那首歌找不到了，請換一首',
  bad_request: '請求的格式不對',
  too_large: '請求太大了',
  method_not_allowed: '只接受 POST',
};
// 頻率限制（每支手機每分鐘 3 次、每小時 20 次；同一個 IP 每分鐘 10 次、每小時 60 次）
const PER_DEVICE = { perMinute: 3, perHour: 20 };
const PER_IP = { perMinute: 10, perHour: 60 };

/** extra：錯誤那一行另外帶的欄位（answer 玩法的 question：第幾題） */
function reply(res, status, code, headers, extra) {
  res.writeHead(status, Object.assign({ 'Content-Type': NDJSON, 'Cache-Control': 'no-store' }, headers || {}));
  res.end(JSON.stringify(Object.assign({ stage: 'error', code, message: MSG[code] }, extra || {})) + '\n');
}

/** opts（測試用）：{ model, env, now, store, limiter, ipLimiter, gateTimeoutMs, data } */
function createHandler(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const now = o.now || Date.now;
  const store = o.store || (o.env ? createStore(o.env) : defaultStore());
  const data = o.data || undefined;
  const admit = createGate({
    name: 'duet',
    key: PER_DEVICE,
    ip: PER_IP,
    store,
    timeoutMs: o.gateTimeoutMs,
    memory: createAdmission({
      limiter: o.limiter || createLimiter(PER_DEVICE),
      ipLimiter: o.ipLimiter || createLimiter(PER_IP),
    }),
  });
  const model = o.model || createModel();
  const DATA = data || require('../lib/spirit/data.json');

  return async function handler(req, res) {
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
    const v = body.value;
    if (body.invalid || !v || typeof v !== 'object' || Array.isArray(v)) return reply(res, 400, 'bad_request');
    // 只剩 answer（舊的 spirit、chain 和其他 mode 一樣是 bad_request）
    if (!duet.MODES.includes(v.mode)) return reply(res, 400, 'bad_request');

    // 茶園相逢：觀眾想說的話是三題的答案
    const opener = duet.findOpener(v.openerId);
    if (!opener) return reply(res, 410, 'prev_gone');
    const role = duet.otherRole(opener.role);
    const got = duet.cleanMeetAnswers(v.answers, role, env);
    if (got.problem) return reply(res, 400, got.problem, null, got.question ? Object.assign({ question: got.question }, got.questions ? { questions: got.questions } : {}) : null);
    const input = { mode: 'answer', role, prev: opener, answers: got.answers };

    if (!(await admit(req, now()))) return reply(res, 429, 'rate_limited');

    const aborter = new AbortController();
    res.on('close', () => { if (!res.writableEnded) aborter.abort(); });
    res.writeHead(200, { 'Content-Type': NDJSON, 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    const send = (ev) => { if (!aborter.signal.aborted) res.write(JSON.stringify(ev) + '\n'); };
    try {
      const result = await duet.composeDuet(input, {
        model, data: DATA, env, onEvent: send, deadline: Date.now() + TIME_BUDGET_MS, signal: aborter.signal,
      });
      // 最後一道關：要給觀眾看的歌詞與白話再看一次不雅詞與畫不出來的字（只記欄位名稱，不記內容）
      const field = shownProblem(duetShown(result), env);
      if (field) throw new SpiritError('gate', { field });
      result.offerId = null;
      result.prev = duet.publicEntry(input.prev);
      result.entryId = null;
      if (!aborter.signal.aborted) {
        try {
          result.offerId = await saveOffer(store, [], now());
        } catch (err) {
          console.error(JSON.stringify({ spirit: 'store', op: 'duet', kind: 'failed', error: err && (err.code || err.name) }));
        }
      }
      send({ stage: 'done', result });
    } catch (err) {
      // 精靈判斷觀眾的答案不適合：照實告訴觀眾（帶第幾題；log 只記題目，不記內容）
      if (err && err.code === 'blocked_answer' && !aborter.signal.aborted) {
        const question = err.detail && err.detail.question;
        const questions = err.detail && err.detail.questions;
        console.log(JSON.stringify(Object.assign({ spirit: 'screen', code: err.code, question: question || null }, questions ? { questions } : {})));
        send(Object.assign({ stage: 'error', code: err.code, message: MSG[err.code] }, question ? { question } : {}, questions ? { questions } : {}));
      } else {
        console.error(JSON.stringify({ spirit: 'duet_error', ...(aborter.signal.aborted ? { kind: 'client_closed' } : describeError(err)) }));
        send({ stage: 'error', code: 'failed', message: MSG.failed });
      }
    }
    res.end();
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.MESSAGES = MSG;
