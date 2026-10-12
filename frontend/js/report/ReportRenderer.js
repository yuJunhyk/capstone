const e = x =>
  String(x ?? '').replace(
    /[&<>"']/g,
    c =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c],
  );

const n = x =>
  Number.isFinite(x)
    ? x.toLocaleString('ko-KR', {
        maximumFractionDigits: 1,
      })
    : '미제공';

const percent = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);

const colors = ['#f04e6a', '#2869de', '#15988e'];

const lab = (report, k) => metric(report.records[0], k)?.label || k;

const metric = (r, key) => r.indicators.find(m => m.key === key);

function section(title, period, body, index) {
  return (
    '<section class="r-section"><header class="r-section-head"><h2><span>' +
    String(index).padStart(2, '0') +
    '</span>' +
    e(title) +
    '</h2>' +
    (period ? '<p>' + e(period) + '</p>' : '') +
    '</header>' +
    body +
    '</section>'
  );
}

function note(html) {
  return '<p class="r-comment">' + html + '</p>';
}

function big(value, unit, label) {
  return (
    '<div class="r-big"><span>' +
    e(label) +
    '</span><strong>' +
    n(value) +
    '<small>' +
    e(Number.isFinite(value) ? unit : '') +
    '</small></strong></div>'
  );
}

function legend(records) {
  return (
    '<div class="r-legend">' +
    records.map((r, i) => '<span><i style="background:' + colors[i % 3] + '"></i>' + e(r.name) + '</span>').join('') +
    '</div>'
  );
}

// 주요상권 화면이면 상권 단위 문구를 쓴다.
const hot = report => report.unit === 'hotplace';

function winners(report, keys) {
  return keys
    .map(k => {
      const rows = report.records.map((r, i) => ({
          r,
          i,
          m: metric(r, k),
        })),
        valid = rows.filter(x => Number.isFinite(x.m?.value));
      const max = valid.length ? Math.max(...valid.map(x => x.m.value)) : null;
      return (
        '<div class="r-duel"><h3>' +
        e(rows[0].m?.label || k) +
        '</h3><div>' +
        rows
          .map(
            ({ r, i, m }) =>
              '<span class="' +
              (Number.isFinite(m?.value) && m.value === max ? 'is-high' : '') +
              '" style="--series:' +
              colors[i] +
              '"><strong>' +
              n(m?.value) +
              '<small>' +
              e(Number.isFinite(m?.value) ? m.unit : '') +
              '</small></strong></span>',
          )
          .join('') +
        '</div></div>'
      );
    })
    .join('');
}

// 걸친 동네 값(주된 행정동의 값)은 원래 지표와 섞지 않고 한 묶음으로 따로 보여 준다.
function extraDuels(report) {
  const x = report.extra,
    keys = (x?.keys || []).filter(k => report.records.some(r => metric(r, k)));
  return keys.length
    ? '<div class="r-extra"><h3 class="r-extra-title">' +
        e(x.title) +
        ' <small>주된 행정동</small></h3>' +
        winners(report, keys) +
        '<p class="r-extra-note">' +
        e(x.note) +
        '</p></div>'
    : '';
}

function columns(rows, unit) {
  const valid = rows.filter(r => Number.isFinite(r.value)),
    max = Math.max(0, ...valid.map(r => r.value));
  return (
    '<div class="r-columns" role="img" aria-label="' +
    e(rows.map(r => r.name + ' ' + n(r.value) + unit).join(', ')) +
    '">' +
    rows
      .map(
        (r, i) =>
          '<div class="r-column ' +
          (Number.isFinite(r.value) && r.value === max ? 'is-high' : '') +
          '"><strong style="color:' +
          (r.color || colors[0]) +
          '">' +
          n(r.value) +
          '<small>' +
          e(Number.isFinite(r.value) ? unit : '') +
          '</small></strong><div class="r-column-space"><i style="height:' +
          (max > 0 && Number.isFinite(r.value) ? (r.value / max) * 100 : 0) +
          '%;background:' +
          (r.color || colors[i % 3]) +
          '"></i></div><span>' +
          e(r.name) +
          '</span></div>',
      )
      .join('') +
    '</div>'
  );
}

