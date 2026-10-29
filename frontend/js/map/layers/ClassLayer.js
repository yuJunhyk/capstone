import { esc, fmt } from '../../core/dom.js';
import { AnalysisLayer, EMPTY_SCALE, NO_VALUE_COLOR } from './AnalysisLayer.js';

/**
 * 숫자 단계가 아니라 이름(종류)으로 나눠 칠하는 기능.
 * 종류 목록과 종류별 동 수는 상세 자료의 living 에 들어 있고, 색 순서는 그 목록 순서와 같다.
 * 범례의 종류를 누르면 그 종류만 진하게 남는다(걸러 보기).
 */
export class ClassLayer extends AnalysisLayer {
  /** living 에서 종류 목록이 든 칸 이름 */
  listKey = '';
  /** living 에서 종류별 동 수가 든 칸 이름 */
  countsKey = '';
  /** 구·군 카드 풍선말(카드 읽는 법) */
  areaHelp = '';

  get scaleLabelInCard() {
    return true;
  }

  get noValueNote() {
    return '가장 옅은 회색은 값이 없는 동네';
  }

  /** 종류 목록. 자료가 아직 없으면 null. */
  names() {
    const list = this.areas.data?.living?.[this.listKey];
    return Array.isArray(list) && list.length === this.colors.length ? list : null;
  }

  available() {
    return !!this.names();
  }

  value(record) {
    return this.areas.of(record.id)?.living?.[this.key] || null;
  }

  shade(v) {
    return this.colors[this.names()?.indexOf(v)] || NO_VALUE_COLOR;
  }

  label(record) {
    return this.value(record) || '값 없음';
  }

  /** 그 안에서 가장 많은 종류와 그 동네 수 */
  areaLabel(records) {
    const counts = new Map();
    for (const r of records) {
      const v = this.value(r);
      if (v) counts.set(v, (counts.get(v) || 0) + 1);
    }
    const top = [...counts].sort((a, b) => b[1] - a[1])[0];
    return top ? ['가장 많음', `${top[0]} ${top[1]}곳`, this.areaHelp] : ['', '값 없음', ''];
  }

  scaleLabel() {
    return '누르면 그 종류만 진하게 봅니다 <span class="access-tag">임시 기준</span>';
  }

  /** 종류의 색·이름·동 수. 누른 표시는 AnalysisOverlay 가 맞춘다. */
  scaleHTML() {
    const names = this.names();
    if (!names) return EMPTY_SCALE;
    const counts = this.areas.data.living[this.countsKey] || {};
    return `<div class="class-list" role="group" aria-label="${esc(this.name)} 걸러 보기">${names.map((label, i) => `<button type="button" class="class-pick" data-pick="${esc(label)}" aria-pressed="false"><i style="background:${this.colors[i]}" aria-hidden="true"></i><span>${esc(label)}</span><b>${Number.isFinite(counts[label]) ? fmt(counts[label]) + '곳' : ''}</b></button>`).join('')}</div>`;
  }

  summary() {
    return this.state.classPick ? this.state.classPick + '만 보는 중' : '임시 기준';
  }
}

/** "(10~16시)" 꼴. 시각 범위가 없으면 빈 글. */
export const hoursText = h => (Array.isArray(h) ? `(${h[0]}~${h[1]}시)` : '');
