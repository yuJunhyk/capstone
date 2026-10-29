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
            unit: this.state.unit,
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
  /** 상권·동네 이름표가 보이는 확대 수준인지(그 아래는 구·군·부산 카드 단계). 분석 색칠 중에는 기준이 11.5 로 낮다. */
  dongTier() {
    return this.map.getZoom() >= (this.state.layers.length ? 11.5 : 12.2);
  }
  /**
   * 경계 레이어를 확대 수준·분석 색칠·'경계 표시'에 맞춰 켜고 끈다.
   * 분석 색칠 중에는 부산 전체·구·군 단계에서도 동네 면을 칠하고, 구·군 경계를 굵고 짙게 얹어 어디인지 알아보게 한다.
   * 구·군 채움(마우스 올리기·누르기용)은 카드 단계에서만 켠다.
   */
  syncBoundaries() {
    if (!this.map.getLayer('boundary-fill')) return;
    const coloring = this.state.layers.length > 0,
      dong = this.dongTier(),
      show = (id, on) => this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    for (const id of ['boundary-fill', 'boundary-line']) show(id, coloring || (dong && $('boundaries').checked));
    for (const id of ['district-boundary-fill', 'district-hover-fill', 'district-hover-line']) show(id, !dong);
    show('district-boundary-line', coloring || !dong);
    this.map.setPaintProperty('district-boundary-line', 'line-color', coloring ? '#12303d' : '#8b9da5');
    this.map.setPaintProperty('district-boundary-line', 'line-opacity', coloring ? 0.9 : 0.7);
    this.map.setPaintProperty(
      'district-boundary-line',
      'line-width',
      coloring ? ['interpolate', ['linear'], ['zoom'], 10, 1.4, 12, 2.2, 15, 3] : ['interpolate', ['linear'], ['zoom'], 10, 0.6, 12, 0.9, 15, 1.2],
    );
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
      // 지도 출처는 왼쪽 아래에 작은 글자로 늘 보이게 둔다. 접거나 가리면 안 된다(OSM 공식 타일 서버 정책,
      // https://operations.osmfoundation.org/policies/tiles/). 자리와 글자 모양은 prototype.css 가 정한다.
      this.map.addControl(
        new maplibregl.AttributionControl({
          compact: false,
        }),
        'bottom-left',
      );
      // 아래 안내 문구는 출처 글자 바로 오른쪽에서 시작한다. 출처 글자 폭을 --attrib-w 로 넘긴다.
      const attrib = this.map.getContainer().querySelector('.maplibregl-ctrl-attrib');
      if (attrib && window.ResizeObserver)
        new ResizeObserver(() =>
          document.body.style.setProperty('--attrib-w', attrib.offsetWidth + 'px'),
        ).observe(attrib);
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
        this.map.addSource('district-boundaries', {
          type: 'geojson',
          data: this.app.units.districts,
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
              ['case', ['==', ['get', 'unit'], 'hotplace'],
                ['case', ['==', ['get', 'selected'], 1], 0.30, 0.18],
                ['case', ['==', ['get', 'selected'], 1], 0.18, 0]],
              14,
              ['case', ['==', ['get', 'unit'], 'hotplace'],
                ['case', ['==', ['get', 'selected'], 1], 0.34, 0.22],
                ['case', ['==', ['get', 'selected'], 1], 0.18, 0]],
            ],
          },
        });
        this.map.addLayer({
          id: 'boundary-line',
          type: 'line',
          source: 'boundaries',
          paint: {
            'line-color': ['case', ['==', ['get', 'selected'], 1], '#8c591e',
              ['==', ['get', 'unit'], 'hotplace'], '#1f6178', '#286980'],
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              11,
              ['case', ['==', ['get', 'unit'], 'hotplace'],
                ['case', ['==', ['get', 'selected'], 1], 2.8, 1.6],
                ['case', ['==', ['get', 'selected'], 1], 1.5, 0.45]],
              14,
              ['case', ['==', ['get', 'unit'], 'hotplace'],
                ['case', ['==', ['get', 'selected'], 1], 3.8, 2.5],
                ['case', ['==', ['get', 'selected'], 1], 2.0, 0.7]],
              17,
              ['case', ['==', ['get', 'unit'], 'hotplace'],
                ['case', ['==', ['get', 'selected'], 1], 4.2, 3],
                ['case', ['==', ['get', 'selected'], 1], 2.5, 0.9]],
            ],
            'line-opacity': ['case', ['==', ['get', 'unit'], 'hotplace'], 0.96, 0.8],
          },
        });
        this.map.addLayer({
          id: 'boundary-hover-fill',
          type: 'fill',
          source: 'boundaries',
          filter: ['==', ['get', 'id'], ''],
          paint: {
            'fill-color': '#3B82F6',
            'fill-opacity': 0.24,
          },
        });

        this.map.addLayer({
          id: 'boundary-hover-line',
          type: 'line',
          source: 'boundaries',
          filter: ['==', ['get', 'id'], ''],
          paint: {
            'line-color': '#2563EB',
            'line-opacity': 1,
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10, 2,
              12, 3,
              15, 4
            ],
          },
        });
        // 구군 영역: 마우스 이벤트를 감지하기 위한 투명에 가까운 채움
        this.map.addLayer({
          id: 'district-boundary-fill',
          type: 'fill',
          source: 'district-boundaries',
          paint: {
            'fill-color': '#3B82F6',
            'fill-opacity': 0.01,
          },
        });

        // 마우스를 올린 구군의 채움 강조
        this.map.addLayer({
          id: 'district-hover-fill',
          type: 'fill',
          source: 'district-boundaries',
          filter: ['==', ['get', 'name'], ''],
          paint: {
            'fill-color': '#3B82F6',
            'fill-opacity': 0.24,
          },
        });
        this.map.addLayer({
          id: 'district-boundary-line',
          type: 'line',
          source: 'district-boundaries',
          paint: {
            'line-color': '#8b9da5',
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10, 0.6,
              12, 0.9,
              15, 1.2,
            ],
            'line-opacity': 0.7,
          },
        });
        
        // 마우스를 올린 구군의 경계선 강조
        this.map.addLayer({
          id: 'district-hover-line',
          type: 'line',
          source: 'district-boundaries',
          filter: ['==', ['get', 'name'], ''],
          paint: {
            'line-color': '#2563EB',
            'line-opacity': 1,
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10, 2.5,
              12, 3.5,
              14, 4.5,
            ],
          },
        });

        // 구군 마우스 오버 및 클릭
        let hoveredDistrictName = null;
        let districtPopup = null;

        const clearDistrictHover = () => {
          hoveredDistrictName = null;

          this.map.setFilter('district-hover-fill', [
            '==', ['get', 'name'], ''
          ]);

          this.map.setFilter('district-hover-line', [
            '==', ['get', 'name'], ''
          ]);

          this.map.getCanvas().style.cursor = '';

          if (districtPopup) {
            districtPopup.remove();
            districtPopup = null;
          }
        };

        this.map.on('mousemove', 'district-boundary-fill', (e) => {
          // 구군 레이어가 숨겨진 확대 상태에서는 처리하지 않음
          if (this.dongTier()) {
            clearDistrictHover();
            return;
          }

          const feature = e.features?.[0];
          const name = feature?.properties?.name;

          if (!name) return;

          this.map.getCanvas().style.cursor = 'pointer';

          if (hoveredDistrictName === name) {
            if (districtPopup) {
              districtPopup.setLngLat(e.lngLat);
            }
            return;
          }

          hoveredDistrictName = name;

          this.map.setFilter('district-hover-fill', [
            '==', ['get', 'name'], name
          ]);

          this.map.setFilter('district-hover-line', [
            '==', ['get', 'name'], name
          ]);

          if (districtPopup) districtPopup.remove();

          districtPopup = new maplibregl.Popup({
            closeButton: false,
            closeOnClick: false,
            offset: 12,
            className: 'dong-hover-popup',
          })
            .setLngLat(e.lngLat)
            .setText(name)
            .addTo(this.map);
        });

        this.map.on('mouseleave', 'district-boundary-fill', () => {
          clearDistrictHover();
        });

        this.map.on('click', 'district-boundary-fill', (e) => {
          if (this.dongTier()) {
            return;
          }

          const feature = e.features?.[0];
          if (!feature?.geometry) return;

          // Polygon과 MultiPolygon 모두 처리
          const bounds = new maplibregl.LngLatBounds();

          const extendBounds = (coordinates) => {
            if (
              Array.isArray(coordinates) &&
              typeof coordinates[0] === 'number'
            ) {
              bounds.extend(coordinates);
            } else if (Array.isArray(coordinates)) {
              coordinates.forEach(extendBounds);
            }
          };

          extendBounds(feature.geometry.coordinates);

          if (!bounds.isEmpty()) {
            clearDistrictHover();

            this.map.fitBounds(bounds, {
              padding: 70,
              maxZoom: 13,
              duration: 900,
            });
          }
        });

        this.map.on('zoom', () => this.syncBoundaries());
        this.syncBoundaries();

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
            layers: this.dongTier() ? ['columns', 'dots', 'boundary-fill'] : ['columns', 'dots'],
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
        
        let hoveredDongId = null;
        let dongPopup = null;

        this.map.on('mousemove', 'boundary-fill', e => {
          const feature = e.features?.[0];
          // 구·군 카드 단계에서는 색칠만 보이고, 마우스 올리기는 구·군 쪽이 맡는다.
          if (!feature || !this.dongTier()) return;

          const id = feature.properties.id;

          if (hoveredDongId !== id) {
            hoveredDongId = id;

            this.map.setFilter('boundary-hover-fill', [
              '==', ['get', 'id'], id
            ]);

            this.map.setFilter('boundary-hover-line', [
              '==', ['get', 'id'], id
            ]);
          }

          const record = this.app.units.data.records.find(
            r => String(r.id) === String(id)
          );

          const name = record?.name || feature.properties.name || '행정동';

          if (!dongPopup) {
            dongPopup = new maplibregl.Popup({
              closeButton: false,
              closeOnClick: false,
              offset: 14,
              maxWidth: '220px',
              className: 'dong-hover-popup',
            });
          }

          // 색칠 중에는 이름표에 값을 적지 않으므로 값을 여기서 보여 준다.
          const value = record && this.app.overlay?.label(record);
          dongPopup
            .setLngLat(e.lngLat)
            .setHTML(`<strong>${esc(name)}</strong>${value ? `<br>${esc(value)}` : ''}`)
            .addTo(this.map);
        });

        this.map.on('mouseleave', 'boundary-fill', () => {
          hoveredDongId = null;

          this.map.setFilter('boundary-hover-fill', [
            '==', ['get', 'id'], ''
          ]);

          this.map.setFilter('boundary-hover-line', [
            '==', ['get', 'id'], ''
          ]);

          dongPopup?.remove();
        });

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
    $('boundaries').onchange = () => this.ready && this.syncBoundaries();
  }
}
