/*
 * XB.engine 性質測試（node:test）
 * 執行：node --test test/engine.property.test.js
 *
 * 與 engine.test.js 不同，這裡用「真實資料」：js/songs.js 的 10 首歌與全部預設詞（至少 30 個），
 * 再混入 30 個合成的觀眾字詞（一字／兩字、押各首歌韻的、台羅不合法或缺台羅的、三字的、
 * 漢字帶空白的、擴展 B 區漢字的），以固定種子跑 1000 次 compose，逐一檢查不變量。
 * 第二個測試拿各種惡意輸入轟 compose，確認它絕不丟例外。
 *
 * 無預組字元的聲調（第 8 聲 U+030D）以跳脫碼寫出，避免編輯器自動重組。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const tailo = require(path.join(__dirname, '..', 'js', 'tailo.js'));
const engine = require(path.join(__dirname, '..', 'js', 'engine.js'));
const data = require(path.join(__dirname, '..', 'js', 'songs.js'));

const SONGS = data.songs;
const PRESETS = data.presets;

/* ------------------------------------------------------------------ */
/* 合成的觀眾字詞                                                       */
/* ------------------------------------------------------------------ */

const D8 = '̍'; // 第 8 聲垂直線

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

// 每首歌的押韻鍵：s01 e、s02 oo、s03 o、s04 ui、s05 ann、s06 ai、s07 a、s08 o、s09 ing、s10 un
const AUDIENCE = [
  // 一字、押韻（每個韻各一）
  word('a01', '溪', '溪', 'khe'),
  word('a02', '黑', '烏', 'oo'),
  word('a03', '好', '好', 'hó'),
  word('a04', '漂亮', '媠', 'suí'),
  word('a05', '冷', '寒', 'kuânn'),
  word('a06', '愛', '愛', 'ài'),
  word('a07', '沙', '沙', 'sua'),
  word('a08', '清', '清', 'tshing'),
  word('a09', '君', '君', 'kun'),
  // 兩字、押韻（每個韻各一）
  word('a10', '喝茶', '啉茶', 'lim-tê'),
  word('a11', '下雨', '落雨', 'lo' + D8 + 'h-hōo'),
  word('a12', '相好', '相好', 'sio-hó'),
  word('a13', '山水', '山水', 'suann-tsuí'),
  word('a14', '下山', '落山', 'lo' + D8 + 'h-suann'),
  word('a15', '回來', '轉來', 'tńg-lâi'),
  word('a16', '唱歌', '唱歌', 'tshiùnn-kua'),
  word('a17', '清清', '清清', 'tshing-tshing'),
  word('a18', '思君', '思君', 'su-kun'),
  // 正常但不押任何一首歌的韻
  word('a19', '雪', '雪', 'seh'),
  word('a20', '月光', '月光', 'gue' + D8 + 'h-kng'),
  word('a21', '他們', '\u{2A736}', 'in'), // 𪜶（CJK 擴展 B，UTF-16 需兩個碼元）
  // 台羅不合法或缺台羅
  word('a22', '雲', '雲', 'xyz'),
  word('a23', '雨水', '雨水', 'hoo7-tsui2x'),
  word('a24', '太陽', '日頭', 'jit8thau5'), // 數字夾在中間 → 不合法
  { id: 'a25', input: '太陽', tw: '太陽', tailo: 123, source: 'audience', createdAt: 1 }, // tailo 不是字串
  { id: 'a26', input: '哥哥', tw: '阿兄 ', source: 'audience', createdAt: 1 }, // 沒台羅、沒 chars、漢字尾端有空白
  { id: 'a27', input: '月亮', tw: '月娘', chars: [{ han: '月', tailo: 'gue' + D8 + 'h' }, { han: '娘', tailo: 'niû' }], source: 'audience', createdAt: 1 }, // 只有 chars
  // 三字：必須被忽略
  word('a28', '明天', '明仔載', 'bîn-á-tsài'),
  word('a29', '好朋友', '好朋友', 'hó-pîng-iú'),
  word('a30', '一百個', '一百个', 'tsi' + D8 + 't-pah-ê'),
];

const ALL_WORDS = PRESETS.concat(AUDIENCE);

/* ------------------------------------------------------------------ */
/* 小工具                                                               */
/* ------------------------------------------------------------------ */

