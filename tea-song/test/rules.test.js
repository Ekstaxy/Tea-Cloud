/*
 * 規則改版（RULES-SPEC.md：依「相褒歌評分標準（2026-10-28 版）」）的測試：
 * 押韻類、句尾聲調、聲韻調索引、問題等級、2+2+3、預估分數、修正用完時的接受條件、襯字、系統指示與 schema。
 * 執行：node --test test/rules.test.js
 *
 * 模型一律用假的，不連網。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Anthropic = require('@anthropic-ai/sdk');

const ROOT = path.join(__dirname, '..');
const lib = (f) => require(path.join(ROOT, 'lib', 'spirit', f));
const data = lib('data.json');
const filter = lib('filter.js');
const check = lib('check.js');
const rr = lib('rhyme-rules.js');
const rindex = lib('rhyme-index.js');
const score = lib('score.js');
const claude = lib('claude.js');
const prompt = lib('prompt.js');
const free = lib('lab-free.js');
const { compose, composeCentral } = lib('compose.js');
const central = lib('central.js');

/* ------------------------------------------------------------------ */
/* 共用材料                                                             */
/* ------------------------------------------------------------------ */

const ANSWERS = { mood: '開心', share: '另一半', identity: '茶農' };
const CANDS = filter.candidates(data.songs, filter.conditionFrom(ANSWERS));
const REF_ID = CANDS[0].id;

function split223(han) {
  const c = Array.from(han);
  return c.length === 7 ? `${c.slice(0, 2).join('')}／${c.slice(2, 4).join('')}／${c.slice(4).join('')}` : '';
}
const L = (han, tailo, split) => ({ han, tailo, split: split === undefined ? split223(han) : split });

// 四句都押 e：第 1 句 tê（5）、第 2 句 se（1）、第 3 句 ē（7）、第 4 句 ke（1）
const E1 = L('早起上山來挽茶', 'tsá khí tsiūnn suann lâi bán tê');
const E2 = L('雲霧圍山若白紗', 'hûn bū uî suann ná pe̍h se');
const E3 = L('心肝想欲講一下', 'sim kuann siūnn beh kóng tsi̍t ē');
const E4 = L('歌聲送到你的家', 'kua siann sàng kàu lí ê ke');
const GOOD = [E1, E2, E3, E4];
const IK3 = L('心肝想欲唱一曲', 'sim kuann siūnn beh tshiùnn tsi̍t khik');
const ANN4 = L('歌聲送到你心肝', 'kua siann sàng kàu lí sim kuann');

function lyrics(lines, ctx) {
  return check.checkSong({ song: { title: '茶山的歌', lines } }, Object.assign({ data, lyricsOnly: true, requireSplit: true }, ctx || {}));
}
function codes(r, level) {
  return r.issues.filter((i) => !level || i.level === level).map((i) => i.code);
}

function personal(lines) {
  return {
    reference_id: REF_ID,
    reference_note: '學它用眼前的茶園起興。',
    song: { title: '茶山的歌', lines: lines.map((l) => Object.assign({}, l)), translation: '一；二；三；四。' },
    why: '你說現在很開心。',
    words: [
      { han: '挽茶', tailo: 'bán-tê', mandarin: '採茶', why: '你是茶農。' },
      { han: '雲霧', tailo: 'hûn-bū', mandarin: '雲霧', why: '坪林的霧。' },
      { han: '歌聲', tailo: 'kua-siann', mandarin: '歌聲', why: '想唱給另一半聽。' },
    ],
  };
}

function fakeResponse(out) {
  return {
    id: 'msg_fake', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_details: null,
    content: [{ type: 'thinking', thinking: '', signature: 'fake' }, { type: 'text', text: JSON.stringify(out) }],
    usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0 },
  };
}
function fakeModel(replies) {
  const calls = [];
  const fn = async (params) => {
    calls.push(params);
    return replies[Math.min(calls.length - 1, replies.length - 1)];
  };
  fn.calls = calls;
  return fn;
}

/* ------------------------------------------------------------------ */
/* 押韻類                                                               */
/* ------------------------------------------------------------------ */

// 使用者的決定改了行為：口音韻和鼻化韻算押（評分標準「這次判算押」），講義的「分開押」只當建議
test('押韻類：-h 入聲和同韻算押（e／eh）；口音和鼻化算押（i／inn、a／ann）；au／io 不押；-p 和 a 不押', () => {
  assert.deepEqual(rr.RHYME_RULES.checkedH, true);
  assert.deepEqual(rr.RHYME_RULES.nasal, true);
  assert.deepEqual(rr.RHYME_RULES.iauIo, false);
  for (const [a, b] of [['e', 'eh'], ['a', 'ah'], ['ue', 'ueh'], ['ir', 'irh'], ['ann', 'annh'], ['i', 'inn'], ['a', 'ann'], ['e', 'enn'], ['ai', 'ainn'], ['oo', 'onn'], ['e', 'ennh']]) {
    assert.ok(rr.rhymesWith(a, b), `${a}／${b}`);
  }
  for (const [a, b] of [['au', 'io'], ['ap', 'a'], ['at', 'a'], ['ue', 'e'], ['an', 'ann'], ['ang', 'an'], ['o', 'oo']]) {
    assert.ok(!rr.rhymesWith(a, b), `${a}／${b}`);
  }
  assert.equal(rr.whyNot('io', 'au'), '-iau 和 -io 不押');
  assert.match(rr.whyNot('ap', 'a'), /-p、-t、-k/);
  assert.match(rr.whyNot('ue', 'e'), /介音/);
  assert.equal(rr.whyNot('inn', 'i'), '', '算押就沒有不押的原因');
  assert.equal(rr.whyNot('ing', 'ng'), '');
  // 設定可以改回來
  assert.ok(!rr.rhymesWith('i', 'inn', { nasal: false }));
  assert.equal(rr.whyNot('inn', 'i', { nasal: false }), '口音韻和鼻音韻分開押，i 不配 inn');
  assert.ok(rr.rhymesWith('au', 'io', { iauIo: true }));
  assert.ok(!rr.rhymesWith('e', 'eh', { checkedH: false }));
});

test('押韻類：整首的 -h 算押（白 pe̍h、冊 tsheh 和 e 韻）；鼻化的青 tshenn 也和 e 韻押', () => {
  const eh = lyrics([E1, L('雲霧圍山一片白', 'hûn bū uî suann tsi̍t phìnn pe̍h'), L('阿君燈下讀詩冊', 'a kun ting ē tha̍k si tsheh'), E4]);
  assert.deepEqual(eh.errors, []);
  assert.equal(eh.rhyme, 'e');
  assert.equal(eh.rhymeCount, 4);
  const nasal = lyrics([E1, E2, E3, L('歌聲送到茶園青', 'kua siann sàng kàu tê hn̂g tshenn')]);
  assert.deepEqual(nasal.errors, []);
  assert.deepEqual([nasal.rhyme, nasal.rhymeCount, nasal.rhymePattern, nasal.score.max], ['e', 4, 'AAAA', 4]);
});

/* ------------------------------------------------------------------ */
/* 押韻句數與等級                                                       */
/* ------------------------------------------------------------------ */

// 使用者的決定改了行為：前二後二（AABB）算押韻完整（4 分）；只押三句接受不了；兩句同韻時前二後二改得比較少就照前二後二提示
test('韻式：AAAA、AABB 押韻完整；剛好三句同韻 rhyme_3（quality）；兩句以下 rhyme_lt3（fatal，1 分）', () => {
  const four = lyrics(GOOD);
  assert.deepEqual([four.rhymeCount, four.rhymePattern, four.rhymeComplete, four.rhymingLines], [4, 'AAAA', true, [1, 2, 3, 4]]);
  assert.ok(!codes(four).some((c) => c.startsWith('rhyme')));
  assert.equal(four.ok, true);

  // 前二後二：第 1、2 句 e，第 3、4 句 uann（a 前的介音不算，口鼻算押：a 類）
  const AANN3 = L('思念親像山頂肝', 'su liām tshin tshiūnn suann tíng kuann');
  const aabb = lyrics([E1, E2, AANN3, ANN4]);
  assert.deepEqual([aabb.rhymePattern, aabb.rhymeComplete, aabb.rhymingLines, aabb.rhyme, aabb.rhymeCount], ['AABB', true, [1, 2, 3, 4], 'e', 2]);
  assert.ok(!codes(aabb).some((c) => c.startsWith('rhyme')));
  assert.equal(aabb.score.max, 4);
  assert.match(aabb.score.reasons[0], /前二後二：4 分/);
  assert.equal(score.acceptable(aabb), true);

  const three = lyrics([E1, E2, IK3, E4]);
  assert.deepEqual([three.rhymeCount, three.rhymePattern, three.rhymeComplete, three.rhymingLines], [3, 'AAA', false, [1, 2, 4]]);
  const i3 = three.issues.filter((i) => i.code === 'rhyme_3');
  assert.deepEqual(i3.map((i) => [i.level, i.line]), [['quality', 3]]);
  // 使用者的決定改了行為：句尾聲調不寫進寫歌的指示，修正提示列同韻的字、不分聲調
  assert.match(i3[0].message, /^第 3 句韻腳是 ik，和第 1 句的 e 不押韻；e 韻可用：.*細 sè/);
  assert.ok(!/聲可用/.test(i3[0].message));
  assert.equal(three.ok, false);
  assert.ok(three.errors.includes(i3[0].message), 'quality 也放進 errors');
  assert.equal(three.score.max, 3);
  assert.equal(score.acceptable(three), false, '只押三句接受不了，要送回修正');

  // e、e、ik、a：兩句同韻 → 1 分；改第 4 句押第 3 句的 ik 就是前二後二，比改成四句同韻少改一句
  const two = lyrics([E1, E2, IK3, ANN4]);
  assert.deepEqual([two.rhymeCount, two.rhymePattern], [2, 'AA']);
  const lt3 = two.issues.filter((i) => i.code === 'rhyme_lt3');
  assert.deepEqual(lt3.map((i) => [i.level, i.line]), [['fatal', 4]]);
  assert.match(lt3[0].message, /^第 4 句韻腳是 ann，和第 3 句的 ik 不押韻（前二後二：第 1、2 句已經押 e，第 3、4 句押同一個韻就好）/);
  assert.equal(two.score.max, 1);

  // ABAB：改成四句同韻和前二後二一樣要改兩句，照四句同韻提示
  const abab = lyrics([E1, ANN4, E3, ANN4]);
  assert.equal(abab.rhymePattern, 'ABAB');
  assert.deepEqual(abab.issues.filter((i) => i.code === 'rhyme_lt3').map((i) => [i.level, i.line, i.detail.target]), [['fatal', 1, 'a'], ['fatal', 3, 'a']]);
  assert.equal(abab.score.max, 1);

  // 不判押韻（實驗室 rhyme none）：沒有押韻問題，但韻式照算
  const none = lyrics([E1, E2, IK3, ANN4], { rhyme: 'none' });
  assert.ok(!codes(none).some((c) => c.startsWith('rhyme') || c.startsWith('tone')));
  assert.equal(none.rhyme, null);
  assert.deepEqual([none.rhymeCount, none.rhymePattern], [2, 'AA']);
});

