import { NumericLayer, quantileBreaks, roundTenth } from './NumericLayer.js';

/** 경사도: 동네 평균 경사. 종류(state.slopeKind) 세 가지 가운데 하나를 본다. */
export class SlopeLayer extends NumericLayer {
  key = 'slope';
  name = '경사도';
  short = '경사';
  unit = '%';
  colors = ['#cde2fb', '#86b6ef', '#3987e5', '#1c5cab', '#0d366b'];
  /** 경사 종류: 지표 key → 버튼 이름 */
  kinds = { walk_slope: '보행로', slope: '동네 땅', route_slope: '역까지 길' };
  #breaks = {};

  /** 지표 값만 쓰므로 상세 자료를 읽기 전에도 켤 수 있다. */
  get needsContext() {
    return false;
  }

  value(record) {
    const v = record.values[this.state.slopeKind];
    return Number.isFinite(v) ? v : null;
  }

  /** 그 종류의 색 단계 경계: 행정동 206곳 값의 20·40·60·80 백분위수. */
  breaksFor(kind) {
    if (!(kind in this.#breaks))
      this.#breaks[kind] = quantileBreaks(
        this.app.units.sources.dong.records.map(r => r.values[kind]),
        roundTenth,
      );
    return this.#breaks[kind];
  }

  breaks() {
    return this.breaksFor(this.state.slopeKind);
  }

  /** 세 종류 가운데 하나라도 자료가 있으면 켤 수 있다. */
  available() {
    return Object.keys(this.kinds).some(kind => this.breaksFor(kind));
  }

  format(v) {
    return v.toFixed(1);
  }

  description() {
    return this.kinds[this.state.slopeKind] + ' 경사 · 동네 평균 · 동 안에서도 길마다 차이가 큼';
  }
}
