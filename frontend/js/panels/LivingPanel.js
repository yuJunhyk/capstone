import { $, esc, fmt } from '../core/dom.js';
import { Component } from '../core/Component.js';

const kinds = {
  visit: {
    tab: '방문',
    label: '방문인구',
    color: '#2a78d6',
  },
  work: {
    tab: '직장',
    label: '직장인구',
    color: '#eb6834',
  },
  res: {
    tab: '주거',
    label: '주거인구',
    color: '#1baf7a',
  },
};

const colors = ['#f04e6a', '#2869de', '#15988e'];

const hasHours = v => Array.isArray(v) && v.length === 24 && v.every(Number.isFinite);

const peakOf = v => v.indexOf(Math.max(...v));

const averageOf = v =>
  Number.isFinite(v.visit_avg) ? v.visit_avg : Math.round(v.visit.reduce((n, x) => n + x, 0) / 24);

const round1 = n => Math.round(n * 10) / 10;

// 0부터 시작하는 눈금 4~5개.
function scale(top) {
  const raw = Math.max(1, top) / 4,
    pow = Math.max(1, 10 ** Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].find(m => m * pow >= raw && Number.isInteger(m * pow)) * pow;
  return {
    step,
    max: step * Math.ceil(Math.max(1, top) / step),
  };
}

// 내용을 바꿔도 키보드로 보던 자리를 잃지 않게 한다.
function redraw(box, html) {
  const keep = box.contains(document.activeElement) ? document.activeElement.dataset?.keep : null;
  box.innerHTML = html;
  if (keep) box.querySelector(`[data-keep="${keep}"]`)?.focus();
}

/* 24시간 선 그래프. series: [{name,color,values[24]}]. 축은 하나만 쓴다. */
function hourChart(series, { hour = null, wide = false, label }) {
  const width = wide ? 540 : 360,
    height = wide ? 250 : 220,
    left = 54,
    top = 30,
    bottom = 34;
  const { step, max } = scale(Math.max(...series.flatMap(z => z.values)));
  const y = n => round1(top + (height - top - bottom) * (1 - n / max));
  const ends = series.map(z => y(z.values[23]));
  // 선 끝 이름이 서로 겹치면 범례만 쓴다.
  const named = wide && ends.every((v, i) => ends.every((w, j) => i === j || Math.abs(v - w) >= 14));
  const right = named ? 88 : 16,
    band = (width - left - right) / 23;
  const x = h => round1(left + band * h);
  let grid = '';
  for (let n = 0; n <= max + step / 2; n += step)
    grid += `<line class="living-grid" x1="${left}" x2="${width - right}" y1="${y(n)}" y2="${y(n)}"/><text x="${left - 8}" y="${y(n) + 4}" text-anchor="end">${fmt(Math.round(n))}</text>`;
  const ticks = [0, 6, 12, 18, 23]
    .map(h => `<text x="${x(h)}" y="${height - bottom + 19}" text-anchor="middle">${h}시</text>`)
    .join('');
  const lines = series
    .map(
      z =>
        `<polyline class="living-line" stroke="${z.color}" points="${z.values.map((v, h) => `${x(h)},${y(v)}`).join(' ')}"/>`,
    )
    .join('');
  const now =
    hour == null
      ? ''
      : `<line class="living-now" x1="${x(hour)}" x2="${x(hour)}" y1="${top}" y2="${height - bottom}"/>`;
  let peak = '';
  if (series.length === 1) {
    const v = series[0].values,
      h = peakOf(v);
    peak = `<text class="living-peak" x="${x(h)}" y="${y(v[h]) - 9}" text-anchor="${h < 3 ? 'start' : h > 20 ? 'end' : 'middle'}">${h}시 ${fmt(v[h])}명</text>`;
  }
  const names = named
    ? series
        .map((z, i) => `<text class="living-end" x="${x(23) + 9}" y="${ends[i] + 4}">${esc(z.name)}</text>`)
        .join('')
    : '';
  const textAt = h => `${h}시 · ` + series.map(z => `${z.name} ${fmt(z.values[h])}명`).join(' · ');
  const focusAt = hour ?? peakOf(series[0].values);
  // 점보다 넓은 세로 띠가 마우스·키보드 대상이다.
  const points = Array.from(
    {
      length: 24,
    },
    (_, h) => {
      const text = esc(textAt(h));
      return `<g class="living-hour${h === hour ? ' is-now' : ''}" role="button" tabindex="${h === focusAt ? 0 : -1}" data-hour="${h}" data-keep="hour${h}" data-label="${text}" aria-label="${text}"><title>${text}</title><rect x="${round1(x(h) - band / 2)}" y="${top}" width="${round1(band)}" height="${height - top - bottom}" fill="transparent"/><line class="living-guide" x1="${x(h)}" x2="${x(h)}" y1="${top}" y2="${height - bottom}"/>${series.map(z => `<circle cx="${x(h)}" cy="${y(z.values[h])}" r="2.5" stroke="${z.color}" fill="${h === hour ? z.color : '#fff'}"/>`).join('')}</g>`;
    },
  ).join('');
  const legend = wide
    ? `<div class="living-legend">${series.map(z => `<span><i style="background:${z.color}"></i>${esc(z.name)}</span>`).join('')}</div>`
    : '';
  return `<div class="living-chart">${legend}<svg viewBox="0 0 ${width} ${height}" role="group" aria-label="${esc(label)}. 좌우 화살표로 시각을 옮깁니다."><text x="0" y="13">명</text>${grid}${ticks}${now}${lines}${peak}${names}${points}</svg><p class="hint monthly-value living-value" aria-live="polite">${hour == null ? '그래프에 마우스를 올리거나 좌우 화살표로 옮겨 값을 확인하세요.' : esc(textAt(hour))}</p></div>`;
}

