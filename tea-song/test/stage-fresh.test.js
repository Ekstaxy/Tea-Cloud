/*
 * 投影端歌紙上的「新採的詞」（stage.html 的 freshWords，2026-12-04）：
 * 使用者：「那個粉紅要特地標"新詞"或是其他更符合整體氣氛的字眼，讓觀眾知道最新的字詞上去了 以及其他沒上去過的都要，挑最新的 3 - 5 個」，
 * 也要「確保來自觀眾的詞不要有顏色區分 或是當初玩遊戲選採茶阿哥跟阿妹用不同顏色的字」——顏色只分新舊（蜜桃粉＝新採的詞），不分是誰送的。
 * 「新採的詞」那一段是純計算，單獨拿出來跑；畫在歌紙上的部分在 test/stage-pots.test.js（renderSong 用假的 DOM 跑）。
 * 執行：node --test test/stage-fresh.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const STAGE = fs.readFileSync(path.join(__dirname, '..', 'stage.html'), 'utf8');

/** stage.html「新採的詞」那一段 → { usedWords, freshWords, FRESH_MAX } */
function freshSection() {
  const a = STAGE.indexOf('// ---------- 新採的詞（');
  const b = STAGE.indexOf('// ---------- 新採的詞到這裡');
  assert.ok(a >= 0 && b > a, 'stage.html 要有「新採的詞」那一段');
  return new Function(`'use strict'; ${STAGE.slice(a, b)} return { usedWords, freshWords, FRESH_MAX };`)();
}
const { freshWords, FRESH_MAX } = freshSection();
const song = (at, wordsUsed) => ({ at, wordsUsed, song: { lines: [] } });

test('新採的詞：這一首用到、更早的歌都沒用過的詞；同一首、同時間的、更晚的歌不算「更早」', () => {
  const C = song(300, ['透早', '挽茶', '茶園', '霧水']);
  const older = song(200, ['茶園']);
  const later = song(400, ['挽茶']);
  const same = song(300, ['霧水']);
  assert.deepEqual(freshWords(C, [C, older, later, same], []), ['透早', '挽茶', '霧水']);
  assert.deepEqual(freshWords(C, [], []), ['透早', '挽茶', '茶園', '霧水'], '什麼歌都不知道：全部是新的（最多 5 個）');
  // 舊的紀錄：wordsUsed 可能是 { han } 物件；重複的詞只算一次；時間可以是字串
  assert.deepEqual(freshWords(song('2026-12-04T10:00:00Z', ['山', { han: '雲' }, '山']), [song('2026-12-04T09:00:00Z', [{ han: '雲' }])], []), ['山']);
  // 更早的歌看 wordsUsed，不看歌詞裡剛好有的字
  const lyricOnly = { at: 100, wordsUsed: [], song: { lines: [{ han: '透早挽茶' }] } };
  assert.deepEqual(freshWords(song(300, ['透早']), [lyricOnly], []), ['透早']);
  // 每個詞都唱過了：沒有
  assert.deepEqual(freshWords(C, [song(100, ['透早', '挽茶']), song(200, ['茶園', '霧水'])], []), []);
});

test('新採的詞：最多 5 個，挑最新的（看 words 的時間，同一個詞送過幾次取最新那次）；不在 words 裡的排後面、照 wordsUsed 的順序', () => {
  assert.equal(FRESH_MAX, 5);
  const used = ['甲', '乙', '丙', '丁', '戊', '己', '庚'];
  const C = song(1000, used);
  // 沒有時間可以比：照 wordsUsed 的順序取前 5 個
  assert.deepEqual(freshWords(C, [], []), ['甲', '乙', '丙', '丁', '戊']);
  const words = [
    { han: '庚', at: 900 }, { han: '丙', at: 800 }, { han: '己', at: 700 }, { han: '丙', at: 50 }, { han: '甲', at: 600 },
    { han: '別的', at: 990 },
  ];
  assert.deepEqual(freshWords(C, [], words), ['庚', '丙', '己', '甲', '乙']);
  // 上一首（950）之前送的、唱過的詞不算；上一首之後才送的才算「剛上去的」
  assert.deepEqual(freshWords(C, [song(950, ['庚', '丙'])], words), ['己', '甲', '乙', '丁', '戊']);
  assert.deepEqual(freshWords(C, [song(500, ['庚', '丙'])], words), ['庚', '丙', '己', '甲', '乙']);
  // 時間是字串也可以
  assert.deepEqual(freshWords(song('2026-12-04T11:00:00Z', ['甲', '乙']), [], [{ han: '乙', at: '2026-12-04T10:00:00Z' }]), ['乙', '甲']);
  // max 可以另外給；0 或沒有歌就沒有
  assert.deepEqual(freshWords(C, [], words, 3), ['庚', '丙', '己']);
  assert.deepEqual(freshWords(C, [], words, 0), []);
  assert.deepEqual(freshWords(null, [], words), []);
});

