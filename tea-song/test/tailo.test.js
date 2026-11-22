/*
 * XB.tailo 單元測試（node:test）
 * 執行：node --test test/tailo.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const tailo = require(path.join(__dirname, '..', 'js', 'tailo.js'));

// 無預組字元的音節以跳脫碼寫出，避免編輯器自動重組
const GUEH8 = 'gue̍h'; // gue̍h
const TEH8 = 'te̍h';   // te̍h
const NG5 = 'n̂g';     // n̂g
const M7 = 'm̄';       // m̄

test('模組載入：require 與 globalThis.XB.tailo 指向同一個 api', () => {
  assert.equal(typeof tailo, 'object');
  assert.equal(globalThis.XB.tailo, tailo);
  for (const fn of [
    'normalize', 'syllables', 'parse', 'isValid', 'toneNumber',
    'rhymeKey', 'rhymes', 'charsOf', 'lookup', 'isRhymeSafe', 'toNumeric',
  ]) {
    assert.equal(typeof tailo[fn], 'function', fn + ' 應為函式');
  }
});

test('rhymeKey：取最後一個音節的韻母（去聲調）', () => {
  assert.equal(tailo.rhymeKey('tê'), 'e');
  assert.equal(tailo.rhymeKey('suann'), 'ann');
  assert.equal(tailo.rhymeKey(GUEH8), 'ueh');
  assert.equal(tailo.rhymeKey('tshái-tê'), 'e');
  assert.equal(tailo.rhymeKey('hong'), 'ong');
  assert.equal(tailo.rhymeKey(NG5), 'ng');
  assert.equal(tailo.rhymeKey('sim'), 'im');
  // 數字調輸入也可
  assert.equal(tailo.rhymeKey('tshai2-te5'), 'e');
  // a 韻前的介音不計；其他韻母保留介音
  assert.equal(tailo.rhymeKey('kiann'), 'ann');
  assert.equal(tailo.rhymeKey('sann'), 'ann');
  assert.equal(tailo.rhymeKey('kuai'), 'ai');
  assert.equal(tailo.rhymeKey('kiau'), 'au');
  assert.equal(tailo.rhymeKey('suan'), 'an');
  assert.equal(tailo.rhymeKey('hue'), 'ue');
  assert.equal(tailo.rhymeKey('kui'), 'ui');
  assert.equal(tailo.rhymeKey('kiu'), 'iu');
  assert.equal(tailo.rhymeKey('kiò'), 'io');
  assert.equal(tailo.rhymeKey('tiong'), 'iong');
  // 押韻鍵本身也是合法音節，再取一次不變
  for (const k of ['e', 'ann', 'ueh', 'ong', 'ng', 'im', 'ai', 'ue']) {
    assert.equal(tailo.rhymeKey(k), k);
  }
  // 不合法
  assert.equal(tailo.rhymeKey('xyz'), null);
  assert.equal(tailo.rhymeKey(''), null);
  assert.equal(tailo.rhymeKey(null), null);
  assert.equal(tailo.rhymeKey('tê-xyz'), null);
});

test('rhymes：押韻鍵相同才押韻', () => {
  assert.equal(tailo.rhymes('tê', 'khe'), true);
  assert.equal(tailo.rhymes('tê', 'tî'), false);
  assert.equal(tailo.rhymes('hue', 'tê'), false);
  assert.equal(tailo.rhymes('tshái-tê', 'khe'), true);
  assert.equal(tailo.rhymes('suann', 'suann'), true);
  assert.equal(tailo.rhymes('suann', 'san'), false);
  assert.equal(tailo.rhymes('tê', 'xyz'), false);
  assert.equal(tailo.rhymes(undefined, 'tê'), false);
});

test('toneNumber：由附加符號與韻尾判斷聲調', () => {
  assert.equal(tailo.toneNumber('tê'), 5);
  assert.equal(tailo.toneNumber('tē'), 7);
  assert.equal(tailo.toneNumber('teh'), 4);
  assert.equal(tailo.toneNumber(TEH8), 8);
  assert.equal(tailo.toneNumber('te'), 1);
  assert.equal(tailo.toneNumber('té'), 2);
  assert.equal(tailo.toneNumber('tè'), 3);
  assert.equal(tailo.toneNumber('tǎ'), 6);
  assert.equal(tailo.toneNumber('ta̋'), 9);
  assert.equal(tailo.toneNumber(NG5), 5);
  assert.equal(tailo.toneNumber(M7), 7);
  assert.equal(tailo.toneNumber('ngh'), 4);
  // 數字調輸入
  assert.equal(tailo.toneNumber('te5'), 5);
  assert.equal(tailo.toneNumber('teh8'), 8);
  // 不合法
  assert.equal(tailo.toneNumber('xyz'), null);
  assert.equal(tailo.toneNumber('tshái-tê'), null); // 兩個音節
  assert.equal(tailo.toneNumber(''), null);
  assert.equal(tailo.toneNumber(5), null);
});

test('normalize：數字調 → 附加符號', () => {
  assert.equal(tailo.normalize('te5'), 'tê');
  assert.equal(tailo.normalize('tshai2-te5'), 'tshái-tê');
  assert.equal(tailo.normalize('gueh8'), GUEH8);
  assert.equal(tailo.normalize('TÊ'), 'tê');
  assert.equal(tailo.normalize('te1'), 'te');
  assert.equal(tailo.normalize('teh4'), 'teh');
  assert.equal(tailo.normalize('te3'), 'tè');
  assert.equal(tailo.normalize('te7'), 'tē');
});

test('normalize：標調位置 a > oo > e,o > i,u；iu/ui 標第二個；m / ng', () => {
  assert.equal(tailo.normalize('tiau5'), 'tiâu');  // a
  assert.equal(tailo.normalize('koo5'), 'kôo');    // oo 標第一個 o
  assert.equal(tailo.normalize('hue5'), 'huê');    // e 優先於 u
  assert.equal(tailo.normalize('tio5'), 'tiô');    // o 優先於 i
  assert.equal(tailo.normalize('kiu5'), 'kiû');    // iu 標 u
  assert.equal(tailo.normalize('kui2'), 'kuí');    // ui 標 i
  assert.equal(tailo.normalize('sim1'), 'sim');
  assert.equal(tailo.normalize('ti7'), 'tī');
  assert.equal(tailo.normalize('tu7'), 'tū');
  assert.equal(tailo.normalize('ng5'), NG5);       // 成音節 ng 標在 n
  assert.equal(tailo.normalize('m7'), M7);         // 成音節 m 標在 m
  assert.equal(tailo.normalize('hng7'), 'hn̄g');
});

test('normalize：ơ / o͘ → oo、ᴺ / ⁿ → nn、空白 → -、冪等', () => {
  assert.equal(tailo.normalize('ơ'), 'oo');
  assert.equal(tailo.normalize('o͘'), 'oo');
  assert.equal(tailo.normalize('ó͘'), 'óo');
  assert.equal(tailo.normalize('kơ2'), 'kóo');
  assert.equal(tailo.normalize('suaᴺ'), 'suann');
  assert.equal(tailo.normalize('suaⁿ'), 'suann');
  assert.equal(tailo.normalize('  tshai2   te5 '), 'tshái-tê');
  assert.equal(tailo.normalize('tshái - tê'), 'tshái-tê');
  assert.equal(tailo.normalize('lâi--ah'), 'lâi-ah');
  // 冪等
  for (const s of ['tshái-tê', GUEH8, NG5, 'suann', 'kóo']) {
    assert.equal(tailo.normalize(tailo.normalize(s)), tailo.normalize(s));
    assert.equal(tailo.normalize(s), s.normalize('NFC'));
  }
  // 已有附加符號又加數字：以數字為準
  assert.equal(tailo.normalize('tê2'), 'té');
  // 非字串 / 空白
  assert.equal(tailo.normalize(''), '');
  assert.equal(tailo.normalize('   '), '');
  assert.equal(tailo.normalize(null), '');
  assert.equal(tailo.normalize(42), '');
});

test('syllables：切分並去空', () => {
  assert.deepEqual(tailo.syllables('tshái-tê'), ['tshái', 'tê']);
  assert.deepEqual(tailo.syllables('tshai2 te5'), ['tshái', 'tê']);
  assert.deepEqual(tailo.syllables(''), []);
  assert.deepEqual(tailo.syllables(undefined), []);
});

test('isValid：每個音節都合法', () => {
  assert.equal(tailo.isValid('xyz'), false);
  assert.equal(tailo.isValid(''), false);
  assert.equal(tailo.isValid('tshái-tê'), true);
  assert.equal(tailo.isValid('tshai2-te5'), true);
  assert.equal(tailo.isValid('suann'), true);
  assert.equal(tailo.isValid(GUEH8), true);
  assert.equal(tailo.isValid(NG5), true);
  assert.equal(tailo.isValid('hm̄'), true);
  assert.equal(tailo.isValid('tshái-xyz'), false);
  assert.equal(tailo.isValid('tee'), true);   // 泉腔 ee 亦通過正則
  assert.equal(tailo.isValid('q'), false);
  assert.equal(tailo.isValid('tsha'), true);
  assert.equal(tailo.isValid('tshnn'), false);
  assert.equal(tailo.isValid(null), false);
  assert.equal(tailo.isValid(123), false);
  assert.equal(tailo.isValid({}), false);
});

test('parse：拆解聲母、韻母、聲調', () => {
  const p = tailo.parse('tshái');
  assert.ok(p);
  assert.equal(p.initial, 'tsh');
  assert.equal(p.final, 'ai');
  assert.equal(p.tone, 2);
  assert.equal(p.nasal, false);
  assert.equal(p.checked, false);
  assert.equal(p.raw, 'tshái');

  const s = tailo.parse('suann');
  assert.equal(s.initial, 's');
  assert.equal(s.final, 'uann');  // 韻母保留介音
  assert.equal(s.rhyme, 'ann');   // 押韻鍵去掉 a 韻前的介音
  assert.equal(s.nasal, true);
  assert.equal(s.tone, 1);
  assert.equal(p.rhyme, 'ai');

  const g = tailo.parse(GUEH8);
  assert.equal(g.initial, 'g');
  assert.equal(g.final, 'ueh');
  assert.equal(g.checked, true);
  assert.equal(g.tone, 8);

  const ng = tailo.parse(NG5);
  assert.equal(ng.initial, '');
  assert.equal(ng.final, 'ng');
  assert.equal(ng.tone, 5);

  const ngoo = tailo.parse('ngoo5');
  assert.equal(ngoo.initial, 'ng');
  assert.equal(ngoo.final, 'oo');
  assert.equal(ngoo.tone, 5);

  const hm = tailo.parse('hm̄');
  assert.equal(hm.initial, 'h');
  assert.equal(hm.final, 'm');
  assert.equal(hm.tone, 7);

  const e = tailo.parse('e');
  assert.equal(e.initial, '');
  assert.equal(e.final, 'e');

  // 不合法
  assert.equal(tailo.parse('xyz'), null);
  assert.equal(tailo.parse(''), null);
  assert.equal(tailo.parse('tshái-tê'), null);
  assert.equal(tailo.parse('t́ê'), null); // 兩個調號
  assert.equal(tailo.parse(null), null);
  assert.equal(tailo.parse(7), null);
});

test('charsOf：漢字與音節一一配對', () => {
  const c = tailo.charsOf('採茶', 'tshái-tê');
  assert.ok(Array.isArray(c));
  assert.equal(c.length, 2);
  assert.deepEqual(c, [{ han: '採', tailo: 'tshái' }, { han: '茶', tailo: 'tê' }]);
  assert.deepEqual(tailo.charsOf('茶', 'te5'), [{ han: '茶', tailo: 'tê' }]);
  assert.equal(tailo.charsOf('採茶', 'tê'), null);
  assert.equal(tailo.charsOf('', ''), null);
  assert.equal(tailo.charsOf('茶', ''), null);
  assert.equal(tailo.charsOf(null, 'tê'), null);
  assert.equal(tailo.charsOf('茶', null), null);
});

test('toNumeric：附加符號 → 數字調', () => {
  assert.equal(tailo.toNumeric('tshái-tê'), 'tshai2-te5');
  assert.equal(tailo.toNumeric(GUEH8), 'gueh8');
  assert.equal(tailo.toNumeric('teh'), 'teh4');
  assert.equal(tailo.toNumeric('te'), 'te1');
  assert.equal(tailo.toNumeric('xyz'), null);
  assert.equal(tailo.toNumeric(''), null);
});

test('lookup：不合法輸入一律 null', () => {
  assert.equal(tailo.lookup(''), null);
  assert.equal(tailo.lookup('   '), null);
  assert.equal(tailo.lookup(null), null);
  assert.equal(tailo.lookup(123), null);
  assert.equal(tailo.lookup({}), null);
});

test('lookup：透過注入的 XB.dict 查詞條與逐字組合', () => {
  const saved = globalThis.XB.dict;
  try {
    globalThis.XB.dict = {
      entries: {
        '採茶': { tw: '採茶', tailo: 'tshai2-te5' },
        '月亮': { tw: '月娘', tailo: 'gue̍h-niû' },
        '壞資料': { tw: '壞', tailo: 'tshái-tê' }, // 字數與音節數不符且字不在 chars → null
      },
      chars: { '茶': 'tê', '山': 'suann', '黃': ['n̂g', 'hông'] },
    };
    const a = tailo.lookup('採茶');
    assert.deepEqual(a, {
      tw: '採茶',
      tailo: 'tshái-tê',
      chars: [{ han: '採', tailo: 'tshái' }, { han: '茶', tailo: 'tê' }],
    });
    const b = tailo.lookup(' 月亮 ');
    assert.equal(b.tw, '月娘');
    assert.equal(b.tailo, 'gue̍h-niû');
    assert.equal(b.chars.length, 2);
    // 逐字組合
    const c = tailo.lookup('茶山');
    assert.deepEqual(c, {
      tw: '茶山',
      tailo: 'tê-suann',
      chars: [{ han: '茶', tailo: 'tê' }, { han: '山', tailo: 'suann' }],
    });
    // 多音字取第一個
    const d = tailo.lookup('黃');
    assert.equal(d.tailo, NG5);
    // 查不到
    assert.equal(tailo.lookup('咖啡'), null);
    assert.equal(tailo.lookup('茶咖'), null);
    assert.equal(tailo.lookup('壞資料'), null);
  } finally {
    if (saved === undefined) delete globalThis.XB.dict;
    else globalThis.XB.dict = saved;
  }
});

test('lookup：字典模組不存在時回傳 null，不丟例外', () => {
  let hasDict = false;
  try {
    require(path.join(__dirname, '..', 'js', 'dict.js'));
    hasDict = true;
  } catch (e) {
    hasDict = false;
  }
  const r = tailo.lookup('採茶');
  if (!hasDict) {
    assert.equal(r, null);
  } else if (r !== null) {
    // dict.js 已由其他步驟建立：只檢查形狀
    assert.equal(typeof r.tw, 'string');
    assert.equal(tailo.isValid(r.tailo), true);
    assert.ok(Array.isArray(r.chars));
  }
});

test('isRhymeSafe：合法且與歌曲押韻鍵相同', () => {
  assert.equal(tailo.isRhymeSafe({ tailo: 'tê' }, 'e'), true);
  assert.equal(tailo.isRhymeSafe({ tailo: 'tshái-tê' }, 'e'), true);
  assert.equal(tailo.isRhymeSafe({ tailo: 'tê' }, 'tê'), true);   // 也接受完整音節
  assert.equal(tailo.isRhymeSafe({ tailo: 'tê' }, 'i'), false);
  assert.equal(tailo.isRhymeSafe({ tailo: 'suann' }, 'ann'), true);
  assert.equal(tailo.isRhymeSafe({ tailo: 'xyz' }, 'e'), false);
  assert.equal(tailo.isRhymeSafe({ tailo: 'tê' }, ''), false);
  assert.equal(tailo.isRhymeSafe({ tailo: 'tê' }, null), false);
  assert.equal(tailo.isRhymeSafe({}, 'e'), false);
  assert.equal(tailo.isRhymeSafe(null, 'e'), false);
  assert.equal(tailo.isRhymeSafe('tê', 'e'), false);
});

test('所有函式對怪輸入都不丟例外', () => {
  const weird = [undefined, null, 0, 1, NaN, '', ' ', '---', '5', 'ơ͘', {}, [], () => {}, Symbol('x')];
  const fns = ['normalize', 'syllables', 'parse', 'isValid', 'toneNumber', 'rhymeKey', 'toNumeric', 'lookup'];
  for (const fn of fns) {
    for (const w of weird) {
      assert.doesNotThrow(() => tailo[fn](w), fn + ' 對 ' + String(typeof w) + ' 不應丟例外');
    }
  }
  for (const a of weird) {
    for (const b of weird) {
      assert.doesNotThrow(() => tailo.rhymes(a, b));
      assert.doesNotThrow(() => tailo.charsOf(a, b));
      assert.doesNotThrow(() => tailo.isRhymeSafe(a, b));
    }
  }
});

/* ------------------------------------------------------------------ */
/* 對抗性測試：先寫失敗案例，再修 tailo.js                                 */
/* ------------------------------------------------------------------ */

