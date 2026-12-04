/*
 * /api/central：投影端（stage.html）用。
 *   GET   目前的中央歌、之前幾首（投影端輪流顯示）、最新 24 個詞、累計上傳數、待寫的詞、是不是有人正在寫、due（該不該寫新歌）。
 *         3 個 Redis 指令（一個 pipeline），CDN 快取 5 秒。觀眾剛送的詞等 15 秒才出現（words、pending、total 都不含它；
 *         有在等的詞時多一個 nextAt：最早的那個什麼時候出現，投影端可以那時再問一次）。
 *         有待寫的詞、已經有歌、沒有人正在寫時多一個 dueAt：下一首最早什麼時候開始寫（上一首開始寫＋2 分鐘，冷卻更晚就照冷卻），
 *         投影端那時再問一次，due 就請寫歌（從已經讀到的資料算，不多花 Redis 指令）。
 *         網址不能帶查詢字串（?…）：每個不同的查詢字串都會繞過 CDN 快取、直接花 Redis 指令，所以一律 400、不碰 Redis。
 *         另外每個執行個體裡每個 IP 每分鐘最多 30 次（記憶體計數，不花 Redis 指令；投影端每 30 秒一次）。
 *   POST  due 時請精靈把待寫的詞寫成一首新歌（生成鎖 150 秒；拿不到鎖回 202）。每個 IP 每分鐘 2 次（投影端兩次請寫歌至少隔 30 秒）。
 *         due：有待寫的詞，而且距上一首開始寫至少 2 分鐘（環境變數 SPIRIT_CENTRAL_GAP_S，30–600 秒；見 lib/spirit/central.js 的 centralGapOf）。
 *         寫失敗之後有冷卻（30 秒、1、2、4…最多 5 分鐘，見 lib/spirit/central.js），冷卻中不 due。
 * 回應都是 JSON；錯誤是 { error: "…" }，內部錯誤只記在伺服器 log。
 */
'use strict';

const { createModel, describeError } = require('../lib/spirit/claude.js');
const { createGate, createLimiter, clientIp, ipBucket } = require('../lib/spirit/gate.js');
const { isJson, sendJson } = require('../lib/spirit/http.js');
const { createStore, defaultStore } = require('../lib/spirit/store.js');
const { readState, publicState, runCentral, centralGapOf } = require('../lib/spirit/central.js');

// vercel.json 給函式 120 秒；鎖是 150 秒，一定比函式活得久
const TIME_BUDGET_MS = 110000;
const PER_IP = { perMinute: 2, perHour: Infinity };
const GET_PER_IP = { perMinute: 30, perHour: 900 };
const CACHE = 'public, s-maxage=5, stale-while-revalidate=10';
const MSG = {
  method: '只接受 GET 或 POST',
  bad: '請求的格式不對',
  tired: '請求太頻繁了，請稍後再試',
  down: '茶山的詞庫暫時連不上，請稍後再試',
  off: '精靈暫時休息中',
};

/**
 * opts（測試用）：{ model, env, now, store, gateTimeoutMs }
 */
function createHandler(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const now = o.now || Date.now;
  const store = o.store || (o.env ? createStore(o.env) : defaultStore());
  const admit = createGate({ name: 'central', key: null, ip: PER_IP, store, timeoutMs: o.gateTimeoutMs });
  const allowGet = createLimiter(GET_PER_IP);
  const model = o.model || createModel();
  const gapMs = centralGapOf(env);   // 兩首中央歌至少隔多久（SPIRIT_CENTRAL_GAP_S；預設 2 分鐘）

  async function get(req, res) {
    if (String(req.url || '').includes('?')) return sendJson(res, 400, { error: MSG.bad });
    if (!allowGet('ip:' + ipBucket(clientIp(req)), now())) return sendJson(res, 429, { error: MSG.tired });
    let state;
    try {
      // 觀眾剛送的詞要等 15 秒（showAt）才算數：照現在的時間濾。CDN 快取的回應只會讓詞晚一點出現，不會提早
      const t = now();
      state = await readState(store, t);
    } catch (err) {
      console.error(JSON.stringify({ spirit: 'store', op: 'central_get', kind: 'failed', error: err && (err.code || err.name) }));
      return sendJson(res, 503, { error: MSG.down });
    }
    return sendJson(res, 200, publicState(state, now(), { gapMs }), { 'Cache-Control': CACHE });
  }

  async function post(req, res) {
    if (env.SPIRIT_DISABLED === '1') return sendJson(res, 503, { error: MSG.off });
    if (!o.model && !env.ANTHROPIC_API_KEY) return sendJson(res, 503, { error: MSG.off });
    // 投影端送 application/json；別的網站不經預檢送不進來（見 lib/spirit/http.js）。body 用不到
    if (!isJson(req)) return sendJson(res, 415, { error: MSG.bad });
    if (!(await admit(req, now()))) return sendJson(res, 429, { error: MSG.tired });
    let out;
    try {
      out = await runCentral(store, { model, now, env, deadline: Date.now() + TIME_BUDGET_MS, describe: describeError });
    } catch (err) {
      console.error(JSON.stringify({ spirit: 'store', op: 'central_post', kind: 'failed', error: err && (err.code || err.name) }));
      return sendJson(res, 503, { error: MSG.down });
    }
    return sendJson(res, out.status, out.body);
  }

  return async function central(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { Allow: 'GET, POST, OPTIONS' });
      res.end();
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') return get(req, res);
    if (req.method === 'POST') return post(req, res);
    return sendJson(res, 405, { error: MSG.method }, { Allow: 'GET, POST, OPTIONS' });
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.LIMITS = { PER_IP, GET_PER_IP };
