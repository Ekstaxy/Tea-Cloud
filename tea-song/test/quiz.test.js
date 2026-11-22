/*
 * XB.quiz 單元測試（node:test）
 * 執行：node --test test/quiz.test.js
 *
 * 題目文字要和使用者原稿一字不差；歌曲用 js/songs.js 的真實資料，字典用 js/dict.js。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const tailo = require(path.join(__dirname, '..', 'js', 'tailo.js'));
const dict = require(path.join(__dirname, '..', 'js', 'dict.js'));
const { songs } = require(path.join(__dirname, '..', 'js', 'songs.js'));
const quiz = require(path.join(__dirname, '..', 'js', 'quiz.js'));

const QIDS = ['mood', 'together', 'express', 'value'];

/** 4^4 種選法 */
function allCombos() {
  const out = [];
  const opts = quiz.QUESTIONS.map((q) => q.options.map((o) => o.id));
  for (const a of opts[0]) for (const b of opts[1]) for (const c of opts[2]) for (const d of opts[3]) {
    out.push({ mood: a, together: b, express: c, value: d });
  }
  return out;
}

function word(input) {
  const w = tailo.lookup(input);
  assert.ok(w, '字典查不到 ' + input);
  return Object.assign({ input }, w);
}

/* ------------------------------------------------------------------ */
/* 題目                                                                 */
/* ------------------------------------------------------------------ */

test('QUESTIONS：4 題 × 4 個選項，文字照原稿', () => {
  const expected = [
    ['如果要用一種心情形容現在的自己，你會選擇？', [
      '充滿期待，感覺有很多美好的事情正要發生',
      '平靜自在，享受現在的生活',
      '有點迷惘，還在尋找自己的方向',
      '有些感傷，心裡放著一些忘不了的事',
    ]],
    ['你最希望和重要的人一起做什麼？', [
      '一起去冒險，發現新的事物',
      '一起聊天，分享心裡的秘密',
      '安靜地待在一起就很幸福',
      '互相鼓勵，一起完成夢想',
    ]],
    ['如果你想向家人或好朋友表達心意，你會怎麼做？', [
      '直接說出心裡的話，例如「謝謝你！」、「有你真好！」',
      '默默關心對方，在他需要的時候提供幫助',
      '準備小禮物或驚喜，讓對方開心',
      '花時間陪伴對方，一起做喜歡的事情',
    ]],
    ['在人與人的關係中，你最珍惜的是？', [
      '理解，有人能明白自己的心情',
      '信任，彼此可以放心地依靠',
      '陪伴，即使不說話也能待在一起',
      '真誠，能夠毫無保留地表達自己',
    ]],
  ];
  assert.equal(quiz.QUESTIONS.length, 4);
  assert.deepEqual(quiz.QUESTIONS.map((q) => q.id), QIDS);
  quiz.QUESTIONS.forEach((q, i) => {
    assert.equal(q.prompt, expected[i][0]);
    assert.equal(q.options.length, 4);
    assert.deepEqual(q.options.map((o) => o.text), expected[i][1]);
    for (const o of q.options) {
      assert.ok(o.short && o.echo, q.id + '/' + o.id + ' 缺 short 或 echo');
    }
    assert.equal(new Set(q.options.map((o) => o.id)).size, 4, q.id + ' 的選項 id 重複');
  });
});

test('FILLS：3 題簡答，文字照原稿，fallback 是字典詞', () => {
  assert.deepEqual(quiz.FILLS.map((f) => f.prompt), [
    '如果你走進坪林的山林裡，你會發現什麼？',
    '想像你走進坪林，你會想聽見什麼聲音？',
    '如果你可以用一種顏色形容坪林，你會選什麼顏色？',
  ]);
  assert.deepEqual(quiz.FILLS.map((f) => f.id), ['find', 'sound', 'color']);
  for (const f of quiz.FILLS) {
    assert.ok(Object.prototype.hasOwnProperty.call(dict.entries, f.fallback), f.fallback + ' 不在字典裡');
    assert.ok(f.label && f.placeholder);
  }
});

