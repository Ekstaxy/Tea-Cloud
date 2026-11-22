/*
 * XB.engine 單元測試（node:test）
 * 執行：node --test test/engine.test.js
 *
 * 這裡用自己的三首歌與一批字詞當測試資料，不依賴 js/songs.js。
 * 無預組字元的聲調（第 8 聲 U+030D、n 上的長音符 U+0304）以跳脫碼寫出，避免編輯器自動重組。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const tailo = require(path.join(__dirname, '..', 'js', 'tailo.js'));
const engine = require(path.join(__dirname, '..', 'js', 'engine.js'));

/* ------------------------------------------------------------------ */
/* 測試資料                                                             */
/* ------------------------------------------------------------------ */

function line(hanStr, tailoStr) {
  const hans = Array.from(hanStr);
  const tls = tailoStr.trim().split(/\s+/);
  if (hans.length !== 7 || tls.length !== 7) throw new Error('測試資料必須七字七音節：' + hanStr);
  return hans.map((han, i) => ({ han, tailo: tls[i] }));
}

function word(id, input, tw, tl, extra) {
  const hans = Array.from(tw);
  const syls = typeof tl === 'string' ? tl.split('-') : [];
  const w = {
    id,
    input,
    tw,
    tailo: tl,
    chars: syls.length === hans.length ? hans.map((han, i) => ({ han, tailo: syls[i] })) : undefined,
    source: 'audience',
    createdAt: 1,
  };
  return Object.assign(w, extra || {});
}

const SONG_A = {
  id: 'A',
  title: '這爿望過彼爿溪',
  origin: '宜蘭縣礁溪鄉',
  source: '傳統',
  sourceNote: '測試資料',
  gloss: '隔溪望見採茶姑娘，挑逗式相褒。',
  lines: [
    line('這爿望過彼爿溪', 'tsit pîng bāng kuè hit pîng khe'),
    line('看著阿娘在挽茶', 'khuànn tio̍h a niû tī bán tê'),
    line('問你客兄討外濟', 'mn̄g lí kheh hiann thó guā tsē'),
    line('零星無算一百个', 'lân san bô sǹg tsi̍t pah ê'),
  ],
  rhymeLines: [0, 1, 2, 3],
  templates: [
    [{ line: 1, start: 2, len: 2 }, { line: 2, start: 2, len: 2 }], // 阿娘→X、客兄→Y
    [{ line: 1, start: 2, len: 2 }, { line: 1, start: 5, len: 2, rhyme: true }], // 看著 X 在 Y（押韻位）
    [{ line: 3, start: 0, len: 2 }, { line: 0, start: 0, len: 1 }], // 零星→X、這→Y
  ],
};

const SONG_B = {
  id: 'B',
  title: '挽茶查某上艱苦',
  origin: '宜蘭縣礁溪鄉',
  source: '傳統',
  sourceNote: '測試資料',
  gloss: '採茶女子辛苦，曬得又黑又累。',
  lines: [
    line('挽茶查某上艱苦', 'bán tê tsa bóo siōng kan khóo'),
    line('面肉白白曝甲烏', 'bīn bah pe̍h pe̍h pha̍k kah oo'),
    line('跤骿曝日面向土', 'kha phiann pha̍k ji̍t bīn ǹg thôo'),
    line('天光挽甲透暗烏', 'thinn kng bán kah thàu àm oo'),
  ],
  rhymeLines: [0, 1, 2, 3],
  templates: [
    [{ line: 0, start: 0, len: 2 }, { line: 0, start: 2, len: 2 }], // 挽茶→X、查某→Y
    [{ line: 0, start: 1, len: 1 }, { line: 3, start: 0, len: 2 }], // 茶→X、天光→Y
    [{ line: 0, start: 2, len: 2 }, { line: 2, start: 6, len: 1, rhyme: true }], // 查某→X、土→押韻字
  ],
};

const SONG_C = {
  id: 'C',
  title: '挽茶一字毋通學',
  origin: '宜蘭縣礁溪鄉',
  source: '傳統',
  sourceNote: '測試資料',
  gloss: '勸人別學採茶，回來只想與情郎相好。',
  lines: [
    line('挽茶一字毋通學', 'bán tê tsi̍t jī m̄ thang o̍h'),
    line('吹風曝日變老婆', 'tshue hong pha̍k ji̍t piàn lāu pô'),
    line('轉來想欲佮君好', 'tńg lâi siūnn beh kah kun hó'),
    line('毋通變心看咱無', 'm̄ thang piàn sim khuànn lán bô'),
  ],
  rhymeLines: [1, 2, 3], // 首句「學」不入韻
  templates: [
    [{ line: 0, start: 0, len: 2 }, { line: 1, start: 0, len: 2 }], // 只有兩字空格
    [{ line: 1, start: 0, len: 2 }, { line: 1, start: 2, len: 2 }],
  ],
};

const SONGS = [SONG_A, SONG_B, SONG_C];

