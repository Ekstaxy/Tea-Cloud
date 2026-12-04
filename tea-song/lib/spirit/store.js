/*
 * 所有 Redis 存取都經過這裡。兩種實作、同一個介面：
 *   - Upstash（@upstash/redis＋@upstash/ratelimit）：環境變數 KV_REST_API_URL 與 KV_REST_API_TOKEN 都有時用
 *   - 記憶體：其他情況（本機、測試）。重新啟動就清空，多個執行個體也各存各的
 *
 * 介面（全部回傳 Promise；值一律是字串，JSON 由呼叫端自己轉）：
 *   get(key) → string | null
 *   mget(key, key, …) → [string | null, …]（一個 Redis 指令）
 *   set(key, value, { ex（秒）, nx }) → 'OK' | null（nx 時 key 已經存在）
 *   getdel(key) → string | null
 *   del(key) → 刪掉的數量
 *   lpush(key, value) → 新長度；ltrim(key, start, stop)；lrange(key, start, stop) → string[]；llen(key)
 *   lrem(key, count, value) → 刪掉的數量（count 0：全部；正數從頭、負數從尾）
 *   rpush(key, value, value, …) → 新長度（一次放好幾個、放在尾巴；後台「清空重新開始」備份清單用）
 *   expire(key, 秒) → 1（設好了）｜0（沒有這個 key）
 *   incr(key) → 新值（數字）；decrby(key, n) → 新值（數字）
 *   zincrby(key, increment, member) → 新分數（數字）；zrem(key, member) → 刪掉的數量
 *   ztop(key, n) → [{ member, score }]，分數高的在前（ZRANGE key 0 n-1 REV WITHSCORES）
 *   batch([[指令, ...參數], …], { atomic }) → 每個指令的結果；一次往返，每個指令仍算一個 Redis 指令。
 *       Upstash：預設是 pipeline；atomic: true 用 MULTI/EXEC（全部一起寫進去，不會只寫一半）
 *   limiter(name, tokens, windowMs) → { limit(id, { rate }?) → { success, reset? } }
 *       （只有 Upstash 有；rate -1 是退回一次；reset 是這個視窗重新計算的時間，毫秒）
 *   hashId(s) → 16 個十六進位字元：頻率限制的 key 用（IP／手機 id 的 HMAC-SHA256，金鑰只在伺服器）
 *
 * 環境分開：Upstash 的 key 在正式環境（VERCEL_ENV=production）照原樣（xb:…）；
 * 其他環境前面加上環境名稱（preview:xb:…、development:xb:…；沒有 VERCEL_ENV 時 local:xb:…），
 * 預覽部署或本機接上同一個資料庫時，不會寫到正式的詞庫、中央歌與頻率計數。
 *
 * 金鑰只交給 @upstash/redis，這裡不印、不記。
 */
'use strict';

const crypto = require('crypto');

// 一次 Redis 呼叫最多等這麼久；連不上時呼叫端要能退回（頻率限制改用記憶體計數、offer 存不了就不給上傳）
const TIMEOUT_MS = 2000;
const COMMANDS = ['get', 'mget', 'set', 'getdel', 'del', 'lpush', 'rpush', 'ltrim', 'lrange', 'llen', 'lrem', 'expire', 'incr', 'decrby', 'zincrby', 'zrem', 'ztop'];
const NAMESPACE_RE = /^[a-z0-9-]{1,32}$/;