const NNG7 = 'nn\u0304g';   // nn̄g 卵
const MNG5 = 'mn\u0302g';   // mn̂g 門
const HNG7 = 'hn\u0304g';   // hn̄g 遠
const HNGH8 = 'hn\u030Dgh'; // hn̍gh
const HMH8 = 'hm\u030Dh';   // hm̍h

test('normalize：兩個以上數字、數字夾在中間 → 原樣保留且冪等、不合法', () => {
  for (const s of ['te55', 'tshai2te5', 'te10', 'te0', '5']) {
    const n1 = tailo.normalize(s);
    assert.equal(n1, s, s + ' 應原樣保留');
    assert.equal(tailo.normalize(n1), n1, s + ' 應冪等');
    assert.equal(tailo.isValid(s), false, s + ' 應不合法');
  }
  // 混用：合法音節 + 單獨數字
  assert.equal(tailo.normalize('te5-5'), 'tê-5');
  assert.equal(tailo.normalize(tailo.normalize('te5-5')), 'tê-5');
  assert.equal(tailo.isValid('te5-5'), false);
});

test('normalize：調號位置不標準時重排到標準位置', () => {
  assert.equal(tailo.normalize('taî'), 'tâi');
  assert.equal(tailo.normalize('kúi'), 'kuí');
  assert.equal(tailo.normalize('kîu'), 'kiû');
  assert.equal(tailo.normalize('hûe'), 'huê');
  assert.equal(tailo.normalize('koó'), 'kóo');
  assert.equal(tailo.normalize('t\u0301e'), 'té'); // 調號誤標在聲母上
  assert.equal(tailo.normalize('tiaû'), 'tiâu');
  // 已標準者不動
  for (const s of ['tâi', 'kuí', 'kiû', 'huê', 'kóo', 'tiâu', 'tshái-tê']) {
    assert.equal(tailo.normalize(s), s);
  }
});

