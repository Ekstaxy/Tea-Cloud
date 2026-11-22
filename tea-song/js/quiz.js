/*
 * XB.quiz — 「聽！來自坪林的聲音」測驗的計分與挖空邏輯（quiz.html 用，茶樹不讀）
 *
 * 內容：
 *   - QUESTIONS：4 題選擇題（題目與選項文字照使用者原稿），選項附 short（標籤）與 echo（說明句用的子句）
 *   - FILLS：3 題簡答題；回答裡找不到字典詞時，送 fallback 這個詞
 *   - score / pick：依選項替每首歌計分（fit 2 分、near 1 分；觀眾寫的詞出現在歌詞裡加 0.5 分，只用來打破平手，預設詞不算）
 *   - extractWords / collectWords：從簡答裡挑出字典詞，轉成台語漢字＋台羅（每題各挑各的）
 *   - tokens / fits / fittingWords / suggestBlanks：把歌詞切成可挖空的格子，找出放得進去的詞
 *   - tokenName / tokenLabel / blankNote：格子的稱呼、讀屏名稱與改編筆記
 *   - explain / shareText：結果頁的範本文字
 *
 * 沒有 AI、不連網、不碰 DOM、不丟例外（壞輸入回傳空陣列、null 或空字串）。
 * 純 ES2020、無 import/export；瀏覽器以 <script> 載入（需先載入 js/tailo.js、js/engine.js），
 * Node 以 require 載入。字典與歌曲由呼叫端傳入。
 */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* 相依模組                                                             */
  /* ------------------------------------------------------------------ */

  function tryRequire(p) {
    if (typeof require !== 'function') return null;
    try {
      return require(p);
    } catch (e) {
      return null;
    }
  }

  const tailoDep = (root.XB && root.XB.tailo) || tryRequire('./tailo.js');
  const engineDep = (root.XB && root.XB.engine) || tryRequire('./engine.js');

  // 瀏覽器端若 quiz.js 先於 tailo.js／engine.js 載入，呼叫時再取一次
  function T() {
    return tailoDep || (root.XB && root.XB.tailo) || null;
  }
  function E() {
    return engineDep || (root.XB && root.XB.engine) || null;
  }

  /* ------------------------------------------------------------------ */
  /* 題目                                                                 */
  /* ------------------------------------------------------------------ */

  function opt(id, text, short, echo) {
    return { id: id, text: text, short: short, echo: echo };
  }

  const QUESTIONS = [
    {
      id: 'mood',
      prompt: '如果要用一種心情形容現在的自己，你會選擇？',
      options: [
        opt('hope', '充滿期待，感覺有很多美好的事情正要發生', '充滿期待', '對未來充滿期待'),
        opt('calm', '平靜自在，享受現在的生活', '平靜自在', '享受平靜自在的日子'),
        opt('lost', '有點迷惘，還在尋找自己的方向', '有點迷惘', '還在找自己的方向'),
        opt('wistful', '有些感傷，心裡放著一些忘不了的事', '有些感傷', '把忘不了的事放在心裡')
      ]
    },
    {
      id: 'together',
      prompt: '你最希望和重要的人一起做什麼？',
      options: [
        opt('adventure', '一起去冒險，發現新的事物', '一起冒險', '想和重要的人一起去冒險'),
        opt('talk', '一起聊天，分享心裡的秘密', '聊天分享', '喜歡和人分享心事'),
        opt('quiet', '安靜地待在一起就很幸福', '安靜相伴', '覺得安靜待在一起就很幸福'),
        opt('dream', '互相鼓勵，一起完成夢想', '互相鼓勵', '想和人互相鼓勵著追夢')
      ]
    },
    {
      id: 'express',
      prompt: '如果你想向家人或好朋友表達心意，你會怎麼做？',
      options: [
        opt('say', '直接說出心裡的話，例如「謝謝你！」、「有你真好！」', '直接說出口', '習慣有話直說'),
        opt('care', '默默關心對方，在他需要的時候提供幫助', '默默關心', '習慣默默關心別人'),
        opt('gift', '準備小禮物或驚喜，讓對方開心', '準備驚喜', '會用小禮物讓人開心'),
        opt('time', '花時間陪伴對方，一起做喜歡的事情', '花時間陪伴', '願意把時間留給在乎的人')
      ]
    },
    {
      id: 'value',
      prompt: '在人與人的關係中，你最珍惜的是？',
      options: [
        opt('understand', '理解，有人能明白自己的心情', '理解', '最珍惜被理解'),
        opt('trust', '信任，彼此可以放心地依靠', '信任', '最珍惜彼此的信任'),
        opt('company', '陪伴，即使不說話也能待在一起', '陪伴', '最珍惜有人陪伴'),
        opt('sincere', '真誠，能夠毫無保留地表達自己', '真誠', '最珍惜真誠')
      ]
    }
  ];

  // sentence：結果頁「你……」那句裡這題的片段，{} 換成觀眾寫的華語詞
  const FILLS = [
    { id: 'find', prompt: '如果你走進坪林的山林裡，你會發現什麼？', label: '你發現的', placeholder: '例如：一片茶園、小溪和蝴蝶', fallback: '茶', sentence: '在坪林發現了「{}」' },
    { id: 'sound', prompt: '想像你走進坪林，你會想聽見什麼聲音？', label: '你想聽見的', placeholder: '例如：鳥叫聲、溪水聲', fallback: '鳥', sentence: '想聽見「{}」的聲音' },
    { id: 'color', prompt: '如果你可以用一種顏色形容坪林，你會選什麼顏色？', label: '你的坪林顏色', placeholder: '例如：綠色', fallback: '青', sentence: '用「{}」形容坪林' }
  ];

  // 簡答裡這些字典詞太泛（代名詞、數字、動作、形容、題目本身的詞），挑詞時跳過
  const STOP_INPUTS = [
    // 代名詞
    '我', '你', '他', '人', '我們', '你們', '大家',
    // 數字
    '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '百', '千', '萬', '兩', '半', '雙',
    '一半', '第一', '一百', '一千', '一萬', '一對', '一年', '一世', '一點',
    // 動作
    '想', '聽', '看', '說', '走', '跑', '坐', '站', '吃', '喝', '買', '賣', '寫', '種',
    // 形容、副詞
    '多', '少', '大', '小', '好', '壞', '新', '舊', '老', '高', '矮', '長', '短', '遠', '近', '快', '慢',
    '真', '假', '重', '輕', '深', '淺',
    // 泛稱、時間、疑問
    '聲音', '顏色', '年', '現在', '以後', '以前', '過去', '今天', '昨天', '時候', '時間', '什麼',
    '每天', '天天', '希望',
    // 題目本身就有的地名
    '坪林',
    // 常被拆錯的單字（綠油油的油、沙沙的沙、嫩綠的嫩、淡綠的淡）
    '油', '沙', '嫩', '淡', '濃'
  ];
  const STOP_SET = new Set(STOP_INPUTS);

  // 常見的多字華語詞，字典沒有、拆開又會取到錯的字（螢火蟲 → 火、風鈴 → 風），整個跳過。
  // 同一個位置先比對這張表（取最長的），比對到了就不再查字典；字典之後收了這個詞，要從這裡拿掉。
  // 螢火蟲（火金蛄）、貓頭鷹、白鷺鷥（白翎鷥）的台語是三個字，放不進歌格；油桐、風鈴在教育部辭典查不到一兩個字的寫法。
  const SKIP_PHRASES = ['螢火蟲', '貓頭鷹', '白鷺鷥', '油桐', '風鈴', '綠油油'];
  const SKIP_SET = new Set(SKIP_PHRASES);
  const SKIP_MAX = SKIP_PHRASES.reduce(function (m, p) { return Math.max(m, Array.from(p).length); }, 0);

  const MAX_PER_ANSWER = 3;
  const FIT_POINTS = 2;
  const NEAR_POINTS = 1;
  const WORD_BONUS = 0.5; // 小於 1：基本分是整數，所以只會打破平手
  const LINES = 4;
  const CHARS = 7;
  const DEFAULT_RHYME_LINES = [0, 1, 3];

  /* ------------------------------------------------------------------ */
  /* 內部小工具                                                           */
  /* ------------------------------------------------------------------ */

  function own(obj, key) {
    return obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key)
      ? obj[key]
      : undefined;
  }

  function isInt(n) {
    return typeof n === 'number' && Number.isInteger(n);
  }

  function isObj(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }

  function findQuestion(qid) {
    for (const q of QUESTIONS) if (q.id === qid) return q;
    return null;
  }

  /** 依題目 id 與選項 id 取選項；找不到回傳 null */
  function findOption(qid, oid) {
    const q = findQuestion(qid);
    if (!q) return null;
    for (const o of q.options) if (o.id === oid) return o;
    return null;
  }

  /** 32 位元 FNV-1a */
  function fnv1a(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  // CJK 統一表意文字（含擴充 A）
  function isHan(ch) {
    const c = ch.codePointAt(0);
    return (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf);
  }

  /** 四句七字、每字有 han 與 tailo 字串 */
  function hasLines(song) {
    return (
      isObj(song) &&
      Array.isArray(song.lines) &&
      song.lines.length === LINES &&
      song.lines.every(function (ln) {
        return (
          Array.isArray(ln) &&
          ln.length === CHARS &&
          ln.every(function (c) { return isObj(c) && typeof c.han === 'string' && typeof c.tailo === 'string'; })
        );
      })
    );
  }

  /** quiz.fit 四題都要有合法的選項 id，否則這首歌不參加測驗 */
  function hasQuiz(song) {
    if (!isObj(song) || !isObj(song.quiz) || !isObj(song.quiz.fit)) return false;
    const fit = song.quiz.fit;
    return QUESTIONS.every(function (q) { return findOption(q.id, own(fit, q.id)) !== null; });
  }

  function rhymeLinesOf(song) {
    const rl = Array.isArray(song.rhymeLines) ? song.rhymeLines : DEFAULT_RHYME_LINES;
    return rl.filter(function (i, k) { return isInt(i) && i >= 0 && i < LINES && rl.indexOf(i) === k; });
  }

  function isSlot(s) {
    return (
      isObj(s) &&
      isInt(s.line) && s.line >= 0 && s.line < LINES &&
      isInt(s.start) && s.start >= 0 && s.start < CHARS &&
      (s.len === 1 || s.len === 2) &&
      s.start + s.len <= CHARS
    );
  }

  /** 字詞實際的逐字台羅 [{ han, tailo }]；不合法回傳 [] */
  function charsOfWord(word) {
    if (!isObj(word) || typeof word.tw !== 'string') return [];
    const e = E();
    if (e && typeof e.wordChars === 'function') {
      try {
        const c = e.wordChars(word);
        return Array.isArray(c) ? c : [];
      } catch (err) {
        return [];
      }
    }
    return Array.isArray(word.chars) ? word.chars.filter(isObj) : [];
  }

  function cleanWords(words) {
    return Array.isArray(words) ? words.filter(function (w) { return isObj(w) && typeof w.tw === 'string' && w.tw !== ''; }) : [];
  }

  /** 不同題可能挑到同一個詞；合在一起用的地方（筆記、幫我挖空）依 tw 去重，留第一個 */
  function uniqueByTw(words) {
    const seen = new Set();
    return cleanWords(words).filter(function (w) {
      if (seen.has(w.tw)) return false;
      seen.add(w.tw);
      return true;
    });
  }

  /* ------------------------------------------------------------------ */
  /* 計分                                                                 */
  /* ------------------------------------------------------------------ */

  /**
   * 替每首有 quiz 的歌計分 → [{ song, score, matched: [{ question, option, strength }] }]（分數高的在前）。
   * 同分時以四題選項 id 的 FNV-1a 雜湊除以同分首數的餘數，在同分歌（依 songs 原順序）裡挑一首排第一，
   * 其餘照原順序。同樣的輸入永遠得到同樣的結果。
   */
  function score(songs, choices, words) {
    if (!Array.isArray(songs)) return [];
    const ch = isObj(choices) ? choices : {};
    // 預設詞（fallback）不是觀眾寫的，不加分
    const hans = new Set();
    for (const w of cleanWords(words)) {
      if (w.fallback) continue;
      for (const c of Array.from(w.tw)) if (isHan(c)) hans.add(c);
    }

    const entries = [];
    for (const song of songs) {
      if (!hasQuiz(song)) continue;
      const fit = song.quiz.fit;
      const near = isObj(song.quiz.near) ? song.quiz.near : {};
      let total = 0;
      const matched = [];
      for (const q of QUESTIONS) {
        const c = own(ch, q.id);
        if (typeof c !== 'string' || !findOption(q.id, c)) continue;
        const nearList = own(near, q.id);
        if (own(fit, q.id) === c) {
          total += FIT_POINTS;
          matched.push({ question: q.id, option: c, strength: 'fit' });
        } else if (Array.isArray(nearList) && nearList.indexOf(c) >= 0) {
          total += NEAR_POINTS;
          matched.push({ question: q.id, option: c, strength: 'near' });
        }
      }
      if (hans.size && hasLines(song)) {
        const hit = song.lines.some(function (ln) { return ln.some(function (c) { return hans.has(c.han); }); });
        if (hit) total += WORD_BONUS;
      }
      entries.push({ song: song, score: total, matched: matched });
    }

    const key = QUESTIONS.map(function (q) {
      const c = own(ch, q.id);
      return typeof c === 'string' ? c : '';
    }).join('|');
    const hash = fnv1a(key);

    // 穩定排序後，逐一處理每一組同分
    const sorted = entries.slice().sort(function (a, b) { return b.score - a.score; });
    const out = [];
    let i = 0;
    while (i < sorted.length) {
      let j = i;
      while (j < sorted.length && sorted[j].score === sorted[i].score) j++;
      const group = sorted.slice(i, j);
      const k = hash % group.length;
      out.push(group[k]);
      for (let g = 0; g < group.length; g++) if (g !== k) out.push(group[g]);
      i = j;
    }
    return out;
  }

  /** 最適合的那首（score 的第一筆）；沒有可用的歌回傳 null */
  function pick(songs, choices, words) {
    const ranked = score(songs, choices, words);
    return ranked.length ? ranked[0] : null;
  }

  /* ------------------------------------------------------------------ */
  /* 簡答挑詞                                                             */
  /* ------------------------------------------------------------------ */

  function maxKeyLen(entries) {
    let max = 0;
    for (const k of Object.keys(entries)) {
      const n = Array.from(k).length;
      if (n > max) max = n;
    }
    return max;
  }

  /** run[i] 起最長、has(詞) 為真的詞；沒有回傳 null */
  function longestAt(run, i, maxLen, has) {
    for (let len = Math.min(maxLen, run.length - i); len >= 1; len--) {
      const k = run.slice(i, i + len).join('');
      if (has(k)) return k;
    }
    return null;
  }

  /**
   * 字典詞 → { input, tw, tailo, chars }；查不到回傳 null。
   * tailo 用詞條自己的寫法（地名首字母大寫，例：Pînn-nâ），chars 用 lookup 正規化過的（押韻比對用）。
   */
  function dictWord(key, entries) {
    const t = T();
    if (!t || typeof t.lookup !== 'function') return null;
    let w = null;
    try { w = t.lookup(key); } catch (e) { w = null; }
    if (!w || typeof w.tw !== 'string') return null;
    const entry = own(entries, key);
    const sameReading = isObj(entry) && typeof entry.tailo === 'string' && typeof t.normalize === 'function' && t.normalize(entry.tailo) === w.tailo;
    return { input: key, tw: w.tw, tailo: sameReading ? entry.tailo : w.tailo, chars: w.chars };
  }

  /**
   * 從一段回答挑出字典詞 → [{ input, tw, tailo, chars }]（最多 3 個，依出現順序，tw 不重複）。
   * 只看漢字，每段連續的漢字由左到右取字典裡最長的詞；太泛的詞（STOP_INPUTS）跳過後接著往下找，
   * 所以「小溪」會取到「溪」而不是「細」。SKIP_PHRASES 的詞整個跳過（「螢火蟲」不會取到「火」）。
   * 標點不會把前後的字黏成一個詞。
   */
  function extractWords(text, dict) {
    if (typeof text !== 'string' || !text) return [];
    const entries = isObj(dict) && isObj(dict.entries) ? dict.entries : null;
    const t = T();
    if (!entries || !t || typeof t.lookup !== 'function') return [];
    const maxLen = maxKeyLen(entries);
    if (!maxLen) return [];
    const isSkip = function (k) { return SKIP_SET.has(k); };
    const isKey = function (k) { return own(entries, k) !== undefined; };

    const runs = [];
    let cur = [];
    for (const c of Array.from(text)) {
      if (isHan(c)) cur.push(c);
      else if (cur.length) { runs.push(cur); cur = []; }
    }
    if (cur.length) runs.push(cur);

    const out = [];
    const seen = new Set();
    for (const run of runs) {
      let i = 0;
      while (i < run.length && out.length < MAX_PER_ANSWER) {
        const skip = longestAt(run, i, SKIP_MAX, isSkip);
        if (skip !== null) { i += Array.from(skip).length; continue; }
        const key = longestAt(run, i, maxLen, isKey);
        if (key === null) { i++; continue; }
        i += Array.from(key).length;
        if (STOP_SET.has(key)) continue;
        const w = dictWord(key, entries);
        if (!w || seen.has(w.tw)) continue;
        seen.add(w.tw);
        out.push(w);
      }
      if (out.length >= MAX_PER_ANSWER) break;
    }
    return out;
  }

  /**
   * 三題簡答 → [{ fill, input, tw, tailo, chars, fallback }]，依 FILLS 順序。
   * 每題各挑各的（只在同一題裡去重），所以每題都有自己的詞；不同題可以挑到同一個 tw。
   * 某題自己挑不到詞時送該題的 fallback（fallback: true）。
   */
  function collectWords(fills, dict) {
    const f = isObj(fills) ? fills : {};
    const entries = isObj(dict) && isObj(dict.entries) ? dict.entries : null;
    const out = [];
    for (const q of FILLS) {
      const words = extractWords(own(f, q.id), dict);
      for (const w of words) out.push(Object.assign({ fill: q.id }, w, { fallback: false }));
      if (words.length) continue;
      const fb = dictWord(q.fallback, entries);
      if (fb) out.push(Object.assign({ fill: q.id }, fb, { fallback: true }));
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* 挖空格子                                                             */
  /* ------------------------------------------------------------------ */

  /**
   * 把歌詞切成格子：所有模板的空格合起來，重疊時留長的（一樣長留前面的），其餘每字一格。
   * → [{ id, line, start, len, chars: [{ han, tailo }], suggested, rhyme }]，依 line、start 排序。
   * suggested：來自模板空格；rhyme：蓋到押韻句的第 7 字。歌曲不合法回傳 []。
   */
  function tokens(song) {
    if (!hasLines(song)) return [];
    const slots = [];
    if (Array.isArray(song.templates)) {
      for (const tpl of song.templates) {
        if (!Array.isArray(tpl)) continue;
        for (const s of tpl) if (isSlot(s)) slots.push({ line: s.line, start: s.start, len: s.len });
      }
    }
    slots.sort(function (a, b) { return b.len - a.len || a.line - b.line || a.start - b.start; });
    const taken = [];
    for (let l = 0; l < LINES; l++) taken.push(new Array(CHARS).fill(false));
    const kept = [];
    for (const s of slots) {
      let free = true;
      for (let k = s.start; k < s.start + s.len; k++) if (taken[s.line][k]) free = false;
      if (!free) continue;
      for (let k = s.start; k < s.start + s.len; k++) taken[s.line][k] = true;
      kept.push(s);
    }

    const rl = rhymeLinesOf(song);
    function make(line, start, len, suggested) {
      return {
        id: line + '-' + start,
        line: line,
        start: start,
        len: len,
        chars: song.lines[line].slice(start, start + len).map(function (c) { return { han: c.han, tailo: c.tailo }; }),
        suggested: suggested,
        rhyme: rl.indexOf(line) >= 0 && start + len - 1 === CHARS - 1
      };
    }
    const out = kept.map(function (s) { return make(s.line, s.start, s.len, true); });
    for (let l = 0; l < LINES; l++) {
      for (let k = 0; k < CHARS; k++) if (!taken[l][k]) out.push(make(l, k, 1, false));
    }
    out.sort(function (a, b) { return a.line - b.line || a.start - b.start; });
    return out;
  }

  function tokenText(token) {
    return isObj(token) && Array.isArray(token.chars) ? token.chars.map(function (c) { return c && c.han; }).join('') : '';
  }

  /**
   * 這個詞放不放得進這格：字數相同、不是原字本身；押韻格還要最後一字和歌曲同韻。
   */
  function fits(word, token, song) {
    if (!isObj(token) || !isInt(token.len)) return false;
    const chars = charsOfWord(word);
    if (!chars.length || chars.length !== token.len) return false;
    if (word.tw === tokenText(token)) return false;
    if (!token.rhyme) return true;
    const t = T();
    const e = E();
    if (!t || !e) return false;
    let wk = null;
    let sk = null;
    try {
      wk = t.rhymeKey(chars[chars.length - 1].tailo);
      sk = e.songRhymeKey(song);
    } catch (err) {
      return false;
    }
    return wk !== null && sk !== null && wk === sk;
  }

  /** 放得進這格的詞（保持原順序，tw 不重複） */
  function fittingWords(words, token, song) {
    return uniqueByTw(words).filter(function (w) { return fits(w, token, song); });
  }

  /**
   * 幫我挖空：每組模板把空格對應到所在的格子，數有幾格放得進至少一個詞，
   * 取最多的那組（同數取前面的），回傳那組所有格子的 id（就算有的格子沒有詞放得進去）。
   */
  function suggestBlanks(song, words) {
    if (!hasLines(song) || !Array.isArray(song.templates)) return [];
    const toks = tokens(song);
    let best = null;
    let bestCount = -1;
    for (const tpl of song.templates) {
      if (!Array.isArray(tpl)) continue;
      const ids = [];
      for (const s of tpl) {
        if (!isSlot(s)) continue;
        const tok = toks.find(function (t) { return t.line === s.line && t.start <= s.start && s.start < t.start + t.len; });
        if (tok && ids.indexOf(tok.id) < 0) ids.push(tok.id);
      }
      if (!ids.length) continue;
      const count = ids.filter(function (id) {
        const tok = toks.find(function (t) { return t.id === id; });
        return fittingWords(words, tok, song).length > 0;
      }).length;
      if (count > bestCount) { best = ids; bestCount = count; }
    }
    if (!best) return [];
    return toks.filter(function (t) { return best.indexOf(t.id) >= 0; }).map(function (t) { return t.id; });
  }

  function isToken(t) {
    return isObj(t) && isInt(t.line) && isInt(t.start) && isInt(t.len) && Array.isArray(t.chars) && t.chars.length > 0;
  }

  /**
   * 這格在歌裡的稱呼：「第 2 句「挽茶」」；同一句有兩格字一樣時加上第幾字：「第 3 句第 2 字「娘」」。
   * toks 是同一首歌的 tokens()。
   */
  function tokenName(token, toks) {
    if (!isToken(token)) return '';
    const text = tokenText(token);
    const same = (Array.isArray(toks) ? toks : []).filter(function (t) {
      return isToken(t) && t.line === token.line && tokenText(t) === text;
    }).length;
    return '第 ' + (token.line + 1) + ' 句' + (same > 1 ? '第 ' + (token.start + 1) + ' 字' : '') + '「' + text + '」';
  }

  /** 給讀屏用的格子名稱：稱呼加上「，押韻字」「，適合換詞」（挖空狀態由頁面接在後面） */
  function tokenLabel(token, toks) {
    const name = tokenName(token, toks);
    if (!name) return '';
    return name + (token.rhyme ? '，押韻字' : '') + (token.suggested ? '，適合換詞' : '');
  }

  const COUNT_HAN = ['', '一', '兩'];

  /**
   * 改編筆記的一行：放得進的詞，或為什麼沒有。
   * 押韻格有同字數的詞、只是都不押韻時，說出要押的音（原字與台羅）；連同字數的詞都沒有時，說沒有幾個字的詞。
   */
  function blankNote(token, toks, words, song) {
    const name = tokenName(token, toks);
    if (!name) return '';
    const head = name + (token.rhyme ? '（這格要押韻）' : '');
    const fit = fittingWords(words, token, song).map(function (w) { return w.tw; });
    if (fit.length) return head + '可以換成：' + fit.join('、');
    const n = COUNT_HAN[token.len] || String(token.len);
    const text = tokenText(token);
    const sameLength = uniqueByTw(words).some(function (w) { return w.tw !== text && charsOfWord(w).length === token.len; });
    if (token.rhyme && sameLength) {
      const last = token.chars[token.chars.length - 1];
      return head + '：你的詞裡沒有和「' + last.han + ' ' + last.tailo + '」押韻的' + n + '字詞，可以自己想一個。';
    }
    return head + '：你的詞裡沒有剛好' + n + '個字的，可以自己想一個。';
  }

  /* ------------------------------------------------------------------ */
  /* 結果頁文字                                                           */
  /* ------------------------------------------------------------------ */

  function echoSentence(matched) {
    const list = Array.isArray(matched) ? matched.filter(isObj) : [];
    const qIndex = function (m) { return QUESTIONS.findIndex(function (q) { return q.id === m.question; }); };
    const byQuestion = function (a, b) { return qIndex(a) - qIndex(b); };
    const fitPart = list.filter(function (m) { return m.strength === 'fit'; }).sort(byQuestion);
    const nearPart = list.filter(function (m) { return m.strength === 'near'; }).sort(byQuestion);
    const echoes = fitPart.concat(nearPart)
      .map(function (m) { const o = findOption(m.question, m.option); return o ? o.echo : null; })
      .filter(Boolean);
    if (!echoes.length) return '';
    if (echoes.length === 1) return '你' + echoes[0] + '，和這首歌的心情相通。';
    if (echoes.length === 2) return '你' + echoes[0] + '，也' + echoes[1] + '，和這首歌的心情相通。';
    return '你' + echoes.slice(0, -1).join('、') + '，也' + echoes[echoes.length - 1] + '，這些都和這首歌的心情相通。';
  }

  /**
   * 用觀眾自己寫的華語詞（input，不是台語 tw）串一句；預設詞不是觀眾寫的，不放進句子。
   * 每題只取第一個詞。全是預設詞時改說「先送你幾個」；沒有詞回傳 ''。
   */
  function wordsSentence(words) {
    const list = cleanWords(words);
    const parts = [];
    for (const f of FILLS) {
      const w = list.find(function (x) { return x.fill === f.id; });
      if (w && !w.fallback && typeof w.input === 'string' && w.input) parts.push(f.sentence.split('{}').join(w.input));
    }
    if (parts.length) return '你' + parts.join('，') + '。下面是這些詞的台語，點歌詞挖空，就能試著換進去。';
    if (list.some(function (w) { return w.fallback; })) {
      return '先送你幾個坪林常見的台語詞，點歌詞挖空，就能試著換進去。';
    }
    return '';
  }

  /**
   * 「為什麼是這首」→ { persona, tagline, paragraphs }：
   * 歌的 desc、why，加上依選項串成的一句，以及用簡答的詞串成的一句。全是範本文字。
   */
  function explain(song, matched, words) {
    if (!hasQuiz(song)) return { persona: '', tagline: '', paragraphs: [] };
    const q = song.quiz;
    const paragraphs = [];
    if (typeof q.desc === 'string' && q.desc) paragraphs.push(q.desc);
    if (typeof q.why === 'string' && q.why) paragraphs.push(q.why);
    const e = echoSentence(matched);
    if (e) paragraphs.push(e);
    const w = wordsSentence(words);
    if (w) paragraphs.push(w);
    return {
      persona: typeof q.persona === 'string' ? q.persona : '',
      tagline: typeof q.tagline === 'string' ? q.tagline : '',
      paragraphs: paragraphs
    };
  }

  /** 複製結果用的一段文字 */
  function shareText(song, words) {
    if (!isObj(song)) return '';
    const persona = hasQuiz(song) && typeof song.quiz.persona === 'string' ? song.quiz.persona : '';
    let s = '我在「聽！來自坪林的聲音」測出〈' + (typeof song.title === 'string' ? song.title : '') + '〉';
    if (persona) s += '，是「' + persona + '」';
    s += '！';
    // 每題取一個還沒列過的詞
    const list = cleanWords(words);
    let tws = [];
    for (const f of FILLS) {
      const w = list.find(function (x) { return x.fill === f.id && tws.indexOf(x.tw) < 0; });
      if (w) tws.push(w.tw);
    }
    if (!tws.length) tws = uniqueByTw(list).slice(0, MAX_PER_ANSWER).map(function (w) { return w.tw; });
    if (tws.length) s += '我的坪林詞：' + tws.join('、');
    return s;
  }

  /* ------------------------------------------------------------------ */
  /* 匯出                                                                 */
  /* ------------------------------------------------------------------ */

  const api = {
    QUESTIONS: QUESTIONS,
    FILLS: FILLS,
    STOP_INPUTS: STOP_INPUTS,
    SKIP_PHRASES: SKIP_PHRASES,
    findOption: findOption,
    hasQuiz: hasQuiz,
    score: score,
    pick: pick,
    extractWords: extractWords,
    collectWords: collectWords,
    tokens: tokens,
    fits: fits,
    fittingWords: fittingWords,
    suggestBlanks: suggestBlanks,
    tokenName: tokenName,
    tokenLabel: tokenLabel,
    blankNote: blankNote,
    explain: explain,
    shareText: shareText
  };

  root.XB = root.XB || {};
  root.XB.quiz = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