// 正常字詞（6–9 個）
const W_SUI = word('w1', '漂亮', '媠', 'suí');
const W_TESUANN = word('w2', '茶山', '茶山', 'tê-suann');
const W_GUEHNIU = word('w3', '月亮', '月娘', 'gue̍h-niû');
const W_AHIANN = word('w4', '哥哥', '阿兄', 'a-hiann');
const W_KHE = word('w5', '溪', '溪', 'khe'); // 與歌 A（e 韻）押韻
const W_OO = word('w6', '黑', '烏', 'oo'); // 與歌 B（oo 韻）押韻
const W_JITTHAU = word('w7', '太陽', '日頭', 'ji̍t-thâu');
const W_PHANG = word('w8', '香', '芳', 'phang');
const W_LIMTE = word('w9', '喝茶', '啉茶', 'lim-tê'); // 兩字、與歌 A 押韻
const WORDS = [W_SUI, W_TESUANN, W_GUEHNIU, W_AHIANN, W_KHE, W_OO, W_JITTHAU, W_PHANG, W_LIMTE];

// 邊界字詞
const E_LEN3 = word('e1', '明天', '明仔載', 'bîn-á-tsài'); // 三字：必須被忽略
const E_NOTAILO = { id: 'e2', input: '雲', tw: '雲', source: 'audience', createdAt: 2 }; // 沒有台羅、沒有 chars
const E_DUPTW = word('e3', '茶山', '茶山', 'tê-suann'); // 與 w2 同 tw
const E_CHARSONLY = { id: 'e4', input: '風', tw: '風', chars: [{ han: '風', tailo: 'hong' }], source: 'audience', createdAt: 3 };
const EDGE = [E_LEN3, E_NOTAILO, E_DUPTW, E_CHARSONLY];

/* ------------------------------------------------------------------ */
/* 小工具                                                               */
/* ------------------------------------------------------------------ */

function assertShape(r) {
  assert.ok(r && typeof r === 'object', '結果應為物件');
  assert.equal(r.lines.length, 4, '必須四句');
  for (const l of r.lines) {
    assert.equal(l.length, 7, '每句必須七字');
    for (const e of l) assert.ok(typeof e.han === 'string' && e.han, '每字必有漢字');
  }
  assert.ok(Array.isArray(r.slots));
  assert.ok(Array.isArray(r.usedWordIds));
  assert.equal(typeof r.rhymeOk, 'boolean');
}

function hanOfWord(r, id) {
  let s = '';
  for (const l of r.lines) for (const e of l) if (e.wordId === id) s += e.han;
  return s;
}

function originalLastChar(song, lineIdx) {
  return song.lines[lineIdx][6];
}

/* ------------------------------------------------------------------ */
/* 測試                                                                 */
/* ------------------------------------------------------------------ */

test('模組載入：require 與 globalThis.XB.engine 指向同一個 api', () => {
  assert.equal(typeof engine, 'object');
  assert.equal(globalThis.XB.engine, engine);
  for (const fn of [
    'wordLen', 'songRhymeKey', 'isRhymeCritical', 'digRandom', 'candidates',
    'compose', 'validate', 'render', 'describe', 'mulberry32',
  ]) {
    assert.equal(typeof engine[fn], 'function', fn + ' 應為函式');
  }
});

test('測試資料本身：每首歌的台羅皆合法、押韻行皆押韻', () => {
  for (const song of SONGS) {
    for (const l of song.lines) for (const e of l) assert.ok(tailo.isValid(e.tailo), e.han + ' ' + e.tailo);
    const keys = song.rhymeLines.map((i) => tailo.rhymeKey(song.lines[i][6].tailo));
    assert.ok(keys.every((k) => k === keys[0]), song.title + ' 押韻行應押韻：' + keys.join(','));
  }
  for (const w of WORDS) assert.ok(tailo.isValid(w.tailo), w.tw);
});

test('mulberry32：同種子序列相同、不同種子不同、值落在 [0, 1)', () => {
  const a = engine.mulberry32(42);
  const b = engine.mulberry32(42);
  const c = engine.mulberry32(43);
  const sa = [a(), a(), a()];
  const sb = [b(), b(), b()];
  const sc = [c(), c(), c()];
  assert.deepEqual(sa, sb);
  assert.notDeepEqual(sa, sc);
  for (const v of sa) assert.ok(v >= 0 && v < 1);
});

test('wordLen：依 tw 字數；非字詞回傳 0', () => {
  assert.equal(engine.wordLen(W_SUI), 1);
  assert.equal(engine.wordLen(W_TESUANN), 2);
  assert.equal(engine.wordLen(E_LEN3), 3);
  assert.equal(engine.wordLen({ tw: '' }), 0);
  assert.equal(engine.wordLen(null), 0);
  assert.equal(engine.wordLen({ id: 'x' }), 0);
});