function gauge(m) {
  const max = Number.isFinite(m.sample_max) ? m.sample_max : Math.max(m.value || 0, m.sample_median || 0),
    v = Number.isFinite(m.value) ? Math.max(0, Math.min(100, (m.value / (max || 1)) * 100)) : 0;
  return (
    '<div class="r-gauge"><svg viewBox="0 0 460 265" role="img" aria-label="월 평균 매출 ' +
    n(m.value) +
    '만원, 주요상권 최댓값 ' +
    n(max) +
    '만원"><path d="M50 208 A180 180 0 0 1 410 208" fill="none" stroke="#edf0f5" stroke-width="24" stroke-linecap="round"/><path d="M50 208 A180 180 0 0 1 410 208" fill="none" stroke="#f04e6a" stroke-width="24" stroke-linecap="round" pathLength="100" stroke-dasharray="' +
    v +
    ' 100"/><text class="g-label" x="230" y="146" text-anchor="middle">월 평균 매출</text><text class="g-value" x="230" y="196" text-anchor="middle">' +
    n(m.value) +
    '<tspan class="g-unit"> 만원</tspan></text><text class="g-edge" x="42" y="248">0</text><text class="g-edge" x="418" y="248" text-anchor="end">최대 ' +
    n(max) +
    '만원</text></svg></div>'
  );
}

function stack(rows) {
  const total = rows.reduce((a, r) => a + (Number.isFinite(r.value) ? r.value : 0), 0);
  if (total <= 0) return '<p class="r-no-data">표시할 구성비가 없습니다.</p>';
  return (
    '<div class="r-stack" role="img" aria-label="' +
    e(rows.map(r => r.name + ' ' + n(percent(r.value, total)) + '%').join(', ')) +
    '">' +
    rows
      .map(
        (r, i) =>
          '<i style="width:' +
          (r.value / total) * 100 +
          '%;background:' +
          (r.color || colors[i % 3]) +
          '">' +
          (r.value / total >= 0.14 ? n(percent(r.value, total)) + '%' : '') +
          '</i>',
      )
      .join('') +
    '</div><div class="r-stack-key">' +
    rows
      .map(
        (r, i) =>
          '<span><i style="background:' +
          (r.color || colors[i % 3]) +
          '"></i>' +
          e(r.name) +
          ' <b>' +
          n(percent(r.value, total)) +
          '%</b></span>',
      )
      .join('') +
    '</div>'
  );
}

function genderPie(male, female) {
  const total = male + female;
  if (!Number.isFinite(total) || total <= 0) return '<p class="r-no-data">성별 자료가 없습니다.</p>';
  const rows = [
    {
      name: '남성',
      value: male,
      color: colors[1],
    },
    {
      name: '여성',
      value: female,
      color: colors[0],
    },
  ];
  let angle = -Math.PI / 2;
  const shapes = rows
    .map(r => {
      const share = r.value / total,
        start = angle;
      angle += share * 2 * Math.PI;
      if (share <= 0) return '';
      const sx = 120 + 100 * Math.cos(start),
        sy = 120 + 100 * Math.sin(start),
        ex = 120 + 100 * Math.cos(angle),
        ey = 120 + 100 * Math.sin(angle),
        mid = start + share * Math.PI;
      const x = 120 + (share === 1 ? 0 : 57 * Math.cos(mid)),
        y = 120 + (share === 1 ? 0 : 57 * Math.sin(mid));
      const shape =
        share >= 1
          ? '<circle cx="120" cy="120" r="100" fill="' + r.color + '"/>'
          : '<path d="M120 120 L' +
            sx +
            ' ' +
            sy +
            ' A100 100 0 ' +
            (share > 0.5 ? 1 : 0) +
            ' 1 ' +
            ex +
            ' ' +
            ey +
            ' Z" fill="' +
            r.color +
            '"/>';
      return (
        shape +
        (share >= 0.12
          ? '<text x="' +
            x +
            '" y="' +
            (y - 7) +
            '" text-anchor="middle"><tspan class="r-pie-name">' +
            r.name +
            '</tspan><tspan class="r-pie-value" x="' +
            x +
            '" dy="26">' +
            n(percent(r.value, total)) +
            '%</tspan></text>'
          : '')
      );
    })
    .join('');
  return (
    '<div class="r-gender-pie"><svg viewBox="0 0 240 240" role="img" aria-label="성별 비중: 남성 ' +
    n(percent(male, total)) +
    '%, 여성 ' +
    n(percent(female, total)) +
    '%">' +
    shapes +
    '</svg>' +
    (male / total < 0.12 || female / total < 0.12
      ? '<p>남성 ' + n(percent(male, total)) + '% · 여성 ' + n(percent(female, total)) + '%</p>'
      : '') +
    '</div>'
  );
}

