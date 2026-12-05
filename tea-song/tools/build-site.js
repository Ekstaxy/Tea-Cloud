#!/usr/bin/env node
/*
 * 把 Artifact 格式的頁面（給 Claude Artifact 用，刻意沒有 doctype／head／body）包成一般網頁。
 * 頁面列在 PAGES（四個頁面互不連結）：
 *   stage.html  → site/stage.html ＋ dev-stage.html    前台：投影端（/stage）
 *   meet.html   → site/meet.html  ＋ dev-meet.html     手機遊戲：茶園相褒（/meet，版本 E：先聽一首老歌，答三題，精靈替你褒回去）
 *   admin.html  → site/admin.html ＋ dev-admin.html    工作人員的後台（/admin；要密碼、noindex，哪一頁都不連過去）
 *   sing.html   → site/sing.html  ＋ dev-sing.html     演唱者字卡（/sing；一次一首佔滿螢幕、存成圖；noindex，哪一頁都不連過去，見 SING-SPEC.md）
 *   site/        公開版：上面的頁面 ＋ 它們用 <script src="js/…"> 載入的 site/js/*.js，整個資料夾直接放上 Vercel
 *                （js/dict.js、js/tailo.js、js/songs.js 只給 Node 端讀，2026-12-04 起不再複製到 site/js）
 *   dev-*.html   本機測試用的同一份頁面（放在專案根目錄、直接讀 js/，改了 js 不用重跑）
 * 網站首頁 / 沒有頁面：轉到 /meet（vercel.json 的 redirects；本機的 tools/dev-server.js 也一樣）。
 * 精靈實驗室（/lab）只在本機用，不經過這裡，見 tools/dev-server.js。
 * 2026-12-04 拿掉的舊頁面：精靈首頁（版本 A、B，原本的 /）、茶樹（/tree）、測驗（/quiz）、對褒（/duet，版本 C、D）、
 *   給組員的 demo 入口（/demo）。原始檔和它們的 dev-*.html、site/*.html 都刪了，要看去翻 git 紀錄。
 * 原始檔還不存在的頁面會跳過，不讓整個 build 失敗。
 * og:title 取自各頁的 <title>。
 * 用法：node tools/build-site.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'site');
const PAGES = [
  {
    src: 'stage.html',
    out: 'stage.html',
    dev: 'dev-stage.html',
    description: '大家送上茶山的詞，由茶山精靈寫成一首台語相褒歌。',
  },
  {
    src: 'meet.html',
    out: 'meet.html',
    dev: 'dev-meet.html',
    description: '扮成採茶的阿兄或姑娘，先聽對面唱一首老相褒歌，回答三個問題，茶山精靈替你用台語褒回去。',
  },
  {
    src: 'admin.html',
    out: 'admin.html',
    dev: 'dev-admin.html',
    description: '工作人員用。',
  },
  {
    src: 'sing.html',
    out: 'sing.html',
    dev: 'dev-sing.html',
    description: '演唱者用的相褒歌字卡：歌詞、台羅與注釋。',
  },
];
const ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E" +
  "%3Cpath d='M3 21c0-9 6-16 18-18-1 12-8 18-18 18z' fill='%2358893F'/%3E" +
  "%3Cpath d='M3 21 19 5' stroke='%233B5C2D' stroke-width='1.2' fill='none'/%3E%3C/svg%3E";
// 與 Claude Artifact 發布時包上的外殼相同的基本樣式（頁面依賴 [hidden] 一定藏得起來）
const BASE_STYLE = '<style>:root{color-scheme:light}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style>';

function attr(s) {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function wrap(p) {
  const page = fs.readFileSync(path.join(ROOT, p.src), 'utf8');
  const cut = page.indexOf('<style>');
  if (cut < 0) throw new Error(p.src + ' 裡找不到 <style>，不知道 head 到哪裡結束');
  const title = (page.match(/<title>([^<]*)<\/title>/) || [])[1];
  if (!title) throw new Error(p.src + ' 沒有 <title>');
  // <style> 之前的 title／meta／link 搬進 head；Claude 專用的 meta 公開版用不到
  const headPart = page.slice(0, cut).split('\n').filter((l) => l.trim() && !l.includes('name="claude:')).join('\n');
  const bodyPart = page.slice(cut);
  const head = [
    '<!doctype html>',
    '<html lang="zh-Hant">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
    `<meta name="description" content="${attr(p.description)}">`,
    `<meta property="og:title" content="${attr(title)}">`,
    `<meta property="og:description" content="${attr(p.description)}">`,
    `<link rel="icon" href="${ICON}">`,
    BASE_STYLE,
    headPart,
    '</head>',
    '<body>'
  ].join('\n');
  return head + '\n' + bodyPart.trimEnd() + '\n</body>\n</html>\n';
}

const built = [];
const skipped = [];
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'js'), { recursive: true });
for (const p of PAGES) {
  if (!fs.existsSync(path.join(ROOT, p.src))) {
    skipped.push(p.src);
    continue;
  }
  fs.writeFileSync(path.join(OUT, p.out), wrap(p));
  fs.copyFileSync(path.join(OUT, p.out), path.join(ROOT, p.dev));
  built.push(p);
}
// 只複製上面頁面用 <script src="js/…"> 載入的檔案；js/ 裡其他的（dict.js、tailo.js、songs.js）
// 是 lib/spirit、實驗室、database/scripts、research 在 Node 裡讀的，不用變成公開網址。
const used = new Set(built.flatMap((p) =>
  [...fs.readFileSync(path.join(ROOT, p.src), 'utf8').matchAll(/<script[^>]*\ssrc="\/?js\/([^"/]+\.js)"/g)].map((m) => m[1])));
const scripts = fs.readdirSync(path.join(ROOT, 'js')).filter((f) => f.endsWith('.js') && used.has(f));
for (const f of used) if (!scripts.includes(f)) throw new Error('頁面載入的 js/' + f + ' 不存在');
for (const f of scripts) fs.copyFileSync(path.join(ROOT, 'js', f), path.join(OUT, 'js', f));

console.log(`site/ 完成：${built.map((p) => `${p.src} → ${p.out}`).join('、')} ＋ js/（${scripts.join('、')}）；${built.map((p) => p.dev).join('、')} 已同步`);
if (skipped.length) console.log(`跳過（原始檔還不存在）：${skipped.join('、')}`);