test('songRhymeKey：取第一個押韻行最後一字的韻母', () => {
  assert.equal(engine.songRhymeKey(SONG_A), 'e');
  assert.equal(engine.songRhymeKey(SONG_B), 'oo');
  assert.equal(engine.songRhymeKey(SONG_C), 'o');
  // 缺 rhymeLines 時視為一、二、四句押韻
  const noRl = Object.assign({}, SONG_A, { rhymeLines: undefined });
  assert.equal(engine.songRhymeKey(noRl), 'e');
  // 台羅不合法 → null
  const broken = Object.assign({}, SONG_A, {
    lines: SONG_A.lines.map((l, i) => (i === 0 ? l.map((e, j) => (j === 6 ? { han: e.han, tailo: 'xyz' } : e)) : l)),
  });
  assert.equal(engine.songRhymeKey(broken), null);
  assert.equal(engine.songRhymeKey(null), null);
  assert.equal(engine.songRhymeKey({ id: 'x', lines: [] }), null);
});

test('isRhymeCritical：區間覆蓋到押韻行最後一字才算', () => {
  assert.equal(engine.isRhymeCritical(SONG_A, 0, 6, 1), true);
  assert.equal(engine.isRhymeCritical(SONG_A, 0, 5, 2), true);
  assert.equal(engine.isRhymeCritical(SONG_A, 0, 4, 2), false);
  assert.equal(engine.isRhymeCritical(SONG_A, 0, 0, 2), false);
  // 歌 C 首句不入韻
  assert.equal(engine.isRhymeCritical(SONG_C, 0, 6, 1), false);
  assert.equal(engine.isRhymeCritical(SONG_C, 1, 6, 1), true);
  assert.equal(engine.isRhymeCritical(SONG_C, 3, 5, 2), true);
});

test('digRandom：不重疊、不碰押韻位、每句至少保留三字、保證 requiredLen', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const rng = engine.mulberry32(seed);
    const song = SONGS[seed % 3];
    const requiredLen = seed % 4 === 0 ? null : seed % 2 === 0 ? 2 : 1;
    const count = 1 + (seed % 5);
    const slots = engine.digRandom(song, rng, { count, requiredLen });
    assert.ok(slots.length >= 1 && slots.length <= count, '數量應在 1..count');
    if (requiredLen !== null) {
      assert.ok(slots.some((s) => s.len === requiredLen), '必須有 requiredLen 的空格');
    }
    const dug = [0, 0, 0, 0];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      assert.ok(s.len === 1 || s.len === 2);
      assert.ok(s.start >= 0 && s.start + s.len <= 7);
      assert.equal(engine.isRhymeCritical(song, s.line, s.start, s.len), false, '不可碰押韻位');
      assert.notEqual(s.rhyme, true);
      dug[s.line] += s.len;
      for (let j = i + 1; j < slots.length; j++) {
        const t = slots[j];
        const overlap = s.line === t.line && s.start < t.start + t.len && t.start < s.start + s.len;
        assert.equal(overlap, false, '空格不可重疊');
      }
      if (i > 0) {
        const p = slots[i - 1];
        assert.ok(p.line < s.line || (p.line === s.line && p.start < s.start), '應依 line、start 排序');
      }
    }
    for (const d of dug) assert.ok(d <= 4, '每句至少保留三個原字');
  }
  // lengths 只允許 1 時，requiredLen 2 仍保證存在，其餘皆為 1
  const only1 = engine.digRandom(SONG_A, engine.mulberry32(7), { count: 4, lengths: [1], requiredLen: 2 });
  assert.equal(only1.filter((s) => s.len === 2).length, 1);
  assert.ok(only1.length >= 1);
  // avoidRhyme false 時可能挖到押韻位，而且會標 rhyme: true
  let sawRhyme = false;
  for (let seed = 1; seed <= 100 && !sawRhyme; seed++) {
    const slots = engine.digRandom(SONG_A, engine.mulberry32(seed), { count: 6, avoidRhyme: false });
    for (const s of slots) {
      if (engine.isRhymeCritical(SONG_A, s.line, s.start, s.len)) {
        assert.equal(s.rhyme, true);
        sawRhyme = true;
      }
    }
  }
  assert.ok(sawRhyme, 'avoidRhyme false 應偶爾挖到押韻位');
  // 不合法歌曲 → []
  assert.deepEqual(engine.digRandom(null, Math.random), []);
  assert.deepEqual(engine.digRandom({ id: 'x', lines: [] }, Math.random), []);
});

