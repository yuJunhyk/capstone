import { $, esc } from '../core/dom.js';
import { Component } from '../core/Component.js';

// Only enlarge overview bars below the label visibility threshold.
const overviewScale = z => Math.min(4, Math.pow(2, Math.max(0, 12.2 - z)));

/** 지도(MapLibre): 경계·기둥·점 레이어를 만들고 화면 상태에 맞춰 다시 그린다. */
export class MapView extends Component {
  map;
  ready = false;
  columnHeights = new Map();
  clearTimer = 0;
  #columnWidthScale = 1;
  #columnResizeFrame = 0;
  focusPlace(fit = false) {
    const r = this.app.units.selected();
    if (!this.ready || !r) return;
    if (innerWidth <= 680) this.app.layout.setCollapsed(true);
    if (fit) {
      this.map.setPadding({
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
      });
      const bounds = new maplibregl.LngLatBounds();
      const extend = coordinates => {
        if (typeof coordinates[0] === 'number') bounds.extend(coordinates);
        else coordinates.forEach(extend);
      };
      extend(this.app.units.boundaries.features.find(f => f.properties.id === r.id).geometry.coordinates);
      this.map.fitBounds(bounds, {
        padding: {
          ...this.app.layout.mapPadding(),
          top: 160,
          bottom: 110,
        },
        maxZoom: 15.5,
        duration: 750,
      });
    } else
      this.map.flyTo({
        center: [r.lon, r.lat],
        zoom: 13.4,
        speed: 1.3,
        padding: this.app.layout.mapPadding(),
      });
  }
  #columnFeatures() {
    const max = this.app.units.maxValue(this.state.metric);
    this.#columnWidthScale = overviewScale(this.map ? this.map.getZoom() : 12.2);
    this.columnHeights = new Map();
    const result = this.app.sidebar
      .visibleRecords()
      .filter(r => Number.isFinite(r.values[this.state.metric]))
      .map(r => {
        const halfWidth = 40 * this.#columnWidthScale,
          dx = halfWidth / (111320 * Math.cos((r.lat * Math.PI) / 180)),
          dy = halfWidth / 111320;
        const ring = [
          [r.lon - dx, r.lat - dy],
          [r.lon + dx, r.lat - dy],
          [r.lon + dx, r.lat + dy],
          [r.lon - dx, r.lat + dy],
          [r.lon - dx, r.lat - dy],
        ];
        const height = (r.values[this.state.metric] / (max || 1)) * 1200 * this.state.height;
        this.columnHeights.set(r.id, height);
        return {
          type: 'Feature',
          id: Number(r.id),
          properties: {
            id: r.id,
            name: r.name,
            value: r.values[this.state.metric],
            ratio: r.values[this.state.metric] / (max || 1),
            radius:
              r.values[this.state.metric] === 0
                ? 4
                : Math.max(3, 22 * Math.sqrt(r.values[this.state.metric] / (max || 1))),
            height,
            selected: r.id === this.state.selected ? 1 : 0,
            pinned: this.state.pins.includes(r.id) ? 1 : 0,
            highlighted: this.state.highlights.includes(r.id) ? 1 : 0,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [ring],
          },
        };
      });
    return {
      type: 'FeatureCollection',
      features: result,
    };
  }
  #pointFeatures(polygons) {
    return {
      type: 'FeatureCollection',
      features: polygons.features.map(f => {
        const r = this.app.units.data.records.find(x => x.id === f.properties.id);
        return {
          ...f,
          geometry: {
            type: 'Point',
            coordinates: [r.lon, r.lat],
          },
        };
      }),
    };
  }
  update() {
    if (!this.ready) return;
    const f = this.#columnFeatures();
    this.map.getSource('commercial').setData(f);
    this.map.getSource('locations').setData(this.#pointFeatures(f));
    const ids = new Set(this.app.sidebar.visibleRecords().map(r => r.id));
    this.map.getSource('boundaries').setData({
      type: 'FeatureCollection',
      features: this.app.units.boundaries.features
        .filter(x => ids.has(x.properties.id))
        .map(x => ({
          ...x,
          properties: {
            ...x.properties,
            selected: x.properties.id === this.state.selected ? 1 : 0,
            ...(this.app.overlay?.areaProps(x.properties.id) || {}),
          },
        })),
    });
    for (const r of this.app.units.data.records) {
      const el = this.app.labels.elements.get(r.id);
      if (el) {
        el.innerHTML = `<span>${esc(r.name)}</span><b>${this.app.overlay?.label(r) ?? this.app.units.valueLabel(r, this.app.units.metric())}</b>`;
        el.classList.toggle('is-selected', r.id === this.state.selected);
        el.classList.toggle('is-highlighted', this.state.highlights.includes(r.id));
      }
    }
    this.app.labels.updateAreaCards();
    // 분석 기능(commercial-overlay.js)의 색 점·범례·버튼을 화면 상태에 맞춘다.
    this.app.overlay?.afterUpdate();
    this.map.triggerRepaint();
  }
  setMode(mode) {
    this.app.layout.signalMapChange();
    this.state.mode = mode;
    for (const key of ['3d', '2d']) $('view' + key).setAttribute('aria-pressed', String(mode === key));
    if (this.ready) {
      this.map.setLayoutProperty(
        'columns',
        'visibility',
        mode === '3d' && !this.state.layers.length ? 'visible' : 'none',
      );
      this.map.easeTo({
        pitch: mode === '3d' ? 48 : 0,
        bearing: mode === '3d' ? -12 : 0,
        duration: 600,
      });
      this.map.setPaintProperty('dots', 'circle-radius', mode === '3d' ? 4 : ['get', 'radius']);
    }
  }
  init() {
    const self = this;
    try {
      this.map = new maplibregl.Map({
        container: 'map',
        center: [129.075, 35.183],
        zoom: 10.85,
        pitch: 48,
        bearing: -12,
        attributionControl: false,
        style: {
          version: 8,
          sources: {
            osm: {
              type: 'raster',
              tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
              tileSize: 256,
              attribution:
                '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors',
            },
          },
          layers: [
            {
              id: 'background',
              type: 'background',
              paint: {
                'background-color': '#e8f0f2',
              },
            },
            {
              id: 'basemap',
              type: 'raster',
              source: 'osm',
              paint: {
                'raster-saturation': -0.8,
                'raster-opacity': 0.66,
              },
            },
          ],
        },
      });
      // 지도 출처 표시는 왼쪽 아래에 ⓘ 로 접어 둔다(누르면 펼쳐진다). 자리는 prototype.css 가 정한다.
      this.map.addControl(
        new maplibregl.AttributionControl({
          compact: true,
        }),
        'bottom-left',
      );
      // MapLibre 는 출처 글자가 채워질 때 한 번 펼쳐 보인다. 접힌 상태를 먼저 만들어 두면 펼치지 않는다.
      const attrib = this.map.getContainer().querySelector('.maplibregl-ctrl-attrib');
      attrib?.classList.add('maplibregl-compact');
      attrib?.setAttribute('open', '');
      this.map.on('resize', () =>
        this.map.setPadding({
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
        }),
      );
      this.map.on('error', e => {
        if (e.sourceId === 'osm') $('network').hidden = false;
      });
      this.map.on('load', () => {
        const f = this.#columnFeatures();
        this.map.addSource('commercial', {
          type: 'geojson',
          data: f,
        });
        this.map.addSource('locations', {
          type: 'geojson',
          data: this.#pointFeatures(f),
        });
        this.map.addSource('boundaries', {
          type: 'geojson',
          data: this.app.units.boundaries,
        });
        this.map.addLayer({
          id: 'boundary-fill',
          type: 'fill',
          source: 'boundaries',
          paint: {
            'fill-color': ['case', ['==', ['get', 'selected'], 1], '#c59451', '#3988a0'],
            'fill-opacity': [
              'interpolate',
              ['linear'],
              ['zoom'],
              11,
              ['case', ['==', ['get', 'selected'], 1], 0.22, 0.12],
              14,
              ['case', ['==', ['get', 'selected'], 1], 0.3, 0.22],
            ],
          },
        });
        this.map.addLayer({
          id: 'boundary-line',
          type: 'line',
          source: 'boundaries',
          paint: {
            'line-color': ['case', ['==', ['get', 'selected'], 1], '#8c591e', '#286980'],
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              11,
              ['case', ['==', ['get', 'selected'], 1], 2.8, 1.6],
              14,
              ['case', ['==', ['get', 'selected'], 1], 3.8, 2.5],
              17,
              ['case', ['==', ['get', 'selected'], 1], 4.2, 3],
            ],
            'line-opacity': 0.96,
          },
        });
        const color = ['interpolate', ['linear'], ['get', 'ratio'], 0, '#b5d9e2', 0.4, '#5097ae', 1, '#135378'];
        this.map.addLayer({
          id: 'columns',
          type: 'fill-extrusion',
          source: 'commercial',
          paint: {
            'fill-extrusion-color': ['case', ['==', ['get', 'selected'], 1], '#b07b3d', color],
            'fill-extrusion-height': [
              'interpolate',
              ['exponential', 0.5],
              ['zoom'],
              10.2,
              ['*', ['get', 'height'], 4],
              12.2,
              ['get', 'height'],
            ],
            'fill-extrusion-height-transition': {
              duration: 0,
            },
            'fill-extrusion-opacity': 0.95,
          },
        });
        this.map.addLayer({
          id: 'dots',
          type: 'circle',
          source: 'locations',
          paint: {
            'circle-radius': 4,
            'circle-color': color,
            'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 3, 1],
            'circle-stroke-color': ['case', ['==', ['get', 'selected'], 1], '#995e20', '#fff'],
          },
        });
        this.map.addLayer({
          id: 'pinned',
          type: 'circle',
          source: 'locations',
          filter: ['==', ['get', 'pinned'], 1],
          paint: {
            'circle-radius': 9,
            'circle-color': 'transparent',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#9d662c',
          },
        });
        this.map.addLayer({
          id: 'chat-highlights',
          type: 'circle',
          source: 'locations',
          filter: ['==', ['get', 'highlighted'], 1],
          paint: {
            'circle-radius': 16,
            'circle-color': 'transparent',
            'circle-stroke-width': 3,
            'circle-stroke-color': '#0b7f86',
          },
        });
        this.app.labels.rebuild();
        this.map.addLayer({
          id: 'label-projection',
          type: 'custom',
          renderingMode: '3d',
          render(_gl, options) {
            self.app.labels.draw(options.defaultProjectionData.mainMatrix);
          },
        });
        this.ready = true;
        this.setMode(this.state.mode);
        this.update();
        this.map.on('zoom', () => {
          if (this.#columnResizeFrame || Math.abs(overviewScale(this.map.getZoom()) - this.#columnWidthScale) < 0.001)
            return;
          this.#columnResizeFrame = requestAnimationFrame(() => {
            this.#columnResizeFrame = 0;
            this.map.getSource('commercial').setData(this.#columnFeatures());
          });
        });
        this.map.on('click', e => {
          clearTimeout(this.clearTimer);
          if (this.app.overlay?.mapClick(e)) return;
          const hit = this.map.queryRenderedFeatures(e.point, {
            layers: ['columns', 'dots', 'boundary-fill'],
          });
          if (hit.length) {
            this.app.detail.select(hit[0].properties.id);
            return;
          }
          // 상권·동네·기둥·점이 없는 빈 곳을 누르면 선택을 해제한다. 점포 위치 점 위에서는 그대로 둔다.
          // 두 번 눌러 확대할 때는 풀리지 않게 잠깐 기다렸다가 해제한다. 끌어서 지도를 옮길 때는 click 이 나지 않는다.
          if (
            this.state.selected == null ||
            (this.map.getLayer('store-points') &&
              this.map.queryRenderedFeatures(e.point, {
                layers: ['store-points'],
              }).length)
          )
            return;
          this.clearTimer = setTimeout((...args) => this.app.detail.clear(...args), 260);
        });
        this.map.on('dblclick', () => clearTimeout(this.clearTimer));
        for (const layer of ['columns', 'dots', 'boundary-fill']) {
          this.map.on('mouseenter', layer, () => (this.map.getCanvas().style.cursor = 'pointer'));
          this.map.on('mouseleave', layer, () => (this.map.getCanvas().style.cursor = ''));
        }
      });
    } catch (e) {
      $('mapFailure').hidden = false;
    }
  }
  start() {
    $('view3d').onclick = () => this.setMode('3d');
    $('view2d').onclick = () => this.setMode('2d');
    $('reset').onclick = () => {
      this.app.layout.openDrawer(null);
      if (this.ready)
        this.map.flyTo({
          center: [129.075, 35.19],
          zoom: 10.6,
          pitch: this.state.mode === '3d' ? 48 : 0,
          bearing: this.state.mode === '3d' ? -12 : 0,
          padding: this.app.layout.mapPadding(),
        });
    };
    $('height').oninput = () => {
      this.state.height = +$('height').value;
      $('heightText').textContent = this.state.height.toFixed(1) + '×';
      this.update();
    };
    $('basemap').onchange = () => {
      if (this.ready) this.map.setLayoutProperty('basemap', 'visibility', $('basemap').checked ? 'visible' : 'none');
      if (!$('basemap').checked) $('network').hidden = true;
    };
    $('zoomIn').onclick = () => this.ready && this.map.zoomIn();
    $('zoomOut').onclick = () => this.ready && this.map.zoomOut();
    $('boundaries').onchange = () => {
      if (this.ready)
        for (const id of ['boundary-fill', 'boundary-line'])
          this.map.setLayoutProperty(
            id,
            'visibility',
            $('boundaries').checked || this.state.layers.length ? 'visible' : 'none',
          );
    };
  }
}
