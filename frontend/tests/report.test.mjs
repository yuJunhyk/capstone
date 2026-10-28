import test from 'node:test';
import assert from 'node:assert/strict';
import { ReportRenderer, lineSegments } from '../js/report/ReportRenderer.js';
import { nearestIndex, detailValue, seriesDetail } from '../js/report/ReportCharts.js';
import { validLocation, geometryBounds } from '../js/report/ReportMap.js';
import { reportIcon } from '../js/report/ReportIcons.js';

const decode = text => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const payloads = (html, key) => [...html.matchAll(new RegExp(key + '="([^"]+)"', 'g'))].map(m => JSON.parse(decode(m[1])));
const keys = ['visit', 'shops', 'access', 'residents', 'households', 'station', 'sales', 'floating'];
const record = (id, name) => ({ id, name, address: '시험 주소', representative_location: [129.05, 35.15], indicators: keys.map((key, i) => ({ key, label: key, value: i * 10, unit: key === 'access' ? '점' : '명', rank: 1, sample_count: 2, sample_max: 100, sample_median: 20 })) });
const area = id => ({ id, name: id, living: { visit: [0, null, 20, 20, ...Array(20).fill(5)], visit_avg: 8, peak: 3, share: { visit: 0, work: 40, res: 60 } }, trend: { pop: [100, null, 102] }, population: { values: { all: { total: 100, age_bands: {} }, male: { total: 40 }, female: { total: 60 } } } });
const report = { unit: 'dong', records: [record('a', '<가&동>')], adminAreas: [area('a')], adminTrend: { pop_periods: ['2026-01', '2026-02', '2026-03'] }, composition: [{ name: '<가&동>', allTotal: 8, rows: [{ name: '음식', value: 8 }] }] };

test('시점 선택: 양 끝 경계·중간·한 점', () => {
  assert.equal(nearestIndex(-10, 10, 240, 24), 0);
  assert.equal(nearestIndex(500, 10, 240, 24), 23);
  assert.equal(nearestIndex(130, 10, 240, 24), 12);
  assert.equal(nearestIndex(130, 10, 240, 1), 0);
});
test('0·결측·소수와 같은 시각의 모든 비교 지역을 유지', () => {
  const data = { labels: ['0시'], metric: '방문', series: [{ name: '가', values: [0], unit: '명' }, { name: '나', values: [null], unit: '명' }] };
  const detail = seriesDetail(data, 0);
  assert.deepEqual(detail.rows.map(r => detailValue(r.value, r.unit)), ['0명', '미제공']);
  assert.equal(detailValue(1234.567, '점'), '1,234.567점');
});
test('결측 사이의 선과 면을 이어 그리지 않는다', () => {
  assert.deepEqual(lineSegments([0, null, 2, 2, NaN, 4], i => i, v => v), [[[0, 0]], [[2, 2], [3, 2]], [[5, 4]]]);
});
test('대표 좌표 및 폴리곤·멀티폴리곤 범위', () => {
  assert.equal(validLocation([129, 35]), true);
  for (const p of [null, [NaN, 35], ['129', 35], [181, 35], [129, 90]]) assert.equal(validLocation(p), false);
  const ring = [[129, 35], [130, 36], [129, 35]];
  assert.deepEqual(geometryBounds({ type: 'Polygon', coordinates: [ring] }), [[129, 35], [130, 36]]);
  assert.deepEqual(geometryBounds({ type: 'MultiPolygon', coordinates: [[ring], [[[128, 34], [129, 35], [128, 34]]]] }), [[128, 34], [130, 36]]);
  assert.equal(geometryBounds(null), null);
});
test('단일 리포트: 전체 월·시간, 원값과 이스케이프된 지도/항목', () => {
  const html = new ReportRenderer().render(report);
  const charts = payloads(html, 'data-report-series');
  assert.equal(charts.length, 2);
  assert.equal(charts[0].labels[1], '1시');
  assert.deepEqual(charts[0].series[0].values.slice(0, 4), [0, null, 20, 20]);
  assert.deepEqual(charts[1].labels, ['2026-01', '2026-02', '2026-03']);
  assert.ok(html.includes('data-report-map="a"'));
  assert.ok(!html.includes('mr-road'));
  assert.ok(!html.includes('<가&동>'));
  assert.ok(payloads(html, 'data-report-tip').some(d => d.rows.some(r => r.value === 0)));
});
test('비교 리포트: 전부 결측인 지역도 같은 시각 상세에 남긴다', () => {
  const comparison = structuredClone(report);
  comparison.records.push(record('b', '나동'));
  comparison.adminAreas.push({ ...area('b'), living: { visit: [] } });
  const html = new ReportRenderer().render(comparison);
  const charts = payloads(html, 'data-report-series');
  assert.equal(charts.length, 1);
  assert.equal(charts[0].series.length, 2);
  assert.equal(charts[0].labels.at(-1), '23시');
  assert.equal(detailValue(seriesDetail(charts[0], 0).rows[1].value), '미제공');
  assert.ok(payloads(html, 'data-report-tip').some(d => d.rows.length === 2));
});
test('의미 아이콘은 동일 좌표계 SVG이며 외부 의존이 없다', () => {
  for (const label of ['매출', '점포', '인구', '시간', '거리', '경사', '세대', '정류장']) {
    const svg = reportIcon(label);
    assert.ok(svg.includes('viewBox="0 0 24 24"'));
    assert.ok(!svg.includes('http'));
  }
  assert.notEqual(reportIcon('매출'), reportIcon('인구'));
});

