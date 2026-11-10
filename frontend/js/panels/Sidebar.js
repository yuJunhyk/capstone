import { $, esc, fmt } from '../core/dom.js';
import { metricFamilies, sidebarMetrics, unitText } from '../state/UnitStore.js';
import { Component } from '../core/Component.js';

/** 왼쪽 패널: 검색·지역 필터, 분석 지표 버튼(경사 묶음 포함), 순위 목록, 단위에 딸린 글자. */
export class Sidebar extends Component {
  visibleRecords() {
    return this.app.units.data.records.filter(
      r =>
        (!$('district').value || r.district === $('district').value) &&
        (!$('search').value.trim() || (r.name + ' ' + r.address).includes($('search').value.trim())),
    );
  }
  renderRanking() {
    const m = this.app.units.metric(),
      rows = this.app.stats.sorted(this.visibleRecords(), this.state.metric),
      max = this.app.units.maxValue(this.state.metric);
    if ($('sort').value === 'asc')
      rows.sort(
        (a, b) =>
          Number(a.values[this.state.metric] == null) - Number(b.values[this.state.metric] == null) ||
          a.values[this.state.metric] - b.values[this.state.metric],
      );
    $('resultCount').textContent = rows.length + ' / ' + this.app.units.data.records.length + '곳';
    $('ranking').innerHTML = rows.length
      ? rows
          .map(
            r =>
              `<button class="rank-item ${this.state.highlights.includes(r.id) ? 'is-highlighted' : ''}" data-id="${r.id}" aria-pressed="${r.id === this.state.selected}" aria-label="${esc(r.name)}, ${this.app.units.valueLabel(r, m)}"><span class="rank-line"><span class="number">${this.app.stats.rank(this.app.units.data.records, this.state.metric, r.values[this.state.metric]) ?? '—'}</span><span class="rank-name">${esc(r.name)}</span><span class="rank-value">${fmt(r.values[this.state.metric])}${r.values[this.state.metric] == null ? '' : `<small> ${m.unit}</small>`}</span></span><div class="bar-track"><div class="bar-fill" style="width:${((r.values[this.state.metric] ?? 0) / (max || 1)) * 100}%"></div></div></button>`,
          )
          .join('')
      : '<p class="empty">검색 결과가 없습니다.<br>검색어 또는 지역을 바꿔주세요.</p>';
    $('ranking')
      .querySelectorAll('[data-id]')
      .forEach(b => (b.onclick = () => this.app.detail.select(b.dataset.id, true)));
  }
  changeMetric(key) {
    this.state.metric = key;
    $('metric').value = key;
    this.app.render();
  }
  // 분석 지표 버튼. 한 줄에 4개씩 놓인다(commercial.css). 묶음 지표(경사)는 첫 종류 자리에 버튼 하나만 두고,
  // 종류를 고르는 줄은 그 버튼이 놓인 줄 바로 아래에 끼운다. 열고 닫기와 눌린 표시는 syncPills() 가 맞춘다.
  #pillsHTML() {
    const metrics = sidebarMetrics(this.state.unit, this.app.units.data.metrics);
    const families = metricFamilies[this.state.unit] || [],
      find = key => this.app.units.data.metrics.find(m => m.key === key);
    const button = m =>
      `<button type="button" data-metric="${m.key}"${m.group ? ' class="is-dong"' : ''} aria-pressed="false" title="${esc(m.definition)}">${esc(this.state.unit === 'dong' && m.key === 'residents' ? '인구수' : m.label)}</button>`;
    const out = [];
    let column = 0,
      rows = [];
    const endRow = () => {
      out.push(...rows);
      rows = [];
      column = 0;
    };
    metrics.forEach((m, i) => {
      // 걸친 동네 값(주된 행정동의 값)은 원래 지표와 줄을 나눠 따로 묶는다.
      if (m.group && !metrics[i - 1]?.group) {
        endRow();
        out.push('<span class="pill-group">걸친 동네 값 <small>주된 행정동</small></span>');
      }
      const family = families.find(f => f.keys.includes(m.key));
      if (family) {
        const kinds = family.keys.map(find).filter(Boolean);
        if (m !== kinds[0]) return;
        out.push(
          `<button type="button" data-family="${family.id}"${m.group ? ' class="is-dong"' : ''} aria-pressed="false" aria-expanded="false" aria-controls="pillFamily-${family.id}" title="${esc(kinds.map(x => x.label).join(' · '))}">${esc(family.label)}</button>`,
        );
        rows.push(
          `<div id="pillFamily-${family.id}" class="pill-family" role="group" aria-label="${esc(family.label)} 종류" hidden><span>${esc(family.label)} 종류</span>${kinds.map(button).join('')}</div>`,
        );
      } else out.push(button(m));
      if (++column === 4) endRow();
    });
    endRow();
    return out.join('');
  }
  syncPills() {
    for (const button of $('metricPills').querySelectorAll('[data-metric]'))
      button.setAttribute('aria-pressed', String(button.dataset.metric === this.state.metric));
    const family = this.app.units.familyOf(this.state.metric);
    if (family) this.app.units.familyPick[this.state.unit + ':' + family.id] = this.state.metric;
    for (const button of $('metricPills').querySelectorAll('[data-family]')) {
      const on = button.dataset.family === family?.id;
      button.setAttribute('aria-pressed', String(on));
      button.setAttribute('aria-expanded', String(on));
      $('pillFamily-' + button.dataset.family).hidden = !on;
    }
  }
  // 단위에 딸린 글자·선택 목록·지표 버튼·이름표를 다시 만든다. 처음 한 번과 단위를 바꿀 때 부른다.
  applyUnit() {
    const t = unitText[this.state.unit];
    document.body.dataset.unit = this.state.unit;
    for (const button of $('unitSwitch').querySelectorAll('[data-unit]')) {
      button.setAttribute('aria-pressed', String(button.dataset.unit === this.state.unit));
    }
    document.querySelector('.brand .subtitle').textContent =
      t.subtitle + ' ' + this.app.units.sources[this.state.unit].records.length + '곳';
    document.querySelector('.list-heading h2').textContent = t.word + ' 목록';
    $('ranking').setAttribute('aria-label', t.word + ' 목록');
    $('search').placeholder = t.search;
    document.querySelector('label[for=search]').textContent = t.search;
    document.querySelector('label[for=place]').textContent = t.word + ' 선택';
    $('detailOpen').textContent = t.word + ' 정보';
    $('reportTitle').textContent = t.word + ' 리포트';
    $('map').setAttribute('aria-label', t.map);
    $('drawer').setAttribute('aria-label', t.word + ' 상세 및 비교');
    this.app.layout.flashNote();
    $('metric').innerHTML = sidebarMetrics(this.state.unit, this.app.units.data.metrics)
      .map(m => `<option value="${m.key}">${m.label} · ${m.unit}</option>`)
      .join('');
    $('metric').value = this.state.metric;
    $('metricPills').innerHTML = this.#pillsHTML();
    this.syncPills();
    $('district').innerHTML =
      '<option value="">부산 전체</option>' +
      [...new Set(this.app.units.data.records.map(r => r.district))]
        .sort((a, b) => a.localeCompare(b, 'ko'))
        .map(x => `<option>${esc(x)}</option>`)
        .join('');
    $('place').innerHTML = [...this.app.units.data.records]
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
      .map(r => `<option value="${r.id}">${esc(r.name)}</option>`)
      .join('');
    $('compareCount').textContent = this.state.pins.length;
    if (this.app.mapView.ready) this.app.labels.rebuild();
  }
  start() {
    this.applyUnit();
    $('metricPills').onclick = event => {
      const button = event.target.closest('[data-metric],[data-family]');
      if (!button) return;
      if (button.dataset.metric) {
        this.changeMetric(button.dataset.metric);
        return;
      }
      // 묶음 버튼(경사)은 마지막에 본 종류를, 처음이면 첫 종류를 지표로 고른다. 이미 그 묶음을 보고 있으면 그대로 둔다.
      const family = metricFamilies[this.state.unit].find(f => f.id === button.dataset.family);
      if (this.app.units.familyOf(this.state.metric) !== family)
        this.changeMetric(
          this.app.units.familyPick[this.state.unit + ':' + family.id] ||
            family.keys.find(key => this.app.units.data.metrics.some(m => m.key === key)),
        );
    };
    $('unitSwitch').onclick = event => {
      const button = event.target.closest('[data-unit]');
      if (button) this.app.unitSwitcher.set(button.dataset.unit);
    };
    $('metric').onchange = () => this.changeMetric($('metric').value);
    $('district').onchange = (...args) => this.app.render(...args);
    $('search').oninput = (...args) => this.app.render(...args);
    $('sort').onchange = (...args) => this.renderRanking(...args);
    for (const [button, target] of [
      ['settingsOpen', 'settings'],
      ['filterOpen', 'filterExtra'],
    ])
      $(button).onclick = () => {
        $(target).hidden = !$(target).hidden;
        $(button).setAttribute('aria-expanded', String(!$(target).hidden));
      };
  }
}
