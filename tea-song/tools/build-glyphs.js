#!/usr/bin/env node
/*
 * 手機與投影幕的字型畫得出哪些字 → lib/spirit/glyph-ranges.json（lib/spirit/glyphs.js 讀它）
 *
 *   node tools/build-glyphs.js              從 Google Fonts 抓 CSS（要網路；用新版 Chrome 的 UA，才會拿到分塊的 unicode-range）
 *   node tools/build-glyphs.js --css a.css  用存好的 CSS（離線）
 *
 * 讀 meet.html 的 Google Fonts <link>，投影幕與後台（stage、admin）要用同一個網址，否則丟錯
 * （投影幕另外多載一個毛筆字型 LXGW WenKai TC 給寫字的動畫用，比的時候不算它）。
 * 2026-12-04 拿掉了舊頁面 spirit.html、duet.html、demo.html，不再比它們。把每個 @font-face 的 unicode-range 合起來、
 * 併成不重疊的區段，存成差值編碼：[第一段開頭, 長度-1, 到下一段的間隔, 長度-1, …]。
 * 字型（或網址）換了就重跑一次，再跑測試（test/glyphs.test.js）；這個 JSON 要一起 commit，測試不碰網路。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'lib', 'spirit', 'glyph-ranges.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const SAME_PAGES = ['stage.html', 'admin.html'];
// 投影幕寫字動畫的毛筆字型：只有投影幕載，不在比較之內
const EXTRA_FAMILY_RE = /&family=LXGW\+WenKai\+TC[^&]*/g;

function fontHref(file) {
  const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const m = /href="(https:\/\/fonts\.googleapis\.com\/css2\?[^"]+)"/.exec(html);
  if (!m) throw new Error(`${file}：找不到 Google Fonts 的 <link>`);
  return m[1].replace(/&amp;/g, '&');
}

/** CSS → 合併好的 [[start, end], …] */
function rangesFromCss(css) {
  const all = [];
  for (const m of css.matchAll(/unicode-range:\s*([^;}]+)/g)) {
    for (const part of m[1].split(',')) {
      const r = /U\+([0-9A-F?]+)(?:-([0-9A-F]+))?/i.exec(part.trim());
      if (!r) continue;
      if (r[1].includes('?')) all.push([parseInt(r[1].replace(/\?/g, '0'), 16), parseInt(r[1].replace(/\?/g, 'F'), 16)]);
      else all.push([parseInt(r[1], 16), parseInt(r[2] || r[1], 16)]);
    }
  }
  if (!all.length) throw new Error('CSS 裡沒有 unicode-range（UA 太舊？）');
  all.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of all) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

function encode(merged) {
  const out = [];
  let prevEnd = -1;
  for (const [s, e] of merged) {
    out.push(prevEnd < 0 ? s : s - prevEnd - 1, e - s);
    prevEnd = e;
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const href = fontHref('meet.html');
  for (const f of SAME_PAGES) {
    if (fontHref(f).replace(EXTRA_FAMILY_RE, '') !== href) throw new Error(`${f} 的字型網址和 meet.html 不一樣，先統一再跑`);
  }
  let css;
  const at = args.indexOf('--css');
  if (at >= 0) css = fs.readFileSync(args[at + 1], 'utf8');
  else {
    const res = await fetch(href, { headers: { 'user-agent': UA } });
    if (!res.ok) throw new Error(`抓 CSS 失敗：${res.status}`);
    css = await res.text();
  }
  const merged = rangesFromCss(css);
  const count = merged.reduce((n, [s, e]) => n + e - s + 1, 0);
  const json = { css: href, ua: UA, fetchedAt: new Date().toISOString().slice(0, 10), count, ranges: encode(merged) };
  fs.writeFileSync(OUT, JSON.stringify(json) + '\n');
  console.log(`${path.relative(ROOT, OUT)}：${merged.length} 段、${count} 個字碼`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { rangesFromCss, encode };