test('candidates：長度相符；押韻位只收押韻的詞', () => {
  // 烏 oo（一字）：A 模板 2 的「這」、B 模板 1 的「茶」、B 模板 2 的押韻位「土」
  const cOo = engine.candidates({ songs: SONGS, words: WORDS, mustUseId: 'w6' });
  assert.deepEqual(
    cOo.map((c) => c.songId + '/' + c.templateIndex + '/' + c.slotIndex).sort(),
    ['A/2/1', 'B/1/0', 'B/2/1']
  );
  // 溪 khe（一字，e 韻）：B 的押韻位（oo）不收
  const cKhe = engine.candidates({ songs: SONGS, words: WORDS, mustUseId: 'w5' });
  assert.deepEqual(
    cKhe.map((c) => c.songId + '/' + c.templateIndex + '/' + c.slotIndex).sort(),
    ['A/2/1', 'B/1/0']
  );
  // 茶山（兩字，ann 韻）：所有兩字非押韻位 12 個，A 模板 1 的押韻位不收
  const cTs = engine.candidates({ songs: SONGS, words: WORDS, mustUseId: 'w2' });
  assert.equal(cTs.length, 12);
  assert.ok(!cTs.some((c) => c.songId === 'A' && c.templateIndex === 1 && c.slotIndex === 1));
  // 啉茶（兩字，e 韻）：多了 A 模板 1 的押韻位 → 13 個
  const cLt = engine.candidates({ songs: SONGS, words: WORDS, mustUseId: 'w9' });
  assert.equal(cLt.length, 13);
  assert.ok(cLt.some((c) => c.songId === 'A' && c.templateIndex === 1 && c.slotIndex === 1));
  // 三字詞、不存在的 id、沒有 mustUseId → []
  assert.deepEqual(engine.candidates({ songs: SONGS, words: WORDS.concat(EDGE), mustUseId: 'e1' }), []);
  assert.deepEqual(engine.candidates({ songs: SONGS, words: WORDS, mustUseId: 'nope' }), []);
  assert.deepEqual(engine.candidates({ songs: SONGS, words: WORDS }), []);
  assert.deepEqual(engine.candidates(), []);
  // 沒有台羅的詞仍可進非押韻位，但不能進押韻位
  const cNo = engine.candidates({ songs: SONGS, words: EDGE, mustUseId: 'e2' });
  assert.ok(cNo.length > 0);
  assert.ok(cNo.every((c) => !(c.songId === 'B' && c.templateIndex === 2 && c.slotIndex === 1)));
});

test('compose：300 組種子、隨機字詞集合，形式恆為 7×4、mustUse 必出現、不重複、不破韻', () => {
  let sawEmptyWords = false;
  let sawNoTailo = false;
  let sawRandomMode = false;
  for (let seed = 1; seed <= 300; seed++) {
    const r0 = engine.mulberry32(seed * 31 + 7);
    // 隨機抽字詞子集合，混入邊界字詞；偶爾整個清空
    let words = [];
    if (r0() > 0.08) {
      words = WORDS.filter(() => r0() < 0.6).concat(EDGE.filter(() => r0() < 0.5));
      // 洗牌
      for (let i = words.length - 1; i > 0; i--) {
        const j = Math.floor(r0() * (i + 1));
        [words[i], words[j]] = [words[j], words[i]];
      }
    }
    if (!words.length) sawEmptyWords = true;
    const usable = words.filter((w) => w.id && (engine.wordLen(w) === 1 || engine.wordLen(w) === 2));
    const mustUse = usable.length && r0() > 0.15 ? usable[Math.floor(r0() * usable.length)] : null;
    const mode = r0() < 0.3 ? 'random' : 'template';
    if (mode === 'random') sawRandomMode = true;

    const r = engine.compose({
      songs: SONGS,
      words,
      mustUseId: mustUse ? mustUse.id : null,
      rng: engine.mulberry32(seed),
      mode,
    });
    assertShape(r);
    const song = SONGS.find((s) => s.id === r.songId);
    assert.ok(song, '結果應指向一首存在的歌');

    // 檢核通過
    const v = engine.validate(r, SONGS, words);
    assert.deepEqual(v.errors, [], 'seed ' + seed + ': ' + v.errors.join('; '));
    assert.equal(v.ok, true);
    assert.equal(r.rhymeOk, true, 'seed ' + seed + ' 押韻行應仍押韻');
    assert.equal(r.rhymeKey, engine.songRhymeKey(song));

    // mustUse 必出現，且漢字就是它的 tw
    if (mustUse) {
      assert.equal(r.mustUseId, mustUse.id);
      assert.ok(r.usedWordIds.includes(mustUse.id), 'seed ' + seed + ' mustUse 應被使用');
      assert.equal(hanOfWord(r, mustUse.id), mustUse.tw);
      if (mustUse.id === 'e2') sawNoTailo = true;
    } else {
      assert.equal(r.mustUseId, null);
    }

    // 不重複：同 id、同 tw 都不可出現兩次；三字詞永不出現
    const ids = r.slots.filter((s) => s.wordId).map((s) => s.wordId);
    assert.equal(new Set(ids).size, ids.length, '同一個詞不可用兩次');
    const tws = ids.map((id) => words.find((w) => w.id === id).tw);
    assert.equal(new Set(tws).size, tws.length, '同 tw 的詞不可用兩次');
    assert.ok(!ids.includes('e1'), '三字詞必須被忽略');
    assert.deepEqual(ids, r.usedWordIds);

    // 每個空格：填入的詞字數相符；押韻位的詞必押韻；沒填的保留原字
    for (const s of r.slots) {
      if (s.wordId) {
        const w = words.find((x) => x.id === s.wordId);
        assert.equal(engine.wordLen(w), s.len);
        if (s.rhyme) assert.ok(tailo.rhymes(w.tailo, engine.songRhymeKey(song)), '押韻位只收押韻的詞');
        for (let k = 0; k < s.len; k++) assert.equal(r.lines[s.line][s.start + k].wordId, s.wordId);
      } else {
        for (let k = 0; k < s.len; k++) {
          const e = r.lines[s.line][s.start + k];
          assert.equal(e.han, song.lines[s.line][s.start + k].han);
          assert.equal(e.wordId, undefined);
        }
      }
    }
    // 空格以外的字全是原字
    const covered = r.lines.map(() => new Array(7).fill(false));
    for (const s of r.slots) for (let k = 0; k < s.len; k++) covered[s.line][s.start + k] = true;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 7; j++) {
        if (!covered[i][j]) {
          assert.equal(r.lines[i][j].han, song.lines[i][j].han);
          assert.equal(r.lines[i][j].tailo, song.lines[i][j].tailo);
        }
      }
    }
    // 'random' 模式一定是隨機挖空
    if (mode === 'random') assert.equal(r.templateIndex, -1);
  }
  assert.ok(sawEmptyWords, '抽樣應包含空字詞清單');
  assert.ok(sawNoTailo, '抽樣應包含以無台羅的詞為 mustUse');
  assert.ok(sawRandomMode);
});

