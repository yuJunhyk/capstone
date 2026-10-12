import { $, esc } from '../core/dom.js';
import { Component } from '../core/Component.js';

// 지도 이름표는 확대 수준에 따라 세 단계로 바뀐다: 부산 전체 카드 한 장 → 구·군별 카드 → 상권·동네별 이름표.
// 분석 색칠 중에는 상권·동네 이름표가 뜨기 시작하는 기준을 조금 낮춘다(12.2 → 11.5).
const cityZoom = 9.8;

const tierText = {
  city: '시',
  district: '구·군',
};

// 지도 글자 크기 단계. 이름표와 구·군 카드에만 적용하고, 고른 단계는 이 브라우저에 기억한다.
const textScales = [0.85, 1, 1.15, 1.3, 1.5];

const textKey = 'commercial-map-text-v1';

/** 지도 위 이름표. 확대 수준에 따라 부산 전체 카드 → 구·군 카드 → 상권·동네 이름표로 바뀐다. 글자 크기 조절도 맡는다. */
export class MapLabels extends Component {
  elements = new Map();
  #areaElements = new Map();
  #areaCards = {
    city: [],
    district: [],
  };
  areaHelp = '';
  shownTier = 'place';
  #textStep = 1;
  #placeZoom() {
    return this.state.layers.length ? 11.5 : 12.2;
  }
  #labelTier(z) {
    return z >= this.#placeZoom() ? 'place' : z >= cityZoom ? 'district' : 'city';
  }
  // 카드의 값은 그 안에 있는 곳들의 중앙값이다. '중앙값'이라는 말이 낯설어 화면에는 '보통'이라고 적고, 뜻은 지도 아래 안내 문구와 카드 풍선말에 풀어 적는다.
  typicalHelp() {
    return `카드의 '보통'은 그 안의 ${this.app.units.word()}들을 값 순서로 줄 세웠을 때 한가운데 값입니다(절반은 이보다 크고 절반은 작음)`;
  }
  // 구·군(또는 부산 전체) 카드에 적는 값: 그 안에 있는 곳들의 중앙값. [값 앞에 붙는 말, 값, 읽는 법] 으로 돌려준다.
  // 합계는 내지 않는다. 매출(평균의 분모 미확인)·경사·점수처럼 더할 수 없는 지표가 섞여 있기 때문이다.
  // 값은 그 지표의 소수 자릿수(digits: 점포 수는 0, 경사는 1)에 맞춰 반올림한다. 한 곳뿐이면 그곳의 값이라 '보통'을 붙이지 않는다.
  #areaSummary(records, digits) {
    const coloring = this.app.overlay?.areaLabel(records);
    if (coloring) return coloring;
    const values = records.map(r => r.values[this.state.metric]).filter(Number.isFinite);
    if (!values.length) return ['', '수치 미제공', ''];
    return [
      values.length > 1 ? '보통' : '',
      this.app.stats.median(values).toLocaleString('ko-KR', {
        maximumFractionDigits: digits,
      }) +
        ' ' +
        this.app.units.metric().unit,
      this.typicalHelp(),
    ];
  }
  #areaCardsFor(tier) {
    const shown = this.app.sidebar.visibleRecords(),
      digits = Math.max(
        0,
        ...this.app.units.data.records.map(r => (String(r.values[this.state.metric] ?? '').split('.')[1] || '').length),
      );
    return (tier === 'city' ? ['부산'] : [...new Set(shown.map(r => r.district))])
      .map(name => {
        const inside = r => tier === 'city' || r.district === name,
          records = shown.filter(inside);
        // 카드 자리는 검색 조건과 상관없이 그 구·군에 있는 모든 곳의 가운데로 고정한다.
        const all = this.app.units.data.records.filter(inside),
          mean = key => all.reduce((sum, r) => sum + r[key], 0) / all.length;
        return {
          key: tier + ':' + name,
          tier,
          name,
          records,
          lon: mean('lon'),
          lat: mean('lat'),
          summary: this.#areaSummary(records, digits),
        };
      })
      .filter(g => g.records.length);
  }
  updateAreaCards() {
    this.#areaCards = {
      city: this.#areaCardsFor('city'),
      district: this.#areaCardsFor('district'),
    };
    for (const g of [...this.#areaCards.city, ...this.#areaCards.district]) {
      let el = this.#areaElements.get(g.key);
      if (!el) {
        el = document.createElement('button');
        el.className = 'map-label area-label';
        el.hidden = true;
        el.onclick = () => this.#openArea(g.key);
        $('mapLabels').appendChild(el);
        this.#areaElements.set(g.key, el);
      }
      const [lead, value, help] = g.summary;
      el.innerHTML = `<span>${esc(g.name)}<small>${this.app.units.word()} ${g.records.length}곳</small></span><b>${lead ? `<small>${esc(lead)}</small>` : ''}${esc(value)}</b>`;
      el.setAttribute(
        'aria-label',
        `${g.name} ${this.app.units.word()} ${g.records.length}곳, ${lead} ${value}. 누르면 확대`,
      );
      el.title = help;
      el.classList.toggle(
        'is-selected',
        g.records.some(r => r.id === this.state.selected),
      );
    }
    this.areaHelp = this.#areaCards.district.map(g => g.summary[2]).find(Boolean) || '';
    this.app.layout.syncNote();
  }
  // 카드를 누르면 한 단계 다가간다. 부산 카드는 구·군 카드가 보이는 수준으로, 구·군 카드는 그 안의 상권·동네 이름표가 보이는 수준으로.
  #openArea(key) {
    const g = [...this.#areaCards.city, ...this.#areaCards.district].find(x => x.key === key);
    if (!this.app.mapView.ready || !g) return;
    clearTimeout(this.app.mapView.clearTimer);
    if (innerWidth <= 680) this.app.layout.setCollapsed(true);
    const bounds = new maplibregl.LngLatBounds();
    for (const r of g.records) bounds.extend([r.lon, r.lat]);
    // cameraForBounds 의 padding 은 지도에 남아 있는 여백에 더해지므로 먼저 지운다.
    this.app.mapView.map.setPadding({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
    const padding = this.app.layout.mapPadding(),
      fit =
        this.app.mapView.map.cameraForBounds(bounds, {
          padding,
          maxZoom: 14,
        })?.zoom ?? this.#placeZoom();
    const zoom =
      g.tier === 'city'
        ? Math.max(cityZoom + 0.4, Math.min(fit, this.#placeZoom() - 0.4))
        : Math.max(fit, this.#placeZoom() + 0.1);
    this.app.mapView.map.flyTo({
      center: bounds.getCenter(),
      zoom,
      padding,
      speed: 1.3,
    });
  }
  draw(matrix) {
    const z = this.app.mapView.map.getZoom(),
      tier = this.#labelTier(z),
      occupied = [];
    const w = this.app.mapView.map.getContainer().clientWidth,
      h = this.app.mapView.map.getContainer().clientHeight;
    const coloring = this.state.layers.length > 0,
      card = $('analysisCard');
    // 이름표가 가리면 안 되는 자리: 왼쪽 패널·탭 막대·지도 도구·범례 카드·질문 창
    const blocks = [
      $('workspace'),
      $('metricPills'),
      $('viewTabs'),
      $('mapTools'),
      card,
      document.querySelector('.chat-anchor'),
      $('chatWindow'),
    ]
      .filter(el => el && !el.hidden)
      .map(el => el.getBoundingClientRect());
    const tierName = tierText[tier] || this.app.units.word();
    if ($('zoomLevel').textContent !== tierName) $('zoomLevel').textContent = tierName;
    if (tier !== this.shownTier) {
      this.shownTier = tier;
      this.app.layout.syncNote();
    }
    for (const el of this.elements.values()) el.hidden = true;
    for (const el of this.#areaElements.values()) el.hidden = true;
    if (!$('labels').checked) {
      $('labelStatus').textContent = '이름·수치 표시 꺼짐';
      return;
    }
    const overlap = (a, b) =>
      a.left < b.right + 5 && a.right > b.left - 5 && a.top < b.bottom + 5 && a.bottom > b.top - 5;
    // 지도 좌표를 화면 좌표로 바꿔 이름표를 놓는다. 화면 밖이거나 다른 것과 겹치면 놓지 않고 false 를 돌려준다.
    // 이름표 자리는 그 점 바로 위 한 곳이다. 구·군 카드(spread)는 점 위에 얹고, 겹치면 위·아래·왼쪽·오른쪽·대각선 옆자리를 차례로 찾아본다.
    const place = (el, lon, lat, altitude, gap, spread) => {
      const p = maplibregl.MercatorCoordinate.fromLngLat([lon, lat], altitude);
      const v = [p.x, p.y, p.z, 1],
        clip = [0, 0, 0, 0];
      for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) clip[row] += matrix[col * 4 + row] * v[col];
      if (clip[3] <= 0) return false;
      const x = ((clip[0] / clip[3] + 1) * w) / 2,
        y = ((1 - clip[1] / clip[3]) * h) / 2;
      if (x < 15 || x > w - 15 || y < 55 || y > h - 35) return false;
      el.hidden = false;
      const ew = el.offsetWidth,
        eh = el.offsetHeight;
      for (const [dx, dy] of spread
        ? [
            [0, 0],
            [0, -1],
            [0, 1],
            [-0.75, 0],
            [0.75, 0],
            [-0.75, -1],
            [0.75, -1],
            [-0.75, 1],
            [0.75, 1],
          ].map(([a, b]) => [a * ew, eh / 2 + b * (eh + 4)])
        : [[0, -gap]]) {
        const top = y + dy - eh,
          rect = {
            left: x + dx - ew / 2,
            right: x + dx + ew / 2,
            top,
            bottom: top + eh,
          };
        if (
          rect.top < 8 ||
          rect.bottom > h - 40 ||
          rect.left < 8 ||
          rect.right > w - 8 ||
          blocks.some(b => overlap(rect, b)) ||
          occupied.some(b => overlap(rect, b))
        )
          continue;
        el.style.left = x + dx + 'px';
        el.style.top = top + 'px';
        el.style.setProperty('--stem-height', gap + 'px');
        occupied.push(rect);
        return true;
      }
      el.hidden = true;
      return false;
    };
    let count = 0;
    if (tier !== 'place') {
      // 고른 곳이 있는 카드, 그다음 곳 수가 많은 카드부터 놓는다.
      const has = g => g.records.some(r => r.id === this.state.selected);
      for (const g of [...this.#areaCards[tier]].sort(
        (a, b) => has(b) - has(a) || b.records.length - a.records.length,
      )) {
        const el = this.#areaElements.get(g.key);
        if (el && place(el, g.lon, g.lat, 0, 0, true)) count++;
      }
      $('labelStatus').textContent =
        tier === 'city'
          ? '부산 전체 카드 · 확대하면 구·군별로 나뉩니다'
          : `구·군 카드 ${count}곳 · 확대하면 ${this.app.units.word()}별로 나뉩니다`;
      return;
    }
    const rows = this.app.sidebar
      .visibleRecords()
      .filter(r => coloring || Number.isFinite(r.values[this.state.metric]))
      .sort(
        (a, b) =>
          (b.id === this.state.selected) - (a.id === this.state.selected) ||
          this.state.pins.includes(b.id) - this.state.pins.includes(a.id) ||
          (b.values[this.state.metric] ?? 0) - (a.values[this.state.metric] ?? 0),
      );
    // Keep labels at the top; zoom only closes the small screen-space gap.
    const labelGap = this.state.mode === '3d' && !coloring ? 8 * (1 - Math.min(1, Math.max(0, (z - 12.2) / 3))) : 8;
    for (const r of rows) {
      const el = this.elements.get(r.id);
      if (
        el &&
        place(
          el,
          r.lon,
          r.lat,
          this.state.mode === '3d' && !coloring ? this.app.mapView.columnHeights.get(r.id) || 0 : 0,
          labelGap,
        )
      )
        count++;
    }
    $('labelStatus').textContent = `${count}곳 표시 · 확대하면 더 볼 수 있습니다`;
  }
  // 지도 글자 크기를 한 단계씩 바꾼다. 이름표 크기가 달라지므로 겹침을 다시 계산하게 지도를 다시 그린다.
  #setTextStep(step) {
    this.#textStep = Math.max(0, Math.min(textScales.length - 1, step));
    $('mapLabels').style.setProperty('--label-scale', textScales[this.#textStep]);
    $('textLevel').textContent = Math.round(textScales[this.#textStep] * 100) + '%';
    $('textDown').disabled = this.#textStep === 0;
    $('textUp').disabled = this.#textStep === textScales.length - 1;
    try {
      localStorage.setItem(textKey, this.#textStep);
    } catch {}
    if (this.app.mapView.ready) this.app.mapView.map.triggerRepaint();
  }
  rebuild() {
    $('mapLabels').replaceChildren();
    this.elements.clear();
    this.#areaElements.clear();
    for (const r of this.app.units.data.records) {
      const el = document.createElement('button');
      el.className = 'map-label';
      el.hidden = true;
      el.dataset.id = r.id;
      el.onclick = () => this.app.detail.select(r.id);
      $('mapLabels').appendChild(el);
      this.elements.set(r.id, el);
    }
  }
  // 질문 창이 열리고 닫히면 지도 영역의 폭이 달라진다. 이름표도 질문 창을 피해 다시 놓는다.
  // 질문 창은 움직이며 열리고 닫히므로, 자리를 잡은 뒤에 한 번 더 놓는다.
  repaint() {
    if (this.app.mapView.ready) this.app.mapView.map.triggerRepaint();
  }
  start() {
    $('textUp').onclick = () => this.#setTextStep(this.#textStep + 1);
    $('textDown').onclick = () => this.#setTextStep(this.#textStep - 1);
    try {
      const saved = localStorage.getItem(textKey);
      if (saved !== null && textScales[+saved]) this.#textStep = +saved;
    } catch {}
    this.#setTextStep(this.#textStep);
    $('labels').onchange = () => {
      this.app.layout.syncNote();
      if (this.app.mapView.ready) this.app.mapView.map.triggerRepaint();
    };
  }
}
