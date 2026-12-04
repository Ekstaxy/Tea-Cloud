/*
 * 投影端什麼時候請精靈寫新歌（2026-12-04 使用者：「大螢幕改每兩分鐘出一首新歌」，選了「有新詞才寫」）。
 * 執行：node --test test/stage-due.test.js
 *
 * stage.html「輪詢」那一段（tick、peekAt、dueCheckAt、peek、generate）原樣拿出來，用假的時鐘、假的計時器跑；
 * 假的伺服器照 lib/spirit/central.js 的規則（isDue、dueAtOf、nextAt、15 秒的等待、150 秒的鎖），
 * 前面可以加一層 CDN（s-maxage=5、stale-while-revalidate=10）。看的是時間：
 *   一直有詞在等 → 兩首開始寫的時間隔 2:00–2:05；沒有在等的詞 → 不寫；安靜了兩分鐘以上之後的第一個詞 → 上投影幕後 30 秒內寫。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const central = require('../lib/spirit/central.js');

const STAGE = fs.readFileSync(path.join(__dirname, '..', 'stage.html'), 'utf8');
const T0 = 1_800_000_000_000;
const S = 1000;

/** stage.html 的計時常數那幾行（TICK_MS … DUE_MAX_WAIT_MS） */
function constants() {
  const a = STAGE.indexOf('  const TICK_MS = ');
  const b = STAGE.indexOf('\n', STAGE.indexOf('  const DUE_MAX_WAIT_MS = '));
  assert.ok(a > 0 && b > a, '要有 TICK_MS … DUE_MAX_WAIT_MS');
  return STAGE.slice(a, b);
}
/** 「輪詢」那一段：從 // ---------- 輪詢 ---------- 到 function setConn 前面 */
function pollSection() {
  const a = STAGE.indexOf('// ---------- 輪詢 ----------');
  const b = STAGE.indexOf('  function setConn(c)', a);
  assert.ok(a > 0 && b > a, '要有輪詢那一段');
  return STAGE.slice(a, b);
}

/** 假的時鐘與計時器：run(until) 依序跑到期的計時器，每跑一個就讓 promise 走完 */
function fakeClock() {
  let t = T0, seq = 0;
  const timers = new Map();
  const clock = {
    get t() { return t; },
    Date: { now: () => t, parse: Date.parse },
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { at: t + Math.max(0, ms || 0), fn, id }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    async flush() { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); },
    async run(until) {
      await clock.flush();
      for (;;) {
        let next = null;
        for (const x of timers.values()) if (!next || x.at < next.at || (x.at === next.at && x.id < next.id)) next = x;
        if (!next || next.at > until) break;
        timers.delete(next.id);
        t = next.at;
        next.fn();
        await clock.flush();
      }
      t = Math.max(t, until);
    },
  };
  return clock;
}

/**
 * 假的伺服器（照 lib/spirit/central.js 的 isDue／dueAtOf）＋選擇性的 CDN 快取。
 * 送詞：word(at) → 15 秒後才看得到。寫一首花 writeMs。
 */
