const $ = (id) => document.getElementById(id);
const ITEMS = [['211', '배추'], ['231', '무']];
const VARIETIES = {
  '01': { name: '봄', color: 'var(--s1)' },
  '02': { name: '여름(고랭지)', color: 'var(--s2)' },
  '03': { name: '가을', color: 'var(--s3)' },
  '06': { name: '겨울(월동)', color: 'var(--s4)' },
};
const MAX_GAP = 7; // 이 일수 이내의 빈 날짜(주말·휴일 등)는 선으로 잇습니다.
const PAGE = 100;
const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
// GitHub Pages에는 서버가 없어, 방문자의 키로 브라우저에서 API를 직접 호출합니다.
const isDirect = location.hostname.endsWith('.github.io');
const KEY_STORE = 'agri-price-service-key';

async function requestPrices(query, key, signal) {
  const params = new URLSearchParams(query);
  if (isDirect) {
    const { queryPrices } = await import('./prices-core.js');
    return queryPrices(params, key);
  }
  const response = await fetch(`/api/prices?${params}`, { headers: key ? { 'x-service-key': key } : {}, signal });
  return { status: response.status, body: await response.json().catch(() => null) };
}

// '이 탭에서만 기억'을 선택한 경우에만 탭 저장소에 보관합니다.
function rememberKey() {
  try {
    if ($('remember').checked) sessionStorage.setItem(KEY_STORE, $('key').value.trim());
    else sessionStorage.removeItem(KEY_STORE);
  } catch { /* 저장소를 쓸 수 없는 환경에서는 기억하지 않습니다. */ }
}

let rows = [];
let received = []; // API가 돌려준 원본 행 (결과 없음의 원인 안내용)
let loaded = null; // 마지막으로 조회에 성공한 조건
let visible = PAGE;
let controller = null;

// ---------- 도우미 ----------
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}
function svg(tag, attrs = {}, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  if (text !== undefined) node.textContent = text;
  return node;
}
const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const showDate = (ymd) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
const won = (value) => (value === null ? '—' : `${value.toLocaleString('ko-KR')}원`);

function toPrice(text) {
  const clean = String(text).replaceAll(',', '').trim();
  const value = Number(clean);
  return clean !== '' && Number.isFinite(value) ? value : null;
}

// ---------- 상태 표시 ----------
function showState(kind, title, detail, buttonText, onClick) {
  const box = $('state');
  box.hidden = false;
  box.className = `card state${kind === 'failed' ? ' failed' : ''}`;
  box.replaceChildren(el('strong', { textContent: title }), el('span', { className: 'muted', textContent: detail }));
  if (buttonText) box.append(el('br'), el('button', { type: 'button', textContent: buttonText, onclick: onClick }));
  $('results').hidden = true;
}

// ---------- 조회 ----------
function conditions() {
  return { region: $('region').value, start: $('start').value, end: $('end').value, se: $('se').value };
}

