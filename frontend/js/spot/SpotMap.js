import { esc } from '../core/dom.js';
import { Component } from '../core/Component.js';

/* '이 자리 어때요?' 지도 그리기. spot.html 의 지도(this.app.mapView.map, SpotMapView 가 만듦)에 'sp-'로 시작하는 레이어를 더한다.
   배경지도(background·basemap) 말고 다른 레이어가 있으면 들어갈 때 숨기고 나갈 때 되돌린다(지금 페이지에는 없다). */

// 이웃한 구·군끼리 다른 색이 되도록 고르는 6색. 색은 구분용이고 값의 크고 작음이 아니다.
const PALETTE = ['#cfe0f3', '#f2dcc2', '#cfe8d6', '#ecd3e4', '#e6e2bd', '#cbe6ea'];
const SOURCES = ['sp-dongs', 'sp-gu', 'sp-hover', 'sp-dongsel', 'sp-range', 'sp-walk', 'sp-stores', 'sp-stairs', 'sp-stops', 'sp-exits', 'sp-pick', 'sp-similar'];
// 지도 출처 칸에 붙는 문구(그 레이어가 보이는 동안 붙는다). 가상 자료 화면에서도 계단 위치는 실제 값이라 그렇게 밝힌다.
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

/** 행정동을 구·군별로 묶어 보여 주는 지도와, 고른 자리의 반경·점포 표시. */
export class SpotMap extends Component {
  #saved = null;
  #layers = [];
  #geo = null;
  #gu = null;
  #onPick = null;
  #hasResult = false;
  #overlay = null;
  #labelFrame = 0;
  #hoverId = null;
  #handlers = null;
  #selected = null;
  #similar = [];
  #picked = null;

  get active() {
    return !!this.#saved;
  }
  get map() {
    return this.app.mapView.map;
  }
  /** 구·군 이름 목록(가나다순). */
  districts() {
    return this.#geometry().gus;
  }
  dongsOf(gu) {
    return this.#geometry().dongsOf[gu] || [];
  }
  colorOf(gu) {
    return this.#geometry().color[gu];
  }