test('normalize：成音節鼻音前有聲母時，調號標在韻母（nn̄g、mn̂g），不是聲母', () => {
  assert.equal(tailo.normalize('nng7'), NNG7);
  assert.equal(tailo.normalize('mng5'), MNG5);
  assert.equal(tailo.normalize('hng7'), HNG7);
  assert.equal(tailo.normalize('hngh8'), HNGH8);
  assert.equal(tailo.normalize('hmh8'), HMH8);
  assert.equal(tailo.normalize('ng5'), NG5);
  assert.equal(tailo.normalize('m7'), M7);
  // 標錯位置的也要重排
  assert.equal(tailo.normalize('n\u0304ng'), NNG7);
  assert.equal(tailo.normalize('m\u0302ng'), MNG5);
  // 冪等 + 與 toNumeric 互逆
  for (const s of [NNG7, MNG5, HNG7, HNGH8, HMH8]) {
    assert.equal(tailo.normalize(s), s);
    assert.equal(tailo.normalize(tailo.toNumeric(s)), s);
  }
  assert.equal(tailo.toNumeric(NNG7), 'nng7');
  assert.equal(tailo.toNumeric(MNG5), 'mng5');
});

test('toneNumber / parse：第 4、8 聲限入聲韻尾，其餘限非入聲；矛盾者視為不合法', () => {
  // 正確組合
  assert.equal(tailo.toneNumber('te'), 1);
  assert.equal(tailo.toneNumber('te1'), 1);
  assert.equal(tailo.toneNumber('teh'), 4);
  assert.equal(tailo.toneNumber('teh4'), 4);
  assert.equal(tailo.toneNumber('teh8'), 8);
  assert.equal(tailo.toneNumber(TEH8), 8);
  assert.equal(tailo.toneNumber('ngh'), 4);
  assert.equal(tailo.toneNumber('ngh8'), 8);
  assert.equal(tailo.toneNumber('ng'), 1);
  assert.equal(tailo.toneNumber(HMH8), 8);
  assert.equal(tailo.toneNumber('sik'), 4);
  assert.equal(tailo.toneNumber('si\u030Dk'), 8);
  assert.equal(tailo.toneNumber('tsa\u030Bng'), 9);
  // 矛盾：開音節卻標 4 / 8；入聲卻標 1 / 2 / 3 / 5 / 7
  for (const s of ['te4', 'te8', 'te\u030D', 'teh1', 'teh2', 'teh3', 'teh5', 'teh7', 'têh', 'sik5', 'ng4', 'ngh7']) {
    assert.equal(tailo.toneNumber(s), null, s + ' 聲調與韻尾矛盾應為 null');
    assert.equal(tailo.isValid(s), false, s + ' 應不合法');
    assert.equal(tailo.toNumeric(s), null, s + ' toNumeric 應為 null');
    assert.equal(tailo.rhymeKey(s), null, s + ' rhymeKey 應為 null');
  }
  // normalize 不可把矛盾「修正」成別的聲調，必須保留線索讓驗證抓到（且冪等）
  assert.equal(tailo.normalize('te4'), 'te4');
  assert.equal(tailo.normalize('teh1'), 'teh1');
  assert.equal(tailo.normalize(tailo.normalize('te4')), 'te4');
  assert.equal(tailo.normalize(tailo.normalize('teh1')), 'teh1');
  // 一致者照常去掉數字
  assert.equal(tailo.normalize('te1'), 'te');
  assert.equal(tailo.normalize('teh4'), 'teh');
});

