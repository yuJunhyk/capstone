import { esc } from '../core/dom.js';
import { Component } from '../core/Component.js';

// '이 자리 어때요?' 화면(기존 지도 화면 위에 씌우는 왼쪽 패널·대화상자). 행정동 206곳 자료로 계산한다.


const fmt = n => (n == null || !Number.isFinite(n) ? '–' : Math.round(n).toLocaleString('ko-KR'));
const num = v => (Number.isInteger(v) ? fmt(v) : v.toFixed(1));
const fmtM = m => (m == null || !Number.isFinite(m) ? '–' : m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)}km` : `${Math.round(m)}m`);
// 시간대 6구간은 계산 쪽(SpotAnalyzer)이 갖고 있다. 부품끼리 import 하지 않고 this.app 으로 받는다.
const bandsOf = app => app.spotAnalyzer.bands();
// 동네 정보에서 함께 보여 줄 팀 지표(행정동 화면 자료). 화면 자료에 없는 지표는 건너뛴다.
const DONG_KEYS = ['walk_slope', 'route_slope', 'station', 'stops', 'routes', 'access'];
// 경사 짧은 말: 평지 대비 % 구간. 같은 반경에서 부산 점포 자리 5,000곳(상가정보 2026-06에서 무작위)의 평지 대비 % 분포를
// 다섯 칸으로 나눈 80·60·40·20 백분위수다(실제 보행망, 2026-10-29 측정). 반경 300·500·1000m에서 쟀고 그 사이는 직선으로 잇는다.
// 예: 반경 500m는 94.2% 이상 평지 수준, 88.4% 이상 완만, 81.0% 이상 보통, 71.0% 이상 가파름, 그 아래 매우 가파름.
const SLOPE_CUTS = [
  [300, [97.6, 91.5, 83.3, 72.0]],
  [500, [94.2, 88.4, 81.0, 71.0]],
  [1000, [89.6, 84.6, 78.2, 70.0]],
];
// 경사 짧은 말 다섯 단계
const SLOPE_NAMES = ['평지 수준', '완만', '보통', '가파름', '매우 가파름'];
const slopeCuts = radius => {
  const [r0, c0] = SLOPE_CUTS.findLast(([r]) => r <= radius) || SLOPE_CUTS[0],
    [r1, c1] = SLOPE_CUTS.find(([r]) => r >= radius) || SLOPE_CUTS.at(-1),
    k = r1 === r0 ? 0 : (radius - r0) / (r1 - r0);
  return c0.map((c, i) => Math.round((c + (c1[i] - c) * k) * 10) / 10);
};
const slopeWord = (pct, radius) => {
  const i = slopeCuts(radius).findIndex(c => pct >= c);
  return SLOPE_NAMES[i < 0 ? SLOPE_NAMES.length - 1 : i];
};
// 입지 짧은 말. 막대는 숫자 없이 세 칸: 그 외 지역 1칸, 역세권 2칸, 주요상권 안 3칸
const PLACE_WORDS = ['그 외 지역', '역세권', '주요상권 안'];
// 판정(추천·보통·비추천, 사람이 정한 값): 네 요인을 0~4점으로 바꿔 더한다. 동일 업종·대중교통은 5단계(20점 간격) 0~4점,
// 경사는 짧은 말 5단계(평지 수준 4점 … 매우 가파름 0점), 입지는 그 외 지역 0 · 역세권 2 · 주요상권 안 4점.
// 16점 만점에 11점 이상 추천, 6점 이상 보통, 그 아래 비추천. 같은 업종이 '동종 매우 많음'이면 보통까지만.
// 보류인 요인은 빼고 남은 요인으로 16점 만점에 맞춘다. 남은 요인이 셋보다 적으면 판정도 보류.
const JUDGE = { good: 11, fair: 6, max: 16 };
const JUDGE_WORDS = ['비추천', '보통', '추천'];
// 업종 분포 첫 화면 추천 순위에 보이는 동네 수
const RANK_N = 5;
// '자료와 계산 방법' 창의 한계 문단. 가상 자료용(#openSources)·실제 자료용(#openRealSources) 두 곳에
// 같은 글이 복사돼 있어 한쪽만 고치면 어긋나므로 상수 하나로 뺐다. 실제 자료용은 끝에 REAL_EXTRA 한 문장을 더 붙인다.
const LIMIT_NOTE =
  '한계: 보행 거리는 오르막을 반영하지만(성인 남성 기준) 계단·신호 대기는 반영하지 않습니다(계단은 개수만 보입니다). 역 승하차는 표시만 하고 점수에 쓰지 않습니다. 점포 좌표는 주소를 좌표로 바꾼 값이라 같은 건물 점포가 한 점에 모이고 층은 구분하지 않습니다. 주중·주말 구분은 주요상권 55곳만 있습니다. 퍼센트는 상대 위치이며 창업 성과와의 관계는 검증하지 않았습니다.';
const LIMIT_NOTE_REAL_EXTRA = ' 자료마다 기준 시점이 다릅니다.';

// 지도에서 고른 자리를 분석하는 화면(왼쪽 패널·대화상자).
// 업종 고르기 대표 칸(분류마다 하나)
const DIST_PICKS = [['음식·음료', 'cafe'], ['소매', 'conv'], ['서비스', 'hair']];
export class SpotPanel extends Component {
  #root = null;
  #q = { group: 'cafe', codes: null, radius: 500, mode: 'line', base: 'district', bands: null };
  #point = null;
  #result = null;
  #seq = 0;
  #draft = new Set();
  // 결과 아래 탭 4개(방문인구·업종 구성·주변 상권·비슷한 자리).
  #tab = 'visit';
  #editing = false; // 결과가 있을 때 '조건 바꾸기'로 조건 칸을 펼쳤는지(결과가 있으면 조건 칸을 접어 둔다)
  #emph = null; // 마우스를 올린 요인 칸(지도 강조에 쓴 값)
  // 위쪽 탭: 'spot'(자리 분석) · 'dist'(업종 분포). 업종 분포로 가도 고른 자리·결과는 기억해 둔다.
  #view = 'dist'; // 처음 화면 = 업종 분포
  #ctrl = null; // 조건 칸(결과 안으로 옮겨 다님)
  #dongId = null; // 고른 동네(위치 표시줄·탭을 오갈 때 되돌릴 화면)
  #stale = false; // 업종 분포에서 업종·반경을 바꿔 기억해 둔 결과가 옛 조건일 때
  // 추천 순위(업종 분포 첫 화면): 조건 열쇠, 동 코드 → 판정, 분석을 기다리는 동, 도는 중인지
  #rankKey = '';
  #rankMemo = new Map();
  #rankQueue = [];
  #rankRun = false;
  #rankJob = null; // 돌고 있는 순위 계산(질문 창이 끝날 때까지 기다린다)
  #rankN = RANK_N; // 보이는 동네 수(질문 창이 "5곳"처럼 말하면 바꾸고, 닫으면 되돌린다)

  // 분석 화면이 열려 있는지
  get open() {
    return !!this.#root;
  }

  // ── 질문 창 입구 ──
  /** 지금 분석 중인 자리·고른 동네·조건(질문 창의 '여기'). 화면이 닫혀 있으면 null. */
  current() {
    if (!this.#root) return null;
    const R = this.#point && this.#result && !this.#result.error ? this.#result : null;
    return {
      point: R ? { ...R.point } : null,
      dongName: R ? R.dong.name : null,
      dong: this.#dongId,
      gu: R ? R.dong.district : this.#$('[data-gu]').value,
      group: this.#q.codes ? null : this.#q.group,
    };
  }
  /** 질문 창이 말한 곳의 분석 자리. 동네면 추천 순위와 같은 대표 자리(그 동에서 점포가 가장 많이 모인 100m 칸의
   *  점포 가운데 위치, SpotAnalyzer.hubsOf), 좌표면 그대로. 못 찾으면 null. */
  async pointOf({ dong, lng, lat } = {}) {
    if (Number.isFinite(lng) && Number.isFinite(lat)) return { lng, lat };
    if (!dong) return null;
    await this.app.spotAnalyzer.load();
    const h = (await this.app.spotAnalyzer.hubsOf([dong]))[0];
    return h ? { lng: h.lng, lat: h.lat } : null;
  }
  /**
   * 질문 창이 부르는 바깥 입구. 탭이 닫혀 있으면 열고, 조건(업종·반경·거리 방식)을 맞춘 뒤
   * 자리 분석(view 'analyze') · 추천 순위('rank') · 비슷한 자리('similar')를 띄우고, 채팅 답에 쓸 값을 돌려준다.
   * 판정·점수·순위는 화면과 같은 계산(#judge, 추천 순위)에서 나온다. 탭을 열기만 하려면 view 'open'.
   * 화면이 닫히거나 다른 조작으로 결과가 바뀌면 { error, message }.
   * @param {{view?:'analyze'|'rank'|'similar'|'open', dong?:string, lng?:number, lat?:number, gu?:string, group?:string, radius?:number, mode?:'line'|'walk', limit?:number}} o
   */
  async run({ view = 'analyze', dong, lng, lat, gu, group, radius, mode, limit } = {}) {
    const closed = { error: 'closed', message: "'이 자리 어때요?' 화면을 열지 못했거나 닫혔습니다." };
    if (!this.app.spotLauncher.isOpen) await this.app.spotLauncher.open();
    // 다른 곳에서 여는 중이면 패널이 생길 때까지 기다린다
    for (let i = 0; i < 300 && !this.#root; i++) await new Promise(r => setTimeout(r, 100));
    if (!this.#root) return closed;
    if (view === 'open') return { view };
    const A = this.app.spotAnalyzer,
      cond = () => JSON.stringify([this.#q.group, this.#q.codes, this.#q.radius, this.#q.mode]),
      before = cond();
    if (group && A.item(group)) (this.#q.group = group), (this.#q.codes = null), (this.#q.bands = null);
    if (radius) this.#q.radius = Math.max(100, Math.min(1500, Math.round(radius / 50) * 50));
    if (mode) this.#q.mode = mode === 'walk' && (await A.walkReady()) ? 'walk' : 'line';
    if (!this.#root) return closed;
    this.#renderControls();
    const changed = before !== cond();
    if (view === 'rank') {
      this.#rankN = Math.max(1, Math.min(10, Math.round(limit) || RANK_N));
      this.#seq++;
      this.#point = this.#result = null;
      this.#editing = false;
      this.#stale = false;
      this.app.spotMap.drawSimilar([]);
      this.app.spotMap.draw(null);
      this.#view = 'dist';
      this.setDistrict(gu || ''); // 업종 분포 첫 화면을 다시 그리며 추천 순위 계산을 시작한다
      await this.#rankDone();
      const rows = this.#root && this.#view === 'dist' ? this.#rankRows() : null;
      if (!rows) return { error: 'stale', message: '화면이 바뀌어 추천 순위를 기다리지 않았습니다. 화면의 순위를 확인해 주세요.' };
      const recs = new Map(this.app.units.sources.dong.records.map(x => [x.id, x]));
      return {
        view, gu: this.#$('[data-gu]').value, group: this.#distLabel(), radius: this.#q.radius, radiusText: fmtM(this.#q.radius), mode: 'line', limit: this.#rankN,
        rows: rows.map(r => ({ name: recs.get(r.id)?.name || r.id, district: recs.get(r.id)?.district || '', grade: JUDGE_WORDS[r.grade], score: num(r.score), same: r.count })),
      };
    }
    const p = dong || Number.isFinite(lng) ? await this.pointOf({ dong, lng, lat }) : null;
    if (!this.#root) return closed;
    if ((dong || Number.isFinite(lng)) && !p) return { error: 'place', message: '그 동네에서 점포가 모인 곳을 찾지 못했습니다.' };
    if (view === 'similar') {
      let R = this.#point && this.#result && !this.#result.error ? this.#result : null;
      const moved = p && (!R || p.lng !== R.point.lng || p.lat !== R.point.lat);
      if (moved || (R && (changed || this.#stale))) {
        const a = await this.#runAnalyze(p || R.point);
        if (a.error) return a;
        R = this.#result;
      } else if (R && this.#view !== 'spot') this.#setView('spot');
      if (!R) return { error: 'place', message: '먼저 분석할 자리를 정해 주세요.' };
      this.#showTab('sim');
      this.#$('.sp-pills')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      const s = this.#seq,
        out = await this.#findSimilar();
      if (!this.#root || s !== this.#seq) return { error: 'stale', message: '화면이 바뀌어 비슷한 자리를 기다리지 않았습니다.' };
      if (!out) return { error: 'load', message: '점포 자료를 읽지 못했습니다.' };
      return {
        view, dong: R.dong.name, district: R.dong.district, group: R.industry.label, radius: R.radius, radiusText: fmtM(R.radius),
        items: out.items.map(it => ({ name: it.name, district: it.district, similarity: it.similarity, same: it.same })),
      };
    }
    if (!p) return { error: 'place', message: '분석할 자리를 정하지 못했습니다.' };
    return this.#runAnalyze(p);
  }
  // 자리 하나를 분석하고(지도 이동·회색 막은 그 구) 판정 칸과 같은 값을 돌려준다
  async #runAnalyze(p) {
    const job = this.#analyzeAt(p.lng, p.lat),
      s = this.#seq;
    await job;
    const R = this.#result;
    if (!this.#root || s !== this.#seq || !R) return { error: 'stale', message: '화면이 바뀌어 분석 결과를 기다리지 않았습니다.' };
    if (R.error) return { error: R.error, message: R.message };
    const J = this.#judge(R, this.#factors(R));
    return {
      view: 'analyze', dong: R.dong.name, district: R.dong.district, group: R.industry.label,
      radius: R.radius, radiusText: fmtM(R.radius), mode: R.mode, modeNote: R.modeNote || '',
      hold: !!J.hold, grade: J.hold ? '판정 보류' : JUDGE_WORDS[J.grade], score: J.hold ? null : num(J.score), max: JUDGE.max,
      good: J.good || [], bad: J.bad || [], capped: !!J.capped, same: R.counts.same, lng: R.point.lng, lat: R.point.lat,
    };
  }
  // 추천 순위 계산이 끝날 때까지 기다린다(도는 중에 줄이 새로 서면 그것까지)
  async #rankDone() {
    for (let job; this.#root && (job = this.#rankJob); ) {
      await job;
      if (job === this.#rankJob) break;
    }
  }

  // 분석 화면을 그린다. '이 자리 어때요?' 실제 자료(/data/spot/*)가 있는지 먼저 본다.
  async show() {
    if (this.#root || !this.app.mapView.ready || !this.app.spotAnalyzer.ready) return;
    await this.app.spotAnalyzer.load();
    if (this.#root) return;
    this.#build();
    this.app.spotMap.enter((lng, lat) => {
      // 업종 분포 탭: 부산 전체 범위면 누른 구·군을 고르고, 고른 구·군 밖(옆 구)을 누르면 그 구·군으로 옮긴다
      if (this.#view === 'dist') {
        const at = this.app.spotDist?.guAt(lng, lat),
          cur = this.#$('[data-gu]').value;
        if (!at) return; // 부산 밖
        if (at !== cur) return this.setDistrict(at);
        return this.#analyzeAt(lng, lat); // 누르면 바로 분석
      }
      // 업종 분포 탭에서 (고른 구·군 안) 자리를 누르면 자리 분석 탭으로 넘어가 분석한다
      if (this.#view === 'dist') (this.#view = 'spot'), this.app.spotDist?.off();
      this.#point = { lng, lat };
      this.#editing = false;
      this.#analyze('move'); // 누른 자리로 확대
    });
    this.#renderControls();
    this.#distShow(); // 열면 바로 업종 분포
    // 보행망 화면 자료가 있는지 보고 '보행' 버튼을 켜거나 끈다
    this.app.spotAnalyzer.walkReady().then(ok => {
      if (!this.#root) return;
      const btn = this.#$('[data-mode] button[data-v=walk]');
      btn.disabled = !ok;
      if (!ok) {
        this.#q.mode = 'line';
        btn.title = '보행망 화면 자료(spot-walk.bin)가 없습니다';
        this.#$('[data-mode-note]').hidden = false;
        this.#$('[data-mode-note]').textContent = '보행망·버스 정류장 화면 자료가 없어 직선거리만 씁니다(backend/build/spot_data.py 로 만듦).';
      }
      this.#renderControls();
    });
  }
  // 분석 화면 닫기
  hide() {
    if (!this.#root) return;
    this.#seq++; 
    this.#root.querySelectorAll('dialog[open]').forEach(d => d.close());
    this.#root.remove();
    this.#root = null;
    this.#point = this.#result = null;
    this.#view = 'dist'; // 처음 화면 = 업종 분포
    this.#dongId = null;
    this.#rankN = RANK_N;
    this.app.spotDist?.off();
    this.app.spotMap.exit();
  }
  // 구·군 하나만 크게 본다(빈 값이면 부산 전체). 
  setDistrict(gu) {
    if (!this.#root) return;
    this.#$('[data-gu]').value = gu || '';
    this.app.spotMap.pickDong(null);
    this.app.spotMap.setDistrict(gu);
    this.#dongId = null; 
    if (this.#view === 'dist') return this.#distShow();
    if (!this.#point) this.#renderGuide(gu);
  }
  /** 비슷한 자리 i 번째(0부터)로 지도를 옮기고 목록에서 강조한다. 
   *  패널은 맨 아래 '비슷한 자리 찾기' 절의 그 줄로(줄이 없으면 절로) 스크롤한다. */
  showSimilar(i) {
    if (!this.#root) return;
    this.app.spotMap.goSimilar(i);
    this.#root.querySelectorAll('[data-sim-item]').forEach(li => li.classList.toggle('on', +li.dataset.simItem === i));
    (this.#root.querySelector(`[data-sim-item="${i}"]`) || this.#root.querySelector('[data-sim-sec]'))?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  // 동네 하나를 고른다. 지도의 동네 이름표와 패널의 동 목록이 부른다. 고른 자리가 있으면 지운다. 
  pickDong(id) {
    if (!this.#root) return;
    const r = this.app.units.sources.dong.records.find(x => x.id === id);
    if (!r) return;
    // 업종 분포 탭: 동네 이름표·'많은 동'을 누르면 그 동네만 지도에서 표시한다(탭은 그대로, 다른 구·군이면 범위를 옮긴다)
    if (this.#view === 'dist') {
      if (this.#$('[data-gu]').value !== r.district) this.setDistrict(r.district);
      this.app.spotMap.pickDong(id);
      this.#dongId = id;
      return;
    }
    this.#dongId = id;
    this.#seq++;
    this.#point = this.#result = null;
    this.app.spotMap.draw(null);
    this.#$('[data-gu]').value = r.district;
    this.app.spotMap.setDistrict(r.district, false);
    this.app.spotMap.pickDong(id);
    this.#renderDong(r);
  }

  // ── 틀 ──
  #$(sel) {
    return this.#root.querySelector(sel);
  }
  // 패널 틀 만들기(머리·탭·위치 표시줄·조건 칸·결과 칸·대화상자)와 이벤트 연결
  #build() {
    const gus = this.app.spotMap.districts();
    const root = document.createElement('div');
    root.className = 'spot-ui';
    root.innerHTML = `
    <aside class="sp-panel" aria-label="이 자리 어때요? 분석 조건과 결과">
      <header class="sp-head"><button type="button" class="sp-back" data-exit aria-label="이 자리 어때요? 닫고 지도로 돌아가기" title="닫고 지도로 돌아가기">‹</button><h2>이 자리 어때요?</h2></header>
      <nav class="sp-nav" data-nav aria-label="이 자리 어때요? 화면 이동">
        <p class="sp-path" data-path></p>
      </nav>
      <section class="sp-controls" aria-label="분석 조건">
        <div class="sp-row"><label class="sp-lbl" for="spGu">구·군</label><select id="spGu" data-gu aria-label="구·군으로 묶어 보기"><option value="">부산 전체</option>${gus.map(g => `<option>${esc(g)}</option>`).join('')}</select></div>
        <div class="sp-row"><label class="sp-lbl" for="spGroup">업종</label><select id="spGroup" data-group></select><button type="button" class="sp-ghost" data-custom>소분류 직접 고르기</button></div>
        <p class="sp-sub" data-custom-note hidden></p>
        <div class="sp-row"><span class="sp-lbl">반경</span><div class="sp-seg" role="group" aria-label="분석 반경" data-radius><button type="button" data-v="300">300m</button><button type="button" data-v="500">500m</button><button type="button" data-v="1000">1km</button></div><span class="sp-rin"><input type="number" data-radius-in min="100" max="1500" step="50" aria-label="반경 직접 입력(m)"></span>${''}</div>
        <div class="sp-row"><span class="sp-lbl">거리</span><div class="sp-seg" role="group" aria-label="거리 계산 방식" data-mode><button type="button" data-v="line">직선</button><button type="button" data-v="walk">보행(길 따라)</button></div></div>
        <p class="sp-sub" data-mode-note hidden></p>
        <div class="sp-row"><span class="sp-lbl">비교</span><div class="sp-seg" role="group" aria-label="비교 기준" data-base><button type="button" data-v="district">같은 구·군</button><button type="button" data-v="type">같은 입지 유형</button><button type="button" data-v="busan">부산 전체</button></div></div>
        <div class="sp-row"><span class="sp-lbl">영업 시간대</span><div class="sp-bands" role="group" aria-label="영업 시간대" data-bands></div></div>
        <p class="sp-sub" data-band-note></p>
      </section>
      <section class="sp-result" aria-live="polite" data-result></section>
    </aside>
    <dialog class="sp-dialog" data-custom-dialog aria-label="소분류 직접 고르기">
      <div class="sp-dhead"><h2>소분류 직접 고르기</h2><button type="button" data-close>닫기</button></div>
      <input type="search" class="sp-search" data-custom-search placeholder="업종 이름 검색 (예: 빵, 네일, 학원)">
      <div class="sp-clist" data-custom-list></div>
      <div class="sp-dfoot"><span data-custom-count></span><button type="button" class="sp-ghost" data-custom-clear>모두 해제</button><button type="button" class="sp-primary" data-custom-apply>적용</button></div>
    </dialog>
    <dialog class="sp-dialog" data-source-dialog aria-label="자료와 계산 방법">
      <div class="sp-dhead"><h2>자료·계산 방법</h2><button type="button" data-close>닫기</button></div>
      <div class="sp-sbody" data-source-body></div>
    </dialog>`;
    document.body.appendChild(root);
    this.#root = root;
    this.#ctrl = root.querySelector('.sp-controls'); // 조건 칸
    const $ = sel => this.#$(sel),
      changed = () => {
        this.#renderControls();
        // 업종 분포 탭에서 바꾸면 분포를 다시 그리고, 기억해 둔 결과는 자리 분석 탭으로 돌아갈 때 다시 계산한다
        if (this.#view === 'dist') return this.#distShow(), (this.#stale = !!this.#point);
        if (this.#point) this.#analyze(false);
      };
    $('[data-exit]').onclick = () => (this.app.spotLauncher ? this.app.spotLauncher.close() : this.hide());
    $('[data-gu]').onchange = e => this.setDistrict(e.target.value);
    $('[data-group]').onchange = e => {
      if (e.target.value === '__custom') return;
      this.#q.group = e.target.value;
      this.#q.codes = null;
      this.#q.bands = null;
      changed();
    };
    $('[data-radius]').onclick = e => {
      const b = e.target.closest('button');
      if (b) (this.#q.radius = +b.dataset.v), changed();
    };
    $('[data-radius-in]').onchange = e => {
      this.#q.radius = Math.max(100, Math.min(1500, Math.round(+e.target.value / 50) * 50 || 500));
      changed();
    };
    $('[data-mode]').onclick = e => {
      const b = e.target.closest('button');
      if (b && !b.disabled) (this.#q.mode = b.dataset.v), changed();
    };
    $('[data-base]').onclick = e => {
      const b = e.target.closest('button');
      if (b) (this.#q.base = b.dataset.v), changed();
    };
    $('[data-bands]').onclick = e => {
      const b = e.target.closest('button');
      if (!b) return;
      const i = +b.dataset.band,
        cur = this.#bands();
      this.#q.bands = cur.includes(i) ? cur.filter(x => x !== i) : [...cur, i].sort();
      changed();
    };
    root.querySelectorAll('dialog [data-close]').forEach(b => (b.onclick = () => b.closest('dialog').close()));
    // 업종 분포 화면의 업종 고르기
    root.addEventListener('change', e => {
      // 업종 분포 범위의 구·군 
      const sg = e.target.closest('[data-dist-gu]');
      if (sg) return sg.value && this.setDistrict(sg.value);
      const g = e.target.closest('[data-dist-group]');
      if (!g || g.value === '__custom') return;
      this.#q.group = g.value;
      this.#q.codes = null;
      this.#q.bands = null;
      changed();
    });
    root.addEventListener('click', e => {
      if (e.target.closest('[data-source]')) this.#openSources();
      // 요인 칸 : 칸 맨 아래에 설명을 펼치거나 접는다
      const tip = e.target.closest('.sp-cell .sp-i[data-tip]');
      if (tip) {
        const cell = tip.closest('.sp-cell'),
          open = cell.querySelector('.sp-tip');
        if (open) open.remove();
        else cell.insertAdjacentHTML('beforeend', `<p class="sp-tip">${esc(tip.dataset.tip)}</p>`);
        tip.setAttribute('aria-expanded', String(!open));
      }
      // '자료·계산 방법' 창 안 탭
      const stab = e.target.closest('[data-stab]');
      if (stab) {
        this.#root.querySelectorAll('[data-stab]').forEach(b => b.setAttribute('aria-pressed', String(b === stab)));
        this.#root.querySelectorAll('[data-spane]').forEach(p => (p.hidden = p.dataset.spane !== stab.dataset.stab));
      }
      // 위쪽 탭 · 위치 표시줄 · 업종 분포 화면의 범위와 돋보기 반경
      const vt = e.target.closest('[data-view-tab]');
      if (vt && vt.dataset.viewTab !== this.#view) this.#setView(vt.dataset.viewTab);
      const pg = e.target.closest('[data-path-go]');
      if (pg) this.#pathGo(pg.dataset.pathGo);
      const sc = e.target.closest('[data-dist-scope="busan"]');
      if (sc && this.#$('[data-gu]').value) this.setDistrict('');
      const dr = e.target.closest('[data-dist-radius] button');
      if (dr && +dr.dataset.v !== this.#q.radius) (this.#q.radius = +dr.dataset.v), changed();
      // 대표 업종 칸
      const dp = e.target.closest('[data-dist-pick]');
      if (dp && (this.#q.codes || dp.dataset.distPick !== this.#q.group)) (this.#q.group = dp.dataset.distPick), (this.#q.codes = null), (this.#q.bands = null), changed();
      // 지도에서 다시 고르기
      if (e.target.closest('[data-back-map]')) this.#backToMap();
      // 추천 순위의 동네를 누르면 그 대표 자리를 분석
      const rk = e.target.closest('[data-rank-go]');
      if (rk) this.#analyzeAt(...rk.dataset.rankGo.split(',').map(Number));
      // 비슷한 자리 부산 전체 보기 · 이 자리로 돌아가기
      if (e.target.closest('[data-sim-all]')) this.app.spotMap.fitSimilar();
      if (e.target.closest('[data-sim-here]') && this.#result?.point) {
        this.app.spotMap.setDistrict(this.#result.dong.district, false);
        this.app.spotMap.focus(this.#result.point.lng, this.#result.point.lat, this.#result.radius, true);
      }
      const gu = e.target.closest('[data-pick-gu]');
      if (gu) this.setDistrict(gu.dataset.pickGu);
      const dong = e.target.closest('[data-dong]');
      if (dong) this.pickDong(dong.dataset.dong);
      const rep = e.target.closest('[data-analyze-dong]');
      if (rep) {
        const r = this.app.units.sources.dong.records.find(x => x.id === rep.dataset.analyzeDong);
        if (r) (this.#point = { lng: r.lon, lat: r.lat }), this.#analyze(true);
      }
      const tab = e.target.closest('[data-tab]');
      if (tab) this.#showTab(tab.dataset.tab);
      if (e.target.closest('[data-clear]')) this.#clearPoint();
      // 아래 고정 단추의 '비슷한 자리 찾기'는 비슷한 자리 탭을 열고 찾는다
      if (e.target.closest('[data-similar]')) {
        this.#showTab('sim');
        this.#$('.sp-pills')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        this.#findSimilar();
      }
      // 결과 화면의 조건 바꾸기
      if (e.target.closest('[data-edit]')) this.#toggleEdit();
      // 방문인구 탭의 영업 시간대
      const rb = e.target.closest('[data-rband]');
      if (rb && this.#point) {
        const i = +rb.dataset.rband,
          cur = this.#bands();
        this.#q.bands = cur.includes(i) ? cur.filter(x => x !== i) : [...cur, i].sort();
        this.#renderControls();
        this.#analyze(false, true);
      }
      const sg = e.target.closest('[data-sim-go]');
      if (sg) this.showSimilar(+sg.dataset.simGo);
      const go = e.target.closest('[data-goto]');
      if (go) {
        const [lng, lat] = go.dataset.goto.split(',').map(Number);
        this.#point = { lng, lat };
        this.app.spotMap.focus(lng, lat, this.#q.radius, true);
        this.#analyze(true);
      }
    });
    // 방문인구 그래프
    const HOUR_HINT = '그래프에 마우스를 올리거나 누르면 그 시각의 값이 보여요.',
      hourShow = e => {
        const g = e.target.closest?.('[data-shour]');
        if (!g) return;
        const box = g.closest('.sp-hour'),
          pinned = box.querySelector('.living-hour.is-now');
        box.querySelectorAll('.living-hour.is-active').forEach(n => n !== g && n.classList.remove('is-active'));
        g.classList.add('is-active');
        box.querySelector('.living-value').textContent = g.dataset.label;
        if (e.type === 'click') {
          if (pinned) pinned.classList.remove('is-now');
          if (pinned !== g) g.classList.add('is-now');
        }
      };
    root.addEventListener('pointerover', hourShow);
    root.addEventListener('focusin', hourShow);
    root.addEventListener('click', hourShow);
    root.addEventListener('pointerout', e => {
      const box = e.target.closest?.('.sp-hour');
      if (!box || box.contains(e.relatedTarget)) return;
      box.querySelectorAll('.living-hour.is-active').forEach(n => n.classList.remove('is-active'));
      const pinned = box.querySelector('.living-hour.is-now');
      box.querySelector('.living-value').textContent = pinned ? pinned.dataset.label : HOUR_HINT;
    });
    root.addEventListener('keydown', e => {
      const g = e.target.closest?.('[data-shour]'),
        mv = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!g || !mv) return;
      e.preventDefault();
      g.closest('.sp-hour').querySelector(`[data-shour="${(+g.dataset.shour + mv + 24) % 24}"]`)?.focus();
    });
    // 요인 칸(동일 업종·대중교통·경사·입지)에 마우스를 올리거나 초점을 두면 지도에서 관련된 점만 진하게 한다
    const emph = e => {
      const k = e.type === 'mouseout' || e.type === 'focusout' ? e.relatedTarget?.closest?.('[data-emph]')?.dataset.emph || null : e.target.closest('[data-emph]')?.dataset.emph || null;
      if (k === this.#emph) return;
      this.#emph = k;
      this.#root.querySelectorAll('[data-emph]').forEach(c => c.classList.toggle('on', c.dataset.emph === k));
      this.app.spotMap.emphasize?.(k);
    };
    root.addEventListener('mouseover', emph);
    root.addEventListener('mouseout', emph);
    root.addEventListener('focusin', emph);
    root.addEventListener('focusout', emph);
    // 소분류 직접 고르기
    $('[data-custom]').onclick = () => {
      this.#draft = new Set(this.#q.codes || []);
      this.#drawCustom();
      $('[data-custom-dialog]').showModal();
      $('[data-custom-search]').value = '';
      $('[data-custom-search]').focus();
    };
    $('[data-custom-search]').oninput = () => this.#drawCustom();
    $('[data-custom-list]').onchange = e => {
      if (e.target.checked) this.#draft.add(e.target.value);
      else this.#draft.delete(e.target.value);
      this.#drawCustom();
    };
    $('[data-custom-clear]').onclick = () => {
      this.#draft.clear();
      this.#drawCustom();
    };
    $('[data-custom-apply]').onclick = () => {
      if (!this.#draft.size) return;
      this.#q.codes = [...this.#draft];
      this.#q.bands = this.#q.bands || [1, 2, 3, 4];
      $('[data-custom-dialog]').close();
      changed();
    };
  }

  // ── 조건 ──
  #item() {
    return this.#q.codes ? null : this.app.spotAnalyzer.item(this.#q.group);
  }
  // 고른 영업 시간대
  #bands() {
    return this.#q.bands || this.#item()?.bands || [1, 2, 3, 4];
  }
  // 조건 칸 그리기(구·군·업종·반경·거리·비교·시간대)
  #renderControls() {
    const A = this.app.spotAnalyzer,
      $ = sel => this.#$(sel),
      sel = $('[data-group]');
    sel.innerHTML =
      A.groups()
        .map(g => `<optgroup label="${esc(g.label)}">${g.items.map(it => `<option value="${it.key}">${esc(it.label)}</option>`).join('')}</optgroup>`)
        .join('') + (this.#q.codes ? `<option value="__custom">직접 고른 업종 (${this.#q.codes.length}개)</option>` : '');
    sel.value = this.#q.codes ? '__custom' : this.#q.group;
    const pressed = (wrap, v) => this.#root.querySelectorAll(`[data-${wrap}] button`).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === String(v))));
    pressed('radius', this.#q.radius);
    pressed('base', this.#q.base);
    pressed('mode', this.#q.mode);
    $('[data-radius-in]').value = this.#q.radius;
    const bands = this.#bands();
    $('[data-bands]').innerHTML = bandsOf(this.app).map((b, i) => `<button type="button" data-band="${i}" aria-pressed="${bands.includes(i)}">${b.label}<small>${String(b.from).padStart(2, '0')}~${b.to}</small></button>`).join('');
    const it = this.#item();
    $('[data-band-note]').textContent = !it
      ? '직접 고른 업종은 영업 시간대를 직접 정해주세요(기본 06~21시).'
      : it.bandsFrom === 'spec'
        ? '기본 시간대: 기획서 업종별 기준 · 눌러서 바꿀 수 있습니다'
        : '기본 시간대: 기획서에 없는 업종이라 06~21시로 둔 값 · 눌러서 바꿀 수 있습니다';
    const note = $('[data-custom-note]');
    note.hidden = !this.#q.codes;
    if (this.#q.codes) note.textContent = '직접 고른 소분류: ' + this.#q.codes.map(c => A.industries().find(i => i.code === c)?.name || c).join(', ');
  }
  // 소분류 직접 고르기 목록
  #drawCustom() {
    const $ = sel => this.#$(sel),
      s = $('[data-custom-search]').value.trim(),
      groups = new Map(),
      inds = this.app.spotAnalyzer.industries();
    for (const it of inds) {
      if (s && !(it.name + it.medium_name + it.large_name).includes(s)) continue;
      const k = `${it.large_name} › ${it.medium_name}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    }
    $('[data-custom-list]').innerHTML =
      [...groups].map(([k, list]) => `<h4>${esc(k)}</h4>` + list.map(it => `<label><input type="checkbox" value="${it.code}" ${this.#draft.has(it.code) ? 'checked' : ''}>${esc(it.name)}</label>`).join('')).join('') ||
      '<p class="sp-note">찾는 업종이 없습니다.</p>';
    const names = [...this.#draft].map(c => inds.find(i => i.code === c)?.name || c);
    $('[data-custom-count]').textContent = names.length ? `${names.length}개 선택(${names.slice(0, 3).join(', ')}${names.length > 3 ? ' 외' : ''})` : '선택한 업종이 없습니다';
  }

  // ── 분석 ──
  // keep=true 면(방문인구 탭의 시간대) 다시 그린 뒤에도 패널 스크롤 위치를 그대로 둔다
  async #analyze(fly, keep = false) {
    const s = ++this.#seq,
      box = this.#$('[data-result]'),
      top = this.#$('.sp-panel').scrollTop,
      busy = msg => (box.innerHTML = `<div class="sp-busy">${msg}</div>`);
    this.#ctrlHome();
    busy(this.#q.mode === 'walk' ? '주변 점포 자료를 읽고 길을 따라 거리를 계산하는 중…' : '주변 점포 자료를 읽고 계산하는 중…');
    const R = await this.app.spotAnalyzer.evaluate(
      { ...this.#point, group: this.#q.group, codes: this.#q.codes, radius: this.#q.radius, mode: this.#q.mode, base: this.#q.base, bands: this.#bands() },
      p => s === this.#seq && busy(`비교할 점포 자료를 읽는 중… ${p.loaded}/${p.total}개 동`),
    ).catch(() => ({ error: 'load', message: '점포 자료를 읽지 못했습니다. 다시 눌러주세요.' }));
    if (s !== this.#seq || !this.#root) return;
    this.#result = R;
    this.#stale = false;
    this.app.spotMap.drawSimilar([]);
    box.innerHTML = this.#resultView(R);
    // 조건 칸을 결과 머리 아래에 펼쳐 둔다
    this.#ctrl.hidden = false;
    this.#ctrl.classList.toggle('is-in', !R.error);
    if (!R.error) box.querySelector('.sp-uv > .sp-verdict')?.after(this.#ctrl); // 판정 칸 아래
    this.#$('.sp-panel').scrollTop = keep ? top : 0;
    this.#emph = null;
    // 회색 막은 분석한 자리의 구·군 기준(비슷한 자리·다른 구를 눌러 분석해도 그 구가 보이게)
    if (!R.error) {
      this.#$('[data-gu]').value = R.dong.district;
      this.app.spotMap.setDistrict(R.dong.district, false);
    }
    this.app.spotMap.draw(R);
    this.app.spotMap.emphasize?.(null);
    if (fly && !R.error) this.app.spotMap.focus(R.point.lng, R.point.lat, R.radius, fly === 'move');
    this.#paintNav();
  }
  // 업종 분포에서 누른 자리·추천 순위의 동네·질문 창의 자리를 분석한다(분석이 끝나면 풀리는 약속을 돌려준다)
  #analyzeAt(lng, lat) {
    this.#view = 'spot';
    this.app.spotDist.off();
    this.#point = { lng, lat };
    this.#editing = false;
    return this.#analyze('move');
  }
  // 조건 칸을 원래 자리(결과 칸 위)로
  #ctrlHome() {
    this.#ctrl.classList.remove('is-in');
    this.#$('[data-result]').before(this.#ctrl);
  }
  // 지도에서 다시 고르기
  #backToMap() {
    this.#seq++;
    this.#point = this.#result = null;
    this.#editing = false;
    this.app.spotMap.drawSimilar([]);
    this.app.spotMap.draw(null);
    // 부산 전체 지도로 돌아가기
    this.#$('[data-gu]').value = '';
    this.app.spotMap.pickDong(null);
    this.app.spotMap.setDistrict('');
    this.#dongId = null;
    this.#setView('dist');
  }
  // 고른 자리 지우기(× 다른 자리)
  #clearPoint() {
    this.#point = this.#result = null;
    this.#editing = false;
    this.app.spotMap.drawSimilar([]);
    this.app.spotMap.draw(null);
    this.app.spotMap.setDistrict(this.#$('[data-gu]').value, false); // 비슷한 자리로 옮겨 둔 회색 막 되돌리기
    this.#renderGuide(this.#$('[data-gu]').value);
  }

  // ── 업종 분포 보기 ──
  // 분석 시각화 패널처럼 범위·업종·돋보기 반경을 작은 제목 아래 차례로 두고, 많은 동(구·군)을 줄로 보인다.
  // 지도 그리기·개수 세기는 this.app.spotDist(SpotDistribution). 업종·반경은 조건 칸(#q)과 같은 값을 쓴다.
  #distLabel() {
    return this.#item()?.label || '고른 업종';
  }
  // 업종 분포: 고른 업종 코드
  #distCodes() {
    return this.#q.codes || this.#item()?.codes || [];
  }
  // 위쪽 탭 바꾸기. 'dist' 면 업종 분포, 'spot' 이면 기억해 둔 화면(결과 → 고른 동네 → 구·군 안내 순)으로 돌아간다.
  #setView(v) {
    this.#view = v;
    if (v === 'dist') {
      this.#editing = false;
      this.app.spotMap.drawSimilar([]);
      this.app.spotMap.draw(null); // 결과 점·반경은 지도에서만 걷는다(결과는 기억)
      this.app.spotMap.setDistrict(this.#$('[data-gu]').value, false); // 비슷한 자리로 옮겨 둔 회색 막 되돌리기
      this.#distShow();
      return;
    }
    this.app.spotDist?.off();
    const R = this.#result;
    if (this.#point && R && !R.error) {
      this.#$('[data-gu]').value = R.dong.district;
      this.app.spotMap.setDistrict(R.dong.district, false);
      this.app.spotMap.focus(R.point.lng, R.point.lat, R.radius);
      if (this.#stale) return this.#analyze(false); // 업종 분포에서 업종·반경을 바꿨으면 새 조건으로 다시 계산
      this.#ctrlHome();
      this.#$('[data-result]').innerHTML = this.#resultView(R);
      this.#ctrl.hidden = true;
      this.#$('.sp-panel').scrollTop = 0;
      this.app.spotMap.draw(R);
      this.app.spotMap.emphasize?.(null);
      this.#paintNav();
    } else if (this.#dongId) this.pickDong(this.#dongId);
    else this.#renderGuide(this.#$('[data-gu]').value);
  }
  // 위치 표시줄: 부산 전체 › 구·군 › 동네 › 고른 자리. 마지막 칸은 지금 화면, 앞 칸은 누르면 그 단계로 돌아간다.
  #paintNav() {
    const nav = this.#root?.querySelector('[data-nav]');
    if (!nav) return;
    nav.querySelectorAll('[data-view-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.viewTab === this.#view)));
    const R = this.#point && this.#result && !this.#result.error ? this.#result : null,
      gu = this.#$('[data-gu]').value,
      d = this.#dongId && this.app.units.sources.dong.records.find(x => x.id === this.#dongId),
      items = [['부산 전체', 'busan']];
    if (this.#view === 'dist') gu && items.push([gu, 'gu:' + gu]);
    else if (R) items.push([R.dong.district, 'gu:' + R.dong.district], [R.dong.name, 'dong:' + R.dong.id], ['고른 자리', '']);
    else if (d) items.push([d.district, 'gu:' + d.district], [d.name, 'dong:' + d.id]);
    else if (gu) items.push([gu, 'gu:' + gu]);
    const last = items.length - 1;
    nav.querySelector('[data-path]').innerHTML =
      '<span>위치</span>' +
      items.map(([t, go], i) => (i === last ? `<b aria-current="location">${esc(t)}</b>` : `<button type="button" data-path-go="${esc(go)}">${esc(t)}</button><i aria-hidden="true">›</i>`)).join('');
  }
  // 위치 표시줄을 눌렀을 때
  #pathGo(go) {
    const [k, v] = go.split(':');
    if (this.#view === 'spot') {
      this.#seq++;
      this.#point = this.#result = null;
      this.#editing = false;
      this.app.spotMap.drawSimilar([]);
      this.app.spotMap.draw(null);
      this.#view = 'dist'; // 위치 표시줄은 업종 분포로 돌아간다
    }
    // 동네 칸: 그 구·군 분포에서 동네 강조
    if (k === 'dong') {
      const r = this.app.units.sources.dong.records.find(x => x.id === v);
      if (r && this.#$('[data-gu]').value !== r.district) this.setDistrict(r.district);
      else this.#distShow();
      this.app.spotMap.pickDong(v);
      this.#dongId = v;
      return;
    }
    this.setDistrict(k === 'gu' ? v : '');
  }
  // 지금 조건(범위·업종·반경)으로 분포를 다시 그린다. 부산 전체는 처음에 동 206곳 점포 파일을 읽어 진행 상황을 보인다.
  #distShow() {
    const gu = this.#$('[data-gu]').value,
      loading = p => {
        const el = this.#root?.querySelector('[data-rank]'); // 추천 순위 자리에 읽는 진행 상황
        if (el) el.innerHTML = `<p class="sp-busy">점포 자료를 읽는 중… ${p.loaded}/${p.total}개 동</p>`;
      };
    this.app.spotDist
      .show({ gu, codes: this.#distCodes(), label: this.#distLabel(), radius: this.#q.radius, mode: 'line', onProgress: loading })
      .then(done => done && this.#view === 'dist' && this.#renderDist())
      .catch(() => this.#view === 'dist' && this.#renderDist(true));
    this.#renderDist();
  }
  // 업종 분포 첫 화면(제목·업종 고르기·범위·자리 누르기)
  #renderDist(failed = false) {
    this.#ctrlHome();
    this.#ctrl.hidden = true;
    const gu = this.#$('[data-gu]').value,
      label = esc(this.#distLabel()),
      r = this.#q.radius,
      box = this.#$('[data-result]');
    box.innerHTML = `<div class="sp-dview">
      <h2 class="sp-dv-title">궁금한 자리를 지도에서 눌러 보세요</h2>
      <p class="sp-dv-intro">고른 업종의 가게가 어디에 얼마나 있는지 색으로 보여 줍니다.</p>
      <p class="sp-dv-step"><i>1</i>업종 고르기</p>
      <div class="sp-dv-tiles" role="group" aria-label="대표 업종">${DIST_PICKS.map(([cat, key]) => `<button type="button" data-dist-pick="${key}" aria-pressed="${!this.#q.codes && this.#q.group === key}"><small>${cat}</small><b>${esc(this.app.spotAnalyzer.item(key)?.label || key)}</b></button>`).join('')}</div>
      <label class="sp-dv-lab" for="spDvGroup">다른 업종</label>
      <select id="spDvGroup" data-dist-group>${this.#$('[data-group]').innerHTML}</select>
      <p class="sp-dv-step"><i>2</i>범위 고르기</p>
      <div class="sp-dv-scope" role="group" aria-label="범위"><button type="button" data-dist-scope="busan" aria-pressed="${!gu}">부산 전체</button><select data-dist-gu aria-label="구·군 고르기" class="${gu ? 'on' : ''}"><option value="" ${gu ? '' : 'selected'} disabled>구·군 고르기</option>${this.app.spotMap
        .districts()
        .map(g => {
          const n = this.app.spotDist.guCountCached(g);
          return `<option value="${esc(g)}" ${g === gu ? 'selected' : ''}>${esc(g)}${n == null ? '' : ` · ${fmt(n)}곳`}</option>`;
        })
        .join('')}</select></div>
      <p class="sp-dv-note">지도에서 구·군을 눌러도 그 구·군으로 들어갑니다.</p>
      <p class="sp-dv-step"><i>3</i>돋보기 범위<span class="sp-dv-opt">(선택)</span></p>${''}
      <div class="segmented" role="group" aria-label="돋보기 범위" data-dist-radius>${[300, 500, 1000].map(v => `<button type="button" data-v="${v}" aria-pressed="${v === r}">${v < 1000 ? v + 'm' : '1km'}</button>`).join('')}</div>
      <p class="sp-dv-note">${[300, 500, 1000].includes(r) ? '' : `지금 범위 ${fmtM(r)}(분석 화면에서 직접 넣은 값) · `}지도에 마우스를 올리면 이 범위 안 개수를 보여 줍니다. 범위는 분석 화면과 같이 바뀝니다.</p>
      <p class="sp-dv-step${gu ? '' : ' off'}"><i>4</i>지도에서 자리 누르기</p>
      <p class="sp-dv-note">${gu ? `${esc(gu)} 안에서 궁금한 자리를 누르면` : '구·군을 고른 뒤 그 안에서 궁금한 자리를 누르면'} 바로 분석합니다.</p>
      ${failed ? '<p class="sp-note warn">점포 자료를 읽지 못했습니다. 범위나 업종을 다시 골라 주세요.</p>' : ''}
      <hr class="sp-dv-hr">
      <h3 class="sp-dv-rankh">${esc(gu || '부산 전체')} ${label} 추천 순위</h3>
      <div data-rank></div>
      <p class="sp-dv-note">동네마다 가게가 가장 많이 모인 곳을 반경 ${fmtM(r)}·직선으로 분석한 판정 순서입니다. 누르면 그 자리를 분석합니다.</p>
    </div>`;
    box.querySelector('[data-dist-group]').value = this.#$('[data-group]').value;
    this.#paintNav();
    this.#rankAsk();
    this.#paintRank();
  }

  // ── 추천 순위(업종 분포 첫 화면) ──
  // 범위 안 동네마다 대표 자리(점포가 가장 많이 모인 100m 칸, SpotAnalyzer.hubsOf)를 지금 업종·반경·비교 기준과 직선거리로 분석해
  // 판정(추천 → 보통 → 비추천), 점수, 같은 업종이 적은 순으로 세운다. 동네마다 한 번 분석한 값은 조건이 같으면 다시 쓴다.
  #rankIds() {
    const M = this.app.spotMap,
      gu = this.#$('[data-gu]').value;
    return gu ? M.dongsOf(gu) : M.districts().flatMap(g => M.dongsOf(g));
  }
  // 지금 범위에서 아직 분석하지 않은 동네를 줄에 세우고, 돌고 있지 않으면 돌린다
  #rankAsk() {
    const key = [this.#distCodes().join(','), this.#q.radius, this.#q.base].join('|');
    if (key !== this.#rankKey) (this.#rankKey = key), (this.#rankMemo = new Map()), (this.#rankQueue = []);
    const queued = new Set(this.#rankQueue);
    this.#rankQueue.push(...this.#rankIds().filter(id => !this.#rankMemo.has(id) && !queued.has(id)));
    if (!this.#rankRun && this.#rankQueue.length) this.#rankJob = this.#rankLoop();
  }
  // 줄에 선 동네를 하나씩 분석한다. 도중에 조건이 바뀌면(#rankAsk 가 줄을 새로 세움) 하던 묶음을 버리고 새 줄을 돈다.
  async #rankLoop() {
    const A = this.app.spotAnalyzer;
    this.#rankRun = true;
    try {
      while (this.#root && this.#rankQueue.length) {
        const key = this.#rankKey,
          ids = this.#rankQueue.splice(0),
          hubs = new Map((await A.hubsOf(ids)).map(h => [h.dong, h]));
        for (const id of ids) {
          if (!this.#root || key !== this.#rankKey) break;
          const h = hubs.get(id),
            R = h && (await A.evaluate({ lng: h.lng, lat: h.lat, group: this.#q.group, codes: this.#q.codes, radius: this.#q.radius, mode: 'line', base: this.#q.base, bands: this.#bands() }).catch(() => null));
          if (key !== this.#rankKey) break;
          const J = R && !R.error ? this.#judge(R, this.#factors(R)) : null;
          this.#rankMemo.set(id, J && !J.hold ? { id, lng: h.lng, lat: h.lat, grade: J.grade, score: J.score, same: R.axes.competition.p ?? 0, count: R.counts.same } : { id, none: true });
          if (this.#rankMemo.size % 10 === 0) this.#paintRank();
        }
      }
    } finally {
      this.#rankRun = false;
      this.#rankJob = null;
    }
    this.#paintRank();
  }
  // 추천 순위 줄: 판정 → 점수 → 같은 업종 적은 순으로 앞 #rankN 곳. 범위 안 동네를 다 분석하지 않았으면 null.
  #rankRows() {
    const done = this.#rankIds().map(id => this.#rankMemo.get(id));
    if (done.some(r => !r)) return null;
    return done.filter(r => !r.none).sort((a, b) => b.grade - a.grade || b.score - a.score || b.same - a.same).slice(0, this.#rankN);
  }
  // 추천 순위 목록 그리기(계산 중이면 진행 상황)
  #paintRank() {
    const box = this.#root?.querySelector('[data-rank]');
    if (!box) return;
    const ids = this.#rankIds(),
      rows = this.#rankRows();
    if (!rows) return void (box.innerHTML = `<p class="sp-busy">동네마다 분석하는 중… ${ids.filter(id => this.#rankMemo.has(id)).length}/${ids.length}개 동</p>`);
    const recs = new Map(this.app.units.sources.dong.records.map(x => [x.id, x])),
      wide = !this.#$('[data-gu]').value;
    box.innerHTML = rows.length
      ? `<ol class="sp-rank">${rows
          .map((r, i) => {
            const d = recs.get(r.id);
            return `<li><button type="button" data-rank-go="${r.lng},${r.lat}" title="이 자리 분석"><i>${i + 1}</i><span>${esc(d?.name || r.id)}${wide ? `<small>${esc(d?.district || '')}</small>` : ''}</span><b class="${['r', 'y', 'g'][r.grade]}">${JUDGE_WORDS[r.grade]}</b><em>${num(r.score)}점</em></button></li>`;
          })
          .join('')}</ol>`
      : '<p class="sp-note">판정할 수 있는 동네가 없습니다.</p>';
  }

  // ── 결과 화면 ──
  #renderGuide(gu = '') {
    this.#ctrlHome();
    this.#ctrl.hidden = false;
    this.#paintNav();
    const M = this.app.spotMap,
      box = this.#$('[data-result]'),
      recs = new Map(this.app.units.sources.dong.records.map(r => [r.id, r]));
    box.innerHTML = gu
      ? `<div class="sp-empty"><p class="sp-where">구·군 보기</p><h2>${esc(gu)}</h2>
          <p class="sp-note">행정동 ${M.dongsOf(gu).length}곳. 동 이름(여기 또는 지도의 동네 이름표)을 누르면 그 동네를 고릅니다. 지도에서 자리를 누르면 분석합니다.</p>
          <div class="sp-donglist">${M.dongsOf(gu).map(id => `<button type="button" data-dong="${id}">${esc(recs.get(id)?.name || id)}</button>`).join('')}</div>
          <button type="button" class="sp-ghost" data-pick-gu="">부산 전체 보기</button></div>`
      : `<div class="sp-empty"><h2>궁금한 자리를 지도에서 눌러 보세요</h2>${''}
          <ol><li>위에서 업종과 반경을 고르고</li><li>지도에서 후보 자리를 누르면</li><li>그 자리 주변 점포·경쟁·지하철과 동네 시간대 자료를 보여드립니다.</li></ol>
          <p class="sp-note">지도는 행정동 206곳을 구·군 경계로 나눠 보여 줍니다. 이름표는 확대 수준에 따라 <b>부산 카드 → 구·군 카드 → 동네 이름표</b>로 바뀌고(지금 단계는 지도 도구 +와 − 사이), 카드를 누르면 한 단계 다가갑니다. 동네 이름표를 누르면 그 동네를 고릅니다.</p>
          <h3>구·군 바로가기</h3><div class="sp-gulist">${M.districts().map(g => `<button type="button" data-pick-gu="${esc(g)}">${esc(g)}<small>${M.dongsOf(g).length}개 동</small></button>`).join('')}</div></div>`;
  }
  // 고른 동네 안내: 구·군, 대표 지점으로 분석하기, 행정동 화면의 길·교통 지표
  #renderDong(r) {
    this.#ctrlHome();
    this.#ctrl.hidden = false;
    this.#paintNav();
    this.#$('[data-result]').innerHTML = `<div class="sp-empty"><p class="sp-where">${esc(r.district)} · 고른 동네</p><h2>${esc(r.name)}</h2>
      <p class="sp-note">지도에서 이 동네 안의 후보 자리를 누르면 분석합니다. 자리를 정하지 않았다면 동네 대표 지점(행정동 화면의 대표 위치)으로 먼저 볼 수 있습니다.</p>
      <button type="button" class="sp-primary" data-analyze-dong="${esc(r.id)}">대표 지점으로 분석</button>
      ${this.#popBlock(this.#popOf(r))}
      ${this.app.spotAnalyzer.real && this.app.units.isSample ? '' : this.#dongBlock({ dong: r, dongValues: r.values })}
      <button type="button" class="sp-ghost" data-pick-gu="${esc(r.district)}">${esc(r.district)} 동네 목록</button></div>`;
    this.#$('.sp-panel').scrollTop = 0;
  }
  // 동네 주민등록 인구('이 자리 어때요?' 실제 자료에만 있음). 결과 화면과 동네 안내가 같이 쓴다.
  #popOf(r) {
    return this.app.spotAnalyzer.real ? this.app.spotAnalyzer.populationOf(r.id) : null;
  }
  // 동네 인구 칸
  #popBlock(P) {
    if (!P) return '';
    const rank = P.p >= 50 ? '상위 ' + Math.max(1, Math.round(100 - P.p)) : '하위 ' + Math.max(1, Math.round(P.p));
    return `<h3>동네 인구 <small>주민등록 · ${esc(P.period)} · 동 단위</small></h3>
      <p class="sp-callout">${fmt(P.value)}명 — 부산 ${P.n}개 동 중 ${rank}% · ${esc(P.district)} ${P.districtN}개 동 중 ${P.districtRank}위</p>
      <p class="sp-note">사는 사람(주민등록) 수입니다. 낮에 있는 사람·손님 수와 다릅니다.</p>`;
  }
  // 비슷한 자리 찾기: 결과 화면 안에서 목록을 그리고 지도에 번호 점을 찍는다. 찾은 값(similar 결과)을 돌려주고, 못 찾으면 null.
  async #findSimilar() {
    const R = this.#result,
      box = this.#$('[data-similar-box]');
    if (!R || R.error || !box) return null;
    const s = this.#seq;
    box.innerHTML = '<div class="sp-busy">부산 전체 점포 자료를 읽고 비슷한 자리를 찾는 중…</div>';
    const out = await this.app.spotAnalyzer.similar(R, {}, p => s === this.#seq && (box.innerHTML = `<div class="sp-busy">점포 자료를 읽는 중… ${p.loaded}/${p.total}개 동</div>`)).catch(() => null);
    if (s !== this.#seq || !this.#root) return null;
    if (!out) {
      box.innerHTML = '<p class="sp-note warn">점포 자료를 읽지 못했습니다. 다시 눌러주세요.</p>';
      return null;
    }
    const B = out.base,
      names = { total: '점포 규모', routes: '버스 노선', exit: '지하철 출입구', visit: '동네 방문인구' };
    if (!out.items.length) {
      box.innerHTML = '<p class="sp-note">조건에 맞는 곳을 찾지 못했습니다(같은 업종이 이 자리보다 적은 곳이 없음).</p>';
      return out;
    }
    box.innerHTML = `<div class="sp-simbar"><button type="button" class="sp-primary" data-sim-all>부산 전체에서 보기</button><button type="button" class="sp-ghost" data-sim-here>이 자리로 돌아가기</button></div>${'' /* 비슷한 자리 부산 전체 보기 */}
      <p class="sp-note">이 자리(직선 ${fmtM(R.radius)}): 점포 ${fmt(B.total)}곳 · 같은 업종 ${fmt(B.same)}곳${B.routes != null ? ` · 노선 ${fmt(B.routes)}개` : ''} · 출입구 ${fmtM(B.exit)}</p>
      <ol class="sp-simlist">${out.items
        .map(
          (it, i) => `<li data-sim-item="${i}"><button type="button" data-sim-go="${i}" title="지도에서 이 자리로 이동"><b>${i + 1}. ${esc(it.district)} ${esc(it.name)}</b><span>비슷함 ${it.similarity}%</span>
          <small>점포 ${fmt(it.total)}곳 · 같은 업종 <em>${fmt(it.same)}곳</em>${it.routes != null ? ` · 노선 ${fmt(it.routes)}개` : ''} · 출입구 ${fmtM(it.exit)}</small></button>
          <button type="button" class="sp-ghost sp-simrun" data-goto="${it.lng},${it.lat}">이 자리 분석</button></li>`,
        )
        .join('')}</ol>
      <details class="sp-simhow"><summary>어떻게 골랐나요?</summary>
        <ul><li>이름을 누르면 지도에서 그 자리로 이동, <b>이 자리 분석</b>을 누르면 같은 조건으로 분석(지도의 보라색 점을 눌러도 이동)</li>
        <li>비교 지표: ${out.feats.map(f => names[f]).join('·')} — 부산 점포가 있는 100m 칸 ${fmt(out.n)}개 안 순위로 바꿔 같은 비중으로 비교</li>
        <li>'비슷함' = 100 − 그 순위 차이 · 거리는 모두 직선</li>
        <li>같은 업종은 이 자리보다 10% 이상(10곳 미만이면 1곳 이상) 적은 곳만</li>
        <li>이 자리에서 1km 안, 후보끼리 700m 안은 뺌</li></ul></details>`;
    this.app.spotMap.drawSimilar(out.items);
    return out;
  }
  // 경계 근처 표시의 N: 표본 오차(없거나 작으면 경계 근처로 보는 최소 거리 2점)
  #pm(f) {
    return Math.max(2, Math.round(f.margin || 0));
  }
  // 네 요인의 퍼센트와 짧은 말. 한줄 평가 문장과 막대가 같이 쓴다.
  #factors(R) {
    const C = R.axes.competition,
      T = R.axes.transit,
      slope = R.reachRatio == null ? null : Math.round(R.reachRatio * 100);
    return [
      C.hold
        ? { name: '동일 업종', key: '같은 업종은', hold: '비교 대상이 적어 보류', note: C.note }
        : { name: '동일 업종', key: '같은 업종은', p: C.p, word: C.levelName, margin: C.margin, nearEdge: C.nearEdge },
      T.hold
        ? { name: '대중교통', key: '대중교통은', hold: T.parts.bus || T.parts.exit ? '비교 대상이 적어 보류' : '자료가 없어 보류', note: T.note }
        : { name: '대중교통', key: '대중교통은', p: T.p, word: T.levelName, margin: T.margin, nearEdge: T.nearEdge },
      slope == null
        ? { name: '경사', key: '경사는', hold: '보행망이 없어 보류', note: this.app.spotAnalyzer.walkMeta() ? '이 자리 가까이에 보행망이 없어 계산하지 못했습니다.' : '보행망 자료가 없어 계산하지 못했습니다.' }
        : { name: '경사', key: '경사는', p: slope, word: slopeWord(slope, R.radius) },
      { name: '입지', place: R.type, word: PLACE_WORDS[R.type] },
    ];
  }
  // 판정: 네 요인 점수 합(16점 만점)과 같은 업종 제한. 계산 규칙은 맨 위 JUDGE 설명.
  #judge(R, F) {
    const [c, t, s, pl] = F,
      used = [
        [c, c.hold ? null : R.axes.competition.level],
        [t, t.hold ? null : R.axes.transit.level],
        [s, s.hold ? null : 4 - SLOPE_NAMES.indexOf(s.word)],
        [pl, pl.place * 2],
      ].filter(([, v]) => v != null);
    if (used.length < 3) return { hold: true };
    const score = (used.reduce((a, [, v]) => a + v, 0) * JUDGE.max) / (used.length * 4),
      raw = score >= JUDGE.good ? 2 : score >= JUDGE.fair ? 1 : 0,
      capped = !c.hold && R.axes.competition.level === 0 && raw === 2;
    // 짧은 말: '동종 매우 많음' → '같은 업종 매우 많음', '접근 높음' → '대중교통 접근 높음', 입지는 말 그대로
    const say = f => (f.place != null ? f.word : f === c ? f.word.replace('동종', '같은 업종') : `${f.name} ${f.word}`);
    return {
      grade: capped ? 1 : raw,
      score, capped,
      good: used.filter(([, v]) => v >= 3).map(([f]) => say(f)),
      bad: used.filter(([, v]) => v <= 1).map(([f]) => say(f)),
    };
  }
  // 판정 칸(결과 머리 바로 아래)
  #judgeView(R, F) {
    const J = this.#judge(R, F);
    if (J.hold) return `<section class="sp-verdict y" aria-label="이 자리 판정"><p class="h"><b>판정 보류</b></p><p class="why">요인 넷 중 둘 이상이 보류라 판정하지 않습니다.</p></section>`;
    const tone = ['r', 'y', 'g'][J.grade];
    return `<section class="sp-verdict ${tone}" aria-label="이 자리 판정: ${JUDGE_WORDS[J.grade]}">
      <p class="h"><b>${JUDGE_WORDS[J.grade]}</b><span>${num(J.score)}점 / ${JUDGE.max}점</span></p>
      ${J.good.length ? `<p class="why">좋은 점: ${J.good.join(' · ')}</p>` : ''}
      ${J.bad.length ? `<p class="why">걸리는 점: ${J.bad.join(' · ')}</p>` : ''}
      ${J.capped ? `<p class="why">점수는 추천 구간이지만 같은 업종이 매우 많아 '보통'까지만 매깁니다.</p>` : ''}
    </section>`;
  }
  // 한줄 평가
  #verdict(F) {
    const [c, t, s, pl] = F,
      piece = f => `${f.key} ${f.hold || f.word}`;
    return `${piece(c)}, ${piece(t)}, ${piece(s)}, ${pl.word}.`;
  }
  // 요인 한 줄: 이름 · 0~100% 막대(표본 오차가 있으면 끝에 옅은 띠) · 퍼센트와 짧은 말. 입지는 숫자 없는 세 칸 막대.
  #meter(f) {
    const k = `<span class="k">${f.name}</span>`;
    if (f.place != null)
      return `<div class="sp-meter">${k}<div class="sp-steps" role="img" aria-label="입지 ${f.word}: 세 칸 중 ${f.place + 1}칸">${[0, 1, 2].map(i => `<i class="${i <= f.place ? 'on' : ''}"></i>`).join('')}</div><span class="v"><span class="w">${f.word}</span></span></div>`;
    if (f.hold) return `<div class="sp-meter">${k}<p class="sp-hold">보류 <small>${esc(f.note)}</small></p></div>`;
    const m = f.margin || 0,
      lo = Math.max(0, f.p - m),
      hi = Math.min(100, f.p + m);
    return `<div class="sp-meter">${k}<div class="track" role="img" aria-label="${f.name} ${Math.round(f.p)}%${m >= 0.5 ? `, 표본 오차 약 ±${Math.round(m)}` : ''}"><div class="fill" style="width:${f.p.toFixed(1)}%"></div>${m >= 0.5 ? `<div class="err" style="left:${lo.toFixed(1)}%;width:${(hi - lo).toFixed(1)}%"></div>` : ''}</div>
      <span class="v"><b>${Math.round(f.p)}%</b><span class="w">${esc(f.word)}</span>${f.nearEdge ? `<small class="sp-pm" title="구간 경계 근처(설명은 '이유')">±${this.#pm(f)}</small>` : ''}</span></div>`;
  }
  // 견준 대상의 이름(같은 구·군 / 같은 입지 유형 / 부산 전체). 보류일 때도 쓴다.
  #baseName(R, b) {
    return b === 'district' ? R.dong.district : b === 'type' ? R.typeLabel : '부산 전체';
  }
  // 근처 주요상권의 같은 업종 작은 표(소상공인365 화면 표시값). 상권 전체의 값이지 이 자리의 값이 아니다.
  #nearTable(R) {
    const A = this.app.spotAnalyzer,
      one = t => `<p class="sp-cmp">근처 상권: ${t}</p>`;
    // 실제 자료로 계산하는데 지도 화면 자료(commercial_context.json)가 가상 자료면 섞지 않는다(동네 길·교통과 같은 규칙)
    if (A.real && this.app.units.isSample) return one('지도 화면 자료가 가상 자료라 상권 통계 생략');
    if (!A.areaIndustries(null, R.industry.codes).names.length) return one('이 업종은 상권 통계 없음');
    if (!R.nearAreas.length) return one(`${R.nearRule.m / 1000}km 안 주요상권 없음`);
    let period = '';
    // 상권마다, 업종이 여러 줄이면 줄마다 한 행
    const rows = R.nearAreas
      .flatMap(a => {
        const S = A.areaIndustries(a.id, R.industry.codes),
          head = `<td>${esc(a.name)}</td><td>${a.d === 0 ? '안' : fmtM(a.d)}</td>`;
        if (!S.found) return [`<tr>${head}<td colspan="2">업종 통계 없음</td></tr>`];
        return S.rows.map(r => {
          if (r.missing) return `<tr>${head}<td>${esc(r.name)} 자료 없음</td><td>–</td></tr>`;
          period ||= r.period || '';
          return `<tr>${head}<td>${esc(r.name)} ${fmt(r.shops)}개</td><td>${r.sales == null ? '매출 없음' : `${r.rank}위/${r.n}`}</td></tr>`;
        });
      })
      .slice(0, 2);
    return `<table class="sp-ntab"><thead><tr><th>상권</th><th>거리</th><th>업소</th><th>매출 순위</th></tr></thead><tbody>${rows.join('')}</tbody></table>
      <p class="sp-cmp">소상공인365 ${esc(period || '시점 미상')} · 상권 평균(자리 값 아님) · 분모 미명시</p>`;
  }
  // 이유: 요인마다 한 줄짜리 표(잰 값 · 견준 대상 · 결과)와 '그 밖의 숫자'. 설명 문장은 쓰지 않고 '계산 방식 보기'에 모은다.
  #why(R, F) {
    const C = R.axes.competition,
      T = R.axes.transit,
      { bus, exit } = T.parts,
      S = R.axes.size,
      label = esc(R.industry.label),
      unit = a => (a.unit === 'cell' ? '칸' : '곳'),
      // 견준 대상: 동일 업종은 같은 업종 기존 점포 자리, 대중교통·규모는 점포가 있는 100m 칸
      pop = a => `${esc(this.#baseName(R, a.base))} ${a.unit === 'cell' ? `점포 칸 ${fmt(a.n)}개` : `${label} 자리 ${fmt(a.n)}곳`}`,
      held = list => `보류(비교 대상 ${[...new Set(list.map(a => (a.n == null ? '없음' : `${fmt(a.n)}${unit(a)}`)))].join(' · ')})`,
      pm = f => (f.nearEdge ? ` <small class="sp-pm">±${this.#pm(f)}</small>` : ''),
      row = (k, ...cells) => `<tr><th scope="row">${k}</th>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`,
      ok = [bus, exit].filter(a => a && !a.hold);
    // 1. 동일 업종
    const same = row(
      '동일 업종',
      `반경 안 ${label} ${fmt(R.counts.same)}곳`,
      C.hold ? pop(C) : `${pop(C)}, 중앙값 ${fmt(C.median)}곳`,
      C.hold ? held([C]) : `${Math.round(C.p)}%${pm(F[0])}`,
    );
    // 2. 대중교통: 버스·지하철 퍼센트와 둘의 평균
    const parts = [['버스', bus], ['지하철', exit]].filter(([, a]) => a),
      tResult = T.hold
        ? parts.length
          ? held(parts.map(([, a]) => a))
          : '보류(자료 없음)'
        : parts.length === 1
          ? `${parts[0][0]} ${Math.round(T.p)}%`
          : `${parts.map(([k, a]) => `${k} ${a.hold ? '보류' : `${Math.round(a.p)}%`}`).join(' · ')} → ${ok.length > 1 ? '평균 ' : ''}${Math.round(T.p)}%`;
    const transit = row(
      '대중교통',
      [bus ? `버스 노선 ${fmt(R.routesNear)}개` : '버스 자료 없음', exit && R.exit ? `출입구 ${fmtM(R.exit.d)}(${esc(R.exit.name)}역)` : '출입구 자료 없음'].join(' · '),
      [...new Set(parts.map(([, a]) => pop(a)))].join(' / ') || '–',
      tResult + (T.hold ? '' : pm(F[1])),
    );
    // 3. 경사: 견줄 대상 없이 이 자리의 값(평지 대비 %)
    const slope = F[2].hold
      ? row('경사', this.app.spotAnalyzer.walkMeta() ? '가까운 보행망 없음' : '보행망 자료 없음', '평지일 때', '보류')
      : row('경사', `평지 ${fmtM(R.radius)}(약 ${Math.round(R.radiusMin)}분) 걸어 닿는 길`, '평지일 때', `${F[2].p}%`);
    // 4. 입지: 견줄 대상 없이 이 자리의 값
    const near = R.nearAreas[0],
      place = row(
        '입지',
        `${R.area ? `${esc(R.area.name)} 상권 안` : near ? `${esc(near.name)} 상권 ${fmtM(near.d)}` : `${R.nearRule.m / 1000}km 안 상권 없음`} · ${R.exit ? `출입구 ${fmtM(R.exit.d)}` : '출입구 자료 없음'}`,
        '상권 경계 · 역세권 500m',
        PLACE_WORDS[R.type],
      );
    const ns = R.nearestSame,
      notes = [...new Set([C, ...ok].filter(a => !a.hold && a.note).map(a => a.note))];
    const more = [
      `가장 가까운 ${label}: ${ns ? `${esc(ns.name || '(이름 없음)')} ${fmtM(ns.d)}${ns.line ? ' 직선(걸어서 1.5km 밖)' : ''}` : '3km 안 없음'}`,
      bus ? `가장 가까운 정류장: ${R.stop ? `${esc(R.stop.name)} ${fmtM(R.stop.d)} · 노선 ${R.stop.routes}개${R.stop.kind ? ` · ${esc(R.stop.kind)} 정류소` : ''}` : '1.5km 안 없음'}` : '',
      `반경 안 전체 점포 ${fmt(R.counts.total)}곳${R.mode === 'walk' ? '' : ` · 1㎢당 ${fmt(R.counts.density)}곳`} · ${S.hold ? '규모 비교 보류' : `${esc(this.#baseName(R, S.base))} 점포 칸 중 백분위 ${Math.round(S.p)}`}`,
    ]
      .filter(Boolean)
      .map(t => `<li>${t}</li>`);
    return `<details class="sp-why"><summary>이유 <small>네 요인의 숫자와 견준 대상</small></summary>
      <table class="sp-wtab"><thead><tr><th>요인</th><th>잰 값</th><th>견준 대상</th><th>결과</th></tr></thead>
        <tbody>${same}${transit}${slope}${place}</tbody></table>
      ${F.some(f => f.nearEdge) ? '<p class="sp-cmp">±는 표본 오차. 이 범위 안에서 말이 바뀔 수 있음.</p>' : ''}
      <h4>그 밖의 숫자</h4><ul class="sp-more">${more.join('')}${this.#dongLine(R)}${notes.map(n => `<li class="warn">${esc(n)}</li>`).join('')}</ul></details>`;
  }
  // 계산 방식 보기: 이유 표의 숫자가 어떻게 나왔는지 설명하는 내용을 모두 여기에 모은다('자료·계산 방법' 창의 '계산 방법' 탭).
  #method(R) {
    const c = R.climbRule,
      card = (t, how, f, vals = [], note = '') =>
        `<section class="sp-mc"><h4>${t}</h4><p>${how}</p>${f ? `<div class="sp-mf">${f}</div>` : ''}${vals.length ? `<div class="sp-mv">${vals.map(v => `<span>${v}</span>`).join('')}</div>` : ''}${note ? `<p class="sp-mn">${note}</p>` : ''}</section>`;
    return `<details class="sp-method"><summary>계산 방식 보기</summary><div class="sp-mcards">
      ${card('① 거리 재기', R.mode === 'walk' ? '고른 자리와 점포를 가장 가까운 길에 붙인 뒤 OSM 보행망을 따라 잰 최단거리. 오르막은 걷는 시간이 같은 평지 거리로 바꿔 더함.' : '고른 자리에서 직선거리.', '', R.mode === 'walk' ? ['성인 남성 기준(사람이 정한 값)', `평지 시속 ${c.speedKmh}km`, `오르막 ${c.climbMPerMin}m = 1분(네이스미스 규칙, 임시 환산)`, '경사 3% 미만 무시', '계단·신호 대기 미반영'] : ['직선'])}
      ${card('② 비교 대상', '비교 대상 자리마다 같은 반경·같은 거리 방식으로 다시 잼. 중앙값은 비교 대상 값의 가운데.', '', ['동일 업종: 같은 업종 기존 점포 자리', '버스·지하철·규모: 점포가 1곳 이상 있는 100m 칸', '30개 미만 → 부산 전체', '15개 미만 → 보류'], '점포가 몰린 곳이 표를 독차지하지 않도록 버스·지하철·규모는 칸으로 비교함.')}
      ${card('③ 퍼센트(%)', '비교 대상 가운데 이 자리보다 덜 유리한 곳의 비율. 클수록 창업자가 흔히 유리하다고 보는 쪽.', '% = (덜 유리한 곳 + 같은 곳 × ½) ÷ 비교한 곳 × 100', ['같은 업종: 적을수록 큼', '버스: 노선 많을수록 큼', '지하철: 출입구 가까울수록 큼', '짧은 말: 20점마다 5구간'])}
      ${card('④ 표본과 오차(±)', '비교 대상이 많으면 일정 간격으로 뽑아 잼. 막대 끝 옅은 띠가 오차 범위(95%).', '', ['표본: 직선 600 · 보행 250', '오차 약 ±2~3점', '경계(20·40·60·80) 근처면 ±N 표시'], '±N이 붙으면 반경·위치·비교 기준을 조금만 바꿔도 짧은 말이 한 칸 달라질 수 있음.')}
      ${card('⑤ 대중교통', '버스와 지하철 퍼센트의 평균(같은 비중, 사람이 정한 값). 하나만 있으면 그 값, 둘 다 없으면 보류.', '대중교통 % = (버스 % + 지하철 %) ÷ 2', [`버스: ${R.busReach || 400}m 안 서로 다른 노선 수`, '지하철: 출입구까지 직선거리', '배차간격 미반영'], '평균의 오차 = √(버스 오차² + 지하철 오차²) ÷ 2.')}
      ${card('⑥ 경사', '같은 출발점에서 오르막을 반영해 걸었을 때와 평지로 걸었을 때, 반경 안에 닿는 길 교차점 수를 비교. 비교 대상 없이 이 자리의 값.', '경사 % = 오르막 반영 시 닿는 교차점 ÷ 평지로 닿는 교차점 × 100', [`오르막 ${c.climbMPerMin}m = 1분 더`, `평지 시속 ${c.speedKmh}km`, ...slopeCuts(R.radius).map((v, i) => `${v}% 이상 ${SLOPE_NAMES[i]}`)], `짧은 말 경계는 같은 반경(${fmtM(R.radius)})에서 부산 점포 자리 5,000곳의 값을 다섯 칸으로 나눈 값.`)}
      ${card('⑦ 입지', '이 자리의 위치만 봄(비교 대상 없음). 칸 수는 사람이 정한 값.', '', ['주요상권 55곳 경계 안 → 3칸', '지하철 출입구 직선 500m 안 → 역세권 2칸', '그 외 → 1칸'])}
      ${card('⑧ 방문인구', '방문인구는 행정동의 시각별 생활인구(통신사 기지국 신호) 중 방문인구. 동 단위.', '', ['시간대 6구간 = 소상공인365와 같음', '206개 동 백분위'])}
      ${card('⑨ 비슷한 자리', '반경 안 점포 규모·400m 안 버스 노선·지하철 출입구 거리·동네 방문인구가 이 자리와 비슷하고 같은 업종은 더 적은 곳.', '', ['5곳', '좋은 자리 추천이 아니라 비교 후보'])}
      ${card('⑩ 표시만 하는 값(점수에 안 씀)', '지도의 계단 점 · 근처 주요상권 · 동네 길·교통은 화면에 보여 주기만 함.', '', [R.stairs ? `계단: 연속수치지형도(보행망 ${R.stairs.touchM}m 안)` : '', `근처 상권: 직선 ${R.nearRule.m / 1000}km 안 ${R.nearRule.n}곳`, '동네 길·교통: 행정동 값, 괄호는 206개 동 중앙값'].filter(Boolean), '근처 상권 값은 소상공인365 화면 표시값(상권 전체 평균, 분모 미공개).')}
    </div></details>`;
  }
  // 가로 막대 목록
  #bars(rows, total, highlight) {
    const top = rows.slice(0, 8),
      max = top[0]?.[1] || 1;
    return `<div class="sp-bars">${top.map(([k, v]) => `<div class="sp-barrow ${highlight.has(k) ? 'same' : ''}"><span>${esc(k)}</span><div class="track"><div class="fill" style="width:${(v / max) * 100}%"></div></div><span class="v">${fmt(v)} · ${Math.round((v / total) * 100)}%</span></div>`).join('')}</div>`;
  }
  // 세로 막대 그래프
  #chart(values, names, on, fmtV) {
    const max = Math.max(...values, 1e-9);
    return `<div class="sp-chart" style="grid-template-columns:repeat(${values.length},1fr)">${values.map((v, i) => `<div class="col ${on.includes(i) ? 'on' : ''}"><span>${fmtV(v)}</span><div class="b" style="height:${Math.max(3, (v / max) * 82)}%"></div>${names[i]}</div>`).join('')}</div>`;
  }
  // 24시간 방문인구 막대(명). 고른 영업 시간대의 시각은 진하게, 가로축 눈금은 시간대 6구간의 경계 시각.
  #chart24(visit, bands, dongName) {
    const B = bandsOf(this.app),
      on = new Set(bands.flatMap(b => Array.from({ length: B[b].to - B[b].from }, (_, k) => B[b].from + k))),
      max = Math.max(...visit, 1),
      unit = 10 ** Math.floor(Math.log10(max)) / 2,
      top = Math.ceil(max / unit) * unit,
      peak = visit.indexOf(Math.max(...visit));
    return `<div class="sp-c24" role="img" aria-label="${esc(dongName)} 시각별 방문인구, 가장 많은 때 ${peak}시 ${fmt(visit[peak])}명">
        <div class="ax">${[top, top / 2, 0].map(v => `<span>${fmt(v)}</span>`).join('')}</div>
        <div><div class="bars">${visit.map((v, h) => `<i class="${on.has(h) ? 'on' : ''}" style="height:${((v / top) * 100).toFixed(1)}%" title="${h}시 ${fmt(v)}명"></i>`).join('')}</div>
        <div class="xt">${B.map(b => `<span style="left:${((b.from / 24) * 100).toFixed(2)}%">${b.from}</span>`).join('')}<span style="left:100%">24</span></div></div></div>
      <p class="sp-note">세로축: 시간당 방문인구(명) · 가로축: 시각(0~23시, 눈금은 시간대 6구간 경계) · 진한 막대가 고른 영업 시간대</p>`;
  }
  // 방문인구 유형 글상자 → 도넛 카드. 가운데에 유형 이름, 오른쪽에 주거·직장·방문 비율.
  #typeDonut(type, share) {
    const parts = [['res', '주거', '#9bb7ea'], ['work', '직장', '#2563eb'], ['visit', '방문', '#e86a7a']].filter(([k]) => Number.isFinite(share[k])),
      total = parts.reduce((t, [k]) => t + share[k], 0) || 1,
      r = 38,
      c = 2 * Math.PI * r;
    let acc = 0;
    const arcs = parts
      .map(([k, , col]) => {
        const len = (share[k] / total) * c,
          arc = `<circle cx="50" cy="50" r="${r}" fill="none" stroke="${col}" stroke-width="16" stroke-dasharray="${len.toFixed(2)} ${c.toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}"/>`;
        acc += len;
        return arc;
      })
      .join('');
    return `<div class="sp-donut">
      <svg viewBox="0 0 100 100" role="img" aria-label="방문인구 유형 ${esc(type)}: ${parts.map(([k, l]) => `${l} ${Math.round(share[k])}%`).join(', ')}"><g transform="rotate(-90 50 50)">${arcs}</g>
        ${
          type.includes(' ') 
            ? `<text x="50" y="40" text-anchor="middle" class="t">유형</text><text x="50" y="54" text-anchor="middle" class="n n2">${esc(type.slice(0, type.lastIndexOf(' ')))}</text><text x="50" y="67" text-anchor="middle" class="n n2">${esc(type.slice(type.lastIndexOf(' ') + 1))}</text>`
            : `<text x="50" y="46" text-anchor="middle" class="t">유형</text><text x="50" y="61" text-anchor="middle" class="n">${esc(type)}</text>`
        }</svg>
      <div class="lg">${parts.map(([k, l, col]) => `<div><span><em style="background:${col}"></em>${l}</span><b>${Math.round(share[k])}%</b></div>`).join('')}
        <details><summary>이 동네에 오는 사람의 구성 <i class="sp-i">i</i></summary><p>동 단위 · 생활인구로 나눈 임시 분류이며, 나누는 기준은 팀이 정한 값이 아닙니다.</p></details></div></div>`;
  }
  // 고른 영업 시간대 구간을 아주 연하게 칠한다. 마우스를 올리면 점선·점, 누르면 그 시각을 고정(빈 원)하고 아래 칸에 값.
  #hourChart(visit, bands, dongName) {
    const B = bandsOf(this.app),
      width = 360,
      height = 220,
      left = 54,
      top = 30,
      bottom = 34,
      right = 16,
      raw = Math.max(1, ...visit) / 3,
      mag = 10 ** Math.floor(Math.log10(raw)),
      step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k >= raw),
      max = step * Math.ceil(Math.max(...visit) / step),
      band = (width - left - right) / 23,
      x = h => +(left + band * h).toFixed(1),
      y = n => +(top + (height - top - bottom) * (1 - n / max)).toFixed(1),
      peak = visit.indexOf(Math.max(...visit)),
      at = h => `${h}시 · 방문인구 ${fmt(visit[h])}명`;
    let grid = '';
    for (let n = 0; n <= max + step / 2; n += step)
      grid += `<line class="living-grid" x1="${left}" x2="${width - right}" y1="${y(n)}" y2="${y(n)}"/><text x="${left - 8}" y="${y(n) + 4}" text-anchor="end">${fmt(n)}</text>`;
    const shade = bands
        .map(i => B[i])
        .filter(Boolean)
        .map(b => {
          const x0 = Math.max(left, x(b.from) - band / 2),
            x1 = Math.min(width - right, x(b.to - 1) + band / 2);
          return `<rect class="sp-hband" x="${x0.toFixed(1)}" y="${top}" width="${(x1 - x0).toFixed(1)}" height="${height - top - bottom}"/>`;
        })
        .join(''),
      ticks = [0, 6, 12, 18, 23].map(h => `<text x="${x(h)}" y="${height - bottom + 19}" text-anchor="middle">${h}시</text>`).join(''),
      line = `<polyline class="living-line" stroke="#2f7de1" points="${visit.map((v, h) => `${x(h)},${y(v)}`).join(' ')}"/>`,
      peakText = `<text class="living-peak" x="${x(peak)}" y="${y(visit[peak]) - 9}" text-anchor="${peak < 3 ? 'start' : peak > 20 ? 'end' : 'middle'}">${peak}시 ${fmt(visit[peak])}명</text>`,
      points = visit
        .map(
          (v, h) =>
            `<g class="living-hour" role="button" tabindex="${h === peak ? 0 : -1}" data-shour="${h}" data-label="${esc(at(h))}" aria-label="${esc(at(h))}"><title>${esc(at(h))}</title><rect x="${(x(h) - band / 2).toFixed(1)}" y="${top}" width="${band.toFixed(1)}" height="${height - top - bottom}" fill="transparent"/><line class="living-guide" x1="${x(h)}" x2="${x(h)}" y1="${top}" y2="${height - bottom}"/><circle cx="${x(h)}" cy="${y(v)}" r="2.5" stroke="#2f7de1"/></g>`,
        )
        .join('');
    return `<div class="living-chart sp-hour"><svg viewBox="0 0 ${width} ${height}" role="group" aria-label="${esc(dongName)} 시각별 방문인구. 좌우 화살표로 시각을 옮깁니다."><text x="0" y="13">명</text>${shade}${grid}${ticks}${line}${peakText}${points}</svg>
      <p class="hint monthly-value living-value" aria-live="polite">그래프에 마우스를 올리거나 누르면 그 시각의 값이 보여요.</p></div>`;
  }
  // 행정동 화면의 길·교통 지표(지도 화면 자료, 동 단위). 화면 자료에 없는 지표는 건너뛴다.
  #dongRows(v) {
    const metrics = this.app.units.sources.dong.metrics,
      recs = this.app.units.sources.dong.records;
    return DONG_KEYS.map(k => metrics.find(m => m.key === k))
      .filter(m => m && Number.isFinite(v[m.key]))
      .map(m => {
        const all = recs.map(r => r.values[m.key]).filter(Number.isFinite).sort((a, b) => a - b);
        return { m, value: v[m.key], median: all[Math.floor(all.length / 2)] };
      });
  }
  // 이 동네의 길·교통 칸
  #dongBlock(R) {
    const rows = R.dongValues ? this.#dongRows(R.dongValues) : [];
    return rows.length
      ? `<h3>이 동네의 길·교통 <small>${esc(R.dong.name)} · 행정동 화면 자료(동 단위)</small></h3><ul class="sp-facts">${rows.map(({ m, value, median }) => `<li><span>${esc(m.label)}</span><b>${num(value)}${esc(m.unit)}</b><em>부산 보통 ${num(median)}${esc(m.unit)}</em></li>`).join('')}</ul>
         <p class="sp-note">행정동 화면의 지표를 그대로 옮겨 적었습니다(이 자리 값이 아니라 동네 전체 값). '보통'은 206개 동의 중앙값입니다.</p>`
      : '';
  }
  // 동네 값 한 줄(그 밖의 숫자)
  #dongLine(R) {
    const rows = R.dongValues ? this.#dongRows(R.dongValues) : [];
    return rows.length
      ? `<li>${esc(R.dong.name)} 동네 값(괄호는 206개 동 중앙값): ${rows.map(({ m, value, median }) => `${esc(m.label)} ${num(value)}${esc(m.unit)}(${num(median)})`).join(' · ')}</li>`
      : '';
  }
  // 더 보기의 방문인구 탭(모두 동 단위)
  #visitPane(R, mixed) {
    const a = R.activity,
      L = R.living,
      W = R.weekday,
      // 동네 유형은 지도 화면 자료(commercial_context.json)에만 있다. 실제 자료 + 가상 화면 자료면 섞지 않는다.
      T = mixed ? null : this.app.context.area(R.dong.id)?.living,
      share = T?.share || {},
      P = R.population;
    const rank = (p, n) => `부산 ${n}개 동 중 ${p >= 50 ? '상위 ' + Math.max(1, Math.round(100 - p)) : '하위 ' + Math.max(1, Math.round(p))}%`;
    const B = bandsOf(this.app),
      A = this.app.spotAnalyzer,
      period = A.real ? A.meta().living_period : this.app.context.data.living?.period,
      on = R.bands.map(i => B[i]?.label).filter(Boolean).join('·'),
      top = p => (p >= 50 ? `상위 ${Math.max(1, Math.round(100 - p))}` : `하위 ${Math.max(1, Math.round(p))}`);
    return `<h3 class="sp-sech">방문인구</h3><p class="sp-secsub">${esc(R.dong.name)} · 동 단위${period ? ` · ${esc(period)}` : ''}</p>
      <h4 class="sp-h4">고른 시간대 방문인구</h4>
      ${a ? `<div class="sp-big">${fmt(a.value)}<small>명 · 시간당 평균</small></div>
      <p class="sp-rk">부산 ${a.n}개 동 중 <b>${top(a.p)}%</b> · ${esc(R.dong.district)} ${a.districtN}곳 중 <b>${a.districtRank}위</b></p>` : '<p class="sp-note">영업 시간대를 하나 이상 고르면 방문인구를 계산합니다.</p>'}
      <div class="sp-rbands" role="group" aria-label="영업 시간대(누르면 다시 계산)">${B.map((b, i) => `<button type="button" data-rband="${i}" aria-pressed="${R.bands.includes(i)}" title="${b.from}~${b.to}시">${esc(b.label)}</button>`).join('')}</div>
      ${L?.visit?.length === 24 ? this.#hourChart(L.visit, R.bands, R.dong.name) : '<p class="sp-note">이 동네의 시각별 방문인구 자료가 없습니다.</p>'}
      ${T?.type ? this.#typeDonut(T.type, share) : ''}
      ${
        P // 동네 주민등록 인구 카드 
          ? `<div class="sp-stat"><div class="t"><b>동네 주민등록 인구</b><span class="v">${fmt(P.value)}<small>명</small></span></div>
      <p class="u">${esc(P.period)} · 동 단위</p>
      <ul><li>${rank(P.p, P.n)}(인구 ${P.p >= 50 ? '많은' : '적은'} 쪽)</li><li>${esc(R.dong.district)} ${P.districtN}개 동 중 ${P.districtRank}위(인구 많은 순)</li></ul>
      <p class="f">사는 사람 수라 낮에 있는 사람·손님 수와 다릅니다.</p></div>`
          : ''
      }
      ${W?.days ? `<h3>요일 패턴 <small>${esc(R.area.name)} 상권 · 소상공인365 ${esc(W.period || '')}</small></h3>${this.#chart(W.days, ['월', '화', '수', '목', '금', '토', '일'], [5, 6], v => v.toFixed(1) + '%')}<p class="sp-note">주중 ${W.weekday}% · 주말 ${W.weekend}% · 하루 평균 유동인구 ${fmt(W.day_avg)}명(상권 단위). 주요상권 55곳만 요일 자료가 있습니다.</p>` : ''}`;
  }
  // 분석 결과 화면
  #resultView(R) {
    if (R.error) return `<div class="sp-empty"><h2>분석할 수 없는 자리</h2><p>${esc(R.message)}</p></div>`;
    const inds = this.app.spotAnalyzer.industries(),
      codes = new Set(R.industry.codes),
      medium = new Set(inds.filter(i => codes.has(i.code)).map(i => i.medium_name)),
      A = this.app.spotAnalyzer,
      sample = !A.real && this.app.units.isSample,
      mixed = A.real && this.app.units.isSample,
      F = this.#factors(R),
      C = R.axes.competition,
      label = esc(R.industry.label),
      cmpBase = esc(this.#baseName(R, C.base));
    const panes = [
      ['visit', '방문인구', this.#visitPane(R, mixed)],
      [
        'ind',
        '업종 구성',
        `<h3 class="sp-sech">업종 구성</h3><p class="sp-secsub">반경 ${fmtM(R.radius)} 안 점포 ${fmt(R.counts.total)}곳 · 중분류 TOP 5 · 고른 업종은 주황</p>
        ${R.counts.total ? this.#top5(R.byMedium, medium) : '<p class="sp-note">반경 안에 점포가 없습니다.</p>'}`,
      ],
      [
        'near',
        '주변 상권',
        `<h3>가까운 같은 업종 점포 <small>최대 8곳</small></h3>
        <ul class="sp-comp">${R.sameList.length ? R.sameList.map(s => `<li>${esc(s.name || '(이름 없음)')} <span>${esc(s.industry)} · ${fmtM(s.d)}</span></li>`).join('') : '<li><span>반경 안에 같은 업종 점포가 없습니다.</span></li>'}</ul>
        <h3>근처 주요상권의 같은 업종 <small>소상공인365 · 경계까지 직선 ${R.nearRule.m / 1000}km 안 ${R.nearRule.n}곳</small></h3>
        ${this.#nearTable(R)}`,
      ],
      [
        'sim',
        '비슷한 자리',
        `<section class="sp-simsec" data-sim-sec aria-label="비슷한 자리 찾기">
          <h3>비슷한 자리 <small>부산 전체</small></h3>
          <p class="sp-note">주변 환경은 비슷하고 같은 업종은 더 적은 곳 5곳. 추천이 아니라 비교할 후보입니다.</p>
          <div class="sp-similar" data-similar-box><p class="sp-note">아래 <b>비슷한 자리 찾기</b>를 누르면 찾습니다.</p></div>
        </section>`,
      ],
    ];
    const top = p => Math.max(1, Math.round(100 - p));
    return `<div class="sp-uv">
      ${sample ? '<p class="sp-sample">가상 자료로 계산한 값입니다. 점포 위치와 수치는 실제가 아닙니다.</p>' : ''}
      ${mixed ? `<p class="sp-real">실제 자료로 계산한 값입니다(점포 ${esc(A.meta().store_period)} · 생활인구 ${esc(A.meta().living_period)}). 지도 화면의 다른 수치(맨 위 띠)는 아직 가상 자료입니다.</p>` : ''}
      ${R.modeNote ? `<p class="sp-note warn">${esc(R.modeNote)}</p>` : ''}
      <div class="sp-nm"><button type="button" class="sp-backmap" data-back-map aria-label="지도에서 다시 고르기" title="지도에서 다시 고르기"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6"/></svg></button><h2>${esc(R.dong.name)}</h2></div>
      <p class="sp-muted">부산광역시 ${esc(R.dong.district)} ${esc(R.dong.name)} · ${label} · 반경 ${fmtM(R.radius)}(${R.mode === 'walk' ? `보행, 성인 남성 기준 평지 약 ${Math.round(R.radiusMin)}분` : '직선'})</p>
      ${this.#judgeView(R, F)}
      <section class="sp-hero" aria-label="반경 안 같은 업종 수">
        <p class="l">반경 ${fmtM(R.radius)} 안 같은 업종(${label})${A.real ? ` · ${esc(A.meta().store_period)}` : ''}</p>
        <div class="n">${fmt(R.counts.same)}<small>곳</small></div>
        <div class="rk">${C.hold ? '<b>비교 대상이 적어 순위 보류</b>' : `<b>${cmpBase} ${label} 자리 ${fmt(C.n)}곳 중 적은 순 상위 ${top(C.p)}%</b><span>중앙값 ${fmt(C.median)}곳</span>`}</div>
      </section>
      <p class="sp-fact">${this.#insight(R, F)}</p>
      <div class="sp-grid">${this.#cells(R, F)}</div>
      <p class="sp-how"><b>%</b> 높을수록 유리</p>
      <div class="sp-pills" role="group" aria-label="더 보기">${panes.map(([k, l]) => `<button type="button" data-tab="${k}" aria-pressed="${k === this.#tab}">${l}</button>`).join('')}</div>
      ${panes.map(([k, , html]) => `<div class="sp-pane" data-pane="${k}"${k === this.#tab ? '' : ' hidden'}>${html}</div>`).join('')}
      <div class="sp-foot"><button type="button" class="sp-primary" data-similar>비슷한 자리 찾기</button><button type="button" data-source>자료·계산 방법</button></div>
    </div>`;
  }
  // 업종 구성 TOP 5
  #top5(rows, highlight) {
    const top = rows.slice(0, 5),
      max = top[0]?.[1] || 1;
    return `<ol class="sp-top5">${top.map(([k, v], i) => `<li class="${highlight.has(k) ? 'me' : ''}"><span class="k">${i + 1}</span><span class="t">${esc(k)}</span><span class="b"><i style="width:${((v / max) * 100).toFixed(1)}%"></i></span><span class="c">${fmt(v)}곳</span></li>`).join('')}</ol>`;
  }
  // 요인 칸의 색 꼬리표: 좋음(g)·보통(y)·아쉬움(r).
  #tone(f) {
    if (f.hold) return 'y';
    if (f.name === '경사') {
      const i = SLOPE_NAMES.indexOf(f.word);
      return i <= 1 ? 'g' : i === 2 ? 'y' : 'r';
    }
    return f.p >= 60 ? 'g' : f.p >= 40 ? 'y' : 'r';
  }
  // 사실 문장(입지·버스 노선·정류장·역 거리)
  #insight(R, F) {
    const { bus } = R.axes.transit.parts,
      where = R.area ? `${esc(R.area.name)} 상권 안` : R.type === 1 ? '역세권' : '주요상권·역세권 밖';
    return [
      `<b>${where}</b>`,
      bus ? `버스 노선 ${fmt(R.routesNear)}개` : '',
      bus && R.stop ? `정류장 ${fmtM(R.stop.d)}` : '',
      R.exit ? `${esc(R.exit.name)}역 ${fmtM(R.exit.d)}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  // 요인 칸 4개(동일 업종·대중교통·경사·입지)
  #cells(R, F) {
    const [c, t, s, pl] = F,
      C = R.axes.competition,
      { bus } = R.axes.transit.parts,
      label = esc(R.industry.label),
      ns = R.nearestSame,
      info = txt => `<button type="button" class="sp-i" data-tip="${esc(txt)}" aria-expanded="false" aria-label="설명 보기">i</button>`,
      bar = f => {
        const m = f.margin || 0,
          lo = Math.max(0, f.p - m),
          hi = Math.min(100, f.p + m);
        return `<div class="sp-mbar" role="img" aria-label="${f.name} ${Math.round(f.p)}%${m >= 0.5 ? `, 오차 약 ±${Math.round(m)}` : ''}"><b style="width:${f.p.toFixed(1)}%"></b>${m >= 0.5 ? `<em style="left:${lo.toFixed(1)}%;width:${(hi - lo).toFixed(1)}%"></em>` : ''}</div>`;
      },
      pct = f =>
        f.hold
          ? `<div class="v hold">보류</div><span class="w y">${esc(f.hold)}</span>`
          : `<div class="v">${Math.round(f.p)}<small>%</small>${f.nearEdge ? `<small class="sp-pm" title="표본 오차 범위 안이라 짧은 말이 한 칸 바뀔 수 있음">±${this.#pm(f)}</small>` : ''}</div>${bar(f)}<span class="w ${this.#tone(f)}">${esc(f.word)}</span>`,
      cell = (kind, f, d, tip, e) => `<div class="sp-cell" data-emph="${kind}" tabindex="0"><div class="l">${f.name}${info(tip)}</div><span class="d">${d}</span>${pct(f)}<p class="e">${e}</p></div>`;
    return [
      cell(
        'same',
        c,
        C.hold ? '같은 업종 자리 중' : `${esc(this.#baseName(R, C.base))} ${label} 자리 중`,
        '같은 업종 기존 점포 자리마다 같은 반경으로 다시 세어, 이 자리보다 같은 업종이 많은 곳의 비율. 클수록 같은 업종이 적은 쪽.',
        `가장 가까운 ${label} <b>${ns ? fmtM(ns.d) : '3km 안 없음'}</b>`,
      ),
      cell(
        'transit',
        t,
        '버스 노선 · 출입구 거리',
        '400m 안 버스 노선 수 백분위와 지하철 출입구 거리 백분위의 평균(1:1). 클수록 접근이 좋은 쪽. 배차간격(버스가 얼마나 자주 오는지)은 자료에 없어 반영하지 않음.',
        `${bus ? `노선 <b>${fmt(R.routesNear)}개</b>${R.stop ? ` · 정류장 <b>${fmtM(R.stop.d)}</b>` : ''}` : '버스 자료 없음'}<br>${R.exit ? `지하철 출입구 <b>${fmtM(R.exit.d)}</b>` : '출입구 자료 없음'}`,
      ),
      cell(
        'slope',
        s,
        '평지 대비 걸어 닿는 길',
        '평지로만 잰 거리로 반경 안에 닿는 길 교차점 수 대비, 오르막을 걷는 시간으로 바꿔 더했을 때 닿는 수의 비율.',
        s.hold ? esc(s.note || '') : `오르막 반영 시 걸어서 닿는 범위 <b>평지의 ${s.p}%</b>`,
      ),
      `<div class="sp-cell" data-emph="place" tabindex="0"><div class="l">입지${info('주요상권 55곳 경계 안이면 주요상권 안, 아니면 지하철 출입구 직선 500m 안이면 역세권, 그 외는 그 외 지역.')}</div><span class="d">주요상권 &gt; 역세권 &gt; 그 외</span>
        <div class="v word">${pl.word}</div><div class="sp-steps3">${[0, 1, 2].map(i => `<i class="${i <= pl.place ? 'on' : ''}"></i>`).join('')}</div><span class="w ${pl.place === 2 ? 'g' : pl.place === 1 ? 'y' : 'r'}">3단계 중 ${pl.place + 1}단계</span>
        <p class="e">${R.area ? `${esc(R.area.name)} 상권 경계 안` : R.exit ? `${esc(R.exit.name)}역 출입구 <b>${fmtM(R.exit.d)}</b>` : '출입구 자료 없음'}</p></div>`,
    ].join('');
  }
  // 결과 아래 알약 탭 바꾸기
  #showTab(k) {
    this.#tab = ['visit', 'ind', 'near', 'sim'].includes(k) ? k : 'visit';
    k = this.#tab;
    this.#root.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tab === k)));
    this.#root.querySelectorAll('[data-pane]').forEach(p => (p.hidden = p.dataset.pane !== k));
  }
  // 조건 바꾸기 / 조건 접기
  #toggleEdit() {
    this.#editing = !this.#editing;
    this.#ctrl.hidden = !this.#editing;
    const b = this.#$('[data-edit]');
    if (b) (b.textContent = this.#editing ? '조건 접기' : '조건 바꾸기'), b.setAttribute('aria-expanded', String(this.#editing));
    if (this.#editing) this.#$('.sp-panel').scrollTop = 0;
  }
  // 자료·계산 방법 창 열기(가상 자료)
  #openSources() {
    if (this.app.spotAnalyzer.real) return this.#openRealSources();
    const ctx = this.app.context.data.meta,
      living = this.app.context.data.living,
      dongMeta = this.app.units.sources.dong.meta;
    this.#$('[data-source-body]').innerHTML = `<table><tr><th>자료</th><th>내용</th></tr>
      <tr><td>점포 위치·업종</td><td>소상공인시장진흥공단 상가(상권)정보 ${esc(ctx.store_period || '')} · 행정동별 점포 파일(/data/stores/)</td></tr>
      <tr><td>행정동 경계·구·군</td><td>${esc(dongMeta.coverage || '')}</td></tr>
      <tr><td>보행망</td><td>${(() => { const w = this.app.spotAnalyzer.walkMeta(); return w ? `${esc(w.walk.source)} · 노드 ${fmt(w.walk.nodes)}개, 연결 ${fmt(w.walk.edges)}개` : '화면 자료에 없음(직선거리만)'; })()}</td></tr>
      <tr><td>버스 정류장</td><td>${(() => { const w = this.app.spotAnalyzer.walkMeta(); return w ? `${esc(w.stops.source)} · ${fmt(w.stops.count)}곳${w.sample ? ' · 가상 자료: 정류장별 노선 수는 정류장끼리 바꿔 붙인 값' : ''}` : '화면 자료에 없음'; })()}</td></tr>
      <tr><td>지하철 출입구</td><td>화면 자료의 출입구 위치 ${fmt(this.app.context.data.exits?.length)}곳</td></tr>
      ${this.#extraRows()}
      <tr><td>동네 시간대</td><td>부산시 생활인구 방문인구 ${esc(living?.period || '')} (${esc(living?.source || '')})</td></tr>
      <tr><td>요일</td><td>소상공인365 주요상권 유동인구 요일 비중(55곳)</td></tr>
      <tr><td>길·교통</td><td>행정동 화면 지표(보행로 경사·역까지 경사·역까지 거리·정류장·버스 노선·접근성 점수)</td></tr></table>
      <p class="sp-note">새로 만든 자료는 없습니다. 모두 지금 화면 자료(${this.app.units.isSample ? '가상 자료' : '실제 자료'})를 읽어 브라우저에서 계산합니다.</p>
      <p class="sp-note">${LIMIT_NOTE}</p>`;
    this.#showSources();
  }
  // '이 자리 어때요?' 실제 자료(data/processed/spot)로 계산할 때의 출처
  #openRealSources() {
    const M = this.app.spotAnalyzer.meta(),
      w = this.app.spotAnalyzer.walkMeta();
    this.#$('[data-source-body]').innerHTML = `<table><tr><th>자료</th><th>내용</th></tr>
      <tr><td>점포 위치·업종</td><td>${esc(M.store_source)} · ${esc(M.store_period)} · ${fmt(M.store_count)}개</td></tr>
      <tr><td>행정동 경계·구·군</td><td>${esc(M.boundary_source)}</td></tr>
      <tr><td>보행망</td><td>${w ? `${esc(w.walk.source)} · 노드 ${fmt(w.walk.nodes)}개, 연결 ${fmt(w.walk.edges)}개` : '없음(직선거리만)'}</td></tr>
      <tr><td>버스 정류장</td><td>${w ? `${esc(w.stops.source)} · ${fmt(w.stops.count)}곳` : '없음'}</td></tr>
      <tr><td>지하철 출입구</td><td>${esc(M.exits_source)} · ${fmt(M.exit_count)}곳</td></tr>
      ${this.#extraRows()}
      <tr><td>동네 시간대</td><td>${esc(M.living_source)} · ${esc(M.living_period)}</td></tr>
      <tr><td>동네 인구</td><td>${esc(M.population_source)} · ${esc(M.population_period)}</td></tr>
      <tr><td>요일·주요상권 경계</td><td>${esc(M.hotplace_source)}</td></tr></table>
      <p class="sp-note">'이 자리 어때요?' 전용 실제 자료(data/processed/spot, backend/build/spot_base.py)를 읽어 브라우저에서 계산합니다. ${this.app.units.isSample ? '지도 화면의 다른 수치는 아직 가상 자료입니다.' : ''}</p>
      <p class="sp-note">${LIMIT_NOTE}${LIMIT_NOTE_REAL_EXTRA}</p>`;
    this.#showSources();
  }
  // 자료·계산 방법 창 탭 채우기
  #showSources() {
    const body = this.#$('[data-source-body]'),
      src = body.innerHTML,
      R = this.#result,
      bare = html => html.replace(/^\s*<details[^>]*>\s*<summary>[\s\S]*?<\/summary>/, '').replace(/<\/details>\s*$/, '');
    if (R && !R.error) {
      const tabs = [
        ['calc', '이 자리 계산', bare(this.#why(R, this.#factors(R)))],
        ['method', '계산 방법', bare(this.#method(R))],
        [
          'src',
          '자료 출처·시점',
          `<p class="sp-note">자료 기준 시점: ${R.periods.map(([k, v]) => `${esc(k)} ${esc(v)}`).join(' · ')}. 시점이 서로 달라 지금 상태와 다를 수 있습니다.</p>${src}
          <p class="sp-note">공공데이터 기반 과거 관측 요약이며 영업 성과나 창업 성공을 예측·보장하지 않습니다. 같은 건물 안 점포는 같은 좌표로 기록되어 있고 층은 구분하지 않습니다.</p>`,
        ],
      ];
      body.innerHTML = `<div class="sp-stabs" role="group" aria-label="보기">${tabs.map(([k, l], i) => `<button type="button" data-stab="${k}" aria-pressed="${i === 0}">${l}</button>`).join('')}</div>
        ${tabs.map(([k, , h], i) => `<div class="sp-spane" data-spane="${k}"${i ? ' hidden' : ''}>${h}</div>`).join('')}`;
    }
    this.#$('[data-source-dialog]').showModal();
  }
  // 표시만 하는 자료(지도의 계단 점)의 출처 줄. 읽지 못했으면 '없음'.
  #extraRows() {
    const S = this.app.spotAnalyzer.stairsMeta();
    return `<tr><td>계단(표시만)</td><td>${S ? `${esc(S.source)} · ${esc(S.period)} · 부산 ${fmt(S.count)}곳(보행망 ${S.touch_m}m 안 ${fmt(S.on_walk)}곳) · ${esc(S.note)}` : '자료 없음(줄을 뺌)'}</td></tr>`;
  }
}