const HAN_NOISE_RE = /[\s​-‍⁠﻿︀-️]/g;
function cleanTw(w) {
  return w && typeof w.tw === 'string' ? w.tw.replace(HAN_NOISE_RE, '') : '';
}
function isUsable(w) {
  if (!w || typeof w !== 'object' || typeof w.id !== 'string' || !w.id) return false;
  const n = Array.from(cleanTw(w)).length;
  return n === 1 || n === 2;
}
function shuffle(arr, rng) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
function hanOfWord(r, id) {
  let s = '';
  for (const l of r.lines) for (const e of l) if (e.wordId === id) s += e.han;
  return s;
}
function overlaps(a, b) {
  return a.line === b.line && a.start < b.start + b.len && b.start < a.start + a.len;
}
/** 呼叫 fn，丟例外就讓測試失敗並附上情境 */
function noThrow(ctx, fn) {
  try {
    return fn();
  } catch (e) {
    assert.fail(ctx + '：不應丟出例外，卻丟出 ' + (e && e.stack ? e.stack : e));
    return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* 資料前提                                                             */
/* ------------------------------------------------------------------ */

test('真實資料：10 首歌四句七字、台羅皆合法、押韻行皆押韻、id 不重複；合成字詞符合設計', () => {
  assert.equal(SONGS.length, 10);
  assert.ok(PRESETS.length >= 30, '預設詞至少 30 個，得到 ' + PRESETS.length);
  assert.equal(new Set(SONGS.map((s) => s.id)).size, SONGS.length);
  for (const song of SONGS) {
    assert.equal(song.lines.length, 4, song.id);
    for (const l of song.lines) {
      assert.equal(l.length, 7, song.id);
      for (const e of l) assert.ok(tailo.isValid(e.tailo), song.id + ' ' + e.han + ' ' + e.tailo);
    }
    const keys = song.rhymeLines.map((i) => tailo.rhymeKey(song.lines[i][6].tailo));
    assert.ok(keys.every((k) => k !== null && k === keys[0]), song.id + ' 押韻行應押韻：' + keys.join(','));
    assert.equal(engine.songRhymeKey(song), keys[0]);
    // 每首歌最多一組含押韻位的模板
    const rhymeTpls = song.templates.filter((t) => t.some((s) => s.rhyme || engine.isRhymeCritical(song, s.line, s.start, s.len)));
    assert.ok(rhymeTpls.length <= 1, song.id + ' 最多一組模板含押韻位');
  }
  for (const w of PRESETS) assert.ok(tailo.isValid(w.tailo), w.tw);

  assert.equal(AUDIENCE.length, 30);
  assert.equal(new Set(ALL_WORDS.map((w) => w.id)).size, ALL_WORDS.length, 'id 不可重複');
  // 一字與兩字的押韻詞各涵蓋全部押韻鍵
  const songKeys = new Set(SONGS.map(engine.songRhymeKey));
  for (const len of [1, 2]) {
    const covered = new Set(
      AUDIENCE.filter((w) => engine.wordLen(w) === len && typeof w.tailo === 'string' && tailo.isValid(w.tailo)).map((w) => tailo.rhymeKey(w.tailo))
    );
    for (const k of songKeys) assert.ok(covered.has(k), len + ' 字詞應有押 ' + k + ' 韻的');
  }
  assert.equal(AUDIENCE.filter((w) => engine.wordLen(w) === 3).length, 3);
  assert.ok(AUDIENCE.some((w) => typeof w.tailo === 'string' && !tailo.isValid(w.tailo)), '應有台羅不合法的詞');
  assert.ok(AUDIENCE.some((w) => typeof w.tailo !== 'string'), '應有缺台羅的詞');
  assert.equal(engine.wordLen(AUDIENCE.find((w) => w.id === 'a26')), 2, '尾端空白不算字');
  assert.equal(engine.wordLen(AUDIENCE.find((w) => w.id === 'a21')), 1, '擴展 B 漢字算一字');
});

/* ------------------------------------------------------------------ */
/* 性質測試                                                             */
/* ------------------------------------------------------------------ */

test('compose × 1000（真實歌曲 + 預設詞 + 30 合成詞、兩種模式、隨機 mustUse）：不變量全部成立', () => {
  const N = 1000;
  const seenSongs = new Set();
  const seenLens = new Set();
  const seenModes = new Set();
  let sawNullMust = 0;
  let sawUnusableMust = 0;
  let sawRhymeSlotFilled = 0;
  let sawTemplate = 0;
  let sawRandomDig = 0;

  for (let i = 1; i <= N; i++) {
    const pr = engine.mulberry32(i * 7919 + 13); // 挑參數用
    const words = shuffle(ALL_WORDS, pr);
    const chosen = pr() < 0.15 ? null : words[Math.floor(pr() * words.length)];
    const mustUseId = chosen ? chosen.id : null;
    const mode = pr() < 0.5 ? 'random' : 'template';
    const ctx = 'seed ' + i + ' mode ' + mode + ' mustUse ' + mustUseId;

    const r = noThrow(ctx, () => engine.compose({ songs: SONGS, words, mustUseId, rng: engine.mulberry32(i), mode }));
    assert.ok(r && typeof r === 'object', ctx + '：結果應為物件');

    // validate 通過
    const v = engine.validate(r, SONGS, words);
    assert.deepEqual(v.errors, [], ctx + '：' + v.errors.join('；'));
    assert.equal(v.ok, true, ctx);

    // 7×4 形狀
    assert.ok(Array.isArray(r.lines) && r.lines.length === 4, ctx + '：必須四句');
    for (const l of r.lines) {
      assert.ok(Array.isArray(l) && l.length === 7, ctx + '：每句七字');
      for (const e of l) {
        assert.ok(e && typeof e.han === 'string' && e.han !== '', ctx + '：每字必有漢字');
        assert.equal(typeof e.tailo, 'string', ctx + '：台羅必為字串');
      }
    }

    const song = SONGS.find((s) => s.id === r.songId);
    assert.ok(song, ctx + '：songId 應指向真實歌曲');
    seenSongs.add(r.songId);
    seenModes.add(mode);
    assert.ok(Number.isInteger(r.templateIndex) && r.templateIndex >= -1, ctx);

    // mustUse：可用的一定出現且字就是它的 tw；不可用的視同未指定
    if (isUsable(chosen)) {
      assert.equal(r.mustUseId, chosen.id, ctx);
      assert.ok(r.usedWordIds.includes(chosen.id), ctx + '：mustUse 應被使用');
      const slot = r.slots.find((s) => s.wordId === chosen.id);
      assert.ok(slot, ctx + '：mustUse 應佔一個空格');
      for (let k = 0; k < slot.len; k++) assert.equal(r.lines[slot.line][slot.start + k].wordId, chosen.id, ctx);
      assert.equal(hanOfWord(r, chosen.id), cleanTw(chosen), ctx + '：mustUse 的漢字應為清理後的 tw');
    } else {
      assert.equal(r.mustUseId, null, ctx);
      if (chosen) sawUnusableMust++;
      else sawNullMust++;
    }

    // 押韻行：真實資料下最後一字永遠有合法台羅（原字或押韻詞），所以必押韻
    const keys = song.rhymeLines.map((li) => tailo.rhymeKey(r.lines[li][6].tailo));
    if (keys.every((k) => k !== null)) {
      assert.ok(keys.every((k) => k === keys[0]), ctx + '：押韻行韻腳應一致：' + keys.join(','));
      assert.equal(r.rhymeOk, true, ctx);
      assert.equal(r.rhymeKey, engine.songRhymeKey(song), ctx);
    }
    assert.ok(keys.every((k) => k !== null), ctx + '：押韻行最後一字的台羅應皆合法');

    // 空格：位置合法、不重疊、填入的詞字數相符、押韻位的詞押韻、沒填的保留原字
    assert.ok(Array.isArray(r.slots), ctx);
    for (let a = 0; a < r.slots.length; a++) {
      const s = r.slots[a];
      assert.ok(Number.isInteger(s.line) && s.line >= 0 && s.line < 4, ctx);
      assert.ok(Number.isInteger(s.start) && s.start >= 0 && s.start + s.len <= 7, ctx);
      assert.ok(s.len === 1 || s.len === 2, ctx);
      assert.equal(typeof s.rhyme, 'boolean', ctx);
      assert.ok(s.wordId === null || typeof s.wordId === 'string', ctx);
      for (let b = a + 1; b < r.slots.length; b++) assert.equal(overlaps(s, r.slots[b]), false, ctx + '：空格不可重疊');
      if (s.wordId) {
        const w = words.find((x) => x.id === s.wordId);
        assert.ok(w, ctx + '：wordId 應存在');
        assert.ok(isUsable(w), ctx + '：只能用一字或兩字的詞');
        assert.equal(engine.wordLen(w), s.len, ctx + '：字數應等於空格長度');
        for (let k = 0; k < s.len; k++) assert.equal(r.lines[s.line][s.start + k].wordId, s.wordId, ctx);
        assert.equal(hanOfWord(r, s.wordId), cleanTw(w), ctx);
        if (s.rhyme) {
          const last = r.lines[s.line][s.start + s.len - 1].tailo;
          assert.equal(tailo.rhymeKey(last), engine.songRhymeKey(song), ctx + '：押韻位只收押韻的詞');
          sawRhymeSlotFilled++;
        }
        seenLens.add(s.len);
      } else {
        for (let k = 0; k < s.len; k++) {
          const e = r.lines[s.line][s.start + k];
          assert.equal(e.han, song.lines[s.line][s.start + k].han, ctx);
          assert.equal(e.tailo, song.lines[s.line][s.start + k].tailo, ctx);
          assert.equal(e.wordId, undefined, ctx);
        }
      }
    }
    // 空格以外的字全是原字
    const covered = r.lines.map(() => new Array(7).fill(false));
    for (const s of r.slots) for (let k = 0; k < s.len; k++) covered[s.line][s.start + k] = true;
    for (let li = 0; li < 4; li++) {
      for (let j = 0; j < 7; j++) {
        if (covered[li][j]) continue;
        assert.equal(r.lines[li][j].han, song.lines[li][j].han, ctx);
        assert.equal(r.lines[li][j].tailo, song.lines[li][j].tailo, ctx);
        assert.equal(r.lines[li][j].wordId, undefined, ctx);
      }
    }

    // 不重複：id、清理後的 tw 都不可重複；usedWordIds 與 slots 一致
    const ids = r.slots.filter((s) => s.wordId).map((s) => s.wordId);
    assert.deepEqual(ids, r.usedWordIds, ctx);
    assert.equal(new Set(ids).size, ids.length, ctx + '：同一個詞不可用兩次');
    const tws = ids.map((id) => cleanTw(words.find((w) => w.id === id)));
    assert.equal(new Set(tws).size, tws.length, ctx + '：同 tw 的詞不可用兩次');

    // 模式
    if (mode === 'random') {
      assert.equal(r.templateIndex, -1, ctx);
      for (const s of r.slots) {
        assert.equal(engine.isRhymeCritical(song, s.line, s.start, s.len), false, ctx + '：隨機挖空不碰押韻位');
        assert.equal(s.rhyme, false, ctx);
      }
      for (const l of r.lines) assert.ok(l.filter((e) => !e.wordId).length >= 3, ctx + '：每句至少三個原字');
    }
    if (r.templateIndex >= 0) {
      sawTemplate++;
      const tpl = song.templates[r.templateIndex];
      assert.ok(Array.isArray(tpl), ctx + '：templateIndex 應存在');
      assert.deepEqual(
        r.slots.map((s) => [s.line, s.start, s.len]),
        tpl.map((s) => [s.line, s.start, s.len]),
        ctx + '：空格位置應與模板一致'
      );
    } else {
      sawRandomDig++;
    }

    // render：四句、每句恰好七個字（以碼位計，擴展 B 漢字算一字）
    const out = noThrow(ctx + ' render', () => engine.render(r));
    assert.equal(out.han.length, 4, ctx);
    assert.equal(out.tailo.length, 4, ctx);
    for (let li = 0; li < 4; li++) {
      assert.equal(Array.from(out.han[li]).length, 7, ctx + '：render().han[' + li + '] 應恰好七字：' + out.han[li]);
      assert.equal(out.han[li], r.lines[li].map((e) => e.han).join(''), ctx);
      assert.equal(typeof out.tailo[li], 'string', ctx);
    }

    // describe：含歌名的一句話
    const d = noThrow(ctx + ' describe', () => engine.describe(r, SONGS, words));
    assert.ok(typeof d === 'string' && d.includes('〈' + song.title + '〉') && d.endsWith('。'), ctx + '：' + d);

    // 同種子可重現
    const again = engine.compose({ songs: SONGS, words, mustUseId, rng: engine.mulberry32(i), mode });
    assert.deepEqual(again, r, ctx + '：同種子應得到相同結果');
  }

  // 涵蓋度
  assert.deepEqual([...seenSongs].sort(), SONGS.map((s) => s.id).sort(), '1000 次內每首歌都應被選到');
  assert.ok(seenLens.has(1) && seenLens.has(2), '一字詞與兩字詞都應被填入');
  assert.equal(seenModes.size, 2);
  assert.ok(sawNullMust > 0, '抽樣應包含 mustUse 為 null');
  assert.ok(sawUnusableMust > 0, '抽樣應包含不可用的 mustUse（三字／壞資料）');
  assert.ok(sawRhymeSlotFilled > 0, '押韻位應至少被填過一次');
  assert.ok(sawTemplate > 0 && sawRandomDig > 0, '模板與隨機挖空都應出現');
});

/* ------------------------------------------------------------------ */
/* 惡意輸入                                                             */
/* ------------------------------------------------------------------ */

test('compose 面對惡意輸入絕不丟例外，且結果仍合法', () => {
  const s0 = SONGS[0];
  const rng = () => engine.mulberry32(1);
  const okResult = (ctx, r, words) => {
    assert.ok(r && typeof r === 'object', ctx + '：應回傳結果');
    const v = engine.validate(r, SONGS, words);
    assert.deepEqual(v.errors, [], ctx + '：' + v.errors.join('；'));
    for (const h of engine.render(r).han) assert.equal(Array.from(h).length, 7, ctx);
    return r;
  };

  // words = null / 非陣列 / 含垃圾元素
  for (const bad of [null, undefined, 'nope', 42, {}, [null, 5, 'str', {}, { id: 7, tw: '茶' }, { id: 'x' }]]) {
    const r = okResult('words=' + JSON.stringify(bad), noThrow('words 垃圾', () => engine.compose({ songs: SONGS, words: bad, mustUseId: 'x', rng: rng() })), []);
    assert.equal(r.mustUseId, null);
    assert.deepEqual(r.usedWordIds, []);
  }

  // tw undefined / 非字串 / 空字串 / 只有空白 的字詞當 mustUse → 視同未指定
  for (const w of [{ id: 'b' }, { id: 'b', tw: undefined, tailo: 'tê' }, { id: 'b', tw: 5 }, { id: 'b', tw: '' }, { id: 'b', tw: '  ' }, { id: 'b', tw: null }]) {
    const r = okResult('tw 壞掉', noThrow('tw 壞掉', () => engine.compose({ songs: SONGS, words: PRESETS.concat([w]), mustUseId: 'b', rng: rng() })), PRESETS);
    assert.equal(r.mustUseId, null);
    assert.ok(!r.usedWordIds.includes('b'));
  }

  // 漢字帶空白、零寬字元、變體選擇子：以清理後的字數計，必出現且漢字乾淨
  for (const tw of ['茶 ', ' 茶', '茶​', '茶️', '茶　山', '茶﻿山 ']) {
    const w = { id: 'c', tw, tailo: Array.from(tw.replace(HAN_NOISE_RE, '')).length === 1 ? 'tê' : 'tê-suann' };
    for (const mode of ['template', 'random']) {
      const r = okResult('tw=' + JSON.stringify(tw), noThrow('tw 雜訊', () => engine.compose({ songs: SONGS, words: PRESETS.concat([w]), mustUseId: 'c', rng: rng(), mode })), [w]);
      assert.equal(r.mustUseId, 'c');
      assert.equal(hanOfWord(r, 'c'), tw.replace(HAN_NOISE_RE, ''));
    }
  }

  // 六字句的歌：單獨時 → null；混在真實歌裡 → 永不被選
  const sixChar = {
    id: 'bad6',
    title: '壞歌',
    lines: [s0.lines[0].slice(0, 6), s0.lines[1], s0.lines[2], s0.lines[3]],
    rhymeLines: [0, 1, 2, 3],
    templates: [[{ line: 0, start: 0, len: 2 }]],
  };
  assert.equal(noThrow('六字句單獨', () => engine.compose({ songs: [sixChar], words: PRESETS, mustUseId: 'p01', rng: rng() })), null);
  for (let seed = 1; seed <= 40; seed++) {
    for (const mode of ['template', 'random']) {
      const r = okResult('六字句混入', noThrow('六字句混入', () => engine.compose({ songs: [sixChar].concat(SONGS), words: PRESETS, mustUseId: PRESETS[seed % 16].id, rng: engine.mulberry32(seed), mode })), PRESETS);
      assert.notEqual(r.songId, 'bad6');
    }
  }
  // 其他壞歌：han 不是字串、lines 不是陣列、八字句、五句、無 id
  const badSongs = [
    Object.assign({}, s0, { lines: [s0.lines[0].map(() => ({ han: 1, tailo: 2 }))].concat(s0.lines.slice(1)) }),
    Object.assign({}, s0, { lines: 'x' }),
    Object.assign({}, s0, { lines: [s0.lines[0].concat([{ han: '多', tailo: 'to' }])].concat(s0.lines.slice(1)) }),
    Object.assign({}, s0, { lines: s0.lines.concat([s0.lines[0]]) }),
    Object.assign({}, s0, { id: '' }),
    Object.assign({}, s0, { id: 7 }),
    null,
    'song',
    42,
  ];
  assert.equal(noThrow('全壞歌', () => engine.compose({ songs: badSongs, words: PRESETS, mustUseId: 'p01', rng: rng() })), null);
  const mixed = okResult('壞歌混入', noThrow('壞歌混入', () => engine.compose({ songs: badSongs.concat([SONGS[1]]), words: PRESETS, mustUseId: 'p01', rng: rng() })), PRESETS);
  assert.equal(mixed.songId, 's02');

  // 歌曲的 templates / rhymeLines 是垃圾：模板全跳過改隨機挖空；rhymeLines 垃圾視同 [0, 1, 3]
  const junkTpl = Object.assign({}, s0, { templates: [null, 'x', [{ line: 9 }], [{ line: 0, start: 6, len: 2 }], [{ line: 0, start: 0, len: '2' }], [], [{ line: 0, start: 0, len: 2 }, { line: 0, start: 1, len: 1 }]] });
  const rJunk = okResult('templates 垃圾', noThrow('templates 垃圾', () => engine.compose({ songs: [junkTpl], words: PRESETS, mustUseId: 'p01', rng: rng() })), PRESETS);
  assert.equal(rJunk.templateIndex, -1);
  assert.ok(rJunk.usedWordIds.includes('p01'));
  for (const rl of ['abc', null, [9, -1, 'x', 1.5], [], [[0]]]) {
    const r = okResult('rhymeLines=' + JSON.stringify(rl), noThrow('rhymeLines 垃圾', () => engine.compose({ songs: [Object.assign({}, s0, { rhymeLines: rl })], words: ALL_WORDS, mustUseId: 'a10', rng: rng() })), ALL_WORDS);
    assert.ok(r.usedWordIds.includes('a10'));
  }
  // 同 id 的歌：只取第一首，mustUse 仍一定出現且字數對得上
  for (let seed = 1; seed <= 30; seed++) {
    const dup = [s0, Object.assign({}, SONGS[1], { id: 's01' }), Object.assign({}, SONGS[8], { id: 's01' })];
    const must = PRESETS[seed % 16];
    const r = okResult('同 id 歌', noThrow('同 id 歌', () => engine.compose({ songs: dup, words: PRESETS, mustUseId: must.id, rng: engine.mulberry32(seed) })), PRESETS);
    assert.equal(r.songId, 's01');
    assert.equal(hanOfWord(r, must.id), must.tw);
    assert.equal(engine.render(r).han[0].slice(0, 0), ''); // 只確認 render 可用
  }

  // mustUseId 不存在／型別錯誤
  for (const id of ['ghost', '', 0, 5, null, undefined, {}, [], true, 'p01 ']) {
    const r = okResult('mustUseId=' + JSON.stringify(id), noThrow('mustUseId 垃圾', () => engine.compose({ songs: SONGS, words: PRESETS, mustUseId: id, rng: rng() })), PRESETS);
    assert.equal(r.mustUseId, null);
  }

  // picks 型別錯誤：一律忽略，結果與沒有 picks 完全相同
  const plain = engine.compose({ songs: SONGS, words: PRESETS, mustUseId: 'p01', rng: rng() });
  const badPicks = [
    'garbage', 42, true, null, [], [1, 2],
    { songId: 5, templateIndex: '0', assignments: 'x' },
    { songId: 's02', templateIndex: '1', assignments: { 0: 'p01' } }, // templateIndex 字串
    { songId: 's02', templateIndex: 1.5, assignments: { 0: 'p01' } },
    { songId: 's02', templateIndex: -1, assignments: { 0: 'p01' } },
    { songId: 's02', templateIndex: 1, assignments: 'x' }, // 無指派 → 缺 mustUse
    { songId: 's02', templateIndex: 1, assignments: { 0: 5 } },
    { songId: 's02', templateIndex: 1, assignments: { 0: null } },
    { songId: 's02', templateIndex: 1, assignments: { x: 'p01' } },
    { songId: 's02', templateIndex: 1, assignments: { '-1': 'p01' } },
    { songId: 's02', templateIndex: 1, assignments: { 0.5: 'p01' } },
    { songId: 's02', templateIndex: 1, assignments: { constructor: 'p01' } },
    { songId: 's02', templateIndex: 1, assignments: { __proto__: { 0: 'p01' } } },
    { songId: 's02', templateIndex: 1, assignments: { 0: 'p16' } }, // 字數不符
    { songId: 's02', templateIndex: 2, assignments: { 0: 'p16', 1: 'p01' } }, // 押韻位放不押韻的詞
    { songId: { toString: () => 's02' }, templateIndex: 1, assignments: { 0: 'p01' } },
  ];
  for (const p of badPicks) {
    const r = noThrow('picks=' + JSON.stringify(p), () => engine.compose({ songs: SONGS, words: PRESETS, mustUseId: 'p01', rng: rng(), picks: p }));
    assert.deepEqual(r, plain, 'picks 應被忽略：' + JSON.stringify(p));
  }
  // 陣列形式的 assignments 其實合法（索引即 slotIndex）
  const arrPick = okResult('assignments 陣列', noThrow('assignments 陣列', () => engine.compose({ songs: SONGS, words: PRESETS, mustUseId: 'p01', rng: rng(), picks: { songId: 's02', templateIndex: 1, assignments: ['p01'] } })), PRESETS);
  assert.equal(arrPick.songId, 's02');
  assert.equal(arrPick.templateIndex, 1);
  assert.equal(arrPick.slots[0].wordId, 'p01');

  // chars 與 tailo 不一致的詞：押韻判定看 chars（實際填入的音節），不會把不押韻的音節放進押韻位
  const liar = { id: 'liar', tw: '烏', tailo: 'oo', chars: [{ han: '烏', tailo: 'suann' }] };
  const rLiar = okResult('chars 說謊 picks', noThrow('chars 說謊', () => engine.compose({ songs: SONGS, words: [liar], mustUseId: 'liar', rng: rng(), picks: { songId: 's02', templateIndex: 2, assignments: { 1: 'liar' } } })), [liar]);
  assert.ok(!(rLiar.songId === 's02' && rLiar.templateIndex === 2 && rLiar.slots[1].wordId === 'liar'), '說謊的詞不可進押韻位');
  assert.equal(rLiar.rhymeOk, true);
  for (let seed = 1; seed <= 60; seed++) {
    const r = okResult('chars 說謊 seed ' + seed, noThrow('chars 說謊', () => engine.compose({ songs: SONGS, words: ALL_WORDS.concat([liar]), mustUseId: 'liar', rng: engine.mulberry32(seed) })), ALL_WORDS.concat([liar]));
    assert.equal(r.rhymeOk, true);
    for (const s of r.slots) if (s.rhyme) assert.notEqual(s.wordId, 'liar');
  }
  // 反過來：tailo 壞但 chars 正確的詞可以進押韻位
  const honest = { id: 'honest', tw: '烏', tailo: 'xyz', chars: [{ han: '烏', tailo: 'oo' }] };
  const rHonest = okResult('chars 正確', noThrow('chars 正確', () => engine.compose({ songs: SONGS, words: [honest], mustUseId: 'honest', rng: rng(), picks: { songId: 's02', templateIndex: 2, assignments: { 1: 'honest' } } })), [honest]);
  assert.equal(rHonest.slots[1].wordId, 'honest');
  assert.equal(rHonest.rhymeOk, true);

  // 字詞 chars 是垃圾：退回 charsOf 或只留漢字
  const junkChars = [
    { id: 'j1', tw: '茶山', tailo: 'tê-suann', chars: [null, 5] },
    { id: 'j2', tw: '茶', tailo: 'tê', chars: 'x' },
    { id: 'j3', tw: '茶', tailo: 'tê', chars: [{ han: '茶', tailo: 7 }] },
    { id: 'j4', tw: '花', chars: [{}] },
  ];
  for (const w of junkChars) {
    const r = okResult('chars 垃圾 ' + w.id, noThrow('chars 垃圾', () => engine.compose({ songs: SONGS, words: [w], mustUseId: w.id, rng: rng() })), [w]);
    assert.equal(hanOfWord(r, w.id), w.tw);
  }

  // 同 id 的字詞只取第一筆
  const dupId = okResult('同 id 字詞', noThrow('同 id 字詞', () => engine.compose({ songs: SONGS, words: PRESETS.concat([{ id: 'p01', tw: '山', tailo: 'suann' }]), mustUseId: 'p01', rng: rng() })), PRESETS);
  assert.equal(hanOfWord(dupId, 'p01'), '茶');

  // rng 丟例外、回傳 NaN／負數／>= 1／字串、不是函式：仍能組歌且 mustUse 出現
  for (const badRng of [() => { throw new Error('boom'); }, () => NaN, () => 1, () => -1, () => 'x', () => undefined, 'not a function', null, 42]) {
    for (const mode of ['template', 'random']) {
      const r = okResult('rng 壞掉 ' + mode, noThrow('rng 壞掉', () => engine.compose({ songs: SONGS, words: ALL_WORDS, mustUseId: 'a13', rng: badRng, mode })), ALL_WORDS);
      assert.ok(r.usedWordIds.includes('a13'));
    }
  }

  // opts 本身不是物件、mode 是垃圾
  for (const o of [null, undefined, 'x', 42, []]) assert.equal(noThrow('opts 垃圾', () => engine.compose(o)), null);
  for (const mode of [null, 5, 'TEMPLATE', 'rnd', {}]) {
    okResult('mode=' + JSON.stringify(mode), noThrow('mode 垃圾', () => engine.compose({ songs: SONGS, words: PRESETS, mustUseId: 'p01', rng: rng(), mode })), PRESETS);
  }

  // 其他公開函式吃垃圾也不丟
  noThrow('describe 垃圾', () => engine.describe({ songId: 's01', usedWordIds: 'x', lines: 'y', templateIndex: -1 }, songs(), 'w'));
  noThrow('describe 垃圾 2', () => engine.describe({ songId: 's01', usedWordIds: [null, 5, 'zz'], lines: [null, 'x', [1, { wordId: 'zz', han: 3 }]] }, 'x', [null, 7]));
  const rg = noThrow('render 垃圾', () => engine.render({ lines: [null, 'x', [1, 2]] }));
  assert.deepEqual(rg.han, ['', '', '']);
  assert.equal(rg.tailo.length, 3);
  for (const t of rg.tailo) assert.equal(typeof t, 'string');
  const vg = noThrow('validate 垃圾', () => engine.validate({ lines: [[{}]], slots: [null, {}, { line: 0, start: 6, len: 2 }], usedWordIds: 'x', mustUseId: 'p01' }, 'x', 'y'));
  assert.equal(vg.ok, false);
  assert.ok(Array.isArray(noThrow('digRandom 垃圾', () => engine.digRandom(s0, null, { count: '3', lengths: 'x', requiredLen: 7 }))));
  assert.deepEqual(noThrow('digRandom 壞歌', () => engine.digRandom(sixChar, rng())), []);
  assert.deepEqual(noThrow('candidates 垃圾', () => engine.candidates({ songs: 'x', words: 'y', mustUseId: 5 })), []);
  assert.deepEqual(noThrow('candidates null', () => engine.candidates(null)), []);
  assert.equal(noThrow('wordLen 垃圾', () => engine.wordLen({ tw: 5 })), 0);
  assert.deepEqual(noThrow('wordChars 無 tw', () => engine.wordChars({ id: 'x' })), []);
  assert.deepEqual(noThrow('usableWords 垃圾', () => engine.usableWords('x')), []);

  function songs() {
    return SONGS;
  }
});

/* ------------------------------------------------------------------ */
/* describe 的中文                                                      */
/* ------------------------------------------------------------------ */

test('describe：真實資料下的句子通順、含歌名、以「、」分隔換入的詞', () => {
  // 模板、兩個詞
  const r1 = engine.compose({
    songs: SONGS,
    words: ALL_WORDS,
    mustUseId: 'p16',
    rng: engine.mulberry32(1),
    picks: { songId: 's07', templateIndex: 0, assignments: { 0: 'p16', 1: 'p12' } },
  });
  assert.equal(engine.describe(r1, SONGS, ALL_WORDS), '以〈雙跤踏到戶橂外〉為底，換入「茶山」、「阿哥」。');
  assert.deepEqual(engine.render(r1).han.slice(1, 3), ['來到茶山愛唱歌', '阿哥姐妹莫笑我']);
  // 模板、一個詞（押韻位）
  const r2 = engine.compose({
    songs: SONGS,
    words: [AUDIENCE.find((w) => w.id === 'a02')],
    mustUseId: 'a02',
    rng: engine.mulberry32(1),
    picks: { songId: 's02', templateIndex: 2, assignments: { 1: 'a02' } },
  });
  assert.equal(engine.describe(r2, SONGS, ALL_WORDS), '以〈挽茶查某上艱苦〉為底，換入「烏」。');
  // 隨機挖空
  const r3 = engine.compose({ songs: SONGS, words: ALL_WORDS, mustUseId: 'a05', rng: engine.mulberry32(3), mode: 'random' });
  const d3 = engine.describe(r3, SONGS, ALL_WORDS);
  assert.ok(/^以〈.+〉為底，隨機挖空後換入(「[^」]+」、)*「[^」]+」。$/.test(d3), d3);
  assert.ok(d3.includes('「寒」'), d3);
  // 隨機挖空、沒有詞
  const r4 = engine.compose({ songs: SONGS, words: [], rng: engine.mulberry32(4), mode: 'random' });
  assert.ok(/^以〈.+〉為底，隨機挖空，但未換入新詞。$/.test(engine.describe(r4, SONGS, [])));
  // 模板、沒有詞
  const r5 = engine.compose({ songs: SONGS, words: [], rng: engine.mulberry32(5), picks: { songId: 's09', templateIndex: 0 } });
  assert.equal(engine.describe(r5, SONGS, []), '以〈一欉好花在城頂〉為底，未換入新詞。');
  // 漢字帶空白的詞：描述裡用清理後的字
  const spaced = { id: 'sp', tw: '阿兄 ', tailo: 'a-hiann' };
  const r6 = engine.compose({ songs: SONGS, words: [spaced], mustUseId: 'sp', rng: engine.mulberry32(6), picks: { songId: 's10', templateIndex: 2, assignments: { 0: 'sp' } } });
  assert.equal(engine.describe(r6, SONGS, [spaced]), '以〈菜豆開花直文文〉為底，換入「阿兄」。');
  // 找不到歌時用「原歌」
  assert.equal(engine.describe(Object.assign({}, r5, { songId: 'zz' }), SONGS, []), '以〈原歌〉為底，未換入新詞。');
});
