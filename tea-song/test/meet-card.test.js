/*
 * 版本 E「茶園相褒」把字卡畫成圖的模組（js/meet-card.js，XB.meetCard）的單元測試（node:test）。
 * 執行：node --test test/meet-card.test.js
 * 只測不碰畫面的部分：layout()（用假的量字函式）、換行的規則、檔名、share() 回報哪一種結果（navigator、document 都用假的）、
 * render()／picture() 的流程（用假的 canvas：等字型、逾時、備用字型的字補粗）。
 * 真的畫出來的樣子要用瀏覽器看。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const card = require(path.join(ROOT, 'js', 'meet-card.js'));
const OPENERS = require(path.join(ROOT, 'js', 'meet-openers.js'));
const SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'meet-card.js'), 'utf8');

/* ---------- 材料 ---------- */

const S = (han, tailo) => ({ han, tailo });
const DEMO = {
  lines: [S('雲對山頂慢慢飛', 'hûn tuì suann tíng bān bān pue'), S('茶園開滿白茶花', 'tê hn̂g khui buán pe̍h tê hue'),
    S('阿君問我心按怎', 'a kun mn̄g guá sim án tsuánn'), S('親像茶湯滿一碗', 'tshin tshiūnn tê thng muá tsi̍t uánn')],
  translation: '雲從山頂慢慢飄過；茶園開滿了白色的茶花；心上人問我心裡怎麼樣；就像一碗滿滿的茶湯。',
  rhymePattern: 'AABB', rhymingLines: [1, 2, 3, 4],
};
const T70 = '清晨的霧還沒散去，我沿著茶園的小路慢慢走上山；看見你在對面的山坡上彎著腰採茶，心裡有好多話想說，卻只敢遠遠地唱一首歌給你聽。';
const mine = (role, over) => Object.assign({
  role, n: 2, label: '你唱的', said: '你的回答：焦慮・一起去看海・茶',
  lines: DEMO.lines, rhymingLines: DEMO.rhymingLines, rhymePattern: DEMO.rhymePattern, translation: DEMO.translation,
  prev: { role: role === '哥' ? '妹' : '哥', firstLine: '這爿看過彼爿溪' },
}, over || {});

const TEN = [S('講欲用網拋咧較快著啦', 'kóng berh iōng bāng pha lerh khah khuài tio̍h lah'), S('看著阿娘洗衫頭犁犁咧', 'khuànn tio̍h a niû seré sann thâu lerê lerê leh'),
  S('有心欲娘兜是無嫌遠啊', 'ū sim berh niû tau sī bô hiâm hn̄g ah'), S('無嫌山嶺彎彎透天長啦', 'bô hiâm suann niá uan uan thàu thinn tn̂g lah')];
const TEN_WIDE = [S('親像親像看著唱歌親像', 'tshin tshiūnn tshin tshiūnn khuànn tio̍h tshiùnn kua tshin tshiūnn'), S('看看唱唱親像竹紙包紅', 'khuànn khuànn tshiùnn tshiùnn tshin tshiūnn tik tsuá pau âng'),
  S('阿娘生媠白佮幼親像花', 'a niû sinn suí pe̍h kah iù tshin tshiūnn hue'), S('親像竹紙包紅綢媠噹噹', 'tshin tshiūnn tik tsuá pau âng tiû suí tang tang')];
// 九個字一句、音節很長：一排放不下（相鄰的兩個會碰到），上下兩排交錯就放得下
const NINE_WIDE = [S('親像唱歌看著親像花', 'tshin tshiūnn tshiùnn kua khuànn tio̍h tshin tshiūnn hue'), S('阿娘生媠白佮幼親像', 'a niû sinn suí pe̍h kah iù tshin tshiūnn'),
  S('親像竹紙包紅綢媠噹', 'tshin tshiūnn tik tsuá pau âng tiû suí tang'), S('看看唱唱親像竹紙包', 'khuànn khuànn tshiùnn tshiùnn tshin tshiūnn tik tsuá pau')];
const FIVE = [S('挽茶過一欉', 'bán tê kèr tsi̍t tsâng'), S('叫哥你無通', 'kiò ko lír bô thang'), S('一把來相送', 'tsi̍t pé lâi sio sàng'), S('來炒重倍芳', 'lâi tshá tîng pēr phang')];
// 組合用的符號：o͘（o 加右上的點）、a̍（第八聲的直線）、上標的 n
const MARKS = [S('烏雲罩山落大雨', 'o͘ hûn tà suaⁿ lo̍h tōa hō͘'), S('日頭出來照茶埔', 'ji̍t thâu chhut lâi chiò tê po͘'),
  S('一日思君十二時', 'tsi̍t ji̍t su kun tsa̍p jī sî'), S('毋知阿君佇佗位', 'm̄ tsai a kun tī tó uī')];

const CASES = {
  '姑娘，示範的回褒': mine('妹'),
  '阿兄，示範的回褒': mine('哥'),
  '十個字一句': mine('妹', { lines: TEN }),
  '十個字一句、每個音節都很長': mine('哥', { lines: TEN_WIDE }),
  '九個字一句、音節很長（上下兩排交錯）': mine('妹', { lines: NINE_WIDE }),
  '句子裡有標點': mine('哥', { lines: DEMO.lines.map((l, i) => (i === 1 ? S(l.han.slice(0, 2) + '，' + l.han.slice(2) + '。', l.tailo) : l)) }),
  '五個字一句': mine('哥', { lines: FIVE, rhymePattern: 'AAAA' }),
  '三個十個字的回答': mine('妹', { said: '你的回答：每天都在趕報告好焦慮・想跟家人一起去看海邊・一杯熱熱的文山包種茶' }),
  '七十個字的白話': mine('哥', { translation: T70 }),
  '組合用的聲調符號': mine('妹', { lines: MARKS }),
  '什麼都沒有的最小字卡': { role: '妹', n: 2, label: '你唱的', said: '', lines: DEMO.lines, rhymingLines: [2, 4], translation: '', prev: null },
};
// 開場老歌也當成「你唱的」排一次（每一句七個字；〈挽茶一欉過一欉〉的「下昏」念一個音節，這裡沒有 join，那一句是整行台羅）
for (const o of OPENERS) {
  CASES['老歌 ' + o.id] = card.fromStanza({ n: 2, role: o.role, label: '你唱的', said: '你的回答：忙碌・學生・風', lines: o.lines, translation: o.translation + '。', rhymingLines: [1, 2, 3, 4] }, OPENERS[0]);
}

/* ---------- 假的量字函式：三種寬度，排出來都不能出界 ---------- */

const COMBINING = /\p{M}/u;
const isWide = (c) => c.codePointAt(0) >= 0x2e80 || /[‐-‧·]/.test(c);
/** 等寬的假字型：全形字 cjk 個 em、其他 latin 個 em、組合用的符號不佔寬度 */
const fake = (cjk, latin) => (text, font) => {
  let em = 0;
  for (const c of String(text)) {
    if (COMBINING.test(c)) continue;
    em += isWide(c) ? cjk : latin;
  }
  return em * font.size;
};
const MEASURERS = { 內建的估算: card.estimate, 等寬: fake(1, 0.6), 很寬的拉丁字母: fake(1.04, 0.72), 很窄的拉丁字母: fake(1, 0.42) };

const texts = (L, kind) => L.items.filter((it) => it.t === 'text' && (!kind || it.kind === kind));
const right = (b) => b.x + b.w;
const bottom = (b) => b.y + b.h;
const overlap = (a, b) => a.x < right(b) - 0.01 && b.x < right(a) - 0.01 && a.y < bottom(b) - 0.01 && b.y < bottom(a) - 0.01;

