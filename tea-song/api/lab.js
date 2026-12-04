/*
 * POST /api/lab：精靈實驗室（lab.html）的後端，只在本機的 dev server 上用。
 *   - 部署環境（有 VERCEL 環境變數）一律 404；.vercelignore 也把本檔與 lab.html 排除，不會上線。
 *   - 只接受 127.0.0.1／::1 連進來、Host 是 localhost 的請求（擋掉 DNS rebinding 與通道轉發）。
 * 動作（body：{ action, … }）：
 *   songs     參考歌清單（給「指定參考歌」下拉選單與「填入傳統歌」）
 *   rules     禁用詞、押韻表、華台對照、讀音表、完整系統指示、預設 effort、評分標準、押韻與句尾聲調的設定
 *   check     { lines: [{ han, tailo, split? }]×4, title?, paddingLoose?, copyCheck? } → checkSong（只看歌詞）＋逐句分析
 *             〔〕（）包起來的字一律當襯字，split 裡的襯字也不參與 2+2+3（逐句分析的 split 照寫的，splitCore 是去掉襯字、拿來比的各段）；
 *             split 選填（沒填只提醒）；copyCheck: false 不判照抄（看傳統歌照評分標準幾分）
 *             不是剛好七個字的句子不判 2+2+3，逐句分析的 splitOk 是 null
 *             報告多帶 acceptance（見 acceptanceOf：接不接受、為什麼不行）
 *   rhyme     聲韻調查詢 { rhyme（韻母或音節）, tones?, source? } → rhyme-index.js 的 lookup（每種最多 LOOKUP_LIMIT 個）
 *   generate  { answers, effort?, referenceId?, maxRepairs?, dryRun? } → 真的跑 compose（會花錢），回 NDJSON：
 *             compose 的進度事件 {stage…}、流程紀錄 {trace…}，最後 {stage:'done'…}（report、analysis 是交出的那一次）或 {stage:'error'…}
 *             maxRepairs 直接交給 compose，接受條件（score.js 的 acceptable）和正式版一樣；每次嘗試與最後的報告都帶 acceptance。
 *             condition 紀錄多帶 visitor：這組答案在手機上會不會被擋（filter.js 的 answerProblem；實驗室照樣跑）
 *             dryRun: true → 只回 JSON（條件、候選、第一則使用者訊息、visitor），不呼叫模型、不需要金鑰
 *   free      自由實驗（LAB-SPEC.md，lib/spirit/lab-free.js）：{ source, answers|words, blend, reference, referenceId?,
 *             rhyme（韻式 pair｜all4｜none）, rules?（lab-rules.js：medial、nasal、checkedH、tone、dict、mandarin）,
 *             copyCheck?, extra?, effort?, maxRepairs?, dryRun? }
 *             規則是實驗室自己的一套（LAB-RULES.md）：系統指示、檢查都和正式版分開；接受條件和 generate 一樣
 *             （沒有 fatal、預估至少 3 分、韻式合格就當下交出，result.accepted 是帶著扣分的問題交出的），
 *             這次的硬規則（韻式、聲調當硬規則、素材全部用上…）不合是 fatal；每次嘗試的報告帶 acceptance（lab-free.js 的 acceptanceOf）
 *             dryRun: true → 只回 JSON（候選、這次的系統指示與使用者訊息、規則清單），不呼叫模型；
 *             否則真的呼叫模型（會花錢），NDJSON 的事件與 trace 同 generate，最後 {stage:'done', ok, result（含融入報告）…}
 *             （接受不了也是 done、ok:false）或 {stage:'error'…}（模型拒絕、連線錯誤、中止）
 * 金鑰只由 SDK 從環境變數讀，這裡不碰、也不回傳。
 */
'use strict';

