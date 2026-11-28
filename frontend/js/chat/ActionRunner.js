import { $ } from '../core/dom.js';
import { industryData, transitData } from '../state/ContextStore.js';
import { Component } from '../core/Component.js';

/** 질문 결과를 화면에 적용하고 되돌린다. 화면 동작: unit·industry·metric·mode·select·deselect·stores·highlight·compare·report·spot.
 *  spot 은 '이 자리 어때요?' 화면을 열어 자리 분석·추천 순위·비슷한 자리를 띄운다(SpotPanel.run). 다른 동작이 오면 그 화면을 먼저 닫는다. */
export class ActionRunner extends Component {
  #revision = 0;
  #applying = false;
  #undoRecord = null;
  #executed = new Set();
  constructor(app) {
    super(app);
    window.addEventListener('map-state-change', (...args) => this.#changed(...args));
    for (const event of ['input', 'change', 'click', 'wheel', 'pointerdown', 'keydown'])
      document.addEventListener(
        event,
        e => {
          if (e.target.closest?.('#workspace,#metricPills,#map,#mapLabels') && !e.target.closest('#queryOpen'))
            this.#changed();
        },
        true,
      );
  }
  #changed() {
    if (this.#applying) return;
    this.#revision++;
    this.#undoRecord = null;
    window.dispatchEvent(new Event('chat-state-change'));
  }
  #snapshot() {
    return {
      state: structuredClone(this.state),
      industry: this.app.context.industryChoice,
      search: $('search').value,
      district: $('district').value,
      sort: $('sort').value,
      collapsed: $('workspace').classList.contains('is-collapsed'),
      stores: $('storePoints').checked,
      spot: !!this.app.spotLauncher?.isOpen,
      camera: this.app.mapView.ready
        ? {
            center: this.app.mapView.map.getCenter().toArray(),
            zoom: this.app.mapView.map.getZoom(),
            pitch: this.app.mapView.map.getPitch(),
            bearing: this.app.mapView.map.getBearing(),
            padding: this.app.mapView.map.getPadding(),
          }
        : null,
    };
  }
  // 질문 창이 읽는 자료. 기본은 지금 단위(주요상권·행정동)의 자료이고,
  // envFor(다른 단위)는 그 단위의 원본 자료와 그 단위에 기억해 둔 선택·지표·업종을 돌려준다(화면은 바꾸지 않는다).
  envFor(unit = this.state.unit) {
    if (!this.app.units.sources[unit]) throw Error('지원하지 않는 화면 단위입니다.');
    const now = unit === this.state.unit,
      hot = unit === 'hotplace',
      H = this.app.context.data?.hotplaces;
    // 주요상권 화면의 정의 조회는 원본 지표 정의에 걸친 동네 값 정의(접근성 점수·방문인구·보행로 경사·역까지 거리)를 더한다.
    const ours = (this.app.context.evidence?.documents || []).filter(d =>
      ['method-access', 'method-living', 'metric-walk_slope', 'metric-station'].includes(d.id),
    );
    const data = now ? this.app.context.original : this.app.units.sources[unit];
    const m = now
      ? null
      : this.app.units.memory[unit] || {
          metric: data.metrics[0].key,
          selected: null,
          pins: [],
          highlights: [],
          industry: 'all',
        };
    return {
      data,
      context: hot ? H : this.app.context.data,
      industry: industryData,
      evidence:
        hot && H
          ? {
              documents: [...H.evidence, ...ours],
            }
          : this.app.context.evidence,
      transit: hot && H ? H.transit : transitData,
      state: now
        ? {
            ...structuredClone(this.state),
            industry: this.app.context.industryChoice,
          }
        : {
            ...structuredClone(this.state),
            unit,
            metric: m.metric,
            selected: m.selected,
            pins: [...m.pins],
            highlights: [...(m.highlights || [])],
            industry: m.industry,
          },
    };
  }
  env() {
    return this.envFor(this.state.unit);
  }
  #restore(before) {
    // 질문이 연 '이 자리 어때요?'는 되돌리면 닫는다(질문 전에 열려 있었으면 그대로 둔다)
    if (!before.spot && this.app.spotLauncher?.isOpen) this.app.spotLauncher.close(false);
    if (this.app.mapView.ready) this.app.mapView.map.stop();
    if (before.state.unit !== this.state.unit) this.app.unitSwitcher.set(before.state.unit);
    this.app.context.applyIndustry(before.industry);
    Object.assign(this.state, structuredClone(before.state));
    $('search').value = before.search;
    $('district').value = before.district;
    $('sort').value = before.sort;
    $('storePoints').checked = before.stores;
    $('compareCount').textContent = this.state.pins.length;
    this.app.render();
    this.app.mapView.setMode(this.state.mode);
    if (this.state.drawer === 'compare') this.app.compare.show();
    else this.app.layout.openDrawer(this.state.drawer);
    this.app.layout.setCollapsed(before.collapsed);
    this.app.stores.render();
    if (this.app.mapView.ready && before.camera) this.app.mapView.map.jumpTo(before.camera);
  }
  #fit(ids) {
    if (!this.app.mapView.ready) return;
    if (innerWidth <= 1050 && !this.state.drawer && document.body.classList.contains('chat-is-open'))
      this.app.layout.setCollapsed(true);
    const bounds = new maplibregl.LngLatBounds();
    const extend = c => {
      if (typeof c[0] === 'number') bounds.extend(c);
      else c.forEach(extend);
    };
    for (const id of ids) {
      const f = this.app.units.boundaries.features.find(x => x.properties.id === id);
      if (f) extend(f.geometry.coordinates);
    }
    // fitBounds 의 padding 은 지도에 남아 있는 여백에 더해진다. 앞선 이동이 남긴 여백을 먼저 지워야 화면에 맞출 수 있다.
    this.app.mapView.map.setPadding({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
    this.app.mapView.map.fitBounds(bounds, {
      padding: this.app.layout.mapPadding(),
      maxZoom: 14.5,
      duration: 0,
    });
  }
  #showReport(result) {
    this.app.reports.last = this.app.stats.report(result.data, result.ids);
    this.app.reports.last.query_id = result.query_id;
    this.app.reports.last.industry = result.data.meta.industry;
    this.app.context.decorateReport(this.app.reports.last, result.ids, result.industry);
    this.app.reports.last.limitations = this.app.reports.last.limitations.filter(
      x => !x.includes('업종별 분석이 아닌'),
    );
    this.app.reports.last.method += ' 채팅에서 확정한 데이터 사본을 사용하며 현재 화면 조건과 독립적입니다.';
    $('reportBody').innerHTML = this.app.reportRenderer.render(this.app.reports.last, {
      metric: result.metric,
    });
    $('reportDialog').showModal();
  }
  #validate(actions) {
    if (!this.app.context.data || !industryData) throw Error('자료를 읽는 중입니다. 잠시 후 다시 요청해주세요.');
    // 단위 바꾸기가 앞에 있으면 그 뒤 동작은 바뀐 단위의 자료로 검사한다.
    let e = this.env();
    const idsOk = (ids, max) =>
      Array.isArray(ids) &&
      ids.length > 0 &&
      ids.length <= max &&
      new Set(ids).size === ids.length &&
      ids.every(id => e.data.records.some(r => r.id === id));
    actions.forEach((a, i) => {
      switch (a.type) {
        case 'unit':
          if (i !== 0 || !['hotplace', 'dong'].includes(a.value))
            throw Error('화면 단위 바꾸기는 맨 앞에 한 번만 할 수 있습니다.');
          e = this.envFor(a.value);
          break;
        case 'industry':
          this.app.commands.dataFor(e, a.value);
          break;
        case 'metric':
          if (!e.data.metrics.some(m => m.key === a.value)) throw Error('이 자료에서 사용할 수 없는 지표입니다.');
          break;
        case 'mode':
          if (!['2d', '3d'].includes(a.value)) throw Error('지원하지 않는 지도 모드입니다.');
          break;
        case 'deselect':
          break;
        case 'select':
          if (!idsOk([a.id], 1))
            throw Error(this.app.units.word() + '을(를) 찾지 못했습니다. 지금 화면 단위를 확인해주세요.');
          break;
        case 'compare':
        case 'highlight':
          if (!idsOk(a.ids, a.type === 'compare' ? 3 : 10))
            throw Error('대상 ' + this.app.units.word() + ' 또는 개수 제한을 확인해주세요.');
          break;
        case 'stores':
          if (typeof a.value !== 'boolean' || !this.app.mapView.ready)
            throw Error('지도가 준비된 후 업소 위치를 요청해주세요.');
          break;
        case 'report':
          if (!a.result?.data || !idsOk(a.result.ids, 3)) throw Error('리포트 결과를 확인해주세요.');
          break;
        case 'spot':
          if (!this.app.spot || !this.app.spotLauncher) throw Error("'이 자리 어때요?' 화면을 쓸 수 없습니다.");
          if (!['analyze', 'rank', 'similar', 'open'].includes(a.view)) throw Error("'이 자리 어때요?'에서 할 수 없는 동작입니다.");
          break;
        default:
          throw Error('허용되지 않은 동작입니다.');
      }
      if (['select', 'highlight'].includes(a.type) && !this.app.mapView.ready)
        throw Error('지도가 아직 준비되지 않았습니다. 조회 결과를 확인하고 지도 로딩 후 적용해주세요.');
    });
  }
  // 동작을 적용한다. spot 동작이 있으면 그 계산(SpotPanel.run)이 끝나면 풀리는 약속을 돌려준다(채팅 답에 씀).
  execute(id, actions, expected) {
    if (this.#executed.has(id)) throw Error('이미 적용한 요청입니다.');
    if (expected !== this.#revision) throw Error('화면 조건이 바뀌었습니다. 현재 화면에 적용 버튼을 눌러주세요.');
    this.#validate(actions);
    const before = this.#snapshot();
    this.#applying = true;
    let spot = null;
    try {
      // '이 자리 어때요?'가 열린 채 다른 화면 동작이 오면 먼저 닫는다(가려진 지도 화면만 바뀌어 보이지 않는 일이 없게)
      if (this.app.spotLauncher?.isOpen && !actions.some(a => a.type === 'spot')) this.app.spotLauncher.close(false);
      for (const a of actions) {
        switch (a.type) {
          case 'unit':
            this.app.unitSwitcher.set(a.value);
            break;
          case 'industry':
            this.app.context.applyIndustry(a.value);
            break;
          case 'metric':
            this.app.sidebar.changeMetric(a.value);
            break;
          case 'mode':
            this.app.mapView.setMode(a.value);
            break;
          case 'select':
            this.state.highlights = [];
            this.app.detail.select(a.id);
            this.#fit([a.id]);
            break;
          case 'deselect':
            this.app.detail.clear();
            break;
          case 'stores':
            $('storePoints').checked = a.value;
            this.app.stores.render();
            break;
          case 'highlight':
            $('search').value = '';
            $('district').value = '';
            this.state.highlights = [...a.ids];
            this.state.selected = a.ids[0];
            this.app.layout.openDrawer(null);
            this.app.render();
            this.#fit(a.ids);
            break;
          case 'compare':
            this.state.pins = [...a.ids];
            $('compareCount').textContent = this.state.pins.length;
            this.app.render();
            this.app.compare.show();
            break;
          case 'report':
            this.#showReport(a.result);
            break;
          case 'spot':
            spot = this.app.spot.run(a);
            break;
        }
      }
      this.#revision++;
      this.#executed.add(id);
      this.#undoRecord = actions.some(a => a.type === 'report')
        ? null
        : {
            before,
            revision: this.#revision,
          };
      return spot;
    } catch (error) {
      this.#restore(before);
      this.#revision++;
      this.#undoRecord = null;
      throw error;
    } finally {
      this.#applying = false;
      window.dispatchEvent(new Event('chat-state-change'));
    }
  }
  undo() {
    if (!this.#undoRecord || this.#undoRecord.revision !== this.#revision)
      throw Error('이후 화면이 변경되어 이전 실행을 되돌릴 수 없습니다.');
    this.#applying = true;
    try {
      this.#restore(this.#undoRecord.before);
      this.#revision++;
      this.#undoRecord = null;
    } finally {
      this.#applying = false;
      window.dispatchEvent(new Event('chat-state-change'));
    }
  }
  get revision() {
    return this.#revision;
  }
  get canUndo() {
    return !!this.#undoRecord;
  }
  get undoRevision() {
    return this.#undoRecord?.revision;
  }
}
