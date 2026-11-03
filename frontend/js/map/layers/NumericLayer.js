import { esc, fmt } from '../../core/dom.js';
import { AnalysisLayer, EMPTY_SCALE, NO_VALUE_COLOR } from './AnalysisLayer.js';

/** 값들의 20·40·60·80 백분위수. 값이 너무 적으면 단계를 만들지 않는다. */
export function quantileBreaks(values, round) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (v.length < 5) return null;
  return [0.2, 0.4, 0.6, 0.8].map(p => {
    const i = (v.length - 1) * p,
      low = Math.floor(i);
    return round(v[low] + (v[Math.ceil(i)] - v[low]) * (i - low));
  });
}

export const roundTenth = v => Math.round(v * 10) / 10;

/** 숫자 값을 5단계 색으로 칠하는 기능. 하위 클래스는 value() 와 breaks() 를 채운다. */
export class NumericLayer extends AnalysisLayer {
  /** 값의 단위. 하위 클래스가 필드로 정하고, 종류마다 단위가 다르면 getter 로 덮는다. */
  get unit() {
    return '';
  }

  /** 색 5단계를 나누는 경계 4개. 자료가 없으면 null. */
  breaks() {
    return null;
  }

  available() {
    return !!this.breaks();
  }

  /** 숫자를 화면에 적는 꼴(단위 없이) */
  format(v) {
    return fmt(Math.round(v));
  }

  /** 값 + 단위. 값이 없으면 '값 없음'. */
  text(v) {
    return v == null ? '값 없음' : this.format(v) + this.unit;
  }

  shade(v) {
    const b = this.breaks();
    if (v == null || !b) return NO_VALUE_COLOR;
    return this.colors[b.filter(x => v >= x).length];
  }

  label(record) {
    return this.text(this.value(record));
  }

  /** 그 안 동네 값의 중앙값. 한 곳뿐이면 그곳의 값이라 '중앙값'을 붙이지 않는다. */
  areaLabel(records) {
    const values = records.map(r => this.value(r)).filter(v => v != null);
    return values.length
      ? [values.length > 1 ? '중앙값' : '', this.text(this.app.stats.median(values)), this.app.labels.typicalHelp()]
      : ['', '값 없음', ''];
  }

  scaleLabel() {
    return '색 5단계 · 단위 ' + esc(this.unit);
  }

  /** 5단계 색 띠와 경계 숫자 */
  scaleHTML() {
    const b = this.breaks();
    if (!b) return EMPTY_SCALE;
    const t = b.map(v => this.format(v));
    const ranges = [
      t[0] + this.unit + ' 미만',
      ...[0, 1, 2].map(i => t[i] + '~' + t[i + 1] + this.unit),
      t[3] + this.unit + ' 이상',
    ];
    return `<div class="steps" role="img" aria-label="${esc(this.name)} 색 5단계: ${esc(ranges.join(', '))}">${this.colors.map((c, i) => `<i style="background:${c}" title="${esc(ranges[i])}"></i>`).join('')}</div><div class="ticks" aria-hidden="true">${t.map((x, i) => `<span style="left:${(i + 1) * 20}%">${esc(x)}</span>`).join('')}</div>`;
  }

  summary() {
    return '단위 ' + this.unit;
  }

  // ── 3D 높이(state.vizMode === '3d'): 동네 면을 값에 비례해 세운다. 색은 위의 5단계 그대로. ──

  /** 3D 높이의 기준 최댓값(이 값이 EXTRUDE_MAX_M 높이, 확대에 따라 낮아짐). 값이 없으면 null. */
  heightMax() {
    const values = this.app.units.sources.dong.records.map(r => this.value(r)).filter(v => v != null);
    const max = values.length ? Math.max(...values) : 0;
    return max > 0 ? max : null;
  }

  /** 3D 높이의 범례: 5단계 색 띠 + 지금 가장 높은 동네 한 줄. 높이(m)는 확대에 따라 바뀌므로 적지 않는다. */
  heightScaleHTML() {
    if (!this.breaks()) return EMPTY_SCALE;
    let top = null,
      topValue = -Infinity;
    for (const r of this.app.units.sources.dong.records) {
      const v = this.value(r);
      if (v != null && v > topValue) [top, topValue] = [r, v];
    }
    const line = top ? `높이: 값에 비례(가장 높은 곳 ${top.name} ${this.text(topValue)})` : '높이: 값에 비례';
    return this.scaleHTML() + `<p class="card-desc">${esc(line)}</p>`;
  }
}

/** 3D 높이에서 가장 큰 값이 솟는 높이(m). 부산 전체(확대 10.85 이하) 기준이고, AnalysisOverlay 가 확대할수록 낮춘다. */
export const EXTRUDE_MAX_M = 2500;
