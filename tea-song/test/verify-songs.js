/*
 * 相褒歌資料庫驗證腳本（js/songs.js × js/tailo.js）
 * 執行：node test/verify-songs.js
 *
 * 檢查項目：
 *   歌曲：4 句 × 7 字；每字有 han 且台羅合法（單一音節）；rhymeLines 各行末字 rhymeKey 一致；
 *         templates 2–3 組，slot 在範圍內、len 1 或 2、同組不重疊、每句至少保留 3 個原字、
 *         覆蓋押韻行末字者必標 rhyme:true（反之 rhyme:true 必須覆蓋押韻行末字）、
 *         每首最多一組 template 含 rhyme slot；source 只能是「傳統」或「示範仿作」。
 *   測驗（quiz）：persona／tagline／desc／why 是非空字串；fit 剛好有四題的 id，各是該題的合法選項；
 *         near（可省略）只有題目 id，各是該題合法選項的陣列，不含該題的 fit、不重複（選項 id 取自 js/quiz.js）。
 *   預設詞：至少 30 個；id 不重複、tw 不重複；tw 1–2 字；tailo 合法；chars 長度等於音節數且逐字對應。
 * 全部通過印出 OK 並回傳 0；否則列出每一項違規並回傳 1。
 */
'use strict';

const path = require('node:path');
const tailo = require(path.join(__dirname, '..', 'js', 'tailo.js'));
const db = require(path.join(__dirname, '..', 'js', 'songs.js'));
const { QUESTIONS } = require(path.join(__dirname, '..', 'js', 'quiz.js'));

const errors = [];
const warnings = [];
function err(msg) { errors.push(msg); }
function warn(msg) { warnings.push(msg); }

const songs = Array.isArray(db.songs) ? db.songs : [];
const presets = Array.isArray(db.presets) ? db.presets : [];
if (!Array.isArray(db.songs)) err('songs 不是陣列');
if (!Array.isArray(db.presets)) err('presets 不是陣列');

/* ---------------- 歌曲 ---------------- */
const songIds = new Set();
const stats = { len1: 0, len2: 0, rhymeSlots: 0, bySource: {} };

