import { $, esc, fmt } from '../core/dom.js';
import { Component } from '../core/Component.js';

const fact = (label, value, unit) =>
  `<li><span>${esc(label)}</span><b>${value == null ? '자료 없음' : fmt(value) + unit}</b></li>`;

function trendChart(periods, values, unit, label) {
  const rows = periods
    .map((period, i) => ({
      period,
      value: values[i],
    }))
    .filter(x => Number.isFinite(x.value));
  if (!rows.length) return '<p class="hint">월별 자료가 없습니다.</p>';
  const width = 360,
    height = 240,
    left = 57,
    right = 18,
    top = 25,
    bottom = 43;
  const ceiling = Math.max(1, ...rows.map(x => x.value));
  const step = 10 ** Math.floor(Math.log10(ceiling));
  const max = Math.ceil(ceiling / step) * step;
  const x = i => left + (width - left - right) * (rows.length === 1 ? 0.5 : i / (rows.length - 1));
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
  const line = `<polyline class="monthly-line board" points="${rows.map((m, i) => `${x(i)},${y(m.value)}`).join(' ')}"/>`;
  const points = rows
    .map((m, i) => {
      const text = `${m.period} · ${label} ${fmt(m.value)}${unit}`;
      const every = Math.ceil(rows.length / 5);
      // 마지막 달 이름과 겹치는 중간 이름은 적지 않는다.
      const showLabel = i === 0 || i === rows.length - 1 || (i % every === 0 && rows.length - 1 - i >= every / 2);
      return `<g tabindex="0" class="monthly-point" data-month-label="${esc(text)}" aria-label="${esc(text)}"><title>${esc(text)}</title><rect x="${x(i) - 5}" y="${top}" width="10" height="${height - top - bottom}" fill="transparent"/><circle class="board" cx="${x(i)}" cy="${y(m.value)}" r="2.5"/>${showLabel ? `<text x="${x(i)}" y="${height - bottom + 20}" text-anchor="middle">${esc(m.period.slice(2))}</text>` : ''}</g>`;
    })
    .join('');
  return `<div class="monthly-transit"><div class="monthly-legend"><span><i class="board"></i>${esc(label)}</span></div><svg viewBox="0 0 ${width} ${height}" aria-label="${esc(label)} 월별 추이"><text x="${left}" y="14">${esc(unit)}</text>${grid}${line}${points}</svg><p class="hint monthly-value" aria-live="polite">점에 마우스를 올리거나 선택해 값을 확인하세요.</p></div>`;
}