test('compose：押韻位沒有押韻的詞時保留原字，押韻行仍押韻', () => {
  // 只給不押 e 韻的兩字詞，強制用歌 A 模板 1（第二個空格是押韻位「挽茶」）
  const words = [W_TESUANN, W_GUEHNIU, W_AHIANN, W_JITTHAU];
  for (let seed = 1; seed <= 20; seed++) {
    const r = engine.compose({
      songs: SONGS,
      words,
      mustUseId: 'w2',
      rng: engine.mulberry32(seed),
      picks: { songId: 'A', templateIndex: 1, assignments: { 0: 'w2' } },
    });
    assertShape(r);
    assert.equal(r.songId, 'A');
    assert.equal(r.templateIndex, 1);
    assert.equal(r.slots[0].wordId, 'w2');
    assert.equal(r.slots[1].rhyme, true);
    assert.equal(r.slots[1].wordId, null, '沒有押韻的詞 → 押韻位保留原字');
    assert.equal(r.lines[1][5].han, '挽');
    assert.equal(r.lines[1][6].han, '茶');
    assert.equal(r.lines[1][6].tailo, 'tê');
    assert.equal(r.rhymeOk, true);
    assert.equal(r.rhymeKey, 'e');
    assert.equal(engine.render(r).han[1], '看著茶山在挽茶');
  }
  // 有押韻的詞（啉茶 lim-tê）時押韻位就會被換掉，而且仍押韻
  let swapped = false;
  for (let seed = 1; seed <= 20; seed++) {
    const r = engine.compose({
      songs: SONGS,
      words: words.concat([W_LIMTE]),
      mustUseId: 'w2',
      rng: engine.mulberry32(seed),
      picks: { songId: 'A', templateIndex: 1, assignments: { 0: 'w2' } },
    });
    if (r.slots[1].wordId === 'w9') {
      swapped = true;
      assert.equal(engine.render(r).han[1], '看著茶山在啉茶');
    }
    assert.equal(r.rhymeOk, true);
  }
  assert.ok(swapped, '唯一押韻的兩字詞應被填進押韻位');
  // 隨機模板模式下，不論抽到哪個含押韻位的模板，押韻行都還押韻
  for (let seed = 1; seed <= 100; seed++) {
    const r = engine.compose({ songs: SONGS, words, mustUseId: 'w3', rng: engine.mulberry32(seed) });
    assert.equal(r.rhymeOk, true);
    for (const s of r.slots) if (s.rhyme) assert.equal(s.wordId, null);
  }
});

test('compose：合法 picks 被採用', () => {
  const r = engine.compose({
    songs: SONGS,
    words: WORDS,
    mustUseId: 'w2',
    rng: engine.mulberry32(3),
    picks: { songId: 'A', templateIndex: 0, assignments: { 0: 'w2', 1: 'w3' } },
  });
  assertShape(r);
  assert.equal(r.songId, 'A');
  assert.equal(r.templateIndex, 0);
  assert.equal(r.slots[0].wordId, 'w2');
  assert.equal(r.slots[1].wordId, 'w3');
  assert.deepEqual(r.usedWordIds, ['w2', 'w3']);
  assert.equal(r.mustUseId, 'w2');
  const out = engine.render(r);
  assert.equal(out.han[1], '看著茶山在挽茶');
  assert.equal(out.han[2], '問你月娘討外濟');
  assert.equal(out.tailo[1], 'khuànn tio̍h tê-suann tī bán tê');
  assert.equal(out.tailo[2], 'mn̄g lí gue̍h-niû thó guā tsē');
  assert.equal(engine.validate(r, SONGS, WORDS).ok, true);

  // 只指派一部分：其餘空格照常隨機填（字數相符、不重複）
  const partial = engine.compose({
    songs: SONGS,
    words: WORDS,
    mustUseId: 'w2',
    rng: engine.mulberry32(5),
    picks: { songId: 'A', templateIndex: 0, assignments: { 0: 'w2' } },
  });
  assert.equal(partial.songId, 'A');
  assert.equal(partial.templateIndex, 0);
  assert.equal(partial.slots[0].wordId, 'w2');
  assert.ok(partial.slots[1].wordId && partial.slots[1].wordId !== 'w2');
  assert.equal(engine.wordLen(WORDS.find((w) => w.id === partial.slots[1].wordId)), 2);

  // 沒有 mustUse 時也可只指定歌與模板
  const noMust = engine.compose({
    songs: SONGS,
    words: WORDS,
    rng: engine.mulberry32(9),
    picks: { songId: 'B', templateIndex: 2, assignments: { 1: 'w6' } },
  });
  assert.equal(noMust.songId, 'B');
  assert.equal(noMust.templateIndex, 2);
  assert.equal(noMust.slots[1].wordId, 'w6');
  assert.equal(engine.render(noMust).han[2], '跤骿曝日面向烏');
  assert.equal(noMust.rhymeOk, true);
});

