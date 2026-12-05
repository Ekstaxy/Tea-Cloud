#!/usr/bin/env node
/*
 * 投影端右半邊海報「有沒有字被截掉」的檢查台（只量、不改 stage.html）。
 * 2026-12-06 使用者：「幫我多做幾次測試 可能 10次 確認主畫面的右邊註釋完全呈現，然後底下用到什麼字不要被截掉」。
 *
 * 用法（在 tea-song 裡）：
 *   node tools/stage-fit-check.js [--port 5191] [--central 檔案.json | --live]
 *     開一台只聽 127.0.0.1 的小伺服器（不跑 build-site、不碰 .env、不打 Anthropic）：
 *       /stage?half=right&black=70&every=0&fit=<case>&still=1   真的 stage.html（照 build-site 的方式包成網頁，最前面插一段 shim），
 *                                                              shim 攔下 fetch('/api/central')，回這個 case 的歌（時間換成「剛剛」），
 *                                                              window.__fitReady() 等歌排好、字型載好；window.__fitCheck() 量
 *       /__fit/?set=main&c=3      一頁跑完整組：每一回合開一個 iframe（iframe 的大小就是投影的解析度，vh、vw 照它算），
 *                                 量完列成表；window.__fitResults 是全部結果、window.__fitDone 跑完是 true。
 *                                 set：main｜more（Windows 縮放、WXGA／XGA 投影機、沒全螢幕）｜extras（QR code、毛筆字大小、動畫照跑）｜quick；
 *                                 （2026-12-06 診斷時另有 -fix 組，量之前先換成建議的排法；那個排法已經做進 stage.html 的 fitHalf，就拿掉了）
 *     每個 iframe 的 localStorage（xb:…）各自放在記憶體：不然上一回合的歌會留在壺裡，新採的詞、輪流的歌都會被前面的 case 影響。
 *     等字型載完、stage.html 照新字型重排（refit）過才量；25 秒還沒排好就重跑一次，再不行那一格標「?」
 *       /__fit/cases、/__fit/runs?set=…、/__fit/case/<id>   JSON
 *     --live：開伺服器時讀一次公開的 GET https://tea-song.vercel.app/api/central（只讀），目前的歌和輪流的舊歌各當一個 case；
 *     --central：改讀存好的同一種 JSON（離線重跑）。都沒給就只有示範的歌和人造的極端 case。
 *   node tools/stage-fit-check.js --list [--central …]   只列 case 和回合數
 *   跑完一組，頁面把結果 POST 回伺服器：存成 --out 資料夾（預設系統暫存）裡的 stage-fit-<set>.json，終端機印出表（代號見 cellCode）；
 *   node tools/stage-fit-check.js --report stage-fit-main.json   再印一次那張表
 *
 * 量什麼（collect 在頁面裡量，analyze 是純函式，test/stage-fit.test.js 測它）：
 *   歌紙上每一段字（歌名、時間、第幾泡、每一格的漢字和台羅、整句台羅、「來自觀眾」「新採的詞」標籤、翻譯、參考、新採的詞、來自觀眾的詞）
 *   用 Range.getClientRects 取每一行字的框，看它有沒有超出：每一層 overflow 不是 visible 的祖先（翻譯自己的 line-clamp、.song-area、.stage）、
 *   畫面（innerWidth × innerHeight）、米白紙的 clip-path 多邊形；有沒有被蓋到：寫歌中的紙條（.conjure）、「按 F 全螢幕」、縮在角落的茶壺、
 *   QR code、左邊的影片／毛筆字／葉子區；台羅彼此有沒有疊在一起、標籤有沒有壓到歌名。另外記 --fit、各段字級、翻譯幾行、參考區幾行。
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DAY = 86400000;

// ---------- 投影的解析度、黑色寬度（後台的範圍 30–70，預設 50；正式站目前 70） ----------
const VIEWPORTS = [
  { w: 1920, h: 1080, label: '1080p 投影' },
  { w: 1280, h: 720, label: '720p' },
  { w: 1366, h: 768, label: '筆電' },
  { w: 1600, h: 900, label: '1600×900' },
  { w: 1280, h: 1024, label: '5:4' },
];
const WIDE = [{ w: 1920, h: 1200, label: '16:10' }, { w: 2000, h: 1250, label: '16:10 使用者截圖' }];
// 常見的另外幾種：Windows 縮放 125 %（1080p 筆電 → 1536×864）、WXGA／XGA 投影機、瀏覽器沒按 F 全螢幕（1080p 扣掉分頁和網址列）
const MORE = [
  { w: 1536, h: 864, label: '1080p 縮放 125 %' },
  { w: 1280, h: 800, label: 'WXGA 投影機' },
  { w: 1024, h: 768, label: 'XGA 投影機' },
  { w: 1920, h: 960, label: '1080p 沒全螢幕' },
];
const BLACKS = [30, 50, 70];

// ---------- case ----------
const L = (han, tailo) => ({ han, tailo });

/** stage.html 示範模式（demoApi）的三首歌：照原始碼拿，示範改了這裡跟著變 */
function demoSongs(stageSrc) {
  const a = stageSrc.indexOf('const SONGS = [', stageSrc.indexOf('function demoApi('));
  const b = stageSrc.indexOf('\n    ];', a);
  if (a < 0 || b < 0) return [];
  // eslint-disable-next-line no-new-func
  return new Function('L', 'return ' + stageSrc.slice(a + 'const SONGS = '.length, b + 6) + ';')(L);
}

