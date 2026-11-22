#!/usr/bin/env node
/*
 * 實驗室的「常用韻腳字典」（lib/spirit/lab-rhyme-dict.json）與給人看的版本（docs/lab-rhyme-dict.md）。
 * 用法：node tools/build-lab-rhyme-dict.js
 *
 * 來源
 *   - 傳統歌：lib/spirit/data.json 兩本書（三峽、坪林相褒歌）每句的句尾字與句尾兩字詞（有去掉襯字的版本就用它）
 *   - 辭典：../database/chhoetaigi-rhymes.json（database/scripts/build-chhoetaigi-index.js 從 ChhoeTaigi 九本辭典建的，
 *     含教育部《臺灣台語常用詞辭典》，授權見 database/sources/chhoetaigi/SOURCES.md）。
 *     其中教育部辭典 CC BY-ND、台日／甘字典等 CC BY-NC-SA，所以這份字典只給本機實驗室用，不部署（.vercelignore）。
 * 「常用」怎麼算（辭典沒有詞頻）：
 *   1. 在傳統歌當過句尾的次數（最重要）
 *   2. 收錄的辭典本數（九本裡幾本有收：越多越常見，和 ChhoeTaigi 索引的排序一樣）
 *   3. 主讀音優先、白讀優先，文讀排後面
 * 分組：聽起來的韻母（lab-rules.js 的 soundFinal：完整韻母、含介音、鼻音聲母補 nn）＋聲調組（起懸調 1、5、8／仄聲 2、3、4、7）。
 * 執行時再依實驗室的設定（介音、口鼻、-h）把韻母併成韻腳鍵，所以這裡存的是最細的韻母。
 * 收：一個字或兩字詞、每個字都是 BMP 漢字、字數＝音節數；去掉粗話（blocklist.js）、華語詞、「不」、
 * rhyme-index.js 的 RHYME_SKIP（借音字、地名、擴充字）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const lab = require('../lib/spirit/lab-rules.js');
const ext = require('../lib/spirit/tailo-ext.js');
const { RHYME_SKIP } = require('../lib/spirit/rhyme-index.js');
const { isBlockedWord } = require('../lib/spirit/blocklist.js');
const { mandarinWords } = require('../lib/spirit/mandarin.js');

const DICT_FILE = path.join(ROOT, '..', 'database', 'chhoetaigi-rhymes.json');
const OUT_JSON = path.join(ROOT, 'lib', 'spirit', 'lab-rhyme-dict.json');
const OUT_MD = path.join(ROOT, 'docs', 'lab-rhyme-dict.md');
// 每個「韻母＋聲調組」最多收幾個字、幾個兩字詞
const KEEP_CHARS = 40;
const KEEP_WORDS = 24;
// 只出現在辭典、沒在傳統歌當過句尾的，至少要幾本辭典收錄才算常用
const MIN_DICTS_CHAR = 3;
const MIN_DICTS_WORD = 3;
const HAN_RE = /^\p{Script=Han}$/u;
const MARKS_RE = /[̀-ͯ]/g;
// 不適合在活動現場唱的字詞（病痛、犯罪、戰爭、排泄、喪葬）：blocklist.js 只擋粗話，這裡再擋一層（只影響字典，不是檢查）
const AVOID_CHARS = new Set(Array.from('屎尿癌劫賊騙刑罰戰嫖屁膿瘡棺墓喪葬獄淋囚'));
const AVOID_WORDS = ['大便', '小便', '犯罪', '殺人', '刣人', '死人'];

function usable(han) {
  const chars = Array.from(han);
  return chars.length > 0 && chars.every((c) => HAN_RE.test(c) && c.codePointAt(0) <= 0xffff)
    && !chars.some((c) => RHYME_SKIP.has(c)) && !chars.includes('不')
    && !isBlockedWord(han, {}) && !mandarinWords(han).length
    && !chars.some((c) => AVOID_CHARS.has(c)) && !AVOID_WORDS.some((w) => han.includes(w));
}

/** 傳統歌的句尾：`漢字|台羅` → 次數（一個字、兩字詞各算） */
function songEnds(data) {
  const count = new Map();
  const add = (k) => count.set(k, (count.get(k) || 0) + 1);
  for (const s of data.songs) {
    for (const st of s.stanzas || []) {
      for (const l of st) {
        const han = Array.from((l.core && l.tailo_core ? l.core : l.han) || '').filter((c) => HAN_RE.test(c));
        const syl = ext.splitSyllables(l.core && l.tailo_core ? l.tailo_core : l.tailo).map((x) => (lab.syllableParts(x) || {}).syllable || null);
        if (!han.length || han.length !== syl.length || syl.some((x) => !x)) continue;
        add(`${han.slice(-1).join('')}|${syl.slice(-1).join('-')}`);
        if (han.length >= 2) add(`${han.slice(-2).join('')}|${syl.slice(-2).join('-')}`);
      }
    }
  }
  return count;
}