test('新採的詞：剛上去的（上一首之後、這一首之前送的）以前唱過也算；比這一首晚送的不算、也不影響新舊；只從歌詞標得出來的詞挑', () => {
  const B = song(500, ['山', '雲']);
  const C = song(1000, ['山', '雲', '茶']);
  // 山：B 之後又送了一次（700）→ 剛上去的；雲：B 之前送的（400）、B 唱過 → 不是；茶：沒唱過 → 是（words 裡沒有，排後面）
  assert.deepEqual(freshWords(C, [B, C], [{ han: '山', at: 700 }, { han: '雲', at: 400 }]), ['山', '茶']);
  // 這一首之後才送的（下一泡的）不算剛上去的，也不拿來排新舊
  assert.deepEqual(freshWords(C, [B, C], [{ han: '雲', at: 1200 }, { han: '山', at: 700 }]), ['山', '茶']);
  assert.deepEqual(freshWords(song(1000, ['甲', '乙']), [], [{ han: '甲', at: 1500 }, { han: '乙', at: 900 }]), ['乙', '甲']);
  // 上一首是「這台知道的、比這一首早的最新一首」
  assert.deepEqual(freshWords(C, [song(800, ['山']), B, C], [{ han: '山', at: 700 }]), ['茶']);
  // shown：歌詞裡標得出來的詞（marksFor 找得到的）；沒在裡面的不佔名額
  assert.deepEqual(freshWords(C, [B, C], [{ han: '山', at: 700 }], 5, new Set(['茶', '雲'])), ['茶']);
  assert.deepEqual(freshWords(song(1000, ['甲', '乙', '丙']), [], [{ han: '甲', at: 990 }, { han: '乙', at: 980 }], 1, new Set(['乙', '丙'])), ['乙']);
});

test('新採的詞：這一首沒有時間（舊的紀錄）就沒有「更早的歌」；壞掉的資料不會丟例外', () => {
  assert.deepEqual(freshWords(song(0, ['山', '雲']), [song(100, ['山'])], []), ['山', '雲']);
  assert.deepEqual(freshWords(song(300, ['山']), [null, undefined, {}, song(100, null)], [null, {}, { han: '' }]), ['山']);
  assert.deepEqual(freshWords({ at: 300 }, [], null), []);
});