// 人造的極端 case：照 lib/spirit 的上限
//   一句 7 個字（lib/spirit/check.js LINE_CHARS；實驗室的襯字放寬最多 9 個：PADDING_MAX）
//   觀眾詞 10–14 個（CENTRAL_MIN_USED／CENTRAL_MAX_USED），每個都要原樣出現在歌詞裡；後台給的詞最多 4 個字（STAFF_WORD_MAX_CHARS）
//   歌名 4–7 個漢字（prompt.js 的要求，沒有硬檢查）；翻譯「一句對一句，用；隔開，每句簡短」（沒有字數上限）
//   參考的老歌歌名：data.json 最長的約 11 個字（含台羅，例如「看牛--ê 抾柴--ê 相褒」）
const LINES_14 = [
  L('透早挽茶去茶山', 'thàu tsá bán tê khì tê suann'),
  L('山頂茶園霧水青', 'suann tíng tê hn̂g bū tsuí tshenn'),
  L('月娘光光照阿君', 'gue̍h niû kng kng tsiò a kun'),
  L('茶山相褒唱歸暝', 'tê suann sio po tshiùnn kui mê'),
];
const WORDS_14 = ['透早挽茶', '山頂茶園', '月娘光光', '茶山相褒', '茶山', '霧水', '阿君', '歸暝', '透早', '挽茶', '山頂', '茶園', '月娘', '相褒'];
const TR_REAL = '一大早起來去茶山採茶；山頂的茶園霧氣濕潤，一片青翠；月亮明亮地照著心上人；在茶山上你一句我一句對唱，唱了一整夜。';
const TR_LONG = '一大清早天還沒亮，我就起床背著竹簍上山去採茶，一路走到茶山上；' +
  '山頂那片茶園被早晨的霧水打濕了，放眼望去每一株茶樹都青翠得發亮；' +
  '到了晚上月亮又圓又亮，靜靜地照在我心上人的身上，讓我看得捨不得移開眼睛；' +
  '我們就在茶山上你一句我一句地對唱相褒，歡歡喜喜地一直唱到天快亮了才回家。';
const TR_HUGE = TR_LONG + '這首歌是觀眾送上茶山的詞泡成的，每一個詞都有人親手寫下；' +
  '有人寫了透早、有人寫了月娘，也有人寫了霧水和阿君，大家的詞合在一起，就成了今晚這一壺最香的茶歌，' +
  '希望聽歌的人也能想起自己心裡的那座茶山、那一片月光，還有那個一起唱歌的人。';
const LONG_SYL = [
  L('唱想喘成看情汗', 'tshiùnn siūnn tshuánn tsiânn khuànn tsîng kuānn'),
  L('賤城淺掌燦泉床', 'tsiānn siânn tshián tsiúnn tshàn tsuânn tshn̂g'),
  L('雙窗獎醬長腸鄉', 'siang thang tsióng tsiùnn tn̂g tn̂g hiunn'),
  L('想像傷心轉廣東', 'siūnn tshiūnn siong sim tńg kńg tang'),
];
const NINE = [
  L('透早挽茶來去茶山頂', 'thàu tsá bán tê lâi khì tê suann tíng'),
  L('山頂茶園霧水青青青', 'suann tíng tê hn̂g bū tsuí tshenn tshenn tshenn'),
  L('月娘光光照阿君歸暝', 'gue̍h niû kng kng tsiò a kun kui mê'),
  L('茶山相褒唱歌唱歸暝', 'tê suann sio po tshiùnn kua tshiùnn kui mê'),
];
const MISALIGNED = LINES_14.map((l) => L(l.han, l.tailo + ' --ê ah--neh tshiùnn--khí-lâi'));
const ONE_CHAR = ['透', '早', '挽', '茶', '山', '頂', '園', '霧', '水', '青', '月', '娘', '君', '暝'];

function synthetic() {
  const base = (o) => Object.assign({
    song: { title: '茶山相褒月娘光', lines: LINES_14, translation: TR_REAL, rhymePattern: 'AAAA', rhymingLines: [1, 2, 3, 4] },
    wordsUsed: WORDS_14,
    reference: { id: 'syn', title: '看牛--ê 抾柴--ê 相褒' },
  }, o);
  const song = (o) => Object.assign({}, base().song, o);
  return [
    { id: 'syn-14words', label: '14 個觀眾詞（4 個 4 字詞）＋新採的詞 5 個', central: base() },
    { id: 'syn-14old', label: '14 個觀眾詞，都不是新採的（一整行綠色）', central: base(), fresh: false },
    { id: 'syn-longtr', label: '長翻譯（約 125 字）＋14 詞', central: base({ song: song({ translation: TR_LONG }) }) },
    { id: 'syn-hugetr', label: '超長翻譯（約 220 字，超過精靈平常寫的）＋14 詞', central: base({ song: song({ translation: TR_HUGE }) }) },
    { id: 'syn-tailo', label: '每個音節都很長的台羅', central: base({ song: song({ lines: LONG_SYL }), wordsUsed: ['唱', '想', '情', '汗', '雙', '窗', '傷心', '廣東', '長', '鄉'] }) },
    { id: 'syn-tlline', label: '舊紀錄：台羅音節數對不上（整句台羅一行）', central: base({ song: song({ lines: MISALIGNED }) }) },
    { id: 'syn-9char', label: '一句 9 個字（實驗室的襯字放寬）', central: base({ song: song({ lines: NINE }) }) },
    { id: 'syn-title', label: '歌名 12 個字', central: base({ song: song({ title: '透早挽茶月娘光光照阿君歸' }) }) },
    { id: 'syn-aabb', label: '前二後二（AABB，綠圈）＋長翻譯', central: base({ song: song({ rhymePattern: 'AABB', translation: TR_LONG }) }) },
    { id: 'syn-onechar', label: '14 個一個字的觀眾詞（滿滿的螢光筆）', central: base({ wordsUsed: ONE_CHAR }) },
    { id: 'syn-gen', label: '精靈正在寫下一首（右下角紙條）＋14 詞', central: base({ song: song({ translation: TR_LONG }) }), generating: true },
    { id: 'syn-worst', label: '最壞：9 字句＋長台羅＋12 字歌名＋超長翻譯＋14 詞', central: base({ song: song({ title: '透早挽茶月娘光光照阿君歸', lines: NINE, translation: TR_HUGE }) }) },
  ];
}