for (const song of songs) {
  const tag = String(song && song.id);
  if (!song || typeof song !== 'object') { err(tag + ': 不是物件'); continue; }
  if (songIds.has(song.id)) err(tag + ': id 重複');
  songIds.add(song.id);

  for (const k of ['id', 'title', 'origin', 'source', 'sourceNote', 'gloss']) {
    if (typeof song[k] !== 'string' || !song[k].trim()) err(tag + ': 欄位 ' + k + ' 缺少或為空');
  }
  if (song.source !== '傳統' && song.source !== '示範仿作') err(tag + ': source 必須是「傳統」或「示範仿作」，得到 ' + song.source);
  stats.bySource[song.source] = (stats.bySource[song.source] || 0) + 1;

  // 句與字
  let linesOk = true;
  if (!Array.isArray(song.lines) || song.lines.length !== 4) {
    err(tag + ': lines 應有 4 句，得到 ' + (song.lines && song.lines.length));
    linesOk = false;
  } else {
    song.lines.forEach((ln, li) => {
      if (!Array.isArray(ln) || ln.length !== 7) {
        err(tag + ' L' + li + ': 應有 7 字，得到 ' + (ln && ln.length));
        linesOk = false;
        return;
      }
      ln.forEach((c, ci) => {
        const where = tag + ' L' + li + '[' + ci + ']';
        if (!c || typeof c !== 'object') { err(where + ': 不是物件'); return; }
        if (typeof c.han !== 'string' || Array.from(c.han).length !== 1) err(where + ': han 必須是單一漢字，得到 ' + JSON.stringify(c.han));
        if (typeof c.tailo !== 'string' || !tailo.isValid(c.tailo)) err(where + ': 台羅不合法 ' + JSON.stringify(c.tailo));
        else if (tailo.syllables(c.tailo).length !== 1) err(where + ': 台羅應為單一音節，得到 ' + c.tailo);
      });
    });
  }

  // 押韻
  const rhymeLines = Array.isArray(song.rhymeLines) ? song.rhymeLines : [];
  if (!Array.isArray(song.rhymeLines) || rhymeLines.length < 2) err(tag + ': rhymeLines 至少要有 2 行');
  if (rhymeLines.some((li) => !Number.isInteger(li) || li < 0 || li > 3)) err(tag + ': rhymeLines 含不合法行號 ' + JSON.stringify(rhymeLines));
  if (new Set(rhymeLines).size !== rhymeLines.length) err(tag + ': rhymeLines 有重複行號');
  if (linesOk) {
    const keyOf = (li) => tailo.rhymeKey(song.lines[li][6].tailo);
    const keys = rhymeLines.filter((li) => Number.isInteger(li) && li >= 0 && li < 4).map(keyOf);
    if (keys.some((k) => k === null)) err(tag + ': 押韻行末字台羅不合法');
    else if (new Set(keys).size > 1) err(tag + ': rhymeLines 韻腳不一致：' + rhymeLines.map((li, i) => 'L' + li + '=' + keys[i]).join(' / '));
    // 提示：不在 rhymeLines 卻其實押韻的行
    for (let li = 0; li < 4; li++) {
      if (!rhymeLines.includes(li) && keys.length && keyOf(li) === keys[0]) warn(tag + ': L' + li + ' 其實與押韻行同韻（' + keys[0] + '），可考慮納入 rhymeLines');
    }
  }

  // 挖空模板
  if (!Array.isArray(song.templates) || song.templates.length < 2 || song.templates.length > 3) {
    err(tag + ': templates 應有 2–3 組，得到 ' + (song.templates && song.templates.length));
  } else {
    let rhymeTemplates = 0;
    song.templates.forEach((tpl, ti) => {
      const ttag = tag + ' T' + ti;
      if (!Array.isArray(tpl) || tpl.length === 0) { err(ttag + ': 不是非空陣列'); return; }
      const covered = [new Set(), new Set(), new Set(), new Set()];
      let hasRhyme = false;
      tpl.forEach((s, si) => {
        const stag = ttag + ' S' + si;
        if (!s || typeof s !== 'object') { err(stag + ': 不是物件'); return; }
        let ok = true;
        if (!Number.isInteger(s.line) || s.line < 0 || s.line > 3) { err(stag + ': line 超出 0–3：' + s.line); ok = false; }
        if (!Number.isInteger(s.start) || s.start < 0 || s.start > 6) { err(stag + ': start 超出 0–6：' + s.start); ok = false; }
        if (s.len !== 1 && s.len !== 2) { err(stag + ': len 必須是 1 或 2：' + s.len); ok = false; }
        if (s.rhyme !== undefined && s.rhyme !== true) { err(stag + ': rhyme 只能是 true 或省略：' + JSON.stringify(s.rhyme)); }
        for (const k of Object.keys(s)) if (!['line', 'start', 'len', 'rhyme'].includes(k)) err(stag + ': 多餘欄位 ' + k);
        if (!ok) return;
        if (s.start + s.len > 7) { err(stag + ': start+len 超過 7'); return; }
        for (let k = s.start; k < s.start + s.len; k++) {
          if (covered[s.line].has(k)) err(stag + ': 與同組其他 slot 重疊於 L' + s.line + '[' + k + ']');
          covered[s.line].add(k);
        }
        const isRhymeLine = rhymeLines.includes(s.line);
        const coversLast = s.start + s.len - 1 === 6;
        if (isRhymeLine && coversLast && s.rhyme !== true) err(stag + ': 覆蓋押韻行 L' + s.line + ' 末字卻未標 rhyme:true');
        if (s.rhyme === true && !(isRhymeLine && coversLast)) err(stag + ': 標了 rhyme:true 但未覆蓋押韻行末字');
        if (s.rhyme === true) { hasRhyme = true; stats.rhymeSlots++; }
        if (s.len === 1) stats.len1++; else stats.len2++;
      });
      covered.forEach((set, li) => {
        if (7 - set.size < 3) err(ttag + ': L' + li + ' 只剩 ' + (7 - set.size) + ' 個原字（至少要 3 個）');
      });
      if (hasRhyme) rhymeTemplates++;
    });
    if (rhymeTemplates > 1) err(tag + ': 有 ' + rhymeTemplates + ' 組 template 含 rhyme slot（最多 1 組）');
  }

  // 測驗
  checkQuiz(tag, song.quiz);
}