async function search() {
  const query = conditions();
  const problem = !query.start || !query.end ? '시작일과 종료일을 모두 선택하세요.'
    : query.start > query.end ? '시작일은 종료일보다 늦을 수 없습니다.' : '';
  $('formError').textContent = problem;
  if (problem) return;

  controller?.abort();
  controller = new AbortController();
  const current = controller;
  const labels = `${$('region').selectedOptions[0].text} · ${$('se').selectedOptions[0].text}`;
  loaded = null;
  $('context').textContent = '';
  $('submit').disabled = true;
  $('submit').textContent = '조회 중…';
  showState('loading', '가격 정보를 불러오는 중…', `${labels} · ${query.start} ~ ${query.end}`);

  try {
    const key = isLocal || isDirect ? $('key').value.trim() : '';
    // 헤더에는 영문·숫자·기호만 담을 수 있습니다.
    if (key && !/^[\x21-\x7e]+$/.test(key)) throw { code: 'KEY_FORMAT', message: '인증키에 공백이나 한글이 섞여 있습니다. 다시 복사해 주세요.' };
    const { status, body: data } = await requestPrices(query, key, current.signal);
    if (status !== 200 || !Array.isArray(data?.rows)) {
      throw { code: data?.code || `HTTP ${status}`, message: data?.message || '서버 응답을 읽지 못했습니다.' };
    }
    if (current !== controller) return;
    received = data.rows;
    rows = data.rows
      .map((r) => ({ ...r, exmn_ymd: r.exmn_ymd.replace(/\D/g, '') }))
      .filter((r) => /^\d{8}$/.test(r.exmn_ymd) && ITEMS.some(([code]) => code === r.item_cd))
      .map((r) => ({ ...r, price: toPrice(r.exmn_dd_avg_prc), unitLabel: `${r.unit_sz}${r.unit}` || '단위 미표기' }));
    loaded = { ...query, labels };
    fillUnits();
    visible = PAGE;
    render();
  } catch (error) {
    if (current !== controller) return;
    // 키가 없거나 거부되면 직접 입력할 수 있게 입력칸을 다시 보여줍니다.
    if (isLocal && (error.code === 'NO_KEY' || error.code === 'HTTP 401')) $('keyBox').hidden = false;
    const message = error.code ? error.message
      : isDirect ? '조회 기능을 불러오지 못했습니다. 새로고침해 주세요.' : '로컬 서버에 연결하지 못했습니다. 서버가 실행 중인지 확인해 주세요.';
    showState('failed', '데이터를 불러오지 못했습니다', `${message} (오류 코드: ${error.code || 'NETWORK'})`, '다시 시도', search);
  } finally {
    if (current === controller) {
      $('submit').disabled = false;
      $('submit').textContent = '조회';
    }
  }
}

const matchesItem = (code) => $('item').value === 'all' || $('item').value === code;

// 선택한 품목에 있는 단위만 보여주고, 없어진 선택은 '전체'로 되돌립니다.
function fillUnits() {
  const previous = $('unit').value;
  const units = [...new Set(rows.filter((r) => matchesItem(r.item_cd)).map((r) => r.unitLabel))]
    .sort((a, b) => a.localeCompare(b, 'ko'));
  $('unit').replaceChildren(new Option('전체', 'all'), ...units.map((u) => new Option(u, u)));
  $('unit').value = units.includes(previous) ? previous : 'all';
}

// ---------- 화면 그리기 ----------
// API가 0건을 준 것인지, 받은 데이터가 화면 조건에서 빠진 것인지 구분해 알려줍니다.
function emptyReason() {
  if (!received.length) return 'API가 이 지역·기간·가격 구분의 데이터를 0건 돌려줬습니다. 지역이나 가격 구분을 바꿔 보세요.';
  const codes = (field) => [...new Set(received.map((r) => r[field] || '없음'))].sort().join(', ');
  return `API에서 ${received.length}건을 받았지만 선택 조건에 맞는 행이 없습니다. `
    + `(받은 품목코드: ${codes('item_cd')} / 품종코드: ${codes('vrty_cd')} / 등급코드: ${codes('grd_cd')})`;
}

function render() {
  if (!loaded) return;
  const variety = $('variety').value;
  const unit = $('unit').value;
  const grade = $('grade').value;
  const list = rows.filter((r) => r.grd_cd === grade && VARIETIES[r.vrty_cd] && matchesItem(r.item_cd)
    && (variety === 'all' || r.vrty_cd === variety) && (unit === 'all' || r.unitLabel === unit));

  $('context').textContent = `${loaded.labels} · ${$('grade').selectedOptions[0].text} · ${loaded.start} ~ ${loaded.end}`;
  if (!list.length) {
    showState('empty', '조건에 맞는 데이터가 없습니다', emptyReason(), '조건 초기화', () => {
      $('item').value = 'all';
      $('variety').value = 'all';
      fillUnits();
      $('unit').value = 'all';
      $('grade').value = '04';
      if (rows.some((r) => r.grd_cd === '04')) render();
    });
    return;
  }
  $('state').hidden = true;
  $('results').hidden = false;

  renderCards(list);
  renderCharts(list);
  renderTable(list);
}

