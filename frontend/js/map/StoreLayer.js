import { $, esc } from '../core/dom.js';
import { Component } from '../core/Component.js';

// 지도 경계(Polygon·MultiPolygon) 안에 점이 있는지. 구멍은 뺀다.
function insideShape(geometry, lon, lat) {
  const inRing = ring => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[i],
        [x2, y2] = ring[j];
      if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) inside = !inside;
    }
    return inside;
  };
  return (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates).some(
    rings => inRing(rings[0]) && !rings.slice(1).some(inRing),
  );
}

/** 점포 위치 점. 고른 동네(상권)의 점포만 그때 읽어 지도에 찍는다. */
export class StoreLayer extends Component {
  #cache = new Map();
  #request = 0;
  #load(id) {
    if (!this.#cache.has(id))
      this.#cache.set(
        id,
        fetch('/data/stores/' + id + '.json')
          .then(r => {
            if (!r.ok) throw Error(id);
            return r.json();
          })
          .then(data =>
            data.rows.map(([name, branch, industry_code, lon, lat, address]) => ({
              name: branch ? name + ' ' + branch : name,
              industry_code,
              lon,
              lat,
              address,
            })),
          )
          .catch(error => {
            this.#cache.delete(id);
            throw error;
          }),
      );
    return this.#cache.get(id);
  }
  // 상권 안 업소: 상권이 조금이라도 걸친 동네의 점포 위치를 읽어 상권 경계 안에 있는 것만 남긴다.
  async #inPlace(id) {
    const p = this.app.context.hotplace(id),
      shape = this.app.units.boundaries.features.find(f => f.properties.id === id)?.geometry;
    if (!p || !shape) return [];
    const code = this.app.context.industryChoice.startsWith('sbz:') ? this.app.context.industryChoice.slice(4) : null,
      name = code && this.app.context.hotplaces().industries.find(i => i.code === code)?.name;
    const rows = (await Promise.all(p.store_dongs.map((...args) => this.#load(...args)))).flat();
    return rows.filter(
      x => insideShape(shape, x.lon, x.lat) && (!name || this.app.context.industryName(x.industry_code) === name),
    );
  }
  // 점포 위치는 선택한 곳 것만 그때 읽는다. 고른 곳이 없으면 점을 지우고 켜고 끄는 칸을 잠근다.
  async render() {
    if (!$('storePoints')) return;
    const none = this.state.selected == null;
    if ($('storePoints').disabled !== none) $('storePoints').disabled = none;
    if (!this.app.mapView.ready || !this.app.context.data) return;
    const request = ++this.#request,
      codes = this.app.context.codesOf(this.app.context.industryChoice),
      hot = this.state.unit === 'hotplace',
      thing = hot ? '업소' : '점포';
    let points = [];
    if ($('storePoints').checked && !none) {
      $('storePointStatus').textContent = thing + ' 위치를 불러오는 중…';
      try {
        points = hot
          ? await this.#inPlace(this.state.selected)
          : (await this.#load(this.state.selected)).filter(p => !codes || codes.includes(p.industry_code));
      } catch {
        if (request === this.#request) $('storePointStatus').textContent = thing + ' 위치를 불러오지 못했습니다.';
        return;
      }
      if (request !== this.#request) return;
    }
    const geo = {
      type: 'FeatureCollection',
      features: points.map(p => ({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [p.lon, p.lat],
        },
        properties: {
          name: p.name,
          address: p.address,
          industry: this.app.context.industryName(p.industry_code),
        },
      })),
    };
    if (!this.app.mapView.map.getSource('store-points')) {
      this.app.mapView.map.addSource('store-points', {
        type: 'geojson',
        data: geo,
      });
      this.app.mapView.map.addLayer({
        id: 'store-points',
        type: 'circle',
        source: 'store-points',
        paint: {
          'circle-radius': 4,
          'circle-color': '#704f96',
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 1,
        },
      });
      this.app.mapView.map.on('click', 'store-points', e => {
        const p = e.features[0];
        new maplibregl.Popup()
          .setLngLat(p.geometry.coordinates)
          .setHTML(
            `<b>${esc(p.properties.name)}</b><p>${esc(p.properties.industry)}</p><p>${esc(p.properties.address)}</p><small>소상공인시장진흥공단 · 2026.06</small>`,
          )
          .addTo(this.app.mapView.map);
      });
    } else this.app.mapView.map.getSource('store-points').setData(geo);
    $('storePointStatus').textContent = none
      ? (hot ? '상권을' : '동네를') + ' 고르면 표시할 수 있습니다'
      : $('storePoints').checked
        ? `${hot ? '상권' : '동네'} 안 ${thing} ${points.length.toLocaleString()}개 표시`
        : thing + ' 위치 표시 꺼짐';
  }
  start() {
    $('storePoints').onchange = (...args) => this.render(...args);
  }
}
