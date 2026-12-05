/*
 * XB.singCard — 演唱者字卡（/sing，sing.html）：一次一首歌佔滿整個螢幕給演唱者看（歌詞、每個字下面的台羅、華語譯文、注釋），
 * 每一首也能存成和手機遊戲字卡（js/meet-card.js）同一個樣子的圖，讓演唱者放在手機裡看。
 *
 * 歌單從哪裡來：GET /api/sing → { rev, updatedAt, items: [{ key, kind: 'book'|'custom'|'stage', song }] }（工作人員在 /admin 排）。
 *   song = { title, role: '哥'|'妹'|null, lines: [{ han, tailo, join? }]（1–8 句）, translation, notes: [..], source?, at?, no? }
 *   襯字（唱的時候加上去的字）：han 用全形括號（是），tailo 用半形括號 (sī)；一個括號一個字、一個音節。
 *   join：[k, …]，第 k、k+1 個字（不算括號，算襯字）共用一個音節（和 js/meet-openers.js、js/sing-songs.js 一樣）。
 *   沒有伺服器（?demo、用 file: 或靜態伺服器開、/api/sing 掛了）就用 js/sing-songs.js 的六首（bookItems()）。
 *
 * 純函式（Node 測試得到，不碰 DOM）：
 *   parseLine(line)            → { han, tailo, text, tokens, cells: [{ col, span, chars, pad, syl, sylPad }], aligned, syl }
 *                                一個音節一格；合音那一格跨兩欄（span 2）；襯字的格子 pad、襯字的音節 sylPad。
 *                                音節數和格子數對不上（打錯、舞台的歌沒對好）：aligned false，整句台羅寫在那一句下面。
 *   parseSong(song)            → { title, role, lines, translation, notes, cols（最長那一句幾欄，至少 7） }
 *   kindLabel(item)            → 'B01' ｜ '自己的歌' ｜ '舞台生成'
 *   bookItems()                → 內建的六首（key 'book:B01'…）
 *   normaliseList(json)        → { rev, updatedAt, items } ｜ null（格式不對）；壞掉的那一首略過、book 的歌缺欄位用內建的補
 *   keyAction(event)           → 'prev'｜'next'｜'first'｜'last'｜'fullscreen'｜'save'｜'saveAll'｜null
 *   step(index, length, action)→ 新的位置（頭尾不繞回去）
 *   mergeIndex(items, key, old)→ 歌單換了之後要停在哪一首：同一首（key）還在就跟著它；被拿掉了就停在原本的位置（超過就是最後一首）
 *   startIndex(items, key)     → 打開頁面時從哪一首開始（localStorage 記的那一首；沒有就第一首）
 *   tailoFit(o)                → 台羅的字級與排法（'cells' 一排、'stagger' 上下兩排交錯、'whole' 整行），螢幕與圖共用
 *   fitScreen({ w, h, song, scale?, measure? }) → 整個螢幕的尺寸（字級、格子、下面的譯文與注釋怎麼排、估的總高）
 *   layout(entry, opts?)       → 存成圖的排版（同 meetCard.layout 的 items），entry = { key, kind, song, pos, total }
 *   filename(entry)            → '相褒歌字卡-01-透早挽茶澹露水.png'
 * 瀏覽器才用得到：
 *   render(entry, opts?)／picture(entry, opts?) → 同 meetCard.render／picture（等字型、量字、畫在 1080px 寬的 canvas、PNG）
 *   preferShare(env?)          → 手機、平板（觸控）用分享選單；電腦直接下載
 *   deliver(files, env?)       → files = [{ blob, name }]：能分享就一次分享全部，不然一張一張下載
 *                                → 'shared'｜'downloaded'｜'cancelled'｜'unsupported'
 *
 * 圖的樣子和手機字卡一樣（ART-DIRECTION.md）：茶褐底、微歪的米白標題紙條（這裡寫歌名）、右上角的茶芽、剪紙的字卡
 * （姑娘蜜桃粉、阿兄茶菁綠、沒有角色的米白）、圖釘（歌單裡第幾首）、角色、藥丸（B01／自己的歌／舞台生成）、
 * 四句（每個字下面台羅，襯字小一號、茶褐色，台羅加括號）、虛線、華語譯文、注釋、頁尾「聽！來自坪林的聲音」。
 * 圖形、剪角、等字型、紙紋都借 meetCard.parts，不另外寫一份。
 *
 * 純 ES2020、無 import/export；瀏覽器以 <script> 載入（要先載 js/meet-card.js、js/sing-songs.js），Node 以 require 載入。
 */
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;
  const MC = node ? require('./meet-card.js') : root.XB && root.XB.meetCard;
  const SS = node ? require('./sing-songs.js') : root.XB && root.XB.singSongs;
  if (!MC || !SS) throw new Error('singCard：要先載入 js/meet-card.js 與 js/sing-songs.js');

  const NAME = MC.NAME;                       // { 哥: '採茶阿兄', 妹: '採茶姑娘' }
  const KIND = { custom: '自己的歌', stage: '舞台生成' };
  const FILE_HEAD = '相褒歌字卡';
  const PAD_TL = 0.85;                        // 襯字的台羅比一般的小一點（連括號）
  const PAD_HAN = 0.6;                        // 襯字的漢字是一般的幾倍大
  const AIR = 0.34;                           // 相鄰的兩個台羅音節中間至少留幾個 em（隔遠一點，從幾公尺外才分得出是兩個音節）
  const MAX_LINES = 8;
  // 螢幕上譯文與注釋太長時（fitScreen）：字級依序縮成原本的幾倍、最小幾 px；放在下面時最多佔四句以外高度的幾成
  const FOOT_SHRINK = [0.9, 0.8, 0.72, 0.64, 0.56];
  const FOOT_MIN = 13;
  const FOOT_SHARE = 0.4;
  // 台羅音節頭尾可以帶的標點（不算音節）：照抄 lib/spirit/sing.js 的 TAILO_EDGE_RE（test/sing-page.test.js 檢查兩邊一樣）
  const TAILO_EDGE_RE = /^[,.!?;:，。！？；：、「」"']+|[,.!?;:，。！？；：、「」"']+$/gu;

  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  // ---------- 一句歌詞 → 格子 ----------
  /** 一句 → 格子。漢字：空白、標點、符號不算（同 meet.html 的 hanCells）；括號裡的是襯字。台羅：空白、連字號隔開，括號裡的是襯字的音節 */
  function parseLine(line) {
    const l = line && typeof line === 'object' ? line : {};
    const han = String(l.han == null ? '' : l.han).normalize('NFC').replace(/\s+/g, ' ').trim();
    const tailo = String(l.tailo == null ? '' : l.tailo).normalize('NFC').replace(/（/g, '(').replace(/）/g, ')').replace(/\s+/g, ' ').trim();
    const tokens = [];
    let pad = false;
    for (const c of Array.from(han)) {
      if (c === '（' || c === '(') { pad = true; continue; }
      if (c === '）' || c === ')') { pad = false; continue; }
      if (!c.trim() || /[\p{P}\p{S}]/u.test(c)) continue;
      tokens.push({ ch: c, pad: pad });
    }
    // 台羅音節頭尾的標點不算（只有標點的那一塊也不算音節）：和伺服器 lib/spirit/sing.js 的 syllablesOf（TAILO_EDGE_RE）同一條規則，
    // 不然後台收下的「tê,」「tê , tâm」「(sī),」在這裡會多算一個音節、整句對不上
    const syl = [];
    const re = /\(([^()]*)\)|[^\s()\-‐-―]+/g;
    const add = (s, padded) => { const t = s.replace(TAILO_EDGE_RE, ''); if (t) syl.push({ s: t, pad: padded }); };
    let m;
    while ((m = re.exec(tailo))) {
      if (m[1] != null) for (const s of MC.syllables(m[1])) add(s, true);
      else add(m[0], false);
    }
    // 合音：第 k、k+1 個字一格（同 meet.html 的 cellGroups）；合起來對不上音節數就照一個字一格
    const ks = new Set((Array.isArray(l.join) ? l.join : []).filter((k) => Number.isInteger(k) && k >= 0 && k < tokens.length - 1));
    const groups = [];
    for (let k = 0; k < tokens.length; k++) {
      if (ks.has(k)) { groups.push({ col: k, toks: [tokens[k], tokens[k + 1]] }); k++; } else groups.push({ col: k, toks: [tokens[k]] });
    }
    const use = groups.length === syl.length ? groups : tokens.map((t, k) => ({ col: k, toks: [t] }));
    const aligned = syl.length > 0 && use.length === syl.length;
    const cells = use.map((g, k) => ({
      col: g.col, span: g.toks.length, chars: g.toks.map((t) => t.ch), pad: g.toks.every((t) => t.pad),
      syl: aligned ? syl[k].s : '', sylPad: aligned ? syl[k].pad : false
    }));
    return {
      han: han, tailo: tailo, text: han.replace(/[（）()]/g, ''), tokens: tokens.length, cells: cells, aligned: aligned,
      syl: syl.map((x) => x.s)
    };
  }

  function cleanText(x) {
    return String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
  }

  /** 一首歌（API 或 js/sing-songs.js 的格式）→ 畫面與圖用的資料 */
  function parseSong(song) {
    const s = song && typeof song === 'object' ? song : {};
    const lines = (Array.isArray(s.lines) ? s.lines : []).slice(0, MAX_LINES).map(parseLine).filter((l) => l.tokens > 0);
    // 沒有歌名（投影幕的歌可能空著）：用第一句（不算襯字）當歌名
    const first = lines.length ? lines[0].cells.filter((c) => !c.pad).map((c) => c.chars.join('')).join('') : '';
    return {
      title: cleanText(s.title) || first || '（沒有歌名）',
      role: s.role === '哥' || s.role === '妹' ? s.role : null,
      lines: lines,
      translation: cleanText(s.translation),
      notes: (Array.isArray(s.notes) ? s.notes : []).map(cleanText).filter(Boolean),
      cols: Math.max(7, ...lines.map((l) => l.tokens))
    };
  }

  // ---------- 歌單 ----------
  function kindOf(key) {
    const m = /^(book|custom|stage):/.exec(String(key || ''));
    return m ? m[1] : '';
  }

  /** 標頭上的小標：書上的編號（B01）、「自己的歌」、「舞台生成」 */
  function kindLabel(item) {
    const it = item || {};
    const kind = it.kind || kindOf(it.key);
    if (kind === 'book') return cleanText(it.song && it.song.no) || String(it.key || '').replace(/^book:/, '');
    return KIND[kind] || '';
  }

  function bookItems() {
    return SS.SONGS.map((s) => ({ key: s.id, kind: 'book', song: s }));
  }

  function validSong(s) {
    return !!(s && typeof s === 'object' && Array.isArray(s.lines) && s.lines.some((l) => l && typeof l.han === 'string' && l.han.trim()));
  }

  /** GET /api/sing 的回應 → { rev, updatedAt, items }；不是這個格式回傳 null。同一個 key 只留第一個，歌壞掉的那一首略過 */
  function normaliseList(json) {
    if (!json || typeof json !== 'object' || !Array.isArray(json.items)) return null;
    const items = [];
    const seen = new Set();
    for (const it of json.items) {
      if (!it || typeof it.key !== 'string' || seen.has(it.key)) continue;
      const kind = ['book', 'custom', 'stage'].indexOf(it.kind) >= 0 ? it.kind : kindOf(it.key);
      if (!kind) continue;
      let song = validSong(it.song) ? it.song : null;
      if (kind === 'book') {
        const own = SS.byId(it.key);
        song = song ? Object.assign({}, own || {}, song) : own;
      }
      if (!validSong(song)) continue;
      seen.add(it.key);
      items.push({ key: it.key, kind: kind, song: song });
    }
    return { rev: Number(json.rev) || 0, updatedAt: Number(json.updatedAt) || 0, items: items };
  }

  // ---------- 鍵盤與換歌 ----------
  const KEYS = {
    ArrowLeft: 'prev', PageUp: 'prev', ArrowRight: 'next', PageDown: 'next', Home: 'first', End: 'last',
    f: 'fullscreen', s: 'save', a: 'saveAll'
  };
  function keyAction(e) {
    if (!e || e.ctrlKey || e.metaKey || e.altKey) return null;
    const k = String(e.key || '');
    return KEYS[k.length === 1 ? k.toLowerCase() : k] || null;
  }

  function step(index, length, action) {
    const n = Math.max(0, Math.floor(Number(length) || 0));
    if (!n) return 0;
    const i = clamp(Math.floor(Number(index) || 0), 0, n - 1);
    if (action === 'prev') return Math.max(0, i - 1);
    if (action === 'next') return Math.min(n - 1, i + 1);
    if (action === 'first') return 0;
    if (action === 'last') return n - 1;
    return i;
  }

  function mergeIndex(items, key, oldIndex) {
    const list = Array.isArray(items) ? items : [];
    const at = key ? list.findIndex((it) => it && it.key === key) : -1;
    if (at >= 0) return at;
    return clamp(Math.floor(Number(oldIndex) || 0), 0, Math.max(0, list.length - 1));
  }

  function startIndex(items, key) {
    const at = key && Array.isArray(items) ? items.findIndex((it) => it && it.key === key) : -1;
    return at >= 0 ? at : 0;
  }

  // ---------- 量字 ----------
  /** measure(text, { family, weight, size }) → em 寬（量 100px 再除，同一個字串只量一次） */
  function emOf(measure) {
    const fn = typeof measure === 'function' ? measure : MC.estimate;
    const cache = new Map();
    return function (text, family, weight) {
      const f = family || 'latin';
      const w = weight || 400;
      const key = f + '|' + w + '|' + text;
      let v = cache.get(key);
      if (v == null) {
        v = fn(String(text), { family: f, weight: w, size: 100 }) / 100;
        cache.set(key, v);
      }
      return v;
    };
  }

  /** 一個格子的中心（從這一句的左邊算，px） */
  function cellMid(c, pitch, gap) {
    return c.col * pitch + (c.span * pitch - gap) / 2;
  }
  function sylText(c) {
    return c.sylPad ? '(' + c.syl + ')' : c.syl;
  }

  /**
   * 台羅的字級與排法。音節置中寫在自己那一格下面，可以往兩邊超出去，只要不碰到同一排的音節（中間至少 AIR 個 em），
   * 每一句頭尾的音節最多超出自己那一格 over px。
   *   'cells'：一排（比相鄰的兩個）；'stagger'：上下兩排交錯（第 2、4、6…個在下排；同一排比隔一個的兩個）；
   *   'whole'：連兩排都太擠，整句台羅寫在那一句下面。
   * o = { lines（parseLine 的結果）, cw, gap, em（emOf 的結果）, cap（最大字級）, min（最小字級）, over }
   * 一排的字級不到 cap 的七成、兩排可以更大時才用兩排（演唱者要一眼讀得到）。
   */
  function tailoFit(o) {
    const pitch = o.cw + o.gap;
    const limit = function (step2) {
      let best = Infinity;
      for (const l of o.lines) {
        if (!l.aligned) continue;
        const cs = l.cells;
        const e = cs.map((c) => o.em(sylText(c)) * (c.sylPad ? PAD_TL : 1));
        const mid = cs.map((c) => cellMid(c, pitch, o.gap));
        for (let k = step2; k < cs.length; k++) best = Math.min(best, (mid[k] - mid[k - step2]) / ((e[k] + e[k - step2]) / 2 + AIR));
        if (cs.length) {
          const z = cs.length - 1;
          best = Math.min(best, (cs[0].span * pitch - o.gap + 2 * o.over) / e[0], (cs[z].span * pitch - o.gap + 2 * o.over) / e[z]);
        }
      }
      return best;
    };
    const s1 = Math.floor(Math.min(o.cap, limit(1)));
    const s2 = Math.floor(Math.min(o.cap, limit(2)));
    if (s1 >= o.min && (s1 >= o.cap * 0.7 || s1 >= s2)) return { mode: 'cells', size: s1, s1: s1, s2: s2 };
    if (s2 >= o.min) return { mode: 'stagger', size: s2, s1: s1, s2: s2 };
    return { mode: 'whole', size: Math.round((o.cap + o.min) / 2), s1: s1, s2: s2 };
  }

  // ---------- 螢幕的尺寸（純函式；瀏覽器再實際量一次、放不下就整體縮小） ----------
  /** 四句那一塊：格子寬 cw 時多寬、多高 */
  function lyricBox(song, cw, em) {
    const gap = Math.max(2, Math.round(cw * 0.05));
    const pitch = cw + gap;
    const han = Math.floor(cw * 0.84);
    const hanLh = Math.round(han * 1.2);
    const t = tailoFit({ lines: song.lines, cw: cw, gap: gap, em: em, cap: Math.round(cw * 0.36), min: Math.max(11, Math.round(cw * 0.2)), over: cw * 0.3 });
    const tlLh = Math.round(t.size * 1.3);
    const wholeLh = Math.round(t.size * 1.4);
    const rowGap = Math.round(cw * 0.16);
    const width = song.cols * pitch - gap;
    let height = 0;
    song.lines.forEach((l, i) => {
      height += hanLh;
      if (l.aligned && t.mode !== 'whole') height += (t.mode === 'stagger' && l.cells.length > 1 ? 2 : 1) * tlLh;
      else if (l.tailo) height += MC.wrap(l.tailo, width, (s) => em(s) * t.size).length * wholeLh;
      if (i) height += rowGap;
    });
    return {
      cw: cw, gap: gap, pitch: pitch, han: han, padHan: Math.round(han * PAD_HAN), hanLh: hanLh,
      tl: t.size, padTl: Math.round(t.size * PAD_TL), tlLh: tlLh, wholeLh: wholeLh, mode: t.mode, rowGap: rowGap, width: width, height: height
    };
  }

  /** 下面那一塊（華語譯文、注釋）：橫的螢幕左右兩欄（譯文 2、注釋 3），直的上下疊；注釋多、夠寬時再分兩欄 */
  function footBox(song, width, body, land, em) {
    const label = Math.round(body * 0.78);
    const labelH = Math.round(label * 1.7);
    const lh = Math.round(body * 1.6);
    const itemGap = Math.round(body * 0.15);
    const colGap = Math.round(body * 2);
    const indent = Math.round(body * 1.7);
    const hasT = !!song.translation;
    const hasN = song.notes.length > 0;
    const out = { land: land, body: body, label: label, labelH: labelH, lh: lh, itemGap: itemGap, colGap: colGap, indent: indent, transW: 0, notesW: 0, notesCols: 1, height: 0 };
    if (!hasT && !hasN) return out;
    const lines = (text, w) => MC.wrap(text, Math.max(body * 4, w), (s) => em(s, 'sans') * body).length;
    const side = land && hasT && hasN;
    out.transW = hasT ? (side ? Math.floor((width - colGap) * 0.4) : width) : 0;
    out.notesW = hasN ? (side ? width - colGap - out.transW : width) : 0;
    const transH = hasT ? labelH + lines(song.translation, out.transW) * lh : 0;
    let notesH = 0;
    if (hasN) {
      out.notesCols = song.notes.length >= 4 && out.notesW >= body * (land ? 26 : 30) ? 2 : 1;
      const colW = out.notesCols === 2 ? (out.notesW - colGap) / 2 : out.notesW;
      const hs = song.notes.map((n) => lines(n, colW - indent) * lh + itemGap);
      const total = hs.reduce((a, b) => a + b, 0);
      let col = total;
      if (out.notesCols === 2) {
        // 瀏覽器的 columns 分欄（項目不拆開）：挑兩欄比較高的那一欄最矮的分法
        let acc = 0;
        for (const x of hs) { acc += x; col = Math.min(col, Math.max(acc, total - acc)); }
      }
      notesH = labelH + col;
    }
    out.height = side ? Math.max(transH, notesH) : transH + notesH + (hasT && hasN ? Math.round(body * 0.9) : 0);
    return out;
  }

  /**
   * 整個螢幕：w × h（px）放一首歌（parseSong 的結果），不捲動。歌詞是主角：先排好上面的標頭、下面的譯文與注釋，
   * 剩下的高度給四句，格子寬 cw 取「寬度放得下、高度也放得下」的最大值。scale：瀏覽器實際量過放不下（或還有空）時整體調整，
   * 1 以下連譯文、注釋一起縮（最小到 0.72 倍），1 以上只放大歌詞（不超過寬度）。measure 同 meetCard（預設估算）。
   * 回傳的 arrange：'side'（很寬的螢幕：譯文與注釋在右邊一欄，寬 footW）或 'below'（在四句下面；橫的螢幕再分左右兩欄）。
   * grow：歌詞被寬度卡住、還有空的高度時，譯文與注釋最多放大幾倍（預設 1.35；1 是不放大）。瀏覽器量到放不下時先把它調小，再縮歌詞。
   * 譯文與注釋特別長（'side' 右欄放不下、'below' 佔了四句以外高度的 FOOT_SHARE 以上）：先縮它們的字（FOOT_SHRINK、FOOT_MIN），
   * 不讓歌詞變小；'side' 縮到最小還放不下才退回 'below'。
   */
  function fitScreen(o) {
    const w = Math.max(240, Number(o.w) || 0);
    const h = Math.max(240, Number(o.h) || 0);
    const s = Number(o.scale) > 0 ? Number(o.scale) : 1;
    const em = emOf(o.measure);
    const song = o.song;
    const land = w >= h * 1.15;
    const side = clamp(Math.round(Math.min(w, h) * 0.03), 12, 48);
    const head = clamp(Math.round(Math.min(h * 0.028, w * 0.02)), 14, 30);
    const headH = Math.round(head * 2.3);
    const gapY = clamp(Math.round(h * 0.018), 8, 22);
    const body = Math.round(clamp(Math.min(w * 0.0145, h * 0.027), 15, 30) * clamp(s, 0.72, 1));
    const cardX = clamp(Math.round(w * 0.025), 14, 48);
    const cardY = clamp(Math.round(h * 0.03), 12, 40);
    const search = function (ok) {
      let lo = 4;
      let hi = 400;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (ok(lyricBox(song, mid, em))) lo = mid; else hi = mid;
      }
      return Math.floor(lo);
    };
    const hasFoot = !!(song.translation || song.notes.length);
    // 兩種排法：'below' 譯文與注釋在四句下面（直的螢幕一定是這個）；'side' 很寬的螢幕上放在右邊一欄，四句可以用整個高度。
    // 'side' 的右欄平常 30 % 寬；注釋、譯文特別長要縮小字的時候放寬到 36 %（四句多半是高度卡住，寬一點不影響歌詞）
    const arrange = function (kind, bodyPx) {
      const colGap = Math.round(body * 1.6);   // 欄距照原本的字級（放大譯文不搶歌詞的寬）
      const frac = bodyPx < body ? 0.36 : 0.3;
      const footW = kind === 'side' ? Math.round(clamp(w * frac, bodyPx * 14, w * 0.38)) : w - 2 * side;
      const foot = footBox(song, footW, bodyPx, kind === 'below' && land, em);
      const availW = w - 2 * side - 2 * cardX - (kind === 'side' ? footW + colGap : 0);
      const availH = h - 2 * side - headH - gapY - 2 * cardY - (kind === 'below' && foot.height ? foot.height + gapY : 0);
      const maxW = search((b) => b.width <= availW);
      const fitH = search((b) => b.width <= availW && b.height <= availH);
      const cw = Math.max(4, Math.min(maxW, Math.floor(fitH * s)));
      const lyr = lyricBox(song, cw, em);
      const lyrH = 2 * cardY + lyr.height;
      const total = 2 * side + headH + gapY + (kind === 'side' ? Math.max(lyrH, foot.height) : lyrH + (foot.height ? gapY + foot.height : 0));
      return {
        arrange: kind, body: bodyPx, footW: footW, colGap: colGap, foot: foot, availW: availW, availH: availH, lyr: lyr, total: total,
        ok: kind === 'below' || foot.height <= h - 2 * side - headH - gapY
      };
    };
    // 歌詞是被寬度卡住的（直的螢幕、很寬的螢幕上一句九、十個字）：還有空的高度就把譯文與注釋放大一點（最多 1.35 倍），歌詞不能因此變小
    const growMax = Number.isFinite(Number(o.grow)) && o.grow != null ? Number(o.grow) : 1.35;
    // 注釋、譯文特別長（後台的上限內也可能很長）：先把它們的字縮小（最小到 FOOT_SHRINK 的最後一個、不小於 FOOT_MIN px），
    // 不讓它們把歌詞擠小——'side' 右欄放不下、'below' 佔了四句以外的高度超過 FOOT_SHARE 時都先縮譯文與注釋
    const room = h - 2 * side - headH - gapY;
    const fits = (t) => t.ok && (t.arrange === 'side' || t.foot.height <= room * FOOT_SHARE);
    const grow = function (kind) {
      const base = arrange(kind, body);
      if (!hasFoot) return base;
      if (!fits(base)) {
        let t = base;
        for (const m of FOOT_SHRINK) {
          const px = Math.max(FOOT_MIN, Math.round(body * m));
          if (px >= t.body) continue;
          t = arrange(kind, px);
          if (fits(t)) return t;
        }
        return t;
      }
      if (s < 1) return base;
      for (const m of [1.35, 1.25, 1.15, 1.08].filter((x) => x <= growMax + 1e-9)) {
        const t = arrange(kind, Math.round(body * m));
        if (fits(t) && t.lyr.cw >= base.lyr.cw && t.total <= Math.max(h, base.total)) return t;
      }
      return base;
    };
    // 同一個螢幕上每一首都用同一種排法（換歌時版面不跳來跳去）：只看畫面的比例，寬 ≥ 高的 1.5 倍（16:9、16:10 的筆電與投影）放右邊。
    // 右邊那一欄放不下時先縮譯文與注釋的字（見上面的 grow），縮到最小還放不下（後台的上限內不會）才退回下面。o.arrange 可以指定
    const wantSide = o.arrange ? o.arrange === 'side' : w >= h * 1.5;
    let pick = null;
    if (hasFoot && wantSide) {
      const wide = grow('side');
      if (wide.ok) pick = wide;
    }
    if (!pick) pick = grow('below');
    return Object.assign({ w: w, h: h, scale: s, land: land, side: side, head: head, headH: headH, gapY: gapY, cardX: cardX, cardY: cardY }, pick);
  }

  // ---------- 存成圖：排版（純函式，同 meetCard.layout 的 items） ----------
  const CARD_CELL = { gap: 6, max: 156, hanMax: 124, hanRatio: 0.82 };
  const CARD_TL = { max: 36, min: 26, whole: 34, over: 14 };
  const NOTE = { size: 34, lh: 1.55, indent: 58 };

  function normaliseEntry(entry) {
    const e = entry && typeof entry === 'object' ? entry : {};
    const song = parseSong(e.song);
    if (!song.lines.length) throw new TypeError('singCard：這首歌沒有歌詞');
    const pos = Number(e.pos);
    return {
      song: song, label: kindLabel(e),
      pos: Number.isFinite(pos) && pos > 0 ? Math.floor(pos) : 0,
      total: Number(e.total) > 0 ? Math.floor(Number(e.total)) : 0
    };
  }

  function build(e, measure, o, top) {
    const P = MC.parts;
    const C = MC.COLORS;
    const W = P.W;
    const M = P.M;
    const items = [];
    const em = emOf(measure);
    const F = (family, weight, size) => ({ family: family, weight: weight, size: size });
    const widthOf = (font, spacing) => (str) => {
      if (!spacing) return measure(str, font);
      const cs = Array.from(str);
      return cs.reduce((a, c) => a + measure(c, font), 0) + spacing * Math.max(0, cs.length - 1);
    };
    const put = function (str, font, x, top0, lh, fill, extra) {
      const x2 = extra || {};
      const w = widthOf(font, x2.spacing || 0)(str);
      const left = x2.align === 'center' ? x - w / 2 : x2.align === 'right' ? x - w : x;
      const it = {
        t: 'text', text: str, font: font, fill: fill, x: left, y: top0 + lh / 2 + P.RISE[font.family] * font.size, w: w,
        spacing: x2.spacing || 0, zone: x2.zone || 'page', box: { x: left, y: top0, w: w, h: lh }
      };
      if (x2.rot) it.rot = x2.rot;
      if (x2.kind) it.kind = x2.kind;
      items.push(it);
      return it;
    };
    const s = e.song;
    const cardX = M;
    const cardW = W - 2 * M;
    const ix = cardX + P.PAD.x;
    const iw = cardW - 2 * P.PAD.x;
    const paper = s.role === '妹' ? C.peach : s.role === '哥' ? C.green : C.paper;
    let y = top;

    // ── 歌名：一張微歪的米白紙條（同手機字卡的標題）；右上角的茶芽 ──
    {
      const maxW = W - 2 * M - 4 - 80 - 150;
      let size = 58;
      while (size > 40 && widthOf(F('display', 900, size), 0.1 * size)(s.title) > maxW) size -= 2;
      const font = F('display', 900, size);
      const spacing = 0.1 * size;
      const str = MC.clip(s.title, maxW, widthOf(font, spacing));
      const tw = widthOf(font, spacing)(str);
      const lh = Math.round(size * 1.3);
      const box = { x: M + 4, y: y, w: 44 + tw + 36, h: 22 + lh + 26 };
      const rot = { deg: -3, cx: box.x + box.w / 2, cy: box.y + box.h / 2 };
      items.push({ t: 'poly', pts: P.cutPoly(box.x, box.y, box.w, box.h, P.CUT_TITLE, 1.9), fill: C.paper, rot: rot, kind: 'title-paper' });
      put(str, font, box.x + 44, box.y + 22, lh, C.ink2, { spacing: spacing, rot: rot, kind: 'title' });
      items.push({ t: 'path', d: P.SPROUT, x: W - M - 124, y: y - 10, scale: 1.7, vw: 64, vh: 80, stroke: C.green, lw: 4, rot: { deg: 13, cx: W - M - 70, cy: y + 58 }, kind: 'sprout' });
      y += box.h + 30;
    }

    // ── 字卡 ──
    const cardY = y;
    const cardItem = { t: 'poly', pts: [], fill: paper, kind: 'card' };
    items.push(cardItem);
    y += P.PAD.top;

    // 圖釘（歌單裡第幾首）、誰唱、藥丸（B01／自己的歌／舞台生成）
    {
      const pin = 76;
      let x = ix;
      if (e.pos) {
        items.push({ t: 'pin', cx: ix + pin / 2, cy: y + pin / 2, r: pin / 2, fill: C.ochre, kind: 'pin' });
        put(String(e.pos), F('display', 900, 38), ix + pin / 2, y, pin, C.ink, { align: 'center', zone: 'card', kind: 'pin-n' });
        x += pin + 22;
      }
      const nameFont = F('display', 900, 46);
      const name = put(s.role ? NAME[s.role] : '相褒歌', nameFont, x, y, pin, C.ink, { spacing: 0.1 * nameFont.size, zone: 'card', kind: 'name' });
      x += name.w + 24;
      let rowH = pin;
      if (e.label) {
        const lf = F('sans', 700, 34);
        const lsp = 0.08 * lf.size;
        const lw = widthOf(lf, lsp);
        const padX = 28;
        const ph = 58;
        let px = x;
        let py = y + (pin - ph) / 2;
        if (px + lw(e.label) + 2 * padX > ix + iw) { px = ix; py = y + pin + 12; rowH = pin + 12 + ph; }
        const str = MC.clip(e.label, ix + iw - px - 2 * padX, lw);
        // 米白的藥丸；字卡本身是米白（沒有角色）時反過來：茶褐底、米白字
        const onPaper = !s.role;
        items.push({ t: 'pill', x: px, y: py, w: lw(str) + 2 * padX, h: ph, fill: onPaper ? C.ink2 : C.paper, kind: 'pill' });
        put(str, lf, px + padX, py, ph, onPaper ? C.paper : C.ink2, { spacing: lsp, zone: 'card', kind: 'label' });
      }
      y += rowH + 34;
    }

    // 四句：格子照最長的那一句算（含襯字），每一欄上下對齊；合音那一格跨兩欄
    const n = s.cols;
    const gap = CARD_CELL.gap;
    const cw = Math.min(CARD_CELL.max, (iw - (n - 1) * gap) / n);
    const pitch = cw + gap;
    const hanSize = Math.floor(Math.min(CARD_CELL.hanMax, cw * CARD_CELL.hanRatio));
    const padSize = Math.round(hanSize * PAD_HAN);
    const hanFont = F('song', 900, hanSize);
    const padFont = F('song', 700, padSize);
    const hanLh = Math.round(hanSize * 1.25);
    const fit = tailoFit({ lines: s.lines, cw: cw, gap: gap, em: em, cap: CARD_TL.max, min: CARD_TL.min, over: CARD_TL.over });
    let tlSize = fit.size;
    if (fit.mode === 'whole') {
      tlSize = CARD_TL.min;
      for (let z = CARD_TL.whole; z >= CARD_TL.min; z -= 1) {
        if (s.lines.every((l) => em(l.tailo) * z <= iw - 8)) { tlSize = z; break; }
      }
    }
    const tlFont = F('latin', 400, tlSize);
    const tlPadFont = F('latin', 400, Math.round(tlSize * PAD_TL));
    const tlLh = Math.round(tlSize * (fit.mode === 'whole' ? 1.5 : 1.35));
    const rowGap = fit.mode === 'cells' ? 20 : 24;
    const rows = [];
    y += 2;
    s.lines.forEach((l, li) => {
      const rowTop = y;
      l.cells.forEach((c, k) => {
        c.chars.forEach((ch, j) => {
          const x0 = ix + (c.col + j) * pitch;
          const it = c.pad
            ? put(ch, padFont, x0 + cw / 2, y, hanLh, C.ink2, { align: 'center', zone: 'card', kind: 'pad' })
            : put(ch, hanFont, x0 + cw / 2, y, hanLh, C.ink, { align: 'center', zone: 'card', kind: 'han' });
          it.line = li + 1;
          it.cell = k;
        });
      });
      y += hanLh;
      const wholeLine = fit.mode === 'whole' || !l.aligned;
      if (!wholeLine) {
        const two = fit.mode === 'stagger' && l.cells.length > 1;
        l.cells.forEach((c, k) => {
          const low = two && k % 2 === 1;
          const it = put(sylText(c), c.sylPad ? tlPadFont : tlFont, ix + cellMid(c, pitch, gap), low ? y + tlLh : y, tlLh, C.ink,
            { align: 'center', zone: 'card', kind: c.sylPad ? 'tailo-pad' : 'tailo' });
          it.line = li + 1;
          it.cell = k;
          if (two) it.tier = low ? 1 : 0;
        });
        y += two ? 2 * tlLh : tlLh;
      } else if (l.tailo) {
        const font = fit.mode === 'whole' ? tlFont : F('latin', 400, Math.max(tlSize, 30));
        const lh = Math.round(font.size * 1.5);
        MC.wrap(l.tailo, iw - 8, (str) => measure(str, font)).forEach((row) => {
          const it = put(row, font, ix + 4, y, lh, C.ink, { zone: 'card', kind: 'tailo-line' });
          it.line = li + 1;
          y += lh;
        });
      }
      rows.push({ line: li + 1, y: rowTop, h: y - rowTop, whole: wholeLine, cells: l.cells.length });
      if (li < s.lines.length - 1) y += rowGap;
    });

    // 小標（「華語譯文」「注釋」）：字距寬的小字
    const heading = function (str) {
      const f = F('sans', 700, 30);
      put(str, f, ix, y, 46, C.ink, { spacing: 0.2 * f.size, zone: 'card', kind: 'heading' });
      y += 46 + 6;
    };
    let transSize = 0;
    if (s.translation || s.notes.length) {
      y += 30;
      items.push({ t: 'line', x1: ix, y1: y + 2, x2: ix + iw, y2: y + 2, stroke: s.role === '哥' ? C.greenDeep : C.rose, lw: 4, dash: [14, 11], kind: 'rule' });
      y += 4 + 22;
    }
    if (s.translation) {
      heading('華語譯文');
      let best = null;
      for (const size of [40, 38]) {
        const f = F('sans', 400, size);
        const got = MC.wrapBalanced(s.translation, iw, (str) => measure(str, f));
        if (!best || got.length < best.rows.length) best = { font: f, rows: got };
      }
      transSize = best.font.size;
      const lh = Math.round(transSize * 1.7);
      best.rows.forEach((row) => { put(row, best.font, ix, y, lh, C.ink, { zone: 'card', kind: 'translation' }); y += lh; });
    }
    if (s.notes.length) {
      if (s.translation) y += 26;
      heading('注釋');
      const f = F('sans', 400, NOTE.size);
      const nf = F('sans', 700, NOTE.size);
      const lh = Math.round(NOTE.size * NOTE.lh);
      s.notes.forEach((note, k) => {
        put((k + 1) + '.', nf, ix, y, lh, C.ink, { zone: 'card', kind: 'note-n' });
        MC.wrap(note, iw - NOTE.indent, (str) => measure(str, f)).forEach((row) => {
          const it = put(row, f, ix + NOTE.indent, y, lh, C.ink, { zone: 'card', kind: 'note' });
          it.note = k + 1;
          y += lh;
        });
        y += 6;
      });
    }
    y += P.PAD.bottom;
    const card = { x: cardX, y: cardY, w: cardW, h: y - cardY };
    cardItem.pts = P.cutPoly(card.x, card.y, card.w, card.h, s.role ? P.CUT[s.role] : P.CUT.妹, P.K);

    // ── 頁尾：展覽的名字，兩邊各一條短線（同手機字卡） ──
    const footer = o.footer == null ? MC.FOOTER : String(o.footer).trim();
    if (footer) {
      y += 40;
      const font = F('sans', 500, 32);
      const spacing = 0.22 * font.size;
      const str = MC.clip(footer, W - 2 * M - 220, widthOf(font, spacing));
      const it = put(str, font, W / 2, y, 48, C.ochreLight, { align: 'center', spacing: spacing, kind: 'footer' });
      const ly = y + 24;
      items.push({ t: 'line', x1: it.x - 26 - 64, y1: ly, x2: it.x - 26, y2: ly, stroke: C.ochreLight, lw: 2.5, dash: null, kind: 'footer-rule' });
      items.push({ t: 'line', x1: it.x + it.w + 26, y1: ly, x2: it.x + it.w + 26 + 64, y2: ly, stroke: C.ochreLight, lw: 2.5, dash: null, kind: 'footer-rule' });
      y += 48;
    }
    y += P.BOTTOM;
    return {
      width: W, height: Math.ceil(y), background: C.ground, role: s.role, card: card, inner: { x: ix, w: iw },
      mode: fit.mode, n: n, cell: { w: cw, gap: gap, pitch: pitch },
      sizes: { han: hanSize, pad: padSize, tailo: tlSize, translation: transSize, note: s.notes.length ? NOTE.size : 0 },
      rows: rows, items: items
    };
  }

  /** 存成圖的排版。opts：{ measure, footer }；回傳同 meetCard.layout（寬 1080，最矮 4:5，內容少就上下多留） */
  function layout(entry, opts) {
    const o = opts || {};
    const measure = typeof o.measure === 'function' ? o.measure : MC.estimate;
    const e = normaliseEntry(entry);
    const P = MC.parts;
    const first = build(e, measure, o, P.TOP);
    if (first.height >= P.MIN_H) return first;
    const again = build(e, measure, o, P.TOP + Math.floor((P.MIN_H - first.height) / 2));
    again.height = P.MIN_H;
    return again;
  }

  /** 檔名：相褒歌字卡-01-歌名.png（歌單裡第幾首，兩位數；檔名不能用的字拿掉） */
  function filename(entry) {
    const e = entry || {};
    const title = parseSong(e.song).title.replace(/[\\/:*?"<>|\u0000-\u001f（）()]/g, '').replace(/\s+/g, '') || '相褒歌';
    const pos = Number(e.pos) > 0 ? String(Math.floor(Number(e.pos))).padStart(2, '0') + '-' : '';
    return FILE_HEAD + '-' + pos + title + '.png';
  }

  // ---------- 畫（瀏覽器） ----------
  /** 同 meetCard.render：先用估的排一次知道要哪些字、等字型（有時限）、用 canvas 量字再排、畫 */
  function render(entry, opts) {
    const o = opts || {};
    const doc = 'document' in o ? o.document : root.document;
    const P = MC.parts;
    return Promise.resolve().then(function () {
      if (!doc || typeof doc.createElement !== 'function') throw new Error('singCard.render 要在瀏覽器裡執行');
      const canvas = doc.createElement('canvas');
      const ctx = canvas.getContext && canvas.getContext('2d');
      if (!ctx) throw new Error('singCard.render：這個瀏覽器沒有 canvas');
      const rough = layout(entry, { footer: o.footer });
      const timeout = Number.isFinite(o.fontTimeout) ? o.fontTimeout : 3000;
      return P.loadFonts(doc, P.fontNeeds(rough), timeout, rough).then(function (fontState) {
        const cache = new Map();
        const measure = function (text, font) {
          const key = font.family + '|' + font.weight + '|' + font.size + '|' + text;
          let w = cache.get(key);
          if (w == null) {
            ctx.font = MC.fontCss(font);
            w = ctx.measureText(text).width;
            cache.set(key, w);
          }
          return w;
        };
        const L = layout(entry, { measure: measure, footer: o.footer });
        canvas.width = L.width;
        canvas.height = L.height;
        P.thicken(doc, L, fontState.missing);
        P.paint(canvas.getContext('2d'), L, doc, o.grain !== false);
        canvas.singCard = { layout: L, fontsReady: fontState.ready, missing: fontState.missing };
        return canvas;
      });
    });
  }

  /** PNG 連同狀況：{ blob, width, height, fontsReady } */
  function picture(entry, opts) {
    return render(entry, opts).then(function (canvas) {
      return new Promise(function (resolve, reject) {
        if (typeof canvas.toBlob !== 'function') { reject(new Error('singCard：這個瀏覽器不能把 canvas 存成圖')); return; }
        canvas.toBlob(function (b) {
          if (b) resolve({ blob: b, width: canvas.width, height: canvas.height, fontsReady: canvas.singCard.fontsReady });
          else reject(new Error('singCard：圖沒有產生出來'));
        }, 'image/png');
      });
    });
  }

  // ---------- 交給演唱者：分享或下載 ----------
  function picker(env) {
    const e = env || {};
    return function (key) { return key in e ? e[key] : root[key]; };
  }

  /** 觸控的裝置（手機、平板）又能分享檔案：用分享選單；電腦（滑鼠）直接下載比較好找 */
  function preferShare(env) {
    const pick = picker(env);
    const nav = pick('navigator');
    const mm = pick('matchMedia');
    if (!nav || typeof nav.share !== 'function' || typeof nav.canShare !== 'function' || typeof pick('File') !== 'function') return false;
    try { return !!(typeof mm === 'function' && mm.call(root, '(pointer: coarse)').matches); } catch (err) { return false; }
  }

  /** 一張一張下載（中間隔一下，瀏覽器才不會只收第一個）；借 meetCard.share 的下載（navigator 給 null 就一定是下載） */
  function downloadAll(list, env) {
    const e = Object.assign({}, env || {}, { navigator: null });
    const gapMs = Number.isFinite(e.gapMs) ? e.gapMs : 350;
    let got = 0;
    return list.reduce(function (p, f, i) {
      return p.then(function () {
        return MC.share(f.blob, f.name, e).then(function (r) {
          if (r === 'downloaded') got++;
          if (i < list.length - 1 && gapMs > 0) return new Promise(function (res) { setTimeout(res, gapMs); });
          return null;
        });
      });
    }, Promise.resolve()).then(function () { return got ? 'downloaded' : 'unsupported'; });
  }

  /**
   * files = [{ blob, name }] → Promise<'shared'｜'downloaded'｜'cancelled'｜'unsupported'>。
   * 觸控裝置又能一次分享這些檔案：開分享選單（要在使用者剛按下去的那一下呼叫）；自己關掉是 'cancelled'；
   * 其他情形（電腦、不能分享、分享失敗）一張一張下載。env（{ navigator, document, URL, File, matchMedia, gapMs }）給測試換假的。
   */
  function deliver(files, env) {
    const list = (Array.isArray(files) ? files : []).filter(function (f) { return f && f.blob; });
    if (!list.length) return Promise.resolve('unsupported');
    if (preferShare(env)) {
      const pick = picker(env);
      const nav = pick('navigator');
      const FileCtor = pick('File');
      let shareFiles = null;
      try {
        shareFiles = list.map(function (f) { return new FileCtor([f.blob], f.name, { type: f.blob.type || 'image/png' }); });
        if (nav.canShare({ files: shareFiles }) !== true) shareFiles = null;
      } catch (err) { shareFiles = null; }
      if (shareFiles) {
        let asked;
        try { asked = Promise.resolve(nav.share({ files: shareFiles })); } catch (err) { asked = Promise.reject(err); }
        return asked.then(function () { return 'shared'; }, function (err) {
          const reason = err && err.name;
          if (reason === 'AbortError' || reason === 'InvalidStateError') return 'cancelled';
          return downloadAll(list, env);
        });
      }
    }
    return downloadAll(list, env);
  }

  const api = {
    NAME: NAME,
    KIND: KIND,
    FILE_HEAD: FILE_HEAD,
    parseLine: parseLine,
    parseSong: parseSong,
    kindLabel: kindLabel,
    bookItems: bookItems,
    normaliseList: normaliseList,
    keyAction: keyAction,
    step: step,
    mergeIndex: mergeIndex,
    startIndex: startIndex,
    emOf: emOf,
    tailoFit: tailoFit,
    lyricBox: lyricBox,
    footBox: footBox,
    fitScreen: fitScreen,
    layout: layout,
    filename: filename,
    render: render,
    picture: picture,
    preferShare: preferShare,
    deliver: deliver
  };

  root.XB = root.XB || {};
  root.XB.singCard = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
