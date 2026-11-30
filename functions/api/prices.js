// GET /api/prices?region=3600&start=2026-11-01&end=2026-11-30&se=01
// 공공데이터포털 API를 서버에서 대신 호출합니다. (Cloudflare Pages Functions 형식)

const UPSTREAM = 'https://apis.data.go.kr/B552845/perRegion/price';
// 코드 파일의 시군구코드 (온라인 9998, 축산 전용 전국 1000 제외)
const REGIONS = [
  '1101', '2100', '2200', '2300', '2401', '2501', '2601', '2701',
  '3111', '3112', '3113', '3138', '3145', '3211', '3214', '3311', '3312', '3411',
  '3511', '3512', '3611', '3613', '3711', '3714', '3811', '3814', '3818', '3911',
  '3100', '3201', '3300', '3400', '3500', '3600', '3700', '3800',
];
const SE_CODES = ['01', '02']; // 소매, 중도매
const ITEMS = ['211', '231']; // 배추, 무
const PAGE_SIZE = 1000;
const MAX_PAGES = 30;
const MAX_DAYS = 1096; // 3년 // 트래픽 보호를 위한 이 앱의 제한 (API 제한은 미확인)
const FIELDS = [
  'exmn_ymd', 'se_cd', 'item_cd', 'item_nm', 'vrty_cd', 'vrty_nm',
  'grd_cd', 'grd_nm', 'sgg_cd', 'unit', 'unit_sz', 'exmn_dd_avg_prc',
];
const ERROR_TEXT = {
  '-1': '시스템 내부 오류가 발생했습니다.',
  '-3': '등록되지 않은 서비스입니다. 활용신청 승인 상태를 확인해 주세요.',
  '-5': 'API 서버 오류가 발생했습니다.',
  '-10': '트래픽 허용 횟수를 초과했습니다.',
};

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function parseDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text || '')) return null;
  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) return null;
  return date;
}

// 포털의 Encoding 키(%2B 등 포함)와 Decoding 키를 모두 받습니다.
function normalizeKey(raw) {
  const key = (raw || '').trim();
  if (!/%[0-9A-Fa-f]{2}/.test(key)) return key;
  try {
    return decodeURIComponent(key);
  } catch {
    return key;
  }
}

// JSON이 아닌 응답(XML·텍스트 오류)에서 원인을 추립니다. 인증키는 포함하지 않습니다.
function describeNonJson(status, text) {
  const pick = (tag) => text.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1];
  const code = pick('returnReasonCode') || pick('resultCode') || `HTTP ${status}`;
  const message = pick('returnAuthMsg') || pick('resultMsg') || pick('errMsg');
  if (status === 401 || status === 403 || /SERVICE.?KEY|Unauthorized/i.test(text)) {
    return new ApiError(401, message || code, '인증키가 거부되었습니다. 키와 활용신청 승인 상태를 확인해 주세요.');
  }
  return new ApiError(502, code, message ? `API 오류: ${message.slice(0, 100)}` : 'API가 예상하지 못한 형식으로 응답했습니다.');
}

async function fetchPage(params) {
  let response;
  let text;
  try {
    response = await fetch(`${UPSTREAM}?${params}`, { signal: AbortSignal.timeout(20000) });
    text = await response.text();
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError';
    throw new ApiError(502, timedOut ? 'TIMEOUT' : 'NETWORK', timedOut ? 'API 응답 시간이 초과되었습니다.' : 'API 서버에 연결하지 못했습니다.');
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw describeNonJson(response.status, text);
  }

  const root = data?.response ?? data;
  const code = String(root?.header?.resultCode ?? '');
  const body = root?.body;
  if (!response.ok || ERROR_TEXT[code] || !body || (body.items === undefined && body.totalCount === undefined)) {
    const message = ERROR_TEXT[code] || String(root?.header?.resultMsg || 'API가 오류를 반환했습니다.').slice(0, 100);
    throw new ApiError(502, code || `HTTP ${response.status}`, message);
  }

  const raw = (Array.isArray(body.items) ? body.items : body.items?.item) ?? [];
  const items = Array.isArray(raw) ? raw : [raw];
  const total = Number(body.totalCount) || 0;
  // 진단용 기록: 인증키와 요청 주소는 남기지 않습니다.
  console.log(`[API] ${['sgg_cd', 'se_cd', 'item_cd'].map((n) => `${n}=${params.get(`cond[${n}::EQ]`)}`).join(' ')} page=${params.get('pageNo')} resultCode=${code} totalCount=${body.totalCount} items=${items.length}`);
  // 데이터가 있다고 하는데 첫 페이지에서 읽지 못하면 '결과 없음'으로 감추지 않습니다.
  if (items.length === 0 && total > 0 && params.get('pageNo') === '1') {
    throw new ApiError(502, 'UNKNOWN_SHAPE', 'API 응답에서 데이터 목록을 읽지 못했습니다.');
  }
  return { items, total };
}

async function fetchItem(base, itemCode) {
  const rows = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const params = new URLSearchParams({ ...base, 'cond[item_cd::EQ]': itemCode, pageNo: String(page) });
    const { items, total } = await fetchPage(params);
    rows.push(...items);
    if (items.length === 0 || (items.length < PAGE_SIZE && rows.length >= total)) return rows;
  }
  throw new ApiError(502, 'TOO_MANY_ROWS', '결과가 너무 많습니다. 조회 기간을 줄여 주세요.');
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  // 화면에서 입력한 키는 로컬 실행에서만 받습니다.
  const typedKey = isLocal ? request.headers.get('x-service-key') : null;
  const serviceKey = normalizeKey(typedKey || env?.DATA_GO_KR_API_KEY);

  const region = url.searchParams.get('region');
  const se = url.searchParams.get('se');
  const start = parseDate(url.searchParams.get('start'));
  const end = parseDate(url.searchParams.get('end'));

  if (!REGIONS.includes(region)) return json(400, { code: 'REGION', message: '지원하지 않는 지역입니다.' });
  if (!SE_CODES.includes(se)) return json(400, { code: 'SE', message: '지원하지 않는 가격 구분입니다.' });
  if (!start || !end) return json(400, { code: 'DATE', message: '날짜 형식이 올바르지 않습니다.' });
  if (start > end) return json(400, { code: 'DATE', message: '시작일은 종료일보다 늦을 수 없습니다.' });
  if ((end - start) / 86400000 + 1 > MAX_DAYS) return json(400, { code: 'DATE', message: `조회 기간은 ${MAX_DAYS}일 이내로 선택해 주세요.` });
  if (!serviceKey) return json(401, { code: 'NO_KEY', message: '인증키가 없습니다. .env 파일에 키를 넣거나 화면에 입력해 주세요.' });

  const base = {
    serviceKey,
    returnType: 'JSON',
    numOfRows: String(PAGE_SIZE),
    'cond[exmn_ymd::GTE]': url.searchParams.get('start').replaceAll('-', ''),
    'cond[exmn_ymd::LTE]': url.searchParams.get('end').replaceAll('-', ''),
    'cond[sgg_cd::EQ]': region,
    'cond[se_cd::EQ]': se,
  };

  try {
    const results = await Promise.all(ITEMS.map((item) => fetchItem(base, item)));
    const rows = results.flat().map((row) => Object.fromEntries(FIELDS.map((f) => [f, String(row[f] ?? '').trim()])));
    return json(200, { rows });
  } catch (error) {
    if (error instanceof ApiError) return json(error.status, { code: error.code, message: error.message });
    return json(500, { code: 'INTERNAL', message: '서버에서 처리하지 못했습니다.' });
  }
}
