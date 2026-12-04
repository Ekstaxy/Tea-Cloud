/*
 * API 共用的請求／回應小工具（api/duet.js、api/word.js、api/central.js、api/admin.js）。
 */
'use strict';

const JSON_TYPE = 'application/json; charset=utf-8';

function readStream(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > limit) { done = true; resolve(null); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
  });
}

/**
 * 只收 Content-Type: application/json。text/plain 或沒有 Content-Type 的 POST 是「簡單請求」，
 * 別的網站可以不經 CORS 預檢就從訪客的瀏覽器送過來；application/json 一定要預檢，而 OPTIONS 不給 CORS 標頭，跨站就送不出來。
 */
function isJson(req) {
  return String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() === 'application/json';
}

/** → { value } | { tooLarge: true } | { invalid: true } */
async function readJson(req, maxBytes) {
  const max = maxBytes || 4096;
  if (Number(req.headers['content-length'] || 0) > max) return { tooLarge: true };
  let body;
  try {
    body = req.body; // Vercel 的 helper 會先把 body 讀完並在這裡解析；JSON 壞掉時這個 getter 會丟錯
  } catch (e) {
    return { invalid: true };
  }
  let raw;
  // 不認得的 Content-Type，helper 已經讀完 body 卻不給值；這時再等 'end' 會永遠等不到
  if (body === undefined || body === null) raw = req.readableEnded ? '' : await readStream(req, max);
  else if (typeof body === 'string' || Buffer.isBuffer(body)) raw = String(body);
  else raw = JSON.stringify(body);
  if (raw === null || Buffer.byteLength(raw) > max) return { tooLarge: true };
  try {
    return { value: JSON.parse(raw) };
  } catch (e) {
    return { invalid: true };
  }
}

function sendJson(res, status, body, headers) {
  res.writeHead(status, Object.assign({ 'Content-Type': JSON_TYPE, 'Cache-Control': 'no-store' }, headers || {}));
  res.end(JSON.stringify(body));
}

module.exports = { JSON_TYPE, readStream, isJson, readJson, sendJson };
