import { NumericLayer, quantileBreaks, roundTenth } from './NumericLayer.js';

/** 접근성 점수(임시 식): 역까지 걷는 시간·버스·공영 주차면을 합친 점수. 경사 반영(state.slopeOn)을 켜고 끌 수 있다. */
export class AccessLayer extends NumericLayer {
  key = 'access';
  name = '접근성 점수';
  short = '접근성';
  unit = '점';
  colors = ['#e2ddf7', '#b9aeea', '#8a78d6', '#5b47b3', '#3a2a82'];
  #breaks = null;

  value(record) {
    const v = this.areas.of(record.id)?.access_score?.score?.[this.state.slopeOn ? 'on' : 'off'];
    return Number.isFinite(v) ? v : null;
  }

  /** 경사 반영·미반영 값을 합쳐 한 번만 계산한다. 그래야 스위치를 바꿀 때 색 변화가 보인다. */
  breaks() {
    const data = this.areas.data;
    if (!data) return null;
    if (!this.#breaks)
      this.#breaks = quantileBreaks(
        (data.areas || []).flatMap(a => [a.access_score?.score?.on, a.access_score?.score?.off]),
        roundTenth,
      );
    return this.#breaks;
  }

  /** 3D 높이의 기준: 경사 반영·미반영을 합친 최댓값. 색 경계와 같은 까닭으로 스위치를 바꿔도 그대로 둔다. */
  heightMax() {
    const values = (this.areas.data?.areas || [])
      .flatMap(a => [a.access_score?.score?.on, a.access_score?.score?.off])
      .filter(Number.isFinite);
    const max = values.length ? Math.max(...values) : 0;
    return max > 0 ? max : null;
  }

  /** 상세 자료가 새로 읽혔을 때 경계를 다시 계산하게 한다. */
  forgetBreaks() {
    this.#breaks = null;
  }

  format(v) {
    return v.toFixed(1);
  }

  description() {
    return '역까지 걷는 시간·버스·공영 주차면을 합친 임시 점수 · 경사 반영 ' + (this.state.slopeOn ? '켜짐' : '꺼짐');
  }
}