const DATA = require('../lib/spirit/data.json');
const { MIN_ANSWERS, VISITOR_ANSWER_CHARS, cleanAnswers, answerProblem, conditionFrom, candidates, scoreParts } = require('../lib/spirit/filter.js');
// CANDIDATES 和 compose 用同一個數：指定參考歌時用來組候選（不一致時 generate 會直接報錯，不會默默跑錯）
const { compose, MAX_REPAIRS, CANDIDATES } = require('../lib/spirit/compose.js');
const check = require('../lib/spirit/check.js');
const score = require('../lib/spirit/score.js');
const rr = require('../lib/spirit/rhyme-rules.js');
const rindex = require('../lib/spirit/rhyme-index.js');
const { systemPrompt, userMessage } = require('../lib/spirit/prompt.js');
const claude = require('../lib/spirit/claude.js');
const { syllableInfo } = require('../lib/spirit/tailo-ext.js');
const labFree = require('../lib/spirit/lab-free.js');
const labRules = require('../lib/spirit/lab-rules.js');

const MAX_BODY = 64 * 1024;
// 和正式版（api/duet.js、api/central.js）一樣的時間預算（正式版函式 120 秒、留 10 秒送錯誤）
const TIME_BUDGET_MS = 110000;
// 自由實驗只在本機跑、最多修正 3 次，給寬一點
const FREE_BUDGET_MS = 300000;
// 聲韻調查詢每種（字、詞）最多回幾個：a、i 這類大韻有幾百個字，畫面也列不完
const LOOKUP_LIMIT = 240;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
// Opus 5.5 的價格（美元／百萬 token）。5 分鐘快取寫入是輸入價的 1.25 倍
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite1h: 8, cacheWrite5m: 5 };
const JSON_TYPE = 'application/json; charset=utf-8';
const NDJSON = 'application/x-ndjson; charset=utf-8';

class LabStop extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': JSON_TYPE, 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function hostnameOf(value) {
  try {
    return new URL(value.includes('://') ? value : 'http://' + value).hostname;
  } catch (e) {
    return null;
  }
}

/** 只收本機：連線來自 loopback、Host（與 Origin，如果有）是 localhost、沒有經過代理 */
function isLocal(req) {
  const addr = req.socket && req.socket.remoteAddress;
  if (!LOOPBACK.has(addr)) return false;
  if (req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.headers.forwarded) return false;
  if (!LOCAL_HOSTS.has(hostnameOf(String(req.headers.host || '')))) return false;
  const origin = req.headers.origin;
  if (origin !== undefined && !LOCAL_HOSTS.has(hostnameOf(String(origin)))) return false;
  return true;
}

function isJson(req) {
  return String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() === 'application/json';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > MAX_BODY) { done = true; resolve(null); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
  });
}

function str(v, max) {
  return typeof v === 'string' ? Array.from(v).slice(0, max).join('') : '';
}

/**
 * 參考歌第一段：有去掉襯字的版本就用它（和 prompt.js 給模型看的一樣）；
 * sung／sungTailo 是照唱的原文（含襯字），給「檢查」分頁標出襯字用
 */
function firstStanza(s) {
  return ((s.stanzas || [])[0] || []).map((l) => (l.core && l.tailo_core
    ? { han: l.core, tailo: l.tailo_core, sung: l.han, sungTailo: l.tailo }
    : { han: l.han, tailo: l.tailo }));
}

function songSummary(s) {
  const t = s.tags || {};
  return {
    id: s.id, title: s.title, region: s.region, place: s.place,
    summary: t.summary || '', types: t.types || [], moods: t.moods || [],
    voice: t.voice, age: t.persona_age, job: t.job, imagery: t.imagery || [],
    stanza: firstStanza(s),
  };
}

/* ---------------- 花費 ---------------- */

/**
 * usage → 各類 token 與美元。沒有 cache_creation 細項時，快取寫入全部當 1 小時算（偏高估）。
 * model（選填，回應的 model）不是 Opus 5.5 時（伺服器端 fallback 改用別的模型），estimated 為 true：仍以 Opus 5.5 價格估算
 */
function costOf(usage, model) {
  const u = usage || {};
  const cc = u.cache_creation && typeof u.cache_creation === 'object' ? u.cache_creation : null;
  const write = u.cache_creation_input_tokens || 0;
  const tokens = {
    input: u.input_tokens || 0,
    cacheRead: u.cache_read_input_tokens || 0,
    cacheWrite: write,
    cacheWrite1h: cc ? cc.ephemeral_1h_input_tokens || 0 : write,
    cacheWrite5m: cc ? cc.ephemeral_5m_input_tokens || 0 : 0,
    output: u.output_tokens || 0,
  };
  const usd = (tokens.input * PRICE.input + tokens.cacheRead * PRICE.cacheRead + tokens.cacheWrite1h * PRICE.cacheWrite1h +
    tokens.cacheWrite5m * PRICE.cacheWrite5m + tokens.output * PRICE.output) / 1e6;
  const estimated = typeof model === 'string' && model !== '' && !model.startsWith(claude.MODEL);
  return { tokens, usd, assumed1h: !cc && write > 0, estimated, model: typeof model === 'string' ? model : null };
}

