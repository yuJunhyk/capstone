import { $, fmt } from '../core/dom.js';
import { Component } from '../core/Component.js';

/** 화면 단위 바꾸기(주요상권 ↔ 행정동). 단위마다 기억해 둔 선택·지표·업종·검색 조건을 되살린다. */
export class UnitSwitcher extends Component {
  /* 단위 바꾸기. D·B·originalCommercial 을 그 단위 자료로 갈아 끼우고, 단위마다 기억해 둔 선택·지표·비교 담기·업종·검색 조건을 되살린다.
     지도 화면(중심·확대)은 그대로 둔다. selectId 를 주면 그곳을 골라 상세를 연다. 기억해 둔 선택이 없으면(null) 고른 곳 없이 연다. */
  set(next, selectId = null) {
    if (!this.app.units.sources[next]) return;
    this.app.layout.signalMapChange();
    $('analysisFrom').hidden = true;
    if (next !== this.state.unit) {
      this.app.units.memory[this.state.unit] = {
        metric: this.state.metric,
        selected: this.state.selected,
        pins: this.state.pins,
        highlights: this.state.highlights,
        industry: this.app.context.industryChoice,
        search: $('search').value,
        district: $('district').value,
        sort: $('sort').value,
      };
      const m = this.app.units.memory[next],
        fresh = structuredClone(this.app.units.sources[next]);
      this.state.unit = next;
      this.app.units.boundaries = this.app.units.shapes[next];
      this.app.context.original = this.app.units.sources[next];
      Object.assign(this.state, {
        metric: m.metric,
        selected: m.selected,
        pins: [...m.pins],
        highlights: [...m.highlights],
      });
      this.app.units.data.records = fresh.records;
      this.app.units.data.metrics = fresh.metrics;
      this.app.units.data.meta = fresh.meta;
      this.app.context.industryChoice = m.industry;
      // 색칠·분석 화면은 행정동 자료라 주요상권 화면에서는 끈다.
      if (next === 'hotplace') {
        this.state.layers = [];
        this.state.classPick = null;
        this.state.panel = null;
      }
      $('storePoints').checked = false;
      $('storeLabel').textContent = next === 'hotplace' ? '상권 안 업소 위치 표시' : '동네 안 점포 위치 표시';
      $(next === 'hotplace' ? 'placeStoreSlot' : 'dongStoreSlot').append($('storeBox'));
      this.app.sidebar.applyUnit();
      $('search').value = m.search;
      $('district').value = m.district;
      $('sort').value = m.sort;
      this.status();
      window.dispatchEvent(new Event('unit-change'));
    }
    if (selectId && this.app.units.data.records.some(r => r.id === selectId)) {
      this.state.selected = selectId;
      this.state.highlights = [];
    }
    if (this.app.context.data) this.app.context.applyIndustry(this.app.context.industryChoice);
    else this.app.render();
    if (selectId) this.app.layout.openDrawer('detail');
    else if (this.state.drawer === 'compare') this.app.compare.show();
    else this.app.layout.openDrawer(this.state.drawer);
    if (selectId) {
      $('inspectorBody').scrollTop = 0;
      this.app.mapView.focusPlace(true);
    }
  }
  status() {
    $('queryOpen').firstChild.textContent = this.app.units.word() + '에 대해 질문하기 ';
    if (!this.app.context.data) return;
    const H = this.app.context.hotplaces();
    $('contextLoad').textContent =
      this.state.unit === 'hotplace'
        ? `주요상권 ${fmt(H.places.length)}곳 · 도시철도 ${fmt(H.transit.stations.length)}개 역번호 · 상권 안 업소 집계`
        : `부산 점포 ${fmt(this.app.context.data.busan_store_total)}개 · 행정동 ${this.app.context.data.areas.length}곳`;
  }
}
