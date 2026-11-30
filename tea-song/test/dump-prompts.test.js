/*
 * tools/dump-prompts.js（docs/prompts/1–7 號檔）的測試：產生的說明要跟著程式的數字走（候選歌幾首、中央一定要用的詞），
 * 不寫死舊的數字。寫到暫存資料夾，不動 docs/prompts。
 * 執行：node --test test/dump-prompts.test.js
 *
 * 模型一律用假的，不連網。
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { main } = require(path.join(ROOT, 'tools', 'dump-prompts.js'));
const { CANDIDATES } = require(path.join(ROOT, 'lib', 'spirit', 'compose.js'));
const central = require(path.join(ROOT, 'lib', 'spirit', 'central.js'));

test('dump-prompts：候選歌數照 compose；中央例子帶一定要用的詞；修正訊息說明為什麼接受不了；指示不放資料庫的統計', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dump-prompts-'));
  try {
    await main({ dir, quiet: true });
    const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
    assert.deepEqual(fs.readdirSync(dir).sort(), [
      '1-個人-系統指示.md', '2-個人-第一則訊息.md', '3-個人-修正訊息.md', '4-中央-系統指示.md',
      '5-中央-第一則訊息.md', '6-實驗室-自由實驗訊息.md', '7-回答格式.md',
    ]);

    const first = read('2-個人-第一則訊息.md');
    assert.ok(first.includes(`挑出 ${CANDIDATES} 首候選傳統歌`));
    assert.ok(first.includes(`# 候選傳統歌（${CANDIDATES} 首`), '說明和送出去的訊息是同一個數');

    const repair = read('3-個人-修正訊息.md');
    assert.match(repair, /預估最多 2 分（一個華語詞：最多 3 分；只押三句：最多 3 分；同一葩有兩項問題：再降一級），押韻不完整（只押三句）/);
    assert.ok(repair.includes('用了華語詞「我們」') && repair.includes('第 4 句韻腳是 inn'));

    const cen = read('5-中央-第一則訊息.md');
    assert.ok(cen.includes(`最舊的 ${central.REQUIRED_PER_SONG} 個`));
    assert.equal((cen.match(/【一定要用】/g) || []).length >= central.REQUIRED_PER_SONG, true);
    assert.ok(cen.includes('這次一定要用觀眾剛送來的「心肝」'), '壞例子少了一定要用的詞，修正訊息要點名');
    assert.ok(cen.includes('用了 月娘、雲霧、茶芳、心肝、數念、歌聲'), '素材不到 10 個詞：全部用上');

    for (const f of ['1-個人-系統指示.md', '4-中央-系統指示.md']) {
      const s = read(f);
      assert.ok(!/140 段|9 成以上|資料庫驗證/.test(s), f);
      assert.ok(s.includes('速度：一般速度'), f);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 2026-11-15 的決定：從資料庫推出來的結論、統計一律不放（只留評分標準和講義的建議）
const DATABASE_CLAIMS = /140 段|9 成以上|九成|資料庫驗證|幾乎都分開|少見的變化|傳統上多/;

test('dump-prompts：個人、中央、實驗室自由實驗的指示都不放資料庫推出來的結論', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dump-prompts-'));
  try {
    await main({ dir, quiet: true });
    for (const f of ['1-個人-系統指示.md', '4-中央-系統指示.md', '6-實驗室-自由實驗訊息.md']) {
      const s = fs.readFileSync(path.join(dir, f), 'utf8');
      const hit = s.match(DATABASE_CLAIMS);
      assert.equal(hit, null, `${f} 還有「${hit && hit[0]}」`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
