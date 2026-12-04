/*
 * 版本 E 共用的 lib/spirit/duet.js 小工具（參考歌、一葩的檢查）與觀眾自己寫的茶葉（api/word.js 的 text）的單元測試（node:test）
 * 執行：node --test test/duet.test.js
 * store 用記憶體版；不連網、不連 Redis。
 * 2026-12-04：對褒頁（duet.html，版本 C、D）拿掉了，測和精靈對褒、接觀眾的歌（接歌鏈）的部分一起刪了；
 * /api/duet 的 answer（版本 E）在 test/meet.test.js、test/meet-keys.test.js。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const lib = (f) => require(path.join(ROOT, 'lib', 'spirit', f));
const data = lib('data.json');
const duet = lib('duet.js');
const central = lib('central.js');
const { createMemoryStore } = lib('store.js');
const wordApi = require(path.join(ROOT, 'api', 'word.js'));

/* ---------- 材料 ---------- */

function split223(han) {
  const c = Array.from(han);
  return `${c.slice(0, 2).join('')}／${c.slice(2, 4).join('')}／${c.slice(4).join('')}`;
}
const L = (han, tailo) => ({ han, tailo, split: split223(han) });
// 照 checkSong 接受得了（四句同韻）
const MINE = {
  lines: [
    L('透早上山來挽茶', 'thàu tsá tsiūnn suann lâi bán tê'),
    L('雲霧圍山若白紗', 'hûn bū uî suann ná pe̍h se'),
    L('心肝想欲講一下', 'sim kuann siūnn beh kóng tsi̍t ē'),
    L('歌聲送到你的家', 'kua siann sàng kàu lí ê ke'),
  ],
  translation: '一早上山採茶；雲霧像白紗圍著山；心裡想說一說；把歌聲送到你家。',
};
const clone = (x) => JSON.parse(JSON.stringify(x));

async function withServer(routes, fn) {
  const server = http.createServer((req, res) => {
    const h = routes[new URL(req.url, 'http://localhost').pathname];
    if (!h) { res.writeHead(404); res.end(); return; }
    h(req, res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((r) => server.close(r));
  }
}
const post = (url, body, ip) => fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-forwarded-for': ip || '203.0.113.9' },
  body: JSON.stringify(body),
});

test('參考歌：挑同口吻的情歌', () => {
  const ref = duet.pickReference(data, '妹', 'seed');
  assert.ok(ref.tags.types.includes('愛情'));
  assert.equal(ref.tags.voice, '女聲');
  assert.equal(duet.pickReference(data, '哥', 'seed').tags.voice, '男聲');
});

test('/api/word 的 text：觀眾自己寫的字（1–2 個漢字）送進茶壺，台羅從讀音表查；不合格的字不用掉 offer', async () => {
  const store = createMemoryStore();
  const handler = wordApi.createHandler({ store, env: {} });
  await withServer({ '/api/word': handler }, async (base) => {
    const offerId = await central.saveOffer(store, [], Date.now());
    for (const [text, status] of [['ab', 422], ['等你等你', 422], ['死', 422], ['', 422]]) {
      const r = await post(base + '/api/word', { offerId, text });
      assert.equal(r.status, status, text);
      assert.ok((await r.json()).error);
    }
    const ok = await post(base + '/api/word', { offerId, text: '茶' });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.word.han, '茶');
    assert.equal(body.word.tailo, data.readings['茶'][0]);
    const again = await post(base + '/api/word', { offerId, text: '茶' });
    assert.equal(again.status, 410, '一份 offer 只能送一次');
  });
  assert.equal(central.leafProblem('等'), null);
  assert.equal(central.leafProblem('相思'), null);
  assert.equal(central.leafProblem('a'), 'not_han');
  assert.equal(central.leafTailo('茶山', data), `${data.readings['茶'][0]}-${data.readings['山'][0]}`);
});

test('茶葉：相容字、康熙部首、異體字、重複的粗話擋得住；目屎、能幹、樹幹照收；存的是 NFKC 後的字', () => {
  for (const w of ['殺', '殺', '\u{2F8F5}', '⼲', '⼲你', '⼫', '鷄掰', '幹幹', '幹啦', '屎屎', '幹', '殺']) {
    assert.notEqual(central.leafProblem(w), null, JSON.stringify(w));
  }
  for (const w of ['目屎', '能幹', '樹幹', '等', '數念', '茶園']) assert.equal(central.leafProblem(w), null, w);
  assert.equal(central.leafProblem('々'), 'not_han');
  assert.equal(central.leafProblem('〇'), 'not_han');
  assert.equal(central.leafText(' 茶 '), '茶');
  const { blockedTerm, blockedInProse } = lib('blocklist.js');
  assert.equal(blockedTerm('殺', {}), '殺', '投影端與詞庫再濾一次時也認得相容字');
  assert.equal(blockedInProse('想你想得要死', {}), null, '華語說法不誤擋');
  assert.equal(blockedInProse('你去死', {}), '去死');
  assert.equal(blockedInProse('殺死你這個婊子', {}), '殺');
});

test('一葩的檢查：白話翻譯有不雅詞 → blocked（送回修正）；沒有就不標', () => {
  const bad = clone(MINE);
  bad.translation = '我去死好了';
  const report = duet.checkStanza(bad, { data, env: {} });
  assert.ok(report.issues.some((i) => i.code === 'blocked'), JSON.stringify(report.issues));
  assert.equal(duet.checkStanza(clone(MINE), { data, env: {} }).issues.some((i) => i.code === 'blocked'), false);
});
