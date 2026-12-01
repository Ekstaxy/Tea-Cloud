#!/usr/bin/env node
/*
 * 把 Artifact 格式的頁面（給 Claude Artifact 用，刻意沒有 doctype／head／body）包成一般網頁。
 * 頁面列在 PAGES（四個頁面互不連結，只有投影端的 QR code 指向首頁）：
 *   spirit.html → site/index.html ＋ dev-spirit.html   茶山精靈的相褒歌（手機端，網站首頁 /）
 *   index.html  → site/tree.html  ＋ dev.html          茶樹相褒歌（/tree）
 *   quiz.html   → site/quiz.html  ＋ dev-quiz.html     聽！來自坪林的聲音（測驗，/quiz）
 *   stage.html  → site/stage.html ＋ dev-stage.html    投影端（/stage）
 *   duet.html   → site/duet.html  ＋ dev-duet.html     對褒（/duet，版本 C、D）
 *   meet.html   → site/meet.html  ＋ dev-meet.html     茶園相褒（/meet，版本 E：先聽一首老歌，答三題，精靈替你褒回去）
 *   demo.html   → site/demo.html  ＋ dev-demo.html     給組員 demo 的入口，列出手機頁的各個版本（/demo）
 *   admin.html  → site/admin.html ＋ dev-admin.html    工作人員的後台（/admin；要密碼、noindex，哪一頁都不連過去）
 *   site/        公開版：上面的頁面 ＋ site/js/，整個資料夾直接放上 Vercel、Netlify 或 GitHub Pages
 *   dev*.html    本機測試用的同一份頁面（放在專案根目錄、直接讀 js/，改了 js 不用重跑）
 * 原始檔還不存在的頁面（例如還沒寫好的 stage.html）會跳過，不讓整個 build 失敗。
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
    src: 'spirit.html',
    out: 'index.html',
    dev: 'dev-spirit.html',
    description: '回答幾個問題，茶山精靈會從坪林、三峽老歌手唱過的歌裡找靈感，替你寫一首自己的台語相褒歌。',
  },
  {
    src: 'index.html',
    out: 'tree.html',
    dev: 'dev.html',
    description: '喊一個詞，它就長成茶樹上的一片葉；摘葉泡茶，泡出一首把你的詞唱進去的台語相褒歌。',
  },
  {
    src: 'quiz.html',
    out: 'quiz.html',
    dev: 'dev-quiz.html',
    description: '相褒歌是台灣傳統的對唱歌謠。回答幾個問題，一起試著改編出一首融合自己的相褒歌。',
  },
  {
    src: 'stage.html',
    out: 'stage.html',
    dev: 'dev-stage.html',
    description: '大家送上茶山的詞，由茶山精靈寫成一首台語相褒歌。',
  },
  {
    src: 'duet.html',
    out: 'duet.html',
    dev: 'dev-duet.html',
    description: '扮成採茶的阿哥或阿妹，和茶山精靈、和其他觀眾用台語相褒歌對褒談情。',
  },
  {
    src: 'meet.html',
    out: 'meet.html',
    dev: 'dev-meet.html',
    description: '扮成採茶的阿哥或阿妹，先聽對面唱一首老相褒歌，回答三個問題，茶山精靈替你用台語褒回去。',
  },
  {
    src: 'demo.html',
    out: 'demo.html',
    dev: 'dev-demo.html',
    description: '《聽！來自坪林的聲音》手機互動的幾個版本，給組員試玩比較。',
  },
  {
    src: 'admin.html',
    out: 'admin.html',
    dev: 'dev-admin.html',
    description: '工作人員用。',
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
const scripts = fs.readdirSync(path.join(ROOT, 'js')).filter((f) => f.endsWith('.js'));
for (const f of scripts) fs.copyFileSync(path.join(ROOT, 'js', f), path.join(OUT, 'js', f));

console.log(`site/ 完成：${built.map((p) => `${p.src} → ${p.out}`).join('、')} ＋ js/（${scripts.join('、')}）；${built.map((p) => p.dev).join('、')} 已同步`);
if (skipped.length) console.log(`跳過（原始檔還不存在）：${skipped.join('、')}`);
