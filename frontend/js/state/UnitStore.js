import { fmt } from '../core/dom.js';
import { Component } from '../core/Component.js';
import { INITIAL_UNIT } from './AppState.js';

export const unitText = {
  hotplace: {
    word: '상권',
    scope: '주요상권',
    subtitle: '소상공인365 주요상권',
    search: '상권명 또는 동 검색',
    map: '부산 주요상권 경계와 통계 지도',
    none: '선택한 상권이 없습니다',
    post: '기둥은 소상공인365 지도 마커의 대표 좌표에 놓았고',
  },
  dong: {
    word: '동네',
    scope: '부산 행정동',
    subtitle: '경사·교통 접근 · 행정동',
    search: '동네 또는 구·군 검색',
    map: '부산 행정동 경계와 지표 지도',
    none: '선택한 동네가 없습니다',
    post: '기둥은 행정동 경계 안의 대표점에 놓았고',
  },
};

// 분석 지표 버튼에서 하나로 묶어 보여 주는 지표. 버튼은 '경사' 하나이고, 누르면 그 줄 아래에 종류를 고르는 줄이 열린다.
// 지표 key 와 값은 그대로다. 지도·목록·질문 창은 지금처럼 종류 하나를 지표로 쓴다.
export const metricFamilies = {
  hotplace: [
    {
      id: 'slope',
      label: '경사',
      keys: ['walk_slope', 'station'],
    },
  ],
  dong: [
    {
      id: 'residents',
      label: '주거인구',
      keys: ['residents', 'households'],
    },
    {
      id: 'slope',
      label: '경사',
      keys: ['walk_slope', 'steep', 'slope', 'route_slope', 'climb', 'station'],
    },
  ],
};

// 분석 지표 목록에서만 제외한다. 리포트·질문·분석 시각화용 자료는 보존한다.
export function sidebarMetrics(unit, metrics) {
  return unit === 'dong'
    ? metrics.filter(m => !['workers', 'routes', 'parking'].includes(m.key))
    : metrics;
}

/** 화면 단위(주요상권·행정동)별 자료와 경계. 지금 보는 단위의 자료(data·boundaries)와 단위마다 기억해 둔 선택을 갖고 있다. */
export class UnitStore extends Component {
  // 화면 단위는 두 가지다: 소상공인365 주요상권(hotplace)과 행정동(dong).
  // 단위를 바꾸면 D 와 B 의 내용을 통째로 갈아 끼운다(commercial-context.js 의 setUnit).
  sources;
  shapes;
  // 첫 자료와 AppState의 단위를 같은 기준으로 맞춘다.
  data;
  boundaries;
  // 단위마다 선택·지표·비교 담기·검색 조건을 따로 기억해, 되돌아왔을 때 이어서 본다.
  // 처음에는 어느 단위에도 고른 곳이 없다(selected 가 null).
  memory;
  // 묶음 지표(경사)에서 마지막에 본 종류. 단위마다 따로 기억한다.
  familyPick = {};
  constructor(app) {
    super(app);
    this.sources = {
      hotplace: window.HOTPLACE_DATA,
      dong: window.COMMERCIAL_DATA,
    };
    this.sources.dong = structuredClone(this.sources.dong);
    const residents = this.sources.dong.metrics.find(m => m.key === 'residents');
    if (residents) residents.label = '주거인구';
    this.shapes = {
      hotplace: window.HOTPLACE_BOUNDARIES,
      dong: window.COMMERCIAL_BOUNDARIES,
    };
    // 구·군 경계(행정동 경계를 구·군끼리 합친 것). 단위와 상관없이 하나다.
    // 이 칸이 생기기 전에 만든 화면 자료에는 없으므로, 없으면 선을 그리지 않는다.
    this.districts = window.DISTRICT_BOUNDARIES || { type: 'FeatureCollection', features: [] };
    this.data = structuredClone(this.sources[INITIAL_UNIT]);
    this.boundaries = this.shapes[INITIAL_UNIT];
    this.memory = Object.fromEntries(Object.entries(this.sources).map(([unit, data]) => [
      unit, {
        metric: data.metrics[0].key,
        selected: null,
        pins: [],
        highlights: [],
        industry: 'all',
        search: '',
        district: '',
        sort: 'desc',
      },
    ]));
  }
  /** 저장소에 든 가상 자료를 보고 있는지. 그렇다면 화면의 수치는 실제 값이 아니다. */
  get isSample() {
    return !!(this.sources.hotplace.meta.sample || this.sources.dong.meta.sample);
  }
  word() {
    return unitText[this.state.unit].word;
  }
  familyOf(key) {
    return (metricFamilies[this.state.unit] || []).find(f => f.keys.includes(key));
  }
  metric() {
    return this.data.metrics.find(m => m.key === this.state.metric);
  }
  // 고른 곳의 자료. 고른 곳이 없으면 null.
  selected() {
    return this.data.records.find(r => r.id === this.state.selected) || null;
  }
  maxValue(key) {
    return Math.max(0, ...this.data.records.map(r => r.values[key]).filter(Number.isFinite));
  }
  valueLabel(r, m) {
    return r.values[m.key] == null ? r.display[m.key] || '수치 미제공' : fmt(r.values[m.key]) + ' ' + m.unit;
  }
}
