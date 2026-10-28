export function validLocation(point) {
  return Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 85;
}

export function geometryBounds(geometry) {
  if (!['Polygon', 'MultiPolygon'].includes(geometry?.type) || !Array.isArray(geometry.coordinates)) return null;
  const points = geometry.coordinates.flat(geometry.type === 'Polygon' ? 1 : 2).filter(validLocation);
  if (!points.length) return null;
  return [[Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1]))], [Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))]];
}

/** 닫힐 때 WebGL/관찰자를 정리한다. 인쇄에는 마지막으로 렌더한 지도를 복사한다. */
export class ReportMap {
  constructor(root, report, shapes) {
    this.entries = [];
    this.pending = new Set();
    for (const container of root.querySelectorAll('[data-report-map]')) {
      const record = report.records.find(r => String(r.id) === container.dataset.reportMap);
      const feature = shapes?.features?.find(f => String(f.properties.id) === String(record?.id));
      const bounds = geometryBounds(feature?.geometry);
      const point = record?.representative_location;
      const status = container.parentElement.querySelector('.report-map-status');
      if (!validLocation(point)) { status.textContent = '대표 좌표 미제공으로 지도를 표시할 수 없습니다.'; continue; }
      if (!globalThis.maplibregl?.Map) { status.textContent = '이 브라우저에서는 위치 지도를 표시할 수 없습니다.'; continue; }
      try {
        const map = new maplibregl.Map({
          container, center: point, zoom: 14, interactive: false, attributionControl: false,
          preserveDrawingBuffer: true,
          style: { version: 8, sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256 } },
            layers: [{ id: 'osm', source: 'osm', type: 'raster', paint: { 'raster-saturation': -0.8, 'raster-opacity': 0.75 } }] },
        });
        const entry = { map, container, status, image: container.parentElement.querySelector('.report-map-print') };
        this.entries.push(entry);
        map.on('load', () => {
          if (bounds) {
            map.addSource('region', { type: 'geojson', data: feature });
            map.addLayer({ id: 'region-fill', source: 'region', type: 'fill', paint: { 'fill-color': '#2f6fd6', 'fill-opacity': 0.18 } });
            map.addLayer({ id: 'region-line', source: 'region', type: 'line', paint: { 'line-color': '#2158a6', 'line-width': 2.5 } });
            map.fitBounds(bounds, { padding: 28, maxZoom: 15, duration: 0 });
          }
          map.addSource('location', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'Point', coordinates: point }, properties: {} } });
          map.addLayer({ id: 'location', source: 'location', type: 'circle', paint: { 'circle-radius': 6, 'circle-color': '#df654f', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
          status.textContent = bounds ? '파란 영역: 지역 경계 · 주황 점: 대표 위치' : '경계 미제공 · 주황 점: 대표 위치';
        });
        map.on('idle', () => this.#snapshot(entry));
        map.on('error', () => { status.textContent = '배경 지도를 불러오지 못했습니다. 제공된 경계·대표 위치를 표시합니다.'; });
        entry.observer = new ResizeObserver(() => {
          // 인쇄에서 캔버스가 숨겨질 때 0 크기 지도로 인쇄 이미지를 덮지 않는다.
          if (container.clientWidth && container.clientHeight) map.resize();
        });
        entry.observer.observe(container);
      } catch { status.textContent = '위치 지도를 불러오지 못했습니다.'; }
    }
    this.beforePrint = () => this.#snapshotAll();
    window.addEventListener('beforeprint', this.beforePrint);
  }
  #snapshot(entry) {
    if (!entry.map.loaded()) return;
    try { entry.image.src = entry.map.getCanvas().toDataURL('image/png'); entry.image.hidden = false; }
    catch { entry.status.textContent = '지도 인쇄 이미지를 준비하지 못했습니다.'; }
  }
  #snapshotAll() { this.entries.forEach(entry => this.#snapshot(entry)); }
  async preparePrint() {
    await Promise.all(this.entries.map(entry => new Promise(resolve => {
      if (entry.image.src) { resolve(); return; }
      const finish = () => { clearTimeout(timer); entry.map.off('idle', finish); this.pending.delete(finish); resolve(); };
      const timer = setTimeout(finish, 4000);
      this.pending.add(finish);
      entry.map.once('idle', finish);
    })));
    this.#snapshotAll();
  }
  destroy() {
    window.removeEventListener('beforeprint', this.beforePrint);
    for (const finish of this.pending) finish();
    for (const { map, observer } of this.entries) { observer?.disconnect(); map.remove(); }
    this.entries = [];
  }
}
