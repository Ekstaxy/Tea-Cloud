/*
 * 假模型（--fake 與測試用）：不連網、不花錢，回傳和 API 一樣形狀的回應。
 * 依種子＋方法＋觀眾決定：大多一次就過、有些第一次寫壞（字數／華語詞／押韻）再修好、少數三次都壞。
 * 評審的逐項判斷是雜湊出來的，分數照評分表從逐項判斷算；沒有任何意義，只用來測流程。
 */
'use strict';

const { MODEL } = require('../../lib/spirit/claude.js');
const { rubricCap, HIGHLIGHTS } = require('./judge.js');
const { hash32, textLength } = require('./util.js');

// 都通過 check.js：四句都押、附 2+2+3 的切法（測試會驗）。句尾聲調也照講義的建議寫（第 2、4 句 1／5／8 聲，
// 第 3 句 2／3／4／7 聲），免得多出提醒；聲調只是提醒，不是通過的條件
const SONGS = [
  { title: '茶山的歌', rhyme: 'e', lines: [
    ['早起上山來挽茶', 'tsá khí tsiūnn suann lâi bán tê', '早起／上山／來挽茶'],
    ['雲霧圍山若白紗', 'hûn bū uî suann ná pe̍h se', '雲霧／圍山／若白紗'],
    ['心肝想欲講一下', 'sim kuann siūnn beh kóng tsi̍t ē', '心肝／想欲／講一下'],
    ['歌聲送到你的家', 'kua siann sàng kàu lí ê ke', '歌聲／送到／你的家'],
  ] },
  { title: '一杯清茶', rhyme: 'ang', lines: [
    ['透早出門風真涼', 'thàu tsá tshut mn̂g hong tsin liâng', '透早／出門／風真涼'],
    ['茶園頂懸日頭紅', 'tê hn̂g tíng kuân ji̍t thâu âng', '茶園／頂懸／日頭紅'],
    ['辛苦做工毋驚重', 'sin khóo tsò kang m̄ kiann tāng', '辛苦／做工／毋驚重'],
    ['一杯清茶敬親人', 'tsi̍t pue tshing tê kìng tshin lâng', '一杯／清茶／敬親人'],
  ] },
  { title: '等你轉來', rhyme: 'i', lines: [
    ['坪林山頂霧一絲', 'pîng lîm suann tíng bū tsi̍t si', '坪林／山頂／霧一絲'],
    ['想你想到月落時', 'siūnn lí siūnn kàu gue̍h lo̍h sî', '想你／想到／月落時'],
    ['茶葉青青心歡喜', 'tê hio̍h tshenn tshenn sim huann hí', '茶葉／青青／心歡喜'],
    ['等你轉來唱歌詩', 'tán lí tńg lâi tshiùnn kua si', '等你／轉來／唱歌詩'],
  ] },
  { title: '唱到暗頭', rhyme: 'au', lines: [
    ['溪水彎彎過山溝', 'khe tsuí uan uan kuè suann kau', '溪水／彎彎／過山溝'],
    ['阿兄挽茶上山頭', 'a hiann bán tê tsiūnn suann thâu', '阿兄／挽茶／上山頭'],
    ['挽到日頭欲落後', 'bán kàu ji̍t thâu beh lo̍h āu', '挽到／日頭／欲落後'],
    ['歡喜唱歌到暗頭', 'huann hí tshiùnn kua kàu àm thâu', '歡喜／唱歌／到暗頭'],
  ] },
];

const WORDS = [
  { han: '挽茶', tailo: 'bán-tê', mandarin: '採茶', why: '茶山上最常做的事。' },
  { han: '雲霧', tailo: 'hûn-bū', mandarin: '雲霧', why: '坪林的早晨都是霧。' },
  { han: '歌聲', tailo: 'kua-siann', mandarin: '歌聲', why: '開心的事可以唱出來。' },
  { han: '茶園', tailo: 'tê-hn̂g', mandarin: '茶園', why: '茶山的風景。' },
  { han: '月娘', tailo: 'gue̍h-niû', mandarin: '月亮', why: '想念的時候抬頭看。' },
  { han: '心肝', tailo: 'sim-kuann', mandarin: '心', why: '放在心裡的人。' },
  { han: '透早', tailo: 'thàu-tsá', mandarin: '一大早', why: '一天最清爽的時候。' },
  { han: '山頂', tailo: 'suann-tíng', mandarin: '山上', why: '坪林的家。' },
];