function fakeServer(clock, o) {
  const opt = Object.assign({ gapMs: 120 * S, writeMs: 30 * S, cdn: false, song: true }, o);
  const srv = {
    central: opt.song ? { startedAt: clock.t - 10 * 60 * S, at: clock.t - 10 * 60 * S } : null,
    words: [],          // { han, showAt }
    lockUntil: 0,
    starts: [],         // 每一首開始寫的時間
    gets: [], posts: [],
  };
  let n = 0;
  srv.word = (at) => srv.words.push({ han: '詞' + (++n), at, showAt: at + 15 * S });
  const state = (t) => {
    const visible = srv.words.filter((w) => w.showAt <= t);
    const held = srv.words.filter((w) => w.showAt > t);
    return {
      central: srv.central, pending: visible.map((w) => w.han), total: visible.length,
      locked: t < srv.lockUntil, fail: null, held,
    };
  };
  const body = (t) => {
    const st = state(t);
    const dueAt = central.dueAtOf(st, opt.gapMs);
    return Object.assign({
      at: srv.central ? srv.central.at : null, pending: st.pending, generating: st.locked,
      due: central.isDue(st, t, opt.gapMs), rev: srv.words.length,
    }, st.held.length ? { nextAt: Math.min(...st.held.map((h) => h.showAt)) } : {}, dueAt == null ? {} : { dueAt });
  };
  let cache = null;   // { body, at }
  const viaCdn = () => {
    const t = clock.t;
    if (!opt.cdn) return body(t);
    const age = cache ? t - cache.at : Infinity;
    if (age < 5 * S) return cache.body;
    if (age < 15 * S) { const old = cache.body; cache = { body: body(t), at: t }; return old; }   // stale-while-revalidate
    cache = { body: body(t), at: t };
    return cache.body;
  };
  srv.api = {
    get() {
      srv.gets.push(clock.t);
      return new Promise((res) => clock.setTimeout(() => res(viaCdn()), 300));
    },
    post() {
      const t = clock.t;
      srv.posts.push(t);
      if (!central.isDue(Object.assign(state(t), { locked: false }), t, opt.gapMs)) return Promise.resolve({ status: 200, body: Object.assign(body(t), { generated: false }) });
      if (t < srv.lockUntil) return Promise.resolve({ status: 202, body: { generating: true } });
      srv.lockUntil = t + 150 * S;
      srv.starts.push(t);
      return new Promise((res) => clock.setTimeout(() => {
        const used = state(t).pending;
        srv.words = srv.words.filter((w) => !used.includes(w.han));
        srv.central = { startedAt: t, at: clock.t };
        srv.lockUntil = 0;
        res({ status: 200, body: Object.assign(body(clock.t), { generated: true }) });
      }, opt.writeMs));
    },
  };
  return srv;
}

/** 把輪詢那一段裝進假的環境 → { tick, document, view } */
function stageWith(clock, api) {
  const document = { hidden: false };
  const view = { generating: false, note: '', showIdx: 0 };
  let lastAt = null;
  const env = {
    DEMO: null, api, document, view, Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    console: { warn() {} },
    render() {}, setConn() {}, keepAwake() {},
    take(data) {
      const arrived = Boolean(data && data.at != null && lastAt != null && data.at !== lastAt);
      if (data && data.at != null) lastAt = data.at;
      return { arrived, current: true };
    },
    HALF: { on: false }, half: {}, brush: null, pourHoldUntil: 0,
    cycle: () => ({ start: 0 }), cardSongs: () => ({ list: [] }),
  };
  const names = Object.keys(env);
  const fn = new Function(...names, `'use strict'; ${constants()}\n${pollSection()}\n return { tick, peek, dueCheckAt };`);
  return Object.assign(fn(...names.map((k) => env[k])), { document, view });
}

async function run(opts, script) {
  const clock = fakeClock();
  const srv = fakeServer(clock, opts);
  const st = stageWith(clock, srv.api);
  st.tick();
  await script({ clock, srv, st, at: (s) => clock.run(T0 + s * S) });
  return srv;
}

test('一直有詞在等：兩首開始寫的時間隔 2:00–2:05（不是 30 秒）；dueAt 到了多問的那一次就請寫歌', async () => {
  for (const cdn of [false, true]) {
    const srv = await run({ cdn }, async ({ clock, srv, at }) => {
      for (let s = 5; s < 11 * 60; s += 20) { await at(s); srv.word(clock.t); }
      await at(12 * 60);
    });
    assert.ok(srv.starts.length >= 4, `cdn=${cdn}：寫了 ${srv.starts.length} 首`);
    const gaps = srv.starts.slice(1).map((x, i) => (x - srv.starts[i]) / S);
    for (const g of gaps) assert.ok(g >= 115 && g <= (cdn ? 125 : 122.5), `cdn=${cdn}：兩首隔 ${g} 秒（${gaps.join('、')}）`);
    // 伺服器的限制：每分鐘最多 2 次 POST、30 次 GET
    for (const t of srv.posts) assert.ok(srv.posts.filter((x) => x >= t && x < t + 60 * S).length <= 2);
    for (const t of srv.gets) assert.ok(srv.gets.filter((x) => x >= t && x < t + 60 * S).length <= 30);
  }
});

