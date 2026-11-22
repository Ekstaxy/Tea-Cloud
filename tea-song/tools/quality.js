#!/usr/bin/env node
/*
 * 品質檢視：用同一套規則（RULES-SPEC.md）預估分數，比較精靈寫的歌和傳統歌。
 *   node --env-file=.env.local tools/quality.js [--n 20]
 *   node tools/quality.js --skip-generate      （不呼叫模型、不用金鑰：個人的歌沿用 quality.json）
 * 會生成 n 首個人的歌（tools/judge/profiles.json 的虛構觀眾），讀 tools/samples-out/central.json 的中央歌，
 * 並用資料庫裡的傳統歌當對照組（看規則會不會誤傷）；寫出 tools/samples-out/quality.md 與 quality.json。
 * 傳統歌不檢查照抄（它們就是資料庫本身）、也沒有 2+2+3 切法可查（只提醒），其餘規則相同。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const DATA = require('../lib/spirit/data.json');
const { checkSong } = require('../lib/spirit/check.js');
const { estimateScore } = require('../lib/spirit/score.js');

const OUT = path.join(__dirname, 'samples-out');
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 };

function cost(u) {
  const cc = u.cache_creation || {};
  return ((u.input_tokens || 0) * PRICE.input + (u.output_tokens || 0) * PRICE.output +
    (u.cache_read_input_tokens || 0) * PRICE.cacheRead + (cc.ephemeral_5m_input_tokens || 0) * PRICE.cacheWrite5m +
    (cc.ephemeral_1h_input_tokens || 0) * PRICE.cacheWrite1h) / 1e6;
}

function traditional() {
  const noCopy = Object.assign({}, DATA, { lines: [] });
  const rows = [];
  for (const s of DATA.songs) {
    s.stanzas.forEach((st, k) => {
      if (st.length !== 4) return;
      const lines = st.map((l) => ({ han: l.core || l.han, tailo: l.tailo_core || l.tailo }));
      const report = checkSong({ song: { title: s.title, lines } }, { data: noCopy, lyricsOnly: true });
      rows.push({ id: s.id, stanza: k + 1, title: s.title, lines, report, score: estimateScore(report) });
    });
  }
  return rows;
}

async function personal(n) {
  const { compose } = require('../lib/spirit/compose.js');
  const { createModel, describeError } = require('../lib/spirit/claude.js');
  const profiles = require('./judge/profiles.json').slice(0, n);
  const base = createModel();
  const rows = new Array(profiles.length);
  let next = 0;
  async function worker() {
    while (next < profiles.length) {
      const i = next++;
      const p = profiles[i];
      const usages = [];
      const model = async (args) => { const res = await base(args); usages.push(res.usage); return res; };
      const t0 = Date.now();
      try {
        const result = await compose({ answers: p.answers, recent: [] }, { model });
        rows[i] = { who: p.who, answers: p.answers, result, ms: Date.now() - t0, cost: usages.reduce((a, u) => a + cost(u), 0) };
        console.log(`✓ ${p.who}：〈${result.song.title}〉 最多 ${result.checks.score.max} 分 ${attemptsText(result.checks)} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      } catch (err) {
        rows[i] = { who: p.who, answers: p.answers, error: describeError(err), detail: err.detail || null, ms: Date.now() - t0, cost: usages.reduce((a, u) => a + cost(u), 0) };
        console.log(`✗ ${p.who}：${JSON.stringify(describeError(err))}`);
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  return rows;
}

function centralRows() {
  const file = path.join(OUT, 'central.json');
  if (!fs.existsSync(file)) return [];
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.songs || raw.results || [];
  // samples.js 的中央結果：歌在 central，檢查結果另外放在 checks
  return list.filter((x) => x.central && x.central.song)
    .map((x) => ({ result: Object.assign({}, x.central, { checks: x.central.checks || x.checks }), reference: x.reference }));
}

function summarize(name, scores) {
  const n = scores.length;
  const dist = [1, 2, 3, 4].map((s) => scores.filter((x) => x === s).length);
  const mean = n ? scores.reduce((a, b) => a + b, 0) / n : 0;
  const ok = dist[3];
  return { name, n, mean, ok, dist };
}

function bar(k, n) {
  const w = n ? Math.round((k / n) * 20) : 0;
  return '█'.repeat(w) + ' '.repeat(20 - w);
}

/**
 * result.checks →「嘗試 3 次（交出第 2 次，帶著問題接受）」。
 * 接受得了（沒有 fatal、預估至少 3 分、押韻完整）就當下交出，所以交出的是接受的那一次。
 * 舊的 quality.json 沒有 attempt，就不寫第幾次。
 */