/** 公開 /api/central 的回應 → 每一首一個 case（那一首當目前的歌，比它舊的當輪流的舊歌：新採的詞照實際算） */
function liveCases(central) {
  if (!central) return [];
  const all = [central, ...(central.recent || [])].filter((c) => c && c.song && Array.isArray(c.song.lines));
  return all.map((c, i) => ({
    id: 'live-' + (i + 1),
    label: `正式站第 ${i + 1} 首〈${c.song.title}〉`,
    central: { song: c.song, wordsUsed: c.wordsUsed || [], reference: c.reference || null },
    recent: all.slice(i + 1).map((r) => ({ song: r.song, wordsUsed: r.wordsUsed || [], reference: r.reference || null })),
  }));
}

function buildCases(o) {
  const stageSrc = (o && o.stageSrc) || fs.readFileSync(path.join(ROOT, 'stage.html'), 'utf8');
  const demo = demoSongs(stageSrc).map((s, i, all) => ({
    id: 'demo-' + (i + 1), label: `示範第 ${i + 1} 首〈${s.song.title}〉`, central: s, recent: all.slice(0, i).reverse(),
  }));
  return [...liveCases(o && o.central), ...demo, ...synthetic()];
}

/** 一組回合：set = main（全部 case × 5 種解析度 × 黑 30/50/70，再加 16:10 黑 70）｜more（全部 case × MORE × 黑 50/70）｜extras（QR code、毛筆字大小、動畫照跑）｜quick */
function runsFor(set, cases) {
  const runs = [];
  const add = (c, v, black, extra) => runs.push(Object.assign({ caseId: c.id, w: v.w, h: v.h, black }, extra || {}));
  if (set === 'quick') {
    for (const c of cases) add(c, VIEWPORTS[0], 70);
    return runs;
  }
  if (set === 'more') {
    for (const c of cases) for (const v of MORE) for (const b of [50, 70]) add(c, v, b);
    return runs;
  }
  if (set === 'extras') {
    const pick = cases.filter((c) => /^(live-1|syn-14words|syn-hugetr|syn-gen|syn-worst)$/.test(c.id));
    for (const c of pick) {
      add(c, VIEWPORTS[0], 70, { qr: 1, qrsize: 2 });
      add(c, VIEWPORTS[1], 30, { qr: 1, qrsize: 2 });
      add(c, VIEWPORTS[0], 70, { brush: 1.5 });
      add(c, VIEWPORTS[1], 50, { brush: 0.5 });
      add(c, VIEWPORTS[0], 70, { still: 0 });
      add(c, VIEWPORTS[1], 70, { still: 0 });
    }
    return runs;
  }
  for (const c of cases) {
    for (const v of VIEWPORTS) for (const b of BLACKS) add(c, v, b);
    for (const v of WIDE) add(c, v, 70);
  }
  return runs;
}

