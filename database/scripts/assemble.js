#!/usr/bin/env node
/*
 * 把 database/transcriptions/<書名>/*.json（逐張照片的頁面）組成一首一首的歌：
 *   database/songs.json   全部歌曲
 *   database/review.md    需要人工看的問題
 *   tea-song/lib/spirit/data.json  相褒歌精靈用的資料（export-site.js）
 * 用法：node database/scripts/assemble.js
 * 規格見 database/TRANSCRIBE.md。台羅模組借用 tea-song/js/tailo.js。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const DB = path.join(__dirname, '..');
const tailo = require(path.join(DB, '..', 'tea-song', 'js', 'tailo.js'));

const BOOKS = {
  '三峽相褒歌': { slug: 'sanxia', region: '三峽' },
  '坪林相褒歌': { slug: 'pinglin', region: '坪林' },
};
const CHEN_RE = /〔([^〕]*)〕/g;

// 泉腔 ir／er／ere 的處理放在 tea-song/lib/spirit/tailo-ext.js，精靈檢查歌時也用同一份
const { dialectSyllable, syllableInfo } = require(path.join(DB, '..', 'tea-song', 'lib', 'spirit', 'tailo-ext.js'));

/** 書上印的台羅 → 音節陣列（標準台羅）。去掉〔〕與 # 等記號，拆開連寫的數字調音節。 */
function tailoSyllables(raw) {
  if (typeof raw !== 'string') return [];
  const t = raw
    .replace(/[〔〕]/g, ' ')
    .replace(/[#＃、，。！？；：,.!?;:「」『』（）()]/g, ' ')
    .replace(/(\d)(?=[A-Za-zÀ-ɏ])/g, '$1 ')     // tsui2tshan5 → tsui2 tshan5
    .replace(/(^|[\s-])-+/g, '$1');                 // 輕聲的 -- 前綴只留音節
  return t.split(/[\s-]+/).filter(Boolean).map((s) => {
    const n = tailo.normalize(s.replace(/0$/, ''));  // 0 = 輕聲，去掉數字
    if (n && tailo.isValid(n)) return n;
    const d = dialectSyllable(s);
    return d ? d.syllable : (n || s);
  });
}

// 歌詞裡沒有漢字的詞，書上直接寫羅馬字（白米tsē糴、紅iann-iann）：一個音節算一個字
const HAN_TOKEN_RE = /[A-Za-zÀ-ɏ̀-ͯ]+\d?|[^\s\dA-Za-zÀ-ɏ̀-ͯ\-，。！？、；：「」『』（）()〔〕]/gu;
function hanChars(han) {
  return String(han || '').match(HAN_TOKEN_RE) || [];
}
function hanCore(han) {
  return hanChars(String(han || '').replace(CHEN_RE, ''));
}
function isPlaceholder(han) {
  return /^\s*[（(][^）)]*[）)]\s*$/.test(String(han || ''));
}

function parseSinger(s) {
  if (typeof s !== 'string' || !s.trim()) return null;
  const m = s.match(/^\s*([^（(]+?)\s*[（(]([^）)]*)[）)]/);
  const name = (m ? m[1] : s).trim();
  const inner = m ? m[2] : '';
  const gender = /女/.test(inner) ? '女' : /男/.test(inner) ? '男' : null;
  const age = (inner.match(/(\d+)\s*歲/) || [])[1];
  return { name, gender, age: age ? Number(age) : null, raw: s };
}

function metaValue(meta, keys) {
  for (const k of Object.keys(meta || {})) if (keys.some((x) => k.includes(x))) return meta[k];
  return null;
}

function loadPages(book) {
  const dir = path.join(DB, 'transcriptions', book);
  if (!fs.existsSync(dir)) return { pages: [], issues: [] };
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  const pages = [];
  const issues = [];
  files.forEach((f, photoIndex) => {
    let doc;
    try { doc = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) {
      issues.push(`${book}/${f}：JSON 讀不了（${e.message}）`); return;
    }
    if (!doc.verified) issues.push(`${book}/${f}：還沒核對`);
    if (doc.verified && doc.verified.confidence === 'low') issues.push(`${book}/${f}：核對信心低`);
    for (const u of doc.uncertain || []) issues.push(`${book}/${f} p${u.page ?? '?'}（${u.kind || 'uncertain'}）${u.where || ''}：${u.what || ''}`);
    (doc.pages || []).forEach((p, k) => pages.push({ ...p, photo: doc.photo || f.replace(/\.json$/, '.JPG'), order: photoIndex * 10 + k }));
  });
  return { pages, issues };
}

function lyricCount(p) {
  return (p.blocks || []).filter((b) => b.type === 'lyrics').reduce((n, b) => n + (b.lines || []).filter((l) => l.han).length, 0);
}

/** 同一頁被拍到兩次：留歌詞較完整的那一份，歌詞內容不同就記下來 */
function dedupePages(pages, book, issues) {
  const byNum = new Map();
  const out = [];
  for (const p of pages) {
    if (p.page == null) { out.push(p); continue; }
    const prev = byNum.get(p.page);
    if (!prev) { byNum.set(p.page, p); out.push(p); continue; }
    const a = JSON.stringify((prev.blocks || []).filter((b) => b.type === 'lyrics'));
    const b = JSON.stringify((p.blocks || []).filter((b) => b.type === 'lyrics'));
    if (a !== b) issues.push(`${book} p${p.page}：${prev.photo} 與 ${p.photo} 都有這頁，歌詞不同，請比對`);
    if (lyricCount(p) > lyricCount(prev) || (lyricCount(p) === lyricCount(prev) && (p.blocks || []).length > (prev.blocks || []).length)) {
      out[out.indexOf(prev)] = p; byNum.set(p.page, p);
    }
  }
  return out.sort((x, y) => (x.page ?? Infinity) - (y.page ?? Infinity) || x.order - y.order);
}

function buildLine(l, song, issues, where) {
  const syl = tailoSyllables(l.tailo_raw);
  const all = hanChars(l.han);
  const core = hanCore(l.han);
  const chen = [];
  String(l.han || '').replace(CHEN_RE, (m, s) => { chen.push(...hanChars(s)); return m; });
  const line = {
    han: String(l.han || '').replace(CHEN_RE, '$1'),
    han_core: core.join(''),
    chen,
    tailo_raw: l.tailo_raw || '',
    tailo: syl.join(' '),
  };
  if (l.speaker) line.speaker = l.speaker;
  if (isPlaceholder(l.han)) {
    line.placeholder = true;
    issues.push(`${where}：書上這句是「${line.han}」`);
    return line;
  }
  if (core.length !== 7) issues.push(`${where}：去掉襯字後 ${core.length} 字（${line.han}）`);
  if (!syl.length) issues.push(`${where}：沒有台羅（${line.han}）`);
  else if (syl.length !== all.length) issues.push(`${where}：漢字 ${all.length} 字、台羅 ${syl.length} 音節對不上（${line.han} / ${line.tailo_raw}）`);
  const bad = syl.filter((s) => !syllableInfo(s));
  if (bad.length) issues.push(`${where}：台羅不合法 ${bad.join('、')}`);
  if (syl.length === all.length && all.length) {
    // 押韻看最後一個非襯字的字
    let idx = all.length - 1;
    const lastCore = core[core.length - 1];
    while (idx >= 0 && all[idx] !== lastCore) idx--;
    const info = idx >= 0 ? syllableInfo(syl[idx]) : null;
    if (info && info.rhyme) line.rhyme = info.rhyme;
  }
  return line;
}

function assembleBook(book) {
  const info = BOOKS[book];
  const { pages: raw, issues } = loadPages(book);
  const pages = dedupePages(raw, book, issues);
  const songs = [];
  const toc = [];
  let cur = null;
  let lastPage = null;
  for (const p of pages) {
    if (p.page != null && lastPage != null && p.page > lastPage + 1) issues.push(`${book}：缺 p${lastPage + 1}–p${p.page - 1}`);
    if (p.page != null) lastPage = p.page;
    for (const b of p.blocks || []) {
      if (b.type === 'song_header') {
        const meta = b.meta || {};
        cur = {
          id: `${info.slug}-${String(b.number ?? songs.length + 1).padStart(3, '0')}`,
          book, region: info.region, number: b.number ?? null, title: b.title || '',
          pages: [], photos: [], meta,
          singer: parseSinger(metaValue(meta, ['唸唱', '吟唱', '演唱', '唱者'])),
          recorder: metaValue(meta, ['採錄', '採集']),
          date: metaValue(meta, ['時間', '日期']),
          place: metaValue(meta, ['地點']),
          stanzas: [[]], notes: [], translation_own: '', analysis_own: '',
          issues: [],
        };
        songs.push(cur);
      }
      if (!cur) { if (b.type === 'other' && /目錄/.test(b.text || '')) toc.push(b.text); continue; }
      if (!cur.pages.includes(p.page)) cur.pages.push(p.page);
      if (!cur.photos.includes(p.photo)) cur.photos.push(p.photo);
      if (b.type === 'lyrics') {
        for (const l of b.lines || []) {
          if (l.stanza_break) { if (cur.stanzas[cur.stanzas.length - 1].length) cur.stanzas.push([]); continue; }
          if (!l.han) continue;
          const st = cur.stanzas[cur.stanzas.length - 1];
          st.push(buildLine(l, cur, cur.issues, `${cur.id} 第 ${cur.stanzas.length} 段第 ${st.length + 1} 句`));
        }
      } else if (b.type === 'notes') {
        cur.notes.push(...(b.items || []));
      } else if (b.type === 'translation_own') {
        cur.translation_own += (cur.translation_own ? '\n' : '') + (b.text || '');
      } else if (b.type === 'analysis_own') {
        cur.analysis_own += (cur.analysis_own ? '\n' : '') + (b.text || '');
      }
    }
  }
  for (const s of songs) {
    s.stanzas = s.stanzas.filter((st) => st.length);
    const n = s.stanzas.reduce((k, st) => k + st.length, 0);
    if (!n) s.issues.push(`${s.id}：沒有歌詞`);
    for (const st of s.stanzas) if (st.length !== 4) s.issues.push(`${s.id}：有一段是 ${st.length} 句`);
    if (!s.translation_own) s.issues.push(`${s.id}：沒有白話翻譯`);
    if (!s.singer) s.issues.push(`${s.id}：沒有唸唱者`);
  }
  const seen = new Map();
  for (const s of songs) {
    if (seen.has(s.id)) { issues.push(`${book}：首號重複 ${s.id}（${seen.get(s.id)} / ${s.title}）`); s.id += '-b'; }
    seen.set(s.id, s.title);
  }
  return { songs, issues, toc };
}

/** 程式算得出的標籤，加上 database/tags.json（讀歌詞標的）合在一起 */
function attachTags(songs, issues) {
  const file = path.join(DB, 'tags.json');
  const read = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  for (const s of songs) {
    s.tags = {
      region: s.region,
      singer_gender: s.singer ? s.singer.gender : null,
      singer_age: s.singer ? s.singer.age : null,
      ...(read[s.id] || {}),
    };
    if (fs.existsSync(file) && !read[s.id]) issues.push(`${s.id}：tags.json 沒有這首`);
  }
}

function main() {
  const all = [];
  const tagIssues = [];
  const report = ['# 相褒歌資料庫：要人工看的問題', '', `產生時間：${new Date().toISOString()}`, ''];
  for (const book of Object.keys(BOOKS)) {
    const { songs, issues, toc } = assembleBook(book);
    all.push(...songs);
    const songIssues = songs.flatMap((s) => s.issues);
    report.push(`## 《${book}》：${songs.length} 首`, '');
    if (toc.length) report.push('目錄（核對用）：', ...toc.map((t) => '- ' + t.replace(/\n/g, ' ')), '');
    report.push(`### 頁面與轉錄（${issues.length}）`, '', ...issues.map((x) => '- ' + x), '');
    report.push(`### 歌曲（${songIssues.length}）`, '', ...songIssues.map((x) => '- ' + x), '');
  }
  attachTags(all, tagIssues);
  if (tagIssues.length) report.push(`## 標籤（${tagIssues.length}）`, '', ...tagIssues.map((x) => '- ' + x), '');
  const out = { generated: new Date().toISOString(), count: all.length, songs: all };
  fs.writeFileSync(path.join(DB, 'songs.json'), JSON.stringify(out, null, 2) + '\n');
  fs.writeFileSync(path.join(DB, 'review.md'), report.join('\n') + '\n');
  console.log(`songs.json：${all.length} 首；review.md 已更新`);
  require('./export-site.js').exportSite(out);
}

// export-site.js 會 require 本檔的 hanChars，所以 exports 要在 main() 之前設好
module.exports = { tailoSyllables, hanCore, hanChars, parseSinger, syllableInfo };
if (require.main === module) main();