function renderCards(list) {
  $('cards').replaceChildren(...ITEMS.filter(([code]) => matchesItem(code)).map(([code, name]) => {
    const mine = list.filter((r) => r.item_cd === code);
    const priced = mine.filter((r) => r.price !== null);
    const latest = priced.reduce((max, r) => (r.exmn_ymd > max ? r.exmn_ymd : max), '');
    const card = el('article', { className: 'card' },
      el('h2', { textContent: name }),
      el('div', { className: 'muted', textContent: `최신 조사일 ${latest ? showDate(latest) : '—'}` }));
    if (!priced.length) card.append(el('p', { textContent: '선택 조건의 데이터 없음' }));

    // 품종·단위별로 각각의 최신 가격을 보여줍니다. (합산·평균하지 않음)
    const groups = new Map();
    for (const r of priced) {
      const id = `${r.vrty_cd}|${r.unitLabel}`;
      const found = groups.get(id);
      if (!found || r.exmn_ymd > found.exmn_ymd) groups.set(id, r);
    }
    for (const [, r] of [...groups].sort(([a], [b]) => a.localeCompare(b, 'ko'))) {
      const label = VARIETIES[r.vrty_cd].name + (r.exmn_ymd === latest ? '' : ` (${showDate(r.exmn_ymd)})`);
      card.append(el('div', { className: 'price' },
        el('span', { className: 'muted', textContent: label }),
        el('span', {}, el('b', { textContent: won(r.price) }), el('span', { className: 'muted', textContent: ` / ${r.unitLabel}` }))));
    }
    return card;
  }));
}

// 첫 조사일부터 마지막 조사일까지의 모든 날짜
function daysBetween(first, last) {
  const days = [];
  const time = (ymd) => Date.parse(`${showDate(ymd)}T00:00:00Z`);
  for (let t = time(first); t <= time(last); t += 86400000) {
    days.push(new Date(t).toISOString().slice(0, 10).replaceAll('-', ''));
  }
  return days;
}

// 계절(품종)마다 카드를 나누고, 각 차트는 그 계절의 데이터가 있는 기간만 보여줍니다.
function renderCharts(list) {
  const cards = [];
  let duplicated = 0;
  const seasons = Object.keys(VARIETIES).sort().filter((s) => $('variety').value === 'all' || $('variety').value === s);
  for (const season of seasons) {
    const { name: seasonName, color } = VARIETIES[season];
    const mark = el('span', { className: 'dot' });
    mark.style.background = color;
    const card = el('article', { className: 'card' }, el('h2', {}, mark, seasonName));
    for (const [code, name] of ITEMS) {
      const mine = list.filter((r) => r.vrty_cd === season && r.item_cd === code && r.price !== null);
      // 단위가 다르면 차트를 분리합니다.
      for (const unit of [...new Set(mine.map((r) => r.unitLabel))].sort((a, b) => a.localeCompare(b, 'ko'))) {
        const points = new Map();
        for (const r of mine.filter((x) => x.unitLabel === unit)) {
          if (!points.has(r.exmn_ymd)) points.set(r.exmn_ymd, r.price);
          else if (points.get(r.exmn_ymd) !== r.price) duplicated += 1;
        }
        const dates = [...points.keys()].sort();
        card.append(chart(name, unit, daysBetween(dates[0], dates.at(-1)), [[season, points]]));
      }
    }
    if (card.children.length === 1) card.append(el('p', { className: 'muted', textContent: '조회 기간에 데이터가 없습니다.' }));
    cards.push(card);
  }
  $('charts').replaceChildren(...cards);
  $('notice').textContent = duplicated
    ? `같은 날짜·품종·단위에 가격이 다른 행이 ${duplicated}건 있습니다. 차트에는 첫 값만 표시하며 표에서 모두 확인할 수 있습니다.` : '';
}