/* ------------------------------------------------------------------ */
/* 計分                                                                 */
/* ------------------------------------------------------------------ */

test('256 種選法裡，每首歌至少被選中一次', () => {
  const wins = new Map(songs.map((s) => [s.id, 0]));
  for (const c of allCombos()) {
    const r = quiz.pick(songs, c, []);
    assert.ok(r, '沒有挑到歌');
    wins.set(r.song.id, wins.get(r.song.id) + 1);
  }
  for (const [id, n] of wins) assert.ok(n > 0, id + ' 從沒被選中');
});

test('pick 是確定的：同樣的輸入兩次得到同一首', () => {
  const words = quiz.collectWords({ find: '茶園和蝴蝶', sound: '溪水聲', color: '綠色' }, dict);
  for (const c of allCombos()) {
    assert.equal(quiz.pick(songs, c, words).song.id, quiz.pick(songs, c, words).song.id);
    assert.equal(quiz.pick(songs, c, []).song.id, quiz.pick(songs.slice(), Object.assign({}, c), []).song.id);
  }
});

test('完全照某首歌的 fit 作答，就挑中那首', () => {
  for (const s of songs) {
    const r = quiz.pick(songs, s.quiz.fit, []);
    assert.equal(r.song.id, s.id);
    assert.equal(r.score, 8);
    assert.equal(r.matched.length, 4);
    assert.ok(r.matched.every((m) => m.strength === 'fit'));
  }
});

test('near 選項得 1 分並標 near', () => {
  const s05 = songs.find((s) => s.id === 's05');
  const c = Object.assign({}, s05.quiz.fit, { value: 'company' });
  const entry = quiz.score(songs, c, []).find((e) => e.song.id === 's05');
  assert.equal(entry.score, 7);
  assert.deepEqual(entry.matched.find((m) => m.question === 'value'), { question: 'value', option: 'company', strength: 'near' });
});

test('簡答的詞只會打破平手：基本分第一名唯一時，結果不變', () => {
  const wordSets = [
    quiz.collectWords({ find: '茶園', sound: '溪水', color: '綠色' }, dict),
    [word('花'), word('山'), word('娘')].filter(Boolean),
    [word('可愛'), word('天空')],
  ];
  let unique = 0;
  for (const c of allCombos()) {
    const base = quiz.score(songs, c, []);
    if (base.length > 1 && base[0].score === base[1].score) continue;
    unique++;
    for (const ws of wordSets) assert.equal(quiz.pick(songs, c, ws).song.id, base[0].song.id);
  }
  assert.ok(unique > 0);
});

test('同分時詞出現在歌詞裡的那首勝出', () => {
  // s01 與 s06 在 mood=hope、express=say、value=sincere 都是 fit；together 選兩首都不 fit 也不 near 的 quiet
  const c = { mood: 'hope', together: 'quiet', express: 'say', value: 'sincere' };
  const base = quiz.score(songs, c, []);
  const tied = base.filter((e) => e.score === base[0].score).map((e) => e.song.id);
  assert.ok(tied.includes('s01') && tied.includes('s06'), '預期 s01、s06 同分：' + tied);
  // 「零」只出現在 s01（零星），「錦」只出現在 s06（水錦）
  assert.equal(quiz.pick(songs, c, [{ tw: '零' }]).song.id, 's01');
  assert.equal(quiz.pick(songs, c, [{ tw: '錦' }]).song.id, 's06');
});

test('沒有 quiz 的歌、壞輸入都不會丟例外', () => {
  const noQuiz = Object.assign({}, songs[0], { id: 'x', quiz: undefined });
  const ranked = quiz.score([null, 3, noQuiz, songs[1]], { mood: 'hope' }, null);
  assert.deepEqual(ranked.map((e) => e.song.id), ['s02']);
  assert.deepEqual(quiz.score(null, null, null), []);
  assert.equal(quiz.pick([], {}, []), null);
  assert.equal(quiz.pick(songs, 'nope', 'nope').song.id, quiz.pick(songs, {}, []).song.id);
  assert.deepEqual(quiz.tokens(null), []);
  assert.deepEqual(quiz.suggestBlanks({}, []), []);
  assert.equal(quiz.fits(null, null, null), false);
  assert.deepEqual(quiz.explain(null, null, null), { persona: '', tagline: '', paragraphs: [] });
  assert.equal(quiz.shareText(null, null), '');
  assert.equal(quiz.tokenName(null, null), '');
  assert.equal(quiz.tokenLabel({}, []), '');
  assert.equal(quiz.blankNote(null, [], [], songs[0]), '');
});