// ---------- 頁面裡量（瀏覽器跑；不能用外面的變數） ----------
/* istanbul ignore next */
function collect() {
  const box = document.querySelector('#song');
  const area = box && box.parentElement;
  const out = { vw: innerWidth, vh: innerHeight, ready: Boolean(box && box.querySelector('.lines')), fonts: document.fonts ? document.fonts.status : 'n/a' };
  if (!out.ready) return out;
  const R = (r) => ({ l: +r.left.toFixed(1), t: +r.top.toFixed(1), r: +r.right.toFixed(1), b: +r.bottom.toFixed(1) });
  const cs = (n) => getComputedStyle(n);
  const label = (n) => (n.id ? '#' + n.id : n.tagName.toLowerCase() + (n.classList.length ? '.' + Array.from(n.classList).join('.') : ''));
  const shown = (n) => {
    for (let x = n; x && x.nodeType === 1; x = x.parentElement) {
      const s = cs(x);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.05) return false;
    }
    return true;
  };
  // 這個元素自己和每一層會剪掉內容的祖先（overflow 不是 visible、或 contain 有 paint；翻譯自己的 line-clamp 也是）：剪的範圍是 padding box
  const clipsOf = (n) => {
    const list = [];
    for (let x = n; x && x !== document.documentElement; x = x.parentElement) {
      const s = cs(x);
      if (s.overflowX === 'visible' && s.overflowY === 'visible' && !/paint|strict|content/.test(s.contain)) continue;
      const r = x.getBoundingClientRect();
      const l = r.left + x.clientLeft, t = r.top + x.clientTop;
      list.push({ name: label(x), l: +l.toFixed(1), t: +t.toFixed(1), r: +(l + x.clientWidth).toFixed(1), b: +(t + x.clientHeight).toFixed(1) });
    }
    return list;
  };
  const textRects = (n) => {
    const rects = [];
    const walk = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (!t.nodeValue.trim()) continue;
      const rg = document.createRange();
      rg.selectNodeContents(t);
      for (const r of rg.getClientRects()) if (r.width > 0.5 && r.height > 0.5) rects.push(R(r));
    }
    return rects;
  };
  const SEL = [
    ['title', '.song-title'], ['time', '.song-time'], ['seal', '.seal'], ['brews', '.brews li'],
    ['han', '.cell .han'], ['tailo', '.cell .tl'], ['tl-line', '.tl-line'], ['tag', '.aud-tag:not(.clash)'],
    ['translation', '.notes .translation'], ['ref', '.meta .ref'], ['fresh', '.meta .used.fresh'], ['used', '.meta .used:not(.fresh)'],
  ];
  out.items = [];
  for (const [kind, sel] of SEL) {
    box.querySelectorAll(sel).forEach((n, i) => {
      if (!shown(n)) return;
      const li = n.closest('.line');
      const line = li ? Array.from(li.parentElement.children).indexOf(li) + 1 : 0;
      out.items.push({ kind, i, line, text: n.textContent.trim().slice(0, 24), rects: textRects(n), clips: clipsOf(n) });
    });
  }
  const tr = box.querySelector('.notes .translation');
  const meta = box.querySelector('.notes .meta');
  const px = (n) => (n ? parseFloat(cs(n).fontSize) : 0);
  const tops = (n) => (n ? new Set(textRects(n).map((r) => Math.round(r.t))).size : 0);
  out.tr = tr ? { scrollH: tr.scrollHeight, clientH: tr.clientHeight, lineH: parseFloat(cs(tr).lineHeight) || 0 } : null;
  out.box = { offsetH: box.offsetHeight, scrollW: box.scrollWidth };
  out.area = { clientH: area.clientHeight, clientW: area.clientWidth, rect: R(area.getBoundingClientRect()) };
  const han = box.querySelector('.cell .han');
  out.metrics = {
    fit: box.style.getPropertyValue('--fit') || '1', tr: box.style.getPropertyValue('--tr') || '1', trLines: box.style.getPropertyValue('--tr-lines') || 'all',
    mode: ['wide', 'tight', 'tiny'].filter((c) => box.classList.contains(c)).join(' ') || 'narrow',   // fitHalf 用了哪一種排法
    hanPx: px(han), tlPx: px(box.querySelector('.cell .tl')), trPx: px(tr), metaPx: px(meta),
    trRows: tops(tr), metaRows: tops(meta),
    gapTrMeta: tr && meta ? +(meta.getBoundingClientRect().top - tr.getBoundingClientRect().bottom).toFixed(1) : null,
    gapBelowMeta: meta ? +(area.getBoundingClientRect().bottom - meta.getBoundingClientRect().bottom).toFixed(1) : null,
    calm: Boolean(document.querySelector('#stage.calm')), potUp: Boolean(document.querySelector('#stage.pot-up')),
    conjure: Boolean(document.querySelector('#conjure.on')),
    title: (box.querySelector('.song-title') || {}).textContent || '',
  };
  // 米白紙的形狀（.sheet-paper 的 clip-path，和 stage.html 的一樣；vh 照這個畫面算）
  const paper = document.querySelector('.sheet-paper');
  if (paper) {
    const p = paper.getBoundingClientRect(), vh = innerHeight / 100;
    const W = p.width, H = p.height;
    out.paper = [[2.6 * vh, 0], [W - 4.4 * vh, 0], [W, 3.2 * vh], [W, H - 2.2 * vh], [W - 3 * vh, H], [1.8 * vh, H], [0, H - 4.2 * vh], [0, 2.2 * vh]]
      .map(([x, y]) => [+(p.left + x).toFixed(1), +(p.top + y).toFixed(1)]);
    out.paperShown = shown(paper);
  }
  // 可能蓋在歌紙上的東西
  const OVER = [
    ['紙條（寫歌中）', '#conjure.on .conjure-text'], ['按 F 全螢幕', '.hint'], ['連線狀態', '#conn'],
    ['角落的茶壺', '#pot'], ['QR code', '.qrcard'], ['左邊的影片', '.film.on'], ['毛筆字', '.brush'],
    ['葉子區', '.leafbed'], ['茶山背景', '.leafhill'],
  ];
  out.overlays = [];
  for (const [name, sel] of OVER) {
    const n = document.querySelector(sel);
    if (!n || n.hidden || !shown(n)) continue;
    const r = n.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    out.overlays.push(Object.assign({ name }, R(r)));
  }
  return out;
}

