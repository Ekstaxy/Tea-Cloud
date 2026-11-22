#!/usr/bin/env node
/*
 * 評分系統：用幾種生成方法替 20 位虛構觀眾寫歌，硬規則預估分數上限、精靈評審照使用者的評分標準打分數，寫成報告。只在本機跑，不部署。
 *
 *   node tools/judge/run.js --methods all --n 2 --fake --yes                       測流程（假模型，不連網、不花錢）
 *   node tools/judge/run.js --methods all --n 20                                   只印預估
 *   node --env-file=.env.local tools/judge/run.js --methods all --n 20 --yes        真的跑
 *   node --env-file=.env.local tools/judge/run.js --resume --yes                    接續上次中斷的
 *
 * 金鑰只從環境變數 ANTHROPIC_API_KEY 讀（node tools/set-key.js 存到 .env.local）；本程式不印、不寫進任何檔案。
 * 結果在 tools/judge/out/<時間>/：run.json（設定）、results.jsonl（逐筆）、report.md。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const DATA = require('../../lib/spirit/data.json');
const PROFILES = require('./profiles.json');
const { candidates, conditionFrom, cleanAnswers } = require('../../lib/spirit/filter.js');
const { systemPrompt } = require('../../lib/spirit/prompt.js');
const { normalizeTailo } = require('../../lib/spirit/check.js');
const { MODEL, request } = require('../../lib/spirit/claude.js');
const { selectMethods } = require('./methods.js');
const { generate, genKey, isSettled, CANDIDATES } = require('./generate.js');
const { controlSongs, buildBatch, judgeBatch, judgeKey, judgeMessage, judgeSystem, currentJudgment, EFFORT: JUDGE_EFFORT } = require('./judge.js');
const { estimate, formatEstimate } = require('./estimate.js');
const { songMetrics, songLines, costOf } = require('./metrics.js');
const { loadResults, writeReport } = require('./report.js');
const { createFakeModels } = require('./fake.js');
const { pool, shuffled, stamp, textLength } = require('./util.js');

const DEFAULT_OUT = path.join(__dirname, 'out');
const DEFAULT_SEED = 'tea-song';
const MAX_CONCURRENCY = 8;

const USAGE = [
  '用法：node tools/judge/run.js [選項]',
  '  --methods all|id,id   要比較的方法（預設 all）',
  `  --n 數字              用前幾位觀眾（1–${PROFILES.length}，預設 ${PROFILES.length}）`,
  `  --concurrency 數字    同時幾個請求（1–${MAX_CONCURRENCY}，預設 3）`,
  '  --yes                 真的開跑；沒有這個只印預估',
  '  --fake                用假模型（不連網、不花錢），測流程用',
  '  --resume [資料夾]     接續中斷的結果（不給資料夾就接最新的一次），沿用那次的設定',
  `  --seed 文字           打亂順序與挑對照組的種子（預設 ${DEFAULT_SEED}）`,
  '  --out 資料夾          結果放哪裡（預設 tools/judge/out）',
].join('\n');

const KEY_HELP = [
  '沒有設定 ANTHROPIC_API_KEY，所以沒有開跑。',
  '  1. 在 tea-song 資料夾執行 node tools/set-key.js，貼上金鑰（存到 .env.local；這個檔案不會上傳）',
  '  2. 再執行 node --env-file=.env.local tools/judge/run.js --methods all --n 20 --yes',
  '  只想測流程可以改加 --fake（不連網、不花錢）。',
].join('\n');

function parseArgs(argv) {
  const a = { methods: 'all', n: PROFILES.length, concurrency: 3, yes: false, fake: false, resume: null, seed: DEFAULT_SEED, out: DEFAULT_OUT, help: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const val = () => {
      const v = argv[i + 1];
      if (v == null || v.startsWith('--')) throw new Error(`${k} 後面要接一個值`);
      i++;
      return v;
    };
    switch (k) {
      case '--methods': a.methods = val(); break;
      case '--n': a.n = Number(val()); break;
      case '--concurrency': a.concurrency = Number(val()); break;
      case '--seed': a.seed = val(); break;
      case '--out': a.out = path.resolve(val()); break;
      case '--yes': a.yes = true; break;
      case '--fake': a.fake = true; break;
      case '--resume': {
        const v = argv[i + 1];
        if (v != null && !v.startsWith('--')) { a.resume = v; i++; } else a.resume = 'latest';
        break;
      }
      case '--help': case '-h': a.help = true; break;
      default: throw new Error(`不認得的參數：${k}`);
    }
  }
  if (!Number.isInteger(a.n) || a.n < 1 || a.n > PROFILES.length) throw new Error(`--n 要是 1–${PROFILES.length} 的整數`);
  if (!Number.isInteger(a.concurrency) || a.concurrency < 1 || a.concurrency > MAX_CONCURRENCY) throw new Error(`--concurrency 要是 1–${MAX_CONCURRENCY} 的整數`);
  return a;
}

function runDirs(root) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter((n) => fs.existsSync(path.join(root, n, 'run.json'))).sort();
}

function resolveResume(spec, root) {
  if (spec === 'latest') {
    const dirs = runDirs(root);
    return dirs.length ? path.join(root, dirs[dirs.length - 1]) : null;
  }
  for (const p of [path.resolve(spec), path.join(root, spec)]) if (fs.existsSync(path.join(p, 'run.json'))) return p;
  return null;
}

function newDir(root) {
  const base = path.join(root, stamp());
  let dir = base;
  for (let i = 2; fs.existsSync(dir); i++) dir = `${base}-${i}`;
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function candidatesFor(profile, data) {
  return candidates(data.songs, conditionFrom(cleanAnswers(profile.answers)), { limit: CANDIDATES });
}

/** 一位觀眾要評的歌：各方法寫出來的（有歌詞的）＋一首傳統歌 */
function judgeEntries(profile, methods, records, control) {
  const entries = [];
  for (const m of methods) {
    const r = records.get(genKey(m.id, profile.id));
    const lines = r && songLines(r.output);
    if (!lines) continue;
    entries.push({ kind: 'gen', key: r.key, method: m.id, lines: lines.map((l) => ({ han: String(l.han || '').trim(), tailo: normalizeTailo(String(l.tailo || '')) })) });
  }
  if (control) entries.push({ kind: 'control', control_id: control.id, lines: control.lines });
  return entries;
}