test('parse：非聲調用的附加符號（~、多餘的 o͘ 點）不可被默默吞掉', () => {
  for (const s of ['te\u0303', 'a\u0358', 'n\u0303g', 'te\u0308', 'te\u0327']) {
    assert.equal(tailo.parse(s), null, JSON.stringify(s) + ' 應為 null');
    assert.equal(tailo.isValid(s), false);
    assert.equal(tailo.toneNumber(s), null);
    // normalize 不丟例外、冪等
    assert.equal(tailo.normalize(tailo.normalize(s)), tailo.normalize(s));
  }
});

test('normalize：oo 的各種寫法（ơ、o͘、同時出現、o·、大寫 Ơ）都只變成一個 oo', () => {
  assert.equal(tailo.normalize('\u01A1\u0358'), 'oo');          // ơ͘ 兩種符號同時出現
  assert.equal(tailo.normalize('o\u031B\u0301\u0358'), 'óo');   // 角符 + 調號 + 右上點
  assert.equal(tailo.normalize('\u1EDB'), 'óo');                // ớ（預組）
  assert.equal(tailo.normalize('k\u00F3\u0358'), 'kóo');        // kó͘
  assert.equal(tailo.normalize('ko\u03582'), 'kóo');            // ko͘2
  assert.equal(tailo.normalize('ko\u00B7'), 'koo');             // 白話字 o· 中點
  assert.equal(tailo.normalize('ko\u02D9'), 'koo');             // 上點 ˙
  assert.equal(tailo.normalize('\u01A0'), 'oo');                // Ơ 大寫
  assert.equal(tailo.normalize('K\u01A02'), 'kóo');
  assert.equal(tailo.rhymeKey('k\u00F3\u0358'), 'oo');
  assert.equal(tailo.rhymes('k\u00F3\u0358', 'khoo'), true);
  // 冪等
  for (const s of ['\u01A1\u0358', 'ko\u00B7', 'K\u01A02']) {
    assert.equal(tailo.normalize(tailo.normalize(s)), tailo.normalize(s));
  }
});

