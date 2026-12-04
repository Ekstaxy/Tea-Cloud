'use strict';

/*
 * 手機與投影幕的字型畫不出來的字（lib/spirit/glyphs.js、glyph-ranges.json）：
 * 2026-12 試玩時 E 的開場老歌〈番薯削皮專是肉〉的「予你𬦰嶺嘛免停跤」顯示成方框。不碰網路。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const lib = (f) => require(path.join(ROOT, 'lib', 'spirit', f));
const glyphs = lib('glyphs.js');
const data = lib('data.json');

test('glyph-ranges.json：解得開、照順序、不重疊；涵蓋常用字與台語常用的擴充字（佇、囥、𠢕、𤆬）', () => {
  const t = glyphs.ranges();
  assert.ok(t.length > 1000);
  for (let k = 0; k < t.length; k += 2) {
    assert.ok(t[k] <= t[k + 1], `第 ${k / 2} 段`);
    if (k) assert.ok(t[k] > t[k - 1] + 1, `第 ${k / 2} 段和前一段重疊或相連`);
  }
  assert.equal(glyphs.meta.count, t.reduce((n, v, k) => (k % 2 ? n + v - t[k - 1] + 1 : n), 0));
  assert.ok(glyphs.renderable('予你爬嶺嘛免停跤'));
  for (const c of ['佇', '囥', '𠢕', '𤆬', 'A', 'â', '，', '「']) assert.ok(glyphs.renderable(c), c);
  for (const c of ['𬦰', '𪜶', '蟼', '', '⿰', '�']) assert.equal(glyphs.renderable(c), false, c);
  assert.deepEqual(glyphs.unrenderable('予你𬦰嶺 𬦰 蟼'), ['𬦰', '蟼'], '不重複、照順序');
  assert.ok(glyphs.renderable(' \n\t茶​'), '空白、零寬字元不算');
});

test('build-glyphs：unicode-range 合併、差值編碼解回來一樣', () => {
  const { rangesFromCss, encode } = require(path.join(ROOT, 'tools', 'build-glyphs.js'));
  const css = '@font-face{unicode-range: U+0-7F, U+4E00-4E0F;}@font-face{unicode-range: U+4E10-4E20, U+2C9B?, U+30;}';
  const merged = rangesFromCss(css);
  assert.deepEqual(merged, [[0, 0x7f], [0x4e00, 0x4e20], [0x2c9b0, 0x2c9bf]]);
  assert.deepEqual(encode(merged), [0, 0x7f, 0x4e00 - 0x80, 0x20, 0x2c9b0 - 0x4e21, 0xf]);
});

test('E 的開場老歌：每一首的歌名、歌詞、白話、地名都畫得出來；有「𬦰」的那首不在裡面；兩種口吻都還有歌', () => {
  const meet = require(path.join(ROOT, 'js', 'meet.js'));
  assert.ok(meet.OPENERS.length >= 12, '至少十二首老歌');
  for (const e of meet.OPENERS) {
    assert.ok(glyphs.renderable([e.old.title, e.old.place, e.translation, ...e.lines.map((l) => l.han + l.tailo)].join('')), e.id);
  }
  for (const id of ['song:pinglin-004', 'song:pinglin-061', 'song:sanxia-002']) assert.equal(meet.opener(id), null, id);
  assert.ok(meet.openersFor('哥').length >= 4);
  assert.ok(meet.openersFor('妹').length >= 8);
  // 地名畫不出來就改用區域（開場老歌的 old.place 也是用 shownPlace 產生的）
  assert.equal(glyphs.shownPlace(data.songs.find((s) => s.id === 'pinglin-072')), '坪林', '地名「石𥕢」畫不出來，改用區域');
});

test('build-meet-openers：清單裡有畫不出來的字的歌 → 丟錯', () => {
  const { render } = require(path.join(ROOT, 'tools', 'build-meet-openers.js'));
  const bad = [{ id: 'pinglin-004', stanza: 0, translation: '一；二；三；四' }];
  assert.throws(() => render(bad, data), /畫不出來的字「𬦰」/);
});

test('C/D 的老歌第一段、參考歌池、A/B 的參考歌、投影幕的參考歌：都畫得出來（數量照設計）', () => {
  const duet = lib('duet.js');
  const seeds = duet.seedEntries(data);
  assert.equal(seeds.length, 89);
  for (const e of seeds) assert.ok(glyphs.renderable(e.old.title + e.old.place + e.lines.map((l) => l.han).join('')), e.id);
  assert.equal(duet.loveSongs(data, null).length, 101);
  for (const s of duet.loveSongs(data, null)) assert.ok(glyphs.renderable(s.title + s.stanzas[0].map((l) => l.han).join('')), s.id);

  const filter = lib('filter.js');
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const cond = filter.conditionFrom({ self: ['溫柔', '開朗', '害羞'][i % 3], mood: ['想念', '開心', '疲累'][i % 3], identity: ['茶農', '學生'][i % 2] });
    cond.seed = 's' + i;
    for (const s of filter.candidates(data.songs, cond, { limit: 12 })) {
      seen.add(s.id);
      assert.ok(glyphs.songShown(s, 0), s.id);
    }
  }
  assert.ok(seen.size > 10);

  const central = lib('central.js');
  const pool = central.referencePool(data);
  assert.equal(pool.length, 30);
  for (const s of pool) assert.ok(glyphs.renderable(s.title + s.stanzas[central.rhymingStanza(s)].map((l) => l.han).join('')), s.id);
  assert.deepEqual(central.CENTRAL_REFERENCES.map((id) => id.replace('pinglin-', '')), ['002', '011', '074', '015', '079', '016', '044', '093']);
});

test('給精靈看的押韻表、系統指示裡沒有畫不出來的字（精靈學了會照寫）', () => {
  const prompt = lib('prompt.js');
  const duet = lib('duet.js');
  assert.deepEqual(glyphs.unrenderable(prompt.rhymeTable(data)), []);
  assert.deepEqual(glyphs.unrenderable(prompt.systemPrompt(data)), []);
  assert.deepEqual(glyphs.unrenderable(duet.duetSystemPrompt(data)), []);
});

test('精靈寫的字：歌詞、歌名、翻譯有畫不出來的字 → glyph（fatal，會修正）；茶葉、後台的詞 → glyph（不收）', () => {
  const check = lib('check.js');
  const line = (han) => ({ han, tailo: 'tsit tsit tsit tsit tsit tsit tsit', split: '' });
  const r = check.checkSong({ song: { title: '𬦰山歌', lines: [line('予你𬦰嶺嘛免停')] } }, { data, lyricsOnly: true });
  const g = r.issues.filter((i) => i.code === 'glyph');
  assert.equal(g.length, 2, '歌詞一個、歌名一個');
  assert.ok(g.every((i) => i.level === 'fatal'));
  assert.match(g[0].message, /「𬦰」在手機和投影幕上顯示不出來/);
  assert.match(g[0].message, /可以寫「爬」/);
  const c = check.checkCentral({ song: { title: '茶山', lines: [], translation: '你們𪜶' }, used: [] }, { data, offered: [] });
  assert.ok(c.issues.some((i) => i.code === 'glyph' && i.detail.field === '白話翻譯'));

  const central = lib('central.js');
  assert.equal(central.leafProblem('𪜶'), 'glyph');
  assert.equal(central.leafProblem('茶'), null);
  assert.equal(central.wordProblem('茶𬦰'), 'glyph');
});