test('歌紙：只有最新的一泡算新採的詞；蜜桃粉只給 .fresh（不分阿哥阿妹）；「新採的詞」和「來自觀眾」撞在一起時挪開或藏起來', () => {
  const css = STAGE.slice(STAGE.indexOf('<style>'), STAGE.indexOf('</style>')).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.song:not\(\.carry\) \.aud\.fresh::before \{ background: var\(--peach\); \}/);
  assert.match(css, /\.meta \.swatch\.fresh \{ background: var\(--peach\); \}/);
  assert.match(css, /\.aud-tag\.clash \{ visibility: hidden; \}/);
  // 歌紙上的觀眾詞不看送詞的人選了阿哥還是阿妹（沒有 role、side 之類的欄位，也沒有別的顏色）
  const fn = (name) => {
    const a = STAGE.indexOf('function ' + name + '(');
    assert.ok(a > 0, name);
    return STAGE.slice(a, STAGE.indexOf('\n  }\n', a));
  };
  const render = fn('renderSong');
  assert.ok(!/role|side|阿哥|阿妹|gender/i.test(render), '歌紙不分阿哥阿妹');
  assert.ok(!/\.aud[^{]*\{[^}]*var\(--(?:rose|ochre|tea)\)/.test(css), '觀眾詞只有綠、蜜桃粉兩種');
  assert.match(render, /const fresh = latest \? freshWords\(c, knownSongs\(\), view\.words, FRESH_MAX, shownWords\) : \[\];/);
  // 只從歌詞裡標得出來的詞挑（每一句用 marksFor 找一次）
  assert.match(render, /if \(latest\) for \(const line of lines\) for \(const m of marksFor\([\s\S]*?c\.wordsUsed, new Set\(\)\)\) shownWords\.add\(m\.w\);/);
  // 這台知道的歌：伺服器的目前這首＋recent，加上存在各壺裡的
  assert.match(fn('knownSongs'), /const out = rotation\(\);\s*for \(const p of pots\.values\(\)\) out\.push\(\.\.\.p\.songs\.values\(\)\);/);
  // 撞在一起：只比同一句；「來自觀眾」挪到後面第一個不撞的舊詞，都撞就藏（新採的詞優先）；fitSong 縮放完再看一次
  const fit = fn('tagsFit');
  // 量位置用看不見的複本，真的標籤只在要換位置時才搬（搬節點會讓浮現動畫重來）；行為在下面那個測試用假的 DOM 跑
  assert.ok(!/group\.append\(tag\)/.test(fit), '不為了量位置搬真的標籤');
  assert.match(fit, /if \(tag\.parentNode === target\) return;/);
  assert.match(fit, /for \(const group of box\.querySelectorAll\('\.aud:not\(\.fresh\)'\)\)/);
  assert.match(fit, /tag\.classList\.add\('clash'\);/);
  assert.ok(!/freshTag\.classList\.add/.test(fit), '新採的詞的標籤不藏');
  assert.match(fn('fitSong'), /if \(HALF\.on\) fitSongWidth\(fit\);\s*if \(HALF\.on\) growTranslation\(\);\s*tagsFit\(\);/);
  // 給觀眾看的字：「新採的詞」（歌紙上的標籤、下面那一行、螢幕閱讀器），不說 AI
  assert.match(render, /el\('em', 'aud-tag fresh-tag', '新採的詞'\)/);
  assert.match(render, /'新採的詞：' \+ fresh\.join\('、'\)/);
  assert.ok(!/\bAI\b/.test(render));
});

