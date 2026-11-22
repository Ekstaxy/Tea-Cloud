#!/usr/bin/env node
/*
 * 用真的精靈流程生成幾首範例歌，寫成可以直接讀的 Markdown。
 *   node tools/samples.js personal [--n 5]
 *   node tools/samples.js central [--n 5]   中央模式：記憶體版詞庫放進 samples-out/personal-low2.json（沒有就用 personal.json）
 *                                           給過的詞，一首接一首寫（每一首都看得到前面的歌），寫成 central.md／central.json
 * 金鑰從環境變數 ANTHROPIC_API_KEY 讀（先執行 node tools/set-key.js，再用 node --env-file=.env.local 執行本程式）；本程式不印、不存金鑰。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { compose } = require('../lib/spirit/compose.js');
const { createModel, describeError, effortOf } = require('../lib/spirit/claude.js');
const { createMemoryStore } = require('../lib/spirit/store.js');
const centralLib = require('../lib/spirit/central.js');

const PROFILES = [
  { who: '坪林的茶農阿伯', answers: { self: '認真', mood: '疲累', identity: '茶農', environment: '山林', emotion: '感激', nostalgia: '和家人在一起', wish: '家人平安', share: '家人', rhythm: '忙碌', time: '清晨', daily: '喝茶', gift: '茶', age: '65 歲以上', gender: '男生', home: '坪林' } },
  { who: '台北的大學生', answers: { self: '好奇', mood: '期待', identity: '學生', environment: '城市', emotion: '焦慮', nostalgia: '初戀', wish: '遇到對的人', share: '好朋友', rhythm: '緊湊', time: '深夜', daily: '見到某個人', gift: '霧', age: '16–24 歲', gender: '女生', home: '台北' } },
  { who: '通勤的上班族（多半自己寫）', answers: { self: '很會吐槽', mood: '有點累但開心', identity: '上班族', environment: '捷運很擠的城市', emotion: '孤單', nostalgia: '學生時代', wish: '去旅行', share: '我家的貓', rhythm: '忙碌', time: '黃昏', daily: '下班下課', gift: '雲', age: '25–39 歲', gender: '都可以', home: '新北其他地方' } },
  { who: '照顧家人的媽媽', answers: { self: '溫柔', mood: '平靜', identity: '照顧家人的人', environment: '鄉下', emotion: '思念', nostalgia: '童年', wish: '家人平安', share: '另一半', rhythm: '規律', time: '下午', daily: '吃飯', gift: '心', age: '40–64 歲', gender: '女生', home: '其他縣市' } },
  { who: '愛說笑的退休阿嬤', answers: { self: '愛說笑', mood: '開心', identity: '退休的人', environment: '熱鬧', emotion: '快樂', nostalgia: '剛開始工作', wish: '做喜歡的事', share: '好朋友', rhythm: '悠閒', time: '中午', daily: '運動', gift: '山', age: '65 歲以上', gender: '女生', home: '坪林' } },
];

// Opus 5.5 定價（每百萬 token，美元）
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 };

function cost(u) {
  const cc = u.cache_creation || {};
  const w5 = cc.ephemeral_5m_input_tokens, w1h = cc.ephemeral_1h_input_tokens;
  const writes = w5 == null && w1h == null
    ? (u.cache_creation_input_tokens || 0) * PRICE.cacheWrite1h
    : (w5 || 0) * PRICE.cacheWrite5m + (w1h || 0) * PRICE.cacheWrite1h;
  return ((u.input_tokens || 0) * PRICE.input + (u.output_tokens || 0) * PRICE.output +
    (u.cache_read_input_tokens || 0) * PRICE.cacheRead + writes) / 1e6;
}

function songMd(r) {
  const lines = r.song.lines.map((l) => `> ${l.han}　\n> ${l.tailo}`).join('\n>\n');
  const ref = r.reference;
  const refLines = ref.stanzas[0].map((l) => `${l.han}（${l.tailo}）`).join('／');
  const words = r.words.map((w) => `${w.han}（${w.tailo}，${w.mandarin}）：${w.why}`).join('\n- ');
  return `**〈${r.song.title}〉**（韻腳 ${r.song.rhyme}）\n\n${lines}\n\n白話：${r.song.translation}\n\n精靈想對你說：${r.why}\n\n` +
    `參考老歌：〈${ref.title}〉，${ref.place}，唸唱者${ref.singer && ref.singer.gender ? `（${ref.singer.gender}，${ref.singer.age} 歲）` : ''}，《${ref.source.book}》第 ${ref.source.pages.join('–')} 頁。${refLines}\n精靈的筆記：${ref.note}\n\n` +
    `送到茶山的詞：\n- ${words}\n`;
}

async function personal(n, outDir) {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('沒有 ANTHROPIC_API_KEY。請先執行 node tools/set-key.js，再用 node --env-file=.env.local tools/samples.js');
    process.exit(2);
  }
  const base = createModel();
  const md = ['# 個人範例歌', '', `產生時間：${new Date().toISOString()}；模型 claude-opus-5-5，effort medium。`, ''];
  const raw = [];
  let total = 0;
  for (const p of PROFILES.slice(0, n)) {
    const usages = [];
    const model = async (args) => { const res = await base(args); usages.push(res.usage); return res; };
    const events = [];
    const t0 = Date.now();
    try {
      const result = await compose({ answers: p.answers, recent: [] }, { model, onEvent: (e) => events.push(e) });
      const ms = Date.now() - t0;
      const c = usages.reduce((s, u) => s + cost(u), 0);
      total += c;
      raw.push({ who: p.who, answers: p.answers, result, events, ms, usages });
      md.push(`## ${p.who}`, '', '答案：' + Object.entries(p.answers).map(([k, v]) => `${k}=${v}`).join('、'), '',
        songMd(result), `生成 ${(ms / 1000).toFixed(1)} 秒、嘗試 ${result.checks.attempts} 次、約 US$${c.toFixed(3)}` +
        (result.checks.warnings.length ? `；警告：${result.checks.warnings.join('；')}` : ''), '');
      console.log(`✓ ${p.who}：〈${result.song.title}〉 ${(ms / 1000).toFixed(1)}s 嘗試 ${result.checks.attempts} 次 US$${c.toFixed(3)}`);
    } catch (err) {
      const c = usages.reduce((s, u) => s + cost(u), 0);
      total += c;
      raw.push({ who: p.who, answers: p.answers, error: describeError(err), detail: err.detail || null, events, usages });
      md.push(`## ${p.who}`, '', `失敗：${JSON.stringify(describeError(err))}${err.detail ? '；' + JSON.stringify(err.detail) : ''}`, '');
      console.log(`✗ ${p.who}：${JSON.stringify(describeError(err))}`);
    }
  }
  md.push(`合計約 US$${total.toFixed(3)}`);
  fs.writeFileSync(path.join(outDir, 'personal.md'), md.join('\n') + '\n');
  fs.writeFileSync(path.join(outDir, 'personal.json'), JSON.stringify(raw, null, 1) + '\n');
  console.log(`寫好 ${path.join(outDir, 'personal.md')}；合計約 US$${total.toFixed(3)}`);
}

/** 中央模式的一首 → Markdown */
function centralMd(i, out, ms, c) {
  const s = out.central.song;
  const lines = s.lines.map((l) => `> ${l.han}　\n> ${l.tailo}`).join('\n>\n');
  const ref = out.reference.song;
  const refLines = out.reference.song.stanzas[out.reference.stanza].map((l) => l.core || l.han).join('／');
  return [
    `## 第 ${i + 1} 首〈${s.title}〉（韻腳 ${s.rhyme}）`, '',
    lines, '',
    `白話：${s.translation}`, '',
    `用到的詞：${out.central.wordsUsed.join('、')}（素材 ${out.material.length} 個：${out.material.map((w) => (w.count > 1 ? `${w.han}×${w.count}` : w.han)).join('、')}）`, '',
    `參考：〈${ref.title}〉（${ref.id}，第 ${out.reference.stanza + 1} 段）${refLines}`, '',
    `生成 ${(ms / 1000).toFixed(1)} 秒、嘗試 ${out.checks.attempts} 次、約 US$${c.toFixed(3)}` +
      (out.checks.warnings.length ? `；警告：${out.checks.warnings.join('；')}` : ''), '',
  ].join('\n');
}