test('normalize：零寬字元與 BOM 直接刪除、全形空白當分隔', () => {
  assert.equal(tailo.normalize('tsh\u00E1i-\u200Bt\u00EA'), 'tshái-tê');
  assert.equal(tailo.normalize('\uFEFFt\u00EA'), 'tê');
  assert.equal(tailo.normalize('t\u00EA\u200D'), 'tê');
  assert.equal(tailo.normalize('t\u00EA\u3000khe'), 'tê-khe');
  assert.equal(tailo.normalize('t\u00EA\u00A0khe'), 'tê-khe');
  assert.equal(tailo.isValid('tsh\u00E1i-\u200Bt\u00EA'), true);
});

test('normalize / syllables：前後連字號、連續連字號、各式破折號', () => {
  assert.deepEqual(tailo.syllables('-t\u00EA-'), ['tê']);
  assert.deepEqual(tailo.syllables('--t\u00EA--khe--'), ['tê', 'khe']);
  assert.deepEqual(tailo.syllables('t\u00EA\u2014khe'), ['tê', 'khe']);  // em dash
  assert.deepEqual(tailo.syllables('t\u00EA\u2010khe'), ['tê', 'khe']);  // hyphen U+2010
  assert.deepEqual(tailo.syllables('--'), []);
  assert.deepEqual(tailo.syllables(' - '), []);
  assert.equal(tailo.normalize('--'), '');
  assert.equal(tailo.isValid('--'), false);
  assert.equal(tailo.isValid('-'), false);
});