// ---------- 純計算：量到的位置 → 問題（Node 測試、頁面裡都用這一份） ----------
function analyze(m, opt) {
  const tol = (opt && opt.tol) || 0.75;
  const issues = [];
  const add = (kind, what, by, px) => {
    const key = kind + '|' + what + '|' + by;
    const old = issues.find((x) => x.key === key);
    if (old) old.px = Math.max(old.px, px);
    else issues.push({ key, kind, what, by, px });
  };
  if (!m || !m.ready) return [{ key: 'not-ready', kind: 'not-ready', what: '歌沒有排出來', by: '', px: 0 }];
  const name = (it) => it.kind + (it.line ? ` 第${it.line}句` : '') + (it.kind === 'brews' || it.kind === 'tag' ? `「${it.text}」` : '');
  const inPoly = (poly, x, y) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const distOut = (poly, x, y) => {
    let d = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [x1, y1] = poly[j], [x2, y2] = poly[i];
      const dx = x2 - x1, dy = y2 - y1, len = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len));
      d = Math.min(d, Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)));
    }
    return d;
  };
  const inter = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
  const overlapW = (a, b) => Math.min(Math.min(a.r, b.r) - Math.max(a.l, b.l), Math.min(a.b, b.b) - Math.max(a.t, b.t));
  const view = { name: '畫面', l: 0, t: 0, r: m.vw, b: m.vh };
  for (const it of m.items || []) {
    for (const r0 of it.rects) {
      // 由內往外一層一層剪：整行都在某一層外面就是被那一層藏起來（再外面的不算），切到一部分就記下來、剩下看得到的再給外面那一層看
      let r = r0, gone = false;
      for (const c of [...(it.clips || []), view]) {
        const o = Math.max(c.t - r.t, r.b - c.b, c.l - r.l, r.r - c.r);
        if (o <= tol) continue;
        const dir = [['上', c.t - r.t], ['下', r.b - c.b], ['左', c.l - r.l], ['右', r.r - c.r]].filter(([, v]) => v > tol).map(([d]) => d).join('');
        if (r.b <= c.t || r.t >= c.b || r.r <= c.l || r.l >= c.r) {
          add('hidden', name(it), `${c.name}（${dir}）`, +o.toFixed(1));
          gone = true;
          break;
        }
        add('clipped', name(it), `${c.name}（${dir}）`, +o.toFixed(1));
        r = { l: Math.max(r.l, c.l), t: Math.max(r.t, c.t), r: Math.min(r.r, c.r), b: Math.min(r.b, c.b) };
      }
      if (gone) continue;
      if (m.paper && m.paperShown !== false) {
        let worst = 0;
        for (const [x, y] of [[r.l, r.t], [r.r, r.t], [r.l, r.b], [r.r, r.b]]) {
          if (!inPoly(m.paper, x, y)) worst = Math.max(worst, distOut(m.paper, x, y));
        }
        if (worst > tol) add('off-paper', name(it), '米白紙外', +worst.toFixed(1));
      }
      for (const ov of m.overlays || []) {
        if (inter(r, ov) > 0 && overlapW(r, ov) > tol) add('covered', name(it), ov.name, +overlapW(r, ov).toFixed(1));
      }
    }
  }
  // 台羅彼此疊在一起（同一句相鄰的兩格）；標籤壓到歌名、時間、第幾泡
  const byLine = new Map();
  for (const it of m.items || []) if (it.kind === 'tailo' && it.rects[0]) {
    if (!byLine.has(it.line)) byLine.set(it.line, []);
    byLine.get(it.line).push(it.rects[0]);
  }
  for (const [line, rs] of byLine) {
    rs.sort((a, b) => a.l - b.l);
    for (let k = 1; k < rs.length; k++) {
      const o = rs[k - 1].r - rs[k].l;
      if (o > tol) add('overlap', `tailo 第${line}句`, '相鄰的台羅', +o.toFixed(1));
    }
  }
  const heads = (m.items || []).filter((it) => /^(title|time|brews|seal)$/.test(it.kind));
  for (const tag of (m.items || []).filter((it) => it.kind === 'tag')) {
    for (const r of tag.rects) for (const h of heads) for (const hr of h.rects) {
      if (inter(r, hr) > 0 && overlapW(r, hr) > tol) add('overlap', name(tag), h.kind, +overlapW(r, hr).toFixed(1));
    }
  }
  if (m.tr && m.tr.scrollH > m.tr.clientH + 1) add('clamped', 'translation', '翻譯的行數上限（-webkit-line-clamp）', m.tr.scrollH - m.tr.clientH);
  if (m.box && m.area && m.box.offsetH > m.area.clientH + 1) add('taller', '#song', '.song-area 的高度', m.box.offsetH - m.area.clientH);
  return issues.map(({ key, ...x }) => x);
}

// ---------- 結果 → 一格一個代號的表（列：case；欄：解析度/黑色寬度） ----------
// .＝沒問題；u＋px＝最下面「來自觀眾的詞」（或新採的詞）那一行被歌區切掉一部分；U＋px＝整行被藏起來；r＝參考那一行也被切到；
// t＋px＝翻譯被行數上限截掉（後面接「…」，px 是藏起來的高度）；x＝翻譯被歌區切到；g＝「來自觀眾／新採的詞」標籤超出歌區左右；
// o＝相鄰的台羅疊在一起或標籤壓到歌名；c＝被別的東西蓋到或超出米白紙；h＝歌比歌區高但字都看得到；?＝沒等到排好或量到別首歌
// 第幾泡的圖章（seal）轉了 6 度，量到的框會多出 1–2 px，不算
function cellCode(issues, ready) {
  const iss = (issues || []).filter((i) => i.what !== 'seal');
  const f = (pred) => iss.filter(pred);
  const max = (l) => Math.round(Math.max(...l.map((i) => i.px)));
  let code = '';
  const usedHid = f((i) => /^(used|fresh)$/.test(i.what) && i.kind === 'hidden');
  const usedClip = f((i) => /^(used|fresh)$/.test(i.what) && i.kind === 'clipped');
  if (usedHid.length) code += 'U' + max(usedHid);
  else if (usedClip.length) code += 'u' + max(usedClip);
  if (f((i) => i.what === 'ref' && i.kind !== 'overlap').length) code += 'r';
  if (f((i) => i.kind === 'clamped').length) code += 't' + max(f((i) => i.kind === 'clamped'));
  if (f((i) => i.what === 'translation' && i.kind === 'clipped').length) code += 'x';
  if (f((i) => i.what.startsWith('tag') && i.kind !== 'overlap').length) code += 'g';
  if (f((i) => i.kind === 'overlap').length) code += 'o';
  if (f((i) => i.kind === 'covered' || i.kind === 'off-paper').length) code += 'c';
  if (f((i) => i.kind === 'wrong-song' || i.kind === 'not-ready' || i.kind === 'error').length || ready === false) code += '?';
  if (!code && f((i) => i.kind === 'taller').length) code = 'h';
  return code || '.';
}
function summarize(results) {
  const cols = [], rows = new Map();
  for (const r of results || []) {
    if (!r) continue;
    const col = `${r.w}x${r.h}/${r.black}${r.qr ? ' QR' : ''}${r.brush ? ' 筆' + r.brush : ''}${r.still === 0 ? ' 動畫' : ''}`;
    if (!cols.includes(col)) cols.push(col);
    if (!rows.has(r.caseId)) rows.set(r.caseId, {});
    rows.get(r.caseId)[col] = cellCode(r.issues, r.ready);
  }
  const w = Math.max(4, ...[...rows.keys()].map((k) => k.length));
  const cw = cols.map((c) => Math.max(c.length, ...[...rows.values()].map((v) => (v[c] || '-').length)));
  const line = (a, b) => a.padEnd(w) + ' | ' + b.map((x, i) => x.padEnd(cw[i])).join(' | ');
  return [line('case', cols), ...[...rows].map(([k, v]) => line(k, cols.map((c) => v[c] || '-')))].join('\n');
}

