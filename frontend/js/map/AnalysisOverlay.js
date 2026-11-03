import { $, esc } from '../core/dom.js';
import { Component } from '../core/Component.js';
import { NO_VALUE_COLOR } from './layers/AnalysisLayer.js';
import { AreaIndex } from './layers/AreaIndex.js';
import { NumericLayer, EXTRUDE_MAX_M } from './layers/NumericLayer.js';
import { VisitLayer, TIME_HTML } from './layers/VisitLayer.js';
import { SlopeLayer } from './layers/SlopeLayer.js';
import { StationLayer } from './layers/StationLayer.js';
import { AccessLayer } from './layers/AccessLayer.js';
import { BusParkingLayer } from './layers/BusParkingLayer.js';
import { TypeLayer } from './layers/TypeLayer.js';
import { RhythmLayer } from './layers/RhythmLayer.js';

const pinColors = ['#f04e6a', '#2869de', '#15988e'];

const emptyPoints = {
  type: 'FeatureCollection',
  features: [],
};

/** 숫자 기능의 보기 방식(state.vizMode): '3d'(동네 면을 값만큼 세움) · 'fill'(5단계 색칠) */
const VIZ_MODES = ['3d', 'fill'];
/** 3D 로 볼 때 지도 기울기 */
const EXTRUDE_PITCH = 50;
/** 3D 높이를 확대에 따라 줄이는 구간: 이 확대 이하에서는 제 높이, EXTRUDE_LOW_ZOOM 이상에서는 EXTRUDE_LOW_SCALE 배 */
const EXTRUDE_FULL_ZOOM = 10.85;
const EXTRUDE_LOW_ZOOM = 13;
const EXTRUDE_LOW_SCALE = 0.14;

const setText = (el, text) => {
  if (el && el.textContent !== text) el.textContent = text;
};

/**
 * 분석 색칠: 분석 화면(왼쪽 패널)의 스위치로 동네 면을 색칠하고, 분석 화면이 닫혀 있을 때는 지도 위에 범례와 시간 막대를 띄운다.
 *
 * 색칠 기능은 한 번에 하나만 켜진다(state.layers 는 길이 0 또는 1).
 * 기능마다 다른 것(값·색·범례·설명)은 layers/ 의 기능 클래스가 갖고 있고, 이 클래스는 켜고 끄기, 지도 칠하기,
 * 분석 화면과 범례 카드 그리기를 맡는다. 상태는 AppState(layers·classPick·hour·slopeKind·busKind·vizMode·slopeOn·pinsOn)에 두고,
 * 그리기는 MapView.update() 한 길로만 한다.
 *
 * 보기 방식(state.vizMode): 숫자 기능(NumericLayer)은 처음에 3D(analysis-extrude 레이어로 동네 면을 값에 비례해 세움)로 보이고,
 * 버튼으로 색칠과 바꾼다. 고른 방식은 기능을 바꿔도 유지한다. 종류 기능(ClassLayer)은 늘 색칠로 본다.
 */
