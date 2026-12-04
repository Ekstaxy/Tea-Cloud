/*
 * 後台頁面 admin.html（/admin）：頁面的格式、密碼只放 sessionStorage、純計算的小工具、build-site 包得出 site/admin.html
 * 執行：node --test test/admin-page.test.js
 * API 本身在 test/admin.test.js。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const PAGE = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');

/** admin.html「後台的小工具」那一段 */
function helpers() {
  const a = PAGE.indexOf('// ---------- 後台的小工具（');
  const b = PAGE.indexOf('// ---------- 小工具到這裡');
  assert.ok(a >= 0 && b > a, 'admin.html 要有「後台的小工具」那一段');
  return new Function(`'use strict'; ${PAGE.slice(a, b)}
    return { fmtClock, fmtWhen, fmtMinSec, splitWords, cooldownLeft, dueLeft, statusOf, displayText, displayShort, marksFor, usedList, logText,
      refreshResult, previewText, roomText, songKey, giveCheck, refreshNote, leftText, heldText, pollMs, heldUntilOf };`)();
}

test('後台頁面：Artifact 格式（沒有 doctype）、標題、noindex 在 <style> 前面（build-site 搬進 head）', () => {
  assert.ok(!/<!doctype|<html[\s>]|<head[\s>]|<body[\s>]/i.test(PAGE));
  assert.match(PAGE, /^<title>茶山後台<\/title>/);
  const robots = PAGE.indexOf('<meta name="robots" content="noindex, nofollow">');
  assert.ok(robots > 0 && robots < PAGE.indexOf('<style>'));
});

test('後台頁面：密碼只走 X-Admin-Key 標頭、只放 sessionStorage；網址不帶查詢字串；字都用 textContent', () => {
  assert.match(PAGE, /'X-Admin-Key': key \|\| getKey\(\)/);
  assert.match(PAGE, /sessionStorage\.setItem\(KEY_STORE, k\)/);
  assert.ok(!/localStorage/.test(PAGE), '不碰 localStorage');
  const urls = PAGE.match(/fetch\(([^,]+),/g) || [];
  assert.deepEqual(urls, ["fetch('/api/admin',"], '只打 /api/admin，不帶查詢字串');
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(PAGE), '不用 innerHTML');
  assert.match(PAGE, /type="password" autocomplete="current-password"/);
});

