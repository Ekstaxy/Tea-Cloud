/*
 * 頻率限制。
 *   - Upstash 可用時（store.limiter）用 @upstash/ratelimit 的滑動視窗，所有執行個體共用一份計數。
 *   - 記憶體計數（createLimiter／createAdmission）：沒有 Upstash 時用；Upstash 出錯或逾時也退回這裡，
 *     請求不會因為 Redis 連不上而失敗（換執行環境會重置、多台各算各的，只是退而求其次）。
 * Redis 裡的 key 只放 IP／手機 id 的 HMAC-SHA256 前 16 碼（金鑰只在伺服器，見 store.hashId），不存原本的 IP。
 * IPv6 以 /64 為單位算（一般用戶拿到的是一整段 /64，換位址不能繞過 IP 的上限）；IPv4-mapped 位址當成 IPv4。
 */
'use strict';

const crypto = require('crypto');
const net = require('net');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
// 手機在 localStorage 存的隨機 id，放在 X-Spirit-Device 標頭
const DEVICE_RE = /^[A-Za-z0-9_-]{16,64}$/;
// 等 Upstash 最多這麼久，再久就改用記憶體計數（store 自己也有逾時，這裡再保險一次）
const GATE_TIMEOUT_MS = 2500;
// 被 Upstash 擋下的記錄最多留幾筆（每筆到該視窗的 reset 就失效）
const DENY_MAX = 5000;

/**
 * 滑動視窗計數：每個 key 每分鐘最多 perMinute 次、每小時最多 perHour 次（perMinute 給 0 表示不限）。
 * allow(key, now) 檢查並記一次；peek 只檢查、record 只記，給「兩個限制都過了才一起記」用。
 */
function createLimiter(opts) {
  const o = opts || {};
  const perMinute = o.perMinute === undefined ? 3 : o.perMinute;
  const perHour = o.perHour === undefined ? 20 : o.perHour;
  const hits = new Map();
  function prune(now) {
    for (const [key, list] of hits) if (!list.length || now - list[list.length - 1] >= HOUR) hits.delete(key);
  }
  function recent(key, now) {
    return (hits.get(key) || []).filter((t) => now - t < HOUR);
  }
  function peek(key, now) {
    const list = recent(key, now);
    const lastMinute = list.filter((t) => now - t < MINUTE).length;
    return (!perMinute || lastMinute < perMinute) && list.length < perHour;
  }
  function record(key, now) {
    const list = recent(key, now);
    list.push(now);
    hits.set(key, list);
    if (hits.size > 5000) prune(now);
  }
  function allow(key, now) {
    const ok = peek(key, now);
    if (ok) record(key, now);
    return ok;
  }
  allow.peek = peek;
  allow.record = record;
  return allow;
}

function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || String(req.headers['x-real-ip'] || '').trim() || (req.socket && req.socket.remoteAddress) || 'unknown';
}

/** IPv6 → 8 個 16 位元的數字；不是 IPv6 回傳 null */
function ipv6Groups(ip) {
  if (!net.isIPv6(ip)) return null;
  let s = ip;
  const tail = s.match(/(\d{1,3}(?:\.\d{1,3}){3})$/); // 結尾是 IPv4（::ffff:1.2.3.4、64:ff9b::1.2.3.4）
  if (tail) {
    const b = tail[1].split('.').map(Number);
    s = s.slice(0, -tail[1].length) + ((b[0] << 8) | b[1]).toString(16) + ':' + ((b[2] << 8) | b[3]).toString(16);
  }
  const [head, rest] = s.split('::');
  const part = (x) => (x ? x.split(':') : []);
  const h = part(head);
  const r = rest === undefined ? [] : part(rest);
  const fill = rest === undefined ? [] : Array(8 - h.length - r.length).fill('0');
  return [...h, ...fill, ...r].map((g) => parseInt(g, 16) || 0);
}

/**
 * 頻率限制用的 IP 單位：IPv4 照原樣；IPv4-mapped IPv6 → IPv4；其他 IPv6 → 前 64 位元（"2001:db8:1:2::/64"）。
 * 看不懂的字串照原樣（例如 unknown）。
 */
