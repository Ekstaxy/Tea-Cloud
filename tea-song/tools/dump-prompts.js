#!/usr/bin/env node
/*
 * 把真正送給精靈（模型）的文字原封不動寫成 docs/prompts/*.md，給人檢視用。
 *   node tools/dump-prompts.js
 * 不連網、不花錢：用假模型跑一次真正的流程（compose、composeCentral），把每一次呼叫收到的 system 與 messages 記下來。
 * 假模型第一次故意交一首有問題的歌，所以修正訊息也是程式真正產生的那一則。
 * 規則或指示改了以後重跑，md 就會跟著更新。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const DATA = require('../lib/spirit/data.json');
const filter = require('../lib/spirit/filter.js');
const claude = require('../lib/spirit/claude.js');
const { compose, composeCentral, CANDIDATES, MAX_REPAIRS } = require('../lib/spirit/compose.js');
const central = require('../lib/spirit/central.js');
const free = require('../lib/spirit/lab-free.js');
const profiles = require('./judge/profiles.json');

const OUT = path.join(__dirname, '..', 'docs', 'prompts');
// 測試會寫到暫存資料夾（test/dump-prompts.test.js），不動 docs/prompts
const target = { dir: OUT, quiet: false };

// 一首合格的歌（四句都押 e 韻、附 2+2+3 切法）
const GOOD = [
  { han: '早起上山來挽茶', tailo: 'tsá khí tsiūnn suann lâi bán tê', split: '早起／上山／來挽茶' },
  { han: '雲霧圍山若白紗', tailo: 'hûn bū uî suann ná pe̍h se', split: '雲霧／圍山／若白紗' },
  { han: '心肝想欲講一下', tailo: 'sim kuann siūnn beh kóng tsi̍t ē', split: '心肝／想欲／講一下' },
  { han: '歌聲送到你的家', tailo: 'kua siann sàng kàu lí ê ke', split: '歌聲／送到／你的家' },
];
// 故意寫壞的版本：第 3 句用了華語詞「我們」，第 4 句沒押韻（只押三句）。兩項問題再降一級是 2 分，押韻也不完整，所以會送回修正
const BAD = [
  GOOD[0], GOOD[1],
  { han: '我們想欲講一下', tailo: 'guá bûn siūnn beh kóng tsi̍t ē', split: '我們／想欲／講一下' },
  { han: '歌聲送到你身邊', tailo: 'kua siann sàng kàu lí sin pinn', split: '歌聲／送到／你身邊' },
];

// 中央模式的例子：素材的 6 個詞全部織進去（一首至少 10 個觀眾詞，詞不到 10 個就全部用，見 check.js 的 centralTarget）
const CENTRAL_GOOD = [
  { han: '月娘照山來挽茶', tailo: 'gue̍h niû tsiò suann lâi bán tê', split: '月娘／照山／來挽茶' },
  { han: '雲霧茶芳若白紗', tailo: 'hûn bū tê phang ná pe̍h se', split: '雲霧／茶芳／若白紗' },
  { han: '心肝數念講一下', tailo: 'sim kuann siàu liām kóng tsi̍t ē', split: '心肝／數念／講一下' },
  { han: '歌聲送到你的家', tailo: 'kua siann sàng kàu lí ê ke', split: '歌聲／送到／你的家' },
];
// 壞版本：第 3 句換成用了華語詞「我們」的句子（「心肝」「數念」不在歌裡了），第 4 句沒押韻
const CENTRAL_BAD = [CENTRAL_GOOD[0], CENTRAL_GOOD[1], BAD[2], BAD[3]];
const usedOf = (list) => Object.fromEntries(claude.USED_KEYS.map((k, i) => [k, list[i] || '']));

function lines(list) {
  return { l1: list[0], l2: list[1], l3: list[2], l4: list[3] };
}
function reply(out) {
  return { model: 'fake', stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: JSON.stringify(out) }] };
}
/** 假模型：依序交出 outputs，並記下每次呼叫收到的 { system, messages }；reports 是每次嘗試的檢查報告（onTrace） */
function recorder(outputs) {
  const calls = [];
  const reports = [];
  const model = async (args) => {
    calls.push({ system: args.system, messages: args.messages.map((m) => ({ role: m.role, content: m.content })) });
    return reply(outputs[Math.min(calls.length - 1, outputs.length - 1)]);
  };
  const onTrace = (t) => { if (t.type === 'attempt') reports.push(t.report); };
  return { calls, reports, model, onTrace };
}