class StoreError extends Error {
  constructor(code) {
    super(code);
    this.name = 'StoreError';
    this.code = code;
  }
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new StoreError('timeout')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** ZRANGE … WITHSCORES 的扁平陣列 [member, score, member, score…] → [{ member, score }] */
function pairs(flat) {
  const out = [];
  const list = Array.isArray(flat) ? flat : [];
  for (let i = 0; i + 1 < list.length; i += 2) out.push({ member: String(list[i]), score: Number(list[i + 1]) });
  return out;
}

/**
 * 這個環境的 key 前綴：正式環境是空字串（key 照原樣），其他環境是「環境名稱:」。
 * env：{ VERCEL_ENV }；沒有或格式不對時當作 local
 */
function namespaceOf(env) {
  const e = String((env && env.VERCEL_ENV) || '').trim().toLowerCase();
  if (e === 'production') return '';
  return (NAMESPACE_RE.test(e) ? e : 'local') + ':';
}

/** HMAC-SHA256 前 16 碼；key 是 Buffer */
function makeHasher(key) {
  return (s) => crypto.createHmac('sha256', key).update(String(s)).digest('hex').slice(0, 16);
}

/**
 * 頻率限制 id 的 HMAC 金鑰：SPIRIT_ID_SECRET（有設定、至少 16 字時）；否則由 KV_REST_API_TOKEN 用 HMAC 推出來
 * （所有執行個體都一樣，同一支手機在哪一台都算同一個 id；Redis 裡看不到原本的 IP，也沒辦法列舉回推）。
 */
function idSecret(env) {
  const own = env && typeof env.SPIRIT_ID_SECRET === 'string' && env.SPIRIT_ID_SECRET.length >= 16 ? env.SPIRIT_ID_SECRET : null;
  if (own) return crypto.createHash('sha256').update(own).digest();
  return crypto.createHmac('sha256', String((env && env.KV_REST_API_TOKEN) || '')).update('tea-song xb:rl id v1').digest();
}

/* ---------- Upstash ---------- */

/**
 * env：{ KV_REST_API_URL, KV_REST_API_TOKEN, VERCEL_ENV?, SPIRIT_ID_SECRET? }
 * opts（測試用）：{ redis（換掉 @upstash/redis 的用戶端）, ratelimitRedis, Ratelimit, timeoutMs }
 */
function createUpstashStore(env, opts) {
  const o = opts || {};
  const timeoutMs = o.timeoutMs || TIMEOUT_MS;
  const ns = namespaceOf(env);
  const K = (k) => ns + k;
  let redis = o.redis || null;
  let rlRedis = o.ratelimitRedis || o.redis || null;
  let Ratelimit = o.Ratelimit || null;
  // 重試一次就好：Redis 連不上時要快點退回，不要讓手機等（預設會重試 5 次、越等越久）
  const config = (extra) => Object.assign({
    url: env.KV_REST_API_URL,
    token: env.KV_REST_API_TOKEN,
    retry: { retries: 1, backoff: () => 100 },
    enableTelemetry: false,
    latencyLogging: false,
  }, extra);
  function client() {
    if (!redis) {
      const { Redis } = require('@upstash/redis');
      // 值一律照字串存取（不自動 JSON.parse），和記憶體版一樣
      redis = new Redis(config({ automaticDeserialization: false }));
    }
    return redis;
  }
  const run = (p) => withTimeout(Promise.resolve().then(p), timeoutMs);
  // 指令 → 對 @upstash/redis（或它的 pipeline／multi）的呼叫；key 都加上這個環境的前綴；ztop 回來要再整理
  const call = {
    get: (r, k) => r.get(K(k)),
    mget: (r, ...ks) => r.mget(...ks.map(K)),
    set: (r, k, v, so) => {
      const s = so || {};
      const ro = {};
      if (s.ex) ro.ex = s.ex;
      if (s.nx) ro.nx = true;
      return Object.keys(ro).length ? r.set(K(k), v, ro) : r.set(K(k), v);
    },
    getdel: (r, k) => r.getdel(K(k)),
    del: (r, k) => r.del(K(k)),
    lpush: (r, k, v) => r.lpush(K(k), v),
    rpush: (r, k, ...vs) => r.rpush(K(k), ...vs),
    ltrim: (r, k, a, b) => r.ltrim(K(k), a, b),
    lrange: (r, k, a, b) => r.lrange(K(k), a, b),
    llen: (r, k) => r.llen(K(k)),
    lrem: (r, k, n, v) => r.lrem(K(k), n, v),
    expire: (r, k, sec) => r.expire(K(k), sec),
    incr: (r, k) => r.incr(K(k)),
    decrby: (r, k, n) => r.decrby(K(k), n),
    zincrby: (r, k, n, m) => r.zincrby(K(k), n, m),
    zrem: (r, k, m) => r.zrem(K(k), m),
    ztop: (r, k, n) => r.zrange(K(k), 0, n - 1, { rev: true, withScores: true }),
  };
  const str = (v) => (v == null ? null : String(v));
  const post = {
    incr: Number,
    decrby: Number,
    rpush: Number,
    expire: Number,
    zincrby: Number,
    ztop: pairs,
    set: (v) => (v === 'OK' ? 'OK' : null),
    get: str,
    getdel: str,
    mget: (v) => (Array.isArray(v) ? v.map(str) : []),
    lrange: (v) => (Array.isArray(v) ? v.map(String) : []),
  };
  const finish = (name, v) => (post[name] ? post[name](v) : v);

  const store = { kind: 'upstash', namespace: ns };
  for (const name of COMMANDS) {
    store[name] = (...args) => run(async () => finish(name, await call[name](client(), ...args)));
  }
  store.batch = (cmds, bo) => run(async () => {
    const p = bo && bo.atomic ? client().multi() : client().pipeline();
    for (const [name, ...args] of cmds) call[name](p, ...args);
    const res = await p.exec();
    return cmds.map(([name], i) => finish(name, res[i]));
  });
  store.hashId = makeHasher(idSecret(env));

  const limiters = new Map();
  store.limiter = (name, tokens, windowMs) => {
    const id = `${name}|${tokens}|${windowMs}`;
    if (!limiters.has(id)) {
      if (!Ratelimit) Ratelimit = require('@upstash/ratelimit').Ratelimit;
      if (!rlRedis) {
        const { Redis } = require('@upstash/redis');
        rlRedis = new Redis(config({})); // @upstash/ratelimit 用預設的反序列化
      }
      const rl = new Ratelimit({
        redis: rlRedis,
        limiter: Ratelimit.slidingWindow(tokens, `${windowMs} ms`),
        prefix: ns + 'xb:rl:' + name,
        analytics: false,
        timeout: 0, // 不要「逾時就放行」：逾時由這裡丟錯，呼叫端改用記憶體計數
        enableTelemetry: false,
      });
      limiters.set(id, {
        limit: (key, lo) => run(async () => {
          const r = await rl.limit(key, lo && lo.rate ? { rate: lo.rate } : undefined);
          const out = { success: Boolean(r && r.success) };
          if (r && Number.isFinite(r.reset)) out.reset = r.reset;
          return out;
        }),
      });
    }
    return limiters.get(id);
  };
  return store;
}

/* ---------- 記憶體 ---------- */

/**
 * opts：{ now（時鐘，給過期與 ratelimit 用；預設 Date.now）,
 *         ratelimit（true：也提供 limiter，模擬 @upstash/ratelimit 的介面；測試 Upstash 那條路用） }
 * stats.commands 是累計的 Redis 指令數（batch 裡每個指令各算一個），stats.log 是指令名稱。
 */
function createMemoryStore(opts) {
  const o = opts || {};
  const now = o.now || Date.now;
  const map = new Map(); // key → { type: 'string' | 'list' | 'zset', value, expires }
  const stats = { commands: 0, log: [] };

  function entry(key, type) {
    const e = map.get(key);
    if (e && e.expires && e.expires <= now()) { map.delete(key); return null; }
    if (e && type && e.type !== type) throw new StoreError('wrong_type');
    return e || null;
  }
  function count(name) {
    stats.commands++;
    stats.log.push(name);
  }
  // Redis 的 LRANGE／LTRIM：負數從尾巴算，stop 含在內
  function span(len, start, stop) {
    const a = start < 0 ? Math.max(0, len + start) : start;
    const b = stop < 0 ? len + stop : Math.min(stop, len - 1);
    return [a, b];
  }
  const impl = {
    get(k) { const e = entry(k, 'string'); return e ? e.value : null; },
    // 和 Redis 一樣：不是字串的 key 回 null，不丟錯
    mget(...ks) { return ks.map((k) => { const e = entry(k); return e && e.type === 'string' ? e.value : null; }); },
    set(k, v, so) {
      const s = so || {};
      if (s.nx && entry(k)) return null;
      map.set(k, { type: 'string', value: String(v), expires: s.ex ? now() + s.ex * 1000 : 0 });
      return 'OK';
    },
    getdel(k) { const e = entry(k, 'string'); if (!e) return null; map.delete(k); return e.value; },
    del(k) { const e = entry(k); map.delete(k); return e ? 1 : 0; },
    lpush(k, v) {
      const e = entry(k, 'list') || { type: 'list', value: [], expires: 0 };
      e.value.unshift(String(v));
      map.set(k, e);
      return e.value.length;
    },
    rpush(k, ...vs) {
      const e = entry(k, 'list') || { type: 'list', value: [], expires: 0 };
      for (const v of vs) e.value.push(String(v));
      map.set(k, e);
      return e.value.length;
    },
    ltrim(k, start, stop) {
      const e = entry(k, 'list');
      if (!e) return 'OK';
      const [a, b] = span(e.value.length, start, stop);
      e.value = a > b ? [] : e.value.slice(a, b + 1);
      if (!e.value.length) map.delete(k);
      return 'OK';
    },
    lrange(k, start, stop) {
      const e = entry(k, 'list');
      if (!e) return [];
      const [a, b] = span(e.value.length, start, stop);
      return a > b ? [] : e.value.slice(a, b + 1);
    },
    llen(k) { const e = entry(k, 'list'); return e ? e.value.length : 0; },
    lrem(k, n, v) {
      const e = entry(k, 'list');
      if (!e) return 0;
      const want = String(v);
      const limit = Number(n) === 0 ? Infinity : Math.abs(Number(n));
      const idx = e.value.map((x, i) => (x === want ? i : -1)).filter((i) => i >= 0);
      const drop = new Set((Number(n) < 0 ? idx.reverse() : idx).slice(0, limit));
      e.value = e.value.filter((x, i) => !drop.has(i));
      if (!e.value.length) map.delete(k);
      return drop.size;
    },
    expire(k, sec) {
      const e = entry(k);
      if (!e) return 0;
      e.expires = now() + Number(sec) * 1000;
      return 1;
    },
    incr(k) {
      const e = entry(k, 'string');
      const n = (e ? Number(e.value) : 0) + 1;
      map.set(k, { type: 'string', value: String(n), expires: e ? e.expires : 0 });
      return n;
    },
    decrby(k, d) {
      const e = entry(k, 'string');
      const n = (e ? Number(e.value) : 0) - Number(d);
      map.set(k, { type: 'string', value: String(n), expires: e ? e.expires : 0 });
      return n;
    },
    zincrby(k, n, m) {
      const e = entry(k, 'zset') || { type: 'zset', value: new Map(), expires: 0 };
      const v = (e.value.get(String(m)) || 0) + Number(n);
      e.value.set(String(m), v);
      map.set(k, e);
      return v;
    },
    zrem(k, m) {
      const e = entry(k, 'zset');
      if (!e || !e.value.has(String(m))) return 0;
      e.value.delete(String(m));
      if (!e.value.size) map.delete(k);
      return 1;
    },
    ztop(k, n) {
      const e = entry(k, 'zset');
      if (!e) return [];
      // 同分時照 Redis：REV 是成員字典序由大到小
      return [...e.value.entries()]
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
        .slice(0, n)
        .map(([member, score]) => ({ member, score }));
    },
  };

  const store = { kind: 'memory', namespace: '', stats };
  for (const name of COMMANDS) {
    store[name] = async (...args) => { count(name); return impl[name](...args); };
  }
  // 記憶體版本來就不會只寫一半：atomic 不用另外處理
  store.batch = async (cmds) => cmds.map(([name, ...args]) => { count(name); return impl[name](...args); });
  // 只在這個執行個體裡用，金鑰隨機就好
  store.hashId = makeHasher(crypto.randomBytes(32));
  /** 測試用：目前所有（沒過期的）key */
  store.keys = () => [...map.keys()].filter((k) => entry(k));
  /** 測試用：key 的原始內容 */
  store.peek = (k) => { const e = entry(k); return e ? e.value : null; };
  /** 測試用：key 還有幾秒過期（不會過期 -1、沒有這個 key -2，同 Redis 的 TTL） */
  store.ttl = (k) => { const e = entry(k); return !e ? -2 : e.expires ? Math.ceil((e.expires - now()) / 1000) : -1; };

  if (o.ratelimit) {
    // 模擬 @upstash/ratelimit：精確的滑動視窗；rate < 0 退回最後一次；reset 是最舊的一次滑出視窗的時間
    const limiters = new Map();
    store.limitHits = limiters; // 測試用：limiter 名稱 → Map(id → 時間戳)
    store.limiter = (name, tokens, windowMs) => {
      const id = `${name}|${tokens}|${windowMs}`;
      if (!limiters.has(id)) limiters.set(id, new Map());
      const hits = limiters.get(id);
      return {
        async limit(key, lo) {
          count('ratelimit');
          const t = now();
          const list = (hits.get(key) || []).filter((x) => t - x < windowMs);
          if (lo && lo.rate < 0) { list.pop(); hits.set(key, list); return { success: true }; }
          if (list.length >= tokens) { hits.set(key, list); return { success: false, reset: list[0] + windowMs }; }
          list.push(t);
          hits.set(key, list);
          return { success: true, reset: list[0] + windowMs };
        },
      };
    };
  }
  return store;
}

/* ---------- 選哪一個 ---------- */

function hasUpstash(env) {
  const e = env || {};
  return Boolean(e.KV_REST_API_URL && e.KV_REST_API_TOKEN);
}

/** 兩個環境變數都有就用 Upstash，否則用記憶體（新的一份） */
function createStore(env, opts) {
  return hasUpstash(env) ? createUpstashStore(env, opts) : createMemoryStore(opts);
}

let shared = null;
/**
 * 整個執行環境共用的那一份（api/duet.js、api/word.js、api/central.js、api/admin.js 的預設 handler 用）。
 * 記憶體版掛在 globalThis：tools/dev-server.js 每次請求都會重新載入 lib/，掛在這裡 offer 與詞才不會跟著消失。
 */
function defaultStore(env) {
  const e = env || process.env;
  if (hasUpstash(e)) {
    if (!shared) shared = createUpstashStore(e);
    return shared;
  }
  if (!globalThis.__xbSpiritMemoryStore) globalThis.__xbSpiritMemoryStore = createMemoryStore();
  return globalThis.__xbSpiritMemoryStore;
}

module.exports = {
  TIMEOUT_MS, StoreError, withTimeout, hasUpstash, namespaceOf,
  createStore, createUpstashStore, createMemoryStore, defaultStore,
};