/** 一張排好的圖：沒有東西出界、沒有字疊在一起、台羅的音節不相碰、字級在範圍裡 */
function checkLayout(L, label) {
  assert.equal(L.width, 1080, label);
  assert.ok(Number.isInteger(L.height) && L.height >= 1350 && L.height <= 2200, `${label}：高度 ${L.height}`);
  assert.equal(L.width, card.WIDTH);
  const c = L.card;
  assert.ok(c.x >= 40 && right(c) <= L.width - 40, `${label}：字卡左右有留白`);
  assert.ok(c.y > 0 && bottom(c) < L.height - 40, `${label}：字卡在圖裡面`);
  const all = texts(L);
  assert.ok(all.length > 8, label);
  for (const it of all) {
    assert.ok(Number.isFinite(it.x) && Number.isFinite(it.y) && it.w > 0, `${label}：「${it.text}」有位置`);
    if (it.rot) continue;   // 微歪的標題紙條另外看
    assert.ok(it.box.x >= 30 && right(it.box) <= L.width - 30, `${label}：「${it.text}」（${it.kind}）沒有超出圖`);
    assert.ok(it.box.y >= 0 && bottom(it.box) <= L.height, `${label}：「${it.text}」上下在圖裡`);
    if (it.zone === 'card') {
      // 字卡裡的字離紙的邊至少 40px（內距 56，台羅最多超出字的那一欄 14px）
      assert.ok(it.box.x >= c.x + 40, `${label}：「${it.text}」（${it.kind}）離字卡左邊太近：${it.box.x}`);
      assert.ok(right(it.box) <= right(c) - 40, `${label}：「${it.text}」（${it.kind}）超出字卡右邊：${right(it.box)} > ${right(c) - 40}`);
      assert.ok(it.box.y >= c.y + 40 && bottom(it.box) <= bottom(c) - 40, `${label}：「${it.text}」上下在字卡裡`);
    } else {
      assert.ok(bottom(it.box) <= c.y || it.box.y >= bottom(c), `${label}：「${it.text}」不在字卡裡的字不能壓到字卡`);
    }
  }
  const flat = all.filter((it) => !it.rot);
  for (let i = 0; i < flat.length; i++) {
    for (let j = i + 1; j < flat.length; j++) {
      assert.ok(!overlap(flat[i].box, flat[j].box), `${label}：「${flat[i].text}」（${flat[i].kind}）和「${flat[j].text}」（${flat[j].kind}）疊在一起`);
    }
  }
  // 台羅：字級在範圍裡；同一句、同一排相鄰的兩個音節中間至少隔 0.3 個 em（實際留 0.4）；每個音節置中在自己那個字下面
  assert.ok(['cells', 'stagger', 'whole'].includes(L.mode), label);
  assert.ok(L.sizes.tailo >= card.TAILO.min && L.sizes.tailo <= card.TAILO.max, `${label}：台羅 ${L.sizes.tailo}px`);
  for (const it of texts(L, 'tailo').concat(texts(L, 'tailo-line'))) {
    assert.ok(it.font.size >= card.TAILO.min && it.font.size <= card.TAILO.max, `${label}：「${it.text}」${it.font.size}px`);
    assert.equal(it.font.family, 'latin');
  }
  for (let line = 1; line <= 4; line++) {
    const syl = texts(L, 'tailo').filter((it) => it.line === line).sort((a, b) => a.x - b.x);
    for (const tier of [0, 1]) {
      const row = syl.filter((it) => (it.tier || 0) === tier);
      for (let k = 1; k < row.length; k++) {
        const gap = row[k].x - right(row[k - 1].box);
        assert.ok(gap >= 0.3 * row[k].font.size, `${label}：第 ${line} 句「${row[k - 1].text}」和「${row[k].text}」只隔 ${gap.toFixed(1)}px`);
      }
    }
    const cells = (L.rows.find((r) => r.line === line) || { cells: [] }).cells;
    syl.forEach((it, k) => assert.ok(Math.abs(it.x + it.w / 2 - (cells[k].x + cells[k].w / 2)) < 0.01, `${label}：第 ${line} 句「${it.text}」在第 ${k + 1} 個字的正下面`));
    if (L.mode === 'whole') assert.equal(syl.length, 0, `${label}：整行台羅的時候字下面不再放音節`);
    if (L.mode !== 'stagger') assert.ok(syl.every((it) => it.tier === undefined), label);
  }
  // 漢字：一句一列、上下對齊（同一欄的 x 一樣）、大小一致
  const han = texts(L, 'han');
  assert.ok(han.every((it) => it.font.family === 'song' && it.font.weight === 900 && it.font.size === L.sizes.han), label);
  assert.ok(L.sizes.han >= 56 && L.sizes.han <= 124, `${label}：漢字 ${L.sizes.han}px`);
  assert.ok(L.rows.every((r) => r.cells.length === r.chars && r.cells.every((cell, k) => Math.abs(cell.x - (L.inner.x + k * L.cell.pitch)) < 0.01)), label);
  assert.ok(right(L.rows.reduce((a, r) => (r.cells.length > a.length ? r.cells : a), []).slice(-1)[0]) <= L.inner.x + L.inner.w + 0.01, `${label}：最長的一句排得進字卡`);
  // 你的回答：每一行都在螢光筆的色塊裡
  const box = L.items.find((it) => it.kind === 'said-box');
  for (const it of texts(L, 'said')) {
    assert.ok(box && it.box.x >= box.x + 10 && right(it.box) <= right(box) - 10 && it.box.y >= box.y && bottom(it.box) <= bottom(box), `${label}：「${it.text}」在螢光筆裡`);
  }
  if (box) assert.ok(box.x >= L.inner.x && right(box) <= L.inner.x + L.inner.w + 0.01, `${label}：螢光筆的色塊在字卡裡`);
}

/* ---------- 模組 ---------- */

test('模組：Node 載得進來，掛在 XB.meetCard；沒有「AI」的字樣', () => {
  assert.equal(globalThis.XB.meetCard, card);
  for (const f of ['layout', 'render', 'blob', 'filename', 'share', 'fromStanza']) assert.equal(typeof card[f], 'function', f);
  assert.equal(card.TITLE, '茶園相褒');
  assert.equal(card.NAME.哥, '採茶阿兄');
  assert.equal(card.NAME.妹, '採茶姑娘');
  assert.doesNotMatch(SOURCE, /\bAI\b|人工智慧|生成式/, '程式與說明裡都不提 AI');
  assert.doesNotMatch(SOURCE, /html2canvas|foreignObject|drawImage|new Image|https?:\/\//, '不用函式庫、不畫外部圖片、沒有網址（canvas 不會被污染）');
  assert.doesNotMatch(SOURCE, /devicePixelRatio\s*[*/)]|\(\?<[=!]/, '不乘 devicePixelRatio；不用舊 Safari 不認得的 lookbehind');
  // 檔名與標題和頁面一致
  const page = fs.readFileSync(path.join(ROOT, 'meet.html'), 'utf8');
  assert.match(page, new RegExp(`<title>${card.TITLE}</title>`));
  // 頁尾用的是展覽的名字（舊的測驗頁 quiz.html 的 <title>；那一頁 2026-12-04 拿掉了），和 meet.html 傳進來的一樣
  assert.equal(card.FOOTER, '聽！來自坪林的聲音');
  assert.ok(page.includes(`\nconst CARD_FOOTER = '${card.FOOTER}';`), 'meet.html 的 CARD_FOOTER 和 FOOTER 一樣');
});

test('公開版：site/js/meet-card.js 如果已經產生，要和 js/meet-card.js 一樣（node tools/build-site.js）', () => {
  const copy = path.join(ROOT, 'site', 'js', 'meet-card.js');
  if (!fs.existsSync(copy)) return;
  assert.equal(fs.readFileSync(copy, 'utf8'), SOURCE);
});

/* ---------- layout ---------- */

test('layout：是純函式——同樣的輸入得到同樣的結果、不改動傳進來的資料、不需要 document', () => {
  const data = mine('妹');
  const frozen = JSON.parse(JSON.stringify(data));
  const freeze = (o) => { Object.values(o).forEach((v) => v && typeof v === 'object' && freeze(v)); return Object.freeze(o); };
  freeze(data);
  assert.equal(typeof document, 'undefined');
  const a = card.layout(data);
  const b = card.layout(data);
  assert.deepEqual(a, b);
  assert.deepEqual(data, frozen);
  assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(a)), '結果是純資料（可以轉成 JSON）');
  assert.equal(a.background, '#695B3F');
  // 量字的函式從 opts 傳進來，而且真的用它
  let calls = 0;
  card.layout(data, { measure: (t, f) => { calls++; assert.ok(f.family && f.weight && f.size > 0); return card.estimate(t, f); } });
  assert.ok(calls > 50);
});

