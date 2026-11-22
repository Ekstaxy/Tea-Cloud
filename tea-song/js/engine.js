/*
 * XB.engine — 相褒歌組歌引擎
 *
 * 用途：拿一首已知的相褒歌（七字四句），在預先挖好的空格（song.templates）或隨機挖出的空格裡
 *       填入觀眾字詞，組成一首「原歌 + 觀眾詞」交雜的自創相褒歌。
 *
 * 不變量：
 *   - 輸出永遠恰好四句、每句七字：空格長度只有 1 或 2，填入的詞字數必須與空格相同。
 *   - 押韻行（song.rhymeLines，缺省視為一、二、四句 [0, 1, 3]）的最後一字只會換成
 *     「押韻鍵相同」的詞；找不到押韻的詞就保留原字，寧可不換也不破韻。
 *   - 最新的觀眾字詞（mustUseId）一定會出現在結果裡；所有模板都放不下時改用隨機挖空。
 *   - 同一首歌不重複使用同一個詞，也不會出現兩個台語漢字（tw）相同的詞。
 *   - 字數以「去掉空白、零寬字元、變體選擇子」後的 tw 計；字數不是 1 或 2 的字詞、
 *     沒有 id 或 tw 的字詞，一律忽略。同 id 的字詞與同 id 的歌曲都只取第一筆。
 *   - 押韻判定看的是「實際填進句子的最後一字台羅」（word.chars 優先），不是 word.tailo。
 *   - 隨機挖空絕不碰押韻行的最後一字，且每句至少保留三個原字。
 *
 * 所有函式皆為純函式：隨機性完全由傳入的 rng（回傳 [0, 1) 的函式，預設 Math.random）決定，
 * 不丟例外（rng 丟例外或回傳非 [0, 1) 的值也一樣）、不碰 DOM。純 ES2020、無 import/export、無外部函式庫；
 * 瀏覽器以 <script> 載入（需先載入 js/tailo.js），Node 以 require 載入。
 */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* 相依模組                                                             */
  /* ------------------------------------------------------------------ */

  const tailoDep =
    (root.XB && root.XB.tailo) || (typeof require === 'function' ? require('./tailo.js') : null);

  /** 取得台羅模組（瀏覽器端若 engine.js 先於 tailo.js 載入，也能在呼叫時再取到）。 */
  function T() {
    const t = tailoDep || (root.XB && root.XB.tailo) || null;
    if (!t) throw new Error('XB.engine 需要 XB.tailo，請先載入 js/tailo.js');
    return t;
  }

  /* ------------------------------------------------------------------ */
  /* 常數                                                                 */
  /* ------------------------------------------------------------------ */

  const LINES = 4; // 四句
  const CHARS = 7; // 每句七字
  const MIN_KEEP = 3; // 隨機挖空時每句至少保留的原字數
  const SLOT_LENS = [1, 2]; // 空格允許的長度
  const DEFAULT_RHYME_LINES = [0, 1, 3]; // 相褒歌通例：一、二、四句押韻

  // 台語漢字端要去掉的雜訊（與 tailo.charsOf 一致）：空白、零寬字元（U+200B–U+200D、U+2060、BOM）、
  // 變體選擇子（U+FE00–U+FE0F）。字數與逐字配對都以清理後的字串為準，否則「茶 」會被算成兩字。
  const HAN_NOISE_RE = /[\s​-‍⁠﻿︀-️]/g;

  /* ------------------------------------------------------------------ */
  /* 內部小工具                                                           */
  /* ------------------------------------------------------------------ */

  /** 以 hasOwnProperty 安全取值 */
  function own(obj, key) {
    return obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key)
      ? obj[key]
      : undefined;
  }

  function isInt(n) {
    return typeof n === 'number' && Number.isInteger(n);
  }

  /** 漢字端去雜訊；非字串回傳 '' */
  function cleanHan(s) {
    return typeof s === 'string' ? s.replace(HAN_NOISE_RE, '') : '';
  }

  /**
   * 把任意 rng 包成「一定回傳 [0, 1) 數字」的函式：
   * 非函式用 Math.random；回傳 NaN、負數、>= 1 或丟例外時一律當 0（組歌絕不因 rng 而失敗）。
   */
  function safeRng(rng) {
    const fn = typeof rng === 'function' ? rng : Math.random;
    return function () {
      let v;
      try {
        v = Number(fn());
      } catch (e) {
        v = 0;
      }
      return v >= 0 && v < 1 ? v : 0;
    };
  }

  /** 從陣列均勻挑一個（空陣列回傳 undefined） */
  function pick(arr, rng) {
    if (!arr.length) return undefined;
    return arr[Math.min(arr.length - 1, Math.floor(rng() * arr.length))];
  }

  /** Fisher–Yates 洗牌，回傳新陣列 */
  function shuffle(arr, rng) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.min(i, Math.floor(rng() * (i + 1)));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function unique(arr) {
    return arr.filter(function (v, i) { return arr.indexOf(v) === i; });
  }

  /** 兩個空格是否重疊（同一句且區間相交） */
  function overlaps(a, b) {
    return a.line === b.line && a.start < b.start + b.len && b.start < a.start + a.len;
  }

  /* ------------------------------------------------------------------ */
  /* 歌曲與空格的檢核                                                     */
  /* ------------------------------------------------------------------ */

  /** 一行是否為七個含漢字的字 */
  function isLine(line) {
    return (
      Array.isArray(line) &&
      line.length === CHARS &&
      line.every(function (e) { return e && typeof e === 'object' && typeof e.han === 'string' && e.han !== ''; })
    );
  }

  /** 歌曲是否可用：有 id、四句七字 */
  function isSong(song) {
    return (
      !!song &&
      typeof song === 'object' &&
      typeof song.id === 'string' &&
      song.id !== '' &&
      Array.isArray(song.lines) &&
      song.lines.length === LINES &&
      song.lines.every(isLine)
    );
  }

  /** 歌曲的押韻行（去重、只留 0–3 的整數）；缺省為 [0, 1, 3] */
  function rhymeLinesOf(song) {
    const rl = song && Array.isArray(song.rhymeLines) ? song.rhymeLines : DEFAULT_RHYME_LINES;
    return unique(rl.filter(function (i) { return isInt(i) && i >= 0 && i < LINES; }));
  }

  /** 空格位置是否合法：line 0–3、start 0–6、len 1|2、不超出七字 */
  function isSlot(s) {
    return (
      !!s &&
      typeof s === 'object' &&
      isInt(s.line) && s.line >= 0 && s.line < LINES &&
      isInt(s.start) && s.start >= 0 && s.start < CHARS &&
      SLOT_LENS.indexOf(s.len) >= 0 &&
      s.start + s.len <= CHARS
    );
  }

  /** 一組模板是否合法：非空陣列、每個空格合法、彼此不重疊 */
  function isTemplate(tpl) {
    if (!Array.isArray(tpl) || !tpl.length || !tpl.every(isSlot)) return false;
    for (let i = 0; i < tpl.length; i++) {
      for (let j = i + 1; j < tpl.length; j++) {
        if (overlaps(tpl[i], tpl[j])) return false;
      }
    }
    return true;
  }

  /** 歌曲裡合法模板的索引陣列 */
  function validTemplates(song) {
    if (!song || !Array.isArray(song.templates)) return [];
    const out = [];
    song.templates.forEach(function (tpl, i) { if (isTemplate(tpl)) out.push(i); });
    return out;
  }

  /**
   * 把空格化為引擎內部用的標準形：{ line, start, len, rhyme: boolean }。
   * rhyme 取「資料標了 rhyme: true」或「實際覆蓋押韻行最後一字」兩者之或，
   * 資料忘了標也不會破韻。
   */
  function normalizeSlot(song, s) {
    return {
      line: s.line,
      start: s.start,
      len: s.len,
      rhyme: s.rhyme === true || isRhymeCritical(song, s.line, s.start, s.len),
    };
  }

  function normalizeSlots(song, tpl) {
    return tpl.map(function (s) { return normalizeSlot(song, s); });
  }

  function songById(songs, id) {
    for (const s of songs) {
      if (s && s.id === id) return s;
    }
    return null;
  }

  /**
   * 過濾出可用歌曲（四句七字），同 id 只取第一筆。
   * 去重很重要：candidates 以 songId 回報位置，若兩首歌同 id，挑中後首的空格卻查到前首的模板，
   * 字數就可能對不上。
   */
  function usableSongs(songs) {
    if (!Array.isArray(songs)) return [];
    const seen = new Set();
    const out = [];
    for (const s of songs) {
      if (!isSong(s) || seen.has(s.id)) continue;
      seen.add(s.id);
      out.push(s);
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* 字詞的檢核                                                           */
  /* ------------------------------------------------------------------ */

  /** 字詞的台語漢字（去掉空白、零寬字元、變體選擇子）；非字詞或無 tw 回傳 '' */
  function twOf(word) {
    return word && typeof word === 'object' ? cleanHan(word.tw) : '';
  }

  /** 字詞的台語漢字字數（以清理後的 tw 計；非字詞或無 tw 回傳 0） */
  function wordLen(word) {
    return Array.from(twOf(word)).length;
  }

  /** 字詞是否可用：有字串 id、tw 為 1–2 字 */
  function isUsableWord(w) {
    if (!w || typeof w !== 'object' || typeof w.id !== 'string' || w.id === '') return false;
    const n = wordLen(w);
    return n === 1 || n === 2;
  }

  /** 過濾出可用字詞（同 id 只取第一筆） */
  function usableWords(words) {
    if (!Array.isArray(words)) return [];
    const seen = new Set();
    const out = [];
    for (const w of words) {
      if (!isUsableWord(w) || seen.has(w.id)) continue;
      seen.add(w.id);
      out.push(w);
    }
    return out;
  }

  function findWord(words, id) {
    if (typeof id !== 'string') return null;
    for (const w of words) {
      if (w.id === id) return w;
    }
    return null;
  }

  /**
   * 字詞逐字的 { han, tailo }，長度必等於 wordLen(word)（漢字以清理後的 tw 為準）：
   *   1. word.chars 筆數正確就用它的台羅
   *   2. 否則用 tailo.charsOf(tw, tailo) 自動配對
   *   3. 再不行就只有漢字、台羅留空（不憑空造讀音）
   */
  function wordChars(word) {
    const tw = twOf(word);
    const hans = Array.from(tw);
    if (Array.isArray(word.chars) && word.chars.length === hans.length) {
      const ok = word.chars.every(function (c) { return c && typeof c === 'object'; });
      if (ok) {
        return hans.map(function (h, i) {
          const t = word.chars[i].tailo;
          return { han: h, tailo: typeof t === 'string' ? t : '' };
        });
      }
    }
    if (typeof word.tailo === 'string') {
      const paired = T().charsOf(tw, word.tailo);
      if (paired && paired.length === hans.length) return paired;
    }
    return hans.map(function (h) { return { han: h, tailo: '' }; });
  }

  /**
   * 字詞的押韻鍵：以「實際會填進句子的最後一個字的台羅」計（即 wordChars 的最後一筆），
   * 而不是 word.tailo——兩者不一致時（chars 標錯）才不會把不押韻的音節放進押韻位。
   * 沒有台羅或不合法回傳 null。
   */
  function wordRhymeKey(word) {
    const chars = wordChars(word);
    if (!chars.length) return null;
    return T().rhymeKey(chars[chars.length - 1].tailo);
  }

  /** 字詞是否能放進押韻位（最後一字台羅合法且與歌曲押韻鍵相同） */
  function wordRhymesWith(word, key) {
    if (key === null) return false;
    const k = wordRhymeKey(word);
    return k !== null && k === key;
  }

  /* ------------------------------------------------------------------ */
  /* 公開 API：押韻相關                                                   */
  /* ------------------------------------------------------------------ */

  /** 歌曲的押韻鍵：第一個押韻行最後一字的台羅韻母；資料不合法回傳 null。 */
  function songRhymeKey(song) {
    if (!isSong(song)) return null;
    const rl = rhymeLinesOf(song);
    if (!rl.length) return null;
    const last = song.lines[rl[0]][CHARS - 1];
    if (typeof last.tailo !== 'string') return null;
    return T().rhymeKey(last.tailo);
  }

  /** 這段區間是否覆蓋到某個押韻行的最後一字 */
  function isRhymeCritical(song, line, start, len) {
    if (!isInt(line) || !isInt(start) || !isInt(len) || len < 1) return false;
    if (rhymeLinesOf(song).indexOf(line) < 0) return false;
    return start <= CHARS - 1 && start + len - 1 >= CHARS - 1;
  }

  /* ------------------------------------------------------------------ */
  /* 公開 API：挖空                                                       */
  /* ------------------------------------------------------------------ */

  /**
   * 隨機挖空 → Slot[]（依 line、start 排序）。
   *   count        想挖的空格數（預設 2）
   *   lengths      允許的空格長度（預設 [1, 2]）
   *   avoidRhyme   true（預設）時絕不碰押韻行最後一字；false 時碰到的空格會標 rhyme: true
   *   requiredLen  指定時保證至少有一個這個長度的空格（給 mustUse 用）
   * 空格彼此不重疊，每句至少保留 MIN_KEEP 個原字。歌曲不合法回傳 []。
   */
  function digRandom(song, rng, opts) {
    if (!isSong(song)) return [];
    const r = safeRng(rng);
    opts = opts && typeof opts === 'object' ? opts : {};

    const count = isInt(opts.count) && opts.count > 0 ? opts.count : 2;
    let lengths = Array.isArray(opts.lengths)
      ? opts.lengths.filter(function (l) { return SLOT_LENS.indexOf(l) >= 0; })
      : [];
    if (!lengths.length) lengths = SLOT_LENS.slice();
    const avoidRhyme = opts.avoidRhyme !== false;
    const requiredLen = SLOT_LENS.indexOf(opts.requiredLen) >= 0 ? opts.requiredLen : null;
    const allLens = unique(lengths.concat(requiredLen === null ? [] : [requiredLen]));

    // 列出所有可挖的位置
    const positions = [];
    for (let line = 0; line < LINES; line++) {
      for (const len of allLens) {
        for (let start = 0; start + len <= CHARS; start++) {
          if (avoidRhyme && isRhymeCritical(song, line, start, len)) continue;
          positions.push({ line: line, start: start, len: len });
        }
      }
    }

    const order = shuffle(positions, r);
    const chosen = [];
    const dug = [0, 0, 0, 0]; // 每句已挖的字數

    function fits(p) {
      if (dug[p.line] + p.len > CHARS - MIN_KEEP) return false;
      return !chosen.some(function (c) { return overlaps(c, p); });
    }
    function take(p) {
      chosen.push(p);
      dug[p.line] += p.len;
    }

    // 先保證 requiredLen 的空格
    if (requiredLen !== null) {
      const req = order.find(function (p) { return p.len === requiredLen; });
      if (req) take(req);
    }
    for (const p of order) {
      if (chosen.length >= count) break;
      if (lengths.indexOf(p.len) >= 0 && fits(p)) take(p);
    }

    return chosen
      .sort(function (a, b) { return a.line - b.line || a.start - b.start; })
      .map(function (p) {
        const s = { line: p.line, start: p.start, len: p.len };
        if (!avoidRhyme && isRhymeCritical(song, p.line, p.start, p.len)) s.rhyme = true;
        return s;
      });
  }

  /* ------------------------------------------------------------------ */
  /* 公開 API：候選位置                                                   */
  /* ------------------------------------------------------------------ */

  /**
   * mustUse 可以放進去的所有模板空格 → [{ songId, templateIndex, slotIndex }]。
   * 條件：空格長度 = 字數；押韻位的話，字詞還要與歌曲押韻鍵相同。
   * mustUse 不存在或不可用回傳 []。
   */
  function candidates(opts) {
    opts = opts && typeof opts === 'object' ? opts : {};
    const songs = usableSongs(opts.songs);
    const words = usableWords(opts.words);
    const mustUse = findWord(words, opts.mustUseId);
    if (!mustUse) return [];
    const len = wordLen(mustUse);
    const out = [];
    for (const song of songs) {
      const canRhyme = wordRhymesWith(mustUse, songRhymeKey(song));
      for (const ti of validTemplates(song)) {
        normalizeSlots(song, song.templates[ti]).forEach(function (slot, si) {
          if (slot.len !== len) return;
          if (slot.rhyme && !canRhyme) return;
          out.push({ songId: song.id, templateIndex: ti, slotIndex: si });
        });
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* 公開 API：組歌                                                       */
  /* ------------------------------------------------------------------ */

  /**
   * 檢核後台指定的 picks：{ songId, templateIndex, assignments: { [slotIndex]: wordId } }。
   * 合法回傳 { song, templateIndex, slots, assignments: { [slotIndex]: Word } }，否則 null（忽略）。
   * 合法條件：歌曲與模板存在、每個指派的字數與空格相同、押韻位必須押韻、
   *           有 mustUse 時必須被指派、同一個詞（或同 tw）不可出現兩次。
   */
  function checkPicks(picks, songs, words, mustUse) {
    if (!picks || typeof picks !== 'object') return null;
    const song = songById(songs, picks.songId);
    if (!song) return null;
    const ti = picks.templateIndex;
    if (!isInt(ti) || validTemplates(song).indexOf(ti) < 0) return null;
    const slots = normalizeSlots(song, song.templates[ti]);
    const key = songRhymeKey(song);
    const raw = picks.assignments && typeof picks.assignments === 'object' ? picks.assignments : {};

    const assignments = {};
    const ids = new Set();
    const tws = new Set();
    let hasMust = false;
    for (const k of Object.keys(raw)) {
      const si = Number(k);
      if (!isInt(si) || si < 0 || si >= slots.length) return null;
      const w = findWord(words, own(raw, k));
      if (!w) return null;
      if (wordLen(w) !== slots[si].len) return null;
      if (slots[si].rhyme && !wordRhymesWith(w, key)) return null;
      if (ids.has(w.id) || tws.has(twOf(w))) return null;
      ids.add(w.id);
      tws.add(twOf(w));
      if (mustUse && w.id === mustUse.id) hasMust = true;
      assignments[si] = w;
    }
    if (mustUse && !hasMust) return null;
    return { song: song, templateIndex: ti, slots: slots, assignments: assignments };
  }

  /**
   * 組一首新歌 → Result | null（只有 songs 不是陣列或為空時回傳 null）。
   *   songs      歌曲資料庫
   *   words      字詞（文字雲上的所有詞；不可用的會被忽略）
   *   mustUseId  最新的觀眾字詞 id，一定會出現在結果裡（找不到或不可用時視同未指定）
   *   rng        回傳 [0, 1) 的亂數函式（預設 Math.random；測試可用 mulberry32）
   *   picks      後台指定的歌曲／模板／指派（不合法就忽略；未指派的空格照常隨機填）
   *   mode       'template'（預設：優先用預先挖好的模板）或 'random'（一律隨機挖空）
   *
   * 流程：
   *   1. picks 合法 → 照用。
   *   2. 否則 mode 'template' 且有 mustUse → 從 candidates 均勻挑一個；
   *      沒有候選（或 mode 'random'）→ 隨機挑歌、digRandom（requiredLen = 字數），templateIndex 為 -1；
   *      無 mustUse → 隨機挑歌 + 隨機模板（'random' 或該歌無模板時隨機挖空）。
   *   3. 放 mustUse；其餘空格以字數相同、彼此不重複（id 與 tw 皆不重複）的隨機字詞填入，
   *      押韻位只收押韻的詞；沒有合適的詞就保留原字（wordId 為 null）。
   *   4. 組出四句七字；5. 以 validate 算 rhymeOk / rhymeKey。
   */
  function compose(opts) {
    opts = opts && typeof opts === 'object' ? opts : {};
    const songs = usableSongs(opts.songs);
    if (!songs.length) return null;

    const rng = safeRng(opts.rng);
    const mode = opts.mode === 'random' ? 'random' : 'template';
    const words = usableWords(opts.words);
    const mustUse = findWord(words, opts.mustUseId);
    const mustUseId = mustUse ? mustUse.id : null;
    const reqLen = mustUse ? wordLen(mustUse) : null;

    let song = null;
    let templateIndex = -1;
    let slots = null;
    const assignments = {}; // slotIndex → Word

    // (1) 後台指定
    const picked = checkPicks(opts.picks, songs, words, mustUse);
    if (picked) {
      song = picked.song;
      templateIndex = picked.templateIndex;
      slots = picked.slots;
      Object.keys(picked.assignments).forEach(function (k) { assignments[k] = picked.assignments[k]; });
    } else if (mustUse && mode === 'template') {
      // (2a) 模板候選
      const cands = candidates({ songs: songs, words: words, mustUseId: mustUseId });
      if (cands.length) {
        const c = pick(cands, rng);
        song = songById(songs, c.songId);
        templateIndex = c.templateIndex;
        slots = normalizeSlots(song, song.templates[templateIndex]);
        assignments[c.slotIndex] = mustUse;
      }
    }

    if (!song) {
      // (2b) 隨機挑歌
      song = pick(songs, rng);
      const tpls = mode === 'template' && !mustUse ? validTemplates(song) : [];
      if (tpls.length) {
        templateIndex = pick(tpls, rng);
        slots = normalizeSlots(song, song.templates[templateIndex]);
      } else {
        templateIndex = -1;
        slots = normalizeSlots(song, digRandom(song, rng, { requiredLen: reqLen }));
        if (mustUse) {
          const fit = [];
          slots.forEach(function (s, i) { if (s.len === reqLen) fit.push(i); });
          if (fit.length) assignments[pick(fit, rng)] = mustUse;
        }
      }
    }

    // (3) 填詞
    const key = songRhymeKey(song);
    const usedIds = new Set();
    const usedTw = new Set();
    Object.keys(assignments).forEach(function (k) {
      usedIds.add(assignments[k].id);
      usedTw.add(twOf(assignments[k]));
    });
    const pool = shuffle(
      words.filter(function (w) { return !usedIds.has(w.id) && !usedTw.has(twOf(w)); }),
      rng
    );
    const filled = slots.map(function (slot, i) {
      let w = own(assignments, String(i)) || null;
      if (!w) {
        const idx = pool.findIndex(function (c) {
          if (wordLen(c) !== slot.len || usedTw.has(twOf(c))) return false;
          return !slot.rhyme || wordRhymesWith(c, key);
        });
        if (idx >= 0) {
          w = pool[idx];
          pool.splice(idx, 1);
          usedIds.add(w.id);
          usedTw.add(twOf(w));
        }
      }
      // 防禦：逐字結果的筆數一定等於 wordLen，萬一對不上寧可保留原字也不要少字／崩潰
      const chars = w ? wordChars(w) : null;
      if (chars && chars.length !== slot.len) w = null;
      return { slot: slot, word: w, chars: w ? chars : null };
    });

    // (4) 組句
    const lines = song.lines.map(function (line) {
      return line.map(function (e) {
        return { han: e.han, tailo: typeof e.tailo === 'string' ? e.tailo : '' };
      });
    });
    const usedWordIds = [];
    filled.forEach(function (f) {
      if (!f.word) return;
      usedWordIds.push(f.word.id);
      for (let k = 0; k < f.slot.len; k++) {
        lines[f.slot.line][f.slot.start + k] = {
          han: f.chars[k].han,
          tailo: f.chars[k].tailo,
          wordId: f.word.id,
        };
      }
    });

    const result = {
      songId: song.id,
      templateIndex: templateIndex,
      slots: filled.map(function (f) {
        return {
          line: f.slot.line,
          start: f.slot.start,
          len: f.slot.len,
          rhyme: f.slot.rhyme,
          wordId: f.word ? f.word.id : null,
        };
      }),
      lines: lines,
      usedWordIds: usedWordIds,
      mustUseId: mustUseId,
      rhymeOk: false,
      rhymeKey: null,
    };

    // (5) 押韻檢核
    const v = validate(result, songs, words);
    result.rhymeOk = v.rhymeOk;
    result.rhymeKey = v.rhymeKey;
    return result;
  }

  /* ------------------------------------------------------------------ */
  /* 公開 API：檢核、呈現、描述                                           */
  /* ------------------------------------------------------------------ */

  /**
   * 檢核結果 → { ok, errors: string[], rhymeOk, rhymeKey }。
   *   - 恰好四句、每句七字、每字有漢字
   *   - 押韻行最後一字共用同一個押韻鍵（只在它們的台羅全部合法時檢查；
   *     rhymeOk 只有在真的驗證通過時才為 true，驗證不了時為 false 但不算錯誤）
   *   - 有 mustUseId 時必須出現在 usedWordIds 與句子裡
   *   - 空格位置合法且不重疊
   */
  function validate(result, songs, words) {
    const errors = [];
    let rhymeOk = false;
    let rhymeKey = null;
    if (!result || typeof result !== 'object') {
      return { ok: false, errors: ['結果不是物件'], rhymeOk: rhymeOk, rhymeKey: rhymeKey };
    }

    const lines = result.lines;
    if (!Array.isArray(lines) || lines.length !== LINES) {
      errors.push('必須恰好四句');
    } else {
      lines.forEach(function (line, i) {
        if (!Array.isArray(line) || line.length !== CHARS) {
          errors.push('第 ' + (i + 1) + ' 句必須恰好七字');
          return;
        }
        line.forEach(function (e, j) {
          if (!e || typeof e !== 'object' || typeof e.han !== 'string' || e.han === '') {
            errors.push('第 ' + (i + 1) + ' 句第 ' + (j + 1) + ' 字缺漢字');
          }
        });
      });
    }

    const songList = Array.isArray(songs) ? songs : [];
    const song = songById(songList, result.songId);
    if (!song) errors.push('找不到對應的歌曲');

    // 押韻行
    if (song && Array.isArray(lines) && lines.length === LINES) {
      const rl = rhymeLinesOf(song);
      const keys = rl.map(function (i) {
        const line = lines[i];
        const e = Array.isArray(line) && line.length === CHARS ? line[CHARS - 1] : null;
        return e && typeof e.tailo === 'string' ? T().rhymeKey(e.tailo) : null;
      });
      if (rl.length && keys.every(function (k) { return k !== null; })) {
        if (keys.every(function (k) { return k === keys[0]; })) {
          rhymeOk = true;
          rhymeKey = keys[0];
        } else {
          errors.push('押韻行的韻腳不一致：' + keys.join('、'));
        }
      }
    }

    // mustUse
    if (typeof result.mustUseId === 'string' && result.mustUseId !== '') {
      const id = result.mustUseId;
      const listed = Array.isArray(result.usedWordIds) && result.usedWordIds.indexOf(id) >= 0;
      const inLines =
        Array.isArray(lines) &&
        lines.some(function (line) {
          return Array.isArray(line) && line.some(function (e) { return e && e.wordId === id; });
        });
      if (!listed || !inLines) errors.push('必填字詞未出現在結果中');
      if (Array.isArray(words) && words.length && !words.some(function (w) { return w && w.id === id; })) {
        errors.push('必填字詞不在字詞清單中');
      }
    }

    // 空格
    if (!Array.isArray(result.slots)) {
      errors.push('缺少 slots');
    } else {
      const occupied = [];
      for (let i = 0; i < LINES; i++) occupied.push(new Array(CHARS).fill(false));
      result.slots.forEach(function (s, i) {
        if (!isSlot(s)) {
          errors.push('第 ' + (i + 1) + ' 個空格位置不合法');
          return;
        }
        for (let k = 0; k < s.len; k++) {
          if (occupied[s.line][s.start + k]) errors.push('第 ' + (i + 1) + ' 個空格與其他空格重疊');
          occupied[s.line][s.start + k] = true;
        }
      });
    }

    return { ok: errors.length === 0, errors: errors, rhymeOk: rhymeOk, rhymeKey: rhymeKey };
  }

  /**
   * 呈現用字串 → { han: string[4], tailo: string[4] }。
   * 漢字直接相連；台羅音節以空白分隔，同一個字詞內部的音節以 '-' 連接。
   * 沒有台羅的字留空字串（不憑空造讀音）。
   */
  function render(result) {
    const han = [];
    const tl = [];
    if (!result || !Array.isArray(result.lines)) return { han: han, tailo: tl };
    result.lines.forEach(function (line) {
      if (!Array.isArray(line)) {
        han.push('');
        tl.push('');
        return;
      }
      han.push(line.map(function (e) { return e && typeof e.han === 'string' ? e.han : ''; }).join(''));
      let s = '';
      line.forEach(function (e, i) {
        if (i > 0) {
          const prev = line[i - 1];
          const sameWord = e && prev && e.wordId && e.wordId === prev.wordId;
          s += sameWord ? '-' : ' ';
        }
        s += e && typeof e.tailo === 'string' ? e.tailo : '';
      });
      tl.push(s);
    });
    return { han: han, tailo: tl };
  }

  /**
   * 一句話描述這次的組歌，例：
   *   以〈歌名〉為底，換入「媠」、「茶山」。
   *   以〈歌名〉為底，隨機挖空後換入「媠」。
   *   以〈歌名〉為底，未換入新詞。／以〈歌名〉為底，隨機挖空，但未換入新詞。
   */
  function describe(result, songs, words) {
    if (!result || typeof result !== 'object') return '';
    const song = songById(Array.isArray(songs) ? songs : [], result.songId);
    const title = song && typeof song.title === 'string' && song.title ? song.title : '原歌';
    const wordList = Array.isArray(words) ? words : [];

    // 從句子裡抓出某個 wordId 的漢字（字詞清單找不到時的後備）
    function hanOf(id) {
      let s = '';
      if (!Array.isArray(result.lines)) return s;
      result.lines.forEach(function (line) {
        if (!Array.isArray(line)) return;
        line.forEach(function (e) { if (e && e.wordId === id && typeof e.han === 'string') s += e.han; });
      });
      return s;
    }

    const names = [];
    const ids = Array.isArray(result.usedWordIds) ? result.usedWordIds : [];
    ids.forEach(function (id) {
      const w = wordList.find(function (x) { return x && x.id === id; });
      const name = twOf(w) || hanOf(id);
      if (name && names.indexOf(name) < 0) names.push(name);
    });

    const random = result.templateIndex === -1;
    if (!names.length) {
      return '以〈' + title + '〉為底，' + (random ? '隨機挖空，但' : '') + '未換入新詞。';
    }
    const quoted = names.map(function (n) { return '「' + n + '」'; }).join('、');
    return '以〈' + title + '〉為底，' + (random ? '隨機挖空後' : '') + '換入' + quoted + '。';
  }

  /* ------------------------------------------------------------------ */
  /* 公開 API：可重現的亂數                                               */
  /* ------------------------------------------------------------------ */

  /** mulberry32：給定種子的 32 位元亂數產生器，回傳 [0, 1) 的函式（測試與重播用） */
  function mulberry32(seed) {
    let a = (Number(seed) || 0) >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ------------------------------------------------------------------ */
  /* 匯出                                                                 */
  /* ------------------------------------------------------------------ */

  const api = {
    LINES: LINES,
    CHARS: CHARS,
    wordLen: wordLen,
    usableWords: usableWords,
    wordChars: wordChars,
    songRhymeKey: songRhymeKey,
    isRhymeCritical: isRhymeCritical,
    digRandom: digRandom,
    candidates: candidates,
    compose: compose,
    validate: validate,
    render: render,
    describe: describe,
    mulberry32: mulberry32,
  };

  root.XB = root.XB || {};
  root.XB.engine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