test('大寫輸入在所有函式都等同小寫', () => {
  assert.equal(tailo.isValid('TSHÁI-TÊ'), true);
  assert.equal(tailo.rhymeKey('SUANN'), 'ann');
  assert.equal(tailo.rhymeKey('TSHAI2-TE5'), 'e');
  assert.equal(tailo.toneNumber('TÊ'), 5);
  assert.equal(tailo.toneNumber('TEH8'), 8);
  assert.equal(tailo.rhymes('TÊ', 'khe'), true);
  assert.equal(tailo.toNumeric('TSHÁI-TÊ'), 'tshai2-te5');
  assert.deepEqual(tailo.charsOf('採茶', 'TSHAI2-TE5'), [{ han: '採', tailo: 'tshái' }, { han: '茶', tailo: 'tê' }]);
  assert.equal(tailo.isRhymeSafe({ tailo: 'TE5' }, 'E'), true);
  assert.equal(tailo.normalize('SUAᴺ'), 'suann');
});

test('rhymeKey：鼻音、鼻化、入聲等特殊韻母', () => {
  assert.equal(tailo.rhymeKey(NNG7), 'ng');
  assert.equal(tailo.rhymeKey(MNG5), 'ng');
  assert.equal(tailo.rhymeKey(HMH8), 'mh');
  assert.equal(tailo.rhymeKey('ainn'), 'ainn');
  assert.equal(tailo.rhymeKey('uainn'), 'ainn');
  assert.equal(tailo.rhymeKey('iaunn'), 'aunn');
  assert.equal(tailo.rhymeKey('io̍h'), 'ioh');
  assert.equal(tailo.rhymeKey('ing'), 'ing');
  assert.equal(tailo.rhymeKey('sik'), 'ik');
  assert.equal(tailo.rhymeKey('sannh'), 'annh');
  assert.equal(tailo.rhymeKey('ngoo5'), 'oo');
  assert.equal(tailo.rhymes(NNG7, MNG5), true);
  assert.equal(tailo.rhymes(NNG7, NG5), true);
  assert.equal(tailo.rhymes('ing', 'ng'), false);
  assert.equal(tailo.rhymes('sik', 'sit'), false);
  assert.equal(tailo.rhymes('sik', 'si'), false);
  assert.equal(tailo.rhymes('sann', 'san'), false);
  assert.equal(tailo.rhymes('ngoo5', 'ng'), false);
});