test('韻式：四句都不同韻（none）照前二後二提示時，不說哪一對「已經押」', () => {
  const I2 = L('山頂開花一大枝', 'suann tíng khui hue tsi̍t tuā ki');
  const ONG3 = L('雲霧圍山滿山崗', 'hûn bū uî suann muá suann kong');
  const none = lyrics([E1, I2, ONG3, ANN4]);
  assert.equal(none.rhymePattern, 'none');
  const msgs = none.issues.filter((i) => i.code === 'rhyme_lt3').map((i) => i.message);
  assert.deepEqual(none.issues.filter((i) => i.code === 'rhyme_lt3').map((i) => i.line), [2, 4]);
  for (const m of msgs) {
    assert.ok(!m.includes('已經押'), m);
    assert.ok(m.includes('（前二後二：第 1、2 句押同一個韻、第 3、4 句押同一個韻）'), m);
  }
  assert.equal(none.score.max, 1);
});

test('預估分數：只帶 rhymeCount 重算報告（拿掉幾個 issue 後）時，前二後二照樣 4 分；rhymeFields 整組帶著時韻式也對', () => {
  const AANN3 = L('思念親像山頂肝', 'su liām tshin tshiūnn suann tíng kuann');
  for (const [lines, max, pattern] of [[[E1, E2, AANN3, ANN4], 4, 'AABB'], [[E1, ANN4, E3, ANN4], 1, 'ABAB'], [[E1, E2, IK3, E4], 3, 'AAA']]) {
    const r = lyrics(lines);
    assert.equal(r.rhymePattern, pattern);
    const partial = check.buildReport(r.issues, { rhyme: r.rhyme, rhymeCount: r.rhymeCount, toneOk: r.toneOk });
    assert.equal(partial.score.max, max, `${pattern}：只帶 rhymeCount`);
    const full = check.buildReport(r.issues, check.rhymeFields(r));
    assert.deepEqual([full.score.max, full.score.rhymePattern, full.rhymingLines], [max, pattern, r.rhymingLines]);
  }
});

test('預估分數：剛好四句、韻腳一句都讀不出來是 1 分（看不出有三句押韻），不說「四句都押」', () => {
  const bad = (l) => L(l.han, 'xx xx xx xx xx xx xx');
  const u = lyrics(GOOD.map(bad));
  assert.deepEqual([u.rhymePattern, u.rhymeComplete], [null, false]);
  assert.equal(u.score.max, 1);
  assert.deepEqual(u.score.reasons, ['讀不出韻腳，看不出有三句押韻：一律 1 分']);
  assert.ok(u.score.blocked.includes('台羅不對'));
  assert.equal(score.acceptable(u), false);
  assert.equal(score.estimateScore({ issues: [], rhymePattern: null }).max, 1);
  // 不是四句：句數已經是 1 分，不另外說讀不出韻腳
  const three = lyrics([E1, E2, E3]);
  assert.equal(three.score.max, 1);
  assert.ok(!three.score.reasons.some((r) => r.includes('讀不出韻腳')), three.score.reasons.join());
});

test('台羅只對漢字：七個漢字加一個逗號，台羅七個音節不算錯（只報非漢字字元），韻腳、逐字格線照漢字對', () => {
  const COMMA = { han: '阮佇溪邊，等君茶', tailo: 'guán tī khe pinn tán kun tê', split: '阮佇／溪邊／等君茶' };
  const p = lyrics([COMMA, E2, E3, E4]);
  assert.deepEqual(p.issues.filter((i) => i.line === 1 && i.level !== 'note').map((i) => i.code), ['chars']);
  assert.deepEqual([p.rhymePattern, p.score.max, p.score.blocked], ['AAAA', 4, ['有漢字以外的字元']]);
  const short = lyrics([Object.assign({}, COMMA, { tailo: 'guán tī khe pinn tán kun' }), E2, E3, E4]);
  assert.ok(short.errors.some((e) => e.includes('的台羅有 6 個音節，漢字有 7 個')), short.errors.join('\n'));
  const a = check.analyzeLine(COMMA, data);
  assert.deepEqual([a.cells.length, a.cells[4].char, a.cells[4].syllable, a.cells[7].char, a.cells[7].syllable, a.rhyme], [8, '，', null, '茶', 'tê', 'e']);
  const extra = check.analyzeLine({ han: '阮佇', tailo: 'guán tī tê' }, data);
  assert.deepEqual(extra.cells.map((c) => [c.char, c.syllable]), [['阮', 'guán'], ['佇', 'tī'], [null, 'tê']]);
});

test('華語詞：教育部辭典有收的「非常」不算華語詞', () => {
  assert.deepEqual(check.mandarinWords('心肝非常想見君'), []);
  assert.ok(!check.MANDARIN_WORDS.includes('非常'));
});

test('韻式（rhyme-rules.js 的 rhymePattern）：四句的押韻類 → AAAA、AABB、AAA、ABAB、ABBA、AA、none；算不出的句子湊不成完整的韻式', () => {
  assert.equal(rr.rhymePattern(['e', 'e', 'e', 'e']), 'AAAA');
  assert.equal(rr.rhymePattern(['e', 'e', 'a', 'a']), 'AABB');
  assert.equal(rr.rhymePattern(['e', 'e', 'e', 'a']), 'AAA');
  assert.equal(rr.rhymePattern(['a', 'e', 'e', 'e']), 'AAA');
  assert.equal(rr.rhymePattern(['e', 'a', 'e', 'a']), 'ABAB');
  assert.equal(rr.rhymePattern(['e', 'a', 'a', 'e']), 'ABBA');
  assert.equal(rr.rhymePattern(['e', 'e', 'a', 'i']), 'AA');
  assert.equal(rr.rhymePattern(['e', 'a', 'i', 'o']), 'none');
  assert.equal(rr.rhymePattern(['e', 'e', null, null]), 'AA', '算不出的兩句不能當成前二後二');
  assert.equal(rr.rhymePattern(['e', 'e', null, 'e']), 'AAA');
  assert.equal(rr.rhymePattern([null, null, null, null]), null);
  assert.equal(rr.rhymePattern(['e', 'e', 'e']), null);
  assert.deepEqual(rr.COMPLETE_PATTERNS, ['AAAA', 'AABB']);
  const g = rr.rhymeGroups(['e', 'e', 'ann', 'a']);
  assert.deepEqual([g.pattern, g.complete, g.rhyming], ['AABB', true, [0, 1, 2, 3]]);
});

/* ------------------------------------------------------------------ */
/* 句尾聲調                                                             */
/* ------------------------------------------------------------------ */

// 使用者的決定改了行為：句尾聲調從 style（要修正）改成 note（只提醒），也不再是 5 分的條件
test('句尾聲調：第 2、4 句 1／5／8、第 3 句 2／3／4／7、第 1 句不限；只提醒（note），不送回、不扣分、不算 5 分條件', () => {
  assert.deepEqual(rr.RHYME_RULES.tonesHigh, [1, 5, 8]);
  assert.deepEqual(rr.RHYME_RULES.tonesLow, [2, 3, 4, 7]);
  const tones = (r) => r.issues.filter((i) => i.code.startsWith('tone'));
  const good = lyrics(GOOD);
  assert.deepEqual(tones(good), []);
  assert.equal(good.toneOk, true);
  assert.ok(!('bonus' in good.score));
  assert.deepEqual(score.FIVE_POINT, ['起興', '比喻', '對答扣題']);

  // 第 1 句第 2 聲：不限
  assert.deepEqual(tones(lyrics([L('早起上山看溪底', 'tsá khí tsiūnn suann khuànn khe té'), E2, E3, E4])), []);

  // 第 2 句第 2 聲、第 3 句第 5 聲
  const bad = lyrics([E1, L('雲霧圍山若溪底', 'hûn bū uî suann ná khe té'), L('心肝想欲啉杯茶', 'sim kuann siūnn beh lim pue tê'), E4]);
  assert.deepEqual(tones(bad).map((i) => [i.code, i.level, i.line]), [['tone_2_4', 'note', 2], ['tone_3', 'note', 3]]);
  assert.equal(bad.ok, true);
  assert.deepEqual(bad.errors, []);
  assert.ok(tones(bad).every((i) => bad.warnings.includes(i.message)), '聲調放在 warnings');
  // 決定 3 改了說法：聲調是講義的建議，寫成「講義建議」，不寫成「傳統上」
  assert.equal(tones(bad)[0].message, '第 2 句句尾「底」té 是第 2 聲；講義建議第 2、4 句的句尾用起懸調（第 1、5 聲，或入聲第 8 聲）（只提醒，不會退回）');
  assert.match(tones(bad)[1].message, /講義建議第 3 句的句尾用仄聲（第 2、3、7 聲，或入聲第 4 聲）/);
  assert.ok(tones(bad).every((i) => !i.message.includes('傳統上')));
  assert.equal(bad.toneOk, false);
  assert.equal(bad.score.max, 4, '聲調不影響預估分數');
  assert.equal(score.needsRepair(bad), false);
  assert.deepEqual(score.repairList(bad), []);
  assert.equal(score.nextStep(bad, { canRepair: true }), 'pass');

  // 讀不出聲調的不判；不是四句不判
  assert.deepEqual(tones(lyrics([E1, L('雲霧圍山若白qq', 'hûn bū uî suann ná pe̍h qq'), E3, E4])), []);
  assert.deepEqual(tones(lyrics([E1, E2, E3])), []);
});

// 使用者的決定改了行為：只差聲調的歌不再送回修正
test('句尾聲調：只差聲調的歌第一次就交出（不送回修正）；別的問題送回修正時，修正訊息也不帶聲調', async () => {
  const toneBad = personal([E1, E2, L('心肝想欲啉杯茶', 'sim kuann siūnn beh lim pue tê'), E4]);
  const m = fakeModel([fakeResponse(toneBad), fakeResponse(personal(GOOD))]);
  const events = [];
  const r = await compose({ answers: ANSWERS }, { model: m, onEvent: (e) => events.push(e) });
  assert.equal(m.calls.length, 1);
  assert.deepEqual([r.checks.attempts, r.checks.attempt, r.checks.accepted, r.checks.score.max], [1, 1, false, 4]);
  assert.deepEqual(events.filter((e) => e.stage === 'check'), [{ stage: 'check', ok: true }]);
  assert.ok(r.checks.issues.some((i) => i.code === 'tone_3' && i.level === 'note'));
  assert.ok(r.checks.warnings.some((w) => w.startsWith('第 3 句句尾「茶」')));

  // 第 2 句八個字（要修）＋第 3 句聲調不合（只提醒）：修正訊息只有八個字那一條
  const eight = L('雲霧圍山親像白紗', 'hûn bū uî suann tshin tshiūnn pe̍h se', '');
  const both = fakeModel([fakeResponse(personal([E1, eight, L('心肝想欲啉杯茶', 'sim kuann siūnn beh lim pue tê'), E4])), fakeResponse(personal(GOOD))]);
  const fixed = await compose({ answers: ANSWERS }, { model: both });
  assert.equal(fixed.checks.attempts, 2);
  const repair = both.calls[1].messages[2].content;
  assert.ok(repair.includes('是 8 個字') && !repair.includes('聲調') && !repair.includes('句尾「茶」'), repair);
});

