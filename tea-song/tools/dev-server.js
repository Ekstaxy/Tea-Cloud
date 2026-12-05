#!/usr/bin/env node
/*
 * 本機試用伺服器：網頁＋真的 /api/* 函式（不用部署）。
 *   node --env-file=.env.local tools/dev-server.js [port]
 * 每次開頁面都重新跑 build-site，每次打 API 都重新載入 api/ 與 lib/，改了程式不用重開。
 * 只聽 localhost；要用手機試，請部署到 Vercel。
 * 頁面：/meet（手機遊戲）、/stage（前台，投影端）、/admin（後台）、/lab（精靈實驗室，只在本機）；
 * / 轉到 /meet（302，帶著 ?後面的參數；和 vercel.json 的 redirects 一樣）。
 * 2026-12-04 拿掉了舊頁面 /tree、/quiz、/duet（版本 C、D）、/demo，現在都是 404；原本 / 的精靈首頁（版本 A、B）也拿掉了，/ 改成轉到 /meet。
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'site');
const PORT = Number(process.argv[2] || 5183);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
const PAGES = { '/stage': 'stage.html', '/meet': 'meet.html', '/admin': 'admin.html', '/sing': 'sing.html' };

function freshRequire(file) {
  for (const k of Object.keys(require.cache)) {
    if (k.startsWith(path.join(ROOT, 'api')) || k.startsWith(path.join(ROOT, 'lib')) || k.startsWith(path.join(ROOT, 'js'))) delete require.cache[k];
  }
  return require(file);
}

function serveFile(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    const api = p.match(/^\/api\/([a-z-]+)$/);
    if (api) {
      const file = path.join(ROOT, 'api', api[1] + '.js');
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end('no such api'); }
      const handler = freshRequire(file);
      return await (handler.default || handler)(req, res);
    }
    // 精靈實驗室：只在本機用的完整網頁，不經過 build-site、也不會部署（見 .vercelignore）
    if (p === '/lab' || p === '/lab.html') return serveFile(res, path.join(ROOT, 'lab.html'));
    // 首頁沒有頁面：轉到手機遊戲（同 vercel.json 的 redirects，不是永久的）
    if (p === '/') {
      res.writeHead(302, { Location: '/meet' + url.search, 'cache-control': 'no-store' });
      return res.end();
    }
    const page = PAGES[p] || (p.endsWith('.html') ? p.slice(1) : null);
    if (page) {
      execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build-site.js')], { stdio: 'ignore' });
      return serveFile(res, path.join(SITE, page));
    }
    if (p.startsWith('/js/')) return serveFile(res, path.join(ROOT, 'js', path.basename(p)));
    res.writeHead(404);
    res.end('not found');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}

// 直接執行才開伺服器；測試 require 它，只拿 handle（test/site-pages.test.js）
if (require.main === module) {
  http.createServer(handle).listen(PORT, '127.0.0.1', () => {
    console.log(`手機遊戲：http://localhost:${PORT}/meet   投影端：http://localhost:${PORT}/stage   後台：http://localhost:${PORT}/admin   演唱者字卡：http://localhost:${PORT}/sing   精靈實驗室：http://localhost:${PORT}/lab`);
    console.log(process.env.ANTHROPIC_API_KEY ? '金鑰：已從 .env.local 讀到' : '金鑰：沒有讀到（請用 node --env-file=.env.local 啟動）');
  });
}

module.exports = { handle, PAGES };
