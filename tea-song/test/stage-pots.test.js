/*
 * 投影端（stage.html）換壺（2026-12-04，使用者選 B）：照樣定時換一壺（葉子數、茶色、第幾泡從頭算；同一天再改成每 15 分鐘），
 * 但頁首不倒數「下一場對褒」、換壺時也不放上一壺的定稿（「對褒時間」）。新的一壺還沒泡出歌以前，
 * 歌紙接著輪流上一壺的歌（印章「再唱」、歌名下「上一壺的第 n 泡」），左上的毛筆照樣寫；第一泡來了照常倒茶、換上去。
 * 執行：node --test test/stage-pots.test.js
 *
 * 純計算的部分（cardSongs、葉子數）在 test/central.test.js；這裡看原始碼，並把 renderSong 拿出來用假的 DOM 跑。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const STAGE = fs.readFileSync(path.join(__dirname, '..', 'stage.html'), 'utf8');

function fnBody(name) {
  const a = STAGE.indexOf('function ' + name + '(');
  assert.ok(a > 0, '要有 ' + name);
  return STAGE.slice(a, STAGE.indexOf('\n  }\n', a)) + '\n  }';
}

test('頁首沒有倒數、沒有「對褒時間」：標記、樣式、程式、字都沒有（任何狀態都不會出現）', () => {
  assert.ok(!/id="cycle"|class="cycle"/.test(STAGE), '沒有倒數的元素');
  assert.ok(!/\.cycle\b/.test(STAGE), '沒有倒數的樣式');
  assert.ok(!/renderCycle|cycleSig/.test(STAGE), '沒有每秒更新倒數的程式');
  for (const t of ['下一場', '對褒時間', '這一場，大家泡出的相褒歌', '上一壺一共泡了']) assert.ok(!STAGE.includes(t), t);
  // 頁首只剩標題和線稿
  const head = STAGE.slice(STAGE.indexOf('<header class="head">'), STAGE.indexOf('</header>', STAGE.indexOf('<header class="head">')));
  assert.match(head, /<h1>大家泡的相褒歌<\/h1>/);
  assert.ok(!/<p\b/.test(head), '頁首沒有別的字');
});

// 2026-12-04 使用者：「15 分鐘換壺」（原本 20 分鐘）
test('換壺預設每 15 分鐘（?every 沒給）：從半夜算，每小時的 :00、:15、:30、:45 換；?every=20、?every=0 照樣可以改', () => {
  const line = (STAGE.match(/  const numParam = [\s\S]*?\n  const EVERY_MS = [^\n]*\n/) || [])[0];
  assert.ok(line, '要有 numParam 與 EVERY_MS');
  assert.match(line, /numParam\('every', 15, 0, 600\)/);
  const every = (q) => new Function('params', line + ' return EVERY_MS;')(new URLSearchParams(q));
  assert.equal(every(''), 15 * 60000);
  assert.equal(every('every='), 15 * 60000);
  assert.equal(every('every=20'), 20 * 60000);
  assert.equal(every('every=0'), 0);
  assert.match(STAGE, /\?every=15   幾分鐘換一壺（預設 15/);
  assert.match(STAGE, /每小時的 :00、:15、:30、:45 換壺/);
  assert.match(STAGE, /每 15 分鐘換一壺新茶/);
  assert.ok(!/每 20 分鐘/.test(STAGE), '說明裡沒有舊的 20 分鐘');
});

test('換壺時預設不放定稿：沒有 ?show、?finale、?demo=finale，也沒有定稿的版面', () => {
  assert.ok(!/numParam\('(show|finale)'/.test(STAGE));
  assert.ok(!/'finale'|\.finale\b|\.stanza/.test(STAGE), '沒有定稿的程式和樣式');
  assert.ok(!/function renderFinale\(/.test(STAGE));
  assert.match(fnBody('halfWant'), /if \(s\.dock\) return false;/, '茶壺浮不浮和定稿無關了');
  // 每秒只看換壺了沒有：換了就整個重畫；歌紙從最新的一泡看起由 renderSong 自己歸零（換壺那一秒內先畫的也對）
  assert.match(STAGE, /const start = cycle\(\)\.start;\s*if \(start === potSig\) return;\s*potSig = start;\s*render\(\);/);
  assert.match(fnBody('renderSong'), /if \(shown\.pot != null && shown\.pot !== cyc\.start\) view\.showIdx = 0;\s*shown\.pot = cyc\.start;/);
});

test('歌紙、毛筆、輪換都看 cardSongs（新的一壺還沒有歌時是上一壺的）；茶壺的葉子數和「泡出幾泡」照樣只看這一壺', () => {
  assert.match(fnBody('renderSong'), /const \{ list, carry \} = cardSongs\(cyc\);/);
  assert.match(fnBody('rotate'), /const n = cardSongs\(cycle\(\)\)\.list\.length;/);
  assert.match(fnBody('brushCanRotate'), /cardSongs\(cycle\(\)\)\.list\.length >= 2/);
  assert.match(fnBody('brushNext'), /const list = cardSongs\(cycle\(\)\)\.list;/);
  const pot = fnBody('renderPot');
  assert.match(pot, /const n = leafCount\(cyc\.start\);/);
  assert.match(pot, /const brews = Math\.max\(0, potSongs\(cyc\.start\)\.length - \(unpoured \? 1 : 0\)\);/);
  assert.match(pot, /potWords\(cyc\.start\)/);
  assert.ok(!/cardSongs/.test(pot), '茶壺不跟著歌紙 carry');
});

test('倒茶的那幾秒歌紙不輪換：剛泡好的那首（換壺時是上一壺最新的那首）不會被跳過', () => {
  const rot = fnBody('rotate');
  const guard = rot.indexOf('if (Date.now() < pourHoldUntil) return;');
  assert.ok(guard > 0, 'rotate 先看倒茶中');
  assert.ok(guard < rot.indexOf('view.showIdx = (view.showIdx + 1) % n;'), '在往下換之前');
  // 跑起來：寫歌花了 29 秒以上，倒茶中的下一次 tick 叫 rotate（shownAt 還是上一首的）
  const run = (holdLeft) => {
    const view = { showIdx: 0 };
    const rotate = new Function('cardSongs', 'cycle', 'HALF', 'half', 'brush', 'view', 'shownAt', 'TICK_MS', 'pourHoldUntil',
      `'use strict'; ${rot}; return rotate;`)(
      () => ({ list: [1, 2, 3] }), () => ({}), { on: false }, { held: false }, null, view, Date.now() - 60000, 30000, Date.now() + holdLeft);
    rotate();
    return view.showIdx;
  };
  assert.equal(run(2000), 0, '倒茶中：還是最新的那首');
  assert.equal(run(-1), 1, '倒完了：照常 28 秒換下一首');
});

/** renderPot 的「已經泡出 n 泡歌」：拿出那兩行來算 */
function brewsOf({ half, unpoured, centralAt, potStart, potCount }) {
  const pot = fnBody('renderPot');
  const a = pot.indexOf('const unpoured');
  const b = pot.indexOf('\n', pot.indexOf('const brews'));
  return new Function('HALF', 'halfUnpoured', 'view', 'potStartOf', 'potSongs', 'cyc',
    `'use strict'; ${pot.slice(a, b)} return brews;`)(
    { on: half }, () => unpoured, { central: centralAt == null ? null : { at: centralAt } },
    (t) => Math.floor(t / 1000) * 1000, () => new Array(potCount).fill(0), { start: potStart });
}