function main() {
  const data = require('../lib/spirit/data.json');
  if (!fs.existsSync(DICT_FILE)) {
    console.error(`找不到 ${DICT_FILE}：先跑 node database/scripts/build-chhoetaigi-index.js`);
    process.exit(1);
  }
  const dict = JSON.parse(fs.readFileSync(DICT_FILE, 'utf8'));
  const songs = songEnds(data);
  const items = new Map();

  function take(han, syllables, info) {
    if (!usable(han) || Array.from(han).length !== syllables.length || syllables.length > 2) return;
    const parts = syllables.map(lab.syllableParts);
    if (parts.some((p) => !p)) return;
    const last = parts[parts.length - 1];
    const group = lab.toneGroup(last.tone);
    if (!group) return;
    const tl = parts.map((p) => p.syllable).join('-');
    const k = `${han}|${tl}`;
    let it = items.get(k);
    if (!it) items.set(k, (it = { han, tailo: tl, final: lab.soundFinal(last), tone: last.tone, group, song: songs.get(k) || 0, dicts: 0, alt: true, wen: false, bai: false }));
    if (info) {
      it.dicts = Math.max(it.dicts, info.dicts);
      if (!info.alt) it.alt = false;
      if (info.notes.includes('文')) it.wen = true;
      if (info.notes.includes('白')) it.bai = true;
    } else it.alt = false;
  }

  for (const byTone of Object.values(dict.rhymes)) {
    for (const list of Object.values(byTone)) {
      for (const e of list) {
        const syl = String(e.tailo).split(/-+/).filter(Boolean);
        take(e.han, syl, { dicts: (e.dicts || []).length, alt: Boolean(e.alt), notes: e.note || [] });
      }
    }
  }
  // 只在傳統歌出現、辭典沒收的句尾也收
  for (const k of songs.keys()) {
    const [han, tl] = k.split('|');
    take(han, tl.split('-'), null);
  }

  // 文讀（只標文、沒標白）扣 50，比多五本辭典還重；白讀加 20
  const rank = (it) => it.song * 1000 + it.dicts * 10 + (it.alt ? 0 : 3) + (it.bai ? 20 : 0) - (it.wen && !it.bai ? 50 : 0);
  // 辭典裡每個字的讀音（去掉聲調）→ 有哪些聲調。只在傳統歌出現的讀音，辭典有同一個音但聲調不同時當成轉寫的錯，不收（陣 tsun、喦 gām）
  const bare = (it) => `${it.han}|${it.tailo.normalize('NFD').replace(MARKS_RE, '')}`;
  const dictTones = new Map();
  for (const it of items.values()) {
    if (!it.dicts || Array.from(it.han).length !== 1) continue;
    if (!dictTones.has(bare(it))) dictTones.set(bare(it), new Set());
    dictTones.get(bare(it)).add(it.tone);
  }
  const toneConflict = (it) => { const t = dictTones.get(bare(it)); return Boolean(t && !t.has(it.tone)); };
  const cells = new Map();
  for (const it of items.values()) {
    const word = Array.from(it.han).length === 2;
    // 兩字詞一定要至少 MIN_DICTS_WORD 本辭典收錄：傳統歌的「句尾兩個字」常常不是一個詞（毋知人 → 知人、午時中 → 時中）
    if (word && it.dicts < MIN_DICTS_WORD) continue;
    if (!word && !it.song && it.dicts < MIN_DICTS_CHAR) continue;
    if (!word && !it.dicts && toneConflict(it)) continue;
    const ck = `${it.final}|${it.group}|${word ? 'w' : 'c'}`;
    if (!cells.has(ck)) cells.set(ck, []);
    cells.get(ck).push(it);
  }
  const entries = [];
  for (const [ck, list] of [...cells].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const word = ck.endsWith('|w');
    list.sort((a, b) => rank(b) - rank(a) || (a.han < b.han ? -1 : a.han > b.han ? 1 : 0));
    for (const it of list.slice(0, word ? KEEP_WORDS : KEEP_CHARS)) entries.push([it.han, it.tailo, it.final, it.tone, it.song, it.dicts]);
  }

  const out = {
    meta: {
      description: '實驗室的常用韻腳字典：聽起來的韻母（含介音、鼻音聲母補 nn）＋聲調 → 常用的句尾字與兩字詞',
      built_with: 'tools/build-lab-rhyme-dict.js',
      sources: ['lib/spirit/data.json（三峽、坪林相褒歌的句尾）', 'database/chhoetaigi-rhymes.json（ChhoeTaigi 九本辭典，含教育部辭典）'],
      license_note: '含 CC BY-ND、CC BY-NC-SA 的辭典資料：只給本機實驗室用，不部署',
      fields: ['han', 'tailo', 'final（聽起來的韻母）', 'tone', 'song（傳統歌句尾次數）', 'dicts（收錄的辭典本數）'],
      keep: { chars: KEEP_CHARS, words: KEEP_WORDS, minDictsChar: MIN_DICTS_CHAR, minDictsWord: MIN_DICTS_WORD },
    },
    entries,
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(out) + '\n');
  fs.writeFileSync(OUT_MD, markdown(entries));
  const finals = new Set(entries.map((e) => e[2]));
  console.log(`寫好 ${path.relative(ROOT, OUT_JSON)}：${entries.length} 筆、${finals.size} 個韻母；${path.relative(ROOT, OUT_MD)}`);
}

