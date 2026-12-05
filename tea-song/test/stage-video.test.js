/*
 * 投影幕左邊的影片 js/stage-video.js（XB.stageVideo）的純計算：影片在左邊多大、後台和投影幕之間的訊息、音量、
 * 預覽什麼時候算數、狀態與給工作人員看的字、檔案切塊、空間夠不夠；另外檢查這支檔案不碰網路（影片不離開這台電腦）。
 * 兩支輪流（2026-12-06）：v1 的那一支搬進影片 1、放完換哪一支、投影幕上按 V 存到哪一支、清塊時留哪幾支、兩支時的空間與狀態的字。
 * IndexedDB 的存取（save／load／remove）要在瀏覽器裡跑，不在這裡測（在瀏覽器裡實際試過兩支輪流，見 CENTRAL-SPEC.md）。
 * 執行：node --test test/stage-video.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SV = require('../js/stage-video.js');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'stage-video.js'), 'utf8');
const MIB = 1024 * 1024;

// 2026-12-04 使用者：「把影片再放大一些 可以裁掉旁邊一點沒關係 到大概紅線的地方」（16:10、黑 70 % 時紅線在畫面高的 68 %）
test('filmBox：影片放大 1.085 倍、左右裁掉一點（看得到的寬＝黑色寬度）、靠上、上下不裁，最高畫面高的 75 %', () => {
  assert.equal(SV.FILM_MAX_H, 0.75);
  assert.equal(SV.FILM_ZOOM, 1.085);
  assert.deepEqual(SV.filmBox(70, 2000, 1250, 1920, 1080), { w: 1400, h: 854, x: 0, y: 0 }, '使用者的 16:10 投影、黑 70 %：到紅線（約 855）');
  assert.deepEqual(SV.filmBox(70, 1920, 1200, 1920, 1080), { w: 1344, h: 820, x: 0, y: 0 });
  assert.deepEqual(SV.filmBox(65, 1920, 1080, 1920, 1080), { w: 1248, h: 762, x: 0, y: 0 });
  assert.equal(SV.FILM_SOFT_H, 0.72);
  assert.deepEqual(SV.filmBox(70, 1920, 1080, 1920, 1080), { w: 1344, h: 778, x: 0, y: 0 }, '16:9、黑 70 %：放大到 72vh 為止，葉子還有 28vh');
  assert.deepEqual(SV.filmBox(75, 1920, 1080, 1920, 1080), { w: 1440, h: 810, x: 0, y: 0 }, '沒放大就已經比 72vh 高：照舊，最高 75vh');
  // zoom：投影幕網址的 ?filmzoom（1–1.3），不是數字就照 FILM_ZOOM
  assert.deepEqual(SV.filmBox(70, 1920, 1200, 1920, 1080, 1), { w: 1344, h: 756, x: 0, y: 0 }, 'filmzoom=1：不放大');
  assert.deepEqual(SV.filmBox(70, 1920, 1200, 1920, 1080, 5), SV.filmBox(70, 1920, 1200, 1920, 1080, 1.3));
  assert.deepEqual(SV.filmBox(70, 1920, 1200, 1920, 1080, 'x'), SV.filmBox(70, 1920, 1200, 1920, 1080));
  assert.deepEqual(SV.filmBox(50, 1920, 1080, 1920, 1080), { w: 960, h: 586, x: 0, y: 0 });
  const b30 = SV.filmBox(30, 1920, 1080, 1920, 1080);
  assert.equal(b30.w, 576);
  assert.equal(b30.h, 352);
  assert.deepEqual(SV.filmBox(50, 1920, 1080, 1080, 1920), { w: 456, h: 810, x: 252, y: 0 }, '直的影片：最高 75vh、左右置中、靠上');
  assert.deepEqual(SV.filmBox(70, 1920, 1080, 1440, 1080), { w: 1080, h: 810, x: 132, y: 0 }, '4:3 碰到上限：比黑色區塊窄，左右置中');
  assert.deepEqual(SV.filmBox(65, 1920, 1080, 0, 0), SV.filmBox(65, 1920, 1080, 1920, 1080), '不知道大小就當 16:9');
  assert.deepEqual(SV.filmBox(65, 1920, 1080), SV.filmBox(65, 1920, 1080, 16, 9));
  assert.equal(SV.filmBox(65, 0, 1080, 1920, 1080), null);
  assert.equal(SV.filmBox(65, NaN, 1080), null);
  assert.equal(SV.filmBox('x', 1920, 1080), null);
});

test('sizeLine：後台黑色寬度下面那一行（投影機的大小或投影幕視窗量到的）', () => {
  assert.equal(SV.sizeLine(65, { w: 1920, h: 1080 }, { width: 1920, height: 1080 }), '影片約 1248×762（投影機 1920×1080 時）');
  assert.equal(SV.sizeLine(65, { w: 1920, h: 1080, live: true }, { width: 1920, height: 1080 }), '影片約 1248×762（投影幕視窗現在 1920×1080）');
  assert.equal(SV.sizeLine(65, { w: 1920, h: 1080 }, null), '左邊約 1248×1080（投影機 1920×1080 時）');
  assert.equal(SV.sizeLine(50, null, null), '左邊約 960×1080（投影機 1920×1080 時）', '沒給就當 1920×1080');
});

test('parseMsg：每一種訊息都整理好；數字夾在範圍裡；不認得、壞掉的一律 null', () => {
  assert.deepEqual(SV.parseMsg({ type: 'hello', x: 1 }), { type: 'hello' });
  assert.deepEqual(SV.parseMsg({ type: 'preview-end' }), { type: 'preview-end' });
  assert.deepEqual(SV.parseMsg({ type: 'video', id: 'v123' }), { type: 'video', id: 'v123' });
  assert.deepEqual(SV.parseMsg({ type: 'video', id: null }), { type: 'video', id: null });
  assert.equal(SV.parseMsg({ type: 'video', id: 'v'.repeat(41) }), null);
  assert.equal(SV.parseMsg({ type: 'video' }), null);
  assert.equal(SV.parseMsg({ type: 'video', id: 5 }), null);
  // 兩支輪流：哪一個位置（1、2；其他的不收，舊的頁面沒帶也收）
  assert.deepEqual(SV.parseMsg({ type: 'video', id: 'v1', slot: 2 }), { type: 'video', id: 'v1', slot: 2 });
  assert.deepEqual(SV.parseMsg({ type: 'video', id: null, slot: 1 }), { type: 'video', id: null, slot: 1 });
  assert.deepEqual(SV.parseMsg({ type: 'video', id: 'v1', slot: 3 }), { type: 'video', id: 'v1' });
  assert.deepEqual(SV.parseMsg({ type: 'video', id: 'v1', slot: '1' }), { type: 'video', id: 'v1' });
  // 預覽的黑色寬度：30–70 的整數
  assert.deepEqual(SV.parseMsg({ type: 'preview', black: 65 }), { type: 'preview', black: 65 });
  assert.equal(SV.parseMsg({ type: 'preview', black: 29 }).black, 30);
  assert.equal(SV.parseMsg({ type: 'preview', black: 70.4 }).black, 70);
  assert.equal(SV.parseMsg({ type: 'preview', black: 'x' }), null);
  assert.equal(SV.parseMsg({ type: 'preview', black: Infinity }), null);
  // 音量：0–1、0.05 一格；靜音一定要是 true／false
  assert.deepEqual(SV.parseMsg({ type: 'sound', volume: 0.4, muted: false }), { type: 'sound', volume: 0.4, muted: false });
  assert.equal(SV.parseMsg({ type: 'sound', volume: -1, muted: true }).volume, 0);
  assert.equal(SV.parseMsg({ type: 'sound', volume: 0.33, muted: true }).volume, 0.35);
  assert.equal(SV.parseMsg({ type: 'sound', volume: 3, muted: true }).volume, 1);
  assert.equal(SV.parseMsg({ type: 'sound', volume: 0.5, muted: 'yes' }), null);
  assert.equal(SV.parseMsg({ type: 'sound', muted: true }), null);
  // 左上毛筆字的大小（後台的滑桿 50–150 %）：0.5–1.5、0.05 一格
  assert.deepEqual(SV.parseMsg({ type: 'brush', size: 0.75 }), { type: 'brush', size: 0.75 });
  assert.equal(SV.parseMsg({ type: 'brush', size: 0.73 }).size, 0.75);
  assert.equal(SV.parseMsg({ type: 'brush', size: 0.1 }).size, 0.5);
  assert.equal(SV.parseMsg({ type: 'brush', size: 9 }).size, 1.5);
  assert.equal(SV.parseMsg({ type: 'brush', size: '1' }), null);
  assert.equal(SV.parseMsg({ type: 'brush' }), null);
  assert.equal(SV.parseMsg({ type: 'status', id: 's-1', state: 'off', brush: 1.18 }).brush, 1.2, '投影幕報的大小');
  assert.equal(SV.parseMsg({ type: 'status', id: 's-1', state: 'off' }).brush, null, '舊的投影幕沒報');
  // 版面：原樣交給投影幕的 takeDisplay
  const d = { mode: 'half', black: 65, pot: 3, v: 99 };
  assert.deepEqual(SV.parseMsg({ type: 'display', display: { ...d, junk: 1 } }), { type: 'display', display: d }, '只留四個欄位');
  assert.equal(SV.parseMsg({ type: 'display', display: 'half' }), null);
  assert.equal(SV.parseMsg({ type: 'display', display: { ...d, v: 1e15 } }), null, '時間在一天以後：不收（不然投影幕之後不理伺服器的版面）');
  // 投影幕的狀態
  const st = SV.parseMsg({ type: 'status', id: 's-1', state: 'sound', volume: 0.8, muted: false, half: true, black: 65, saved: 50, preview: true,
    video: { id: 'v1', name: 'a.mov', size: 10, duration: 284, width: 1920, height: 1080, junk: 1 }, t: 12, view: { w: 1920, h: 1080 }, fs: true, saving: null, error: 'nope' });
  assert.equal(st.type, 'status');
  assert.equal(st.state, 'sound');
  assert.equal(st.volume, 0.8);
  assert.equal(st.error, null, '不認得的錯誤代碼不收');
  assert.deepEqual(st.video, { id: 'v1', name: 'a.mov', size: 10, duration: 284, width: 1920, height: 1080 });
  assert.deepEqual(st.view, { w: 1920, h: 1080, dpr: 1 });
  assert.equal(st.stored, true);
  assert.equal(st.slot, null, '舊的投影幕沒報正在放哪一支');
  assert.equal(st.videos, null);
  // 兩支輪流：正在放的位置、兩個位置各是哪一支、各自的錯
  const two = SV.parseMsg({ type: 'status', id: 's-1', state: 'sound', slot: 2,
    videos: [{ id: 'v1', name: 'a.mov', size: 10, duration: 60, width: 1920, height: 1080, error: 'codec', stored: true, junk: 1 }, { id: 'v2', name: 'b.mp4', duration: 30, error: 'nope', stored: false }] });
  assert.equal(two.slot, 2);
  assert.deepEqual(two.videos[0], { id: 'v1', name: 'a.mov', size: 10, duration: 60, width: 1920, height: 1080, error: 'codec', stored: true });
  assert.deepEqual(two.videos[1], { id: 'v2', name: 'b.mp4', size: 0, duration: 30, width: 0, height: 0, error: null, stored: false });
  assert.deepEqual(SV.parseMsg({ type: 'status', id: 's-1', state: 'off', videos: [null] }).videos, [null, null]);
  assert.equal(SV.parseMsg({ type: 'status', id: 's-1', state: 'off', slot: 3 }).slot, null);
  assert.equal(SV.parseMsg({ type: 'status', state: 'sound' }), null, '沒有 id');
  assert.equal(SV.parseMsg({ type: 'status', id: 's-1', state: 'dancing' }), null);
  assert.deepEqual(SV.parseMsg({ type: 'bye', id: 's-1' }), { type: 'bye', id: 's-1' });
  assert.equal(SV.parseMsg({ type: 'bye' }), null);
  for (const bad of [null, undefined, 'hello', 5, {}, { type: 'nope' }, { type: 7 }]) assert.equal(SV.parseMsg(bad), null, String(bad));
});

test('soundOf：投影幕記的音量（沒有、壞掉 → 100%、有聲音；照樣夾在範圍裡）', () => {
  assert.deepEqual(SV.soundOf(null), { volume: 1, muted: false });
  assert.deepEqual(SV.soundOf('{broken'), { volume: 1, muted: false });
  assert.deepEqual(SV.soundOf('"x"'), { volume: 1, muted: false });
  assert.deepEqual(SV.soundOf('{"volume":0.4,"muted":true}'), { volume: 0.4, muted: true });
  assert.deepEqual(SV.soundOf('{"volume":7,"muted":"no"}'), { volume: 1, muted: false });
  assert.deepEqual(SV.soundOf('{"volume":0.33}'), { volume: 0.35, muted: false });
});

test('shownBlack：只有右半邊、網址沒鎖、預覽還沒過期時用預覽', () => {
  const base = { half: true, locked: false, saved: 50, preview: 65, previewAt: 1000, now: 1000 };
  assert.equal(SV.shownBlack(base), 65);
  assert.equal(SV.shownBlack({ ...base, half: false }), 50);
  assert.equal(SV.shownBlack({ ...base, locked: true }), 50);
  assert.equal(SV.shownBlack({ ...base, preview: null }), 50);
  assert.equal(SV.shownBlack({ ...base, now: 1000 + SV.PREVIEW_TTL_MS - 1 }), 65);
  assert.equal(SV.shownBlack({ ...base, now: 1000 + SV.PREVIEW_TTL_MS }), 50, '到了就回去');
  assert.equal(SV.PREVIEW_TTL_MS, 12000);
  assert.ok(SV.PREVIEW_KEEP_MS * 2 < SV.PREVIEW_TTL_MS, '後台送得比過期快（掉一次也不會閃回去）');
});

test('previewWanted：後台什麼時候送即時預覽', () => {
  const base = { mode: 'half', black: 65, saved: 50, visible: true, lastInputAt: 1000, now: 2000 };
  assert.equal(SV.previewWanted(base), true);
  assert.equal(SV.previewWanted({ ...base, mode: 'full' }), false);
  assert.equal(SV.previewWanted({ ...base, visible: false }), false, '這一頁看不到');
  assert.equal(SV.previewWanted({ ...base, black: 50 }), false, '和存好的一樣');
  assert.equal(SV.previewWanted({ ...base, now: 1000 + SV.PREVIEW_IDLE_MS }), false, '三分鐘沒動');
  assert.equal(SV.previewWanted({ ...base, now: 1000 + SV.PREVIEW_IDLE_MS - 1 }), true);
  assert.equal(SV.PREVIEW_IDLE_MS, 180000);
});

test('filmState：先後順序（存 > 錯 > 讀 > 沒影片 > 全螢幕 > 被擋 > 靜音 > 有聲音）', () => {
  const base = { hasVideo: true, loading: false, saving: false, error: null, half: true, paused: false, muted: false, blocked: false, volume: 1 };
  assert.equal(SV.filmState(base), 'sound');
  assert.equal(SV.filmState({ ...base, saving: true, error: 'codec', loading: true }), 'saving');
  assert.equal(SV.filmState({ ...base, error: 'codec', loading: true }), 'error');
  assert.equal(SV.filmState({ ...base, loading: true, hasVideo: false }), 'loading');
  assert.equal(SV.filmState({ ...base, hasVideo: false, half: false }), 'off');
  assert.equal(SV.filmState({ ...base, half: false, blocked: true }), 'full');
  assert.equal(SV.filmState({ ...base, blocked: true, muted: true }), 'blocked');
  assert.equal(SV.filmState({ ...base, muted: true }), 'muted');
  assert.equal(SV.filmState({ ...base, volume: 0 }), 'muted', '音量 0 也算靜音');
  assert.equal(SV.filmState({ ...base, paused: true }), 'paused', '右半邊卻停著（例如被媒體鍵停了）：照實說');
  assert.equal(SV.filmState({ ...base, paused: true, loading: true }), 'loading');
  for (const s of ['off', 'loading', 'saving', 'full', 'sound', 'muted', 'blocked', 'paused', 'error']) assert.ok(SV.STATES.includes(s));
});

test('statusText：後台「投影幕：」那一行（沒看到投影幕、被擋住要按鍵、有聲音放到哪裡）', () => {
  const none = SV.statusText(null, 0, 0);
  assert.equal(none.kind, 'idle');
  assert.match(none.text, /沒看到/);
  const st = (o) => Object.assign({ state: 'sound', volume: 0.8, muted: false, t: 83, at: 1000, video: { duration: 284 }, stored: true,
    slot: null, videos: [{ name: 'a.mov', duration: 284, error: null }, null] }, o);
  // 網站更新以前開的舊版投影幕（沒報 videos）：資料庫升到 v2 它打不開，照它報的「存不了影片」會誤導——請工作人員重新整理投影幕
  for (const old of [st({ videos: undefined }), st({ videos: null, state: 'error', error: 'store', video: null })]) {
    const r = SV.statusText(old, 1000, 1);
    assert.equal(r.kind, 'err');
    assert.match(r.text, /舊版/);
    assert.match(r.text, /F5 重新整理/);
    assert.ok(!/無痕|存不了/.test(r.text), r.text);
    assert.equal(r.alert, '投影幕要重新整理（F5）');
  }
  // 2026-12-05：沒有聲音要紅字、放最前面說到投影幕上按一下；後台按「開聲音」不算；說怎麼不用每次按（--autoplay-policy）
  const blocked = SV.statusText(st({ state: 'blocked' }), 1000, 1);
  assert.equal(blocked.kind, 'err');
  assert.match(blocked.text, /^沒有聲音！請到投影幕畫面上按一下/);
  assert.match(blocked.text, /按任一鍵/);
  assert.match(blocked.text, /F/);
  assert.match(blocked.text, /「開聲音」不算/);
  assert.match(blocked.text, /--autoplay-policy=no-user-gesture-required/);
  // 最上面狀態列的一句：只有要人處理時才有
  assert.equal(blocked.alert, '投影幕沒有聲音：請在投影幕畫面上按一下');
  assert.equal(none.alert, '');
  const sound = SV.statusText(st(), 1000, 1);
  assert.equal(sound.kind, 'ok');
  assert.equal(sound.text, '正在放，有聲音（音量 80%）。');
  assert.equal(sound.time, '播到 1:23 / 4:44', '播到哪裡另外放（每秒都變，不放進會唸出來的那一行）');
  assert.equal(SV.statusText(st(), 3000, 1).time, '播到 1:25 / 4:44', '收到以後過了 2 秒');
  assert.equal(SV.statusText(st(), 3000, 1).text, sound.text, '那一行本身不跟著時間變');
  assert.equal(SV.statusText(st({ state: 'muted' }), 1000, 1).time, '');
  const paused = SV.statusText(st({ state: 'paused' }), 1000, 1);
  assert.equal(paused.kind, 'warn');
  assert.match(paused.text, /停住了/);
  assert.match(paused.alert, /停住了/);
  // 這個瀏覽器存不了（無痕視窗）、也沒有影片：不是「放不出影片」，左邊本來就是全黑
  const nostore = SV.statusText(st({ state: 'error', error: 'store', video: null }), 1000, 1);
  assert.equal(nostore.kind, 'warn');
  assert.ok(!/放不出/.test(nostore.text) && /全黑/.test(nostore.text), nostore.text);
  assert.equal(nostore.alert, '', '沒有影片：不用在狀態列吵');
  assert.equal(SV.statusText(st({ state: 'error', error: 'store' }), 1000, 1).kind, 'err', '有影片卻存不了：照樣是錯');
  // 兩個投影幕視窗：說都會出聲音、要關掉多的
  const two = SV.statusText(st(), 1000, 2);
  assert.equal(two.kind, 'warn');
  assert.match(two.text, /都會出聲音/);
  assert.match(two.text, /關掉多的/);
  assert.equal(SV.statusText(st({ state: 'muted' }), 1000, 1).kind, 'ok');
  assert.equal(SV.statusText(st({ state: 'off' }), 1000, 1).kind, 'idle');
  assert.equal(SV.statusText(st({ state: 'full' }), 1000, 1).kind, 'idle');
  assert.equal(SV.statusText(st({ state: 'loading' }), 1000, 1).kind, 'idle');
  assert.match(SV.statusText(st({ state: 'saving', saving: 0.37 }), 1000, 1).text, /37%/);
  const err = SV.statusText(st({ state: 'error', error: 'codec' }), 1000, 1);
  assert.equal(err.kind, 'err');
  assert.match(err.text, /MP4/);
  assert.match(err.alert, /放不出來/);
  for (const s of ['sound', 'muted', 'off', 'full', 'loading', 'saving']) assert.equal(SV.statusText(st({ state: s }), 1000, 1).alert, '', s);
  assert.match(SV.statusText(st({ stored: false }), 1000, 1).text, /沒存進瀏覽器/);
  assert.match(SV.statusText(st(), 1000, 2).text, /2 個投影幕視窗/);
  // 兩支輪流（2026-12-06）：說正在放影片幾、兩支輪流；播到哪裡不繞回開頭（放完就換另一支）
  const v1 = { name: 'a.mov', duration: 60, error: null }, v2 = { name: 'b.mp4', duration: 284, error: null };
  const turn = SV.statusText(st({ slot: 2, videos: [v1, v2] }), 1000, 1);
  assert.equal(turn.text, '正在放影片 2（兩支輪流播），有聲音（音量 80%）。');
  assert.equal(turn.kind, 'ok');
  assert.equal(turn.alert, '');
  assert.equal(SV.statusText(st({ slot: 2, videos: [v1, v2], t: 283 }), 6000, 1).time, '播到 4:44 / 4:44', '兩支輪流：到尾就停在尾（投影幕會換）');
  assert.equal(SV.statusText(st({ t: 283 }), 6000, 1).time, '播到 0:04 / 4:44', '只有一支：循環');
  assert.equal(SV.statusText(st({ state: 'muted', slot: 1, videos: [v1, v2] }), 1000, 1).text, '正在放影片 1（兩支輪流播），靜音。');
  assert.equal(SV.statusText(st({ slot: 1, videos: [v1, null] }), 1000, 1).text, '正在放影片 1，有聲音（音量 80%）。', '只有一支：不說輪流');
  // 沒在放的那一支放不出來：另一支照放，說哪一支、為什麼，狀態列也提醒
  const skip = SV.statusText(st({ slot: 1, videos: [v1, { ...v2, error: 'codec' }] }), 1000, 1);
  assert.equal(skip.kind, 'warn');
  assert.match(skip.text, /^正在放影片 1，有聲音（音量 80%）。影片 2 放不出來，先跳過它：.*MP4/);
  assert.equal(skip.alert, '投影幕的影片 2 放不出來');
  assert.equal(SV.statusText(st({ state: 'blocked', slot: 1, videos: [v1, { ...v2, error: 'codec' }] }), 1000, 1).kind, 'err', '沒聲音照樣是紅字');
  // 兩支都（或唯一的那支）放不出來：放不出影片幾
  const both = SV.statusText(st({ state: 'error', error: 'decode', slot: null, videos: [{ ...v1, error: 'decode' }, null] }), 1000, 1);
  assert.equal(both.kind, 'err');
  assert.match(both.text, /^放不出影片 1：/);
  assert.ok(!/先跳過/.test(both.text), '已經說了，不重複');
  for (const s of SV.STATES) {
    const r = SV.statusText(st({ state: s, error: 'codec', slot: 1, videos: [v1, { ...v2, error: 'decode' }] }), 1000, 3);
    assert.ok(r.text.length > 0, s);
    assert.ok(!/\bAI\b|阿山/.test(r.text + r.alert), s);
  }
  for (const s of SV.STATES) {
    const r = SV.statusText(st({ state: s, error: 'codec' }), 1000, 3);
    assert.ok(r.text.length > 0, s);
    assert.ok(!/\bAI\b|阿山/.test(r.text + r.alert), s);
  }
  assert.ok(!/\bAI\b|阿山/.test(none.text));
});

test('fmtBytes／fmtDur', () => {
  assert.equal(SV.fmtBytes(361811662), '345 MB');
  assert.equal(SV.fmtBytes(5 * MIB + MIB / 2), '5.5 MB');
  assert.equal(SV.fmtBytes(0), '0 MB');
  assert.equal(SV.fmtDur(284.2), '4:44');
  assert.equal(SV.fmtDur(3723), '1:02:03');
  assert.equal(SV.fmtDur(5), '0:05');
  assert.equal(SV.fmtDur(NaN), '0:00');
});

test('chunkRanges：345 MB 切成 44 塊 8 MiB，連續、最後一塊到檔尾', () => {
  const size = 361811662;
  const r = SV.chunkRanges(size, 8 * MIB);
  assert.equal(r.length, 44);
  assert.equal(r[0][0], 0);
  for (let i = 1; i < r.length; i++) assert.equal(r[i][0], r[i - 1][1]);
  assert.equal(r[r.length - 1][1], size);
  assert.ok(r.every(([a, b]) => b - a <= 8 * MIB && b > a));
  assert.deepEqual(SV.chunkRanges(0, 8 * MIB), []);
  assert.deepEqual(SV.chunkRanges(10, 4), [[0, 4], [4, 8], [8, 10]]);
  assert.equal(SV.CHUNK_BYTES, 8 * MIB);
});

test('spaceCheck：空間不夠先說；換影片時舊的存好新的才刪，所以不算空出來；兩支都算在用掉的裡面；量不到就交給寫入時的錯誤', () => {
  const size = 361811662;
  const est = { quota: 400 * MIB, usage: 200 * MIB };
  assert.deepEqual(SV.spaceCheck(est, size), { ok: false, free: 200 * MIB, fits: false });
  assert.deepEqual(SV.spaceCheck(est, size, { old: 100 * MIB }), { ok: false, free: 200 * MIB, fits: false }, '舊的那支不算空出來（存的時候都在）');
  assert.equal(SV.spaceCheck({ quota: size + 16 * MIB, usage: 0 }, size).ok, true);
  assert.equal(SV.spaceCheck({ quota: size + 16 * MIB - 1, usage: 0 }, size).ok, false, '至少多留 16 MB');
  assert.deepEqual(SV.spaceCheck(null, size), { ok: true, free: null, fits: true });
  assert.deepEqual(SV.spaceCheck({}, size), { ok: true, free: null, fits: true });
  // 兩支輪流：另一個位置那一支照樣留著、照樣佔空間；estimate 還沒算到剛存好的那一支時，至少算兩支加起來
  const q = 1000 * MIB;
  assert.equal(SV.spaceCheck({ quota: q, usage: 100 * MIB }, 300 * MIB, { old: 0, other: 400 * MIB }).free, 600 * MIB, '用掉的至少是存著的兩支');
  assert.equal(SV.spaceCheck({ quota: q, usage: 100 * MIB }, 300 * MIB, { old: 400 * MIB, other: 400 * MIB }).ok, false, '換影片 1（400 MB）、影片 2 也 400 MB：放不下第三支');
  assert.equal(SV.spaceCheck({ quota: q, usage: 100 * MIB }, 300 * MIB, { old: 400 * MIB, other: 400 * MIB }).fits, true, '先拿掉影片 1 就放得下');
  assert.equal(SV.spaceCheck({ quota: q, usage: 900 * MIB }, 300 * MIB, { old: 400 * MIB, other: 400 * MIB }).ok, false);
  assert.equal(SV.spaceCheck({ quota: q, usage: 900 * MIB }, 50 * MIB, { old: 0, other: 400 * MIB }).ok, true, '影片 2 空著、另一支在：照樣放得下就存');
  assert.deepEqual(SV.spaceCheck(est, size, 'x'), SV.spaceCheck(est, size));
  // 換影片時空間不夠：說要放得下兩支、可以先拿掉那一支；另一個位置也有一支時說它也佔著
  assert.match(SV.errorText('quota', { size, free: 120 * MIB, old: true }), /放得下兩支/);
  assert.ok(!/放得下兩支/.test(SV.errorText('quota', { size, free: 120 * MIB, old: false })));
  const t2 = SV.errorText('quota', { size, free: 120 * MIB, old: 300 * MIB, other: 200 * MIB, slot: 1, fits: true });
  assert.match(t2, /先按影片 1 的「拿掉」再選就放得下/);
  assert.match(t2, /另一支（影片 2，200 MB）也存在這台瀏覽器裡/);
  assert.match(SV.errorText('quota', { size, free: 120 * MIB, old: 300 * MIB, slot: 2, fits: false }), /也可以先按影片 2 的「拿掉」再選/);
});

// 2026-12-06 使用者：「我的影片要改兩個影片輪流播，幫我能新增上傳兩個影片輪流播」
test('migrateMeta：以前只有一支（current）→ 搬進影片 1，塊不動；已經搬過、壞掉的不亂動', () => {
  const a = { id: 'v100', name: '坪林投影片.MOV', size: 361811662, chunks: 44 };
  const b = { id: 'v200', name: 'b.mp4', size: 10, chunks: 1 };
  assert.deepEqual(SV.migrateMeta({ current: a }), { slot1: a, slot2: null, changed: true });
  assert.equal(SV.migrateMeta({ current: a }).slot1, a, '同一筆資料（id、塊數都一樣，不用重選）');
  assert.deepEqual(SV.migrateMeta({ current: null, slot1: a }), { slot1: a, slot2: null, changed: false }, '已經搬過');
  assert.deepEqual(SV.migrateMeta({}), { slot1: null, slot2: null, changed: false });
  assert.deepEqual(SV.migrateMeta(null), { slot1: null, slot2: null, changed: false });
  assert.deepEqual(SV.migrateMeta({ current: a, slot1: a }), { slot1: a, slot2: null, changed: true }, '同一支不重複放');
  assert.deepEqual(SV.migrateMeta({ current: a, slot1: b }), { slot1: b, slot2: a, changed: true }, '影片 1 已經有別支：放影片 2');
  assert.deepEqual(SV.migrateMeta({ current: a, slot2: b }), { slot1: a, slot2: b, changed: true });
  assert.deepEqual(SV.migrateMeta({ current: { name: 'x' } }), { slot1: null, slot2: null, changed: true }, '壞掉的（沒有 id）當作沒有');
  assert.equal(SV.DB_VERSION, 2, '升版本：舊版的頁面打不開（不會把影片 2 的塊當成沒人用的刪掉）');
  assert.deepEqual(SV.SLOTS, [1, 2]);
  assert.equal(SV.slotKey(1), 'slot1');
  assert.equal(SV.META_KEY, 'current');
  assert.ok(SRC.includes('if (e && e.oldVersion >= 1) migrate(req.transaction.objectStore(STORE_META));'), '在升版本的交易裡搬');
});

test('nextSlot：兩支 1 → 2 → 1…；只有一支就是它自己（重複播）；沒有 → null', () => {
  assert.equal(SV.nextSlot([1, 2], 1), 2);
  assert.equal(SV.nextSlot([1, 2], 2), 1);
  assert.equal(SV.nextSlot([2, 1], 1), 2, '順序照位置');
  assert.equal(SV.nextSlot([1], 1), 1);
  assert.equal(SV.nextSlot([2], 2), 2);
  assert.equal(SV.nextSlot([2], 1), 2, '影片 1 剛壞掉：換影片 2');
  assert.equal(SV.nextSlot([1, 2], null), 1, '還沒在放：從影片 1 開始');
  assert.equal(SV.nextSlot([], 1), null);
  assert.equal(SV.nextSlot(null, 1), null);
  assert.equal(SV.nextSlot([3, 1], 1), 1, '不認得的位置不算');
  // 一直輪：1 2 1 2…
  let cur = null;
  const seen = [];
  for (let i = 0; i < 5; i++) { cur = SV.nextSlot([1, 2], cur); seen.push(cur); }
  assert.deepEqual(seen, [1, 2, 1, 2, 1]);
});

test('pickSlot：投影幕上按 V、拖檔案進來——先放空的（影片 1 先）；兩支都有就換掉沒在放的那一支；都沒在放換影片 2', () => {
  assert.equal(SV.pickSlot([], null), 1);
  assert.equal(SV.pickSlot([1], 1), 2);
  assert.equal(SV.pickSlot([2], 2), 1);
  assert.equal(SV.pickSlot([1, 2], 1), 2, '正在放影片 1：換影片 2（不打斷）');
  assert.equal(SV.pickSlot([1, 2], 2), 1);
  assert.equal(SV.pickSlot([1, 2], null), 2, '都沒在放：影片 1 留著');
  assert.equal(SV.pickSlot(null, null), 1);
});

test('keepGaps：清沒人用的塊時，留下兩個位置的那兩支，其他的全部清掉', () => {
  assert.deepEqual(SV.keepGaps([]), [[null, null]], '沒有要留的：全部');
  assert.deepEqual(SV.keepGaps(['v5']), [[null, ['v5', 0]], [['v5', Infinity], null]]);
  assert.deepEqual(SV.keepGaps(['v9', 'v1', 'v9', null]), [[null, ['v1', 0]], [['v1', Infinity], ['v9', 0]], [['v9', Infinity], null]], '排好、去掉重複和空的');
  // 照 IndexedDB 的比法檢查：留下的塊不在任何一段裡，其他的都在
  const cmpKey = (x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1]);
  const inGap = (k, [lo, hi]) => (!lo || cmpKey(k, lo) > 0) && (!hi || cmpKey(k, hi) < 0);
  const gaps = SV.keepGaps(['v1765000000001', 'v1765000000002b']);
  for (const k of [['v1765000000001', 0], ['v1765000000001', 43], ['v1765000000002b', 7]]) assert.ok(!gaps.some((g) => inGap(k, g)), JSON.stringify(k));
  for (const k of [['v1765000000000', 3], ['v1765000000002', 0], ['v1765000000003', 0], ['v1765000000001b', 0], ['a', 1], ['z', 0]]) {
    assert.equal(gaps.filter((g) => inGap(k, g)).length, 1, JSON.stringify(k));
  }
});

test('displayOf：後台剛套用的版面要和伺服器存的同一個格式、數字在範圍裡、時間不能在一天以後', () => {
  const now = 1.7e12;
  const d = { mode: 'half', black: 65, pot: 3, v: now - 5 };
  assert.deepEqual(SV.displayOf(d, now), d);
  assert.deepEqual(SV.displayOf({ ...d, mode: 'full' }, now), { ...d, mode: 'full' });
  assert.equal(SV.displayOf({ ...d, mode: 'left' }, now), null);
  assert.equal(SV.displayOf({ ...d, black: 29 }, now), null);
  assert.equal(SV.displayOf({ ...d, black: 71 }, now), null);
  assert.equal(SV.displayOf({ ...d, black: '65' }, now), null);
  assert.equal(SV.displayOf({ ...d, pot: -1 }, now), null);
  assert.equal(SV.displayOf({ ...d, pot: 121 }, now), null);
  // 投影幕不再用 pot（茶壺只在寫歌時浮上來）：後台不送 pot 也收；有送就照樣傳下去
  const { pot, ...noPot } = d;
  assert.equal(pot, 3);
  assert.deepEqual(SV.displayOf(noPot, now), noPot);
  assert.equal(SV.displayOf({ ...d, pot: 'x' }, now), null);
  assert.equal(SV.displayOf({ ...d, v: 0 }, now), null);
  assert.equal(SV.displayOf({ ...d, v: now + 86400000 }, now)?.v, now + 86400000, '一天以內的時鐘誤差可以');
  assert.equal(SV.displayOf({ ...d, v: now + 86400001 }, now), null);
  assert.equal(SV.displayOf({ ...d, v: Infinity }, now), null);
  for (const bad of [null, 'half', 5, []]) assert.equal(SV.displayOf(bad, now), null);
});

test('viewPx／isVideoFile', () => {
  assert.deepEqual(SV.viewPx({ w: 1536, h: 864, dpr: 1.25 }), { w: 1920, h: 1080 }, 'Windows 縮放 125%');
  assert.deepEqual(SV.viewPx({ w: 1920, h: 1080 }), { w: 1920, h: 1080 });
  assert.equal(SV.viewPx(null), null);
  assert.equal(SV.viewPx({ w: 'x', h: 1 }), null);
  assert.equal(SV.parseMsg({ type: 'status', id: 's', state: 'off', view: { w: 1536, h: 864, dpr: 1.25 } }).view.dpr, 1.25);
  assert.equal(SV.parseMsg({ type: 'status', id: 's', state: 'off', view: { w: 1536, h: 864, dpr: -2 } }).view.dpr, 1);
  for (const f of [{ name: '坪林投影片.MOV', type: '' }, { name: 'a.mp4', type: 'video/mp4' }, { name: 'x', type: 'video/quicktime' }, { name: 'b.webm' }, { name: 'c.M4V' }]) {
    assert.equal(SV.isVideoFile(f), true, f.name);
  }
  for (const f of [null, { name: 'a.txt', type: 'text/plain' }, { name: 'a.png', type: 'image/png' }, { name: 'mov', type: '' }, {}]) {
    assert.equal(SV.isVideoFile(f), false, JSON.stringify(f));
  }
});

test('pauseAction：影片自己停了——本來就要停、看不到時不管；有聲音又沒人按過＝Chrome 不准出聲（改靜音）；其他（媒體鍵、靜音時被停）接著放', () => {
  const base = { half: true, wantPause: false, hasSrc: true, hidden: false, muted: false, unlocked: true };
  assert.equal(SV.pauseAction(base), 'resume', '有人按過、有聲音：外面停的（媒體鍵）→ 照樣有聲音接著放');
  assert.equal(SV.pauseAction({ ...base, unlocked: false }), 'block', '沒人按過、有聲音：Chrome 不准');
  assert.equal(SV.pauseAction({ ...base, unlocked: false, muted: true }), 'resume', '靜音時被停：接著放（以前會一直停在同一格）');
  assert.equal(SV.pauseAction({ ...base, muted: true }), 'resume');
  assert.equal(SV.pauseAction({ ...base, half: false }), 'ignore', '全螢幕版面本來就停');
  assert.equal(SV.pauseAction({ ...base, wantPause: true }), 'ignore', '換影片、換版面中');
  assert.equal(SV.pauseAction({ ...base, hasSrc: false }), 'ignore');
  assert.equal(SV.pauseAction({ ...base, hidden: true, unlocked: false }), 'ignore', '這一頁看不到（回來再放）');
  assert.equal(SV.pauseAction({ ...base, ended: true }), 'ignore', '兩支輪流：放到最後停下來，換下一支是 ended 的事（不從頭再放同一支）');
  assert.equal(SV.pauseAction({ ...base, ended: true, unlocked: false }), 'ignore');
});

// 2026-12-05 使用者：「會有播一播聲音被卡掉的問題，修復下，像現在就沒有聲音」
test('watchAction：看門狗——不該放時不管；停著就放、時間不動先跳一下再重新載入、聲音資料不進來跳一下、靜音音量改回工作人員要的', () => {
  const base = {
    half: true, hasSrc: true, wantPause: false, hidden: false, loading: false, error: null, paused: false,
    stuckMs: 0, nudged: false, audioMs: 0, sinceAudioNudge: Infinity, hasAudio: true,
    muted: false, wantMuted: false, volume: 1, wantVolume: 1, blocked: false, unlocked: true,
  };
  assert.equal(SV.watchAction(base), 'none', '好好的在放');
  // 不該放的時候：什麼都不做（全螢幕版面停著、換影片、讀影片、看不到、壞掉的檔案）
  for (const k of [{ half: false }, { hasSrc: false }, { wantPause: true }, { hidden: true }, { loading: true }, { error: 'codec' }, { error: 'decode' }]) {
    assert.equal(SV.watchAction({ ...base, ...k, paused: true, stuckMs: 60000 }), 'none', JSON.stringify(k));
  }
  // 停著：再放（pauseAction 十秒五次的上限以後也一樣）；開始不了（'play'）也再試
  assert.equal(SV.watchAction({ ...base, paused: true }), 'play');
  assert.equal(SV.watchAction({ ...base, paused: true, error: 'play' }), 'play');
  assert.equal(SV.watchAction({ ...base, paused: true, blocked: true, muted: true, unlocked: false }), 'play', '被擋著也照樣（靜音）放');
  // 時間不動：先原地跳一下，跳了還不動（兩倍久）才重新載入
  assert.equal(SV.watchAction({ ...base, stuckMs: SV.STUCK_MS - 1 }), 'none');
  assert.equal(SV.watchAction({ ...base, stuckMs: SV.STUCK_MS }), 'nudge');
  assert.equal(SV.watchAction({ ...base, stuckMs: SV.STUCK_MS + 2000, nudged: true }), 'none', '剛跳過，等等看');
  assert.equal(SV.watchAction({ ...base, stuckMs: 2 * SV.STUCK_MS, nudged: true }), 'reload');
  // Chrome 擋著聲音，但這一頁其實有人按過 → 開聲音；沒人按過 → 不動（亂開聲音 Chrome 會把影片停下來）
  assert.equal(SV.watchAction({ ...base, blocked: true, muted: true, unlocked: true }), 'unblock');
  assert.equal(SV.watchAction({ ...base, blocked: true, muted: true, unlocked: false }), 'none');
  // 沒被擋，靜音、音量卻不是工作人員要的 → 改回來；工作人員要靜音的就是靜音
  assert.equal(SV.watchAction({ ...base, muted: true }), 'sound');
  assert.equal(SV.watchAction({ ...base, muted: true, wantMuted: true }), 'none');
  assert.equal(SV.watchAction({ ...base, wantMuted: true }), 'sound');
  assert.equal(SV.watchAction({ ...base, volume: 0.4, wantVolume: 0.8 }), 'sound');
  assert.equal(SV.watchAction({ ...base, volume: 0.8000001, wantVolume: 0.8 }), 'none', '小數誤差不算');
  // 有聲音、畫面在走，聲音的資料卻不進來 → 跳一下（一分鐘最多一次）；靜音、音量 0 時不看
  assert.equal(SV.watchAction({ ...base, audioMs: SV.STUCK_MS - 1 }), 'none');
  assert.equal(SV.watchAction({ ...base, audioMs: SV.STUCK_MS }), 'audio');
  assert.equal(SV.watchAction({ ...base, audioMs: SV.STUCK_MS, sinceAudioNudge: SV.AUDIO_NUDGE_GAP_MS - 1 }), 'none');
  assert.equal(SV.watchAction({ ...base, audioMs: SV.STUCK_MS, sinceAudioNudge: SV.AUDIO_NUDGE_GAP_MS }), 'audio');
  assert.equal(SV.watchAction({ ...base, audioMs: 99999, muted: true, wantMuted: true }), 'none');
  assert.equal(SV.watchAction({ ...base, audioMs: 99999, volume: 0, wantVolume: 0 }), 'none');
  assert.equal(SV.watchAction({ ...base, audioMs: 99999, blocked: true, muted: true, unlocked: false }), 'none');
  // 沒有聲軌的影片（從來沒解出過聲音）：聲音的資料本來就一直是 0，不跳（不然整場每分鐘畫面頓一下）
  assert.equal(SV.watchAction({ ...base, audioMs: 99999, hasAudio: false }), 'none');
  assert.equal(SV.watchAction({ ...base, audioMs: 99999, hasAudio: undefined }), 'none');
  assert.equal(SV.watchAction({ ...base, hasAudio: false, stuckMs: SV.STUCK_MS }), 'nudge', '畫面卡住照樣救');
  // 先後：停著先放；卡住先救畫面，再管聲音
  assert.equal(SV.watchAction({ ...base, paused: true, muted: true, audioMs: 99999 }), 'play');
  assert.equal(SV.watchAction({ ...base, stuckMs: SV.STUCK_MS, muted: true }), 'nudge');
  assert.ok(SV.STUCK_MS >= 2 * SV.STATUS_MS, '至少看過兩次才算卡住');
  // 兩支輪流：放完停在最後（ended 事件漏掉）→ 換下一支，不是「停著」再放同一支、也不是卡住
  assert.equal(SV.watchAction({ ...base, paused: true, ended: true }), 'next');
  assert.equal(SV.watchAction({ ...base, paused: true, ended: true, stuckMs: 60000 }), 'next');
  assert.equal(SV.watchAction({ ...base, paused: true, ended: true, half: false }), 'none', '全螢幕版面不管');
  assert.equal(SV.watchAction({ ...base, paused: true, ended: true, hidden: true }), 'none');
});

test('retryOk：出錯時重新載入——沒試過、或上次試是 RETRY_GAP_MS 以前才再試（以前只試一次，之後再出錯就整場全黑）', () => {
  assert.equal(SV.retryOk(1000, 0), true);
  assert.equal(SV.retryOk(1000, null), true);
  assert.equal(SV.retryOk(100000, 100000 - SV.RETRY_GAP_MS + 1), false, '剛試過又錯：照實說放不出來');
  assert.equal(SV.retryOk(100000, 100000 - SV.RETRY_GAP_MS), true);
  assert.ok(SV.RETRY_GAP_MS >= 30000);
});

test('retryIn：出錯後多久再重新載入——馬上（0）；剛試過又錯：放出來過的等到上次重試 RETRY_GAP_MS 以後，從來沒放出來過的不再試（-1）', () => {
  assert.equal(SV.retryIn(1000, 0, false), 0, '第一次錯：馬上（不管放出來過沒有）');
  assert.equal(SV.retryIn(1000, 0, true), 0);
  assert.equal(SV.retryIn(100000, 100000 - SV.RETRY_GAP_MS, true), 0);
  // 重新載入三秒後馬上又錯（例如 GPU 還在重開）：以前就整場全黑到有人重新整理
  assert.equal(SV.retryIn(100000, 100000 - 3000, true), SV.RETRY_GAP_MS - 3000);
  assert.equal(SV.retryIn(100000, 100000 - SV.RETRY_GAP_MS + 1, true), 1);
  assert.equal(SV.retryIn(100000, 100000 - 3000, false), -1, '檔案本身不行：照實說放不出來');
  // 一直錯：每 RETRY_GAP_MS 最多試一次，不會連續重新載入
  let at = 0, now = 5000, tries = 0;
  for (let i = 0; i < 50; i++) {
    const w = SV.retryIn(now, at, true);
    assert.ok(w >= 0);
    now += w; at = now; tries++;
    now += 3000;   // 重新載入三秒後又錯
  }
  assert.ok(now - 5000 >= (tries - 1) * SV.RETRY_GAP_MS, '平均一分鐘最多一次');
});

test('errorText：每一種錯誤都有一句話；空間不夠時說差多少', () => {
  for (const code of ['empty', 'codec', 'decode', 'read', 'quota', 'store', 'blocked', 'broken', 'play']) {
    const t = SV.errorText(code);
    assert.ok(t.length > 4, code);
    assert.ok(!/\bAI\b|阿山/.test(t), code);
  }
  assert.equal(SV.errorText('quota', { size: 361811662, free: 120 * MIB }),
    '空間不夠：這支影片 345 MB，這台瀏覽器只能再存約 120 MB。請清出硬碟空間；如果是無痕視窗，請改用一般視窗（無痕視窗存不了大檔，關掉也會清掉）。');
  assert.match(SV.errorText('codec'), /H\.264/);
  assert.ok(SV.errorText('whatever').length > 0);
});

test('影片不離開這台電腦：js/stage-video.js 不碰網路、不碰 localStorage；瀏覽器、Node 都載得進來', () => {
  assert.ok(!/fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|FormData|localStorage/.test(SRC));
  assert.equal(SV.CHANNEL, 'xb-stage');
  assert.equal(SV.DB_NAME, 'xb-stage-video');
  assert.equal(SV.SOUND_KEY, 'xb:stage:sound');
  assert.match(SRC, /root\.XB\.stageVideo = api;/);
  const root = {};
  new Function('module', SRC.replace(/\}\)\(typeof globalThis[^\n]*\n?$/, '})(this);')).call(root, undefined);
  assert.equal(typeof root.XB.stageVideo.filmBox, 'function');
  for (const f of ['open', 'slots', 'info', 'probe', 'save', 'load', 'remove', 'persisted']) assert.equal(typeof SV[f], 'function', f);
});

// 投影幕網址用 ?filmzoom 改了放大倍數：status 帶 zoom，後台那行「影片約 W×H」照它算
test('status 的 zoom（影片放大幾倍）：1–1.3，沒報是 null；sizeLine 照 screen.zoom 算', () => {
  assert.equal(SV.parseMsg({ type: 'status', id: 's-1', state: 'off', zoom: 1 }).zoom, 1);
  assert.equal(SV.parseMsg({ type: 'status', id: 's-1', state: 'off', zoom: 9 }).zoom, 1.3);
  assert.equal(SV.parseMsg({ type: 'status', id: 's-1', state: 'off' }).zoom, null, '舊的投影幕沒報');
  assert.equal(SV.parseMsg({ type: 'status', id: 's-1', state: 'off', zoom: 'x' }).zoom, null);
  assert.equal(SV.sizeLine(70, { w: 1920, h: 1200, zoom: 1 }, { width: 1920, height: 1080 }), '影片約 1344×756（投影機 1920×1200 時）');
  assert.equal(SV.sizeLine(70, { w: 1920, h: 1200 }, { width: 1920, height: 1080 }), '影片約 1344×820（投影機 1920×1200 時）');
  const stage = fs.readFileSync(path.join(__dirname, '..', 'stage.html'), 'utf8');
  assert.match(stage, /zoom: parseFloat\(document\.documentElement\.style\.getPropertyValue\('--film-zoom'\)\) \|\| SV\.FILM_ZOOM,/);
  const admin = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(admin, /if \(s && typeof s\.zoom === 'number'\) screen\.zoom = s\.zoom;/);
});