// ---------- 頁面最前面的 shim（攔 /api/central、等歌排好、量） ----------
function shimSource() {
  return `(function () {
  'use strict';
  var p = new URLSearchParams(location.search);
  var id = p.get('fit');
  if (!id) return;
  // 投影端記在 localStorage 的東西（xb:…：各壺的歌 xb:stage:pots、QR code、毛筆字大小、版面…）每個 iframe 各用一份、只放在記憶體：
  // 同一個網址的 iframe 共用 localStorage，不隔開的話上一回合的歌會留在壺裡（新採的詞算法不同、30 秒後輪到別的 case 的歌）
  var mem = { 'xb:stage:qr-show': p.get('qr') === '1' ? '1' : '0', 'xb:stage:brush': p.get('brush') || '1' };
  if (p.get('qrsize')) mem['xb:stage:qr'] = p.get('qrsize');
  var SP = Storage.prototype, gi = SP.getItem, si = SP.setItem, ri = SP.removeItem;
  var mine = function (k) { return String(k).indexOf('xb:') === 0; };
  SP.getItem = function (k) { return mine(k) ? (Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null) : gi.call(this, k); };
  SP.setItem = function (k, v) { if (mine(k)) mem[k] = String(v); else si.call(this, k, v); };
  SP.removeItem = function (k) { if (mine(k)) delete mem[k]; else ri.call(this, k); };
  var x = new XMLHttpRequest();
  x.open('GET', '/__fit/case/' + encodeURIComponent(id), false);
  x.send();
  var kase = JSON.parse(x.responseText);
  var now = Date.now();
  function rec(c, age) { return { song: c.song, wordsUsed: c.wordsUsed || [], reference: c.reference || null, at: now - age }; }
  var central = rec(kase.central, 30000);
  var recent = (kase.recent || []).map(function (c, i) { return rec(c, 30000 + (i + 1) * 150000); });
  if (kase.fresh === false) recent = [rec(kase.central, 150000)].concat(recent);
  var wordsAt = kase.fresh === false ? now - 400000 : central.at - 4000;
  var words = (kase.central.wordsUsed || []).map(function (w, i) { return { han: w, tailo: '', mandarin: w, at: wordsAt - i * 500 }; });
  var snap = { song: central.song, wordsUsed: central.wordsUsed, reference: central.reference, at: central.at, recent: recent,
    words: words, total: words.length + 20, rev: 1, pending: [], generating: Boolean(kase.generating), due: false };
  var realFetch = window.fetch.bind(window);
  window.fetch = function (url, opts) {
    if (String(url).indexOf('/api/central') === 0) {
      var post = opts && String(opts.method || '').toUpperCase() === 'POST';
      var body = post ? Object.assign({ generated: false }, snap) : snap;
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
    }
    return realFetch(url, opts);
  };
  if (p.get('still') !== '0') {
    var st = document.createElement('style');
    st.textContent = '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important}';
    document.head.appendChild(st);
  }
  var collect = ${collect.toString()};
  var analyze = ${analyze.toString()};
  window.__fitCheck = function () {
    var m = collect(), issues = analyze(m);
    // 量到的要是這個 case 的歌（等太久會輪到輪流的舊歌）
    var want = kase.central.song.title ? '〈' + kase.central.song.title + '〉' : '茶壺裡的新歌';
    if (m.metrics && m.metrics.title !== want) issues.push({ kind: 'wrong-song', what: m.metrics.title, by: want, px: 0 });
    return { metrics: m.metrics || null, issues: issues, raw: m };
  };
  // 字型晚到（document.fonts 的 loadingdone）時 stage.html 過 120 毫秒再排一次（refit → fitSong）：要等那一次排完才量，
  // 不然量到的是舊字型排的版面。fitSong 每次都會動 #song 的 style（先拿掉 --fit 再設），用 MutationObserver 記最後一次排的時間。
  // 2026-12-06 起放得下的歌 fitSong 不改任何 style（拿掉本來就沒有的 --fit 不算改），MutationObserver 看不到：
  // 另外記 fitSong 第一步 removeProperty('--fit') 的時間（排版是同步的，這一輪跑完 fitSong 就排好了）
  var fontAt = 0, fitAt = 0;
  var realRemove = CSSStyleDeclaration.prototype.removeProperty;
  CSSStyleDeclaration.prototype.removeProperty = function (name) {
    if (name === '--fit') fitAt = Date.now();
    return realRemove.apply(this, arguments);
  };
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', function () { fontAt = Date.now(); });
  new MutationObserver(function () {
    var box = document.querySelector('#song');
    if (box && !box.__fitWatched) {
      box.__fitWatched = true;
      new MutationObserver(function () { fitAt = Date.now(); }).observe(box, { attributes: true, attributeFilter: ['style'] });
    }
  }).observe(document, { childList: true, subtree: true });
  window.__fitTimes = function () { return { fontAt: fontAt, fitAt: fitAt }; };
  window.__fitReady = function (timeoutMs) {
    var t0 = Date.now(), last = '';
    return new Promise(function (resolve) {
      (function poll() {
        var box = document.querySelector('#song');
        var ok = box && box.querySelector('.lines') && (!document.fonts || document.fonts.status === 'loaded') &&
          Date.now() - fontAt > 1200 && (!fontAt || fitAt >= fontAt);
        var sig = ok ? [box.style.cssText, box.offsetHeight, box.scrollWidth, document.documentElement.clientWidth].join('|') : '';
        var still = p.get('still') === '0' ? Date.now() - t0 > (parseFloat(box && box.style.getPropertyValue('--end')) || 0) * 1000 + 2500 : true;
        if (ok && sig === last && still) return resolve(true);
        last = sig;
        if (Date.now() - t0 > (timeoutMs || 20000)) return resolve(false);
        setTimeout(poll, 450);
      })();
    });
  };
})();`;
}