function checkQuiz(tag, quiz) {
  if (!quiz || typeof quiz !== 'object' || Array.isArray(quiz)) { err(tag + ': 缺少 quiz'); return; }
  for (const k of ['persona', 'tagline', 'desc', 'why']) {
    if (typeof quiz[k] !== 'string' || !quiz[k].trim()) err(tag + ': quiz.' + k + ' 缺少或為空');
  }
  const optionIds = {};
  for (const q of QUESTIONS) optionIds[q.id] = q.options.map((o) => o.id);
  const qids = Object.keys(optionIds);
  const fit = quiz.fit;
  if (!fit || typeof fit !== 'object' || Array.isArray(fit)) {
    err(tag + ': quiz.fit 缺少');
  } else {
    for (const k of Object.keys(fit)) if (!qids.includes(k)) err(tag + ': quiz.fit 多餘題目 ' + k);
    for (const q of qids) {
      if (!Object.prototype.hasOwnProperty.call(fit, q)) err(tag + ': quiz.fit 缺少題目 ' + q);
      else if (!optionIds[q].includes(fit[q])) err(tag + ': quiz.fit.' + q + ' 不是合法選項：' + JSON.stringify(fit[q]));
    }
  }
  if (quiz.near === undefined) return;
  if (!quiz.near || typeof quiz.near !== 'object' || Array.isArray(quiz.near)) { err(tag + ': quiz.near 必須是物件'); return; }
  for (const [q, list] of Object.entries(quiz.near)) {
    if (!qids.includes(q)) { err(tag + ': quiz.near 多餘題目 ' + q); continue; }
    if (!Array.isArray(list)) { err(tag + ': quiz.near.' + q + ' 必須是陣列'); continue; }
    if (new Set(list).size !== list.length) err(tag + ': quiz.near.' + q + ' 有重複選項');
    for (const o of list) {
      if (!optionIds[q].includes(o)) err(tag + ': quiz.near.' + q + ' 不是合法選項：' + JSON.stringify(o));
      else if (fit && o === fit[q]) err(tag + ': quiz.near.' + q + ' 與 fit 相同：' + o);
    }
  }
}

/* ---------------- 預設詞 ---------------- */
if (presets.length < 30) err('預設詞至少 30 個，得到 ' + presets.length);
const wordIds = new Set();
const wordTws = new Set();
presets.forEach((w, i) => {
  const tag = 'preset[' + i + '] ' + (w && w.id);
  if (!w || typeof w !== 'object') { err(tag + ': 不是物件'); return; }
  if (typeof w.id !== 'string' || !w.id) err(tag + ': id 缺少');
  if (wordIds.has(w.id)) err(tag + ': id 重複');
  wordIds.add(w.id);
  if (wordTws.has(w.tw)) err(tag + ': tw 重複 ' + JSON.stringify(w.tw));
  wordTws.add(w.tw);
  if (typeof w.input !== 'string' || !w.input) err(tag + ': input 缺少');
  const twLen = typeof w.tw === 'string' ? Array.from(w.tw).length : 0;
  if (twLen < 1 || twLen > 2) err(tag + ': tw 必須 1–2 字，得到 ' + JSON.stringify(w.tw));
  if (typeof w.tailo !== 'string' || !tailo.isValid(w.tailo)) { err(tag + ': tailo 不合法 ' + JSON.stringify(w.tailo)); return; }
  const syls = tailo.syllables(w.tailo);
  if (syls.length !== twLen) err(tag + ': 音節數 ' + syls.length + ' 與字數 ' + twLen + ' 不符');
  if (!Array.isArray(w.chars) || w.chars.length !== syls.length) err(tag + ': chars 長度 ' + (w.chars && w.chars.length) + ' 與音節數 ' + syls.length + ' 不符');
  else {
    const hans = Array.from(w.tw);
    w.chars.forEach((c, ci) => {
      if (!c || c.han !== hans[ci]) err(tag + ': chars[' + ci + '].han 與 tw 不符');
      if (!c || typeof c.tailo !== 'string' || !tailo.isValid(c.tailo)) err(tag + ': chars[' + ci + '].tailo 不合法');
      else if (tailo.normalize(c.tailo) !== syls[ci]) err(tag + ': chars[' + ci + '].tailo ' + c.tailo + ' 與 tailo 音節 ' + syls[ci] + ' 不符');
    });
  }
  if (w.source !== 'preset') err(tag + ': source 應為 preset');
  if (typeof w.createdAt !== 'number') err(tag + ': createdAt 應為數字');
});

/* ---------------- 報告 ---------------- */
console.log('歌曲 ' + songs.length + ' 首（' + Object.keys(stats.bySource).map((k) => k + ' ' + stats.bySource[k]).join('、') + '）；預設詞 ' + presets.length + ' 個');
console.log('slot 統計：len1 ' + stats.len1 + '、len2 ' + stats.len2 + '、rhyme slot ' + stats.rhymeSlots);
for (const w of warnings) console.log('提示: ' + w);
if (errors.length) {
  for (const e of errors) console.log('錯誤: ' + e);
  console.log('FAIL: ' + errors.length + ' 項違規');
  process.exit(1);
}
console.log('OK: all checks passed');
