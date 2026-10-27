import { esc } from '../core/dom.js';
import { Component } from '../core/Component.js';

/* '이 자리 어때요?' 화면(spot.html 의 위쪽 막대·오른쪽 패널·대화상자). 행정동 206곳 자료로 계산한다.
   기존 지도 화면(index.html)과 따로 떨어진 페이지라 기존 화면 상태는 읽지도 바꾸지도 않는다.
   조립은 SpotApp, 계산은 this.app.spotAnalyzer, 지도는 this.app.spotMap 이 맡는다. */

const fmt = n => (n == null || !Number.isFinite(n) ? '–' : Math.round(n).toLocaleString('ko-KR'));
const num = v => (Number.isInteger(v) ? fmt(v) : v.toFixed(1));
const fmtM = m => (m == null || !Number.isFinite(m) ? '–' : m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)}km` : `${Math.round(m)}m`);
// 시간대 6구간은 계산 쪽(SpotAnalyzer)이 갖고 있다. 부품끼리 import 하지 않고 this.app 으로 받는다.
const bandsOf = app => app.spotAnalyzer.bands();
const PIN =
  '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="10" r="2.5" fill="currentColor"/></svg>';
// 동네 정보에서 함께 보여 줄 팀 지표(행정동 화면 자료). 화면 자료에 없는 지표는 건너뛴다.
const DONG_KEYS = ['walk_slope', 'route_slope', 'station', 'stops', 'routes', 'access'];

/** 지도에서 고른 자리를 분석하는 화면(버튼·위쪽 막대·오른쪽 패널·대화상자). */
export class SpotPanel extends Component {
  #root = null;
  #q = { group: 'cafe', codes: null, radius: 500, mode: 'line', base: 'district', bands: null };
  #point = null;
  #result = null;
  #seq = 0;
  #draft = new Set();

  get open() {
    return !!this.#root;
  }

  /** 분석 화면을 그린다. SpotApp 이 지도와 상세 자료가 다 준비된 뒤 한 번 부른다.
   *  '이 자리 어때요?' 실제 자료(/data/spot/*)가 있는지 먼저 본다. */
  async show() {
    if (this.#root || !this.app.mapView.ready || !this.app.spotAnalyzer.ready) return;
    await this.app.spotAnalyzer.load();
    if (this.#root) return;
    this.#build();
    this.app.spotMap.enter((lng, lat) => {
      this.#point = { lng, lat };
      this.#analyze(true);
    });
    this.#renderControls();
    this.#renderGuide();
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
  /** 기존 지도 화면(index.html)으로 돌아간다. */
  hide() {
    location.assign('./');
  }
  /** 구·군 하나만 크게 본다(빈 값이면 부산 전체). 지도의 구·군 카드와 '부산 전체' 도구도 이것을 부른다. */
  setDistrict(gu) {
    if (!this.#root) return;
    this.#$('[data-gu]').value = gu || '';
    this.app.spotMap.pickDong(null);
    this.app.spotMap.setDistrict(gu);
    if (!this.#point) this.#renderGuide(gu);
  }
  /** 비슷한 자리 i 번째(0부터)로 지도를 옮기고 목록에서 강조한다. 지도의 보라색 점도 이것을 부른다. */
  showSimilar(i) {
    if (!this.#root) return;
    this.app.spotMap.goSimilar(i);
    this.#root.querySelectorAll('[data-sim-item]').forEach(li => li.classList.toggle('on', +li.dataset.simItem === i));
    this.#root.querySelector(`[data-sim-item="${i}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  /** 동네 하나를 고른다. 지도의 동네 이름표와 패널의 동 목록이 이것을 부른다. 고른 자리가 있으면 지운다. */
  pickDong(id) {
    if (!this.#root) return;
    const r = this.app.units.sources.dong.records.find(x => x.id === id);
    if (!r) return;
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
  #build() {
    const gus = this.app.spotMap.districts();
    const root = document.createElement('div');
    root.className = 'spot-ui';
    root.innerHTML = `
    <div class="sp-bar" role="toolbar" aria-label="이 자리 어때요? 지도 도구">
      <button type="button" class="sp-exit" data-exit>← 기존 화면으로</button>
      <div class="sp-title">${PIN}<span><b>이 자리 어때요?</b><small>지도에서 궁금한 자리를 누르세요</small></span></div>
      <label class="sp-gu"><span>구·군</span><select data-gu aria-label="구·군으로 묶어 보기"><option value="">부산 전체</option>${gus.map(g => `<option>${esc(g)}</option>`).join('')}</select></label>
    </div>
    <aside class="sp-panel" aria-label="분석 조건과 결과">
      <section class="sp-controls" aria-label="분석 조건">
        <div class="sp-row"><label class="sp-lbl" for="spGroup">업종</label><select id="spGroup" data-group></select><button type="button" class="sp-ghost" data-custom>소분류 직접 고르기</button></div>
        <p class="sp-sub" data-custom-note hidden></p>
        <div class="sp-row"><span class="sp-lbl">반경</span><div class="sp-seg" role="group" aria-label="분석 반경" data-radius><button type="button" data-v="300">300m</button><button type="button" data-v="500">500m</button><button type="button" data-v="1000">1km</button></div><input type="number" data-radius-in min="100" max="1500" step="50" aria-label="반경 직접 입력(m)"></div>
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
      <div class="sp-dhead"><h2>자료와 계산 방법</h2><button type="button" data-close>닫기</button></div>
      <div class="sp-sbody" data-source-body></div>
    </dialog>`;
    document.body.appendChild(root);
    this.#root = root;
    const $ = sel => this.#$(sel),
      changed = () => {
        this.#renderControls();
        if (this.#point) this.#analyze(false);
      };
    $('[data-exit]').onclick = () => this.hide();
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
    root.addEventListener('click', e => {
      if (e.target.closest('[data-source]')) this.#openSources();
      const gu = e.target.closest('[data-pick-gu]');
      if (gu) this.setDistrict(gu.dataset.pickGu);
      const dong = e.target.closest('[data-dong]');
      if (dong) this.pickDong(dong.dataset.dong);
      const rep = e.target.closest('[data-analyze-dong]');
      if (rep) {
        const r = this.app.units.sources.dong.records.find(x => x.id === rep.dataset.analyzeDong);
        if (r) (this.#point = { lng: r.lon, lat: r.lat }), this.#analyze(true);
      }
      if (e.target.closest('[data-clear]')) this.#clearPoint();
      if (e.target.closest('[data-similar]')) this.#findSimilar();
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
  #bands() {
    return this.#q.bands || this.#item()?.bands || [1, 2, 3, 4];
  }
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
  async #analyze(fly) {
    const s = ++this.#seq,
      box = this.#$('[data-result]'),
      busy = msg => (box.innerHTML = `<div class="sp-busy">${msg}</div>`);
    busy(this.#q.mode === 'walk' ? '주변 점포 자료를 읽고 길을 따라 거리를 계산하는 중…' : '주변 점포 자료를 읽고 계산하는 중…');
    const R = await this.app.spotAnalyzer.evaluate(
      { ...this.#point, group: this.#q.group, codes: this.#q.codes, radius: this.#q.radius, mode: this.#q.mode, base: this.#q.base, bands: this.#bands() },
      p => s === this.#seq && busy(`비교할 점포 자료를 읽는 중… ${p.loaded}/${p.total}개 동`),
    ).catch(() => ({ error: 'load', message: '점포 자료를 읽지 못했습니다. 다시 눌러주세요.' }));
    if (s !== this.#seq || !this.#root) return;
    this.#result = R;
    this.app.spotMap.drawSimilar([]);
    box.innerHTML = this.#resultView(R);
    this.#$('.sp-panel').scrollTop = 0;
    this.app.spotMap.draw(R);
    if (fly && !R.error) this.app.spotMap.focus(R.point.lng, R.point.lat, R.radius);
  }
  #clearPoint() {
    this.#point = this.#result = null;
    this.app.spotMap.drawSimilar([]);
    this.app.spotMap.draw(null);
    this.#renderGuide(this.#$('[data-gu]').value);
  }

  // ── 결과 화면 ──
  #renderGuide(gu = '') {
    const M = this.app.spotMap,
      box = this.#$('[data-result]'),
      recs = new Map(this.app.units.sources.dong.records.map(r => [r.id, r]));
    box.innerHTML = gu
      ? `<div class="sp-empty"><p class="sp-where">구·군 보기</p><h2>${esc(gu)}</h2>
          <p class="sp-note">행정동 ${M.dongsOf(gu).length}곳. 동 이름(여기 또는 지도의 동네 이름표)을 누르면 그 동네를 고릅니다. 지도에서 자리를 누르면 분석합니다.</p>
          <div class="sp-donglist">${M.dongsOf(gu).map(id => `<button type="button" data-dong="${id}">${esc(recs.get(id)?.name || id)}</button>`).join('')}</div>
          <button type="button" class="sp-ghost" data-pick-gu="">부산 전체 보기</button></div>`
      : `<div class="sp-empty"><h2>어디에 가게를 내볼까요?</h2>
          <ol><li>위에서 업종과 반경을 고르고</li><li>지도에서 후보 자리를 누르면</li><li>그 자리 주변 점포·경쟁·지하철과 동네 시간대 자료를 보여드립니다.</li></ol>
          <p class="sp-note">지도는 행정동 206곳을 구·군별로 묶어 보여 줍니다. 이름표는 확대 수준에 따라 <b>부산 카드 → 구·군 카드 → 동네 이름표</b>로 바뀌고(지금 단계는 지도 도구 +와 − 사이), 카드를 누르면 한 단계 다가갑니다. 동네 이름표를 누르면 그 동네를 고릅니다.</p>
          <h3>구·군 바로가기</h3><div class="sp-gulist">${M.districts().map(g => `<button type="button" data-pick-gu="${esc(g)}"><i style="background:${M.colorOf(g)}"></i>${esc(g)}<small>${M.dongsOf(g).length}개 동</small></button>`).join('')}</div></div>`;
  }
  // 고른 동네 안내: 구·군, 대표 지점으로 분석하기, 행정동 화면의 길·교통 지표
  #renderDong(r) {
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
  #popBlock(P) {
    if (!P) return '';
    const rank = P.p >= 50 ? '상위 ' + Math.max(1, Math.round(100 - P.p)) : '하위 ' + Math.max(1, Math.round(P.p));
    return `<h3>동네 인구 <small>주민등록 · ${esc(P.period)} · 동 단위</small></h3>
      <p class="sp-callout">${fmt(P.value)}명 — 부산 ${P.n}개 동 중 ${rank}% · ${esc(P.district)} ${P.districtN}개 동 중 ${P.districtRank}위</p>
      <p class="sp-note">사는 사람(주민등록) 수입니다. 낮에 있는 사람·손님 수와 다릅니다.</p>`;
  }
  // 비슷한 자리 찾기: 결과 화면 안에서 목록을 그리고 지도에 번호 점을 찍는다
  async #findSimilar() {
    const R = this.#result,
      box = this.#$('[data-similar-box]');
    if (!R || R.error || !box) return;
    const s = this.#seq;
    box.innerHTML = '<div class="sp-busy">부산 전체 점포 자료를 읽고 비슷한 자리를 찾는 중…</div>';
    const out = await this.app.spotAnalyzer.similar(R, {}, p => s === this.#seq && (box.innerHTML = `<div class="sp-busy">점포 자료를 읽는 중… ${p.loaded}/${p.total}개 동</div>`)).catch(() => null);
    if (s !== this.#seq || !this.#root) return;
    if (!out) return void (box.innerHTML = '<p class="sp-note warn">점포 자료를 읽지 못했습니다. 다시 눌러주세요.</p>');
    const B = out.base,
      names = { total: '점포 규모', routes: '버스 노선', exit: '지하철 출입구', visit: '동네 방문인구' };
    if (!out.items.length) return void (box.innerHTML = '<p class="sp-note">조건에 맞는 곳을 찾지 못했습니다(같은 업종이 이 자리보다 적은 곳이 없음).</p>');
    box.innerHTML = `<p class="sp-note">이 자리(직선 ${fmtM(R.radius)}): 점포 ${fmt(B.total)}곳 · 같은 업종 ${fmt(B.same)}곳${B.routes != null ? ` · 노선 ${fmt(B.routes)}개` : ''} · 출입구 ${fmtM(B.exit)}</p>
      <ol class="sp-simlist">${out.items
        .map(
          (it, i) => `<li data-sim-item="${i}"><button type="button" data-sim-go="${i}" title="지도에서 이 자리로 이동"><b>${i + 1}. ${esc(it.district)} ${esc(it.name)}</b><span>비슷함 ${it.similarity}%</span>
          <small>점포 ${fmt(it.total)}곳 · 같은 업종 <em>${fmt(it.same)}곳</em>${it.routes != null ? ` · 노선 ${fmt(it.routes)}개` : ''} · 출입구 ${fmtM(it.exit)}</small></button>
          <button type="button" class="sp-ghost sp-simrun" data-goto="${it.lng},${it.lat}">이 자리 분석</button></li>`,
        )
        .join('')}</ol>
      <p class="sp-note">이름을 누르면 지도에서 그 자리로 이동하고, <b>이 자리 분석</b>을 누르면 같은 조건으로 분석합니다(지도의 보라색 점을 눌러도 이동). 비교 지표: ${out.feats.map(f => names[f]).join('·')}(부산 점포가 있는 100m 칸 ${fmt(out.n)}개 안 순위로 바꿔 같은 비중으로 비교). '비슷함'은 그 순위 차이를 100에서 뺀 값이며, 거리는 모두 직선입니다. 같은 업종은 이 자리보다 10% 이상(10곳 미만이면 1곳 이상) 적은 곳만 고르고, 이 자리에서 1km 안과 서로 700m 안은 뺐습니다.</p>`;
    this.app.spotMap.drawSimilar(out.items);
  }
  // 경쟁 여유 보조 지표: 동네 방문인구 대비 같은 업종 점포(동 단위)
  #demandBlock(R) {
    const D = R.demand;
    if (!D) return '';
    const side = D.p >= 50 ? `적은 쪽 ${Math.max(1, Math.round(100 - D.p))}%` : `많은 쪽 ${Math.max(1, Math.round(D.p))}%`;
    return `<p class="sp-callout"><b>수요 대비 같은 업종</b> ${esc(R.dong.name)}: 방문인구(시간당 평균 ${fmt(D.visit)}명) 1만 명당 ${D.value.toFixed(1)}곳(동 안 ${fmt(D.same)}곳) — 부산 ${D.n}개 동 중 ${side}. 동 단위 값이라 반경 안 값과 다를 수 있습니다.</p>`;
  }
  #grade(title, a, unitText) {
    if (!a) return '';
    if (a.hold) return `<div class="sp-grade"><div class="sp-lv hold">보류</div><div><b>${title}</b><p>${unitText}</p><p class="sp-cmp warn">${esc(a.note)}</p></div></div>`;
    // 백분위 숫자를 앞에, 등급 이름은 보조로. 색은 값의 크기만 나타낸다(좋고 나쁨 아님).
    const cls = a.kind === 'total' ? 'size' : `l${a.level}`,
      cell = a.unit === 'cell',
      who = cell ? '칸' : '자리';
    const word = a.kind === 'same' ? `동종 점포가 이보다 많은 ${who} ${Math.round(a.p)}%` : a.kind === 'total' ? `주변 점포가 이보다 적은 ${who} ${Math.round(a.p)}%` : a.kind === 'bus' ? `노선이 이보다 적은 ${who} ${Math.round(a.p)}%` : `출입구가 이보다 먼 ${who} ${Math.round(a.p)}%`;
    const pop = cell
      ? `${esc(a.baseLabel)}에서 점포가 있는 100m 칸 ${fmt(a.n)}개${a.sample < a.n ? `(표본 ${fmt(a.sample)}개)` : ''}의 가운데와 비교`
      : `${esc(a.baseLabel)}의 같은 업종 기존 점포 ${fmt(a.n)}곳${a.sample < a.n ? `(표본 ${fmt(a.sample)}곳)` : ''} 자리와 비교`;
    const edge = a.nearEdge ? `<p class="sp-cmp warn">등급 경계 근처입니다${a.margin ? `(표본 오차 약 ±${Math.max(1, Math.round(a.margin))}점)` : ''}. 반경·위치·비교 기준을 조금만 바꿔도 한 단계 달라질 수 있습니다.</p>` : '';
    return `<div class="sp-grade"><div class="sp-lv ${cls}"><strong>${Math.round(a.p)}</strong><small>백분위</small><em>${esc(a.levelName)}</em></div>
      <div><b>${title}</b><p>${unitText}</p><p class="sp-cmp">${pop} · ${word} · 중앙값 ${a.kind === 'exit' ? fmtM(a.median) : a.kind === 'bus' ? fmt(a.median) + '개 노선' : fmt(a.median) + '곳'}</p>
      ${a.note ? `<p class="sp-cmp warn">${esc(a.note)}</p>` : ''}${edge}</div></div>`;
  }
  #bars(rows, total, highlight) {
    const top = rows.slice(0, 8),
      max = top[0]?.[1] || 1;
    return `<div class="sp-bars">${top.map(([k, v]) => `<div class="sp-barrow ${highlight.has(k) ? 'same' : ''}"><span>${esc(k)}</span><div class="track"><div class="fill" style="width:${(v / max) * 100}%"></div></div><span class="v">${fmt(v)} · ${Math.round((v / total) * 100)}%</span></div>`).join('')}</div>`;
  }
  #chart(values, names, on, fmtV) {
    const max = Math.max(...values, 1e-9);
    return `<div class="sp-chart" style="grid-template-columns:repeat(${values.length},1fr)">${values.map((v, i) => `<div class="col ${on.includes(i) ? 'on' : ''}"><span>${fmtV(v)}</span><div class="b" style="height:${Math.max(3, (v / max) * 82)}%"></div>${names[i]}</div>`).join('')}</div>`;
  }
  #dongBlock(R) {
    const metrics = this.app.units.sources.dong.metrics,
      recs = this.app.units.sources.dong.records,
      v = R.dongValues;
    if (!v) return '';
    const rows = DONG_KEYS.map(k => metrics.find(m => m.key === k))
      .filter(m => m && Number.isFinite(v[m.key]))
      .map(m => {
        const all = recs.map(r => r.values[m.key]).filter(Number.isFinite).sort((a, b) => a - b),
          median = all[Math.floor(all.length / 2)];
        return `<li><span>${esc(m.label)}</span><b>${num(v[m.key])}${esc(m.unit)}</b><em>부산 보통 ${num(median)}${esc(m.unit)}</em></li>`;
      });
    return rows.length
      ? `<h3>이 동네의 길·교통 <small>${esc(R.dong.name)} · 행정동 화면 자료(동 단위)</small></h3><ul class="sp-facts">${rows.join('')}</ul>
         <p class="sp-note">행정동 화면의 지표를 그대로 옮겨 적었습니다(이 자리 값이 아니라 동네 전체 값). '보통'은 206개 동의 중앙값입니다.</p>`
      : '';
  }
  #resultView(R) {
    if (R.error) return `<div class="sp-empty"><h2>분석할 수 없는 자리</h2><p>${esc(R.message)}</p></div>`;
    const inds = this.app.spotAnalyzer.industries(),
      codes = new Set(R.industry.codes),
      large = new Set(inds.filter(i => codes.has(i.code)).map(i => i.large_name)),
      medium = new Set(inds.filter(i => codes.has(i.code)).map(i => i.medium_name)),
      a = R.activity,
      L = R.living,
      W = R.weekday,
      A = this.app.spotAnalyzer,
      sample = !A.real && this.app.units.isSample,
      mixed = A.real && this.app.units.isSample,
      modeText = R.mode === 'walk' ? '길 따라 걷는 시간(오르막 포함)' : '직선거리';
    const visBands = L?.visit ? bandsOf(this.app).map(b => L.visit.slice(b.from, b.to).reduce((s, x) => s + x, 0) / (b.to - b.from)) : null;
    return `
      ${sample ? '<p class="sp-sample">가상 자료로 계산한 값입니다. 점포 위치와 수치는 실제가 아닙니다.</p>' : ''}
      ${mixed ? `<p class="sp-real">실제 자료로 계산한 값입니다(점포 ${esc(A.meta().store_period)} · 생활인구 ${esc(A.meta().living_period)}). 지도 화면의 다른 수치(맨 위 띠)는 아직 가상 자료입니다.</p>` : ''}
      ${R.modeNote ? `<p class="sp-note warn">${esc(R.modeNote)}</p>` : ''}
      <div class="sp-place"><p class="sp-where">${esc(R.dong.district)} · 선택 지점 ${R.point.lat.toFixed(5)}, ${R.point.lng.toFixed(5)}</p><h2>${esc(R.dong.name)} 주변 ${fmtM(R.radius)}</h2>${R.mode === 'walk' && R.climbRule ? `<p class="sp-note">평지 ${fmtM(R.radius)} = 약 ${Math.round(R.radiusMin)}분, 오르막 ${R.climbRule.climbMPerMin}m 마다 1분 더(평지 시속 ${R.climbRule.speedKmh}km, 성인 남성 기준)</p>` : ''}</div>
      <div class="sp-tags"><span class="on">${esc(R.industry.label)}</span><span>${modeText}</span><span>${esc(R.typeLabel)}</span>${R.mode === 'walk' && R.snap > 30 ? `<span>보행망까지 ${fmtM(R.snap)}</span>` : ''}${R.area ? `<span class="on">주요상권 · ${esc(R.area.name)}</span>` : ''}</div>
      <div class="sp-kpis">
        <div><span>반경 안 전체 점포</span><strong>${fmt(R.counts.total)}<small>곳</small></strong><em>${R.mode === 'walk' ? '길 따라 걸어서 닿는 범위' : `1㎢당 ${fmt(R.counts.density)}곳`}</em></div>
        <div><span>같은 업종 점포</span><strong>${fmt(R.counts.same)}<small>곳</small></strong><em>전체의 ${R.counts.total ? ((R.counts.same / R.counts.total) * 100).toFixed(1) : 0}%</em></div>
        <div><span>가장 가까운 같은 업종</span><strong>${R.nearestSame ? fmtM(R.nearestSame.d) : '3km 밖'}</strong><em>${R.nearestSame ? esc(R.nearestSame.name) + (R.nearestSame.line ? ' · 직선(보행 1.5km 밖)' : '') : '–'}</em></div>
        ${R.stop !== undefined && this.app.spotAnalyzer.walkMeta() ? `<div><span>가장 가까운 버스 정류장</span><strong>${R.stop ? fmtM(R.stop.d) : '–'}</strong><em>${R.stop ? esc(R.stop.name) + ` · 노선 ${R.stop.routes}개${R.stop.kind ? ` · ${esc(R.stop.kind)} 정류소` : ''}` : '1.5km 안 없음'}</em></div>` : ''}
        <div><span>가장 가까운 지하철 출입구</span><strong>${R.exit ? fmtM(R.exit.d) : '–'}</strong><em>${R.exit ? esc(R.exit.name) + `역 · 직선 · 반경 안 출입구 ${R.exitsInRange}곳` : '자료 없음'}</em></div>
      </div>
      <h3>이 자리의 위치 <small>기준: ${R.base === 'busan' ? '부산 전체' : R.base === 'district' ? esc(R.dong.district) : '같은 입지 유형'} · ${modeText}</small></h3>
      <div class="sp-grades">
        ${this.#grade('경쟁 여유', R.axes.competition, `반경 ${fmtM(R.radius)} 안 같은 업종 ${fmt(R.counts.same)}곳`)}
        ${this.#grade('주변 상권 규모', R.axes.size, `반경 ${fmtM(R.radius)} 안 점포 ${fmt(R.counts.total)}곳 (좋고 나쁨이 아니라 크기)`)}
        ${this.#grade('버스 접근', R.axes.bus, `${R.mode === 'walk' ? '걸어서' : '직선'} ${fmtM(R.busReach)} 안 정류장을 지나는 노선 ${fmt(R.routesNear)}개${R.stop ? ` · 가장 가까운 정류장 ${esc(R.stop.name)} ${fmtM(R.stop.d)}` : ''}`)}
        ${this.#grade('지하철 접근', R.axes.exit, R.exit ? `가장 가까운 ${esc(R.exit.name)}역 출입구까지 직선 ${fmtM(R.exit.d)}` : '')}
      </div>
      ${R.counts.unconnected ? `<p class="sp-note">보행망에 붙일 수 없는 점포 ${fmt(R.counts.unconnected)}곳은 보행 거리 계산에서 뺐습니다.</p>` : ''}
      ${this.#demandBlock(R)}
      <h3>비슷한 자리 <small>부산 전체 · 주변 환경은 비슷하고 같은 업종은 더 적은 곳</small></h3>
      <div class="sp-similar" data-similar-box><button type="button" class="sp-ghost" data-similar>비슷한 자리 찾기</button>
        <p class="sp-note">반경 안 점포 규모·걸어서 400m 안 버스 노선·지하철 출입구 거리·동네 방문인구가 이 자리와 비슷한 곳을 찾습니다. 좋은 자리라는 뜻이 아니라 비교해 볼 후보입니다.</p></div>
      <p class="sp-note">백분위는 비교 집단 안에서의 상대 위치입니다. 경쟁 여유는 같은 업종 점포 자리와, 규모·버스·지하철은 점포가 있는 100m 칸과 비교합니다. 동종 점포가 적다는 것은 수요가 있다는 뜻이 아닙니다.</p>
      <h3>반경 안 업종 구성 <small>대분류 · 상위 8개</small></h3>
      ${R.counts.total ? this.#bars(R.byLarge, R.counts.total, large) : '<p class="sp-note">반경 안에 점포가 없습니다.</p>'}
      ${R.counts.total ? `<h3>세부 업종 <small>중분류 · 고른 업종이 속한 칸은 주황</small></h3>${this.#bars(R.byMedium, R.counts.total, medium)}` : ''}
      <h3>가까운 같은 업종 점포 <small>최대 8곳</small></h3>
      <ul class="sp-comp">${R.sameList.length ? R.sameList.map(s => `<li>${esc(s.name || '(이름 없음)')} <span>${esc(s.industry)} · ${fmtM(s.d)}</span></li>`).join('') : '<li><span>반경 안에 같은 업종 점포가 없습니다.</span></li>'}</ul>
      <h3>동네 시간대 <small>${esc(R.dong.name)} · 방문인구 · 동 단위</small></h3>
      ${a ? `<p class="sp-callout">고른 영업 시간대 방문인구 시간당 <b>${fmt(a.value)}명</b> — 부산 ${a.n}개 동 중 ${a.p >= 50 ? '상위 ' + Math.max(1, Math.round(100 - a.p)) : '하위 ' + Math.max(1, Math.round(a.p))}% · ${esc(R.dong.district)} ${a.districtN}개 동 중 ${a.districtRank}위</p>` : '<p class="sp-note">영업 시간대를 하나 이상 고르면 방문인구를 계산합니다.</p>'}
      ${visBands ? `<p class="sp-note"><b>방문인구</b> 시간당 평균(명) · 진한 막대가 고른 영업 시간대</p>${this.#chart(visBands, bandsOf(this.app).map(b => b.label), R.bands, v => fmt(v))}` : ''}
      <h3>요일 패턴 <small>${W ? esc(R.area.name) + ' · 소상공인365 ' + esc(W.period || '') : '주요상권 밖'}</small></h3>
      ${W?.days ? `${this.#chart(W.days, ['월', '화', '수', '목', '금', '토', '일'], [5, 6], v => v.toFixed(1) + '%')}<p class="sp-note">주중 ${W.weekday}% · 주말 ${W.weekend}% · 하루 평균 유동인구 ${fmt(W.day_avg)}명. 주요상권 55곳만 요일 자료가 있습니다.</p>`
        : '<p class="sp-note">주중·주말 구분 자료는 주요상권 55곳에만 있습니다. 이 자리는 주요상권 밖이라 표시하지 않습니다(다른 상권의 비율을 옮겨 쓰지 않음).</p>'}
      ${this.#popBlock(R.population && { ...R.population, district: R.dong.district })}
      ${this.#dongBlock(R)}
      <details class="sp-method"><summary>계산 방식 보기</summary><ul>
        <li>반경 안 점포: 상가(상권)정보 점포 위치 기준. ${R.mode === 'walk' ? '선택 지점과 점포를 가장 가까운 길에 붙인 뒤 OSM 보행망을 따라 잰 최단거리(붙는 거리 포함, 오르막은 걷는 시간이 같은 평지 거리로 바꿔 더함, 계단·신호 대기 미반영).' : '선택 지점에서 직선거리.'}</li>
        <li>버스 접근: 400m 안(보행 모드는 길 따라) 정류장을 지나는 서로 다른 노선 수(부산버스정보 정류소·노선). 지하철 출입구는 두 모드 모두 직선거리.</li>
        <li>비교 집단: 경쟁 여유는 같은 업종 기존 점포 자리, 규모·버스·지하철은 점포가 1곳이라도 있는 100m 칸의 가운데(점포가 몰린 곳이 표를 독차지하지 않게). 같은 반경·같은 거리 방식으로 다시 잼.</li>
        <li>등급: 비교 집단 안 백분위(같은 값은 절반)를 20점마다 5단계로 나눔. 비교 집단이 30개 미만이면 부산 전체로 올리고, 부산 전체도 15개 미만이면 보류. 표본은 직선 600·보행 250까지 일정 간격으로 뽑음(백분위 오차 약 ±2~3점). 등급 경계가 오차 안이면 '경계 근처'라고 적음.</li>
        <li>수요 대비 같은 업종: 동 안 같은 업종 점포 수 ÷ 동 시간당 평균 방문인구 × 1만(동 단위, 206개 동 백분위).</li>
        <li>입지 유형: 주요상권 55곳 경계 안 → 주요상권, 아니면 지하철 출입구 직선 500m 안 → 역세권, 그 외.</li>
        <li>동네 시간대: 행정동 방문인구(통신사 기지국 신호)의 시간대별 값. 6개 구간은 소상공인365와 같은 구분.</li></ul></details>
      <p class="sp-note sp-periods">자료 기준 시점: ${R.periods.map(([k, v]) => `${esc(k)} ${esc(v)}`).join(' · ')}. 시점이 서로 달라 지금 상태와 다를 수 있습니다.</p>
      <p class="sp-notice">공공데이터 기반 과거 관측 요약이며 영업 성과나 창업 성공을 예측·보장하지 않습니다. 같은 건물 안 점포는 같은 좌표로 기록되어 있고 층은 구분하지 않습니다. <button type="button" class="sp-link" data-source>자료와 계산 방법</button></p>
      <button type="button" class="sp-ghost sp-clear" data-clear>고른 자리 지우기</button>`;
  }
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
      <tr><td>동네 시간대</td><td>부산시 생활인구 방문인구 ${esc(living?.period || '')} (${esc(living?.source || '')})</td></tr>
      <tr><td>요일</td><td>소상공인365 주요상권 유동인구 요일 비중(55곳)</td></tr>
      <tr><td>길·교통</td><td>행정동 화면 지표(보행로 경사·역까지 경사·역까지 거리·정류장·버스 노선·접근성 점수)</td></tr></table>
      <p class="sp-note">새로 만든 자료는 없습니다. 모두 지금 화면 자료(${this.app.units.isSample ? '가상 자료' : '실제 자료'})를 읽어 브라우저에서 계산합니다.</p>
      <p class="sp-note">한계: 보행 거리는 오르막을 반영하지만(성인 남성 기준) 계단·신호 대기는 반영하지 않습니다. 점포 좌표는 주소를 좌표로 바꾼 값이라 같은 건물 점포가 한 점에 모이고 층은 구분하지 않습니다. 주중·주말 구분은 주요상권 55곳만 있습니다. 등급은 상대 위치이며 창업 성과와의 관계는 검증하지 않았습니다.</p>`;
    this.#$('[data-source-dialog]').showModal();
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
      <tr><td>동네 시간대</td><td>${esc(M.living_source)} · ${esc(M.living_period)}</td></tr>
      <tr><td>동네 인구</td><td>${esc(M.population_source)} · ${esc(M.population_period)}</td></tr>
      <tr><td>요일·주요상권 경계</td><td>${esc(M.hotplace_source)}</td></tr></table>
      <p class="sp-note">'이 자리 어때요?' 전용 실제 자료(data/processed/spot, backend/build/spot_base.py)를 읽어 브라우저에서 계산합니다. ${this.app.units.isSample ? '지도 화면의 다른 수치는 아직 가상 자료입니다.' : ''}</p>
      <p class="sp-note">한계: 보행 거리는 오르막을 반영하지만(성인 남성 기준) 계단·신호 대기는 반영하지 않습니다. 점포 좌표는 주소를 좌표로 바꾼 값이라 같은 건물 점포가 한 점에 모이고 층은 구분하지 않습니다. 주중·주말 구분은 주요상권 55곳만 있습니다. 등급은 상대 위치이며 창업 성과와의 관계는 검증하지 않았습니다. 자료마다 기준 시점이 다릅니다.</p>`;
    this.#$('[data-source-dialog]').showModal();
  }
}
