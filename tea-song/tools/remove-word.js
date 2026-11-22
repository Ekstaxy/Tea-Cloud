#!/usr/bin/env node
/*
 * 工作人員把一個詞從中央詞庫拿掉：投影端的最新 24 個詞、寫中央歌的素材（最新 16 個、最常被上傳的 8 個）都會跟著消失。
 *
 *   node --env-file=.env.upstash tools/remove-word.js <詞> --env production [--drop-song] [--dry-run]
 *
 * 要連上 Vercel 的 Upstash，先把那個環境的變數拉下來（檔名是 .env* 就不會被部署）：
 *   vercel env pull .env.upstash --environment=production
 *   --env        要改哪個環境的資料（一定要給，避免改錯）：production（key 是 xb:…）、preview、development（key 前面加環境名稱）
 *   --drop-song  目前投影的中央歌、投影端輪流的舊歌用到這個詞時一起刪掉（投影端會再寫一首）
 *   --dry-run    只看有幾筆，不刪
 * 累計上傳數不變。只印詞與筆數，不印金鑰或網址。
 * 要讓這個詞以後也上不去：把它加進 Vercel 的環境變數 SPIRIT_BLOCKED_WORDS（逗號分開）再重新部署，見 lib/spirit/blocklist.js。
 */
'use strict';
const { createUpstashStore, hasUpstash, namespaceOf } = require('../lib/spirit/store.js');
const { removeWord } = require('../lib/spirit/central.js');

const ENVS = ['production', 'preview', 'development'];
const USAGE = '用法：node --env-file=.env.upstash tools/remove-word.js <詞> --env production|preview|development [--drop-song] [--dry-run]';

function parseArgs(argv) {
  const out = { words: [], env: null, dropSong: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--env') out.env = argv[++i] || null;
    else if (a === '--drop-song') out.dropSong = true;
    else if (a === '--dry-run') out.dryRun = true;
    else if (a.startsWith('--')) throw new Error(`不認得的選項 ${a}`);
    else out.words.push(a);
  }
  return out;
}

/** removeWord 的結果 → 印給工作人員看的一行（只有詞與筆數） */
function summary(out, word, where, args) {
  if (args.dryRun) {
    const uses = [
      out.inSong ? '目前的中央歌用到這個詞' : '',
      out.inRecent ? `投影端輪流的舊歌有 ${out.inRecent} 首用到這個詞` : '',
    ].filter(Boolean);
    return `${where}：詞庫裡有 ${out.entries} 筆「${word}」` +
      (uses.length ? `；${uses.join('、')}（加 --drop-song 會一起刪掉）` : '') + '。沒有刪任何東西。';
  }
  const song = out.songDropped ? '目前的中央歌用到這個詞，已經刪掉，投影端會再寫一首。'
    : out.inSong ? '注意：目前的中央歌用到這個詞，還在投影幕上（要一起刪掉請加 --drop-song）。' : '';
  const recent = !out.inRecent ? ''
    : args.dropSong ? `投影端輪流的舊歌有 ${out.inRecent} 首用到這個詞，也一起拿掉了。`
      : `注意：投影端輪流的舊歌有 ${out.inRecent} 首用到這個詞，還會輪到（要一起拿掉請加 --drop-song）。`;
  return `${where}：拿掉 ${out.removed} 筆「${word}」，詞頻${out.freq ? '也清掉了' : '裡本來就沒有'}。${song}${recent}`;
}

/**
 * argv（不含 node 與檔名）→ 結束碼（0 成功、2 用法或沒有 Upstash 變數）。
 * opts：{ env（預設 process.env）, store（測試給記憶體的 store，就不連 Upstash）, log, error }
 */
async function run(argv, opts) {
  const o = opts || {};
  const log = o.log || console.log;
  const error = o.error || console.error;
  const procEnv = o.env || process.env;
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    error(e.message + '\n' + USAGE);
    return 2;
  }
  if (args.words.length !== 1 || !ENVS.includes(args.env)) {
    error(USAGE);
    return 2;
  }
  if (!o.store && !hasUpstash(procEnv)) {
    error('沒有 KV_REST_API_URL／KV_REST_API_TOKEN：這個工具要連 Upstash。先 vercel env pull .env.upstash --environment=' + args.env +
      '，再用 node --env-file=.env.upstash 執行。');
    return 2;
  }
  const env = Object.assign({}, procEnv, { VERCEL_ENV: args.env });
  const store = o.store || createUpstashStore(env);
  const word = args.words[0];
  const out = await removeWord(store, word, { dryRun: args.dryRun, dropSong: args.dropSong });
  log(summary(out, word, `${args.env}（key 前綴「${namespaceOf(env) || '無'}」）`, args));
  return 0;
}

module.exports = { run, parseArgs, summary };

if (require.main === module) {
  run(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
    // 不印整個錯誤物件（可能帶著請求內容）；只印種類與訊息的開頭
    console.error('失敗：' + (e && (e.code || e.name)) + ' ' + String((e && e.message) || '').slice(0, 120));
    process.exitCode = 1;
  });
}