function chart(name, unit, days, series) {
  // 화면 너비에 맞춰 그려야 글자가 작아지지 않습니다.
  const W = Math.max(280, $('results').clientWidth - 34);
  const H = 220, L = 52, R = 12, T = 10, B = 26;
  const values = series.flatMap(([, points]) => [...points.values()]);
  let low = Math.min(...values);
  let high = Math.max(...values);
  const margin = (high - low) * 0.1 || Math.abs(high) * 0.1 || 1;
  low = Math.max(0, low - margin);
  high += margin;
  const x = (i) => (days.length === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (days.length - 1));
  const y = (v) => T + ((high - v) / (high - low)) * (H - T - B);

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${name} ${unit} 일별 평균가격 추이. 값은 아래 표에서 확인할 수 있습니다.` });
  for (let i = 0; i <= 4; i += 1) {
    const value = low + ((high - low) * i) / 4;
    root.append(svg('line', { class: 'gridline', x1: L, x2: W - R, y1: y(value), y2: y(value) }),
      svg('text', { x: L - 8, y: y(value) + 4, 'text-anchor': 'end' }, Math.round(value).toLocaleString('ko-KR')));
  }
  const ticks = Math.min(W < 500 ? 4 : 7, days.length);
  for (let i = 0; i < ticks; i += 1) {
    const index = ticks === 1 ? 0 : Math.round((i * (days.length - 1)) / (ticks - 1));
    const anchor = ticks > 1 && i === ticks - 1 ? 'end' : 'middle';
    root.append(svg('text', { x: x(index), y: H - 6, 'text-anchor': anchor }, // 해가 바뀌는 기간은 연-월로 표시합니다.
      days[0].slice(0, 4) === days.at(-1).slice(0, 4)
        ? `${days[index].slice(4, 6)}-${days[index].slice(6)}`
        : `${days[index].slice(2, 4)}.${days[index].slice(4, 6)}.${days[index].slice(6)}`));
  }
  for (const [code, points] of series) {
    const v = VARIETIES[code];
    const found = days.map((day, i) => (points.has(day) ? i : -1)).filter((i) => i >= 0);
    let path = '';
    found.forEach((i, n) => {
      const joined = n > 0 && i - found[n - 1] <= MAX_GAP;
      const continues = n < found.length - 1 && found[n + 1] - i <= MAX_GAP;
      path += `${joined ? 'L' : 'M'}${x(i)},${y(points.get(days[i]))}`;
      // 이어지는 값이 없는 날만 점으로 표시합니다.
      if (!joined && !continues) root.append(svg('circle', { cx: x(i), cy: y(points.get(days[i])), r: 3, style: `fill:${v.color}` }));
    });
    root.append(svg('path', { d: path, style: `stroke:${v.color};fill:none`, 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  }

  const cross = svg('line', { class: 'cross', y1: T, y2: H - B, visibility: 'hidden' });
  root.append(cross);
  const tip = el('div', { className: 'tip', hidden: true });
  root.addEventListener('pointermove', (event) => {
    const box = root.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * W;
    const ratio = days.length === 1 ? 0 : (px - L) / (W - L - R);
    const i = Math.max(0, Math.min(days.length - 1, Math.round(ratio * (days.length - 1))));
    cross.setAttribute('x1', x(i));
    cross.setAttribute('x2', x(i));
    cross.setAttribute('visibility', 'visible');
    tip.replaceChildren(el('div', { textContent: showDate(days[i]) }),
      ...series.map(([code, points]) => el('div', { textContent: `${VARIETIES[code].name}: ${won(points.get(days[i]) ?? null)}` })));
    tip.hidden = false;
    const right = x(i) > W / 2;
    tip.style.left = right ? '' : `${(x(i) / W) * 100 + 2}%`;
    tip.style.right = right ? `${100 - (x(i) / W) * 100 + 2}%` : '';
  });
  root.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });

  return el('div', { className: 'block' },
    el('h3', {}, `${name} `, el('span', { className: 'muted', textContent: `원 / ${unit} · ${showDate(days[0])} ~ ${showDate(days.at(-1))}` })),
    el('div', { className: 'chart' }, root, tip));
}

function renderTable(list) {
  const sorted = [...list].sort((a, b) => b.exmn_ymd.localeCompare(a.exmn_ymd)
    || a.item_cd.localeCompare(b.item_cd) || a.vrty_cd.localeCompare(b.vrty_cd));
  $('rows').replaceChildren(...sorted.slice(0, visible).map((r) => el('tr', {},
    el('td', { textContent: showDate(r.exmn_ymd) }),
    el('td', { textContent: ITEMS.find(([code]) => code === r.item_cd)[1] }),
    el('td', { textContent: VARIETIES[r.vrty_cd].name }),
    el('td', { className: 'num', textContent: won(r.price) }),
    el('td', { textContent: r.unitLabel }))));
  $('more').hidden = sorted.length <= visible;
  $('more').textContent = `더 보기 (${Math.min(visible, sorted.length)} / ${sorted.length})`;
}

// ---------- 시작 ----------
const today = new Date();
$('end').value = localDate(today);
$('start').value = localDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29));
// .env에 키가 있으면 입력칸을 숨기고, 없으면 보여줍니다.
async function checkKey() {
  if (!isLocal) return;
  const status = await fetch('/api/status').then((r) => r.json()).catch(() => null);
  const hasKey = Boolean(status?.hasKey);
  $('keyBox').hidden = hasKey;
  $('keyStatus').hidden = !hasKey;
  $('keyStatus').textContent = hasKey ? '.env 파일의 인증키를 사용합니다.' : '';
  if (hasKey && !loaded && !controller) showState('idle', '조회 조건을 선택해 주세요', '‘조회’를 누르세요.');
}
$('keyToggle').onclick = () => {
  const hidden = $('key').type === 'password';
  $('key').type = hidden ? 'text' : 'password';
  $('keyToggle').textContent = hidden ? '숨기기' : '보기';
};
$('key').addEventListener('keydown', (event) => { if (event.key === 'Enter') search(); });
$('key').addEventListener('input', rememberKey);
$('remember').addEventListener('change', rememberKey);
try {
  const saved = sessionStorage.getItem(KEY_STORE);
  if (saved) {
    $('key').value = saved;
    $('remember').checked = true;
  }
} catch { /* 저장소를 쓸 수 없는 환경 */ }
if (isDirect) {
  $('keyBox').hidden = false;
  $('keyNote').textContent = '인증키는 이 브라우저에서 공공데이터포털(apis.data.go.kr)로 직접 전송되며 이 사이트에는 저장되지 않습니다. ‘이 탭에서만 기억’을 끄면 새로고침할 때 지워집니다.';
}
$('form').addEventListener('submit', (event) => { event.preventDefault(); search(); });
$('more').onclick = () => { visible += PAGE; render(); };
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (!$('results').hidden) render(); }, 200);
});
for (const id of ['variety', 'grade', 'unit']) $(id).addEventListener('change', () => { visible = PAGE; render(); });
$('item').addEventListener('change', () => { visible = PAGE; fillUnits(); render(); });
// 지역·기간·가격 구분은 다시 조회해야 반영됩니다.
for (const id of ['region', 'start', 'end', 'se']) {
  $(id).addEventListener('change', () => {
    $('formError').textContent = '';
    if (loaded) $('formError').textContent = '조건이 바뀌었습니다. ‘조회’를 눌러 반영하세요.';
  });
}
showState('idle', '조회 조건을 선택해 주세요', isLocal || isDirect ? '인증키를 입력하고 ‘조회’를 누르세요.' : '‘조회’를 누르세요.');
checkKey();

// 2025-11-01~2026-11-30 실제 조회(배추·무) 결과를 바탕으로 고를 수 없는 지역을 막습니다.
const NO_DATA = ['3113', '3312', '3512', '3611', '3811', '3100', '3201', '3300', '3400', '3500', '3600', '3700', '3800'];
const WHOLESALE = ['1101', '2100', '2200', '2401', '2501']; // 중도매 데이터가 있는 지역

function updateRegions() {
  const wholesale = $('se').value === '02';
  for (const option of $('region').options) {
    option.dataset.name ??= option.text;
    const reason = NO_DATA.includes(option.value) ? '데이터 없음'
      : wholesale && !WHOLESALE.includes(option.value) ? '중도매 없음' : '';
    option.disabled = Boolean(reason);
    option.text = reason ? `${option.dataset.name} (${reason})` : option.dataset.name;
  }
  if ($('region').selectedOptions[0]?.disabled !== false) {
    $('region').value = '1101';
    $('formError').textContent = '선택한 지역에는 이 가격 구분의 데이터가 없어 서울로 바꿨습니다. ‘조회’를 눌러 주세요.';
  }
}
$('se').addEventListener('change', updateRegions);
updateRegions();
