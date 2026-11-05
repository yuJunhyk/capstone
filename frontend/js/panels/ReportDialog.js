import { $, esc } from '../core/dom.js';
import { unitText } from '../state/UnitStore.js';
import { Component } from '../core/Component.js';
import { ReportMap } from '../report/ReportMap.js';
import { ReportCharts } from '../report/ReportCharts.js';
import { ReportComparisonMap } from '../report/ReportComparisonMap.js';

/** 리포트 창과 자료 정보 창. */
export class ReportDialog extends Component {
  last;
  #map;
  #charts;
  #comparison;
  #cleanup() {
    this.#map?.destroy(); this.#map = null;
    this.#charts?.destroy(); this.#charts = null;
    this.#comparison?.destroy(); this.#comparison = null;
  }
  open(ids) {
    if (!ids.length || ids.some(id => id == null)) return;
    this.#cleanup();
    const report = this.app.stats.report(this.app.units.data, ids);
    this.last = this.app.context?.decorateReport(report, ids) ?? report;
    $('reportBody').innerHTML = this.app.reportRenderer.render(this.last, {
      metric: this.state.metric,
    });
    $('reportDialog').showModal();
    this.#map = new ReportMap($('reportBody'), this.last, this.app.units.shapes[this.last.unit]);
    this.#charts = new ReportCharts($('reportBody'));
    this.#comparison = new ReportComparisonMap($('reportBody'), this.last, this.app.units.shapes[this.last.unit]);
  }
  #openSources() {
    $('sourceBody').innerHTML =
      `<p>${esc(this.app.units.data.meta.coverage)} ${esc(this.app.units.data.meta.purpose)}</p><p>${unitText[this.state.unit].post} 바닥 크기는 모든 곳이 같습니다. 같은 화면에서 기둥 높이는 지표 값에 비례하며, 지역 필터를 바꿔도 ${unitText[this.state.unit].scope} 전체의 최댓값 기준을 유지합니다. 축소 화면에서는 보기 쉽게 높이와 폭을 함께 최대 4배까지 키웁니다.</p><table><thead><tr><th>지표</th><th>정의</th><th>기준</th></tr></thead><tbody>${this.app.units.data.metrics.map(m => `<tr><th>${esc(m.label)}</th><td>${esc(m.definition)} (${esc(m.unit)})<br><small>${esc(m.note)}</small></td><td>${esc(m.period)}</td></tr>`).join('')}</tbody></table><h3>주의</h3><ul>${(this.app.units.data.meta.limitations || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul><h3>출처 표기</h3><ul>${(this.app.units.data.meta.credits || []).map(x => `<li><b>${esc(x.name)}</b> · ${esc(x.text)}</li>`).join('')}</ul>`;
    $('sourceDialog').showModal();
  }
  start() {
    $('sourceOpen').onclick = (...args) => this.#openSources(...args);
    document.querySelectorAll('[data-close]').forEach(b => (b.onclick = () => $(b.dataset.close).close()));
    $('reportDialog').addEventListener('close', () => this.#cleanup());
    $('printReport').onclick = async () => {
      const button = $('printReport'), map = this.#map, comparison = this.#comparison;
      button.disabled = true;
      try {
        await Promise.all([map?.preparePrint(), comparison?.preparePrint()]);
      } finally { button.disabled = false; }
      if ($('reportDialog').open && this.#map === map) window.print();
    };
    $('downloadReport').onclick = () => {
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(this.last, null, 2)], {
          type: 'application/json;charset=utf-8',
        }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = '부산_' + this.app.units.word() + '리포트_' + this.last.records.map(r => r.id).join('_') + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
  }
}
