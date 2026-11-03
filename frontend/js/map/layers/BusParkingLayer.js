import { NumericLayer, quantileBreaks, roundTenth } from './NumericLayer.js';

/** 정류장에 넣지 못한 것을 적는 말. 노선 수도 정류장을 거쳐 세므로 함께 적는다. */
const STOP_NOTE = '좌표가 확정되지 않은 정류장 639개는 빠져 있음';

/**
 * 버스·주차: 음식·주점 가게에서 걸어서 400m 안에 있는 정류장·노선·공영 주차면 수의 동네 평균.
 * 종류(state.busKind) 세 가지 가운데 하나를 본다. 클수록 진하다.
 */
export class BusParkingLayer extends NumericLayer {
  key = 'busParking';
  name = '버스·주차';
  short = '버스·주차';
  colors = ['#f5e6b8', '#e3c46e', '#c49a2c', '#8f6b12', '#5a4206'];
  /** 종류: 지표 key → 버튼 이름 */
  kinds = { stops: '정류장 수', routes: '노선 수', parking: '주차면 수' };
  /** 종류마다의 단위와 범례 아래 설명(screen_data_builder.py 의 지표 정의와 맞춘다) */
  #about = {
    stops: ['개', '음식·주점 가게에서 걸어서 400m 안 정류장 수의 동네 평균 · ' + STOP_NOTE],
    routes: ['개', '음식·주점 가게에서 걸어서 400m 안 정류장을 지나는 노선 수의 동네 평균 · ' + STOP_NOTE],
    parking: [
      '면',
      '음식·주점 가게에서 걸어서 400m 안 공영 주차장 주차면 수의 동네 평균 · 공영 주차장만 셈 · 구·군마다 등록 편차가 큼',
    ],
  };
  #breaks = {};

  get needsContext() {
    return false;
  }

  get unit() {
    return this.#about[this.state.busKind]?.[0] ?? '';
  }

  value(record) {
    const v = record.values[this.state.busKind];
    return Number.isFinite(v) ? v : null;
  }

  /** 그 종류의 색 단계 경계: 행정동 206곳 값의 20·40·60·80 백분위수(소수 첫째 자리). */
  breaksFor(kind) {
    if (!(kind in this.#breaks))
      this.#breaks[kind] = quantileBreaks(
        this.app.units.sources.dong.records.map(r => r.values[kind]),
        roundTenth,
      );
    return this.#breaks[kind];
  }

  breaks() {
    return this.breaksFor(this.state.busKind);
  }

  /** 세 종류 가운데 하나라도 자료가 있으면 켤 수 있다. */
  available() {
    return Object.keys(this.kinds).some(kind => this.breaksFor(kind));
  }

  /** 화면 자료처럼 소수 첫째 자리까지(261.0 은 261) */
  format(v) {
    return v.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
  }

  description() {
    return this.#about[this.state.busKind]?.[1] ?? '';
  }

  summary() {
    return this.kinds[this.state.busKind] + ' · ' + super.summary();
  }
}
