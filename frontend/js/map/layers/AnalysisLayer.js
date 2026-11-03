/** 값이 없는 동네의 색 */
export const NO_VALUE_COLOR = '#e3e8ea';
/** 자료가 없을 때 범례 자리에 넣는 안내 */
export const EMPTY_SCALE = '<p class="card-empty">이 자료가 아직 없어 회색으로 표시합니다.</p>';

/**
 * 분석 색칠 기능 하나의 바탕 클래스.
 *
 * 기능마다 다른 것(동네의 값, 색, 범례, 설명, 이름표에 적는 글)을 하위 클래스가 맡는다.
 * AnalysisOverlay 는 "지금 켜진 기능"에게 물어보기만 하므로, 기능을 새로 넣을 때 그 파일의
 * 조건문을 고칠 필요 없이 이 클래스를 이어받은 파일 하나를 더하면 된다.
 *
 *   AnalysisLayer
 *   ├─ NumericLayer  숫자를 5단계 색으로   → VisitLayer · SlopeLayer · StationLayer · AccessLayer · BusParkingLayer
 *   └─ ClassLayer    이름으로 나눈 종류별 색 → TypeLayer · RhythmLayer
 */
export class AnalysisLayer {
  /** 화면 상태(state.layers)와 index.html 의 data-layer 에 쓰는 이름 */
  key = '';
  /** 화면에 보이는 이름 */
  name = '';
  /** 탭 막대의 배지에 적는 짧은 이름 */
  short = '';
  /** 색 단계 */
  colors = [];

  /**
   * @param {import('../../App.js').App} app
   * @param {import('./AreaIndex.js').AreaIndex} areas
   */
  constructor(app, areas) {
    this.app = app;
    this.areas = areas;
  }

  get state() {
    return this.app.state;
  }

  /** 범례 카드 제목 옆에 찍는 색 */
  get tone() {
    return this.colors[2];
  }

  /** 상세 자료를 읽어야 켤 수 있는지 */
  get needsContext() {
    return true;
  }

  /** 켜져 있는 동안 지하철 출입구 점을 지도에 보일지 */
  get showsExits() {
    return false;
  }

  /** 범례 카드에 더 넣는 조작부(방문인구의 시간 막대) */
  get controlsHTML() {
    return '';
  }

  /** 지도 위 범례 카드에도 범례 위 한 줄(scaleLabel)을 보일지 */
  get scaleLabelInCard() {
    return false;
  }

  /** 범례 맨 아래 "값이 없는 동네" 줄 */
  get noValueNote() {
    return '회색은 값이 없는 동네';
  }

  /** 자료가 있어 켤 수 있는지 */
  available() {
    return false;
  }

  /** 동네 하나의 값. 없으면 null. @param {any} record */
  value(record) {
    return null;
  }

  /** 값에 해당하는 색. @param {any} value */
  shade(value) {
    return NO_VALUE_COLOR;
  }

  /** 지도 이름표에 적는 글. @param {any} record */
  label(record) {
    return '값 없음';
  }

  /** 구·군(부산 전체) 카드에 적는 [값 앞에 붙는 말, 값, 읽는 법]. @param {any[]} records */
  areaLabel(records) {
    return ['', '값 없음', ''];
  }

  /** 범례 위 한 줄(HTML) */
  scaleLabel() {
    return '';
  }

  /** 범례(HTML) */
  scaleHTML() {
    return EMPTY_SCALE;
  }

  /** 범례 아래 설명 */
  description() {
    return '';
  }

  /** 범례 카드 제목 옆 요약 */
  summary() {
    return '';
  }

  /** 켤 수 없을 때의 [짧은 까닭, 풀어 쓴 까닭] */
  unavailableReason() {
    if (this.needsContext && !this.areas.data)
      return ['자료 읽는 중', this.name + ' 자료를 읽는 중입니다. 잠시 뒤 켤 수 있습니다.'];
    return ['자료 준비 중', this.name + ' 자료가 아직 없어 켤 수 없습니다.'];
  }
}
