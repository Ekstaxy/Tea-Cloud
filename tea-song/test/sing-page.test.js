/*
 * 演唱者字卡（/sing：sing.html ＋ js/sing-card.js，XB.singCard）的測試（node:test）
 * 執行：node --test test/sing-page.test.js
 *
 *   純函式：一句歌詞切成格子（襯字、合音、對不上的那一句）、歌單（GET /api/sing 的格式、壞掉的略過、換了歌單停在哪一首）、
 *   鍵盤與換歌、台羅的字級與排法、整個螢幕的尺寸（1920×1080、1366×768、1280×800、直的 768×1024 都不捲動）、
 *   存成圖的排版（台羅在自己那個字的正下面、有歌名、譯文、注釋、頁尾）、檔名、分享或下載（navigator、document 都用假的）。
 *   頁面：載入的 js 與順序、只打 GET /api/sing、輪詢與 BroadcastChannel、localStorage、報讀、lang、沒有「AI」。
 * 真的畫出來的樣子要用瀏覽器看（http://localhost:5181/dev-sing.html?demo）。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const card = require(path.join(ROOT, 'js', 'sing-card.js'));
const meetCard = require(path.join(ROOT, 'js', 'meet-card.js'));
const songs = require(path.join(ROOT, 'js', 'sing-songs.js'));
const SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'sing-card.js'), 'utf8');
const PAGE = fs.readFileSync(path.join(ROOT, 'sing.html'), 'utf8');
const PAGE_SCRIPT = PAGE.slice(PAGE.lastIndexOf('<script>') + '<script>'.length, PAGE.lastIndexOf('</script>'));

const VIEWPORTS = [[1920, 1080], [1366, 768], [1280, 800], [768, 1024]];
const B = (id) => songs.byId(id);
const item = (id) => ({ key: id, kind: 'book', song: B(id) });

/* ---------- 模組 ---------- */