function ipBucket(raw) {
  let ip = String(raw || '').trim();
  if (ip.startsWith('[')) ip = ip.slice(1, ip.indexOf(']') > 0 ? ip.indexOf(']') : undefined);
  const zone = ip.indexOf('%');
  if (zone >= 0) ip = ip.slice(0, zone);
  if (net.isIPv4(ip)) return ip;
  const g = ipv6Groups(ip);
  if (!g) return String(raw || '').trim() || 'unknown';
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join('.');
  }
  return g.slice(0, 4).map((x) => x.toString(16)).join(':') + '::/64';
}

/** X-Spirit-Device 標頭：16–64 個 [A-Za-z0-9_-]；沒有或格式不對回傳 null */
function deviceId(req) {
  const v = req.headers['x-spirit-device'];
  return typeof v === 'string' && DEVICE_RE.test(v) ? v : null;
}

// store 沒有 hashId 時用的金鑰：這個執行個體裡隨機產生（只有本機記憶體計數用得到）
const LOCAL_ID_KEY = crypto.randomBytes(32);
/** IP／手機 id → HMAC-SHA256 前 16 碼（存進 Redis 的只有這個）；key 不給時用這個執行個體的隨機金鑰 */
function hashId(s, key) {
  return crypto.createHmac('sha256', key || LOCAL_ID_KEY).update(String(s)).digest('hex').slice(0, 16);
}

/**
 * 記憶體版的兩層限制（第二階段的寫法）：
 *   - 有 X-Spirit-Device：以手機計（limiter）；沒有：以 IP 計
 *   - 另外同一個 IP 的總量（ipLimiter）
 * 兩個限制都過了才記，被擋下的那次不會吃掉另一邊的額度。
 * 預設值是第二階段的（IP 只有每小時 60 次）；api/spirit.js 會傳入第三階段的 limiter（IP 另有每分鐘 10 次）。
 * 回傳的 admit(req, now) 另外有 admit.peek（只檢查）與 admit.record（只記），給 createGate 當 Upstash 的前置過濾。
 */
function createAdmission(opts) {
  const o = opts || {};
  const perKey = o.limiter || createLimiter({ perMinute: 3, perHour: 20 });
  const perIp = o.ipLimiter || createLimiter({ perMinute: 0, perHour: 60 });
  const keys = (req) => {
    const ip = ipBucket(clientIp(req));
    const dev = deviceId(req);
    return { key: dev ? 'device:' + dev : 'ip:' + ip, ipKey: 'ip:' + ip };
  };
  function peek(req, now) {
    const { key, ipKey } = keys(req);
    const peekKey = perKey.peek ? perKey.peek(key, now) : true;
    return peekKey && perIp.peek(ipKey, now);
  }
  function record(req, now) {
    const { key, ipKey } = keys(req);
    if (perKey.record) perKey.record(key, now);
    perIp.record(ipKey, now);
  }
  function admit(req, now) {
    const { key, ipKey } = keys(req);
    const peekKey = perKey.peek ? perKey.peek(key, now) : true;
    if (!peekKey || !perIp.peek(ipKey, now)) return false;
    if (perKey.record) perKey.record(key, now);
    else if (!perKey(key, now)) return false; // 測試換進來的單純 allow 函式
    perIp.record(ipKey, now);
    return true;
  }
  // 單純 allow 函式沒辦法只看不記，就不提供前置過濾
  if (perKey.peek && perKey.record) {
    admit.peek = peek;
    admit.record = record;
  }
  return admit;
}

// 只限制 IP 時，「手機那一層」用這個（永遠過、不記）
const NO_LIMIT = Object.assign(() => true, { peek: () => true, record: () => {} });

function windows(rule) {
  const out = [];
  if (rule && rule.perMinute > 0 && Number.isFinite(rule.perMinute)) out.push({ tokens: rule.perMinute, ms: MINUTE, label: '1m' });
  if (rule && rule.perHour > 0 && Number.isFinite(rule.perHour)) out.push({ tokens: rule.perHour, ms: HOUR, label: '1h' });
  return out;
}