function totalOf(attempts) {
  const sum = { input: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, cacheWrite5m: 0, output: 0 };
  let usd = 0;
  let latencyMs = 0;
  let estimated = false;
  for (const a of attempts) {
    for (const k of Object.keys(sum)) sum[k] += a.cost.tokens[k];
    usd += a.cost.usd;
    latencyMs += a.latencyMs || 0;
    estimated = estimated || Boolean(a.cost.estimated);
  }
  return { tokens: sum, usd, latencyMs, estimated };
}

/* ---------------- 指定參考歌 ---------------- */

function firstLine(s) {
  const st = (s.stanzas || [])[0] || [];
  return st[0] ? st[0].han : '';
}

/**
 * 讓指定的歌一定在 compose 算出的候選裡：本來就在就照用原資料；不在就給 compose 一份只有
 * 「指定的歌＋原本的前幾名」的歌單（跟指定的歌重複收錄的那首拿掉），其他資料（句子、讀音、押韻）不變。
 */
function dataWithReference(forced, condition) {
  const natural = candidates(DATA.songs, condition, { limit: CANDIDATES });
  if (natural.some((s) => s.id === forced.id)) return DATA;
  const keys = new Set([forced.tags && forced.tags.summary, firstLine(forced)].filter(Boolean));
  const rest = natural.filter((s) => ![s.tags && s.tags.summary, firstLine(s)].some((k) => k && keys.has(k)));
  return Object.assign({}, DATA, { songs: [forced, ...rest.slice(0, CANDIDATES - 1)] });
}

function referenceNote(s) {
  return `（實驗室指定）這次請用候選歌第 1 首 ${s.id}〈${s.title}〉當參考，reference_id 請填「${s.id}」。`;
}

/* ---------------- 動作 ---------------- */

/** 讀音表裡每個讀音的韻腳與聲調（和 check.js 一樣用 tailo-ext 算，含泉腔）→ { rhymes: {音節: 韻腳}, tones: {音節: 聲調} } */
function syllableFacts() {
  const rhymes = {};
  const tones = {};
  for (const list of Object.values(DATA.readings)) {
    for (const syl of list) {
      if (Object.prototype.hasOwnProperty.call(rhymes, syl)) continue;
      const info = syllableInfo(syl);
      rhymes[syl] = info ? info.rhyme : null;
      tones[syl] = info ? info.tone : null;
    }
  }
  return { rhymes, tones };
}

/** 評分標準與問題等級（score.js），給「規則表」 */
function rubric() {
  return {
    rubric: score.RUBRIC,
    notes: score.RUBRIC_NOTES,
    fivePoint: score.FIVE_POINT,
    levels: score.LEVELS,
    repairLevels: score.REPAIR_LEVELS,
    codes: score.ISSUE_CODES,
    acceptMin: score.ACCEPT_MIN,
    completePatterns: rr.COMPLETE_PATTERNS,
    mandarinFatal: check.MANDARIN_FATAL,
    paddingMax: check.PADDING_MAX,
    splitExample: check.SPLIT_EXAMPLE,
  };
}

/** 押韻判定與句尾聲調（rhyme-rules.js），押韻表依押韻類合併（和系統指示一樣） */
function rhymeRules() {
  const groups = rr.groupRhymeTable(DATA.rhymes).map((g) => Object.assign({ label: rr.classLabel(g.key, g.members) }, g));
  return {
    settings: rr.RHYME_RULES,
    rules: rr.describeRules(),
    tones: rr.describeTones(),
    preferences: rr.describePreferences(),
    completePatterns: rr.COMPLETE_PATTERNS,
    groups,
    classes: rindex.classes(DATA).map((cls) => ({ cls, label: rindex.lookup(DATA, { rhyme: cls, limit: 0 }).label })),
  };
}