function composition(c) {
  if (!c?.rows?.length) return '<p class="r-no-data">선택 업종의 점포가 없습니다.</p>';
  const rows = [...c.rows].sort((a, b) => b.value - a.value);
  if (rows.length === 1 && Number.isFinite(c.allTotal)) {
    const share = percent(c.total, c.allTotal);
    return (
      '<div class="r-split"><div>' +
      big(c.total, '개', rows[0].name) +
      note('전체 점포 ' + n(c.allTotal) + '개 중 <b>' + n(share) + '%</b>입니다.') +
      '</div><div class="r-donut"><svg viewBox="0 0 210 210" role="img" aria-label="' +
      e(rows[0].name) +
      ' 비중 ' +
      share +
      '%"><circle cx="105" cy="105" r="77" fill="none" stroke="#edf0f5" stroke-width="25"/><circle cx="105" cy="105" r="77" fill="none" stroke="#f04e6a" stroke-width="25" pathLength="100" stroke-dasharray="' +
      share +
      ' ' +
      (100 - share) +
      '" transform="rotate(-90 105 105)"/><text x="105" y="116" text-anchor="middle">' +
      share +
      '%</text></svg></div></div>'
    );
  }
  const top = rows.slice(0, 4).map((r, i) => ({
      ...r,
      color: [colors[0], colors[1], colors[2], '#8b75c9'][i],
    })),
    rest = rows.slice(4).reduce((n, r) => n + r.value, 0);
  if (rest)
    top.push({
      name: '그 외',
      value: rest,
      color: '#c6cedb',
    });
  return (
    '<div class="r-composition-total">' +
    big(c.total, '개', c.scope + ' 점포') +
    '</div>' +
    stack(top) +
    note('<b>' + e(rows[0].name) + '</b> ' + n(rows[0].value) + '개로 가장 많습니다.')
  );
}

function ageGroups(p, kind = 'all') {
  const a = p.values[kind].age_bands,
    keys = [
      '0~9세',
      '10~19세',
      '20~29세',
      '30~39세',
      '40~49세',
      '50~59세',
      '60~69세',
      '70~79세',
      '80~89세',
      '90~99세',
      '100세 이상',
    ].map(k => a[k] || 0);
  return [keys[0] + keys[1], keys[2], keys[3], keys[4], keys[5], keys.slice(6).reduce((a, b) => a + b, 0)];
}

function benchmark(m, place = false) {
  const rows = [
    {
      name: '선택 지역',
      value: m.value,
      color: colors[0],
    },
    {
      name: (m.sample_count || '') + (place ? '상권 중앙값' : '개 동 중앙값'),
      value: m.sample_median,
      color: m.sample_median > m.value ? colors[1] : '#aac7f8',
    },
  ];
  return columns(rows, m.unit);
}