test('renderPot：換壺前寫好、換壺後才倒的那首歸上一壺，「已經泡出 n 泡歌」不扣（不會變成 -1 泡）', () => {
  // 右半邊、這一壺還沒有歌、倒的是上一壺的那首
  assert.equal(brewsOf({ half: true, unpoured: true, centralAt: 1990, potStart: 2000, potCount: 0 }), 0);
  // 這一壺有 2 泡，倒的是上一壺的那首：還是 2
  assert.equal(brewsOf({ half: true, unpoured: true, centralAt: 1990, potStart: 2000, potCount: 2 }), 2);
  // 倒的是這一壺的第 3 泡：還沒流進杯子以前先算 2
  assert.equal(brewsOf({ half: true, unpoured: true, centralAt: 2500, potStart: 2000, potCount: 3 }), 2);
  // 倒完了、或一般版面：照實際的數
  assert.equal(brewsOf({ half: true, unpoured: false, centralAt: 2500, potStart: 2000, potCount: 3 }), 3);
  assert.equal(brewsOf({ half: false, unpoured: true, centralAt: 2500, potStart: 2000, potCount: 3 }), 3);
  // 目前的歌被撤下了（沒有 central）：不扣
  assert.equal(brewsOf({ half: true, unpoured: true, centralAt: null, potStart: 2000, potCount: 1 }), 1);
});