/**
 * 接不接受（score.js 的 acceptable）＋接受不了的原因 → { ok, reasons }。
 * 條件：沒有 fatal（骨架錯、格式錯、不雅詞）、預估至少 ACCEPT_MIN 分、押韻完整（四句同韻或前二後二）
 */
function acceptanceOf(report) {
  if (!report || !Array.isArray(report.issues)) return null;
  const s = report.score || score.estimateScore(report);
  const reasons = [];
  if (s.counts.fatal) reasons.push(`有 ${s.counts.fatal} 個骨架錯或格式錯（fatal）`);
  if (s.max < score.ACCEPT_MIN) reasons.push(`預估最多 ${s.max} 分，不到 ${score.ACCEPT_MIN} 分`);
  if (!s.rhymeComplete) reasons.push('押韻不完整（要四句同韻，或前二後二）');
  return { ok: score.acceptable(report), reasons };
}

/** 報告加上 acceptance（另外複製一份，不改 compose 手上的那份） */
function withAcceptance(report) {
  return report && Array.isArray(report.issues) ? Object.assign({}, report, { acceptance: acceptanceOf(report) }) : report;
}

function rules(env) {
  const system = systemPrompt(DATA);
  const syl = syllableFacts();
  return {
    model: claude.MODEL,
    efforts: claude.EFFORTS,
    effortDefault: claude.effortOf(undefined, env),
    effortBuiltIn: claude.DEFAULT_EFFORT,
    effortFromEnv: claude.EFFORTS.includes(env.SPIRIT_EFFORT) ? env.SPIRIT_EFFORT : null,
    maxRepairs: MAX_REPAIRS,
    candidates: CANDIDATES,
    minAnswers: MIN_ANSWERS,
    visitorAnswerChars: VISITOR_ANSWER_CHARS,
    lineChars: check.LINE_CHARS,
    copyLen: check.COPY_LEN,
    timeBudgetMs: TIME_BUDGET_MS,
    hasKey: Boolean(env.ANTHROPIC_API_KEY),
    prices: PRICE,
    generated: DATA.generated,
    counts: { songs: DATA.songs.length, lines: DATA.lines.length, readings: Object.keys(DATA.readings).length, lexicon: DATA.lexicon.length },
    forbidden: check.MANDARIN.map(([word, tw]) => ({ word, tw, variants: check.VARIANTS.filter((v) => v[1] === word).map((v) => v[0]) })),
    taiwaneseOk: check.TAIWANESE_OK,
    rhymes: DATA.rhymes,
    lexicon: DATA.lexicon,
    readings: DATA.readings,
    syllableRhymes: syl.rhymes,
    syllableTones: syl.tones,
    score: rubric(),
    rhymeRules: rhymeRules(),
    lookupLimit: LOOKUP_LIMIT,
    system,
    systemChars: Array.from(system).length,
    free: {
      defaults: labFree.DEFAULTS, maxRepairs: labFree.MAX_REPAIRS, maxWords: labFree.MAX_WORDS,
      maxWordChars: labFree.MAX_WORD_CHARS, maxExtraChars: labFree.MAX_EXTRA_CHARS, timeBudgetMs: FREE_BUDGET_MS,
      patterns: labFree.RHYMES, choices: labRules.CHOICES,
      tonesHigh: labRules.TONES_HIGH, tonesLow: labRules.TONES_LOW,
    },
  };
}

/** split：手打的是字串，模型回的（readReply 轉好的）是各段的陣列；都沒有就不給 */
function cleanSplit(v) {
  if (Array.isArray(v)) return v.filter((x) => typeof x === 'string').slice(0, 8).map((x) => str(x, 20));
  return typeof v === 'string' ? str(v, 40) : undefined;
}

function cleanLines(raw) {
  return (Array.isArray(raw) ? raw.slice(0, 8) : []).map((l) => ({ han: str(l && l.han, 40), tailo: str(l && l.tailo, 200), split: cleanSplit(l && l.split) }));
}

// 照抄檢查關掉時：同一份資料，只是沒有可以比對的歌詞（和 lab-free.js 的作法一樣）
const NO_COPY_DATA = Object.assign({}, DATA, { lines: [] });

