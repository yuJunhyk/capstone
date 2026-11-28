/* '이 자리 어때요?'의 계산. 화면 요소를 건드리지 않는다.
   자료는 두 가지 중 하나를 쓴다.
   1) '이 자리 어때요?' 실제 자료(/data/spot/*, backend/build/spot_base.py·spot_data.py → data/processed/spot)가 다 있으면 그것.
      점포·업종·지하철 출입구·생활인구·인구·주요상권 경계는 base.json·stores/ 에서, 보행망·정류장은 같은 폴더에서 읽는다.
   2) 없으면 지금 화면 자료(실제 자료든 가상 자료든 같은 틀):
   - 점포 위치: /data/stores/<동 코드>.json (StoreLayer 와 같은 파일, 필요한 동만 그때 읽음)
   - 행정동 경계·이름·구·군·지표: window.COMMERCIAL_BOUNDARIES, window.COMMERCIAL_DATA (this.app.units)
   - 업종 이름, 지하철 출입구, 동별 24시간 방문인구, 주요상권 요일 비중: commercial_context.json (this.app.context)
   - 보행망·버스 정류장: /data/spot-walk.bin, /data/spot-stops.json (backend/build/spot_data.py). 없으면 직선거리만 쓰고 버스 항목은 뺀다.
   보행망 이진 배치는 'SPW2'(연결마다 길이와 방향별 오르막). 보행 거리는 오르막을 평지 거리로 바꿔 더한 '평지로 친 거리'다.
   표시만 하는 자료(점수·등급·거리 계산에는 쓰지 않는다). 없으면 그 값을 null 로 내준다.
   - 역 이용객: 실제 자료는 base.json 의 stations·exit_station, 아니면 /data/spot-stations.json(가상 자료에만 있다).
   - 계단: /data/spot/spot-stairs.json 또는 /data/spot-stairs.json(backend/build/spot_data.py). 연결 번호는 spot-walk.bin 의 연결 순서. */

// 부산 안 평면 좌표(m). 50km 범위에서 쓰는 경위도 근사.
const LON0 = 128.7,
  LAT0 = 34.85,
  KX = 111320 * Math.cos((35.15 * Math.PI) / 180),
  KY = 110950;
const toXY = (lng, lat) => [(lng - LON0) * KX, (lat - LAT0) * KY];

// 비교 집단 규칙: 집단 점포가 30곳보다 적으면 부산 전체로 올리고, 부산 전체도 15곳보다 적으면 등급을 보류한다.
const MIN_GROUP = 30,
  MIN_HOLD = 15,
  SAMPLE = { line: 600, walk: 250 },
  WALK_NEAR = 1500, // 보행 모드에서 '가장 가까운 …'을 찾는 최대 거리
  SNAP_MAX = 500, // 자리·점포를 보행망에 붙이는 최대 거리
  CELL = 100,
  NEAR_MAX = 3000,
  // 점포 파일은 원자료의 행정동 코드로 나뉘어 있어 경계 밖에 찍힌 점포도 있다. 동 범위를 이만큼 넓혀 읽는다.
  DONG_MARGIN = 300,
  // 버스 접근: 걸어서 5분(시속 4.8km 기준 약 400m) 안 정류장을 지나는 서로 다른 노선 수.
  // 가장 가까운 정류장 거리 하나만 쓰면 노선 수를 반영하지 못하고, 자리를 50m만 옮겨도 등급이 자주 바뀌었다(실제 자료 80곳 중 36%).
  BUS_REACH = 400,
  // 보행 모드 걷기 빠르기(성인 남성 기준, 사용자가 정한 값): 평지 시속 5km, 오르막 10m 마다 1분 추가(네이스미스 규칙). 내리막은 더하지 않는다.
  // 행정동 화면 접근성 점수(backend/build/screen_data_builder.py 의 WALK_SPEED_KMH·CLIMB_M_PER_MINUTE)와 같은 값이다. 바꾸면 같이 바꾼다.
  WALK_SPEED_KMH = 5,
  CLIMB_M_PER_MINUTE = 10,
  WALK_M_PER_MIN = (WALK_SPEED_KMH * 1000) / 60,
  CLIMB_FLAT_M = WALK_M_PER_MIN / CLIMB_M_PER_MINUTE, // 오르막 1m = 평지 약 8.33m
  // 근처 주요상권: 경계까지 직선거리로 가까운 순 2곳, 2km 안만(사람이 정한 값). 자리가 상권 안인 경우가 드물어 '근처'로 넓힌다.
  NEAR_AREA_N = 2,
  NEAR_AREA_M = 2000;

export const LEVELS = ['하', '중하', '중', '중상', '상'];
export const SIZE_LEVELS = ['작음', '다소 작음', '보통', '다소 큼', '큼'];
// 축마다 좋고 나쁨이 아니라 '무엇이 많고 적은지'를 그대로 적는 짧은 말(백분위 20점 간격 5구간, 낮은 백분위부터).
// 화면(SpotPanel)은 이것을 0~100% 막대 옆에 적는다. 백분위는 값이 클수록 창업자가 흔히 유리하다고 보는 쪽이 되게 방향을 맞췄다.
export const AXIS_LEVELS = {
  same: ['동종 매우 많음', '동종 많음', '보통', '동종 적음', '동종 매우 적음'],
  total: SIZE_LEVELS,
  bus: ['노선 매우 적음', '노선 적음', '보통', '노선 많음', '노선 매우 많음'],
  exit: ['출입구 매우 멂', '출입구 멂', '보통', '출입구 가까움', '출입구 매우 가까움'],
  // 대중교통: 버스·지하철 백분위의 평균으로 매긴다
  transit: ['접근 매우 낮음', '접근 낮음', '보통', '접근 높음', '접근 매우 높음'],
};
// 비교 집단: 동일 업종(경쟁 여유)은 같은 업종 '점포 자리', 나머지(규모·버스·지하철)는 '점포가 1곳이라도 있는 100m 칸'의 가운데.
// 점포 자리로만 비교하면 점포가 몰린 번화가가 표를 거의 다 가져가(점포 하나가 한 표) 규모·교통 기준이 지나치게 높아지고,
// 칸 전체로 비교하면 산·공원·바다 칸이 기준을 끌어내린다(가게를 낼 수 있는 땅을 가릴 건물·토지이용 자료가 없음).
const REF_CELL = 100;
export const TYPE_LABEL = ['그 외 지역', '역세권(출입구 500m 안)', '주요상권 55곳 안'];

// 소상공인365 와 같은 시간대 6구간
export const BANDS = [
  { label: '심야·새벽', from: 0, to: 6 },
  { label: '오전', from: 6, to: 11 },
  { label: '점심', from: 11, to: 14 },
  { label: '오후', from: 14, to: 17 },
  { label: '저녁', from: 17, to: 21 },
  { label: '밤', from: 21, to: 24 },
];
// 업종별 기본 영업 시간대
const CAFE = [1, 2, 3],
  FOOD = [2, 4],
  BAR = [4, 5],
  ALL = [0, 1, 2, 3, 4, 5],
  DAY = [1, 2, 3, 4];