test('後台頁面：給工作人員看的字沒有 AI、阿山；觀眾的頁面都不連到 /admin', () => {
  assert.ok(!/\bAI\b|阿山|人工智慧/.test(PAGE));
  for (const f of ['stage.html', 'meet.html']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(!/href="[^"#]*admin/.test(src) && !/['"]\/admin['"]/.test(src), f + ' 連到後台了');
  }
});

test('後台頁面：build-site 包出 site/admin.html（noindex 在 head 裡）＋ dev-admin.html；dev-server 有 /admin；.vercelignore 有 dev-admin.html', () => {
  const build = fs.readFileSync(path.join(ROOT, 'tools', 'build-site.js'), 'utf8');
  assert.match(build, /src: 'admin\.html',\s*out: 'admin\.html',\s*dev: 'dev-admin\.html'/);
  assert.match(fs.readFileSync(path.join(ROOT, 'tools', 'dev-server.js'), 'utf8'), /'\/admin': 'admin\.html'/);
  assert.ok(fs.readFileSync(path.join(ROOT, '.vercelignore'), 'utf8').split(/\r?\n/).includes('dev-admin.html'));
  // 在暫存資料夾裡跑一次 build-site（不動專案裡的 site/）
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tea-admin-build-'));
  try {
    fs.mkdirSync(path.join(tmp, 'tools'));
    fs.copyFileSync(path.join(ROOT, 'tools', 'build-site.js'), path.join(tmp, 'tools', 'build-site.js'));
    fs.cpSync(path.join(ROOT, 'js'), path.join(tmp, 'js'), { recursive: true });
    for (const f of ['admin.html', 'stage.html']) fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f));
    execFileSync(process.execPath, [path.join(tmp, 'tools', 'build-site.js')], { stdio: 'ignore' });
    const out = fs.readFileSync(path.join(tmp, 'site', 'admin.html'), 'utf8');
    assert.ok(out.startsWith('<!doctype html>'));
    const head = out.slice(0, out.indexOf('</head>'));
    assert.match(head, /<meta name="robots" content="noindex, nofollow">/);
    assert.match(head, /<title>茶山後台<\/title>/);
    assert.equal(fs.readFileSync(path.join(tmp, 'dev-admin.html'), 'utf8'), out);
    assert.ok(!/href="[^"]*admin/.test(fs.readFileSync(path.join(tmp, 'site', 'stage.html'), 'utf8')), '投影端不連到後台');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('後台小工具：給字框的切法和伺服器一樣（空白、換行、逗號、頓號、分號；重複的只算一次）', () => {
  const { splitWords } = helpers();
  const central = require('../lib/spirit/central.js');
  const samples = ['茶 霧', '茶，霧、坪林;山；水\n茶山的歌\t月', '  茶  ', '', '茶 茶 茶,霧'];
  for (const s of samples) assert.deepEqual(splitWords(s), central.splitStaffWords(s), JSON.stringify(s));
  assert.deepEqual(splitWords('茶,霧、坪林'), ['茶', '霧', '坪林']);
});

test('後台小工具：狀態列的藥丸（寫歌中 > 休息中 > 待寫幾個 > 沒有待寫）、冷卻倒數照伺服器的時間', () => {
  const { statusOf, cooldownLeft, fmtMinSec } = helpers();
  const base = { now: 1000000, receivedAt: 5000, generating: false, fail: null, pending: [] };
  assert.deepEqual(statusOf(null, 0), { text: '讀取中…', kind: 'idle' });
  assert.deepEqual(statusOf(base, 5000), { text: '沒有待寫的詞', kind: 'idle' });
  assert.deepEqual(statusOf({ ...base, pending: ['茶', '霧'] }, 5000), { text: '待寫 2 個詞', kind: 'wait' });
  const cool = { ...base, pending: ['茶'], fail: { fails: 1, until: 1000000 + 80000 } };
  assert.equal(cooldownLeft(cool, 5000), 80);
  assert.equal(cooldownLeft(cool, 5000 + 30000), 50, '這台的時間過了 30 秒');
  assert.equal(cooldownLeft(cool, 5000 + 90000), 0);
  assert.deepEqual(statusOf(cool, 5000), { text: '休息中，1:20 後再寫', kind: 'cool' });
  assert.deepEqual(statusOf({ ...cool, generating: true }, 5000), { text: '正在寫新歌…', kind: 'gen' });
  assert.equal(fmtMinSec(5), '0:05');
  assert.equal(fmtMinSec(65.4), '1:05');
  assert.equal(fmtMinSec(-3), '0:00');
});

test('後台小工具：版面的說明、紀錄的一行字、待寫的空位', () => {
  const { displayText, displayShort, logText, roomText } = helpers();
  assert.equal(displayText({ mode: 'full', black: 40, pot: 5 }), '全螢幕');
  assert.equal(displayText(null), '全螢幕');
  // 茶壺不再定時浮上來（2026-12）：說明不提 pot（舊的設定照樣存著）
  assert.equal(displayText({ mode: 'half', black: 50, pot: 3 }), '右半邊・黑 50%');
  assert.equal(displayText({ mode: 'half', black: 60, pot: 0 }), '右半邊・黑 60%');
  assert.equal(displayShort({ mode: 'half', black: 55, pot: 3 }), '右半邊・黑 55%');
  assert.equal(logText({ act: 'add', words: ['茶', '霧'], at: 1 }), '給字「茶、霧」');
  assert.equal(logText({ act: 'remove', words: ['茶'], songDropped: true }), '拿掉「茶」，用到它的歌也撤下');
  assert.equal(logText({ act: 'drop_song', where: 'current' }), '撤下目前的歌');
  assert.equal(logText({ act: 'refresh', ok: false }), '馬上寫一首新歌：沒寫成');
  assert.equal(logText({ act: 'display', mode: 'half', black: 40, pot: 5 }), '換版面：右半邊・黑 40%');
  assert.equal(logText({ act: 'cancel', words: ['幹部'] }), '取消剛送來的「幹部」');
  assert.equal(roomText({ room: 22, pendingMax: 30, roomReserve: 5 }), '待寫還有 22 個空位（另外留 5 個給觀眾）');
  assert.equal(roomText({ room: 0, pendingMax: 30, roomReserve: 5 }), '待寫快滿了（另外留 5 個給觀眾），等投影幕寫掉幾個再送');
  assert.equal(logText({ act: 'drop_song', where: 'archive' }), '撤下更早的一首歌');
  assert.equal(roomText(null), '');
});

test('後台小工具：歌裡用到的詞標出來（長的先找、不重疊）；馬上寫的每一種回應都有話說', () => {
  const { marksFor, usedList, refreshResult, previewText } = helpers();
  const chars = Array.from('坪林透早霧罩山');
  assert.deepEqual(marksFor(chars, ['坪林', '霧', { han: '山' }]), [true, true, false, false, true, false, true]);
  assert.deepEqual(marksFor(Array.from('茶山茶'), ['茶山', '茶']), [true, true, true]);
  assert.deepEqual(marksFor(chars, []), chars.map(() => false));
  assert.deepEqual(usedList(['茶', { han: '茶' }, '霧', null]), ['茶', '霧']);
  assert.equal(refreshResult(200, { song: { title: '坪林茶山歌' } }).kind, 'ok');
  assert.match(refreshResult(200, { song: { title: '坪林茶山歌' } }).text, /〈坪林茶山歌〉/);
  assert.equal(refreshResult(202, { generating: true }).kind, 'wait');
  assert.match(refreshResult(409, { error: '詞庫裡還沒有詞，先給幾個詞' }).text, /先給幾個詞/);
  assert.equal(refreshResult(500, { error: '這次沒寫成', reason: 'service', message: '寫歌的服務連不上（設定或帳號有問題），再按也一樣，請找技術人員', cooldownS: 75 }).text,
    '這次沒寫成：寫歌的服務連不上（設定或帳號有問題），再按也一樣，請找技術人員。');
  assert.ok(!/自己再試/.test(refreshResult(500, { cooldownS: 75 }).text), '會不會自己再試由按鈕下面那一行說');
  assert.equal(refreshResult(409, { error: '詞庫裡還沒有詞，先給幾個詞' }).kind, 'empty');
  assert.equal(refreshResult(409, { error: '寫好的歌用到剛拿掉的「茶」，沒有放上去；可以再按一次', code: 'removed_word' }).kind, 'err');
  assert.equal(refreshResult(429, { error: '剛剛才按過，等十幾秒再按' }).text, '剛剛才按過，等十幾秒再按');
  assert.match(refreshResult(0, null).text, /連線斷了/);
  assert.equal(refreshResult(503, { error: '精靈暫時休息中' }).text, '精靈暫時休息中');
  assert.equal(previewText({ entries: 3, inPending: true, inSong: true, inRecent: 2 }),
    '詞庫裡有 3 筆；還在待寫（拿掉就不會寫進新歌）；目前的歌用到它；之前的歌有 2 首用到它。');
  assert.equal(previewText({ entries: 0, inPending: false, inSong: false, inRecent: 0 }), '詞庫、待寫和歌裡都沒有這個詞。');
});

test('後台小工具：給字框先檢查漢字與長度（不能用的另外算）；馬上寫下面那一行只在有待寫的詞時說投影幕會自己再試；詞太少時提醒；拿掉前說投影幕還剩幾首', () => {
  const { giveCheck, refreshNote, leftText } = helpers();
  assert.deepEqual(giveCheck(['茶', '坪林茶山', 'abc', '坪林的茶山', '茶!'], 4), { ok: ['茶', '坪林茶山'], bad: ['abc', '坪林的茶山', '茶!'] });
  const words = Array.from({ length: 9 }, (_, i) => ({ han: '詞' + i }));
  const st = { pending: ['茶'], words, next: ['茶'], due: true, fewWords: 8 };
  assert.match(refreshNote(st, 40), /0:40 後會自己再試/);
  assert.match(refreshNote({ ...st, pending: [] }, 40), /投影幕不會自己再寫/);
  assert.ok(!/自己再試/.test(refreshNote({ ...st, pending: [] }, 40)));
  assert.match(refreshNote({ ...st, words: words.slice(0, 3) }, 0), /詞庫只有 3 個詞，建議先給 8 個以上/);
  assert.equal(refreshNote(st, 0), '下一首一定會用到：茶（投影幕半分鐘內會寫）');
  // 兩分鐘一首（2026-12-04）：還沒 due 就說還要多久，不說半分鐘
  assert.equal(refreshNote({ ...st, due: false }, 0, 80), '下一首一定會用到：茶（投影幕大約 1:20 後寫）');
  assert.equal(refreshNote({ ...st, due: false }, 0, 0), '下一首一定會用到：茶');
  assert.match(leftText({ songsLeft: 2 }), /還有 2 首/);
  assert.match(leftText({ songsLeft: 0 }), /暫時沒有歌/);
  assert.equal(leftText(null), '');
});

test('後台小工具：投影幕還要多久寫下一首（dueAt）照伺服器的時間；「給字」下面說有新詞時大約每兩分鐘寫一首，不再說半分鐘內寫', () => {
  const { dueLeft } = helpers();
  const st = { now: 1000000, receivedAt: 5000, dueAt: 1000000 + 90000 };
  assert.equal(dueLeft(st, 5000), 90);
  assert.equal(dueLeft(st, 5000 + 30000), 60, '這台的時間過了 30 秒');
  assert.equal(dueLeft(st, 5000 + 200000), 0);
  assert.equal(dueLeft({ ...st, dueAt: null }, 5000), 0);
  assert.equal(dueLeft(null, 5000), 0);
  assert.ok(PAGE.includes('有新詞時，投影幕大約每兩分鐘寫一首新歌'));
  assert.ok(!PAGE.includes('投影幕半分鐘內會把這些詞寫進新歌'));
  assert.ok(PAGE.includes('refreshNote(st, cooldownLeft(st, Date.now()), dueLeft(st, Date.now()))'));
});

test('後台頁面：拿掉詞時「用到這個詞的歌也一起撤下」預設不勾；撤下後一首都不剩要按兩次；登入後清掉密碼框；以往的歌先收起來', () => {
  assert.ok(PAGE.includes("$('#remove-drop').checked = false;"));
  assert.ok(!PAGE.includes("$('#remove-drop').checked = songs"));
  assert.ok(PAGE.includes('removePreview.songsLeft === 0 && !removeArmed'));
  assert.match(PAGE, /setKey\(key\);\s*\$\('#key'\)\.value = '';/);
  assert.ok(PAGE.includes("el('details', 'fold')"));
});

test('後台頁面：投影幕版面——黑色寬度一格 1%；「還沒套用」；滑桿下面有影片大小、預覽的說明；套用成功也告訴同一個瀏覽器的投影幕', () => {
  assert.match(PAGE, /id="black" min="30" max="70" step="1"/);
  assert.match(PAGE, /<span class="tag warn" id="display-dirty" hidden>還沒套用<\/span>/);
  assert.match(PAGE, /<p class="hint" id="film-size"><\/p>/);
  assert.match(PAGE, /id="preview-msg"/);
  assert.match(PAGE, /tell\(\{ type: 'display', display: r\.body\.display \}\);/);
  assert.match(PAGE, /tell\(\{ type: 'preview', black: b \}\);/);
  assert.match(PAGE, /if \(previewOn\) tell\(\{ type: 'preview-end' \}\);/);
  // 這一頁看不到、登出時收掉預覽
  assert.match(PAGE, /if \(document\.hidden\) previewStop\(\);/);
  assert.match(PAGE, /function showLogin\(text\) \{\s*stopPolling\(\);\s*previewStop\(\);/);
  assert.match(PAGE, /三分鐘沒套用，投影幕回到原本的/);
});

test('後台頁面：拉黑色寬度的滑桿時下面的版面不動（Chrome 會放掉拉到一半的滑桿）——預覽說明一直佔著位置、字裡沒有滑桿的值、字沒變就不寫', () => {
  assert.match(PAGE, /#preview-msg, #preview-msg:empty \{ display: block; min-height: 3em; \}/);
  const fn = PAGE.slice(PAGE.indexOf('function renderPreviewMsg()'), PAGE.indexOf('function renderFilmSize()'));
  assert.ok(fn.length > 100);
  assert.ok(!/\$\('#black'\)\.value[\s\S]*' \+ b \+ '/.test(fn) && !/\+ b \+/.test(fn), '說明的字裡不放滑桿的值（每一格都會變）');
  assert.match(fn, /sayIf\(node, text, 'info'\);/);
  assert.ok(!/\bsay\(node/.test(fn));
  assert.match(PAGE, /const sayIf = \(node, text, kind\) => \{/);
  // 影片大小那一行也是變了才寫
  assert.match(PAGE.slice(PAGE.indexOf('function renderFilmSize()')), /if \(node\.textContent !== text\) node\.textContent = text;/);
});

test('後台頁面：左邊的影片——不是影片檔先擋；別的瀏覽器存的提醒；「投影幕：」那一行變了才寫，播到哪裡另外放；無障礙標籤', () => {
  assert.match(PAGE, /if \(!SV\.isVideoFile\(file\)\) \{/);
  assert.match(PAGE, /投影幕要用這個瀏覽器（同一個 Chrome）開 \/stage 才放得出來/);
  assert.match(PAGE, /<div class="now-display" id="film-now-box"><p id="film-now" role="status">讀取中…<\/p><span class="film-time" id="film-time"><\/span><\/div>/);
  const now = PAGE.slice(PAGE.indexOf('function renderFilmNow()'), PAGE.indexOf('async function renderFilmFile()'));
  assert.match(now, /if \(node\.textContent !== text\) node\.textContent = text;/);
  assert.match(now, /if \(t\.textContent !== time\) t\.textContent = time;/);
  assert.match(PAGE, /<progress id="film-progress" max="1" value="0" aria-label="存影片進度">/);
  assert.match(PAGE, /id="display-btn" type="button" aria-describedby="display-dirty"/);
  assert.ok(!/film-mute[\s\S]{0,200}aria-pressed/.test(PAGE.slice(PAGE.indexOf('function renderFilmSound()'))), '開聲音／靜音的字已經說了按了會怎樣');
  // 存的進度只寫在進度條旁邊（不會一直唸）
  assert.ok(!/say\(msg, '存進這台電腦的瀏覽器… ' \+ Math\.floor/.test(PAGE));
});

test('後台頁面：左邊的影片——js/stage-video.js 在主程式前面載入；選檔案（video/*、.mov）、拿掉、音量；影片不進任何請求', () => {
  const tag = '<script src="js/stage-video.js"></script>';
  const s = PAGE.indexOf(tag);
  assert.ok(s > 0 && /^\s*<script>\s*\(function \(\) \{/.test(PAGE.slice(s + tag.length)), '緊接在主程式前面');
  assert.match(PAGE, /<section class="card cut-b" id="sec-film" aria-labelledby="h-film">/);
  const input = (PAGE.match(/<input type="file" id="film-input"[^>]*>/) || [''])[0];
  assert.match(input, /accept="[^"]*video\/\*[^"]*"/);
  assert.match(input, /accept="[^"]*\.mov[^"]*"/);
  for (const id of ['film-now', 'film-file', 'film-choose', 'film-remove', 'film-progress', 'film-msg', 'film-vol', 'film-mute', 'film-persist']) {
    assert.ok(PAGE.includes('id="' + id + '"'), id);
  }
  assert.match(PAGE, /#sec-display \{ order: 5; \} #sec-film \{ order: 6; \} #sec-log \{ order: 7; \}/);
  assert.match(PAGE, /new BroadcastChannel\(SV\.CHANNEL\)/);
  assert.ok(!/FormData|sendBeacon|XMLHttpRequest|WebSocket/.test(PAGE), '影片不經過網路');
  assert.match(PAGE, /'再按一次拿掉'/);
  assert.match(PAGE, /影片只存在這台電腦的瀏覽器裡，不會上傳。/);
});

test('後台頁面：build-site 把 js/stage-video.js 放進 site/js/（/admin 和 /stage 都從 js/ 載入）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tea-video-build-'));
  try {
    fs.mkdirSync(path.join(tmp, 'tools'));
    fs.copyFileSync(path.join(ROOT, 'tools', 'build-site.js'), path.join(tmp, 'tools', 'build-site.js'));
    fs.cpSync(path.join(ROOT, 'js'), path.join(tmp, 'js'), { recursive: true });
    for (const f of ['admin.html', 'stage.html']) fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f));
    execFileSync(process.execPath, [path.join(tmp, 'tools', 'build-site.js')], { stdio: 'ignore' });
    assert.equal(fs.readFileSync(path.join(tmp, 'site', 'js', 'stage-video.js'), 'utf8'), fs.readFileSync(path.join(ROOT, 'js', 'stage-video.js'), 'utf8'));
    for (const f of ['admin.html', 'stage.html']) assert.match(fs.readFileSync(path.join(tmp, 'site', f), 'utf8'), /<script src="js\/stage-video\.js"><\/script>/, f);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('影片檔不進 git、不部署：git 根目錄的 .gitignore 和 .vercelignore 都擋 .mov／.mp4 等', () => {
  const gi = fs.readFileSync(path.join(ROOT, '..', '.gitignore'), 'utf8').split(/\r?\n/);
  const vi = fs.readFileSync(path.join(ROOT, '.vercelignore'), 'utf8').split(/\r?\n/);
  for (const p of ['*.mov', '*.MOV', '*.mp4', '*.MP4', '*.m4v', '*.webm']) {
    assert.ok(gi.includes(p), '.gitignore 少了 ' + p);
    assert.ok(vi.includes(p), '.vercelignore 少了 ' + p);
  }
});

test('後台：觀眾剛送來的詞——倒數「N 秒後上投影幕」、一鍵取消；讀狀態的間隔（有詞在等、寫歌時 2 秒，平常 5 秒，背景 15 秒）；茶壺時間的欄位拿掉了', () => {
  const { heldText, pollMs, heldUntilOf } = helpers();
  assert.equal(heldText(20000, 5000), '15 秒後上投影幕');
  assert.equal(heldText(20000, 19001), '1 秒後上投影幕');
  assert.equal(heldText(20000, 20000), '已上投影幕');
  assert.equal(pollMs({ held: [] }, false), 5000);
  assert.equal(pollMs({ held: [{ han: '茶', showAt: 1 }] }, false), 2000);
  assert.equal(pollMs({ held: [], generating: true }, false), 2000);
  assert.equal(pollMs({ held: [] }, false, true), 2000, '剛按了馬上寫一首');
  assert.equal(pollMs({ held: [{ han: '茶', showAt: 1 }] }, true), 15000);
  assert.equal(pollMs(null, false), 5000);
  assert.equal(heldUntilOf({ held: [{ han: '茶', showAt: 5 }, { han: '霧', showAt: 9 }, { han: '茶', showAt: 7 }] }, '茶'), 7);
  assert.equal(heldUntilOf({ held: [] }, '茶'), 0);
  assert.ok(!/id="pot"/.test(PAGE), '茶壺多久浮上來的欄位拿掉了');
  assert.ok(!PAGE.includes("$('#pot')"));
  assert.ok(!/茶壺多久浮上來一次/.test(PAGE));
  assert.ok(PAGE.includes("post('cancel', { word: han })"));
  assert.match(PAGE, /觀眾剛送來的詞先等 15 秒才上投影幕，這段時間可以按「取消」/);
  assert.ok(PAGE.includes("saveDisplay({ mode: formMode(), black: Number($('#black').value) })"), '套用時不送 pot（伺服器留著之前的值）');
});

test('後台頁面：左上毛筆字大小——50–150 %、一格 5 %，拉了馬上送給同一個瀏覽器的投影幕（brush 訊息），照投影幕報的大小顯示；沒有投影幕就不能調', () => {
  const box = PAGE.slice(PAGE.indexOf('<div class="opt" id="brush-size-box">'), PAGE.indexOf('</section>', PAGE.indexOf('id="brush-size-box"')));
  assert.ok(PAGE.indexOf('id="brush-size-box"') > PAGE.indexOf('id="film-sound"'), '在「左邊的影片」卡、聲音下面');
  assert.ok(PAGE.indexOf('id="brush-size-box"') < PAGE.indexOf('id="sec-past"'));
  assert.match(box, /<span>左上毛筆字大小<\/span>/);
  assert.match(box, /<input type="range" id="brush-size" min="50" max="150" step="5" value="100" aria-label="左上毛筆字大小"/);
  assert.match(box, /<output id="brush-size-out" for="brush-size">100%<\/output>/);
  assert.match(box, /id="brush-size-reset" type="button">回到 100%<\/button>/);
  assert.match(box, /投影幕上按 \[ 或 \] 也可以調/);
  const fn = PAGE.slice(PAGE.indexOf('function renderBrushSize()'), PAGE.indexOf('function sendBrush()'));
  assert.match(fn, /r\.disabled = !s;/);
  assert.match(fn, /if \(s && s\.brush != null && !recent\) brushWish = s\.brush;/, '照投影幕報的');
  assert.match(fn, /if \(document\.activeElement !== r && !recent\)/, '拉著的時候不蓋掉');
  assert.match(PAGE, /tell\(\{ type: 'brush', size: brushWish \}\);/);
  assert.match(PAGE, /function renderFilmLive\(\) \{\s*renderFilmNow\(\);\s*renderFilmSound\(\);\s*renderBrushSize\(\);/);
  assert.ok(!/\bAI\b|阿山/.test(box));
  // 沒有投影幕時只說一次（第三次審查：兩行一樣的字、第二行看起來像是在說影片），放在兩個控制的上面
  assert.equal((PAGE.match(/投影幕開著才調得到/g) || []).length, 1);
  assert.ok(!PAGE.includes('brush-size-off'));
  const note = PAGE.indexOf('id="film-sound-hint"');
  assert.ok(note > 0 && note < PAGE.indexOf('id="film-sound"') && note > PAGE.indexOf('影片只存在這台電腦的瀏覽器裡'), '影片的說明在上面、兩個控制在下面');
  // 兩排的按鈕一樣寬：滑桿和 % 對齊
  assert.match(PAGE, /\.film-sound-row \.pill-btn \{ min-width: 7\.5em;/);
});
