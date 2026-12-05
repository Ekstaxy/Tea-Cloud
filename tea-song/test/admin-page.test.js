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
      refreshResult, previewText, roomText, songKey, giveCheck, refreshNote, leftText, heldText, pollMs, heldUntilOf,
      resetWhat, resetReady, resetLabel, resetDone, resetLastText, resetSongsNext,
      REMOVE_MANY_MAX, pickState, prunePicked, manyLabel, manyCount, manyPreviewText, manyDoneText, ARM_GAP_MS,
      singCells, singSyllables, singLineCheck, singBody, singBytes, singMove, singKindText, singRoleText, singCountText, singPickRows, singPickMatch, singPickCountText, singSavedText, SING_BODY_MAX };`)();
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
  for (const id of ['film-now', 'film-progress', 'film-msg', 'film-vol', 'film-mute', 'film-persist']) {
    assert.ok(PAGE.includes('id="' + id + '"'), id);
  }
  // 兩支輪流（2026-12-06）：影片 1、影片 2 各一排，各自選、換、拿掉
  for (const n of [1, 2]) {
    for (const id of ['film-slot-', 'film-file-', 'film-choose-', 'film-remove-', 'film-playing-', 'film-bad-']) assert.ok(PAGE.includes('id="' + id + n + '"'), id + n);
  }
  assert.match(PAGE, /#sec-display \{ order: 6; \} #sec-film \{ order: 7; \} #sec-log \{ order: 8; \}/, '演唱者字卡（2026-12-06）排在以往的歌後面');
  assert.match(PAGE, /new BroadcastChannel\(SV\.CHANNEL\)/);
  assert.ok(!/FormData|sendBeacon|XMLHttpRequest|WebSocket/.test(PAGE), '影片不經過網路');
  assert.match(PAGE, /'再按一次拿掉'/);
  assert.match(PAGE, /影片只存在這台電腦的瀏覽器裡，不會上傳。/);
});

// 2026-12-06 使用者：「我的影片要改兩個影片輪流播，幫我能新增上傳兩個影片輪流播」
test('後台頁面：左邊的影片——兩排（影片 1、影片 2）：選影片…／換一支…／拿掉（按兩次）、存到哪一支、輪流的說明、正在放哪一支、哪一支放不出來', () => {
  const card = PAGE.slice(PAGE.indexOf('id="sec-film"'), PAGE.indexOf('</section>', PAGE.indexOf('id="sec-film"')));
  assert.match(card, /<p class="hint" id="film-turns">兩支會輪流播：1 → 2 → 1…；只有一支就重複播。/);
  assert.ok(card.indexOf('id="film-turns"') < card.indexOf('id="film-slot-1"') && card.indexOf('id="film-slot-1"') < card.indexOf('id="film-slot-2"'));
  for (const n of [1, 2]) {
    assert.match(card, new RegExp('<b>影片 ' + n + '</b><span class="tag green" id="film-playing-' + n + '" hidden>正在放</span>'));
    assert.match(card, new RegExp('<button class="btn" id="film-choose-' + n + '" type="button" aria-describedby="film-file-' + n + '">選影片…</button>'));
    assert.match(card, new RegExp('<button class="pill-btn small danger" id="film-remove-' + n + '" type="button" aria-describedby="film-file-' + n + '" hidden>拿掉</button>'));
  }
  assert.equal((card.match(/<input type="file" id="film-input"/g) || []).length, 1, '一個選檔案的框，記著是哪一支（filmFor）');
  const file = PAGE.slice(PAGE.indexOf('async function renderFilmFile()'), PAGE.indexOf('function filmButtons('));
  assert.match(file, /filmMetas = await SV\.slots\(\);/);
  assert.match(file, /\$\('#film-choose-' \+ n\)\.textContent = m \? '換一支…' : '選影片…';/);
  assert.match(file, /'已存：' \+ m\.name/, '開展前看「已存」');
  assert.match(PAGE, /\$\('#film-choose-' \+ n\)\.addEventListener\('click', \(\) => \{\s*if \(filmBusy\) return;\s*filmFor = n;\s*\$\('#film-input'\)\.click\(\);/);
  assert.match(PAGE, /const meta = await SV\.save\(file, \(p, done, total\) => \{[\s\S]*?\}, n\);/, '存到選的那一支');
  assert.match(PAGE, /tell\(\{ type: 'video', id: meta\.id, slot: n \}\);/);
  const rm = PAGE.slice(PAGE.indexOf('async function filmRemove(n)'), PAGE.indexOf('function renderFilmSound()'));
  assert.match(rm, /await SV\.remove\(n\);\s*tell\(\{ type: 'video', id: null, slot: n \}\);/);
  assert.match(rm, /btn\.textContent = '再按一次拿掉';/);
  // 投影幕報的：正在放哪一支、哪一支放不出來；「影片約 W×H」照正在放的那一支
  const slots = PAGE.slice(PAGE.indexOf('function renderFilmSlots()'), PAGE.indexOf('async function renderFilmFile()'));
  assert.match(slots, /row\.classList\.toggle\('playing', on === n\);/);
  assert.match(slots, /'投影幕放不出這一支，先跳過它：' \+ SV\.errorText\(v\.error\)/);
  assert.match(PAGE, /filmMeta = \(st && st\.slot && filmMetas\[st\.slot - 1\]\) \|\| filmMetas\[0\] \|\| filmMetas\[1\] \|\| null;/);
  assert.match(PAGE, /function renderFilmLive\(\) \{[^}]*renderFilmSlots\(\);/);
  assert.ok(!/\bAI\b|阿山/.test(card));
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

// 2026-12-05 使用者：「然後看能不能有幫我清掉歷史紀錄的鈕 不然這些都舊的」
test('後台小工具：清空重新開始——要勾至少一項、打「清空」才按得下去；按鈕上的字照勾的；清空後的說明（清了什麼、備份留 30 天、找誰救回來）；紀錄與上次清空', () => {
  const { resetReady, resetLabel, resetDone, resetLastText, logText, resetWhat, refreshResult, resetSongsNext } = helpers();
  assert.equal(resetReady('清空', true, true), true);
  assert.equal(resetReady(' 清空 ', false, true), true, '頭尾空白不算');
  for (const t of ['', '清', '清 空', '清空了', '清除', null]) assert.equal(resetReady(t, true, true), false, String(t));
  assert.equal(resetReady('清空', false, false), false, '一項都沒勾');
  assert.deepEqual([resetLabel(true, true), resetLabel(true, false), resetLabel(false, true), resetLabel(false, false)],
    ['清空歌和詞', '只清空歌', '只清空詞', '先勾要清空的']);
  const until = new Date(2027, 0, 4, 1, 0).getTime();
  assert.equal(resetDone({ ok: true, songs: true, words: true, n: { songs: 42, onStage: 10, words: 31, entries: 35, total: 31 }, backup: { id: 'x', until } }),
    '清空了：42 首歌（其中 10 首在投影幕上）、31 個詞（累計 31 個）。投影幕半分鐘內變成新的一壺茶。清掉的東西先備份了，留 30 天（到 1/4），要救回來請找開發的人。');
  assert.match(resetDone({ songs: false, words: true, n: { words: 3, total: 4 }, backup: { until } }), /^清空了：3 個詞（累計 4 個）。投影幕的茶壺和左下的葉子半分鐘內變空，歌紙上的歌留著。/);
  // 2026-12-05 檢查：只清歌、詞庫還在 → 投影幕會馬上用詞庫裡的詞寫一首新的（伺服器的 isDue），不能說「有新的詞才寫」
  assert.match(resetDone({ songs: true, words: false, n: { songs: 11, onStage: 3 }, backup: { until } }),
    /^清空了：11 首歌（其中 3 首在投影幕上）。投影幕半分鐘內換成新的一壺茶；詞庫裡還有詞，會馬上用那些詞寫一首新的。/);
  assert.match(resetDone({ songs: true, words: true, n: { songs: 0, onStage: 0, words: 0, total: 0 }, backup: { until } }), /^清空了：0 首歌、0 個詞/);
  assert.equal(resetSongsNext(true), '投影幕的歌紙會變成空的「新的一壺茶」，有新的詞才寫下一首。');
  assert.equal(resetSongsNext(false), '詞庫沒清的話，投影幕會馬上用詞庫裡的詞寫一首新的。');
  assert.equal(resetWhat(true, false), '歌');
  assert.equal(logText({ act: 'reset', songs: true, words: true, n: {}, backup: 'b', at: 1 }), '清空重新開始：歌和詞（有備份）');
  assert.equal(logText({ act: 'reset', songs: false, words: true }), '清空重新開始：詞');
  const now = new Date(2026, 11, 5, 14, 0).getTime();
  assert.equal(resetLastText({ at: now - 60000, songsAt: now - 60000, wordsAt: now - 60000 }, now), '上次清空：13:59（歌和詞）');
  assert.equal(resetLastText({ at: now - 60000, songsAt: 1, wordsAt: now - 60000 }, now), '上次清空：13:59（詞）');
  assert.equal(resetLastText(null, now), '');
  assert.equal(refreshResult(409, { error: '寫歌的時候剛好清空重新開始了，這首沒有放上去；可以再按一次', code: 'reset' }).kind, 'err');
});

test('後台頁面：清空重新開始——放在最下面的紅邊卡片；兩個勾預設都勾；紅色按鈕一開始按不下去，打「清空」才行；送出 reset＋工作人員打的字；清空後重讀、以往的歌也清掉', () => {
  const card = PAGE.slice(PAGE.indexOf('<section class="card cut-c danger-zone" id="sec-reset"'), PAGE.indexOf('</section>', PAGE.indexOf('id="sec-reset"')));
  assert.ok(card.length > 100, '有清空重新開始的卡片');
  assert.match(card, /<h2 id="h-reset">清空重新開始<\/h2>/);
  assert.match(card, /<input type="checkbox" id="reset-songs" checked>以往的歌和投影幕上的歌<\/label>/);
  assert.match(card, /<input type="checkbox" id="reset-words" checked>詞庫（觀眾和工作人員給的詞、累計數）<\/label>/);
  assert.match(card, /<button class="btn red" id="reset-btn" type="button" disabled>/);
  assert.match(card, /在框裡打「清空」/);
  assert.match(card, /備份，留 30 天，要救回來請找開發的人/);
  assert.match(card, /新的一壺茶/, '說投影幕會變成什麼樣子');
  assert.match(PAGE, /#sec-log \{ order: 8; \} #sec-reset \{ order: 9; \}/, '手機上排在最後');
  assert.ok(PAGE.indexOf('id="sec-reset"') > PAGE.indexOf('id="sec-log"'), '在紀錄下面');
  assert.match(PAGE, /\.btn\.red \{ background: var\(--rose\); color: var\(--paper\); \}/);
  assert.match(PAGE, /resetBtn\.disabled = resetting \|\| !resetReady\(resetConfirm\.value, resetSongs\.checked, resetWords\.checked\);/);
  assert.match(PAGE, /post\('reset', \{ songs, words, confirm: resetConfirm\.value\.trim\(\) \}, 60000\)/);
  // 2026-12-05 檢查：清歌那一項的說明照「詞庫」有沒有勾換（只清歌時投影幕會馬上用舊詞寫一首）
  assert.match(card, /<span id="reset-songs-next">投影幕的歌紙會變成空的「新的一壺茶」，有新的詞才寫下一首。<\/span>/);
  assert.match(PAGE, /\$\('#reset-songs-next'\)\.textContent = resetSongsNext\(resetWords\.checked\);/);
  // 框裡按 Enter 不會清空（Mac 的注音、拼音選字的 Enter 也是 Enter，打完「清空」選字就會直接清掉）：只有點紅色按鈕才清
  const js = PAGE.slice(PAGE.indexOf('// ---------- 清空重新開始 ----------'));
  assert.ok(!/resetConfirm\.addEventListener\('key/.test(js), '確認框沒有 Enter 送出');
  assert.ok(!/resetBtn\.click\(\)/.test(js), '不會用程式按紅色按鈕');
  assert.match(PAGE, /archive = \[\]; archiveOffset = 0; archiveDone = false; history = \[\];/);
  assert.match(PAGE, /renderLog\(\);\s*renderReset\(\);\s*\}/, '每次讀到狀態都更新「現在」與「上次清空」');
  assert.ok(!/\bAI\b|阿山/.test(card));
});

// 2026-12-05 使用者：「然後再幫我詞庫這邊可以同時勾選拿掉或清空方便我做測試」
test('後台小工具：詞庫一次勾好幾個拿掉——全選的樣子（全勾／部分勾）、按鈕與數量的字、一次最多 50 個；拿掉之前的說明（筆數、還在等的、待寫、哪幾首歌用到）；拿掉後與紀錄只有數量', () => {
  const { REMOVE_MANY_MAX, pickState, prunePicked, manyLabel, manyCount, manyPreviewText, manyDoneText, logText, ARM_GAP_MS } = helpers();
  assert.equal(REMOVE_MANY_MAX, require(path.join(ROOT, 'api', 'admin.js')).LIMITS.REMOVE_MANY_MAX, '和伺服器一樣');
  const listed = ['心', '茶', '霧'];
  assert.deepEqual(pickState(listed, new Set()), { n: 0, hidden: 0, all: false, some: false });
  assert.deepEqual(pickState(listed, new Set(['茶'])), { n: 1, hidden: 0, all: false, some: true }, '勾了一部分：indeterminate');
  assert.deepEqual(pickState(listed, new Set(['心', '茶', '霧'])), { n: 3, hidden: 0, all: true, some: false });
  assert.deepEqual(pickState(listed, new Set(['心', '被擠到下面'])), { n: 2, hidden: 1, all: false, some: true }, '沒列出來的也算進數量（一起拿掉），「全選」只看列出來的');
  assert.deepEqual(pickState(listed, new Set(['心', '茶', '霧', '被擠到下面'])), { n: 4, hidden: 1, all: true, some: false });
  assert.deepEqual(pickState([], new Set()), { n: 0, hidden: 0, all: false, some: false });
  // 勾著的詞只在離開詞庫時才不勾（2026-12-05 檢查：新的詞進來、換分頁收起來時，最下面的勾不會偷偷不見）
  const p = new Set(['心', '月娘', '拿掉了']);
  assert.equal(prunePicked(p, ['新的', '心', '茶', '月娘']), 1);
  assert.deepEqual([...p], ['心', '月娘']);
  assert.equal(prunePicked(p, []), 2, '清空了：全部不勾');
  assert.equal(p.size, 0);
  assert.equal(manyCount(3, 1), '勾了 3 個（1 個沒列在上面，也會一起拿掉）');
  assert.equal(manyCount(51, 21), '勾了 51 個（21 個沒列在上面，也會一起拿掉）；一次最多 50 個，先少勾幾個');
  assert.equal(ARM_GAP_MS, 600);
  assert.deepEqual([manyLabel(0), manyLabel(3)], ['拿掉勾選的詞', '拿掉勾選的 3 個詞']);
  assert.deepEqual([manyCount(0), manyCount(2), manyCount(51)], ['還沒勾', '勾了 2 個', '勾了 51 個；一次最多 50 個，先少勾幾個']);
  assert.deepEqual(manyPreviewText({ entries: 5, held: 1, pending: ['雲', '茶'],
    words: [{ han: '雲', entries: 3, held: 0, inPending: true }, { han: '茶', entries: 1, held: 1, inPending: true }, { han: '沒有', entries: 0, held: 0, inPending: false }],
    songHits: [{ where: 'current', title: '透早的茶山', words: ['雲'] }, { where: 'recent', title: '', words: ['雲', '茶'] }] }), [
    '詞庫裡一共 5 筆。',
    '「沒有」已經不在詞庫裡（可能剛被拿掉了）。',
    '「茶」是觀眾剛送來、還沒上投影幕的：一起拿掉，像取消一樣不算進累計數。',
    '還在待寫：雲、茶（拿掉就不會寫進新歌）。',
    '目前的歌〈透早的茶山〉用到：雲。',
    '之前的歌用到：雲、茶。',
  ]);
  assert.deepEqual(manyPreviewText({ entries: 1, pending: [], words: [{ han: '心', entries: 1, held: 0, inPending: false }], songHits: [] }),
    ['詞庫裡一共 1 筆。', '待寫裡沒有這些詞。', '沒有歌用到這些詞。']);
  assert.equal(manyDoneText({ n: 4, removed: 5, held: 1, songsDropped: 2 }), '拿掉了 4 個詞（共 5 筆，其中 1 筆是還在等的，像取消一樣不算），用到它們的歌撤下了 2 首。投影幕半分鐘內跟著拿掉。');
  assert.equal(manyDoneText({ n: 2, removed: 2, held: 0, songsDropped: 0 }), '拿掉了 2 個詞（共 2 筆）。投影幕半分鐘內跟著拿掉。');
  // 別人剛拿掉其中一個：照真的拿掉的算（2026-12-05 檢查：原本寫「拿掉了 2 個詞（共 1 筆）」）
  assert.equal(manyDoneText({ n: 2, found: 1, removed: 1, held: 0, songsDropped: 0 }), '拿掉了 1 個詞（共 1 筆），另外 1 個已經不在詞庫。投影幕半分鐘內跟著拿掉。');
  assert.equal(manyDoneText({ n: 2, found: 2, removed: 3, held: 0, songsDropped: 0, block: false }), '拿掉了 2 個詞（共 3 筆）。投影幕半分鐘內跟著拿掉。觀眾馬上可以再送這些詞。');
  assert.equal(logText({ act: 'remove_many', n: 2, entries: 2, songsDropped: 0, block: false, at: 1 }), '一次拿掉 2 個詞（2 筆），觀眾馬上可以再送');
  assert.equal(logText({ act: 'remove_many', n: 4, dropSong: true, entries: 5, held: 1, songsDropped: 2, at: 1 }), '一次拿掉 4 個詞（5 筆），用到的歌撤下 2 首');
  assert.equal(logText({ act: 'remove_many', n: 2, entries: 2, songsDropped: 0, at: 1 }), '一次拿掉 2 個詞（2 筆）');
});

test('後台頁面：詞庫一次勾好幾個拿掉——詞庫分頁才有勾、全選、數量、紅色按鈕；同一種確認（先查、「用到這些詞的歌一起撤下」預設不勾、一首不剩要按兩次）；一個請求送出；整個清空指到最下面的卡片；單一的「拿掉」還在', () => {
  const bar = PAGE.slice(PAGE.indexOf('<div class="pick-bar" id="pick-bar" hidden>'), PAGE.indexOf('<div id="words-list"'));
  assert.ok(bar.length > 50, '有勾選的那一排');
  assert.match(bar, /<label class="check pick-all"><input type="checkbox" id="pick-all">全選<\/label>/);
  assert.match(bar, /<span class="count-line" id="pick-count" aria-live="polite"><\/span>/);
  assert.match(bar, /<button class="btn red" id="pick-remove" type="button" disabled>拿掉勾選的詞<\/button>/);
  assert.match(bar, /<a href="#sec-reset" id="pick-reset">「清空重新開始」<\/a>/, '整個清空用最下面那張卡片，不在這裡重複');
  assert.ok(PAGE.indexOf('id="sec-reset"') > 0);
  // 勾：只有詞庫分頁；全選只選列出來的；部分勾是 indeterminate；超過 50 個按鈕按不下去
  assert.match(PAGE, /\$\('#pick-bar'\)\.hidden = !\(tab === 'words' && words\.length\);/);
  assert.match(PAGE, /ul\.append\(wordRow\(String\(i \+ 1\), w\.han, wordExtra\(w\), tags, w\.heldUntil \|\| 0, true\)\);/);
  // 換成台語詞的：台羅後面寫「寫的是：開心、高興」；等著寫的、剛給的詞也一樣
  assert.match(PAGE, /function typedNote\(typed\) \{[\s\S]*?'寫的是：' \+ list\.join\('、'\)/);
  assert.match(PAGE, /wordRow\(String\(i \+ 1\), han, typedNote\(heldTypedOf\(st, han\)\), tags, heldUntilOf\(st, han\)\)/);
  assert.match(PAGE, /a\.typed \? a\.typed \+ ' → ' \+ a\.han : a\.han/);
  assert.equal((PAGE.match(/wordRow\([^\n]*, true\)\);/g) || []).length, 1, '待寫、最常出現沒有勾');
  assert.match(PAGE, /all\.indeterminate = s\.some;/);
  assert.match(PAGE, /btn\.disabled = !s\.n \|\| s\.n > REMOVE_MANY_MAX;/);
  assert.match(PAGE, /cb\.setAttribute\('aria-label', '勾選「' \+ han \+ '」'\);/);
  // 確認的對話框：先查、預設不撤歌、一首不剩按兩次；一個請求
  const dlg = PAGE.slice(PAGE.indexOf('<dialog id="many-dlg"'), PAGE.indexOf('</dialog>', PAGE.indexOf('<dialog id="many-dlg"')));
  assert.match(dlg, /<label class="check" id="many-drop-wrap" hidden><input type="checkbox" id="many-drop">用到這些詞的歌一起撤下<\/label>/);
  assert.match(dlg, /<button class="btn danger" id="many-ok" type="button" disabled>/);
  assert.match(PAGE, /post\('remove_many_preview', \{ words: manyWords \}\)/);
  assert.match(PAGE, /\$\('#many-drop'\)\.checked = false;/);
  assert.match(PAGE, /'再按一次：拿掉，歌也全部撤下'/);
  const js = PAGE.slice(PAGE.indexOf('// ---------- 一次拿掉勾選的詞'), PAGE.indexOf('// ---------- 投影幕版面'));
  assert.equal((js.match(/post\('remove_many', /g) || []).length, 1, '一次拿掉只送一個請求');
  assert.match(js, /post\('remove_many', \{ words, dropSong, block \}\)/);
  // 兩小時內觀眾再送也不收：預設勾著（和拿掉一個詞一樣），測試時可以不勾；說「清空重新開始」不會解開
  assert.match(dlg, /<label class="check" id="many-block-wrap"><input type="checkbox" id="many-block" checked>兩小時內觀眾再送這些詞也不收<\/label>/);
  assert.match(dlg, /「清空重新開始」不會解開這兩小時/);
  assert.match(js, /\$\('#many-block'\)\.checked = true;/);
  assert.match(PAGE, /兩小時內觀眾再送這個詞也不收/, '拿掉一個詞的確認也說');
  // 「再按一次」：連點兩下的第二下不算（兩個對話框都是）
  assert.match(js, /if \(manyArmed && Date\.now\(\) - manyArmed < ARM_GAP_MS\) return;/);
  assert.match(PAGE, /if \(removeArmed && Date\.now\(\) - removeArmed < ARM_GAP_MS\) return;/);
  // 勾著的詞：離開詞庫才不勾；拿掉的是詞庫裡勾著的全部（照詞庫的順序），不只列出來的
  assert.match(PAGE, /prunePicked\(picked, words\.map\(\(w\) => w\.han\)\);/);
  assert.ok(!/if \(!listedWords\.includes\(h\)\) picked\.delete\(h\)/.test(PAGE));
  assert.match(js, /manyWords = \(\(state && state\.words\) \|\| \[\]\)\.map\(\(w\) => w\.han\)\.filter\(\(h\) => picked\.has\(h\)\);/);
  assert.match(PAGE, /if \(on\) for \(const h of listedWords\) picked\.add\(h\);\s*else picked\.clear\(\);/);
  // 按著清單（還沒放開）時讀到新狀態：放開再重畫，不會勾到被往下推的隔壁那個詞
  assert.match(PAGE, /\$\('#words-list'\)\.addEventListener\('pointerdown', \(\) => \{ listHeld = true; \}\);/);
  assert.match(PAGE, /if \(listHeld\) listLate = true; else renderWords\(\);/);
  assert.match(PAGE, /document\.addEventListener\('pointerup', listRelease, true\);/);
  assert.ok(!/for \([^)]*\) [^\n]*post\(/.test(js), '不會一個詞送一次');
  // 單一的「拿掉」照舊
  assert.match(PAGE, /post\('remove', \{ word: han, dropSong \}\)/);
  assert.match(PAGE, /b\.addEventListener\('click', \(\) => openRemove\(han\)\);/);
  // 手機：勾、按鈕可以換行，不會橫向捲動
  assert.match(PAGE, /\.pick-bar \{ display: flex; flex-wrap: wrap;/);
  assert.match(PAGE, /#sec-reset \{ scroll-margin-top: 72px; \}/, '點連結跳過去時標題不會被上面的狀態列蓋住');
  assert.ok(!/\bAI\b|阿山/.test(bar + dlg));
});

/* ------------------------------------------------------------------ */
/* 演唱者字卡（/sing）的歌單（2026-12-06）                                */
/* ------------------------------------------------------------------ */

test('後台小工具（演唱者字卡）：一格一音和伺服器（lib/spirit/sing.js）同一套——書上的六首、各種寫法算出來的格數、音節數、襯字都一樣', () => {
  const h = helpers();
  const sing = require(path.join(ROOT, 'lib', 'spirit', 'sing.js'));
  const BOOK = require(path.join(ROOT, 'js', 'sing-songs.js'));
  const hans = BOOK.SONGS.flatMap((x) => x.lines.map((l) => l.han)).concat(['茶山，（是）好！', '茶(是)山 好', '（是好）', '好）', '茶a', '', '（，）', '茶。。山']);
  for (const han of hans) {
    const a = h.singCells(han), b = sing.cellsOf(han);
    assert.deepEqual([a.n, a.pads, a.bad, Boolean(a.badPad)], [b.cells.length, b.cells.map((c) => c.pad), b.bad, Boolean(b.badPad)], han);
  }
  const tls = BOOK.SONGS.flatMap((x) => x.lines.map((l) => l.tailo)).concat(['Tê-suann, (sī) hó--ah!', '（sī） tê', '(sī', '((sī))', 'tê)', '', 'a ( b', 'tê – suann']);
  for (const tl of tls) {
    const a = h.singSyllables(tl), b = sing.syllablesOf(tl);
    if (b.bad) continue;   // 拼法只有伺服器看
    assert.deepEqual([a.n, a.pads, Boolean(a.badPad)], [b.syllables.length, b.syllables.map((x) => x.pad), Boolean(b.badPad)], tl);
  }
});

test('後台小工具（演唱者字卡）：打字時每一句下面的小字；表單 → sing_custom 的請求（空的句子、空行的注釋不送）；4 KB；上移下移；標籤與數量', () => {
  const h = helpers();
  assert.deepEqual(h.singLineCheck('', ''), { kind: 'empty', text: '' });
  assert.deepEqual(h.singLineCheck('透早挽茶', ''), { kind: 'info', text: '4 個字，還沒寫台羅' });
  assert.deepEqual(h.singLineCheck('透早挽茶', 'Thàu-tsá bán tê'), { kind: 'ok', text: '4 個字・4 個音節' });
  assert.deepEqual(h.singLineCheck('透早挽茶', 'Thàu-tsá bán'), { kind: 'err', text: '4 個字、3 個音節：要一樣多' });
  assert.deepEqual(h.singLineCheck('茶（是）山', 'tê sī suann'), { kind: 'err', text: '襯字要對齊：漢字（是）的地方台羅也要 (sī)' });
  assert.deepEqual(h.singLineCheck('茶(是)山', 'tê (sī) suann'), { kind: 'ok', text: '3 個字・3 個音節' });
  assert.deepEqual(h.singLineCheck('今仔日', 'Kiann-ji̍t', 1), { kind: 'ok', text: '3 個字・2 個音節' });
  assert.equal(h.singLineCheck('茶ab', 'tê').text, '只能寫漢字和標點（看到「a」）');
  assert.equal(h.singLineCheck('茶（山山）', 'tê').kind, 'err');
  assert.equal(h.singLineCheck('茶山', 'tê (suann').text, '台羅的括號沒配好：襯字的音寫成 (sī)');

  const body = h.singBody({ id: 'abc', title: ' 茶山 ', role: '妹', notes: '挽茶：採茶。\n\n  予：給。 \r\n',
    translation: ' 一早採茶 ', lines: [{ han: '透早', tailo: 'thàu-tsá' }, { han: ' ', tailo: '' }, { han: '今仔日', tailo: 'Kiann-ji̍t', join: [0] }] });
  assert.deepEqual(body, { action: 'sing_custom', id: 'abc', song: { title: '茶山', role: '妹', translation: '一早採茶', notes: ['挽茶：採茶。', '予：給。'],
    lines: [{ han: '透早', tailo: 'thàu-tsá' }, { han: '今仔日', tailo: 'Kiann-ji̍t', join: [0] }] } });
  assert.equal(h.singBody({ role: '' , lines: [] }).song.role, null);
  assert.equal('id' in h.singBody({ lines: [] }), false, '新增不帶 id');
  assert.equal(h.SING_BODY_MAX, 4096);
  assert.equal(h.singBytes({ a: '茶' }), Buffer.byteLength(JSON.stringify({ a: '茶' })));

  assert.deepEqual(h.singMove(['a', 'b', 'c'], 1, -1), ['b', 'a', 'c']);
  assert.deepEqual(h.singMove(['a', 'b', 'c'], 1, 1), ['a', 'c', 'b']);
  assert.equal(h.singMove(['a', 'b'], 0, -1), null);
  assert.equal(h.singMove(['a', 'b'], 1, 1), null);
  assert.deepEqual(['book:B03', 'custom:x1', 'stage:123', 'x'].map(h.singKindText), ['書上 B03', '我們的歌', '投影幕寫的', '']);
  assert.deepEqual(['妹', '哥', null].map(h.singRoleText), ['採茶姑娘', '採茶阿兄', '']);
  assert.equal(h.singCountText(6, 40), '共 6 首');
  assert.equal(h.singCountText(40, 40), '共 40 首（滿了，最多 40 首）');
});

test('後台小工具（演唱者字卡）：從以往的相褒歌挑那幾行（目前的、輪流的、讀進來的以往的歌；新的在前、同一首只列一次、撤下的不列；在清單第幾首、抄過沒、抄本的誰唱、用到的詞）；找歌；存好的話；紀錄', () => {
  const h = helpers();
  const song = (at, title, extra) => Object.assign({ at, song: { title, lines: [{ han: title + '第一句', tailo: 'thàu-tsá' }, { han: '雲霧' }], translation: '一早' } }, extra || {});
  const st = { song: song(3, '三', { wordsUsed: [{ han: '茶' }, '茶', '霧'] }), recent: [song(2, '二'), song(9, '撤')], dropped: [9] };
  const rows = h.singPickRows(st, [song(2, '二'), song(5, '五'), song(1, '一'), { at: 7, song: null }], { order: ['stage:2'], stage: { 2: { role: '妹' }, 1: { role: null } } }, ['book:B01', 'stage:2']);
  assert.deepEqual(rows.map((r) => [r.at, r.title, r.first, r.where, r.pos, r.copied, r.role, r.words]), [
    [5, '五', '五第一句', '', 0, false, null, []],
    [3, '三', '三第一句', 'current', 0, false, null, ['茶', '霧']],
    [2, '二', '二第一句', 'recent', 2, true, '妹', []],
    [1, '一', '一第一句', '', 0, true, null, []],
  ], '新的在前（at 大的先），撤下的、壞掉的不列；第幾首照現在的清單（可能是還沒存的）');
  assert.equal(rows[1].entry, st.song, '畫四句用原本那一首');
  assert.deepEqual(h.singPickRows({ song: null, recent: [] }, [], null), []);
  // 找歌：歌名、四句（漢字、台羅：調號、連字號、大小寫不管）、翻譯、用到的詞；空白分開的每一段都要有；沒打字都算
  const three = rows[1];
  for (const q of ['', '  ', '三', '雲霧', 'THAU TSA', 'thàu-tsá', '一早', '霧', '三 茶']) assert.equal(h.singPickMatch(three, q), true, q);
  for (const q of ['四', '三 四', 'suann']) assert.equal(h.singPickMatch(three, q), false, q);
  assert.equal(h.singPickCountText(3, 3, 3, ''), '列出 3 首');
  assert.equal(h.singPickCountText(20, 21, 57, ''), '列出 21 首（以往的歌一共 57 首）');
  assert.equal(h.singPickCountText(2, 21, 57, ' 茶 '), '找到 2 首（在讀進來的 21 首裡找）');
  assert.equal(h.singSavedText({ key: 'custom:a', sing: { order: ['book:B01', 'custom:a'] }, warnings: [] }, false), '加進清單了（第 2 首）。');
  assert.equal(h.singSavedText({ key: 'custom:a', sing: { order: ['custom:a'] }, warnings: ['「𫝛」可能顯示不出來'] }, true), '存好了。「𫝛」可能顯示不出來。');
  assert.equal(h.logText({ act: 'sing_order', n: 7 }), '演唱者字卡：排了清單（共 7 首）');
  assert.equal(h.logText({ act: 'sing_add_stage', n: 8 }), '演唱者字卡：加進一首投影幕寫的歌（共 8 首）');
  assert.equal(h.logText({ act: 'sing_custom', created: true, n: 9 }), '演唱者字卡：加了一首我們自己的歌（共 9 首）');
  assert.equal(h.logText({ act: 'sing_custom', created: false, n: 9 }), '演唱者字卡：改了一首我們自己的歌（共 9 首）');
  assert.equal(h.logText({ act: 'sing_remove', kind: 'stage', n: 5 }), '演唱者字卡：刪掉一首投影幕寫的歌（剩 5 首）');
});

test('後台頁面（演唱者字卡）：卡片、清單的上移／下移／移除、「共 N 首」、加入、投影幕寫的歌、我們自己的歌的表單（誰唱、加一句、注釋、翻譯）、打開 /sing（新分頁）', () => {
  const card = PAGE.slice(PAGE.indexOf('<section class="card cut" id="sec-sing"'), PAGE.indexOf('</section>', PAGE.indexOf('id="sec-sing"')));
  assert.ok(card.length > 500, '有演唱者字卡的卡片');
  assert.match(card, /<h2 id="h-sing">演唱者字卡（\/sing）<\/h2>/);
  assert.match(card, /<a class="pill-btn small sing-open" id="sing-open" href="\/sing" target="_blank" rel="noopener">打開演唱者字卡<\/a>/);
  for (const id of ['sing-count', 'sing-list', 'sing-msg', 'sing-pool', 'sing-stage', 'sing-form', 'sing-title', 'sing-lines', 'sing-add-line', 'sing-notes', 'sing-translation', 'sing-save', 'sing-cancel', 'sing-form-msg']) {
    assert.ok(card.includes('id="' + id + '"'), id);
  }
  for (const [id, text] of [['sing-title', '歌名'], ['sing-notes', '注釋（一行一條）'], ['sing-translation', '華語翻譯']]) {
    assert.ok(card.includes('<label for="' + id + '">' + text + '</label>'), id + ' 有 label');
  }
  assert.match(card, /<legend>誰唱<\/legend>/);
  assert.match(card, /value="妹">採茶姑娘<\/label>[\s\S]*value="哥">採茶阿兄<\/label>[\s\S]*value="" checked>不指定<\/label>/);
  assert.match(card, /（是）、台羅寫 \(sī\)/, '說襯字怎麼寫');
  assert.ok(PAGE.indexOf('id="sec-sing"') > PAGE.indexOf('id="sec-words"') && PAGE.indexOf('id="sec-sing"') < PAGE.indexOf('id="sec-log"'), '左欄、字詞下面');
  assert.match(PAGE, /#sec-past \{ order: 4; \} #sec-sing \{ order: 5; \}/);
  const js = PAGE.slice(PAGE.indexOf('// ---------- 演唱者字卡（/sing）的歌單 ----------'), PAGE.indexOf('// ---------- 紀錄 ----------'));
  for (const t of ["'上移'", "'下移'", "'移除'", "'加入'", "'編輯'", "'刪除'", "'再按一次刪掉'", "'加一句'", "'加進字卡'", "'拿掉'", "'已在字卡第 '", "'再看 '", "'投影幕現在這首'", "'投影幕輪流中'", "'用到的詞：'"]) assert.ok(js.includes(t), t);
  assert.match(js, /\$\('#sing-count'\)\.textContent = singCountText\(order\.length, max\);/);
  assert.match(js, /singLineMax = \(\) => \(singState && singState\.limits && singState\.limits\.lines\) \|\| 8/, '最多 8 句（伺服器給的上限）');
  assert.ok(!/innerHTML/.test(js));
});

test('後台頁面（演唱者字卡）：從以往的相褒歌挑——自己讀以往的歌（songs 一次 20 首、再看 20 首）、找歌、每首選誰唱再加進字卡、在清單裡的說第幾首；清空重新開始後重讀；自己打一首收起來當備用', () => {
  const card = PAGE.slice(PAGE.indexOf('<section class="card cut" id="sec-sing"'), PAGE.indexOf('</section>', PAGE.indexOf('id="sec-sing"')));
  assert.match(card, /<h3 class="sing-h" id="h-sing-stage" tabindex="-1">從以往的相褒歌挑<\/h3>/);
  assert.match(card, /<label for="sing-find">找歌<\/label>\s*<input class="field" id="sing-find" type="search"[^>]*aria-describedby="sing-pick-count">/);
  assert.match(card, /<p class="count-line" id="sing-pick-count" aria-live="polite"><\/p>/);
  assert.match(card, /<ul class="sing-pool sing-pick" id="sing-stage" aria-labelledby="h-sing-stage" data-sing-box="stage"><\/ul>/);
  assert.match(card, /<button class="pill-btn" id="sing-pick-more" type="button">再看 20 首<\/button>/);
  assert.match(card, /<span class="msg" id="sing-pick-msg" role="status" aria-live="polite"><\/span>/);
  // 自己打一首：收起來（沒有 open），表單在裡面；挑歌在它前面
  assert.match(card, /<details class="sing-custom" id="sing-custom">\s*<summary><h3 class="sing-h" id="h-sing-form">自己打一首（備用）<\/h3><\/summary>\s*<form class="sing-form" id="sing-form"/);
  assert.ok(card.indexOf('id="sing-stage"') < card.indexOf('id="sing-custom"'));
  assert.ok(card.indexOf('</form>') < card.indexOf('</details>'));
  const js = PAGE.slice(PAGE.indexOf('// ---------- 演唱者字卡（/sing）的歌單 ----------'), PAGE.indexOf('// ---------- 紀錄 ----------'));
  assert.match(js, /const SING_PAGE = 20;/);
  assert.match(js, /post\('songs', \{ offset: singArcOffset, limit: SING_PAGE \}\)/, '用原本的 songs 一頁一頁讀');
  assert.match(js, /if \(Array\.isArray\(r\.body\.history\)\) singArcDone = true;/, '最後一頁收起「再看 20 首」');
  assert.match(js, /if \(!singArcAsked\) singArcLoad\(\);/, '第一次畫就讀第一頁');
  assert.match(js, /const resetAt = \(state\.reset && state\.reset\.songsAt\) \|\| 0;\s*if \(singArcReset !== undefined && resetAt !== singArcReset\) singArcClear\(\);/, '任何一台清空重新開始都重讀');
  assert.ok(PAGE.includes("st.dropped, st.reset && st.reset.songsAt])) renderSingStage();"), '清空重新開始（reset.songsAt 變了）也重畫');
  assert.match(js, /\$\('#sing-find'\)\.addEventListener\('input', renderSingStage\);/);
  assert.match(js, /\[\['', '不指定'\], \['妹', '採茶姑娘'\], \['哥', '採茶阿兄'\]\]/, '誰唱：不指定、採茶姑娘、採茶阿兄');
  assert.match(js, /lab\.htmlFor = sel\.id;/, '誰唱的下拉選單有 label');
  assert.match(js, /singBtn\('拿掉', key, 'out'/, '在清單裡的可以拿掉');
  assert.match(js, /if \(sig === singPickSig\) return;/, '一樣就不重畫（選單不會被關掉）');
  assert.match(js, /\$\('#sing-custom'\)\.open = true;/, '編輯我們的歌時打開備用的表單');
  assert.ok(!/innerHTML/.test(js));
  // 讀進來以後投影幕又寫的新歌：GET 的目前這首不在讀進來的歌裡 → 從第一頁補讀到碰到讀過的那首，offset 往後挪幾首；第一頁全是新的就整個重讀
  assert.match(js, /if \(singArcOffset && headAt !== null && headAt !== singArcHeadAt && !singArc\.some\(\(c\) => c\.at === headAt\)\) singArcHead\(headAt\);/);
  const head = js.slice(js.indexOf('async function singArcHead('), js.indexOf('\n  }\n', js.indexOf('async function singArcHead(')));
  assert.match(head, /post\('songs', \{ offset: 0, limit: SING_PAGE \}\)/);
  assert.match(head, /const hit = page\.findIndex\(\(c\) => known\.has\(c\.at\)\);\s*if \(hit < 0 && !Array\.isArray\(r\.body\.history\)\) \{\s*singArcClear\(\);/);
  assert.match(head, /singArc = fresh\.concat\(singArc\);\s*singArcOffset \+= fresh\.length;\s*singArcTotal = Number\(r\.body\.archiveTotal\) \|\| singArcTotal;/, '一共幾首也照最新的');
  // 重畫只換變了的那幾首（沒變的節點不動：點開、讀到一半、焦點都留著）；焦點在誰唱的選單上先不畫
  assert.match(js, /const singPickLis = new Map\(\);/);
  assert.match(js, /if \(old && old\.sig === rs\) return old\.li;/);
  assert.match(js, /if \(a && a\.tagName === 'SELECT' && ul\.contains\(a\)\) \{/);
  assert.match(js, /a\.addEventListener\('blur', \(\) => \{ singPickWait = false; setTimeout\(renderSingStage, 0\); \}, \{ once: true \}\);/);
  // 鍵盤：點開一首的那一行（summary）重畫後放回去；清單按移除 → 下面「可以加進來的歌」的加入，不跳到別的段落
  assert.match(js, /if \(a\.tagName === 'SUMMARY' && box && box\.dataset\.singBox === 'stage'\) \{/);
  assert.match(js, /const SING_NEXT_BOX = \{ list: 'pool', pool: 'list' \};/);
  assert.match(js, /const SING_BOX_ALT = \{ list: 'in', pool: 'out' \};/);
  assert.ok(!/all\.find\(\(x\) => x\.dataset\.singAct === f\.act\)/.test(js), '不再到整張卡找同名的按鈕（會跳到從以往的相褒歌挑）');
  assert.match(card, /<h3 class="sing-h" id="h-sing-pool" tabindex="-1">可以加進來的歌<\/h3>/);
});

test('後台頁面（演唱者字卡）：送出的請求（sing_order 帶 rev、先在這裡改停 0.8 秒才送；sing_add_stage；sing_custom；sing_remove 要按兩下）；存好在 BroadcastChannel xb-sing 說 { type: sing, rev }；GET 的 sing 變了才重畫', () => {
  const js = PAGE.slice(PAGE.indexOf('// ---------- 演唱者字卡（/sing）的歌單 ----------'), PAGE.indexOf('// ---------- 紀錄 ----------'));
  assert.match(js, /const SING_CHANNEL = 'xb-sing';/);
  assert.match(js, /singChan = new BroadcastChannel\(SING_CHANNEL\);\s*singChan\.postMessage\(\{ type: 'sing', rev \}\);/);
  assert.match(js, /singTell\(body\.rev\);/);
  assert.match(js, /post\('sing_order', \{ keys, rev: singDraftRev \}\)/);
  assert.match(js, /const SING_SAVE_MS = 800;/);
  assert.match(js, /post\('sing_add_stage', \{ at, role: role === '妹' \|\| role === '哥' \? role : null \}\)/, '加以往的歌帶誰唱（不指定送 null）');
  assert.match(js, /post\('sing_custom', Object\.assign\(\{ song: body\.song \}, body\.id \? \{ id: body\.id \} : \{\}\)\)/);
  assert.match(js, /post\('sing_remove', \{ key \}\)/);
  assert.match(js, /if \(Date\.now\(\) - t < ARM_GAP_MS\) return;/, '刪除連點兩下的第二下不算');
  assert.match(js, /singBytes\(body\) > SING_BODY_MAX\) return say\(msg, '這首歌太長了，請把注釋或翻譯寫短一點', 'err'\)/);
  assert.match(js, /r\.status === 413\) return say\(msg, '這首歌太長了/);
  assert.match(js, /singShowProblems\(r\.body\.problems, sent\)/, '伺服器說的原因放在那一欄底下');
  assert.match(PAGE, /const singChanged = Boolean\(st\.sing\) && changed\('sing', st\.sing\);/);
  const urls = PAGE.match(/fetch\(([^,]+),/g) || [];
  assert.deepEqual(urls, ["fetch('/api/admin',"], '後台不另外打 /api/sing');
});

test('後台頁面（演唱者字卡）：排清單的草稿帶「從哪一版改的」rev；沒存好（429、斷線…）丟掉草稿並照伺服器的清單重畫', async () => {
  const js = PAGE.slice(PAGE.indexOf('// ---------- 演唱者字卡（/sing）的歌單 ----------'), PAGE.indexOf('// ---------- 紀錄 ----------'));
  const fn = (name) => {
    const m = js.match(new RegExp(`\\n  (?:async )?function ${name}\\([^)]*\\) \\{\\n[\\s\\S]*?\\n  \\}\\n`));
    assert.ok(m, `function ${name}`);
    return m[0];
  };
  const order = (js.match(/\n  const singOrderNow = [^\n]+/) || [])[0];
  assert.ok(order);
  const log = { posts: [], renders: 0, said: [] };
  let reply = null;
  const env = {
    post: async (act, body) => { log.posts.push({ act, body: JSON.parse(JSON.stringify(body)) }); return reply(body); },
    renderSing: () => { log.renders++; }, renderSingStage: () => {},
    say: (node, text, kind) => log.said.push({ text, kind }),
    singAccepted: () => {}, singQueue: () => {}, singCountText: (n) => `共 ${n} 首`, sigs: {}, $: () => ({}),
  };
  const api = new Function('env', `'use strict';
    const { post, renderSing, renderSingStage, say, singAccepted, singQueue, singCountText, sigs, $ } = env;
    let singState = null, singDraft = null, singDraftRev = 0, singTimer = 0, singSaving = null;
    ${order}
    ${['singSetDraft', 'singFail', 'singFlush'].map(fn).join('\n')}
    return {
      singSetDraft, singFlush, singOrderNow,
      set: (s) => { singState = s; }, draft: () => singDraft,
    };`)(env);
  // 從第 5 版改；等著送的時候輪詢換上別人改過的第 6 版：送出去還是說「從第 5 版改的」→ 伺服器回 409，不會把別人加的歌蓋掉
  api.set({ rev: 5, order: ['book:B01', 'book:B02', 'book:B03'] });
  api.singSetDraft(['book:B02', 'book:B01', 'book:B03']);
  api.set({ rev: 6, order: ['book:B01', 'book:B02', 'book:B03', 'stage:9'] });
  api.singSetDraft(['book:B02', 'book:B03', 'book:B01']);   // 接著改：還是從第 5 版改的
  reply = () => ({ status: 409, body: { error: '別人剛改過清單', sing: { rev: 6, order: ['book:B01', 'book:B02', 'book:B03', 'stage:9'] } } });
  assert.equal(await api.singFlush(), false);
  assert.equal(log.posts[0].body.rev, 5);
  assert.equal(api.draft(), null);
  assert.deepEqual(api.singOrderNow(), ['book:B01', 'book:B02', 'book:B03', 'stage:9']);
  // 429／斷線（沒有帶 sing）：草稿丟掉，畫面一定重畫成伺服器的清單（按鈕的第幾首和畫面一樣），話說清單回到上次存好的樣子
  for (const r of [{ status: 429, body: { error: '太多了，等一下' } }, { status: 0, body: null }]) {
    api.singSetDraft(['book:B02', 'book:B01', 'book:B03', 'stage:9']);
    const before = log.renders;
    reply = () => r;
    assert.equal(await api.singFlush(), false);
    assert.equal(api.draft(), null);
    assert.ok(log.renders > before, `${r.status}：重畫`);
    assert.deepEqual(api.singOrderNow(), ['book:B01', 'book:B02', 'book:B03', 'stage:9']);
    const last = log.said[log.said.length - 1];
    assert.equal(last.kind, 'err');
    assert.match(last.text, /清單回到上次存好的樣子/);
  }
  assert.equal(log.posts.at(-1).body.rev, 6, '新的草稿從現在這一版（6）改');
});