/** 給人看的字典：用預設設定（lab-rules.js 的 DEFAULT_RULES）併成韻腳鍵 */
function markdown(entries) {
  const dictTable = require('../lib/spirit/lab-dict.js');
  const rows = dictTable.table({ entries }, lab.DEFAULT_RULES, { chars: KEEP_CHARS, words: KEEP_WORDS });
  const cell = (list) => (list.length ? list.map((e) => `${e.han} ${e.tailo}${e.song ? `<sup>${e.song}</sup>` : ''}`).join('、') : '（沒有）');
  const out = [
    '# 實驗室：常用韻腳字典',
    '',
    '由 `node tools/build-lab-rhyme-dict.js` 自動產生，不要手改。依實驗室的預設押韻判定（介音要一樣、-h 和同韻母押、',
    '鼻音聲母補 nn、口音和鼻化併在同一行）分組；每一行同一個韻，分成「起懸調」（第 1、5 聲、入聲第 8 聲：第 2、4 句的句尾）',
    '和「仄聲」（第 2、3、7 聲、入聲第 4 聲：第 3 句的句尾）。上標數字是這個字在傳統歌當過句尾的次數；',
    '沒有上標的是辭典裡常見的（至少 3 本辭典收錄）。排序：傳統歌句尾次數 → 收錄的辭典本數 → 主讀音、白讀優先。',
    '',
    '來源：三峽、坪林相褒歌兩本書的句尾；ChhoeTaigi 九本辭典（含教育部《臺灣台語常用詞辭典》）。授權見 `database/sources/chhoetaigi/SOURCES.md`，只給本機實驗室用。',
    '',
  ];
  for (const r of rows) {
    out.push(`## ${r.label}`, '');
    out.push(`- **起懸調（第 2、4 句）字**：${cell(r.high.chars)}`);
    out.push(`- **起懸調 兩字詞**：${cell(r.high.words)}`);
    out.push(`- **仄聲（第 3 句）字**：${cell(r.low.chars)}`);
    out.push(`- **仄聲 兩字詞**：${cell(r.low.words)}`);
    out.push('');
  }
  return out.join('\n');
}

if (require.main === module) main();
module.exports = { usable, songEnds };
