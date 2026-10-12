import { $, esc } from '../core/dom.js';
import { Component } from '../core/Component.js';

/** 비교 서랍: 담은 곳(최대 3곳)을 레이더와 지표별 값으로 비교한다. */
export class ComparePanel extends Component {
  show() {
    this.#showBase();
    this.app.living?.renderCompare();
  }
  #showBase() {
    const records = this.state.pins.map(id => this.app.units.data.records.find(r => r.id === id));
    const report = this.app.stats.report(this.app.units.data, this.state.pins);
    $('comparisonBody').innerHTML = records.length
      ? '<div class="compare-controls">' +
        records
          .map(
            (r, i) =>
              '<button style="border-left:4px solid ' +
              ['#f04e6a', '#2869de', '#15988e'][i] +
              '" data-remove="' +
              r.id +
              '">' +
              esc(r.name) +
              '<span>제거 ×</span></button>',
          )
          .join('') +
        '</div>' +
        this.app.reportRenderer.comparison(report, {
          compact: true,
        }) +
        '<button id="comparisonReport" class="wide primary">' +
        records.length +
        '곳 리포트 열기</button>'
      : '<p class="empty">지역을 선택한 후 비교에 추가하세요.</p>';
    $('comparisonBody')
      .querySelectorAll('[data-remove]')
      .forEach(
        b =>
          (b.onclick = () => {
            this.state.pins = this.state.pins.filter(x => x !== b.dataset.remove);
            $('compareCount').textContent = this.state.pins.length;
            this.app.detail.render();
            this.app.mapView.update();
            this.show();
          }),
      );
    if ($('comparisonReport')) $('comparisonReport').onclick = () => this.app.reports.open(this.state.pins);
    this.app.layout.openDrawer('compare');
  }
  start() {
    $('compareOpen').onclick = () => (this.state.drawer === 'compare' ? this.app.layout.openDrawer(null) : this.show());
  }
}