/** 這批評完了嗎：照現在的評分表評過（改版前的紀錄 --resume 時重評），而且評到的新歌和現在一樣 */
function judgeDone(rec, entries) {
  if (!currentJudgment(rec)) return false;
  const want = entries.filter((e) => e.kind === 'gen').map((e) => e.key).sort();
  return JSON.stringify(want) === JSON.stringify(rec.covers || []);
}

function money(x) {
  return `US$${x.toFixed(3)}`;
}

/** 生成用的 effort 和網站一樣由 lib/spirit/claude.js 決定（環境變數 SPIRIT_EFFORT，預設 low） */
function efforts() {
  const body = request('', []);
  return { generate: (body.output_config && body.output_config.effort) || null, judge: JUDGE_EFFORT };
}

async function main(argv, deps) {
  const d = deps || {};
  const log = d.log || ((s) => console.log(s));
  const env = d.env || process.env;
  const data = d.data || DATA;

  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    log(e.message);
    log(USAGE);
    return 2;
  }
  if (args.help) { log(USAGE); return 0; }

  let dir = null;
  let config;
  let controls;
  if (args.resume) {
    dir = resolveResume(args.resume, args.out);
    if (!dir) { log(`找不到要接續的結果（${args.resume}）。`); return 2; }
    const run = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
    config = run.config;
    controls = run.controls;
    log(`接續 ${dir}，沿用那次的設定：方法 ${config.methods.join('、')}；觀眾 ${config.n} 位；${config.fake ? '假模型' : '真的模型'}`);
  } else {
    try {
      config = { methods: selectMethods(args.methods).map((m) => m.id), n: args.n, seed: args.seed, fake: args.fake };
    } catch (e) {
      log(e.message);
      return 2;
    }
    controls = controlSongs(data, config.n, config.seed);
  }
  const methods = selectMethods(config.methods.join(','));
  const profiles = PROFILES.slice(0, config.n);
  const records = dir ? loadResults(path.join(dir, 'results.jsonl')) : new Map();

  const genTasks = [];
  for (const p of profiles) for (const m of methods) if (!isSettled(records.get(genKey(m.id, p.id)))) genTasks.push({ method: m, profile: p });
  const pendingProfiles = new Set(genTasks.map((t) => t.profile.id));
  const judgeProfiles = profiles.filter((p, i) => pendingProfiles.has(p.id) ||
    !judgeDone(records.get(judgeKey(p.id)), judgeEntries(p, methods, records, controls[i])));

  // 預估：用實際要送出的訊息算字數
  const est = estimate({
    systemChars: systemPrompt(data).length,
    genUserChars: genTasks.map((t) => textLength(t.method.buildMessages(t.profile, candidatesFor(t.profile, data), data).messages[0].content)),
    judgeSystemChars: judgeSystem().length,
    judgeBatches: judgeProfiles.map((p) => {
      const i = profiles.indexOf(p);
      const stand = controls[i] || controls[0];
      const items = buildBatch(p, Array.from({ length: methods.length + 1 }, () => ({ lines: stand.lines })), config.seed);
      return { songs: items.length, messageChars: judgeMessage(p, items).length };
    }),
    concurrency: args.concurrency,
  });
  formatEstimate(est, {
    fake: config.fake, model: MODEL, efforts: efforts(), methods: methods.length, profiles: profiles.length,
    total: methods.length * profiles.length, controls: judgeProfiles.filter((p) => controls[profiles.indexOf(p)]).length,
  }).forEach((l) => log(l));

  const hasKey = !!env.ANTHROPIC_API_KEY;
  if (!args.yes) {
    log('（只印預估，沒有呼叫模型。確定要跑請加 --yes）');
    if (!config.fake && !hasKey) log(KEY_HELP);
    return 0;
  }
  if (!config.fake && !hasKey) { log(KEY_HELP); return 2; }

  if (!dir) {
    dir = newDir(args.out);
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ config, model: MODEL, efforts: efforts(), started: new Date().toISOString(), controls }, null, 1) + '\n');
  }
  const resultsFile = path.join(dir, 'results.jsonl');
  const append = (rec) => {
    records.set(rec.key, rec);
    fs.appendFileSync(resultsFile, JSON.stringify(rec) + '\n');
  };
  log(`結果寫到 ${dir}`);

  const onWait = (w) => log(`  （${w.reason === 'rate_limit' ? '429 太多請求' : '暫時連不上'}：等 ${Math.round(w.ms / 1000)} 秒再試）`);
  const models = d.models || (config.fake ? createFakeModels(config.seed) : require('./model.js').createModels({ onWait }));
  let spent = 0;
  let stop = null;

  // 1. 生成
  let doneGen = 0;
  await pool(genTasks, args.concurrency, async (t) => {
    if (stop) return;
    const rec = await generate({ method: t.method, profile: t.profile, data, model: models.generate });
    append(rec);
    const m = songMetrics(rec, data);
    spent += m.cost_usd;
    doneGen++;
    const status = rec.error ? `失敗（${rec.error.kind}）` : rec.accepted ? `帶問題接受（交出第 ${rec.attempt} 次，預估最多 ${m.rule_max} 分）` : rec.passed ? '通過' : '沒通過';
    log(`[生成 ${doneGen}/${genTasks.length}] ${t.method.id} × ${t.profile.id} ${status}（嘗試 ${m.attempts} 次，${(rec.latency_ms / 1000).toFixed(1)} 秒，${money(m.cost_usd)}）`);
    if (rec.error && rec.error.kind === 'auth') stop = '金鑰無效或沒有權限（401／403）。請檢查 ANTHROPIC_API_KEY 後用 --resume 接續。';
  });

  // 2. 評審：每位觀眾一批，順序打亂
  if (!stop) {
    const tasks = shuffled(profiles.map((p, i) => ({ p, entries: judgeEntries(p, methods, records, controls[i]) }))
      .filter((t) => t.entries.length && !judgeDone(records.get(judgeKey(t.p.id)), t.entries)), `${config.seed}|order`);
    let doneJudge = 0;
    await pool(tasks, args.concurrency, async (t) => {
      if (stop) return;
      const items = buildBatch(t.p, t.entries, config.seed);
      const rec = await judgeBatch({ profile: t.p, items, model: models.judge });
      append(rec);
      const c = (rec.calls || []).reduce((a, x) => a + costOf(x.usage), 0);
      spent += c;
      doneJudge++;
      log(`[評審 ${doneJudge}/${tasks.length}] ${t.p.id}（${items.length} 首）${rec.scores ? '完成' : `失敗（${rec.error && rec.error.kind}）`}（${(rec.latency_ms / 1000).toFixed(1)} 秒，${money(c)}）`);
      if (rec.error && rec.error.kind === 'auth') stop = '金鑰無效或沒有權限（401／403）。請檢查 ANTHROPIC_API_KEY 後用 --resume 接續。';
    });
  }

  const file = writeReport(dir, { data, profiles: PROFILES });
  log(`這次花費約 ${money(spent)}${config.fake ? '（假模型，實際沒有花錢）' : ''}`);
  log(`報告：${file}`);
  if (stop) { log(stop); return 1; }
  return 0;
}

module.exports = { main, parseArgs, USAGE };

if (require.main === module) {
  process.once('SIGINT', () => {
    console.log('\n中斷了。已完成的結果都在 results.jsonl，之後可以用 --resume --yes 接續。');
    process.exit(130);
  });
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    const { describeError } = require('../../lib/spirit/claude.js');
    console.error('評分系統出錯：', JSON.stringify(describeError(err)));
    process.exitCode = 1;
  });
}
