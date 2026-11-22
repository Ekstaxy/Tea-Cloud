/*
 * results.jsonl → report.md
 *   node tools/judge/report.js out/<時間>     （只重產報告，不呼叫模型）
 *
 * 分數表照使用者〈相褒歌評分標準：鑑別力測試〉的格式：每個方法與傳統歌對照組各一列
 * （數量、平均分、堪用（≥4 分）、5 分、1 分），再加分數分布長條。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {
  methodSummary, songMetrics, lyricMetrics, scoreStats, mean, costOf, songLines, pickedAttempt, PRICE, SCORES,
} = require('./metrics.js');
const { rubricCap, currentJudgment, HIGHLIGHTS, HIGHLIGHT_NAMES, RHYME_PATTERNS, RHYME_PATTERN_NAMES, SCORE_MAX } = require('./judge.js');
const { RUBRIC, RUBRIC_NOTES, ISSUE_CODES, LEVELS } = require('../../lib/spirit/score.js');
const { METHODS } = require('./methods.js');

// 對照組的門檻取自使用者的原標準：32 首田調逐字稿評出平均 3.44、堪用 66%。
// 這裡的對照組只挑格式整齊的段落（四句、七字、押韻），評審照同一套標準不該給得更低
const CONTROL_MIN_MEAN = 3.4;
const CONTROL_MIN_USABLE = 0.6;
const CONTROL = '傳統歌（對照組）';
const USABLE = 4;
const BAR_SCALE = 40; // 100% 的長條有幾格（和使用者文件一樣）
const EIGHTHS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉'];
// 評審比程式上限低這麼多級以上就列進不一致清單（低一級多半是程式判斷不了的語意或用詞，不算不一致）
const GAP_LOW = 2;
const SHOW = 2; // 每個方法最好、最差各幾首
const LEVEL_NAMES = { fatal: 'fatal（1 分）', quality: 'quality（扣分）', note: 'note（提醒）' };

/** 讀 results.jsonl → Map(key → 最後一筆)；中斷時寫一半的行跳過 */
function loadResults(file) {
  const map = new Map();
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line);
      if (rec && rec.key) map.set(rec.key, rec);
    } catch (e) { /* 寫到一半就中斷的行 */ }
  }
  return map;
}

function pct(x) {
  return x == null ? '—' : `${Math.round(x * 100)}%`;
}
function num(x, d) {
  return x == null ? '—' : x.toFixed(d == null ? 1 : d);
}
function ms(x) {
  return x == null ? '—' : `${(x / 1000).toFixed(1)} 秒`;
}
function money(x, d) {
  return x == null ? '—' : `US$${x.toFixed(d == null ? 3 : d)}`;
}
function cell(s) {
  return String(s == null ? '' : s).replace(/\|/g, '｜').replace(/\n/g, ' ');
}
function table(head, rows) {
  return [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)];
}
function code(id) {
  return `\`${id}\``;
}

/* ---------- 分數表與分布長條（使用者文件的格式） ---------- */

/** 一列：數量、平均分、堪用（≥4 分）數與比例、5 分、1 分 */
function scoreRow(name, st, bold) {
  const b = (s) => (bold && st.n ? `**${s}**` : s);
  return [bold ? `**${name}**` : name, `${st.n} 首`, b(num(st.mean, 2)), b(`${st.usable} 首（${pct(st.n ? st.usable / st.n : null)}）`), `${st.five} 首`, `${st.one} 首`];
}
const SCORE_HEAD = ['', '數量', '平均分', `堪用（≥${USABLE} 分）`, '5 分', '1 分'];

/** 長條：BAR_SCALE 格是 100%，不滿一格的用八分之一格的字（無條件捨去） */
function bar(frac) {
  const units = Math.max(0, Math.min(1, frac)) * BAR_SCALE;
  const full = Math.floor(units);
  return '█'.repeat(full) + EIGHTHS[Math.floor((units - full) * 8)];
}

// 等寬字型裡中日韓字與全形符號佔兩格（長條的方塊字佔一格）
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
function width(s) {
  return Array.from(s).reduce((w, c) => w + (WIDE.test(c) || /[\u{20000}-\u{3fffd}]/u.test(c) ? 2 : 1), 0);
}
function padEnd(s, w) {
  return s + ' '.repeat(Math.max(0, w - width(s)));
}