test('上一壺的歌（再唱）不用蜜桃粉：只有最新的一泡才算新採的詞；歌紙加 .carry，CSS 也排除它', () => {
  assert.match(STAGE, /\.song:not\(\.carry\) \.aud\.fresh::before \{ background: var\(--peach\); \}/);
  assert.ok(!/\.aud:has\(\.aud-tag\)::before/.test(STAGE), '不再用「掛著來自觀眾的那個詞」決定粉紅');
  assert.match(fnBody('renderSong'), /if \(carry\) box\.classList\.add\('carry'\);/);
  assert.match(fnBody('renderSong'), /const fresh = latest \? freshWords\(c, knownSongs\(\), view\.words, FRESH_MAX, shownWords\) : \[\];/);
});

/* ---------- renderSong 拿出來跑（假的 DOM） ---------- */

class FakeEl {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.className = '';
    this.attrs = {};
    this._text = '';
    const props = {};
    this.style = {
      setProperty: (k, v) => { props[k] = v; },
      removeProperty: (k) => { delete props[k]; },
      getPropertyValue: (k) => props[k] || '',
    };
  }
  get classList() {
    const list = () => this.className.split(/\s+/).filter(Boolean);
    return {
      add: (...c) => { this.className = [...new Set([...list(), ...c])].join(' '); },
      remove: (...c) => { this.className = list().filter((x) => !c.includes(x)).join(' '); },
      toggle: (c, on) => { const has = list().includes(c); if (on === undefined ? !has : on) this.classList.add(c); else this.classList.remove(c); },
      contains: (c) => list().includes(c),
    };
  }
  get childNodes() { return this.children; }
  append(...nodes) { for (const n of nodes) this.children.push(typeof n === 'string' ? { textContent: n, children: [] } : n); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this._text = String(v); this.children = []; }
}
function find(root, cls) {
  const out = [];
  const walk = (n) => {
    if (n instanceof FakeEl && n.className.split(' ').includes(cls)) out.push(n);
    for (const c of n.children || []) walk(c);
  };
  walk(root);
  return out;
}

/** renderSong 和它用到的小函式；cardSongs、view 由測試給 */
function stageCard() {
  const nodes = { '#song': new FakeEl('div'), '#live': new FakeEl('p') };
  const calls = { pour: 0, halfPour: 0, brush: [] };
  const env = {
    card: { list: [], carry: false },
    view: { central: null, showIdx: 0, pending: [], generating: false, words: [] },
    shown: { songKey: null, newestKey: null },
    HALF: { on: false },
    start: 1000,
    known: [],   // knownSongs()：這台知道的歌
  };
  const src = ['el', 'syllablesOf', 'usedWords', 'freshWords', 'marksFor', 'fmtTime', 'brewsRow', 'renderSong'].map(fnBody).join('\n');
  const deps = {
    document: { createElement: (t) => new FakeEl(t), createTextNode: (t) => ({ textContent: t, children: [] }) },
    $: (s) => nodes[s],
    cycle: () => ({ now: Date.now(), start: env.start }),
    cardSongs: () => env.card,
    songKey: (c) => c.at + '|' + c.song.lines.map((l) => l.han).join('/'),
    reduced: () => false,
    pour: () => { calls.pour++; },
    halfPour: () => { calls.halfPour++; },
    halfHoldSong: () => false,
    brushCard: (k, l) => calls.brush.push([k, l]),
    fitSong: () => {},
    knownSongs: () => env.known.slice(),
    get view() { return env.view; },
    get shown() { return env.shown; },
    get HALF() { return env.HALF; },
  };
  const names = ['document', '$', 'cycle', 'cardSongs', 'songKey', 'reduced', 'pour', 'halfPour', 'halfHoldSong', 'brushCard', 'fitSong', 'knownSongs', 'view', 'shown', 'HALF'];
  const renderSong = new Function(...names, `'use strict';
    const START = 0.55, STEP = 0.12, LINE_PAUSE = 0.45, BREWS_MAX = 10, FRESH_MAX = 5;
    let shownAt = 0, pourHoldUntil = 0;
    ${src}
    return renderSong;`)(...names.map((k) => deps[k]));
  return { env, nodes, calls, renderSong };
}
const song = (at, first) => ({
  at, wordsUsed: [], reference: null,
  song: { title: '歌' + first, lines: [first + '一', first + '二', first + '三', first + '四'].map((han) => ({ han, tailo: '' })) },
});