export class AnalysisOverlay extends Component {
  /**
   * 색칠 기능들: 이름(state.layers 에 들어가는 값) → 기능 객체
   * @type {Record<string, import('./layers/AnalysisLayer.js').AnalysisLayer>}
   */
  #layers;
  // 저마다의 조작부(시간 막대, 경사 종류, 경사 반영, 버스·주차 종류)가 따로 있는 기능은 직접 잡아 둔다
  /** @type {VisitLayer} */
  #visit;
  /** @type {SlopeLayer} */
  #slope;
  /** @type {AccessLayer} */
  #access;
  /** @type {BusParkingLayer} */
  #bus;
  #areas;
  #ready = false;
  #basePaint = null;
  #paintKey = '';
  #cardHTML = '';
  #appliedKey = '';
  #playTimer = 0;
  #shownHour = 12;
  #exitPopup = null;
  #exitsLoaded = false;
  #placeFrame = 0;
  #scaleShown = {};
  // 3D 높이 기준 최댓값과 그 값을 계산한 조건
  #maxKey = '';
  #max = null;
  // 3D 레이어가 지금 보이는지. 바뀔 때만 지도를 기울이거나 편다.
  #extruding = false;
  // ── 지도 위 범례·시간 막대 카드 ──
  #card;
  constructor(app) {
    super(app);
    this.#areas = new AreaIndex(app);
    this.#visit = new VisitLayer(app, this.#areas);
    this.#slope = new SlopeLayer(app, this.#areas);
    this.#access = new AccessLayer(app, this.#areas);
    this.#bus = new BusParkingLayer(app, this.#areas);
    const layers = [
      this.#visit,
      new TypeLayer(app, this.#areas),
      new RhythmLayer(app, this.#areas),
      this.#slope,
      new StationLayer(app, this.#areas),
      this.#access,
      this.#bus,
    ];
    this.#layers = Object.fromEntries(layers.map(layer => [layer.key, layer]));
    this.#card = document.createElement('section');
    this.#card.id = 'analysisCard';
    this.#card.className = 'analysis-card';
    this.#card.hidden = true;
    this.#card.setAttribute('aria-label', '지도 색 범례');
    this.#card.innerHTML =
      '<header class="card-head"><i id="cardMark" class="mark" aria-hidden="true"></i><strong id="cardTitle"></strong><span id="cardSummary" class="card-summary"></span><button type="button" id="cardFold" class="analysis-fold" aria-expanded="true" aria-controls="cardBody" aria-label="범례 접기"><span aria-hidden="true"></span></button></header><div id="cardBody" class="card-body"></div>';
    document.querySelector('main').appendChild(this.#card);
    document.querySelector('.analysis-time').innerHTML = TIME_HTML;
    $('analysisPanel').addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || button.getAttribute('aria-disabled') === 'true') return;
      if (button.dataset.layer) this.toggleLayer(button.dataset.layer);
      else if (button.dataset.viz) this.#setVizMode(button.dataset.viz);
      else if (button.dataset.kind && button.closest('#busKinds')) this.#setBusKind(button.dataset.kind);
      else if (button.dataset.kind) this.#setSlopeKind(button.dataset.kind);
      else if (button.dataset.time) this.#timeClick(button);
      else if (button.dataset.pick) this.#setClassPick(button.dataset.pick);
      else if (button.id === 'slopeOnToggle') this.setSlopeOn(!this.state.slopeOn);
      else if (button.id === 'analysisClear') this.#clearLayers();
      else if (button.id === 'analysisPlace') this.app.layout.openDrawer('detail');
    });
    $('analysisPanel').addEventListener('input', (...args) => this.#timeInput(...args));
    $('pinsToggle').onclick = () => this.#setPinsOn(!this.state.pinsOn);
    this.#card.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.id === 'cardFold') {
        this.#setCardFolded(!this.#card.classList.contains('is-folded'));
        this.#placeCard();
        if (this.app.mapView.ready) this.app.mapView.map.triggerRepaint();
      } else if (button.dataset.pick) this.#setClassPick(button.dataset.pick);
      else this.#timeClick(button);
    });
    this.#card.addEventListener('input', (...args) => this.#timeInput(...args));
    // 질문 창이 화면을 되돌리거나 바꾼 뒤에도 버튼·카드·지도가 화면 상태와 어긋나지 않게 한다.
    window.addEventListener('chat-state-change', () => {
      if (this.#stateKey() !== this.#appliedKey) this.#refresh();
      this.#schedulePlace();
    });
    window.addEventListener('map-state-change', (...args) => this.#schedulePlace(...args));
    window.addEventListener('resize', (...args) => this.#schedulePlace(...args));
    window.addEventListener('commercial-context-ready', () => {
      this.#access.forgetBreaks();
      this.#maxKey = '';
      this.#fillExits();
      this.#paintKey = '';
      this.#refresh();
    });
    new MutationObserver((...args) => this.#schedulePlace(...args)).observe(document.body, {
      attributes: true,
      attributeFilter: ['class'],
    });
    for (const el of [$('workspace'), $('drawer')]) {
      new MutationObserver((...args) => this.#schedulePlace(...args)).observe(el, {
        attributes: true,
        attributeFilter: ['class', 'hidden'],
      });
      new ResizeObserver((...args) => this.#schedulePlace(...args)).observe(el);
    }
    this.#syncUI();
    // 버튼이 지도보다 먼저 눌렸을 수 있으니, 지도가 준비되면 현재 상태를 한 번 적용한다.
    if (this.app.mapView?.map) {
      if (this.app.mapView.ready) this.#setupMap();
      else this.app.mapView.map.on('load', (...args) => this.#setupMap(...args));
    }
  }
  /** 지금 켜진 색칠 기능. 없으면 undefined. */
  #active() {
    return this.#layers[this.state.layers[0]];
  }
  /** 지금 지도에 쓰는 보기 방식. 숫자 기능이 켜져 있을 때만 '3d' 가 될 수 있고, 그 밖에는 'fill'. */
  #viz() {
    return this.#active() instanceof NumericLayer && VIZ_MODES.includes(this.state.vizMode) ? this.state.vizMode : 'fill';
  }
  /** 3D 높이의 기준 최댓값. 동네마다 부르므로 기능·종류·자료가 같으면 다시 계산하지 않는다. */
  #heightMax(layer) {
    const key = [layer.key, this.state.slopeKind, this.state.busKind, !!this.#areas.data].join('|');
    if (key !== this.#maxKey) {
      this.#maxKey = key;
      this.#max = layer.heightMax();
    }
    return this.#max;
  }
  /** 분석 화면과 범례 카드에 넣는 범례 위 한 줄과 범례. 보기 방식에 따라 바뀐다. */
  #scaleLabel(layer) {
    return this.#viz() === '3d' ? '색 5단계 + 높이 · 단위 ' + esc(layer.unit) : layer.scaleLabel();
  }
  #scaleHTML(layer) {
    return this.#viz() === '3d' ? layer.heightScaleHTML() : layer.scaleHTML();
  }
  // ── MapView·MapLabels 가 부르는 자리 ──
  /** 동네 경계 하나에 붙일 값: 칠할 색(shade), 3D 높이(height), 흐리게(dim), 비교 강조 색(pinColor). */
  areaProps(id) {
    const out = {},
      layer = this.#active();
    if (layer) {
      const r = this.app.units.sources.dong.records.find(x => x.id === id),
        v = r ? layer.value(r) : null;
      out.shade = layer.shade(v);
      // 3D: 0~최댓값을 0~EXTRUDE_MAX_M 로 선형. 값 없는 동네는 높이 0(회색).
      if (this.#viz() === '3d') {
        const max = this.#heightMax(layer);
        out.height = v == null || !max ? 0 : (Math.max(0, v) / max) * EXTRUDE_MAX_M;
      }
      // 걸러 보기: 고른 종류가 아닌 동네는 흐리게 한다.
      if (this.state.classPick && v !== this.state.classPick) out.dim = 1;
    }
    if (this.state.pinsOn) {
      const i = this.state.pins.indexOf(id);
      if (i >= 0 && i < pinColors.length) out.pinColor = pinColors[i];
    }
    return out;
  }
  /** 색칠 중에 이름표에 적을 글. 꺼져 있으면 undefined(원래 지표 값을 쓴다). */
  label(record) {
    return this.#active()?.label(record);
  }
  /** 색칠 중에 구·군(부산 전체) 카드에 적을 [값 앞에 붙는 말, 값, 읽는 법]. 꺼져 있으면 undefined. */
  areaLabel(records) {
    return this.#active()?.areaLabel(records);
  }
  /** MapView.update() 가 지도 자료를 바꾼 뒤 부른다. */
  afterUpdate() {
    this.#syncUI();
    if (!this.#ready) return;
    this.#applyPaint();
  }
  // 확대한 상태에서 지하철 출입구 점을 누르면 역명을 보여 주고, 동네 선택은 건너뛴다.
  mapClick(e) {
    if (!this.#ready || !this.#active()?.showsExits || this.app.mapView.map.getZoom() < 12) return false;
    const hit = this.app.mapView.map.queryRenderedFeatures(
      [
        [e.point.x - 6, e.point.y - 6],
        [e.point.x + 6, e.point.y + 6],
      ],
      {
        layers: ['analysis-exits'],
      },
    );
    if (!hit.length) return false;
    this.#exitPopup?.remove();
    this.#exitPopup = new maplibregl.Popup({
      closeButton: false,
      offset: 8,
      maxWidth: '220px',
      className: 'exit-popup',
    })
      .setLngLat(hit[0].geometry.coordinates)
      .setHTML(`<b>${esc(hit[0].properties.name)}</b><span>지하철 출입구</span>`)
      .addTo(this.app.mapView.map);
    return true;
  }
  // ── 지도 ──
  #setupMap() {
    if (this.#ready || !this.app.mapView.map.getLayer('boundary-fill')) return;
    // 색칠을 껐을 때 그대로 되돌리기 위해 원래 값을 적어 둔다.
    this.#basePaint = {
      fillColor: this.app.mapView.map.getPaintProperty('boundary-fill', 'fill-color'),
      fillOpacity: this.app.mapView.map.getPaintProperty('boundary-fill', 'fill-opacity'),
      lineColor: this.app.mapView.map.getPaintProperty('boundary-line', 'line-color'),
      lineWidth: this.app.mapView.map.getPaintProperty('boundary-line', 'line-width'),
    };
    this.app.mapView.map.addSource('analysis-exits', {
      type: 'geojson',
      data: emptyPoints,
    });
    const hidden = {
        visibility: 'none',
      },
      round = {
        'line-join': 'round',
        'line-cap': 'round',
      };
    const width = (a, b, c) => ['interpolate', ['linear'], ['zoom'], 11, a, 14, b, 17, c];
    this.app.mapView.map.addLayer(
      {
        id: 'analysis-pins-halo',
        type: 'line',
        source: 'boundaries',
        filter: ['has', 'pinColor'],
        layout: {
          ...hidden,
          ...round,
        },
        paint: {
          'line-color': '#ffffff',
          'line-width': width(7, 9, 10),
          'line-opacity': 0.92,
        },
      },
      'columns',
    );
    this.app.mapView.map.addLayer(
      {
        id: 'analysis-pins',
        type: 'line',
        source: 'boundaries',
        filter: ['has', 'pinColor'],
        layout: {
          ...hidden,
          ...round,
        },
        paint: {
          'line-color': ['get', 'pinColor'],
          'line-width': width(5, 6.5, 7.5),
        },
      },
      'columns',
    );
    // 색칠 중에는 구·군 경계도 같은 짙은 선이라, 고른 동네 선 밑에 흰 테를 깔아 구별한다.
    // 비교 강조 테두리보다 아래에 두어 담은 곳의 색 테를 가리지 않는다.
    this.app.mapView.map.addLayer(
      {
        id: 'analysis-selected-halo',
        type: 'line',
        source: 'boundaries',
        filter: ['==', ['get', 'selected'], 1],
        layout: {
          ...hidden,
          ...round,
        },
        paint: {
          'line-color': '#ffffff',
          'line-width': width(7, 9, 10),
          'line-opacity': 0.92,
        },
      },
      'analysis-pins-halo',
    );
    this.app.mapView.map.addLayer(
      {
        id: 'analysis-selected',
        type: 'line',
        source: 'boundaries',
        filter: ['==', ['get', 'selected'], 1],
        layout: {
          ...hidden,
          ...round,
        },
        paint: {
          'line-color': '#12303d',
          'line-width': width(3, 4.2, 5),
        },
      },
      'columns',
    );
    this.app.mapView.map.addLayer(
      {
        id: 'analysis-exits',
        type: 'circle',
        source: 'analysis-exits',
        layout: hidden,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2, 12, 3.5, 15, 5],
          'circle-color': '#3d5166',
          'circle-stroke-width': 1,
          'circle-stroke-color': '#ffffff',
        },
      },
      'columns',
    );
    // 숫자 기능의 3D 보기. 고른 동네·비교 강조 선보다 아래에 둔다.
    this.app.mapView.map.addLayer(
      {
        id: 'analysis-extrude',
        type: 'fill-extrusion',
        source: 'boundaries',
        layout: hidden,
        paint: {
          // 3D 에서는 땅 높이 테두리 대신 솟은 면의 색으로 고른 동네(짙은 남색)와 비교 강조 동네(그 강조색)를 보인다.
          'fill-extrusion-color': [
            'case',
            ['==', ['get', 'selected'], 1],
            '#12303d',
            ['has', 'pinColor'],
            ['get', 'pinColor'],
            ['coalesce', ['get', 'shade'], NO_VALUE_COLOR],
          ],
          // 원래 기둥처럼 확대할수록 낮춘다: 부산 전체(확대 10.85 이하)는 제 높이, 동네 단계(13 이상)는 0.14배.
          'fill-extrusion-height': [
            'interpolate',
            ['exponential', 0.5],
            ['zoom'],
            EXTRUDE_FULL_ZOOM,
            ['coalesce', ['get', 'height'], 0],
            EXTRUDE_LOW_ZOOM,
            ['*', ['coalesce', ['get', 'height'], 0], EXTRUDE_LOW_SCALE],
          ],
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': 0.92,
        },
      },
      'analysis-selected-halo',
    );
    this.#ready = true;
    this.#paintKey = '';
    this.#fillExits();
    this.app.mapView.update();
    this.#placeCard();
  }
  #fillExits() {
    if (!this.#ready || this.#exitsLoaded || !Array.isArray(this.#areas.data?.exits)) return;
    this.#exitsLoaded = true;
    this.app.mapView.map.getSource('analysis-exits').setData({
      type: 'FeatureCollection',
      features: this.#areas.data.exits
        .filter(x => Number.isFinite(x[0]) && Number.isFinite(x[1]))
        .map(x => ({
          type: 'Feature',
          properties: {
            name: String(x[2] ?? ''),
          },
          geometry: {
            type: 'Point',
            coordinates: [x[0], x[1]],
          },
        })),
    });
  }
  #applyPaint() {
    const key =
      this.state.layers.join() +
      '|' +
      this.state.pinsOn +
      '|' +
      this.state.mode +
      '|' +
      $('boundaries').checked +
      '|' +
      this.#exitsLoaded +
      '|' +
      this.#viz();
    if (key === this.#paintKey) return;
    this.#paintKey = key;
    const coloring = this.state.layers.length > 0,
      extrude = this.#viz() === '3d',
      show = on => (on ? 'visible' : 'none');
    this.app.mapView.map.setPaintProperty(
      'boundary-fill',
      'fill-color',
      coloring ? ['coalesce', ['get', 'shade'], NO_VALUE_COLOR] : this.#basePaint.fillColor,
    );
    this.app.mapView.map.setPaintProperty(
      'boundary-fill',
      'fill-opacity',
      // 3D 중에는 땅에 깔린 면을 투명하게 둔다(마우스 올리기·누르기용으로 레이어는 켜 둔다).
      coloring ? (extrude ? 0 : ['case', ['has', 'dim'], 0.12, 0.8]) : this.#basePaint.fillOpacity,
    );
    this.app.mapView.map.setPaintProperty(
      'boundary-line',
      'line-color',
      coloring ? '#ffffff' : this.#basePaint.lineColor,
    );
    this.app.mapView.map.setPaintProperty(
      'boundary-line',
      'line-width',
      coloring ? ['interpolate', ['linear'], ['zoom'], 10, 0.5, 13, 1, 16, 1.6] : this.#basePaint.lineWidth,
    );
    this.app.mapView.syncBoundaries();
    // 색칠 중에는 기둥과 원을 숨긴다(팀장 결정).
    this.app.mapView.map.setLayoutProperty('columns', 'visibility', show(!coloring && this.state.mode === '3d'));
    this.app.mapView.map.setLayoutProperty('dots', 'visibility', show(!coloring));
    // 비교 강조 테두리가 선택 표시를 덮지 않도록, 선택한 동네 선을 그 위에 한 번 더 그린다.
    // 3D 중에는 땅 높이 테두리가 솟은 면 위에 떠 보이므로 숨기고, 솟은 면의 색으로 대신한다.
    this.app.mapView.map.setLayoutProperty(
      'analysis-selected',
      'visibility',
      show((coloring || this.state.pinsOn) && !extrude),
    );
    this.app.mapView.map.setLayoutProperty('analysis-selected-halo', 'visibility', show(coloring && !extrude));
    this.app.mapView.map.setPaintProperty('analysis-selected', 'line-color', coloring ? '#12303d' : '#8c591e');
    for (const id of ['analysis-pins-halo', 'analysis-pins'])
      this.app.mapView.map.setLayoutProperty(id, 'visibility', show(this.state.pinsOn && !extrude));
    this.app.mapView.map.setLayoutProperty('analysis-extrude', 'visibility', show(extrude));
    // 3D 로 보면 지도를 기울이고, 색칠·종류 기능으로 바꾸거나 기능을 끄면
    // 지도 모양(기둥 '3d' 48°·원 '2d' 0°)의 원래 기울기로 돌린다(사용자 결정).
    if (extrude !== this.#extruding) {
      this.#extruding = extrude;
      this.app.mapView.map.easeTo({
        pitch: extrude ? EXTRUDE_PITCH : this.state.mode === '3d' ? 48 : 0,
        duration: 600,
      });
    }
    const exits = !!this.#active()?.showsExits && this.#exitsLoaded;
    this.app.mapView.map.setLayoutProperty('analysis-exits', 'visibility', show(exits));
    if (!exits && this.#exitPopup) {
      this.#exitPopup.remove();
      this.#exitPopup = null;
    }
  }
  // ── 분석 화면(왼쪽 패널)과 비교 화면의 스위치 ──
  #syncPicks() {
    for (const list of document.querySelectorAll('.class-list')) {
      list.classList.toggle('has-pick', !!this.state.classPick);
      for (const button of list.children)
        button.setAttribute('aria-pressed', String(button.dataset.pick === this.state.classPick));
    }
  }
  #renderPanel() {
    const active = this.#active();
    for (const item of $('analysisList').querySelectorAll('.analysis-item')) {
      const name = item.dataset.item,
        layer = this.#layers[name],
        button = item.querySelector('[data-layer]'),
        on = this.state.layers.includes(name),
        ok = on || layer.available();
      const small = button.querySelector('small');
      button.setAttribute('aria-checked', String(on));
      button.setAttribute('aria-disabled', String(!ok));
      button.title = ok ? small.dataset.hint : layer.unavailableReason()[1];
      setText(small, ok ? small.dataset.hint : layer.unavailableReason()[0]);
      item.classList.toggle('is-on', on);
      item.querySelector('.analysis-more').hidden = !on;
      if (!on) continue;
      // 시각만 바뀔 때는 범례를 다시 만들지 않는다.
      const html = `<p class="scale-label">${this.#scaleLabel(layer)}</p>${this.#scaleHTML(layer)}<p class="card-desc">${esc(layer.description())}</p>`;
      if (this.#scaleShown[name] !== html) {
        this.#scaleShown[name] = html;
        item.querySelector('.analysis-scale').innerHTML = html;
      }
    }
    this.#syncKinds($('slopeKinds'), this.#slope, this.state.slopeKind, '이 경사 자료가 아직 없습니다.');
    this.#syncKinds($('busKinds'), this.#bus, this.state.busKind, '이 자료가 아직 없습니다.');
    // 보기 방식: 종류 기능이 켜져 있으면 누를 수 없다(늘 색칠로 보이므로).
    const classOn = !!active && !(active instanceof NumericLayer);
    for (const button of $('vizModes').querySelectorAll('[data-viz]')) {
      button.setAttribute('aria-pressed', String(button.dataset.viz === this.state.vizMode));
      button.setAttribute('aria-disabled', String(classOn));
      button.title = classOn ? active.name + '은(는) 색칠로만 보입니다' : '';
    }
    $('slopeOnToggle').setAttribute('aria-checked', String(!!this.state.slopeOn));
    $('analysisClear').hidden = !active;
    // 탭 막대의 배지: 켜진 기능의 짧은 이름
    $('analysisOn').hidden = !active;
    setText($('analysisOn'), active ? active.short : '');
    $('compareCount').parentNode.classList.toggle('is-on', this.state.pins.length > 0);
    // 고른 동네가 없으면 "선택 없음"이라 적고 누를 수 없는 줄로 둔다.
    const place = this.app.units.selected(),
      row = $('analysisPlace');
    setText($('analysisPlaceName'), place?.name || '선택 없음');
    row.classList.toggle('is-empty', !place);
    if (row.getAttribute('aria-disabled') !== String(!place)) row.setAttribute('aria-disabled', String(!place));
    // 비교 화면 맨 위의 "비교 강조"
    $('pinsToggle').setAttribute('aria-checked', String(!!this.state.pinsOn));
    $('pinsItem').classList.toggle('is-on', !!this.state.pinsOn);
    setText(
      $('pinsHint'),
      !this.state.pins.length && this.state.pinsOn
        ? '담은 곳이 없어 표시할 테두리가 없습니다'
        : '담은 곳을 지도에서 색 테두리로 강조',
    );
    $('pinsToggle')
      .querySelectorAll('.pin-chips i')
      .forEach((chip, i) => chip.classList.toggle('is-used', i < this.state.pins.length));
  }
  // 종류 고르기 칸(경사도·버스·주차): 지금 종류를 눌린 것으로 두고, 자료가 없는 종류는 누를 수 없게 한다.
  #syncKinds(group, layer, current, missing) {
    for (const button of group.querySelectorAll('[data-kind]')) {
      const ok = !!layer.breaksFor(button.dataset.kind);
      button.setAttribute('aria-pressed', String(button.dataset.kind === current));
      button.setAttribute('aria-disabled', String(!ok));
      button.title = ok ? '' : missing;
    }
  }
  // 분석 화면이 열려 보이는 동안에는 같은 내용이 거기 있으므로 카드를 숨긴다. 패널을 접으면 다시 보인다.
  #panelShowing() {
    return this.state.panel === 'analysis' && !$('workspace').classList.contains('is-collapsed');
  }
  #renderCard() {
    const layer = this.#active(),
      wasHidden = this.#card.hidden;
    this.#card.hidden = !layer || this.#panelShowing();
    if (this.#card.hidden) return;
    // 좁은 화면에서는 처음에 제목 줄만 보여 지도를 가리지 않는다.
    if (wasHidden && innerWidth <= 680) this.#setCardFolded(true);
    const html =
      (layer.scaleLabelInCard || this.#viz() === '3d' ? `<p class="scale-label">${this.#scaleLabel(layer)}</p>` : '') +
      this.#scaleHTML(layer) +
      layer.controlsHTML +
      // 지도 위 카드는 작게 둔다: 자료 출처·설명 줄은 왼쪽 패널에만 적는다.
      `<p class="card-foot"><i aria-hidden="true"></i>${layer.noValueNote}</p>`;
    if (html !== this.#cardHTML) {
      this.#cardHTML = html;
      setText($('cardTitle'), layer.name);
      $('cardMark').style.background = layer.tone;
      $('cardBody').innerHTML = html;
    }
    this.#syncTime();
    if (wasHidden) this.#placeCard();
  }
  // 시각이 바뀔 때는 다시 만들지 않고 글자와 막대 위치만 바꾼다. 분석 화면과 카드의 조작부를 함께 맞춘다.
  #syncTime() {
    if (this.state.hour != null) this.#shownHour = this.state.hour;
    const visit = this.#visit,
      total = visit.busanTotalText();
    for (const box of document.querySelectorAll('.time-box')) {
      const part = name => box.querySelector(`[data-time=${name}]`),
        slider = part('slider'),
        play = part('play');
      if (+slider.value !== this.#shownHour) slider.value = this.#shownHour;
      slider.setAttribute('aria-valuetext', visit.hourText());
      slider.classList.toggle('is-idle', this.state.hour == null);
      part('average').setAttribute('aria-pressed', String(this.state.hour == null));
      play.setAttribute('aria-pressed', String(!!this.#playTimer));
      play.classList.toggle('is-playing', !!this.#playTimer);
      setText(play.querySelector('span'), this.#playTimer ? '멈춤' : '재생');
      setText(part('now'), visit.hourText());
      setText(part('total'), total ? ' · ' + total : '');
    }
    setText($('cardSummary'), this.#active()?.summary() ?? '');
  }
  #setCardFolded(folded) {
    this.#card.classList.toggle('is-folded', folded);
    $('cardBody').hidden = folded;
    $('cardFold').setAttribute('aria-expanded', String(!folded));
    $('cardFold').setAttribute('aria-label', folded ? '범례 펼치기' : '범례 접기');
  }
  // 왼쪽 패널·상세 패널·질문 창을 뺀 지도 영역의 아래쪽 가운데에 둔다.
  #placeCard() {
    if (this.#card.hidden) return;
    const style = this.#card.style;
    if (innerWidth <= 680) {
      const box = $('workspace').getBoundingClientRect(),
        collapsed = $('workspace').classList.contains('is-collapsed');
      style.removeProperty('--card-x');
      style.width = '';
      // 아래 여백. 지도 출처 글자(패널 바로 위 또는 바닥, 아래 여백 10px · prototype.css)를 가리지 않게 그 위에 둔다.
      // prototype.css 가 transform 으로 올린다
      const attrib = document.querySelector('.maplibregl-ctrl-attrib')?.offsetHeight || 0,
        bottom = (collapsed ? 0 : Math.max(0, innerHeight - box.top)) + 10 + attrib + 4,
        top = collapsed ? 136 : 76;
      style.setProperty('--card-bottom', bottom + 'px');
      style.maxHeight = Math.max(collapsed ? 160 : 120, innerHeight - bottom - top) + 'px';
      // 펼친 카드가 오른쪽 위 지도 도구(확대·축소·부산 전체)까지 올라오면 도구 왼쪽에서 끝내 버튼을 가리지 않는다.
      style.right = '';
      const tools = $('mapTools').getBoundingClientRect();
      if (tools.height && innerHeight - bottom - this.#card.offsetHeight < tools.bottom + 8)
        style.right = innerWidth - tools.left + 8 + 'px';
      return;
    }
    const p = this.app.layout.mapPadding(),
      room = innerWidth - p.left - p.right;
    style.removeProperty('--card-bottom');
    style.maxHeight = '';
    style.right = '';
    style.setProperty('--card-x', p.left + room / 2 + 'px'); // 가운데 x. prototype.css 가 transform 으로 옮긴다
    style.width = Math.max(250, Math.min(400, room - 8)) + 'px';
  }
  // 분석 화면이 열리고 닫히면 카드를 보일지도 달라지므로 함께 다시 본다.
  #showAndPlaceCard() {
    this.#renderCard();
    this.#placeCard();
  }
  #schedulePlace() {
    if (this.#placeFrame) return;
    this.#placeFrame = requestAnimationFrame(() => {
      this.#placeFrame = 0;
      this.#showAndPlaceCard();
    });
    setTimeout((...args) => this.#showAndPlaceCard(...args), 300);
  }
  // ── 상태 바꾸기 ──
  #stateKey() {
    return JSON.stringify([
      this.state.layers,
      this.state.classPick,
      this.state.hour,
      this.state.slopeKind,
      this.state.busKind,
      this.state.vizMode,
      this.state.slopeOn,
      this.state.pinsOn,
      this.state.pins,
    ]);
  }
  #syncUI() {
    if (this.#playTimer && !this.state.layers.includes('visit')) this.#stopPlay();
    this.#renderPanel();
    this.#renderCard();
    this.#syncTime();
    this.#syncPicks();
    this.#appliedKey = this.#stateKey();
  }
  #refresh() {
    if (this.app.mapView.ready && this.#ready) this.app.mapView.update();
    else this.#syncUI();
    this.#placeCard();
  }
  #changed(quiet) {
    this.#refresh();
    // 재생 중 자동으로 넘어가는 시각은 사용자가 화면을 바꾼 것으로 세지 않는다.
    if (!quiet) this.app.layout.signalMapChange();
    window.dispatchEvent(new Event('overlay-state-change'));
  }
  // 색칠 기능은 한 번에 하나만 켠다. 다른 것을 켜면 앞의 것은 꺼지고, 켜진 것을 다시 누르면 꺼진다.
  toggleLayer(name) {
    const layer = this.#layers[name];
    if (!layer) return;
    if (this.state.layers.includes(name)) this.state.layers = [];
    else if (layer.available()) this.state.layers = [name];
    else return;
    this.state.classPick = null;
    this.#changed();
  }
  #clearLayers() {
    if (!this.state.layers.length) return;
    this.state.layers = [];
    this.state.classPick = null;
    this.#changed();
  }
  // 걸러 보기: 같은 종류를 다시 누르면 해제한다.
  #setClassPick(label) {
    this.state.classPick = this.state.classPick === label ? null : label;
    this.#changed();
  }
  setHour(h) {
    this.state.hour = h == null || !Number.isFinite(+h) ? null : ((Math.round(+h) % 24) + 24) % 24;
    this.#changed();
  }
  #setSlopeKind(kind) {
    if (!this.#slope.kinds[kind] || kind === this.state.slopeKind) return;
    this.state.slopeKind = kind;
    this.#changed();
  }
  #setBusKind(kind) {
    if (!this.#bus.kinds[kind] || kind === this.state.busKind) return;
    this.state.busKind = kind;
    this.#changed();
  }
  // 보기 방식(3D ↔ 색칠). 고른 값은 기능을 바꿔도 유지한다.
  #setVizMode(mode) {
    if (!VIZ_MODES.includes(mode) || mode === this.state.vizMode) return;
    this.state.vizMode = mode;
    this.#changed();
  }
  setSlopeOn(on) {
    this.state.slopeOn = !!on;
    this.#changed();
  }
  #setPinsOn(on) {
    this.state.pinsOn = !!on;
    this.#changed();
  }
  #stopPlay() {
    clearInterval(this.#playTimer);
    this.#playTimer = 0;
  }
  #setPlaying(on) {
    this.#stopPlay();
    if (on && this.state.layers.includes('visit')) {
      if (this.state.hour == null) this.setHour(this.#shownHour);
      this.#playTimer = setInterval(() => {
        this.state.hour = ((this.state.hour ?? -1) + 1) % 24;
        this.#changed(true);
      }, 900);
    }
    this.#syncTime();
  }
  // ── 누르기·화면 변화 연결 ──
  #timeClick(button) {
    if (button.dataset.time === 'average') {
      this.#stopPlay();
      this.setHour(null);
    } else if (button.dataset.time === 'play') this.#setPlaying(!this.#playTimer);
  }
  #timeInput(event) {
    if (event.target.dataset.time === 'slider') this.setHour(+event.target.value);
  }
}