/** 시간대별 방문인구와 접근성 점수(임시 식) 칸. 시각·색칠·경사 반영 상태는 분석 색칠 쪽이 바꾸고 여기서는 읽어서 그린다. */
export class LivingPanel extends Component {
  #kind = 'visit';
  #hourNow() {
    return Number.isInteger(this.state.hour) && this.state.hour >= 0 && this.state.hour < 24 ? this.state.hour : null;
  }
  #slopeNow() {
    return this.state.slopeOn !== false;
  }
  one(n) {
    return Number.isFinite(n)
      ? n.toLocaleString('ko-KR', {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        })
      : '자료 없음';
  }
  // 색칠 기능이 아직 없으면 아무 일도 하지 않는다.
  #pickHour(h) {
    if (typeof this.app.overlay?.setHour === 'function') this.app.overlay.setHour(h);
  }
  bind(box, pick = true) {
    const show = event => {
      const point = event.target.closest?.('[data-hour]');
      if (!point || !box.contains(point)) return;
      const line = box.querySelector('.living-value');
      if (line && line.textContent !== point.dataset.label) line.textContent = point.dataset.label;
      box
        .querySelectorAll('.living-hour.is-active')
        .forEach(node => node !== point && node.classList.remove('is-active'));
      point.classList.add('is-active');
    };
    box.addEventListener('pointerover', show);
    box.addEventListener('focusin', show);
    if (pick)
      box.addEventListener('click', event => {
        const point = event.target.closest('[data-hour]');
        if (point) this.#pickHour(+point.dataset.hour);
      });
    box.addEventListener('keydown', event => {
      const point = event.target.closest('[data-hour]');
      if (!point) return;
      const h = +point.dataset.hour,
        move = {
          ArrowLeft: -1,
          ArrowRight: 1,
        }[event.key];
      if (move || event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        box
          .querySelector(`[data-hour="${event.key === 'Home' ? 0 : event.key === 'End' ? 23 : (h + move + 24) % 24}"]`)
          ?.focus();
      } else if (pick && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        this.#pickHour(h);
      }
    });
  }
  renderVisit() {
    const section = $('livingSection');
    if (!section) return;
    section.hidden = !this.app.context.data;
    if (!this.app.context.data) return;
    const box = $('livingBody'),
      L = this.app.context.data.living,
      v = this.app.context.area(this.state.selected)?.living;
    if (!L || !v || !hasHours(v.visit)) {
      redraw(box, '<p class="hint">이 동네의 시간대별 방문인구 자료가 없습니다.</p>');
      return;
    }
    const hour = this.#hourNow(),
      at = z => (hour == null ? averageOf(z) : z.visit[hour]);
    const rows = this.app.context.data.areas.filter(a => hasHours(a.living?.visit));
    const value = at(v),
      rank = 1 + rows.filter(a => at(a.living) > value).length;
    if (!hasHours(v[this.#kind])) this.#kind = 'visit';
    const k = kinds[this.#kind],
      peak = Number.isInteger(v.peak) ? v.peak : peakOf(v.visit);
    const tabs = Object.entries(kinds)
      .filter(([key]) => hasHours(v[key]))
      .map(
        ([key, z]) =>
          `<button type="button" data-kind="${key}" data-keep="kind-${key}" aria-pressed="${key === this.#kind}"><i style="background:${z.color}"></i>${z.tab}</button>`,
      )
      .join('');
    const canColor =
        typeof this.app.overlay?.toggleLayer === 'function' && !(this.state.layers || []).includes('visit'),
      canAverage = typeof this.app.overlay?.setHour === 'function' && hour != null;
    const source = /^https?:/.test(L.source || '')
      ? ` <a href="${esc(L.source)}" target="_blank" rel="noopener">자료 원문</a>`
      : '';
    redraw(
      box,
      `<p class="context-number">${fmt(value)}<small>명 · ${hour == null ? '하루 평균' : hour + '시'}</small></p>
      <p class="living-facts"><span>부산 ${rows.length}개 동 중 <b>${rank}위</b></span><span>가장 붐비는 시각 <b>${peak}시</b></span></p>
      ${v.note ? `<p class="living-note" role="note"><b>주의</b><span>${esc(v.note)}</span></p>` : ''}
      <div class="living-tabs" role="group" aria-label="그래프에서 볼 항목">${tabs}</div>
      ${hourChart(
        [
          {
            name: k.label,
            color: k.color,
            values: v[this.#kind],
          },
        ],
        {
          hour,
          label: k.label + ' 시간대별 그래프',
        },
      )}
      ${canColor || canAverage ? `<div class="living-actions">${canColor ? '<button type="button" data-act="color" data-keep="color">지도에 색으로 보기</button>' : ''}${canAverage ? '<button type="button" data-act="average" data-keep="average">하루 평균으로 보기</button>' : ''}</div>` : ''}
      <details class="hint"><summary>방문인구 읽는 법</summary><p>통신사 기지국 신호로 센 값입니다. 방문인구는 그 동에 살지도 일하지도 않는데 그 시간에 있는 사람 수이며 가게 손님 수가 아닙니다. 평일·주말을 나누지 않은 하루 평균, ${esc(L.period || '')} ${L.months ? esc(L.months) + '개월 평균' : ''}. 출처: 부산광역시 빅데이터 혁신플랫폼${source}</p></details>`,
    );
  }
  renderAccess() {
    const section = $('accessSection');
    if (!section) return;
    section.hidden = !this.app.context.data;
    if (!this.app.context.data) return;
    const box = $('accessBody'),
      c = this.app.context.area(this.state.selected)?.access_score;
    if (!c || !Number.isFinite(c.score?.on) || !Number.isFinite(c.score?.off)) {
      redraw(box, '<p class="hint">이 동네의 접근성 점수 자료가 없습니다.</p>');
      return;
    }
    const on = this.#slopeNow(),
      count = this.app.context.data.areas.length;
    const card = (key, label) => {
      const current = (key === 'on') === on;
      return `<div class="access-card${current ? ' is-current' : ''}"><span class="access-card-label">${label}${current ? '<em>지금 선택</em>' : ''}</span><b>${this.one(c.score[key])}<small>점</small></b><span class="access-card-rank">${Number.isFinite(c.rank?.[key]) ? c.rank[key] + '위' : '순위 없음'}</span></div>`;
    };
    const dScore = round1(c.score.on - c.score.off),
      dRank = (c.rank?.on || 0) - (c.rank?.off || 0);
    const diff =
      !dScore && !dRank
        ? '경사를 넣어도 차이가 없습니다'
        : `<span aria-hidden="true">${dScore < 0 || (!dScore && dRank > 0) ? '▼' : '▲'}</span> 경사를 넣으면 ${dScore ? `${this.one(Math.abs(dScore))}점 ${dScore < 0 ? '낮아지고' : '높아지고'}` : '점수는 같고'} ${dRank ? `순위가 ${Math.abs(dRank)}계단 ${dRank > 0 ? '내려갑니다' : '올라갑니다'}` : '순위는 그대로입니다'}`;
    const walk =
      Number.isFinite(c.flat_min) && Number.isFinite(c.slope_min)
        ? `<div class="access-walk"><span class="access-label">역까지 걷는 시간</span><p>평지로 치면 <b>${this.one(c.flat_min)}분</b> → 오르막을 넣으면 <b>${this.one(c.slope_min)}분</b> <span>(+${this.one(round1(c.slope_min - c.flat_min))}분)</span></p><p class="hint">거리 ${Number.isFinite(c.dist_m) ? fmt(Math.round(c.dist_m)) + 'm' : '자료 없음'} · 오르막 ${Number.isFinite(c.climb_m) ? this.one(c.climb_m) + 'm' : '자료 없음'}</p></div>`
        : '';
    const bars = [
      ['역까지 걷기', c.parts?.station?.[on ? 'on' : 'off']],
      ['버스', c.parts?.bus],
      ['주차', c.parts?.parking],
    ]
      .map(
        ([label, n]) =>
          `<div role="listitem"><span>${label}</span><span class="access-track"><i style="width:${Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0}%"></i></span><b>${Number.isFinite(n) ? this.one(n) : '없음'}</b></div>`,
      )
      .join('');
    redraw(
      box,
      `<div class="access-pair">${card('on', '경사 반영')}${card('off', '경사 미반영')}</div>
      <p class="hint">순위는 부산 ${count}개 동 기준</p>
      <p class="access-diff">${diff}</p>
      ${walk}
      <span class="access-label">점수를 만든 요소</span>
      <div class="access-bars" role="list">${bars}</div>
      <p class="hint">막대: 부산 ${count}개 동 안의 백분위(0~100). 역은 ${on ? '경사를 반영한' : '평지로 친'} 걷는 시간이 짧을수록 큽니다.</p>
      <button type="button" class="access-switch" role="switch" aria-checked="${on}" data-keep="slope"><span class="access-switch-track"><i></i></span>경사 반영</button>
      <details class="hint"><summary>점수 계산 기준</summary><p>임시 식입니다. 역까지 걷는 시간(거리 ÷ 시속 5km, 경사 반영 시 오르막 10m당 1분 추가 — 네이스미스 규칙에서 가져온 임시 환산), 버스(주변 정류장·노선 수), 공영 주차면 수를 각각 부산 ${count}개 동 안의 백분위로 바꿔 평균했습니다. 음식·주점 가게 기준 동네 평균이며, 요소와 비중은 팀이 정한 값이 아닙니다.</p></details>`,
    );
  }
  /* 비교 화면 아래에 붙이는 칸. 두 곳 이상에 자료가 있을 때만 만든다. */
  renderCompare() {
    const body = $('comparisonBody'),
      old = $('compareLiving');
    const hot = this.state.unit === 'hotplace';
    const areaFor = id => {
      if (!hot)
        return {
          a: this.app.context.area(id),
        };
      const p = this.app.context.hotplace(id),
        a = p && this.app.context.area(p.dongs.find(d => d.main)?.id);
      return {
        a,
        name: a && p.name + ' · ' + a.name,
      };
    };
    const picked =
      this.app.context.data && body
        ? (this.state.pins || [])
            .map((id, i) => ({
              ...areaFor(id),
              color: colors[i],
            }))
            .filter(z => z.a)
        : [];
    const series = picked
      .filter(z => hasHours(z.a.living?.visit))
      .map(z => ({
        name: z.name || z.a.name,
        color: z.color,
        values: z.a.living.visit,
      }));
    if (picked.length < 2 || series.length < 2) {
      old?.remove();
      return;
    }
    let box = old;
    if (!box) {
      box = document.createElement('section');
      box.id = 'compareLiving';
      box.className = 'context-section living-compare';
      this.bind(box);
      const report = $('comparisonReport');
      if (report) report.before(box);
      else body.append(box);
    }
    const on = this.#slopeNow(),
      score = (z, key) =>
        Number.isFinite(z.a.access_score?.score?.[key]) ? this.one(z.a.access_score.score[key]) + '점' : '자료 없음';
    const rows = picked
      .map(z => {
        const v = hasHours(z.a.living?.visit) ? z.a.living : null;
        return `<tr><th scope="row"><i style="background:${z.color}"></i>${esc(z.name || z.a.name)}</th><td>${v ? fmt(averageOf(v)) + '명' : '자료 없음'}</td><td>${v ? (Number.isInteger(v.peak) ? v.peak : peakOf(v.visit)) + '시' : '자료 없음'}</td><td class="${on ? 'is-current' : ''}">${score(z, 'on')}</td><td class="${on ? '' : 'is-current'}">${score(z, 'off')}</td></tr>`;
      })
      .join('');
    redraw(
      box,
      `<h2>${hot ? '걸친 동네의 시간대별 방문인구 <small>주된 행정동</small>' : '시간대별 방문인구'}</h2>${hot ? '<p class="hint">상권 값이 아니라 상권이 가장 넓게 걸친 행정동 전체의 값입니다. 소상공인365 유동인구와 다른 자료입니다.</p>' : ''}${hourChart(
        series,
        {
          hour: this.#hourNow(),
          wide: true,
          label: '동네별 방문인구 시간대별 그래프',
        },
      )}
      <div class="living-table-wrap"><table class="living-table"><thead><tr><th scope="col">${hot ? '상권 · 주된 동네' : '동네'}</th><th scope="col">하루 평균</th><th scope="col">가장 붐비는 시각</th><th scope="col">접근성 점수<small>경사 반영</small></th><th scope="col">접근성 점수<small>경사 미반영</small></th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="hint">방문인구는 통신사 기지국 신호로 센 값이며 가게 손님 수가 아닙니다${this.app.context.data.living?.period ? ' · ' + esc(this.app.context.data.living.period) + ' 평균' : ''}. 접근성 점수는 임시 식입니다.</p>`,
    );
  }
  start() {
    const box = $('livingBody'),
      accessBox = $('accessBody');
    this.bind(box);
    box.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.kind) {
        this.#kind = button.dataset.kind;
        this.renderVisit();
      } else if (button.dataset.act === 'color' && typeof this.app.overlay?.toggleLayer === 'function')
        this.app.overlay.toggleLayer('visit');
      else if (button.dataset.act === 'average') this.#pickHour(null);
    });
    accessBox.addEventListener('click', event => {
      if (!event.target.closest('.access-switch')) return;
      if (typeof this.app.overlay?.setSlopeOn === 'function') this.app.overlay.setSlopeOn(!this.#slopeNow());
      else {
        this.state.slopeOn = !this.#slopeNow();
        this.renderAccess();
        if (this.state.drawer === 'compare') this.renderCompare();
      }
    });
    // comparison() 전체를 다시 부르면 지도 상태 알림이 또 나가므로 붙인 칸만 다시 그린다.
    window.addEventListener('overlay-state-change', () => {
      this.renderVisit();
      this.renderAccess();
      this.app.dongPanel.renderGroupHeads();
      if (this.state.drawer === 'compare') this.renderCompare();
    });
  }
  // 주요상권 화면 "걸친 동네" 묶음의 방문인구 칸. 시각을 바꾸지 않고 값만 보여 준다.
  spanVisit(a) {
    const v = a?.living;
    if (!v || !hasHours(v.visit))
      return '<h3>방문인구</h3><p class="hint">이 동네의 시간대별 방문인구 자료가 없습니다.</p>';
    const rows = this.app.context.data.areas.filter(x => hasHours(x.living?.visit)),
      avg = averageOf(v),
      rank = 1 + rows.filter(x => averageOf(x.living) > avg).length;
    const peak = Number.isInteger(v.peak) ? v.peak : peakOf(v.visit);
    return `<h3>방문인구 <small>${esc(this.app.context.data.living?.period || '')} 평균</small></h3><p class="context-number">${fmt(avg)}<small>명 · 하루 평균</small></p>
      <p class="living-facts"><span>부산 ${rows.length}개 동 중 <b>${rank}위</b></span><span>가장 붐비는 시각 <b>${peak}시</b></span></p>
      <p class="living-facts"><span>동네 유형 <b>${esc(v.type || '자료 없음')}</b></span><span>붐비는 시간대 <b>${esc(v.rhythm || '자료 없음')}</b></span></p>
      ${v.note ? `<p class="living-note" role="note"><b>주의</b><span>${esc(v.note)}</span></p>` : ''}
      ${hourChart(
        [
          {
            name: '방문인구',
            color: kinds.visit.color,
            values: v.visit,
          },
        ],
        {
          label: a.name + ' 방문인구 시간대별 그래프',
        },
      )}
      <p class="hint">통신사 기지국 신호로 센 값입니다. 그 동에 살지도 일하지도 않는데 그 시간에 있는 사람 수이며 가게 손님 수가 아닙니다. 동네 유형·붐비는 시간대는 생활인구로 나눈 임시 분류입니다.</p>`;
  }
}
