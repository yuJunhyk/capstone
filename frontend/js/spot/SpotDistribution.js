import { esc } from '../core/dom.js';
import { Component } from '../core/Component.js';

/* 고른 구·군 안에서 고른 업종 점포가 어디에 얼마나 있는지 지도에 옅은 점 밀도(heatmap)로 보여 준다.
   좋고 나쁨(유리·불리)은 판단하지 않고 개수만 보인다.
   - 지도: 점 밀도 레이어(sp-dist-heat), 반경 원(sp-dist-lens-*)과 말풍선(.sp-lens)
   - 개수: 동 이름표 아래 그 동 안 점포 수(SpotMap 이름표가 countOf 로 읽음), 돋보기의 반경 안 개수(SpotAnalyzer.countNear)
   - 계산식·파라미터는 바꾸지 않는다. 점포 위치는 SpotAnalyzer 가 이미 읽는 점포 파일을 그대로 쓴다(storesIn).
   켜고 끄기·구·군·업종·반경은 SpotPanel 이 넘겨 준다(this.app.spotDist). */

const HEAT = 'sp-dist-heat',
  LENS = 'sp-dist-lens',
  SOURCES = ['sp-dist', LENS, 'sp-dist-walk', 'sp-dist-pick'],
  GU_FILL = 'sp-dist-gu-fill', 
  GU_LINE = 'sp-dist-gu-line',
  NO_GU = ['==', ['get', 'gu'], '__none__'],
  WALK = 'sp-dist-walk', // 걸어서 닿는 길 레이어
  PICK = 'sp-dist-pick', // 누른 자리 점·직선 원 레이어
  LAYERS = [HEAT, LENS + '-fill', LENS + '-line', GU_FILL, GU_LINE, WALK + '-case', WALK, PICK + '-ring', PICK];
// 분 고리 색
const RING_COLORS = ['#173f8f', '#3f78d6', '#9dbbea'];
// 고리 반경·걷는 분 계산
const ringsOf = r => [r / 3, (2 * r) / 3, r].map(v => Math.round(v / 10) * 10);
const minOf = m => Math.max(1, Math.round(m / ((5 * 1000) / 60)));
const ro = w => {
  const c = w.charCodeAt(w.length - 1) - 0xac00,
    j = c >= 0 && c <= 11171 ? c % 28 : 0;
  return w + (j && j !== 8 ? '으로' : '로');
};
// 점 밀도 지도 색·번짐
const HEAT_PAINT = {
  'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 9, 6, 12, 16, 15, 40],
  'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 9, 0.35, 12, 0.7],
  'heatmap-opacity': 0.7,
  'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(234,241,251,0)', 0.15, '#dbe7f8', 0.35, '#a9c6ee', 0.6, '#5f92dc', 0.85, '#2a62c4', 1, '#173f8f'],
};
// GeoJSON 묶음 만들기
const FC = features => ({ type: 'FeatureCollection', features });
// 위도 1도 거리(m)
const KY = 110950;
const fmtN = n => n.toLocaleString('ko-KR'),
  fmtR = r => (r < 1000 ? `${fmtN(r)}m` : `${+(r / 1000).toFixed(1)}km`);

// 업종 분포 보기(지도 점 밀도·동별 개수·마우스 돋보기).
export class SpotDistribution extends Component {
  #on = false;
  #paused = false;
  #gu = null;
  #ready = false; // 점포를 다 읽었는지
  #codes = [];
  #label = '';
  #radius = 500; // 돋보기 반경 = 조건 칸의 반경
  #points = []; // [{ lng, lat, dong }]
  #byDong = new Map(); // 동 코드 → 점포 수
  #seq = 0;
  #hoverSeq = 0;
  #frame = 0;
  #tip = null;
  #guCache = new Map(); // 업종(코드) → 구·군 → 점포 수(부산 전체를 읽었거나 옆 구에 올려 본 구·군)
  #mode = 'line'; // 거리 재는 방법
  #walkTimer = 0;
  #pick = null; // 누른 자리 { lng, lat, dong, radii, data, onAnalyze }
  #pickSeq = 0;
  #bar = null;