test('연령대 원자료 누락은 0명이 아니라 미제공', () => {
  const html = new ReportRenderer().render(report);
  const details = payloads(html, 'data-report-tip');
  const age = details.find(d => d.title === '20대');
  assert.equal(age.rows[0].value, null);
  const zero = structuredClone(report);
  zero.adminAreas[0].population.values.all.age_bands['20~29세'] = 0;
  const zeroAge = payloads(new ReportRenderer().render(zero), 'data-report-tip').find(d => d.title === '20대');
  assert.equal(zeroAge.rows[0].value, 0);
});

test('지도 수명: 해당 경계·좌표, 인쇄 사본, 종료 정리', async () => {
  const { ReportMap } = await import('../js/report/ReportMap.js');
  const previous = { window: globalThis.window, ResizeObserver: globalThis.ResizeObserver, maplibregl: globalThis.maplibregl };
  const maps = [], observers = [];
  class MapMock extends EventTarget {
    constructor(options) { super(); this.options = options; this.sources = {}; maps.push(this); }
    on(type, callback) { this.addEventListener(type, callback); }
    off(type, callback) { this.removeEventListener(type, callback); }
    once(type, callback) { this.addEventListener(type, callback, { once: true }); }
    addSource(id, source) { this.sources[id] = source; }
    addLayer() {}
    fitBounds(bounds) { this.bounds = bounds; }
    loaded() { return true; }
    resize() {}
    getCanvas() { return { toDataURL: () => 'data:image/png;base64,시험' }; }
    remove() { this.removed = true; }
  }
  globalThis.window = new EventTarget();
  globalThis.maplibregl = { Map: MapMock };
  globalThis.ResizeObserver = class { constructor() { observers.push(this); } observe() {} disconnect() { this.disconnected = true; } };
  try {
    const status = {}, image = {};
    const container = { dataset: { reportMap: 'a' }, parentElement: { querySelector: sel => sel === '.report-map-status' ? status : image } };
    const feature = { type: 'Feature', properties: { id: 'a' }, geometry: { type: 'Polygon', coordinates: [[[129, 35], [130, 36], [129, 35]]] } };
    const controller = new ReportMap({ querySelectorAll: () => [container] }, report, { features: [feature] });
    maps[0].dispatchEvent(new Event('load'));
    maps[0].dispatchEvent(new Event('idle'));
    assert.deepEqual(maps[0].options.center, report.records[0].representative_location);
    assert.equal(maps[0].sources.region.data, feature);
    assert.deepEqual(maps[0].bounds, [[129, 35], [130, 36]]);
    assert.equal(image.hidden, false);
    assert.ok(image.src.startsWith('data:image/png'));
    await controller.preparePrint();
    controller.destroy();
    assert.equal(maps[0].removed, true);
    assert.equal(observers[0].disconnected, true);
    const absent = structuredClone(report); absent.records[0].representative_location = null;
    const noMap = new ReportMap({ querySelectorAll: () => [container] }, absent, { features: [feature] });
    assert.equal(maps.length, 1);
    assert.match(status.textContent, /좌표 미제공/);
    noMap.destroy();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  }
});

test('동네 유형은 구성비 최다 항목과 독립적으로 유지한다', () => {
  const sample = structuredClone(report);
  sample.adminAreas[0].living.type = '업무 중심';
  sample.adminAreas[0].living.share = { visit: 34, work: 25.1, res: 40.9 };
  const html = new ReportRenderer().render(sample);
  assert.ok(html.includes('mr-kpi mr-tone-gray mr-semantic mr-semantic-work'));
  assert.ok(html.includes('mr-type-fact-home mr-semantic mr-semantic-work'));
  assert.ok(html.includes('mr-semantic mr-semantic-work">업무 중심</b>'));
  assert.ok(html.includes('거주 비중 최다'));
  assert.ok(html.includes('mr-semantic-res is-largest'));
  const living = payloads(html, 'data-report-tip').filter(d => d.title.startsWith('생활인구 ·'));
  assert.deepEqual(living.slice(0, 3).map(d => d.rows[0].value), [34, 25.1, 40.9]);
});
test('구성비 동률은 공동 최다, 결측과 전체 0은 원형을 만들지 않는다', () => {
  const sample = structuredClone(report);
  sample.adminAreas[0].living.share = { visit: 50, work: 50, res: 0 };
  let html = new ReportRenderer().render(sample);
  assert.equal((html.match(/mr-living-badge">공동 최다/g) || []).length, 2);
  assert.equal((html.match(/ is-largest/g) || []).length, 2);
  sample.adminAreas[0].living.share = { visit: 34, work: null, res: 40.9 };
  html = new ReportRenderer().render(sample);
  assert.ok(!html.includes('class="mr-living-donut"'));
  assert.ok(html.includes('일부 비중 미제공'));
  assert.equal(payloads(html, 'data-report-tip').find(d => d.title === '생활인구 · 직장').rows[0].value, null);
  sample.adminAreas[0].living.share = { visit: 0, work: 0, res: 0 };
  html = new ReportRenderer().render(sample);
  assert.ok(html.includes('구성비 합계가 0%'));
  assert.ok(!html.includes(' is-largest'));
});
test('반올림 합계 100.1%는 도형만 정규화하고 표시는 입력 비율을 보존한다', () => {
  const sample = structuredClone(report);
  sample.adminAreas[0].living.share = { visit: 33.3, work: 33.4, res: 33.4 };
  const html = new ReportRenderer().render(sample);
  const arcs = [...html.matchAll(/mr-living-arc"[^>]*stroke-dasharray="([\d.]+) /g)].map(m => Number(m[1]));
  assert.equal(arcs.length, 3);
  assert.ok(Math.abs(arcs.reduce((a, b) => a + b, 0) - 100) < 1e-9);
  assert.deepEqual(payloads(html, 'data-report-tip').filter(d => d.title.startsWith('생활인구 ·')).slice(0, 3).map(d => d.rows[0].value), [33.3, 33.4, 33.4]);
});
