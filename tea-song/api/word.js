/*
 * POST /api/word：觀眾從精靈給的 3 個詞裡挑一個，送上茶山（中央詞庫）。
 * 請求 { "offerId": "…", "index": 0 } → 200 { ok: true, word, total }
 * 或 { "offerId": "…", "text": "等" }：觀眾自己在茶葉上寫的字（1–2 個漢字；手機遊戲 /meet 的茶葉），台羅從讀音表查；
 *   整個詞是華語詞（開心）就換成台語詞（歡喜 huann-hí，lib/spirit/taigi-words.js）：word 是 { han: 台語詞, tailo, mandarin: 觀眾寫的, … }；
 *   「…們」去掉「們」（人們 → 人、他們 → 怹），只寫「們」→ 422 blocked
 *   400 index 不是 0–2 或格式不對；410 這組詞已經上傳過或過期了；
 *   422 這個詞不能送上投影幕（lib/spirit/blocklist.js）或超過 10 個字（offer 都留著，可以改挑別的詞）；429 太頻繁；503 詞庫連不上
 *   送上來的詞同時排進待寫（lib/spirit/central.js）：投影端照送上來的順序，每首帶 3 個寫進接下來的歌
 *   送上來的詞先等 15 秒才上投影幕（後台馬上看得到、可以取消）；環境變數 SPIRIT_WORD_HOLD_S（0–120 的整數）可以改秒數。
 *   200 的回應另外帶 holdS（等幾秒）。投影幕的字型畫不出來的字 → 422（offer 留著）
 * 只存那一個詞與時間，不存 IP 或表單答案。錯誤訊息手機會直接顯示，所以都是給觀眾看的中文。
 */
'use strict';

const { createGate } = require('../lib/spirit/gate.js');
const { isJson, readJson, sendJson } = require('../lib/spirit/http.js');
const { createStore, defaultStore } = require('../lib/spirit/store.js');
const { isOfferId, takeWord, takeText, WORD_HOLD_MS } = require('../lib/spirit/central.js');

const MAX_BODY = 1024;
const PER_IP = { perMinute: 10, perHour: Infinity };
const MSG = {
  gone: '這組詞已經上傳過或過期了',
  blocked: '這個詞不能送上茶山，請換一個',
  long: '這個詞太長了（最多 10 個字），請換一個',
  glyph: '這個詞投影幕顯示不出來，請換一個',
  index: '請從三個詞裡挑一個',
  leaf: {
    empty: '請在茶葉上寫一個字',
    not_han: '茶葉上請寫漢字',
    too_long: '茶葉上寫一個字就好（最多兩個字）',
    blocked: '這個字不能送進茶壺，請換一個',
    glyph: '這個字投影幕顯示不出來，請換一個字',
    mandarin: '這是華語的寫法，請換成台語的講法',
  },
  bad: '請求的格式不對',
  large: '請求太大了',
  method: '只接受 POST',
  tired: '送得太快了，請稍等一分鐘再試',
  down: '茶山的詞庫暫時連不上，請稍後再試',
};

/** 觀眾的詞要等多久（毫秒）：opts.holdMs → 環境變數 SPIRIT_WORD_HOLD_S（0–120 的整數秒）→ 15 秒 */
function holdOf(o, env) {
  if (Number.isInteger(o.holdMs) && o.holdMs >= 0) return o.holdMs;
  const raw = String(env.SPIRIT_WORD_HOLD_S == null ? '' : env.SPIRIT_WORD_HOLD_S).trim();
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  return n >= 0 && n <= 120 ? n * 1000 : WORD_HOLD_MS;
}

/**
 * opts（測試用）：{ env, now, store, gateTimeoutMs, holdMs }
 */
function createHandler(opts) {
  const o = opts || {};
  const now = o.now || Date.now;
  const holdMs = holdOf(o, o.env || process.env);
  const store = o.store || (o.env ? createStore(o.env) : defaultStore());
  const admit = createGate({ name: 'word', key: null, ip: PER_IP, store, timeoutMs: o.gateTimeoutMs });

  return async function word(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { Allow: 'POST, OPTIONS' });
      res.end();
      return;
    }
    if (req.method !== 'POST') return sendJson(res, 405, { error: MSG.method }, { Allow: 'POST, OPTIONS' });
    if (!isJson(req)) return sendJson(res, 415, { error: MSG.bad });
    const body = await readJson(req, MAX_BODY).catch(() => ({ invalid: true }));
    if (body.tooLarge) return sendJson(res, 413, { error: MSG.large });
    const v = body.value;
    if (body.invalid || !v || typeof v !== 'object' || Array.isArray(v)) return sendJson(res, 400, { error: MSG.bad });
    // 先檢查 index：不合格的請求不會把 offer 用掉
    const own = typeof v.text === 'string';
    if (own && Array.from(v.text).length > 20) return sendJson(res, 422, { error: MSG.leaf.too_long });
    if (!own && (!Number.isInteger(v.index) || v.index < 0 || v.index > 2)) return sendJson(res, 400, { error: MSG.index });
    if (!isOfferId(v.offerId)) return sendJson(res, 400, { error: MSG.bad });
    if (!(await admit(req, now()))) return sendJson(res, 429, { error: MSG.tired });

    let out;
    try {
      out = own ? await takeText(store, v.offerId, v.text, now(), undefined, { holdMs })
        : await takeWord(store, v.offerId, v.index, now(), { holdMs });
    } catch (err) {
      console.error(JSON.stringify({ spirit: 'store', op: 'word', kind: 'failed', error: err && (err.code || err.name) }));
      return sendJson(res, 503, { error: MSG.down });
    }
    if (!out) return sendJson(res, 410, { error: MSG.gone });
    if (out.problem) return sendJson(res, 422, { error: MSG.leaf[out.problem] || MSG.leaf.blocked });
    if (out.blocked) return sendJson(res, 422, { error: MSG.blocked });
    if (out.tooLong) return sendJson(res, 422, { error: MSG.long });
    if (out.glyph) return sendJson(res, 422, { error: MSG.glyph });
    return sendJson(res, 200, { ok: true, word: out.word, total: out.total, holdS: Math.round(holdMs / 1000) });
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
