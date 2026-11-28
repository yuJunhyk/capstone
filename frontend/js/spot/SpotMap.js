import { esc } from '../core/dom.js';
import { Component } from '../core/Component.js';

// '이 자리 어때요?' 지도 그리기. 기존 지도 화면의 지도(this.app.mapView.map, js/map/MapView.js 가 만듦)에 'sp-'로 시작하는 레이어를 더한다.

const LINE = '#8b9da5'; // 기존 지도의 구·군·동 경계선 색(district-boundary-line·boundary-line)
const SELECT_FILL = '#3B82F6'; // 기존 지도의 고른·마우스 올린 동 칠(boundary-hover-fill)
const SELECT_LINE = '#2563EB'; // 기존 지도의 고른·마우스 올린 동 테두리(boundary-hover-line)
// 경계를 더 잘 보이게: 구·군 경계는 기존 지도에서 분석 색칠을 켰을 때의 짙은 구·군 선과 같은 색(MapView.syncBoundaries),
// 그 밑에 흰 테두리(sp-gu-casing)를 깔아 배경지도 위에서도 묻히지 않게 한다. 동 경계는 조금 진하게.
const GU_LINE = '#12303d';
const DONG_LINE = '#6f8794';
// 구·군을 고르면 그 구 밖 동네를 덮는 옅은 회색 막(그 구에만 시선이 가게)
const MASK_FILL = '#cfd7de';
// 부산 전체를 볼 때의 각도. 기존 지도 화면의 3D 보기와 같은 값(MapView.setMode: 기울기 48°, 회전 −12°).
// 구·군을 고르거나 자리를 누르면 평평하게(0°) 본다. 기존 화면이 2D(원) 보기면 처음부터 평평하다.
const TILT = { pitch: 48, bearing: -12 };
// 점포 점 색: 같은 업종 = 주황빨강, 다른 업종 = 진한 남색
const SAME_DOT = '#d4572a';
const OTHER_DOT = '#1d2733';
// 고른 동(눌러서 고른 동·분석한 자리의 동)은 기존 '동네 정보' 지도에서 고른 동과 같은 주황 갈색으로 칠한다. 마우스를 올린 동은 기존 지도처럼 파란 테두리 + 옅은 파란 칠.
const PICK_FILL = '#c59451';
const PICK_LINE = '#8c591e';
// 부산 밖(창원·김해·양산 등)을 덮는 막 색. 지도 바탕색과 비슷하게 해 부산만 또렷이 보이게 한다
const OUTSIDE_FILL = '#e8eef1';
// 점을 눌렀다고 보는 범위(누른 자리 둘레 ±px)
const HIT_PX = 6;
const FLAT = { pitch: 0, bearing: 0 };
const SOURCES = ['sp-dongs', 'sp-gu', 'sp-outside', 'sp-hover', 'sp-dongsel', 'sp-range', 'sp-walk', 'sp-stores', 'sp-stairs', 'sp-stops', 'sp-exits', 'sp-pick', 'sp-similar', 'sp-hit'];
const ATTRIBUTION = sample => ({ 'sp-stairs': `계단: 국토지리정보원 연속수치지형도(브이월드) CC BY${sample ? ' · 계단 위치는 실제 값' : ''}` });
const FC = features => ({ type: 'FeatureCollection', features });
// 이름표 세 단계 기준은 기존 지도 이름표(js/map/MapLabels.js)와 같다: 9.8 미만 부산 전체 카드 → 구·군 카드 → 12.2 이상 동네 이름표.
const CITY_ZOOM = 9.8;
const PLACE_ZOOM = 12.2;
const TIER_TEXT = { city: '시', district: '구·군', place: '동네' };
// 경위도 원(반경 m)
function circle(lng, lat, r) {
  const ring = [],
    kx = 111320 * Math.cos((lat * Math.PI) / 180);
  for (let k = 0; k <= 64; k++) {
    const t = (k / 64) * 2 * Math.PI;
    ring.push([lng + (r * Math.cos(t)) / kx, lat + (r * Math.sin(t)) / 110950]);
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
}

// 행정동을 구·군별로 묶어 보여 주는 지도와, 고른 자리의 반경·점포 표시.
export class SpotMap extends Component {
  #saved = null;
  #layers = [];
  #geo = null;
  #gu = null;
  #onPick = null;
  #hasResult = false;
  #point = null; // 분석한 자리 [경도, 위도](정보 말풍선의 거리 계산용)
  #info = null; // 정보 말풍선을 띄운 점 { lng, lat }
  #canvasLeave = null; // 지도 밖으로 나갈 때 마우스 올린 동 지우기
  #overlay = null;
  #labelFrame = 0;
  #hoverId = null;
  #handlers = null;
  #selected = null;
  #similar = [];
  #picked = null;
  #emph = null; // 결과 칸에 마우스를 올려 강조 중인 요인

  // 분석 지도가 켜져 있는지
  get active() {
    return !!this.#saved;
  }
  // 기존 지도(MapLibre)
  get map() {
    return this.app.mapView.map;
  }
  // 구·군 이름 목록(가나다순).
  districts() {
    return this.#geometry().gus;
  }
  // 구·군의 행정동 목록
  dongsOf(gu) {
    return this.#geometry().dongsOf[gu] || [];
  }

  // 분석 지도로 바꾼다. 
  enter(onPick) {
    if (this.#saved || !this.app.mapView.ready) return false;
    const map = this.map;
    this.#onPick = onPick;
    const keep = new Set(['background', 'basemap']);
    this.#saved = {
      camera: { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), padding: map.getPadding() },
      layers: map
        .getStyle()
        .layers.filter(l => !keep.has(l.id))
        .map(l => [l.id, map.getLayoutProperty(l.id, 'visibility') || 'visible']),
      popups: [...document.querySelectorAll('.maplibregl-popup')],
    };
    for (const [id] of this.#saved.layers) map.setLayoutProperty(id, 'visibility', 'none');
    for (const p of this.#saved.popups) p.style.display = 'none';
    map.jumpTo({ pitch: 0, bearing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 } });
    this.#addLayers();
    this.#overlay = document.createElement('div');
    this.#overlay.className = 'spot-map-overlay';
    this.#overlay.innerHTML = '<div class="sp-labels"></div><div class="sp-tip" hidden></div><div class="sp-legend" hidden></div><div class="sp-info" hidden role="dialog" aria-label="누른 점 정보"></div>';
    map.getContainer().appendChild(this.#overlay);
    this.#handlers = {
      click: e => this.#click(e),
      mousemove: e => this.#move(e),
      mouseout: () => this.#leave(),
      move: () => (this.#queueLabels(), this.#placeInfo()),
      styledata: () => this.#keepHidden(),
    };
    for (const [name, fn] of Object.entries(this.#handlers)) map.on(name, fn);
    this.#canvasLeave = () => this.#leave();
    map.getCanvas().addEventListener('mouseleave', this.#canvasLeave);
    map.getCanvas().style.cursor = 'crosshair';
    this.fit();
    this.#queueLabels();
    return true;
  }
  // 기존 지도 레이어 계속 숨기기
  #keepHidden() {
    if (!this.#saved) return;
    for (const [id] of this.#saved.layers)
      if (this.map.getLayer(id) && this.map.getLayoutProperty(id, 'visibility') !== 'none') this.map.setLayoutProperty(id, 'visibility', 'none');
  }
  // 더한 것을 모두 지우고 기존 지도를 그대로 되돌린다.
  exit() {
    if (!this.#saved) return;
    const map = this.map;
    for (const [name, fn] of Object.entries(this.#handlers)) map.off(name, fn);
    if (this.#canvasLeave) map.getCanvas().removeEventListener('mouseleave', this.#canvasLeave); 
    this.#info = this.#point = null;
    for (const id of [...this.#layers].reverse()) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of SOURCES) if (map.getSource(id)) map.removeSource(id);
    this.#layers = [];
    if (this.#labelFrame) cancelAnimationFrame(this.#labelFrame);
    this.#overlay?.remove();
    map.getCanvas().style.cursor = '';
    for (const [id, v] of this.#saved.layers) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
    for (const p of this.#saved.popups) p.style.display = '';
    map.jumpTo(this.#saved.camera);
    this.#saved = null;
    this.#gu = null;
    this.#picked = this.#selected = null;
    this.#hasResult = false;
  }
  /** 구·군 하나를 크게 보고 나머지는 흐리게. 빈 값이면 부산 전체.
   *  구·군을 고르면 그 구·군의 동네 이름표가 보이는 수준까지 다가간다(구·군 카드를 누른 것과 같음). fly=false 면 지도는 그대로. */
  setDistrict(gu, fly = true) {
    this.#gu = gu || null;
    if (!this.#saved) return;
    this.#guPlace = gu ? Math.min(PLACE_ZOOM, this.#fitZoom(this.dongsOf(gu), 14) - 0.2) : PLACE_ZOOM;
    this.map.setFilter('sp-gu-focus', this.#guFilter());
    this.map.setFilter('sp-gu-mask', this.#maskFilter()); // 고른 구 밖 회색 막
    this.map.setPaintProperty('sp-dong-fill', 'fill-opacity', this.#fillOpacity());
    if (fly) gu ? this.#open('district', this.dongsOf(gu)) : this.fit();
    this.#queueLabels();
  }
  /** 동네 하나를 고른다(점선 테두리, 그 동이 다 보이게). 빈 값이면 고른 동을 지운다. */
  pickDong(id) {
    if (!this.#saved) return;
    this.#picked = id || null;
    const f = id && this.#geometry().byId.get(id);
    this.map.getSource('sp-dongsel').setData(FC(f ? [f] : []));
    if (f) this.#open('pick', [id]);
    this.#queueLabels();
  }
  // 동 목록(없으면 부산 전체)이 다 보이게 맞춘다.
  fit(ids = null, maxZoom = 13.4) {
    this.#clearPadding();
    const map = this.map,
      pad = this.padding(),
      wide = innerWidth > 900,
      // 지도 영역
      area = wide ? { top: 76, right: 64, bottom: 16, left: pad.left - 24 } : pad,
      angle = ids ? FLAT : this.#tilt();
    const pts = this.#outlinePoints(ids),
      W = map.getCanvas().clientWidth,
      H = map.getCanvas().clientHeight,
      aw = W - area.left - area.right,
      ah = H - area.top - area.bottom,
      before = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
    const b = this.#bounds(ids);
    let center = b.getCenter(),
      zoom = map.cameraForBounds(b, { padding: area, maxZoom })?.zoom ?? 10;
    for (let i = 0; i < 4; i++) {
      map.jumpTo({ center, zoom, ...angle });
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of pts) {
        const q = map.project(p);
        if (q.x < x0) x0 = q.x;
        if (q.x > x1) x1 = q.x;
        if (q.y < y0) y0 = q.y;
        if (q.y > y1) y1 = q.y;
      }
      const shift = map.unproject([W / 2 + ((x0 + x1) / 2 - (area.left + aw / 2)), H / 2 + ((y0 + y1) / 2 - (area.top + ah / 2))]);
      center = [shift.lng, shift.lat];
      zoom = Math.min(maxZoom, zoom + Math.log2(Math.min(aw / (x1 - x0), ah / (y1 - y0))));
    }
    map.jumpTo(before); 
    map.easeTo({ center, zoom, duration: 500, ...angle });
  }
  #outlinePoints(ids) {
    const out = [];
    for (const f of this.#geometry().dongs.features)
      if (!ids || ids.includes(f.properties.id))
        for (const poly of f.geometry.coordinates) for (let i = 0; i < poly[0].length; i += ids ? 1 : 8) out.push(poly[0][i]);
    return out;
  }
  // 부산 전체 각도: 기존 화면이 3D 보기면 비스듬히, 2D 보기면 평평하게
  #tilt() {
    return this.app.state?.mode === '2d' ? FLAT : TILT;
  }
  // 지금 확대 수준의 이름표 단계: 'city' | 'district' | 'place'.
  tier(z = this.map.getZoom()) {
    return z >= this.#placeZoom() ? 'place' : z >= CITY_ZOOM ? 'district' : 'city';
  }
  // 지도 여백 지우기
  #clearPadding() {
    this.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
  }
  // 동네 이름표가 보이기 시작하는 줌
  #placeZoom() {
    return this.#gu ? this.#guPlace : PLACE_ZOOM; // 구·군을 골랐으면 그 구·군 전체가 보이는 줌부터 동네 이름표
  }
  #fitZoom(ids, maxZoom) {
    const keep = this.map.getPadding();
    this.#clearPadding();
    const zoom = this.map.cameraForBounds(this.#bounds(ids), { padding: this.padding(), maxZoom, ...FLAT })?.zoom ?? PLACE_ZOOM;
    this.map.setPadding(keep); // 여백을 되돌려 지도가 옆으로 밀리지 않게
    return zoom;
  }
  #guPlace = PLACE_ZOOM;
  // 동 목록의 경계 상자
  #bounds(ids) {
    const b = new maplibregl.LngLatBounds();
    for (const f of this.#geometry().dongs.features) if (!ids || ids.includes(f.properties.id)) for (const poly of f.geometry.coordinates) for (const p of poly[0]) b.extend(p);
    return b;
  }
  // 카드를 누르면 한 단계 다가간다. 부산 카드 → 구·군 카드가 보이는 수준, 구·군 카드 → 그 구·군 동네 이름표가 보이는 수준.
  // 동네를 고르면 그 동이 다 보이되 동네 이름표 단계 밖으로 나가지 않게 한다.
  #open(kind, ids) {
    this.#clearPadding();
    const map = this.map,
      b = this.#bounds(ids),
      padding = this.padding(),
      place = this.#placeZoom();
    const fit = map.cameraForBounds(b, { padding, maxZoom: kind === 'pick' ? 15 : 14, ...(kind === 'city' ? {} : FLAT) })?.zoom ?? place;
    const zoom = kind === 'city' ? Math.max(CITY_ZOOM + 0.4, Math.min(fit, place - 0.4)) : fit;
    map.flyTo({ center: b.getCenter(), zoom, padding, speed: 1.3, ...(kind === 'city' ? this.#tilt() : FLAT) });
  }
  // 패널·탭 막대·지도 도구를 피한 지도 여백
  padding() {
    if (innerWidth <= 900) return { top: 84, right: 16, bottom: Math.round(innerHeight * 0.52), left: 16 };
    const panel = document.querySelector('.spot-ui .sp-panel')?.getBoundingClientRect();
    return { top: 90, right: 70, bottom: 40, left: panel?.width ? Math.round(panel.right + 40) : 450 };
  }
  // 분석 결과를 지도에 그린다. 결과가 없으면 지운다. 
  draw(R) {
    if (!this.#saved) return;
    const set = (id, data) => this.map.getSource(id).setData(data);
    this.#hasResult = !!(R && !R.error);
    this.map.setPaintProperty('sp-dong-fill', 'fill-opacity', this.#fillOpacity());
    this.#legend(this.#hasResult ? R : null);
    this.#closeInfo();
    if (this.#emph) this.emphasize(null);
    this.#point = this.#hasResult ? [R.point.lng, R.point.lat] : null;
    if (!this.#hasResult) {
      for (const id of ['sp-range', 'sp-walk', 'sp-stores', 'sp-stairs', 'sp-stops', 'sp-exits', 'sp-pick', 'sp-dongsel']) set(id, FC([]));
      this.#queueLabels();
      return;
    }
    set('sp-pick', FC([{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [R.point.lng, R.point.lat] } }]));
    set('sp-range', FC(R.mode === 'walk' ? [] : [circle(R.point.lng, R.point.lat, R.radius)]));
    set('sp-walk', FC(R.reached.map(c => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: c } }))));
    set('sp-stops', FC(R.stop ? [{ type: 'Feature', properties: { name: R.stop.name, routes: R.stop.routes }, geometry: { type: 'Point', coordinates: [R.stop.lng, R.stop.lat] } }] : []));
    //  같은 업종 점만
    set('sp-stores', FC(R.points.filter(p => p.same).map(p => ({ type: 'Feature', properties: { same: p.same ? 1 : 0, name: p.name, industry: p.industry }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } }))));
    // 계단(표시만): 반경 안 또는 걸어서 닿는 길 위 계단의 면 중심
    set('sp-stairs', FC((R.stairs?.points || []).map(c => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } }))));
    set('sp-exits', FC(R.exit ? [{ type: 'Feature', properties: { name: R.exit.name }, geometry: { type: 'Point', coordinates: [R.exit.lng, R.exit.lat] } }] : []));
    set('sp-dongsel', FC(this.#geometry().dongs.features.filter(f => f.properties.id === R.dong.id)));
    this.#selected = R.dong.id;
    this.#picked = null;
    this.#queueLabels();
  }
  // 요인 칸에 올리면 지도에서 관련 점 강조
  emphasize(kind = null) {
    if (!this.#saved) return;
    this.#emph = kind || null;
    const m = this.map,
      DIM = 0.12,
      op = (id, v) => {
        if (!m.getLayer(id)) return;
        m.setPaintProperty(id, 'circle-opacity', v);
        m.setPaintProperty(id, 'circle-stroke-opacity', v);
      };
    op('sp-stores', kind === 'same' ? ['case', ['==', ['get', 'same'], 1], 1, DIM] : kind ? DIM : 1);
    op('sp-stops', !kind || kind === 'transit' ? 1 : DIM);
    op('sp-exits', !kind || kind === 'transit' || kind === 'place' ? 1 : DIM);
    op('sp-stairs', !kind || kind === 'slope' ? 1 : DIM);
    if (m.getLayer('sp-walk')) m.setPaintProperty('sp-walk', 'line-opacity', kind === 'slope' ? 0.95 : kind ? 0.2 : 0.6);
    const box = this.#overlay?.querySelector('.sp-legend');
    if (!box || box.hidden) return;
    box.querySelector('.em')?.remove();
    const say = { same: '같은 업종 점포만 진하게', transit: '버스 정류장·지하철 출입구만 진하게', slope: '걸어서 닿는 길·계단만 진하게', place: '지하철 출입구만 진하게' }[kind];
    if (say) box.insertAdjacentHTML('beforeend', `<p class="em">${say}</p>`);
  }
  // 점 범례: 같은 업종·다른 업종 점포 수와, 있으면 가까운 지하철 출입구·버스 정류장. 결과가 없으면 숨긴다.
  #legend(R) {
    const box = this.#overlay?.querySelector('.sp-legend');
    if (!box) return;
    box.hidden = !R;
    if (!R) return;
    const n = v => (Number.isFinite(v) ? Math.round(v).toLocaleString('ko-KR') : '–'),
      dot = (c, ring = false) => `<i style="${ring ? `background:#fff;border:2.5px solid ${c}` : `background:${c}`}"></i>`;
    box.innerHTML = [
      `${dot(SAME_DOT)}같은 업종(${esc(R.industry.label)}) ${n(R.counts.same)}곳`,
      R.exit ? `${dot('#2f7a5a', true)}가까운 지하철 출입구` : '',
      R.stop ? `${dot('#9a6a00', true)}가까운 버스 정류장` : '',
    ].filter(Boolean).map(t => `<p>${t}</p>`).join('');
  }
  // '비슷한 자리' 번호 점을 찍는다(빈 목록이면 지운다).
  drawSimilar(items, sel = -1) {
    if (!this.#saved) return;
    this.#similar = items;
    this.map.getSource('sp-similar')?.setData(FC(items.map((it, i) => ({ type: 'Feature', properties: { rank: i + 1, i, sel: i === sel ? 1 : 0, label: `${it.district} ${it.name}` }, geometry: { type: 'Point', coordinates: [it.lng, it.lat] } }))));
    this.#queueLabels();
  }
  // 비슷한 자리: 부산 전체 지도로 보기(회색 막도 걷는다)
  fitSimilar() {
    this.setDistrict('', false);
    this.#clearPadding();
    this.map.fitBounds(this.#bounds(), { padding: this.padding(), duration: 900, ...FLAT });
  }
  // 비슷한 자리 i 번째로 지도를 옮기고 강조한다(분석은 하지 않는다). 회색 막은 그 자리의 구·군으로 옮긴다.
  goSimilar(i) {
    const it = this.#similar[i];
    if (!it) return;
    this.setDistrict(it.district, false);
    this.drawSimilar(this.#similar, i);
    this.focus(it.lng, it.lat, 500, true);
  }
  // 분석한 자리로 지도 옮기기
  focus(lng, lat, radius, move = false) {
    const target = Math.max(12.5, Math.min(15.5, Math.log2((78272 * Math.cos((lat * Math.PI) / 180) * 70) / radius)));
    if (!move && this.map.getPitch() === 0 && this.map.getZoom() >= target - 0.6) {
      const q = this.map.project([lng, lat]),
        c = this.map.getCanvas(),
        pad = this.padding();
      if (q.x > pad.left && q.x < c.clientWidth - pad.right && q.y > pad.top && q.y < c.clientHeight - pad.bottom) return;
    }
    this.#clearPadding();
    this.map.flyTo({ center: [lng, lat], zoom: target, padding: this.padding(), speed: 1.4, ...FLAT });
  }

  // ── 지도 자료 ──
  #geometry() {
    if (this.#geo) return this.#geo;
    const recs = new Map(this.app.units.sources.dong.records.map(r => [r.id, r]));
    const guOf = id => recs.get(id)?.district || '';
    const features = this.app.units.shapes.dong.features.map(f => ({
      type: 'Feature',
      properties: { id: f.properties.id, name: recs.get(f.properties.id)?.name || f.properties.name, gu: guOf(f.properties.id) },
      geometry: f.geometry.type === 'Polygon' ? { type: 'MultiPolygon', coordinates: [f.geometry.coordinates] } : f.geometry,
    }));
    // 구·군 경계선
    const seen = new Map(),
      key = (a, b) => {
        const p = a.join(','),
          q = b.join(',');
        return p < q ? p + '|' + q : q + '|' + p;
      };
    for (const f of features)
      for (const poly of f.geometry.coordinates)
        for (const ring of poly)
          for (let i = 1; i < ring.length; i++) {
            const k = key(ring[i - 1], ring[i]),
              e = seen.get(k);
            if (e) e.gu.push(f.properties.gu);
            else seen.set(k, { c: [ring[i - 1], ring[i]], gu: [f.properties.gu] });
          }
    const segs = [...seen.values()];
    const gus = [...new Set(features.map(f => f.properties.gu))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ko'));
    const dongsOf = Object.fromEntries(gus.map(g => [g, features.filter(f => f.properties.gu === g).map(f => f.properties.id).sort((a, b) => recs.get(a).name.localeCompare(recs.get(b).name, 'ko'))]));
    this.#geo = {
      dongs: FC(features),
      lines: FC(segs.filter(s => s.gu.length === 1 || s.gu[0] !== s.gu[1]).map(s => ({ type: 'Feature', properties: { a: s.gu[0], b: s.gu[1] || s.gu[0] }, geometry: { type: 'LineString', coordinates: s.c } }))),
      gus, dongsOf, recs,
      byId: new Map(features.map(f => [f.properties.id, f])),
    };
    return this.#geo;
  }
  // 부산 밖을 덮는 막 모양
  #outside() {
    const key = p => p[0] + ',' + p[1],
      seen = new Map();
    for (const f of this.#geometry().dongs.features)
      for (const poly of f.geometry.coordinates)
        for (const ring of poly)
          for (let i = 1; i < ring.length; i++) {
            const a = key(ring[i - 1]),
              b = key(ring[i]);
            if (a === b) continue;
            const k = a < b ? a + '|' + b : b + '|' + a,
              e = seen.get(k);
            if (e) e.n++;
            else seen.set(k, { a: ring[i - 1], b: ring[i], n: 1 });
          }
    // 한 번만 나온 선분 = 이웃 동과 같이 쓰지 않는 선분 = 부산 바깥 테두리
    const edges = [...seen.values()].filter(e => e.n === 1),
      at = new Map();
    for (const e of edges) for (const p of [e.a, e.b]) (at.get(key(p)) || at.set(key(p), []).get(key(p))).push(e);
    const used = new Set(),
      holes = [];
    for (const e0 of edges) {
      if (used.has(e0)) continue;
      used.add(e0);
      const ring = [e0.a, e0.b];
      let cur = e0.b;
      while (key(cur) !== key(ring[0])) {
        const next = (at.get(key(cur)) || []).find(e => !used.has(e));
        if (!next) break;
        used.add(next);
        cur = key(next.a) === key(cur) ? next.b : next.a;
        ring.push(cur);
      }
      if (ring.length > 3 && key(ring[0]) === key(ring.at(-1))) holes.push(ring);
    }
    const outer = [[127.6, 34.2], [130.6, 34.2], [130.6, 36.2], [127.6, 36.2], [127.6, 34.2]];
    return FC([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [outer, ...holes] } }]);
  }
  // 회색 막: 고른 구·군 밖의 동네만(구를 안 골랐으면 아무 동도 아님)
  #maskFilter() {
    return this.#gu ? ['!=', ['get', 'gu'], this.#gu] : ['==', ['get', 'gu'], '__none__'];
  }
  // 고른 구·군 경계 거르기
  #guFilter() {
    return ['any', ['==', ['get', 'a'], this.#gu || '__'], ['==', ['get', 'b'], this.#gu || '__']];
  }
  // 동 바탕 칠 투명도
  #fillOpacity() {
    return 0.01;
  }
  // 분석 지도 레이어 더하기
  #addLayers() {
    const map = this.map,
      g = this.#geometry(),
      add = layer => {
        map.addLayer(layer);
        this.#layers.push(layer.id);
      };
    map.addSource('sp-dongs', { type: 'geojson', data: g.dongs });
    map.addSource('sp-gu', { type: 'geojson', data: g.lines });
    map.addSource('sp-outside', { type: 'geojson', data: this.#outside() });
    const attribution = ATTRIBUTION(!!this.app.units?.isSample);
    for (const id of SOURCES.slice(3)) map.addSource(id, { type: 'geojson', data: FC([]), ...(attribution[id] ? { attribution: attribution[id] } : {}) });
    add({ id: 'sp-outside', type: 'fill', source: 'sp-outside', paint: { 'fill-color': OUTSIDE_FILL, 'fill-opacity': 0.85 } });
    add({ id: 'sp-dong-fill', type: 'fill', source: 'sp-dongs', paint: { 'fill-color': SELECT_FILL, 'fill-opacity': this.#fillOpacity() } });
    add({ id: 'sp-dongsel-fill', type: 'fill', source: 'sp-dongsel', paint: { 'fill-color': PICK_FILL, 'fill-opacity': 0.28 } });
    add({ id: 'sp-hover-fill', type: 'fill', source: 'sp-hover', paint: { 'fill-color': SELECT_FILL, 'fill-opacity': 0.24 } });
    add({ id: 'sp-dong-line', type: 'line', source: 'sp-dongs', paint: { 'line-color': DONG_LINE, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 12, 1, 15, 1.6], 'line-opacity': 0.85 } });
    add({ id: 'sp-gu-mask', type: 'fill', source: 'sp-dongs', filter: this.#maskFilter(), paint: { 'fill-color': MASK_FILL, 'fill-opacity': 0.72 } });
    add({ id: 'sp-gu-casing', type: 'line', source: 'sp-gu', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3.4, 12, 5, 15, 7], 'line-opacity': 0.9 } });
    add({ id: 'sp-gu-line', type: 'line', source: 'sp-gu', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': GU_LINE, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.4, 12, 2.2, 15, 3], 'line-opacity': 0.85 } });
    add({ id: 'sp-gu-focus', type: 'line', source: 'sp-gu', filter: this.#guFilter(), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': SELECT_LINE, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 12, 3.5, 14, 4.5] } });
    add({ id: 'sp-hover', type: 'line', source: 'sp-hover', paint: { 'line-color': SELECT_LINE, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 12, 3, 15, 4] } });
    add({ id: 'sp-range-fill', type: 'fill', source: 'sp-range', paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.35 } });
    add({ id: 'sp-range-line', type: 'line', source: 'sp-range', paint: { 'line-color': '#12303d', 'line-width': 2.2, 'line-dasharray': [2, 1.5] } });
    add({ id: 'sp-walk', type: 'line', source: 'sp-walk', paint: { 'line-color': '#245bb3', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1.5, 16, 4], 'line-opacity': 0.6 } });
    add({ id: 'sp-dongsel', type: 'line', source: 'sp-dongsel', paint: { 'line-color': PICK_LINE, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 12, 3, 15, 4] } });
    add({ id: 'sp-stores', type: 'circle', source: 'sp-stores', layout: { 'circle-sort-key': ['get', 'same'] }, paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, ['case', ['==', ['get', 'same'], 1], 5, 3.4], 15, ['case', ['==', ['get', 'same'], 1], 6.5, 4.4], 17, ['case', ['==', ['get', 'same'], 1], 8.5, 6]],
      'circle-color': ['case', ['==', ['get', 'same'], 1], SAME_DOT, OTHER_DOT],
      'circle-opacity': 1,
      'circle-stroke-color': '#fff',
      'circle-stroke-width': ['case', ['==', ['get', 'same'], 1], 1.6, 1.2],
    } });
    add({ id: 'sp-stairs', type: 'circle', source: 'sp-stairs', paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 2.5, 17, 5],
      'circle-color': '#8a5a2b',
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 1,
    } });
    add({ id: 'sp-stops', type: 'circle', source: 'sp-stops', paint: { 'circle-radius': 6, 'circle-color': '#fff', 'circle-stroke-color': '#9a6a00', 'circle-stroke-width': 3 } });
    add({ id: 'sp-exits', type: 'circle', source: 'sp-exits', paint: { 'circle-radius': 7, 'circle-color': '#fff', 'circle-stroke-color': '#2f7a5a', 'circle-stroke-width': 3 } });
    add({ id: 'sp-similar', type: 'circle', source: 'sp-similar', paint: { 'circle-radius': ['case', ['==', ['get', 'sel'], 1], 13, 9], 'circle-color': ['case', ['==', ['get', 'sel'], 1], '#7a3fb0', '#ffffff'], 'circle-stroke-color': ['case', ['==', ['get', 'sel'], 1], '#ffffff', '#7a3fb0'], 'circle-stroke-width': 3 } });
    add({ id: 'sp-pick', type: 'circle', source: 'sp-pick', paint: { 'circle-radius': 8, 'circle-color': '#192a3a', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
    add({ id: 'sp-hit', type: 'circle', source: 'sp-hit', paint: { 'circle-radius': 11, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': SAME_DOT, 'circle-stroke-width': 2.5 } });
  }

  // ── 지도 조작 ──
  #click(e) {
    clearTimeout(this.app.mapView?.clearTimer);
    if (e.originalEvent?.target?.closest?.('.map-label')) return;
    if (e.originalEvent?.target?.closest?.('.sp-info')) return;
    const { x, y } = e.point,
      box = [[x - HIT_PX, y - HIT_PX], [x + HIT_PX, y + HIT_PX]],
      near = layers => this.map.queryRenderedFeatures(box, { layers: layers.filter(l => this.map.getLayer(l)) });
    const sim = near(['sp-similar'])[0];
    if (sim) return void this.app.spot?.showSimilar(sim.properties.i);
    const dots = near(['sp-exits', 'sp-stops', 'sp-stores', 'sp-stairs']);
    if (dots.length) {
      const dist = f => { const q = this.map.project(f.geometry.coordinates); return Math.hypot(q.x - x, q.y - y); };
      return void this.#showInfo(dots.sort((a, b) => dist(a) - dist(b) || (b.properties.same || 0) - (a.properties.same || 0))[0]);
    }
    if (this.#info) return void this.#closeInfo();
    this.#onPick?.(e.lngLat.lng, e.lngLat.lat);
  }
  // ── 점 정보 말풍선 ──
  #showInfo(f) {
    const box = this.#overlay.querySelector('.sp-info'),
      [lng, lat] = f.geometry.coordinates,
      P = f.properties,
      id = f.layer.id;
    const far = this.#point ? Math.round(Math.hypot((lng - this.#point[0]) * 111320 * Math.cos((lat * Math.PI) / 180), (lat - this.#point[1]) * 110950)) : null,
      distLine = far == null ? '' : `<p class="d">고른 자리에서 직선 ${far.toLocaleString('ko-KR')}m</p>`;
    const head =
      id === 'sp-stores'
        ? `<b>${esc(P.name || '점포')}</b><p class="k${P.same ? ' same' : ''}">${esc(P.industry || '')}${P.same ? ' · 같은 업종' : ' · 다른 업종'}</p>`
        : id === 'sp-exits'
          ? `<b>${esc(P.name)}역 출입구</b><p class="k">가장 가까운 지하철 출입구</p>`
          : id === 'sp-stops'
            ? `<b>${esc(P.name)} 정류장</b><p class="k">가장 가까운 버스 정류장 · 노선 ${esc(String(P.routes))}개</p>`
            : `<b>계단</b><p class="k">연속수치지형도 계단 면의 중심 · 보행 거리에는 반영하지 않음</p>`;
    box.innerHTML = `<button type="button" class="x" aria-label="닫기">×</button>${head}${distLine}<p class="n">점을 누르면 정보만 봅니다 · 빈 곳을 누르면 새 자리 분석</p>`;
    box.querySelector('.x').onclick = () => this.#closeInfo();
    box.hidden = false;
    this.#info = { lng, lat };
    this.map.getSource('sp-hit')?.setData(FC([{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lng, lat] } }]));
    this.map.setPaintProperty('sp-hit', 'circle-stroke-color', id === 'sp-stores' && !P.same ? OTHER_DOT : id === 'sp-exits' ? '#2f7a5a' : id === 'sp-stops' ? '#9a6a00' : SAME_DOT);
    this.#overlay.querySelector('.sp-tip').hidden = true;
    this.#placeInfo();
  }
  // 점 정보 말풍선 위치
  #placeInfo() {
    if (!this.#info) return;
    const box = this.#overlay.querySelector('.sp-info'),
      q = this.map.project([this.#info.lng, this.#info.lat]),
      W = this.#overlay.clientWidth;
    const right = q.x + 16 + box.offsetWidth > W - 12;
    box.style.left = (right ? q.x - 16 - box.offsetWidth : q.x + 16) + 'px';
    box.style.top = Math.max(8, q.y - 12 - box.offsetHeight) + 'px';
  }
  // 점 정보 말풍선 닫기
  #closeInfo() {
    if (!this.#overlay) return;
    this.#info = null;
    const box = this.#overlay.querySelector('.sp-info');
    if (box) box.hidden = true;
    this.map.getSource('sp-hit')?.setData(FC([]));
  }
  // 마우스 말풍선
  #tip(x, y, html) {
    const tip = this.#overlay.querySelector('.sp-tip');
    tip.innerHTML = html;
    tip.style.left = x + 14 + 'px';
    tip.style.top = y + 14 + 'px';
    tip.hidden = false;
  }
  // 지도 위 마우스 움직임(동 강조·말풍선·업종 분포 돋보기)
  #move(e) {
    const map = this.map,
      g = this.#geometry();
    const hit = map.queryRenderedFeatures(e.point, { layers: ['sp-similar', 'sp-stores', 'sp-stairs', 'sp-stops', 'sp-exits'] })[0];
    if (hit?.layer.id === 'sp-similar') this.#tip(e.point.x, e.point.y, `<b>비슷한 자리 ${hit.properties.rank}</b>${esc(hit.properties.label)} · 누르면 이 자리로 이동`);
    else if (hit?.layer.id === 'sp-stores') this.#tip(e.point.x, e.point.y, `<b>${esc(hit.properties.name || '점포')}</b>${esc(hit.properties.industry)}`);
    else if (hit?.layer.id === 'sp-stairs') this.#tip(e.point.x, e.point.y, '<b>계단</b>연속수치지형도 계단 면의 중심 · 보행 거리에는 반영하지 않음');
    else if (hit?.layer.id === 'sp-stops') this.#tip(e.point.x, e.point.y, `<b>${esc(hit.properties.name)} 정류장</b>가장 가까운 버스 정류장 · 노선 ${hit.properties.routes}개`);
    else if (hit) this.#tip(e.point.x, e.point.y, `<b>${esc(hit.properties.name)}역 출입구</b>가장 가까운 지하철 출입구`);
    const f = map.queryRenderedFeatures(e.point, { layers: ['sp-dong-fill'] })[0],
      id = f?.properties.id || null;
    if (id !== this.#hoverId) {
      this.#hoverId = id;
      map.getSource('sp-hover').setData(FC(id ? [g.byId.get(id)] : []));
    }
    const lens = !hit && !this.#hasResult && !!this.app.spotDist?.hover(e.lngLat.lng, e.lngLat.lat);
    if (!lens) this.app.spotDist?.leave();
    if (lens) this.#overlay.querySelector('.sp-tip').hidden = true;
    else if (!hit) {
      if (id) this.#tip(e.point.x, e.point.y, `<b>${esc(f.properties.gu)} · ${esc(f.properties.name)}</b>누르면 이 자리를 분석합니다`);
      else this.#overlay.querySelector('.sp-tip').hidden = true;
    }
  }
  // 지도 밖으로 마우스가 나갈 때
  #leave() {
    this.app.spotDist?.leave();
    this.#overlay.querySelector('.sp-tip').hidden = true;
    this.#hoverId = null;
    this.map.getSource('sp-hover')?.setData(FC([]));
  }

  // ── 이름표: 세 단계(부산 카드 → 구·군 카드 → 동네 이름표) ──
  refreshLabels() {
    if (this.#saved) this.#queueLabels();
  }
  // 이름표 다시 그리기 예약
  #queueLabels() {
    if (!this.#labelFrame) this.#labelFrame = requestAnimationFrame(() => this.#labels());
  }
  // 부산·구·군 카드 목록
  #cards(tier) {
    const g = this.#geometry(),
      card = (name, ids) => {
        const rs = ids.map(id => g.recs.get(id)).filter(Boolean);
        return { name, ids, lon: rs.reduce((s, r) => s + r.lon, 0) / rs.length, lat: rs.reduce((s, r) => s + r.lat, 0) / rs.length };
      };
    return tier === 'city' ? [card('부산', [...g.byId.keys()])] : g.gus.map(gu => card(gu, g.dongsOf[gu]));
  }
  // 지도 이름표 그리기(카드·동네 이름표·구·군 바탕 글씨)
  #labels() {
    this.#labelFrame = 0;
    if (!this.#saved) return;
    const box = this.#overlay.querySelector('.sp-labels'),
      map = this.map,
      g = this.#geometry(),
      z = map.getZoom(),
      tier = this.tier(z);
    const level = document.getElementById('zoomLevel');
    if (level && level.textContent !== TIER_TEXT[tier]) level.textContent = TIER_TEXT[tier];
    box.replaceChildren();
    const W = this.#overlay.clientWidth,
      H = this.#overlay.clientHeight,
      taken = [];
    for (const it of this.#similar || []) {
      const p = map.project([it.lng, it.lat]);
      taken.push({ left: p.x - 14, right: p.x + 14, top: p.y - 14, bottom: p.y + 14 });
    }
    const blocks = [...document.querySelectorAll('.spot-ui .sp-panel, #viewTabs, #mapTools, #startReturn')]
      .map(el => el.getBoundingClientRect())
      .filter(r => r.width && r.height);
    const origin = map.getContainer().getBoundingClientRect();
    const hit = (a, b) => a.left < b.right + 5 && a.right > b.left - 5 && a.top < b.bottom + 5 && a.bottom > b.top - 5;
    const free = rect =>
      rect.left >= 8 && rect.right <= W - 8 && rect.top >= 8 && rect.bottom <= H - 30 &&
      !taken.some(t => hit(rect, t)) &&
      !blocks.some(b => hit({ left: rect.left + origin.left, right: rect.right + origin.left, top: rect.top + origin.top, bottom: rect.bottom + origin.top }, b));
    const put = (el, x, y, spread) => {
      if (x < 15 || x > W - 15 || y < 15 || y > H - 15) return false;
      box.appendChild(el);
      const ew = el.offsetWidth,
        eh = el.offsetHeight,
        tries = spread
          ? [[0, 0], [0, -1], [0, 1], [-0.75, 0], [0.75, 0], [-0.75, -1], [0.75, -1], [-0.75, 1], [0.75, 1]].map(([a, b]) => [a * ew, eh / 2 + b * (eh + 4)])
          : [[0, -8]];
      for (const [dx, dy] of tries) {
        const top = y + dy - eh,
          rect = { left: x + dx - ew / 2, right: x + dx + ew / 2, top, bottom: top + eh };
        if (!free(rect)) continue;
        el.style.left = x + dx + 'px';
        el.style.top = top + 'px';
        el.style.setProperty('--stem-height', '8px');
        taken.push(rect);
        return true;
      }
      el.remove();
      return false;
    };
    if (tier === 'place' && !this.#hasResult)
      for (const c of this.#cards('district')) {
        const p = map.project([c.lon, c.lat]);
        if (p.x < -200 || p.y < -60 || p.x > W + 200 || p.y > H + 60) continue;
        const el = document.createElement('div');
        el.className = 'sp-guname' + (this.#gu && c.name !== this.#gu ? ' sp-dim' : '');
        el.setAttribute('aria-hidden', 'true');
        el.textContent = c.name;
        el.style.left = p.x + 'px';
        el.style.top = p.y + 'px';
        box.appendChild(el);
      }
    // 비슷한 자리 이름표
    for (const [i, it] of (this.#similar || []).entries()) {
      const p = map.project([it.lng, it.lat]);
      if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) continue;
      const el = document.createElement('div');
      el.className = 'sp-simlab';
      el.setAttribute('aria-hidden', 'true');
      el.textContent = `${i + 1}. ${it.district} ${it.name}`;
      el.style.transform = 'none';
      box.appendChild(el);
      // 이름표가 겹치면 오른쪽 → 왼쪽 → 위 → 아래 순으로 옮긴다
      const w = el.offsetWidth,
        h = el.offsetHeight,
        over = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
        spots = [[p.x + 16, p.y - h / 2], [p.x - 16 - w, p.y - h / 2], [p.x - w / 2, p.y - 16 - h], [p.x - w / 2, p.y + 16]].map(([l, t]) => ({ left: l, right: l + w, top: t, bottom: t + h })),
        rect = spots.find(r => !taken.some(t => over(r, t))) || spots[0];
      el.style.left = rect.left + 'px';
      el.style.top = rect.top + 'px';
      taken.push(rect);
    }
    if (tier !== 'place') {
      const cards = this.#cards(tier === 'city' ? 'district' : tier), // 부산 전체에서도 구·군 상자
        holds = c => (this.#gu && c.name === this.#gu) || (this.#selected && c.ids.includes(this.#selected)) || (this.#picked && c.ids.includes(this.#picked));
      for (const c of cards.sort((a, b) => holds(b) - holds(a) || b.ids.length - a.ids.length)) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'map-label area-label' + (holds(c) ? ' is-selected' : '') + (tier === 'district' && this.#gu && c.name !== this.#gu ? ' sp-dim' : '');
        const gcnt = this.app.spotDist?.countOfGu(c.name);
        el.classList.add('sp-gubox'); // 구·군 이름 상자(이름 · 개수)
        el.innerHTML = `<span>${esc(c.name)}</span>${gcnt == null ? '' : `<b class="sp-dcnt">${gcnt.toLocaleString('ko-KR')}곳</b>`}`;
        el.setAttribute('aria-label', `${c.name} 동네 ${c.ids.length}곳${gcnt == null ? '' : ` · ${this.app.spotDist.summary()?.label || ''} ${gcnt}곳`}. 누르면 확대`);
        el.title = `누르면 ${c.name}의 동네 이름표가 보이게 다가갑니다`;
        el.onclick = () => this.app.spot?.setDistrict(c.name);
        const p = map.project([c.lon, c.lat]);
        put(el, p.x, p.y, true);
      }
      return;
    }
    // 동네 이름표: 고른 동 → 분석한 자리의 동 → 고른 구·군의 동 → 나머지 순서로 자리를 준다
    const rank = id => (id === this.#picked) * 4 + (this.#hasResult && id === this.#selected) * 2 + (!!this.#gu && g.recs.get(id)?.district === this.#gu);
    for (const id of [...g.byId.keys()].sort((a, b) => rank(b) - rank(a))) {
      const r = g.recs.get(id),
        p = map.project([r.lon, r.lat]);
      if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) continue;
      const on = id === this.#picked || (this.#hasResult && id === this.#selected);
      if (z < PLACE_ZOOM && this.#gu && r.district !== this.#gu && !on) continue;
      if (this.#hasResult && !on) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'map-label' + (on ? ' is-selected' : '') + (this.#gu && r.district !== this.#gu ? ' sp-dim' : '');
      const cnt = this.app.spotDist?.countOf(id);
      el.innerHTML = `<span>${esc(r.name)}</span>${cnt == null ? '' : `<b class="sp-dcnt">${cnt.toLocaleString('ko-KR')}곳</b>`}`;
      el.setAttribute('aria-label', `${r.district} ${r.name}${cnt == null ? '' : ` ${this.app.spotDist.summary()?.label || ''} ${cnt}곳`}. 누르면 이 동네를 고름`);
      el.title = `${r.district} · 누르면 이 동네를 고릅니다`;
      el.onclick = () => this.app.spot?.pickDong(id);
      put(el, p.x, p.y, false);
    }
  }
}