/**
 * 頻率限制的閘門：async (req, now) → true（放行）| false（429）
 * opts：
 *   name     Upstash 的 key 前綴（xb:rl:<name>:…）
 *   key      { perMinute, perHour }：有 X-Spirit-Device 時每支手機、沒有時每個 IP；null 表示只看 IP
 *   ip       { perMinute, perHour }：每個 IP 的總量（有沒有帶手機 id 都算進來）
 *   store    lib/spirit/store.js 的 store；有 limiter（Upstash）就用它，否則只用記憶體計數
 *   memory   （選填）記憶體計數用的 admit(req, now)；預設照 key／ip 建 createAdmission
 *   timeoutMs（選填）等 Upstash 的上限
 *   log      （選填）退回記憶體計數時記一行（預設 console.error）
 * Upstash 那條路：
 *   1. 先看記憶體計數（只看不記）：這個執行個體自己放行的就已經到上限，Upstash 一定也會擋，不用花 Redis 指令。
 *   2. 再看「之前被 Upstash 擋下、還沒到 reset」的記錄（同 @upstash/ratelimit 的 ephemeral cache，但涵蓋所有視窗），
 *      一直被擋還一直送的請求不會每次都花 Redis 指令。
 *   3. 所有視窗一起扣（並行）；有一個不過就把其他已經扣的退回去，被擋下的不吃額度。放行了才記進記憶體計數。
 */
function createGate(opts) {
  const o = opts || {};
  const name = o.name || 'gate';
  const memory = o.memory || createAdmission({
    limiter: o.key ? createLimiter(o.key) : NO_LIMIT,
    ipLimiter: createLimiter(o.ip || { perMinute: 0, perHour: 60 }),
  });
  const timeoutMs = o.timeoutMs || GATE_TIMEOUT_MS;
  const log = o.log || ((line) => console.error(line));
  const store = o.store || null;
  const hash = store && typeof store.hashId === 'function' ? store.hashId : (s) => hashId(s);
  const denied = new Map(); // `${limiter}|${id}` → reset（毫秒）

  function isDenied(k, now) {
    const until = denied.get(k);
    if (until === undefined) return false;
    if (until > now) return true;
    denied.delete(k);
    return false;
  }
  function deny(k, until, now) {
    if (!(until > now)) return;
    if (denied.size >= DENY_MAX) for (const [x, u] of denied) if (!(u > now)) denied.delete(x);
    if (denied.size < DENY_MAX) denied.set(k, until);
  }

  async function remote(req, now) {
    const ip = ipBucket(clientIp(req));
    const dev = o.key ? deviceId(req) : null;
    const checks = [];
    if (o.key) {
      const id = dev ? 'd:' + hash(dev) : 'i:' + hash(ip);
      for (const w of windows(o.key)) checks.push({ label: `${name}:key:${w.label}`, w, id });
    }
    for (const w of windows(o.ip)) checks.push({ label: `${name}:ip:${w.label}`, w, id: 'i:' + hash(ip) });
    if (checks.some((c) => isDenied(c.label + '|' + c.id, now))) return false;
    for (const c of checks) c.rl = store.limiter(c.label, c.w.tokens, c.w.ms);
    const results = await Promise.all(checks.map((c) => c.rl.limit(c.id)));
    if (results.every((r) => r && r.success)) return true;
    checks.forEach((c, i) => { if (results[i] && !results[i].success) deny(c.label + '|' + c.id, Number(results[i].reset), now); });
    // 被擋下的不吃額度：把這次已經扣掉的退回去
    await Promise.all(checks.filter((c, i) => results[i] && results[i].success).map((c) => c.rl.limit(c.id, { rate: -1 })));
    return false;
  }

  return async function admit(req, now) {
    if (store && typeof store.limiter === 'function') {
      if (typeof memory.peek === 'function' && !memory.peek(req, now)) return false;
      let timer;
      let ok;
      try {
        ok = await Promise.race([
          remote(req, now),
          new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('gate timeout')), timeoutMs); }),
        ]);
      } catch (err) {
        log(JSON.stringify({ spirit: 'store', op: 'ratelimit', kind: 'fallback_memory', gate: name, error: err && (err.code || err.name) }));
        return memory(req, now);
      } finally {
        clearTimeout(timer);
      }
      if (ok && typeof memory.record === 'function') memory.record(req, now);
      return ok;
    }
    return memory(req, now);
  };
}

module.exports = {
  MINUTE, HOUR, DEVICE_RE, createLimiter, createAdmission, createGate, clientIp, ipBucket, deviceId, hashId,
};