test('renderSong：新的一壺還沒有歌 → 歌紙放上一壺最新的一首（印章「再唱」、「上一壺的第 n 泡」），左上的毛筆寫它、不倒茶', () => {
  const s = stageCard();
  const A = song(100, '甲'), B = song(200, '乙');
  s.env.card = { list: [A, B], carry: true };
  s.env.view.central = B;   // 伺服器目前的歌是上一壺的
  s.renderSong();
  const box = s.nodes['#song'];
  assert.equal(find(box, 'seal')[0].textContent, '再唱');
  assert.match(find(box, 'song-time')[0].textContent, /^上一壺的第 2 泡・/);
  assert.ok(!/剛泡好/.test(box.textContent), '上一壺的不是剛泡好的');
  const brews = find(box, 'brews')[0].children.map((li) => li.textContent);
  assert.deepEqual(brews, ['上一壺', '第 1 泡', '第 2 泡']);
  assert.ok(find(box, 'lines').length === 1 && box.textContent.includes('乙一'));
  assert.deepEqual(s.calls.brush.at(-1), [s.env.shown.songKey.split('#')[0], B.song.lines], '左上的毛筆寫歌紙上這一首');
  assert.equal(s.calls.pour, 0, '不倒茶');
  assert.match(s.nodes['#live'].textContent, /^上一壺的第 2 泡〈歌乙〉：/);
  assert.equal(s.env.shown.newestKey, '200|乙一/乙二/乙三/乙四', '伺服器目前的歌算看過了');
  // 輪到上一壺的前一泡
  s.env.view.showIdx = 1;
  s.renderSong();
  assert.match(find(box, 'song-time')[0].textContent, /^上一壺的第 1 泡・/);
  assert.equal(find(box, 'seal')[0].textContent, '再唱');
  assert.equal(s.calls.brush.at(-1)[0], '100|甲一/甲二/甲三/甲四');
});

test('renderSong：新的一壺第一泡來了 → 倒茶、換上去，是「這壺的第 1 泡・剛泡好」（開頁時就在放上一壺的也一樣）', () => {
  for (const half of [false, true]) {
    const s = stageCard();
    s.env.HALF.on = half;
    const B = song(200, '乙'), C = song(300, '丙');
    s.env.card = { list: [B], carry: true };
    s.env.view.central = B;
    s.renderSong();   // 開頁：歌紙放上一壺的
    assert.equal(s.calls.pour + s.calls.halfPour, 0);
    s.env.card = { list: [C], carry: false };
    s.env.view.central = C;
    s.env.view.showIdx = 0;
    s.renderSong();
    assert.equal(half ? s.calls.halfPour : s.calls.pour, 1, '倒茶（' + (half ? '右半邊' : '全螢幕') + '）');
    const box = s.nodes['#song'];
    assert.equal(find(box, 'seal')[0].textContent, '1泡');
    assert.match(find(box, 'song-time')[0].textContent, /^這壺的第 1 泡・剛泡好，/);
    assert.deepEqual(find(box, 'brews')[0].children.map((li) => li.textContent), ['第 1 泡']);
    assert.equal(s.calls.brush.at(-1)[0], '300|丙一/丙二/丙三/丙四');
  }
});

test('renderSong：換壺前寫好、換壺後才到的那首（歸上一壺）也倒茶，歌紙上是「再唱」「上一壺的第 n 泡」', () => {
  const s = stageCard();
  const A = song(100, '甲'), B = song(200, '乙');
  s.env.card = { list: [A], carry: true };
  s.env.view.central = A;
  s.renderSong();
  assert.equal(s.calls.pour, 0, '開頁的那首不倒');
  s.env.card = { list: [A, B], carry: true };
  s.env.view.central = B;
  s.env.view.showIdx = 0;
  s.renderSong();
  assert.equal(s.calls.pour, 1);
  const box = s.nodes['#song'];
  assert.equal(find(box, 'seal')[0].textContent, '再唱');
  assert.match(find(box, 'song-time')[0].textContent, /^上一壺的第 2 泡・/);
  // 同一首再畫一次不再倒
  s.env.shown.songKey = null;
  s.renderSong();
  assert.equal(s.calls.pour, 1);
});

test('renderSong：上一壺也沒有歌（一天的第一壺、新的機器）→ 照舊「新的一壺茶，剛開始泡」、左上不寫', () => {
  const s = stageCard();
  s.renderSong();
  const box = s.nodes['#song'];
  assert.match(box.textContent, /新的一壺茶，剛開始泡/);
  assert.deepEqual(s.calls.brush.at(-1), [null, null]);
  assert.equal(find(box, 'seal').length, 0);
});

