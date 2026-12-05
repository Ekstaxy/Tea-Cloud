/*
 * 演唱者字卡內建的六首（js/sing-songs.js，XB.singSongs）的檢查（node:test）
 * 執行：node --test test/sing-songs.test.js
 *
 *   數量與編號（B01–B06，每首四句、有角色、譯文、注釋、出處）；襯字的括號（全形對全形、半形對半形，一個括號一個字／一個音節）；
 *   每一句的台羅音節數＝字數（含襯字）－ join 的組數；襯字的位置漢字和台羅一樣；台羅每個音節都是合法的（lib/spirit/tailo-ext.js，
 *   泉腔的 ir、er 也算；不分大小寫）；字型畫不畫得出來（lib/spirit/glyphs.js）：目前只有 B06 的「𫝛」畫不出來，
 *   新出現畫不出來的字會讓這個測試失敗（要嘛換字，要嘛確認系統字型有，再加進 KNOWN_MISSING）。
 * 這個檔案只讀歌，不改歌：歌詞的勘誤另外報給負責的人。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const sing = require(path.join(ROOT, 'js', 'sing-songs.js'));
const tailoExt = require(path.join(ROOT, 'lib', 'spirit', 'tailo-ext.js'));
const glyphs = require(path.join(ROOT, 'lib', 'spirit', 'glyphs.js'));
const SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'sing-songs.js'), 'utf8');

// 網頁字型（Noto）沒有的字：會用系統的備用字型畫（存成圖時 meetCard 的 thicken 會補粗）
const KNOWN_MISSING = ['𫝛'];
const PUNCT = /[\p{P}\p{S}\s]/u;

/** 一句漢字 → [{ ch, pad }]（括號不算字，括號裡的是襯字；標點不算） */
function hanTokens(han) {
  const out = [];
  let pad = false;
  for (const c of Array.from(han)) {
    if (c === '（') { assert.ok(!pad, han + '：括號裡又有括號'); pad = true; continue; }
    if (c === '）') { assert.ok(pad, han + '：多一個右括號'); pad = false; continue; }
    if (PUNCT.test(c)) continue;
    out.push({ ch: c, pad });
  }
  assert.ok(!pad, han + '：括號沒有關起來');
  return out;
}
/** 一句台羅 → [{ s, pad }]（半形括號裡的是襯字的音節） */
function tlTokens(tailo) {
  const out = [];
  const re = /\(([^()]*)\)|[^\s()\-]+/g;
  let m;
  while ((m = re.exec(tailo))) {
    if (m[1] != null) {
      const inner = m[1].split(/[\s-]+/).filter(Boolean);
      assert.equal(inner.length, 1, tailo + '：一個括號一個音節');
      out.push({ s: inner[0], pad: true });
    } else out.push({ s: m[0], pad: false });
  }
  return out;
}

test('六首：B01–B06、順序對、每首四句，欄位齊全', () => {
  assert.equal(sing.SONGS.length, 6);
  assert.deepEqual(sing.SONGS.map((s) => s.id), ['book:B01', 'book:B02', 'book:B03', 'book:B04', 'book:B05', 'book:B06']);
  assert.equal(sing.BOOK, '臺灣相褒歌樂譜集');
  for (const s of sing.SONGS) {
    assert.equal(s.id, 'book:' + s.no);
    assert.equal(sing.byId(s.id), s);
    assert.ok(s.role === '妹' || s.role === '哥', s.id + ' 的角色');
    assert.ok(typeof s.title === 'string' && s.title.length >= 4, s.id + ' 的歌名');
    assert.equal(s.lines.length, 4, s.id + ' 四句');
    assert.ok(s.translation.length > 10, s.id + ' 的譯文');
    assert.ok(s.notes.length >= 1, s.id + ' 的注釋');
    for (const n of s.notes) assert.match(n, /^[^：]{1,8}：.+/, s.id + ' 的注釋寫成「詞：解釋」：' + n);
    assert.deepEqual(Object.keys(s.source).sort(), ['book', 'no', 'pages', 'part']);
    assert.equal(s.source.no, s.no);
  }
  assert.equal(sing.byId('book:B99'), null);
  // 姑娘、阿兄輪流（對唱篇）
  assert.deepEqual(sing.SONGS.map((s) => s.role), ['妹', '哥', '妹', '哥', '妹', '哥']);
  // 歌名就是第一句（不算襯字）
  for (const s of sing.SONGS) assert.equal(s.title, hanTokens(s.lines[0].han).filter((t) => !t.pad).map((t) => t.ch).join(''), s.id);
});

