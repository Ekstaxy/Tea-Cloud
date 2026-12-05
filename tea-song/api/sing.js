/*
 * GET /api/sing：演唱者字卡（/sing）的歌單。公開、不用密碼（只給歌詞，沒有別的東西）。CENTRAL-SPEC.md「演唱者字卡的歌單」。
 *   200 { rev, updatedAt, items: [{ key, kind: 'book'|'custom'|'stage', song }] }（照後台排的順序）
 *       song：{ title, role: '哥'|'妹'|null, lines: [{ han, tailo, join? }], translation, notes: [..], source?, at? }（lib/spirit/sing.js）
 *       後台還沒存過 → 書上的六首照順序（rev 0、updatedAt 0）
 *   503 { error }：Redis 連不上（頁面留著已經有的，或改用書上的六首）
 * 1 個 Redis 指令（GET xb:sing）。Cache-Control: no-store（後台改了，頁面下一次問就要看到；頁面每 10 秒問一次）。
 * 網址帶查詢字串（?…）一律 400、不碰 Redis（同 api/central.js）。每個執行個體每個 IP 每分鐘最多 240 次（記憶體計數，不花 Redis 指令）：
 *   活動現場的投影筆電、工作人員、演唱者的手機多半共用場地 Wi-Fi 的同一個 IP，一台 /sing 每分鐘約 6 次（每 10 秒＋回到頁面、後台廣播時多問），
 *   240 次約是 40 台一起開著；被擋下的頁面也只是留著現在的歌單、下一輪再問。最壞一分鐘 240 個 Redis 指令。
 * 只接受 GET（OPTIONS 204）；其他 405。不給 CORS 標頭。
 */
'use strict';

const { createLimiter, clientIp, ipBucket } = require('../lib/spirit/gate.js');
const { sendJson } = require('../lib/spirit/http.js');
const { createStore, defaultStore } = require('../lib/spirit/store.js');
const { readSing, publicSing } = require('../lib/spirit/sing.js');

const PER_IP = { perMinute: 240, perHour: Infinity };   // 共用場地 Wi-Fi 的約 40 台 /sing（見上面）
const ALLOW = 'GET, OPTIONS';
const MSG = {
  method: '只接受 GET',
  bad: '請求的格式不對',
  tired: '請求太頻繁了，請稍後再試',
  down: '字卡的歌單暫時連不上，請稍後再試',
};

/**
 * opts（測試用）：{ env, now, store }
 */
function createHandler(opts) {
  const o = opts || {};
  const now = o.now || Date.now;
  const store = o.store || (o.env ? createStore(o.env) : defaultStore());
  const allow = createLimiter(PER_IP);

  return async function sing(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { Allow: ALLOW });
      res.end();
      return;
    }
    if (req.method !== 'GET') return sendJson(res, 405, { error: MSG.method }, { Allow: ALLOW });
    if (String(req.url || '').includes('?')) return sendJson(res, 400, { error: MSG.bad });
    if (!allow('ip:' + ipBucket(clientIp(req)), now())) return sendJson(res, 429, { error: MSG.tired });
    let state;
    try {
      state = await readSing(store);
    } catch (err) {
      console.error(JSON.stringify({ spirit: 'store', op: 'sing_get', kind: 'failed', error: err && (err.code || err.name) }));
      return sendJson(res, 503, { error: MSG.down });
    }
    return sendJson(res, 200, publicSing(state));
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.LIMITS = { PER_IP };