/* ------------------------------------------------------------------ */
/* 聲韻調索引                                                           */
/* ------------------------------------------------------------------ */

test('聲韻調索引：押韻類＋聲調 → 字與兩字詞（附台羅、次數、出處）；韻母、音節都查得到', () => {
  const ai = rindex.lookup(data, { rhyme: 'ai', tones: [1, 5, 8] });
  assert.equal(ai.cls, 'ai');
  assert.deepEqual(ai.tones, [1, 5, 8]);
  assert.ok(ai.chars.length > 10);
  assert.ok(ai.chars.some((c) => c.han === '來' && c.tailo === 'lâi' && c.source === 'song' && c.end > 0));
  for (const c of [...ai.chars, ...ai.words]) {
    assert.ok([1, 5, 8].includes(c.tone), c.han);
    assert.equal(rr.rhymeClass(c.rhyme), 'ai', c.han);
    assert.ok(['song', 'dict'].includes(c.source));
    assert.equal(typeof c.count, 'number');
  }
  assert.ok(ai.words.length && ai.words.every((w) => Array.from(w.han).length === 2 && w.tailo.split('-').length === 2));
  assert.deepEqual(rindex.SOURCES, { song: '傳統歌詞', dict: '辭典' });

  // e 韻含 eh 與鼻化的 enn：起懸調有 -h 第 8 聲的白、鼻化的青，仄聲有 -h 第 4 聲的冊
  const eHigh = rindex.lookup(data, { rhyme: 'e', tones: rr.RHYME_RULES.tonesHigh });
  assert.deepEqual(eHigh.members, ['e', 'eh', 'enn']);
  assert.equal(eHigh.label, 'e 韻（含 eh、enn）');
  assert.ok(eHigh.chars.some((c) => c.han === '白' && c.tone === 8));
  assert.ok(eHigh.chars.some((c) => c.han === '青' && c.rhyme === 'enn'));
  assert.ok(rindex.lookup(data, { rhyme: 'eh', tones: rr.RHYME_RULES.tonesLow }).chars.some((c) => c.han === '冊' && c.tone === 4));
  assert.equal(rindex.lookup(data, { rhyme: 'enn' }).cls, 'e');
  assert.ok(!rindex.classes(data).some((c) => c.endsWith('nn')), '鼻化併進口音的類');

  assert.equal(rindex.parseRhyme('uai'), 'ai');
  assert.equal(rindex.parseRhyme('lâi'), 'ai');
  assert.equal(rindex.parseRhyme('-iau'), 'au');
  assert.equal(rindex.parseRhyme('ING'), 'ing');
  assert.equal(rindex.parseRhyme('xyz'), null);
  assert.deepEqual(rindex.lookup(data, { rhyme: 'xyz' }).chars, []);
  assert.equal(rindex.lookup(data, { rhyme: 'ai', limit: 3 }).chars.length, 3);
  assert.ok(rindex.lookup(data, { rhyme: 'ai', source: 'dict' }).chars.every((c) => c.source === 'dict'));

  // 不收粗話、借音字（韻腳表的 RHYME_SKIP 與投影幕的封鎖名單）
  const { isBlockedWord } = lib('blocklist.js');
  for (const cls of rindex.classes(data)) {
    const r = rindex.lookup(data, { rhyme: cls });
    for (const c of [...r.chars, ...r.words]) {
      assert.ok(!Array.from(c.han).some((x) => rindex.RHYME_SKIP.has(x)) && !isBlockedWord(c.han, {}), c.han);
    }
  }
  // 修正訊息的提示與系統指示的兩欄
  assert.match(rindex.hint(data, 'ai', [1, 5]), /^；ai 韻、第 1、5 聲可用：來 lâi、/);
  assert.match(rindex.hint(data, 'ai'), /^；ai 韻可用：/);
  assert.equal(rindex.hint(data, 'xyz', [1]), '');
  for (const row of rindex.table(data)) {
    assert.ok(row.high.every((c) => [1, 5, 8].includes(c.tone)) && row.low.every((c) => [2, 3, 4, 7].includes(c.tone)), row.cls);
    assert.ok(row.high.length <= 12 && row.low.length <= 12);
  }
});

/* ------------------------------------------------------------------ */
/* 華語詞                                                               */
/* ------------------------------------------------------------------ */

test('華語：單字（很、吃、不…）只是 note；兩字詞 1、2 個是 quality，3 個以上全部 fatal', () => {
  assert.ok(check.MANDARIN_CHARS.includes('很') && check.MANDARIN_WORDS.includes('我們') && !check.MANDARIN_WORDS.includes('很'));
  const char = lyrics([E1, E2, L('心肝很想講一下', 'sim kuann hun siūnn kóng tsi̍t ē'), L('歌聲不送你的家', 'kua siann put sàng lí ê ke')]);
  assert.equal(char.ok, true, char.errors.join('\n'));
  assert.deepEqual(char.issues.filter((i) => i.code === 'mandarin_char').map((i) => [i.level, i.line, i.detail.word]), [['note', 3, '很'], ['note', 4, '不']]);
  assert.equal(char.score.max, 4);

  const W1 = L('我們想欲講一下', 'guá bûn siūnn beh kóng tsi̍t ē');
  const W2 = L('現在上山來挽茶', 'hiān tsāi tsiūnn suann lâi bán tê');
  const W3 = L('歌聲送到你們家', 'kua siann sàng kàu lí bûn ke');
  const one = lyrics([E1, E2, W1, E4]);
  assert.deepEqual(one.issues.filter((i) => i.code === 'mandarin_word').map((i) => i.level), ['quality']);
  assert.equal(one.score.max, 3);
  const two = lyrics([W2, E2, W1, E4]);
  assert.deepEqual(two.issues.filter((i) => i.code === 'mandarin_word').map((i) => i.level), ['quality', 'quality']);
  assert.equal(two.score.max, 2);
  const three = lyrics([W2, E2, W1, W3]);
  assert.deepEqual(three.issues.filter((i) => i.code === 'mandarin_word').map((i) => i.level), ['fatal', 'fatal', 'fatal']);
  assert.equal(three.score.max, 1);
  // 歌名的兩字詞照舊是錯誤，單字只提醒
  const t = check.checkSong({ song: { title: '我們很好', lines: GOOD } }, { data, lyricsOnly: true });
  assert.deepEqual(t.issues.filter((i) => /^mandarin/.test(i.code)).map((i) => [i.code, i.level]), [['mandarin_title', 'fatal'], ['mandarin_char', 'note']]);
});

/* ------------------------------------------------------------------ */
/* 2+2+3                                                                */
/* ------------------------------------------------------------------ */

test('2+2+3：split 沒寫（精靈的歌）、不是 2／2／3、接起來不是那一句 → fatal；手打的沒寫 split 只提醒', () => {
  const sp = (split) => lyrics([E1, E2, Object.assign({}, E3, { split }), E4]).issues.filter((i) => i.code === 'split' || i.code === 'split_missing');
  assert.deepEqual(sp('心肝／想欲／講一下'), []);
  assert.deepEqual(sp(['心肝', '想欲', '講一下']), [], '陣列也可以');
  assert.deepEqual(sp('心肝 / 想欲 / 講一下'), [], '半形斜線與空白也認得');
  const missing = sp('');
  assert.deepEqual(missing.map((i) => [i.code, i.level, i.line]), [['split', 'fatal', 3]]);
  assert.match(missing[0].message, /第 3 句沒有寫 split.*透早／上山／踏茶路/);
  const shape = sp('心肝想／欲講／一下');
  assert.equal(shape[0].level, 'fatal');
  assert.match(shape[0].message, /要切成 2／2／3 個字/);
  assert.match(sp('心肝／想欲講一下')[0].message, /要切成 2／2／3/);
  const mismatch = sp('心肝／想欲／唱一曲');
  assert.match(mismatch[0].message, /接起來是「心肝想欲唱一曲」，和歌詞「心肝想欲講一下」不一樣/);
  // 沒有要求 split（實驗室手打的歌詞）：note
  const hand = check.checkSong({ song: { title: 't', lines: [E1, E2, { han: E3.han, tailo: E3.tailo }, E4] } }, { data, lyricsOnly: true });
  assert.deepEqual(hand.issues.filter((i) => i.code.startsWith('split')).map((i) => [i.code, i.level]), [['split_missing', 'note']]);
  assert.equal(hand.ok, true);
  // readReply 把 split 字串轉成陣列
  const out = claude.readReply({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ song: { lines: { l1: E1, l2: E2, l3: E3, l4: Object.assign({}, E4, { split: '' }) } } }) }] });
  assert.deepEqual(out.song.lines[0].split, ['早起', '上山', '來挽茶']);
  assert.deepEqual(out.song.lines[3].split, []);
  // 逐句分析帶 split 與 splitOk
  const a = check.analyzeSong([E1, E2, Object.assign({}, E3, { split: '心肝想／欲講／一下' }), { han: E4.han, tailo: E4.tailo }], data);
  assert.deepEqual(a.lines.map((l) => l.splitOk), [true, true, false, null]);
});

/* ------------------------------------------------------------------ */
/* 預估分數                                                             */
/* ------------------------------------------------------------------ */