/** 幾欄分數分布（cols：[{ name, st（scoreStats） }]）→ 一個程式碼區塊的幾行 */
function distribution(cols) {
  const cells = cols.map((c) => SCORES.map((s) => {
    const f = c.st.n ? c.st.dist[s] / c.st.n : 0;
    return { bar: bar(f), pct: c.st.n ? pct(f) : '—' };
  }));
  const PCT = 4;
  const widths = cols.map((c, i) => Math.max(width(c.name) - PCT, ...cells[i].map((x) => width(x.bar) + 1)));
  const label = (s) => `${s} 分  `;
  const indent = ' '.repeat(width(label(1)));
  const head = indent + cols.map((c, i) => padEnd(c.name, widths[i] + PCT)).join('   ');
  const rows = SCORES.map((s, k) => label(s) + cols.map((c, i) => padEnd(cells[i][k].bar, widths[i]) + cells[i][k].pct.padStart(PCT)).join('   '));
  return ['```', head.trimEnd(), ...rows, '```'];
}

/* ---------- 評審的分數 ---------- */

/** 評審紀錄 → { gen: Map(key → 逐項判斷), control: [{ id, profile, row }] }；改版前的評審紀錄不算 */
function collectScores(judges) {
  const gen = new Map();
  const control = [];
  for (const j of judges) {
    if (!currentJudgment(j)) continue;
    for (const it of j.items || []) {
      const s = j.scores[it.label];
      if (!s) continue;
      if (it.kind === 'gen') gen.set(it.key, s);
      else if (it.kind === 'control') control.push({ id: it.control_id, profile: j.profile, row: s });
    }
  }
  return { gen, control };
}

/** 對照組的判斷：評審給傳統歌的分數不該比使用者原標準評田調逐字稿的結果低（CONTROL_MIN_MEAN、CONTROL_MIN_USABLE） */
function controlVerdict(st) {
  if (!st || !st.n) return { ok: null, text: '沒有傳統歌對照組的分數（評審沒有跑完），**無法判斷評審的尺度，評審可信度存疑**。' };
  const usable = st.usable / st.n;
  const got = `傳統歌平均 ${st.mean.toFixed(2)} 分、堪用 ${st.usable}／${st.n} 首（${pct(usable)}）`;
  const ref = `使用者的原標準評 32 首田調逐字稿是平均 3.44、堪用 66%`;
  if (st.mean < CONTROL_MIN_MEAN || usable < CONTROL_MIN_USABLE) {
    return {
      ok: false,
      text: `${got}，沒有達到平均 ${CONTROL_MIN_MEAN}、堪用 ${pct(CONTROL_MIN_USABLE)}：**評審可信度存疑**——它連資料庫裡格式整齊的傳統歌都不太認為堪用，給新歌的分數也不能太當真（${ref}）。`,
    };
  }
  return { ok: true, text: `${got}，不低於平均 ${CONTROL_MIN_MEAN}、堪用 ${pct(CONTROL_MIN_USABLE)}（${ref}），評審的尺度看起來合理。` };
}

/** 程式上限 → 評審最多可以給幾分（程式判 4 分時 5 分要評審判斷，所以 4 等於 5） */
function ceiling(ruleMax) {
  return ruleMax >= USABLE ? SCORE_MAX : ruleMax;
}

/** 句尾的句號拿掉，接在別的話後面才不會「。；」 */
function clause(s) {
  return String(s || '').trim().replace(/[。．.]+$/u, '');
}

/** 程式的韻式（rhyme-rules.js：AAAA、AABB、AAA、ABAB、ABBA、AA、none）→ 評審的四種（AAAA、AABB、AAA、other）；算不出為 null */
function judgePatternOf(p) {
  if (p == null) return null;
  return RHYME_PATTERNS.includes(p) ? p : 'other';
}

/** 評審和程式的押韻判斷一不一樣：評審有韻式就比韻式；改版前的評審紀錄沒有韻式，比押韻句數；程式算不出時 null */
function sameRhyme(e) {
  const j = e.judge;
  const r = e.rule;
  if (j.rhyme_pattern) {
    const rp = judgePatternOf(r.rhyme_pattern);
    return rp == null ? null : j.rhyme_pattern === rp;
  }
  return r.rhyme_count == null ? null : j.rhyme_lines === r.rhyme_count;
}

function rhymeText(j) {
  return j.rhyme_pattern ? `${RHYME_PATTERN_NAMES[j.rhyme_pattern]}（${j.rhyme_pattern}）` : `${j.rhyme_lines} 句`;
}