test('hasQuiz：fit 四題都要是合法選項，否則這首歌不參加', () => {
  const fit = songs[0].quiz.fit;
  const broken = [
    { quiz: { fit: {} } },
    { quiz: { fit: { mood: 'nope', together: 7 } } },
    { quiz: { fit: Object.assign({}, fit, { value: 'nope' }) } },
    { quiz: { fit: { mood: fit.mood, together: fit.together, express: fit.express } } },
  ].map((q, i) => Object.assign({}, songs[0], { id: 'broken' + i }, q));
  for (const s of broken) assert.equal(quiz.hasQuiz(s), false, JSON.stringify(s.quiz.fit));
  assert.deepEqual(quiz.score(broken, fit, []), []);
  assert.equal(quiz.pick(broken, fit, []), null);
  assert.ok(songs.every(quiz.hasQuiz), '真實資料每首都要能玩');
});

/* ------------------------------------------------------------------ */
/* 簡答挑詞                                                             */
/* ------------------------------------------------------------------ */

test('extractWords：取最長的字典詞、跳過太泛的詞', () => {
  const tws = (t) => quiz.extractWords(t, dict).map((w) => w.tw);
  assert.deepEqual(tws('我會發現一片茶園，還有小溪和蝴蝶在飛'), ['茶園', '溪', '蝴蝶']);
  assert.deepEqual(tws('鳥叫聲和溪水的聲音'), ['鳥', '溪', '水']);
  assert.deepEqual(tws('翠綠的顏色'), ['綠']);
  assert.deepEqual(tws('小鳥'), ['鳥仔']);
  assert.deepEqual(quiz.extractWords('', dict), []);
  assert.deepEqual(quiz.extractWords(null, dict), []);
  assert.deepEqual(quiz.extractWords(42, dict), []);
  assert.deepEqual(quiz.extractWords('茶園', null), []);
});

test('extractWords：每段最多 3 個、tw 不重複，附台羅與逐字', () => {
  const ws = quiz.extractWords('茶、山、水、花、月、風、雲、茶園、茶園', dict);
  assert.equal(ws.length, 3);
  assert.deepEqual(ws.map((w) => w.tw), ['茶', '山', '水']);
  const dup = quiz.extractWords('溪溪溪溪', dict);
  assert.deepEqual(dup.map((w) => w.tw), ['溪']);
  const [w] = quiz.extractWords('漂亮', dict);
  assert.deepEqual(w, { input: '漂亮', tw: '媠', tailo: 'suí', chars: [{ han: '媠', tailo: 'suí' }] });
  for (const s of quiz.STOP_INPUTS) assert.deepEqual(quiz.extractWords(s, dict), [], s + ' 應被跳過');
});

test('collectWords：挑不到詞的題目送 fallback', () => {
  const ws = quiz.collectWords({ find: '', sound: '???', color: '綠色' }, dict);
  assert.deepEqual(ws.map((w) => [w.fill, w.tw, w.fallback]), [
    ['find', '茶', true],
    ['sound', '鳥', true],
    ['color', '綠', false],
  ]);
  assert.equal(ws[0].input, '茶');
  assert.equal(ws[0].tailo, 'tê');
});