test('estimateScore：骨架錯 1；兩個華語詞 2；一個華語詞或只押三句 3；兩項問題再降一級；押韻完整（AAAA、AABB）4；語意、整句華語語法、5 分要人判斷', () => {
  const I = (code, level, line) => ({ code, level, line, detail: {}, message: code });
  const est = (issues, extra) => score.estimateScore(Object.assign({ issues }, extra || {}));
  assert.equal(est([I('length', 'fatal', 2)]).max, 1);
  assert.match(est([I('length', 'fatal', 2)]).reasons[0], /字數或句數不對（第 2 句）：一律 1 分/);
  assert.equal(est([I('split', 'fatal', 1)]).max, 1);
  assert.equal(est([I('rhyme_lt3', 'fatal', 3)]).max, 1);
  // 決定 1 改了行為：rhymeCount 是最大一組的句數，前二後二也是 2，所以只有 rhymeCount 時照 issues 判斷，不當成押韻不到三句
  assert.equal(est([], { rhymeCount: 2 }).max, 4, '只有 rhymeCount（AABB 也是 2）、沒有押韻問題：不扣分');
  assert.equal(est([I('rhyme_lt3', 'fatal', 3)], { rhymeCount: 2 }).max, 1);
  assert.equal(est([], { rhymePattern: 'ABAB' }).max, 1);
  assert.equal(est([], { rhymePattern: 'AABB' }).max, 4, '前二後二算四句都押');
  assert.equal(est([], { rhymePattern: 'AAA' }).max, 3);
  assert.equal(est([I('mandarin_word', 'quality')], { rhymePattern: 'AAA' }).max, 2);
  assert.equal(est([I('mandarin_word', 'quality'), I('mandarin_word', 'quality'), I('mandarin_word', 'quality')]).max, 1);
  assert.equal(est([I('mandarin_word', 'quality'), I('mandarin_word', 'quality')]).max, 2);
  assert.equal(est([I('mandarin_word', 'quality')]).max, 3);
  assert.equal(est([I('rhyme_3', 'quality', 3)], { rhymeCount: 3 }).max, 3);
  const both = est([I('mandarin_word', 'quality'), I('rhyme_3', 'quality', 3)], { rhymeCount: 3 });
  assert.equal(both.max, 2, '一個華語詞＋只押三句');
  assert.ok(both.reasons.includes('同一葩有兩項問題：再降一級'));
  assert.deepEqual(both.needsJudge, ['語意', '整句華語語法']);
  assert.equal(est([I('mandarin_word', 'quality'), I('mandarin_word', 'quality'), I('rhyme_3', 'quality', 3)], { rhymeCount: 3 }).max, 1);
  const clean = est([I('mandarin_char', 'note'), I('tone_3', 'note', 3)], { rhymePattern: 'AAAA', toneOk: false });
  assert.equal(clean.max, 4, '單字華語字與句尾聲調不扣分');
  assert.deepEqual(clean.needsJudge, ['語意', '整句華語語法', '5 分']);
  assert.deepEqual(clean.counts, { fatal: 0, quality: 0, note: 2 });
  assert.deepEqual([clean.rhymePattern, clean.rhymeComplete, clean.rhymeLines], ['AAAA', true, 4]);
  assert.ok(!('bonus' in est([], { rhymePattern: 'AAAA', toneOk: true })));
  assert.deepEqual(est([I('length', 'fatal', 1)]).needsJudge, []);
  // 也可以直接給 issues 陣列
  assert.equal(score.estimateScore([I('rhyme_3', 'quality', 3)]).max, 3);
  // 評分表與問題代碼
  assert.deepEqual(score.RUBRIC.map((r) => r.score), [1, 2, 3, 4, 5]);
  assert.deepEqual(score.LEVELS, ['fatal', 'quality', 'note']);
  assert.deepEqual(score.REPAIR_LEVELS, ['fatal', 'quality']);
  assert.equal(score.ISSUE_CODES.tone_3.level, 'note');
  assert.equal(score.ISSUE_CODES.rhyme_3.level, 'quality');
  for (const c of ['copy', 'blocked', 'chars', 'tailo', 'mandarin_title']) assert.equal(score.ISSUE_CODES[c].format, true, c);
  for (const c of ['length', 'split', 'rhyme_lt3']) assert.ok(!score.ISSUE_CODES[c].format, c);
  // check.js 產生的每個 issue 都有登記的代碼與等級
  const r = lyrics([L('現在上山來挽茶', 'hiān tsāi tsiūnn suann lâi bán tê'), L('雲霧圍山若溪底', 'hûn bū uî suann ná khe té'), IK3, E4]);
  for (const i of r.issues) {
    assert.ok(score.ISSUE_CODES[i.code], i.code);
    assert.ok(score.LEVELS.includes(i.level), i.level);
    assert.equal(typeof i.message, 'string');
    assert.equal(typeof i.detail, 'object');
  }
  assert.equal(r.score.max, 2);
});

/* ------------------------------------------------------------------ */
/* 修正用完時的接受條件                                                 */
/* ------------------------------------------------------------------ */

// 使用者的決定改了行為：每次檢查後接受得了（沒有 fatal、至少 3 分、押韻完整）就直接交出，3 分也不再修；只押三句接受不了
test('接受條件：每次檢查後接受得了就直接交出（一個華語詞 3 分也一樣）；只押三句、1、2 分要修，修不好就失敗；通過時 max 4', async () => {
  const pass = await compose({ answers: ANSWERS }, { model: fakeModel([fakeResponse(personal(GOOD))]) });
  assert.equal(pass.checks.attempts, 1);
  assert.equal(pass.checks.accepted, false);
  assert.equal(pass.checks.score.max, 4);
  assert.deepEqual(pass.checks.score.needsJudge, ['語意', '整句華語語法', '5 分']);

  const W1 = L('我們想欲講一下', 'guá bûn siūnn beh kóng tsi̍t ē');
  const oneWord = fakeModel([fakeResponse(personal([E1, E2, W1, E4]))]);
  const events = [];
  const a = await compose({ answers: ANSWERS }, { model: oneWord, onEvent: (e) => events.push(e) });
  assert.equal(oneWord.calls.length, 1, '3 分就接受，不再修正');
  assert.deepEqual([a.checks.attempts, a.checks.attempt, a.checks.accepted, a.checks.score.max], [1, 1, true, 3]);
  assert.deepEqual(events.filter((e) => e.stage === 'check'), [{ stage: 'check', ok: true, accepted: true }]);

  // 只押三句：送回修正（訊息點名第 3 句），修不好就失敗
  const three = fakeModel([fakeResponse(personal([E1, E2, IK3, E4]))]);
  await assert.rejects(compose({ answers: ANSWERS }, { model: three }), { code: 'still_invalid' });
  assert.equal(three.calls.length, 3);
  assert.ok(three.calls[1].messages[2].content.includes('第 3 句韻腳是 ik'));
  const fixed = fakeModel([fakeResponse(personal([E1, E2, IK3, E4])), fakeResponse(personal(GOOD))]);
  const f = await compose({ answers: ANSWERS }, { model: fixed });
  assert.deepEqual([fixed.calls.length, f.checks.attempts, f.checks.accepted, f.checks.score.max], [2, 2, false, 4]);

  // 一個華語詞＋只押三句 → 2 分 → 失敗
  const two = fakeModel([fakeResponse(personal([E1, E2, L('我們想欲唱一曲', 'guá bûn siūnn beh tshiùnn tsi̍t khik'), E4]))]);
  await assert.rejects(compose({ answers: ANSWERS }, { model: two }), { code: 'still_invalid' });
  // fatal（八個字）→ 失敗
  const eight = fakeModel([fakeResponse(personal([E1, L('雲霧圍山親像白紗', 'hûn bū uî suann tshin tshiūnn pe̍h se', ''), E3, E4]))]);
  await assert.rejects(compose({ answers: ANSWERS }, { model: eight }), { code: 'still_invalid' });
  // 時間不夠再修：接受得了的照樣交出，接受不了的 out_of_time（不修）
  const late = await compose({ answers: ANSWERS }, { model: fakeModel([fakeResponse(personal([E1, E2, W1, E4]))]), deadline: Date.now() + 1000 });
  assert.deepEqual([late.checks.attempts, late.checks.accepted], [1, true]);
  const lateBad = fakeModel([fakeResponse(personal([E1, E2, IK3, E4]))]);
  await assert.rejects(compose({ answers: ANSWERS }, { model: lateBad, deadline: Date.now() + 1000 }), { code: 'out_of_time' });
  assert.equal(lateBad.calls.length, 1);

  const Q = (code, level) => ({ code, level, detail: {}, message: code });
  assert.equal(score.nextStep({ issues: [] }, { canRepair: true }), 'pass');
  assert.equal(score.nextStep({ issues: [Q('mandarin_word', 'quality')], rhymePattern: 'AAAA' }, { canRepair: true }), 'accept');
  assert.equal(score.nextStep({ issues: [Q('mandarin_word', 'quality')], rhymePattern: 'AABB' }, { canRepair: true }), 'accept');
  assert.equal(score.nextStep({ issues: [Q('rhyme_3', 'quality')], rhymePattern: 'AAA' }, { canRepair: true }), 'repair');
  assert.equal(score.nextStep({ issues: [Q('rhyme_3', 'quality')], rhymePattern: 'AAA' }, { canRepair: false }), 'fail');
  assert.equal(score.nextStep({ issues: [Q('words', 'fatal')], rhymePattern: 'AAAA' }, { canRepair: false }), 'fail', '格式錯接受不了');
  assert.equal(score.acceptable({ issues: [Q('rhyme_3', 'quality')], rhymePattern: 'AAA' }, { requireRhyme: false }), true, '實驗室不要求押韻');
});