test('layout：各種內容、各種字寬，都沒有出界、沒有重疊、台羅不相碰', () => {
  for (const [name, measure] of Object.entries(MEASURERS)) {
    for (const [label, data] of Object.entries(CASES)) {
      checkLayout(card.layout(data, { measure }), `${label}／${name}`);
    }
  }
});

test('layout：字卡的樣子照角色——紙的顏色、圖釘、角色、藥丸、你的回答、虛線、白話、頁首頁尾', () => {
  for (const role of ['妹', '哥']) {
    const L = card.layout(mine(role));
    const kind = (k) => L.items.filter((it) => it.kind === k);
    assert.equal(kind('card').length, 1);
    assert.equal(kind('card')[0].fill, role === '妹' ? '#F0B49E' : '#A8BA56');
    assert.equal(kind('card')[0].pts.length, 8, '剪紙：八個點的多邊形');
    assert.ok(kind('card')[0].pts.every(([x, y]) => x >= L.card.x && x <= L.card.x + L.card.w && y >= L.card.y && y <= L.card.y + L.card.h));
    assert.equal(kind('pin')[0].fill, '#BF9A52');
    assert.equal(kind('pin-n')[0].text, '2');
    assert.equal(kind('name')[0].text, role === '妹' ? '採茶姑娘' : '採茶阿兄');
    assert.equal(kind('label')[0].text, '你唱的');
    assert.equal(kind('pill')[0].fill, '#F4F1EA');
    assert.equal(kind('said-box')[0].fill, role === '妹' ? '#F4F1EA' : '#F0B49E', '螢光筆：粉紙上米白、綠紙上蜜桃粉');
    assert.equal(kind('said').map((it) => it.text).join(''), '你的回答：焦慮・一起去看海・茶');
    assert.equal(kind('rule')[0].stroke, role === '妹' ? '#A84A35' : '#55632A');
    assert.ok(Array.isArray(kind('rule')[0].dash) && kind('rule')[0].dash.length === 2, '虛線');
    assert.equal(kind('translation').map((it) => it.text).join(''), DEMO.translation);
    assert.equal(kind('title')[0].text, '茶園相褒');
    assert.equal(kind('title')[0].font.family, 'display');
    assert.equal(kind('prev')[0].text, `回${role === '妹' ? '採茶阿兄' : '採茶姑娘'}的歌：這爿看過彼爿溪……`);
    assert.equal(kind('footer')[0].text, '聽！來自坪林的聲音');
    assert.equal(kind('han').map((it) => it.text).join(''), DEMO.lines.map((l) => l.han).join(''));
    assert.equal(kind('tailo').map((it) => it.text).join(' '), DEMO.lines.map((l) => l.tailo).join(' '));
    assert.ok(kind('tailo').every((it) => it.font.family === 'latin'));
    assert.ok(kind('translation').every((it) => it.font.family === 'sans'));
    // 由上到下的順序
    const top = (k) => Math.min(...kind(k).map((it) => (it.box ? it.box.y : it.y != null ? it.y : it.y1)));
    const order = ['title', 'prev', 'name', 'said', 'han', 'rule', 'translation', 'footer'].map(top);
    assert.deepEqual(order, order.slice().sort((a, b) => a - b));
    assert.ok(L.items.indexOf(kind('card')[0]) < L.items.indexOf(kind('name')[0]), '紙先畫，字在上面');
  }
  // 沒有的東西就不畫
  const bare = card.layout(CASES['什麼都沒有的最小字卡']);
  for (const k of ['said', 'said-box', 'rule', 'translation', 'prev']) assert.equal(bare.items.filter((it) => it.kind === k).length, 0, k);
  assert.equal(bare.height, 1350, '內容少：補到 4:5');
  assert.equal(card.layout(mine('妹'), { footer: '' }).items.filter((it) => it.kind === 'footer').length, 0, 'footer 給空字串就不畫頁尾');
});

test('layout：韻腳記號畫在押韻那幾句的最後一個字後面；AABB 的第 3、4 句用墨線框', () => {
  const marks = (L) => L.items.filter((it) => it.kind === 'rhyme' || it.kind === 'rhyme-b');
  const lastHan = (L, line) => texts(L, 'han').filter((it) => it.line === line).sort((a, b) => a.x - b.x).pop();
  const aabb = card.layout(mine('妹'));
  assert.deepEqual(marks(aabb).map((m) => [m.line, m.kind]), [[1, 'rhyme'], [2, 'rhyme'], [3, 'rhyme-b'], [4, 'rhyme-b']]);
  for (const m of marks(aabb)) {
    const h = lastHan(aabb, m.line);
    assert.ok(m.x <= h.box.x && m.x + m.w >= right(h.box) && m.y <= h.box.y && m.y + m.h >= bottom(h.box), `第 ${m.line} 句的記號包住最後一個字「${h.text}」`);
    assert.ok(m.x >= aabb.inner.x && m.x + m.w <= aabb.inner.x + aabb.inner.w + 0.01);
    if (m.kind === 'rhyme') { assert.equal(m.fill, '#F4F1EA'); assert.equal(m.stroke, null); }
    else { assert.equal(m.fill, null); assert.equal(m.stroke, '#3B3220'); assert.ok(m.lw >= 3); }
    assert.ok(aabb.items.indexOf(m) < aabb.items.indexOf(h), '記號墊在字的後面');
  }
  assert.deepEqual(lastHan(aabb, 1).text + lastHan(aabb, 2).text + lastHan(aabb, 3).text + lastHan(aabb, 4).text, '飛花怎碗');
  const aaaa = card.layout(mine('哥', { rhymePattern: 'AAAA' }));
  assert.deepEqual(marks(aaaa).map((m) => m.kind), ['rhyme', 'rhyme', 'rhyme', 'rhyme']);
  const some = card.layout(mine('哥', { rhymePattern: undefined, rhymingLines: [2, 4] }));
  assert.deepEqual(marks(some).map((m) => m.line), [2, 4]);
  assert.equal(marks(card.layout(mine('哥', { rhymingLines: undefined }))).length, 0);
});

test('layout：一排的台羅太擠——上下兩排交錯（stagger），每個音節還是在自己那個字的正下面', () => {
  const L = card.layout(mine('妹', { lines: NINE_WIDE }));
  assert.equal(L.n, 9);
  assert.equal(L.mode, 'stagger');
  assert.ok(L.sizes.tailo >= card.TAILO.min && L.sizes.tailo <= card.TAILO.max);
  assert.equal(texts(L, 'tailo-line').length, 0, '沒有整行台羅');
  assert.ok(L.rows.every((r) => !r.whole));
  const lh = Math.round(L.sizes.tailo * 1.35);
  for (const row of L.rows) {
    const syl = texts(L, 'tailo').filter((it) => it.line === row.line).sort((a, b) => a.x - b.x);
    const want = card.syllables(NINE_WIDE[row.line - 1].tailo.normalize('NFC'));
    assert.deepEqual(syl.map((it) => it.text), want, '一個音節都沒有少，照順序');
    // 每個音節的 x（中心）就是那個字的 x（中心）
    const han = texts(L, 'han').filter((it) => it.line === row.line).sort((a, b) => a.x - b.x);
    syl.forEach((it, k) => {
      assert.ok(Math.abs(it.x + it.w / 2 - (han[k].x + han[k].w / 2)) < 0.01, `第 ${row.line} 句「${it.text}」在「${han[k].text}」正下面`);
      assert.equal(it.tier, k % 2, '第 1、3、5…個在上排，第 2、4、6…個在下排');
    });
    // 下排正好在上排下面一行；上排在字的下面
    const top = syl.filter((it) => it.tier === 0).map((it) => it.box.y);
    const low = syl.filter((it) => it.tier === 1).map((it) => it.box.y);
    assert.equal(new Set(top).size, 1);
    assert.equal(new Set(low).size, 1);
    assert.equal(low[0] - top[0], lh);
    assert.ok(top[0] >= bottom(han[0].box) - 0.01);
    // 上排那一格空著，不畫細線（看起來像分隔線）
    assert.equal(L.items.filter((it) => it.kind === 'tailo-tick').length, 0);
    assert.equal(row.h, Math.round(L.sizes.han * 1.25) + 2 * lh, '一句的高：字＋兩排台羅');
  }
  // 一排放得下的卡照舊一排（沒有下排、沒有細線）
  const one = card.layout(mine('妹'));
  assert.equal(one.mode, 'cells');
  assert.ok(texts(one, 'tailo').every((it) => it.tier === undefined));
  assert.equal(one.items.filter((it) => it.kind === 'tailo-tick').length, 0);
});

