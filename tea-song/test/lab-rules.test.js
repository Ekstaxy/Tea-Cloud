/*
 * 實驗室的押韻規則（lib/spirit/lab-rules.js）與常用韻腳字典（lib/spirit/lab-dict.js、lab-rhyme-dict.json）。規格：LAB-RULES.md
 * 執行：node --test test/lab-rules.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const lab = require(path.join(ROOT, 'lib', 'spirit', 'lab-rules.js'));
const labDict = require(path.join(ROOT, 'lib', 'spirit', 'lab-dict.js'));
const ext = require(path.join(ROOT, 'lib', 'spirit', 'tailo-ext.js'));
const data = require(path.join(ROOT, 'lib', 'spirit', 'data.json'));

const key = (syl, rules) => (lab.syllableKey(syl, rules) || {}).key;

test('韻腳鍵：介音要一樣、鼻音聲母補 nn、-h 併入、-p/-t/-k 和 -m/-n/-ng 各自獨立', () => {
  // 介音（預設 keep）
  assert.equal(key('suann'), key('tuann'));
  assert.notEqual(key('suann'), key('kiann'));
  assert.notEqual(key('kuân'), key('liân'));
  assert.notEqual(key('pau'), key('siàu'));
  assert.equal(key('suann', { medial: 'ignore' }), key('kiann', { medial: 'ignore' }));
  // 鼻音聲母：娘 niû＝張 tiunn、名 miâ＝驚 kiann、暝 mê＝青 tshenn；毛 mn̂g 的韻母本來就是 ng
  assert.equal(lab.syllableKey('niû').final, 'iunn');
  assert.equal(lab.syllableKey('miâ').final, 'iann');
  assert.equal(lab.syllableKey('ngóo').final, 'onn');
  assert.equal(lab.syllableKey('mn̂g').final, 'ng');
  assert.equal(key('niû', { nasal: 'split' }), key('tiunn', { nasal: 'split' }));
  assert.notEqual(key('niû', { nasal: 'split' }), key('tiû', { nasal: 'split' }));
  // 口音與鼻化：預設 merge 算押，split 不押
  assert.equal(key('ki'), key('kinn'));
  assert.notEqual(key('ki', { nasal: 'split' }), key('kinn', { nasal: 'split' }));
  // -h：預設和同韻母押；split 不押
  assert.equal(key('sio'), key('tio̍h'));
  assert.equal(key('hue'), key('gue̍h'));
  assert.notEqual(key('sio', { checkedH: 'split' }), key('tio̍h', { checkedH: 'split' }));
  // -p/-t/-k 只和同一個入聲韻母押；-m/-n/-ng 不互押；其他母音不同不押
  assert.notEqual(key('tsa̍p'), key('tsa'));
  assert.equal(key('tsa̍p'), key('la̍p'));
  assert.notEqual(key('kang'), key('kan'));
  assert.notEqual(key('tshim'), key('tshin'));
  for (const [a, b] of [['hue', 'tê'], ['ui', 'i'], ['iû', 'û'], ['o', 'oo']]) assert.notEqual(key(a), key(b), `${a}／${b}`);
  // 泉腔照收
  assert.equal(key('hér'), 'er');
  assert.equal(lab.syllableKey('xyz'), null);
});

test('whyNot：說得出常見的不押原因', () => {
  assert.match(lab.whyNot('uann', 'iann'), /介音/);
  assert.match(lab.whyNot('i', 'inn', { nasal: 'split' }), /口音韻和鼻化韻/);
  assert.match(lab.whyNot('io', 'ioh', { checkedH: 'split' }), /-h/);
  assert.match(lab.whyNot('ap', 'a'), /入聲/);
  assert.match(lab.whyNot('an', 'ang'), /-m、-n、-ng/);
  assert.equal(lab.whyNot('e', 'e'), '');
});

test('韻式：AAAA、AABB（A≠B）合格；ABAB、只押三句不合格；修正建議改最少的句子', () => {
  const j = (keys, mode) => lab.judgePattern(keys, mode || 'pair');
  assert.deepEqual([j(['e', 'e', 'e', 'e']).pattern, j(['e', 'e', 'e', 'e']).ok], ['AAAA', true]);
  assert.deepEqual([j(['e', 'e', 'ong', 'ong']).pattern, j(['e', 'e', 'ong', 'ong']).ok], ['AABB', true]);
  assert.equal(j(['e', 'e', 'ong', 'ong'], 'all4').ok, false);
  const abab = j(['e', 'ong', 'e', 'ong']);
  assert.deepEqual([abab.pattern, abab.ok], ['other', false]);
  const three = j(['e', 'e', 'ik', 'e']);
  assert.deepEqual([three.ok, three.largest, three.target, three.fix.map((f) => f.line)], [false, 3, 'e', [2]]);
  // 第 1、2 句同韻、第 3、4 句不同：補成 AABB（改第 4 句）
  const half = j(['e', 'e', 'ong', 'ik']);
  assert.deepEqual(half.fix, [{ line: 3, want: 'key', key: 'ong', pair: [2, 3] }]);
  assert.equal(j(['e', null, 'e', 'e']).pattern, 'unknown');
  assert.equal(j(['e', 'ong', 'ik', 'a'], 'none').ok, true);
});

// 迴歸測試：拿資料庫的傳統歌跑預設的韻腳鍵，抓韻腳鍵或韻式判定改壞（門檻只是測試用，不是寫歌規則，也不寫進指示）
test('迴歸：傳統歌（兩本書、四句的段）照預設規則跑韻式判定，門檻內是 AAAA 或 AABB、沒有 ABAB', () => {
  const counts = {};
  for (const s of data.songs) {
    for (const st of s.stanzas) {
      if (st.length !== 4) continue;
      const keys = st.map((l) => {
        const syl = ext.splitSyllables(l.tailo_core || l.tailo || '');
        return key(syl[syl.length - 1]);
      });
      const j = lab.judgePattern(keys, 'pair');
      const k = j.pattern === 'other' && keys[0] !== keys[1] && keys[0] === keys[2] && keys[1] === keys[3] ? 'ABAB' : j.pattern;
      counts[k] = (counts[k] || 0) + 1;
    }
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  assert.ok(total >= 200, `段數 ${total}`);
  assert.ok((counts.AAAA + counts.AABB) / total >= 0.95, JSON.stringify(counts));
  assert.ok(counts.AABB >= 5, JSON.stringify(counts));
  assert.ok(!counts.ABAB, JSON.stringify(counts));
});

test('句尾聲調：第 2、4 句起懸調、第 3 句仄聲、第 1 句不限', () => {
  assert.equal(lab.toneFits(5, 1), true);
  assert.equal(lab.toneFits(2, 1), false);
  assert.equal(lab.toneFits(7, 2), true);
  assert.equal(lab.toneFits(1, 2), false);
  assert.equal(lab.toneFits(2, 0), null);
  assert.equal(lab.toneText(lab.TONES_HIGH), '第 1、5 聲，或入聲第 8 聲');
});

// 使用者的決定改了行為：句尾聲調預設不寫進寫歌的指示（tone 預設 off，只在評分時看）
test('規則清單：硬規則、軟規則跟著設定變（聲調預設不寫進指示、常用字典不進硬規則）', () => {
  const d = lab.ruleSummary(lab.DEFAULT_RULES, { pattern: 'pair' });
  const ids = d.hard.map((h) => h.id);
  assert.ok(['length', 'split', 'tailo', 'rhyme', 'mandarin', 'copy'].every((id) => ids.includes(id)));
  assert.ok(!ids.includes('tone'));
  assert.equal(lab.DEFAULT_RULES.tone, 'off');
  assert.ok(!d.prompt.some((t) => t.includes('起懸調')));
  assert.ok(lab.ruleSummary({ tone: 'soft' }, { pattern: 'pair' }).prompt.some((t) => t.includes('起懸調')));
  assert.ok(d.prompt.some((t) => t.includes('常用韻腳字典')));
  assert.ok(!d.hard.some((h) => h.text.includes('字典')));
  const hard = lab.ruleSummary({ tone: 'hard', mandarin: false, dict: 'off' }, { pattern: 'none', copyCheck: false });
  assert.deepEqual(hard.hard.map((h) => h.id), ['length', 'split', 'tailo', 'tone', 'format']);
  assert.deepEqual(hard.rhyme, []);
  assert.ok(!hard.prompt.some((t) => t.includes('起懸調')));
  assert.deepEqual(lab.cleanRules({ medial: 'x', tone: 'hard' }), Object.assign({}, lab.DEFAULT_RULES, { tone: 'hard' }));
});

test('規則清單（2026-11-15）：沒有從資料庫得出的說法；AAAA、AABB 不分高下；口鼻算押、講義建議分開', () => {
  const DB_CLAIMS = /幾乎都|少見|正格|九成|9 成|資料庫驗證/;
  for (const medial of lab.CHOICES.medial) for (const nasal of lab.CHOICES.nasal) for (const checkedH of lab.CHOICES.checkedH) {
    for (const tone of lab.CHOICES.tone) for (const pattern of lab.PATTERNS) {
      const rules = { medial, nasal, checkedH, tone, dict: 'on', mandarin: true };
      const sum = lab.ruleSummary(rules, { pattern, blend: 'all' });
      const texts = [...sum.hard.map((h) => h.text), ...sum.prompt, ...sum.rhyme, ...lab.describeRhyme(rules), ...lab.describeTones(), lab.patternText(pattern)];
      for (const t of texts) assert.ok(!DB_CLAIMS.test(t), `${JSON.stringify([rules, pattern])}：${t}`);
      // 軟規則不推 AAAA、不貶 AABB（韻式只在硬規則講：兩種都合格）
      assert.ok(!sum.prompt.some((t) => /AAAA|AABB/.test(t)), JSON.stringify(sum.prompt));
    }
  }
  assert.match(lab.patternText('pair'), /AAAA[\s\S]*AABB/);
  assert.ok(lab.describeRhyme({ nasal: 'merge' }).includes('口音韻和鼻化韻（i 和 inn、a 和 ann）算押；講義建議挑得到就分開押（見軟規則）'));
  assert.ok(lab.ruleSummary({ nasal: 'merge' }, { pattern: 'pair' }).prompt.some((t) => t.startsWith('口音韻和鼻化韻最好分開押')));
});

test('常用韻腳字典：有建好、依設定併成韻腳鍵；傳統歌常押的字排前面', () => {
  const dict = labDict.load();
  assert.ok(!dict.meta.missing, '先跑 node tools/build-lab-rhyme-dict.js');
  assert.ok(dict.entries.length > 3000);
  const rows = labDict.table(dict, lab.DEFAULT_RULES);
  const e = rows.find((r) => r.key === 'e');
  assert.ok(e, '有 e 韻');
  assert.ok(e.finals.includes('eh') && e.finals.includes('enn'), e.label);
  assert.ok(e.high.chars.slice(0, 10).some((x) => x.han === '茶'));
  // 介音分開：ua（山 suann）和 ia（驚 kiann）不同一行
  const ua = rows.find((r) => r.key === 'ua');
  assert.ok(ua && ua.high.chars.some((x) => x.han === '山'));
  assert.ok(!ua.high.chars.some((x) => x.tailo === 'kiann'));
  // nasal split：e 和 enn 分成兩行
  const split = labDict.table(dict, { nasal: 'split' });
  assert.ok(split.find((r) => r.key === 'enn') && !split.find((r) => r.key === 'e').finals.includes('enn'));
  // 系統指示用的表、修正提示
  const text = labDict.promptTable(dict, lab.DEFAULT_RULES);
  assert.ok(text.split('\n').length >= 30);
  assert.match(labDict.hint(dict, lab.DEFAULT_RULES, 'e', 'high'), /茶 tê/);
  assert.equal(labDict.hint(dict, lab.DEFAULT_RULES, 'zzz', 'high'), '');
  assert.equal(labDict.labelOf(dict, lab.DEFAULT_RULES, 'zzz'), 'zzz');
});

test('實驗室的檔案不會部署：.vercelignore 排除，正式的 api 不載入', () => {
  const ignore = fs.readFileSync(path.join(ROOT, '.vercelignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
  for (const f of ['lib/spirit/lab-rules.js', 'lib/spirit/lab-dict.js', 'lib/spirit/lab-rhyme-dict.json', 'tools/build-lab-rhyme-dict.js']) {
    assert.ok(ignore.includes(f), f);
  }
  for (const f of ['api/spirit.js', 'api/central.js', 'api/word.js', 'lib/spirit/compose.js', 'lib/spirit/check.js', 'lib/spirit/prompt.js', 'lib/spirit/central.js']) {
    assert.ok(!/lab-(rules|dict|free)/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')), f);
  }
});

test('審查修正：whyNot 跟著介音設定、列出所有原因；四句都不同韻時建議補成 AABB；泉腔的聲調要和韻尾一致', () => {
  const ign = { medial: 'ignore', nasal: 'split' };
  assert.equal(lab.whyNot('iann', 'a', ign), '這次口音韻和鼻化韻分開押');
  assert.equal(lab.whyNot('iah', 'a', { medial: 'ignore', checkedH: 'split' }), '這次 -h 收尾的字不和舒聲字押');
  assert.match(lab.whyNot('ue', 'e', { medial: 'ignore' }), /只有在 a 前面才不算/);
  assert.ok(!/a、ia、ua 不押/.test(lab.whyNot('ue', 'e', { medial: 'ignore' })));
  const both = lab.whyNot('innh', 'i', { nasal: 'split', checkedH: 'split' });
  assert.ok(both.includes('口音韻和鼻化韻') && both.includes('-h'), both);
  assert.deepEqual(lab.judgePattern(['a', 'b', 'c', 'd'], 'pair').fix.map((f) => [f.line, f.key]), [[1, 'a'], [3, 'c']]);
  assert.equal(lab.judgePattern(['a', 'b', 'c', 'd'], 'all4').fix.length, 3);
  for (const bad of ['tsir4', 'tsirh1', 'tser4', 'tsereh1', 'tsir0']) assert.equal(lab.syllableParts(bad), null, bad);
  assert.equal(lab.syllableParts('tsirh8').tone, 8);
  assert.equal(lab.syllableParts('hér').tone, 2);
});

test('審查修正：字典不收不適合唱的字詞、文讀排在白讀後面、轉寫錯的聲調不收、同一欄不重複同一個字', () => {
  const text = labDict.promptTable(null, lab.DEFAULT_RULES);
  for (const w of ['大便', '胃癌', '搶劫', '宣戰', '刑罰', '知人 tsai-lâng', '陣 tsun、']) assert.ok(!text.includes(w), w);
  const ue = labDict.table(null, lab.DEFAULT_RULES, { chars: 10, words: 4 }).find((r) => r.key === 'ue');
  assert.ok(ue.low.chars.some((e) => e.han === '火'), '白讀 火 hué 要在 ue 韻仄聲的前十個');
  for (const row of labDict.table(null, lab.DEFAULT_RULES)) {
    for (const col of [row.high.chars, row.high.words, row.low.chars, row.low.words]) {
      assert.equal(new Set(col.map((e) => e.han)).size, col.length, row.key);
    }
  }
});