test('沒有在等的詞：不請寫歌（10 分鐘都不 POST）；平常照樣每 30 秒 GET 一次', async () => {
  const srv = await run({}, async ({ at }) => { await at(10 * 60); });
  assert.equal(srv.posts.length, 0);
  assert.ok(srv.gets.length >= 19 && srv.gets.length <= 22, `GET ${srv.gets.length} 次`);
});

test('安靜了兩分鐘以上之後的第一個詞：上投影幕（15 秒）以後 30 秒內就寫；投影端剛好看到 nextAt 時 2 秒內', async () => {
  // 投影端每 30 秒（從 0 算）問一次：在 0:58 送（1:00 那一次看得到它在等 → nextAt）、在 1:02 送（下一次 1:30 它已經上去了）
  for (const [sent, within] of [[5 * 60 - 2, 2], [5 * 60 + 2, 30], [5 * 60 + 17, 30]]) {
    for (const cdn of [false, true]) {
      const srv = await run({ cdn }, async ({ clock, srv, at }) => { await at(sent); srv.word(clock.t); await at(sent + 90); });
      assert.equal(srv.starts.length, 1, `${sent} 秒送的、cdn=${cdn}`);
      const after = (srv.starts[0] - (T0 + sent * S + 15 * S)) / S;
      assert.ok(after >= 0 && after <= within + (cdn ? 7 : 0), `${sent} 秒送的、cdn=${cdn}：上投影幕後 ${after} 秒才寫`);
    }
  }
});

test('上一首寫好不到兩分鐘就來了詞：等到 dueAt（上一首開始寫＋2 分鐘）才寫，一到就寫', async () => {
  const srv = await run({ song: false }, async ({ clock, srv, at }) => {
    await at(1); srv.word(clock.t);                // 還沒有歌：一上去就寫
    await at(70); srv.word(clock.t);               // 第一首寫好以後才送的
    await at(6 * 60);
  });
  assert.equal(srv.starts.length, 2);
  const gap = (srv.starts[1] - srv.starts[0]) / S;
  assert.ok(gap >= 120 && gap <= 122.5, `隔 ${gap} 秒`);
});

test('CDN 的舊快取在 dueAt 還說不 due：再問（隔 6 秒、再隔 9 秒），不用等下一個 30 秒', async () => {
  const clock = fakeClock();
  const srv = fakeServer(clock, {});
  // 這個 CDN 永遠回 20 秒前的答案（比真的 15 秒還舊）：dueAt 過了 1 秒、7 秒都還說不 due，過了 15 秒才 due
  srv.central = { startedAt: T0 - 115 * S, at: T0 - 85 * S };    // dueAt＝T0＋5 秒
  srv.words.push({ han: '詞1', showAt: T0 - 50 * S });
  const real = srv.api.get;
  srv.api.get = () => { const t = clock.t; return real().then((fresh) => Object.assign({}, fresh, {
    due: t - 20 * S - srv.central.startedAt >= 115 * S, dueAt: srv.central.startedAt + 120 * S })); };
  const st = stageWith(clock, srv.api);
  st.tick();
  await clock.run(T0 + 25 * S);
  const rel = (list) => list.map((x) => Math.round((x - T0) / 100) / 10);
  assert.deepEqual(rel(srv.gets).slice(0, 4), [0, 6, 12.3, 21.6], '開頁一次；dueAt＋1 秒；隔 6 秒；再隔 9 秒');
  assert.deepEqual(rel(srv.posts), [21.9], '第三次問到 due 就請寫歌（不等 30 秒那一次）');
  // 再試只有兩次：之後照 30 秒的節奏
  const clock2 = fakeClock();
  const srv2 = fakeServer(clock2, {});
  srv2.central = { startedAt: T0 - 115 * S, at: T0 - 85 * S };
  srv2.words.push({ han: '詞1', showAt: T0 - 50 * S });
  const real2 = srv2.api.get;
  srv2.api.get = () => real2().then((fresh) => Object.assign({}, fresh, { due: false, dueAt: T0 + 5 * S }));
  const st2 = stageWith(clock2, srv2.api);
  st2.tick();
  await clock2.run(T0 + 29 * S);
  assert.deepEqual(rel(srv2.gets), [0, 6, 12.3, 21.6]);
  assert.equal(srv2.posts.length, 0);
});