test('layout：標點不算字——句子裡多一個「，」「。」還是一個字一個音節，不會變成整行台羅', () => {
  const lines = DEMO.lines.map((l, i) => (i === 1 ? S('茶園，開滿白茶花。', l.tailo) : l));
  const L = card.layout(mine('哥', { lines }));
  assert.equal(L.mode, 'cells');
  assert.ok(L.rows.every((r) => !r.whole));
  assert.equal(texts(L, 'han').filter((it) => it.line === 2).map((it) => it.text).join(''), '茶園開滿白茶花');
  assert.equal(texts(L, 'tailo').filter((it) => it.line === 2).length, 7);
  assert.deepEqual(card.hanChars('一、二；三「四」𬦰 五'), ['一', '二', '三', '四', '𬦰', '五']);
});

test('layout：台羅照這張卡量——放得下就在每個字下面，太擠就整張改成整行台羅，不會小到看不清楚', () => {
  const normal = card.layout(mine('妹'));
  assert.equal(normal.mode, 'cells');
  assert.equal(normal.n, 7);
  assert.equal(texts(normal, 'tailo').length, 28);
  assert.equal(texts(normal, 'tailo-line').length, 0);
  // 每個音節在自己那個字的正下方（置中）
  for (const row of normal.rows) {
    const syl = texts(normal, 'tailo').filter((it) => it.line === row.line).sort((a, b) => a.x - b.x);
    syl.forEach((it, k) => assert.ok(Math.abs(it.x + it.w / 2 - (row.cells[k].x + row.cells[k].w / 2)) < 0.01));
  }
  // 十個字一句：格子小了，台羅跟著縮，但不小於下限
  const ten = card.layout(mine('妹', { lines: TEN }));
  assert.equal(ten.n, 10);
  assert.ok(ten.sizes.han < normal.sizes.han && ten.sizes.han >= 56);
  assert.ok(ten.sizes.tailo <= normal.sizes.tailo && ten.sizes.tailo >= card.TAILO.min);
  // 十個字、每個音節都很長：一排放不下 → 上下兩排交錯；量出來的拉丁字母又很寬，連兩排都放不下 → 整行台羅，一句一行（放得下時）
  assert.equal(card.layout(mine('哥', { lines: TEN_WIDE })).mode, 'stagger');
  const wide = card.layout(mine('哥', { lines: TEN_WIDE }), { measure: fake(1.04, 0.72) });
  assert.equal(wide.mode, 'whole');
  assert.equal(texts(wide, 'tailo').length, 0);
  assert.ok(texts(wide, 'tailo-line').length >= 4);
  assert.equal(texts(wide, 'tailo-line').map((it) => it.text).join(' '), TEN_WIDE.map((l) => l.tailo).join(' '), '整行台羅一個音節都沒有少');
  assert.ok(wide.rows.every((r) => r.whole));
  // 量出來的字比較寬的時候，同一張卡的台羅比較小（照量的結果縮，不是寫死的）
  const a = card.layout(mine('妹'), { measure: fake(1, 0.42) });
  const b = card.layout(mine('妹'), { measure: fake(1, 0.75) });
  assert.equal(b.mode, 'stagger', '寬到一排放不下：兩排交錯，字級再照量的結果縮');
  assert.equal(a.sizes.tailo, card.TAILO.max);
  assert.ok(b.sizes.tailo < a.sizes.tailo, `${b.sizes.tailo} < ${a.sizes.tailo}`);
  // 五個字一句：字放大，但不會大過上限
  const five = card.layout(mine('哥', { lines: FIVE }));
  assert.equal(five.n, 5);
  assert.ok(five.sizes.han > normal.sizes.han && five.sizes.han <= 124);
  // 台羅和字數對不上的那一句（第 3 句少一個音節，像合音「下昏」念一個音節）：只有它改成整行台羅，其他句照舊
  const oddLines = DEMO.lines.map((l, i) => (i === 2 ? S(l.han, card.syllables(l.tailo).slice(1).join(' ')) : l));
  const bad = 3;
  const L = card.layout(card.fromStanza({ n: 2, role: '妹', label: '你唱的', lines: oddLines, translation: DEMO.translation, rhymingLines: [1, 2, 3, 4] }, null));
  assert.equal(L.mode, 'cells');
  assert.deepEqual(L.rows.filter((r) => r.whole).map((r) => r.line), [bad]);
  assert.equal(texts(L, 'tailo-line').filter((it) => it.line === bad).map((it) => it.text).join(' '), oddLines[bad - 1].tailo.normalize('NFC'));
  assert.equal(texts(L, 'tailo').filter((it) => it.line === bad).length, 0);
});

test('layout：組合用的聲調符號（o͘、a̍）跟著前一個字母，不佔寬度、不拆開', () => {
  assert.equal(card.estimate('o͘', { size: 100 }), card.estimate('o', { size: 100 }));
  assert.equal(card.estimate('tsi̍t', { size: 100 }), card.estimate('tsit', { size: 100 }));
  assert.deepEqual(card.syllables('o͘ hûn tà suaⁿ lo̍h tōa hō͘'), ['o͘', 'hûn', 'tà', 'suaⁿ', 'lo̍h', 'tōa', 'hō͘']);
  assert.deepEqual(card.syllables('  tshin-tshiūnn  tê '), ['tshin', 'tshiūnn', 'tê']);
  assert.deepEqual(card.units('tsi̍t pîng o͘'), ['tsi̍t', ' ', 'pîng', ' ', 'o͘'], '拉丁單字連同聲調符號是一小段');
  const L = card.layout(mine('妹', { lines: MARKS }));
  assert.equal(L.mode, 'cells');
  assert.equal(texts(L, 'tailo').filter((it) => it.line === 1).map((it) => it.text).join(' '), 'o͘ hûn tà suaⁿ lo̍h tōa hō͘');
});

test('layout：你的回答很長（三個十個字的答案）時在螢光筆裡換行，盡量斷在「・」後面', () => {
  const said = '你的回答：每天都在趕報告好焦慮・想跟家人一起去看海邊・一杯熱熱的文山包種茶';
  for (const [name, measure] of Object.entries(MEASURERS)) {
    const L = card.layout(mine('妹', { said }), { measure });
    const rows = texts(L, 'said').map((it) => it.text);
    assert.ok(rows.length >= 2 && rows.length <= 3, `${name}：${rows.length} 行`);
    assert.equal(rows.join(''), said, '一個字都沒有少');
    for (const r of rows.slice(0, -1)) assert.ok(r.endsWith('・'), `${name}：「${r}」斷在間隔號後面`);
    for (const r of rows) assert.doesNotMatch(r, /^[・：，。]/, `${name}：「${r}」`);
    assert.ok(L.sizes.said >= 34 && L.sizes.said <= 40);
  }
  // 短的回答：一行、最大的字
  const short = card.layout(mine('妹'));
  assert.equal(texts(short, 'said').length, 1);
  assert.equal(short.sizes.said, 40);
  // 一個答案自己就比一行寬（不會發生，答案最多十個字；但不能出界）
  const long = card.layout(mine('妹', { said: '你的回答：' + '山'.repeat(60) }));
  checkLayout(long, '很長的回答');
  assert.equal(texts(long, 'said').map((it) => it.text).join(''), '你的回答：' + '山'.repeat(60));
});

/* ---------- 換行 ---------- */

