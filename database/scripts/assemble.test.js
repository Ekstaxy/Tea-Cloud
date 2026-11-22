'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { tailoSyllables, hanCore, hanChars, parseSinger, syllableInfo } = require('./assemble.js');

test('泉腔母音 ir／er／ere：數字調轉調號、算得出韻腳', () => {
  assert.deepEqual(tailoSyllables('lerh4 tsir2 ber7 kere1'), ['lerh', 'tsír', 'bēr', 'kere']);
  assert.deepEqual(tailoSyllables('tsere3'), ['tserè']);
  assert.deepEqual(tailoSyllables('khîrn ge̍rh'), ['khîrn', 'ge̍rh']);
  assert.equal(syllableInfo('tsír').rhyme, 'ir');
  assert.equal(syllableInfo('khîrn').rhyme, 'irn');
  assert.equal(syllableInfo('tserè').rhyme, 'ere');
  assert.equal(syllableInfo('hāl'), null);
});

test('歌詞夾羅馬字時一個音節算一個字', () => {
  assert.deepEqual(hanChars('白米tsē糴一箸籠'), ['白', '米', 'tsē', '糴', '一', '箸', '籠']);
  assert.equal(hanChars('身穿紅衫紅iann-iann').length, 7);
  assert.deepEqual(hanChars('白菜落鼎軟lio5lio5'), ['白', '菜', '落', '鼎', '軟', 'lio5', 'lio5']);
});

test('三峽：書上的聲調符號台羅照樣保留', () => {
  assert.deepEqual(tailoSyllables('kú-tshài khui-hue ti̍t-liu-liu'), ['kú', 'tshài', 'khui', 'hue', 'ti̍t', 'liu', 'liu']);
});

test('坪林：數字調、連寫音節、# 記號、〔〕襯字都能轉成標準台羅', () => {
  assert.deepEqual(tailoSyllables('tsui2tshan5 #'), ['tsuí', 'tshân']);
  assert.deepEqual(tailoSyllables('tsit8 # 〔le0〕 e0'), ['tsi̍t', 'le', 'e']);
  assert.deepEqual(tailoSyllables('lin2tsing3tau7a2'), ['lín', 'tsìng', 'tāu', 'á']);
});

test('襯字不算進七字', () => {
  assert.equal(hanCore('作田〔唎〕的人來相褒').length, 7);
  assert.equal(hanCore('韭菜開花直溜溜').length, 7);
  assert.deepEqual(hanCore('阿〔噢〕娘'), ['阿', '娘']);
});

test('唸唱者欄位拆出姓名、性別、年齡', () => {
  assert.deepEqual(parseSinger('范金蓮（女，85歲）'), { name: '范金蓮', gender: '女', age: 85, raw: '范金蓮（女，85歲）' });
  assert.deepEqual(parseSinger('王進興（62歲）'), { name: '王進興', gender: null, age: 62, raw: '王進興（62歲）' });
  assert.equal(parseSinger(''), null);
});