test('dueAt：一個 dueAt 只排一個計時器；已經過了不排；這台的時鐘慢太多也最多等 10 分鐘多一點；分頁看不到時不問', async () => {
  const clock = fakeClock();
  const gets = [];
  const api = { get: () => { gets.push(clock.t); return Promise.resolve({ at: 1, pending: [], due: false, generating: false, rev: 1 }); }, post: () => assert.fail('不該 POST') };
  const st = stageWith(clock, api);
  st.tick();                                             // 平常的那一次：0、30、60… 秒
  const extra = () => gets.filter((g) => (g - T0) % (30 * S) !== 0).map((g) => (g - T0) / S);
  st.dueCheckAt(T0 + 50 * S);
  st.dueCheckAt(T0 + 50 * S);
  st.dueCheckAt(T0 - 5 * S);        // 比手上的舊（CDN 的舊快取）：不動
  await clock.run(T0 + 59 * S);
  assert.deepEqual(extra(), [51], '只多問一次，在 dueAt＋1 秒');
  st.dueCheckAt(T0 + 60 * 60 * S);  // 一小時後（時鐘差太多）
  await clock.run(T0 + 12 * 60 * S);
  assert.equal(extra().length, 2);
  assert.ok(extra()[1] <= 59 + 10 * 60 + 5 + 1, '最多等 10 分 5 秒＋1 秒：' + extra()[1]);
  st.document.hidden = true;
  const n = gets.length;
  st.dueCheckAt(T0 + 20 * 60 * S);
  await clock.run(T0 + 30 * 60 * S);
  assert.equal(gets.length, n, '分頁看不到：不問（切回來時 visibilitychange 會馬上 tick）');
});

test('stage.html：GET 與請寫歌的回應都看 nextAt、dueAt；多問的那一次 due 也請寫歌，照樣守 postBlockedUntil', () => {
  const sec = pollSection();
  assert.match(sec, /if \(data\.due === true && !view\.generating && Date\.now\(\) >= postBlockedUntil\) \{/);
  assert.ok(!sec.includes('!peeking && data.due'), '多問的那一次也可以請寫歌');
  assert.match(sec, /arrived = take\(res\.body\)\.arrived;\s*watch\(res\.body\);/);
  assert.match(sec, /const data = await api\.get\(\);\s*arrived = take\(data\)\.arrived \|\| arrived;\s*watch\(data\);/);
  assert.match(sec, /lastPostAt = Date\.now\(\);\s*postBlockedUntil = lastPostAt \+ TICK_MS;/, '兩次請寫歌至少隔 30 秒（伺服器每個 IP 每分鐘 2 次）');
  assert.ok(STAGE.includes('const DUE_RETRY_MS = [6000, 9000];'));
});

test('示範模式（?demo）：同一條規則縮小——每 8 秒問、兩首至少隔 32 秒（4 次），也帶 dueAt', () => {
  const a = STAGE.indexOf('function demoApi(');
  const demo = STAGE.slice(a, STAGE.indexOf('\n  }\n', a));
  assert.match(demo, /const GAP = TICK_MS \* 4;/);
  assert.match(demo, /pending\.length > 0 && Date\.now\(\) - lastStart >= GAP - 1000 : total > 0\)/);
  assert.match(demo, /\{ dueAt: lastStart \+ GAP \}/);
});

