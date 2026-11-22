'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSiteData } = require('./export-site.js');

function line(han, tailo, extra) {
  return { han, han_core: han, chen: [], tailo, ...extra };
}
function song(id, ok, stanzas) {
  return {
    id, book: '坪林相褒歌', region: '坪林', title: '題目' + id, place: '坪林街', pages: [1, 2],
    singer: { name: '某人', gender: '女', age: 60 }, translation_own: '翻譯', analysis_own: '賞析',
    tags: { reference_ok: ok, voice: '女聲', persona_age: '年輕人', job: '茶農', types: ['愛情'], moods: ['歡喜'], imagery: ['茶'], summary: '摘要' + id },
    stanzas,
  };
}

const DOC = {
  songs: [
    song('x-001', true, [[line('阿娘灶跤來起火', 'a niû tsàu kha lâi khí hér', { rhyme: 'er' }), line('（缺）', '', { placeholder: true })]]),
    song('x-002', false, [[line('煮好燒茶請兄坐', 'tsír hó sio tê tshiánn hiann tsēr', { rhyme: 'er' })]]),
  ],
};
const DICT = {
  entries: { 花: { tw: '花', tailo: 'hue' }, 喝茶: { tw: '啉茶', tailo: 'lim-tê' } },
  chars: { 花: 'hue', 啉: 'lim', 茶: 'tê' },
};

test('export-site：只收 reference_ok 的歌、跳過 placeholder 句，lines 收全部歌詞', () => {
  const d = buildSiteData(DOC, DICT);
  assert.deepEqual(d.songs.map((s) => s.id), ['x-001']);
  assert.deepEqual(d.songs[0].stanzas, [[{ han: '阿娘灶跤來起火', tailo: 'a niû tsàu kha lâi khí hér', rhyme: 'er' }]]);
  assert.deepEqual(d.songs[0].singer, { gender: '女', age: 60 });
  assert.deepEqual(d.songs[0].source, { book: '坪林相褒歌', pages: [1, 2] });
  assert.equal(d.songs[0].translation, '翻譯');
  assert.deepEqual(d.lines, ['阿娘灶跤來起火', '煮好燒茶請兄坐']);
  assert.deepEqual(d.lexicon, [['花', '花', 'hue'], ['喝茶', '啉茶', 'lim-tê']]);
});

test('export-site：韻腳表含泉腔、字典單字；讀音表來自歌詞逐字對應與字典', () => {
  const d = buildSiteData(DOC, DICT);
  assert.deepEqual(d.rhymes.er, [['火', 'hér'], ['坐', 'tsēr']]);
  assert.deepEqual(d.rhymes.ue, [['花', 'hue']]);
  assert.deepEqual(d.readings['煮'], ['tsír']);
  assert.deepEqual(d.readings['茶'], ['tê']);
  assert.deepEqual(d.readings['啉'], ['lim']);
  assert.equal(d.readings['缺'], undefined);
});

test('export-site：有襯字的句子附上去掉襯字的 core／tailo_core', () => {
  const l = { han: '一坵水田唎齊凊霜', han_core: '一坵水田齊凊霜', chen: ['唎'], tailo: 'tsi̍t khu tsuí tshân terh tsâu tshìn sng', rhyme: 'ng' };
  const d = buildSiteData({ songs: [song('x-003', true, [[l, line('阿娘灶跤來起火', 'a niû tsàu kha lâi khí hér', { rhyme: 'er' })]])] }, DICT);
  const [padded, plain] = d.songs[0].stanzas[0];
  assert.equal(padded.han, '一坵水田唎齊凊霜', '原本唱的歌詞不變');
  assert.equal(padded.core, '一坵水田齊凊霜');
  assert.equal(padded.tailo_core, 'tsi̍t khu tsuí tshân tsâu tshìn sng');
  assert.ok(!('core' in plain), '沒有襯字的句子不附');
  // 漢字與音節數對不上就不附
  const off = buildSiteData({ songs: [song('x-004', true, [[{ ...l, tailo: 'tsi̍t khu tsuí' }]])] }, DICT);
  assert.ok(!('core' in off.songs[0].stanzas[0][0]));
});

test('export-site：韻腳表跳過粗話與借音字、疊字句尾；讀音和字典不同時附上出處的詞', () => {
  const d = buildSiteData({
    songs: [song('x-005', false, [[
      line('講話袂曉人嘐潲', 'kóng uē bē hiáu lâng hau siâu'),
      line('韭菜開花直溜溜', 'kú tshài khui hue ti̍t liu liu'),
      line('人講阿君少年', 'lâng kóng a kun siàu liân'),
      line('一心想欲見著年', 'it sim siūnn beh kìnn tio̍h nî'),
    ]])],
  }, { entries: {}, chars: { 年: 'nî' } });
  const all = Object.values(d.rhymes).flat();
  assert.ok(!all.some((x) => x[0] === '潲'), '粗話不收');
  assert.ok(!all.some((x) => x[0] === '溜'), '疊字句尾不收');
  assert.deepEqual(d.rhymes.an, [['年', 'liân', '少年']]);
  assert.deepEqual(d.rhymes.i, [['年', 'nî']], '和字典一樣的讀音不附詞');
});
