import { NumericLayer, quantileBreaks } from './NumericLayer.js';

/** 역까지 거리: 음식·주점 가게에서 가장 가까운 역 출입구까지 보행거리의 동네 평균. 켜면 출입구 점도 보인다. */
export class StationLayer extends NumericLayer {
  key = 'station';
  name = '역까지 거리';
  short = '역 거리';
  unit = 'm';
  colors = ['#d3eedd', '#93d3b0', '#45b083', '#1c865c', '#0b5a3d'];
  #breaks = undefined;

  get needsContext() {
    return false;
  }

  get showsExits() {
    return true;
  }

  value(record) {
    const v = record.values.station;
    return Number.isFinite(v) ? v : null;
  }

  /** 행정동 206곳 값의 백분위수를 10m 단위로 맞춘 경계 */
  breaks() {
    if (this.#breaks === undefined)
      this.#breaks = quantileBreaks(
        this.app.units.sources.dong.records.map(r => r.values.station),
        v => Math.round(v / 10) * 10,
      );
    return this.#breaks;
  }

  description() {
    return '음식·주점 가게에서 가장 가까운 역 출입구까지 보행거리의 동네 평균 · 점은 지하철 출입구';
  }
}
