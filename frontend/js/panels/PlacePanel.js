import { $, esc, fmt } from '../core/dom.js';
import { Component } from '../core/Component.js';

function monthlyTransitChart(station) {
  const months = [...station.months].sort((a, b) => a.period.localeCompare(b.period));
  if (!months.length) return '<p class="hint">월별 자료가 없습니다.</p>';
  const width = 360,
    height = 240,
    left = 57,
    right = 18,
    top = 25,
    bottom = 43;
  const ceiling = Math.max(1, ...months.flatMap(m => [m.board.daily_mean, m.alight.daily_mean]));
  const step = 10 ** Math.floor(Math.log10(ceiling));
  const max = Math.ceil(ceiling / step) * step;
  const x = i => left + (width - left - right) * (months.length === 1 ? 0.5 : i / (months.length - 1));
  const y = n => height - bottom - (n / max) * (height - top - bottom);
  const grid = Array.from(
    {
      length: 5,
    },
    (_, i) => {
      const n = (max * i) / 4;
      return `<line x1="${left}" x2="${width - right}" y1="${y(n)}" y2="${y(n)}" class="monthly-grid"/><text x="${left - 7}" y="${y(n) + 4}" text-anchor="end">${fmt(Math.round(n))}</text>`;
    },
  ).join('');
  const lines = ['board', 'alight']
    .map(
      kind =>
        `<polyline class="monthly-line ${kind}" points="${months.map((m, i) => `${x(i)},${y(m[kind].daily_mean)}`).join(' ')}"/>`,
    )
    .join('');
  const points = months
    .map((m, i) => {
      const label = `${m.period} · 승차 ${fmt(m.board.daily_mean)}건/일 · 하차 ${fmt(m.alight.daily_mean)}건/일`;
      const showLabel = i === 0 || i === months.length - 1 || i % Math.ceil(months.length / 5) === 0;
      return `<g tabindex="0" class="monthly-point" data-month-label="${esc(label)}" aria-label="${esc(label)}"><title>${esc(label)}</title><rect x="${x(i) - 10}" y="${top}" width="20" height="${height - top - bottom}" fill="transparent"/><circle class="board" cx="${x(i)}" cy="${y(m.board.daily_mean)}" r="3"/><circle class="alight" cx="${x(i)}" cy="${y(m.alight.daily_mean)}" r="3"/>${showLabel ? `<text x="${x(i)}" y="${height - bottom + 20}" text-anchor="middle">${esc(m.period.slice(2))}</text>` : ''}</g>`;
    })
    .join('');
  return `<div class="monthly-transit"><div class="monthly-legend"><span><i class="board"></i>승차</span><span><i class="alight"></i>하차</span></div><svg viewBox="0 0 ${width} ${height}" aria-label="${esc(station.name)} 월별 일 평균 승차·하차 추이"><text x="${left}" y="14">건/일</text>${grid}${lines}${points}</svg><p class="hint monthly-value" aria-live="polite">점에 마우스를 올리거나 선택해 값을 확인하세요.</p></div>`;
}

function hourlyTransitChart(values, hours, kind) {
  if (!values.some(Number.isFinite)) return '<p class="hint">시간대별 자료가 없습니다.</p>';
  const width = 360,
    height = 235,
    left = 52,
    right = 18,
    top = 25,
    bottom = 40;
  const max = Math.max(1, ...values.filter(Number.isFinite));
  const ceiling = 10 ** Math.floor(Math.log10(max)),
    limit = Math.ceil(max / ceiling) * ceiling;
  const plotWidth = width - left - right,
    plotHeight = height - top - bottom;
  const x = i => left + plotWidth * (values.length === 1 ? 0.5 : i / (values.length - 1));
  const y = n => height - bottom - (n / limit) * plotHeight;
  const label = kind === 'board' ? '승차' : '하차';
  const grid = Array.from(
    {
      length: 5,
    },
    (_, i) => {
      const n = (limit * i) / 4;
      return `<line class="monthly-grid" x1="${left}" x2="${width - right}" y1="${y(n)}" y2="${y(n)}"/><text x="${left - 6}" y="${y(n) + 4}" text-anchor="end">${fmt(n)}</text>`;
    },
  ).join('');
  // 결측 구간을 선으로 연결하지 않는다. 실제 0은 바닥의 점으로 유지한다.
  const path = values
    .map((n, i) => (Number.isFinite(n) ? `${i && Number.isFinite(values[i - 1]) ? 'L' : 'M'}${x(i)},${y(n)}` : ''))
    .join(' ');
  const points = values
    .map((n, i) => {
      const time = String(hours[i] ?? i),
        description = `${time} · ${label} ${Number.isFinite(n) ? fmt(n) + '건/일' : '미제공'}`;
      const half = plotWidth / Math.max(1, values.length - 1) / 2;
      const tick = i === 0 || i === values.length - 1 || i % 4 === 0;
      return `<g class="monthly-point" tabindex="0" data-hour-label="${esc(description)}" aria-label="${esc(description)}"><title>${esc(description)}</title><rect x="${x(i) - half}" y="${top}" width="${half * 2}" height="${plotHeight}" fill="transparent"/>${Number.isFinite(n) ? `<circle class="${kind}" cx="${x(i)}" cy="${y(n)}" r="3"/>` : ''}${tick ? `<text x="${x(i)}" y="${height - 17}" text-anchor="middle">${esc(time.split(/[시:~\-]/)[0])}</text>` : ''}</g>`;
    })
    .join('');
  return `<div class="monthly-transit hourly-transit"><div class="monthly-legend"><span><i class="${kind}"></i>시간대별 ${label}</span></div><svg viewBox="0 0 ${width} ${height}" aria-label="시간대별 일 평균 ${label} 선그래프"><text x="${left}" y="14">건/일</text>${grid}<path class="monthly-line ${kind}" d="${path}"/>${points}<text x="${width - right}" y="${height - 2}" text-anchor="end">시</text></svg><p class="monthly-value" aria-live="polite">그래프에 마우스를 올리거나 점을 선택하면 수치가 표시됩니다.</p></div>`;
}