const NO_START = '，。、；：！？）」』】》…・';
const NO_END = '（「『【《';
const w10 = (s) => card.estimate(s, { size: 10 });

test('換行：行首不會是「，。；、」這類標點，行尾不會是開括號，一個字都不少', () => {
  const samples = [
    DEMO.translation, T70,
    '他說：「今天的茶，真香！」我笑了笑（沒有回答），只是把茶杯再斟滿……然後唱歌。',
    '一、二、三、四、五、六、七、八、九、十、十一、十二、十三、十四。',
    '《坪林相褒歌》裡的一葩：這爿看過彼爿溪；看著阿娘洗衫頭犁犁。',
    ...OPENERS.map((o) => o.translation + '。'),
  ];
  for (const text of samples) {
    for (let maxW = 60; maxW <= 400; maxW += 10) {
      for (const fn of [card.wrap, card.wrapBalanced]) {
        const lines = fn(text, maxW, w10);
        assert.equal(lines.join(''), text, `寬 ${maxW}`);
        for (const [i, l] of lines.entries()) {
          assert.ok(l.length > 0);
          assert.ok(!NO_START.includes(Array.from(l)[0]), `寬 ${maxW}：第 ${i + 1} 行「${l}」開頭是標點`);
          if (i < lines.length - 1) assert.ok(!NO_END.includes(Array.from(l).pop()), `寬 ${maxW}：第 ${i + 1} 行「${l}」結尾是開括號`);
          assert.ok(w10(l) <= maxW, `寬 ${maxW}：「${l}」太寬`);
        }
      }
      assert.ok(card.wrapBalanced(text, maxW, w10).length <= card.wrap(text, maxW, w10).length + 1, '平均的排法最多多用一行');
    }
  }
});

test('換行：白話盡量斷在標點後面，每一行差不多長，不留孤字', () => {
  const w38 = (s) => card.estimate(s, { size: 38 });
  assert.deepEqual(card.wrapBalanced(DEMO.translation, 864, w38), ['雲從山頂慢慢飄過；茶園開滿了白色的茶花；', '心上人問我心裡怎麼樣；就像一碗滿滿的茶湯。']);
  // 直接排會剩「茶。」兩個字的孤行
  const text = '茶山的清晨霧在山間飄想你的心就像茶樹開了花一年四季都在這裡等你茶。';
  const greedy = card.wrap(text, 31 * 10, w10);
  assert.equal(greedy.length, 2);
  assert.equal(Array.from(greedy[1]).length, 2, '直接排：最後一行只剩兩個字');
  const even = card.wrapBalanced(text, 31 * 10, w10);
  assert.equal(even.length, 2);
  assert.ok(Math.abs(Array.from(even[0]).length - Array.from(even[1]).length) <= 2, even.join(' / '));
  // 七十個字的白話在圖上：三、四行，行首沒有標點
  for (const [name, measure] of Object.entries(MEASURERS)) {
    const rows = texts(card.layout(mine('哥', { translation: T70 }), { measure }), 'translation').map((it) => it.text);
    assert.ok(rows.length >= 3 && rows.length <= 5, `${name}：${rows.length} 行`);
    assert.equal(rows.join(''), T70);
    for (const r of rows) assert.ok(!NO_START.includes(r[0]), `${name}：「${r}」`);
  }
});

test('換行：拉丁單字不拆開，空白可以斷行；真的太長的單字才逐字拆', () => {
  const tailo = 'tshin tshiūnn tik tsuá pau âng tiû suí tang tang';
  const lines = card.wrap(tailo, 120, w10);
  assert.ok(lines.length > 1);
  assert.equal(lines.join(' '), tailo);
  for (const l of lines) { assert.equal(l, l.trim()); assert.ok(w10(l) <= 120); }
  const words = new Set(tailo.split(' '));
  for (const l of lines) for (const word of l.split(' ')) assert.ok(words.has(word), `「${word}」沒有被拆開`);
  assert.deepEqual(card.wrap('', 100, w10), []);
  assert.deepEqual(card.wrap('茶', 100, w10), ['茶']);
  const giant = card.wrap('a'.repeat(50), 60, w10);
  assert.ok(giant.length > 1 && giant.join('') === 'a'.repeat(50) && giant.every((l) => w10(l) <= 60));
  assert.deepEqual(card.wrapSaid('你的回答：茶・山・香', 1000, w10), ['你的回答：茶・山・香']);
  assert.deepEqual(card.wrapSaid('你的回答：焦慮焦慮・一起去看海・茶', 120, w10), ['你的回答：焦慮焦慮・', '一起去看海・茶']);
});

/* ---------- 資料 ---------- */

test('資料：fromStanza 把頁面的字卡資料和對面那首老歌接成 data；不對的資料直接丟錯', () => {
  const stanza = { n: 2, role: '妹', label: '你唱的', said: '你的回答：焦慮・一起去看海・茶', lines: DEMO.lines, translation: DEMO.translation, rhymePattern: 'AABB', rhymingLines: [1, 2, 3, 4] };
  const opener = OPENERS.find((o) => o.role === '哥');
  const data = card.fromStanza(stanza, opener);
  assert.deepEqual(data, {
    role: '妹', n: 2, label: '你唱的', said: stanza.said, lines: DEMO.lines, rhymingLines: [1, 2, 3, 4], rhymePattern: 'AABB',
    translation: DEMO.translation, prev: { role: '哥', firstLine: opener.lines[0].han },
  });
  assert.notEqual(data.lines, stanza.lines, '是複本');
  assert.equal(card.fromStanza(stanza, null).prev, null);
  assert.equal(card.fromStanza(stanza).prev, null);
  assert.throws(() => card.layout(null), TypeError);
  assert.throws(() => card.layout({ role: '他', lines: DEMO.lines }), /role/);
  assert.throws(() => card.layout({ role: '妹', lines: [] }), /lines/);
  assert.throws(() => card.layout({ role: '妹', lines: [{ han: '  ', tailo: '' }] }), /lines/);
  // 多的句子只取前四句；少的照畫；prev 不完整就不畫那一行
  assert.equal(card.layout(mine('妹', { lines: DEMO.lines.concat(DEMO.lines) })).rows.length, 4);
  assert.equal(card.layout(mine('妹', { lines: DEMO.lines.slice(0, 2), rhymingLines: [1, 2] })).rows.length, 2);
  assert.equal(card.layout(mine('妹', { prev: { role: '哥', firstLine: ' ' } })).items.filter((it) => it.kind === 'prev').length, 0);
  // 回誰的歌：第一句太長就切掉，不會超出圖
  const long = card.layout(mine('妹', { prev: { role: '哥', firstLine: '山'.repeat(80) } }));
  const prev = long.items.find((it) => it.kind === 'prev');
  assert.ok(prev.text.startsWith('回採茶阿兄的歌：山') && prev.text.endsWith('……'));
  assert.ok(prev.box.x + prev.box.w <= 1080 - 54);
});