// 한 곳 리포트의 지표 표 묶음. 주요상권은 걸친 동네 값 묶음이 여기에 들어간다.
function groupTables(report, r, index) {
  let html = '';
  for (const g of report.groups || []) {
    const rows = g.keys.map(k => metric(r, k)).filter(Boolean);
    if (rows.length)
      html += section(
        g.title,
        '',
        '<div class="r-table-wrap"><table><thead><tr><th>지표</th><th>값</th><th>순위</th><th>' +
          (hot(report) ? '주요상권 중앙값' : '부산 중앙값') +
          '</th></tr></thead><tbody>' +
          rows
            .map(
              x =>
                '<tr><th>' +
                e(x.label) +
                ' <small>' +
                e(x.period) +
                '</small></th><td><b>' +
                n(x.value) +
                '</b> ' +
                e(Number.isFinite(x.value) ? x.unit : '') +
                '</td><td>' +
                (Number.isFinite(x.rank) ? x.rank + '위' : '—') +
                '</td><td>' +
                n(x.sample_median) +
                ' ' +
                e(x.unit) +
                '</td></tr>',
            )
            .join('') +
          '</tbody></table></div>' +
          (g.note
            ? note(
                e(g.note) +
                  (hot(report)
                    ? ' 순위·중앙값은 주요상권 ' + report.sample_size + '곳의 주된 동 값끼리 비교한 것입니다.'
                    : ''),
              )
            : ''),
        ++index.value,
      );
  }
  return html;
}