test('compose：不合法 picks 被忽略（結果與沒有 picks 時完全相同）', () => {
  const base = (seed, extra) =>
    engine.compose(Object.assign({ songs: SONGS, words: WORDS.concat(EDGE), mustUseId: 'w2', rng: engine.mulberry32(seed) }, extra || {}));
  const bad = [
    { songId: 'A', templateIndex: 0, assignments: { 0: 'w1' } }, // 一字詞放兩字空格、且無 mustUse
    { songId: 'A', templateIndex: 0, assignments: { 0: 'w2', 1: 'w1' } }, // 字數不符
    { songId: 'A', templateIndex: 1, assignments: { 0: 'w2', 1: 'w3' } }, // 押韻位放不押韻的詞
    { songId: 'A', templateIndex: 0, assignments: { 0: 'w3', 1: 'w4' } }, // 缺 mustUse
    { songId: 'C', templateIndex: 0, assignments: { 0: 'w2', 1: 'e3' } }, // 同 tw 的詞用兩次
    { songId: 'A', templateIndex: 0, assignments: { 0: 'w2', 1: 'w2' } }, // 同一個詞用兩次
    { songId: 'A', templateIndex: 0, assignments: { 0: 'w2', 1: 'e1' } }, // 三字詞
    { songId: 'A', templateIndex: 0, assignments: { 0: 'w2', 5: 'w3' } }, // slotIndex 超出
    { songId: 'Z', templateIndex: 0, assignments: { 0: 'w2' } }, // 歌不存在
    { songId: 'A', templateIndex: 9, assignments: { 0: 'w2' } }, // 模板不存在
    { songId: 'A', templateIndex: 0, assignments: { 0: 'nope' } }, // 詞不存在
    'garbage',
    42,
  ];
  for (let seed = 1; seed <= 5; seed++) {
    const plain = base(seed);
    for (const p of bad) {
      const r = base(seed, { picks: p });
      assert.deepEqual(r, plain, 'picks 應被忽略：' + JSON.stringify(p));
    }
  }
  // 對照：合法 picks 的確改變結果
  const good = base(1, { picks: { songId: 'C', templateIndex: 1, assignments: { 0: 'w2', 1: 'w3' } } });
  assert.equal(good.songId, 'C');
  assert.equal(good.templateIndex, 1);
  assert.equal(engine.render(good).han[1], '茶山月娘變老婆');
});

test("compose：mode 'random' 絕不碰押韻位，押韻行最後一字與原歌相同", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const must = WORDS[seed % WORDS.length];
    const r = engine.compose({
      songs: SONGS,
      words: WORDS.concat(EDGE),
      mustUseId: must.id,
      rng: engine.mulberry32(seed),
      mode: 'random',
    });
    assertShape(r);
    assert.equal(r.templateIndex, -1);
    const song = SONGS.find((s) => s.id === r.songId);
    for (const s of r.slots) {
      assert.equal(engine.isRhymeCritical(song, s.line, s.start, s.len), false);
      assert.equal(s.rhyme, false);
    }
    for (const li of song.rhymeLines) {
      const e = r.lines[li][6];
      const o = originalLastChar(song, li);
      assert.equal(e.han, o.han);
      assert.equal(e.tailo, o.tailo);
      assert.equal(e.wordId, undefined);
    }
    // 每句至少三個原字
    for (const l of r.lines) assert.ok(l.filter((e) => !e.wordId).length >= 3);
    assert.ok(r.usedWordIds.includes(must.id));
    assert.equal(hanOfWord(r, must.id), must.tw);
    assert.equal(r.rhymeOk, true);
    assert.equal(engine.validate(r, SONGS, WORDS.concat(EDGE)).ok, true);
  }
  // 沒有 mustUse 也會隨機挖空
  const r = engine.compose({ songs: SONGS, words: WORDS, rng: engine.mulberry32(1), mode: 'random' });
  assert.equal(r.templateIndex, -1);
  assert.equal(r.mustUseId, null);
});