// 업종 묶음: 상가(상권)정보 소분류 이름으로 정한다.
export const GROUPS = [
  { key: 'food', label: '음식', items: [
    ['cafe', '카페', ['카페'], CAFE, 'spec'],
    ['bakery', '베이커리·디저트', ['빵/도넛', '떡/한과', '아이스크림/빙수'], CAFE, 'spec'],
    ['korean', '한식(백반·국·면)', ['백반/한정식', '국/탕/찌개류', '국수/칼국수', '냉면/밀면', '전/부침개', '기타 한식 음식점'], FOOD, 'spec'],
    ['meat', '고기구이·족발', ['돼지고기 구이/찜', '소고기 구이/찜', '곱창 전골/구이', '닭/오리고기 구이/찜', '족발/보쌈'], FOOD, 'spec'],
    ['chicken', '치킨', ['치킨'], FOOD, 'spec'],
    ['snack', '분식·김밥', ['김밥/만두/분식', '그 외 기타 간이 음식점'], FOOD, 'spec'],
    ['fastfood', '피자·버거·샌드위치', ['피자', '버거', '토스트/샌드위치/샐러드'], FOOD, 'spec'],
    ['chinese', '중식·마라탕', ['중국집', '마라탕/훠궈'], FOOD, 'spec'],
    ['japanese', '일식', ['일식 회/초밥', '일식 카레/돈가스/덮밥', '일식 면 요리', '기타 일식 음식점'], FOOD, 'spec'],
    ['western', '양식', ['경양식', '파스타/스테이크', '패밀리레스토랑', '기타 서양식 음식점'], FOOD, 'spec'],
    ['seafood', '횟집·해산물', ['횟집', '해산물 구이/찜', '복 요리 전문'], FOOD, 'spec'],
    ['asian', '아시아 음식', ['베트남식 전문', '기타 동남아식 전문', '분류 안된 외국식 음식점'], FOOD, 'spec'],
    ['bar', '주점', ['요리 주점', '생맥주 전문', '일반 유흥 주점', '무도 유흥 주점'], BAR, 'spec'],
  ] },
  { key: 'retail', label: '소매', items: [
    ['conv', '편의점', ['편의점'], ALL, 'spec'],
    ['mart', '슈퍼·식료품', ['슈퍼마켓', '반찬/식료품 소매업', '정육점', '채소/과일 소매업', '수산물 소매업', '건어물/젓갈 소매업'], DAY, 'default'],
    ['beauty_shop', '화장품·약국', ['화장품 소매업', '약국'], DAY, 'default'],
    ['fashion', '의류·잡화', ['남성 의류 소매업', '여성 의류 소매업', '기타 의류 소매업', '유아용 의류 소매업', '신발 소매업', '가방 소매업', '액세서리/잡화 소매업'], DAY, 'default'],
    ['phone', '휴대폰', ['핸드폰 소매업'], DAY, 'default'],
    ['flower', '꽃집', ['꽃집'], DAY, 'default'],
    ['pet', '반려동물', ['애완동물/애완용품 소매업', '동물병원'], DAY, 'default'],
  ] },
  { key: 'service', label: '서비스', items: [
    ['hair', '미용실', ['미용실'], DAY, 'default'],
    ['skin', '피부관리·네일', ['피부 관리실', '네일숍'], DAY, 'default'],
    ['laundry', '세탁', ['세탁소', '셀프 빨래방'], DAY, 'default'],
    ['academy', '입시·교과학원', ['입시·교과학원'], DAY, 'default'],
    ['fitness', '헬스·요가·필라테스', ['헬스장', '요가/필라테스 학원'], DAY, 'default'],
    ['study', '스터디카페·독서실', ['독서실/스터디 카페'], DAY, 'default'],
    ['karaoke', '노래방·PC방', ['노래방', 'PC방'], BAR, 'spec'],
    ['clinic', '의원·치과·한의원', ['내과/소아과 의원', '외과 의원', '신경/정신과 의원', '피부/비뇨기과 의원', '안과 의원', '이비인후과 의원', '산부인과 의원', '성형외과 의원', '기타 의원', '치과의원', '한의원'], DAY, 'default'],
    ['realty', '부동산 중개', ['부동산 중개/대리업'], DAY, 'default'],
  ] },
];