function attemptsText(checks) {
  const notes = [];
  if (checks.attempt != null && checks.attempt !== checks.attempts) notes.push(`交出第 ${checks.attempt} 次`);
  if (checks.accepted) notes.push('帶著問題接受');
  return `嘗試 ${checks.attempts} 次${notes.length ? `（${notes.join('，')}）` : ''}`;
}

/** 程式預估的理由與提醒（note：句尾聲調、單字華語字、讀音表沒有的讀音…，只提醒、不扣分） */
function issuesText(score, issues) {
  const parts = [];
  if (score && score.reasons && score.reasons.length) parts.push(score.reasons.join('；'));
  const notes = (issues || []).filter((i) => i.level === 'note').map((i) => i.message);
  if (notes.length) parts.push('提醒：' + notes.join('；'));
  return parts.join('｜');
}

function songMd(title, lines, extra) {
  const body = lines.map((l) => `> ${l.han}　${l.split ? `（${l.split}）` : ''}\n> ${l.tailo}`).join('\n>\n');
  return `**〈${title}〉**${extra ? ' ' + extra : ''}\n\n${body}\n`;
}

function blockedOf(score) {
  return (score && Array.isArray(score.blocked)) ? score.blocked : [];
}

/**
 * quality.md 的內容（不呼叫模型、不寫檔）→ { md, sums }
 * opts：{ pers（個人的歌：personal() 或 quality.json 的 personal）, cent（centralRows()）, trad（traditional()）,
 *         effort（生成時的 effort）, now（Date）, reused（true：精靈的歌沿用 quality.json，分數是當時的檢查結果） }
 */