test('collectWords：每題各挑各的，別題挑過的詞不會讓這題變空', () => {
  const pairs = (fills) => quiz.collectWords(fills, dict).map((w) => [w.fill, w.tw, w.fallback]);
  assert.deepEqual(pairs({ find: '溪水', sound: '溪水', color: '綠' }), [
    ['find', '溪', false], ['find', '水', false],
    ['sound', '溪', false], ['sound', '水', false],
    ['color', '綠', false],
  ]);
  // 顏色重複了發現裡的「青」，還是有自己的詞，不會被換成預設詞
  assert.deepEqual(pairs({ find: '青山', sound: '', color: '青' }), [
    ['find', '青', false], ['find', '山', false],
    ['sound', '鳥', true],
    ['color', '青', false],
  ]);
  assert.deepEqual(pairs({ find: '綠色的茶園', sound: '鳥叫聲', color: '綠色' }), [
    ['find', '綠', false], ['find', '茶園', false],
    ['sound', '鳥', false],
    ['color', '綠', false],
  ]);
  assert.deepEqual(quiz.collectWords(null, dict).map((w) => w.tw), ['茶', '鳥', '青']);
  const answers = ['', '鳥', '溪水', '綠色', '茶園和蝴蝶', '???', '綠油油', '螢火蟲'];
  for (const a of answers) for (const b of answers) for (const c of answers) {
    const ws = quiz.collectWords({ find: a, sound: b, color: c }, dict);
    for (const f of quiz.FILLS) assert.ok(ws.some((w) => w.fill === f.id), `${f.id} 沒有詞：${a}｜${b}｜${c}`);
  }
});

test('合在一起用的地方依 tw 去重：改編筆記、分享文字', () => {
  const words = quiz.collectWords({ find: '溪水', sound: '溪水', color: '溪' }, dict);
  const s04 = songs.find((s) => s.id === 's04');
  const one = quiz.tokens(s04).find((t) => t.id === '0-0'); // 手，單字、不押韻
  assert.deepEqual(quiz.fittingWords(words, one, s04).map((w) => w.tw), ['溪', '水']);
  const s01 = songs.find((s) => s.id === 's01');
  assert.match(quiz.shareText(s01, words), /我的坪林詞：溪、水$/);
});

test('預設詞不是觀眾寫的，不加 0.5 分', () => {
  const skipped = quiz.collectWords({ find: '', sound: '', color: '' }, dict);
  assert.ok(skipped.length === 3 && skipped.every((w) => w.fallback), '三題都略過應該只有預設詞');
  for (const c of allCombos()) {
    const none = quiz.score(songs, c, []);
    const fb = quiz.score(songs, c, skipped);
    assert.deepEqual(fb.map((e) => [e.song.id, e.score]), none.map((e) => [e.song.id, e.score]), JSON.stringify(c));
  }
  // 同一個詞，觀眾自己寫的就會打破平手（s01、s06 同分，「零」只在 s01 的歌詞裡）
  const c = { mood: 'hope', together: 'quiet', express: 'say', value: 'sincere' };
  const base = quiz.pick(songs, c, []).song.id;
  assert.equal(quiz.pick(songs, c, [{ tw: '零', fallback: true }]).song.id, base);
  assert.equal(quiz.pick(songs, c, [{ tw: '零', fallback: false }]).song.id, 's01');
});

test('extractWords：坪林測驗常見答案查得到台語', () => {
  const tws = (t) => quiz.extractWords(t, dict).map((w) => w.tw);
  assert.deepEqual(tws('很多蟲子'), ['蟲']);
  assert.deepEqual(tws('蟬叫'), ['蟬']);
  assert.deepEqual(tws('瀑布聲'), ['水沖']);
  assert.deepEqual(tws('灰色（霧很多）'), ['殕色', '霧']);
  assert.deepEqual(tws('金黃色'), ['金黃']);
  assert.deepEqual(tws('大自然的聲音'), ['自然']);
  assert.deepEqual(tws('寧靜'), ['寧靜']);
});

test('dict：測驗加的詞排在最後，沒有改到既有的單字讀音', () => {
  for (const [han, reading] of [['空', 'khong'], ['開', 'khui'], ['講', 'kóng'], ['家', 'ke'], ['涼', 'liâng'], ['青', 'tshenn']]) {
    assert.equal(dict.chars[han], reading, han);
  }
});