const cellKey = (x, y) => Math.floor(y / CELL) * 100000 + Math.floor(x / CELL);
// 점이 다각형 안에 있는지
function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i],
      [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// Polygon·MultiPolygon → 평면 좌표 [[바깥 고리, 구멍…], …]
const toPolys = g =>
  (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map(poly => poly.map(ring => ring.map(([a, b]) => toXY(a, b))));
const inPolys = (polys, x, y) => polys.some(p => pointInRing(x, y, p[0]) && !p.slice(1).some(h => pointInRing(x, y, h)));
const boxOf = polys => {
  const pts = polys.flatMap(p => p[0]);
  return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
};
// 기준값들 안에서의 백분위. higher 면 값이 클수록 좋은 쪽. 같은 값은 절반만 센다. 
export function percentile(values, v, higher) {
  let below = 0,
    eq = 0;
  for (const s of values) {
    if (s === v) eq++;
    else if (higher ? s < v : s > v) below++;
  }
  return ((below + eq / 2) / values.length) * 100;
}
const levelOf = p => Math.min(4, Math.floor(p / 20));
const bandHours = b => Array.from({ length: BANDS[b].to - BANDS[b].from }, (_, k) => BANDS[b].from + k);

// 선분 위 가장 가까운 점: [비율 t(0~1), 거리]
function project(px, py, ax, ay, bx, by) {
  const dx = bx - ax,
    dy = by - ay,
    l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return [t, Math.hypot(px - (ax + t * dx), py - (ay + t * dy))];
}

/**
 * 지도에서 고른 자리를 반경(직선거리 또는 보행망을 따라 걷는 거리) 기준으로 분석한다.
 * 점포는 필요한 동네 파일만 그때 읽어 모아 두고(100m 격자 색인), 같은 자리·조건은 다시 계산하지 않는다.
 * 브라우저 콘솔에서 app.spotAnalyzer.evaluate({ lng: 129.0596, lat: 35.1556, group: 'cafe' }) 처럼 부를 수 있다.
 */
export class SpotAnalyzer {
  #app;
  #dongs = null; // [{ id, name, district, polys, box }]
  #areas = null; // 주요상권 경계 [{ id, name, polys, box }]
  #exits = null; // 지하철 출입구 [{ x, y, lng, lat, name }]
  #exitGrid = new Map(); // 500m 칸 → 출입구(역세권 판정용)
  #types = []; // 점포 번호 → 입지 유형(처음 쓸 때 계산)
  #loaded = new Map(); // 동 코드 → Promise
  #stores = { x: [], y: [], ind: [], dong: [], row: [], name: [], grid: new Map() };
  #indIndex = new Map(); // 업종 코드 → 번호
  #refCache = new Map();
  #base = undefined; // '이 자리 어때요?' 실제 자료(base.json). 아직 안 읽음(undefined) · 없음(null) · 읽음(객체)
  #walk = undefined; // 보행망·정류장. 아직 안 읽음(undefined) · 없음(null) · 읽음(객체)
  #walkLoad = null;
  #snaps = []; // 점포 번호 → 보행망에 붙는 자리 { e, t, d } 또는 false(500m 안에 길 없음)
  #extra = undefined; // 표시만 하는 자료 { stations, stairs }. 아직 안 읽음(undefined) · 읽음(객체, 없는 것은 null)
  #extraLoad = null;

  /** @param {import('../App.js').App} app */
  constructor(app) {
    this.#app = app;
  }

  // '이 자리 어때요?' 실제 자료(/data/spot/base.json)를 읽어 본다. 있으면 true. 분석 화면을 열 때 한 번 부른다. 
  async load() {
    if (this.#base === undefined)
      this.#base = await fetch('/data/spot/base.json')
        .then(r => (r.ok ? r.json() : null))
        .catch(() => null);
    return !!this.#base;
  }
  /** 실제 자료로 계산하는지. */
  get real() {
    return !!this.#base;
  }
  /** 실제 자료의 출처·기준 시점(없으면 null). */
  meta() {
    return this.#base ? this.#base.meta : null;
  }
  /** 동네 주민등록 인구와 순위(실제 자료에만 있음, 없으면 null). */
  populationOf(id) {
    this.#prepare();
    const dong = this.#dongs.find(d => d.id === id);
    return dong ? this.#population(dong) : null;
  }
  /** 시간대 6구간(소상공인365 와 같은 구분). */
  bands() {
    return BANDS;
  }
  /** 화면 자료가 다 읽혔는지(상세 자료는 늦게 읽힌다). */
  get ready() {
    return !!this.#app.context?.data;
  }
  /** 업종 소분류 목록(상세 자료의 industries). */
  industries() {
    return this.#base ? this.#base.industries : this.#app.context.data.industries;
  }
  /** 업종 묶음. 이름이 화면 자료에 없는 소분류는 빼고, 하나도 없으면 묶음을 뺀다. */
  groups() {
    const codeOf = new Map(this.industries().map(i => [i.name, i.code]));
    return GROUPS.map(g => ({
      key: g.key,
      label: g.label,
      items: g.items
        .map(([key, label, names, bands, bandsFrom]) => ({ key, label, codes: names.map(n => codeOf.get(n)).filter(Boolean), bands, bandsFrom }))
        .filter(it => it.codes.length),
    }));
  }
  // 업종 묶음 항목 찾기
  item(key) {
    return this.groups().flatMap(g => g.items).find(it => it.key === key) || null;
  }
  /** 행정동 목록(구·군 포함). */
  dongs() {
    this.#prepare();
    return this.#dongs;
  }
  /** 경위도가 들어 있는 행정동 코드. 부산 밖이면 null. */
  dongAt(lng, lat) {
    this.#prepare();
    const [x, y] = toXY(lng, lat);
    return this.#dongs.find(d => x >= d.box[0] && x <= d.box[2] && y >= d.box[1] && y <= d.box[3] && inPolys(d.polys, x, y))?.id || null;
  }
  /** 보행망·버스 정류장 자료를 읽는다. 화면 자료에 없으면 false(직선거리만 씀). */
  async walkReady() {
    if (this.#walk === undefined) {
      this.#walkLoad ||= this.#loadWalk().catch(() => null);
      this.#walk = await this.#walkLoad;
    }
    return !!this.#walk;
  }
  /** 보행망 자료 정보(출처·노드 수 등). 없으면 null. */
  walkMeta() {
    return this.#walk ? this.#walk.meta : null;
  }
  /** 표시만 하는 자료(역 이용객·계단)를 읽는다. 없어도 된다. */
  async extrasReady() {
    if (this.#extra === undefined) {
      this.#extraLoad ||= this.#loadExtras();
      this.#extra = await this.#extraLoad;
    }
    return this.#extra;
  }
  /** 역 이용객 자료 정보 { source, period, definition, transfer_note, sample, count }. 없거나 아직 안 읽었으면 null. */
  stationsMeta() {
    return this.#extra?.stations?.meta || null;
  }
  /** 계단 자료 정보 { source, period, count, on_walk, touch_m, note, sample }. 없거나 아직 안 읽었으면 null. */
  stairsMeta() {
    return this.#extra?.stairs?.meta || null;
  }
  /** 경위도에서 가까운 주요상권: 경계까지 직선거리(안이면 0) 순으로 NEAR_AREA_N 곳, NEAR_AREA_M 안만. [{ id, name, d }] */
  nearAreas(lng, lat) {
    this.#prepare();
    const [x, y] = toXY(lng, lat),
      out = [];
    for (const a of this.#areas) {
      // 사각 범위로 먼저 거른다
      const bx = Math.max(a.box[0] - x, 0, x - a.box[2]),
        by = Math.max(a.box[1] - y, 0, y - a.box[3]);
      if (Math.hypot(bx, by) > NEAR_AREA_M) continue;
      let d = 0;
      if (!inPolys(a.polys, x, y)) {
        d = Infinity;
        // 바깥 고리와 구멍의 모든 선분까지의 최단거리(구멍 안에 찍은 자리도 경계까지 잰다)
        for (const ring of a.polys.flat())
          for (let i = 1; i < ring.length; i++) d = Math.min(d, project(x, y, ring[i - 1][0], ring[i - 1][1], ring[i][0], ring[i][1])[1]);
      }
      if (d <= NEAR_AREA_M) out.push({ id: a.id, name: a.name, d });
    }
    return out.sort((p, q) => p.d - q.d).slice(0, NEAR_AREA_N);
  }
  /**
   * 주요상권 한 곳의 소상공인365 업종 통계 중 고른 업종(상가정보 소분류 코드)에 드는 줄.
   * 소상공인365 업종 이름(15개)은 상가정보 소분류 이름과 글자가 같아 이름으로 맞춘다.
   * 순위는 그 업종에 월 평균 매출이 있는 상권끼리 큰 순서(같은 값은 같은 순위), n 은 그 상권 수.
   * @returns {{ names: string[], found: boolean, rows: {name:string, shops?:number, sales?:number|null, rank?:number|null, n?:number, period?:string, missing?:boolean}[] }}
   */
  areaIndustries(id, codes) {
    const places = this.#app.context.hotplaces()?.places || [],
      all = new Set(places.flatMap(p => (p.industries || []).map(i => i.name))),
      inds = this.industries(),
      names = [...new Set(codes.map(c => inds.find(i => i.code === c)?.name))].filter(n => n && all.has(n)),
      place = places.find(p => p.id === id);
    const rows = place
      ? names.map(name => {
          const it = (place.industries || []).find(i => i.name === name);
          if (!it) return { name, missing: true };
          const sales = places.map(p => (p.industries || []).find(i => i.name === name)?.sales).filter(v => v != null);
          return { name, shops: it.shops, sales: it.sales, period: it.period, rank: it.sales == null ? null : 1 + sales.filter(v => v > it.sales).length, n: sales.length };
        })
      : [];
    return { names, found: !!place, rows };
  }
  /** 이미 읽은 점포 수와 전체 동 수(진행 표시용). */
  progress() {
    return { loaded: this.#loaded.size, total: this.dongs().length };
  }
  // '업종 분포 보기'(SpotDistribution)가 쓰는 읽기 전용 두 가지. 계산식·파라미터는 바꾸지 않고,
  // 이미 있는 점포 파일 읽기(#ensure)·업종 고르기(#mask)·반경 찾기(#near)를 그대로 다시 쓴다.
  /** 여러 동 안 고른 업종 점포 위치. 점포는 점포 파일이 속한 동으로 센다. [{ lng, lat, dong }] */
  async storesIn(dongIds, codes, onProgress) {
    if (!this.ready) return [];
    this.#prepare();
    await this.#ensure(dongIds, onProgress);
    const S = this.#stores,
      mask = this.#mask(codes),
      want = new Set(dongIds),
      out = [];
    for (let i = 0; i < S.x.length; i++) if (mask[S.ind[i]] === 1 && want.has(S.dong[i])) out.push({ lng: S.x[i] / KX + LON0, lat: S.y[i] / KY + LAT0, dong: S.dong[i] });
    return out;
  }
  // 경위도에서 직선 r(m) 안 고른 업종 점포 수. 분석 결과의 직선 '같은 업종' 수와 같은 셈이다(주변 동 점포를 먼저 읽는다). 
  async countNear(lng, lat, r, codes) {
    if (!this.ready) return null;
    this.#prepare();
    const [x, y] = toXY(lng, lat),
      mask = this.#mask(codes);
    await this.#ensure(this.#dongsNear(x, y, r));
    let n = 0;
    this.#near(x, y, r, i => {
      if (mask[this.#stores.ind[i]] === 1) n++;
    });
    return n;
  }
  /** 동마다 점포(모든 업종)가 가장 많이 모인 100m 칸에서, 그 칸 점포들의 가운데 위치. 추천 순위가 동네를 대표하는 자리로 쓴다.
   *  [{ dong, lng, lat, n }] (점포가 없는 동은 빠진다) */
  async hubsOf(dongIds, onProgress) {
    if (!this.ready) return [];
    this.#prepare();
    await this.#ensure(dongIds, onProgress);
    const S = this.#stores,
      want = new Set(dongIds),
      cells = new Map(); // 동 → (칸 → { n, x, y })
    for (let i = 0; i < S.x.length; i++) {
      if (!want.has(S.dong[i])) continue;
      const k = Math.floor(S.y[i] / REF_CELL) * 100000 + Math.floor(S.x[i] / REF_CELL),
        byCell = cells.get(S.dong[i]) || cells.set(S.dong[i], new Map()).get(S.dong[i]),
        c = byCell.get(k) || byCell.set(k, { k, n: 0, x: 0, y: 0 }).get(k);
      c.n++;
      c.x += S.x[i];
      c.y += S.y[i];
    }
    return [...cells].map(([dong, byCell]) => {
      const c = [...byCell.values()].reduce((a, b) => (b.n > a.n || (b.n === a.n && b.k < a.k) ? b : a));
      return { dong, lng: c.x / c.n / KX + LON0, lat: c.y / c.n / KY + LAT0, n: c.n };
    });
  }
  // 걸어서 분 고리 개수 세기
  async walkRings(lng, lat, radii, codes, walk = true, flat = false) { // flat = 오르막 빼고 길 길이로만
    if (!this.ready) return null;
    this.#prepare();
    const [x, y] = toXY(lng, lat),
      mask = this.#mask(codes),
      rmax = radii[radii.length - 1],
      W = walk && (await this.walkReady()) ? this.#walk : null;
    await this.#ensure(this.#dongsNear(x, y, rmax));
    const rings = radii.map(r => ({ r, min: r / WALK_M_PER_MIN, walk: 0, line: 0 })),
      o = W ? this.#snapPoint(x, y) : null,
      out = { walk: !!o, rings, roads: [], rule: { speedKmh: WALK_SPEED_KMH, climbMPerMin: CLIMB_M_PER_MINUTE } };
    if (o) this.#dijkstra(o, rmax, flat); 
    this.#near(x, y, rmax, (i, straight) => {
      if (mask[this.#stores.ind[i]] !== 1) return;
      for (const g of rings) if (straight <= g.r) g.line++;
      const s = o && this.#storeSnap(i);
      if (!s) return;
      const d = this.#walkTo(o, s);
      for (const g of rings) if (d <= g.r) g.walk++;
    });
    if (!o) return out;
    // 닿은 길 고리별로 모으기
    for (const a of W.touched) {
      if (W.dist[a] > rmax) continue;
      for (let p = W.indptr[a]; p < W.indptr[a + 1]; p++) {
        const b = W.nbr[p];
        if (b < a || W.dist[b] > rmax) continue;
        const far = Math.max(W.dist[a], W.dist[b]);
        out.roads.push([this.#ll(W.x[a], W.y[a]), this.#ll(W.x[b], W.y[b]), radii.findIndex(r => far <= r)]);
      }
    }
    return out;
  }
  /**
   * 한 자리를 분석한다.
   * @param {{lng:number, lat:number, group?:string, codes?:string[], radius?:number, mode?:'line'|'walk', base?:'busan'|'district'|'type', bands?:number[]}} q
   * @param {(p:{loaded:number,total:number})=>void} [onProgress] 점포 파일을 읽는 동안 불린다
   */
  async evaluate(q, onProgress) {
    if (!this.ready) return { error: 'not_ready', message: '화면 자료를 아직 읽는 중입니다. 잠시 뒤 다시 눌러주세요.' };
    this.#prepare();
    const it = q.codes ? null : this.item(q.group || 'cafe') || this.item('cafe');
    const codes = q.codes?.length ? q.codes : it.codes;
    const radius = Math.max(100, Math.min(1500, Math.round(q.radius || 500))),
      base = ['busan', 'district', 'type'].includes(q.base) ? q.base : 'district',
      bands = q.bands || it?.bands || DAY;
    const hasWalk = await this.walkReady(),
      mode = q.mode === 'walk' && hasWalk ? 'walk' : 'line',
      modeNote = q.mode === 'walk' && !hasWalk ? '보행망 화면 자료(spot-walk.bin)가 없어 직선거리로 계산했습니다.' : '';
    const dongId = this.dongAt(q.lng, q.lat);
    if (!dongId) return { error: 'outside', message: '부산 행정동 경계 밖입니다. 부산 안의 자리를 골라주세요.' };
    const dong = this.#dongs.find(d => d.id === dongId),
      [x, y] = toXY(q.lng, q.lat);
    // 반경과 '가장 가까운 같은 업종'(3km)을 셀 수 있게 주변 동 점포를 읽는다.
    await this.#ensure(this.#dongsNear(x, y, NEAR_MAX), onProgress);
    const mask = this.#mask(codes),
      maskKey = [...codes].sort().join(',');
    const m = this.#measure(x, y, mask, radius, mode, { full: true });
    if (!m) return { error: 'nowalk', message: `이 자리 ${SNAP_MAX}m 안에 보행망이 없어 보행 거리로 계산할 수 없습니다. 직선으로 바꿔 보세요.` };
    // 경사(걸어서 닿는 범위 비율)는 보행망이 있으면 직선 모드에서도 잰다
    const reach = hasWalk ? this.#reach(x, y, radius, mode !== 'walk') : null;
    const area = this.#areaAt(x, y),
      exit = this.#nearestExit(x, y);
    await this.extrasReady();
    const cand = { district: dong.district, type: area ? 2 : exit && exit.d <= 500 ? 1 : 0 };
    const W0 = this.#walk;
    const axis = async (kind, value, higher) => {
      const ref = await this.#reference(kind, mask, maskKey, cand, radius, mode, base, onProgress);
      if (ref.hold) return { kind, value, hold: true, n: ref.n, unit: ref.unit, base: ref.base, note: ref.note };
      const p = percentile(ref.values, value, higher),
        level = levelOf(p),
        // 표본 오차(95%, 이항 근사)와 등급 경계(20점마다)까지의 거리. 경계가 오차 안에 있으면 한 단계 달라질 수 있다고 알린다.
        margin = ref.values.length < ref.n ? 1.96 * 100 * Math.sqrt(Math.max(p, 1) / 100 * (1 - Math.min(p, 99) / 100) / ref.values.length) : 0,
        edge = Math.min(...[20, 40, 60, 80].map(e => Math.abs(p - e)));
      return {
        kind, value, p, level, levelName: AXIS_LEVELS[kind][level], n: ref.n, unit: ref.unit, sample: ref.values.length,
        base: ref.base, baseLabel: this.#baseLabel(ref.base, cand), note: ref.note,
        median: ref.values[Math.floor(ref.values.length / 2)],
        margin, nearEdge: edge <= Math.max(2, margin),
      };
    };
    const axes = {
      competition: await axis('same', m.same, false),
      size: await axis('total', m.total, true),
      bus: W0 ? await axis('bus', m.routesNear, true) : null,
      exit: exit ? await axis('exit', exit.d, false) : null,
    };
    // 대중교통: 버스·지하철 백분위의 평균. 같은 비중(1:1)은 사람이 정한 값이다.
    // 하나만 있으면(보행망 자료 없음·보류) 그 값만 쓰고, 둘 다 없거나 보류면 보류.
    // 평균의 표본 오차는 두 오차를 제곱해 더한 값의 제곱근 ÷ 개수(서로 따로 뽑은 표본이라 독립으로 본다).
    const tp = [axes.bus, axes.exit].filter(a => a && !a.hold);
    if (tp.length) {
      const p = tp.reduce((s, a) => s + a.p, 0) / tp.length,
        margin = Math.sqrt(tp.reduce((s, a) => s + (a.margin || 0) ** 2, 0)) / tp.length,
        edge = Math.min(...[20, 40, 60, 80].map(e => Math.abs(p - e)));
      axes.transit = {
        kind: 'transit', p, level: levelOf(p), levelName: AXIS_LEVELS.transit[levelOf(p)], parts: { bus: axes.bus, exit: axes.exit },
        margin, nearEdge: edge <= Math.max(2, margin),
      };
    } else
      axes.transit = {
        kind: 'transit', hold: true, parts: { bus: axes.bus, exit: axes.exit },
        note: [axes.bus, axes.exit].filter(a => a?.hold).map(a => a.note).join(' ') || '버스 정류장·지하철 출입구 자료가 없어 매기지 않았습니다.',
      };
    const W = this.#walk;
    return {
      point: { lng: q.lng, lat: q.lat },
      dong: { id: dong.id, name: dong.name, district: dong.district },
      area: area ? { id: area.id, name: area.name } : null,
      type: cand.type,
      typeLabel: TYPE_LABEL[cand.type],
      industry: { key: it?.key || null, label: it ? it.label : this.#codesLabel(codes), codes: [...codes], bandsFrom: it?.bandsFrom || null },
      radius, mode, modeNote, base, bands: [...bands],
      // 보행 모드 반경은 '평지로 친 거리'라 분으로도 적는다(반경 500m → 6분)
      climbRule: { speedKmh: WALK_SPEED_KMH, climbMPerMin: CLIMB_M_PER_MINUTE },
      radiusMin: radius / WALK_M_PER_MIN,
      counts: { total: m.total, same: m.same, unconnected: m.unconnected, density: m.total / (Math.PI * (radius / 1000) ** 2) },
      nearestSame: m.nearestSame ? { d: m.nearestSame.d, line: !!m.nearestSame.line, name: this.#stores.name[m.nearestSame.i] } : null,
      // 버스 정류장(자료가 있을 때만): 가장 가까운 곳과 반경 안 정류장·경유 노선 합
      stop: m.stop ? { name: m.stop.name, routes: m.stop.routes, kind: m.stop.kind, d: m.stop.d, lng: m.stop.x / KX + LON0, lat: m.stop.y / KY + LAT0 } : null,
      stopsInRange: m.stopsInRange ?? null,
      routesNear: m.routesNear ?? null,
      busReach: BUS_REACH,
      routesInRange: m.routesInRange ?? null,
      snap: m.snap ?? null,
      // 보행 모드: 반경 안에서 걸어서 닿는 길(지도 그리기용 [[경도, 위도], [경도, 위도]] 목록)
      reached: mode === 'walk' ? m.reached.map(e => [this.#ll(W.x[W.u[e]], W.y[W.u[e]]), this.#ll(W.x[W.v[e]], W.y[W.v[e]])]) : [],
      // 반경 안에서 걸어서 닿는 길 교차점(노드) 수, 오르막 포함과 평지로만 잰 것. 비율 = 오르막 포함 ÷ 평지(0~1).
      // 직선 모드에서도 보행망으로 잰다. 보행망 자료가 없거나 자리 근처에 길이 없으면 null.
      reachNodes: reach ? { climb: reach.climb, flat: reach.flat } : null,
      reachRatio: reach && reach.flat ? reach.climb / reach.flat : null,
      // 근처 주요상권: 경계까지 직선거리로 가까운 2곳(2km 안). 안이면 d = 0.
      nearAreas: this.nearAreas(q.lng, q.lat),
      nearRule: { n: NEAR_AREA_N, m: NEAR_AREA_M },
      exit: exit ? { name: exit.name, d: exit.d, lng: exit.lng, lat: exit.lat } : null,
      // 가장 가까운 출입구의 역 하루 승하차(표시만). 자료가 없으면 null, 동해선·경전철 등 값이 없는 역은 none 에 까닭.
      station: exit ? this.#stationOf(exit) : null,
      // 반경 안(직선: 면 중심이 반경 안, 보행: 걸어서 닿는 길과 닿는) 계단(표시만). 자료가 없으면 null.
      stairs: this.#stairsIn(x, y, radius, mode, m),
      exitsInRange: this.#exits.filter(e => Math.hypot(e.x - x, e.y - y) <= radius).length,
      axes,
      byLarge: [...m.byLarge].sort((a, b) => b[1] - a[1]),
      byMedium: [...m.byMedium].sort((a, b) => b[1] - a[1]),
      sameList: m.sameList.sort((a, b) => a.d - b.d).slice(0, 8).map(({ i, d }) => ({ name: this.#stores.name[i], industry: this.industries()[this.#stores.ind[i]]?.name || '', d })),
      activity: this.#activity(dong, bands),
      living: this.#base ? (this.#base.living[dong.id] ? { visit: this.#base.living[dong.id] } : null) : this.#app.context.area(dong.id)?.living || null,
      weekday: area ? (this.#base ? area.floating : this.#app.context.hotplace(area.id)?.floating) || null : null,
      // 행정동 화면 지표는 지도 화면 자료의 값이다. 실제 자료로 계산하는데 화면이 가상 자료면 섞지 않는다.
      dongValues: this.#base && this.#app.units.isSample ? null : this.#app.units.sources.dong.records.find(r => r.id === dong.id)?.values || null,
      population: this.#population(dong),
      demand: this.#demand(dong, mask),
      periods: this.#periods(),
      // 지도에 찍을 반경 안 점포(같은 업종 표시)
      points: m.inRange.map(({ i, same }) => ({ lng: this.#stores.x[i] / KX + LON0, lat: this.#stores.y[i] / KY + LAT0, same, name: this.#stores.name[i], industry: this.industries()[this.#stores.ind[i]]?.name || '' })),
    };
  }

  // ── 자료 준비 ──
  #prepare() {
    if (this.#dongs) return;
    const records = new Map(this.#app.units.sources.dong.records.map(r => [r.id, r]));
    this.#dongs = this.#app.units.shapes.dong.features.map(f => {
      const polys = toPolys(f.geometry),
        r = records.get(f.properties.id);
      return { id: f.properties.id, name: r?.name || f.properties.name, district: r?.district || '', polys, box: boxOf(polys) };
    });
    const B = this.#base;
    this.#areas = (B ? B.hotplaces : this.#app.units.shapes.hotplace).features.map(f => {
      const polys = toPolys(f.geometry);
      return { id: f.properties.id, name: f.properties.name, floating: f.properties.floating, polys, box: boxOf(polys) };
    });
    this.#exits = ((B ? B.exits : this.#app.context.data?.exits) || []).map(([lng, lat, name], i) => {
      const [x, y] = toXY(lng, lat);
      return { x, y, lng, lat, name, i };
    });
    for (const e of this.#exits) {
      const k = Math.floor(e.y / 500) * 100000 + Math.floor(e.x / 500);
      if (!this.#exitGrid.has(k)) this.#exitGrid.set(k, []);
      this.#exitGrid.get(k).push(e);
    }
    this.industries().forEach((it, i) => this.#indIndex.set(it.code, i));
  }
  // 평면 좌표 → 경위도
  #ll(x, y) {
    return [x / KX + LON0, y / KY + LAT0];
  }
  // 계단·역 승하차 자료 읽기
  async #loadExtras() {
    const B = this.#base,
      get = url => fetch(url).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const [stairs, file] = await Promise.all([get(B ? '/data/spot/spot-stairs.json' : '/data/spot-stairs.json'), B ? null : get('/data/spot-stations.json')]);
    // 역 이용객: 실제 자료는 base.json 안, 화면 자료(가상)는 따로 둔 파일. exit_station 은 출입구와 같은 순서의 역 열쇠.
    const T = B
      ? B.stations && {
          stations: B.stations,
          keys: B.exit_station,
          meta: { source: B.meta.stations_source, period: B.meta.stations_period, definition: B.meta.stations_definition, transfer_note: B.meta.stations_transfer_note, sample: false },
        }
      : file && { stations: file.stations, keys: file.exit_station, meta: { ...file.meta } };
    if (T) T.meta.count = Object.values(T.stations).filter(s => s.daily != null).length;
    return {
      stations: T || null,
      stairs: stairs && {
        meta: stairs.meta,
        rows: stairs.stairs.map(([lng, lat, edges, stru]) => {
          const [x, y] = toXY(lng, lat);
          return { x, y, lng, lat, edges, stru };
        }),
      },
    };
  }
  /** 출입구 하나의 역 하루 승하차. 역 열쇠(exit_station)가 출입구 수와 맞지 않으면 역명으로 찾는다. */
  #stationOf(exit) {
    const T = this.#extra?.stations;
    if (!T) return null;
    const key = T.keys && T.keys.length === this.#exits.length ? T.keys[exit.i] : exit.name,
      s = T.stations[key] || { label: exit.name, none: '이름이 맞는 승하차 자료 없음' };
    return { ...s, key, period: T.meta.period, sample: !!T.meta.sample };
  }
  /** 계단 수와 지도용 점. 직선은 면 중심이 반경 안, 보행은 걸어서 닿는 길(m.reached)의 연결과 닿는 계단.
      계단 자료의 연결 번호가 지금 보행망과 다르면(연결 수가 다르면) 보행 모드는 null. */
  #stairsIn(x, y, r, mode, m) {
    const S = this.#extra?.stairs;
    if (!S) return null;
    let list;
    if (mode === 'walk') {
      if (!this.#walk || S.meta.walk_edges !== this.#walk.m) return null;
      const on = new Set(m.reached);
      list = S.rows.filter(s => s.edges.some(e => on.has(e)));
    } else list = S.rows.filter(s => Math.hypot(s.x - x, s.y - y) <= r);
    return { count: list.length, mode, touchM: S.meta.touch_m, points: list.map(s => [s.lng, s.lat]) };
  }
  // 보행망·정류장 자료 읽기
  async #loadWalk() {
    const [meta, buf] = await Promise.all([
      fetch(this.#base ? '/data/spot/spot-stops.json' : '/data/spot-stops.json').then(r => (r.ok ? r.json() : Promise.reject(Error('stops')))),
      fetch(this.#base ? '/data/spot/spot-walk.bin' : '/data/spot-walk.bin').then(r => (r.ok ? r.arrayBuffer() : Promise.reject(Error('walk')))),
    ]);
    const head = new DataView(buf, 0, 16);
    const layout = String.fromCharCode(...new Uint8Array(buf, 0, 4));
    if (layout !== 'SPW2' && layout !== 'SPW1') throw Error('layout');
    const n = head.getUint32(4, true),
      m = head.getUint32(8, true);
    let off = 16;
    const xs = new Uint16Array(buf, off, n);
    off += 2 * n;
    const ys = new Uint16Array(buf, off, n);
    off += 2 * n;
    off += (4 - (off % 4)) % 4;
    const u = new Uint32Array(buf, off, m);
    off += 4 * m;
    const v = new Uint32Array(buf, off, m);
    off += 4 * m;
    const len = new Uint16Array(buf, off, m);
    off += 2 * m;
    // 옛 배치 'SPW1'에는 오르막이 없다 → 오르막 0(평지)으로 읽는다
    const upUV = layout === 'SPW2' ? new Uint16Array(buf, off, m) : new Uint16Array(m),
      upVU = layout === 'SPW2' ? new Uint16Array(buf, off + 2 * m, m) : new Uint16Array(m);
    // 연결마다 평지로 친 거리: Cuv 는 u→v, Cvu 는 v→u 로 걸을 때(길이 + 오르막 × CLIMB_FLAT_M)
    const x = Float32Array.from(xs),
      y = Float32Array.from(ys),
      L = new Float32Array(m),
      Cuv = new Float32Array(m),
      Cvu = new Float32Array(m);
    const indptr = new Int32Array(n + 1);
    for (let e = 0; e < m; e++) {
      L[e] = len[e] / 10;
      Cuv[e] = L[e] + (upUV[e] / 10) * CLIMB_FLAT_M;
      Cvu[e] = L[e] + (upVU[e] / 10) * CLIMB_FLAT_M;
      indptr[u[e] + 1]++;
      indptr[v[e] + 1]++;
    }
    for (let i = 0; i < n; i++) indptr[i + 1] += indptr[i];
    // w 는 오르막을 더한 무게, wFlat 은 평지 길이만(오르막 때문에 닿는 범위가 얼마나 줄었는지 비교할 때 씀)
    const fill = indptr.slice(0, n),
      nbr = new Int32Array(2 * m),
      w = new Float32Array(2 * m),
      wFlat = new Float32Array(2 * m);
    for (let e = 0; e < m; e++) {
      nbr[fill[u[e]]] = v[e];
      wFlat[fill[u[e]]] = L[e];
      w[fill[u[e]]++] = Cuv[e];
      nbr[fill[v[e]]] = u[e];
      wFlat[fill[v[e]]] = L[e];
      w[fill[v[e]]++] = Cvu[e];
    }
    // 길(연결)을 100m 칸에 넣어 둔다: 자리·점포를 가장 가까운 길에 붙일 때 쓴다
    const grid = new Map();
    for (let e = 0; e < m; e++) {
      const a = u[e],
        b = v[e];
      for (let cy = Math.floor(Math.min(y[a], y[b]) / CELL); cy <= Math.floor(Math.max(y[a], y[b]) / CELL); cy++)
        for (let cx = Math.floor(Math.min(x[a], x[b]) / CELL); cx <= Math.floor(Math.max(x[a], x[b]) / CELL); cx++) {
          const k = cy * 100000 + cx;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(e);
        }
    }
    const stops = meta.stops.map(([sx, sy, name, routes, node, snap, ids, kind]) => ({ x: sx, y: sy, name, routes, node, snap, ids: ids || [], kind: kind || '' }));
    const stopAt = new Int32Array(n).fill(-1);
    stops.forEach((s, i) => {
      if (s.node >= 0) stopAt[s.node] = i;
    });
    const stopGrid = new Map();
    stops.forEach((s, i) => {
      const k = cellKey(s.x, s.y);
      if (!stopGrid.has(k)) stopGrid.set(k, []);
      stopGrid.get(k).push(i);
    });
    return { meta: meta.meta, n, m, x, y, u, v, L, Cuv, Cvu, indptr, nbr, w, wFlat, grid, stops, stopAt, stopGrid, dist: new Float64Array(n).fill(Infinity), touched: [] };
  }
  /** 점을 가장 가까운 길(연결)에 붙인다: { e, t, d } 또는 null. */
  #snapPoint(px, py) {
    const W = this.#walk;
    let best = null;
    for (const r of [100, 300, SNAP_MAX]) {
      for (let cy = Math.floor((py - r) / CELL); cy <= Math.floor((py + r) / CELL); cy++)
        for (let cx = Math.floor((px - r) / CELL); cx <= Math.floor((px + r) / CELL); cx++)
          for (const e of W.grid.get(cy * 100000 + cx) || []) {
            const [t, d] = project(px, py, W.x[W.u[e]], W.y[W.u[e]], W.x[W.v[e]], W.y[W.v[e]]);
            if (d <= r && (!best || d < best.d)) best = { e, t, d };
          }
      if (best) return best;
    }
    return null;
  }
  // 점포를 보행망에 붙인 자리
  #storeSnap(i) {
    if (this.#snaps[i] === undefined) this.#snaps[i] = this.#snapPoint(this.#stores.x[i], this.#stores.y[i]) || false;
    return this.#snaps[i];
  }
  /** 붙은 자리(o)에서 limit(m)까지 길을 따라 퍼지는 최단거리. 결과는 this.#walk.dist(닿은 노드는 touched).
      flat 이면 오르막을 빼고 평지 길이로만 잰다(경사 칸의 '걸어서 닿는 범위' 비교용). */
  #dijkstra(o, limit, flat = false) {
    const W = this.#walk,
      { dist, touched, indptr, nbr } = W,
      w = flat ? W.wFlat : W.w;
    for (const i of touched) dist[i] = Infinity;
    touched.length = 0;
    const hk = [],
      hv = [];
    const push = (k, val) => {
      let i = hk.length;
      hk.push(k);
      hv.push(val);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (hk[p] <= k) break;
        hk[i] = hk[p];
        hv[i] = hv[p];
        i = p;
      }
      hk[i] = k;
      hv[i] = val;
    };
    const pop = () => {
      const k0 = hk[0],
        v0 = hv[0],
        k = hk.pop(),
        val = hv.pop();
      if (hk.length) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= hk.length) break;
          if (c + 1 < hk.length && hk[c + 1] < hk[c]) c++;
          if (hk[c] >= k) break;
          hk[i] = hk[c];
          hv[i] = hv[c];
          i = c;
        }
        hk[i] = k;
        hv[i] = val;
      }
      return [k0, v0];
    };
    const seed = (node, d) => {
      if (d <= limit && d < dist[node]) {
        if (dist[node] === Infinity) touched.push(node);
        dist[node] = d;
        push(d, node);
      }
    };
    // 붙은 자리에서 연결 양 끝으로: u 쪽은 v→u 방향, v 쪽은 u→v 방향의 평지로 친 거리를 비율만큼
    seed(W.u[o.e], o.d + o.t * (flat ? W.L : W.Cvu)[o.e]);
    seed(W.v[o.e], o.d + (1 - o.t) * (flat ? W.L : W.Cuv)[o.e]);
    while (hk.length) {
      const [d, a] = pop();
      if (d > dist[a]) continue;
      for (let p = indptr[a]; p < indptr[a + 1]; p++) seed(nbr[p], d + w[p]);
    }
    return dist;
  }
  /** 붙은 자리 o 에서 점포·점까지 걷는 거리(오르막을 평지로 친 값, 붙은 자리 s 기준). 닿지 않으면 Infinity. */
  #walkTo(o, s) {
    const W = this.#walk,
      cuv = W.Cuv[s.e],
      cvu = W.Cvu[s.e];
    let d = Math.min(W.dist[W.u[s.e]] + s.t * cuv, W.dist[W.v[s.e]] + (1 - s.t) * cvu);
    if (s.e === o.e) d = Math.min(d, (s.t >= o.t ? (s.t - o.t) * cuv : (o.t - s.t) * cvu) + o.d);
    return d + s.d;
  }
  /** 걸어서 반경 r 안에 닿는 노드 수: 오르막 포함(climb)과 평지 길이로만(flat).
      보행 모드는 #measure 바로 뒤에 불러 그 거리를 그대로 세고(fresh 아님), 직선 모드(fresh)는 오르막 포함 다익스트라부터 직접 돌린다.
      다익스트라를 평지 무게로 한 번 더 돌린다(이후 #measure 가 다시 돌리므로 dist 를 덮어써도 된다). */
  #reach(x, y, r, fresh = false) {
    const W = this.#walk,
      o = this.#snapPoint(x, y),
      count = () => W.touched.reduce((s, i) => s + (W.dist[i] <= r ? 1 : 0), 0);
    if (!o) return null;
    if (fresh) this.#dijkstra(o, r);
    const climb = count();
    this.#dijkstra(o, r, true);
    return { climb, flat: count() };
  }
  // 반경 안에 걸치는 행정동
  #dongsNear(x, y, r) {
    const m = r + DONG_MARGIN;
    return this.#dongs.filter(d => x >= d.box[0] - m && x <= d.box[2] + m && y >= d.box[1] - m && y <= d.box[3] + m).map(d => d.id);
  }
  // 행정동 점포 파일 읽기
  async #ensure(ids, onProgress) {
    const todo = ids.filter(id => !this.#loaded.has(id));
    for (const id of todo)
      this.#loaded.set(
        id,
        fetch((this.#base ? '/data/spot/stores/' : '/data/stores/') + id + '.json')
          .then(r => {
            if (!r.ok) throw Error(id);
            return r.json();
          })
          .then(data => this.#add(id, data.rows))
          .catch(error => {
            this.#loaded.delete(id);
            throw error;
          }),
      );
    let done = 0;
    await Promise.all(
      ids.map(id =>
        this.#loaded.get(id).then(() => {
          done++;
          if (onProgress && todo.length > 8 && done % 10 === 0) onProgress(this.progress());
        }),
      ),
    );
  }
  // 읽은 점포를 목록에 더하기
  #add(dongId, rows) {
    const S = this.#stores;
    rows.forEach(([name, branch, code, lng, lat], row) => {
      const ind = this.#indIndex.get(code);
      if (ind == null || !Number.isFinite(lng) || !Number.isFinite(lat)) return;
      const [x, y] = toXY(lng, lat),
        i = S.x.length;
      S.x.push(x);
      S.y.push(y);
      S.ind.push(ind);
      S.dong.push(dongId);
      S.row.push(row);
      S.name.push(branch ? name + ' ' + branch : name);
      const k = cellKey(x, y);
      let cell = S.grid.get(k);
      if (!cell) S.grid.set(k, (cell = []));
      cell.push(i);
    });
  }
  // 고른 업종 표시판
  #mask(codes) {
    const mask = new Uint8Array(this.industries().length);
    for (const c of codes) if (this.#indIndex.has(c)) mask[this.#indIndex.get(c)] = 1;
    return mask;
  }
  // 직접 고른 업종 이름
  #codesLabel(codes) {
    const names = codes.map(c => this.industries()[this.#indIndex.get(c)]?.name).filter(Boolean);
    return names.length === 1 ? names[0] : `${names[0]} 외 ${names.length - 1}개`;
  }

  // ── 공간 계산 ──
  #near(x, y, r, cb) {
    const S = this.#stores,
      r2 = r * r;
    for (let cy = Math.floor((y - r) / CELL); cy <= Math.floor((y + r) / CELL); cy++)
      for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++) {
        const cell = S.grid.get(cy * 100000 + cx);
        if (!cell) continue;
        for (const i of cell) {
          const dx = S.x[i] - x,
            dy = S.y[i] - y,
            d2 = dx * dx + dy * dy;
          if (d2 <= r2) cb(i, Math.sqrt(d2));
        }
      }
  }
  /** 반경 r 안 점포 수(전체·같은 업종)와 가장 가까운 정류장. full 이면 화면용 상세도 모은다. self 는 비교 기준 자리 자신(세지 않음).
      보행 모드에서 이 자리를 길에 붙이지 못하면 null. */
  #measure(x, y, mask, r, mode, { full = false, self = -1, reach = 0 } = {}) {
    const S = this.#stores,
      W = this.#walk,
      inds = this.industries(),
      out = { total: 0, same: 0, unconnected: 0 };
    if (full) Object.assign(out, { byLarge: new Map(), byMedium: new Map(), sameList: [], inRange: [], nearestSame: null });
    let o = null;
    if (mode === 'walk') {
      o = self >= 0 ? this.#storeSnap(self) : this.#snapPoint(x, y);
      if (!o) return null;
      // 비교 집단 자리는 반경까지만 퍼지면 되지만(최소 800m), 버스 축은 후보 자리와 같은 범위(1.5km)에서 정류장을 찾는다
      this.#dijkstra(o, Math.max(r, full ? WALK_NEAR : reach || 800));
      out.snap = o.d;
    }
    this.#near(x, y, full ? NEAR_MAX : r, (i, straight) => {
      if (i === self) return;
      let d = straight;
      if (o) {
        if (straight > WALK_NEAR) return;
        const s = this.#storeSnap(i);
        if (!s) {
          if (straight <= r) out.unconnected++;
          return;
        }
        d = this.#walkTo(o, s);
      }
      const same = mask[S.ind[i]] === 1;
      if (full && same && (!out.nearestSame || d < out.nearestSame.d)) out.nearestSame = { i, d };
      if (d > r) return;
      out.total++;
      if (same) out.same++;
      if (full) {
        const it = inds[S.ind[i]];
        out.byLarge.set(it.large_name, (out.byLarge.get(it.large_name) || 0) + 1);
        out.byMedium.set(it.medium_name, (out.byMedium.get(it.medium_name) || 0) + 1);
        if (same) out.sameList.push({ i, d });
        out.inRange.push({ i, same });
      }
    });
    // 보행 1.5km 안에 같은 업종이 없으면 직선 3km까지 넓혀 찾는다(직선임을 표시)
    if (full && o && !out.nearestSame)
      this.#near(x, y, NEAR_MAX, (i, d) => {
        if (i !== self && mask[S.ind[i]] === 1 && (!out.nearestSame || d < out.nearestSame.d)) out.nearestSame = { i, d, line: true };
      });
    if (W) {
      // 가장 가까운 정류장: 보행은 닿은 노드 중 정류장이 붙은 곳, 직선은 1.5km 안
      let best = null;
      if (o) {
        for (const nd of W.touched) {
          const k = W.stopAt[nd];
          if (k >= 0) {
            const d = W.dist[nd] + W.stops[k].snap;
            if (!best || d < best.d) best = { ...W.stops[k], d };
          }
        }
      } else
        for (let cy = Math.floor((y - WALK_NEAR) / CELL); cy <= Math.floor((y + WALK_NEAR) / CELL); cy++)
          for (let cx = Math.floor((x - WALK_NEAR) / CELL); cx <= Math.floor((x + WALK_NEAR) / CELL); cx++)
            for (const k of W.stopGrid.get(cy * 100000 + cx) || []) {
              const d = Math.hypot(W.stops[k].x - x, W.stops[k].y - y);
              if (d <= WALK_NEAR && (!best || d < best.d)) best = { ...W.stops[k], d };
            }
      out.stop = best;
      // 버스 접근 축: BUS_REACH 안 정류장을 지나는 서로 다른 노선 수(보행은 길 따라, 직선은 직선)
      const lines = new Set();
      for (let cy = Math.floor((y - BUS_REACH) / CELL); cy <= Math.floor((y + BUS_REACH) / CELL); cy++)
        for (let cx = Math.floor((x - BUS_REACH) / CELL); cx <= Math.floor((x + BUS_REACH) / CELL); cx++)
          for (const k of W.stopGrid.get(cy * 100000 + cx) || []) {
            const st = W.stops[k],
              d = o ? (st.node >= 0 ? W.dist[st.node] + st.snap : Infinity) : Math.hypot(st.x - x, st.y - y);
            if (d <= BUS_REACH) for (const id of st.ids) lines.add(id);
          }
      out.routesNear = lines.size;
      if (full) {
        out.stopsInRange = 0;
        out.routesInRange = 0;
        for (const s of W.stops) {
          if (Math.abs(s.x - x) > r || Math.abs(s.y - y) > r) continue;
          const d = o ? (s.node >= 0 ? W.dist[s.node] + s.snap : Infinity) : Math.hypot(s.x - x, s.y - y);
          if (d <= r) {
            out.stopsInRange++;
            out.routesInRange += s.routes;
          }
        }
      }
    }
    if (full && o) {
      out.reached = [];
      for (let e = 0; e < W.m; e++) if (W.dist[W.u[e]] <= r && W.dist[W.v[e]] <= r) out.reached.push(e);
    }
    return out;
  }
  // 자리가 속한 주요상권
  #areaAt(x, y) {
    return this.#areas.find(a => x >= a.box[0] && x <= a.box[2] && y >= a.box[1] && y <= a.box[3] && inPolys(a.polys, x, y)) || null;
  }
  // 가장 가까운 지하철 출입구
  #nearestExit(x, y) {
    let best = null;
    for (const e of this.#exits) {
      const d = Math.hypot(e.x - x, e.y - y);
      if (!best || d < best.d) best = { ...e, d };
    }
    return best;
  }

  // ── 비교 집단(기존 점포 자리) ──
  #baseLabel(base, cand) {
    return base === 'district' ? cand.district : base === 'type' ? TYPE_LABEL[cand.type] : '부산 전체';
  }
  // 비교 기준값 만들기(백분위 기준 집단)
  async #reference(kind, mask, maskKey, cand, r, mode, base, onProgress) {
    // 집단에 드는 동의 점포와, 그 점포 주변 반경을 셀 수 있게 이웃 동 점포까지 읽는다.
    const scope = b => (b === 'district' ? this.#dongs.filter(d => d.district === cand.district) : this.#dongs);
    const load = async b => {
      const ids = new Set();
      for (const d of scope(b)) {
        ids.add(d.id);
        for (const id of this.#dongsNear((d.box[0] + d.box[2]) / 2, (d.box[1] + d.box[3]) / 2, r + Math.max(d.box[2] - d.box[0], d.box[3] - d.box[1]) / 2)) ids.add(id);
      }
      await this.#ensure([...ids], onProgress);
    };
    const S = this.#stores;
    const inScope = b => {
      const dongs = new Set(scope(b).map(d => d.id));
      return i => dongs.has(S.dong[i]) && (b !== 'type' || this.#storeType(i) === cand.type);
    };
    const cells = kind !== 'same';
    const pick = b => {
      const f = inScope(b);
      if (!cells) {
        const pool = [];
        for (let i = 0; i < S.x.length; i++) if (mask[S.ind[i]] === 1 && f(i) && (mode !== 'walk' || this.#storeSnap(i))) pool.push({ x: S.x[i], y: S.y[i], self: i, key: i });
        // 점포 번호는 파일이 도착한 순서라 화면마다 다르다. 동 코드·파일 안 순서로 정렬해 같은 조건이면 늘 같은 표본을 뽑는다.
        return pool.sort((a, c) => (S.dong[a.self] < S.dong[c.self] ? -1 : S.dong[a.self] > S.dong[c.self] ? 1 : S.row[a.self] - S.row[c.self]));
      }
      // 규모·버스·지하철: 범위 안 점포가 1곳이라도 있는 100m 칸의 가운데(칸 하나가 한 표). 같은 입지 유형 비교는 칸 가운데의 유형으로 거른다.
      const seen = new Map(),
        dongs = new Set(scope(b).map(d => d.id));
      for (let i = 0; i < S.x.length; i++) {
        if (!dongs.has(S.dong[i])) continue;
        const cx = Math.floor(S.x[i] / REF_CELL),
          cy = Math.floor(S.y[i] / REF_CELL),
          k = cy * 100000 + cx;
        if (!seen.has(k)) seen.set(k, { x: (cx + 0.5) * REF_CELL, y: (cy + 0.5) * REF_CELL, self: -1, key: k });
      }
      return [...seen.values()]
        .filter(c => (b !== 'type' || this.#pointType(c.x, c.y) === cand.type) && (mode !== 'walk' || this.#snapPoint(c.x, c.y)))
        .sort((a, c) => a.key - c.key);
    };
    let b = base,
      note = '';
    await load(b);
    let pool = pick(b);
    if (b !== 'busan' && pool.length < MIN_GROUP) {
      note = `${this.#baseLabel(b, cand)}의 비교 대상이 ${pool.length}${cells ? '칸' : '곳'}뿐이라 부산 전체 기준으로 비교했습니다.`;
      b = 'busan';
      await load(b);
      pool = pick(b);
    }
    const unit = cells ? 'cell' : 'store';
    if (pool.length < MIN_HOLD) return { hold: true, n: pool.length, unit, base: b, note: note || `비교할 ${cells ? '칸이' : '기존 점포가'} ${pool.length}${cells ? '칸' : '곳'}뿐이라 비교를 보류합니다.` };
    const key = [kind, kind === 'same' ? maskKey : '', r, mode, b, b === 'district' ? cand.district : b === 'type' ? cand.type : ''].join('|');
    if (!this.#refCache.has(key)) {
      // 일정 간격으로 뽑는다(무작위가 아니라 같은 조건이면 늘 같은 결과).
      const step = Math.max(1, pool.length / SAMPLE[mode]),
        vals = [],
        all = new Uint8Array(this.industries().length).fill(1);
      for (let k = 0; k < pool.length; k += step) {
        const c = pool[Math.floor(k)];
        if (kind === 'exit') vals.push(this.#nearestExit(c.x, c.y)?.d ?? Infinity);
        else {
          const m = this.#measure(c.x, c.y, kind === 'same' ? mask : all, r, mode, { self: c.self });
          if (!m) continue;
          vals.push(kind === 'same' ? m.same : kind === 'total' ? m.total : m.routesNear);
        }
      }
      vals.sort((a, c) => a - c);
      this.#refCache.set(key, vals);
    }
    return { values: this.#refCache.get(key), n: pool.length, unit, base: b, note };
  }
  /** 한 점의 입지 유형(점포와 같은 규칙): 주요상권 안 2, 출입구 500m 안 1, 그 외 0. */
  #pointType(x, y) {
    return this.#areaAt(x, y) ? 2 : this.#exitWithin(x, y, 500) ? 1 : 0;
  }
  // 점포 자리의 입지 유형
  #storeType(i) {
    if (this.#types[i] == null) {
      const S = this.#stores,
        x = S.x[i],
        y = S.y[i];
      this.#types[i] = this.#areaAt(x, y) ? 2 : this.#exitWithin(x, y, 500) ? 1 : 0;
    }
    return this.#types[i];
  }
  // 반경 안 지하철 출입구가 있는지
  #exitWithin(x, y, r) {
    const cx = Math.floor(x / 500),
      cy = Math.floor(y / 500);
    for (let j = cy - 1; j <= cy + 1; j++)
      for (let k = cx - 1; k <= cx + 1; k++) for (const e of this.#exitGrid.get(j * 100000 + k) || []) if (Math.hypot(e.x - x, e.y - y) <= r) return true;
    return false;
  }

  // ── 비슷한 자리 찾기 ──
  /**
   * 분석한 자리와 주변 환경(반경 안 점포 규모·400m 안 버스 노선·지하철 출입구 거리·동네 방문인구)이 비슷하면서
   * 같은 업종 점포는 더 적은 곳을 부산 전체에서 찾는다. 후보는 점포가 1곳이라도 있는 100m 칸의 가운데.
   * '추천'이 아니라 비교해 볼 후보다. 계산을 맞추려고 거리는 모두 직선으로 잰다(보행 분석이어도).
   * @returns {Promise<{base:object, items:object[], n:number}>}
   */
  async similar(R, { k = 5, minGap = 700, away = 1000 } = {}, onProgress) {
    this.#prepare();
    await this.#ensure(this.#dongs.map(d => d.id), onProgress);
    await this.walkReady();
    const S = this.#stores,
      W = this.#walk,
      mask = this.#mask(R.industry.codes),
      r = R.radius,
      key = ['similar', [...R.industry.codes].sort().join(','), r, R.bands.join(',')].join('|');
    if (!this.#refCache.has(key)) {
      // 칸마다 한 번만 잰다(같은 업종·반경·시간대면 다시 쓰기)
      const cells = new Map();
      for (let i = 0; i < S.x.length; i++) {
        const cx = Math.floor(S.x[i] / REF_CELL),
          cy = Math.floor(S.y[i] / REF_CELL),
          kk = cy * 100000 + cx;
        if (!cells.has(kk)) cells.set(kk, { x: (cx + 0.5) * REF_CELL, y: (cy + 0.5) * REF_CELL, dong: S.dong[i] });
      }
      const visit = new Map(this.#dongs.map(d => [d.id, this.#visitorsIn(d.id, R.bands)]));
      const list = [...cells.values()].map(c => {
        const m = this.#measure(c.x, c.y, mask, r, 'line');
        return { ...c, total: m.total, same: m.same, routes: W ? m.routesNear : null, exit: this.#nearestExit(c.x, c.y)?.d ?? Infinity, visit: visit.get(c.dong) };
      });
      this.#refCache.set(key, list);
    }
    const list = this.#refCache.get(key);
    // 후보 자리도 같은 방식(직선)으로 다시 잰다
    const [x, y] = toXY(R.point.lng, R.point.lat),
      m = this.#measure(x, y, mask, r, 'line'),
      base = { total: m.total, same: m.same, routes: W ? m.routesNear : null, exit: this.#nearestExit(x, y)?.d ?? Infinity, visit: this.#visitorsIn(R.dong.id, R.bands) };
    // 지표마다 칸 전체에서의 순위(0~1)로 바꿔 차이를 잰다. 값의 단위·크기 차이를 없애려는 것이고 가중치는 모두 같다.
    const feats = ['total', 'routes', 'exit', 'visit'].filter(f => base[f] != null && Number.isFinite(base[f]) && list.some(c => c[f] != null));
    const rankers = Object.fromEntries(
      feats.map(f => {
        const sorted = list.map(c => c[f]).filter(v => v != null && Number.isFinite(v)).sort((a, b) => a - b);
        // 정렬된 값에서 이분 탐색으로 순위(같은 값은 절반) — 칸이 1만 개 넘어 하나씩 세면 느리다
        const bound = (v, strict) => {
          let lo = 0,
            hi = sorted.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (strict ? sorted[mid] < v : sorted[mid] <= v) lo = mid + 1;
            else hi = mid;
          }
          return lo;
        };
        return [f, v => (v == null || !Number.isFinite(v) ? null : (bound(v, true) + (bound(v, false) - bound(v, true)) / 2) / sorted.length)];
      }),
    );
    const at = Object.fromEntries(feats.map(f => [f, rankers[f](base[f])]));
    // 같은 업종이 10곳 이상이면 10% 이상 적은 곳, 그보다 적으면 1곳 이상 적은 곳, 이 자리에 동종이 없으면 동종이 없는 곳
    const fewer = base.same >= 10 ? Math.floor(base.same * 0.9) : Math.max(0, base.same - 1);
    const scored = [];
    for (const c of list) {
      if (c.same > fewer) continue; // 같은 업종이 뚜렷이 적은 곳만
      if (Math.hypot(c.x - x, c.y - y) < away) continue;
      let d2 = 0,
        used = 0;
      for (const f of feats) {
        const v = rankers[f](c[f]);
        if (v == null) continue;
        d2 += (v - at[f]) ** 2;
        used++;
      }
      if (used === feats.length) scored.push({ c, d: Math.sqrt(d2 / used) });
    }
    scored.sort((a, b) => a.d - b.d || a.c.same - b.c.same);
    const items = [];
    for (const { c, d } of scored) {
      if (items.some(it => Math.hypot(it.x - c.x, it.y - c.y) < minGap)) continue;
      const dong = this.#dongs.find(dd => dd.id === c.dong);
      items.push({ ...c, lng: c.x / KX + LON0, lat: c.y / KY + LAT0, name: dong?.name || '', district: dong?.district || '', gap: d, similarity: Math.round((1 - d) * 100) });
      if (items.length >= k) break;
    }
    return { base, items, n: list.length, feats };
  }

  // ── 동일 업종 보조: 동네 방문인구 1만 명당 같은 업종 점포 수(동 단위) ──
  // 동종 점포 수만으로는 '수요가 많아 가게도 많은 곳'과 '경쟁이 과한 곳'을 구분하지 못한다. 시간당 평균 방문인구로 나눠 함께 보인다.
  #demand(dong, mask) {
    const countOf = id => {
      const c = this.#base ? this.#base.counts?.[id] : this.#app.context.area(id)?.counts;
      if (!c) return null;
      let n = 0;
      for (const [code, v] of Object.entries(c)) if (mask[this.#indIndex.get(code)] === 1) n += v;
      return n;
    };
    const visitOf = id => {
      const v = this.#base ? this.#base.living[id] : this.#app.context.area(id)?.living?.visit;
      return v ? v.reduce((s, x) => s + x, 0) / 24 : null;
    };
    const per = id => {
      const n = countOf(id),
        v = visitOf(id);
      return n == null || !v ? null : (n / v) * 10000;
    };
    const value = per(dong.id);
    if (value == null) return null;
    const all = this.#dongs.map(d => per(d.id)).filter(v => v != null);
    return { value, same: countOf(dong.id), visit: visitOf(dong.id), p: percentile(all, value, false), n: all.length };
  }
  // ── 자료별 기준 시점(결과 아래 한 줄) ──
  #periods() {
    const M = this.#base?.meta,
      ctx = this.#app.context.data?.meta || {},
      w = this.#walk?.meta;
    return [
      ['점포', M?.store_period || ctx.store_period],
      ['생활인구', M?.living_period || this.#app.context.data?.living?.period],
      ['인구', M?.population_period],
      ['보행망', w ? 'OSM 2026-10-05 추출' : null],
      ['버스 정류장', w ? '2026-10-06' : null],
      ['주요상권', '소상공인365 2026.06~07'],
      ['역 승하차', this.#extra?.stations?.meta.period],
      ['계단', this.#extra?.stairs?.meta.period],
    ].filter(([, v]) => v);
  }

  // ── 동네 주민등록 인구(실제 자료에만 있음) ──
  #population(dong) {
    const P = this.#base?.population;
    if (!P || P[dong.id] == null) return null;
    const value = P[dong.id],
      all = Object.values(P),
      same = this.#dongs.filter(d => d.district === dong.district && P[d.id] != null).map(d => P[d.id]).sort((a, b) => b - a);
    return { value, period: this.#base.meta.population_period, district: dong.district, p: percentile(all, value, true), n: all.length, districtRank: same.indexOf(value) + 1, districtN: same.length };
  }

  // ── 동네 시간대(방문인구) ──
  #visitorsIn(id, bands) {
    const v = this.#base ? this.#base.living[id] : this.#app.context.area(id)?.living?.visit;
    if (!v || !bands.length) return null;
    const hours = bands.flatMap(bandHours);
    return hours.reduce((s, h) => s + v[h], 0) / hours.length;
  }
  // 동네 방문인구(고른 시간대)
  #activity(dong, bands) {
    const value = this.#visitorsIn(dong.id, bands);
    if (value == null) return null;
    const all = this.#dongs.map(d => this.#visitorsIn(d.id, bands)).filter(v => v != null),
      same = this.#dongs.filter(d => d.district === dong.district).map(d => [d.id, this.#visitorsIn(d.id, bands)]).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]);
    return { value, p: percentile(all, value, true), n: all.length, districtRank: same.findIndex(([id]) => id === dong.id) + 1, districtN: same.length };
  }
}
