/*
 * 真正的 Anthropic 呼叫，以及讀模型回應、分類錯誤。
 * 金鑰由 SDK 從環境變數 ANTHROPIC_API_KEY 讀，這裡不碰。
 */
'use strict';

const Anthropic = require('@anthropic-ai/sdk');
const { transformJSONSchema } = require('@anthropic-ai/sdk/lib/transform-json-schema');
const { splitParts } = require('./check.js');

const MODEL = 'claude-opus-5-5';
// Opus 5.5 一定會思考，思考的 token 也算在 max_tokens 裡；8000 在思考較長時會被截斷，所以給 16000
//（非串流的 SDK 上限約 21k，不用改成串流）
const MAX_TOKENS = 16000;
const BETAS = ['server-side-fallback-2026-07-01'];
// 剩下的時間再少，也給這次呼叫至少 1 秒
const MIN_CALL_MS = 1000;
// 思考深度：預設 low（寫得比較快）；環境變數 SPIRIT_EFFORT 或 opts.effort 可以改成 medium、high
const EFFORTS = ['low', 'medium', 'high'];
const DEFAULT_EFFORT = 'low';

/** opts.effort → 環境變數 SPIRIT_EFFORT → 'low'；不是 low／medium／high 的值一律略過 */
function effortOf(effort, env) {
  if (EFFORTS.includes(effort)) return effort;
  const e = (env || process.env).SPIRIT_EFFORT;
  return EFFORTS.includes(e) ? e : DEFAULT_EFFORT;
}

/**
 * 快速模式：opts.speed（'fast'｜'standard'）→ 環境變數 SPIRIT_SPEED=fast → 預設關（一般速度）。
 * 回傳 true 時送 speed: 'fast'：輸出快很多，但每個 token 約 2 倍價錢（Opus 5.5 是 $8／$40 每百萬 token），所以預設不開
 */
function fastOf(speed, env) {
  if (speed === 'fast' || speed === 'standard') return speed === 'fast';
  return (env || process.env).SPIRIT_SPEED === 'fast';
}

function obj(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}
const STR = { type: 'string' };

// 四句、三個詞用固定的欄位（l1–l4、w1–w3），不用陣列：structured outputs 無法強制陣列長度，
// effort low 時精靈曾交出 0 個詞（實測 5 首有 3 首因此要重寫）；固定欄位每一個都是 required，API 會強制交齊。
// readReply 會把它們轉回陣列，之後的程式照舊。
// split 是這一句 2+2+3 的切法（「透早／上山／踏茶路」），readReply 轉成陣列給 check.js 檢查
const LINE = obj({ han: STR, tailo: STR, split: STR });
const WORD = obj({ han: STR, tailo: STR, mandarin: STR, why: STR });
// unsuitable 放第一欄：精靈先判斷觀眾的答案能不能唱（不適合的答案的題目 id；都適合是空陣列），判斷不能唱時其他欄位填空字串
const SCHEMA = obj({
  unsuitable: { type: 'array', items: STR },
  reference_id: STR,
  reference_note: STR,
  song: obj({
    title: STR,
    lines: obj({ l1: LINE, l2: LINE, l3: LINE, l4: LINE }),
    translation: STR,
  }),
  why: STR,
  words: obj({ w1: WORD, w2: WORD, w3: WORD }),
});
const WIRE_SCHEMA = transformJSONSchema(SCHEMA);

// 中央模式（投影端，lib/spirit/central.js）：參考歌由程式選好，不要 reference_id、why、words。
// 用到的觀眾詞最多 14 個（check.js 的 CENTRAL_MAX_USED），同樣用固定欄位 u1–u14（沒用到的填空字串），不用長度要緊的陣列。
const USED_KEYS = Array.from({ length: 14 }, (_, i) => `u${i + 1}`);
const CENTRAL_SCHEMA = obj({
  song: obj({
    title: STR,
    lines: obj({ l1: LINE, l2: LINE, l3: LINE, l4: LINE }),
    translation: STR,
  }),
  used: obj(Object.fromEntries(USED_KEYS.map((k) => [k, STR]))),
});
const CENTRAL_WIRE_SCHEMA = transformJSONSchema(CENTRAL_SCHEMA);