test('襯字：漢字用全形括號、台羅用半形括號；一個括號一個字、一個音節；位置一樣', () => {
  for (const s of sing.SONGS) {
    for (const l of s.lines) {
      assert.ok(!/[()]/.test(l.han), s.id + ' 的漢字不用半形括號：' + l.han);
      assert.ok(!/[（）]/.test(l.tailo), s.id + ' 的台羅不用全形括號：' + l.tailo);
      for (const m of l.han.matchAll(/（([^）]*)）/g)) assert.equal(Array.from(m[1]).length, 1, s.id + '：（' + m[1] + '）');
      const han = hanTokens(l.han);
      const tl = tlTokens(l.tailo);
      // 合音的兩個字算一格
      const join = new Set(l.join || []);
      const cells = [];
      for (let k = 0; k < han.length; k++) {
        if (join.has(k)) { cells.push(han[k].pad && han[k + 1].pad); k++; } else cells.push(han[k].pad);
      }
      assert.deepEqual(tl.map((t) => t.pad), cells, `${s.id}「${l.han}」襯字的位置漢字和台羅要一樣`);
    }
  }
});

test('每一句的台羅音節數＝字數（含襯字）－ join 的組數；join 照 meet-openers 的寫法', () => {
  let joins = 0;
  for (const s of sing.SONGS) {
    for (const l of s.lines) {
      const chars = hanTokens(l.han).length;
      const j = l.join || [];
      for (const k of j) {
        assert.ok(Number.isInteger(k) && k >= 0 && k < chars - 1, `${s.id} 的 join ${k}`);
        assert.ok(!j.includes(k + 1), `${s.id} 的 join 不能重疊`);
      }
      joins += j.length;
      assert.equal(tlTokens(l.tailo).length, chars - j.length, `${s.id}「${l.han}」：${l.tailo}`);
      // 字數：七字一句，加上襯字最多十個
      const plain = hanTokens(l.han).filter((t) => !t.pad).length;
      assert.ok(plain >= 7 && plain <= 8, `${s.id}「${l.han}」不算襯字 ${plain} 個字`);
      assert.ok(chars <= 10, `${s.id}「${l.han}」含襯字 ${chars} 個字`);
    }
  }
  assert.equal(joins, 1, '目前只有 B06 第一句的「今仔」合成一個音');
  assert.deepEqual(sing.byId('book:B06').lines[0].join, [1]);
});

test('台羅：每個音節都合法（標準台羅或泉腔 ir／er；書上的大寫照抄，比對時不分大小寫）', () => {
  const bad = [];
  for (const s of sing.SONGS) {
    for (const l of s.lines) {
      assert.equal(l.tailo, l.tailo.normalize('NFC'), s.id + ' 的台羅要是 NFC');
      for (const t of tlTokens(l.tailo)) {
        if (!tailoExt.syllableInfo(t.s.toLowerCase())) bad.push(`${s.id}：${t.s}`);
      }
      // 句首大寫（襯字不算）
      const first = tlTokens(l.tailo).find((t) => !t.pad);
      assert.match(first.s.normalize('NFD'), /^[A-Z]/, `${s.id}「${l.tailo}」句首大寫`);
    }
  }
  assert.deepEqual(bad, []);
});

test('字型：網頁字型畫得出來的字（畫不出來的只有已知的「𫝛」）', (t) => {
  const report = [];
  for (const s of sing.SONGS) {
    const text = [s.title, ...s.lines.map((l) => l.han + l.tailo), s.translation, ...s.notes].join('');
    const missing = glyphs.unrenderable(text);
    if (missing.length) report.push(`${s.id}：${missing.join('')}`);
    for (const ch of missing) assert.ok(KNOWN_MISSING.includes(ch), `${s.id} 有新的畫不出來的字：${ch}（U+${ch.codePointAt(0).toString(16).toUpperCase()}）`);
  }
  t.diagnostic('畫不出來的字（用系統字型）：' + (report.join('；') || '沒有'));
});

test('檔案：純 ES2020、沒有網址、沒有「AI」、不用「阿山」', () => {
  assert.doesNotMatch(SOURCE, /^\s*(import|export)\b|https?:\/\//m);
  assert.doesNotMatch(SOURCE, /\bAI\b/);
  assert.ok(!SOURCE.includes('阿山'));
  assert.equal(globalThis.XB.singSongs, sing);
});
