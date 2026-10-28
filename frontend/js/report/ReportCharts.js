/** 리포트 DOM의 원값만 읽는다. 수치 계산이나 메인 지도 상태를 변경하지 않는다. */
export function nearestIndex(x, left, right, count) {
  if (count <= 1 || right <= left) return 0;
  return Math.max(0, Math.min(count - 1, Math.round((x - left) / (right - left) * (count - 1))));
}

export function detailValue(value, unit = '') {
  return Number.isFinite(value) ? value.toLocaleString('ko-KR', { maximumFractionDigits: 6 }) + unit : '미제공';
}

export function seriesDetail(data, index) {
  return { title: data.labels[index], rows: data.series.map(s => ({
    label: s.name + ' · ' + data.metric, value: s.values[index], unit: s.unit,
  })) };
}

export class ReportCharts {
  constructor(root) {
    this.root = root;
    this.abort = new AbortController();
    this.tip = document.createElement('div');
    this.tip.className = 'report-chart-tooltip';
    this.tip.id = 'report-chart-tooltip';
    this.tip.setAttribute('role', 'status');
    this.tip.setAttribute('aria-live', 'polite');
    this.tip.hidden = true;
    root.closest('dialog').append(this.tip);
    const on = (el, event, fn, options = {}) => el.addEventListener(event, fn, { ...options, signal: this.abort.signal });
    on(root, 'pointermove', e => this.#inspect(e));
    on(root, 'pointerdown', e => this.#inspect(e));
    on(root, 'pointerleave', () => this.#hide());
    on(root, 'focusin', e => this.#inspect(e));
    on(root, 'focusout', () => this.#hide());
    on(root, 'keydown', e => this.#key(e));
    on(root.closest('dialog'), 'scroll', () => this.#hide(), { capture: true });
    on(window, 'resize', () => this.#hide());
    on(window, 'beforeprint', () => this.#hide());
  }

  #inspect(event, forcedIndex) {
    const target = event.target.closest?.('[data-report-series], [data-report-tip]');
    if (!target || !this.root.contains(target)) { this.#hide(); return; }
    // 포인터 선택 직후 생기는 focusin이 터치로 고른 시점을 0시로 되돌리지 않는다.
    if (event.type === 'focusin' && this.target === target && !this.tip.hidden) return;
    if (this.target !== target) this.#hide();
    this.target = target;
    const rect = target.getBoundingClientRect();
    let detail;
    if (target.dataset.reportSeries) {
      const data = JSON.parse(target.dataset.reportSeries);
      const point = target.createSVGPoint();
      point.x = event.clientX ?? rect.left; point.y = event.clientY ?? rect.top;
      const matrix = target.getScreenCTM();
      const x = matrix ? point.matrixTransform(matrix.inverse()).x : data.left;
      this.index = forcedIndex ?? (event.type === 'focusin' ? 0 : nearestIndex(x, data.left, data.right, data.labels.length));
      detail = seriesDetail(data, this.index);
      if (!this.guide) {
        this.guide = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        this.guide.setAttribute('class', 'report-chart-guide');
        target.append(this.guide);
      }
      const xx = data.left + this.index / Math.max(1, data.labels.length - 1) * (data.right - data.left);
      for (const [key, value] of Object.entries({ x1: xx, x2: xx, y1: data.top, y2: data.bottom })) this.guide.setAttribute(key, value);
    } else detail = JSON.parse(target.dataset.reportTip);
    this.tip.replaceChildren();
    const heading = document.createElement('strong');
    heading.textContent = detail.title;
    this.tip.append(heading);
    for (const row of detail.rows) {
      const line = document.createElement('div');
      line.textContent = row.label + ': ' + detailValue(row.value, row.unit);
      this.tip.append(line);
    }
    this.tip.hidden = false;
    target.setAttribute('aria-describedby', this.tip.id);
    const bounds = this.root.closest('dialog').getBoundingClientRect();
    const left = Math.max(8, bounds.left + 8), right = Math.min(innerWidth - 8, bounds.right - 8);
    const top = Math.max(8, bounds.top + 8), bottom = Math.min(innerHeight - 8, bounds.bottom - 8);
    this.tip.style.maxWidth = Math.max(100, right - left) + 'px';
    const w = this.tip.offsetWidth, h = this.tip.offsetHeight;
    let px = event.clientX ?? (rect.left + rect.width / 2);
    let py = event.clientY ?? rect.top;
    this.tip.style.left = Math.max(left, Math.min(right - w, px + 14)) + 'px';
    this.tip.style.top = Math.max(top, Math.min(bottom - h, py + 18 + h > bottom ? py - h - 12 : py + 18)) + 'px';
  }

  #key(event) {
    if (event.key === 'Escape' && !this.tip.hidden) { event.preventDefault(); event.stopPropagation(); this.#hide(); return; }
    const target = event.target.closest?.('[data-report-series], [data-report-tip]');
    if (!target || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    if (target.dataset.reportSeries) {
      const count = JSON.parse(target.dataset.reportSeries).labels.length;
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : (this.index || 0) + (['ArrowLeft', 'ArrowDown'].includes(event.key) ? -1 : ['ArrowRight', 'ArrowUp'].includes(event.key) ? 1 : 0);
      this.#inspect(event, Math.max(0, Math.min(count - 1, index)));
    } else {
      const items = [...this.root.querySelectorAll('[data-report-tip]')];
      const offset = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : 0;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : Math.max(0, Math.min(items.length - 1, items.indexOf(target) + offset));
      items[next]?.focus();
      this.#inspect({ target: items[next], type: 'focusin' });
    }
  }

  #hide() {
    this.tip.hidden = true;
    this.target?.removeAttribute('aria-describedby');
    this.guide?.remove(); this.guide = null;
  }
  destroy() { this.abort.abort(); this.#hide(); this.tip.remove(); }
}
