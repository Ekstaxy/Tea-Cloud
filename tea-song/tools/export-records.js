#!/usr/bin/env node
/*
 * 把正式站的遊玩紀錄匯出成一個 JSON 檔（只讀，不改任何資料）：README 的「12/06 遊玩紀錄」用。
 *
 *   vercel env pull .env.upstash --environment=production
 *   node --env-file=.env.upstash tools/export-records.js --env production --out records.json
 *
 * 讀的東西（全部只用 GET／LRANGE／LLEN／ZRANGE）：
 *   上傳的詞 xb:words（最多 500 個，含時間）、累計上傳數、詞的次數、拿掉的詞、還沒寫進歌的詞；
 *   中央歌：目前的、輪流的、以往的（archive，最多 500 首）、只記漢字的 history、撤下的；
 *   最近一次「清空重新開始」xb:reset，以及後台紀錄裡每一次清空留下的備份（xb:backup:<id>…，30 天內還在）；
 *   後台紀錄 xb:admin:log、演唱者字卡 xb:sing、投影幕版面 xb:stage:display。
 * 伺服器沒有記每一次遊玩（選哥／妹、怎麼答題都只在手機上），所以這裡沒有那些。
 * 輸出檔不含金鑰或網址；終端機只印筆數。
 */
'use strict';
const fs = require('fs');
const { createUpstashStore, hasUpstash, namespaceOf } = require('../lib/spirit/store.js');

const ENVS = ['production', 'preview', 'development'];
const USAGE = '用法：node --env-file=.env.upstash tools/export-records.js --env production|preview|development [--out records.json]';
const LISTS = ['xb:words', 'xb:words:pending', 'xb:central:archive', 'xb:central:history', 'xb:admin:log'];
const STRINGS = ['xb:words:total', 'xb:words:rev', 'xb:words:removed', 'xb:central', 'xb:central:recent', 'xb:central:dropped',
  'xb:reset', 'xb:stage:display', 'xb:sing'];
const BACKUP_LISTS = ['xb:words', 'xb:words:pending', 'xb:central:archive', 'xb:central:history'];

function parseArgs(argv) {
  const out = { env: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--env') out.env = argv[++i] || null;
    else if (a === '--out') out.out = argv[++i] || null;
    else throw new Error(`不認得的參數 ${a}`);
  }
  return out;
}

const parse = (s) => {
  if (s == null) return null;
  try { return JSON.parse(s); } catch (e) { return s; }
};

/** store 只讀：→ 整份紀錄（JSON 物件） */
async function collect(store) {
  const out = { exportedAt: Date.now(), strings: {}, lists: {}, wordfreq: [], backups: {} };
  for (const k of STRINGS) out.strings[k] = parse(await store.get(k));
  for (const k of LISTS) out.lists[k] = (await store.lrange(k, 0, -1)).map(parse);
  out.wordfreq = await store.ztop('xb:wordfreq', 10000);
  // 每一次清空的備份 id：最近一次在 xb:reset，更早的在後台紀錄（act: 'reset'）
  const ids = new Set();
  const reset = out.strings['xb:reset'];
  if (reset && typeof reset.backup === 'string') ids.add(reset.backup);
  for (const e of out.lists['xb:admin:log']) if (e && e.act === 'reset' && typeof e.backup === 'string') ids.add(e.backup);
  for (const id of ids) {
    const dir = parse(await store.get(`xb:backup:${id}`));
    if (dir == null) { out.backups[id] = null; continue; }   // 過了 30 天，或還沒寫完
    const b = { dir, lists: {}, wordfreq: parse(await store.get(`xb:backup:${id}:xb:wordfreq`)) };
    for (const k of BACKUP_LISTS) b.lists[k] = (await store.lrange(`xb:backup:${id}:${k}`, 0, -1)).map(parse);
    out.backups[id] = b;
  }
  return out;
}

async function run(argv, opts) {
  const o = opts || {};
  const log = o.log || console.log;
  const error = o.error || console.error;
  const procEnv = o.env || process.env;
  let args;
  try { args = parseArgs(argv); } catch (e) { error(e.message); error(USAGE); return 2; }
  if (!ENVS.includes(args.env)) { error(USAGE); return 2; }
  if (!o.store && !hasUpstash(procEnv)) {
    error('沒有 KV_REST_API_URL／KV_REST_API_TOKEN：先 vercel env pull .env.upstash --environment=' + args.env +
      '，再用 node --env-file=.env.upstash 執行。');
    return 2;
  }
  const env = Object.assign({}, procEnv, { VERCEL_ENV: args.env });
  const store = o.store || createUpstashStore(env);
  const data = await collect(store);
  data.env = args.env;
  const text = JSON.stringify(data, null, 1);
  if (args.out) fs.writeFileSync(args.out, text);
  else if (!o.quiet) process.stdout.write(text + '\n');
  const backups = Object.values(data.backups);
  log(`${args.env}（key 前綴「${namespaceOf(env) || '無'}」）：詞 ${data.lists['xb:words'].length} 個、以往的歌 ${data.lists['xb:central:archive'].length} 首、` +
    `後台紀錄 ${data.lists['xb:admin:log'].length} 筆、清空備份 ${backups.filter(Boolean).length}／${backups.length} 份還在` +
    (args.out ? `；寫到 ${args.out}` : ''));
  return 0;
}

module.exports = { run, parseArgs, collect };

if (require.main === module) {
  run(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
    console.error('失敗：' + (e && (e.code || e.name)) + ' ' + String((e && e.message) || '').slice(0, 120));
    process.exitCode = 1;
  });
}