  // 고리 반경
  ringsOf(r) {
    return ringsOf(r);
  }
  // 걷는 분
  minOf(m) {
    return minOf(m);
  }
  // 업종 분포가 켜져 있는지
  get on() {
    return this.#on;
  }
  /** 지금 보여 주는 값 { gu, label, total, top: [{ id, n }], byGu: [{ gu, n }] }. 꺼져 있으면 null, 읽는 중이면 ready=false.
   *  gu 가 '' 이면 부산 전체. byGu 는 구·군별 개수(많은 순). */
  summary() {
    if (!this.#on || this.#gu == null) return null;
    const top = [...this.#byDong].map(([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n),
      byGu = [...this.#guCounts()].map(([gu, n]) => ({ gu, n })).sort((a, b) => b.n - a.n);
    return { gu: this.#gu, label: this.#label, ready: this.#ready, total: this.#points.length, top, byGu };
  }
  // 구·군 카드에 붙일 개수(부산 전체 범위)
  countOfGu(name) {
    if (!this.#on || this.#paused || this.#gu !== '' || !this.#ready) return null;
    return this.#guCounts().get(name) ?? null;
  }
  // 구·군별 개수 합치기
  #guCounts() {
    const rec = new Map(this.app.units.sources.dong.records.map(r => [r.id, r.district])),
      m = new Map();
    for (const [id, n] of this.#byDong) m.set(rec.get(id), (m.get(rec.get(id)) || 0) + n);
    return m;
  }
  // 동 이름표에 붙일 개수
  countOf(dongId) {
    if (!this.#on || this.#paused) return null;
    return this.#byDong.has(dongId) ? this.#byDong.get(dongId) : null;
  }

  /**
   * 켜거나 조건을 바꾼다. 구·군이 없으면 부산 전체를 그린다(처음엔 동 206곳 점포 파일을 읽느라 몇 초 걸림).
   * @param {{gu:string, codes:string[], label:string, radius:number, onProgress?:Function}} q
   * @returns {Promise<boolean>} 다 그렸으면 true(중간에 다른 조건이 오면 false)
   */
  async show(q) {
    const s = ++this.#seq;
    this.#on = true;
    if ((q.gu || '') !== this.#gu) this.unpick(); 
    this.#gu = q.gu || ''; // 빈 값 = 부산 전체
    this.#mode = q.mode === 'walk' ? 'walk' : 'line';
    this.#ready = false;
    this.#codes = q.codes || [];
    this.#label = q.label || '';
    this.#radius = q.radius || 500;
    this.#points = [];
    this.#byDong = new Map();
    this.#draw();
    if (!this.#codes.length) return true;
    const M = this.app.spotMap,
      ids = this.#gu ? M.dongsOf(this.#gu) : M.districts().flatMap(g => M.dongsOf(g)),
      pts = await this.app.spotAnalyzer.storesIn(ids, this.#codes, q.onProgress);
    if (s !== this.#seq || !this.#on) return false;
    this.#points = pts;
    for (const id of ids) this.#byDong.set(id, 0);
    for (const p of pts) this.#byDong.set(p.dong, (this.#byDong.get(p.dong) || 0) + 1);
    this.#ready = true;
    const cache = this.#cacheOf();
    for (const [g, n] of this.#guCounts()) if (!this.#gu || g === this.#gu) cache.set(g, n);
    this.#draw();
    if (this.#pick) this.pick(this.#pick.lng, this.#pick.lat, this.#pick.onAnalyze); 
    return s === this.#seq;
  }
  // 업종 분포 끄기(지도에서 지우기)
  off() {
    this.#seq++;
    this.#on = false;
    this.#ready = false;
    this.#points = [];
    this.#byDong = new Map();
    this.unpick(); 
    this.leave();
    const map = this.app.mapView?.map;
    if (map) {
      for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of SOURCES) if (map.getSource(id)) map.removeSource(id);
    }
    this.#tip?.remove();
    this.#tip = null;
    this.app.spotMap.refreshLabels?.();
  }
  // 경위도가 속한 구·군 이름(부산 밖이면 null).
  guAt(lng, lat) {
    const id = this.app.spotAnalyzer.dongAt(lng, lat);
    return (id && this.app.units.sources.dong.records.find(r => r.id === id)?.district) || null;
  }
  // 이미 센 구·군 개수
  guCountCached(gu) {
    return this.#cacheOf().get(gu) ?? null;
  }
  // 구·군 개수 세기(필요하면 점포 파일 읽기)
  async guCount(gu) {
    const cache = this.#cacheOf();
    if (cache.has(gu)) return cache.get(gu);
    const n = (await this.app.spotAnalyzer.storesIn(this.app.spotMap.dongsOf(gu), this.#codes)).length;
    cache.set(gu, n);
    return n;
  }
  // 업종별 구·군 개수 저장소
  #cacheOf() {
    const k = this.#codes.join(',');
    if (!this.#guCache.has(k)) this.#guCache.set(k, new Map());
    return this.#guCache.get(k);
  }
  // 돋보기 반경 바꾸기
  setRadius(r) {
    this.#radius = r || 500;
  }
  // 잠시 숨기기 / 다시 보이기
  pause(paused) {
    if (this.#paused === paused) return;
    this.#paused = paused;
    if (paused) this.leave();
    this.#draw();
  }

  /**
   * 지도 위 마우스: 그 자리 반경 원과 '반경 Nm 안 업종 N곳' 말풍선. SpotMap 의 mousemove 가 부른다.
   * @returns {boolean} 돋보기를 보였으면 true(그때 SpotMap 은 동 이름 말풍선을 띄우지 않는다)
   */
  hover(lng, lat) {
    const radius = this.#radius;
    if (!this.#on || this.#paused || !this.#ready || !this.#codes.length) return false;
    const map = this.app.mapView.map;
    if (!map.getSource(LENS)) return false;
    const dongId = this.app.spotAnalyzer.dongAt(lng, lat);
    if (!dongId) return false; // 부산 밖
    if (!this.#gu || !this.#byDong.has(dongId)) return this.#hoverGu(this.guAt(lng, lat), lng, lat);
    this.#showGu(null);
    if (this.#pick) {
      map.getSource(LENS).setData(FC([]));
      const t = this.#tipEl();
      t.hidden = false;
      t.innerHTML = '<small>누르면 이 자리로 옮겨 다시 셉니다</small>';
      this.#place(lng, lat);
      return true;
    }
    map.getSource(LENS).setData(FC([this.#circle(lng, lat, radius)]));
    const tip = this.#tipEl();
    tip.hidden = false;
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#walkTimer);
    const s = ++this.#hoverSeq;
    // 걸어서 돋보기
    if (this.#mode === 'walk') {
      const radii = ringsOf(radius),
        mins = radii.map(minOf);
      this.#setRoads([]);
      tip.innerHTML = `걸어서 ${mins[2]}분 안 ${esc(this.#label)}<b>…</b><small>잠시 멈추면 길을 따라 셉니다</small>`;
      this.#place(lng, lat);
      this.#walkTimer = setTimeout(async () => {
        const w = await this.app.spotAnalyzer.walkRings(lng, lat, radii, this.#codes).catch(() => null);
        if (s !== this.#hoverSeq || tip.hidden) return;
        if (!w?.walk) {
          tip.innerHTML = `걸어서 ${mins[2]}분 안 ${esc(this.#label)}<b>–</b><small>이 자리는 가까운 길에 붙일 수 없습니다</small>`;
          return this.#place(lng, lat);
        }
        this.#setRoads(w.roads);
        const g = w.rings;
        tip.innerHTML = `걸어서 ${mins[2]}분 안 ${esc(this.#label)}<b>${fmtN(g[2].walk)}곳</b><small>${mins[0]}분 ${fmtN(g[0].walk)} · ${mins[1]}분 ${fmtN(g[1].walk)} · 직선 ${fmtR(radius)} 안 ${fmtN(g[2].line)}곳</small><small>성인 남성 걸음 기준 · 누르면 이 자리 분석</small>`;
        this.#place(lng, lat);
      }, 250);
      return true;
    }
    this.#place(lng, lat);
    this.#frame = requestAnimationFrame(async () => {
      const n = await this.app.spotAnalyzer.countNear(lng, lat, radius, this.#codes).catch(() => null);
      if (s !== this.#hoverSeq || tip.hidden) return;
      // 안내 문구(길 따라)
      tip.innerHTML = `반경 ${radius.toLocaleString('ko-KR')}m 안 ${esc(this.#label)}<b>${n == null ? '–' : n.toLocaleString('ko-KR')}곳</b><small>직선거리 · 누르면 길 따라와 비교</small>`;
      this.#place(lng, lat);
    });
    return true;
  }

  // 누른 자리 비교: 지도 아래 띠(직선 · 길 따라 · 오르막 반영 표 + 분석 버튼)
  async pick(lng, lat, onAnalyze) {
    if (!this.#on || !this.#ready) return;
    const s = ++this.#pickSeq,
      dongId = this.app.spotAnalyzer.dongAt(lng, lat),
      radii = ringsOf(this.#radius);
    this.#pick = { lng, lat, dong: this.app.units.sources.dong.records.find(r => r.id === dongId)?.name || '', radii, data: null, onAnalyze };
    this.leave();
    this.#barEl().innerHTML = '<p class="sp-pick-busy">길을 따라 세는 중…</p>';
    this.#paintPick();
    this.#keepVisible(lng, lat);
    const A = this.app.spotAnalyzer,
      flat = await A.walkRings(lng, lat, radii, this.#codes, true, true).catch(() => null),
      slope = flat && (await A.walkRings(lng, lat, radii, this.#codes, true, false).catch(() => null));
    if (s !== this.#pickSeq || !this.#pick) return;
    this.#pick.data = flat && slope ? { walk: flat.walk && slope.walk, roads: slope.roads, rows: radii.map((r, i) => ({ r, line: flat.rings[i].line, flat: flat.rings[i].walk, slope: slope.rings[i].walk })) } : null;
    this.#barEl().innerHTML = this.#barHtml();
    this.#paintPick();
    this.#fitPick(lng, lat, radii[radii.length - 1]); 
  }

  #fitPick(lng, lat, r) {
    const map = this.app.mapView.map,
      cr = map.getCanvas().getBoundingClientRect(),
      band = this.#bar?.getBoundingClientRect(),
      pr = document.querySelector('.spot-ui .sp-panel')?.getBoundingClientRect(),
      left = innerWidth > 900 && pr?.width ? pr.right - cr.left : 0,
      top = 90,
      bottom = band?.height ? band.top - cr.top - 24 : cr.height - 250,
      h = bottom - top,
      w = cr.width - left - 120;
    if (h < 120 || w < 120) return this.#keepVisible(lng, lat);
    const px = (Math.min(h, w) / 2) * 0.92,
      zoom = Math.min(18, Math.log2((40075016.686 * Math.cos((lat * Math.PI) / 180) * px) / (512 * r))),
      cx = (left + cr.width - 60) / 2,
      cy = top + h / 2;
    map.easeTo({ center: [lng, lat], zoom, offset: [cx - cr.width / 2, cy - cr.height / 2], padding: { top: 0, right: 0, bottom: 0, left: 0 }, duration: 600 });
  }
  // 누른 자리 닫기
  unpick() {
    this.#pickSeq++;
    this.#pick = null;
    this.#bar?.remove();
    this.#bar = null;
    this.app.mapView?.map?.getSource(PICK)?.setData(FC([]));
    this.#setRoads([]);
  }
  // 띠 만들기(버튼 이벤트)
  #barEl() {
    if (this.#bar?.isConnected) return this.#bar;
    const host = this.app.mapView.map.getContainer().querySelector('.spot-map-overlay') || this.app.mapView.map.getContainer();
    const bar = (this.#bar = document.createElement('section'));
    bar.className = 'sp-pick';
    bar.setAttribute('aria-label', '누른 자리 직선·길 따라·오르막 반영 비교'); 
    bar.addEventListener('click', e => {
      const P = this.#pick;
      if (e.target.closest('[data-pick-close]')) return this.unpick(), this.app.spot?.setDistrict?.(''); // 다른 자리 → 부산 전체 지도
      if (P && e.target.closest('[data-pick-go]')) P.onAnalyze?.(P.lng, P.lat);
    });
    for (const t of ['mousedown', 'mouseup', 'mousemove', 'click', 'wheel', 'dblclick', 'touchstart', 'pointerdown']) bar.addEventListener(t, e => e.stopPropagation());
    host.appendChild(bar);
    const pr = document.querySelector('.spot-ui .sp-panel')?.getBoundingClientRect();
    if (innerWidth > 900 && pr?.width) bar.style.left = Math.round(pr.right - host.getBoundingClientRect().left + 16) + 'px';
    return bar;
  }
  // 띠 표(거리 | 직선 | 길 따라 | 오르막 반영)
  #barHtml() {
    const P = this.#pick,
      d = P.data,
      btn = `<div class="bt"><button type="button" class="sp-primary" data-pick-go>이 자리 분석하기</button><button type="button" class="sp-ghost" data-pick-close>다른 자리</button></div>`;
    if (!d) return `<p class="sp-pick-busy">이 자리를 세지 못했습니다. 다른 자리를 눌러 주세요.</p><div class="bt"><button type="button" class="sp-ghost" data-pick-close>닫기</button></div>`;
    const cell = n => (d.walk ? `<b>${fmtN(n)}</b>곳` : '–'),
      rows = d.rows.map((g, i) => `<tr><td><i style="background:${RING_COLORS[i]}"></i>${fmtR(g.r)}</td><td><b>${fmtN(g.line)}</b>곳</td><td>${cell(g.flat)}</td><td class="sl">${cell(g.slope)}</td></tr>`).join('');
    return `<div class="h"><b>누른 자리${P.dong ? ` · ${esc(P.dong)}` : ''}</b><span>주변 ${esc(this.#label)} 수<br>같은 거리를 세 방식으로</span></div>
      <table><thead><tr><th>거리</th><th>직선</th><th>길 따라</th><th>오르막 반영</th></tr></thead><tbody>${rows}</tbody></table>
      ${btn}
      <p class="n">${d.walk ? '직선 = 일직선(점선 원) · 길 따라 = 실제 길로 잰 거리 · 오르막 반영 = 길 따라에 오르막 10m마다 평지 약 83m를 더해 잰 거리(성인 남성 기준 임시 환산). 색칠한 길은 오르막 반영 기준입니다.' : '이 자리는 가까운 길에 붙일 수 없어 직선만 셉니다.'}</p>`;
  }
  // 누른 자리 점·직선 원 세 개·닿는 길 그리기
  #paintPick() {
    const map = this.app.mapView?.map,
      P = this.#pick;
    if (!map?.getSource(PICK) || !P) return;
    const d = P.data;
    map.getSource(PICK).setData(FC([{ type: 'Feature', properties: { k: 'pt' }, geometry: { type: 'Point', coordinates: [P.lng, P.lat] } }, ...(d ? P.radii.map((r, i) => ({ ...this.#circle(P.lng, P.lat, r), properties: { k: 'ring', i } })) : [])]));
    this.#setRoads(d?.walk ? d.roads : []);
  }
  // 누른 자리가 띠·패널에 가리지 않게 지도 옮기기
  #keepVisible(lng, lat) {
    const map = this.app.mapView.map,
      c = map.getCanvas(),
      pad = this.app.spotMap.padding?.() || { left: 0, top: 0 },
      q = map.project([lng, lat]),
      tx = (pad.left + c.clientWidth) / 2,
      ty = Math.max(120, (c.clientHeight - 230) / 2);
    if (Math.abs(q.x - tx) > 40 || Math.abs(q.y - ty) > 40) map.panBy([q.x - tx, q.y - ty], { duration: 500 });
  }

  // 걸어서 닿는 길 그리기
  #setRoads(roads) {
    const map = this.app.mapView?.map;
    if (!map?.getSource(WALK)) return;
    map.getSource(WALK).setData(FC(roads.map(([a, b, i]) => ({ type: 'Feature', properties: { b: i }, geometry: { type: 'LineString', coordinates: [a, b] } }))));
    if (map.getLayer(HEAT)) map.setPaintProperty(HEAT, 'heatmap-opacity', roads.length ? 0.38 : HEAT_PAINT['heatmap-opacity']);
  }

  // 돋보기·구·군 강조 지우기
  leave() {
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#walkTimer);
    this.#hoverSeq++;
    if (!this.#pick) this.#setRoads([]); // 걸어서 길 지우기
    if (this.#tip) this.#tip.hidden = true;
    this.app.mapView?.map?.getSource(LENS)?.setData(FC([]));
    this.#showGu(null);
  }
  // 구·군에 마우스를 올렸을 때(경계 강조·개수 말풍선)
  #hoverGu(gu, lng, lat) {
    if (!gu) return false;
    this.app.mapView.map.getSource(LENS).setData(FC([]));
    clearTimeout(this.#walkTimer);
    if (!this.#pick) this.#setRoads([]);
    this.#showGu(gu);
    const tip = this.#tipEl(),
      act = this.#gu ? `누르면 ${ro(gu)} 옮기기` : `누르면 ${gu} 보기`,
      paint = n => (tip.innerHTML = `${esc(gu)} ${esc(this.#label)}<b>${n == null ? '세는 중…' : n.toLocaleString('ko-KR') + '곳'}</b><small>${act}</small>`);
    tip.hidden = false;
    const known = this.guCountCached(gu);
    paint(known);
    this.#place(lng, lat);
    cancelAnimationFrame(this.#frame);
    if (known == null) {
      const s = ++this.#hoverSeq;
      this.guCount(gu)
        .then(n => s === this.#hoverSeq && !tip.hidden && (paint(n), this.#place(lng, lat)))
        .catch(() => {});
    }
    return true;
  }
  // 구·군 경계 강조
  #showGu(gu) {
    const map = this.app.mapView?.map;
    if (!map?.getLayer(GU_FILL) || this.#hoverGuName === gu) return;
    this.#hoverGuName = gu;
    map.setFilter(GU_FILL, gu ? ['==', ['get', 'gu'], gu] : NO_GU);
    map.setFilter(GU_LINE, gu ? ['any', ['==', ['get', 'a'], gu], ['==', ['get', 'b'], gu]] : ['==', ['get', 'a'], '__none__']);
  }
  #hoverGuName = null;

  // ── 지도 ──
  #draw() {
    const map = this.app.mapView.map;
    if (!this.#on) return;
    if (!map.getSource('sp-dist')) {
      const under = id => (map.getLayer(id) ? id : undefined);
      map.addSource('sp-dist', { type: 'geojson', data: FC([]) });
      map.addSource(LENS, { type: 'geojson', data: FC([]) });
      map.addLayer({ id: HEAT, type: 'heatmap', source: 'sp-dist', paint: HEAT_PAINT }, under('sp-gu-casing'));
      map.addLayer({ id: LENS + '-fill', type: 'fill', source: LENS, paint: { 'fill-color': '#1d2733', 'fill-opacity': 0.06 } }, under('sp-stores'));
      map.addLayer({ id: LENS + '-line', type: 'line', source: LENS, paint: { 'line-color': '#1d2733', 'line-width': 1.6, 'line-dasharray': [2, 2] } }, under('sp-stores'));
      if (map.getSource('sp-dongs')) map.addLayer({ id: GU_FILL, type: 'fill', source: 'sp-dongs', filter: NO_GU, paint: { 'fill-color': '#2563eb', 'fill-opacity': 0.1 } }, under('sp-gu-casing'));
      if (map.getSource('sp-gu')) map.addLayer({ id: GU_LINE, type: 'line', source: 'sp-gu', filter: ['==', ['get', 'a'], '__none__'], paint: { 'line-color': '#2563eb', 'line-width': 3 } }, under('sp-stores'));
      // 걸어서 길 레이어
      map.addSource(WALK, { type: 'geojson', data: FC([]) });
      const lay = { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['-', 3, ['get', 'b']] };
      map.addLayer({ id: WALK + '-case', type: 'line', source: WALK, layout: lay, paint: { 'line-color': '#fff', 'line-width': 6, 'line-opacity': 0.9 } }, under('sp-stores'));
      map.addLayer({ id: WALK, type: 'line', source: WALK, layout: lay, paint: { 'line-color': ['match', ['get', 'b'], 0, RING_COLORS[0], 1, RING_COLORS[1], RING_COLORS[2]], 'line-width': ['match', ['get', 'b'], 0, 4, 1, 3.4, 2.8] } }, under('sp-stores'));
      // 누른 자리 점·직선 원 레이어
      map.addSource(PICK, { type: 'geojson', data: FC([]) });
      map.addLayer({ id: PICK + '-ring', type: 'line', source: PICK, filter: ['==', ['get', 'k'], 'ring'], paint: { 'line-color': ['match', ['get', 'i'], 0, RING_COLORS[0], 1, RING_COLORS[1], '#7c9cc9'], 'line-width': 1.4, 'line-dasharray': [3, 3] } }, under('sp-stores')); 
      map.addLayer({ id: PICK, type: 'circle', source: PICK, filter: ['==', ['get', 'k'], 'pt'], paint: { 'circle-radius': 8, 'circle-color': '#c2410c', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
      this.#hoverGuName = null;
    }
    map.getSource('sp-dist').setData(FC(this.#points.map(p => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } }))));
    map.setLayoutProperty(HEAT, 'visibility', this.#paused ? 'none' : 'visible');
    // 걸어서 모드 돋보기 원
    map.setPaintProperty(LENS + '-fill', 'fill-opacity', this.#mode === 'walk' ? 0 : 0.06);
    for (const id of [WALK + '-case', WALK]) map.setLayoutProperty(id, 'visibility', this.#paused ? 'none' : 'visible');
    this.app.spotMap.refreshLabels?.();
  }
  // 반경 원(경위도). 계산 쪽과 같은 평면 근사(경도 1도 = 111,320m × cos 위도)
  #circle(lng, lat, r) {
    const kx = 111320 * Math.cos((lat * Math.PI) / 180),
      ring = [];
    for (let a = 0; a <= 64; a++) {
      const t = (a / 64) * 2 * Math.PI;
      ring.push([lng + (r * Math.cos(t)) / kx, lat + (r * Math.sin(t)) / KY]);
    }
    return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
  }
  // 말풍선 만들기
  #tipEl() {
    if (this.#tip?.isConnected) return this.#tip;
    const host = this.app.mapView.map.getContainer().querySelector('.spot-map-overlay') || this.app.mapView.map.getContainer();
    this.#tip = document.createElement('div');
    this.#tip.className = 'sp-lens';
    this.#tip.setAttribute('aria-live', 'polite');
    this.#tip.textContent = '세는 중…';
    host.appendChild(this.#tip);
    return this.#tip;
  }
  // 말풍선 위치
  #place(lng, lat) {
    const tip = this.#tip,
      q = this.app.mapView.map.project([lng, lat]),
      W = tip.parentElement.clientWidth,
      right = q.x + 18 + tip.offsetWidth > W - 12;
    tip.style.left = (right ? q.x - 18 - tip.offsetWidth : q.x + 18) + 'px';
    tip.style.top = Math.max(8, q.y - 18 - tip.offsetHeight) + 'px';
  }
}