/** 評審與程式哪裡判斷不同（韻式或押韻句數、華語詞、2+2+3、整句華語、語意怪，加上程式的扣分原因） */
function differences(e) {
  const j = e.judge;
  const r = e.rule;
  const out = [];
  if (sameRhyme(e) === false) {
    out.push(j.rhyme_pattern ? `韻式：評審 ${rhymeText(j)}、程式 ${r.rhyme_pattern}` : `押韻：評審 ${j.rhyme_lines} 句、程式 ${r.rhyme_count} 句`);
  }
  if (r.mandarin_words != null && j.mandarin_words.length !== r.mandarin_words) {
    const list = j.mandarin_words.map((w) => w.word).join('、');
    out.push(`華語詞：評審 ${j.mandarin_words.length} 個${list ? `（${list}）` : ''}、程式 ${r.mandarin_words} 個`);
  }
  if (j.skeleton_2_2_3.bad_lines.length) out.push(`評審說第 ${j.skeleton_2_2_3.bad_lines.join('、')} 句沒照 2+2+3${j.skeleton_2_2_3.reason ? `（${clause(j.skeleton_2_2_3.reason)}）` : ''}`);
  if (j.mandarin_grammar) out.push('評審說有整句華語語法');
  if (j.semantic_odd.odd) out.push(`語意怪${j.semantic_odd.reason ? `：${clause(j.semantic_odd.reason)}` : ''}`);
  if (r.rule_max < USABLE && r.rule_reasons.length) out.push(`程式：${r.rule_reasons.join('；')}`);
  return out.join('；') || '—';
}

/**
 * 評審分數和程式上限不一致的：評審給得比程式上限高（程式抓到硬規則問題、評審沒扣），
 * 或評審比程式上限低 GAP_LOW 級以上（評審看到程式沒抓到的大問題）。差越多排越前面
 */
