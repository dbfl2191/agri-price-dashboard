// 로컬 실행용 서버 (추가 설치 불필요): npm run dev
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onRequestGet } from './functions/api/prices.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT) || 8788;
// public 폴더 중 아래 파일만 제공합니다.
const FILES = { '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js', '/prices-core.js': 'prices-core.js','/styles.css': 'styles.css' };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

// .env 파일에서 설정을 읽습니다. 요청마다 읽으므로 수정 후 재시작이 필요 없습니다.
async function loadEnv() {
  try {
    const text = await readFile(join(ROOT, '.env'), 'utf8');
    const entries = text.replace(/^﻿/, '').split(/\r?\n/)
      .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/))
      .filter(Boolean)
      .map(([, name, value]) => [name, value.replace(/^(["'])(.*)\1$/, '$2')]);
    return Object.fromEntries(entries);
  } catch {
    return {};
  }
}

createServer(async (req, res) => {
  const send = (status, type, body) => {
    res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
    res.end(body);
  };
  try {
    const host = req.headers.host || '';
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return send(403, 'text/plain', 'Forbidden');
    if (req.method !== 'GET') return send(405, 'text/plain', 'Method Not Allowed');

    const url = new URL(req.url, `http://${host}`);
    // 키 값은 보내지 않고, 설정 여부만 알려줍니다.
    if (url.pathname === '/api/status') {
      const env = await loadEnv();
      return send(200, 'application/json', JSON.stringify({ hasKey: Boolean(env.DATA_GO_KR_API_KEY?.trim()) }));
    }
    if (url.pathname === '/api/prices') {
      const request = new Request(url, { headers: { 'x-service-key': req.headers['x-service-key'] || '' } });
      const response = await onRequestGet({ request, env: await loadEnv() });
      return send(response.status, 'application/json', await response.text());
    }

    const file = Object.hasOwn(FILES, url.pathname) ? FILES[url.pathname] : null;
    if (!file) return send(404, 'text/plain', 'Not Found');
    return send(200, TYPES[extname(file)], await readFile(join(ROOT, 'public', file)));
  } catch {
    return send(500, 'text/plain', 'Server Error');
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`대시보드: http://localhost:${PORT}`);
});
