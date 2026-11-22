/*
 * 真的模型呼叫（只有 run.js 不帶 --fake 時才會用到）。
 * 金鑰由 SDK 從環境變數 ANTHROPIC_API_KEY 讀；這裡不讀、不印、不存。
 *   - 生成：lib/spirit/claude.js 的 request(system, messages)，和網站送出的參數完全一樣
 *   - 評審：judge.js 的 judgeRequest(system, messages)
 * 429 依 retry-after 等待後重試；5xx／529／連線問題退避重試幾次。SDK 自己的重試關掉，免得重試兩層。
 */
'use strict';

const Anthropic = require('@anthropic-ai/sdk');
const { request } = require('../../lib/spirit/claude.js');
const { judgeRequest } = require('./judge.js');
const { sleep: realSleep } = require('./util.js');

const RATE_LIMIT_TRIES = 8;
const TRANSIENT_TRIES = 3;
const RATE_LIMIT_DEFAULT_MS = 15000;
const RATE_LIMIT_MAX_MS = 120000;
const TRANSIENT_BASE_MS = 5000;

function header(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') return headers.get(name);
  return headers[name] == null ? null : String(headers[name]);
}

/** 429 的 retry-after（毫秒）；沒有或看不懂回傳 null */
function retryAfterMs(err) {
  const h = err && err.headers;
  const ms = parseFloat(header(h, 'retry-after-ms'));
  if (ms >= 0) return ms;
  const raw = header(h, 'retry-after');
  if (raw == null) return null;
  const s = parseFloat(raw);
  if (!Number.isNaN(s)) return Math.max(0, s * 1000);
  const at = Date.parse(raw);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

function isTransient(err) {
  if (err instanceof Anthropic.APIConnectionError) return true; // 含逾時
  return err instanceof Anthropic.APIError && typeof err.status === 'number' && err.status >= 500; // 含 529 overloaded
}

/**
 * 呼叫 fn，遇到 429 依 retry-after 等、遇到暫時性錯誤退避；其他錯誤直接丟出。
 * opts：{ sleep, onWait({ reason, ms, tries }) }（測試可以注入）
 */
async function withRetry(fn, opts) {
  const o = opts || {};
  const sleep = o.sleep || realSleep;
  const onWait = o.onWait || (() => {});
  let limited = 0;
  let transient = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError && limited < RATE_LIMIT_TRIES) {
        limited++;
        const after = retryAfterMs(err);
        const ms = Math.min(RATE_LIMIT_MAX_MS, after == null ? RATE_LIMIT_DEFAULT_MS * limited : after);
        onWait({ reason: 'rate_limit', ms, tries: limited });
        await sleep(ms);
        continue;
      }
      if (!(err instanceof Anthropic.RateLimitError) && isTransient(err) && transient < TRANSIENT_TRIES) {
        transient++;
        const ms = TRANSIENT_BASE_MS * 3 ** (transient - 1);
        onWait({ reason: 'transient', ms, tries: transient });
        await sleep(ms);
        continue;
      }
      throw err;
    }
  }
}

/** { generate, judge }：兩個 async ({ system, messages }) → API 回應 */
function createModels(opts) {
  const o = opts || {};
  const client = o.client || new Anthropic({ maxRetries: 0 });
  const retry = { sleep: o.sleep, onWait: o.onWait };
  return {
    generate: ({ system, messages }) => withRetry(() => client.beta.messages.create(request(system, messages)), retry),
    judge: ({ system, messages }) => withRetry(() => client.beta.messages.create(judgeRequest(system, messages)), retry),
  };
}

module.exports = { createModels, withRetry, retryAfterMs, isTransient };