/** 一段文字原封不動放進 md：用比內文最長的反引號串多一個的圍欄，裡面怎麼寫都不會被當成 markdown */
function fence(text) {
  const longest = Math.max(2, ...(String(text).match(/`+/g) || []).map((s) => s.length));
  const f = '`'.repeat(longest + 1);
  return `${f}text\n${text}\n${f}`;
}
function count(text) {
  return `${Array.from(String(text)).length.toLocaleString('en-US')} 個字`;
}
function write(name, parts) {
  fs.writeFileSync(path.join(target.dir, name), parts.join('\n') + '\n');
  if (!target.quiet) console.log('寫好 ' + path.relative(process.cwd(), path.join(target.dir, name)));
}
/** 修正時模型看到的是自己上一次的回答（原文）再接這則訊息 */
function assistantText(m) {
  return Array.isArray(m.content) ? m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : String(m.content);
}

const HEAD = '> 這份檔案由 `node tools/dump-prompts.js` 自動產生，內容是程式真正送給精靈的文字，一字不改。規則或指示改了以後重跑就會更新。';

async function personal() {
  const p = profiles[0];
  const answers = filter.cleanAnswers(p.answers);
  const cond = filter.conditionFrom(answers);
  const refId = filter.candidates(DATA.songs, cond, { recent: [], limit: CANDIDATES })[0].id;
  const base = {
    reference_id: refId,
    reference_note: '學它用眼前的景起興，再轉到心內的話。',
    why: '阿伯透早上山挽茶，心內感謝家人。',
    words: {
      w1: { han: '挽茶', tailo: 'bán-tê', mandarin: '採茶', why: '茶山上最常做的事。' },
      w2: { han: '雲霧', tailo: 'hûn-bū', mandarin: '雲霧', why: '坪林的早晨都是霧。' },
      w3: { han: '心肝', tailo: 'sim-kuann', mandarin: '心', why: '放在心裡的人。' },
    },
  };
  const song = (l) => ({ title: '茶山的歌', lines: lines(l), translation: '一早上山採茶，雲霧像白紗圍著山；心裡有話想說，歌聲送到你家。' });
  const rec = recorder([Object.assign({}, base, { song: song(BAD) }), Object.assign({}, base, { song: song(GOOD) })]);
  const result = await compose({ answers, recent: [] }, { model: rec.model, onTrace: rec.onTrace, log: () => {} });
  return { p, answers, calls: rec.calls, reports: rec.reports, result };
}

async function centralRun() {
  // 素材照 buildMaterial 的順序：新的在前；×次數只有最常被送的詞才有
  const material = [
    { han: '茶芳', tailo: 'tê-phang', mandarin: '茶香', count: 4 },
    { han: '月娘', tailo: 'gue̍h-niû', mandarin: '月亮', count: 1 },
    { han: '數念', tailo: 'siàu-liām', mandarin: '想念', count: 2 },
    { han: '歌聲', tailo: 'kua-siann', mandarin: '歌聲', count: 1 },
    { han: '心肝', tailo: 'sim-kuann', mandarin: '心', count: 2 },
    { han: '雲霧', tailo: 'hûn-bū', mandarin: '雲霧', count: 3 },
  ];
  // 一定要用的詞：最舊的 3 個待寫詞（central.js 的 REQUIRED_PER_SONG），最舊的在前
  const required = ['雲霧', '心肝', '歌聲'].slice(0, central.REQUIRED_PER_SONG);
  const reference = central.referenceFor(0);
  const history = [{ lines: ['透早茶園霧茫茫', '阿伯挽茶心頭涼', '一杯清茶敬天公', '保庇逐家好年冬'] }];
  const song = (l) => ({ title: '雲霧茶山', lines: lines(l), translation: '月光照著山去採茶；雲霧和茶香像白紗；心愛的人想念著想說一說；歌聲送到你家。' });
  // 壞版本的第 3 句換掉了，「心肝」不在歌裡，精靈也就沒填它
  const rec = recorder([
    { song: song(CENTRAL_BAD), used: usedOf(['月娘', '雲霧', '茶芳', '歌聲']) },
    { song: song(CENTRAL_GOOD), used: usedOf(['月娘', '雲霧', '茶芳', '心肝', '數念', '歌聲']) },
  ]);
  const result = await composeCentral({ material, reference, history, required }, { model: rec.model, onTrace: rec.onTrace, log: () => {} });
  return { material, required, reference, history, calls: rec.calls, reports: rec.reports, result };
}

/** 第一次嘗試為什麼被送回去（預估分數、押韻） */
function whyRepaired(report) {
  const s = report.score;
  const rhyme = s.rhymeComplete ? '押韻完整' : `押韻不完整（${s.rhymePattern === 'AAA' ? '只押三句' : s.rhymePattern}）`;
  const fatal = s.counts.fatal ? `，另外有 ${s.counts.fatal} 個要擋下的問題` : '';
  return `預估最多 ${s.max} 分（${s.reasons.join('；')}），${rhyme}${fatal}，所以接受不了、送回修正`;
}

function freeMessage() {
  const { options, errors } = free.cleanOptions({ source: 'words', words: '月娘 茶芳 數念 透早 歡喜', blend: 'most', reference: 'loose', rhyme: 'pair' });
  if (errors.length) throw new Error(errors.join('；'));
  return { options, text: free.freeUserMessage(free.buildPlan(options)), system: free.labSystemPrompt(undefined, options) };
}

function requestInfo(schema) {
  const r = claude.request('（系統指示）', [], { schema, env: {} });
  return [
    `- 模型：\`${r.model}\`，思考深度（effort）：\`${r.output_config.effort}\`（環境變數 \`SPIRIT_EFFORT\` 可以改成 medium、high）`,
    `- 回答長度上限：${r.max_tokens.toLocaleString('en-US')} tokens（思考也算在裡面）`,
    `- 速度：${r.speed === 'fast' ? '快速模式（speed: fast）' : '一般速度；快速模式（每個 token 約 2 倍價錢）預設關，環境變數 `SPIRIT_SPEED=fast` 才開'}`,
    '- 回答必須是固定格式的 JSON（見 `7-回答格式.md`），API 會強制每個欄位都要有（但內容可能是空字串，空的由程式另外檢查）。',
    '- 系統指示快取 1 小時；修正時整段對話接著送，前面的部分從快取讀。',
  ];
}

/** opts：{ dir（寫到哪個資料夾，預設 docs/prompts）, quiet（不印「寫好…」） } */
async function main(opts) {
  const o = opts || {};
  target.dir = o.dir || OUT;
  target.quiet = Boolean(o.quiet);
  fs.mkdirSync(target.dir, { recursive: true });
  const per = await personal();
  const cen = await centralRun();
  const fr = freeMessage();
  const [first, second] = per.calls;
  const [cFirst, cSecond] = cen.calls;

  write('1-個人-系統指示.md', [
    '# 個人模式（手機）：系統指示', '', HEAD, '',
    '觀眾在手機上回答問題後，每次寫歌都先送這一段。它每次都一樣（不因觀眾而變），所以可以快取。',
    '附錄一（華台對照表）和附錄二（押韻表）是從資料庫自動產生的。', '',
    ...requestInfo(claude.WIRE_SCHEMA), '',
    `長度：${count(first.system)}。`, '', fence(first.system),
  ]);

  write('2-個人-第一則訊息.md', [
    '# 個人模式（手機）：第一則使用者訊息', '', HEAD, '',
    `這則訊息每位觀眾都不同。下面用的是虛構觀眾「${per.p.who}」（\`tools/judge/profiles.json\` 的 ${per.p.id}）。`,
    `程式先依答案從資料庫挑出 ${CANDIDATES} 首候選傳統歌（篩歌），把每首的第一段放進來，精靈從中選一首當參考。規則都在系統指示裡，這則訊息不再重複。`, '',
    '這位觀眾的答案：', '',
    ...Object.entries(per.answers).map(([k, v]) => `- ${k}：${v}`), '',
    `長度：${count(first.messages[0].content)}。`, '', fence(first.messages[0].content),
  ]);

  write('3-個人-修正訊息.md', [
    '# 修正訊息（個人與中央共用）', '', HEAD, '',
    `精靈交出的歌接受不了時，程式把「精靈上一次的回答（原文）」接在對話後面，再送這則修正訊息，請它重寫整首。最多修正 ${MAX_REPAIRS} 次。接受得了的歌（就算只有 3 分）當下就交出去，不會收到修正訊息。`,
    '哪些問題會被送回來、哪些只提醒，見 `流程與阻擋.md`。', '',
    `下面這個例子：精靈第一次交的歌第 3 句用了華語詞「我們」、第 4 句沒押韻。${whyRepaired(per.reports[0])}。`, '',
    '## 精靈第一次交的歌（四句）', '',
    ...BAD.map((l, i) => `${i + 1}. ${l.han}　${l.tailo}　（${l.split}）`), '',
    '## 程式送回去的修正訊息', '',
    fence(second.messages[2].content), '',
    '## 修正時整段對話的順序', '',
    '1. 系統指示（`1-個人-系統指示.md`）',
    '2. 使用者：第一則訊息（`2-個人-第一則訊息.md`）',
    '3. 精靈：上一次的回答（原封不動）',
    '4. 使用者：上面這則修正訊息',
    '5. 再修正一次時，繼續往後接「精靈的回答＋修正訊息」',
    '', `這個例子修正後通過：交出第 ${per.result.checks.attempt} 次，預估最多 ${per.result.checks.score.max} 分。`,
    '', '精靈第一次回答的原文（JSON）：', '', fence(assistantText(second.messages[1])),
  ]);

  write('4-中央-系統指示.md', [
    '# 中央模式（投影幕）：系統指示', '', HEAD, '',
    '投影幕上的歌用觀眾上傳的詞來寫，每次寫歌都先送這一段。它每次都一樣，所以可以快取。', '',
    ...requestInfo(claude.CENTRAL_WIRE_SCHEMA), '',
    `長度：${count(cFirst.system)}。`, '', fence(cFirst.system),
  ]);

  write('5-中央-第一則訊息.md', [
    '# 中央模式（投影幕）：第一則使用者訊息', '', HEAD, '',
    '這則訊息每次都不同：放觀眾最近上傳的詞（素材）、這次一定要用的詞、這次輪到的參考歌，以及最近寫過的中央歌（避免重複）。',
    `一定要用的詞是最舊的 ${central.REQUIRED_PER_SONG} 個「還沒寫進歌裡」的詞（不到 ${central.REQUIRED_PER_SONG} 個就全部），在詞後面標【一定要用】；歌裡少了任何一個就會送回修正。`,
    '參考歌由程式依序輪流，不經過篩歌。下面的素材和最近的歌是虛構的例子。', '',
    '素材（觀眾上傳的詞，括號是被上傳幾次）：' + cen.material.map((w) => `${w.han}（${w.count}）`).join('、'), '',
    `一定要用的詞（最舊的在前）：${cen.required.join('、')}`, '',
    `這次的參考歌：〈${cen.reference.song.title}〉（${cen.reference.song.id}）`, '',
    `長度：${count(cFirst.messages[0].content)}。`, '', fence(cFirst.messages[0].content), '',
    '## 中央模式的修正訊息', '',
    '和個人模式用同一個格式（見 `3-個人-修正訊息.md`）。同樣的壞例子在中央模式送回去的是下面這則：第 3 句換掉以後「心肝」「數念」不在歌裡，所以多了「一定要用」與觀眾詞個數的問題。', '',
    `第一次嘗試：${whyRepaired(cen.reports[0])}。`, '',
    fence(cSecond.messages[2].content), '',
    `這個例子修正後通過：交出第 ${cen.result.checks.attempt} 次，用了 ${cen.result.wordsUsed.join('、')}，預估最多 ${cen.result.checks.score.max} 分。`,
  ]);

  write('6-實驗室-自由實驗訊息.md', [
    '# 精靈實驗室「自由實驗」：系統指示與第一則使用者訊息（只在本機）', '', HEAD, '',
    '自由實驗用實驗室自己的系統指示（`lib/spirit/lab-free.js` 的 labSystemPrompt，規則見 `LAB-RULES.md`）：分成硬規則與軟規則，附錄二是常用韻腳字典。第一則訊息開頭先寫「本次實驗的特別規則」。',
    '下面的例子是：只給一串詞、盡量融入、參考一首傳統歌、押韻照預設。', '',
    `選項：素材 ${fr.options.source}（${fr.options.words.join('、')}）、融入 ${fr.options.blend}、參考 ${fr.options.reference}、押韻 ${fr.options.rhyme}`, '',
    '## 系統指示（預設的實驗室規則）', '', `長度：${count(fr.system)}。`, '', fence(fr.system), '', '## 第一則使用者訊息', '', `長度：${count(fr.text)}。`, '', fence(fr.text),
  ]);

  const schemaDoc = (s) => fence(JSON.stringify(s, null, 2));
  write('7-回答格式.md', [
    '# 精靈的回答格式（JSON schema）', '', HEAD, '',
    '精靈一定要照這個格式回答，每個欄位都要有（API 強制；但內容可能是空字串，空的由程式另外檢查並退回）。四句用固定的 l1–l4、三個詞用 w1–w3，所以不會少交。',
    '每一句的 `split` 是 2+2+3 的切法，用「／」分開，例如 `早起／上山／來挽茶`。', '',
    '## 個人模式', '', schemaDoc(claude.SCHEMA), '',
    '## 中央模式', '', '`used` 填這首用到的觀眾詞（2–4 個，沒用到的欄位填空字串）。', '', schemaDoc(claude.CENTRAL_SCHEMA), '',
    '## 實驗室自由實驗', '', schemaDoc(free.FREE_SCHEMA),
  ]);
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { main };