test('extractWords：雜訊詞與 SKIP_PHRASES', () => {
  const tws = (t) => quiz.extractWords(t, dict).map((w) => w.tw);
  assert.deepEqual(tws('綠油油的茶園'), ['茶園']);
  assert.deepEqual(tws('朋友聊天的聲音'), ['朋友', '開講']);
  assert.deepEqual(tws('我覺得坪林是綠色的'), ['綠']);
  assert.deepEqual(tws('淡綠色'), ['綠']);
  assert.deepEqual(tws('油桐花'), ['花']);
  assert.deepEqual(tws('叮叮噹噹的風鈴'), []);
  assert.deepEqual(tws('小松鼠和溪'), ['膨鼠', '溪']);
  assert.deepEqual(tws('我希望每天都聽到鳥叫'), ['鳥']);
  for (const p of quiz.SKIP_PHRASES) assert.deepEqual(tws(p), [], p + ' 應整個跳過');
  for (const s of ['坪林', '希望', '每天', '天天', '油', '沙', '嫩', '淡', '濃']) assert.ok(quiz.STOP_INPUTS.includes(s), s);
  // 只寫了跳過的詞 → 這題送預設詞
  const ws = quiz.collectWords({ find: '螢火蟲', sound: '', color: '' }, dict);
  assert.deepEqual(ws.filter((w) => w.fill === 'find').map((w) => [w.tw, w.fallback]), [['茶', true]]);
});

test('extractWords：台羅用詞條的寫法（地名大寫），逐字台羅維持小寫', () => {
  const [w] = quiz.extractWords('平溪', dict);
  assert.equal(w.tw, '平溪');
  assert.equal(w.tailo, 'Pîng-khe');
  assert.deepEqual(w.chars, [{ han: '平', tailo: 'pîng' }, { han: '溪', tailo: 'khe' }]);
});

/* ------------------------------------------------------------------ */
/* 挖空格子                                                             */
/* ------------------------------------------------------------------ */

test('tokens：每句的格子剛好蓋住 0–6 各一次，押韻點只在押韻句第 7 字', () => {
  for (const s of songs) {
    const toks = quiz.tokens(s);
    const rl = s.rhymeLines || [0, 1, 3];
    for (let line = 0; line < 4; line++) {
      const cover = [];
      for (const t of toks.filter((x) => x.line === line)) {
        for (let k = t.start; k < t.start + t.len; k++) cover.push(k);
        assert.equal(t.id, line + '-' + t.start);
        assert.deepEqual(t.chars, s.lines[line].slice(t.start, t.start + t.len).map((c) => ({ han: c.han, tailo: c.tailo })));
        assert.equal(t.rhyme, rl.includes(line) && t.start + t.len === 7, s.id + ' ' + t.id + ' rhyme');
      }
      assert.deepEqual(cover, [0, 1, 2, 3, 4, 5, 6], s.id + ' L' + line);
    }
    // 依 line、start 排序
    const order = toks.map((t) => t.line * 10 + t.start);
    assert.deepEqual(order, order.slice().sort((a, b) => a - b));
    // 模板空格都是 suggested（被長空格蓋住的短空格除外）
    for (const tpl of s.templates) for (const sl of tpl) {
      const t = toks.find((x) => x.line === sl.line && x.start <= sl.start && sl.start < x.start + x.len);
      assert.ok(t.suggested, s.id + ' slot ' + sl.line + '-' + sl.start);
    }
  }
});

test('tokens：s07 的「山頂」是一格，沒有單獨的「山」', () => {
  const s07 = songs.find((s) => s.id === 's07');
  const toks = quiz.tokens(s07);
  const t = toks.find((x) => x.id === '1-2');
  assert.equal(t.len, 2);
  assert.equal(t.chars.map((c) => c.han).join(''), '山頂');
  assert.equal(t.suggested, true);
  assert.equal(toks.filter((x) => x.chars.length === 1 && x.chars[0].han === '山').length, 0);
  assert.ok(!toks.some((x) => x.id === '1-3'));
});