/** 리포트와 비교표를 HTML 로 그린다. 받은 결과 사본만 읽고 지도 상태와 수치는 바꾸지 않는다. */
export class ReportRenderer {
  bars(rows, unit) {
    const max = Math.max(0, ...rows.map(r => (Number.isFinite(r.value) ? r.value : 0)));
    return (
      '<div class="r-bars">' +
      rows
        .map(
          (r, i) =>
            '<div class="r-bar-row"><div class="r-bar-label"><span>' +
            e(r.name) +
            '</span><strong>' +
            n(r.value) +
            (Number.isFinite(r.value) ? '<small>' + e(unit) + '</small>' : '') +
            '</strong></div><div class="r-track"><i class="' +
            (r.reference ? 'reference' : 'series-' + (i % 3)) +
            '" style="width:' +
            (max > 0 && Number.isFinite(r.value) ? (r.value / max) * 100 : 0) +
            '%"></i></div></div>',
        )
        .join('') +
      '<span class="r-baseline">0 기준 · 막대 길이는 값에 비례</span></div>'
    );
  }
  insight(rows, median, unit) {
    const valid = rows.filter(r => Number.isFinite(r.value));
    if (!valid.length) return '현재 선택 조건의 수치가 제공되지 않았습니다.';
    if (rows.length === 1) {
      const v = valid[0].value;
      if (!Number.isFinite(median)) return '선택 지역의 값은 ' + n(v) + unit + '입니다.';
      if (v === median) return '비교 집단의 중앙값과 같습니다.';
      return median > 0
        ? '비교 집단 중앙값보다 ' +
            n(Math.abs(((v - median) / median) * 100)) +
            '% ' +
            (v > median ? '높습니다.' : '낮습니다.')
        : '비교 집단 중앙값은 ' + n(median) + unit + '입니다.';
    }
    const max = Math.max(...valid.map(r => r.value)),
      leaders = valid.filter(r => r.value === max);
    return leaders.length > 1
      ? leaders.map(r => r.name).join(' · ') + '의 값은 모두 ' + n(max) + unit + '입니다.'
      : '선택한 ' + rows.length + '곳 중 최댓값은 ' + leaders[0].name + '의 ' + n(max) + unit + '입니다.';
  }
  radarData(report) {
    const keys = (report.radar_keys || []).filter(k =>
      report.records.every(r => {
        const m = metric(r, k);
        return m && Number.isFinite(m.value) && Number.isFinite(m.sample_max) && m.sample_max > 0;
      }),
    );
    return {
      keys,
      series: report.records.map(r => ({
        name: r.name,
        values: keys.map(k => {
          const m = metric(r, k);
          return Math.max(0, Math.min(100, (m.value / m.sample_max) * 100));
        }),
      })),
    };
  }
  #radar(report) {
    const data = this.radarData(report);
    if (data.keys.length < 3) return '';
    const count = data.keys.length,
      cx = 230,
      cy = 204,
      radius = 138;
    const point = (i, scale) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / count;
      return [cx + Math.cos(a) * radius * scale, cy + Math.sin(a) * radius * scale];
    };
    const polygon = scale => data.keys.map((_, i) => point(i, scale).join(',')).join(' ');
    const rings = [0.25, 0.5, 0.75, 1]
      .map(v => '<polygon points="' + polygon(v) + '" fill="' + (v === 1 ? '#f7f9fc' : 'none') + '" stroke="#dce3ee"/>')
      .reverse()
      .join('');
    const axes = data.keys
      .map((k, i) => {
        const p = point(i, 1),
          t = point(i, 1.27);
        return (
          '<line x1="' +
          cx +
          '" y1="' +
          cy +
          '" x2="' +
          p[0] +
          '" y2="' +
          p[1] +
          '" stroke="#dce3ee"/><text x="' +
          t[0] +
          '" y="' +
          (t[1] + 5) +
          '" text-anchor="middle">' +
          e(lab(report, k)) +
          '</text>'
        );
      })
      .join('');
    const shapes = data.series
      .map(
        (s, i) =>
          '<polygon points="' +
          s.values.map((v, j) => point(j, v / 100).join(',')).join(' ') +
          '" fill="' +
          colors[i] +
          '" fill-opacity=".13" stroke="' +
          colors[i] +
          '" stroke-width="3"/>' +
          s.values
            .map((v, j) => {
              const p = point(j, v / 100);
              return (
                '<circle cx="' +
                p[0] +
                '" cy="' +
                p[1] +
                '" r="4" fill="' +
                colors[i] +
                '"><title>' +
                e(s.name) +
                ' · ' +
                e(lab(report, data.keys[j])) +
                ' ' +
                n(v) +
                '</title></circle>'
              );
            })
            .join(''),
      )
      .join('');
    return (
      '<div class="r-radar"><svg viewBox="0 0 460 405" role="img" aria-label="지역별 ' +
      data.keys.length +
      '개 규모 지표 겹침 비교">' +
      rings +
      axes +
      shapes +
      '</svg><p>' +
      (hot(report)
        ? '각 축: 주요상권 ' + report.sample_size + '곳의 최대값 = 100'
        : '각 축: 부산 행정동 전체의 최댓값 = 100') +
      '</p></div>'
    );
  }
  comparison(report, { compact = false } = {}) {
    const keys = (report.compare_keys || report.records[0].indicators.map(m => m.key)).filter(k =>
      report.records.some(r => metric(r, k)),
    );
    const headline = keys
      .slice(0, 3)
      .map(k => {
        const a = report.records
          .map(r => ({
            name: r.name,
            value: metric(r, k)?.value,
          }))
          .filter(x => Number.isFinite(x.value));
        if (!a.length) return '';
        const max = Math.max(...a.map(x => x.value)),
          leaders = a.filter(x => x.value === max);
        return (
          '<span>' +
          e(lab(report, k)) +
          ' <b style="color:' +
          colors[report.records.findIndex(r => r.name === leaders[0].name)] +
          '">' +
          (leaders.length > 1 ? '동률' : e(leaders[0].name)) +
          '</b></span>'
        );
      })
      .join('');
    const explanations = keys
      .slice(0, 3)
      .map(k => {
        const rows = report.records
          .map((r, i) => ({
            r,
            i,
            m: metric(r, k),
          }))
          .filter(x => Number.isFinite(x.m?.value))
          .sort((a, b) => b.m.value - a.m.value);
        if (rows.length < 2) return '';
        const a = rows[0],
          b = rows[1],
          gap = a.m.value - b.m.value;
        return (
          e(a.m.label) +
          ' · ' +
          (gap === 0
            ? e(a.r.name) + ' = ' + e(b.r.name) + ' (' + n(a.m.value) + e(a.m.unit) + ')'
            : '<b style="color:' +
              colors[a.i] +
              '">' +
              e(a.r.name) +
              '</b> ' +
              n(a.m.value) +
              e(a.m.unit) +
              ' › ' +
              e(b.r.name) +
              ' ' +
              n(b.m.value) +
              e(b.m.unit) +
              ' <b>(차이 ' +
              n(gap) +
              e(a.m.unit) +
              ')</b>')
        );
      })
      .filter(Boolean)
      .join('<br>');
    return (
      '<div data-count="' +
      report.records.length +
      '" class="compare-visual' +
      (compact ? ' is-compact' : '') +
      '">' +
      legend(report.records) +
      '<div class="r-compare-overview">' +
      this.#radar(report) +
      '<div class="r-duels">' +
      winners(report, keys) +
      extraDuels(report) +
      '</div></div>' +
      note('<strong>비교 해설</strong>' + (explanations || '<span class="r-leaders">' + headline + '</span>')) +
      '</div>'
    );
  }
  population(p, admin = false) {
    if (!p?.values?.all?.total) return '<p class="r-no-data">인구 자료가 없습니다.</p>';
    const bands = ['19세 이하', '20대', '30대', '40대', '50대', '60세 이상'],
      male = ageGroups(p, 'male'),
      female = ageGroups(p, 'female'),
      a = male.map((v, i) => v + female[i]),
      total = p.values.all.total,
      best = a.indexOf(Math.max(...a));
    const rows = bands.map((name, i) => ({
      name,
      value: percent(a[i], total),
      color: i === best ? colors[0] : '#aac7f8',
    }));
    return (
      '<p class="r-location">' +
      e(p.name) +
      ' · ' +
      (admin ? '행정동 전체' : '주변 행정동 전체') +
      '</p><div class="r-pop-top">' +
      big(total, '명', '주민등록 인구') +
      '<div>' +
      genderPie(p.values.male.total, p.values.female.total) +
      '</div></div>' +
      columns(rows, '%') +
      note('<b>' + bands[best] + '</b> 인구 비중이 <b>' + n(percent(a[best], total)) + '%</b>로 가장 높습니다.') +
      '<details class="r-data"><summary>성별·연령 수치</summary><table><tbody>' +
      bands
        .map((b, i) => '<tr><th>' + b + '</th><td>남 ' + n(male[i]) + '명</td><td>여 ' + n(female[i]) + '명</td></tr>')
        .join('') +
      '</tbody></table></details>'
    );
  }
  // 주요상권 한 곳: prototype 의 상권 리포트 순서(매출 → 업종 → 유동인구 → 고른 지표) 뒤에 걸친 동네 값을 붙인다.
  #placeSections(report, r, chosen, index) {
    let html = '';
    const sales = metric(r, 'sales'),
      shops = metric(r, 'shops'),
      floating = metric(r, 'floating');
    if (sales)
      html += section(
        '매출 분석',
        sales.period,
        gauge(sales) +
          note(
            e(
              this.insight(
                [
                  {
                    name: r.name,
                    value: sales.value,
                  },
                ],
                sales.sample_median,
                sales.unit,
              ),
            ).replace('비교 집단 중앙값', '주요상권 중앙값 <b>' + n(sales.sample_median) + '만원</b>'),
          ),
        ++index.value,
      );
    if (shops)
      html += section(
        '업종 분석',
        shops.period,
        benchmark(shops, true) +
          note(
            '선택 업종 업소 수 <b>' +
              n(shops.value) +
              '개</b> · ' +
              report.sample_size +
              '상권 중 <b>' +
              (Number.isFinite(shops.rank) ? shops.rank + '위' : '미제공') +
              '</b>',
          ),
        ++index.value,
      );
    if (floating)
      html += section(
        '유동인구 분석 · 지역 전체',
        floating.period,
        '<div class="r-split">' +
          big(floating.value, '명', '일 평균 유동인구') +
          '<div class="r-fact"><span>주요상권 중앙값</span><strong>' +
          n(floating.sample_median) +
          '<small>명</small></strong></div></div>' +
          note(
            e(
              this.insight(
                [
                  {
                    name: r.name,
                    value: floating.value,
                  },
                ],
                floating.sample_median,
                '명',
              ),
            ),
          ),
        ++index.value,
      );
    const m = metric(r, chosen);
    if (m && !['sales', 'shops', 'floating'].includes(chosen) && !m.group)
      html += section(m.definition + ' · 지역 전체', m.period, benchmark(m, true), ++index.value);
    const spanned = (report.spanned || []).find(x => x.name === r.name);
    if (spanned)
      html += section(
        '걸친 동네',
        '',
        '<p class="r-location">' +
          spanned.dongs.map(d => e(d.name) + ' ' + n(d.share) + '%' + (d.main ? ' (주된 동)' : '')).join(' · ') +
          '</p>' +
          note('상권 넓이 가운데 각 행정동에 걸친 비율입니다. 아래 걸친 동네 값은 주된 동 전체의 값입니다.'),
        ++index.value,
      );
    return html + groupTables(report, r, index);
  }
  render(report, { metric: chosen } = {}) {
    const records = report.records;
    if (!records?.length) return '<p class="empty">선택한 지역이 없습니다.</p>';
    const place = hot(report),
      kind = place ? '상권' : '동네';
    const single = records.length === 1,
      r = records[0],
      title = single ? r.name : (place ? '주요상권 ' : '동네 ') + records.length + '곳 비교';
    const industry = report.industry || '전체 업종';
    let html =
        '<div class="visual-report"><header class="r-title"><span>' +
        e(report.brand || '부산 상권분석') +
        ' · ' +
        kind +
        ' 리포트</span><h1>' +
        e(title) +
        '</h1><div class="r-scope">' +
        e(single ? r.address : records.map(r => r.name).join(' · ')) +
        '<b>' +
        e(industry) +
        '</b></div></header>',
      index = 0;
    if (!single) html += section('비교 분석', '', this.comparison(report), ++index);
    else if (place) {
      const at = {
        value: index,
      };
      html += this.#placeSections(report, r, chosen, at);
      index = at.value;
    } else {
      const m = metric(r, chosen) || r.indicators[0];
      html += section(
        m.definition,
        m.period,
        benchmark(m) +
          note(
            '부산 ' +
              m.sample_count +
              '개 동 가운데 <b>' +
              (Number.isFinite(m.rank) ? m.rank + '위' : '자료 없음') +
              '</b> (값이 큰 순서) · ' +
              e(
                this.insight(
                  [
                    {
                      name: r.name,
                      value: m.value,
                    },
                  ],
                  m.sample_median,
                  m.unit,
                ),
              ),
          ),
        ++index,
      );
      const at = {
        value: index,
      };
      html += groupTables(report, r, at);
      index = at.value;
    }
    for (const c of report.composition || [])
      html += section(single ? '업종 구성' : c.name + ' · 업종 구성', '2026.06', composition(c), ++index);
    const populations = [...new Map((report.populations || []).filter(Boolean).map(p => [p.code, p])).values()];
    for (const p of populations)
      html += section(
        place
          ? single
            ? '주변 인구 분석'
            : p.name + ' · 주변 인구 분석'
          : single
            ? '인구 구조'
            : p.name + ' · 인구 구조',
        String(p.period).replace('-', '.'),
        this.population(p, !place),
        ++index,
      );
    html +=
      '<details class="report-method"><summary>전체 수치·자료 출처</summary>' +
      records
        .map(
          r =>
            '<h3>' +
            e(r.name) +
            '</h3><div class="r-table-wrap"><table><thead><tr><th>지표</th><th>값</th><th>기준</th></tr></thead><tbody>' +
            r.indicators
              .map(
                m =>
                  '<tr><th>' +
                  e(m.definition) +
                  '</th><td>' +
                  n(m.value) +
                  ' ' +
                  e(m.unit) +
                  '</td><td>' +
                  e(m.period) +
                  '</td></tr>',
              )
              .join('') +
            '</tbody></table></div>',
        )
        .join('') +
      '<p>' +
      e(report.method) +
      '</p><p>레이더는 지표별 ' +
      (place ? '보유 주요상권' : '부산 행정동') +
      ' 최댓값 대비 상대 크기입니다. 추천 점수가 아닙니다.</p><ul>' +
      (report.limitations || []).map(x => '<li>' + e(x) + '</li>').join('') +
      '</ul>' +
      (place
        ? '<a href="' +
          e(report.source) +
          '" target="_blank" rel="noopener">소상공인365</a>' +
          (report.sources?.population
            ? ' · <a href="' + e(report.sources.population) + '" target="_blank" rel="noopener">주민등록 인구</a>'
            : '')
        : '') +
      '</details></div>';
    return html;
  }
}
