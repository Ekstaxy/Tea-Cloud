'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseCSV, cleanReading, hanAlternatives, glossTerms, collectReadings, pairHanRow, pairGlossRow,
  buildRhymes, buildZh2tw, addToCharTable, DICTS,
} = require('./build-chhoetaigi-index.js');

const dict = (id) => DICTS.find((d) => d.id === id);
function row(d, rec, extra) {
  return { id: rec.DictWordID || '1', readings: collectReadings(d, rec), gloss: rec.HoaBun || null, ...extra };
}

test('parseCSV：BOM、引號、"" 跳脫、欄內換行、CRLF', () => {
  const rows = parseCSV('﻿a,b,c\r\n1,"x, ""y""","line1\r\nline2"\r\n2,,\r\n');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['1', 'x, "y"', 'line1\r\nline2'], ['2', '', '']]);
});

test('cleanReading：留短註記、去掉其他括號與標點，輕聲一路到詞尾', () => {
  assert.deepEqual(
    { ...cleanReading('tsi̍t(替)'), syls: undefined },
    { tailo: 'tsi̍t', syls: undefined, note: '替' });
  assert.equal(cleanReading('âng-hî(**hīnn)-á').tailo, 'âng-hî-á');
  assert.equal(cleanReading('sio-kek(XX)').note, undefined);
  assert.equal(cleanReading('Lí chai á m̄ chai?').tailo, 'Lí chai á m̄ chai');
  const r = cleanReading('pau--khí-lâi tsiah');
  assert.equal(r.tailo, 'pau--khí-lâi tsiah');
  assert.deepEqual(r.syls.map((s) => s.neutral), [false, true, true, false]);
  assert.equal(cleanReading(' / '), null);
});

test('hanAlternatives：斜線拆寫法、去 [] 註記；甘字典只取漢字、? 是缺字', () => {
  assert.deepEqual(hanAlternatives('揹/偝[背負]'), ['揹', '偝']);
  assert.deepEqual(hanAlternatives('紅柑(果子)。'), ['紅柑']);
  assert.deepEqual(hanAlternatives('(匿Lek8[Lek])', true), ['匿']);
  assert.deepEqual(hanAlternatives('?', true), []);
  assert.deepEqual(hanAlternatives('a-cham'), []);
});

test('pairHanRow：寫法數等於主讀音數時一對一配，又音配第一個寫法', () => {
  const d = dict('taihoa');
  const r = row(d, { KipUnicode: 'phāinn/āinn', KipUnicodeOthers: 'phāi', HoaBun: '背負' }, { hans: ['揹', '偝'] });
  const es = pairHanRow(d, r);
  assert.deepEqual(es.map((e) => [e.han, e.tailo, !!e.alt]), [['揹', 'phāinn', false], ['偝', 'āinn', true], ['揹', 'phāi', true]]);
  assert.deepEqual(es[0].last, { rhyme: 'ainn', tone: 7 });
  assert.equal(es[0].gloss_zh, '背負');
});

test('pairGlossRow：華語翻譯逐字對得上讀音才當漢字', () => {
  const table = new Map();
  for (const [han, tailo] of [['結', 'kiat'], ['案', 'àn'], ['暗', 'àm'], ['中', 'tiong']]) {
    addToCharTable(table, { han, aligned: true, syllables: [tailo] });
  }
  const d = dict('maryknoll');
  assert.deepEqual(pairGlossRow(d, row(d, { KipUnicode: 'kiat-àn', HoaBun: '結案' }), table).map((e) => e.han), ['結案']);
  assert.deepEqual(pairGlossRow(d, row(d, { KipUnicode: 'àm-tsēnn', HoaBun: '暗中' }), table), []);
});

test('buildRhymes：去重計數、依辭典數排序；輕聲結尾、未對齊、超過 3 音節的不收', () => {
  const mk = (han, tailo, d, extra) => {
    const e = { han, tailo, syllables: tailo.split('-'), last: { rhyme: 'ue', tone: 1 }, dict: d, aligned: true, ...extra };
    Object.defineProperty(e, '_key', { value: tailo });
    return e;
  };
  const { rhymes } = buildRhymes([
    mk('西瓜', 'si-kue', 'taihoa'), mk('花', 'hue', 'taihoa'), mk('花', 'hue', 'moe'), mk('花', 'hue', 'moe', { alt: true }),
    mk('開', 'khui--hue', 'moe', { last: { rhyme: 'ue', tone: 1, neutral: true } }),
    mk('á花', 'á-hue', 'taihoa', { aligned: false }), mk('大西瓜皮', 'tuā-si-kue-hue', 'taihoa'),
  ]);
  assert.deepEqual(rhymes.ue['1'], [
    { han: '花', tailo: 'hue', dicts: ['taihoa', 'moe'], n: 3 },
    { han: '西瓜', tailo: 'si-kue', dicts: ['taihoa'], n: 1 },
  ]);
});

test('glossTerms／buildZh2tw：只收整段漢字的華語詞；從翻譯挑出的漢字不算自己的對應', () => {
  assert.deepEqual(glossTerms('才能、才幹,（本事）；Raichu；不入虎穴  焉得虎子'), ['才能', '才幹', '本事']);
  const mk = (han, tailo, d, gloss, extra) => {
    const e = { han, tailo, syllables: tailo.split('-'), last: {}, gloss_zh: gloss, dict: d, aligned: true, ...extra };
    Object.defineProperty(e, '_key', { value: tailo });
    return e;
  };
  const zh = buildZh2tw([mk('走', 'tsáu', 'kichhoo', '跑、走', { han_from: 'gloss' }), mk('走', 'tsáu', 'taihoa', '走')]);
  assert.deepEqual(zh, {
    走: [{ han: '走', tailo: 'tsáu', dicts: ['taihoa'], n: 1 }],
    跑: [{ han: '走', tailo: 'tsáu', dicts: ['kichhoo'], n: 1 }],
  });
});