/** 주요상권 정보 묶음: 업종·유동인구·주변 인구·도시철도·걸친 동네. */
export class PlacePanel extends Component {
  /* 우리 자료: 상권이 걸친 행정동의 경사·교통 접근·방문인구. 상권 값으로 나누거나 합치지 않는다. */
  #spanPick = null;
  /* ── 주요상권 화면 ── */
  /* 도시철도: prototype 의 상권 정보 패널에서 그대로 가져왔다. 상권 이름과 같은 이름의 역을 잇는다. */
  #relatedStations(id) {
    const name = (this.app.context.hotplace(id)?.name || '').split('역')[0].replace(/[·\s]/g, '');
    return this.app.context.hotplaces()?.transit.stations.filter(t => t.name.replace(/[·\s]/g, '') === name) || [];
  }
  #renderTransit() {
    const T = this.app.context.hotplaces()?.transit;
    if (!T) return;
    const t = T.stations.find(x => x.code === $('transitStation').value);
    if (!t) {
      $('transitChart').innerHTML = '<p class="hint">역을 선택하면 이용 추이를 볼 수 있습니다.</p>';
      return;
    }
    const m = t.months.find(x => x.period === $('transitMonth').value),
      kind = $('transitKind').value,
      v = m[kind];
    $('transitChart').innerHTML =
      `<p class="context-number">${fmt(v.daily_mean)}<small>건/일 · ${kind === 'board' ? '승차' : '하차'}</small></p><p class="hint">${m.days}일 관측 · 평일 <strong>${fmt(v.day_types.weekday.daily_mean)}</strong> / 주말 <strong>${fmt(v.day_types.weekend.daily_mean)}</strong>건/일</p>${hourlyTransitChart(v.hourly_daily_mean, T.hours, kind)}<p class="hint">시간대별 일 평균 · ${esc(T.meta.weekend_definition)}</p><details><summary>월별 일 평균 보기</summary>${monthlyTransitChart(t)}</details><p class="hint">${esc(T.meta.transfer_note)}<br><a href="${T.meta.source_url}" target="_blank" rel="noopener">부산교통공사 원문</a></p>`;
    const chart = $('transitChart');
    const showValue = event => {
      const point = event.target.closest('[data-month-label], [data-hour-label]');
      if (!point) return;
      const group = point.closest('.monthly-transit');
      group.querySelector('.monthly-value').textContent = point.dataset.hourLabel || point.dataset.monthLabel;
      group.querySelectorAll('.is-active').forEach(node => node.classList.remove('is-active'));
      point.classList.add('is-active');
    };
    chart.onpointerover = showValue;
    chart.onclick = showValue;
    if (chart.transitFocusHandler) chart.removeEventListener('focusin', chart.transitFocusHandler);
    chart.transitFocusHandler = showValue;
    chart.addEventListener('focusin', showValue);
  }
  // 상권 정보 패널. 칸과 문구는 prototype 의 상권 정보 패널을 따르고, 업종 표와 유동인구 시간대는 소상공인365 화면 표시값이다.
  render() {
    const H = this.app.context.hotplaces(),
      p = this.app.context.hotplace(this.state.selected);
    if (!p) return;
    const code = this.app.context.industryChoice.startsWith('sbz:') ? this.app.context.industryChoice.slice(4) : null,
      name = code ? H.industries.find(i => i.code === code)?.name || '선택 업종' : '전체';
    const countOf = x => (code ? x.counts[code] || 0 : x.total),
      count = countOf(p),
      rank = 1 + H.places.filter(x => countOf(x) > count).length;
    const top = Object.entries(p.counts)
      .sort((x, y) => y[1] - x[1])
      .slice(0, 5);
    $('placeShops').innerHTML =
      `<section class="context-section"><h2>업종별 업소</h2><p class="context-number">${fmt(count)}<small>개 · ${esc(name)}</small></p><p class="hint">공식 상가 자료 · ${esc(H.meta.store_period)} · 수집 ${H.places.length}개 상권 중 ${rank}위</p><ol class="compact-list numbered-list">${top.map(([c, n], index) => `<li><span class="list-number">${index + 1}.</span><span>${esc(H.store_industries[c] || c)}</span><b>${fmt(n)}개</b></li>`).join('')}</ol><details class="hint"><summary>업소 집계 기준</summary><p>공식 상가 CSV를 상권 경계 안에서 집계했습니다. 소상공인365와 모집단·분류·경계가 달라 업소 수가 다를 수 있습니다. 순위는 업소 수 기준이며 창업 추천 순위가 아닙니다.</p></details></section>
    <section class="context-section hot-section">${this.app.dongPanel.hotIndustryHTML(p.industries)}</section>`;
    const pop = p.population,
      ageMax = Math.max(1, ...Object.values(pop.values.all.age_bands).filter(Number.isFinite));
    $('placePeople').innerHTML =
      `<section class="context-section"><h2>주변 행정동 인구</h2><p>${esc(pop.name)} · ${esc(H.meta.population_period)}</p><p class="context-number">${fmt(pop.values.all.total)}<small>명</small></p><p class="hint">대표 행정동 전체 주민등록 인구</p><div class="age-chart">${Object.entries(
        pop.values.all.age_bands,
      )
        .map(
          ([band, n]) =>
            `<div class="${n === ageMax ? 'age-peak' : ''}"><span>${esc(band)}</span><span class="age-track"><i style="width:${Number.isFinite(n) ? (n / ageMax) * 100 : 0}%"></i></span><b>${Number.isFinite(n) ? fmt(n) : '미제공'}</b></div>`,
        )
        .join(
          '',
        )}</div><p class="hint">막대 길이: 최다 연령대 인원 기준</p><p class="hint">남 ${fmt(pop.values.male.total)}명 · 여 ${fmt(pop.values.female.total)}명<br><a href="${esc(H.meta.population_source)}" target="_blank" rel="noopener">행정안전부 원문</a></p></section>`;
    const stations = this.#relatedStations(this.state.selected);
    $('placeStations').innerHTML = `<section class="context-section"><h2>연결된 도시철도역</h2>${
      stations.length
        ? stations
            .map(t => {
              const m = t.months.at(-1);
              return `<p>${esc(t.name)} · 역번호 ${t.code}<br>${esc(m.period.replace('-', '.'))} 일 평균 승차 <strong class="context-emphasis">${fmt(m.board.daily_mean)}건</strong> / 하차 <strong class="context-emphasis">${fmt(m.alight.daily_mean)}건</strong></p>`;
            })
            .join('')
        : '<p class="hint">연결된 역이 없습니다. 아래에서 역을 선택하세요.</p>'
    }<details class="hint"><summary>역 연결·이용건수 기준</summary><p>상권명과 같은 이름의 역을 연결합니다. 가까운 역이나 상권 내부 역이라는 뜻은 아닙니다. 승하차는 고유 방문자가 아닌 이용건수입니다.</p></details></section>`;
    $('transitStation').value = stations[0]?.code || '';
    this.#renderTransit();
    const f = p.floating;
    $('placeFloat').innerHTML = this.app.dongPanel.hotFloatingHTML(H, f) + `<p class="hint">${esc(H.meta.note)}</p>`;
    this.#renderSpanned();
    $('groupPlaceShopsSub').textContent = `업소 ${fmt(count)}개 · ${name === '전체' ? '전체 업종' : name}`;
    $('groupPlaceFloatSub').textContent = f ? `일 평균 ${fmt(f.day_avg)}명 · ${f.period}` : '자료 없음';
    $('groupPlacePeopleSub').textContent = `${pop.name.split(' ').at(-1)} ${fmt(pop.values.all.total)}명`;
    $('groupPlaceTransitSub').textContent = stations.length
      ? stations.map(t => t.name).join(', ')
      : '이름이 같은 역 없음';
  }
  // [상권 id, 고른 동네 id]
  #renderSpanned() {
    const p = this.app.context.hotplace(this.state.selected);
    if (!p) return;
    const dongs = this.app.units.sources.dong.records,
      metrics = this.app.units.sources.dong.metrics,
      n = dongs.length,
      one = this.app.living.one;
    const pick =
      (this.#spanPick?.[0] === p.id && p.dongs.find(d => d.id === this.#spanPick[1])) ||
      p.dongs.find(d => d.main) ||
      p.dongs[0];
    const a = this.app.context.area(pick.id),
      r = dongs.find(x => x.id === pick.id),
      dongName = id => this.app.context.area(id)?.name || id;
    const chooser =
      p.dongs.length > 1
        ? `<div class="span-dongs" role="group" aria-label="걸친 동네 고르기">${p.dongs.map(d => `<button type="button" data-span="${d.id}" aria-pressed="${d.id === pick.id}"><b>${esc(dongName(d.id))}</b><small>${this.app.dongPanel.hotOne(d.share)}%${d.main ? ' · 주된 동' : ''}</small></button>`).join('')}</div>`
        : '';
    const fact = key => {
      const m = metrics.find(x => x.key === key),
        v = r?.values[key],
        rank = this.app.stats.rank(dongs, key, v);
      return `<li><span>${esc(m.label)}</span><b>${v == null ? '자료 없음' : fmt(v) + m.unit}</b><em>${rank == null ? '' : n + '곳 중 ' + rank + '위'}</em></li>`;
    };
    const c = a?.access_score,
      score = c?.score;
    const access = score
      ? `<div class="access-pair">${[
          ['on', '경사 반영'],
          ['off', '경사 미반영'],
        ]
          .map(
            ([k, label]) =>
              `<div class="access-card"><span class="access-card-label">${label}</span><b>${one(score[k])}<small>점</small></b><span class="access-card-rank">${Number.isFinite(c.rank?.[k]) ? n + '곳 중 ' + c.rank[k] + '위' : '순위 없음'}</span></div>`,
          )
          .join(
            '',
          )}</div><p class="hint">역까지 걷는 시간·버스·공영 주차면을 합친 임시 점수(0~100)입니다. 오르막 환산과 요소 비중은 팀이 정한 값이 아닙니다.</p>`
      : '<p class="hint">이 동네의 접근성 점수 자료가 없습니다.</p>';
    $('placeDong').innerHTML =
      `<p class="living-note" role="note"><b>주의</b><span>아래 값은 상권이 아니라 상권이 걸친 <strong>행정동 전체</strong>의 값입니다.</span></p>
    <p class="hot-differ">방문인구(통신사 기지국 신호 · 행정동 단위)와 소상공인365 유동인구(상권 단위)는 서로 다른 자료입니다. 두 값을 합치거나 비율을 내지 않습니다.</p>
    ${chooser}<div class="span-head"><p><b>${esc(a?.name || pick.id)}</b><span>상권 넓이의 ${this.app.dongPanel.hotOne(pick.share)}%가 이 동에 걸침${pick.main ? ' · 주된 동' : ''}</span></p><button type="button" class="span-view" data-dong-view="${pick.id}">행정동 화면에서 이 동네 보기 <span aria-hidden="true">›</span></button></div>
    <h3>길·지형</h3><ul class="compact-list span-facts">${['walk_slope', 'steep', 'route_slope', 'climb', 'station'].map(fact).join('')}</ul>
    <p class="hint">순위는 부산 행정동 ${n}곳 안에서 값이 큰 순서입니다. 1위가 가장 가파르거나, 오르막이 높거나, 역에서 먼 동네입니다. 역까지 값은 음식·주점 가게 기준 동네 평균입니다.</p>
    <h3>접근성 점수 <span class="access-tag">임시 식</span></h3>${access}
    ${this.app.living.spanVisit(a)}`;
    $('groupPlaceDongSub').textContent =
      `${a?.name || ''} ${this.app.dongPanel.hotOne(pick.share)}%${Number.isFinite(r?.values.walk_slope) ? ' · 보행로 경사 ' + r.values.walk_slope + '%' : ''}${Number.isFinite(a?.living?.visit_avg) ? ' · 방문 ' + fmt(a.living.visit_avg) + '명' : ''}`;
  }
  start() {
    $('placeBody').onclick = event => {
      const span = event.target.closest('[data-span]'),
        view = event.target.closest('[data-dong-view]'),
        more = event.target.closest('[data-more]');
      if (span) {
        this.#spanPick = [this.state.selected, span.dataset.span];
        this.#renderSpanned();
        $('placeDong').querySelector(`[data-span="${span.dataset.span}"]`)?.focus();
      } else if (view) this.app.unitSwitcher.set('dong', view.dataset.dongView);
      else if (more) this.app.dongPanel.toggleMore(more);
    };
    for (const id of ['transitStation', 'transitMonth', 'transitKind'])
      $(id).onchange = (...args) => this.#renderTransit(...args);
  }
}