test('fits：字數要相同；押韻格只收押韻的詞', () => {
  const s04 = songs.find((s) => s.id === 's04');
  const toks = quiz.tokens(s04);
  const tianShui = toks.find((t) => t.id === '0-5');
  assert.equal(tianShui.chars.map((c) => c.han).join(''), '田水');
  assert.equal(tianShui.rhyme, true);
  const guTsui = word('可愛');
  assert.equal(guTsui.tw, '古錐');
  assert.equal(quiz.fits(guTsui, tianShui, s04), true);
  assert.equal(quiz.fits(word('茶山'), tianShui, s04), false);
  assert.equal(quiz.fits(word('茶'), tianShui, s04), false);

  const xiaoMei = toks.find((t) => t.id === '1-2'); // 小妹，不押韻
  assert.equal(quiz.fits(word('茶山'), xiaoMei, s04), true);
  assert.equal(quiz.fits(word('茶'), xiaoMei, s04), false);
  const one = toks.find((t) => t.id === '0-0'); // 手
  assert.equal(quiz.fits(word('茶'), one, s04), true);
  assert.equal(quiz.fits(word('茶山'), one, s04), false);
  // 換成原字本身不算
  assert.equal(quiz.fits({ tw: '手', tailo: 'tshiú' }, one, s04), false);

  assert.deepEqual(
    quiz.fittingWords([word('茶山'), word('可愛'), word('茶'), null], tianShui, s04).map((w) => w.tw),
    ['古錐'],
  );
});

test('suggestBlanks：回傳的 id 都在 tokens 裡，並挑放得進最多詞的模板', () => {
  const wordSets = [
    [],
    quiz.collectWords({ find: '茶園、小溪和蝴蝶', sound: '鳥叫聲', color: '綠色' }, dict),
    [word('可愛'), word('茶山'), word('花')],
  ];
  for (const s of songs) {
    const ids = new Set(quiz.tokens(s).map((t) => t.id));
    for (const ws of wordSets) {
      const blanks = quiz.suggestBlanks(s, ws);
      assert.ok(blanks.length > 0, s.id);
      for (const id of blanks) assert.ok(ids.has(id), s.id + ' ' + id);
    }
  }
  // s02 的格子：挽茶 0-0、查某 0-2、天光 3-0（兩字），土 2-6（押韻 oo）；第 2 組的「茶」併進了「挽茶」。
  // 只有單字詞「路 lōo」時，只有第 3 組（查某、土）有一格放得進 → 取第 3 組
  const s02 = songs.find((s) => s.id === 's02');
  assert.deepEqual(quiz.suggestBlanks(s02, [word('路')]), ['0-2', '2-6']);
  // 沒有詞（或每組一樣多）時取第一組
  assert.deepEqual(quiz.suggestBlanks(s02, []), ['0-0', '0-2']);
  assert.deepEqual(quiz.suggestBlanks(s02, [word('茶山')]), ['0-0', '0-2']);
});

test('tokenName／tokenLabel：同一句字一樣的格子加上第幾字；讀屏名稱標出押韻字、適合換詞', () => {
  const s09 = songs.find((s) => s.id === 's09'); // 第 3 句「共娘討花娘毋肯」
  const t9 = quiz.tokens(s09);
  const at = (toks, id) => toks.find((t) => t.id === id);
  assert.equal(quiz.tokenName(at(t9, '2-1'), t9), '第 3 句第 2 字「娘」');
  assert.equal(quiz.tokenName(at(t9, '2-4'), t9), '第 3 句第 5 字「娘」');
  assert.equal(quiz.tokenName(at(t9, '2-3'), t9), '第 3 句「花」');
  assert.equal(quiz.tokenLabel(at(t9, '2-1'), t9), '第 3 句第 2 字「娘」，適合換詞');
  assert.equal(quiz.tokenLabel(at(t9, '2-6'), t9), '第 3 句「肯」，押韻字');
  assert.equal(quiz.tokenLabel(at(t9, '2-0'), t9), '第 3 句「共」');
  const s01 = songs.find((s) => s.id === 's01');
  const t1 = quiz.tokens(s01);
  assert.equal(quiz.tokenLabel(at(t1, '1-5'), t1), '第 2 句「挽茶」，押韻字，適合換詞');
  // 每首歌裡，每一格的名稱都不一樣
  for (const s of songs) {
    const toks = quiz.tokens(s);
    assert.equal(new Set(toks.map((t) => quiz.tokenName(t, toks))).size, toks.length, s.id);
  }
});