test('parse：ng 當聲母 vs 成音節 n̂g', () => {
  const a = tailo.parse('nga');
  assert.equal(a.initial, 'ng');
  assert.equal(a.final, 'a');
  const b = tailo.parse(NG5);
  assert.equal(b.initial, '');
  assert.equal(b.final, 'ng');
  const c = tailo.parse(NNG7);
  assert.equal(c.initial, 'n');
  assert.equal(c.final, 'ng');
  assert.equal(c.tone, 7);
  const d = tailo.parse(MNG5);
  assert.equal(d.initial, 'm');
  assert.equal(d.final, 'ng');
  assert.equal(d.tone, 5);
  const e = tailo.parse('ngh');
  assert.equal(e.initial, '');
  assert.equal(e.final, 'ngh');
  assert.equal(e.checked, true);
  const f = tailo.parse(HNGH8);
  assert.equal(f.initial, 'h');
  assert.equal(f.final, 'ngh');
  assert.equal(f.tone, 8);
});

test('charsOf：漢字端去空白／變體選擇子；台羅端每個音節必須合法', () => {
  assert.deepEqual(tailo.charsOf('採 茶', 'tshái-tê'), [{ han: '採', tailo: 'tshái' }, { han: '茶', tailo: 'tê' }]);
  assert.deepEqual(tailo.charsOf('茶️', 'tê'), [{ han: '茶', tailo: 'tê' }]);
  assert.deepEqual(tailo.charsOf('​茶​', 'tê'), [{ han: '茶', tailo: 'tê' }]);
  assert.equal(tailo.charsOf('採茶', 'xyz-abc'), null);
  assert.equal(tailo.charsOf('茶', 'te4'), null);
  assert.equal(tailo.charsOf('茶', 'tẽ'), null);
  assert.equal(tailo.charsOf('   ', 'tê'), null);
});