function disagreements(entries) {
  const out = [];
  for (const e of entries) {
    if (!e.judge || e.rule.rule_max == null) continue;
    const s = e.judge.score;
    const r = e.rule.rule_max;
    if (s > ceiling(r)) out.push(Object.assign({ kind: 'high', gap: s - ceiling(r) }, e));
    else if (s <= r - GAP_LOW) out.push(Object.assign({ kind: 'low', gap: r - s }, e));
  }
  return out.sort((a, b) => b.gap - a.gap || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
}

function agreementRow(name, list) {
  const judged = list.filter((e) => e.judge);
  const share = (f) => {
    const v = judged.filter((e) => f(e) !== null);
    const yes = v.filter((e) => f(e)).length;
    return v.length ? `${yes}／${v.length}（${pct(yes / v.length)}）` : '—';
  };
  return [name, judged.length,
    share(sameRhyme),
    share((e) => (e.rule.mandarin_words == null ? null : e.judge.mandarin_words.length === e.rule.mandarin_words)),
    share((e) => e.judge.score <= ceiling(e.rule.rule_max == null ? USABLE : e.rule.rule_max)),
    judged.filter((e) => e.judge.score > rubricCap(e.judge)).length];
}

function highlightsText(j) {
  const on = HIGHLIGHTS.filter((k) => j.highlights[k]).map((k) => HIGHLIGHT_NAMES[k]);
  return on.length ? on.join('、') : '沒有';
}

/** 評審判的句尾聲調（不合就最多 3 分；改版前的紀錄沒有這一項就不寫） */
function toneText(j) {
  const t = j.line_end_tone;
  if (!t) return '';
  return t.bad_lines.length ? `；句尾聲調 第 ${t.bad_lines.join('、')} 句不合講義建議（最多 3 分）` : '；句尾聲調都合講義建議';
}

function judgeLine(j) {
  return `評審 ${j.score} 分：${cell(j.reason || '—')}（押韻 ${rhymeText(j)}；華語詞 ${j.mandarin_words.map((w) => w.word).join('、') || '沒有'}；` +
    `2+2+3 ${j.skeleton_2_2_3.bad_lines.length ? `第 ${j.skeleton_2_2_3.bad_lines.join('、')} 句沒照` : '都對'}；` +
    `${j.mandarin_grammar ? '有整句華語語法；' : ''}語意怪 ${j.semantic_odd.odd ? cell(clause(j.semantic_odd.reason) || '有') : '沒有'}；亮點 ${highlightsText(j)}${toneText(j)}）`;
}

/* ---------- 句尾聲調 ---------- */

function toneCell(r) {
  return r.n ? `${pct(r.rate)}（${r.fit}／${r.n}）` : '—';
}
function toneRow(name, t) {
  return [name, toneCell(t.high), toneCell(t.low), toneCell(t.songs)];
}

/* ---------- 歌的全文 ---------- */

function profileName(profiles, id) {
  const p = profiles.find((x) => x.id === id);
  return p ? `${id} ${p.who}` : id;
}

function statusText(rec) {
  if (!rec.accepted) return rec.passed ? '通過檢查' : '**沒有通過檢查**';
  const which = Number.isInteger(rec.attempt) ? `，交出第 ${rec.attempt} 次` : '';
  if (rec.repair_error) return `修正時出錯（${rec.repair_error.kind}）、帶問題接受${which}`;
  return `帶問題接受${which}`;
}

function songBlock(rec, judge, m, profiles, rank) {
  const out = rec.output || {};
  const song = out.song || {};
  const lines = songLines(out) || [];
  const scores = [judge ? `評審 ${judge.score} 分` : null, m.rule_max != null ? `程式上限 ${m.rule_max} 分` : null].filter(Boolean);
  const body = [
    `#### ${rank}：${profileName(profiles, rec.profile)} —〈${cell(song.title || '（沒有歌名）')}〉${scores.length ? `（${scores.join('／')}）` : ''}`,
    '',
    ...lines.map((l) => `> ${cell(l.han)}　${cell(l.tailo)}  `),
    '',
    `- 白話：${cell(song.translation || '—')}`,
    `- 給觀眾的話：${cell(out.why || '—')}`,
    `- 參考：${cell(out.reference_id || '—')}；${cell(out.reference_note || '')}`,
    `- 嘗試 ${(rec.attempts || []).length} 次，${statusText(rec)}` + (rec.keywords ? `；關鍵詞：${rec.keywords.join('、')}` : ''),
  ];
  if (m.rule_reasons && m.rule_reasons.length) body.push(`- 程式：${cell(m.rule_reasons.join('；'))}`);
  if (!rec.passed) {
    const last = pickedAttempt(rec) || {};
    if (last.errors && last.errors.length) body.push(`- 最後的錯誤：${cell(last.errors.slice(0, 3).join('；'))}`);
  }
  if (judge) body.push(`- ${judgeLine(judge)}`);
  return body.join('\n');
}

/** 每個方法最好、最差各 2 首：先比評審分數（沒有評審分數的排在後面），再比程式上限、是否通過、嘗試次數 */
function bestWorst(recs, genScores, metricsOf) {
  const withText = recs.filter((r) => songLines(r.output));
  const key = (r) => {
    const s = genScores.get(r.key);
    const m = metricsOf.get(r.key);
    return [s ? s.score : -1, m && m.rule_max != null ? m.rule_max : -1, r.passed ? 1 : 0, -(r.attempts || []).length];
  };
  const sorted = withText.slice().sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i];
    return a.key < b.key ? -1 : 1;
  });
  const best = sorted.slice(0, SHOW);
  const worst = sorted.slice(best.length).slice(-SHOW).reverse();
  return { best, worst };
}

/**
 * opts：{ run（run.json）, records（Map）, data, profiles }
 */