test('blankNote：押韻格有同字數的詞但不押韻時，說出要押的音；連同字數的都沒有時，說沒有幾個字的', () => {
  const s01 = songs.find((s) => s.id === 's01');
  const t1 = quiz.tokens(s01);
  const wanTe = t1.find((t) => t.id === '1-5'); // 挽茶，押韻
  const aNiu = t1.find((t) => t.id === '1-2'); // 阿娘，不押韻
  const twoChar = [word('茶園'), word('蝴蝶'), word('溪')];
  const oneChar = [word('溪'), word('鳥')];
  assert.equal(quiz.blankNote(wanTe, t1, twoChar, s01), '第 2 句「挽茶」（這格要押韻）：你的詞裡沒有和「茶 tê」押韻的兩字詞，可以自己想一個。');
  assert.equal(quiz.blankNote(wanTe, t1, oneChar, s01), '第 2 句「挽茶」（這格要押韻）：你的詞裡沒有剛好兩個字的，可以自己想一個。');
  assert.equal(quiz.blankNote(aNiu, t1, twoChar, s01), '第 2 句「阿娘」可以換成：茶園、蝴蝶');
  assert.equal(quiz.blankNote(aNiu, t1, oneChar, s01), '第 2 句「阿娘」：你的詞裡沒有剛好兩個字的，可以自己想一個。');
  const s04 = songs.find((s) => s.id === 's04');
  const t4 = quiz.tokens(s04);
  assert.equal(quiz.blankNote(t4.find((t) => t.id === '0-5'), t4, [word('茶園'), word('可愛')], s04), '第 1 句「田水」（這格要押韻）可以換成：古錐');
  const s09 = songs.find((s) => s.id === 's09');
  const t9 = quiz.tokens(s09);
  assert.equal(quiz.blankNote(t9.find((t) => t.id === '2-4'), t9, [word('溪'), word('溪')], s09), '第 3 句第 5 字「娘」可以換成：溪');
});

/* ------------------------------------------------------------------ */
/* 結果頁文字                                                           */
/* ------------------------------------------------------------------ */

test('explain：含 desc、why、選項的 echo 與每題的第一個詞', () => {
  const words = quiz.collectWords({ find: '一片茶園、小溪和蝴蝶', sound: '', color: '翠綠' }, dict);
  for (const c of allCombos().filter((_, i) => i % 17 === 0)) {
    const r = quiz.pick(songs, c, words);
    const ex = quiz.explain(r.song, r.matched, words);
    assert.equal(ex.persona, r.song.quiz.persona);
    assert.equal(ex.tagline, r.song.quiz.tagline);
    assert.equal(ex.paragraphs[0], r.song.quiz.desc);
    assert.equal(ex.paragraphs[1], r.song.quiz.why);
    const all = ex.paragraphs.join('\n');
    for (const m of r.matched) assert.ok(all.includes(quiz.findOption(m.question, m.option).echo), m.option);
    // 略過的聲音題送的「鳥」不寫進句子
    assert.equal(ex.paragraphs[ex.paragraphs.length - 1], '你在坪林發現了「茶園」，用「綠」形容坪林。下面是這些詞的台語，點歌詞挖空，就能試著換進去。');
  }
});

