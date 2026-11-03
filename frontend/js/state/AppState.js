/**
 * 화면 상태. 지도·패널·질문 창이 같이 읽고 쓴다.
 * 질문 창의 "되돌리기"는 이 객체를 통째로 복사해 두었다가 되돌린다(structuredClone → Object.assign).
 * 그래서 값만 담고, 화면을 다시 그리는 일은 각 부품이 맡는다.
 */
export const INITIAL_UNIT = 'dong';

export class AppState {
  /** 보는 단위: 'hotplace'(주요상권) 또는 'dong'(행정동) */
  unit = INITIAL_UNIT;
  /** 고른 지표의 key */
  metric;
  /** 고른 곳의 id. 없으면 null */
  selected = null;
  /** 비교에 담은 곳(최대 3곳) */
  pins = [];
  /** 지도 모양: '3d'(기둥) 또는 '2d'(원) */
  mode = '3d';
  /** 기둥 높이 배율 */
  height = 1;
  /** 열린 서랍: 'detail' · 'compare' · null */
  drawer = null;
  /** 왼쪽 패널 내용: 'analysis' 또는 null(기본) */
  panel = null;
  /** 질문 창이 강조한 곳 */
  highlights = [];
  /** 켜진 분석 색칠(길이 0 또는 1) */
  layers = [];
  /** 색칠에서 걸러 보는 종류 */
  classPick = null;
  /** 방문인구를 보는 시각(0~23). null 이면 하루 평균 */
  hour = null;
  /** 경사도 색칠의 종류 */
  slopeKind = 'walk_slope';
  /** 버스·주차 색칠의 종류: 'stops'(정류장 수) · 'routes'(노선 수) · 'parking'(주차면 수) */
  busKind = 'stops';
  /** 숫자 기능(방문인구·경사도·역까지 거리·접근성 점수·버스·주차)의 보기 방식: '3d'(동네 면을 값만큼 세움, 처음) · 'fill'(5단계 색칠). 종류 기능은 늘 색칠 */
  vizMode = '3d';
  /** 접근성 점수에 경사를 반영하는지 */
  slopeOn = true;
  /** 비교에 담은 곳을 지도에서 강조하는지 */
  pinsOn = false;

  /** @param {string} metric 처음 고를 지표 */
  constructor(metric) {
    this.metric = metric;
  }
}