test('renderSong：這一壺有歌時照舊（印章「n泡」、「這壺的第 n 泡」，前面沒有「上一壺」）', () => {
  const s = stageCard();
  const C = song(300, '丙'), D = song(400, '丁');
  s.env.card = { list: [C, D], carry: false };
  s.env.view.central = D;
  s.env.view.showIdx = 1;
  s.renderSong();
  const box = s.nodes['#song'];
  assert.equal(find(box, 'seal')[0].textContent, '1泡');
  assert.match(find(box, 'song-time')[0].textContent, /^這壺的第 1 泡・/);
  assert.deepEqual(find(box, 'brews')[0].children.map((li) => li.textContent), ['第 1 泡', '第 2 泡']);
});

test('renderSong：上一壺的歌紙加 .carry（這一壺的沒有）；換壺時自己把歌紙歸到最新的一泡（不等每秒的檢查）', () => {
  const s = stageCard();
  const A = song(100, '甲'), B = song(200, '乙');
  s.env.card = { list: [A, B], carry: false };
  s.env.view.central = B;
  s.env.view.showIdx = 1;
  s.renderSong();
  const box = s.nodes['#song'];
  assert.ok(!box.classList.contains('carry'));
  assert.match(find(box, 'song-time')[0].textContent, /^這壺的第 1 泡・/);
  // 換壺了：同樣兩首變成上一壺的，showIdx 還是 1 → renderSong 歸零，放上一壺最新的那首
  s.env.start = 2000;
  s.env.card = { list: [A, B], carry: true };
  s.renderSong();
  assert.equal(s.env.view.showIdx, 0);
  assert.ok(box.classList.contains('carry'));
  assert.match(find(box, 'song-time')[0].textContent, /^上一壺的第 2 泡・/);
  // 同一壺裡輪流不歸零
  s.env.view.showIdx = 1;
  s.renderSong();
  assert.equal(s.env.view.showIdx, 1);
  assert.match(find(box, 'song-time')[0].textContent, /^上一壺的第 1 泡・/);
});

/* ---------- 新採的詞（2026-12-04 使用者：「那個粉紅要特地標"新詞"或是其他更符合整體氣氛的字眼，讓觀眾知道最新的字詞上去了
   以及其他沒上去過的都要，挑最新的 3 - 5 個」；「確保來自觀眾的詞不要有顏色區分」——顏色只分新舊，不分阿哥阿妹） ---------- */

const poem = (at, lines, wordsUsed) => ({
  at, wordsUsed, reference: null,
  song: { title: '歌' + at, lines: lines.map((han) => ({ han, tailo: '' })) },
});
const C_LINES = ['透早上山去挽茶', '茶園霧水沃茶芽', '阿娘歌聲軟又細', '唱甲月娘落山下'];

test('renderSong：最新的一泡裡、更早的歌沒用過的詞是「新採的詞」（蜜桃粉、掛一個標籤、下面另外一行），其他的照樣綠色「來自觀眾」', () => {
  const s = stageCard();
  const B = poem(200, ['山頂雲霧白茫茫', '茶園月娘照茶欉', '阿哥阿妹相褒唱', '歌聲飛過溪仔岸'], ['茶園', '月娘']);
  const C = poem(300, C_LINES, ['透早', '挽茶', '茶園', '霧水', '月娘']);
  s.env.card = { list: [B, C], carry: false };
  s.env.view.central = C;
  s.env.known = [C, B];
  // 茶園在 B 之前送的（B 已經唱過）：不是新的
  s.env.view.words = [{ han: '霧水', at: 290 }, { han: '透早', at: 280 }, { han: '茶園', at: 150 }];
  s.renderSong();
  const box = s.nodes['#song'];
  const auds = find(box, 'aud');
  const word = (g) => g.children.filter((n) => n.classList && n.classList.contains('cell')).map((n) => n.children[0].textContent).join('');
  assert.deepEqual(auds.filter((g) => g.classList.contains('fresh')).map(word), ['透早', '挽茶', '霧水']);
  assert.deepEqual(auds.filter((g) => !g.classList.contains('fresh')).map(word), ['茶園', '月娘']);
  // 標籤：新採的詞掛在第一個新詞（照讀的順序），來自觀眾掛在第一個不是新詞的觀眾詞；各一個
  const tags = find(box, 'aud-tag');
  assert.deepEqual(tags.map((t) => t.textContent), ['新採的詞', '來自觀眾']);
  assert.ok(find(auds[0], 'fresh-tag').length === 1 && word(auds[0]) === '透早');
  assert.equal(find(auds.find((g) => word(g) === '茶園'), 'aud-tag')[0].textContent, '來自觀眾');
  // 下面：新採的詞（新到舊：霧水 290、透早 280、挽茶 不在最近的詞裡排最後）一行、其他的觀眾詞一行，不重複
  const used = find(box, 'used').map((u) => u.textContent);
  assert.deepEqual(used, ['新採的詞：霧水、透早、挽茶', '來自觀眾的詞：茶園、月娘']);
  assert.equal(find(box, 'swatch').filter((n) => n.classList.contains('fresh')).length, 1);
  assert.match(s.nodes['#live'].textContent, /新採的詞：霧水、透早、挽茶。$/);
  // 輪流到前一泡（不是最新的一泡）：全部綠色，只有「來自觀眾」
  s.env.view.showIdx = 1;
  s.renderSong();
  assert.equal(find(box, 'aud').filter((g) => g.classList.contains('fresh')).length, 0);
  assert.deepEqual(find(box, 'aud-tag').map((t) => t.textContent), ['來自觀眾']);
  assert.deepEqual(find(box, 'used').map((u) => u.textContent), ['來自觀眾的詞：茶園、月娘']);
  assert.ok(!/新採的詞/.test(s.nodes['#live'].textContent));
});

