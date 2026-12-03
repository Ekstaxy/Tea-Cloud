/*
 * 華語詞與華語字的清單、比對（純函式）。check.js（檢查）與 rhyme-index.js（押韻表不收華語字）共用；
 * check.js 也 require rhyme-index.js，所以清單放在這裡，兩邊都從這裡拿。
 */
'use strict';

// [華語詞, 台語的說法]；長的詞排前面，比對時先吃長詞（「我們」不會再算一次「們」）。
// 教育部辭典有收的詞不列：評分標準說那些不算華語詞（例如「非常」hui-siông）
const MANDARIN = [
  ['為什麼', '為啥物、哪會'],
  ['什麼', '啥物'],
  ['沒有', '無'],
  ['喜歡', '佮意、愛'],
  ['這樣', '按呢'],
  ['那樣', '按呢、彼款'],
  ['漂亮', '媠'],
  ['知道', '知影'],
  ['這個', '這个'],
  ['那個', '彼个'],
  ['哪裡', '佗位'],
  ['怎麼', '按怎、哪會'],
  ['不要', '莫、毋通、毋愛'],
  ['不是', '毋是'],
  ['覺得', '感覺、想講'],
  ['我們', '阮、咱'],
  ['你們', '恁'],
  ['現在', '這馬'],
  ['今天', '今仔日'],
  ['明天', '明仔載'],
  ['們', '阮、咱、恁、怹'],
  ['很', '真、足'],
  ['吃', '食'],
  ['喝', '啉'],
  ['他', '伊'],
  ['她', '伊'],
  ['和', '佮'],
  ['跟', '佮'],
  ['給', '予'],
  ['還', '猶、閣'],
  ['讓', '予'],
];
const FORBIDDEN = MANDARIN.map((m) => m[0]);
// 禁用詞的簡體字、異體字寫法：[寫法, 對應的禁用詞]。FORBIDDEN 仍是規格的清單，這些只是同一個詞的別種寫法
const VARIANTS = [
  ['为什么', '為什麼'], ['为甚么', '為什麼'], ['為甚麼', '為什麼'], ['爲什麼', '為什麼'], ['為什麽', '為什麼'],
  ['什么', '什麼'], ['甚麼', '什麼'], ['甚么', '什麼'], ['什麽', '什麼'],
  ['没有', '沒有'], ['喜欢', '喜歡'], ['这样', '這樣'], ['那样', '那樣'],
  ['这个', '這個'], ['那个', '那個'], ['哪里', '哪裡'], ['哪裏', '哪裡'],
  ['怎么', '怎麼'], ['怎麽', '怎麼'], ['觉得', '覺得'],
  ['我们', '我們'], ['你们', '你們'], ['现在', '現在'],
  ['们', '們'], ['给', '給'], ['还', '還'], ['让', '讓'],
];
// 含有禁用字、但本身是道地台語的詞（其他 kî-thann、和尚 huê-siūnn、還錢 hîng-tsînn…）：掃描時先跳過，不算華語詞
const TAIWANESE_OK = [
  '其他', '他鄉',
  '和尚', '溫和', '和平', '和好', '和氣', '柔和', '調和', '平和',
  '相讓', '讓位', '讓步',
  '跟綴',
  '喝咻', '喝聲', '喝拳', '喝價', '喝采',
  '還錢', '還數', '還債', '還願',
  '供給',
];
// 「們」不會單獨用，一定和前一個字成詞（他們、人們、咱們…）：評分標準兩字以上成詞才算華語詞，所以一律算華語詞
const BOUND = new Set(['們', '们']);
// 評分標準：兩字以上成詞才算華語詞（單字寫成華語字不扣分，只提醒）
const MANDARIN_WORDS = FORBIDDEN.filter((w) => Array.from(w).length >= 2);
const MANDARIN_CHARS = FORBIDDEN.filter((w) => Array.from(w).length === 1 && !BOUND.has(w));
// 比對用：[寫法, 台語的說法]，長的排前面（「我們」不會再算一次「們」）
const TW_OF = new Map(MANDARIN);
const PATTERNS = [...MANDARIN, ...VARIANTS.map(([v, w]) => [v, TW_OF.get(w)])]
  .map(([w, tw]) => ({ chars: Array.from(w), w, tw }))
  .sort((a, b) => b.chars.length - a.chars.length);
const OK_WORDS = TAIWANESE_OK.map((w) => Array.from(w)).sort((a, b) => b.length - a.length);
const HAN_RE = /^\p{Script=Han}$/u;

function startsWith(chars, i, word) {
  if (i + word.length > chars.length) return false;
  for (let k = 0; k < word.length; k++) if (chars[i + k] !== word[k]) return false;
  return true;
}

/**
 * 字串裡出現的華語詞（含單字）→ [[寫法, 台語的說法]]（先比長詞，不重疊；TAIWANESE_OK 的台語詞先跳過）。
 * 「們」連前一個字一起算（他們、人們）
 */
function mandarinWords(s) {
  const found = [];
  const chars = Array.from(String(s || ''));
  for (let i = 0; i < chars.length;) {
    const ok = OK_WORDS.find((w) => startsWith(chars, i, w));
    if (ok) { i += ok.length; continue; }
    const hit = PATTERNS.find((p) => startsWith(chars, i, p.chars));
    if (hit && hit.chars.length >= 2) { found.push([hit.w, hit.tw]); i += hit.chars.length; continue; }
    if (BOUND.has(chars[i + 1]) && HAN_RE.test(chars[i])) {
      found.push([chars[i] + chars[i + 1], TW_OF.get('們')]);
      i += 2;
      continue;
    }
    if (hit) found.push([hit.w, hit.tw]);
    i++;
  }
  return found;
}

/** mandarinWords 找到的寫法是不是華語詞（兩字以上，或單獨出現的「們」）；不是就是單字的華語字 */
function isMandarinWord(w) {
  return Array.from(w).length >= 2 || BOUND.has(w);
}

module.exports = { MANDARIN, FORBIDDEN, VARIANTS, TAIWANESE_OK, MANDARIN_WORDS, MANDARIN_CHARS, mandarinWords, isMandarinWord };