test('非字串物件（String 物件、陣列）一律當不合法', () => {
  /* eslint-disable no-new-wrappers */
  const so = new String('tê');
  assert.equal(tailo.normalize(so), '');
  assert.equal(tailo.parse(so), null);
  assert.equal(tailo.isValid(so), false);
  assert.equal(tailo.rhymeKey(so), null);
  assert.equal(tailo.lookup(so), null);
  assert.equal(tailo.isValid(['tê']), false);
  assert.equal(tailo.rhymeKey(['tê']), null);
  assert.equal(tailo.charsOf(['茶'], 'tê'), null);
});

test('lookup：./dict.js 存在時由 require 延遲載入；不存在時回傳 null（以暫存副本測試）', () => {
  const fs = require('node:fs');
  const tmp = fs.mkdtempSync(path.join(__dirname, '.tmp-tailo-'));
  const savedTailo = globalThis.XB.tailo;
  const savedDict = globalThis.XB.dict;
  try {
    fs.copyFileSync(path.join(__dirname, '..', 'js', 'tailo.js'), path.join(tmp, 'tailo.js'));
    delete globalThis.XB.dict;
    const copy = require(path.join(tmp, 'tailo.js'));
    // 1. dict.js 不存在：null、不丟例外
    assert.equal(copy.lookup('採茶'), null);
    assert.equal(copy.lookup('茶'), null);
    // 2. 事後建立 dict.js：同一個模組實例要能延遲載入到
    fs.writeFileSync(
      path.join(tmp, 'dict.js'),
      "(function (root) { const api = { entries: { '採茶': { tw: '採茶', tailo: 'tshai2-te5' } }, chars: { '茶': 'tê', '山': 'suann' } };" +
      " root.XB = root.XB || {}; root.XB.dict = api; if (typeof module !== 'undefined' && module.exports) module.exports = api; })(typeof globalThis !== 'undefined' ? globalThis : this);\n",
      'utf8'
    );
    assert.deepEqual(copy.lookup('採茶'), {
      tw: '採茶',
      tailo: 'tshái-tê',
      chars: [{ han: '採', tailo: 'tshái' }, { han: '茶', tailo: 'tê' }],
    });
    assert.deepEqual(copy.lookup('茶山'), {
      tw: '茶山',
      tailo: 'tê-suann',
      chars: [{ han: '茶', tailo: 'tê' }, { han: '山', tailo: 'suann' }],
    });
    assert.equal(copy.lookup('咖啡'), null);
    // 3. 壞掉的 dict.js（語法錯誤）也不可丟例外
    delete globalThis.XB.dict;
    delete require.cache[require.resolve(path.join(tmp, 'dict.js'))];
    fs.writeFileSync(path.join(tmp, 'dict.js'), 'this is not javascript (', 'utf8');
    assert.doesNotThrow(() => copy.lookup('採茶'));
    assert.equal(copy.lookup('採茶'), null);
  } finally {
    globalThis.XB.tailo = savedTailo;
    if (savedDict === undefined) delete globalThis.XB.dict;
    else globalThis.XB.dict = savedDict;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('原始碼：不含裸露的組合用附加符號（避免編輯器 NFC 正規化弄壞正則）', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'tailo.js'), 'utf8');
  assert.equal(/[̀-ͯᴺⁿƠơ]/.test(src), false, '請改用 \\uXXXX 跳脫');
  assert.equal(/^\s*(import|export)\s/m.test(src), false);
});