test('explain：詞的那句引用觀眾寫的華語、不引用台語，也不把預設詞當成觀眾寫的', () => {
  const bare = { quiz: { fit: songs[0].quiz.fit } }; // 沒有 desc、why，只看詞的那句
  const sentence = (fills) => quiz.explain(bare, [], quiz.collectWords(fills, dict)).paragraphs;
  assert.deepEqual(sentence({ find: '青蛙', sound: '', color: '' }), ['你在坪林發現了「青蛙」。下面是這些詞的台語，點歌詞挖空，就能試著換進去。']);
  assert.deepEqual(sentence({ find: '', sound: '溪水聲', color: '綠色' }), ['你想聽見「溪」的聲音，用「綠」形容坪林。下面是這些詞的台語，點歌詞挖空，就能試著換進去。']);
  const allFallback = ['先送你幾個坪林常見的台語詞，點歌詞挖空，就能試著換進去。'];
  assert.deepEqual(sentence({ find: '', sound: '', color: '' }), allFallback);
  assert.deepEqual(sentence({ find: '螢火蟲', sound: '???', color: '橘色' }), allFallback);
  assert.deepEqual(quiz.explain(bare, [], []).paragraphs, []);
});

test('echo 句：所有選法、所有 fit／near 組合都沒有「也心裡」，「重要的人」「心裡」最多一次', () => {
  const bare = { quiz: { fit: songs[0].quiz.fit } };
  let checked = 0;
  for (const c of allCombos()) {
    // 每題 0 沒答中、1 fit、2 near：3^4 種，涵蓋 echo 句所有可能的組合與順序
    for (let mask = 0; mask < 81; mask++) {
      const matched = [];
      let m = mask;
      for (const q of QIDS) {
        const k = m % 3;
        m = Math.floor(m / 3);
        if (k) matched.push({ question: q, option: c[q], strength: k === 1 ? 'fit' : 'near' });
      }
      const [s] = quiz.explain(bare, matched, []).paragraphs;
      if (!s) continue;
      checked++;
      assert.ok(!s.includes('也心裡'), s);
      assert.ok(s.split('重要的人').length <= 2, s);
      assert.ok(s.split('心裡').length <= 2, s);
    }
  }
  assert.equal(checked, 256 * 80);
});

test('explain：echo 句依 fit、near 與題目順序串起來', () => {
  const s05 = songs.find((s) => s.id === 's05');
  const one = quiz.explain(s05, [{ question: 'mood', option: 'calm', strength: 'fit' }], []);
  assert.deepEqual(one.paragraphs.slice(2), ['你享受平靜自在的日子，和這首歌的心情相通。']);
  const two = quiz.explain(s05, [
    { question: 'value', option: 'company', strength: 'near' },
    { question: 'together', option: 'quiet', strength: 'fit' },
  ], []);
  assert.equal(two.paragraphs[2], '你覺得安靜待在一起就很幸福，也最珍惜有人陪伴，和這首歌的心情相通。');
  const four = quiz.explain(s05, quiz.score([s05], { mood: 'calm', together: 'quiet', express: 'time', value: 'understand' }, [])[0].matched, []);
  assert.equal(four.paragraphs[2], '你享受平靜自在的日子、覺得安靜待在一起就很幸福、最珍惜被理解，也願意把時間留給在乎的人，這些都和這首歌的心情相通。');
  const words = quiz.collectWords({ find: '茶園', sound: '溪', color: '綠' }, dict);
  assert.equal(quiz.explain(s05, [], words).paragraphs[2], '你在坪林發現了「茶園」，想聽見「溪」的聲音，用「綠」形容坪林。下面是這些詞的台語，點歌詞挖空，就能試著換進去。');
});

test('shareText：歌名、稱號與坪林詞', () => {
  const s01 = songs.find((s) => s.id === 's01');
  const words = quiz.collectWords({ find: '茶園和蝴蝶', sound: '鳥叫聲', color: '綠色' }, dict);
  assert.equal(quiz.shareText(s01, words), `我在「聽！來自坪林的聲音」測出〈${s01.title}〉，是「${s01.quiz.persona}」！我的坪林詞：茶園、鳥、綠`);
});

test('quiz.js 不碰 DOM', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'quiz.js'), 'utf8');
  assert.ok(!/\bdocument\b/.test(src), '出現 document');
  assert.ok(!/\bwindow\b/.test(src), '出現 window');
});