function buildReport(opts) {
  const { run, records, data, profiles } = opts;
  const cfg = run.config || {};
  const all = [...records.values()];
  const gens = all.filter((r) => r.type === 'gen');
  const judges = all.filter((r) => r.type === 'judge');
  const methodIds = cfg.methods || [...new Set(gens.map((g) => g.method))];
  const byMethod = Object.fromEntries(methodIds.map((id) => [id, gens.filter((g) => g.method === id)]));
  const { gen: genScores, control } = collectScores(judges);
  const controls = run.controls || [];
  const controlsById = Object.fromEntries(controls.map((c) => [c.id, c]));
  const metricsOf = new Map(gens.map((g) => [g.key, songMetrics(g, data)]));
  const controlRule = Object.fromEntries(controls.map((c) => [c.id, lyricMetrics(c.lines, data)]));

  const sums = Object.fromEntries(methodIds.map((id) => [id, methodSummary(byMethod[id], data)]));
  const judgeCost = judges.reduce((a, j) => a + (j.calls || []).reduce((b, c) => b + costOf(c.usage), 0), 0);
  const genCost = methodIds.reduce((a, id) => a + sums[id].cost_total, 0);
  const passed = gens.filter((g) => g.passed).length;
  const accepted = gens.filter((g) => g.accepted).length;

  // 評審與程式對照用：每首一筆 { who, profile, lines, judge, rule }
  const entries = {};
  for (const id of methodIds) {
    entries[id] = byMethod[id].filter((g) => songLines(g.output))
      .map((g) => ({ who: id, profile: g.profile, lines: songLines(g.output), judge: genScores.get(g.key) || null, rule: metricsOf.get(g.key) }));
  }
  entries[CONTROL] = control.filter((c) => controlRule[c.id])
    .map((c) => ({ who: CONTROL, profile: c.profile, id: c.id, lines: controlsById[c.id].lines, judge: c.row, rule: controlRule[c.id] }));

  const md = [];
  md.push('# 相褒歌生成方法評分報告', '');
  const local = (d) => d.toLocaleString('zh-TW', { hour12: false });
  md.push(`- 產生時間：${local(new Date())}（開跑：${run.started ? local(new Date(run.started)) : '—'}）`);
  md.push(cfg.fake
    ? '- 模式：**假模型**（不連網、不花錢）。歌和分數都是假的，只用來測流程，不能拿來比較方法。'
    : `- 模式：真的模型 ${run.model || 'claude-opus-5-5'}（effort：生成 ${(run.efforts && run.efforts.generate) || '—'}、評審 ${(run.efforts && run.efforts.judge) || '—'}；fallbacks: default）`);
  md.push(`- 方法 ${methodIds.length} 種 × 觀眾 ${cfg.n} 位；種子 \`${cfg.seed}\``);
  md.push(`- 生成 ${gens.length} 首（通過檢查 ${passed} 首，其中帶問題接受 ${accepted} 首）；評審 ${judges.filter(currentJudgment).length}／${judges.length} 批成功`);
  const stale = judges.filter((j) => j.scores && !currentJudgment(j)).length;
  if (stale) md.push(`- 有 ${stale} 批是評分標準改版前的評審紀錄，沒有算進分數；用 --resume --yes 會照現在的評分表重評`);
  md.push(`- 費用合計約 ${money(genCost + judgeCost, 2)}（生成 ${money(genCost, 2)}、評審 ${money(judgeCost, 2)}）`);
  const mainModel = run.model || 'claude-opus-5-5';
  const served = gens.flatMap((g) => (g.attempts || []).map((a) => a.model))
    .concat(judges.flatMap((j) => (j.calls || []).map((c) => c.model))).filter((m) => m && m !== mainModel);
  if (served.length) md.push(`- 有 ${served.length} 次呼叫改由備用模型回答（fallbacks: default）：${[...new Set(served)].join('、')}`);
  md.push('');
  md.push('> **附註**：評審照使用者的〈相褒歌評分標準（2026-10-28 版）〉先逐項判斷、再打 1–5 分；程式預估是 `lib/spirit/score.js` 從硬規則算出的上限（1–4 分，語意怪與 5 分程式判斷不了）。' +
    '評審和寫歌的精靈是同一家的模型，可信度有限；請以程式預估為主、評審分數為輔，兩邊不一致的歌最值得人看。' +
    '評審看不到是哪個方法、也不知道哪首是傳統歌，每批的順序都打亂。' +
    `費用以 Opus 5.5 的價格估算（每百萬 token：輸入 $${PRICE.input}、輸出 $${PRICE.output}、快取讀取 $${PRICE.cache_read}、快取寫入 1 小時 $${PRICE.cache_write_1h}）。`);
  md.push('');

  md.push('## 方法', '');
  md.push(...table(['方法', '說明'], methodIds.map((id) => {
    const m = METHODS.find((x) => x.id === id);
    return [code(id), m ? m.describe : ''];
  })));
  md.push('');

  md.push('## 評分標準（評審與程式共用）', '');
  md.push('分數看「要花多少工夫才能變堪用」；4 分＝堪用。', '');
  md.push(...table(['分數', '條件'], RUBRIC.map((r) => [`**${r.label}**`, r.text])));
  md.push('', '補充規則：', ...RUBRIC_NOTES.map((n) => `- ${n}`), '');

  // 1. 評審分數（使用者文件的格式）
  const judgeStats = Object.fromEntries(methodIds.map((id) => [id, scoreStats(entries[id].filter((e) => e.judge).map((e) => e.judge.score))]));
  const controlStats = scoreStats(control.map((c) => c.row.score));
  md.push('## 精靈評審（照評分標準，1–5 分）', '');
  md.push(...table(SCORE_HEAD, [...methodIds.map((id) => scoreRow(code(id), judgeStats[id])), scoreRow(CONTROL, controlStats, true)]));
  md.push('');
  md.push('- 評審評的是交出的那一版（和網站一樣：通過或接受得了的那一次）；沒通過檢查的歌也評（最後一次的版本），通過與否看下面的硬規則表。');
  md.push('- 每批放一首資料庫的傳統歌（第一段四句、每句七字、押韻），和新歌一起打亂，評審不知道哪首是傳統歌。');
  md.push('');
  md.push('### 分數分布', '');
  for (const id of methodIds) md.push(...distribution([{ name: '傳統歌', st: controlStats }, { name: id, st: judgeStats[id] }]), '');

  // 2. 程式預估
  const controlRuleStats = scoreStats(controls.map((c) => controlRule[c.id].rule_max));
  const controlBlocked = controls.filter((c) => controlRule[c.id].rule_blocked.length).length;
  const ruleRow = (name, st, blocked, bold) => {
    const ok3 = st.dist[3] + st.dist[4];
    const r = [name, `${st.n} 首`, num(st.mean, 2), `${st.dist[4]} 首（${pct(st.n ? st.dist[4] / st.n : null)}）`, `${ok3} 首（${pct(st.n ? ok3 / st.n : null)}）`, `${st.one} 首`, `${blocked} 首`];
    if (bold) r[0] = `**${name}**`;
    return r;
  };
  md.push('## 程式預估（依評分標準的硬規則上限，1–4 分）', '');
  md.push(...table(['', '數量', '平均上限', '4 分（硬規則都沒問題）', '至少 3 分（押韻完整時可以接受）', '1 分', '有格式錯（不算分）'],
    [...methodIds.map((id) => ruleRow(code(id), sums[id].rule, sums[id].blocked)), ruleRow(CONTROL, controlRuleStats, controlBlocked, true)]));
  md.push('');
  md.push('- 新歌的上限取自交出的那一版的檢查報告（通過或接受得了的那一次；沒通過的是最後一版；填空法不算照抄）。接受的條件：沒有 fatal、預估至少 3 分、押韻完整（四句同韻或前二後二）。');
  md.push('- 上限只看這一葩歌詞的問題（字數、2+2+3、押韻、華語詞、照抄）；歌名、台羅、words、參考歌這類格式錯不算分，只算在「有格式錯」：它們照樣送回修正，也一樣擋接受。');
  md.push('- 傳統歌沒有 2+2+3 的切法，程式不判 2+2+3，只看字數、押韻、華語詞。');
  md.push('');

  // 3. 評審與程式不一致
  const flat = [...methodIds.flatMap((id) => entries[id]), ...entries[CONTROL]];
  const diff = disagreements(flat);
  md.push('## 評審與程式不一致', '');
  md.push(...table(['', '評到的首數', '押韻判斷相同', '華語詞數相同', '評審不超過程式上限', '評審超過自己逐項判斷的上限'],
    [...methodIds.map((id) => agreementRow(code(id), entries[id])), agreementRow(CONTROL, entries[CONTROL])]));
  md.push('');
  md.push(`- 程式上限 4 分時，評審給 4 或 5 都算一致（5 分要人判斷）。「評審超過自己逐項判斷的上限」：評審給的分數比它自己的逐項判斷照表算出來的還高。`);
  md.push('- 押韻判斷相同：比評審和程式的韻式（四句同韻 AAAA、前二後二 AABB、只押三句 AAA、其他）；改版前的評審紀錄沒有韻式，比押韻句數。');
  md.push('');
  if (!diff.length) md.push('（沒有不一致的歌）');
  else {
    md.push(`評審給得比程式上限高，或比程式上限低 ${GAP_LOW} 級以上的歌（${diff.length} 首）：`, '');
    md.push(...table(['', '觀眾', '首句', '評審', '程式上限', '哪裡不一樣', '評審的理由'], diff.map((d) => [
      d.who === CONTROL ? `${CONTROL} ${d.id}` : code(d.who), d.profile, d.lines[0] && d.lines[0].han,
      `${d.judge.score} 分`, `${d.rule.rule_max} 分`, `${d.kind === 'high' ? '評審較寬' : '評審較嚴'}：${differences(d)}`, d.judge.reason || '—',
    ])));
  }
  md.push('');

  // 4. 句尾聲調（只是提醒）
  md.push('## 句尾聲調（講義的建議：第 2、4 句用 1、5、8 聲，第 3 句用 2、3、4、7 聲）', '');
  md.push(...table(['', '第 2、4 句在 1、5、8 聲', '第 3 句在 2、3、4、7 聲', '三句都合'],
    methodIds.map((id) => toneRow(code(id), sums[id].tone))));
  md.push('');
  md.push('- 〈台北相褒歌傳習講義〉建議第 2、4 句的句尾用起懸調、第 3 句用仄聲，第 1 句不限。評分標準沒有聲調這一項：只提醒，不送回、不扣分。');
  md.push('- 括號裡是合的句數（或首數）／讀得出聲調的句數（或首數）；讀不出聲調的泉腔音節不算。');
  md.push('');

  // 5. 硬規則
  md.push('## 硬規則分數', '');
  md.push(...table(
    ['方法', '首數', '通過', '其中帶問題接受', '一次通過', '平均嘗試', '押韻完整', '已知讀音', '最大重疊（平均／最高）', '不同開頭', '重複三字詞'],
    methodIds.map((id) => {
      const s = sums[id];
      return [code(id), s.count, pct(s.pass_rate), s.accepted, pct(s.pass_first_rate), num(s.attempts, 2), pct(s.rhyme_complete),
        pct(s.known_reading_ratio), `${num(s.max_overlap_mean)}／${s.max_overlap_max == null ? '—' : s.max_overlap_max}`,
        `${s.diversity.distinct_openings}／${s.diversity.songs}`, s.diversity.repeated_trigrams];
    }),
  ));
  md.push('');
  md.push('- 通過：某一次（最多修正 2 次）沒有要修的問題；或某一次接受得了（沒有 fatal、預估至少 3 分、押韻完整），當下交出、帶問題接受；一次通過：第一次就沒有任何要修的問題。');
  md.push('- 押韻完整：四句同韻，或前二後二（第 1、2 句同韻、第 3、4 句同韻；押韻類照 `lib/spirit/rhyme-rules.js`）。已知讀音：歌裡的字，台羅讀音在 `data.readings` 裡的比例。');
  md.push('- 最大重疊：每首和資料庫任一句最長的連續相同字數（check.js 在 5 字以上算照抄；填空法不套用這條）。');
  md.push('- 不同開頭：第一句前兩字有幾種／有歌詞的首數。重複三字詞：在兩首以上出現的三字片段有幾個（越少越多樣）。');
  md.push('');

  md.push('## 問題（依等級）', '');
  md.push('交出的那一版的問題數（沒通過的是最後一版）：', '');
  md.push(...table(['方法', ...LEVELS.map((l) => LEVEL_NAMES[l])], methodIds.map((id) => [code(id), ...LEVELS.map((l) => sums[id].levels[l])])));
  md.push('');
  const codes = Object.keys(ISSUE_CODES).filter((c) => methodIds.some((id) => sums[id].attempt_codes[c]));
  md.push('所有嘗試加總（每個問題算一次）：', '');
  if (!codes.length) md.push('（沒有任何問題）');
  else {
    md.push(...table(['方法', ...codes], methodIds.map((id) => [code(id), ...codes.map((c) => sums[id].attempt_codes[c] || 0)])));
    md.push('', ...codes.map((c) => `- \`${c}\`：${ISSUE_CODES[c].label}（${ISSUE_CODES[c].level}${c === 'mandarin_word' ? '；三個以上是 fatal' : ''}）`));
  }
  md.push('');

  md.push('## 傳統歌對照組', '');
  md.push(controlVerdict(controlStats).text, '');
  if (control.length) {
    md.push(...table(['觀眾批次', '傳統歌', '評審', '程式上限', '評審的理由'], control.map((c) => {
      const s = controlsById[c.id] || {};
      const r = controlRule[c.id];
      return [c.profile, `${c.id}〈${s.title || ''}〉${s.region || ''}`, `${c.row.score} 分`, r && r.rule_max != null ? `${r.rule_max} 分` : '—', c.row.reason || '—'];
    })));
    md.push('');
  }

  md.push('## 時間與費用（每首平均）', '');
  md.push(...table(['方法', '延遲', '輸入 token', '輸出 token', '快取讀取 token', '費用', '合計'],
    methodIds.map((id) => {
      const s = sums[id];
      return [code(id), ms(s.latency_ms), num(s.input_tokens, 0), num(s.output_tokens, 0), num(s.cache_read_input_tokens, 0), money(s.cost_mean), money(s.cost_total, 2)];
    }).concat([[
      '評審（每批）',
      ms(mean(judges.map((j) => j.latency_ms))),
      num(mean(judges.flatMap((j) => (j.calls || []).map((c) => (c.usage || {}).input_tokens || 0))), 0),
      num(mean(judges.flatMap((j) => (j.calls || []).map((c) => (c.usage || {}).output_tokens || 0))), 0),
      num(mean(judges.flatMap((j) => (j.calls || []).map((c) => (c.usage || {}).cache_read_input_tokens || 0))), 0),
      money(judges.length ? judgeCost / judges.length : null),
      money(judgeCost, 2),
    ]])));
  md.push('');

  md.push('## 每個方法最好與最差的歌', '');
  for (const id of methodIds) {
    md.push(`### ${code(id)}`, '');
    const { best, worst } = bestWorst(byMethod[id], genScores, metricsOf);
    if (!best.length) { md.push('（沒有寫出任何歌）', ''); continue; }
    const block = (r, rank) => songBlock(r, genScores.get(r.key), metricsOf.get(r.key), profiles, rank);
    best.forEach((r, i) => md.push(block(r, `最好 ${i + 1}`), ''));
    worst.forEach((r, i) => md.push(block(r, `最差 ${i + 1}`), ''));
    if (!worst.length) md.push('（首數不夠，沒有另外列最差的）', '');
  }

  const failed = gens.filter((g) => !g.passed);
  md.push('## 沒有通過的歌', '');
  if (!failed.length) md.push('（全部通過）');
  for (const g of failed) {
    const last = pickedAttempt(g) || {};
    const why = g.error ? `錯誤 ${g.error.kind}${g.error.status ? ` ${g.error.status}` : ''}` : (last.errors || []).slice(0, 3).join('；');
    md.push(`- ${code(g.method)} × ${profileName(profiles, g.profile)}：嘗試 ${(g.attempts || []).length} 次；${cell(why)}`);
  }
  const kept = gens.filter((g) => g.accepted);
  if (kept.length) {
    md.push('', '## 帶問題接受的歌', '');
    for (const g of kept) {
      const how = [
        Number.isInteger(g.attempt) ? `交出第 ${g.attempt} 次（共 ${(g.attempts || []).length} 次）` : null,
        g.repair_error ? `修正時出錯（${g.repair_error.kind}）` : null,
      ];
      md.push(`- ${code(g.method)} × ${profileName(profiles, g.profile)}：${cell([...how, ...(metricsOf.get(g.key).rule_reasons || [])].filter(Boolean).join('；'))}`);
    }
  }
  const failedJudges = judges.filter((j) => !j.scores);
  if (failedJudges.length) {
    md.push('', '## 沒有評完的批次', '');
    for (const j of failedJudges) md.push(`- ${profileName(profiles, j.profile)}：${cell(JSON.stringify(j.error))}`);
  }
  md.push('');
  return md.join('\n');
}

/** 讀 dir 底下的 run.json、results.jsonl，寫 report.md，回傳路徑 */
function writeReport(dir, opts) {
  const o = opts || {};
  const run = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
  const records = loadResults(path.join(dir, 'results.jsonl'));
  const data = o.data || require('../../lib/spirit/data.json');
  const profiles = o.profiles || require('./profiles.json');
  const file = path.join(dir, 'report.md');
  fs.writeFileSync(file, buildReport({ run, records, data, profiles }));
  return file;
}

module.exports = {
  loadResults, buildReport, writeReport, controlVerdict, collectScores, disagreements, distribution, bar, ceiling,
  CONTROL_MIN_MEAN, CONTROL_MIN_USABLE, GAP_LOW,
};

if (require.main === module) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('用法：node tools/judge/report.js tools/judge/out/<時間>');
    process.exit(2);
  }
  console.log(`寫好 ${writeReport(path.resolve(dir))}`);
}