test('接受條件：中央模式盡量四句同韻（前二後二合格時請精靈改一次，改不成交出前二後二；只押三句要修，修不好失敗；精靈的歌要有 split）', async () => {
  const material = [{ han: '透早', tailo: 'thàu-tsá', mandarin: '清晨', count: 1 }, { han: '雲', tailo: 'hûn', mandarin: '雲', count: 1 }];
  const song = (lines) => ({ song: { title: '透早的茶山', lines: { l1: lines[0], l2: lines[1], l3: lines[2], l4: lines[3] }, translation: 't' }, used: { u1: '透早', u2: '雲', u3: '', u4: '' } });
  const lines = [L('透早上山來挽茶', 'thàu tsá tsiūnn suann lâi bán tê'), L('白雲圍山若白紗', 'pe̍h hûn uî suann ná pe̍h se'), E3, E4];
  const run = (model, extra) => composeCentral({ material, reference: central.referenceFor(0), history: [] }, Object.assign({ model, data }, extra));
  const ok = await run(fakeModel([fakeResponse(song(lines))]));
  assert.equal(ok.checks.attempts, 1);
  assert.equal(ok.checks.score.max, 4);
  assert.deepEqual([ok.song.rhymePattern, ok.song.rhymingLines], ['AAAA', [1, 2, 3, 4]]);

  // 2026-12-05 使用者：「兩個兩個也可以…但就是盡量先 4 個」
  const aabbLines = [lines[0], lines[1], L('思念親像山頂肝', 'su liām tshin tshiūnn suann tíng kuann'), ANN4];
  // 前二後二合格 → 請精靈改成四句同韻一次（照第 1、2 句的韻改第 3、4 句）；改好了就交改好的
  const events = [];
  const up = fakeModel([fakeResponse(song(aabbLines)), fakeResponse(song(lines))]);
  const fixed = await run(up, { onEvent: (e) => events.push(e) });
  assert.deepEqual([fixed.checks.attempts, fixed.checks.attempt, fixed.song.rhymePattern, fixed.song.rhymingLines, fixed.checks.accepted], [2, 2, 'AAAA', [1, 2, 3, 4], false]);
  const fix = up.calls[1].messages[2].content;
  assert.ok(fix.includes('只是押韻是前二後二') && fix.includes('盡量四句押同一個韻') && fix.includes('前二後二也可以'), fix);
  assert.ok(fix.includes('第 3 句韻腳是') && fix.includes('第 4 句韻腳是') && fix.includes('和第 1 句的 e 不押韻') && fix.includes('（要四句押同一個韻）'), fix);
  assert.ok(!fix.includes('前二後二：'), '不照前二後二改');
  assert.deepEqual(events.filter((e) => e.stage === 'check').map((e) => e.ok), [false, true], '改的那一次是 repair，最後通過');
  assert.ok(events.some((e) => e.stage === 'repair' && e.attempt === 1));
  // 改了還是前二後二 → 交出第一首（不算失敗，也不再修）
  const same = fakeModel([fakeResponse(song(aabbLines))]);
  const kept = await run(same);
  assert.deepEqual([same.calls.length, kept.checks.attempts, kept.checks.attempt, kept.song.rhymePattern, kept.checks.accepted], [2, 2, 1, 'AABB', false]);
  assert.deepEqual(kept.song.rhymingLines, [1, 2, 3, 4]);
  // 改壞了（只押三句、接受不了）→ 交出第一首
  const worse = fakeModel([fakeResponse(song(aabbLines)), fakeResponse(song([lines[0], lines[1], IK3, lines[3]]))]);
  const kept2 = await run(worse);
  assert.deepEqual([worse.calls.length, kept2.checks.attempt, kept2.song.rhymePattern], [2, 1, 'AABB']);
  // 改的那一次呼叫出錯 → 交出第一首
  let n = 0;
  const boom = async () => { n++; if (n === 2) throw new Error('boom'); return fakeResponse(song(aabbLines)); };
  const kept3 = await run(boom, { log: () => {} });
  assert.deepEqual([n, kept3.checks.attempt, kept3.song.rhymePattern, kept3.checks.accepted], [2, 1, 'AABB', false]);
  // 修正次數用完（maxRepairs 0）或剩下的時間不到 UPGRADE_MIN_MS → 直接交出前二後二，不多叫一次
  const noRep = fakeModel([fakeResponse(song(aabbLines))]);
  assert.equal((await run(noRep, { maxRepairs: 0 })).song.rhymePattern, 'AABB');
  assert.equal(noRep.calls.length, 1);
  const late = fakeModel([fakeResponse(song(aabbLines))]);
  assert.equal((await run(late, { deadline: Date.now() + 30000 })).song.rhymePattern, 'AABB');
  assert.equal(late.calls.length, 1);
  const { UPGRADE_MIN_MS } = lib('compose.js');
  assert.equal(UPGRADE_MIN_MS, 35000);

  // 只檢查時前二後二算押韻完整；給 rhyme 'four' 時不算（upgradeRepairs 拿它寫修正訊息）
  const out = song(aabbLines);
  out.song.lines = aabbLines;
  out.used = ['透早', '雲'];
  const loose = check.checkCentral(out, { data, offered: ['透早', '雲'], minUsed: 2, history: [] });
  const four = check.checkCentral(out, { data, offered: ['透早', '雲'], minUsed: 2, history: [], rhyme: 'four' });
  assert.deepEqual([loose.rhymeComplete, loose.score.max, four.rhymeComplete, four.score.max, four.rhymePattern], [true, 4, false, 1, 'AABB']);
  assert.deepEqual(four.rhymingLines, [1, 2]);
  const m = fakeModel([fakeResponse(song([lines[0], lines[1], IK3, lines[3]]))]);
  await assert.rejects(composeCentral({ material, reference: central.referenceFor(0), history: [] }, { model: m, data }), { code: 'still_invalid' });
  assert.equal(m.calls.length, 3);
  // 沒有 split → fatal，修不好就失敗
  const noSplit = lines.map((l) => ({ han: l.han, tailo: l.tailo, split: '' }));
  await assert.rejects(composeCentral({ material, reference: central.referenceFor(0), history: [] }, { model: fakeModel([fakeResponse(song(noSplit))]), data }), { code: 'still_invalid' });
});

test('自由實驗（實驗室規則）：韻式 pair 收 AAAA、AABB；all4 只收 AAAA；none 不判；硬規則沒過修正用完就失敗', async () => {
  const run = async (rhyme, lines) => free.runFree(
    free.cleanOptions({ source: 'words', words: '茶', reference: 'none', blend: 'inspire', rhyme, maxRepairs: 0 }, data).options,
    { model: fakeModel([fakeResponse({ reference_id: 'none', reference_note: 'x', song: { title: '茶山的歌', lines: { l1: lines[0], l2: lines[1], l3: lines[2], l4: lines[3] }, translation: 't' }, used: [] })]), data },
  );
  assert.deepEqual(free.RHYMES, ['pair', 'all4', 'none']);
  // 只押三句：實驗室不帶著問題接受（正式版修正用完時會接受）
  const three = await run('pair', [E1, E2, IK3, E4]);
  assert.deepEqual([three.ok, three.accepted, three.kind], [false, false, 'still_invalid']);
  assert.ok(three.report.issues.some((i) => i.code === 'rhyme_pattern' && i.level === 'fatal' && i.line === 3));
  // AABB（第 1、2 句 e，第 3、4 句 uann）：pair 通過，all4 不通過
  const AANN3 = L('思念親像山頂肝', 'su liām tshin tshiūnn suann tíng kuann');
  const pair = await run('pair', [E1, E2, AANN3, ANN4]);
  assert.deepEqual([pair.ok, pair.report.lab.pattern, pair.song.rhyme, pair.score.max], [true, 'AABB', 'e／ua', 4]);
  const t4 = await run('all4', [E1, E2, AANN3, ANN4]);
  assert.deepEqual([t4.ok, t4.kind], [false, 'still_invalid']);
  const tn = await run('none', [E1, E2, IK3, ANN4]);
  assert.deepEqual([tn.ok, tn.accepted], [true, false], '不判押韻：沒有要修的');
  assert.equal(tn.score.max, 1, '預估分數照評分標準（押韻不到三句）');
  assert.deepEqual(tn.song.lines[0].split, ['早起', '上山', '來挽茶']);
});

/* ------------------------------------------------------------------ */
/* 襯字（實驗室「檢查」）                                               */
/* ------------------------------------------------------------------ */

test('襯字：〔〕（）包起來的字不算字數、不參與 2+2+3，押韻看最後一個不是襯字的字；放寬時 8、9 字只提醒', () => {
  const padded = L('緊〔來〕挽予伊一籠尖', 'kín lâi bán hōo i tsi̍t lam tsiam', '緊挽／予伊／一籠尖');
  const ctx = { padding: true, requireSplit: false };
  const r = lyrics([padded, E2, E3, E4], ctx);
  assert.ok(!r.issues.some((i) => ['length', 'tailo', 'split'].includes(i.code)), r.errors.join('\n'));
  const tail = lyrics([L('早起上山來挽茶（啊）', 'tsá khí tsiūnn suann lâi bán tê ah', '早起／上山／來挽茶'), E2, E3, E4], ctx);
  assert.ok(!codes(tail, 'fatal').length, tail.errors.join('\n'));
  assert.equal(tail.rhymeCount, 4, '韻腳是茶，不是襯字啊');
  // 沒開 padding：括號是漢字以外的字元
  assert.ok(lyrics([padded, E2, E3, E4]).issues.some((i) => i.code === 'length'));

  const eight = L('緊來挽予伊一籠尖', 'kín lâi bán hōo i tsi̍t lam tsiam', '');
  const strict = lyrics([eight, E2, E3, E4], { requireSplit: false });
  assert.ok(strict.issues.some((i) => i.code === 'length' && i.level === 'fatal'));
  const loose = lyrics([eight, E2, E3, E4], { requireSplit: false, paddingLoose: true });
  assert.ok(!loose.issues.some((i) => i.code === 'length'));
  assert.deepEqual(loose.issues.filter((i) => i.code === 'padding_maybe').map((i) => [i.level, i.line]), [['note', 1]]);
  const ten = L('緊來緊來挽予伊一籠尖', 'kín lâi kín lâi bán hōo i tsi̍t lam tsiam', '');
  assert.ok(lyrics([ten, E2, E3, E4], { requireSplit: false, paddingLoose: true }).issues.some((i) => i.code === 'length' && i.level === 'fatal'));

  const a = check.analyzeLine(padded, data, { padding: true });
  assert.equal(a.hanCount, 7);
  assert.equal(a.paddingCount, 1);
  assert.equal(a.cells[1].char, '來');
  assert.equal(a.cells[1].padding, true);
  assert.equal(a.rhymeClass, 'am');
  assert.equal(a.splitOk, true);
});

test('襯字：split 照歌詞抄進襯字（〔〕、（）、半形括號；字串或陣列）也照 2+2+3 算；整段是襯字的不算一段；真的切錯照樣報', () => {
  const T = 'kín lâi bán hōo i tsi̍t lam tsiam';
  const sp = (han, tailo, split) => lyrics([L(han, tailo, split), E2, E3, E4], { padding: true }).issues.filter((i) => i.code.startsWith('split'));
  assert.deepEqual(sp('緊〔來〕挽予伊一籠尖', T, '緊〔來〕挽／予伊／一籠尖'), []);
  assert.deepEqual(sp('緊〔來〕挽予伊一籠尖', T, ['緊〔來〕挽', '予伊', '一籠尖']), [], '陣列也可以');
  assert.deepEqual(sp('緊（來）挽予伊一籠尖', T, '緊（來）挽／予伊／一籠尖'), []);
  assert.deepEqual(sp('緊(來)挽予伊一籠尖', T, '緊(來)挽 / 予伊 / 一籠尖'), [], '半形括號與斜線');
  assert.deepEqual(sp('緊〔來〕挽予伊一籠尖', T, '緊挽／予伊／一籠尖'), [], '沒抄襯字照舊算對');
  assert.deepEqual(sp('（啊）早起上山來挽茶', 'ah tsá khí tsiūnn suann lâi bán tê', '（啊）／早起／上山／來挽茶'), [], '整段是襯字的不算一段');
  const shape = sp('緊〔來〕挽予伊一籠尖', T, '緊〔來〕挽予／伊／一籠尖');
  assert.deepEqual(shape.map((i) => [i.code, i.level, i.line]), [['split', 'fatal', 1]]);
  assert.match(shape[0].message, /split「緊〔來〕挽予／伊／一籠尖」要切成 2／2／3/, '訊息照寫的原樣');
  const wrong = sp('緊〔來〕挽予伊一籠尖', T, '緊〔來〕挽／予伊／一籠茶');
  assert.match(wrong[0].message, /接起來是「緊挽予伊一籠茶」，和歌詞「緊挽予伊一籠尖」不一樣/, '接起來的字不含襯字');

  const a = check.analyzeLine(L('緊〔來〕挽予伊一籠尖', T, '緊〔來〕挽／予伊／一籠尖'), data, { padding: true });
  assert.deepEqual([a.split, a.splitCore, a.splitOk], [['緊〔來〕挽', '予伊', '一籠尖'], ['緊挽', '予伊', '一籠尖'], true]);
  assert.equal(check.analyzeLine(L('緊〔來〕挽予伊一籠尖', T, '緊〔來〕挽予／伊／一籠尖'), data, { padding: true }).splitOk, false);
});