// ---------- 一頁跑完整組 ----------
function runnerPage() {
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>Stage fit</title>
<style>body{font:13px system-ui;margin:12px;background:#f4f1ea;color:#222}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:2px 6px;vertical-align:top}
.bad{background:#fbe3dc}.ok{color:#3b5c2d}#frames{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}.fr{overflow:hidden;border:1px solid #999;position:relative}.fr iframe{border:0;transform-origin:0 0;position:absolute;left:0;top:0}</style></head>
<body><p id="st">準備中…</p><div id="frames"></div><table><thead><tr><th>#</th><th>case</th><th>解析度</th><th>黑</th><th>其他</th><th>結果</th><th>fit / 翻譯字級 / 參考字級 / 翻譯行 / 參考行 / 參考下緣留白</th></tr></thead><tbody id="tb"></tbody></table>
<script>
(async function () {
  var q = new URLSearchParams(location.search);
  var set = q.get('set') || 'main', conc = Math.max(1, Number(q.get('c')) || 2);
  var runs = await (await fetch('/__fit/runs?set=' + set)).json();
  var only = q.get('case'); if (only) runs = runs.filter(function (r) { return r.caseId === only; });
  window.__fitResults = []; window.__fitDone = false;
  var st = document.getElementById('st'), tb = document.getElementById('tb'), frames = document.getElementById('frames');
  var next = 0, done = 0;
  function cell(tr, s, cls) { var td = document.createElement('td'); td.textContent = s; if (cls) td.className = cls; tr.appendChild(td); }
  async function one(k, again) {
    var r = runs[k];
    var u = '/stage?half=right&every=0&black=' + r.black + '&fit=' + encodeURIComponent(r.caseId) + '&still=' + (r.still === 0 ? 0 : 1) +
      (r.qr ? '&qr=1&qrsize=' + (r.qrsize || 1) : '') + (r.brush ? '&brush=' + r.brush : '');
    var s = 240 / r.w;
    var wrap = document.createElement('div'); wrap.className = 'fr'; wrap.style.width = (r.w * s) + 'px'; wrap.style.height = (r.h * s) + 'px';
    var f = document.createElement('iframe'); f.width = r.w; f.height = r.h; f.style.width = r.w + 'px'; f.style.height = r.h + 'px'; f.style.transform = 'scale(' + s + ')';
    wrap.appendChild(f); frames.appendChild(wrap);
    await new Promise(function (res) { f.onload = res; f.src = u; });
    var w = f.contentWindow, res;
    try {
      var ready = await w.__fitReady(25000);
      res = w.__fitCheck(); res.ready = ready;
    } catch (e) { res = { error: String(e), issues: [{ kind: 'error', what: String(e), by: '', px: 0 }] }; }
    // 沒等到排好（字型一直在載、一直重排）：拿掉這個 iframe 再跑一次
    if (!res.ready && !again) { frames.removeChild(wrap); return one(k, true); }
    var row = Object.assign({ k: k + 1, url: u, retried: Boolean(again) }, r, { issues: res.issues, metrics: res.metrics, ready: res.ready, vw: res.raw && res.raw.vw, vh: res.raw && res.raw.vh });
    window.__fitResults[k] = row;
    var tr = document.createElement('tr'); tr.className = res.issues.length ? 'bad' : '';
    cell(tr, String(k + 1)); cell(tr, r.caseId); cell(tr, r.w + '×' + r.h + (row.vw !== r.w || row.vh !== r.h ? ' (實際 ' + row.vw + '×' + row.vh + ')' : '')); cell(tr, r.black + '%');
    cell(tr, [r.qr ? 'QR×' + r.qrsize : '', r.brush ? '毛筆 ' + r.brush : '', r.still === 0 ? '動畫照跑' : '', row.ready ? '' : '沒等到排好'].filter(Boolean).join(' '));
    cell(tr, res.issues.length ? res.issues.map(function (i) { return i.kind + '：' + i.what + ' ← ' + i.by + ' ' + i.px + 'px'; }).join('\\n') : 'ok', res.issues.length ? '' : 'ok');
    var m = res.metrics || {};
    cell(tr, [m.fit, m.trPx + 'px', m.metaPx + 'px', m.trRows, m.metaRows, m.gapBelowMeta + 'px'].join(' / '));
    tb.appendChild(tr);
    frames.removeChild(wrap);
  }
  async function worker() { while (next < runs.length) { var k = next++; await one(k); done++; st.textContent = set + '：' + done + ' / ' + runs.length; } }
  var ws = []; for (var i = 0; i < conc; i++) ws.push(worker());
  await Promise.all(ws);
  st.textContent = set + '：' + runs.length + ' 回合跑完，有問題的 ' + window.__fitResults.filter(function (r) { return r.issues.length; }).length + ' 回合';
  window.__fitDone = true;
  // 存一份在伺服器那邊（--out 的資料夾），終端機也印出表
  try { await fetch('/__fit/results?set=' + set + (only ? '-' + only : ''), { method: 'POST', body: JSON.stringify(window.__fitResults) }); } catch (e) {}
})();
</script></body></html>`;
}

// ---------- 伺服器 ----------
const BASE_STYLE = '<style>:root{color-scheme:light}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style>';
/** 和 tools/build-site.js 的 wrap 一樣把 Artifact 格式的 stage.html 包成網頁（不寫檔），head 最前面插 shim */
function wrapStage(src) {
  const cut = src.indexOf('<style>');
  const headPart = src.slice(0, cut).split('\n').filter((l) => l.trim() && !l.includes('name="claude:')).join('\n');
  return ['<!doctype html>', '<html lang="zh-Hant">', '<head>', '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">', '<script src="/__fit/shim.js"></script>', BASE_STYLE, headPart,
    '</head>', '<body>'].join('\n') + '\n' + src.slice(cut).trimEnd() + '\n</body>\n</html>\n';
}

function serve(port, cases, outDir) {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const send = (res, code, type, body) => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;
    try {
      if (p === '/stage') return send(res, 200, 'text/html; charset=utf-8', wrapStage(fs.readFileSync(path.join(ROOT, 'stage.html'), 'utf8')));
      if (p.startsWith('/js/')) {
        const f = path.join(ROOT, 'js', path.basename(p));
        if (!fs.existsSync(f)) return send(res, 404, 'text/plain', 'not found');
        return send(res, 200, 'text/javascript; charset=utf-8', fs.readFileSync(f));
      }
      if (p === '/__fit/results' && req.method === 'POST') {
        let body = '';
        req.on('data', (d) => { body += d; });
        req.on('end', () => {
          const name = 'stage-fit-' + String(url.searchParams.get('set') || 'run').replace(/[^\w-]/g, '') + '.json';
          const file = path.join(outDir, name);
          fs.writeFileSync(file, body);
          console.log('\n' + summarize(JSON.parse(body)) + '\n存好了：' + file);
          send(res, 200, 'application/json', '{"ok":true}');
        });
        return;
      }
      if (p === '/__fit/shim.js') return send(res, 200, 'text/javascript; charset=utf-8', shimSource());
      if (p === '/__fit/' || p === '/__fit') return send(res, 200, 'text/html; charset=utf-8', runnerPage());
      if (p === '/__fit/cases') return send(res, 200, 'application/json', JSON.stringify(cases.map((c) => ({ id: c.id, label: c.label }))));
      if (p === '/__fit/runs') return send(res, 200, 'application/json', JSON.stringify(runsFor(url.searchParams.get('set') || 'main', cases)));
      const m = p.match(/^\/__fit\/case\/([\w-]+)$/);
      if (m && byId.has(m[1])) return send(res, 200, 'application/json', JSON.stringify(byId.get(m[1])));
      if (p === '/api/central') return send(res, 503, 'application/json', '{"error":"檢查台：沒有 fit 參數"}');
      return send(res, 404, 'text/plain', 'not found');
    } catch (e) {
      return send(res, 500, 'text/plain', String(e && e.stack || e));
    }
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`檢查台：http://127.0.0.1:${port}/__fit/?set=main   （more、extras、quick；&c=併行數、&case=只跑一個）`);
    console.log(`單一 case：http://127.0.0.1:${port}/stage?half=right&every=0&black=70&fit=${cases[0] && cases[0].id}&still=1 ，在主控台跑 await __fitReady(); __fitCheck()`);
    console.log(`case ${cases.length} 個：${cases.map((c) => c.id).join('、')}`);
  });
  return server;
}

async function main(argv) {
  const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  let central = null;
  if (arg('--central')) central = JSON.parse(fs.readFileSync(arg('--central'), 'utf8'));
  else if (argv.includes('--live')) {
    try {
      const r = await fetch('https://tea-song.vercel.app/api/central', { headers: { accept: 'application/json' } });
      central = await r.json();
    } catch (e) { console.error('讀不到正式站的 /api/central：' + e.message); }
  }
  const cases = buildCases({ central });
  if (argv.includes('--list')) {
    for (const c of cases) console.log(`${c.id.padEnd(14)} ${c.label}`);
    for (const s of ['main', 'more', 'extras', 'quick']) console.log(`${s}：${runsFor(s, cases).length} 回合`);
    return;
  }
  if (arg('--report')) {
    console.log(summarize(JSON.parse(fs.readFileSync(arg('--report'), 'utf8'))));
    return;
  }
  serve(Number(arg('--port') || 5191), cases, arg('--out') || require('os').tmpdir());
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { cellCode, summarize, VIEWPORTS, WIDE, MORE, BLACKS, demoSongs, synthetic, liveCases, buildCases, runsFor, analyze, collect, wrapStage, shimSource };