function buildMarkdown(opts) {
  const { pers, cent, trad } = opts;
  const now = opts.now || new Date();
  const scoreOf = (r) => (r.result && r.result.checks && r.result.checks.score) || null;
  const persOk = pers.filter((r) => r.result);
  const persScores = persOk.map((r) => scoreOf(r).max);
  const centScores = cent.map((r) => (scoreOf(r) ? scoreOf(r).max : null)).filter((x) => x != null);
  const tradScores = trad.map((r) => r.score.max);
  const sums = [
    summarize(`精靈・個人（${pers.length} 首，失敗 ${pers.filter((r) => r.error).length}）`, persScores),
    summarize(`精靈・中央（${cent.length} 首）`, centScores),
    summarize(`傳統歌對照組（${trad.length} 葩）`, tradScores),
  ];
  const blocked = [
    persOk.filter((r) => blockedOf(scoreOf(r)).length).length,
    cent.filter((r) => blockedOf(scoreOf(r)).length).length,
    trad.filter((r) => blockedOf(r.score).length).length,
  ];

  const md = ['# 相褒歌品質檢視（依 RULES-SPEC.md 的規則預估）', '',
    `產生時間：${now.toISOString()}；模型 claude-opus-5-5，effort ${opts.effort || 'low'}。`,
    '預估分數只算程式判斷得了的部分（字數、2+2+3、押韻、華語詞），最高 4 分；押韻完整是四句同韻或前二後二（AABB），只押三句最多 3 分。' +
    '台羅、照抄這類格式錯不算分，只算在「有格式錯」（一樣擋接受）。「語意怪」與「5 分」要由人判斷；句尾聲調只提醒，不扣分。'];
  if (opts.reused) md.push('精靈的歌沿用 quality.json 裡之前生成的結果，分數是當時的檢查結果；傳統歌對照組照現在的規則重算。');
  md.push('', '| | 數量 | 程式預估平均 | 堪用（4 分）| 3 分 | 2 分 | 1 分 | 有格式錯（不算分） |', '|---|---|---|---|---|---|---|---|');
  sums.forEach((s, i) => md.push(`| ${s.name} | ${s.n} | ${s.mean.toFixed(2)} | ${s.ok}（${s.n ? Math.round((s.ok / s.n) * 100) : 0}%）| ${s.dist[2]} | ${s.dist[1]} | ${s.dist[0]} | ${blocked[i]} |`));
  md.push('', '```');
  for (const s of sums) {
    md.push(s.name);
    for (let k = 4; k >= 1; k--) md.push(`  ${k} 分  ${bar(s.dist[k - 1], s.n)} ${s.dist[k - 1]}`);
  }
  md.push('```', '');

  const tradLow = trad.filter((r) => r.score.max < 4);
  md.push('## 傳統歌被規則扣分的（看規則會不會誤傷）', '', `共 ${tradLow.length} 葩。`, '');
  const reasonCount = {};
  for (const r of tradLow) for (const x of r.score.reasons) { const k = x.replace(/（第 [\d、]+ 句）/g, '').replace(/：.*$/, ''); reasonCount[k] = (reasonCount[k] || 0) + 1; }
  md.push(...Object.entries(reasonCount).sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${k}：${v} 葩`), '');
  for (const r of tradLow.slice(0, 15)) md.push(`- ${r.id} 第 ${r.stanza} 葩〈${r.title}〉：${r.lines.map((l) => l.han).join('／')} → 最多 ${r.score.max} 分：${r.score.reasons.join('；')}`);
  md.push('');
  const tradBlocked = trad.filter((r) => blockedOf(r.score).length);
  if (tradBlocked.length) {
    const byLabel = {};
    for (const r of tradBlocked) for (const b of blockedOf(r.score)) byLabel[b] = (byLabel[b] || 0) + 1;
    md.push(`有格式錯（不算分）的 ${tradBlocked.length} 葩：${Object.entries(byLabel).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v} 葩`).join('、')}。`, '');
  }

  md.push('## 精靈・個人的歌', '');
  for (const r of pers) {
    md.push(`### ${r.who}`, '', '答案：' + Object.entries(r.answers).map(([k, v]) => `${k}=${v}`).join('、'), '');
    if (r.error) { md.push(`失敗：${JSON.stringify(r.error)}${r.detail ? '；' + JSON.stringify(r.detail) : ''}`, ''); continue; }
    const res = r.result;
    md.push(songMd(res.song.title, res.song.lines, `程式預估最多 ${res.checks.score.max} 分（押韻類 ${res.song.rhyme || '—'}）`),
      `白話：${res.song.translation}`, '', `參考：〈${res.reference.title}〉（${res.reference.place}）；精靈的筆記：${res.reference.note}`, '',
      `${attemptsText(res.checks)}、${(r.ms / 1000).toFixed(1)} 秒、約 US$${r.cost.toFixed(3)}`,
      issuesText(res.checks.score, res.checks.issues) ? '問題：' + issuesText(res.checks.score, res.checks.issues) : '', '');
  }

  md.push('## 精靈・中央的歌', '');
  for (const r of cent) {
    const res = r.result;
    const sc = res.checks && res.checks.score;
    md.push(songMd(res.song.title, res.song.lines, sc ? `程式預估最多 ${sc.max} 分` : ''),
      `用到的觀眾詞：${(res.wordsUsed || []).join('、')}`, sc ? issuesText(sc, res.checks.issues) : '', '');
  }
  return { md: md.join('\n') + '\n', sums };
}

async function main() {
  const ni = process.argv.indexOf('--n');
  const n = ni > 0 ? Number(process.argv[ni + 1]) : 20;
  const skip = process.argv.includes('--skip-generate');
  fs.mkdirSync(OUT, { recursive: true });

  const trad = traditional();
  let pers = [];
  if (!skip) {
    if (!process.env.ANTHROPIC_API_KEY) { console.error('沒有 ANTHROPIC_API_KEY：請用 node --env-file=.env.local 執行'); process.exit(2); }
    pers = await personal(n);
  } else if (fs.existsSync(path.join(OUT, 'quality.json'))) {
    pers = JSON.parse(fs.readFileSync(path.join(OUT, 'quality.json'), 'utf8')).personal || [];
  }
  const { md, sums } = buildMarkdown({ pers, cent: centralRows(), trad, effort: process.env.SPIRIT_EFFORT || 'low', reused: skip });
  fs.writeFileSync(path.join(OUT, 'quality.md'), md);
  fs.writeFileSync(path.join(OUT, 'quality.json'), JSON.stringify({ personal: pers, traditional: trad.map((r) => ({ id: r.id, stanza: r.stanza, score: r.score })) }, null, 1) + '\n');
  console.log(sums.map((s) => `${s.name}：平均 ${s.mean.toFixed(2)}，堪用 ${s.ok}/${s.n}`).join('\n'));
  console.log('寫好 ' + path.join(OUT, 'quality.md'));
}

module.exports = { attemptsText, buildMarkdown, traditional, centralRows, OUT };

// 測試只拿 attemptsText、buildMarkdown，不跑整支（不生成、不寫檔）
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
