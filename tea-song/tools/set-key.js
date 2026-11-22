#!/usr/bin/env node
/*
 * 把 Anthropic API 金鑰存到 tea-song/.env.local，只給本機的範例生成與評分程式用。
 *   node tools/set-key.js
 * 輸入時只顯示星號；.env.local 已列在 .vercelignore，不會被上傳。之後的程式用 node --env-file=.env.local 讀它。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', '.env.local');
const stdin = process.stdin;
let key = '';

function finish() {
  if (stdin.isTTY) stdin.setRawMode(false);
  stdin.pause();
  process.stdout.write('\n');
  key = key.trim();
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) {
    console.log('這看起來不像 Anthropic API 金鑰，沒有存。');
    process.exit(1);
  }
  fs.writeFileSync(FILE, 'ANTHROPIC_API_KEY=' + key + '\n', { mode: 0o600 });
  console.log('已存到 tea-song/.env.local（不會上傳到網站；不需要時直接刪掉這個檔案）。');
  process.exit(0);
}

process.stdout.write('貼上 Anthropic API 金鑰後按 Enter（只顯示星號）：');
if (stdin.isTTY) stdin.setRawMode(true);
stdin.setEncoding('utf8');
stdin.resume();
stdin.on('data', (chunk) => {
  for (const ch of chunk) {
    if (ch === '\r' || ch === '\n') return finish();
    if (ch === '\u0003') { process.stdout.write('\n'); process.exit(130); }
    if (ch === '\u0008' || ch === '\u007f') {
      if (key) { key = key.slice(0, -1); process.stdout.write('\b \b'); }
      continue;
    }
    key += ch;
    process.stdout.write('*');
  }
});
