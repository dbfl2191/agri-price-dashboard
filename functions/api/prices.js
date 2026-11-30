// GET /api/prices?region=1101&start=2026-11-01&end=2026-11-30&se=01
// 로컬 서버(server.mjs)와 Cloudflare Pages Functions에서 API를 대신 호출합니다.
import { queryPrices } from '../../public/prices-core.js';

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  // 화면에서 입력한 키는 로컬 실행에서만 받습니다.
  const typedKey = isLocal ? request.headers.get('x-service-key') : null;
  const { status, body } = await queryPrices(url.searchParams, typedKey || env?.DATA_GO_KR_API_KEY);
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