test('filename：固定的字加角色，可以直接當下載的檔名', () => {
  assert.equal(card.filename({ role: '妹' }), '茶園相褒-採茶姑娘.png');
  assert.equal(card.filename({ role: '哥' }), '茶園相褒-採茶阿兄.png');
  assert.equal(card.filename(mine('妹', { said: '你的回答：a/b\\c:d' })), '茶園相褒-採茶姑娘.png', '觀眾打的字不會進檔名');
  assert.equal(card.filename({}), '茶園相褒.png');
  assert.equal(card.filename(null), '茶園相褒.png');
  for (const role of ['妹', '哥', undefined]) assert.match(card.filename({ role }), /^[^\\/:*?"<>|\s]+\.png$/);
});

/* ---------- share ---------- */

class FakeFile {
  constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts && opts.type; }
}
const BLOB = { type: 'image/png', size: 3 };
/** 假的 document／URL：記下有沒有點過 <a download> */
function fakePage(opts) {
  const o = opts || {};
  const log = { clicked: [], created: [], revoked: [] };
  const document = {
    body: { appendChild() {} },
    createElement(tag) {
      assert.equal(tag, 'a');
      const a = { style: {}, click() { log.clicked.push({ href: a.href, download: a.download }); }, remove() {} };
      if (o.noDownload !== true) a.download = '';
      return a;
    },
  };
  const URL = { createObjectURL(b) { log.created.push(b); return 'blob:fake/1'; }, revokeObjectURL(u) { log.revoked.push(u); } };
  return { document, URL, File: FakeFile, log };
}
function fakeNav(result) {
  const calls = { canShare: [], share: [] };
  const navigator = {
    canShare(d) { calls.canShare.push(d); if (result.canShare === 'throw') throw new TypeError('x'); return result.canShare !== false; },
    share(d) { calls.share.push(d); return result.reject ? Promise.reject(Object.assign(new Error(result.reject), { name: result.reject })) : Promise.resolve(); },
  };
  return { navigator, calls };
}

test('share：能分享檔案就開分享選單，回報 shared；不會另外又下載一次', async () => {
  const page = fakePage();
  const nav = fakeNav({});
  const p = card.share(BLOB, '茶園相褒-採茶姑娘.png', Object.assign({ navigator: nav.navigator }, page));
  assert.equal(nav.calls.share.length, 1, 'navigator.share 在 share() 回傳之前就呼叫了（還在觀眾按下去的那一下）');
  assert.ok(p instanceof Promise);
  assert.equal(await p, 'shared');
  const file = nav.calls.share[0].files[0];
  assert.ok(file instanceof FakeFile);
  assert.equal(file.name, '茶園相褒-採茶姑娘.png');
  assert.equal(file.type, 'image/png');
  assert.deepEqual(file.parts, [BLOB]);
  assert.deepEqual(Object.keys(nav.calls.share[0]), ['files'], '只給檔案（多帶文字，有些 App 會把圖丟掉）');
  assert.equal(nav.calls.canShare[0].files[0], file);
  assert.equal(page.log.clicked.length, 0);
});

test('share：觀眾自己關掉分享選單是 cancelled，不是錯誤，也不會改成下載', async () => {
  const page = fakePage();
  const nav = fakeNav({ reject: 'AbortError' });
  assert.equal(await card.share(BLOB, 'a.png', Object.assign({ navigator: nav.navigator }, page)), 'cancelled');
  assert.equal(page.log.clicked.length, 0);
});

test('share：不能分享檔案（或分享失敗）就用 <a download>，回報 downloaded', async () => {
  const cases = {
    'canShare 說不行': fakeNav({ canShare: false }),
    'canShare 丟錯': fakeNav({ canShare: 'throw' }),
    '分享被拒絕（NotAllowedError）': fakeNav({ reject: 'NotAllowedError' }),
    '沒有 navigator.share': { navigator: {}, calls: { share: [] } },
    '沒有 canShare（只能分享文字的舊瀏覽器）': { navigator: { share() { throw new Error('不該被呼叫'); } }, calls: { share: [] } },
  };
  for (const [label, nav] of Object.entries(cases)) {
    const page = fakePage();
    assert.equal(await card.share(BLOB, '茶園相褒-採茶阿兄.png', Object.assign({ navigator: nav.navigator }, page)), 'downloaded', label);
    assert.deepEqual(page.log.clicked, [{ href: 'blob:fake/1', download: '茶園相褒-採茶阿兄.png' }], label);
    assert.deepEqual(page.log.created, [BLOB], label);
  }
  // 沒有 File（很舊的瀏覽器）：也是下載
  const page = fakePage();
  const nav = fakeNav({});
  assert.equal(await card.share(BLOB, 'a.png', { navigator: nav.navigator, document: page.document, URL: page.URL, File: null }), 'downloaded');
  assert.equal(nav.calls.share.length, 0);
});

test('share：兩種都做不到是 unsupported；沒有圖也是 unsupported', async () => {
  const nav = fakeNav({ canShare: false });
  const noAnchor = fakePage({ noDownload: true });
  assert.equal(await card.share(BLOB, 'a.png', Object.assign({ navigator: nav.navigator }, noAnchor)), 'unsupported', '<a> 沒有 download 屬性');
  assert.equal(noAnchor.log.clicked.length, 0);
  assert.equal(noAnchor.log.created.length, 0, '做不到就不產生網址');
  assert.equal(await card.share(BLOB, 'a.png', { navigator: nav.navigator, document: null, URL: fakePage().URL, File: FakeFile }), 'unsupported', '沒有 document');
  assert.equal(await card.share(BLOB, 'a.png', { navigator: nav.navigator, document: fakePage().document, URL: {}, File: FakeFile }), 'unsupported', '沒有 createObjectURL');
  const page = fakePage();
  assert.equal(await card.share(null, 'a.png', Object.assign({ navigator: fakeNav({}).navigator }, page)), 'unsupported');
  assert.equal(page.log.clicked.length, 0);
  // 點下去的時候出錯：收掉網址，回報 unsupported
  const broken = fakePage();
  broken.document.createElement = () => ({ download: '', style: {}, click() { throw new Error('blocked'); } });
  assert.equal(await card.share(BLOB, 'a.png', Object.assign({ navigator: nav.navigator }, broken)), 'unsupported');
  assert.deepEqual(broken.log.revoked, ['blob:fake/1']);
});

test('render／blob：沒有瀏覽器（document）時是被拒絕的 Promise，不會同步丟錯', async () => {
  let p;
  assert.doesNotThrow(() => { p = card.render(mine('妹'), { document: null }); });
  await assert.rejects(p, /瀏覽器/);
  await assert.rejects(card.blob(mine('妹'), { document: null }), /瀏覽器/);
  await assert.rejects(card.render({ role: '他' }, { document: { createElement: () => ({ getContext: () => ({}) }) } }), TypeError, '資料不對：也是被拒絕的 Promise');
});

/* ---------- 審查之後補的：拉丁字母、數字、零頭、字級、連點、字型逾時、備用字型補粗 ---------- */

const T90 = '清晨的霧還沒散去，我沿著茶園的小路慢慢走上山；看見你在對面的山坡上彎著腰採茶，心裡有好多話想說，卻只敢遠遠地唱一首歌給你聽；希望風把歌聲帶過溪谷，你抬頭的時候能看見我。';
const squash = (s) => s.replace(/\s+/g, '');

test('換行：白話裡的拉丁字母一個都不少（小寫 s 不會被當成空白吃掉）', () => {
  const samples = [
    '我今天 stress 很大，boss 一直 push 我，只想去山上 sing a song，把 sadness 都唱出來。',
    '在 Instagram 上看到你的茶園；sunset 很美；我想跟你一起去 Starbucks 喝茶；然後 kiss goodbye。',
    'ssss sss ss s 茶山的清晨霧在山間飄 mississippi 想你的心就像茶樹開了花 assess 一年四季都在這裡等你。',
  ];
  for (const text of samples) {
    for (const size of [38, 40, 42]) {
      const rows = card.wrapBalanced(text, 860, (s) => card.estimate(s, { size }));
      assert.ok(rows.length >= 2, '要排成兩行以上才測得到');
      assert.equal(squash(rows.join('')), squash(text), `${size}px：${rows.join(' / ')}`);
      assert.equal(rows.join(' ').match(/s/g).length, text.match(/s/g).length, 's 的數目一樣');
    }
    for (const [name, measure] of Object.entries(MEASURERS)) {
      const L = card.layout(mine('妹', { translation: text, said: '你的回答：stress・boss・song' }), { measure });
      assert.equal(squash(texts(L, 'translation').map((it) => it.text).join('')), squash(text), name);
      assert.equal(texts(L, 'said').map((it) => it.text).join(''), '你的回答：stress・boss・song', name);
      checkLayout(L, `白話有拉丁字母／${name}`);
    }
  }
  assert.doesNotMatch(SOURCE, /replace\(\/s\+\//, '空白要寫成 \\s');
});

test('換行：數字不拆開（9.5、1,000、3:30、2026/11/29），句尾的句點、逗號照舊', () => {
  assert.deepEqual(card.units('走 1,000 步、9.5 公里、3:30 出發，2026/11/29。'), ['走', ' ', '1,000', ' ', '步、', '9.5', ' ', '公', '里、', '3:30', ' ', '出', '發，', '2026/11/29。']);
  assert.deepEqual(card.units('共 3. 再走 5,不停'), ['共', ' ', '3.', ' ', '再', '走', ' ', '5,', '不', '停'], '後面不是數字：還是標點');
  assert.deepEqual(card.units('A.B'), ['A.', 'B'], '字母中間的句點不算');
  const text = '我在 2026 年 11 月 29 日帶著 iPhone 去 Pinglin 喝了 3 杯 oolong tea；朋友說「very good」，還拍了 120 張照片（真的）；下次要走 9.5 公里的步道，再唱一首 Tâi-gí 的歌。';
  for (let maxW = 200; maxW <= 900; maxW += 7) {
    for (const fn of [card.wrap, card.wrapBalanced]) {
      const rows = fn(text, maxW, (s) => card.estimate(s, { size: 40 }));
      assert.equal(squash(rows.join('')), squash(text));
      for (const r of rows) {
        assert.doesNotMatch(r, /\d[.,:/]$/, `寬 ${maxW}：「${r}」斷在數字中間`);
        assert.doesNotMatch(r, /(^|[^0-9.])9$/, `寬 ${maxW}：「${r}」9.5 被拆開`);
      }
    }
  }
});

test('換行：白話不留零頭（行首一兩個字就遇到標點）；多一行就能每行都斷在標點後面時，多用一行', () => {
  const PAUSE = /[，。、；：！？…」』）]$/;
  /** 這幾行裡有沒有零頭：上一行不是斷在標點後面，而這一行開頭一兩個字就是標點；或這一行最後一個標點後面只剩一兩個字 */
  const stubs = (rows) => rows.filter((r, i) => {
    const head = i > 0 && !PAUSE.test(rows[i - 1]) && /^[^，。、；：！？…]{1,2}[，。、；：！？…]/.test(r);
    const tail = i < rows.length - 1 && /[，。、；：！？…][^，。、；：！？…]{1,2}$/.test(r);
    return head || tail;
  });
  // 審查時看到的：「…小路慢慢走上／山；看見你…」
  for (const text of [T90, T70, DEMO.translation, ...OPENERS.map((o) => o.translation + '。')]) {
    for (const size of [40, 42]) {
      const w = (s) => card.estimate(s, { size });
      const rows = card.wrapBalanced(text, 860, w);
      assert.deepEqual(stubs(rows), [], `${size}px：${rows.join(' / ')}`);
      assert.equal(rows.join(''), text);
      const least = card.wrap(text, 860, w).length;
      assert.ok(rows.length === least || rows.length === least + 1, `${size}px：最多比最少的行數多一行（${rows.length}／${least}）`);
      for (const r of rows) assert.ok(w(r) <= 860);
    }
  }
  // 四個分句、兩兩放不進一行：一句一行（對著四句歌詞），不把「滋潤」拆成兩行
  const four = '一大早起來去採茶；茶園裡的霧水滋潤著新芽；姑娘的歌聲又柔又細；一路唱到月亮落到山腳下。';
  const w42 = (s) => card.estimate(s, { size: 42 });
  assert.equal(card.wrap(four, 860, w42).length, 3);
  assert.deepEqual(card.wrapBalanced(four, 860, w42), ['一大早起來去採茶；', '茶園裡的霧水滋潤著新芽；', '姑娘的歌聲又柔又細；', '一路唱到月亮落到山腳下。']);
  // 沒有標點的長句：照最少的行數平均排，不會多一行
  const plain = '一大早起來去採茶茶園裡的霧水滋潤著新芽姑娘的歌聲又柔又細一路唱到月亮落到山腳下';
  const even = card.wrapBalanced(plain, 860, w42);
  assert.equal(even.length, card.wrap(plain, 860, w42).length);
  assert.ok(Math.abs(Array.from(even[0]).length - Array.from(even[1]).length) <= 2);
  // 排在圖上：不出界、不重疊
  for (const [name, measure] of Object.entries(MEASURERS)) checkLayout(card.layout(mine('妹', { translation: T90 }), { measure }), `九十個字的白話／${name}`);
});

test('字級：在手機上滿版看（1080 → 390px）不會小於頁面的下限——白話 15px、小標 12px、台羅 10.5px', () => {
  const shown = (px) => px * 390 / 1080;
  for (const [label, data] of Object.entries(CASES)) {
    const L = card.layout(data);
    const size = (kind) => texts(L, kind).map((it) => it.font.size);
    for (const s of size('translation')) assert.ok(s === 42 || s === 40, `${label}：白話 ${s}px`);
    if (size('translation').length) {
      assert.equal(new Set(size('translation')).size, 1, '白話每一行一樣大');
      assert.equal(L.sizes.translation, size('translation')[0]);
      assert.ok(shown(L.sizes.translation) >= 14.4);
    } else assert.equal(L.sizes.translation, 0);
    for (const kind of ['prev', 'label', 'footer']) for (const s of size(kind)) assert.ok(shown(s) >= 11.5, `${label}：${kind} ${s}px`);
    for (const kind of ['tailo', 'tailo-line']) for (const s of size(kind)) assert.ok(shown(s) >= 10.4, `${label}：${kind} ${s}px`);
    for (const s of size('said')) assert.ok(shown(s) >= 12, `${label}：你的回答 ${s}px`);
  }
  assert.equal(card.TAILO.min, 29);
  // 小一級能少一行才用 40px：示範的白話 42px 要三行、40px 兩行
  const demo = card.layout(mine('妹'));
  assert.equal(demo.sizes.translation, 40);
  assert.equal(texts(demo, 'translation').length, 2);
  // 藥丸包得住標籤
  const pill = demo.items.find((it) => it.kind === 'pill');
  const lab = texts(demo, 'label')[0];
  assert.ok(lab.box.x >= pill.x + 20 && right(lab.box) <= pill.x + pill.w - 20 && pill.h >= lab.font.size * 1.5);
});

test('share：分享選單還開著又按一次（連點兩下）是 cancelled，不會另外下載；關掉之後可以再分享', async () => {
  const page = fakePage();
  let finish;
  const calls = [];
  const navigator = {
    canShare: () => true,
    share(d) {
      calls.push(d);
      // 照瀏覽器的規矩：上一個還沒結束就再呼叫會被拒絕
      if (calls.length === 2) return Promise.reject(Object.assign(new Error('busy'), { name: 'InvalidStateError' }));
      return new Promise((res) => { finish = res; });
    },
  };
  const env = Object.assign({ navigator }, page);
  const first = card.share(BLOB, 'a.png', env);
  assert.equal(await card.share(BLOB, 'a.png', env), 'cancelled', '第二下');
  assert.equal(await card.share(BLOB, 'a.png', env), 'cancelled', '第三下');
  assert.equal(calls.length, 1, '選單開著的時候不再呼叫 navigator.share');
  assert.equal(page.log.clicked.length, 0, '沒有偷偷下載');
  finish();
  assert.equal(await first, 'shared');
  // 結束之後（不管成功、取消、失敗）可以再來一次
  const again = card.share(BLOB, 'a.png', env);
  assert.equal(calls.length, 2);
  assert.equal(await again, 'cancelled', '別的地方開的分享選單還沒關（InvalidStateError）：也不下載');
  assert.equal(page.log.clicked.length, 0);
  for (const reject of ['AbortError', 'NotAllowedError']) {
    const nav = fakeNav({ reject });
    const p2 = fakePage();
    const e2 = Object.assign({ navigator: nav.navigator }, p2);
    await card.share(BLOB, 'a.png', e2);
    await card.share(BLOB, 'a.png', e2);
    assert.equal(nav.calls.share.length, 2, `${reject} 之後不會卡住`);
  }
  // 不同的 navigator 互不影響
  const other = fakeNav({});
  assert.equal(await card.share(BLOB, 'a.png', Object.assign({ navigator: other.navigator }, fakePage())), 'shared');
  // 只擋剛開的那兩秒：有的瀏覽器關掉選單後 Promise 不結束，過了兩秒再按要能再開一次
  let clock = 1000;
  const stuck = { canShare: () => true, calls: 0, share() { this.calls++; return new Promise(() => {}); } };
  const e3 = Object.assign({ navigator: stuck, now: () => clock }, fakePage());
  card.share(BLOB, 'a.png', e3);
  clock += 1500;
  assert.equal(await card.share(BLOB, 'a.png', e3), 'cancelled');
  assert.equal(stuck.calls, 1);
  clock += 600;
  card.share(BLOB, 'a.png', e3);
  assert.equal(stuck.calls, 2, '過了兩秒：再開一次分享選單');
});

/* ---------- render／picture：用假的 canvas（不真的畫，只記下畫了什麼） ---------- */

const THIN = '𬦰𪜶';   // 假裝網頁字型沒有、系統的備用字型又很細的字
/**
 * 假的 document：canvas 的 2D 繪圖只記下 fillText／strokeText；measureText 用內建的估算；
 * getImageData 回一條直的墨色（THIN 裡的字 6px 寬，其他 14px 寬）——給「量筆畫粗細」用。
 * fonts(css, text) → 交給 document.fonts.load
 */
function fakeDoc(fonts) {
  const log = { fill: [], stroke: [], loads: [] };
  const doc = {
    fonts: fonts ? { load(css, text) { log.loads.push([css, text]); return fonts(css, text); } } : undefined,
    createElement(tag) {
      assert.equal(tag, 'canvas');
      let last = '';
      const ctx = {
        font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, lineJoin: '', lineCap: '', textAlign: '', textBaseline: '', globalAlpha: 1, globalCompositeOperation: '',
        fillRect() {}, strokeRect() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, quadraticCurveTo() {}, fill() {}, stroke() {},
        save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, setLineDash() {}, putImageData() {}, createPattern: () => null,
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        measureText(t) { return { width: card.estimate(t, { size: parseFloat(/(\d+(?:\.\d+)?)px/.exec(this.font)[1]) }) }; },
        fillText(t, x, y) { last = t; log.fill.push({ text: t, x, y, font: this.font }); },
        strokeText(t, x, y) { log.stroke.push({ text: t, x, y, lw: this.lineWidth, style: this.strokeStyle, font: this.font }); },
        getImageData(x, y, w, h) {
          const data = new Uint8ClampedArray(w * h * 4);
          const bar = THIN.includes(last) ? 6 : 14;
          for (let yy = 40; yy < 140; yy++) for (let xx = 100; xx < 100 + bar; xx++) data[(yy * w + xx) * 4 + 3] = 255;
          return { data };
        },
      };
      const cv = { width: 0, height: 0, getContext: () => ctx, toBlob(cb, type) { cb({ type, size: cv.width * cv.height }); } };
      return cv;
    },
  };
  return { doc, log };
}
const covered = (css, text) => Promise.resolve(Array.from(text).some((c) => THIN.includes(c)) && Array.from(text).length === 1 ? [] : [{ family: 'x' }]);

test('picture：回傳 { blob, width, height, fontsReady }；blob() 只回圖；字型逾時或載入失敗 fontsReady 是 false', async () => {
  assert.equal(typeof card.picture, 'function');
  const { doc, log } = fakeDoc(covered);
  const p = await card.picture(mine('妹'), { document: doc });
  assert.deepEqual(Object.keys(p).sort(), ['blob', 'fontsReady', 'height', 'width']);
  assert.equal(p.width, 1080);
  assert.equal(p.height, card.layout(mine('妹')).height, '假的 canvas 用同一個估算量字：和 layout() 一樣高');
  assert.equal(p.blob.type, 'image/png');
  assert.equal(p.fontsReady, true);
  assert.ok(log.fill.some((f) => f.text === '雲') && log.fill.some((f) => f.text === '你的回答：焦慮・一起去看海・茶'), '真的照 layout 畫了字');
  assert.ok(log.loads.length >= 4, '先等字型');
  const b = await card.blob(mine('妹'), { document: doc });
  assert.equal(b.type, 'image/png');
  // 字型一直載不到：到時限就用備用字型畫，並且說出來
  const slow = fakeDoc(() => new Promise(() => {}));
  const t0 = Date.now();
  const late = await card.picture(mine('哥'), { document: slow.doc, fontTimeout: 30 });
  assert.equal(late.fontsReady, false);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(slow.log.stroke.length, 0);
  // 字型載入失敗（被拒絕、同步丟錯）、沒有 document.fonts：照樣畫得出來，fontsReady 是 false，也不補粗
  for (const fonts of [() => Promise.reject(new Error('offline')), () => { throw new Error('bad font'); }, null]) {
    const broken = fakeDoc(fonts);
    const got = await card.picture(mine('哥'), { document: broken.doc });
    assert.equal(got.fontsReady, false);
    assert.equal(got.blob.type, 'image/png');
    assert.equal(broken.log.stroke.length, 0);
  }
  // 只有「問某一個字有沒有」的那一次失敗：不算字型沒載到，那個字也不當成缺字
  const flaky = fakeDoc((css, text) => (text === '雲' ? Promise.reject(new Error('x')) : Promise.resolve([{}])));
  const cv = await card.render(mine('妹'), { document: flaky.doc });
  assert.equal(cv.meetCard.fontsReady, true);
  assert.deepEqual(cv.meetCard.missing, []);
  await assert.rejects(card.picture(mine('妹'), { document: null }), /瀏覽器/);
});

test('render：網頁字型沒有的大字（𬦰、𪜶）用備用字型畫出來太細時，描一圈同色的邊補粗；其他字不動', async () => {
  const lines = [S('𪜶𤆬阮去𬦰茶山', 'in tshuā gún khì peh tê suann'), S('阿君𠢕唱閣𠢕彈', 'a kun gâu tshiùnn koh gâu tuânn'),
    S('欲去𨑨迌毋敢講', 'beh khì tshit thô m̄ kánn kóng'), S('予你𬦰嶺免停跤', 'hōo lí peh niá bián thîng kha')];
  const data = mine('妹', { lines });
  const { doc, log } = fakeDoc(covered);
  const cv = await card.render(data, { document: doc });
  assert.deepEqual(cv.meetCard.missing.slice().sort(), ['𪜶', '𬦰'].sort());
  assert.equal(cv.meetCard.fontsReady, true);
  assert.deepEqual(log.stroke.map((s) => s.text), ['𪜶', '𬦰', '𬦰'], '只有那幾個字描邊（𬦰 出現兩次）');
  const han = cv.meetCard.layout.sizes.han;
  for (const s of log.stroke) {
    assert.ok(s.lw > 0 && s.lw <= han * 0.03 + 0.05, `描邊 ${s.lw}px：最多 0.03em`);
    assert.equal(s.style, '#3B3220', '和字同色');
    const filled = log.fill.filter((f) => f.text === s.text && f.x === s.x && f.y === s.y);
    assert.equal(filled.length, 1, '描在同一個位置');
  }
  // 一個字一個字問字型有沒有這個字
  for (const c of ['𪜶', '𬦰', '阮']) assert.ok(log.loads.some(([css, text]) => text === c && /^900 /.test(css) && /Noto Serif TC/.test(css)), c);
  // 備用字型本來就夠粗（量出來和其他字一樣）：不補
  const same = fakeDoc((css, text) => Promise.resolve(text === '阮' ? [] : [{}]));
  const cv2 = await card.render(data, { document: same.doc });
  assert.deepEqual(cv2.meetCard.missing, ['阮']);
  assert.equal(same.log.stroke.length, 0);
  // 頁面根本沒有載這個字型（每個字都回空的）：整張都是備用字型，不補
  const none = fakeDoc(() => Promise.resolve([]));
  const cv3 = await card.render(data, { document: none.doc });
  assert.deepEqual(cv3.meetCard.missing, []);
  assert.equal(none.log.stroke.length, 0);
  // 都有：不補；layout() 本身不帶 bold（補粗是畫的時候才決定的）
  const all = fakeDoc(() => Promise.resolve([{}]));
  await card.render(data, { document: all.doc });
  assert.equal(all.log.stroke.length, 0);
  assert.ok(card.layout(data).items.every((it) => it.bold === undefined));
});