/** 행정동 정보 묶음: 가게(업종별 점포)·주민등록 인구·지형·월별 추이·이 동네의 주요상권 카드. */
export class DongPanel extends Component {
  /* 이 동네의 주요상권: 소상공인365 화면 표시값(상권 단위). 행정동 값과 합치거나 비율을 내지 않는다. */
  #hotShown = null;
  #hotMapWait = 0;
  // 묶음별로 나눠 끼울 조각을 만든다. shops: 가게, people: 사람, road: 길·교통.
  sectionsHTML(id) {
    const a = this.app.context.area(id);
    if (!a)
      return {
        shops: '',
        people: '',
        road: '',
        count: null,
      };
    const p = a.population,
      codes = this.app.context.codesOf(this.app.context.industryChoice);
    const countOf = x => (codes ? codes.reduce((n, code) => n + (x.counts[code] || 0), 0) : x.total);
    const count = countOf(a),
      rank = 1 + this.app.context.data.areas.filter(x => countOf(x) > count).length;
    const top = Object.entries(a.counts)
      .filter(([code]) => !codes || codes.includes(code))
      .sort((x, y) => y[1] - x[1])
      .slice(0, 5);
    const bands = Object.entries(p.values.all.age_bands || {});
    const ageMax = Math.max(1, ...bands.map(([, n]) => n).filter(Number.isFinite));
    const t = a.terrain,
      c = a.access;
    const shops = `<section class="context-section"><h2>업종별 점포</h2><p class="context-number">${fmt(count)}<small>개 · ${esc(this.app.context.choiceName(this.app.context.industryChoice))}</small></p><p class="hint">소상공인시장진흥공단 · 2026.06 · 부산 ${this.app.context.data.areas.length}개 동 중 ${rank}위</p><ol class="compact-list numbered-list">${top.map(([code, n], index) => `<li><span class="list-number">${index + 1}.</span><span>${esc(this.app.context.data.industries.find(i => i.code === code)?.name || code)}</span><b>${fmt(n)}개</b></li>`).join('')}</ol>${top.length ? '' : '<p class="hint">선택 업종의 점포가 없습니다.</p>'}<details class="hint"><summary>점포 집계 기준</summary><p>상가(상권)정보에 적힌 행정동 코드로 동네에 배정했습니다. 2026.06 한 시점이며 폐업 여부는 들어 있지 않습니다. 순위는 점포 수 기준이며 창업 추천 순위가 아닙니다.</p></details></section>`;
    const people = `<section class="context-section"><h2>주민등록 인구</h2><p>${esc(p.name)} · ${esc(p.period.replace('-', '.'))}</p><p class="context-number">${fmt(p.values.all.total)}<small>명</small></p>${bands.length ? `<div class="age-chart">${bands.map(([band, n]) => `<div class="${n === ageMax ? 'age-peak' : ''}"><span>${esc(band)}</span><span class="age-track"><i style="width:${Number.isFinite(n) ? (n / ageMax) * 100 : 0}%"></i></span><b>${Number.isFinite(n) ? fmt(n) : '미제공'}</b></div>`).join('')}</div><p class="hint">막대 길이: 최다 연령대 인원 기준</p><p class="hint">남 ${fmt(p.values.male.total)}명 · 여 ${fmt(p.values.female.total)}명<br><a href="${this.app.context.data.meta.population_source}" target="_blank" rel="noopener">행정안전부 원문</a></p>` : '<p class="hint">연령 구조 자료가 없습니다.</p>'}</section>`;
    const road = `<section class="context-section"><h2>지형</h2><ul class="compact-list">${fact('평균 고도', t.elevation, 'm')}${fact('높이 편차', t.relief, 'm')}${fact('경사 10% 넘는 땅 비율', t.steep_land, '%')}${fact('보행로 길이', t.walk_km, 'km')}${fact('면적', t.area_km2, 'km²')}</ul><p class="hint">국토지리정보원 연속수치지형도(브이월드)로 만든 5m 높이 지도 · 보행로는 © OpenStreetMap contributors</p></section>
  <section class="context-section"><h2>음식·주점 가게 기준 계산</h2><ul class="compact-list">${fact('음식·주점 점포', c.food_shops, '개')}${fact('경로를 계산한 가게', c.computed, '개')}${fact('역 1km 안 가게 비율', c.near_station, '%')}</ul><details class="hint"><summary>계산 기준</summary><p>가게마다 보행거리 400m 안의 정류장·노선·공영 주차면을 세고, 가장 가까운 역 출입구까지의 보행 경로를 구해 동네 평균을 냈습니다. 보행망에서 150m 넘게 떨어진 가게는 계산에서 빠집니다.</p></details></section>`;
    return {
      shops,
      people,
      road,
      count,
    };
  }
  renderTrend() {
    if (!this.app.context.data || !$('trendKind').value) return;
    const a = this.app.context.area(this.state.selected),
      kind = $('trendKind').value,
      pop = kind === 'pop';
    if (!a) {
      $('trendChart').innerHTML = '';
      return;
    }
    const periods = pop ? this.app.context.data.trend.pop_periods : this.app.context.data.trend.spend_periods;
    const values = pop ? a.trend.pop : a.trend.spend[kind.slice(6)] || [];
    const unit = pop ? '명' : '백만원/일',
      label = pop ? '주민등록 인구' : '주민 소비 · ' + kind.slice(6);
    const last = values.findLastIndex(Number.isFinite);
    $('trendChart').innerHTML =
      (last < 0
        ? ''
        : `<p class="context-number">${fmt(values[last])}<small>${unit} · ${esc(periods[last].replace('-', '.'))}</small></p>`) +
      trendChart(periods, values, unit, label) +
      `<p class="hint">${pop ? '행정안전부 주민등록 인구(월말 기준)' : '부산시 소비매출의 월별 일평균. 결제한 사람이 사는 동 기준처럼 움직이는 값이라 가게 매출이 아닙니다.'}</p>`;
    const chart = $('trendChart');
    const showValue = event => {
      const point = event.target.closest('[data-month-label]');
      if (!point) return;
      const group = point.closest('.monthly-transit');
      group.querySelector('.monthly-value').textContent = point.dataset.monthLabel;
      group.querySelectorAll('.is-active').forEach(node => node.classList.remove('is-active'));
      point.classList.add('is-active');
    };
    chart.onpointerover = showValue;
    chart.onclick = showValue;
    if (chart.trendFocusHandler) chart.removeEventListener('focusin', chart.trendFocusHandler);
    chart.trendFocusHandler = showValue;
    chart.addEventListener('focusin', showValue);
  }
  /* 접힌 묶음의 제목 줄에도 핵심 값 한 줄을 보여 준다. 가게·주요상권 줄은 각자 그릴 때 채운다. */
  renderGroupHeads() {
    const a = this.app.context.data && this.app.context.area(this.state.selected);
    if (!a || !$('groupNav')) return;
    const set = (key, text) => {
      const node = $('group' + key + 'Sub');
      if (node.textContent !== text) node.textContent = text;
    };
    const v = a.living,
      hours = Array.isArray(v?.visit) && v.visit.length === 24 && v.visit.every(Number.isFinite);
    const visit = Number.isFinite(v?.visit_avg)
      ? v.visit_avg
      : hours
        ? Math.round(v.visit.reduce((n, x) => n + x, 0) / 24)
        : null;
    const residents = a.population?.values?.all?.total;
    set(
      'People',
      [
        visit == null ? '' : `방문 하루 평균 ${fmt(Math.round(visit))}명`,
        Number.isFinite(residents) ? `주민 ${fmt(residents)}명` : '',
      ]
        .filter(Boolean)
        .join(' · ') || '방문인구 · 주민등록 인구',
    );
    const c = a.access_score,
      on = this.state.slopeOn !== false,
      score = c?.score?.[on ? 'on' : 'off'],
      rank = c?.rank?.[on ? 'on' : 'off'];
    set(
      'Road',
      Number.isFinite(score)
        ? `접근성 ${score.toLocaleString('ko-KR', {
            minimumFractionDigits: 1,
            maximumFractionDigits: 1,
          })}점${Number.isFinite(rank) ? ' · ' + rank + '위' : ''} · 경사 ${on ? '반영' : '미반영'}`
        : '접근성 점수 · 지형',
    );
    set('Trend', $('trendKind').value ? $('trendKind').selectedOptions[0]?.textContent || '' : '');
  }
  hotOne(n) {
    return Number.isFinite(n)
      ? n.toLocaleString('ko-KR', {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        })
      : '–';
  }
  #hotPlaces(id) {
    const H = this.app.context.data?.hotplaces;
    return H ? (H.by_dong[id] || []).map(key => H.places.find(p => p.id === key)).filter(Boolean) : [];
  }
  // 세로 막대. 가장 큰 칸만 짙게 칠한다.
  #hotColumns(labels, values, name) {
    const max = Math.max(0, ...values.filter(Number.isFinite));
    return `<ol class="hot-cols" aria-label="${esc(name)}">${labels
      .map((label, i) => {
        const n = values[i],
          ok = Number.isFinite(n);
        return `<li class="${ok && max && n === max ? 'is-peak' : ''}"><b>${this.hotOne(n)}</b><span class="hot-col"><i style="height:${ok && max ? Math.round((n / max) * 1000) / 10 : 0}%"></i></span><span>${esc(label)}</span></li>`;
      })
      .join('')}</ol>`;
  }
  #hotCard(H, p, first) {
    const name = id => this.app.context.area(id)?.name || '다른 동네';
    const mine = p.dongs.find(d => d.id === this.state.selected),
      main = p.dongs.find(d => d.main) || p.dongs[0];
    const share = Number.isFinite(mine?.share) ? Math.round(mine.share) + '%' : '';
    const where = mine?.main ? `이 동네에 ${share} 걸침` : `일부만 걸침${share ? ' ' + share : ''}`;
    const away =
      mine?.main || !main
        ? ''
        : `<p class="hot-away">이 상권은 이 동네에 일부만 걸쳐 있습니다. 주된 동네는 <button type="button" data-go="${esc(main.id)}">${esc(name(main.id))} ›</button></p>`;
    const dongs =
      p.dongs.length > 1
        ? `<p class="hot-dongs"><span>걸친 동네</span>${p.dongs.map(d => (d.id === this.state.selected ? `<b>${esc(name(d.id))} ${this.hotOne(d.share)}%</b>` : `<button type="button" data-go="${esc(d.id)}">${esc(name(d.id))} ${this.hotOne(d.share)}%</button>`)).join('')}</p>`
        : '';
    const metrics = H.metrics
      .map(m => {
        const n = p.values[m.key];
        return `<div title="${esc(m.note)}"><dt>${esc(m.definition)}<small>${esc(m.period)}</small></dt><dd>${n == null ? '<span>자료 없음</span>' : fmt(n) + `<small>${esc(m.unit)}</small>` + (n === 0 ? '<em>원문 표시값</em>' : '')}</dd></div>`;
      })
      .join('');
    return `<details class="hot-card"${first ? ' open' : ''}><summary><span class="hot-name">${esc(p.name)}</span><span class="hot-span${mine?.main ? '' : ' is-part'}">${where}</span></summary><div class="hot-card-body">
    <button type="button" class="hot-view" data-place-view="${esc(p.id)}">주요상권 화면에서 이 상권 보기 <span aria-hidden="true">›</span></button>
    ${away}<p class="hot-address">${esc(p.address)} <button type="button" data-fly="${esc(p.id)}">지도에서 상권 보기</button></p>${dongs}
    <dl class="hot-metrics">${metrics}</dl>${this.hotFloatingHTML(H, p.floating)}${this.hotIndustryHTML(p.industries)}</div></details>`;
  }
  // 소상공인365 유동인구 시간대·요일 비중. 행정동 화면의 상권 카드와 주요상권 화면이 같이 쓴다.
  hotFloatingHTML(H, f) {
    return f
      ? `<h3>유동인구 <small>${esc(f.period)}</small></h3>
    <p class="hot-figure">일 평균 <b>${fmt(f.day_avg)}</b>명</p>
    <p class="hot-label">시간대별 비중 (%)</p>${this.#hotColumns(
      H.hours.map(h => h[0].replace('시', '')),
      f.hours,
      '시간대별 유동인구 비중',
    )}
    <p class="hot-label">요일별 비중 (%)</p>${this.#hotColumns(
      H.days.map(d => d[0]),
      f.days,
      '요일별 유동인구 비중',
    )}
    ${Number.isFinite(f.weekday) && Number.isFinite(f.weekend) ? `<div class="hot-week" role="img" aria-label="주중 ${this.hotOne(f.weekday)}%, 주말 ${this.hotOne(f.weekend)}%"><span style="flex:${f.weekday}">주중 ${this.hotOne(f.weekday)}%</span><span style="flex:${f.weekend}">주말 ${this.hotOne(f.weekend)}%</span></div>` : ''}
    <p class="hint">비중은 전체를 100으로 본 값입니다. 시간대는 구간 길이가 2~6시간으로 서로 달라 긴 구간일수록 비중이 커집니다. 주중은 월~금 5일, 주말은 토·일 2일의 합입니다. 위 지표의 유동인구와 기준월이 다릅니다.</p>`
      : '<h3>유동인구</h3><p class="hint">시간대·요일 자료가 없습니다.</p>';
  }
  // 소상공인365 업종 15개의 업소·매출 표. 처음 5줄만 보이고 나머지는 버튼으로 편다.
  hotIndustryHTML(rows) {
    const extra = rows.length - 5;
    return rows.length
      ? `<h3>업종별 업소·매출 <small>${esc(rows[0].period)}</small></h3>
    <table class="hot-table"><thead><tr><th scope="col">업종</th><th scope="col">업소</th><th scope="col">매출</th></tr></thead><tbody>${rows.map((r, i) => `<tr${i < 5 ? '' : ' data-extra hidden'}><th scope="row">${esc(r.name)}</th><td>${r.shops == null ? '<span>미표시</span>' : fmt(r.shops) + '<small>개</small>'}</td><td>${r.sales == null ? '<span>미제공</span>' : fmt(r.sales) + '<small>만원</small>'}</td></tr>`).join('')}</tbody></table>
    ${extra > 0 ? `<button type="button" class="hot-more" aria-expanded="false" data-more="나머지 ${extra}개 업종 더 보기">나머지 ${extra}개 업종 더 보기</button>` : ''}
    <p class="hint">업소 수 큰 순 · 음식·편의점 15개 업종만 모았습니다. 표에 없는 업종은 소상공인365 지도에 표시되지 않은 것이며 0개라는 뜻이 아닙니다. 매출은 월 평균 매출이며 평균의 분모가 확인되지 않았습니다.</p>`
      : '<h3>업종별 업소·매출</h3><p class="hint">업종별 자료가 없습니다.</p>';
  }
  renderHot() {
    const H = this.app.context.data?.hotplaces,
      chip = $('groupNav').querySelector('[data-group="Hot"]');
    $('groupHot').hidden = chip.hidden = !H;
    if (!H) return;
    this.renderHotMap();
    // 같은 동네를 다시 그릴 때는 펼쳐 둔 카드를 건드리지 않는다.
    if (this.#hotShown?.[0] === H && this.#hotShown[1] === this.state.selected) return;
    this.#hotShown = [H, this.state.selected];
    const places = this.#hotPlaces(this.state.selected),
      M = H.meta;
    chip.innerHTML = '주요상권' + (places.length ? `<b>${places.length}</b>` : '');
    $('groupHotSub').textContent = places.length
      ? `${places.length}곳 · ${places.map(p => p.name).join(', ')}`
      : '걸친 상권 없음';
    $('hotLinesLabel').hidden = !places.length;
    if (!places.length) {
      $('hotBody').innerHTML =
        `<p class="hot-empty">이 동네에 걸친 주요상권이 없습니다. 가져온 소상공인365 주요상권은 부산 ${fmt(M.count)}곳뿐이며, 그것이 전부인지는 확인하지 못했습니다.</p>`;
      return;
    }
    const source = /^https?:/.test(M.source || '')
      ? ` · <a href="${esc(M.source)}" target="_blank" rel="noopener">소상공인365 원문</a>`
      : '';
    $('hotBody').innerHTML =
      `<p class="living-note" role="note"><b>주의</b><span>소상공인365 화면 표시값입니다. 상권(동네보다 작은 구역) 단위이며 행정동 값이 아닙니다. 매출은 평균의 분모가 확인되지 않아 총매출·점포당 매출로 읽지 않습니다. 교내 캡스톤 확인용이며 외부 배포하지 않습니다.</span></p>
    <p class="hot-differ">‘사람’ 묶음의 방문인구(통신사 기지국 신호 · 행정동 단위)와 여기 유동인구(소상공인365 · 상권 단위)는 서로 다른 자료입니다. 두 값을 더하거나 비율을 내지 않습니다.</p>
    <div class="hot-cards">${places.map((p, i) => this.#hotCard(H, p, i === 0)).join('')}</div>
    <details class="hint"><summary>지표 읽는 법 · 출처</summary><ul class="hot-notes">${H.metrics.map(m => `<li><b>${esc(m.label)}</b> ${esc(m.definition)} · ${esc(m.period)}<br>${esc(m.note)}</li>`).join('')}</ul>
      <p>범위: ${esc(M.coverage || '미확인')}</p><p>경계: ${esc(M.boundary_note || '화면 복원 경계. 측량 경계 아님.')} 동네에는 ${esc(M.match || '')}. 10% 미만으로 걸친 동네는 적지 않습니다.</p><p>업종: ${esc(M.industry_note || '')}</p>
      <p>모은 날: ${esc(String(M.collected_at || '미확인').slice(0, 10))}${source}</p></details>
    <p class="hint">${esc(M.note || '')}</p>`;
  }
  // 선택한 동네에 걸친 상권 경계를 지도 맨 위에 점선으로 얹는다.
  // 행정동 화면에서만 그린다. 분석 화면의 "주요상권 경계를 색칠 위에 얹기"를 켜면 55곳을 모두 얹는다.
  renderHotMap() {
    const H = this.app.context.data?.hotplaces;
    if (!H) return;
    if (!this.app.mapView.ready || !this.app.mapView.map) {
      // 지도가 늦게 뜨면 준비될 때까지 잠깐 기다린다.
      if (!this.#hotMapWait) {
        let tries = 0;
        this.#hotMapWait = setInterval(() => {
          if (!this.app.mapView.ready && ++tries < 120) return;
          clearInterval(this.#hotMapWait);
          this.#hotMapWait = 0;
          if (this.app.mapView.ready) this.renderHotMap();
        }, 500);
      }
      return;
    }
    const all = this.state.unit === 'dong' && $('hotAll').checked,
      ids = this.state.unit === 'dong' && $('hotLines').checked ? H.by_dong[this.state.selected] || [] : [];
    const geo = {
      type: 'FeatureCollection',
      features: H.boundaries.features.filter(f => all || ids.includes(f.properties.id)),
    };
    if (!this.app.mapView.map.getSource('hotplaces')) {
      this.app.mapView.map.addSource('hotplaces', {
        type: 'geojson',
        data: geo,
      });
      this.app.mapView.map.addLayer({
        id: 'hotplace-line',
        type: 'line',
        source: 'hotplaces',
        layout: {
          'line-join': 'round',
        },
        paint: {
          'line-color': '#5a4636',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 15, 2.2],
          'line-dasharray': [2, 2],
        },
      });
    } else this.app.mapView.map.getSource('hotplaces').setData(geo);
  }
  #showHotOnMap(id) {
    const f = this.app.context.data?.hotplaces?.boundaries.features.find(x => x.properties.id === id);
    if (!f || !this.app.mapView.ready) return;
    const points = f.geometry.coordinates.flat(f.geometry.type === 'Polygon' ? 1 : 2);
    const xs = points.map(c => c[0]),
      ys = points.map(c => c[1]);
    if (!$('hotLines').checked) {
      $('hotLines').checked = true;
      this.renderHotMap();
    }
    this.app.mapView.map.setPadding({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
    this.app.mapView.map.fitBounds(
      [
        [Math.min(...xs), Math.min(...ys)],
        [Math.max(...xs), Math.max(...ys)],
      ],
      {
        padding: 90,
        maxZoom: 16.5,
        duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 800,
      },
    );
  }
  // 업종 표의 "더 보기"는 두 화면이 같이 쓴다.
  toggleMore(more) {
    const open = more.getAttribute('aria-expanded') !== 'true';
    more
      .closest('.hot-card-body,.hot-section')
      .querySelectorAll('tr[data-extra]')
      .forEach(row => {
        row.hidden = !open;
      });
    more.setAttribute('aria-expanded', String(open));
    more.textContent = open ? '처음 5개만 보기' : more.dataset.more;
  }
  start() {
    $('trendKind').onchange = () => {
      this.renderTrend();
      this.renderGroupHeads();
    };
    $('hotLines').onchange = $('hotAll').onchange = (...args) => this.renderHotMap(...args);
    $('hotBody').onclick = event => {
      const go = event.target.closest('[data-go]'),
        more = event.target.closest('[data-more]'),
        fly = event.target.closest('[data-fly]'),
        view = event.target.closest('[data-place-view]');
      if (view) this.app.unitSwitcher.set('hotplace', view.dataset.placeView);
      else if (go) this.app.detail.select(go.dataset.go, true);
      else if (fly) this.#showHotOnMap(fly.dataset.fly);
      else if (more) this.toggleMore(more);
    };
  }
}