test('模組：Node 載得進來，掛在 XB.singCard；不用函式庫、沒有網址、沒有「AI」', () => {
  assert.equal(globalThis.XB.singCard, card);
  for (const f of ['parseLine', 'parseSong', 'normaliseList', 'keyAction', 'step', 'mergeIndex', 'fitScreen', 'layout', 'render', 'picture', 'filename', 'deliver']) {
    assert.equal(typeof card[f], 'function', f);
  }
  assert.doesNotMatch(SOURCE, /\bAI\b|人工智慧|生成式/);
  assert.doesNotMatch(SOURCE, /html2canvas|foreignObject|drawImage|new Image|https?:\/\//);
  assert.doesNotMatch(SOURCE, /\(\?<[=!]/, '不用舊 Safari 不認得的 lookbehind');
  assert.ok(!SOURCE.includes('阿山'));
  // 畫法借 meetCard：parts 是另外開的出口，手機字卡原本的出口都還在
  for (const f of ['cutPoly', 'fontNeeds', 'loadFonts', 'thicken', 'paint']) assert.equal(typeof meetCard.parts[f], 'function', f);
  assert.equal(meetCard.parts.W, 1080);
  assert.equal(card.NAME.哥, '採茶阿兄');
  assert.equal(card.NAME.妹, '採茶姑娘');
});

/* ---------- 一句歌詞 → 格子 ---------- */

test('parseLine：一個音節一格；襯字（全形括號）是 pad，它的音節（半形括號）是 sylPad', () => {
  const l = card.parseLine(B('book:B01').lines[1]);   // 挽甲一籗（是）錐錐錐
  assert.equal(l.aligned, true);
  assert.equal(l.tokens, 8);
  assert.deepEqual(l.cells.map((c) => c.chars.join('')), ['挽', '甲', '一', '籗', '是', '錐', '錐', '錐']);
  assert.deepEqual(l.cells.map((c) => c.syl), ['Bán', 'kah', 'tsi̍t', 'khah', 'sī', 'tsui', 'tsui', 'tsui']);
  assert.deepEqual(l.cells.map((c) => c.pad), [false, false, false, false, true, false, false, false]);
  assert.deepEqual(l.cells.map((c) => c.sylPad), [false, false, false, false, true, false, false, false]);
  assert.deepEqual(l.cells.map((c) => c.col), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(l.text, '挽甲一籗是錐錐錐', '報讀的字不念括號');
});

test('parseLine：合音（join）一格跨兩欄，兩個字共用一個音節；欄位照字數算（含襯字）', () => {
  const l = card.parseLine(B('book:B06').lines[0]);   // （講）今仔日（講）歇睏穡無做，join [1]
  assert.equal(l.aligned, true);
  assert.equal(l.tokens, 10);
  assert.equal(l.cells.length, 9);
  assert.deepEqual(l.cells[1], { col: 1, span: 2, chars: ['今', '仔'], pad: false, syl: 'Kiann', sylPad: false });
  assert.deepEqual(l.cells.map((c) => c.col), [0, 1, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(l.cells.filter((c) => c.pad).map((c) => c.chars[0] + c.syl), ['講kóng', '講kóng']);
  // 每一首、每一句都對得上（內建的六首）
  for (const s of songs.SONGS) for (const line of s.lines) assert.ok(card.parseLine(line).aligned, s.id + line.han);
});

test('parseLine：標點不算字；台羅的全形括號也認得；音節數對不上就 aligned false（整句台羅），合音對不上照一個字一格', () => {
  const p = card.parseLine({ han: '透早，挽茶！', tailo: 'thàu-tsá （sī） bán tê' });
  assert.equal(p.tokens, 4);
  assert.equal(p.aligned, false, '四個字、五個音節');
  assert.ok(p.cells.every((c) => c.syl === '' && c.span === 1));
  const q = card.parseLine({ han: '（啊）透早', tailo: '（ah） thàu-tsá' });
  assert.equal(q.aligned, true);
  assert.equal(q.cells[0].sylPad, true);
  // join 寫了但音節數是一個字一個：照一個字一格
  const r = card.parseLine({ han: '今仔日', tailo: 'kin-á-ji̍t', join: [0] });
  assert.equal(r.aligned, true);
  assert.equal(r.cells.length, 3);
  // 壞的 join 不理
  assert.equal(card.parseLine({ han: '今仔日', tailo: 'a b c', join: [5, -1, 'x'] }).cells.length, 3);
  assert.equal(card.parseLine(null).tokens, 0);
});

test('parseLine：台羅頭尾的標點不算音節（和伺服器 syllablesOf 同一條規則）——後台收下的歌在這裡也一格一音', () => {
  const server = require(path.join(ROOT, 'lib', 'spirit', 'sing.js'));
  const SRC_SERVER = fs.readFileSync(path.join(ROOT, 'lib', 'spirit', 'sing.js'), 'utf8');
  const edge = (src) => (src.match(/const TAILO_EDGE_RE = (\/.+\/[a-z]*);/) || [])[1];
  assert.ok(edge(SOURCE), 'sing-card.js 有 TAILO_EDGE_RE');
  assert.equal(edge(SOURCE), edge(SRC_SERVER), '頁面照抄伺服器的 TAILO_EDGE_RE');
  const cases = [
    { han: '透早挽茶，澹露水', tailo: 'Thàu-tsá bán tê , tâm lōo-tsuí' },
    { han: '透早挽茶，澹露水', tailo: 'Thàu-tsá bán tê, tâm lōo-tsuí.' },
    { han: '透早挽茶澹露水。', tailo: 'Thàu-tsá bán tê tâm lōo-tsuí 。' },
    { han: '透早挽茶（是），澹露水', tailo: 'Thàu-tsá bán tê (sī), tâm lōo-tsuí' },
    { han: '透早挽茶（是）澹露水', tailo: 'Thàu-tsá bán tê (sī,) tâm lōo-tsuí' },
    { han: '「透早」挽茶', tailo: '"Thàu-tsá" bán tê!' },
  ];
  for (const line of cases) {
    const v = server.validateSong({ title: '透早', role: '妹', lines: [line], translation: '', notes: [] });
    assert.deepEqual(v.problems, [], '伺服器收：' + line.tailo);
    const stored = v.song.lines[0];
    const p = card.parseLine(stored);
    assert.equal(p.aligned, true, '頁面也對得上：' + line.tailo);
    const want = server.syllablesOf(stored.tailo).syllables;
    assert.deepEqual(p.cells.map((c) => c.syl), want.map((s) => s.text), line.tailo);
    assert.deepEqual(p.cells.map((c) => c.sylPad), want.map((s) => s.pad), line.tailo);
    assert.ok(p.cells.every((c) => !/[,.!?;:，。！？；：、「」"']/.test(c.syl)), '音節不帶標點');
  }
});

test('parseSong：最長一句幾欄（至少 7）、角色只認哥／妹、注釋去掉空的、最多 8 句', () => {
  const s = card.parseSong(B('book:B06'));
  assert.equal(s.cols, 10);
  assert.equal(s.role, '哥');
  assert.equal(s.notes.length, 7);
  const odd = card.parseSong({ title: '  ', role: 'x', lines: Array.from({ length: 10 }, () => ({ han: '一二三', tailo: 'it jī sann' })), notes: ['', ' a '], translation: null });
  assert.equal(odd.title, '一二三', '沒有歌名：用第一句');
  assert.equal(card.parseSong({ title: '', lines: [{ han: '（啊）透早挽茶', tailo: '(ah) thàu tsá bán tê' }] }).title, '透早挽茶', '不算襯字');
  assert.equal(card.parseSong({ title: '', lines: [] }).title, '（沒有歌名）');
  assert.equal(odd.role, null);
  assert.equal(odd.lines.length, 8);
  assert.equal(odd.cols, 7);
  assert.deepEqual(odd.notes, ['a']);
  assert.equal(odd.translation, '');
});

/* ---------- 歌單 ---------- */

test('歌單：內建六首；標頭的小標；GET /api/sing 的回應整理過（壞的略過、同一個 key 只留一個、book 的歌缺了用內建的）', () => {
  const book = card.bookItems();
  assert.deepEqual(book.map((x) => x.key), songs.SONGS.map((s) => s.id));
  assert.equal(card.kindLabel(book[0]), 'B01');
  assert.equal(card.kindLabel({ key: 'custom:ab12', kind: 'custom', song: {} }), '自己的歌');
  assert.equal(card.kindLabel({ key: 'stage:1733450000000', song: {} }), '舞台生成');
  const custom = { title: '茶山的歌', role: '妹', lines: [{ han: '茶山頂懸霧茫茫', tailo: 'tê suann tíng kuân bū bông bông' }], translation: '', notes: [] };
  const got = card.normaliseList({
    rev: 3, updatedAt: 1765000000000,
    items: [
      { key: 'book:B02', kind: 'book' },                          // 伺服器沒帶歌：用內建的
      { key: 'custom:ab12', kind: 'custom', song: custom },
      { key: 'custom:ab12', kind: 'custom', song: custom },        // 重複
      { key: 'stage:1', kind: 'stage', song: { title: 'x', lines: [] } },   // 沒有歌詞
      { key: 'weird:1', song: custom },                           // 不認得的種類
      null,
      { key: 'stage:1765000000000', song: custom },               // 沒寫 kind：從 key 看
      { key: 'book:B01', kind: 'book', song: Object.assign({}, B('book:B01'), { no: undefined }) },
    ],
  });
  assert.equal(got.rev, 3);
  assert.equal(got.updatedAt, 1765000000000);
  assert.deepEqual(got.items.map((x) => x.key + '|' + x.kind), ['book:B02|book', 'custom:ab12|custom', 'stage:1765000000000|stage', 'book:B01|book']);
  assert.equal(got.items[0].song, B('book:B02'));
  assert.equal(got.items[1].song, custom);
  assert.equal(card.normaliseList({ items: 'x' }), null);
  assert.equal(card.normaliseList(null), null);
  assert.deepEqual(card.normaliseList({ rev: 0, items: [] }).items, []);
});

test('鍵盤：← → PageUp PageDown Home End 換歌，F 全螢幕、S 存圖、A 全部存；按著 Ctrl／⌘／Alt 不算', () => {
  const k = (key, o) => card.keyAction(Object.assign({ key }, o));
  assert.equal(k('ArrowLeft'), 'prev');
  assert.equal(k('PageUp'), 'prev');
  assert.equal(k('ArrowRight'), 'next');
  assert.equal(k('PageDown'), 'next');
  assert.equal(k('Home'), 'first');
  assert.equal(k('End'), 'last');
  assert.equal(k('f'), 'fullscreen');
  assert.equal(k('F'), 'fullscreen');
  assert.equal(k('s'), 'save');
  assert.equal(k('A'), 'saveAll');
  assert.equal(k('s', { ctrlKey: true }), null, 'Ctrl+S 是瀏覽器的存檔');
  assert.equal(k('a', { metaKey: true }), null);
  assert.equal(k('ArrowRight', { altKey: true }), null, 'Alt+→ 是瀏覽器的下一頁');
  assert.equal(k('x'), null);
  assert.equal(k('Enter'), null);
  assert.equal(card.keyAction(null), null);
});

test('換歌：頭尾不繞回去；空的歌單停在 0', () => {
  assert.equal(card.step(0, 8, 'prev'), 0);
  assert.equal(card.step(0, 8, 'next'), 1);
  assert.equal(card.step(7, 8, 'next'), 7);
  assert.equal(card.step(3, 8, 'first'), 0);
  assert.equal(card.step(3, 8, 'last'), 7);
  assert.equal(card.step(12, 8, 'prev'), 6, '超過的先夾回最後一首');
  assert.equal(card.step(2, 0, 'next'), 0);
});

test('歌單換了：還停在同一首（key）；那一首被拿掉就停在同一個位置（超過就是最後一首）；打開頁面回到上次那一首', () => {
  const list = (...keys) => keys.map((key) => ({ key }));
  assert.equal(card.mergeIndex(list('a', 'b', 'c', 'd'), 'c', 2), 2);
  assert.equal(card.mergeIndex(list('x', 'a', 'b', 'c'), 'c', 2), 3, '前面多一首：跟著同一首走');
  assert.equal(card.mergeIndex(list('c', 'a'), 'c', 2), 0, '排到前面去了');
  assert.equal(card.mergeIndex(list('a', 'b', 'd', 'e'), 'c', 2), 2, '被拿掉：同一個位置');
  assert.equal(card.mergeIndex(list('a', 'b'), 'c', 2), 1, '被拿掉又在最後：最後一首');
  assert.equal(card.mergeIndex([], 'c', 2), 0);
  assert.equal(card.startIndex(list('a', 'b', 'c'), 'b'), 1);
  assert.equal(card.startIndex(list('a', 'b', 'c'), 'zz'), 0);
  assert.equal(card.startIndex(list('a'), ''), 0);
});

/* ---------- 字級 ---------- */

/** 一句的台羅（照 fitScreen 的字級）有沒有碰在一起：同一排相鄰的兩個音節中間要留空 */
function crowded(line, lyr) {
  const em = card.emOf();
  const step = lyr.mode === 'stagger' ? 2 : 1;
  const pitch = lyr.cw + lyr.gap;
  const mid = (c) => c.col * pitch + (c.span * pitch - lyr.gap) / 2;
  const w = (c) => (c.sylPad ? em('(' + c.syl + ')') * lyr.padTl : em(c.syl) * lyr.tl);
  for (let k = step; k < line.cells.length; k++) {
    const a = line.cells[k - step];
    const b = line.cells[k];
    if (mid(b) - mid(a) < (w(a) + w(b)) / 2 + 0.25 * lyr.tl) return true;
  }
  return false;
}

test('fitScreen：四種畫面、六首都放得下（不捲動），歌詞夠大，台羅不會碰在一起', () => {
  for (const [w, h] of VIEWPORTS) {
    const arranges = new Set();
    for (const s of songs.SONGS) {
      const song = card.parseSong(s);
      const f = card.fitScreen({ w, h, song });
      const at = `${s.id} @ ${w}×${h}`;
      arranges.add(f.arrange);
      assert.ok(f.total <= h, `${at}：總高 ${f.total}`);
      assert.ok(f.lyr.width <= f.availW, `${at}：歌詞寬 ${f.lyr.width} > ${f.availW}`);
      assert.ok(f.lyr.han >= 50, `${at}：漢字 ${f.lyr.han}px 太小`);
      assert.ok(f.lyr.tl >= 18, `${at}：台羅 ${f.lyr.tl}px 太小`);
      assert.ok(f.lyr.tl < f.lyr.han, `${at}：台羅比漢字小`);
      assert.ok(f.body >= 15, `${at}：譯文 ${f.body}px`);
      assert.equal(f.lyr.mode, 'cells', `${at}：內建的歌一排就放得下`);
      for (const l of song.lines) assert.ok(!crowded(l, f.lyr), `${at}「${l.han}」的台羅碰在一起`);
      if (f.arrange === 'side') assert.ok(f.foot.height <= h - 2 * f.side - f.headH - f.gapY, `${at}：右邊那一欄放得下`);
    }
    assert.equal(arranges.size, 1, `${w}×${h}：每一首都用同一種排法（換歌時版面不跳）`);
    assert.equal([...arranges][0], w >= h * 1.5 ? 'side' : 'below');
  }
  // 1920×1080 上歌詞很大（從幾公尺外看得到）
  const big = card.fitScreen({ w: 1920, h: 1080, song: card.parseSong(B('book:B01')) });
  assert.ok(big.lyr.han >= 100, `1920×1080 的漢字 ${big.lyr.han}px`);
  assert.ok(big.lyr.tl >= 36, `1920×1080 的台羅 ${big.lyr.tl}px`);
});

test('fitScreen：scale 小於 1 整體縮小（譯文最多縮到 0.72 倍），大於 1 只放大歌詞、不超過寬度', () => {
  const song = card.parseSong(B('book:B03'));
  const one = card.fitScreen({ w: 1366, h: 768, song });
  const small = card.fitScreen({ w: 1366, h: 768, song, scale: 0.8 });
  const tiny = card.fitScreen({ w: 1366, h: 768, song, scale: 0.3 });
  const huge = card.fitScreen({ w: 1366, h: 768, song, scale: 3 });
  assert.ok(small.lyr.cw < one.lyr.cw && small.body < one.body);
  const base = card.fitScreen({ w: 1366, h: 768, song, scale: 0.999 }).body;
  assert.ok(tiny.body >= Math.floor(base * 0.72) - 1 && tiny.body < base, '譯文最多縮到 0.72 倍');
  assert.equal(tiny.body, card.fitScreen({ w: 1366, h: 768, song, scale: 0.5 }).body);
  assert.ok(huge.lyr.cw >= one.lyr.cw && huge.lyr.width <= huge.availW);
  // 直的畫面上歌詞被寬度卡住：下面還有空，譯文與注釋放大一點（歌詞不變小）
  const port = card.fitScreen({ w: 768, h: 1024, song });
  const plain = card.fitScreen({ w: 768, h: 1024, song, scale: 0.999 });
  assert.ok(port.body > 15 && port.body <= Math.round(15 * 1.35), `直的畫面譯文 ${port.body}px`);
  assert.ok(port.lyr.cw >= plain.lyr.cw && port.total <= 1024);
  // 直的畫面一定放下面；可以指定
  assert.equal(card.fitScreen({ w: 768, h: 1024, song }).arrange, 'below');
  assert.equal(card.fitScreen({ w: 1920, h: 1080, song, arrange: 'below' }).arrange, 'below');
  // 沒有譯文、注釋：放下面（其實就是沒有），歌詞拿到全部的高
  const bare = card.parseSong(Object.assign({}, B('book:B03'), { translation: '', notes: [] }));
  const f = card.fitScreen({ w: 1920, h: 1080, song: bare });
  assert.equal(f.arrange, 'below');
  assert.equal(f.foot.height, 0);
});

test('fitScreen：注釋、譯文很長（後台上限內）先縮它們的字，歌詞不被擠小；寬螢幕還是放右邊（版面不跳）', () => {
  const mk = (nl, cells, tr, nn, nc) => card.parseSong({
    title: '測試', role: '妹',
    lines: Array.from({ length: nl }, () => ({ han: '茶'.repeat(cells), tailo: Array(cells).fill('tê').join(' ') })),
    translation: '譯'.repeat(tr), notes: Array.from({ length: nn }, () => '注'.repeat(nc)),
  });
  const plain = mk(4, 7, 40, 2, 15);
  const cases = [mk(4, 7, 120, 6, 23), mk(4, 7, 150, 8, 37), mk(8, 12, 200, 12, 25)];
  for (const [w, h] of VIEWPORTS) {
    const ref = card.fitScreen({ w, h, song: plain });
    for (const [i, song] of cases.entries()) {
      const f = card.fitScreen({ w, h, song });
      const at = `第 ${i + 1} 首 @ ${w}×${h}`;
      assert.equal(f.arrange, ref.arrange, `${at}：和一般的歌同一種排法`);
      assert.ok(f.total <= h + 2, `${at}：總高 ${f.total}`);
      assert.ok(f.body >= 13, `${at}：譯文 ${f.body}px 不小於 13`);
      if (f.arrange === 'side') assert.ok(f.foot.height <= h - 2 * f.side - f.headH - f.gapY, `${at}：右欄放得下`);
      else assert.ok(f.foot.height <= (h - 2 * f.side - f.headH - f.gapY) * 0.4 || f.body === 13, `${at}：下面最多佔四成`);
      if (i < 2) assert.ok(f.lyr.han >= Math.min(60, ref.lyr.han * 0.8), `${at}：漢字 ${f.lyr.han}px（一般的歌 ${ref.lyr.han}px）`);
      else assert.ok(f.lyr.han >= 30, `${at}：上限的歌漢字 ${f.lyr.han}px 也看得到`);
    }
  }
  // 1920×1080：四句七字、注釋 6 條，歌詞和一般的歌一樣大
  const f = card.fitScreen({ w: 1920, h: 1080, song: cases[0] });
  assert.equal(f.lyr.han, card.fitScreen({ w: 1920, h: 1080, song: plain }).lyr.han);
});

test('tailoFit：一排放不下改上下兩排交錯，兩排也太擠才整行；對不上的句子不算', () => {
  const em = card.emOf();
  const long = card.parseSong({ lines: [{ han: '親像親像看著唱歌親像', tailo: 'tshin tshiūnn tshin tshiūnn khuànn tio̍h tshiùnn kua tshin tshiūnn' }] }).lines;
  const roomy = card.tailoFit({ lines: long, cw: 200, gap: 8, em, cap: 40, min: 20, over: 20 });
  assert.equal(roomy.mode, 'cells');
  const tight = card.tailoFit({ lines: long, cw: 60, gap: 3, em, cap: 30, min: 12, over: 10 });
  assert.equal(tight.mode, 'stagger');
  assert.ok(tight.size > tight.s1);
  const none = card.tailoFit({ lines: long, cw: 20, gap: 1, em, cap: 8, min: 7, over: 2 });
  assert.equal(none.mode, 'whole');
  const off = card.parseSong({ lines: [{ han: '一二三', tailo: 'a b c d e f' }] }).lines;
  assert.deepEqual(card.tailoFit({ lines: off, cw: 50, gap: 2, em, cap: 18, min: 11, over: 10 }).mode, 'cells');
});

/* ---------- 存成圖 ---------- */

const ENTRY = (id, pos, total) => Object.assign(item(id), { pos, total });

test('layout：1080 寬、最矮 4:5；有歌名、第幾首、角色、小標、四句、譯文、注釋、頁尾', () => {
  for (const s of songs.SONGS) {
    const L = card.layout(ENTRY(s.id, 3, 8));
    assert.equal(L.width, 1080);
    assert.ok(L.height >= 1350, s.id);
    assert.ok(L.height <= 2400, `${s.id} 高 ${L.height}：手機上滿版還看得完`);
    const texts = (kind) => L.items.filter((it) => it.kind === kind).map((it) => it.text);
    assert.deepEqual(texts('title'), [s.title]);
    assert.deepEqual(texts('pin-n'), ['3']);
    assert.deepEqual(texts('name'), [card.NAME[s.role]]);
    assert.deepEqual(texts('label'), [s.no]);
    assert.deepEqual(texts('heading'), ['華語譯文', '注釋']);
    assert.equal(texts('translation').join(''), s.translation.replace(/\s+/g, ''));
    assert.deepEqual(texts('note-n'), s.notes.map((_, k) => (k + 1) + '.'));
    assert.equal(texts('note').join(''), s.notes.join('').replace(/\s+/g, ''));
    assert.deepEqual(texts('footer'), [meetCard.FOOTER]);
    assert.equal(L.items.filter((it) => it.kind === 'card').length, 1);
    assert.equal(L.items.find((it) => it.kind === 'card').fill, s.role === '妹' ? meetCard.COLORS.peach : meetCard.COLORS.green);
    // 字都在紙上（台羅最多超出內距一點點，不出紙）
    for (const it of L.items.filter((x) => x.zone === 'card')) {
      assert.ok(it.x >= L.card.x + 20 && it.x + it.w <= L.card.x + L.card.w - 20, `${s.id}「${it.text}」超出字卡`);
    }
    // 順序：歌詞 → 譯文 → 注釋 → 頁尾
    const y = (kind) => L.items.find((it) => it.kind === kind).y;
    assert.ok(y('han') < y('translation') && y('translation') < y('note') && y('note') < y('footer'));
  }
});

test('layout：台羅在自己那個字的正下面（合音在兩個字中間），襯字小一號、台羅加括號；每一句的格子上下對齊', () => {
  for (const s of songs.SONGS) {
    const L = card.layout(ENTRY(s.id, 1, 6));
    // 估算的字寬（Node）：B04 的「(kóng) Khuànn」一排擠，改上下兩排交錯；瀏覽器裡量到的字比較窄，通常一排就放得下
    assert.notEqual(L.mode, 'whole', s.id);
    const song = card.parseSong(s);
    song.lines.forEach((l, li) => {
      const chars = L.items.filter((it) => (it.kind === 'han' || it.kind === 'pad') && it.line === li + 1);
      const tls = L.items.filter((it) => (it.kind === 'tailo' || it.kind === 'tailo-pad') && it.line === li + 1);
      assert.equal(chars.length, l.tokens, `${s.id} 第 ${li + 1} 句的字`);
      assert.equal(tls.length, l.cells.length, `${s.id} 第 ${li + 1} 句的音節`);
      l.cells.forEach((c, k) => {
        const own = chars.filter((it) => it.cell === k);
        const mid = own.reduce((a, it) => a + it.x + it.w / 2, 0) / own.length;
        const t = tls[k];
        assert.ok(Math.abs(t.x + t.w / 2 - mid) < 0.01, `${s.id}「${c.chars.join('')}」的台羅 ${t.text} 沒有在字的正下面`);
        assert.equal(t.text, c.sylPad ? `(${c.syl})` : c.syl);
        assert.equal(t.kind, c.sylPad ? 'tailo-pad' : 'tailo');
        for (const it of own) assert.equal(it.kind, c.pad ? 'pad' : 'han');
        if (c.pad) assert.ok(own[0].font.size < L.sizes.han && own[0].fill === meetCard.COLORS.ink2);
        if (c.sylPad) assert.ok(t.font.size < L.sizes.tailo);
        assert.ok(t.y > own[0].y, '台羅在字的下面');
      });
      // 第 k 欄的字（不論哪一句）都在同一個 x
      for (const it of chars) {
        const col = l.cells[it.cell].col + l.cells[it.cell].chars.indexOf(it.text);
        assert.ok(Math.abs(it.x + it.w / 2 - (L.inner.x + col * L.cell.pitch + L.cell.w / 2)) < 0.01);
      }
    });
    // 同一排的台羅不碰在一起（兩排交錯時各排各比）
    for (let li = 1; li <= song.lines.length; li++) {
      for (const tier of [0, 1]) {
        const tls = L.items.filter((it) => (it.kind === 'tailo' || it.kind === 'tailo-pad') && it.line === li && (it.tier || 0) === tier);
        for (let k = 1; k < tls.length; k++) assert.ok(tls[k].x >= tls[k - 1].x + tls[k - 1].w + 0.2 * L.sizes.tailo, `${s.id} 第 ${li} 句：${tls[k - 1].text} ${tls[k].text}`);
        if (L.mode === 'stagger' && tier === 1) assert.ok(tls.every((it) => it.y > L.items.find((x) => x.line === li && x.tier === 0).y), '下排在上排的下面');
      }
    }
  }
  // B06 的「今仔」：兩個字、一個音節 Kiann，在兩個字的中間
  const L6 = card.layout(ENTRY('book:B06', 6, 6));
  const kiann = L6.items.find((it) => it.kind === 'tailo' && it.text === 'Kiann');
  const two = L6.items.filter((it) => it.line === 1 && (it.text === '今' || it.text === '仔'));
  assert.equal(two.length, 2);
  assert.ok(Math.abs(kiann.x + kiann.w / 2 - (two[0].x + two[0].w / 2 + two[1].x + two[1].w / 2) / 2) < 0.01);
});

test('layout：純函式；沒有角色是米白的紙（藥丸反過來）；台羅對不上的句子整行寫；歌名太長縮小或剪掉', () => {
  const e = ENTRY('book:B04', 2, 8);
  const frozen = JSON.stringify(e);
  assert.deepEqual(card.layout(e), card.layout(e));
  assert.equal(JSON.stringify(e), frozen);
  const custom = {
    key: 'custom:ab12', kind: 'custom', pos: 7, total: 8,
    song: { title: '一首歌名非常非常非常非常非常非常非常長的自己的歌', role: null, lines: [{ han: '茶山頂懸霧茫茫', tailo: 'tê suann tíng kuân bū bông' }, { han: '阿妹挽茶歌聲揚', tailo: 'a muē bán tê kua siann iông' }], translation: '', notes: [] },
  };
  const L = card.layout(custom);
  assert.equal(L.items.find((it) => it.kind === 'card').fill, meetCard.COLORS.paper);
  assert.equal(L.items.find((it) => it.kind === 'pill').fill, meetCard.COLORS.ink2);
  assert.deepEqual(L.items.filter((it) => it.kind === 'label').map((it) => it.text), ['自己的歌']);
  assert.deepEqual(L.items.filter((it) => it.kind === 'name').map((it) => it.text), ['相褒歌']);
  assert.ok(L.items.some((it) => it.kind === 'tailo-line' && it.line === 1), '第一句六個音節、七個字：整行');
  assert.ok(L.items.some((it) => it.kind === 'tailo' && it.line === 2));
  assert.ok(!L.items.some((it) => it.kind === 'heading' || it.kind === 'rule'), '沒有譯文、注釋就不畫');
  const title = L.items.find((it) => it.kind === 'title');
  assert.ok(title.font.size <= 58 && title.x + title.w <= 1080 - 54 - 150);
  assert.equal(L.height, 1350);
  assert.throws(() => card.layout({ song: { title: 'x', lines: [] } }), /沒有歌詞/);
});

test('filename：相褒歌字卡-兩位數的第幾首-歌名.png；檔名不能用的字拿掉', () => {
  assert.equal(card.filename(ENTRY('book:B01', 1, 6)), '相褒歌字卡-01-透早挽茶澹露水.png');
  assert.equal(card.filename(ENTRY('book:B06', 12, 12)), '相褒歌字卡-12-今仔日歇睏穡無做.png');
  assert.equal(card.filename({ song: { title: 'a/b:c?（d）', lines: [] } }), '相褒歌字卡-abcd.png');
  assert.equal(card.filename({ song: { title: '', lines: [] } }), '相褒歌字卡-沒有歌名.png');
});

/* ---------- 分享或下載 ---------- */

class FakeFile {
  constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts && opts.type; }
}
function fakeEnv(o) {
  const log = { clicked: [], share: [] };
  const env = {
    gapMs: 0,
    File: FakeFile,
    URL: { createObjectURL() { return 'blob:fake'; }, revokeObjectURL() {} },
    document: {
      body: { appendChild() {} },
      createElement() { const a = { style: {}, download: '', click() { log.clicked.push(a.download); }, remove() {} }; return a; },
    },
    matchMedia: () => ({ matches: !!o.touch }),
    navigator: o.share === false ? {} : {
      canShare: () => o.canShare !== false,
      share(d) { log.share.push(d.files.map((f) => f.name)); return o.reject ? Promise.reject(Object.assign(new Error('x'), { name: o.reject })) : Promise.resolve(); },
    },
  };
  return { env, log };
}
const FILES = [{ blob: { type: 'image/png' }, name: '相褒歌字卡-01-a.png' }, { blob: { type: 'image/png' }, name: '相褒歌字卡-02-b.png' }];

test('deliver：電腦（滑鼠）一張一張下載；手機、平板一次分享全部；自己關掉分享是 cancelled；分享失敗改下載', async () => {
  let f = fakeEnv({ touch: false });
  assert.equal(card.preferShare(f.env), false);
  assert.equal(await card.deliver(FILES, f.env), 'downloaded');
  assert.deepEqual(f.log.clicked, ['相褒歌字卡-01-a.png', '相褒歌字卡-02-b.png']);
  assert.deepEqual(f.log.share, []);

  f = fakeEnv({ touch: true });
  assert.equal(card.preferShare(f.env), true);
  assert.equal(await card.deliver(FILES, f.env), 'shared');
  assert.deepEqual(f.log.share, [['相褒歌字卡-01-a.png', '相褒歌字卡-02-b.png']]);
  assert.deepEqual(f.log.clicked, []);

  f = fakeEnv({ touch: true, reject: 'AbortError' });
  assert.equal(await card.deliver(FILES, f.env), 'cancelled');
  assert.deepEqual(f.log.clicked, []);

  f = fakeEnv({ touch: true, reject: 'NotAllowedError' });
  assert.equal(await card.deliver(FILES, f.env), 'downloaded');
  assert.equal(f.log.clicked.length, 2);

  f = fakeEnv({ touch: true, canShare: false });
  assert.equal(await card.deliver(FILES, f.env), 'downloaded');

  f = fakeEnv({ touch: true, share: false });
  assert.equal(card.preferShare(f.env), false);

  assert.equal(await card.deliver([], f.env), 'unsupported');
  assert.equal(await card.deliver(FILES, { gapMs: 0, navigator: null, document: null, URL: null, matchMedia: null }), 'unsupported');
});

/* ---------- 頁面 ---------- */

/** 頁面程式裡的一個函式（從 function 名稱( 到它自己的 }；async function 也算） */
function pageFn(name) {
  const m = PAGE_SCRIPT.match(new RegExp(`\\n(?:async )?function ${name}\\([^)]*\\) \\{\\n[\\s\\S]*?\\n\\}\\n`));
  assert.ok(m, `頁面要有 function ${name}`);
  return m[0];
}

test('sing.html：Artifact 格式（沒有 doctype／head／body）、<title>演唱者字卡</title>、noindex、和其他頁同一組字型', () => {
  assert.match(PAGE, /^<title>演唱者字卡<\/title>\n<meta name="robots" content="noindex">\n/);
  assert.ok(!/<!doctype|<html[\s>]|<head>|<body[\s>]/i.test(PAGE));
  assert.ok(PAGE.includes('family=Noto+Sans+TC:wght@400;500;700;900&family=Noto+Serif+TC:wght@700;900&family=Noto+Sans:wght@400;600'));
  // 顏色和其他頁的 :root 同一組
  for (const [k, v] of Object.entries({ ground: '#695B3F', 'ground-deep': '#4A4029', paper: '#F4F1EA', green: '#A8BA56', ink: '#3B3220', peach: '#F0B49E', ochre: '#BF9A52' })) {
    assert.ok(PAGE.includes(`--${k}: ${v};`), k);
  }
});

test('sing.html：先載 meet-card、sing-songs、sing-card，再跑頁面自己的程式', () => {
  const srcs = [...PAGE.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['js/meet-card.js', 'js/sing-songs.js', 'js/sing-card.js']);
  assert.ok(PAGE.indexOf('js/sing-card.js') < PAGE.lastIndexOf('<script>'));
  assert.equal((PAGE.match(/<script>/g) || []).length, 1);
  assert.match(PAGE_SCRIPT, /if \(CARD && MCARD\) init\(\);\nelse /, '模組沒載到不會整頁壞掉');
});

test('sing.html：只打 GET /api/sing（不帶參數），no-store、有逾時；每 10 秒、回到這一頁、後台廣播時重新讀；?demo 或 file: 不連', () => {
  const calls = [...PAGE_SCRIPT.matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1]);
  assert.deepEqual(calls, ['API']);
  assert.match(PAGE_SCRIPT, /const API = '\/api\/sing';/);
  assert.match(pageFn('load'), /fetch\(API, \{ cache: 'no-store', signal: ctrl \? ctrl\.signal : undefined \}\)/);
  assert.ok(!/method:/.test(PAGE_SCRIPT), '只有 GET');
  assert.match(PAGE_SCRIPT, /const POLL_MS = 10000;/);
  assert.match(PAGE_SCRIPT, /const CHANNEL = 'xb-sing';/);
  assert.match(pageFn('init'), /new BroadcastChannel\(CHANNEL\);\s*bc\.onmessage = \(e\) => \{ if \(e\.data && e\.data\.type === 'sing'\) load\(\); \};/);
  assert.match(pageFn('init'), /setInterval\(\(\) => \{ if \(!document\.hidden\) load\(\); \}, POLL_MS\);/);
  assert.match(pageFn('init'), /addEventListener\('visibilitychange'[\s\S]*?load\(\);/);
  assert.match(pageFn('init'), /if \(DEMO\) return;\n {2}load\(\);/);
  assert.match(PAGE_SCRIPT, /const DEMO = params\.has\('demo'\) \|\| location\.protocol === 'file:';/);
  const load = pageFn('load');
  assert.match(load, /if \(DEMO \|\| state\.noApi\) return;/);
  assert.match(load, /res\.status === 404 && !state\.server[\s\S]*state\.noApi = true;/, '靜態伺服器：不再問');
  assert.match(load, /CARD\.normaliseList\(await res\.json\(\)\)/);
  // 503、斷線：畫面照舊（catch 裡不動歌單）
  assert.ok(!/state\.items =/.test(load.slice(load.indexOf('catch'))));
  assert.match(PAGE_SCRIPT, /items: CARD \? CARD\.bookItems\(\) : \[\]/, '一開始就是內建的六首');
});

test('sing.html：換了歌單停在同一首；記住現在這一首（localStorage，讀寫都包 try）', () => {
  const apply = pageFn('apply');
  assert.match(apply, /if \(sig === state\.sig\) return;/, '歌單沒變不重畫');
  assert.match(apply, /CARD\.mergeIndex\(got\.items, wanted \? state\.want : cur \? cur\.key : '', state\.index\)/);
  assert.match(apply, /pics\.clear\(\);/, '歌單變了，畫好的圖作廢（第幾首、共幾首會變）');
  assert.match(PAGE_SCRIPT, /const STORE_KEY = 'xb-sing-current';/);
  assert.match(pageFn('readKey'), /try \{ return localStorage\.getItem\(STORE_KEY\) \|\| ''; \} catch/);
  assert.match(pageFn('saveKey'), /try \{ localStorage\.setItem\(STORE_KEY, key\); \} catch/);
  assert.match(pageFn('render'), /saveKey\(it\.key\);/);
  // 伺服器第一次讀到之前自己換過歌：開頁面時記的那一首作廢，不拉回去
  assert.match(pageFn('go'), /state\.index = i;[\s\S]*state\.want = '';/);
});

test('sing.html：鍵盤、點左右三分之一換歌；工具列有 ‹ › 存成圖片、全部存成圖片、全螢幕', () => {
  assert.match(pageFn('onKey'), /const a = CARD\.keyAction\(e\);/);
  assert.match(pageFn('onKey'), /e\.preventDefault\(\);/);
  assert.match(pageFn('onKey'), /toggleFull\(\)[\s\S]*saveOne\(\)[\s\S]*saveAll\(\)[\s\S]*go\(a\)/);
  assert.match(pageFn('onTap'), /e\.clientX < w \/ 3\) go\('prev'\);\s*else if \(e\.clientX > \(w \* 2\) \/ 3\) go\('next'\);\s*else showBar\(\);/);
  assert.match(pageFn('go'), /CARD\.step\(state\.index, state\.items\.length, action\)/);
  for (const [id, label] of [['b-prev', '上一首'], ['b-next', '下一首']]) assert.match(PAGE, new RegExp(`id="${id}" aria-label="${label}"`));
  for (const [id, text] of [['b-save', '存成圖片'], ['b-all', '全部存成圖片'], ['b-full', '全螢幕']]) assert.match(PAGE, new RegExp(`id="${id}">${text}</button>`));
  assert.match(pageFn('toggleFull'), /requestFullscreen/);
  assert.match(pageFn('toggleFull'), /exitFullscreen/);
  // 工具列：沒動就收起來（連游標）；Tab 到它會出現
  assert.match(PAGE, /body:not\(\.bar-on\) \.bar \{ opacity: 0; pointer-events: none;/);
  assert.match(PAGE, /body:not\(\.bar-on\) \.sing \{ cursor: none; \}/);
  assert.match(pageFn('init'), /\$\('#bar'\)\.addEventListener\('focusin', showBar\);/);
  // 滑鼠點過的按鈕不會讓工具列（和游標）整場收不起來：只認鍵盤的焦點（:focus-visible），滑鼠按完放掉焦點
  assert.match(pageFn('hideBar'), /keyboardFocus\(a\)/);
  assert.match(pageFn('keyboardFocus'), /matches\(':focus-visible'\)/);
  assert.match(pageFn('init'), /if \(b && e\.detail > 0\) b\.blur\(\);/);
  // 按鈕至少 44px
  assert.match(PAGE, /\.bar button \{\s*flex: none; min-width: 44px; min-height: 44px;/);
});

test('sing.html：整個螢幕不捲動；字級照 fitScreen，再實際量、放不下就縮小', () => {
  assert.match(PAGE, /html, body \{ height: 100%; margin: 0; overflow: hidden; \}/);
  assert.match(PAGE, /\.sing \{\s*position: fixed; inset: 0; box-sizing: border-box; overflow: hidden;/);
  const fit = pageFn('fitNow');
  assert.match(fit, /CARD\.fitScreen\(\{ w, h, song: state\.song, scale: s, grow, measure: measureText \}\)/);
  assert.match(fit, /for \(const g of \[1\.35, 1\.2, 1\.1, 1\]\) \{\s*grow = g;\s*if \(ok\(1\)\) break;\s*\}/, '先調小譯文的放大，才縮歌詞');
  assert.match(fit, /return !overflowing\(\);/);
  assert.match(fit, /if \(ok\(1\)\) lo = 1; else hi = 1;/);
  assert.match(pageFn('overflowing'), /card\.scrollHeight > card\.clientHeight \+ 1/);
  assert.match(pageFn('init'), /window\.addEventListener\('resize', scheduleFit\);/);
});

test('sing.html：報讀與語言——換歌時 polite 地念第幾首；歌詞 nan-Hant-TW、台羅 nan-Latn-TW；格子本身不念', () => {
  assert.match(PAGE, /<p class="sr-only" id="sr" role="status" aria-live="polite"><\/p>/);
  assert.match(pageFn('announce'), /第 \$\{i \+ 1\} 首，共 \$\{n\} 首：\$\{song\.title\}/);
  assert.match(PAGE_SCRIPT, /const HAN = 'nan-Hant-TW';\nconst TL = 'nan-Latn-TW';/);
  assert.match(PAGE, /<h1 class="title" id="song-title" lang="nan-Hant-TW"><\/h1>/);
  const lines = pageFn('renderLines');
  assert.match(lines, /srHan\.lang = HAN;/);
  assert.match(lines, /srTl\.lang = TL;/);
  assert.match(lines, /row\.setAttribute\('aria-hidden', 'true'\);/);
  assert.match(lines, /c\.sylPad \? `\(\$\{c\.syl\}\)` : c\.syl/, '襯字的台羅加括號');
});

test('sing.html：存成圖片用 XB.singCard（先畫好現在這一首）；手機畫完全部時要再按一次「分享」', () => {
  assert.match(pageFn('picFor'), /CARD\.picture\(e\)\.then\(\(x\) => Object\.assign\(\{ name: CARD\.filename\(e\) \}, x\)\)/);
  assert.match(pageFn('saveOne'), /CARD\.deliver\(\[\{ blob: p\.blob, name: p\.name \}\]\)/);
  assert.match(pageFn('saveAll'), /navigator\.userActivation[\s\S]*CARD\.preferShare\(\) && !active/);
  assert.match(pageFn('warm'), /picFor\(state\.index\)/);
});

test('sing.html：畫面上沒有「AI」「模型」；不用「阿山」；不連到其他頁', () => {
  const shown = PAGE.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/\bAI\b/.test(shown) && !shown.includes('模型'));
  assert.ok(!PAGE.includes('阿山'));
  assert.ok(!/<a\s[^>]*href=/.test(PAGE), '工作人員的工具頁，不連出去');
  assert.match(PAGE, /舞台生成|kindLabel/);
});