test('2+2+3：不是剛好七個字的句子不判切法，逐句分析的 splitOk 是 null（和報告一樣）', () => {
  const eight = L('雲霧圍山親像白紗', 'hûn bū uî suann tshin tshiūnn pe̍h se', '雲霧／圍山／親像白紗');
  const six = L('雲霧圍山白紗', 'hûn bū uî suann pe̍h se', '雲霧／圍山／白紗');
  for (const ctx of [{}, { paddingLoose: true }]) {
    const r = lyrics([E1, eight, E3, six], ctx);
    assert.ok(!r.issues.some((i) => i.code === 'split'), '報告不判切法');
  }
  assert.deepEqual(check.analyzeSong([E1, eight, E3, six], data).lines.map((l) => l.splitOk), [true, null, true, null]);
  assert.equal(check.analyzeLine(eight, data).splitOk, null);
  // 襯字標出來、剩下七個字就照樣判
  const padded = L('雲霧圍山（親）像白紗', 'hûn bū uî suann tshin tshiūnn pe̍h se', '雲霧／圍山／像白紗');
  assert.equal(check.analyzeLine(padded, data, { padding: true }).splitOk, true);
});

/* ------------------------------------------------------------------ */
/* 逐句分析                                                             */
/* ------------------------------------------------------------------ */

test('逐句分析：押韻看押韻類、帶聲調與聲調規則', () => {
  const a = check.analyzeSong([E1, L('雲霧圍山一片白', 'hûn bū uî suann tsi̍t phìnn pe̍h'), L('心肝想欲啉杯茶', 'sim kuann siūnn beh lim pue tê'), E4], data);
  assert.equal(a.target, 'e');
  assert.equal(a.rhymeCount, 4);
  assert.deepEqual(a.rhymingWithTarget, [1, 2, 3, 4]);
  assert.equal(a.lines[1].rhyme, 'eh');
  assert.equal(a.lines[1].rhymeClass, 'e');
  assert.deepEqual(a.lines.map((l) => l.tone), [5, 8, 5, 1]);
  assert.deepEqual(a.lines.map((l) => l.toneRule), [null, 'high', 'low', 'high']);
  assert.deepEqual(a.lines.map((l) => l.toneOk), [null, true, false, true]);
  assert.equal(a.toneOk, false);
  assert.equal(a.lines[1].cells[6].tone, 8);
  assert.equal(a.lines[1].cells[6].rhymeClass, 'e');
});

/* ------------------------------------------------------------------ */
/* 系統指示與 schema                                                    */
/* ------------------------------------------------------------------ */

// 決定 1（口鼻算押）改了說明：suann、sann 的押韻類是 a（含 ann），不再寫成「ann 韻」；說明的例子要和 rhymeClass 算的一樣
test('押韻判定的說明（describeRules）：跟著設定變；口鼻算押時 suann 是「a 韻（含 ann）」；例子和程式算的一致；不帶頻率', () => {
  const { syllableInfo } = lib('tailo-ext.js');
  const cls = (s) => rr.rhymeClass(syllableInfo(s).rhyme);
  const on = rr.describeRules();
  assert.equal(on[0], 'a 前面的介音 i、u 不算（suann 和 sann 都是 a 韻（含 ann）、tsiau 和 tsau 都是 au 韻）');
  assert.ok(!on.some((t) => t.includes('ann 韻')), 'ann 不是一個押韻類');
  assert.ok(on.some((t) => t.startsWith('口音韻和鼻化韻算押') && t.includes('onn 是 oo 的鼻化，和 oo 押、不和 o 押')));
  // 說明裡的例子：程式真的這樣算
  assert.deepEqual(['suann', 'sann', 'ka'].map(cls), ['a', 'a', 'a']);
  assert.deepEqual(['tsiau', 'tsau'].map(cls), ['au', 'au']);
  for (const [a, b] of [['pe̍h', 'tê'], ['gue̍h', 'hue'], ['tsiah', 'ka'], ['kînn', 'i'], ['tshenn', 'tê'], ['suann', 'ka'], ['hōnn', 'tōo']]) {
    assert.equal(cls(a), cls(b), `${a}／${b} 押`);
  }
  for (const [a, b] of [['tsa̍p', 'tsa'], ['tshân', 'suann'], ['kang', 'kan'], ['tsiau', 'tshiò'], ['hue', 'tê'], ['ui', 'i'], ['hōnn', 'hó']]) {
    assert.notEqual(cls(a), cls(b), `${a}／${b} 不押`);
  }
  // 設定改回口鼻分開押時，說明跟著變回 ann 韻
  const off = rr.describeRules({ nasal: false });
  assert.equal(off[0], 'a 前面的介音 i、u 不算（suann 和 sann 都是 ann 韻、tsiau 和 tsau 都是 au 韻）');
  assert.equal(rr.rhymeClass('ann', { nasal: false }), 'ann');
  assert.ok(off.some((t) => t.startsWith('口音韻和鼻音韻分開押')) && !off.some((t) => t.includes('onn 是 oo')));
  assert.deepEqual(rr.describePreferences({ nasal: false }), []);
  assert.ok(rr.describeRules({ iauIo: true }).includes('-iau 和 -io 算押（tsiau 和 tshiò 押）'));
  assert.ok(rr.describeRules({ checkedH: false }).some((t) => t.startsWith('-h 收尾的入聲字和不是入聲的字不押')));
  // 決定 3：說明只寫評分標準與講義的建議，不帶從資料庫來的頻率
  for (const t of [...on, ...rr.describeTones(), ...rr.describePreferences()]) assert.ok(!/幾乎|少見|大多|多半|九成|9 成|傳統上多/.test(t), t);
  // 系統指示用的是這份說明；押韻表也沒有獨立的 ann 韻；句尾聲調寫成講義的建議；參考歌的襯字不寫頻率
  for (const s of [prompt.systemPrompt(data), prompt.centralSystemPrompt(data)]) {
    assert.ok(s.includes(`   - ${on[0]}`));
    assert.ok(!s.includes('ann 韻'));
    // 使用者的決定改了指示：句尾聲調不寫進寫歌的指示（只在評分時看）
    assert.ok(!s.includes('建議第 2、4 句的句尾從起懸調挑') && !s.includes('照傳統'));
    assert.ok(s.includes('如果有八、九個字的句子，那是照唱的記') && !s.includes('少數句子'));
    assert.ok(s.includes('簡體、異體字也一樣擋'));
    assert.ok(!/常見的句尾字|幾乎|少見|大多|多半|九成/.test(s), '不帶頻率');
  }
});

// 使用者的決定改了指示：硬規則只寫程式真的會檢查的；句尾聲調、口鼻分開改成傳統習慣；不放從資料庫得出的結論
test('系統指示：硬規則只寫程式檢查的（2+2+3、四句同韻或前二後二、只押三句退回、華語詞扣分、照抄、不雅詞）；聲調與口鼻分開是傳統習慣', () => {
  for (const s of [prompt.systemPrompt(data), prompt.centralSystemPrompt(data)]) {
    assert.ok(s.includes('每句照 2+2+3 構句') && s.includes('透早／上山／踏茶路') && s.includes('split'));
    if (s === prompt.systemPrompt(data)) assert.ok(s.includes('四句押同一個韻，或前二後二') && s.includes('只押三句也會退回'));
    else assert.ok(s.includes('盡量四句押同一個韻；真的湊不出，前二後二（第 1、2 句一個韻，第 3、4 句另一個韻）也可以；只押三句會退回') && s.includes('盡量四句都押它') && s.includes('真的湊不出四句同韻，才前二後二'), '投影幕盡量四句同韻');
    for (const t of rr.describeRules()) assert.ok(s.includes(t), t);
    // 使用者的決定改了指示：句尾聲調不寫進寫歌的指示（評審的評分 prompt 才判，見 tools/judge/judge.js）
    for (const t of rr.describeTones()) assert.ok(!s.includes(t), t);
    for (const t of rr.describePreferences()) assert.ok(s.includes(t), t);
    assert.ok(s.includes('口音韻和鼻化韻算押') && s.includes('-iau 和 -io 不押') && s.includes('同一個字押兩次可以') && s.includes('-p、-t、-k 收尾的不算'));
    const hard = s.slice(s.indexOf('# 格律'), s.indexOf('# 傳統習慣'));
    const custom = s.slice(s.indexOf('# 傳統習慣'), s.indexOf('# 用字'));
    assert.ok(hard.includes('程式逐條檢查') && !hard.includes('起懸調') && !hard.includes('分開押'));
    assert.ok(hard.includes('歌詞裡有一個就扣分，兩個以上會退回') && hard.includes('連續五個字相同') && hard.includes('不能有粗話'));
    assert.ok(custom.includes('程式只提醒，不退回') && !custom.includes('起懸調'));
    // 決定 3 改了指示：口鼻分開押只寫成講義的建議，不寫「傳統上多」這種從資料庫來的頻率
    assert.ok(!custom.includes('仄聲') && custom.includes('講義建議：口音韻和鼻化韻挑得到就分開押'));
    assert.ok(!/傳統上多|多分開|幾乎都/.test(s), '口鼻分押不寫頻率');
    assert.ok(s.includes('# 寫得好的方向（5 分）') && s.includes('起興') && s.includes('比喻') && s.includes('對答扣題'));
    assert.ok(s.includes('吃→食') && s.includes('不→毋') && s.includes('歌詞裡的單字不扣分'));
    assert.ok(/^e 韻（含 eh、enn）｜起懸調：[^｜\n]*茶 tê[^｜\n]*｜仄聲：[^\n]*細 sè/m.test(s), '口音和鼻化併成一類');
    assert.ok(!/^enn 韻｜/m.test(s));
    assert.ok(s.indexOf('</rhymes>') < s.indexOf('# 格律'));
    assert.ok(!/140 段|9 成以上|資料庫驗證/.test(s), '不放從資料庫得出的統計');
  }
  assert.ok(!/\bAI\b/.test(prompt.centralSystemPrompt(data)), '投影端的系統指示不提 AI');
});

test('schema：每一句都有 split（個人、中央、自由實驗），一樣是固定欄位、全部 required', () => {
  for (const schema of [claude.SCHEMA, claude.CENTRAL_SCHEMA, free.FREE_SCHEMA]) {
    const lines = schema.properties.song.properties.lines;
    for (const k of ['l1', 'l2', 'l3', 'l4']) {
      assert.deepEqual(lines.properties[k].required, ['han', 'tailo', 'split']);
      assert.equal(lines.properties[k].properties.split.type, 'string');
    }
  }
});

/* ------------------------------------------------------------------ */
/* 修正把歌改壞：交出最好的堪用版本                                     */
/* ------------------------------------------------------------------ */

