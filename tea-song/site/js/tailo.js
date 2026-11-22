/*
 * XB.tailo — 台羅（教育部臺灣台語羅馬字拼音）工具模組
 *
 * 功能：
 *   - normalize：把各種寫法（數字調、o 加角符 U+031B、o 加右上點 U+0358、白話字 o\u00B7、
 *                上標 n、大小寫、空白、零寬字元、標錯位置的調號）統一成標準附加符號寫法
 *   - syllables / parse / isValid / toneNumber：音節切分、拆解聲母韻母聲調與驗證
 *   - rhymeKey / rhymes / isRhymeSafe：押韻判定（取最後一個音節的韻母，去聲調）
 *   - charsOf：把台語漢字與台羅音節一一配對
 *   - toNumeric：附加符號寫法 → 數字調寫法
 *   - lookup：透過 XB.dict（./dict.js）查華語輸入對應的台語漢字與台羅
 *
 * 嚴格性：
 *   - 第 4、8 聲只能出現在入聲（韻尾 p / t / k / h），其餘聲調只能出現在非入聲；
 *     矛盾的寫法（te4、teh1、teh5、te + U+030D …）一律視為不合法，不會被默默改成別的聲調。
 *   - 非聲調用的附加符號（波浪號、分音符…）視為不合法。
 *   - 同一音節出現兩個以上調號、兩個以上數字、數字夾在字母中間：不合法。
 *
 * 所有函式皆為純函式，遇到不合法輸入一律回傳 null / false / ''，不丟例外。
 * 純 ES2020、無 import/export、無外部函式庫；可在瀏覽器以 <script> 載入，也可在 Node 以 require 載入。
 *
 * 注意：本檔案刻意不含任何裸露的組合用附加符號（一律用 \uXXXX 跳脫），
 *       以免編輯器做 NFC 正規化時把正則裡的「o + U+031B」黏成預組字元而失效。
 */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* 常數                                                                 */
  /* ------------------------------------------------------------------ */

  // 聲調 → 附加符號（組合字元）。第 1、4 聲不標記。
  // 第 6 聲在臺灣多數腔口已併入第 2 聲，教育部方案保留倒折音符（鹿港腔）供輸入使用。
  const TONE_MARKS = {
    2: '\u0301', // 銳音符    á
    3: '\u0300', // 重音符    à
    5: '\u0302', // 揚抑符    â
    6: '\u030C', // 倒折音符  ǎ（罕用）
    7: '\u0304', // 長音符    ā
    8: '\u030D', // 垂直線    a + U+030D
    9: '\u030B', // 雙銳音符  a + U+030B（罕用）
  };

  // 附加符號 → 聲調
  const MARK_TO_TONE = {};
  Object.keys(TONE_MARKS).forEach(function (k) {
    MARK_TO_TONE[TONE_MARKS[k]] = Number(k);
  });

  // 所有組合用附加符號（Combining Diacritical Marks U+0300–U+036F）
  const COMBINING_RE = /[\u0300-\u036F]/g;

  // 零寬字元與 BOM：直接刪除（常見於網頁複製貼上）
  const ZERO_WIDTH_RE = /[​-‍⁠﻿]/g;

  // 漢字端要去掉的雜訊：空白、零寬字元、變體選擇子（U+FE00–U+FE0F）
  const HAN_NOISE_RE = /[\s​-‍⁠﻿︀-️]/g;

  // 上標 n：U+1D3A（大寫修飾字母 N）、U+207F（上標小寫 n）→ nn
  const NASAL_SUP_RE = /[\u1D3A\u207F]/g;

  // oo 的各種變體：o 後面接任意附加符號，再接可選的中點 U+00B7 或上點 U+02D9（白話字 o\u00B7 寫法）
  // 附加符號裡若含角符 U+031B 或右上點 U+0358，也算 oo 的變體
  const OO_VARIANT_RE = /o([\u0300-\u036F]*)([\u00B7\u02D9]?)/g;
  const OO_MARK_TEST_RE = /[\u031B\u0358]/;
  const OO_MARK_STRIP_RE = /[\u031B\u0358]/g;

  // 單一音節的驗證正則（套用在：NFD → 去附加符號 → 小寫 → 上標 n → nn → 去尾端數字 之後）
  const SYLLABLE_RE =
    /^(tsh|ts|ph|th|kh|ng|[pbmtnlkghsj])?(?:[aeiou]+(?:nn)?(?:m|n|ng|p|t|k|h)?|(?:m|ng)h?)$/;

  // 音節分隔：空白、半形連字號、各式連字號／破折號（U+2010–U+2015）
  const SEPARATOR_RE = /[\s\-‐-―]+/;

  // 尾端數字調：只接受「不含數字的本體 + 恰好一個 1–9」；te55、te10、tshai2te5 都不算
  const TONE_DIGIT_RE = /^(\D*)([1-9])$/;

  // 入聲韻尾
  const CHECKED_RE = /[ptkh]$/;

  /* ------------------------------------------------------------------ */
  /* 內部工具                                                             */
  /* ------------------------------------------------------------------ */

  /** 以 hasOwnProperty 安全取值（避免 __proto__ / constructor 之類的鍵） */
  function own(obj, key) {
    return obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key)
      ? obj[key]
      : undefined;
  }

  /**
   * 把「NFD、小寫、已做 oo / nn 置換」的單一音節拆成：
   *   digit  尾端數字調（1–9）或 null
   *   marks  本體裡出現的聲調符號（轉成聲調數字）陣列
   *   other  是否含非聲調用的附加符號（波浪號、分音符、未轉換的角符…）
   *   bare   去掉所有附加符號與尾端數字後的純字母本體
   */
  function dissect(part) {
    let body = part;
    let digit = null;
    const dm = TONE_DIGIT_RE.exec(part);
    if (dm) {
      body = dm[1];
      digit = Number(dm[2]);
    }
    const marks = [];
    let other = false;
    const bare = body.replace(COMBINING_RE, function (ch) {
      const t = own(MARK_TO_TONE, ch);
      if (t === undefined) other = true;
      else marks.push(t);
      return '';
    });
    return { digit: digit, marks: marks, bare: bare, other: other };
  }

  /** 以 SYLLABLE_RE 把純字母本體拆成聲母／韻母；不合法回傳 null。 */
  function splitBare(bare) {
    const m = SYLLABLE_RE.exec(bare);
    if (!m) return null;
    const initial = m[1] || '';
    const final = bare.slice(initial.length);
    if (!final) return null;
    return { initial: initial, final: final, checked: CHECKED_RE.test(final) };
  }

  /**
   * 找出「韻母」中應標調的字母位置（相對於韻母開頭）。
   * 教育部規則：a > oo（標第一個 o）> e、o > i、u；iu 標 u、ui 標 i；
   * 成音節鼻音 m 標在 m，ng 標在 n。找不到回傳 -1。
   * 只看韻母、不看聲母，所以 nng7 → nn + U+0304 + g、mng5 → mn + U+0302 + g（調號不會落在聲母上）。
   */
  function toneIndex(final) {
    let i;
    if ((i = final.indexOf('a')) >= 0) return i;
    if ((i = final.indexOf('oo')) >= 0) return i;
    if ((i = final.indexOf('e')) >= 0) return i;
    if ((i = final.indexOf('o')) >= 0) return i;
    if ((i = final.indexOf('iu')) >= 0) return i + 1;
    if ((i = final.indexOf('ui')) >= 0) return i + 1;
    if ((i = final.indexOf('i')) >= 0) return i;
    if ((i = final.indexOf('u')) >= 0) return i;
    // 無母音：成音節鼻音 m / ng（含 mh / ngh），標在第一個字母
    if (final[0] === 'm' || final[0] === 'n') return 0;
    return -1;
  }

  /** 把聲調符號放到標準位置；第 1、4 聲不標。放不了回傳 null。 */
  function placeTone(initial, final, tone) {
    const s = initial + final;
    const mark = TONE_MARKS[tone];
    if (!mark) return s;
    const idx = toneIndex(final);
    if (idx < 0) return null;
    const pos = initial.length + idx;
    return s.slice(0, pos + 1) + mark + s.slice(pos + 1);
  }

  /**
   * 把單一音節（NFD、小寫、已做 oo / nn 置換）化為標準寫法：
   *   - 數字調優先於既有調號（tê2 → té）
   *   - 調號一律重放到標準位置（taî → tâi、kúi → kuí、nng7 → nn + U+0304 + g）
   *   - 數字 1 / 4 與韻尾一致時去掉數字；不一致（te4、teh1）保留數字，讓 parse 判為不合法
   *   - 無法處理（兩個調號、非聲調附加符號、不合法音節）原樣回傳，保證冪等
   */
  function canonSyllable(part) {
    const d = dissect(part);
    if (d.other || d.marks.length > 1) return part;
    const sp = splitBare(d.bare);
    if (!sp) return part;
    const tone = d.digit !== null ? d.digit : d.marks.length ? d.marks[0] : null;
    if (tone === null) return d.bare;
    if (tone === 1 || tone === 4) {
      return (tone === 4) === sp.checked ? d.bare : d.bare + tone;
    }
    const placed = placeTone(sp.initial, sp.final, tone);
    return placed === null ? part : placed;
  }

  /**
   * 由韻母算押韻鍵：去掉 a 韻前的介音 i / u。
   *   ua → a、ia → a、uai → ai、iau → au、uann → ann、iann → ann、ian → an、uat → at …
   * 其餘韻母（ue、ui、iu、io、iong、ee…）原樣保留，所以 hue 與 tê 不押、suann 與 sann 押。
   * 這是民間七字仔常見的押韻寬嚴度：a 韻系合併介音，e / i / u / o 韻系各自分開。
   */
  function rhymeOfFinal(final) {
    return final.replace(/^[iu](?=a)/, '');
  }

  /** 漢字端去雜訊：空白、零寬字元、變體選擇子。非字串回傳 ''。 */
  function cleanHan(s) {
    return typeof s === 'string' ? s.replace(HAN_NOISE_RE, '') : '';
  }

  /* ------------------------------------------------------------------ */
  /* 公開 API                                                             */
  /* ------------------------------------------------------------------ */

  /**
   * 正規化台羅字串：
   *   去零寬字元、trim、NFD、小寫；上標 n → nn；o 加角符／右上點／中點 → oo；
   *   尾端數字調 → 附加符號（放到標準位置）；空白／連字號 → 單一 '-'；最後 NFC。
   * 冪等：normalize(normalize(x)) === normalize(x)。非字串回傳 ''。
   * 不合法的音節原樣保留（只做大小寫與分隔整理），交給 isValid / parse 判定。
   */
  function normalize(s) {
    if (typeof s !== 'string') return '';
    let t = s.replace(ZERO_WIDTH_RE, '').trim();
    if (!t) return '';
    t = t.normalize('NFD').toLowerCase();
    t = t.replace(NASAL_SUP_RE, 'nn');
    t = t.replace(OO_VARIANT_RE, function (m, marks, dot) {
      if (!dot && !OO_MARK_TEST_RE.test(marks)) return m;
      return 'o' + marks.replace(OO_MARK_STRIP_RE, '') + 'o';
    });
    const parts = t.split(SEPARATOR_RE).filter(Boolean).map(canonSyllable);
    return parts.join('-').normalize('NFC');
  }

  /** 切成音節陣列（已正規化）。非字串或空字串回傳 []。 */
  function syllables(tailo) {
    const n = normalize(tailo);
    return n ? n.split('-').filter(Boolean) : [];
  }

  /**
   * 拆解單一音節。
   * 回傳 { initial, final, rhyme, tone, nasal, checked, raw, syllable }；不合法回傳 null。
   *   initial  聲母（無則 ''）
   *   final    韻母（去聲調，聲母之後的全部，含介音、nn 與入聲韻尾），例：suann → 'uann'
   *   rhyme    押韻鍵（韻母去掉 a 韻前的介音），例：suann → 'ann'、gueh8 → 'ueh'
   *   tone     1–9（第 4、8 聲必為入聲，其餘必為非入聲，否則 null）
   *   nasal    是否為鼻化韻（含 nn）
   *   checked  是否為入聲（韻尾 p/t/k/h）
   *   raw      原始輸入
   *   syllable 正規化後的音節
   */
  function parse(syl) {
    if (typeof syl !== 'string') return null;
    const parts = syllables(syl);
    if (parts.length !== 1) return null;
    const s = parts[0];

    const d = dissect(s.normalize('NFD'));
    // 非聲調附加符號、兩個以上調號、數字與調號並存（normalize 後仍殘留者）皆不合法
    if (d.other || d.marks.length > 1) return null;
    if (d.digit !== null && d.marks.length) return null;
    const sp = splitBare(d.bare);
    if (!sp) return null;

    let tone;
    if (d.digit !== null) tone = d.digit;
    else if (d.marks.length) tone = d.marks[0];
    else tone = sp.checked ? 4 : 1;

    // 聲調與韻尾一致性：第 4、8 聲 ⟺ 入聲
    if ((tone === 4 || tone === 8) !== sp.checked) return null;

    return {
      initial: sp.initial,
      final: sp.final,
      rhyme: rhymeOfFinal(sp.final),
      tone: tone,
      nasal: sp.final.indexOf('nn') >= 0,
      checked: sp.checked,
      raw: syl,
      syllable: s,
    };
  }

  /** 每個音節都能解析才算合法。空字串或非字串為 false。 */
  function isValid(tailo) {
    if (typeof tailo !== 'string') return false;
    const parts = syllables(tailo);
    if (!parts.length) return false;
    for (const p of parts) {
      if (parse(p) === null) return false;
    }
    return true;
  }

  /** 單一音節的聲調 1–9；不合法回傳 null。 */
  function toneNumber(syl) {
    const p = parse(syl);
    return p ? p.tone : null;
  }

  /**
   * 押韻鍵：最後一個音節的韻母（去聲調、含 nn 與韻尾），a 韻前的介音不計。
   * 例：tê → 'e'、suann → 'ann'、gueh8 → 'ueh'、tshái-tê → 'e'、hong → 'ong'、ng5 → 'ng'。
   * 押韻鍵本身也是合法音節，所以 rhymeKey(rhymeKey(x)) === rhymeKey(x)。
   * 整串不合法回傳 null。
   */
  function rhymeKey(tailo) {
    if (!isValid(tailo)) return null;
    const parts = syllables(tailo);
    const p = parse(parts[parts.length - 1]);
    return p ? p.rhyme : null;
  }

  /** 兩個詞是否押韻：皆合法且押韻鍵相同。 */
  function rhymes(a, b) {
    const ka = rhymeKey(a);
    const kb = rhymeKey(b);
    return ka !== null && kb !== null && ka === kb;
  }

  /**
   * 把台語漢字與台羅音節一一配對 → [{ han, tailo }]。
   * 漢字端會先去掉空白、零寬字元與變體選擇子；台羅端每個音節都必須合法。
   * 字數與音節數不同（或皆為 0）、或任一音節不合法，回傳 null。
   */
  function charsOf(tw, tailo) {
    if (typeof tw !== 'string') return null;
    const hans = Array.from(cleanHan(tw));
    const syls = syllables(tailo);
    if (!hans.length || hans.length !== syls.length) return null;
    const out = [];
    for (let i = 0; i < hans.length; i++) {
      if (parse(syls[i]) === null) return null;
      out.push({ han: hans[i], tailo: syls[i] });
    }
    return out;
  }

  /**
   * 把附加符號寫法轉成數字調寫法（每個音節都附數字），例：tshái-tê → tshai2-te5。
   * 任一音節不合法回傳 null。
   */
  function toNumeric(tailo) {
    const parts = syllables(tailo);
    if (!parts.length) return null;
    const out = [];
    for (const s of parts) {
      const p = parse(s);
      if (!p) return null;
      out.push(p.initial + p.final + p.tone);
    }
    return out.join('-');
  }

  /* ------------------------------------------------------------------ */
  /* 字典查詢（依賴 XB.dict，可能尚未存在）                                 */
  /* ------------------------------------------------------------------ */

  /**
   * 延遲取得字典：瀏覽器先看 root.XB.dict（載入順序可能在本模組之後），
   * Node 則嘗試 require('./dict.js')；檔案不存在或載入失敗時回傳 null，不丟例外。
   */
  function getDict() {
    if (root.XB && root.XB.dict && typeof root.XB.dict === 'object') return root.XB.dict;
    if (typeof require === 'function') {
      try {
        const d = require('./dict.js');
        if (d && typeof d === 'object') return d;
      } catch (e) {
        /* 字典尚未建立或載入失敗，忽略 */
      }
    }
    return null;
  }

  /** 逐字查 dict.chars 組出 [{ han, tailo }]；任一字查不到或不合法回傳 null。 */
  function buildChars(tw, charMap) {
    const hans = Array.from(cleanHan(tw));
    if (!hans.length) return null;
    const out = [];
    for (const han of hans) {
      let t = own(charMap, han);
      if (Array.isArray(t)) t = t[0]; // 多音字若以陣列給出，取第一個讀音
      if (typeof t !== 'string') return null;
      const syls = syllables(t);
      if (syls.length !== 1 || parse(syls[0]) === null) return null;
      out.push({ han: han, tailo: syls[0] });
    }
    return out;
  }

  /**
   * 查詢觀眾輸入（通常是華語）→ { tw, tailo, chars }。
   * 先比對 dict.entries 的完整詞條；否則若每個字都在 dict.chars，逐字組合（tw = input）；否則 null。
   * 字典不存在時一律回傳 null。
   */
  function lookup(input) {
    if (typeof input !== 'string') return null;
    const key = cleanHan(input);
    if (!key) return null;
    const dict = getDict();
    if (!dict) return null;
    const entries = dict.entries && typeof dict.entries === 'object' ? dict.entries : {};
    const charMap = dict.chars && typeof dict.chars === 'object' ? dict.chars : {};

    const entry = own(entries, key);
    if (entry && typeof entry === 'object' && typeof entry.tw === 'string' && typeof entry.tailo === 'string') {
      const tw = cleanHan(entry.tw);
      let chars = tw ? charsOf(tw, entry.tailo) : null;
      if (!chars && tw) chars = buildChars(tw, charMap); // 詞條資料不一致時退回逐字查
      if (!chars) return null;
      return { tw: tw, tailo: chars.map(function (c) { return c.tailo; }).join('-'), chars: chars };
    }

    const chars = buildChars(key, charMap);
    if (!chars) return null;
    return { tw: key, tailo: chars.map(function (c) { return c.tailo; }).join('-'), chars: chars };
  }

  /**
   * 這個詞拿來填押韻位是否安全：word.tailo 合法，且與歌曲押韻鍵相同。
   * songRhymeKey 可以是韻母（'e'）或完整音節（'tê'），兩者皆會化為押韻鍵比較。
   */
  function isRhymeSafe(word, songRhymeKey) {
    if (!word || typeof word !== 'object' || typeof word.tailo !== 'string') return false;
    if (typeof songRhymeKey !== 'string') return false;
    const target = rhymeKey(songRhymeKey);
    const key = rhymeKey(word.tailo);
    return target !== null && key !== null && key === target;
  }

  /* ------------------------------------------------------------------ */
  /* 匯出                                                                 */
  /* ------------------------------------------------------------------ */

  const api = {
    TONE_MARKS: TONE_MARKS,
    SYLLABLE_RE: SYLLABLE_RE,
    normalize: normalize,
    syllables: syllables,
    parse: parse,
    isValid: isValid,
    toneNumber: toneNumber,
    rhymeKey: rhymeKey,
    rhymes: rhymes,
    charsOf: charsOf,
    toNumeric: toNumeric,
    lookup: lookup,
    isRhymeSafe: isRhymeSafe,
  };

  root.XB = root.XB || {};
  root.XB.tailo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