function checkLyrics(body) {
  const lines = cleanLines(body.lines);
  const title = str(body.title, 40);
  const options = { padding: true, paddingLoose: body.paddingLoose === true, copyCheck: body.copyCheck !== false };
  const report = check.checkSong({ song: { title, lines } }, {
    data: options.copyCheck ? DATA : NO_COPY_DATA, lyricsOnly: true, padding: true, paddingLoose: options.paddingLoose,
  });
  // 最像的資料庫句子照樣用完整資料找（照抄檢查關掉時只當參考）
  return { report: withAcceptance(report), analysis: check.analyzeSong(lines, DATA, { padding: true }), copyLen: check.COPY_LEN, options };
}

/** 聲韻調查詢 → lookup 的結果＋每種的總數（只回前 LOOKUP_LIMIT 個） */
function rhymeLookup(body) {
  const tones = Array.isArray(body.tones) ? body.tones.slice(0, 9) : undefined;
  const source = Object.prototype.hasOwnProperty.call(rindex.SOURCES, body.source) ? body.source : undefined;
  const r = rindex.lookup(DATA, { rhyme: str(body.rhyme, 20), tones, source });
  return Object.assign({}, r, {
    input: str(body.rhyme, 20),
    totals: { chars: r.chars.length, words: r.words.length },
    chars: r.chars.slice(0, LOOKUP_LIMIT),
    words: r.words.slice(0, LOOKUP_LIMIT),
    limit: LOOKUP_LIMIT,
  });
}

/** 模型回的歌詞（readReply 轉好的陣列，split 是各段）→ 逐句分析；沒有歌詞回傳 null */
function analysisOf(output) {
  const lines = output && output.song && Array.isArray(output.song.lines) ? cleanLines(output.song.lines) : null;
  return lines ? check.analyzeSong(lines, DATA) : null;
}

function errorText(info, maxRepairs) {
  switch (info.kind) {
    case 'still_invalid': {
      const why = `接受不了（要沒有骨架錯、格式錯與不雅詞，依評分標準預估至少 ${score.ACCEPT_MIN} 分，而且四句同韻或前二後二）`;
      return maxRepairs ? `修正 ${maxRepairs} 次還是不合格：${why}` : `第一次就不合格（這次設定不修正）：${why}`;
    }
    case 'out_of_time': return '時間預算不夠再修一次';
    case 'refusal': return '模型拒絕回答（refusal）';
    case 'max_tokens': return '回應被 max_tokens 截斷';
    case 'bad_json': return '回應不是合法的 JSON';
    case 'no_text': return '回應裡沒有文字區塊';
    case 'empty_response': return '回應是空的';
    case 'timeout': return '超過時間預算，呼叫被中止';
    case 'aborted': return '已中止';
    case 'rate_limit': return 'API 頻率限制（429）';
    case 'auth': return 'API 金鑰無效（401）';
    case 'connection': return '連不上 API';
    case 'api': return `API 錯誤 ${info.status || ''}`.trim();
    case 'lab_mismatch': return '指定的參考歌沒有進到候選（這首可能沒有標成可參考，或 filter.js 的篩法改了）';
    default: return '內部錯誤';
  }
}

/**
 * 這組答案在手機上會不會被擋（手機遊戲的 api/duet.js 在呼叫模型前用同一個 answerProblem 擋；原本的 api/spirit.js 也是）→ null 或
 * { code, question, max?, message }。實驗室不擋，只標出來
 */
function visitorOf(raw, env) {
  const p = answerProblem(raw, env);
  if (!p) return null;
  const message = p.code === 'answer_too_long'
    ? `「${p.question}」這題空白以外超過 ${p.max} 個字，手機上送不出去`
    : `「${p.question}」這題碰到不雅詞名單，手機上送不出去`;
  return Object.assign({ message }, p);
}