// 第 2 句句尾 té 第 2 聲：只有 note（句尾聲調只提醒），預估 4 分
const TONE2 = L('雲霧圍山若溪底', 'hûn bū uî suann ná khe té');
const EIGHT = L('雲霧圍山親像白紗', 'hûn bū uî suann tshin tshiūnn pe̍h se', '');

// 使用者的決定改了行為：接受得了就直接交出，所以只差聲調的歌第一次就交出，不會再被修壞
test('只差聲調的 4 分歌第一次就交出，不會被修壞（個人、中央）；自由實驗的聲調是軟規則，一樣第一次就通過', async () => {
  const m = fakeModel([fakeResponse(personal([E1, TONE2, E3, E4])), fakeResponse(personal([E1, EIGHT, E3, E4]))]);
  const r = await compose({ answers: ANSWERS }, { model: m });
  assert.equal(m.calls.length, 1);
  assert.deepEqual([r.checks.attempts, r.checks.attempt, r.checks.accepted, r.checks.score.max], [1, 1, false, 4]);
  assert.equal(r.song.lines[1].han, TONE2.han);
  assert.ok(r.checks.issues.some((i) => i.code === 'tone_2_4' && i.level === 'note'));

  const material = [{ han: '透早', tailo: 'thàu-tsá', mandarin: '清晨', count: 1 }, { han: '雲', tailo: 'hûn', mandarin: '雲', count: 1 }];
  const song = (lines) => ({ song: { title: '透早的茶山', lines: { l1: lines[0], l2: lines[1], l3: lines[2], l4: lines[3] }, translation: 't' }, used: { u1: '透早', u2: '雲', u3: '', u4: '' } });
  const first = L('透早上山來挽茶', 'thàu tsá tsiūnn suann lâi bán tê');
  const cm = fakeModel([fakeResponse(song([first, L('白雲圍山若溪底', 'pe̍h hûn uî suann ná khe té'), E3, E4])), fakeResponse(song([first, EIGHT, E3, E4]))]);
  const c = await composeCentral({ material, reference: central.referenceFor(0), history: [] }, { model: cm, data });
  assert.equal(cm.calls.length, 1);
  assert.deepEqual([c.checks.attempts, c.checks.attempt, c.checks.accepted, c.checks.score.max], [1, 1, false, 4]);

  const reply = (lines) => fakeResponse({ reference_id: 'none', reference_note: 'x', song: { title: '茶山的歌', lines: { l1: lines[0], l2: lines[1], l3: lines[2], l4: lines[3] }, translation: 't' }, used: [] });
  const options = free.cleanOptions({ source: 'words', words: '茶', reference: 'none', blend: 'inspire', maxRepairs: 2 }, data).options;
  const f = await free.runFree(options, { model: fakeModel([reply([E1, TONE2, E3, E4]), reply([E1, EIGHT, E3, E4])]), data });
  assert.deepEqual([f.ok, f.accepted, f.kind, f.attempts, f.attempt, f.score.max], [true, false, null, 1, 1, 4]);
  assert.equal(f.song.lines[1].han, TONE2.han);
  assert.equal(f.output.song.lines[1].han, TONE2.han);
  // 一次都不合格：照舊交出最後一次、沒通過
  const bad = await free.runFree(options, { model: fakeModel([reply([E1, EIGHT, E3, E4])]), data });
  assert.deepEqual([bad.ok, bad.kind, bad.attempt], [false, 'still_invalid', 3]);
});

test('better／keepBest：分數高的好，一樣高時 quality 少的好；接受不了的不會被記成可以交出的版本', () => {
  assert.equal(score.better(lyrics(GOOD), lyrics([E1, E2, IK3, E4])), true);
  assert.equal(score.better(lyrics([E1, E2, IK3, E4]), lyrics(GOOD)), false);
  const W1 = L('我們想欲講一下', 'guá bûn siūnn beh kóng tsi̍t ē');
  assert.equal(score.better(lyrics([E1, TONE2, E3, E4]), lyrics([E1, E2, W1, E4])), true);
  assert.equal(score.keepBest(null, { report: lyrics([E1, E2, IK3, E4]) }), null, '只押三句接受不了');
  const good = { report: lyrics(GOOD) };
  const word = { report: lyrics([E1, E2, W1, E4]) };
  assert.equal(score.keepBest(null, word), word);
  assert.equal(score.keepBest(word, good), good);
  assert.equal(score.keepBest(good, word), good);
});


/* ------------------------------------------------------------------ */
/* 修正時的呼叫出錯                                                     */
/* ------------------------------------------------------------------ */

// 修正時這次呼叫的各種出錯：回應被截斷、壞 JSON、拒絕（readReply 丟）；連線、API 錯誤、時間預算到了（模型呼叫丟）
const LATE_FAILS = {
  max_tokens: (ok) => Object.assign({}, ok, { stop_reason: 'max_tokens' }),
  bad_json: (ok) => Object.assign({}, ok, { content: [{ type: 'text', text: '{"song":' }] }),
  refusal: (ok) => Object.assign({}, ok, { stop_reason: 'refusal', content: [] }),
  connection: () => { throw new Anthropic.APIConnectionError({ message: 'socket hang up' }); },
  api: () => { throw new Anthropic.InternalServerError(529, { type: 'error' }, 'overloaded', new Headers()); },
  timeout: () => { throw new Anthropic.APIUserAbortError(); },
};

/** 前幾次照 replies 回，之後每次都照 fail 出錯（fail 收到最後一個 reply，回傳壞掉的回應或直接丟錯） */
function lateFail(replies, fail) {
  const calls = [];
  const fn = async (params) => {
    calls.push(params);
    return calls.length <= replies.length ? replies[calls.length - 1] : fail(replies[replies.length - 1], params);
  };
  fn.calls = calls;
  return fn;
}

// 使用者的決定改了行為：接受得了的嘗試一定當下就交出，所以修正時出錯，之前的嘗試都接受不了，照舊丟原本的錯
test('修正時呼叫出錯：之前的嘗試都接受不了（接受得了的早就交出了），照舊丟同樣的錯、不記 recovered；被中止丟 aborted', async () => {
  for (const [kind, fail] of Object.entries(LATE_FAILS)) {
    const traces = [];
    const logs = [];
    const m = lateFail([fakeResponse(personal([E1, E2, IK3, E4]))], fail);
    await assert.rejects(
      compose({ answers: ANSWERS }, { model: m, onTrace: (t) => traces.push(t), log: (l) => logs.push(l) }),
      (e) => claude.describeError(e).kind === kind,
    );
    assert.equal(m.calls.length, 2, kind);
    assert.deepEqual(logs, [], kind);
    assert.equal(traces.filter((t) => t.type === 'recover').length, 0, kind);
  }
  await assert.rejects(compose({ answers: ANSWERS }, { model: lateFail([], LATE_FAILS.connection), log: () => {} }), Anthropic.APIConnectionError);
  // 被中止（手機斷線）：丟 aborted
  const ac = new AbortController();
  const aborting = lateFail([fakeResponse(personal([E1, E2, IK3, E4]))], () => { ac.abort(); throw new claude.SpiritError('aborted'); });
  await assert.rejects(compose({ answers: ANSWERS }, { model: aborting, signal: ac.signal, log: () => {} }), { code: 'aborted' });
});

test('修正時呼叫出錯：中央模式一樣照舊丟錯；自由實驗（硬規則全過才算）照舊丟錯', async () => {
  const material = [{ han: '透早', tailo: 'thàu-tsá', mandarin: '清晨', count: 1 }, { han: '雲', tailo: 'hûn', mandarin: '雲', count: 1 }];
  const song = (lines) => ({ song: { title: '透早的茶山', lines: { l1: lines[0], l2: lines[1], l3: lines[2], l4: lines[3] }, translation: 't' }, used: { u1: '透早', u2: '雲', u3: '', u4: '' } });
  const first = L('透早上山來挽茶', 'thàu tsá tsiūnn suann lâi bán tê');
  const logs = [];
  const cm = lateFail([fakeResponse(song([first, L('白雲圍山若白紗', 'pe̍h hûn uî suann ná pe̍h se'), IK3, E4]))], LATE_FAILS.timeout);
  await assert.rejects(composeCentral({ material, reference: central.referenceFor(0), history: [] }, { model: cm, data, log: (l) => logs.push(l) }), Anthropic.APIUserAbortError);
  assert.equal(cm.calls.length, 2);
  assert.deepEqual(logs, []);
  await assert.rejects(composeCentral({ material, reference: central.referenceFor(0), history: [] }, {
    model: lateFail([fakeResponse(song([first, EIGHT, E3, E4]))], LATE_FAILS.max_tokens), data, log: () => {},
  }), { code: 'max_tokens' });

  const reply = (lines) => fakeResponse({ reference_id: 'none', reference_note: 'x', song: { title: '茶山的歌', lines: { l1: lines[0], l2: lines[1], l3: lines[2], l4: lines[3] }, translation: 't' }, used: [] });
  const options = free.cleanOptions({ source: 'words', words: '茶', reference: 'none', blend: 'inspire', maxRepairs: 2 }, data).options;
  const traces = [];
  // 第 1 次只押三句（硬規則沒過）→ 修正時拒絕：沒有可以交出的版本，照舊丟錯
  await assert.rejects(free.runFree(options, { model: lateFail([reply([E1, E2, IK3, E4])], LATE_FAILS.refusal), data, onTrace: (t) => traces.push(t) }), { code: 'refusal' });
  assert.equal(traces.filter((t) => t.type === 'recover').length, 0);
  await assert.rejects(free.runFree(options, { model: lateFail([reply([E1, EIGHT, E3, E4])], LATE_FAILS.refusal), data }), { code: 'refusal' });
});

/* ------------------------------------------------------------------ */
/* 結果的 split                                                         */
/* ------------------------------------------------------------------ */

test('結果的 split 是「／」分開的字串（個人、中央），拿去檢查也照 2+2+3 算', async () => {
  const r = await compose({ answers: ANSWERS }, { model: fakeModel([fakeResponse(personal(GOOD))]) });
  assert.equal(r.song.lines[0].split, '早起／上山／來挽茶');
  assert.equal(lyrics(r.song.lines).score.max, 4, '帶到檢查頁照樣過');
  const material = [{ han: '透早', tailo: 'thàu-tsá', mandarin: '清晨', count: 1 }, { han: '雲', tailo: 'hûn', mandarin: '雲', count: 1 }];
  const lines = [L('透早上山來挽茶', 'thàu tsá tsiūnn suann lâi bán tê'), L('白雲圍山若白紗', 'pe̍h hûn uî suann ná pe̍h se'), E3, E4];
  const out = { song: { title: '透早的茶山', lines: { l1: lines[0], l2: lines[1], l3: lines[2], l4: lines[3] }, translation: 't' }, used: { u1: '透早', u2: '雲', u3: '', u4: '' } };
  const c = await composeCentral({ material, reference: central.referenceFor(0), history: [] }, { model: fakeModel([fakeResponse(out)]), data });
  assert.deepEqual(c.song.lines.map((l) => l.split), ['透早／上山／來挽茶', '白雲／圍山／若白紗', '心肝／想欲／講一下', '歌聲／送到／你的家']);
});