/** 固定欄位 → 陣列；已經是陣列（測試或舊格式）就照舊 */
function toList(v, keys) {
  if (Array.isArray(v)) return v;
  if (!v || typeof v !== 'object') return v;
  return keys.filter((k) => v[k] != null).map((k) => v[k]);
}

/** 每一句的 split 字串 → 各段的陣列（空字串變成空陣列，檢查時算沒寫）；沒有 split 的句子不動 */
function splitLines(lines) {
  if (!Array.isArray(lines)) return lines;
  for (const l of lines) {
    if (l && typeof l === 'object' && typeof l.split === 'string') l.split = splitParts(l.split) || [];
  }
  return lines;
}

class SpiritError extends Error {
  constructor(code, detail) {
    super(code);
    this.name = 'SpiritError';
    this.code = code;
    this.detail = detail;
  }
}

/**
 * 一次請求的完整參數。
 * 快取有兩個斷點：系統指示（每次都一樣，1 小時）＋頂層的自動快取（放在最後一則訊息，5 分鐘），
 * 修正時第二、三次呼叫就能從快取讀回第一則使用者訊息與之前的回應。長的 TTL 在前、短的在後，順序合法。
 * opts：{ effort（'low' | 'medium' | 'high'，預設照 SPIRIT_EFFORT，再不然 'low'）, env（測試用，預設 process.env）,
 *         schema（選填，送出去的 JSON schema；預設 WIRE_SCHEMA，中央模式給 CENTRAL_WIRE_SCHEMA）,
 *         speed（'fast' | 'standard'，預設照 SPIRIT_SPEED，見 fastOf） }
 */
function request(system, messages, opts) {
  const o = opts || {};
  const body = {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    betas: BETAS,
    fallbacks: 'default', // 安全機制擋下時，伺服器端改用推薦的模型重試
    output_config: { effort: effortOf(o.effort, o.env), format: { type: 'json_schema', schema: o.schema || WIRE_SCHEMA } },
    cache_control: { type: 'ephemeral' },
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral', ttl: '1h' } }],
    messages,
  };
  if (fastOf(o.speed, o.env)) body.speed = 'fast';
  return body;
}

/** 時間預算（deadline）與呼叫端的取消（signal）合成一個 AbortSignal；兩個都沒有回傳 undefined */
function callSignal(deadline, signal) {
  const list = [];
  if (deadline) list.push(AbortSignal.timeout(Math.max(MIN_CALL_MS, deadline - Date.now())));
  if (signal) list.push(signal);
  if (list.length < 2) return list[0];
  return AbortSignal.any(list);
}

/** 模型回應 → 解析好的 JSON（四句、三個詞轉成陣列，每句的 split 轉成各段的陣列）；拒絕、被截斷、沒有文字或不是 JSON 都丟 SpiritError */
function readReply(res) {
  if (!res || !Array.isArray(res.content)) throw new SpiritError('empty_response');
  if (res.stop_reason === 'refusal') throw new SpiritError('refusal', res.stop_details ? res.stop_details.category : null);
  if (res.stop_reason === 'max_tokens') throw new SpiritError('max_tokens');
  // 回應可能先有 thinking、fallback 區塊，所以照 type 找，取最後一個文字區塊
  const texts = res.content.filter((b) => b && b.type === 'text');
  if (!texts.length) throw new SpiritError('no_text');
  try {
    const out = JSON.parse(texts[texts.length - 1].text);
    if (out && out.song && typeof out.song === 'object') out.song.lines = splitLines(toList(out.song.lines, ['l1', 'l2', 'l3', 'l4']));
    if (out && typeof out === 'object') out.words = toList(out.words, ['w1', 'w2', 'w3']);
    return out;
  } catch (e) {
    throw new SpiritError('bad_json');
  }
}