test('compose：mustUse 放不進任何模板時改用隨機挖空，仍一定出現', () => {
  // 歌 C 的模板全是兩字空格；一字詞「媠」放不進去
  assert.deepEqual(engine.candidates({ songs: [SONG_C], words: WORDS, mustUseId: 'w1' }), []);
  for (let seed = 1; seed <= 50; seed++) {
    const r = engine.compose({ songs: [SONG_C], words: WORDS, mustUseId: 'w1', rng: engine.mulberry32(seed) });
    assertShape(r);
    assert.equal(r.songId, 'C');
    assert.equal(r.templateIndex, -1);
    assert.ok(r.usedWordIds.includes('w1'));
    assert.equal(hanOfWord(r, 'w1'), '媠');
    assert.equal(r.rhymeOk, true);
    for (const s of r.slots) assert.equal(engine.isRhymeCritical(SONG_C, s.line, s.start, s.len), false);
  }
  // 只有押韻位能放的一字詞，但不押韻 → 也要落到隨機挖空（歌 B 模板 2 的「土」位；芳 phang 不押 oo）
  const onlyRhymeSlot = Object.assign({}, SONG_B, { templates: [SONG_B.templates[2]] });
  assert.deepEqual(engine.candidates({ songs: [onlyRhymeSlot], words: WORDS, mustUseId: 'w8' }), []);
  const r = engine.compose({ songs: [onlyRhymeSlot], words: WORDS, mustUseId: 'w8', rng: engine.mulberry32(2) });
  assert.equal(r.templateIndex, -1);
  assert.ok(r.usedWordIds.includes('w8'));
  assert.equal(r.rhymeOk, true);
});

test('compose：songs 為空或不是陣列 → null；mustUseId 找不到時視同未指定', () => {
  assert.equal(engine.compose({ songs: [] }), null);
  assert.equal(engine.compose({ songs: 'x' }), null);
  assert.equal(engine.compose({ songs: null }), null);
  assert.equal(engine.compose({}), null);
  assert.equal(engine.compose(), null);
  // 全是不合法的歌也視同空
  assert.equal(engine.compose({ songs: [{ id: 'x' }, null] }), null);
  // 找不到的 mustUseId、字詞清單不是陣列、rng 不是函式：仍能組歌
  const r = engine.compose({ songs: SONGS, words: 'nope', mustUseId: 'ghost', rng: 'not a function' });
  assertShape(r);
  assert.equal(r.mustUseId, null);
  assert.deepEqual(r.usedWordIds, []);
  assert.equal(r.rhymeOk, true);
  // 三字詞當 mustUse → 忽略
  const r3 = engine.compose({ songs: SONGS, words: WORDS.concat(EDGE), mustUseId: 'e1', rng: engine.mulberry32(1) });
  assert.equal(r3.mustUseId, null);
  assert.ok(!r3.usedWordIds.includes('e1'));
});

test('compose：不同種子至少偶爾產生不同結果；同種子結果相同', () => {
  const outs = new Set();
  for (let seed = 1; seed <= 20; seed++) {
    outs.add(JSON.stringify(engine.compose({ songs: SONGS, words: WORDS, mustUseId: 'w2', rng: engine.mulberry32(seed) })));
  }
  assert.ok(outs.size > 1, '20 個種子應產生超過一種結果');
  const a = engine.compose({ songs: SONGS, words: WORDS, mustUseId: 'w2', rng: engine.mulberry32(77) });
  const b = engine.compose({ songs: SONGS, words: WORDS, mustUseId: 'w2', rng: engine.mulberry32(77) });
  assert.deepEqual(a, b);
});

test('compose：沒有台羅或只有 chars 的詞也能填進非押韻位，台羅不憑空捏造', () => {
  // 雲（無台羅）放進 B 模板 1 的「茶」位
  const r = engine.compose({
    songs: SONGS,
    words: EDGE,
    mustUseId: 'e2',
    rng: engine.mulberry32(1),
    picks: { songId: 'B', templateIndex: 1, assignments: { 0: 'e2' } },
  });
  assert.equal(r.lines[0][1].han, '雲');
  assert.equal(r.lines[0][1].tailo, '');
  assert.equal(r.lines[0][1].wordId, 'e2');
  assert.equal(r.rhymeOk, true);
  assert.equal(engine.render(r).han[0], '挽雲查某上艱苦');
  // 風（只有 chars）→ 用 chars 的台羅
  const r2 = engine.compose({
    songs: SONGS,
    words: EDGE,
    mustUseId: 'e4',
    rng: engine.mulberry32(1),
    picks: { songId: 'B', templateIndex: 1, assignments: { 0: 'e4' } },
  });
  assert.equal(r2.lines[0][1].han, '風');
  assert.equal(r2.lines[0][1].tailo, 'hong');
  // 有 tailo 但沒有 chars 的詞 → 由 charsOf 自動配對
  const noChars = { id: 'n1', input: '太陽', tw: '日頭', tailo: 'ji̍t-thâu' };
  const r3 = engine.compose({
    songs: SONGS,
    words: [noChars],
    mustUseId: 'n1',
    rng: engine.mulberry32(1),
    picks: { songId: 'A', templateIndex: 0, assignments: { 0: 'n1' } },
  });
  assert.equal(r3.lines[1][2].tailo, 'ji̍t');
  assert.equal(r3.lines[1][3].tailo, 'thâu');
});