/** generate 的 dryRun：和 compose 一樣篩歌、組第一則訊息（指定參考歌時和 generate 的 onTrace 一樣換順序、加一行），不呼叫模型 */
function generatePreview(answers, forced, visitor) {
  const condition = conditionFrom(answers);
  const data = forced ? dataWithReference(forced, condition) : DATA;
  let list = candidates(data.songs, condition, { limit: CANDIDATES });
  if (forced) {
    if (!list.some((s) => s.id === forced.id)) return { error: errorText({ kind: 'lab_mismatch' }) };
    list = [...list.filter((s) => s.id === forced.id), ...list.filter((s) => s.id !== forced.id)];
  }
  const none = new Set();
  return {
    dryRun: true,
    condition,
    visitor,
    forced: forced ? forced.id : null,
    candidates: list.map((s, i) => Object.assign({ rank: i + 1, forced: Boolean(forced && s.id === forced.id) }, songSummary(s), { score: scoreParts(s, condition, none) })),
    user: userMessage(answers, condition, list) + (forced ? '\n\n' + referenceNote(forced) : ''),
    systemChars: Array.from(systemPrompt(DATA)).length,
  };
}

async function generate(body, req, res, o) {
  const answers = cleanAnswers(body.answers);
  if (Object.keys(answers).length < MIN_ANSWERS) return sendJson(res, 400, { error: `至少要回答 ${MIN_ANSWERS} 題（和正式版一樣）` });
  const effort = claude.EFFORTS.includes(body.effort) ? body.effort : claude.effortOf(undefined, o.env);
  const maxRepairs = Number.isInteger(body.maxRepairs) ? Math.max(0, Math.min(MAX_REPAIRS, body.maxRepairs)) : MAX_REPAIRS;
  let forced = null;
  if (body.referenceId != null && body.referenceId !== '') {
    forced = DATA.songs.find((s) => s.id === body.referenceId) || null;
    if (!forced) return sendJson(res, 400, { error: `找不到參考歌「${str(String(body.referenceId), 40)}」` });
  }
  const visitor = visitorOf(body.answers, o.env);
  if (body.dryRun === true) {
    const preview = generatePreview(answers, forced, visitor);
    return sendJson(res, preview.error ? 400 : 200, preview);
  }
  if (!o.makeModel && !o.env.ANTHROPIC_API_KEY) {
    return sendJson(res, 503, { error: '沒有讀到 ANTHROPIC_API_KEY：請用 node --env-file=.env.local tools/dev-server.js 啟動' });
  }

  const aborter = new AbortController();
  res.on('close', () => { if (!res.writableEnded) aborter.abort(); });
  res.writeHead(200, { 'Content-Type': NDJSON, 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  const t0 = Date.now();
  const write = (obj) => {
    if (!aborter.signal.aborted && !res.writableEnded) res.write(JSON.stringify(Object.assign({ t: Date.now() - t0 }, obj)) + '\n');
  };

  const base = (o.makeModel || claude.createModel)({ effort });
  const attempts = [];
  let condition = null;
  let lastReport = null;
  let lastOutput = null;
  // 第幾次 → 那次的報告：照 checks.attempt 找交出的那一次（compose 的保險機制會交之前的版本，雖然照現在的接受條件碰不到）
  const reports = new Map();
  let override = null;
  const songsById = new Map(DATA.songs.map((s) => [s.id, s]));

  // 包住真的模型呼叫：指定參考歌時換掉第一則使用者訊息（每次都換成同一份，前綴不變、快取照用；generatePreview 照同樣的換法）
  const model = async (params) => {
    const messages = override ? [{ role: 'user', content: override }, ...params.messages.slice(1)] : params.messages;
    return base(Object.assign({}, params, { messages }));
  };

  const onTrace = (rec) => {
    if (rec.type === 'condition') {
      condition = rec.condition;
      return write({ trace: Object.assign({}, rec, { visitor }) });
    }
    if (rec.type === 'candidates') {
      let list = rec.candidates;
      if (forced) {
        if (!list.some((c) => c.id === forced.id)) throw new LabStop('lab_mismatch');
        list = [...list.filter((c) => c.id === forced.id), ...list.filter((c) => c.id !== forced.id)];
        override = userMessage(answers, condition, list.map((c) => songsById.get(c.id))) + '\n\n' + referenceNote(forced);
      }
      const enriched = list.map((c, i) => Object.assign({ rank: i + 1, forced: Boolean(forced && c.id === forced.id) }, songSummary(songsById.get(c.id)), c));
      return write({ trace: { type: 'candidates', candidates: enriched, forced: forced ? forced.id : null } });
    }
    if (rec.type === 'prompt') {
      return write({ trace: { type: 'prompt', system: rec.system, systemChars: Array.from(rec.system).length, user: override || rec.user, overridden: Boolean(override) } });
    }
    if (rec.type === 'response') {
      const a = { attempt: rec.attempt, latencyMs: rec.latencyMs, model: rec.model, stopReason: rec.stopReason, usage: rec.usage, cost: costOf(rec.usage, rec.model) };
      attempts.push(a);
      return write({ trace: Object.assign({}, rec, { cost: a.cost }) });
    }
    if (rec.type === 'attempt') {
      const report = withAcceptance(rec.report);
      lastReport = report;
      lastOutput = rec.output;
      reports.set(rec.attempt, report);
      return write({ trace: Object.assign({}, rec, { report }) });
    }
    return write({ trace: rec });
  };

  try {
    const data = forced ? dataWithReference(forced, conditionFrom(answers)) : DATA;
    const result = await compose({ answers, recent: [] }, {
      model, data, onEvent: write, onTrace, deadline: Date.now() + TIME_BUDGET_MS, signal: aborter.signal, maxRepairs,
    });
    write({
      // 報告與逐句分析都是交出的那一次（checks.attempt）；結果的每句帶著 split（「早起／上山／來挽茶」）
      stage: 'done', result, report: reports.get(result.checks.attempt) || null, analysis: check.analyzeSong(result.song.lines, DATA), copyLen: check.COPY_LEN,
      attempts, total: totalOf(attempts), effort, maxRepairs, referenceId: forced ? forced.id : null, elapsedMs: Date.now() - t0,
    });
  } catch (err) {
    const info = err instanceof LabStop ? { kind: err.code } : claude.describeError(err);
    if (!aborter.signal.aborted) console.error(JSON.stringify({ lab: 'error', ...info }));
    write({
      stage: 'error', error: info, message: errorText(info, maxRepairs), report: lastReport, copyLen: check.COPY_LEN,
      // 最後一次嘗試的歌詞也做逐句分析，看得出是哪裡修不好
      analysis: analysisOf(lastOutput),
      attempts, total: totalOf(attempts), effort, maxRepairs, referenceId: forced ? forced.id : null, elapsedMs: Date.now() - t0,
    });
  }
  res.end();
}

/* ---------------- 自由實驗 ---------------- */

/** 自由實驗出錯時，最後一次嘗試的逐句分析（實驗室的押韻判定） */
function freeAnalysisOf(output, options) {
  const lines = output && output.song && Array.isArray(output.song.lines) ? cleanLines(output.song.lines) : null;
  return lines ? labFree.labAnalysis(lines, DATA, options) : null;
}

function freeErrorText(info, options) {
  if (info.kind === 'still_invalid') {
    // 接受條件和 generate 一樣（score.js 的 nextStep）；這次的硬規則（韻式、聲調、素材全部用上…）不合是 fatal
    const why = `接受不了（要沒有骨架錯、格式錯與這次的硬規則問題，依評分標準預估至少 ${score.ACCEPT_MIN} 分${options.rhyme === 'none' ? '' : '，而且韻式合格'}）`;
    return options.maxRepairs ? `修正 ${options.maxRepairs} 次還是${why}` : `第一次就${why}（這次設定不修正）`;
  }
  if (info.kind === 'out_of_time') return `時間預算（${FREE_BUDGET_MS / 1000} 秒）不夠再修一次`;
  return errorText(info);
}

function freePreview(options) {
  const plan = labFree.buildPlan(options, DATA);
  const system = labFree.labSystemPrompt(DATA, options);
  return {
    system,
    rules: labRules.ruleSummary(options.rules, { pattern: options.rhyme, copyCheck: options.copyCheck, blend: options.blend }),
    dryRun: true,
    options,
    material: plan.material,
    notes: plan.notes,
    condition: plan.condition,
    referenceRhyme: plan.referenceRhyme,
    candidates: plan.songs.map((x, i) => Object.assign({ rank: i + 1, score: x.score }, songSummary(x.song))),
    user: labFree.freeUserMessage(plan),
    systemChars: Array.from(system).length,
    schema: labFree.FREE_SCHEMA,
  };
}

async function freeRun(body, req, res, o) {
  const { options, errors } = labFree.cleanOptions(body, DATA);
  if (errors.length) return sendJson(res, 400, { error: errors.join('；'), errors });
  if (body.dryRun === true) return sendJson(res, 200, freePreview(options));
  if (!o.makeModel && !o.env.ANTHROPIC_API_KEY) {
    return sendJson(res, 503, { error: '沒有讀到 ANTHROPIC_API_KEY：請用 node --env-file=.env.local tools/dev-server.js 啟動' });
  }

  const aborter = new AbortController();
  res.on('close', () => { if (!res.writableEnded) aborter.abort(); });
  res.writeHead(200, { 'Content-Type': NDJSON, 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  const t0 = Date.now();
  const write = (obj) => {
    if (!aborter.signal.aborted && !res.writableEnded) res.write(JSON.stringify(Object.assign({ t: Date.now() - t0 }, obj)) + '\n');
  };

  const model = (o.makeModel || claude.createModel)({ effort: options.effort });
  const attempts = [];
  let lastReport = null;
  let lastOutput = null;
  const onTrace = (rec) => {
    if (rec.type === 'prompt') return write({ trace: Object.assign({}, rec, { systemChars: Array.from(rec.system).length }) });
    if (rec.type === 'response') {
      const a = { attempt: rec.attempt, latencyMs: rec.latencyMs, model: rec.model, stopReason: rec.stopReason, usage: rec.usage, cost: costOf(rec.usage, rec.model) };
      attempts.push(a);
      return write({ trace: Object.assign({}, rec, { cost: a.cost }) });
    }
    if (rec.type === 'attempt') { lastReport = rec.report; lastOutput = rec.output; }
    return write({ trace: rec });
  };
  const tail = () => ({ copyLen: check.COPY_LEN, options, attempts, total: totalOf(attempts), elapsedMs: Date.now() - t0 });

  try {
    const result = await labFree.runFree(options, {
      model, data: DATA, onEvent: write, onTrace, deadline: Date.now() + FREE_BUDGET_MS, signal: aborter.signal,
    });
    write(Object.assign({
      stage: 'done', ok: result.ok, kind: result.kind, message: result.ok ? null : freeErrorText({ kind: result.kind }, options),
      result, report: result.report, analysis: result.analysis, blend: result.blend,
    }, tail()));
  } catch (err) {
    const info = claude.describeError(err);
    if (!aborter.signal.aborted) console.error(JSON.stringify({ lab: 'free_error', ...info }));
    write(Object.assign({
      stage: 'error', error: info, message: freeErrorText(info, options), report: lastReport,
      analysis: freeAnalysisOf(lastOutput, options), blend: lastReport ? lastReport.blend : null,
    }, tail()));
  }
  res.end();
}

/**
 * opts（測試用）：env（預設 process.env）、makeModel（({ effort }) → 模型呼叫；預設 claude.createModel）
 */
function createHandler(opts) {
  const o = Object.assign({ env: process.env }, opts || {});

  return async function lab(req, res) {
    if (o.env.VERCEL) { res.writeHead(404); return res.end('not found'); }
    if (!isLocal(req)) return sendJson(res, 403, { error: '精靈實驗室只開放本機使用' });
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
    // application/json 一定要 CORS 預檢，而這裡不回 CORS 標頭，別的網站就送不進來
    if (!isJson(req)) return sendJson(res, 415, { error: '只接受 application/json' });

    let body;
    try {
      const raw = await readBody(req);
      if (raw === null) return sendJson(res, 413, { error: '請求太大了' });
      body = JSON.parse(raw);
    } catch (e) {
      return sendJson(res, 400, { error: '請求的格式不對' });
    }
    if (!body || typeof body !== 'object') return sendJson(res, 400, { error: '請求的格式不對' });

    switch (body.action) {
      case 'songs': return sendJson(res, 200, { songs: DATA.songs.map(songSummary) });
      case 'rules': return sendJson(res, 200, rules(o.env));
      case 'check': return sendJson(res, 200, checkLyrics(body));
      case 'rhyme': return sendJson(res, 200, rhymeLookup(body));
      case 'generate': return generate(body, req, res, o);
      case 'free': return freeRun(body, req, res, o);
      default: return sendJson(res, 400, { error: '不認得的 action' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.costOf = costOf;
module.exports.PRICE = PRICE;
module.exports.isLocal = isLocal;
