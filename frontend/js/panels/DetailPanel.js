import { $, esc, fmt } from '../core/dom.js';
import { unitText } from '../state/UnitStore.js';
import { Component } from '../core/Component.js';

/** 정보 서랍의 윗부분: 고른 곳의 이름·지표 값·순위. 곳 고르기와 선택 해제, 비교 담기도 맡는다. */
export class DetailPanel extends Component {
  select(id, fly = false) {
    clearTimeout(this.app.mapView.clearTimer);
    this.app.layout.signalMapChange();
    if (!this.app.units.data.records.some(r => r.id === id)) return;
    this.state.selected = id;
    this.render();
    this.app.sidebar.renderRanking();
    this.app.mapView.update();
    this.app.layout.openDrawer('detail');
    $('inspectorBody').scrollTop = 0;
    this.app.layout.signalSelection();
    if (fly) this.app.mapView.focusPlace();
  }
  // 선택을 해제한다. 비교에 담은 곳(s.pins)은 선택과 별개라 그대로 둔다.
  // 질문 창과 화면 동작(deselect)도 이 이름으로 부른다. 해제한 것이 있으면 true 를 돌려준다.
  clear() {
    clearTimeout(this.app.mapView.clearTimer);
    if (this.state.selected == null) return false;
    this.app.layout.signalMapChange();
    this.state.selected = null;
    if (this.state.drawer === 'detail') this.app.layout.openDrawer(null);
    this.app.render();
    this.app.layout.flashNote('선택을 해제했습니다');
    return true;
  }
  render() {
    this.#renderBase();
    this.app.info?.render();
  }
  #renderBase() {
    const r = this.app.units.selected(),
      m = this.app.units.metric();
    // 고른 곳이 없으면 안내 두 줄과 닫기 버튼만 보이고 나머지 칸은 숨긴다(commercial-living.css 의 .is-empty).
    $('inspectorBody').classList.toggle('is-empty', !r);
    $('noSelection').hidden = !!r;
    for (const id of ['selectionClear', 'focusBoundary', 'pin', 'reportOpen'])
      if ($(id).disabled !== !r) $(id).disabled = !r;
    if (!r) {
      $('place').selectedIndex = -1;
      $('noSelectionTitle').textContent = unitText[this.state.unit].none;
      return;
    }
    const rank = this.app.stats.rank(this.app.units.data.records, this.state.metric, r.values[this.state.metric]);
    $('place').value = r.id;
    $('placeName').textContent = r.name;
    $('address').textContent = r.address;
    $('selectedMetric').textContent = m.definition + ' · ' + m.period;
    $('detailValue').innerHTML =
      r.values[this.state.metric] == null
        ? `<div class="missing-value">자료 미제공</div><p class="hint">${esc(r.display[this.state.metric] || '화면 미표시')}</p>`
        : `<div class="big">${fmt(r.values[this.state.metric])}<span class="unit">${m.unit}</span></div>`;
    $('rankSummary').innerHTML =
      `<b>${rank == null ? '수치 미제공' : `${unitText[this.state.unit].scope} ${this.app.units.data.records.filter(x => Number.isFinite(x.values[this.state.metric])).length}곳 중 ${rank}위`}</b><span>중앙값 ${fmt(this.app.stats.median(this.app.units.data.records.map(x => x.values[this.state.metric])))} ${m.unit}</span>`;
    const cell = x =>
      `<button class="indicator${x.group ? ' is-dong' : ''}" data-metric="${x.key}" aria-pressed="${this.state.metric === x.key}" aria-label="${x.label} 지도 보기"><span class="label">${x.label}<span class="date">${x.period}</span></span><strong>${fmt(r.values[x.key])}${r.values[x.key] == null ? '' : `<small> ${x.unit}</small>`}</strong></button>`;
    // 주요상권 화면에서는 원래 지표 뒤에 "걸친 동네 값"(주된 행정동의 값)을 따로 묶어 보여 준다.
    const extra = this.app.units.data.metrics.filter(x => x.group);
    $('indicatorGrid').innerHTML =
      this.app.units.data.metrics
        .filter(x => !x.group)
        .map(cell)
        .join('') +
      (extra.length
        ? `<p class="indicator-group"><b>걸친 동네 값</b><span>주된 행정동 <em>${esc(r.main_dong.name)}</em> 전체의 값 · 상권 값이 아님</span></p>` +
          extra.map(cell).join('')
        : '');
    $('indicatorGrid')
      .querySelectorAll('[data-metric]')
      .forEach(b => (b.onclick = () => this.app.sidebar.changeMetric(b.dataset.metric)));
    const pinned = this.state.pins.includes(r.id);
    $('pin').textContent = pinned ? '비교에서 제거' : '비교에 추가';
    $('pin').setAttribute('aria-pressed', String(pinned));
    $('pinStatus').textContent = this.app.sidebar.visibleRecords().some(x => x.id === r.id)
      ? ''
      : '현재 검색 조건에 포함되지 않은 ' + this.app.units.word() + '입니다.';
  }
  #pin() {
    if (!this.app.units.selected()) return;
    this.app.layout.signalMapChange();
    const index = this.state.pins.indexOf(this.state.selected);
    if (index >= 0) this.state.pins.splice(index, 1);
    else if (this.state.pins.length < 3) this.state.pins.push(this.state.selected);
    else {
      $('pinStatus').textContent = '3곳을 선택했습니다. 다른 후보를 추가하려면 비교에서 한 곳을 빼주세요.';
      return;
    }
    $('compareCount').textContent = this.state.pins.length;
    this.render();
    this.app.mapView.update();
  }
  start() {
    $('place').onchange = () => this.select($('place').value, true);
    $('pin').onclick = (...args) => this.#pin(...args);
    $('reportOpen').onclick = () => {
      if (this.app.units.selected()) this.app.reports.open([this.state.selected]);
    };
    $('focusBoundary').onclick = () => this.app.mapView.focusPlace(true);
    // 선택 해제 버튼과 빈 안내의 닫기 버튼. 누른 버튼이 사라지므로 초점을 정보 탭으로 돌려준다.
    $('selectionClear').onclick = () => {
      this.clear();
      $('detailOpen').focus();
    };
    $('noSelectionClose').onclick = () => {
      this.app.layout.openDrawer(null);
      $('detailOpen').focus();
    };
  }
}