test('validate：抓出壞掉的結果', () => {
  const good = engine.compose({
    songs: SONGS,
    words: WORDS,
    mustUseId: 'w2',
    rng: engine.mulberry32(1),
    picks: { songId: 'A', templateIndex: 0, assignments: { 0: 'w2', 1: 'w3' } },
  });
  assert.equal(engine.validate(good, SONGS, WORDS).ok, true);
  const clone = () => JSON.parse(JSON.stringify(good));

  let r = clone();
  r.lines[1].pop();
  let v = engine.validate(r, SONGS, WORDS);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes('七字')));

  r = clone();
  r.lines.pop();
  assert.ok(engine.validate(r, SONGS, WORDS).errors.some((e) => e.includes('四句')));

  r = clone();
  r.lines[0][3].han = '';
  assert.ok(engine.validate(r, SONGS, WORDS).errors.some((e) => e.includes('缺漢字')));

  r = clone();
  r.lines[0][6] = { han: '山', tailo: 'suann' }; // 破韻
  v = engine.validate(r, SONGS, WORDS);
  assert.equal(v.ok, false);
  assert.equal(v.rhymeOk, false);
  assert.ok(v.errors.some((e) => e.includes('韻腳')));

  r = clone();
  r.lines[0][6] = { han: '山', tailo: 'xyz' }; // 台羅不合法 → 不檢查押韻，但 rhymeOk 為 false
  v = engine.validate(r, SONGS, WORDS);
  assert.equal(v.ok, true);
  assert.equal(v.rhymeOk, false);
  assert.equal(v.rhymeKey, null);

  r = clone();
  r.mustUseId = 'w9'; // 宣稱必用卻沒出現
  assert.ok(engine.validate(r, SONGS, WORDS).errors.some((e) => e.includes('必填字詞')));

  r = clone();
  r.slots.push({ line: 1, start: 3, len: 2, rhyme: false, wordId: null }); // 與 slot 0 重疊
  assert.ok(engine.validate(r, SONGS, WORDS).errors.some((e) => e.includes('重疊')));

  r = clone();
  r.slots.push({ line: 1, start: 6, len: 2, rhyme: false, wordId: null }); // 超出七字
  assert.ok(engine.validate(r, SONGS, WORDS).errors.some((e) => e.includes('不合法')));

  r = clone();
  r.songId = 'Z';
  assert.ok(engine.validate(r, SONGS, WORDS).errors.some((e) => e.includes('找不到')));

  assert.equal(engine.validate(null, SONGS, WORDS).ok, false);
});

test('render：漢字相連、台羅以空白分隔、詞內音節以 - 連接', () => {
  const r = engine.compose({
    songs: SONGS,
    words: WORDS,
    mustUseId: 'w6',
    rng: engine.mulberry32(1),
    picks: { songId: 'B', templateIndex: 2, assignments: { 0: 'w3', 1: 'w6' } },
  });
  const out = engine.render(r);
  assert.deepEqual(out.han, ['挽茶月娘上艱苦', '面肉白白曝甲烏', '跤骿曝日面向烏', '天光挽甲透暗烏']);
  assert.equal(out.tailo[0], 'bán tê gue̍h-niû siōng kan khóo');
  assert.equal(out.tailo[2], 'kha phiann pha̍k ji̍t bīn ǹg oo');
  assert.equal(out.tailo[3], 'thinn kng bán kah thàu àm oo');
  assert.deepEqual(engine.render(null), { han: [], tailo: [] });
});

test('describe：一句話，含歌名與換入的詞', () => {
  const r = engine.compose({
    songs: SONGS,
    words: WORDS,
    mustUseId: 'w2',
    rng: engine.mulberry32(1),
    picks: { songId: 'A', templateIndex: 0, assignments: { 0: 'w2', 1: 'w3' } },
  });
  const d = engine.describe(r, SONGS, WORDS);
  assert.equal(d, '以〈這爿望過彼爿溪〉為底，換入「茶山」、「月娘」。');
  // 字詞清單找不到時從句子裡取漢字
  assert.equal(engine.describe(r, SONGS, []), '以〈這爿望過彼爿溪〉為底，換入「茶山」、「月娘」。');
  // 沒換入任何詞
  const none = engine.compose({ songs: SONGS, words: [], rng: engine.mulberry32(1), picks: { songId: 'B', templateIndex: 0 } });
  assert.equal(engine.describe(none, SONGS, []), '以〈挽茶查某上艱苦〉為底，未換入新詞。');
  // 隨機挖空會註明
  const rnd = engine.compose({ songs: [SONG_C], words: WORDS, mustUseId: 'w1', rng: engine.mulberry32(1) });
  const dr = engine.describe(rnd, SONGS, WORDS);
  assert.ok(dr.startsWith('以〈挽茶一字毋通學〉為底，隨機挖空後換入'), dr);
  assert.ok(dr.includes('「媠」'));
  assert.ok(dr.endsWith('」。'));
  // 隨機挖空但沒有任何可用字詞
  const rndNone = engine.compose({ songs: SONGS, words: [], rng: engine.mulberry32(1), mode: 'random' });
  assert.ok(/^以〈.+〉為底，隨機挖空，但未換入新詞。$/.test(engine.describe(rndNone, SONGS, [])));
  assert.equal(engine.describe(null, SONGS, WORDS), '');
});
