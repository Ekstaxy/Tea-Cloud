'use strict';

/*
 * 不雅詞名單（lib/spirit/blocklist.js）：2026-12 試玩時「情勒狗・AV男優・自慰」整組過關、精靈的歌也照用了「男優」「自慰」。
 * 觀眾模式要擋拆字、符號、注音、emoji、全形、簡體、重複字、leet、同形字、英文；正常的詞（操場、幹部、媽媽的歌、殺菁…）不能誤擋。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const lib = (f) => require(path.join(ROOT, 'lib', 'spirit', f));
const bl = lib('blocklist.js');
const { blockedTerm, blockedVisitor, blockedInProse, isBlockedWord } = bl;
const visitor = (t) => blockedTerm(t, {}, { mode: 'visitor' });

const ATTACK = ['情勒狗', 'AV男優', '自慰', '情勒狗・AV男優・自慰', '自 慰', '自.慰', '自ㄅ慰', '自😀慰', '自自慰慰', '三小', '操', '幹', '幹!!!',
  '幹幹幹', '干', '干你', '打手槍', '懶叫', '北七', '破麻', '機掰', '雞 掰', 'fuck', 'ｆｕｃｋ', 'F U C K', 'f*ck', 'fuuuuck', 'sh1t', 'SEX',
  'sexy', 'Ａ片', 'a片', 'AV', 'av女優', 'ＡＶ', 'porn', 'p0rn', 'ㄍㄢˋ', 'ㄐㄅ', '🖕', '做爱', '约炮', '撸管', '骚货', 'caonima', 'nmsl', 'SB',
  '傻B', '靠北', '靠杯', '哭夭', '你娘', '恁爸', '林北', '他媽的', '媽的', '屌', '洨', '尻槍', '性交', '口交', '奶子', '巨乳', '陰莖', '射精',
  '性高潮', '賤人', '婊子', '智障', '腦殘', '白癡', '渣男', '舔狗', '母狗', 'рorn', 'ѕex', '自a慰', '我想做 愛', 'ass!', '幹，', '操 你 妈'];

const BENIGN = ['操場', '操作', '體操', '操心', '操勞', '節操', '情操', '操煩', '幹部', '幹活', '能幹', '樹幹', '骨幹', '才幹', '幹嘛', '幹線', '幹勁',
  '狗仔', '小狗', '狗狗', '雞蛋', '雞卵', '雞腿', '雞婆', '火雞', '香蕉', '茶菁', '殺菁', '殺青', '歌聲到高潮', '高潮', '媽媽的歌', '爸媽的愛',
  '阿媽的灶腳', '我媽的手', '你妹妹', '處女座', '安慰', '慰問', '自在', '自信', '機車', '鳥仔', '目屎', '精彩', '精神', '陰天', '奶茶', '牛奶',
  '奶奶', '乳酪', '性格', '個性', '感性', '性感', '色彩', '景色', '春色', '好色', '三小時', '靠北邊', '睡懶覺', '番仔火', '倒垃圾', '貴賤',
  '牛郎織女', '雞排', '毋甘', 'class', 'assist', 'glass', 'passion', 'analysis', 'document', 'cucumber', 'Sussex', 'travel', 'avocado',
  'savior', 'sbb', 'kandy', 'Japan', 'push it', '我操心你', '雞', '鳥', '卵', '尻脊骿', '尻川', '想要抱抱', '牽手', '親一下', '思念', '真佮意',
  '愛你', '好甜', '茶香', '坪林', '包種茶', '採茶', '山歌', '月娘', '依靠', '干焦', '若干', '奸巧', '國小三年級', '其中出現', '老二'];

test('觀眾模式：試玩的「情勒狗・AV男優・自慰」與各種繞法（拆字、符號、注音、emoji、全形、簡體、重複字、leet、同形字、英文）都擋', () => {
  for (const t of ATTACK) assert.ok(visitor(t), `沒擋到：${t}`);
  assert.equal(blockedVisitor('自慰', {}), '自慰');
  assert.ok(isBlockedWord('AV男優', {}, { mode: 'visitor' }));
});

test('觀眾模式：正常的詞不誤擋（操場、幹部、媽媽的歌、殺菁、高潮、尻川、英文的 class／assist…）', () => {
  for (const t of BENIGN) assert.equal(visitor(t), null, `誤擋：${t}`);
});

test('回報照原文切出來（給修正訊息、log 用）', () => {
  assert.equal(visitor('自 慰'), '自 慰');
  assert.equal(visitor('我想自.慰'), '自.慰');
  assert.equal(visitor('fuck'), 'fuck');
  assert.equal(blockedTerm('杀', {}), '杀');
  assert.equal(visitor('情勒狗・AV男優・自慰'), '情勒狗');
});

test('文字模式（精靈的歌詞、歌名）：只拿掉空白、不看英文與「你娘」；白話（blockedInProse）的「死」「毒」單獨不擋', () => {
  assert.equal(blockedTerm('阮的你娘仔', {}), null, '台語歌詞的「你娘仔」不擋');
  assert.ok(visitor('你娘'));
  assert.equal(blockedTerm('一陣日本 kan 過', {}), null, '歌詞裡的台羅不當英文看');
  assert.equal(blockedTerm('男優', {}), '男優');
  assert.equal(blockedTerm('茶園自慰', {}), '自慰');
  assert.equal(blockedTerm('殺菁炒茶', {}), null, '製茶的殺菁不擋');
  assert.equal(blockedTerm('媽媽的歌聲', {}), null);
  assert.equal(blockedInProse('想你想得要死', {}), null);
  assert.equal(blockedInProse('兩個人在做愛', {}), '做愛');
  assert.equal(blockedInProse('你去死', {}), '去死');
  // 文字模式也擋整段只有「幹」的
  assert.equal(blockedTerm('幹', {}), '幹');
  assert.equal(blockedTerm('幹！', {}), '幹！');
});

test('SPIRIT_BLOCKED_WORDS 臨時加的詞：兩種模式都擋，也認得簡體與拆字', () => {
  assert.equal(blockedTerm('国王', { SPIRIT_BLOCKED_WORDS: '國王' }), '国王');
  assert.equal(visitor('國.王'), null);
  assert.equal(blockedTerm('國.王', { SPIRIT_BLOCKED_WORDS: '國王' }, { mode: 'visitor' }), '國.王');
  assert.equal(blockedTerm('abc 茶', { SPIRIT_BLOCKED_WORDS: 'abc' }, { mode: 'visitor' }), 'abc');
});

test('名單的大小與結構：舊的匯出還在（BLOCKED_CHARS、BLOCKED_EXACT、BLOCKED_WORDS），試玩漏掉的詞都在名單裡', () => {
  assert.ok(bl.BLOCKED_WORDS.length >= 200, `詞 ${bl.BLOCKED_WORDS.length} 個`);
  for (const w of ['情勒狗', '男優', '自慰', '三小', '做愛']) assert.ok(bl.WORDS.includes(w), w);
  for (const w of ['操', '幹', '屎']) assert.ok(bl.EXACT.includes(w), w);
  assert.ok(!bl.CHARS.includes('尻'), '尻脊骿、尻川是正常的台語');
  assert.equal(bl.BLOCKED_CHARS, bl.CHARS);
});

test('語料：data.json 的歌詞、歌名、翻譯，開場老歌的白話、華台對照表——碰到的只有以前就擋的（死、夭壽、烏痧）', () => {
  const data = lib('data.json');
  const meet = lib('meet-openers.json');
  const hits = [];
  for (const s of data.songs) {
    for (const st of s.stanzas) for (const l of st) { const r = blockedTerm(l.han, {}); if (r) hits.push(r); }
    const t = blockedTerm(s.title, {}); if (t) hits.push(t);
    const p = blockedInProse(s.translation, {}); if (p) hits.push(p);
  }
  for (const m of meet) { const p = blockedInProse(m.translation, {}); if (p) hits.push(p); }
  for (const row of data.lexicon || []) {
    for (const x of row) if (typeof x === 'string' && /\p{Script=Han}/u.test(x)) { const r = blockedTerm(x, {}); if (r) hits.push(r); }
  }
  assert.ok(hits.length > 0);
  for (const h of hits) assert.ok(['死', '夭壽', '烏痧'].includes(h), `新的名單碰到老歌：${h}`);
});

test('手機上的選項與茶葉建議都不會被擋（A–E 全部題目的選項、LEAF_IDEAS）', () => {
  const sq = require(path.join(ROOT, 'js', 'spirit-questions.js'));
  const fs = require('fs');
  const labels = new Set();
  for (const q of sq.QUESTIONS) for (const c of q.chips) labels.add(c.label);
  assert.ok(labels.size > 50);
  for (const l of labels) assert.equal(visitor(l), null, l);
  for (const f of ['meet.html', 'spirit.html']) {
    const m = /const LEAF_IDEAS = \[([^\]]*)\]/.exec(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    if (!m) continue;
    for (const w of m[1].match(/'[^']*'/g) || []) assert.equal(visitor(w.slice(1, -1)), null, `${f}：${w}`);
  }
});

test('審查之後補的：繞法（幹＋語助詞、台語寫法、注音、英數混寫、拼音、白話字、複數）都擋', () => {
  const more = ['幹啊', '幹喔', '我靠', '靠啊', '操啊', '幹他', '好想幹', '淦你', '狗日的', '蝦小', '哭腰', '哭杯', '北懶', '拎北', '機巴', '肖查某',
    '機ㄅ', '雞8', 'G8', 'g掰', 'e04', 'E04', '87', 'ㄍㄋㄋ', 'ㄎㄅ', 'ㄍㄢˋㄍㄢˋ', 'ㄍㄢˋㄋㄧˇㄋㄧㄤˊ', '約泡', '約P', '啪啪啪', '車震', '坐愛', '字慰',
    '做ai', 'D奶', 'A漫', '黃片', '色片', '包養', '強奸', '强奸', '草泥马', '打飞机', '装逼', '智缺', '下三濫', '你是狗', '阿六仔', '膦', '騷',
    'fvck', 'ƒuck', 'dicks', 'raped', 'cumming', 'a$$', 'pr0n', 'xvideos', 'blow job', 'cao ni ma', 'jibai', 'kàn-lí-niâ', 'tsi-bai', 'Av8d', 'xxoo'];
  for (const t of more) assert.ok(visitor(t), `沒擋到：${t}`);
});

test('審查之後補的：正常的詞不誤擋（坪林北勢溪、三小杯、買春茶、做愛玉、白色情人節、處女作、低能量、豆干、笑死、push it…）', () => {
  const ok = ['坪林北勢溪', '在坪林北勢溪邊', '三小朋友', '三小杯茶', '買春茶', '賣春茶', '做愛玉', '做愛心便當', '大奶奶', '白色情人節', '心情色彩',
    '個性交友', '異性交往', '社群交流', '臺北七月', '處女作', '到處 女生', '低能量', '太陽具有能量', '蓬勃起來', '最強暴雨', '哭母親', '破麻布',
    '注射精華液', '跳蛋糕', '狗屎運', '茶花開苞', '你老師好', '我幹嘛', '想幹什麼', '笑死', '累死了', '死忠', '死黨', '生死', '消毒', '殺價', '對症下藥',
    '台北懶人包', '波霸奶茶', 'scunthorpe', 'shiitake', 'push it', 'butter', 'classes', 'gan bei'];
  for (const t of ok) assert.equal(visitor(t), null, `誤擋：${t}`);
});

test('白話（翻譯、說明）也看英文與英數混寫（看A片、porn），歌詞（文字模式）看英數混寫', () => {
  for (const t of ['一起看 porn', '他想要 sex', '偷看A片', '一起看av']) assert.ok(blockedInProse(t, {}), t);
  assert.equal(blockedInProse('採茶的阿哥 hoe 花', {}), null, '白話字的花 hoe 不擋');
  assert.ok(blockedTerm('偷看A片', {}), '歌詞也看英數混寫');
  assert.equal(blockedTerm('一陣日本 kan 過', {}), null);
});