  /** 분석 지도로 바꾼다. onPick(lng, lat) 은 지도를 누를 때 불린다. */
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
    // 기존 지도 여백(왼쪽 패널 자리)은 지우고 분석 화면 여백은 fit·flyTo 마다 따로 준다. 나갈 때 저장한 시점으로 되돌린다.
    map.jumpTo({ pitch: 0, bearing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 } });
    this.#addLayers();
    this.#overlay = document.createElement('div');
    this.#overlay.className = 'spot-map-overlay';
    this.#overlay.innerHTML = '<div class="sp-labels"></div><div class="sp-tip" hidden></div>';
    map.getContainer().appendChild(this.#overlay);
    this.#handlers = {
      click: e => this.#click(e),
      mousemove: e => this.#move(e),
      mouseout: () => this.#leave(),
      move: () => this.#queueLabels(),
    };
    for (const [name, fn] of Object.entries(this.#handlers)) map.on(name, fn);
    map.getCanvas().style.cursor = 'crosshair';
    this.fit();
    this.#queueLabels();
    return true;
  }
  /** 더한 것을 모두 지우고 기존 지도를 그대로 되돌린다. */
  exit() {
    if (!this.#saved) return;
    const map = this.map;
    for (const [name, fn] of Object.entries(this.#handlers)) map.off(name, fn);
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
    this.map.setFilter('sp-gu-focus', this.#guFilter());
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
  /** 동 목록(없으면 부산 전체)이 다 보이게 맞춘다. */
  fit(ids = null, maxZoom = 13.4) {
    this.#clearPadding();
    this.map.fitBounds(this.#bounds(ids), { padding: this.padding(), duration: 500, maxZoom });
  }
  /** 지금 확대 수준의 이름표 단계: 'city' | 'district' | 'place'. */
  tier(z = this.map.getZoom()) {
    return z >= this.#placeZoom() ? 'place' : z >= CITY_ZOOM ? 'district' : 'city';
  }
  // flyTo·fitBounds 에 준 여백은 지도에 남고 다음 계산에 더해진다. 매번 먼저 지운다(기존 MapLabels 와 같은 방식).
  #clearPadding() {
    this.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
  }
  #placeZoom() {
    return PLACE_ZOOM;
  }
  #bounds(ids) {
    const b = new maplibregl.LngLatBounds();
    for (const f of this.#geometry().dongs.features) if (!ids || ids.includes(f.properties.id)) for (const poly of f.geometry.coordinates) for (const p of poly[0]) b.extend(p);
    return b;
  }
  // 카드를 누르면 한 단계 다가간다(기존 지도 이름표와 같은 식). 부산 카드 → 구·군 카드가 보이는 수준, 구·군 카드 → 그 구·군 동네 이름표가 보이는 수준.
  // 동네를 고르면 그 동이 다 보이되 동네 이름표 단계 밖으로 나가지 않게 한다.
  #open(kind, ids) {
    this.#clearPadding();
    const map = this.map,
      b = this.#bounds(ids),
      padding = this.padding(),
      place = this.#placeZoom();
    const fit = map.cameraForBounds(b, { padding, maxZoom: kind === 'pick' ? 15 : 14 })?.zoom ?? place;
    const zoom = kind === 'city' ? Math.max(CITY_ZOOM + 0.4, Math.min(fit, place - 0.4)) : Math.max(fit, place + 0.1);
    map.flyTo({ center: b.getCenter(), zoom, padding, speed: 1.3 });
  }
  /** 오른쪽 패널·위쪽 막대를 피한 지도 여백. */
  padding() {
    return innerWidth <= 900
      ? { top: 70, right: 16, bottom: Math.round(innerHeight * 0.52), left: 16 }
      : { top: 90, right: 480, bottom: 40, left: 40 };
  }
  /** 분석 결과를 지도에 그린다. 결과가 없으면 지운다. */
  draw(R) {
    if (!this.#saved) return;
    const set = (id, data) => this.map.getSource(id).setData(data);
    this.#hasResult = !!(R && !R.error);
    this.map.setPaintProperty('sp-dong-fill', 'fill-opacity', this.#fillOpacity());
    if (!this.#hasResult) {
      for (const id of ['sp-range', 'sp-walk', 'sp-stores', 'sp-stairs', 'sp-stops', 'sp-exits', 'sp-pick', 'sp-dongsel']) set(id, FC([]));
      this.#queueLabels();
      return;
    }
    set('sp-pick', FC([{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [R.point.lng, R.point.lat] } }]));
    set('sp-range', FC(R.mode === 'walk' ? [] : [circle(R.point.lng, R.point.lat, R.radius)]));
    set('sp-walk', FC(R.reached.map(c => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: c } }))));
    set('sp-stops', FC(R.stop ? [{ type: 'Feature', properties: { name: R.stop.name, routes: R.stop.routes }, geometry: { type: 'Point', coordinates: [R.stop.lng, R.stop.lat] } }] : []));
    set('sp-stores', FC(R.points.map(p => ({ type: 'Feature', properties: { same: p.same ? 1 : 0, name: p.name, industry: p.industry }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } }))));
    // 계단(표시만): 반경 안 또는 걸어서 닿는 길 위 계단의 면 중심
    set('sp-stairs', FC((R.stairs?.points || []).map(c => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } }))));
    set('sp-exits', FC(R.exit ? [{ type: 'Feature', properties: { name: R.exit.name }, geometry: { type: 'Point', coordinates: [R.exit.lng, R.exit.lat] } }] : []));
    set('sp-dongsel', FC(this.#geometry().dongs.features.filter(f => f.properties.id === R.dong.id)));
    this.#selected = R.dong.id;
    this.#picked = null;
    this.#queueLabels();
  }
  /** '비슷한 자리' 번호 점을 찍는다(빈 목록이면 지운다). sel 번째(0부터)는 크게 강조한다. */
  drawSimilar(items, sel = -1) {
    if (!this.#saved) return;
    this.#similar = items;
    this.map.getSource('sp-similar')?.setData(FC(items.map((it, i) => ({ type: 'Feature', properties: { rank: i + 1, i, sel: i === sel ? 1 : 0, label: `${it.district} ${it.name}` }, geometry: { type: 'Point', coordinates: [it.lng, it.lat] } }))));
    this.#queueLabels();
  }
  /** 비슷한 자리 i 번째로 지도를 옮기고 강조한다(분석은 하지 않는다). */
  goSimilar(i) {
    const it = this.#similar[i];
    if (!it) return;
    this.drawSimilar(this.#similar, i);
    this.focus(it.lng, it.lat, 500, true);
  }
  /** 고른 자리로 다가간다. */
  /** 고른 자리로 다가간다. 지도를 눌러 고른 자리는 이미 보이는 곳이라 넓게 볼 때만 다가가고,
   *  목록(비슷한 자리 등)에서 고른 자리는 move=true 로 늘 그 자리를 가운데로 옮긴다. */
  focus(lng, lat, radius, move = false) {
    const z = this.map.getZoom(),
      target = radius > 700 ? 14 : 15;
    if (z >= 14 && !move) return;
    this.#clearPadding();
    this.map.flyTo({ center: [lng, lat], zoom: Math.max(z, target), padding: this.padding(), speed: 1.4 });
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
    // 구·군 경계선: 동 경계 선분 중 서로 다른 구에 속한 두 동이 같이 쓰는 선분과 한 동에만 속한 선분(해안·시 경계)만 모은다.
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
    const adj = new Map(gus.map(g => [g, new Set()]));
    for (const s of segs) if (s.gu.length === 2 && s.gu[0] !== s.gu[1]) adj.get(s.gu[0])?.add(s.gu[1]), adj.get(s.gu[1])?.add(s.gu[0]);
    const color = {};
    for (const g of [...gus].sort((a, b) => adj.get(b).size - adj.get(a).size)) {
      const used = new Set([...adj.get(g)].map(n => color[n]));
      color[g] = PALETTE.find(c => !used.has(c)) || PALETTE[0];
    }
    for (const f of features) f.properties.color = color[f.properties.gu] || PALETTE[0];
    const dongsOf = Object.fromEntries(gus.map(g => [g, features.filter(f => f.properties.gu === g).map(f => f.properties.id).sort((a, b) => recs.get(a).name.localeCompare(recs.get(b).name, 'ko'))]));
    this.#geo = {
      dongs: FC(features),
      lines: FC(segs.filter(s => s.gu.length === 1 || s.gu[0] !== s.gu[1]).map(s => ({ type: 'Feature', properties: { a: s.gu[0], b: s.gu[1] || s.gu[0] }, geometry: { type: 'LineString', coordinates: s.c } }))),
      gus, color, dongsOf, recs,
      byId: new Map(features.map(f => [f.properties.id, f])),
    };
    return this.#geo;
  }
  #guFilter() {
    return ['any', ['==', ['get', 'a'], this.#gu || '__'], ['==', ['get', 'b'], this.#gu || '__']];
  }
  // 분석 결과가 있으면 바탕색을 옅게 해 점포 점이 잘 보이게 한다. 구를 고르면 다른 구는 흐리게.
  // 지도 라이브러리는 확대 수준(zoom) 식을 맨 바깥 interpolate 에만 허용하므로, 구·군 고르기는 단계마다 case 로 넣는다.
  #fillOpacity() {
    const stops = this.#hasResult ? [[10, 0.45], [13, 0.25], [15, 0.14]] : [[10, 0.72], [13, 0.5], [15, 0.3]],
      at = v => (this.#gu ? ['case', ['==', ['get', 'gu'], this.#gu], v, 0.12] : v);
    return ['interpolate', ['linear'], ['zoom'], ...stops.flatMap(([z, v]) => [z, at(v)])];
  }
  #addLayers() {
    const map = this.map,
      g = this.#geometry(),
      add = layer => {
        map.addLayer(layer);
        this.#layers.push(layer.id);
      };
    map.addSource('sp-dongs', { type: 'geojson', data: g.dongs });
    map.addSource('sp-gu', { type: 'geojson', data: g.lines });
    const attribution = ATTRIBUTION(!!this.app.units?.isSample);
    for (const id of SOURCES.slice(2)) map.addSource(id, { type: 'geojson', data: FC([]), ...(attribution[id] ? { attribution: attribution[id] } : {}) });
    add({ id: 'sp-dong-fill', type: 'fill', source: 'sp-dongs', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': this.#fillOpacity() } });
    add({ id: 'sp-dong-line', type: 'line', source: 'sp-dongs', paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 12, 1.2, 15, 2.2], 'line-opacity': 0.95 } });
    add({ id: 'sp-gu-line', type: 'line', source: 'sp-gu', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#24364a', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.3, 12, 2.4, 15, 3.4], 'line-opacity': 0.8 } });
    add({ id: 'sp-gu-focus', type: 'line', source: 'sp-gu', filter: this.#guFilter(), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#245bb3', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2.6, 13, 4.6] } });
    add({ id: 'sp-hover', type: 'line', source: 'sp-hover', paint: { 'line-color': '#192a3a', 'line-width': 1.8 } });
    add({ id: 'sp-dongsel', type: 'line', source: 'sp-dongsel', paint: { 'line-color': '#192a3a', 'line-width': 2.2, 'line-dasharray': [3, 2] } });
    add({ id: 'sp-range-fill', type: 'fill', source: 'sp-range', paint: { 'fill-color': '#245bb3', 'fill-opacity': 0.08 } });
    add({ id: 'sp-range-line', type: 'line', source: 'sp-range', paint: { 'line-color': '#245bb3', 'line-width': 2.2 } });
    add({ id: 'sp-walk', type: 'line', source: 'sp-walk', paint: { 'line-color': '#245bb3', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1.5, 16, 4], 'line-opacity': 0.6 } });
    add({ id: 'sp-stores', type: 'circle', source: 'sp-stores', paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, ['case', ['==', ['get', 'same'], 1], 3.5, 1.6], 17, ['case', ['==', ['get', 'same'], 1], 7, 3.5]],
      'circle-color': ['case', ['==', ['get', 'same'], 1], '#d4572a', '#3f4f5e'],
      'circle-opacity': ['case', ['==', ['get', 'same'], 1], 0.95, 0.5],
      'circle-stroke-color': '#fff',
      'circle-stroke-width': ['case', ['==', ['get', 'same'], 1], 1, 0],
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
  }

  // ── 지도 조작 ──
  #click(e) {
    if (e.originalEvent?.target?.closest?.('.map-label')) return;
    // 비슷한 자리 점을 누르면 그 자리로 옮기고 목록에서 강조한다(바로 분석하지 않는다)
    const sim = this.map.getLayer('sp-similar') && this.map.queryRenderedFeatures(e.point, { layers: ['sp-similar'] })[0];
    if (sim) return void this.app.spot?.showSimilar(sim.properties.i);
    this.#onPick?.(e.lngLat.lng, e.lngLat.lat);
  }
  #tip(x, y, html) {
    const tip = this.#overlay.querySelector('.sp-tip');
    tip.innerHTML = html;
    tip.style.left = x + 14 + 'px';
    tip.style.top = y + 14 + 'px';
    tip.hidden = false;
  }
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
    if (!hit) {
      if (id) this.#tip(e.point.x, e.point.y, `<b>${esc(f.properties.gu)} · ${esc(f.properties.name)}</b>누르면 이 자리를 분석합니다`);
      else this.#overlay.querySelector('.sp-tip').hidden = true;
    }
  }
  #leave() {
    this.#overlay.querySelector('.sp-tip').hidden = true;
    this.#hoverId = null;
    this.map.getSource('sp-hover')?.setData(FC([]));
  }

  // ── 이름표: 기존 지도와 같은 세 단계(부산 카드 → 구·군 카드 → 동네 이름표), 같은 모양(map-label · area-label) ──
  #queueLabels() {
    if (!this.#labelFrame) this.#labelFrame = requestAnimationFrame(() => this.#labels());
  }
  #cards(tier) {
    const g = this.#geometry(),
      card = (name, ids) => {
        const rs = ids.map(id => g.recs.get(id)).filter(Boolean);
        return { name, ids, lon: rs.reduce((s, r) => s + r.lon, 0) / rs.length, lat: rs.reduce((s, r) => s + r.lat, 0) / rs.length };
      };
    // 카드 자리는 그 안 동네 대표점들의 가운데(기존 지도 카드와 같은 기준)
    return tier === 'city' ? [card('부산', [...g.byId.keys()])] : g.gus.map(gu => card(gu, g.dongsOf[gu]));
  }
  #labels() {
    this.#labelFrame = 0;
    if (!this.#saved) return;
    const box = this.#overlay.querySelector('.sp-labels'),
      map = this.map,
      g = this.#geometry(),
      z = map.getZoom(),
      tier = this.tier(z);
    // 지금 단계(시·구·군·동네)를 지도 도구의 +와 − 사이에 적는다
    const level = document.getElementById('zoomLevel');
    if (level && level.textContent !== TIER_TEXT[tier]) level.textContent = TIER_TEXT[tier];
    box.replaceChildren();
    const W = this.#overlay.clientWidth,
      H = this.#overlay.clientHeight,
      taken = [];
    // 비슷한 자리 점은 이름표가 덮지 않게 먼저 자리를 잡아 둔다(덮이면 점을 눌러도 이름표가 눌린다)
    for (const it of this.#similar || []) {
      const p = map.project([it.lng, it.lat]);
      taken.push({ left: p.x - 14, right: p.x + 14, top: p.y - 14, bottom: p.y + 14 });
    }
    // 패널·위쪽 막대·지도 도구에 가리는 자리는 피한다
    const blocks = [...document.querySelectorAll('.spot-ui .sp-panel, .spot-ui .sp-bar>*, #mapTools')]
      .map(el => el.getBoundingClientRect())
      .filter(r => r.width && r.height);
    const origin = map.getContainer().getBoundingClientRect();
    const hit = (a, b) => a.left < b.right + 5 && a.right > b.left - 5 && a.top < b.bottom + 5 && a.bottom > b.top - 5;
    const free = rect =>
      rect.left >= 8 && rect.right <= W - 8 && rect.top >= 8 && rect.bottom <= H - 30 &&
      !taken.some(t => hit(rect, t)) &&
      !blocks.some(b => hit({ left: rect.left + origin.left, right: rect.right + origin.left, top: rect.top + origin.top, bottom: rect.bottom + origin.top }, b));
    // el 을 (x, y) 위에 놓는다. 카드(spread)는 점 위에 얹고 겹치면 옆자리를 찾는다. 이름표는 점 바로 위(줄기 8px).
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
    if (tier !== 'place') {
      const cards = this.#cards(tier),
        holds = c => (this.#gu && c.name === this.#gu) || (this.#selected && c.ids.includes(this.#selected)) || (this.#picked && c.ids.includes(this.#picked));
      for (const c of cards.sort((a, b) => holds(b) - holds(a) || b.ids.length - a.ids.length)) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'map-label area-label' + (holds(c) ? ' is-selected' : '') + (tier === 'district' && this.#gu && c.name !== this.#gu ? ' sp-dim' : '');
        el.innerHTML = `<span>${esc(c.name)}<small>동네 ${c.ids.length}곳</small></span>`;
        el.setAttribute('aria-label', `${c.name} 동네 ${c.ids.length}곳. 누르면 확대`);
        el.title = tier === 'city' ? '누르면 구·군 카드가 보이게 다가갑니다' : `누르면 ${c.name}의 동네 이름표가 보이게 다가갑니다`;
        el.onclick = () => (tier === 'city' ? this.#open('city', null) : this.app.spot?.setDistrict(c.name));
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
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'map-label' + (on ? ' is-selected' : '') + (this.#gu && r.district !== this.#gu ? ' sp-dim' : '');
      el.innerHTML = `<span>${esc(r.name)}</span>`;
      el.setAttribute('aria-label', `${r.district} ${r.name}. 누르면 이 동네를 고름`);
      el.title = `${r.district} · 누르면 이 동네를 고릅니다`;
      el.onclick = () => this.app.spot?.pickDong(id);
      put(el, p.x, p.y, false);
    }
  }
}