test('renderSong：上一壺的歌（再唱）沒有新採的詞；沒有新詞的最新一泡也全部綠色、只有「來自觀眾」', () => {
  const s = stageCard();
  const C = poem(300, C_LINES, ['透早', '挽茶', '茶園']);
  s.env.card = { list: [C], carry: true };
  s.env.view.central = C;
  s.env.known = [C];
  s.renderSong();
  const box = s.nodes['#song'];
  assert.equal(find(box, 'aud').filter((g) => g.classList.contains('fresh')).length, 0, '再唱：不是最新的一泡');
  assert.deepEqual(find(box, 'aud-tag').map((t) => t.textContent), ['來自觀眾']);
  // 這一壺的最新一泡，但每個詞以前都唱過
  const s2 = stageCard();
  const A = poem(100, ['透早挽茶', '茶園'], ['透早', '挽茶', '茶園']);
  s2.env.card = { list: [C], carry: false };
  s2.env.view.central = C;
  s2.env.known = [A, C];
  s2.renderSong();
  const box2 = s2.nodes['#song'];
  assert.equal(find(box2, 'aud').filter((g) => g.classList.contains('fresh')).length, 0);
  assert.deepEqual(find(box2, 'aud-tag').map((t) => t.textContent), ['來自觀眾']);
  assert.deepEqual(find(box2, 'used').map((u) => u.textContent), ['來自觀眾的詞：透早、挽茶、茶園']);
});

test('renderSong：以前唱過、上一首之後又有人送的詞也是「新採的詞」（剛上去的）；精靈列了、歌詞裡卻沒有的詞不佔名額', () => {
  const s = stageCard();
  const B = poem(200, ['山頂雲霧白茫茫', '茶園月娘照茶欉', '阿哥阿妹相褒唱', '歌聲飛過溪仔岸'], ['茶園', '月娘']);
  // 星星、海湧、彩虹：精靈列在 wordsUsed，歌詞裡沒有（時間還是最新的）
  const C = poem(300, C_LINES, ['星星', '海湧', '彩虹', '透早', '茶園', '月娘', '霧水']);
  s.env.card = { list: [B, C], carry: false };
  s.env.view.central = C;
  s.env.known = [C, B];
  s.env.view.words = [
    { han: '星星', at: 299 }, { han: '海湧', at: 298 }, { han: '彩虹', at: 297 },
    { han: '月娘', at: 260 },   // B 唱過，B 之後又有人送：剛上去的
    { han: '茶園', at: 150 },   // B 之前送的、B 唱過：不是新的
    { han: '透早', at: 250 },
  ];
  s.renderSong();
  const box = s.nodes['#song'];
  const word = (g) => g.children.filter((n) => n.classList && n.classList.contains('cell')).map((n) => n.children[0].textContent).join('');
  assert.deepEqual(find(box, 'aud').filter((g) => g.classList.contains('fresh')).map(word), ['透早', '霧水', '月娘']);
  assert.deepEqual(find(box, 'used').map((u) => u.textContent), ['新採的詞：月娘、透早、霧水', '來自觀眾的詞：星星、海湧、彩虹、茶園']);
});