// 第一次寫壞的三種樣子（check.js 一定抓得到）。後兩種只有 quality 問題：一個華語詞（3 分）當下就接受；
// 只押三句接受不了、要修（i 韻那首換成 sin pinn 時口音韻和鼻化韻算押，還是四句都押）
const BREAKS = [
  (lines) => { const l = lines[1]; lines[1] = { han: l.han + '紗', tailo: l.tailo + ' se', split: l.split + '紗' }; }, // 8 個字
  (lines) => { // 一個華語詞「我們」換掉第 3 句的頭兩個字
    const l = lines[2];
    const rest = l.split.split('／').slice(1);
    lines[2] = { han: '我們' + rest.join(''), tailo: ['guá', 'bûn', ...l.tailo.split(' ').slice(2)].join(' '), split: ['我們', ...rest].join('／') };
  },
  (lines) => { lines[3] = { han: '歌聲送到你身邊', tailo: 'kua siann sàng kàu lí sin pinn', split: '歌聲／送到／你身邊' }; }, // 只押三句
];

function plan(seed, method, profile) {
  const h = hash32(`${seed}|${method}|${profile}`);
  const r = h % 12;
  const badAttempts = r === 0 ? 3 : r <= 3 ? 1 : r === 4 ? 2 : 0;
  return { h, badAttempts };
}

function songOutput(h, attempt, bad, candidateIds) {
  const base = SONGS[(h >>> 8) % SONGS.length];
  const lines = base.lines.map(([han, tailo, split]) => ({ han, tailo, split }));
  if (bad) BREAKS[((h >>> 4) + attempt) % BREAKS.length](lines);
  const w = (h >>> 12) % WORDS.length;
  const ids = candidateIds && candidateIds.length ? candidateIds : ['none'];
  return {
    reference_id: ids[(h >>> 16) % ids.length],
    reference_note: '學它先講茶山的景，再帶出心事。',
    song: { title: base.title, lines, translation: '（假模型）一首測流程用的歌。' },
    why: '（假模型）這首歌只是用來測試流程。',
    words: [0, 3, 5].map((k) => Object.assign({}, WORDS[(w + k) % WORDS.length])),
  };
}

/** 假評審的一首：逐項判斷依雜湊決定，分數照評分表從逐項判斷算（所以假評審自己前後一致） */
function fakeJudgment(h, label) {
  const odd = (h >>> 9) % 6 === 0;
  // 韻式：AAA（只押三句）、AABB（前二後二，最大一組 2 句）、其他是 AAAA
  const rhyme = [['AAA', 3], ['AABB', 2]][(h >>> 5) % 4] || ['AAAA', 4];
  const row = {
    label,
    skeleton_2_2_3: h % 9 === 0 ? { bad_lines: [1 + ((h >>> 3) % 4)], reason: '（假評審）這句切不成 2+2+3。' } : { bad_lines: [], reason: '' },
    rhyme_lines: rhyme[1],
    rhyme_pattern: rhyme[0],
    mandarin_words: (h >>> 7) % 5 === 0 ? [{ line: 3, word: '我們', taigi: '阮、咱' }] : [],
    mandarin_grammar: false,
    semantic_odd: { odd, reason: odd ? '（假評審）第 3 句接不上前兩句。' : '' },
    highlights: Object.fromEntries(HIGHLIGHTS.map((k, i) => [k, (h >>> (11 + i)) % 3 === 0])),
  };
  row.score = rubricCap(row);
  row.reason = `（假評審）${label} 照評分表給 ${row.score} 分。`;
  return row;
}

/** 沒有快取的部分（使用者訊息與之前的回應）有幾個字；系統指示假裝都從快取讀 */
function messageChars(messages) {
  return messages.reduce((n, m) => n + textLength(m.content), 0);
}

function response(out, usage) {
  return {
    id: 'msg_fake',
    type: 'message',
    role: 'assistant',
    model: MODEL,
    stop_reason: 'end_turn',
    stop_details: null,
    content: [
      { type: 'thinking', thinking: '', signature: 'fake-signature' },
      { type: 'text', text: JSON.stringify(out) },
    ],
    usage,
  };
}

/** { generate, judge }：和 model.js 的 createModels 同樣的介面 */
function createFakeModels(seed) {
  const s = seed == null ? 'fake' : String(seed);
  return {
    async generate({ system, messages, meta }) {
      const m = meta || {};
      const { h, badAttempts } = plan(s, m.method, m.profile);
      const bad = (m.attempt || 1) <= badAttempts;
      return response(songOutput(h, m.attempt || 1, bad, m.candidateIds), {
        input_tokens: Math.round(messageChars(messages) * 1.07),
        output_tokens: 1400 + (h % 900),
        cache_read_input_tokens: Math.round(system.length * 1.1),
        cache_creation_input_tokens: 0,
      });
    },
    async judge({ system, messages, meta }) {
      const labels = (meta && meta.labels) || [];
      const text = messages.map((x) => (typeof x.content === 'string' ? x.content : '')).join('\n');
      const songs = labels.map((label) => fakeJudgment(hash32(`${s}|${label}|${text}`), label));
      return response({ songs }, {
        input_tokens: Math.round((system.length + text.length) * 1.1),
        output_tokens: 900 + labels.length * 450,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      });
    },
  };
}

module.exports = { createFakeModels, SONGS, WORDS, BREAKS };
