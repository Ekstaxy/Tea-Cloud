/*
 * 不雅詞名單。用在：觀眾自己寫的答案（api/spirit.js）、精靈寫的歌詞、歌名與詞卡（check.js），
 * 以及送上投影幕的詞（中央詞庫的最後一道關）。
 * 觀眾送上茶山的詞是精靈從觀眾自由填寫的答案想出來的，有人可能故意誘導它寫出粗話；投影幕是公開的，所以上傳前再擋一次，
 * 投影端讀詞庫、寫中央歌挑素材時也再濾一次（之後才加進名單的詞，已經在詞庫裡的也會跟著消失）。
 *
 * 規則（看漢字與華語意思，空白不算；相容字、部首字先做 NFKC（「⼲」U+2F32 當「干」），簡體、異體字再換成名單上的寫法，「杀」和「殺」一樣擋）：
 *   - 含有 BLOCKED_CHARS 的任何一個字（這些字在台語、華語的一兩字詞裡幾乎都是粗話、性、暴力、死亡）
 *   - 含有 BLOCKED_WORDS 的任何一個詞（有正常用法的字只擋整個詞，例如「目屎」的屎、「雞卵」的卵、「操煩」的操）
 *   - 剛好是 BLOCKED_EXACT 的其中一個（「幹」單獨才擋，能幹、樹幹是正常的詞）
 *   - 含有環境變數 SPIRIT_BLOCKED_WORDS 裡的任何一個詞（逗號、頓號或空白分開）：活動現場要臨時加詞時設這個，再重新部署
 * 已經上去的詞要拿掉：tools/remove-word.js。
 */
'use strict';

const BLOCKED_CHARS = Array.from('姦屄屌肏膣婊妓娼淫賤殺死屍潲槍毒');
const BLOCKED_EXACT = ['幹', '屎'];
const BLOCKED_WORDS = [
  // 台語粗話、詛咒
  '幹恁', '幹你', '幹伊', '幹譙', '恁娘', '恁爸', '雞掰', '機掰', '卵鳥', '羼鳥', '懶覺', '卵葩', '羼脬',
  '哭爸', '哭母', '哭枵', '靠北', '靠夭', '靠杯', '夭壽', '衰潲', '烏痧', '去死',
  // 華語粗話、罵人
  '操你', '操他', '他媽', '媽的', '屁眼', '白癡', '白痴', '智障', '垃圾', '廢物', '畜生', '畜牲', '王八',
  '狗屎', '食屎', '放屎', '傻逼',
  // 貶低族群
  '番仔', '番婆', '支那', '阿山', '黑鬼', '山地人', '清國奴',
];
// 簡體、異體字 → 名單上的寫法（一字換一字，回報時照原文切出來）。只收名單上的字詞會用到的字。
// 「奸」不轉成「姦」：奸臣、奸巧是正常的正體字詞
const VARIANT_CHARS = new Map(Object.entries({
  杀: '殺', 贱: '賤', 尸: '屍', 枪: '槍', 鎗: '槍', 婬: '淫',
  干: '幹', 谯: '譙', 鸡: '雞', 鷄: '雞', 雞: '雞', 机: '機', 鸟: '鳥', 懒: '懶', 觉: '覺', 寿: '壽', 乌: '烏', 妈: '媽', 废: '廢', 国: '國',
}));

function words(list) {
  return String(list || '').split(/[\s,，、;；]+/).map((w) => w.trim()).filter(Boolean);
}

/** 一個字的 NFKC（相容漢字、康熙部首 → 一般漢字）；變成不只一個字時照原樣，回報時才能照原文切 */
function nfkc(c) {
  const n = c.normalize('NFKC');
  return Array.from(n).length === 1 ? n : c;
}

function normalize(chars) {
  return chars.map((c) => {
    const n = nfkc(c);
    return VARIANT_CHARS.get(n) || n;
  });
}

/**
 * word：字串（漢字）或 { han, mandarin }；env 預設 process.env（讀 SPIRIT_BLOCKED_WORDS）
 * → 碰到的那個字或詞（照原文，例如「杀」；給修正訊息、觀眾的提示用）；沒碰到回傳 null。簡體、異體字（VARIANT_CHARS）一樣擋
 */
function blockedTerm(word, env) {
  const w = typeof word === 'string' ? { han: word } : word || {};
  const texts = [w.han, w.mandarin].filter((t) => typeof t === 'string').map((t) => t.replace(/\s+/g, '')).filter(Boolean);
  const extra = words((env || process.env).SPIRIT_BLOCKED_WORDS).map((b) => normalize(Array.from(b)).join(''));
  for (const t of texts) {
    const orig = Array.from(t);
    const norm = normalize(orig);
    const s = norm.join('');
    if (BLOCKED_EXACT.includes(s)) return t;
    const at = norm.findIndex((c) => BLOCKED_CHARS.includes(c));
    if (at >= 0) return orig[at];
    const hit = BLOCKED_WORDS.find((b) => s.includes(b)) || extra.find((b) => s.includes(b));
    if (hit) {
      const start = Array.from(s.slice(0, s.indexOf(hit))).length;
      return orig.slice(start, start + Array.from(hit).length).join('');
    }
  }
  return null;
}

// 華語白話說明裡常見、單獨出現不算粗話的字（想得要死、毒辣的太陽）：blockedInProse 不看這幾個單字
const PROSE_OK_CHARS = ['死', '毒'];

/**
 * 華語白話（翻譯）用的檢查：和 blockedTerm 一樣，只是 PROSE_OK_CHARS 單獨出現不擋、BLOCKED_EXACT 不看
 * （詞還是擋：「去死」「狗屎」照樣擋）。會留給其他觀眾看的白話（接歌鏈）用這個
 */
function blockedInProse(text, env) {
  const t = typeof text === 'string' ? text.replace(/\s+/g, '') : '';
  if (!t) return null;
  const orig = Array.from(t);
  const norm = normalize(orig);
  const at = norm.findIndex((c) => BLOCKED_CHARS.includes(c) && !PROSE_OK_CHARS.includes(c));
  if (at >= 0) return orig[at];
  const s = norm.join('');
  const extra = words((env || process.env).SPIRIT_BLOCKED_WORDS).map((w) => normalize(Array.from(w)).join(''));
  const hit = BLOCKED_WORDS.find((w) => s.includes(w)) || extra.find((w) => s.includes(w));
  if (!hit) return null;
  const start = Array.from(s.slice(0, s.indexOf(hit))).length;
  return orig.slice(start, start + Array.from(hit).length).join('');
}

/** 同 blockedTerm → true 表示不能上投影幕 */
function isBlockedWord(word, env) {
  return blockedTerm(word, env) !== null;
}

module.exports = { BLOCKED_CHARS, BLOCKED_EXACT, BLOCKED_WORDS, blockedTerm, blockedInProse, isBlockedWord, normalizeChars: normalize, nfkc };