test('dueAt 變早了（冷卻排到很久以後，工作人員在後台馬上寫了一首）：換成早的那個，不等舊的', async () => {
  const clock = fakeClock();
  const gets = [];
  const api = { get: () => { gets.push(clock.t); return Promise.resolve({ at: 1, pending: [], due: false, generating: false, rev: 1 }); }, post: () => assert.fail('不該 POST') };
  const st = stageWith(clock, api);
  st.tick();
  const extra = () => gets.filter((g) => (g - T0) % (30 * S) !== 0).map((g) => (g - T0) / S);
  st.dueCheckAt(T0 + 290 * S);      // 冷卻：5 分鐘後
  st.dueCheckAt(T0 + 125 * S);      // 後台寫了一首：開始寫＋2 分鐘
  await clock.run(T0 + 6 * 60 * S);
  assert.deepEqual(extra(), [126], '只在新的 dueAt＋1 秒多問一次，舊的那個不再問');
});

test('dueAt 那一次剛好遇到正在問：等這一次問完；這一次請寫歌了，就不再多問（請寫歌會取消它）', async () => {
  const clock = fakeClock();
  const gets = [], posts = [];
  const api = {
    get: () => {
      gets.push(clock.t);
      const due = clock.t >= T0 + 29 * S && clock.t < T0 + 31 * S;   // 30 秒那一次說 due
      return new Promise((res) => clock.setTimeout(() => res({ at: 1, pending: ['詞1'], due, generating: false, rev: 1 }), 300));
    },
    post: () => {
      posts.push(clock.t);
      return new Promise((res) => clock.setTimeout(() => res({ status: 200, body: { at: 2, pending: [], due: false, generating: false, rev: 2, generated: true } }), 30 * S));
    },
  };
  const st = stageWith(clock, api);
  st.tick();
  await clock.run(T0 + 5 * S);
  st.dueCheckAt(T0 + 29.1 * S);     // 30.1 秒多問：那時 30 秒那一次的 GET 還沒回來（busy）
  await clock.run(T0 + 59 * S);
  const rel = (list) => list.map((x) => Math.round((x - T0) / 100) / 10);
  assert.deepEqual(rel(posts), [30.3]);
  await clock.run(T0 + 89 * S);
  // 30 秒那一次 → 請寫歌（30.3–60.3）→ 寫好後重新 GET（60.3）→ 下一次照 30 秒的節奏（從請寫歌算）
  assert.deepEqual(rel(gets), [0, 30, 60.3, 61.6], '寫好以後沒有多一次 dueAt 的 GET：' + rel(gets).join('、'));
});

test('多問的那一次（nextAt、dueAt）說 due，也守 postBlockedUntil：兩次請寫歌至少隔 30 秒', async () => {
  const clock = fakeClock();
  const gets = [], posts = [];
  const api = {
    get: () => {
      gets.push(clock.t);
      return new Promise((res) => clock.setTimeout(() => res({ at: 1, pending: ['詞1'], due: true, generating: false, rev: 1, nextAt: T0 + 5 * S, dueAt: T0 + 15 * S }), 300));
    },
    post: () => {
      posts.push(clock.t);
      return new Promise((res) => clock.setTimeout(() => res({ status: 200, body: { at: 1, pending: ['詞1'], due: true, generating: false, rev: 1, generated: false } }), 700));
    },
  };
  const st = stageWith(clock, api);
  st.tick();
  await clock.run(T0 + 75 * S);
  const rel = (list) => list.map((x) => Math.round((x - T0) / 100) / 10);
  // 6、12 秒（nextAt）與 16 秒（dueAt）多問的都說 due，但離上一次請寫歌不到 30 秒：不請
  assert.ok(gets.some((g) => g > T0 + 5 * S && g < T0 + 20 * S), '有多問：' + rel(gets).join('、'));
  assert.equal(posts[0], T0 + 300);
  for (let i = 1; i < posts.length; i++) assert.ok(posts[i] - posts[i - 1] >= 30 * S, '請寫歌隔 ' + (posts[i] - posts[i - 1]) / S + ' 秒');
  for (const t of posts) assert.ok(posts.filter((x) => x >= t && x < t + 60 * S).length <= 2);
});
