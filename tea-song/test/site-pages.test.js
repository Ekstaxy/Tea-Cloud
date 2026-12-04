/*
 * 網站只剩四個網址（2026-12-04 使用者：「只需要後台、前台、手機遊戲（meet）、實驗室」）的測試（node:test）
 * 執行：node --test test/site-pages.test.js
 *
 *   /admin 後台、/stage 前台（投影端）、/meet 手機遊戲；/lab 精靈實驗室只在本機（tools/dev-server.js）。
 *   / 轉到 /meet（vercel.json 的 redirects、dev-server 都是暫時的 302／307，不是永久的）。
 *   拿掉的：原本 / 的精靈首頁（版本 A、B）、/tree、/quiz、/duet（版本 C、D）、/demo，還有 /api/spirit。
 * build-site 在暫存資料夾裡跑，不動專案裡的 site/；dev-server 只 require 它的 handle，不開固定的 port。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const KEPT = ['meet.html', 'stage.html', 'admin.html'];
const REMOVED_PAGES = ['spirit.html', 'index.html', 'quiz.html', 'duet.html', 'demo.html'];
const REMOVED_DEV = ['dev-spirit.html', 'dev.html', 'dev-quiz.html', 'dev-duet.html', 'dev-demo.html'];
const REMOVED_JS = ['tea-tree.js', 'engine.js', 'quiz.js'];
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('舊頁面、它們的 dev-*.html、只給它們用的 js 和 /api/spirit 都刪了', () => {
  for (const f of [...REMOVED_PAGES, ...REMOVED_DEV, 'api/spirit.js', 'dev/tree-demo.html', 'dev/cloud-test.html']) {
    assert.ok(!fs.existsSync(path.join(ROOT, f)), f + ' 還在');
  }
  for (const f of REMOVED_JS) assert.ok(!fs.existsSync(path.join(ROOT, 'js', f)), 'js/' + f + ' 還在');
  // 這兩個看起來像茶樹、測驗用的，其實 lib/spirit 和 database/scripts 還要用
  for (const f of ['js/tailo.js', 'js/dict.js']) assert.ok(fs.existsSync(path.join(ROOT, f)), f + ' 要留著');
  for (const f of [...KEPT, 'lab.html', 'api/admin.js', 'api/central.js', 'api/duet.js', 'api/word.js', 'api/lab.js']) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), f + ' 要留著');
  }
});

test('build-site：只包 meet、stage、admin 三頁（加上它們載入的 js），用不到的 js 不會出現在 site/js', () => {
  const src = read('tools/build-site.js');
  const pages = [...src.matchAll(/src: '([^']+)',\s*out: '([^']+)',\s*dev: '([^']+)'/g)].map((m) => m.slice(1));
  assert.deepEqual(pages, [['stage.html', 'stage.html', 'dev-stage.html'], ['meet.html', 'meet.html', 'dev-meet.html'], ['admin.html', 'admin.html', 'dev-admin.html']]);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tea-site-build-'));
  try {
    fs.mkdirSync(path.join(tmp, 'tools'));
    fs.copyFileSync(path.join(ROOT, 'tools', 'build-site.js'), path.join(tmp, 'tools', 'build-site.js'));
    fs.cpSync(path.join(ROOT, 'js'), path.join(tmp, 'js'), { recursive: true });
    for (const f of [...KEPT, 'lab.html']) fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f));
    execFileSync(process.execPath, [path.join(tmp, 'tools', 'build-site.js')], { stdio: 'ignore' });
    assert.deepEqual(fs.readdirSync(path.join(tmp, 'site')).sort(), ['admin.html', 'js', 'meet.html', 'stage.html']);
    // site/js 只放三頁真的載入的檔案；dict.js、tailo.js、songs.js 留在 js/ 給 Node 端，不再是公開網址
    const js = fs.readdirSync(path.join(tmp, 'site', 'js')).sort();
    const loaded = new Set(KEPT.flatMap((f) => [...read(f).matchAll(/<script[^>]*\ssrc="js\/([^"]+\.js)"/g)].map((m) => m[1])));
    assert.deepEqual(js, [...loaded].sort());
    assert.deepEqual(js, ['hanzi-writer.min.js', 'meet-card.js', 'meet-openers.js', 'meet.js', 'spirit-questions.js', 'stage-brush.js', 'stage-leaves.js', 'stage-video.js']);
    for (const f of [...REMOVED_JS, 'dict.js', 'tailo.js', 'songs.js']) assert.ok(!js.includes(f), f);
    for (const f of js) assert.equal(fs.readFileSync(path.join(tmp, 'site', 'js', f), 'utf8'), read('js/' + f), f);
    for (const f of ['dev-meet.html', 'dev-stage.html', 'dev-admin.html']) assert.ok(fs.existsSync(path.join(tmp, f)), f);
    for (const f of REMOVED_DEV) assert.ok(!fs.existsSync(path.join(tmp, f)), f);
    assert.ok(!fs.existsSync(path.join(tmp, 'site', 'lab.html')), '實驗室不部署');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('vercel.json：/ 暫時轉到 /meet（不是永久的，之後可以改）；舊頁面沒有另外的轉址', () => {
  const v = JSON.parse(read('vercel.json'));
  assert.deepEqual(v.redirects, [{ source: '/', destination: '/meet', permanent: false }]);
  assert.equal(v.cleanUrls, true);
  assert.equal(v.outputDirectory, 'site');
  // 後台的防嵌入標頭照舊
  assert.deepEqual(v.headers.map((h) => h.source), ['/admin', '/admin.html']);
  const ignore = read('.vercelignore').split(/\r?\n/).map((l) => l.trim());
  for (const f of [...REMOVED_DEV, 'dev']) assert.ok(!ignore.includes(f), '.vercelignore 還列著 ' + f);
  for (const f of ['dev-meet.html', 'dev-stage.html', 'dev-admin.html', 'lab.html', 'api/lab.js', '.env*', '*.MOV', '*.mp4', '*.log']) assert.ok(ignore.includes(f), f);
});

async function withDevServer(fn) {
  const { handle, PAGES } = require(path.join(ROOT, 'tools', 'dev-server.js'));
  const server = http.createServer(handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`, PAGES);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test('dev-server：/ 302 到 /meet（帶著查詢字串）；舊網址、/api/spirit 都是 404', async () => {
  await withDevServer(async (base, PAGES) => {
    assert.deepEqual(PAGES, { '/stage': 'stage.html', '/meet': 'meet.html', '/admin': 'admin.html' });
    for (const [from, to] of [['/', '/meet'], ['/?demo=1', '/meet?demo=1'], ['/?demo=1&x=2', '/meet?demo=1&x=2']]) {
      const r = await fetch(base + from, { redirect: 'manual' });
      assert.equal(r.status, 302, from);
      assert.equal(r.headers.get('location'), to, from);
    }
    for (const p of ['/tree', '/quiz', '/duet', '/demo', '/spirit', '/api/spirit']) {
      const r = await fetch(base + p, { redirect: 'manual' });
      assert.equal(r.status, 404, p);
      await r.arrayBuffer();
    }
  });
});

test('留下的頁面不連到拿掉的頁面、不打 /api/spirit；手機只打 /api/duet（POST）與 /api/word', () => {
  for (const f of [...KEPT, 'lab.html']) {
    const src = read(f);
    assert.ok(!src.includes('/api/spirit'), f + ' 打 /api/spirit');
    assert.ok(!/href="\/?(tree|quiz|duet|demo|spirit)(\.html)?["?#]/.test(src), f + ' 連到舊頁面');
    assert.ok(!/href="\/?index\.html/.test(src), f + ' 連到舊首頁');
    assert.ok(!/location(\.href)?\s*=\s*['"`]\/(tree|quiz|duet|demo)?['"`?]/.test(src), f + ' 跳到舊頁面');
  }
  const meet = read('meet.html');
  const calls = [...meet.matchAll(/fetch\('([^']+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual([...new Set(calls)], ['/api/duet', '/api/word']);
});