/* ------------------------------------------------------------------ */
/* 們、不                                                               */
/* ------------------------------------------------------------------ */

test('華語：帶「們」的詞（他們、人們、咱們）算華語詞（詞是前一個字＋們），不是兩個單字', () => {
  const he = lyrics([E1, E2, L('他們想欲講一下', 'thann bûn siūnn beh kóng tsi̍t ē'), E4]);
  assert.deepEqual(he.issues.filter((i) => /^mandarin/.test(i.code)).map((i) => [i.code, i.level, i.detail.word]), [['mandarin_word', 'quality', '他們']]);
  assert.equal(he.score.max, 3);
  assert.equal(lyrics([E1, E2, L('人們想欲講一下', 'lâng bûn siūnn beh kóng tsi̍t ē'), E4]).score.max, 3);
  assert.deepEqual(check.mandarinWords('咱們他们我們'), [['咱們', '阮、咱、恁、怹'], ['他们', '阮、咱、恁、怹'], ['我們', '阮、咱']]);
  assert.ok(!check.MANDARIN_CHARS.includes('們'), '們 不會單獨用');
  assert.ok(check.FORBIDDEN.includes('們'), '規格的清單不變');
  const t = check.checkSong({ song: { title: '他們的歌', lines: GOOD } }, { data, lyricsOnly: true });
  assert.deepEqual(t.issues.filter((i) => /^mandarin/.test(i.code)).map((i) => [i.code, i.detail.word]), [['mandarin_title', '他們']]);
  const s = prompt.systemPrompt(data);
  assert.ok(s.includes('還有其他帶「們」的詞（他們、人們、咱們…）'));
  const chars = s.split('\n').find((l) => l.includes('單字的華語字也改成台語字'));
  assert.ok(chars.includes('他→伊') && !chars.includes('們→'), '單字華語字的例子不列們');
});

test('華語：不要、不是只算華語詞，不再另外提醒「不」；同一句其他的「不」照樣提醒', () => {
  const only = lyrics([E1, E2, L('心肝不要講一下', 'sim kuann put iàu kóng tsi̍t ē'), E4]);
  assert.deepEqual(only.issues.filter((i) => /^mandarin/.test(i.code)).map((i) => [i.code, i.detail.word]), [['mandarin_word', '不要']]);
  const more = lyrics([E1, E2, L('不是不驚講一下', 'put sī put kiann kóng tsi̍t ē'), E4]);
  assert.deepEqual(more.issues.filter((i) => /^mandarin/.test(i.code)).map((i) => [i.code, i.detail.word]), [['mandarin_word', '不是'], ['mandarin_char', '不']]);
  assert.equal(check.analyzeLine({ han: '心肝不要講一下', tailo: '' }, data).hasBu, false);
  assert.equal(check.analyzeLine({ han: '不是不驚講一下', tailo: '' }, data).hasBu, true);
});

/* ------------------------------------------------------------------ */
/* 格式問題不算分                                                       */
/* ------------------------------------------------------------------ */

// 使用者的決定改了行為：照抄、漢字以外的字元也是格式錯（不算分，但一樣擋接受）
test('預估分數只看這一葩：歌名、台羅、照抄、標點、不雅詞、words、參考歌、缺欄位是格式錯，列在 blocked，不扣分，但一樣擋接受', () => {
  const title = check.checkSong({ song: { title: '我們的歌', lines: GOOD } }, { data, lyricsOnly: true, requireSplit: true });
  assert.deepEqual([title.score.max, title.score.blocked], [4, ['歌名用了華語詞']]);
  assert.ok(!title.score.reasons.some((x) => x.includes('歌名')));
  assert.equal(score.acceptable(title), false);
  assert.equal(score.nextStep(title, { canRepair: false }), 'fail');

  const p = personal(GOOD);
  p.words = [];
  p.reference_id = 'nope';
  p.why = '';
  const full = check.checkSong(p, { data, candidateIds: [REF_ID], requireSplit: true });
  assert.equal(full.score.max, 4);
  assert.deepEqual(full.score.blocked, ['words 不合格', '參考歌不對', '缺少欄位']);
  assert.equal(full.score.counts.fatal, 3);

  const tailo = lyrics([L('早起上山來挽茶', 'tsá khí tsiūnn suann lâi bxn tê'), E2, E3, E4]);
  assert.deepEqual([tailo.score.max, tailo.score.blocked], [4, ['台羅不對']]);
  // 這一葩的骨架錯照樣 1 分，blocked 是空的
  const eight = lyrics([E1, EIGHT, E3, E4]);
  assert.deepEqual([eight.score.max, eight.score.blocked], [1, []]);
  // 照抄：格式錯（不算分），一樣擋接受
  const copy = score.estimateScore([{ code: 'copy', level: 'fatal', detail: {}, message: 'x' }]);
  assert.deepEqual([copy.max, copy.blocked], [4, ['和傳統歌連續五字相同']]);
  assert.equal(score.acceptable([{ code: 'copy', level: 'fatal', detail: {}, message: 'x' }]), false);
  // 七個漢字加一個逗號：字數對（不是骨架錯），標點是格式錯。
  // 台羅只對漢字，七個音節是對的，不再另外報台羅不對（之前把逗號也算成要一個音節）
  const comma = lyrics([E1, L('雲霧圍山，若白紗', 'hûn bū uî suann ná pe̍h se', '雲霧／圍山／若白紗'), E3, E4]);
  assert.deepEqual(comma.issues.filter((i) => i.level === 'fatal').map((i) => i.code), ['chars']);
  assert.deepEqual([comma.score.max, comma.score.blocked], [4, ['有漢字以外的字元']]);
});

test('不雅詞：歌詞、歌名、詞卡（漢字或華語意思）碰到名單是 blocked（格式錯，送回修正）；翻譯、why 不看', async () => {
  const dead = L('想你想甲欲死人', 'siūnn lí siūnn kah beh sí lâng');
  const r = lyrics([E1, E2, dead, E4]);
  const b = r.issues.filter((i) => i.code === 'blocked');
  assert.deepEqual(b.map((i) => [i.level, i.line, i.detail.term]), [['fatal', 3, '死']]);
  assert.equal(b[0].message, '第 3 句「想你想甲欲死人」有不適合在活動現場唱的「死」，請換一個說法');
  assert.ok(r.score.blocked.includes('不適合的字詞'));
  assert.equal(score.acceptable(r), false);
  const t = check.checkSong({ song: { title: '靠北的歌', lines: GOOD } }, { data, lyricsOnly: true, requireSplit: true });
  assert.deepEqual(t.issues.filter((i) => i.code === 'blocked').map((i) => i.message), ['歌名「靠北的歌」有不適合在活動現場唱的「靠北」，請換一個歌名']);
  // 名單另外加的詞（SPIRIT_BLOCKED_WORDS）也看
  assert.ok(lyrics(GOOD, { env: { SPIRIT_BLOCKED_WORDS: '白紗' } }).issues.some((i) => i.code === 'blocked' && i.line === 2));
  assert.ok(!lyrics(GOOD, { env: {} }).issues.some((i) => i.code === 'blocked'));

  const p = personal(GOOD);
  p.words[1] = { han: '數念', tailo: 'siàu-liām', mandarin: '想念得要死', why: '你很想他。' };
  p.why = '你說想他想得要死。';
  p.song.translation = '想到快死了；二；三；四。';
  const w = check.checkSong(p, { data, candidateIds: [REF_ID], requireSplit: true, env: {} });
  assert.deepEqual(w.issues.filter((i) => i.code === 'blocked').map((i) => i.message), ['words 第 2 個「數念」的華語意思「想念得要死」有不適合的「死」，送不上茶山，請換一個']);

  // 送回修正的訊息裡有它
  const m = fakeModel([fakeResponse(personal([E1, E2, dead, E4])), fakeResponse(personal(GOOD))]);
  const fixed = await compose({ answers: ANSWERS }, { model: m });
  assert.equal(fixed.checks.attempts, 2);
  assert.ok(m.calls[1].messages[2].content.includes('有不適合在活動現場唱的「死」'));
});

/* ------------------------------------------------------------------ */
/* 聲韻調索引的雜訊                                                     */
/* ------------------------------------------------------------------ */

test('聲韻調索引：不收華語字詞、「不」、BMP 以外的字；只在句中出現一次的歌詞讀音不收；虛詞排在華台對照後面', () => {
  const all = rindex.classes(data).flatMap((cls) => { const r = rindex.lookup(data, { rhyme: cls }); return [...r.chars, ...r.words]; });
  const lexicon = new Set(data.lexicon.map(([, tw]) => tw));
  for (const e of all) {
    assert.ok(!e.han.includes('不') && !check.mandarinWords(e.han).length, e.han);
    assert.ok(Array.from(e.han).every((c) => c.codePointAt(0) <= 0xffff), e.han);
    const inTable = (data.rhymes[e.rhyme] || []).some(([c]) => c === e.han);
    assert.ok(e.end > 0 || e.count >= 2 || lexicon.has(e.han) || inTable, `${e.han} ${e.tailo}`);
  }
  const has = (cls, han, tailo) => rindex.lookup(data, { rhyme: cls }).chars.some((c) => c.han === han && c.tailo === tailo);
  assert.ok(!has('ut', '不', 'put') && !has('iong', '凶', 'liong') && !has('ik', '一', 'tsi̍k') && !has('it', '𨑨', 'thit'));
  assert.ok(!rindex.hint(data, 'ut', [2, 3, 4, 7]).includes('不'));
  assert.ok(has('ai', '來', 'lâi') && has('e', '茶', 'tê'));
  const e = rindex.table(data).find((row) => row.cls === 'e');
  assert.ok(!e.high.some((c) => c.han === '的') && !e.low.some((c) => c.han === '會'), '的 ê、會 ē 不擠進押韻表');
});

test('compose 的 maxRepairs（實驗室用）：修正次數改少，修正用完時的接受條件一樣', async () => {
  const W1 = L('我們想欲講一下', 'guá bûn siūnn beh kóng tsi̍t ē');
  const m = fakeModel([fakeResponse(personal([E1, E2, W1, E4]))]);
  const r = await compose({ answers: ANSWERS }, { model: m, maxRepairs: 0 });
  assert.equal(m.calls.length, 1);
  assert.equal(r.checks.accepted, true);
  const bad = fakeModel([fakeResponse(personal([E1, E2, IK3, ANN4]))]);
  await assert.rejects(compose({ answers: ANSWERS }, { model: bad, maxRepairs: 1 }), { code: 'still_invalid' });
  assert.equal(bad.calls.length, 2);
});