async function central(n, outDir) {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('沒有 ANTHROPIC_API_KEY。請先執行 node tools/set-key.js，再用 node --env-file=.env.local tools/samples.js central');
    process.exit(2);
  }
  const src = ['personal-low2.json', 'personal.json'].map((f) => path.join(outDir, f)).find((f) => fs.existsSync(f));
  if (!src) {
    console.error('找不到 samples-out/personal-low2.json 或 personal.json：先跑 node --env-file=.env.local tools/samples.js personal');
    process.exit(2);
  }
  // 詞庫：個人範例給過的詞（每首 3 個），照順序上傳進記憶體版 store
  const store = createMemoryStore();
  const offered = JSON.parse(fs.readFileSync(src, 'utf8')).flatMap((e) => (e.result && Array.isArray(e.result.words) ? e.result.words : []));
  const t = Date.now();
  for (let i = 0; i < offered.length; i++) await centralLib.addWord(store, offered[i], t + i);
  if (!offered.length) {
    console.error(`${path.basename(src)} 裡沒有詞`);
    process.exit(2);
  }

  const base = createModel();
  const md = ['# 中央範例歌（投影端）', '',
    `產生時間：${new Date().toISOString()}；模型 claude-opus-5-5，effort ${effortOf()}。`,
    `詞庫：${path.basename(src)} 給過的 ${offered.length} 個詞（${offered.map((w) => w.han).join('、')}）。一首接一首寫，每一首都看得到前面的歌。`, ''];
  const raw = { source: path.basename(src), words: offered.map((w) => ({ han: w.han, tailo: w.tailo, mandarin: w.mandarin })), songs: [] };
  let total = 0;
  for (let i = 0; i < n; i++) {
    const usages = [];
    const model = async (args) => { const res = await base(args); usages.push(res.usage); return res; };
    const events = [];
    const t0 = Date.now();
    try {
      const out = await centralLib.generateCentral(store, { model, onEvent: (e) => events.push(e) });
      const ms = Date.now() - t0;
      const c = usages.reduce((s, u) => s + cost(u), 0);
      total += c;
      raw.songs.push({
        n: i + 1, central: out.central, checks: out.checks, material: out.material,
        reference: { id: out.reference.song.id, title: out.reference.song.title, stanza: out.reference.stanza }, events, ms, usages, cost: c,
      });
      md.push(centralMd(i, out, ms, c));
      console.log(`✓ 第 ${i + 1} 首〈${out.central.song.title}〉 用了 ${out.central.wordsUsed.join('、')} ${(ms / 1000).toFixed(1)}s 嘗試 ${out.checks.attempts} 次 US$${c.toFixed(3)}`);
    } catch (err) {
      const c = usages.reduce((s, u) => s + cost(u), 0);
      total += c;
      raw.songs.push({ n: i + 1, error: describeError(err), detail: err.detail || null, events, usages, cost: c });
      md.push(`## 第 ${i + 1} 首`, '', `失敗：${JSON.stringify(describeError(err))}${err.detail ? '；' + JSON.stringify(err.detail) : ''}`, '');
      console.log(`✗ 第 ${i + 1} 首：${JSON.stringify(describeError(err))}`);
    }
  }
  md.push(`合計約 US$${total.toFixed(3)}`);
  fs.writeFileSync(path.join(outDir, 'central.md'), md.join('\n') + '\n');
  fs.writeFileSync(path.join(outDir, 'central.json'), JSON.stringify(raw, null, 1) + '\n');
  console.log(`寫好 ${path.join(outDir, 'central.md')}；合計約 US$${total.toFixed(3)}`);
}

async function main() {
  const mode = process.argv[2] || 'personal';
  const ni = process.argv.indexOf('--n');
  const n = ni > 0 ? Number(process.argv[ni + 1]) : 5;
  const outDir = path.join(__dirname, 'samples-out');
  fs.mkdirSync(outDir, { recursive: true });
  if (mode === 'personal') return personal(n, outDir);
  if (mode === 'central') return central(n, outDir);
  console.error('模式只有 personal 與 central');
  process.exit(2);
}

main().catch((e) => { console.error(describeError(e)); process.exit(1); });