/* ---------- tagsFit 拿出來跑（假的 DOM：每個標籤的位置 = 所在的詞的中心 ± 標籤寬的一半） ---------- */
class Node {
  constructor(cls, opt) {
    this.cls = new Set(String(cls || '').split(' ').filter(Boolean));
    this.children = [];
    this.parentNode = null;
    this.appends = 0;
    Object.assign(this, opt || {});
    const props = {};
    this.style = { getPropertyValue: (k) => props[k] || '', setProperty: (k, v) => { props[k] = v; } };
  }
  get classList() {
    return { add: (c) => this.cls.add(c), remove: (c) => this.cls.delete(c), contains: (c) => this.cls.has(c) };
  }
  append(n) {
    if (n.parentNode) n.remove();
    n.parentNode = this;
    this.children.push(n);
    n.appends++;
  }
  remove() {
    const p = this.parentNode;
    if (p) p.children.splice(p.children.indexOf(this), 1);
    this.parentNode = null;
  }
  cloneNode() { return new Node([...this.cls].join(' '), { w: this.w }); }
  closest(sel) {
    for (let n = this; n; n = n.parentNode) if (sel === '.line' && n.cls.has('line')) return n;
    return null;
  }
  getBoundingClientRect() {
    const g = this.parentNode;
    return { left: g.cx - this.w / 2, right: g.cx + this.w / 2, height: 20 };
  }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel) {
    const test = {
      '.aud-tag.fresh-tag': (n) => n.cls.has('aud-tag') && n.cls.has('fresh-tag'),
      '.aud-tag:not(.fresh-tag)': (n) => n.cls.has('aud-tag') && !n.cls.has('fresh-tag'),
      '.aud:not(.fresh)': (n) => n.cls.has('aud') && !n.cls.has('fresh'),
    }[sel];
    assert.ok(test, sel);
    return this.all().filter(test);
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
function tagsFitWith(box, shownAt) {
  const a = STAGE.indexOf('function tagsFit(');
  const src = STAGE.slice(a, STAGE.indexOf('\n  }\n', a) + 4);
  return new Function('$', 'shownAt', src + ' return tagsFit;')(() => box, shownAt);
}
/** 一首歌：lines 是 [[{ cx, fresh }...]...]；第一個新詞掛「新採的詞」、第一個舊詞掛「來自觀眾」 */
function card(lines) {
  const box = new Node('song');
  box.style.setProperty('--end', '5');
  let fresh = null, tag = null;
  const groups = [];
  for (const l of lines) {
    const line = new Node('line');
    box.append(line);
    for (const g of l) {
      const group = new Node(g.fresh ? 'aud fresh' : 'aud', { cx: g.cx });
      line.append(group);
      groups.push(group);
      if (g.fresh && !fresh) group.append(fresh = new Node('aud-tag fresh-tag', { w: 80 }));
      if (!g.fresh && !tag) group.append(tag = new Node('aud-tag', { w: 80 }));
    }
  }
  for (const n of box.all()) n.appends = 0;
  return { box, fresh, tag, groups };
}

test('tagsFit：不撞就不動（不重新掛上去，浮現動畫不會重來）；同一句撞到就挪到後面第一個不撞的舊詞；都撞就藏起來', () => {
  // 不撞：兩個標籤在同一句但離得遠
  let s = card([[{ cx: 100, fresh: true }, { cx: 400 }]]);
  let fit = tagsFitWith(s.box, Date.now());
  fit(); fit(); fit();
  assert.equal(s.tag.appends, 0, '沒有搬');
  assert.equal(s.tag.parentNode, s.groups[1]);
  assert.ok(!s.tag.cls.has('clash'));
  assert.ok(s.box.all().every((n) => n === s.tag || n === s.fresh || !n.cls.has('aud-tag')), '量位置的複本都拿掉了');
  // 只有「來自觀眾」：照樣不動
  s = card([[{ cx: 100 }, { cx: 150 }]]);
  tagsFitWith(s.box, Date.now())();
  assert.equal(s.tag.appends, 0);
  // 同一句靠太近：挪到下一句的舊詞；再跑幾次也不再搬
  s = card([[{ cx: 100, fresh: true }, { cx: 150 }], [{ cx: 120 }]]);
  fit = tagsFitWith(s.box, Date.now());
  fit();
  assert.equal(s.tag.parentNode, s.groups[2]);
  assert.equal(s.tag.appends, 1);
  assert.ok(!s.tag.cls.has('clash'));
  assert.equal(s.tag.style.animation, undefined, '歌還在寫：照原本的浮現動畫');
  fit(); fit();
  assert.equal(s.tag.appends, 1, '已經在對的地方，不再搬');
  // 同一句後面還有不撞的舊詞：挪到那裡
  s = card([[{ cx: 100, fresh: true }, { cx: 150 }, { cx: 500 }]]);
  tagsFitWith(s.box, Date.now())();
  assert.equal(s.tag.parentNode, s.groups[2]);
  // 歌寫完很久以後才要搬（例如換了大小）：直接出現，不再等浮現的時間
  s = card([[{ cx: 100, fresh: true }, { cx: 150 }], [{ cx: 120 }]]);
  tagsFitWith(s.box, Date.now() - 60000)();
  assert.equal(s.tag.style.animation, 'none');
  // 都撞：藏起來（新採的詞的標籤不藏），留在原地
  s = card([[{ cx: 100, fresh: true }, { cx: 150 }, { cx: 60 }]]);
  tagsFitWith(s.box, Date.now())();
  assert.ok(s.tag.cls.has('clash'));
  assert.ok(!s.fresh.cls.has('clash'));
  assert.equal(s.tag.parentNode, s.groups[1]);
  assert.equal(s.tag.appends, 0);
});
