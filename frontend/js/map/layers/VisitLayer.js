import { fmt } from '../../core/dom.js';
import { NumericLayer } from './NumericLayer.js';

/** 방문인구 시간 조작부. 분석 화면과 지도 위 범례 카드 두 곳에 놓이므로 id 대신 data-time 으로 찾는다. */
export const TIME_HTML =
  '<div class="time-box"><div class="time-row"><button type="button" class="card-chip" data-time="average" aria-pressed="false">하루 평균</button><input type="range" min="0" max="23" step="1" data-time="slider" aria-label="방문인구를 볼 시각"><button type="button" class="card-chip" data-time="play" aria-pressed="false"><i class="play-icon" aria-hidden="true"></i><span>재생</span></button></div><p class="time-now"><b data-time="now"></b><span data-time="total"></span></p></div>';

/** 방문인구: 시간대별로 그 동네에 와 있는 사람 수. 시각(state.hour)을 고르지 않았으면 하루 평균. */
export class VisitLayer extends NumericLayer {
  key = 'visit';
  name = '방문인구';
  short = '방문';
  unit = '명';
  colors = ['#fbd9bf', '#f5b183', '#e8854a', '#c45c1f', '#8a3a0c'];

  get controlsHTML() {
    return TIME_HTML;
  }

  value(record) {
    const living = this.areas.of(record.id)?.living;
    const v = living ? (this.state.hour == null ? living.visit_avg : living.visit?.[this.state.hour]) : null;
    return Number.isFinite(v) ? v : null;
  }

  /** 색 단계 경계는 화면 자료를 만들 때 정해 둔 값을 쓴다. */
  breaks() {
    const b = this.areas.data?.living?.breaks;
    return Array.isArray(b) && b.length === 4 ? b : null;
  }

  /** 3D 높이의 기준: 하루 평균과 24개 시각을 모두 합친 최댓값. 색 경계처럼 시각을 바꿔도 그대로 둔다. */
  heightMax() {
    let max = 0;
    for (const a of this.areas.data?.areas || []) {
      const living = a.living;
      if (!living) continue;
      for (const v of [living.visit_avg, ...(Array.isArray(living.visit) ? living.visit : [])])
        if (Number.isFinite(v) && v > max) max = v;
    }
    return max > 0 ? max : null;
  }

  description() {
    return '통신사 기지국 신호로 센 값 · 2025.07~2026.06 평균 · 가게 손님 수가 아님';
  }

  summary() {
    return this.hourText() + ' · ' + super.summary();
  }

  /** 지금 보는 시각을 적은 글 */
  hourText() {
    return this.state.hour == null ? '하루 평균' : this.state.hour + '시';
  }

  /** 그 시각의 부산 전체 방문인구. 자료가 없으면 빈 글. */
  busanTotalText() {
    const busan = this.areas.data?.living?.busan;
    const v = busan ? (this.state.hour == null ? busan.visit_avg : busan.visit?.[this.state.hour]) : null;
    if (!Number.isFinite(v)) return '';
    return '부산 전체 ' + (v >= 10000 ? fmt(Math.round(v / 10000)) + '만 명' : fmt(Math.round(v)) + '명');
  }
}