/**
 * 真的模型呼叫：async ({ system, messages, deadline, signal, schema }) → API 回應（原封不動，修正時要接回 messages）
 *   deadline  毫秒時間戳：整個流程的時間預算，到了就中止這次呼叫（含 SDK 的重試與重試前的等待）
 *   signal    呼叫端的 AbortSignal（例如手機斷線），中止時丟 SpiritError('aborted')
 *   schema    （選填）這次要的 JSON schema；中央模式給 CENTRAL_WIRE_SCHEMA，沒給用 WIRE_SCHEMA
 * opts：{ client（測試用）, effort（'low' | 'medium' | 'high'；沒給就每次呼叫時照 SPIRIT_EFFORT，再不然 'low'）,
 *         speed（'fast' | 'standard'；沒給就每次呼叫時照 SPIRIT_SPEED，見 fastOf）, env（測試用，預設 process.env） }
 * 快速模式有自己的頻率上限：被 429 擋下時不等 retry-after，馬上改用一般速度重送一次（換速度會讓這次讀不到快取）。
 * client 第一次呼叫時才建立，沒有金鑰時載入本檔不會出錯。
 */
function createModel(opts) {
  const o = opts || {};
  let client = o.client || null;
  return async function callClaude({ system, messages, deadline, signal, schema }) {
    if (!client) client = new Anthropic();
    // SDK 的 timeout 是每一次嘗試各算各的，重試（含 429 的 retry-after 等待）會超過函式時限；
    // 改用 AbortSignal：時間一到 SDK 丟 APIUserAbortError，不再重試，等待中的重試也會立刻醒來
    const s = callSignal(deadline, signal);
    const send = (body, maxRetries) => client.beta.messages.create(body, s ? { maxRetries, signal: s } : { maxRetries });
    let body = request(system, messages, Object.assign({ effort: o.effort, speed: o.speed, env: o.env }, schema ? { schema } : {}));
    let res;
    try {
      if (body.speed === 'fast') {
        try {
          res = await send(body, 0);
        } catch (err) {
          if (!(err instanceof Anthropic.RateLimitError)) throw err;
          console.log(JSON.stringify({ spirit: 'speed', kind: 'fast_rate_limited', request_id: err.requestID }));
          body = Object.assign({}, body);
          delete body.speed;
          res = await send(body, 1);
        }
      } else {
        res = await send(body, 1);
      }
    } catch (err) {
      if (signal && signal.aborted && err instanceof Anthropic.APIUserAbortError) throw new SpiritError('aborted');
      throw err;
    }
    console.log(JSON.stringify({
      spirit: 'usage', model: res.model, effort: body.output_config.effort, speed: body.speed || 'standard', stop_reason: res.stop_reason, usage: res.usage,
    }));
    return res;
  };
}

/** 錯誤 → 可以記錄的摘要（不含請求內容） */
function describeError(err) {
  if (err instanceof SpiritError) return { kind: err.code, detail: err.detail == null ? null : err.detail };
  // 時間預算用完（AbortSignal 中止）；要在 APIError 之前判斷，因為它是 APIError 的子類別
  if (err instanceof Anthropic.APIUserAbortError) return { kind: 'timeout' };
  if (err instanceof Anthropic.RateLimitError) return { kind: 'rate_limit', status: err.status, request_id: err.requestID };
  if (err instanceof Anthropic.AuthenticationError) return { kind: 'auth', status: err.status };
  if (err instanceof Anthropic.APIConnectionTimeoutError) return { kind: 'timeout' };
  if (err instanceof Anthropic.APIConnectionError) return { kind: 'connection' };
  if (err instanceof Anthropic.APIError) return { kind: 'api', status: err.status, request_id: err.requestID };
  return { kind: 'internal', name: err && err.name, message: err && err.message };
}

module.exports = {
  MODEL, MAX_TOKENS, EFFORTS, DEFAULT_EFFORT, SCHEMA, WIRE_SCHEMA, SpiritError,
  fastOf,
  request, readReply, createModel, describeError, effortOf,
  CENTRAL_SCHEMA, CENTRAL_WIRE_SCHEMA, USED_KEYS,
};
