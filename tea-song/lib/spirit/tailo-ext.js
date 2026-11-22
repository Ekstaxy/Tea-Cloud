/*
 * 台羅擴充：js/tailo.js 再加上泉州腔母音 ir、er、ere，並只收實際用得到的韻母。
 * database/scripts/assemble.js（組資料庫）與 lib/spirit/check.js（檢查精靈寫的歌）共用，
 * 所以兩邊算出來的韻腳一定一致。
 *
 * 注意：本檔案的組合用附加符號與各式連字號一律用 \uXXXX 跳脫（理由同 js/tailo.js 開頭的說明）。
 */
'use strict';

const tailo = require('../../js/tailo.js');

// js/tailo.js 的 isValid 只看結構（ea、iie、tsiee 都會過），這裡另外用韻母清單把關。
// 教育部臺灣台語羅馬字拼音方案的韻母，加上兩本書裡實際出現的（khiaih 的 iaih）。
const STANDARD_FINALS = new Set([
  // 舒聲
  'a', 'e', 'i', 'o', 'oo', 'u',
  'ai', 'au', 'ia', 'io', 'iu', 'ua', 'ue', 'ui', 'iau', 'uai',
  'ann', 'enn', 'inn', 'onn', 'ainn', 'aunn', 'iann', 'iunn', 'iaunn', 'uann', 'uinn', 'uainn',
  'am', 'an', 'ang', 'im', 'in', 'ing', 'om', 'ong', 'iam', 'ian', 'iang', 'iong', 'un', 'uan',
  'm', 'ng',
  // 入聲
  'ah', 'eh', 'ih', 'oh', 'ooh', 'uh',
  'aih', 'auh', 'iah', 'ioh', 'iuh', 'uah', 'ueh', 'uih', 'iauh', 'uaih', 'iaih',
  'annh', 'ennh', 'innh', 'onnh', 'ainnh', 'aunnh', 'iannh', 'iunnh', 'iaunnh', 'uannh', 'uinnh', 'uainnh',
  'ap', 'at', 'ak', 'ip', 'it', 'ik', 'op', 'ok', 'iap', 'iat', 'iak', 'iok', 'ut', 'uat',
  'mh', 'ngh',
]);
// 泉州腔（坪林、三峽兩本書都是）的母音 ir、er、ere 是教育部台羅方案的寫法，js/tailo.js 不認得。
// 只收書裡用到的韻母與它們的入聲；kirm、aira、tsirinn 這類拼得出來但沒有這個音的不算。
const DIALECT_FINALS = new Set(['ir', 'irh', 'irn', 'er', 'erh', 'ere', 'ereh']);

// 這裡另外處理泉腔：借 i／e 檢查聲母與韻尾是否合法，再把調號放回 ir 的 i、er 的 e、ere 的第二個 e。
const MARK_TONE = { '\u0301': 2, '\u0300': 3, '\u0302': 5, '\u030C': 6, '\u0304': 7, '\u030D': 8, '\u030B': 9 };
const TONE_MARK = { 2: '\u0301', 3: '\u0300', 5: '\u0302', 6: '\u030C', 7: '\u0304', 8: '\u030D', 9: '\u030B' };
const DIALECT_RE = /(ere|ir|er)/;
const COMBINING_RE = /[\u0300-\u036F]/;
const COMBINING_ALL_RE = /[\u0300-\u036F]/g;
// 音節分隔：空白、半形連字號、各式連字號／破折號（U+2010 到 U+2015）
const SEPARATOR_RE = /[\s\-\u2010-\u2015]+/;

/** 泉腔音節 → { syllable（標準寫法）, rhyme, tone }；不是泉腔或不合法回傳 null。 */
function dialectSyllable(s) {
  let t = String(s).normalize('NFD').toLowerCase();
  let tone = null;
  const dm = t.match(/(\d)$/);
  if (dm) { tone = Number(dm[1]); t = t.slice(0, -1); }
  // 和 js/tailo.js 一樣：數字調 0、數字與調號並存、兩個以上調號都不合法
  if (tone === 0) return null;
  const marks = t.match(COMBINING_ALL_RE) || [];
  if (marks.length > 1 || (marks.length && dm)) return null;
  const mark = marks[0];
  if (mark) { tone = MARK_TONE[mark] || null; if (tone === null) return null; t = t.replace(COMBINING_ALL_RE, ''); }
  const m = t.match(DIALECT_RE);
  if (!m || /[^a-z]/.test(t)) return null;
  const proxy = t.replace(m[1], m[1] === 'ir' ? 'i' : 'e');
  const p = tailo.parse(tailo.normalize(proxy + (tone && tone !== 1 && tone !== 4 ? tone : '')));
  if (!p) return null;
  const final = t.slice(p.initial.length);
  if (!DIALECT_FINALS.has(final)) return null;
  // 聲調與韻尾要一致：第 4、8 聲一定是 -h 收尾，其他聲調一定不是（tsir4、tsirh1 不合法；標準台羅的 parse 也這樣擋）
  if (tone !== null && (tone === 4 || tone === 8) !== final.endsWith('h')) return null;
  const vowelAt = m.index + (m[1] === 'ere' ? 2 : 0);
  const out = tone && TONE_MARK[tone] ? t.slice(0, vowelAt + 1) + TONE_MARK[tone] + t.slice(vowelAt + 1) : t;
  // 沒有調號：入聲（-h）是第 4 聲，其他是第 1 聲（和 js/tailo.js 的 parse 一樣）
  const toneOut = tone || (final.endsWith('h') ? 4 : 1);
  return { syllable: out.normalize('NFC'), rhyme: final, tone: toneOut };
}

/** 單一音節 → { syllable（正規化）, rhyme, tone（1–9） }；標準台羅或泉腔都可以，不合法回傳 null。 */
function syllableInfo(s) {
  if (tailo.isValid(s)) {
    const p = tailo.parse(s);
    if (!p || !STANDARD_FINALS.has(p.final)) return null;
    return { syllable: tailo.normalize(s), rhyme: tailo.rhymeKey(s), tone: p.tone };
  }
  return dialectSyllable(s);
}

/** 一句台羅 → 音節字串陣列（空白、連字號、輕聲的 -- 都當分隔）。不檢查合法性。 */
function splitSyllables(text) {
  return typeof text === 'string' ? text.trim().split(SEPARATOR_RE).filter(Boolean) : [];
}

module.exports = { dialectSyllable, syllableInfo, splitSyllables, STANDARD_FINALS, DIALECT_FINALS };
