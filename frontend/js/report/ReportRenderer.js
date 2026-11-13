import { reportIcon } from './ReportIcons.js';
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

// 원값과 전체 시점 이름을 DOM에 전달한다. 축 눈금 생략과 상세 조회를 분리한다.
function tip(title, rows) {
  const detail = { title, rows };
  return ' tabindex="0" data-report-tip="' + e(JSON.stringify(detail)) + '" aria-label="' + e(title + ': ' + rows.map(r => r.label + ' ' + (Number.isFinite(r.value) ? r.value + (r.unit || '') : '미제공')).join(', ')) + '"';
}
function metricTip(record, value, key) {
  return tip(record.name, [{ label: value?.label || key, value: value?.value, unit: value?.unit || '' }]);
}
function seriesAttrs(labels, series, metric, left, right, top, bottom) {
  return ' tabindex="0" data-report-series="' + e(JSON.stringify({ labels, series, metric, left, right, top, bottom })) + '" aria-label="' + e(metric + ' 상세 조회. 좌우 방향키로 시점 이동, Home 처음, End 마지막, Escape 닫기') + '"';
}
// 결측 구간을 선으로 이어 실제 관측값으로 오해하게 하지 않는다.
export function lineSegments(values, x, y) {
  const groups = [];
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) return;
    if (i === 0 || !Number.isFinite(values[i - 1])) groups.push([]);
    groups.at(-1).push([x(i), y(v)]);
  });
  return groups;
}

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


// -----------------------------------------------------------------------------
// 단일 주요상권용 새 리포트 UI
// -----------------------------------------------------------------------------
const mrPalette = {
  navy: '#17375e',
  blue: '#2f6fd6',
  sky: '#8fb4f4',
  mint: '#18a383',
  purple: '#7357dc',
  orange: '#f39a3d',
  coral: '#ef5a72',
  gray: '#7f8c9f',
};

const mrNumber = value => (Number.isFinite(value) ? n(value) : '미제공');

function mrSection(index, title, body) {
  return (
    '<section class="mr-section"><header class="mr-section-head"><h2><span>' +
    String(index).padStart(2, '0') +
    '</span>' +
    e(title) +
    '</h2></header>' +
    body +
    '</section>'
  );
}

function mrNote(html) {
  return '<div class="mr-note">' + html + '</div>';
}

function mrIconCard(label, value, sub, tone = 'blue', icon = '•', semantic = null) {
  return (
    '<div class="mr-kpi mr-tone-' +
    tone +
    (semantic ? ' mr-semantic mr-semantic-' + semantic : '') +
    '"><div class="mr-kpi-icon" aria-hidden="true">' +
    reportIcon(label) +
    '</div><div class="mr-kpi-copy"><span>' +
    e(label) +
    '</span><strong>' +
    value +
    '</strong>' +
    (sub ? '<small>' + e(sub) + '</small>' : '') +
    '</div></div>'
  );
}

function mrPanel(title, body, cls = '') {
  return '<div class="mr-panel ' + cls + '"><h3>' + e(title) + '</h3>' + body + '</div>';
}

function mrEmpty(text) {
  return '<div class="mr-empty"><span>자료 미제공</span><p>' + e(text) + '</p></div>';
}

function mrSvgLine(values, labels, { highlight = null, unit = '', area = true, zeroBaseline = true, detailLabels = labels, seriesName = '', metricLabel = '방문인구', chartWidth = 720, chartHeight = 230 } = {}) {
  detailLabels = values.map((_, i) => detailLabels[i] || '시점 ' + (i + 1) + ' (기간 미제공)');
  const valid = values.map((v, i) => ({ v, i })).filter(x => Number.isFinite(x.v));
  if (!valid.length) return mrEmpty('표시할 시계열 자료가 없습니다.');
  const width = chartWidth,
    height = chartHeight,
    left = 56,
    right = 18,
    top = 22,
    bottom = 42,
    innerW = width - left - right,
    innerH = height - top - bottom,
    rawMax = Math.max(...valid.map(x => x.v)),
    rawMin = Math.min(...valid.map(x => x.v)),
    spread = Math.max(1, rawMax - rawMin),
    padding = zeroBaseline ? 0 : Math.max(spread * 0.2, Math.abs(rawMax || 1) * 0.008, 1),
    max = zeroBaseline ? Math.max(rawMax, 1) : rawMax + padding,
    min = zeroBaseline ? Math.min(0, rawMin) : rawMin - padding,
    range = Math.max(1, max - min),
    x = i => left + (values.length <= 1 ? 0 : (i / (values.length - 1)) * innerW),
    y = v => top + innerH - ((v - min) / range) * innerH;
  const segments = lineSegments(values, x, y),
    path = segments.map(points => points.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ')).join(' '),
    areaPath = segments.map(points => points.map((p, i) => (i ? 'L' : 'M') + p.join(' ')).join(' ') +
      ' L ' + points.at(-1)[0] + ' ' + (top + innerH) + ' L ' + points[0][0] + ' ' + (top + innerH) + ' Z').join(' ');
  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map(r => {
      const yy = top + innerH * (1 - r),
        val = min + range * r;
      return (
        '<line x1="' + left + '" y1="' + yy + '" x2="' + (width - right) + '" y2="' + yy + '" stroke="#e6ebf2"/>' +
        '<text x="' + (left - 8) + '" y="' + (yy + 4) + '" text-anchor="end" class="mr-axis">' + mrNumber(val) + '</text>'
      );
    })
    .join('');
  const ticks = labels
    .map((label, i) => {
      if (!label) return '';
      return '<text x="' + x(i) + '" y="' + (height - 12) + '" text-anchor="middle" class="mr-axis">' + e(label) + '</text>';
    })
    .join('');
  const dots = valid
    .map(({ v, i }) => {
      const active = highlight === i;
      return (
        '<circle cx="' + x(i) + '" cy="' + y(v) + '" r="' + (active ? 6 : 3.5) + '" fill="' +
        (active ? mrPalette.coral : mrPalette.blue) +
        '" stroke="#fff" stroke-width="2"><title>' + e((detailLabels[i] || i) + ' ' + mrNumber(v) + unit) + '</title></circle>'
      );
    })
    .join('');
  return (
    '<svg' + seriesAttrs(detailLabels, [{ name: seriesName, values, unit }], metricLabel, left, width - right, top, height - bottom) + ' class="mr-line-chart" viewBox="0 0 ' + width + ' ' + height + '" role="group">' +
    grid +
    (area ? '<path d="' + areaPath + '" fill="rgba(47,111,214,.10)"/>' : '') +
    '<path d="' + path + '" fill="none" stroke="' + mrPalette.blue + '" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>' +
    dots +
    ticks +
    '</svg>'
  );
}

function mrBenchmarkCards(main, selectedLabel = '선택지역') {
  const rows = [
    [selectedLabel, main?.area?.living?.visit_avg, 'blue'],
    ['자치구 평균', main?.visitDistrictAverage, 'mint'],
    ['부산 평균', main?.visitBusanAverage, 'gray'],
  ];
  const max = Math.max(1, ...rows.map(r => (Number.isFinite(r[1]) ? r[1] : 0)));
  return (
    '<div class="mr-benchmark-row">' +
    rows
      .map(([label, value, tone]) =>
        '<div' + tip(label, [{ label: '방문인구', value, unit: '명' }]) + ' class="mr-benchmark mr-tone-' + tone + '"><span>' + e(label) + '</span><strong>' + mrNumber(value) + '<small>명</small></strong><i><b style="width:' +
        (Number.isFinite(value) ? Math.max(5, (value / max) * 100) : 0) +
        '%"></b></i></div>',
      )
      .join('') +
    '</div>'
  );
}

function mrDonutUnavailable() {
  return '<div class="mr-donut-empty"><div><span>—</span></div><p>방문객 성별 자료 미제공</p></div>';
}

// 주요상권·행정동 리포트의 강조 박스는 관측값의 요점만 담는다. 근거가 없는 문장은 생성하지 않는다.
function hpSummary(parts) {
  const text = parts.filter(Boolean).join(' ');
  return text ? mrNote(text) : '';
}

function hpComparisonSummary(comparison) {
  return hpSummary([['sales', '월 평균 매출', '만원'], ['shops', '업소 수', '개']].map(([key, label, unit]) => {
    const current = comparison?.rows.find(row => row.isCurrent)?.metrics[key]?.value;
    if (!Number.isFinite(current)) return '';
    const values = comparison.rows.map(row => row.metrics[key]?.value).filter(Number.isFinite);
    const rank = 1 + values.filter(v => v > current).length;
    const tied = values.filter(v => v === current).length > 1;
    return label + (key === 'sales' ? '은' : '는') + ' <b>' + n(current) + unit + '</b>' + (values.length > 1
      ? (key === 'shops' ? '로' : '으로') + ', 비교 가능한 ' + values.length + '개 상권 중 <b>' + (tied ? '공동 ' : '') + rank + '위</b>입니다.' : '입니다.');
  }));
}

function hpPeakSummary(labels, values, subject, unit, limit = Infinity) {
  if (!labels.length || values?.length !== labels.length || !values.every(v => Number.isFinite(v) && v >= 0 && v <= limit)) return '';
  const max = Math.max(...values), winners = labels.filter((_, i) => values[i] === max);
  if (winners.length === labels.length) return e(subject) + '은 모든 구간에서 <b>' + n(max) + unit + '</b>로 같습니다.';
  return e(subject) + '은 <b>' + winners.map(e).join('·') + ' (' + n(max) + unit + ')</b>에' + (winners.length > 1 ? ' 공동으로' : '') + ' 가장 높습니다.';
}

function hpVisitSummary(main) {
  const living = main?.area?.living, values = living?.visit || [];
  const average = living?.visit_avg, busan = main?.visitBusanAverage;
  const ratio = Number.isFinite(average) && average >= 0 && Number.isFinite(busan) && busan > 0 && Number.isFinite(average / busan) ? average / busan : null;
  return hpSummary([
    hpPeakSummary(values.map((_, i) => i + '시'), values, (main?.name || '주된 행정동') + ' 방문활동', '명'),
    Number.isFinite(average) && average >= 0 ? '하루 평균 방문인구는 <b>' + n(average) + '명</b>' +
      (ratio !== null ? '으로, 부산 평균의 <b>' + (ratio > 0 && ratio < 0.1 ? '0.1배 미만' : n(ratio) + '배') + '</b>입니다.' : '입니다.') : '',
  ]);
}

// 행정동 리포트 강조 박스도 주요상권처럼 관측값의 요점만 담는다. 자료 설명은 7번 데이터 기준에 모은다.
function dongVisitSummary(visit, series, pop, popPeriods) {
  const median = visit?.sample_median;
  const ratio = Number.isFinite(visit?.value) && visit.value >= 0 && Number.isFinite(median) && median > 0 ? visit.value / median : null;
  const known = pop.map((value, i) => (Number.isFinite(value) && value >= 0 ? i : -1)).filter(i => i >= 0);
  let trend = '';
  if (known.length >= 2) {
    const first = known[0], last = known[known.length - 1], delta = pop[last] - pop[first];
    const span = popPeriods[first] && popPeriods[last] ? '(' + e(String(popPeriods[first]).replace('-', '.')) + '→' + e(String(popPeriods[last]).replace('-', '.')) + ')' : '';
    trend = delta === 0
      ? '주민등록 인구는 <b>변동이 없습니다</b>' + span + '.'
      : '주민등록 인구는 <b>' + n(Math.abs(delta)) + '명 ' + (delta > 0 ? '증가' : '감소') + '</b>했습니다' + span + '.';
  }
  return hpSummary([
    hpPeakSummary(series.map((_, i) => i + '시'), series, '방문활동', '명'),
    ratio !== null ? '방문활동 규모는 부산 중앙값의 <b>' + (ratio > 0 && ratio < 0.1 ? '0.1배 미만' : n(ratio) + '배') + '</b>입니다.' : '',
    trend,
  ]);
}

function dongLivingSummary(area) {
  const share = area?.living?.share || {};
  const rows = [['visit', '방문'], ['work', '직장'], ['res', '거주']].map(([key, label]) => ({
    label, value: Number.isFinite(share[key]) && share[key] >= 0 ? share[key] : null,
  }));
  const rhythm = area?.living?.rhythm;
  let leader = '';
  if (rows.every(row => row.value !== null) && rows.some(row => row.value > 0)) {
    const max = Math.max(...rows.map(row => row.value)), winners = rows.filter(row => row.value === max);
    leader = '생활인구 중 <b>' + winners.map(row => row.label).join('·') + ' 비중</b>이 ' + (winners.length > 1 ? '각각 ' : '') + '<b>' + n(max) + '%</b>로 가장 큽니다.';
  }
  // 시간대 특성 값은 '저녁에 더 붐빔'처럼 명사형이라 문장으로 바꾼다. 모르는 값은 그대로 보인다.
  const rhythmSentence = { '낮에 더 붐빔': '낮에 더 붐빕니다', '낮에 크게 몰림': '낮에 크게 몰립니다', '저녁에 더 붐빔': '저녁에 더 붐빕니다', '낮·저녁 비슷': '낮과 저녁이 비슷합니다' }[rhythm];
  return hpSummary([
    leader,
    rhythmSentence ? '시간대로는 <b>' + rhythmSentence + '</b>.' : rhythm ? '시간대 특성은 <b>' + e(rhythm) + '</b>입니다.' : '',
  ]);
}

function dongEnvironmentSummary(record, area) {
  const station = metric(record, 'station'), slope = metric(record, 'walk_slope'), access = metric(record, 'access');
  const rank = Number.isFinite(area?.access_score?.rank?.on) ? area.access_score.rank.on : access?.rank;
  const count = access?.sample_count || 206;
  return hpSummary([
    Number.isFinite(station?.value) && station.value >= 0 ? '역까지 거리는 <b>' + n(station.value) + 'm</b>입니다.' : '',
    Number.isFinite(slope?.value) && slope.value >= 0 ? '보행로 경사는 <b>' + n(slope.value) + '%</b>입니다.' : '',
    Number.isInteger(rank) && rank > 0 && rank <= count ? '접근성 점수는 부산 행정동 ' + count + '곳 중 <b>' + rank + '위</b>입니다.' : '',
  ]);
}

function hpIndustrySummary(composition, selected) {
  const rows = composition?.rows || [];
  if (!rows.length || rows.some(row => !Number.isFinite(row.value) || row.value < 0)) return '';
  if (selected) {
    const total = rows.reduce((sum, row) => sum + row.value, 0), all = composition.allTotal;
    return hpSummary(['상가 자료의 <b>' + e(composition.scope || rows[0].name) + '</b> 점포는 <b>' + n(total) + '개</b>' +
      (Number.isFinite(all) && all > 0 && total <= all ? '로, 전체 점포의 <b>' + n(total / all * 100) + '%</b>입니다.' : '입니다.')]);
  }
  const max = Math.max(...rows.map(row => row.value));
  if (max === 0) return '';
  const winners = rows.filter(row => row.value === max);
  return hpSummary(['점포가 가장 많은 업종은 <b>' + winners.map(row => e(row.name)).join('·') + '</b>이며, ' +
    (winners.length > 1 ? '각각 ' : '') + '<b>' + n(max) + '개</b>입니다.']);
}

function hpIndustryHistory(rows) {
  return rows.map(row => {
    const delta = row.current - row.previous;
    const direction = delta === 0 ? '변동 없음' : n(Math.abs(delta)) + '개 ' + (delta > 0 ? '증가' : '감소');
    const percentText = row.previous > 0 ? (delta > 0 ? '+' : '') + n(delta / row.previous * 100) + '%' : '전년 0개';
    const count = (label, period, value) => '<div' + tip(row.industry_name + ' · ' + period, [{label:label + ' 업소 수',value,unit:'개'}]) +
      '><span>' + label + '</span><small>' + e(period) + '</small><strong>' + n(value) + '<small>개</small></strong></div>';
    return mrPanel(row.industry_name + ' 업소 수 변화',
      '<div class="hp-history-counts">' + count('전년 동월', row.previous_period, row.previous) + '<span aria-hidden="true">→</span>' +
      count('현재', row.current_period, row.current) + '</div>' +
      '<p class="hp-history-change"><b>' + direction + '</b><span>' + percentText + '</span></p>' +
      '<p class="mr-mini-caption">소상공인365 · 전년동월 대비</p>', 'hp-history-panel');
  }).join('');
}

function mrNearbyComparison(comparison) {
  if (!comparison) return mrEmpty('주변 주요상권 비교 자료가 없습니다.');
  const value = (row, key) => Number.isFinite(row.metrics[key].value) ? n(row.metrics[key].value) + (key === 'sales' ? '만원' : '개') : row.metrics[key].status;
  const table = '<details class="hp-comparison-table"><summary>상권별 수치 보기</summary><table><thead><tr><th>상권</th><th>월 평균 매출 · 만원</th><th>업소 수 · 개</th></tr></thead><tbody>' +
    comparison.rows.map(row => '<tr><th>' + e(row.name) + (row.isCurrent ? ' · 현재' : '') + '</th>' + ['sales','shops'].map(key =>
      '<td' + tip(row.name + ' · ' + comparison.industry + ' · ' + (row.metrics[key].period || '기준월 미제공') + ' · ' + row.metrics[key].status,
        [{label:key === 'sales' ? '월 평균 매출' : '업소 수',value:row.metrics[key].value,unit:key === 'sales' ? '만원' : '개'}]) + '>' +
        e(value(row,key)) + '<small>' + e(row.metrics[key].period || '기준월 미제공') + '</small></td>').join('') + '</tr>').join('') + '</tbody></table></details>';
  return '<div class="hp-comparison-map" data-comparison-map><div class="hp-comparison-canvas" role="region" aria-label="주변 주요상권 매출 3D 막대 지도"></div>' +
    '<img class="hp-comparison-print" hidden alt="주변 주요상권 3D 비교 지도"/>' +
    '<div class="hp-map-toolbar"><div><strong data-map-title>월 평균 매출 · 만원</strong><small data-map-period>' +
      e(comparison.industry + ' · ' + (comparison.rows[0].metrics.sales.period || '기준월 미제공')) + '</small></div>' +
      '<div class="hp-map-toggle" role="group" aria-label="지도 비교 지표"><button type="button" data-map-metric="sales" aria-pressed="true">매출</button><button type="button" data-map-metric="shops" aria-pressed="false">업소 수</button></div></div>' +
    '<div class="hp-map-legend">' + comparison.rows.map((row,i) => '<button type="button" data-map-row="' + i + '" class="' + (row.isCurrent ? 'is-current' : '') +
      '"><i>' + (i+1) + '</i><span>' + e(row.name) + '<small>' + (row.isCurrent ? '현재 상권' : n(row.distanceKm) + 'km · 직선거리') +
      '</small></span><strong>' + e(value(row,'sales')) + '</strong></button>').join('') + '</div></div>' +
    '<p class="hp-map-status" role="status">3D 비교 지도를 준비하고 있습니다.</p>' + table + hpComparisonSummary(comparison);
}

function mrFloatingRows(labels, values, name, period) {
  return labels.map((item, i) => {
    const label = Array.isArray(item) ? item[0] : item;
    const value = Number.isFinite(values?.[i]) && values[i] >= 0 && values[i] <= 100 ? values[i] : null;
    return { label, value, attrs: tip(name + ' · ' + label + ' · ' + (period || '기준월 미제공'), [{ label: '유동인구 비중', value, unit: '%' }]) };
  });
}

// 각 시간대는 등간격 범주로 표시한다. 구간 길이로 환산하거나 결측 사이를 연결하지 않는다.
function mrFloatingPlot(labels, values, name, period, type) {
  const rows = mrFloatingRows(labels, values, name, period);
  const max = Math.max(0, ...rows.map(r => r.value ?? 0));
  const ceiling = Math.max(10, Math.ceil(max / 10) * 10);
  const left = 30, right = 314, top = 30, bottom = 180;
  const step = (right - left) / rows.length;
  const x = i => left + step * (i + 0.5);
  const y = value => bottom - value / ceiling * (bottom - top);
  const ticks = [0, ceiling / 2, ceiling].map(value =>
    '<line class="hp-plot-grid" x1="' + left + '" x2="' + right + '" y1="' + y(value) + '" y2="' + y(value) + '"/>' +
    '<text class="hp-plot-axis" x="24" y="' + (y(value) + 4) + '" text-anchor="end">' + n(value) + '</text>',
  ).join('');
  const lines = type === 'line' ? rows.slice(1).map((r, i) =>
    r.value !== null && rows[i].value !== null
      ? '<line class="hp-plot-line" x1="' + x(i) + '" y1="' + y(rows[i].value) + '" x2="' + x(i + 1) + '" y2="' + y(r.value) + '"/>' : '',
  ).join('') : '';
  const points = rows.map((r, i) => {
    const py = r.value === null ? bottom : y(r.value);
    const shape = r.value === null ? '' : type === 'line'
      ? '<circle class="hp-plot-dot" cx="' + x(i) + '" cy="' + py + '" r="4"/>'
      : '<rect class="hp-plot-bar" x="' + (x(i) - step * 0.28) + '" y="' + py + '" width="' + step * 0.56 + '" height="' + (bottom - py) + '" rx="3"/>';
    return '<g class="hp-plot-item' + (r.value !== null && r.value === max ? ' is-peak' : '') + '"' + r.attrs + '>' +
      '<rect class="hp-plot-hit" x="' + (left + step * i) + '" y="14" width="' + step + '" height="205"/>' + shape +
      '<text class="hp-plot-value" x="' + x(i) + '" y="' + (py - 10) + '" text-anchor="middle">' + (r.value === null ? '미제공' : n(r.value)) + '</text>' +
      '<text class="hp-plot-label" x="' + x(i) + '" y="202" text-anchor="middle">' + e(String(r.label).replace(/시$/, '')) + '</text></g>';
  }).join('');
  return '<div class="hp-plot hp-plot-' + type + '"><p class="hp-chart-unit">단위: %' + (type === 'line' ? ' · 가로축: 시간 구간' : '') + '</p>' +
    '<svg viewBox="0 0 324 222" aria-label="' + (type === 'line' ? '시간대별 유동인구 비중 꺾은선 그래프' : '요일별 유동인구 비중 세로 막대그래프') + '">' + ticks + lines + points + '</svg></div>';
}

function mrFloatingDonut(values, name, period) {
  const rows = mrFloatingRows(['주중 (월~금 합계)', '주말 (토~일 합계)'], values, name, period);
  const total = rows.reduce((sum, r) => sum + (r.value ?? 0), 0);
  const valid = rows.every(r => r.value !== null) && total > 0 && Math.abs(total - 100) <= 0.200001;
  const top = valid ? rows.reduce((a, b) => a.value >= b.value ? a : b) : null;
  const tied = valid && rows[0].value === rows[1].value;
  let offset = 0;
  const arcs = valid ? rows.map((r, i) => {
    const length = r.value / total * 100;
    const arc = '<circle class="hp-donut-arc hp-share-' + i + '" cx="80" cy="80" r="60" pathLength="100" stroke-dasharray="' + length + ' ' + (100 - length) + '" stroke-dashoffset="' + (-offset) + '" transform="rotate(-90 80 80)"/>';
    offset += length;
    return arc;
  }).join('') : '';
  const graphic = valid
    ? '<div class="hp-donut-ring"><svg viewBox="0 0 160 160" aria-hidden="true">' + arcs + '</svg><div><small>' + (tied ? '주중·주말 동일' : e(top.label.split(' ')[0]) + ' 비중') + '</small><strong>' + n(top.value) + '<small>%</small></strong></div></div>'
    : '<div class="hp-donut-empty">' + (rows.some(r => r.value === null) ? '구성비 자료 미제공' : total === 0 ? '구성비를 그릴 수 없습니다' : '구성비 합계 확인 필요') + '</div>';
  return '<div class="hp-donut-layout">' + graphic + '<div class="hp-donut-legend">' + rows.map((r, i) =>
    '<div class="hp-share-' + i + '"' + r.attrs + '><i aria-hidden="true"></i><span>' + e(r.label) + '</span><strong>' + (r.value === null ? '미제공' : n(r.value) + '<small>%</small>') + '</strong></div>',
  ).join('') + '</div></div>';
}

function mrAgeUnavailable() {
  return '<div class="mr-age-empty"><i></i><i></i><i></i><i></i><i></i><p>방문객 연령대 자료 미제공</p></div>';
}

function mrRankPercent(main) {
  if (!Number.isFinite(main?.visitRank) || !Number.isFinite(main?.visitSampleCount) || main.visitSampleCount <= 0) return '자료 미제공';
  const pct = Math.max(1, Math.ceil((main.visitRank / main.visitSampleCount) * 100));
  return '부산 상위 ' + pct + '%';
}

function mrMainIndustry(report, record) {
  const c = (report.composition || []).find(x => x.name === record.name) || report.composition?.[0];
  const rows = [...(c?.rows || [])].sort((a, b) => b.value - a.value);
  return { composition: c, rows, top: rows[0] || null };
}

function mrIndustryTop5(report, record) {
  const { composition, rows } = mrMainIndustry(report, record),
    top = rows.slice(0, 5),
    max = Math.max(1, ...top.map(x => x.value || 0));
  if (!top.length) return mrEmpty('업종 구성 자료가 없습니다.');
  return (
    '<div class="mr-top5">' +
    top
      .map((row, i) =>
        '<div' + tip(record.name + ' · ' + row.name, [{ label: '점포', value: row.value, unit: '개' }]) + ' class="mr-top5-row"><span class="mr-rank">' +
        (i + 1) +
        '</span><span class="mr-top5-name">' +
        e(row.name) +
        '</span><i><b style="width:' +
        ((row.value || 0) / max) * 100 +
        '%"></b></i><strong>' +
        mrNumber(row.value) +
        '개</strong></div>',
      )
      .join('') +
    '</div>' +
    (composition?.allTotal
      ? '<p class="mr-top5-total">전체 점포 <b>' + mrNumber(composition.allTotal) + '개</b> 기준</p>'
      : '')
  );
}

function mrMiniMap(record, main) {
  return '<figure class="mr-mini-map"><div class="report-map-canvas" data-report-map="' + e(record.id) + '" role="img" aria-label="' + e(record.name) + ' 실제 경계와 대표 위치"></div>' +
    '<img class="report-map-print" hidden alt="' + e(record.name) + ' 경계와 대표 위치 지도"/>' +
    '<figcaption><strong>' + e(record.name) + '</strong><span>' + e(main?.name || record.address) + '</span>' +
    '<span class="report-map-status" role="status">위치 지도를 준비하고 있습니다.</span>' +
    '<small>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a></small></figcaption></figure>';
}

function mrEnvironmentCard(label, value, tone, icon, sub = '', featured = false) {
  return (
    '<div class="mr-kpi mr-tone-' +
    tone +
    (featured ? ' mr-access-featured' : '') +
    '"><div class="mr-kpi-icon" aria-hidden="true">' +
    reportIcon(label) +
    '</div><div class="mr-kpi-copy"><span>' +
    e(label) +
    '</span><strong>' +
    value +
    '</strong>' +
    (sub ? '<small>' + e(sub) + '</small>' : '') +
    '</div></div>'
  );
}

function mrMetricCard(record, key, tone, icon, labelOverride = null) {
  const m = metric(record, key),
    label = labelOverride || m?.label || key,
    value = Number.isFinite(m?.value) ? mrNumber(m.value) + (m.unit || '') : '미제공';
  return mrIconCard(label, value, m?.period || '', tone, icon);
}


function mrDongVisitBenchmark(record) {
  const m = metric(record, 'visit');
  if (!m) return mrEmpty('방문인구 자료가 없습니다.');
  const rows = [
    ['선택 동', m.value, 'blue'],
    ['부산 중앙값', m.sample_median, 'mint'],
    ['부산 내 순위', Number.isFinite(m.rank) ? m.rank : null, 'gray'],
  ];
  return (
    '<div class="mr-benchmark-row">' +
    rows
      .map(([label, value, tone], i) => {
        const isRank = i === 2;
        return (
          '<div' + tip(label, [{ label: '방문인구', value, unit: isRank ? '위' : '명' }]) + ' class="mr-benchmark mr-tone-' +
          tone +
          '"><span>' +
          e(label) +
          '</span><strong>' +
          (Number.isFinite(value) ? mrNumber(value) : '미제공') +
          (Number.isFinite(value) ? '<small>' + (isRank ? ' / ' + (m.sample_count || 206) : '명') + '</small>' : '') +
          '</strong>' +
          (isRank
            ? ''
            : '<i><b style="width:' +
              (Number.isFinite(value) && Number.isFinite(m.sample_max) && m.sample_max > 0 ? Math.max(5, (value / m.sample_max) * 100) : 0) +
              '%"></b></i>') +
          '</div>'
        );
      })
      .join('') +
    '</div>'
  );
}

export function reportTypeSemantic(type) {
  return { '방문 중심': 'visit', '업무 중심': 'work', '주거 중심': 'res', '업무·방문 중심': 'combined' }[type] || 'neutral';
}

function mrLivingShare(area) {
  const share = area?.living?.share || {};
  const rows = [['visit', '방문'], ['work', '직장'], ['res', '거주']].map(([key, label]) => ({
    key, label, value: Number.isFinite(share[key]) && share[key] >= 0 ? share[key] : null,
  }));
  if (rows.every(row => row.value === null)) return mrEmpty('생활인구 구성 자료가 없습니다.');
  const complete = rows.every(row => row.value !== null);
  const total = rows.reduce((sum, row) => sum + (row.value ?? 0), 0);
  const max = complete && total > 0 ? Math.max(...rows.map(row => row.value)) : null;
  const leaders = rows.filter(row => row.value === max && max !== null);
  const badge = leaders.length > 1 ? '공동 최다' : '최다';
  let offset = 0;
  const arcs = complete && total > 0 ? rows.map(row => {
    const portion = row.value / total * 100, start = offset;
    offset += portion;
    if (!portion) return '';
    const circle = (radius, cls) => '<circle class="mr-semantic mr-semantic-' + row.key + ' ' + cls + '" cx="100" cy="100" r="' + radius + '" fill="none" pathLength="100" stroke-dasharray="' + portion + ' ' + (100 - portion) + '" stroke-dashoffset="-' + start + '" transform="rotate(-90 100 100)"';
    return circle(70, 'mr-living-arc') + tip('생활인구 · ' + row.label, [{ label: '비중', value: row.value, unit: '%' }]) + '/>' +
      (row.value === max ? circle(89, 'mr-living-outer') + ' aria-hidden="true"/>' : '');
  }).join('') : '';
  const center = leaders.length ? '<div class="mr-living-center mr-semantic mr-semantic-' + (leaders.length === 1 ? leaders[0].key : 'neutral') + '"><span>' +
    (leaders.length === 1 ? leaders[0].label + ' 비중 최다' : '공동 최다') + '</span><strong>' + mrNumber(max) + '<small>%</small></strong></div>' : '';
  const chart = arcs ? '<div class="mr-living-donut"><svg viewBox="0 0 200 200" role="group" aria-label="생활인구 구성비. 항목에 초점을 두면 상세 조회">' + arcs + '</svg>' + center + '</div>' :
    '<div class="mr-living-unavailable">' + (complete ? '구성비 합계가 0%입니다.' : '일부 비중 미제공') + '</div>';
  const legend = rows.map(row => '<div' + tip('생활인구 · ' + row.label, [{ label: '비중', value: row.value, unit: '%' }]) +
    ' class="mr-living-legend-item mr-semantic mr-semantic-' + row.key + (row.value === max && max !== null ? ' is-largest' : '') + '">' +
    '<span class="mr-living-label"><i aria-hidden="true"></i>' + row.label + '</span><span class="mr-living-value"><strong>' +
    (row.value === null ? '미제공' : mrNumber(row.value) + '<small>%</small>') + '</strong>' +
    (row.value === max && max !== null ? '<span class="mr-living-badge">' + badge + '</span>' : '') + '</span></div>').join('');
  return '<div class="mr-living-composition">' + chart + '<div class="mr-living-legend">' + legend + '</div></div>';
}

function mrGenderDonut(population) {
  const male = population?.values?.male?.total,
    female = population?.values?.female?.total,
    total = population?.values?.all?.total;
  if (![male, female, total].every(Number.isFinite) || total <= 0) return mrEmpty('성별 인구 자료가 없습니다.');
  const femalePct = percent(female, total),
    malePct = percent(male, total);
  const circle = (label, value, pct, offset, color) => '<circle' + tip(label, [{ label: '주민등록 인구', value, unit: '명' }, { label: '비중', value: pct, unit: '%' }]) +
    ' cx="60" cy="60" r="45" fill="none" stroke="' + color + '" stroke-width="18" pathLength="100" stroke-dasharray="' + pct + ' ' + (100 - pct) + '" stroke-dashoffset="-' + offset + '" transform="rotate(-90 60 60)"/>';
  return '<div class="mr-gender-modern"><div class="mr-gender-ring report-gender-ring"><svg viewBox="0 0 120 120">' +
    circle('여성', female, femalePct, 0, mrPalette.coral) + circle('남성', male, malePct, femalePct, mrPalette.blue) +
    '</svg><div><strong>' + mrNumber(total) + '</strong><span>명</span></div></div><div class="mr-gender-legend">' +
    '<span' + tip('여성', [{ label: '인구', value: female, unit: '명' }, { label: '비중', value: femalePct, unit: '%' }]) + '><i class="female"></i>여성 <b>' + mrNumber(femalePct) + '%</b></span>' +
    '<span' + tip('남성', [{ label: '인구', value: male, unit: '명' }, { label: '비중', value: malePct, unit: '%' }]) + '><i class="male"></i>남성 <b>' + mrNumber(malePct) + '%</b></span></div></div>';

}

function mrAgeBars(population) {
  if (!population?.values?.all?.age_bands) return mrEmpty('연령대 인구 자료가 없습니다.');
  const source = population.values.all.age_bands;
  const groups = [['0~9세', '10~19세'], ['20~29세'], ['30~39세'], ['40~49세'], ['50~59세'], ['60~69세', '70~79세', '80~89세', '90~99세', '100세 이상']];
  const bands = ['19세 이하', '20대', '30대', '40대', '50대', '60세 이상'],
    values = ageGroups(population, 'all').map((v, i) => groups[i].every(k => Number.isFinite(source[k])) ? v : null),
    total = population.values.all.total,
    shares = values.map(v => Number.isFinite(v) && Number.isFinite(total) && total > 0 ? percent(v, total) : null),
    max = Math.max(1, ...shares.filter(Number.isFinite)),
    best = shares.indexOf(Math.max(...shares));
  return (
    '<div class="mr-age-bars">' +
    bands
      .map((label, i) =>
        '<div' + tip(label, [{ label: '주민등록 인구', value: values[i], unit: '명' }, { label: '비중', value: shares[i], unit: '%' }]) + ' class="mr-age-bar ' +
        (i === best ? 'is-best' : '') +
        '"><strong>' +
        mrNumber(shares[i]) + (Number.isFinite(shares[i]) ? '%' : '') +
        '</strong><i><b style="height:' +
        (Number.isFinite(shares[i]) && shares[i] > 0 ? Math.max(6, (shares[i] / max) * 100) : 0) +
        '%"></b></i><span>' +
        e(label) +
        '</span></div>',
      )
      .join('') +
    '</div>'
  );
}

// 행정동 환경과 같은 항목 배치. 값과 순위는 상권/행정동 모집단을 구분한다.
function hpEnvironment(record, main) {
  const access = metric(record, 'access'), value = access?.value;
  const valid = Number.isFinite(value) && value >= 0 && value <= 100;
  const ranked = valid && Number.isInteger(access?.rank) && access.rank > 0 && Number.isInteger(access?.sample_count) && access.rank <= access.sample_count;
  const reference = (main?.name || '주된 행정동') + ' 참고';
  const number = (value, unit) => Number.isFinite(value) && value >= 0 ? mrNumber(value) + unit : '미제공';
  return '<div class="mr-environment-grid hp-environment-grid">' +
    mrEnvironmentCard('정류장', number(main?.values?.stops, '개'), 'sky', '●', reference) +
    mrEnvironmentCard('버스 노선', number(main?.values?.routes, '개'), 'purple', '↔', reference) +
    mrEnvironmentCard('보행로 경사', number(metric(record, 'walk_slope')?.value, '%'), 'mint', '↗', '상권 안') +
    mrEnvironmentCard('역까지 거리', number(metric(record, 'station')?.value, 'm'), 'purple', '↔',
      Number.isFinite(record.food_stores) ? '음식·주점 ' + mrNumber(record.food_stores) + '곳 평균' : '상권 안') +
    '<div class="hp-access-card"><span class="hp-access-label">접근성 점수</span>' +
    (valid ? '<div class="hp-access-gauge" style="--access-score:' + value + '"' +
      tip(record.name + ' · 상권 내 음식·주점 · ' + (access.period || '기준월 미제공'), [{label:'접근성 점수',value,unit:'점'}]) +
      '><div><strong>' + mrNumber(value) + '</strong><span>점</span></div></div>' : '<div class="hp-access-empty">미제공</div>') +
    '<p class="hp-access-rank">' + (ranked ? '주요상권 ' + access.sample_count + '곳 중 <strong>' + access.rank + '위</strong>' : '순위 미제공') +
    '</p><small>상권 내 음식·주점 기준</small></div></div>';
}

function mrDongEnvironment(record, area) {
  const accessScore = area?.access_score,
    accessOn = accessScore?.score?.on,
    accessRankOn = accessScore?.rank?.on,
    accessMetric = metric(record, 'access'),
    accessValue = Number.isFinite(accessOn) ? accessOn : accessMetric?.value,
    accessRank = Number.isFinite(accessRankOn) ? accessRankOn : accessMetric?.rank,
    sampleCount = accessMetric?.sample_count || 206,
    gaugeValue = Number.isFinite(accessValue) ? Math.max(0, Math.min(100, accessValue)) : 0;
  return (
    '<div class="mr-environment-grid mr-dong-environment-grid">' +
    mrEnvironmentCard('정류장', Number.isFinite(metric(record, 'stops')?.value) ? mrNumber(metric(record, 'stops').value) + '개' : '미제공', 'sky', '●') +
    mrEnvironmentCard('버스 노선', Number.isFinite(metric(record, 'routes')?.value) ? mrNumber(metric(record, 'routes').value) + '개' : '미제공', 'purple', '↔') +
    mrEnvironmentCard('보행로 경사', Number.isFinite(metric(record, 'walk_slope')?.value) ? mrNumber(metric(record, 'walk_slope').value) + '%' : '미제공', 'mint', '↗') +
    mrEnvironmentCard('역까지 거리', Number.isFinite(metric(record, 'station')?.value) ? mrNumber(metric(record, 'station').value) + 'm' : '미제공', 'purple', '↔') +
    '<div class="mr-dong-access-card" style="--access-score:' + gaugeValue + '">' +
      '<span class="mr-dong-access-label">접근성 점수</span>' +
      '<div class="mr-dong-access-gauge" aria-label="접근성 점수 ' +
        (Number.isFinite(accessValue) ? e(mrNumber(accessValue)) + '점' : '미제공') +
      '"><div class="mr-dong-access-gauge-inner"><strong>' +
        (Number.isFinite(accessValue) ? mrNumber(accessValue) : '—') +
      '</strong><span>' + (Number.isFinite(accessValue) ? '점' : '') + '</span></div></div>' +
      '<p class="mr-dong-access-rank">' +
        (Number.isFinite(accessRank) ? '부산 ' + sampleCount + '곳 중 <strong>' + accessRank + '위</strong>' : '순위 미제공') +
      '</p>' +
    '</div>' +
    '</div>'
  );
}



// -----------------------------------------------------------------------------
// 비교 분석 리포트용 시각화
// 지표 의미에 맞춰 막대 외에도 버블, 링, 공통축 점표, 도넛을 사용한다.
// -----------------------------------------------------------------------------
const mrcColors = [mrPalette.blue, mrPalette.mint, mrPalette.purple];
const mrcCategoryColors = [mrPalette.coral, mrPalette.blue, mrPalette.mint, mrPalette.purple, mrPalette.orange, '#a6b2c2'];

function mrcMetricKeys(report) {
  return (report.compare_keys || report.records?.[0]?.indicators?.map(m => m.key) || []).filter(key =>
    report.records.some(r => Number.isFinite(metric(r, key)?.value)),
  );
}

function mrcExtraKeys(report) {
  return (report.extra?.keys || []).filter(key =>
    report.records.some(r => Number.isFinite(metric(r, key)?.value)),
  );
}

function mrcPrimaryKeys(report) {
  const preferred = hot(report)
    ? ['sales', 'shops', 'floating']
    : ['visit', 'shops', 'access'];
  const available = preferred.filter(key => report.records.some(r => Number.isFinite(metric(r, key)?.value)));
  const all = mrcMetricKeys(report);
  for (const key of all) if (!available.includes(key) && available.length < 3) available.push(key);
  return available.slice(0, 3);
}

function mrcLegend(records) {
  return '<div class="mrc-legend">' + records.map((r, i) =>
    '<span><i style="background:' + mrcColors[i % mrcColors.length] + '"></i>' + e(r.name) + '</span>',
  ).join('') + '</div>';
}

function mrcAreaCards(report, keys) {
  return '<div class="mrc-area-grid" data-count="' + report.records.length + '">' +
    report.records.map((r, i) => {
      const color = mrcColors[i % mrcColors.length];
      return '<article class="mrc-area-card" style="--mrc-series:' + color + '">' +
        '<div class="mrc-area-head"><i></i><div><strong>' + e(r.name) + '</strong><span>' + e(r.address || '') + '</span></div></div>' +
        '<div class="mrc-area-metrics">' + keys.map(key => {
          const m = metric(r, key);
          return '<div><span>' + e(m?.label || key) + '</span><strong>' + mrNumber(m?.value) +
            '<small>' + e(Number.isFinite(m?.value) ? (m.unit || '') : '') + '</small></strong></div>';
        }).join('') + '</div></article>';
    }).join('') + '</div>';
}

function mrcMetricType(report, key) {
  if (key === 'access' || key === 'dong_access') return 'score';

  // 상권비교에서만 요청한 표현을 적용한다. 동네비교는 기존 표현을 그대로 유지한다.
  if (hot(report)) {
    if (key === 'shops') return 'shopscale';
    if (['sales', 'income', 'spending'].includes(key)) return 'column';
    if (['visit', 'dong_visit'].includes(key)) return 'hbar';
    if (['floating', 'workers'].includes(key)) return 'bubble';
  } else {
    if (['sales', 'income', 'spending', 'shops'].includes(key)) return 'column';
    if (['visit', 'floating', 'workers', 'dong_visit'].includes(key)) return 'bubble';
  }

  if (key === 'residents') return 'people';
  if (key === 'households') return 'blocks';
  if (['station', 'climb', 'walk_slope', 'steep', 'route_slope', 'slope', 'stops', 'routes', 'parking', 'dong_walk_slope', 'dong_station'].includes(key)) return 'numbers';
  return 'numbers';
}

function mrcRows(report, key) {
  return report.records.map((r, i) => ({ r, i, m: metric(r, key) }));
}

function mrcColumns(report, key) {
  const rows = mrcRows(report, key), valid = rows.filter(x => Number.isFinite(x.m?.value));
  if (!valid.length) return mrEmpty('비교할 수치가 없습니다.');
  const max = Math.max(...valid.map(x => x.m.value), 1), sample = valid[0].m;
  return '<div class="mrc-columns" role="group" aria-label="' + e(sample.label || key) + ' 지역 비교">' +
    rows.map(({ r, i, m }) => {
      const pct = Number.isFinite(m?.value) ? Math.max(7, (m.value / max) * 100) : 0;
      return '<div' + metricTip(r, m, key) + ' class="mrc-column" style="--mrc-series:' + mrcColors[i % mrcColors.length] + '">' +
        '<strong>' + mrNumber(m?.value) + '<small>' + e(Number.isFinite(m?.value) ? (m.unit || '') : '') + '</small></strong>' +
        '<div><i style="height:' + pct + '%"></i></div><span>' + e(r.name) + '</span></div>';
    }).join('') + '</div>';
}


function mrcShopScale(report, key) {
  const rows = mrcRows(report, key), valid = rows.filter(x => Number.isFinite(x.m?.value));
  if (!valid.length) return mrEmpty('비교할 수치가 없습니다.');
  const max = Math.max(...valid.map(x => x.m.value), 1), sample = valid[0].m;
  return '<div class="mrc-shop-scale" role="group" aria-label="' + e(sample.label || key) + ' 점포 규모 비교">' +
    rows.map(({ r, i, m }) => {
      const ratio = Number.isFinite(m?.value) ? Math.sqrt(Math.max(0, m.value) / max) : 0;
      const size = 54 + ratio * 42;
      const color = mrcColors[i % mrcColors.length];
      return '<div' + metricTip(r, m, key) + ' class="mrc-shop-item" style="--mrc-series:' + color + ';--mrc-shop-size:' + size + 'px">' +
        '<div class="mrc-shop-value"><strong>' + mrNumber(m?.value) + '</strong><small>' + e(Number.isFinite(m?.value) ? (m.unit || '') : '') + '</small></div>' +
        '<div class="mrc-shop-stage"><svg class="mrc-shop-figure" viewBox="0 0 100 90" aria-hidden="true">' +
          '<path d="M13 31h74l-7-18H20z" fill="currentColor" opacity=".20"/>' +
          '<path d="M18 31h64v46H18z" fill="currentColor" opacity=".92"/>' +
          '<path d="M28 45h18v16H28zm27 0h18v16H55z" fill="#fff" opacity=".92"/>' +
          '<path d="M43 58h14v19H43z" fill="#fff" opacity=".92"/>' +
          '<path d="M13 31h74" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>' +
        '</svg></div>' +
        '<span>' + e(r.name) + '</span>' +
        (Number.isFinite(m?.rank) ? '<small class="mrc-shop-rank">' + (m.sample_count || '') + '곳 중 ' + m.rank + '위</small>' : '') +
      '</div>';
    }).join('') + '</div>';
}

function mrcBubbles(report, key) {
  const rows = mrcRows(report, key), valid = rows.filter(x => Number.isFinite(x.m?.value));
  if (!valid.length) return mrEmpty('비교할 수치가 없습니다.');
  const max = Math.max(...valid.map(x => x.m.value), 1), sample = valid[0].m;
  const compact = hot(report) && key === 'floating';
  return '<div class="mrc-bubbles' + (compact ? ' is-compact' : '') + '" role="group" aria-label="' + e(sample.label || key) + ' 규모 비교">' +
    rows.map(({ r, i, m }) => {
      const ratio = Number.isFinite(m?.value) ? Math.sqrt(Math.max(0, m.value) / max) : 0;
      const size = compact ? (44 + ratio * 34) : (56 + ratio * 56);
      return '<div' + metricTip(r, m, key) + ' class="mrc-bubble-item" style="--mrc-series:' + mrcColors[i % mrcColors.length] + ';--mrc-size:' + size + 'px">' +
        '<div class="mrc-bubble"><strong>' + mrNumber(m?.value) + '</strong><small>' + e(Number.isFinite(m?.value) ? (m.unit || '') : '') + '</small></div>' +
        '<span>' + e(r.name) + '</span></div>';
    }).join('') + '</div>';
}

function mrcPeopleScale(report, key) {
  const rows = mrcRows(report, key), valid = rows.filter(x => Number.isFinite(x.m?.value));
  if (!valid.length) return mrEmpty('비교할 수치가 없습니다.');
  const max = Math.max(...valid.map(x => x.m.value), 1), sample = valid[0].m;
  return '<div class="mrc-people-scale" role="group" aria-label="' + e(sample.label || key) + ' 사람 크기 비례 비교">' +
    rows.map(({ r, i, m }) => {
      const ratio = Number.isFinite(m?.value) ? Math.sqrt(Math.max(0, m.value) / max) : 0;
      const size = 56 + ratio * 58;
      const color = mrcColors[i % mrcColors.length];
      return '<div' + metricTip(r, m, key) + ' class="mrc-person-item" style="--mrc-series:' + color + ';--mrc-person-size:' + size + 'px">' +
        '<div class="mrc-person-value"><strong>' + mrNumber(m?.value) + '</strong><small>' + e(Number.isFinite(m?.value) ? (m.unit || '') : '') + '</small></div>' +
        '<div class="mrc-person-stage"><svg class="mrc-person-figure" viewBox="0 0 80 120" aria-hidden="true">' +
          '<circle cx="40" cy="18" r="14" fill="currentColor"/>' +
          '<rect x="25" y="35" width="30" height="42" rx="11" fill="currentColor"/>' +
          '<rect x="14" y="39" width="10" height="42" rx="5" fill="currentColor"/>' +
          '<rect x="56" y="39" width="10" height="42" rx="5" fill="currentColor"/>' +
          '<rect x="27" y="72" width="11" height="43" rx="5.5" fill="currentColor"/>' +
          '<rect x="42" y="72" width="11" height="43" rx="5.5" fill="currentColor"/>' +
        '</svg></div>' +
        '<span>' + e(r.name) + '</span>' +
        (Number.isFinite(m?.rank) ? '<small class="mrc-person-rank">' + (m.sample_count || '') + '곳 중 ' + m.rank + '위</small>' : '') +
      '</div>';
    }).join('') + '</div>';
}


function mrcHorizontalBars(report, key) {
  const rows = mrcRows(report, key), valid = rows.filter(x => Number.isFinite(x.m?.value));
  if (!valid.length) return mrEmpty('비교할 수치가 없습니다.');
  const max = Math.max(...valid.map(x => x.m.value), 1), sample = valid[0].m;
  return '<div class="mrc-hbars" role="group" aria-label="' + e(sample.label || key) + ' 지역 비교">' +
    rows.map(({ r, i, m }) => {
      const pct = Number.isFinite(m?.value) ? Math.max(4, (m.value / max) * 100) : 0;
      return '<div' + metricTip(r, m, key) + ' class="mrc-hbar-row" style="--mrc-series:' + mrcColors[i % mrcColors.length] + '">' +
        '<div class="mrc-hbar-top"><span><i></i>' + e(r.name) + '</span><strong>' + mrNumber(m?.value) + '<small>' + e(Number.isFinite(m?.value) ? (m.unit || '') : '') + '</small></strong></div>' +
        '<div class="mrc-hbar-track"><i style="width:' + pct + '%"></i></div>' +
        (Number.isFinite(m?.rank) ? '<small class="mrc-hbar-rank">' + (m.sample_count || '') + '곳 중 ' + m.rank + '위</small>' : '') +
        '</div>';
    }).join('') + '</div>';
}

function mrcHouseholdBlocks(report, key) {
  const rows = mrcRows(report, key), valid = rows.filter(x => Number.isFinite(x.m?.value));
  if (!valid.length) return mrEmpty('비교할 수치가 없습니다.');
  const max = Math.max(...valid.map(x => x.m.value), 1), blockCount = 12;
  return '<div class="mrc-household-blocks" role="group" aria-label="세대수 상대 규모 비교">' +
    rows.map(({ r, i, m }) => {
      const filled = Number.isFinite(m?.value) ? Math.max(1, Math.round((m.value / max) * blockCount)) : 0;
      const blocks = Array.from({ length: blockCount }, (_, bi) => '<i class="' + (bi < filled ? 'is-filled' : '') + '"></i>').join('');
      return '<div' + metricTip(r, m, key) + ' class="mrc-household-row" style="--mrc-series:' + mrcColors[i % mrcColors.length] + '">' +
        '<div class="mrc-household-head"><span><i></i>' + e(r.name) + '</span><strong>' + mrNumber(m?.value) + '<small>' + e(Number.isFinite(m?.value) ? (m.unit || '') : '') + '</small></strong></div>' +
        '<div class="mrc-household-scale">' + blocks + '</div>' +
        (Number.isFinite(m?.rank) ? '<small class="mrc-household-rank">' + (m.sample_count || '') + '곳 중 ' + m.rank + '위</small>' : '') +
        '</div>';
    }).join('') + '</div>';
}

function mrcScoreRings(report, key) {
  const rows = mrcRows(report, key), valid = rows.filter(x => Number.isFinite(x.m?.value));
  if (!valid.length) return mrEmpty('점수 자료가 없습니다.');
  return '<div class="mrc-score-rings" data-count="' + rows.length + '">' + rows.map(({ r, i, m }) => {
    const value = Number.isFinite(m?.value) ? Math.max(0, Math.min(100, m.value)) : 0;
    return '<div' + metricTip(r, m, key) + ' class="mrc-score-item" style="--mrc-series:' + mrcColors[i % mrcColors.length] + ';--mrc-score:' + value + '%">' +
      '<div class="mrc-score-ring"><div><strong>' + mrNumber(m?.value) + '</strong><small>' + e(Number.isFinite(m?.value) ? (m.unit || '점') : '') + '</small></div></div>' +
      '<span>' + e(r.name) + '</span>' +
      (Number.isFinite(m?.rank) ? '<small>' + (m.sample_count || '') + '곳 중 ' + m.rank + '위</small>' : '') +
      '</div>';
  }).join('') + '</div>';
}

function mrcDotScale(report, key, mode = 'scale') {
  const rows = mrcRows(report, key), valid = rows.filter(x => Number.isFinite(x.m?.value));
  if (!valid.length) return mrEmpty('비교할 수치가 없습니다.');
  const values = valid.map(x => x.m.value), maxRaw = Math.max(...values), minRaw = Math.min(...values);
  const min = mode === 'ruler' ? 0 : Math.min(0, minRaw);
  const max = Math.max(maxRaw * 1.08, min + 1);
  const sample = valid[0].m;
  return '<div class="mrc-dot-scale ' + (mode === 'ruler' ? 'is-ruler' : '') + '">' +
    '<div class="mrc-scale-axis"><span>' + mrNumber(min) + '</span><i></i><span>' + mrNumber(max) + e(sample.unit || '') + '</span></div>' +
    '<div class="mrc-scale-rows">' + rows.map(({ r, i, m }) => {
      const left = Number.isFinite(m?.value) ? Math.max(2, Math.min(98, ((m.value - min) / (max - min)) * 100)) : 0;
      return '<div' + metricTip(r, m, key) + ' class="mrc-scale-row" style="--mrc-series:' + mrcColors[i % mrcColors.length] + '">' +
        '<span>' + e(r.name) + '</span><div><i style="left:' + left + '%"></i></div><strong>' + mrNumber(m?.value) + '<small>' + e(Number.isFinite(m?.value) ? (m.unit || '') : '') + '</small></strong></div>';
    }).join('') + '</div></div>';
}


function mrcNumberTiles(report, key) {
  const rows = mrcRows(report, key), valid = rows.filter(x => Number.isFinite(x.m?.value));
  if (!valid.length) return mrEmpty('비교할 수치가 없습니다.');
  const best = [...valid].sort((a, b) => b.m.value - a.m.value)[0];
  return '<div class="mrc-number-tiles" data-count="' + rows.length + '">' + rows.map(({ r, i, m }) => {
    const color = mrcColors[i % mrcColors.length];
    const isTop = best?.r?.id === r.id;
    return '<div' + metricTip(r, m, key) + ' class="mrc-number-tile' + (isTop ? ' is-top' : '') + '" style="--mrc-series:' + color + '">' +
      '<div class="mrc-number-name"><i></i><span>' + e(r.name) + '</span></div>' +
      '<strong>' + mrNumber(m?.value) + '<small>' + e(Number.isFinite(m?.value) ? (m.unit || '') : '') + '</small></strong>' +
      (Number.isFinite(m?.rank) ? '<p>' + (m.sample_count || '') + '곳 중 ' + m.rank + '위</p>' : '<p>&nbsp;</p>') +
      '</div>';
  }).join('') + '</div>';
}

function mrcMetricVisual(report, key) {
  const m = report.records.map(r => metric(r, key)).find(Boolean);
  if (!m) return '';
  const type = mrcMetricType(report, key);
  let body = '';
  if (type === 'score') body = mrcScoreRings(report, key);
  else if (type === 'column') body = mrcColumns(report, key);
  else if (type === 'bubble') body = mrcBubbles(report, key);
  else if (type === 'hbar') body = mrcHorizontalBars(report, key);
  else if (type === 'shopscale') body = mrcShopScale(report, key);
  else if (type === 'people') body = mrcPeopleScale(report, key);
  else if (type === 'blocks') body = mrcHouseholdBlocks(report, key);
  else body = mrcNumberTiles(report, key);
  const icon = reportIcon(m.label || key);
  return '<article class="mrc-viz-card mrc-viz-' + type + ' mrc-viz-key-' + e(key) + '"><header><span>' + icon + '</span><div><strong>' + e(m.label || key) + '</strong><small>' + e(m.period || '') + '</small></div></header>' + body + '</article>';
}

function mrcRadar(report) {
  const keys = (report.radar_keys || mrcMetricKeys(report).slice(0, 6)).filter(key =>
    report.records.every(r => Number.isFinite(metric(r, key)?.value)),
  );
  if (keys.length < 3) return mrEmpty('레이더 비교에 필요한 공통 지표가 부족합니다.');
  const size = 380, cx = 190, cy = 194, radius = 126;
  const point = (idx, ratio) => {
    const angle = -Math.PI / 2 + (idx / keys.length) * Math.PI * 2;
    return [cx + Math.cos(angle) * radius * ratio, cy + Math.sin(angle) * radius * ratio];
  };
  const rings = [0.25, 0.5, 0.75, 1].map(r =>
    '<polygon points="' + keys.map((_, i) => point(i, r).join(',')).join(' ') + '" fill="none" stroke="#e4e9f0"/>',
  ).join('');
  const axes = keys.map((key, i) => {
    const p = point(i, 1), lp = point(i, 1.18);
    return '<line x1="' + cx + '" y1="' + cy + '" x2="' + p[0] + '" y2="' + p[1] + '" stroke="#e4e9f0"/>' +
      '<text x="' + lp[0] + '" y="' + lp[1] + '" text-anchor="middle" dominant-baseline="middle">' + e(lab(report, key)) + '</text>';
  }).join('');
  const shapes = report.records.map((r, ri) => {
    const color = mrcColors[ri % mrcColors.length];
    const pts = keys.map((key, i) => {
      const m = metric(r, key), max = Number.isFinite(m?.sample_max) && m.sample_max > 0 ? m.sample_max : 1;
      const ratio = Number.isFinite(m?.value) ? Math.max(0, Math.min(1, m.value / max)) : 0;
      return point(i, ratio);
    });
    return '<polygon points="' + pts.map(p => p.join(',')).join(' ') + '" fill="' + color + '" fill-opacity=".09" stroke="' + color + '" stroke-width="2.5"/>' +
      pts.map(p => '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="3.5" fill="' + color + '" stroke="#fff" stroke-width="1.5"/>').join('');
  }).join('');
  const hits = keys.map((key, i) => '<polygon' + tip(lab(report, key), report.records.map(r => ({ label: r.name, value: metric(r, key)?.value, unit: metric(r, key)?.unit || '' }))) +
    ' points="' + [[cx, cy], point(i - .5, 1.18), point(i, 1.3), point(i + .5, 1.18)].map(p => p.join(',')).join(' ') + '" fill="transparent"/>').join('');
  return '<div class="mrc-radar"><svg viewBox="0 0 ' + size + ' ' + size + '" role="group">' + rings + axes + shapes + hits + '</svg><p>각 축은 전체 비교 집단 최댓값 대비 상대 크기입니다.</p></div>';
}

function mrcDonutSvg(rows, region = '') {
  const top = [...rows].sort((a, b) => b.value - a.value).slice(0, 4);
  const totalAll = rows.reduce((s, x) => s + (Number.isFinite(x.value) ? x.value : 0), 0);
  const shown = top.reduce((s, x) => s + (x.value || 0), 0);
  if (totalAll <= 0) return mrEmpty('업종 구성 자료가 없습니다.');
  const merged = [...top, ...(shown < totalAll ? [{ name: '기타', value: totalAll - shown }] : [])];
  const circumference = 2 * Math.PI * 48;
  let offset = 0;
  const circles = merged.map((row, i) => {
    const len = (row.value / totalAll) * circumference;
    const out = '<circle' + tip(region + ' · ' + row.name, [{ label: '점포', value: row.value, unit: '개' }, { label: '비중', value: percent(row.value, totalAll), unit: '%' }]) + ' cx="60" cy="60" r="48" fill="none" stroke="' + mrcCategoryColors[i % mrcCategoryColors.length] + '" stroke-width="18" stroke-dasharray="' + len + ' ' + (circumference - len) + '" stroke-dashoffset="-' + offset + '" transform="rotate(-90 60 60)"/>';
    offset += len;
    return out;
  }).join('');
  return '<div class="mrc-industry-donut"><svg viewBox="0 0 120 120">' + circles + '<circle cx="60" cy="60" r="36" fill="#fff"/><text x="60" y="57" text-anchor="middle">전체</text><text x="60" y="74" text-anchor="middle" class="count">' + mrNumber(totalAll) + '</text></svg><div class="mrc-industry-legend">' +
    merged.map((row, i) => '<span' + tip(region + ' · ' + row.name, [{ label: '점포', value: row.value, unit: '개' }, { label: '비중', value: percent(row.value, totalAll), unit: '%' }]) + '><i style="background:' + mrcCategoryColors[i % mrcCategoryColors.length] + '"></i><b>' + e(row.name) + '</b><small>' + mrNumber(percent(row.value, totalAll)) + '%</small></span>').join('') +
    '</div></div>';
}

function mrcIndustry(report) {
  return '<div class="mrc-industry-grid" data-count="' + report.records.length + '">' + report.records.map((r, i) => {
    const c = (report.composition || []).find(x => x.name === r.name);
    return '<article class="mrc-industry-card" style="--mrc-series:' + mrcColors[i % mrcColors.length] + '"><header><i></i><div><strong>' + e(r.name) + '</strong><span>' + (Number.isFinite(c?.allTotal) ? '전체 ' + mrNumber(c.allTotal) + '개' : '업종 구성') + '</span></div></header>' + mrcDonutSvg(c?.rows || [], r.name) + '</article>';
  }).join('') + '</div>';
}


function mrcHourlySources(report) {
  if (report.unit === 'hotplace' && Array.isArray(report.mainAreas)) {
    return report.records.map((r, i) => {
      const main = report.mainAreas[i];
      const area = main?.area;
      return {
        name: main?.name || r.name,
        recordName: r.name,
        visit: Array.isArray(area?.living?.visit) ? area.living.visit : [],
        avg: area?.living?.visit_avg,
        peak: area?.living?.peak,
        scoreOn: area?.access_score?.score?.on,
        scoreOff: area?.access_score?.score?.off,
      };
    });
  }
  if (Array.isArray(report.adminAreas)) {
    return report.records.map((r, i) => {
      const area = report.adminAreas[i];
      return {
        name: area?.name || r.name,
        recordName: r.name,
        visit: Array.isArray(area?.living?.visit) ? area.living.visit : [],
        avg: area?.living?.visit_avg,
        peak: area?.living?.peak,
        scoreOn: area?.access_score?.score?.on,
        scoreOff: area?.access_score?.score?.off,
      };
    });
  }
  return [];
}

function mrcHourlyCompare(report) {
  const rows = mrcHourlySources(report);
  if (rows.length < 2) return '';
  const width = 860, height = 300, left = 72, right = 24, top = 22, bottom = 46;
  const all = rows.flatMap(row => row.visit.filter(Number.isFinite));
  if (!all.length) return '';
  const max = Math.max(...all, 1);
  const yMax = Math.ceil(max / 500) * 500 || max;
  const x = h => left + (h / 23) * (width - left - right);
  const y = v => top + (1 - Math.max(0, v) / yMax) * (height - top - bottom);
  const ticks = [0, .25, .5, .75, 1].map(ratio => {
    const value = yMax * ratio, yy = y(value);
    return '<line x1="' + left + '" y1="' + yy + '" x2="' + (width - right) + '" y2="' + yy + '" stroke="#e5ebf2"/>' +
      '<text x="' + (left - 10) + '" y="' + (yy + 4) + '" text-anchor="end" class="mrc-hour-axis">' + mrNumber(value) + '</text>';
  }).join('');
  const hourTicks = [0, 6, 12, 18, 23].map(h => '<text x="' + x(h) + '" y="' + (height - 13) + '" text-anchor="middle" class="mrc-hour-axis">' + h + '시</text>').join('');
  const lines = rows.map((row, i) => {
    const color = mrcColors[i % mrcColors.length];
    const pts = row.visit.map((v, h) => Number.isFinite(v) ? [x(h), y(v), v, h] : null).filter(Boolean);
    const path = lineSegments(row.visit, x, y).map(points => points.map((p, j) => (j ? 'L' : 'M') + p.join(',')).join(' ')).join(' ');
    return '<path d="' + path + '" fill="none" stroke="' + color + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
      pts.map(p => '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="2.7" fill="' + color + '" stroke="#fff" stroke-width="1"><title>' + e(row.name + ' ' + p[3] + '시 ' + mrNumber(p[2]) + '명') + '</title></circle>').join('');
  }).join('');
  const legend = '<div class="mrc-hour-legend">' + rows.map((row, i) => '<span><i style="background:' + mrcColors[i % mrcColors.length] + '"></i>' + e(row.name) + '</span>').join('') + '</div>';
  // 상권 비교에서는 이 표의 줄이 주된 행정동이라 접근성 점수 칸을 뺀다(상권 접근성 점수는 세부 지표에 상권 경계 안 값으로 따로 나온다).
  const place = hot(report);
  const score = v => '<strong>' + (Number.isFinite(v) ? mrNumber(v) + '점' : '미제공') + '</strong>';
  const table = '<div class="mrc-hour-table' + (place ? ' is-place' : '') + '"><div class="mrc-hour-tr is-head"><span>동네</span><span>하루 평균</span><span>가장 붐비는 시각</span>' +
    (place ? '' : '<span>접근성 점수<br>경사 반영</span><span>접근성 점수<br>경사 미반영</span>') + '</div>' +
    rows.map((row, i) => '<div class="mrc-hour-tr"><span><i style="background:' + mrcColors[i % mrcColors.length] + '"></i>' + e(row.name) + '</span><strong>' + mrNumber(row.avg) + '명</strong><strong>' + (Number.isFinite(row.peak) ? row.peak + '시' : '미제공') + '</strong>' + (place ? '' : score(row.scoreOn) + score(row.scoreOff)) + '</div>').join('') + '</div>';
  return '<div class="mrc-hourly-wrap"><div class="mrc-hourly-head"><h3>시간대별 방문인구</h3>' + legend + '</div>' +
    '<svg' + seriesAttrs(Array.from({ length: 24 }, (_, h) => h + '시'), rows.map(row => ({ name: row.recordName === row.name ? row.name : row.recordName + ' · ' + row.name, values: row.visit, unit: '명' })), '방문인구', left, width - right, top, height - bottom) + ' class="mrc-hour-chart" viewBox="0 0 ' + width + ' ' + height + '" role="group">' + ticks + lines + hourTicks + '<text x="18" y="18" class="mrc-hour-unit">명</text></svg>' +
    table +
    '<p class="mrc-hour-foot">방문인구는 통신사 기지국 신호로 센 행정동 단위 값입니다. 상권 비교에서는 각 상권의 주된 행정동 값을 참고로 표시합니다.</p></div>';
}

function mrcSummary(report, keys) {
  const rows = keys.map(key => {
    const values = report.records.map((r, i) => ({ r, i, m: metric(r, key) })).filter(x => Number.isFinite(x.m?.value)).sort((a, b) => b.m.value - a.m.value);
    if (values.length < 2) return null;
    return { key, label: values[0].m.label || key, unit: values[0].m.unit || '', values, top: values[0], second: values[1], gap: values[0].m.value - values[1].m.value };
  }).filter(Boolean).slice(0, 4);
  if (!rows.length) return mrEmpty('비교 요약을 만들 공통 지표가 없습니다.');
  return '<div class="mrc-summary-grid mrc-summary-visual">' + rows.map((row, idx) => {
    const max = Math.max(...row.values.map(v => Math.abs(v.m.value)), 1);
    const color = mrcColors[row.top.i % mrcColors.length];
    return '<article class="mrc-summary-card" style="--mrc-series:' + color + '"><header><span class="mrc-summary-no">' + String(idx + 1).padStart(2, '0') + '</span><div><small>' + e(row.label) + '</small><strong>' + e(row.top.r.name) + '</strong></div></header>' +
      '<div class="mrc-summary-bars">' + row.values.map(v => {
        const pct = Math.max(5, Math.abs(v.m.value) / max * 100);
        return '<div' + metricTip(v.r, v.m, row.key) + ' class="mrc-summary-bar-row"><span><i style="background:' + mrcColors[v.i % mrcColors.length] + '"></i>' + e(v.r.name) + '</span><div><b style="width:' + pct + '%;background:' + mrcColors[v.i % mrcColors.length] + '"></b></div><strong>' + mrNumber(v.m.value) + '<small>' + e(row.unit) + '</small></strong></div>';
      }).join('') + '</div><p>가장 큰 값과 다음 지역의 차이 <b>' + mrNumber(row.gap) + e(row.unit) + '</b></p></article>';
  }).join('') + '</div>';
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

  #modernPlace(report, r) {
    const details = (report.hotplaceDetails || []).find(x => x.name === r.name) || report.hotplaceDetails?.[0],
      main = (report.mainAreas || [])[0],
      industry = mrMainIndustry(report, r),
      peak = main?.area?.living?.peak,
      visitSeries = main?.area?.living?.visit || [],
      visitLabels = visitSeries.map((_, i) => ([0, 6, 12, 18, 23].includes(i) ? i + '시' : '')),
      peakValue = Number.isFinite(peak) ? visitSeries[peak] : null,
      shopTotal = industry.composition?.allTotal ?? details?.total,
      topIndustry = industry.top?.name || '자료 미제공',
      float = details?.floating || {},
      cleanIndustryLabel = String(report.industry || '전체 업종')
        .replace(/\s*·?\s*소상공인365\s*/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim() || '전체 업종',
      scopeLabel = cleanIndustryLabel + ' · 주요상권 경계 기준',
      selectedIndustry = !!report.nearbyComparison?.code,
      industryHistory = report.industryHistory || [];

    const overviewSummary = [
      Number.isFinite(shopTotal) ? '상권 안 전체 점포는 <b>' + mrNumber(shopTotal) + '개</b>입니다.' : '',
      hpPeakSummary(visitSeries.map((_, i) => i + '시'), visitSeries, (main?.name || '주된 행정동') + ' 방문활동', '명'),
    ];

    let html =
      '<div class="visual-report modern-report hotplace-modern-report"><header class="mr-title"><span>상권분석 · 상권 리포트</span><h1>' +
      e(r.name) +
      '</h1><div class="mr-scope"><span>' +
      e(r.address) +
      '</span><b>' +
      e(scopeLabel) +
      '</b></div></header>';

    html += mrSection(
      1,
      '상권 한눈에 보기',
      '<div class="mr-kpi-grid mr-kpi-grid-4">' +
        mrIconCard('방문활동', mrRankPercent(main), Number.isFinite(main?.area?.living?.visit_avg) ? mrNumber(main.area.living.visit_avg) + '명 · 하루 평균' : '', 'blue', '↗') +
        mrIconCard('피크시간', Number.isFinite(peak) ? peak + '시' : '미제공', Number.isFinite(peakValue) ? mrNumber(peakValue) + '명' : '', 'mint', '◷') +
        mrIconCard('점포수', Number.isFinite(shopTotal) ? mrNumber(shopTotal) + '개' : '미제공', '상권 안 전체 업종', 'purple', '▣') +
        mrIconCard(selectedIndustry ? '선택업종' : '주요업종', e(selectedIndustry ? cleanIndustryLabel : topIndustry), '', 'orange', '◆') +
      '</div>' +
      hpSummary(overviewSummary),
    );

    html += mrSection(2, '매출 및 주변 상권 비교', mrNearbyComparison(report.nearbyComparison));

    const lineHighlight = Number.isFinite(peak) ? peak : null;
    html += mrSection(
      3,
      '방문활동 분석',
      '<div class="mr-visit-grid">' +
        mrPanel('시간대별 방문활동 · 주된 행정동 참고', mrSvgLine(visitSeries, visitLabels, { highlight: lineHighlight, unit: '명', detailLabels: visitSeries.map((_, i) => i + '시'), seriesName: main?.name || r.name, metricLabel: '방문인구 (주된 행정동)' }), 'mr-panel-wide') +
      '</div>' +
      '<div class="mr-subtitle">부산 평균 비교</div>' +
      mrBenchmarkCards(main, r.name) +
      hpVisitSummary(main),
    );

    html += mrSection(
      4,
      '방문객 특성',
      '<p class="hp-source">' + e(r.name) + ' · 소상공인365 상권 유동인구 · ' + e(float.period || '기준월 미제공') + '</p>' +
      '<div class="hp-comparison-grid">' +
        mrPanel('요일별 유동인구 비중', mrFloatingPlot(report.hotplaceDays?.length === 7 ? report.hotplaceDays : ['월요일', '화요일', '수요일', '목요일', '금요일', '토요일', '일요일'], float.days, r.name, float.period, 'column')) +
        mrPanel('시간대별 유동인구 비중', mrFloatingPlot(report.hotplaceHours?.length === 6 ? report.hotplaceHours : ['05~09시', '09~12시', '12~14시', '14~18시', '18~23시', '23~05시'], float.hours, r.name, float.period, 'line')) +
      '</div>' +
      mrPanel('주중·주말 유동인구 비중', mrFloatingDonut([float.weekday, float.weekend], r.name, float.period), 'hp-daytype') +
      hpSummary([
        hpPeakSummary(['월요일', '화요일', '수요일', '목요일', '금요일', '토요일', '일요일'], float.days, '요일별 유동인구 비중', '%', 100),
        hpPeakSummary((report.hotplaceHours?.length === 6 ? report.hotplaceHours : ['05~09시', '09~12시', '12~14시', '14~18시', '18~23시', '23~05시']).map(x => Array.isArray(x) ? x[0] : x), float.hours, '시간대별 비중', '%', 100),
      ]),
    );

    html += mrSection(
      5,
      industryHistory.length ? '업종 구성 및 변화' : '업종 구성',
      '<div class="mr-industry-grid hp-industry-grid' + (industryHistory.length ? ' has-history' : '') + '">' +
        mrPanel('현재 업종 구성 TOP 5', mrIndustryTop5(report, r), 'mr-panel-industry') +
        hpIndustryHistory(industryHistory) +
      '</div>' +
      hpIndustrySummary(industry.composition, selectedIndustry),
    );

    const station = metric(r, 'station'),
      walkSlope = metric(r, 'walk_slope'),
      access = metric(r, 'access'),
      dongName = main?.name || '주된 행정동';
    html += mrSection(
      6,
      '상권 환경',
      '<div class="mr-environment-layout hp-environment-layout">' +
        mrMiniMap(r, main) +
        '<div class="mr-environment-side"><h3>주요 주변 환경</h3>' + hpEnvironment(r, main) + '</div></div>' +
      hpSummary([
        Number.isFinite(station?.value) ? '역까지 평균 거리는 <b>' + n(station.value) + 'm</b>입니다.' : '',
        Number.isFinite(walkSlope?.value) ? '보행로 평균 경사는 <b>' + n(walkSlope.value) + '%</b>입니다.' : '',
        Number.isFinite(access?.value) && access.value >= 0 && access.value <= 100 && Number.isInteger(access?.rank) && access.rank > 0 && Number.isInteger(access?.sample_count) && access.rank <= access.sample_count ? '접근성 점수는 주요상권 ' + access.sample_count + '곳 중 <b>' + access.rank + '위</b>입니다.' : '',
      ]),
    );

    const mainPopulation = main?.area?.population?.values?.all?.total,
      lifeSummary = Number.isFinite(mainPopulation)
        ? '<div class="mr-life-context"><div><span>주변 행정동 인구</span><strong>' +
          e(main?.name || '주된 행정동') +
          ' ' +
          mrNumber(mainPopulation) +
          '<small>명</small></strong></div></div>'
        : '<div class="mr-life-context"><p>주변 행정동 인구 자료가 없습니다.</p></div>';
    html += mrSection(
      7,
      '주변 인구 및 생활여건',
      '<div class="mr-life-grid">' +
        mrMetricCard(r, 'shops', 'mint', '▣', '업소') +
        mrMetricCard(r, 'sales', 'blue', '●', '매출') +
        mrMetricCard(r, 'floating', 'sky', '●', '유동인구') +
        mrMetricCard(r, 'income', 'orange', '₩', '소득') +
        mrMetricCard(r, 'spending', 'purple', '◆', '소비') +
        mrMetricCard(r, 'households', 'mint', '⌂', '세대수') +
        mrMetricCard(r, 'workers', 'blue', '▣', '직장인구') +
        mrMetricCard(r, 'residents', 'purple', '●', '주거인구') +
      '</div>' +
      lifeSummary +
      hpSummary([
        Number.isFinite(metric(r, 'workers')?.value) ? '직장인구는 <b>' + n(metric(r, 'workers').value) + '명</b>입니다.' : '',
        Number.isFinite(metric(r, 'residents')?.value) ? '주거인구는 <b>' + n(metric(r, 'residents').value) + '명</b>입니다.' : '',
        Number.isFinite(metric(r, 'households')?.value) ? '상권 내 세대수는 <b>' + n(metric(r, 'households').value) + '세대</b>입니다.' : '',
      ]),
    );

    const sourceVisit = main?.area?.living ? '통신사 기지국 신호 기반 · 행정동 단위' : '미제공',
      periodVisit = report.hotplaceVisitPeriod || metric(r, 'dong_visit')?.period || '미제공',
      basePeriod = report.nearbyComparison?.rows[0]?.metrics.sales.period || metric(r, 'sales')?.period || '미제공';
    html += mrSection(
      8,
      '데이터 기준',
      '<div class="mr-data-grid"><div><span>분석 기준월</span><strong>' + e(basePeriod) + '</strong></div>' +
        '<div><span>방문인구 정의</span><strong>' + e(sourceVisit) + '</strong></div>' +
        '<div><span>방문인구 기준기간</span><strong>' + e(periodVisit) + '</strong></div>' +
        '<div><span>공간범위</span><strong>' + e(r.name) + ' 및 주된 행정동</strong></div>' +
        '<div><span>점포 데이터</span><strong>' + e(report.hotplaceMeta?.store_period || '2026.06') + ' · 상가 자료</strong></div>' +
        '<div><span>해석 유의사항</span><strong>상권 유동인구와 행정동 방문인구는 서로 다른 자료</strong></div></div>' +
      (report.hotplaceMeta?.sample ? '<p class="hp-source">일부 수치와 주요상권 경계는 <b>가상 자료</b>입니다.</p>' : '') +
      '<details class="hp-data-notes"><summary>집계·비교 기준 보기</summary><ul>' +
        '<li>주변 비교: 보유 주요상권 중 대표 좌표 직선거리순 최대 5곳, 동일 업종·기준월. 지도 기둥 높이는 선택한 지표의 비교 최댓값에 비례합니다.' +
          (report.nearbyComparison?.coordinateAvailable === false ? ' 현재 상권의 좌표가 없어 주변을 선정하지 못했습니다.' : '') +
          (report.nearbyComparison?.excludedCoordinates ? ' 좌표 미제공 ' + report.nearbyComparison.excludedCoordinates + '곳은 제외했습니다.' : '') + '</li>' +
        '<li>매출: 소상공인365 월 평균 매출(만원). 평균의 분모는 미확인입니다.</li>' +
        '<li>방문활동: ' + e(main?.name || '주된 행정동') + ' 전체의 통신사 기지국 기반 참고값 · ' + e(periodVisit) + '.</li>' +
        '<li>상권 유동인구: ' + e(float.period || '기준월 미제공') + '. 주중 5일·주말 2일의 합계 비중입니다. 시간대는 범주축이며 실제 시간 길이는 서로 다릅니다. 점포 고객 수·고유 방문자 수와 구분합니다.</li>' +
        '<li>환경: 역까지 거리·접근성은 상권 내 음식·주점, 보행로 경사는 상권 내부 기준입니다. 정류장·버스 노선은 ' + e(dongName) + ' 전체 참고값입니다. 접근성은 보행시간·버스·공영 주차면을 결합한 임시 점수입니다.</li>' +
        '<li>주변 행정동 인구: ' + e(dongName) + ' 전체의 주민등록 인구입니다. 상권 경계에 맞는 성별·연령별 방문객 자료는 미제공입니다.</li>' +
      '</ul></details>',
    );

    html += '</div>';
    return html;
  }

  #modernDong(report, r) {
    const area = (report.adminAreas || []).find(x => x.id === r.id) || report.adminAreas?.[0],
      visit = metric(r, 'visit'),
      shops = metric(r, 'shops'),
      peak = area?.living?.peak,
      visitSeries = area?.living?.visit || [],
      visitLabels = visitSeries.map((_, i) => ([0, 6, 12, 18, 23].includes(i) ? i + '시' : '')),
      peakValue = Number.isFinite(peak) ? visitSeries[peak] : null,
      type = area?.living?.type || '자료 미제공',
      rhythm = area?.living?.rhythm || '자료 미제공',
      population = (report.populations || []).find(p => p?.code === r.id) || report.populations?.[0] || area?.population,
      popPeriods = report.adminTrend?.pop_periods || [],
      popTrend = area?.trend?.pop || [],
      pop12 = popTrend.slice(-12),
      popPeriods12 = popPeriods.slice(-12),
      popLabels = popPeriods12.map((period, i) => (i % 2 === 0 || i === popPeriods12.length - 1 ? String(period).replace('-', '.') : '')),
      compositionData = (report.composition || []).find(x => x.name === r.name) || report.composition?.[0],
      topRows = [...(compositionData?.rows || [])].sort((a, b) => b.value - a.value),
      topIndustry = topRows[0]?.name || '자료 미제공';

    const visitRankText = Number.isFinite(visit?.rank)
      ? '부산 ' + (visit.sample_count || report.sample_size || 206) + '곳 중 ' + visit.rank + '위'
      : '순위 미제공';

    const typeSemantic = reportTypeSemantic(type);
    const dongCount = visit?.sample_count || report.sample_size || 206;
    const overviewSummary = hpSummary([
      Number.isFinite(visit?.value) && visit.value >= 0
        ? '방문활동은 <b>' + n(visit.value) + '명</b>' +
          (Number.isInteger(visit?.rank) && visit.rank > 0 ? '으로, 부산 ' + dongCount + '곳 중 <b>' + visit.rank + '위</b>입니다.' : '입니다.')
        : '',
      Number.isFinite(shops?.value) && shops.value >= 0 ? '동네 안 전체 점포는 <b>' + n(shops.value) + '개</b>입니다.' : '',
      area?.living?.type ? '동네 유형은 <b>' + e(type) + '</b>입니다.' : '',
    ]);

    let html =
      '<div class="visual-report modern-report admin-modern-report"><header class="mr-title"><span>동네분석 · 행정동 리포트</span><h1>' +
      e(r.name) +
      '</h1><div class="mr-scope"><span>' +
      e(r.address) +
      '</span><b>행정동 · 방문인구 기준</b></div></header>';

    html += mrSection(
      1,
      '동네 한눈에 보기',
      '<div class="mr-kpi-grid mr-kpi-grid-4">' +
        mrIconCard(
          '방문활동',
          Number.isFinite(visit?.value) ? mrNumber(visit.value) + '명' : '미제공',
          visitRankText,
          'blue',
          '↗', 'visit',
        ) +
        mrIconCard(
          '피크시간',
          Number.isFinite(peak) ? peak + '시' : '미제공',
          Number.isFinite(peakValue) ? mrNumber(peakValue) + '명' : '',
          'blue',
          '◷', 'visit',
        ) +
        mrIconCard(
          '점포수',
          Number.isFinite(shops?.value) ? mrNumber(shops.value) + '개' : '미제공',
          shops?.period || '',
          'orange',
          '▣', 'shops',
        ) +
        mrIconCard('동네유형', e(type), rhythm, 'gray', '⌂', typeSemantic) +
      '</div>' +
      overviewSummary,
    );

    html += mrSection(
      2,
      '방문활동 분석',
      '<div class="mr-visit-grid">' +
        mrPanel(
          '24시간 방문활동',
          mrSvgLine(visitSeries, visitLabels, {
            highlight: Number.isFinite(peak) ? peak : null,
            detailLabels: visitSeries.map((_, i) => i + '시'), seriesName: r.name,
            unit: '명',
            chartWidth: 620,
            chartHeight: 250,
          }),
          'mr-panel-wide',
        ) +
        mrPanel(
          '최근 12개월 주민등록 인구 추이',
          pop12.length
            ? mrSvgLine(pop12, popLabels, {
                unit: '명',
                area: true,
                zeroBaseline: false,
                detailLabels: popPeriods12, seriesName: r.name, metricLabel: '주민등록 인구',
                highlight: pop12.length - 1,
                chartWidth: 460,
                chartHeight: 250,
              })
            : mrEmpty('주민등록 인구 추이 자료가 없습니다.'),
          'mr-panel-trend',
        ) +
      '</div>' +
      '<div class="mr-subtitle">부산 기준 비교</div>' +
      mrDongVisitBenchmark(r) +
      dongVisitSummary(visit, visitSeries, pop12, popPeriods12),
    );

    html += mrSection(
      3,
      '생활인구 특성',
      '<div class="mr-admin-living-grid">' +
        mrPanel('생활인구 구성', mrLivingShare(area), 'mr-panel-living') +
        mrPanel(
          '동네 유형',
          '<div class="mr-type-summary">' +
            '<div class="mr-type-fact mr-type-fact-home mr-semantic mr-semantic-' + typeSemantic + '"><i>' + reportIcon('유형') + '</i><div><span>유형</span><strong>' +
              e(type) +
            '</strong></div></div>' +
            '<div class="mr-type-fact mr-type-fact-time mr-semantic mr-semantic-visit"><i>' + reportIcon('시간') + '</i><div><span>시간대 특성</span><strong>' +
              e(rhythm) +
            '</strong></div></div>' +
          '</div>',
          'mr-panel-type',
        ) +
      '</div>' +
      dongLivingSummary(area),
    );

    html += mrSection(
      4,
      '업종 구성',
      '<div class="mr-admin-industry-grid">' +
        mrPanel('현재 업종 구성 TOP 5', mrIndustryTop5(report, r), 'mr-panel-industry') +
        mrPanel(
          '업종 요약',
          '<div class="mr-industry-summary"><span>전체 점포</span><strong>' +
            (Number.isFinite(compositionData?.allTotal) ? mrNumber(compositionData.allTotal) + '개' : '미제공') +
            '</strong><span>가장 많은 업종</span><strong>' +
            e(topIndustry) +
            '</strong></div>',
          'mr-panel-industry-summary',
        ) +
      '</div>' +
      hpIndustrySummary(compositionData, false),
    );

    html += mrSection(
      5,
      '동네 환경',
      '<div class="mr-environment-layout">' +
        mrMiniMap(r, { name: r.name }) +
        '<div class="mr-environment-side"><h3>주요 주변 환경</h3>' +
          mrDongEnvironment(r, area) +
        '</div></div>' +
      dongEnvironmentSummary(r, area),
    );

    html += mrSection(
      6,
      '인구 및 생활여건',
      '<div class="mr-life-grid mr-admin-life-grid">' +
        mrMetricCard(r, 'residents', 'blue', '●', '주민등록 인구') +
        mrMetricCard(r, 'households', 'mint', '⌂', '세대수') +
        mrMetricCard(r, 'workers', 'purple', '▣', '직장인구') +
        mrMetricCard(r, 'spending', 'orange', '₩', '1인당 소비') +
      '</div>' +
      '<div class="mr-population-modern">' +
        mrPanel('성별 구성', mrGenderDonut(population), 'mr-panel-gender') +
        mrPanel('연령대 구성', mrAgeBars(population), 'mr-panel-age') +
      '</div>' +
      hpSummary([
        Number.isFinite(metric(r, 'residents')?.value) ? '주민등록 인구는 <b>' + n(metric(r, 'residents').value) + '명</b>입니다.' : '',
        Number.isFinite(metric(r, 'households')?.value) ? '세대수는 <b>' + n(metric(r, 'households').value) + '세대</b>입니다.' : '',
        Number.isFinite(metric(r, 'workers')?.value) ? '직장인구는 <b>' + n(metric(r, 'workers').value) + '명</b>입니다.' : '',
      ]),
    );

    const metricPeriods = ['visit', 'shops', 'residents', 'walk_slope', 'station', 'access']
      .map(key => metric(r, key))
      .filter(Boolean);
    html += mrSection(
      7,
      '데이터 기준',
      '<div class="mr-data-grid">' +
        '<div><span>분석 단위</span><strong>부산 행정동</strong></div>' +
        '<div><span>방문인구</span><strong>' + e(metric(r, 'visit')?.period || '미제공') + ' · 통신사 기지국 신호</strong></div>' +
        '<div><span>점포</span><strong>' + e(metric(r, 'shops')?.period || '미제공') + ' · 상가 자료</strong></div>' +
        '<div><span>주민등록 인구</span><strong>' + e(metric(r, 'residents')?.period || population?.period || '미제공') + '</strong></div>' +
        '<div><span>지형·교통</span><strong>' + e(metric(r, 'walk_slope')?.period || metric(r, 'station')?.period || '미제공') + '</strong></div>' +
        '<div><span>접근성 점수</span><strong>' + e(metric(r, 'access')?.period || '미제공') + ' · 팀 계산 임시 식</strong></div>' +
      '</div>' +
      (report.adminMeta?.sample ? '<p class="hp-source">일부 수치는 <b>가상 자료</b>입니다.</p>' : '') +
      '<details class="hp-data-notes"><summary>집계·비교 기준 보기</summary><ul>' +
        '<li>기준 시점: 지표마다 기준 시점이 다릅니다.</li>' +
        '<li>방문활동: 통신사 기지국 신호 기반 행정동 단위 자료입니다. 가게 손님 수나 매출이 아닙니다.</li>' +
        '<li>생활인구 구성: 방문·직장·거주 비중은 생활인구의 구성 특성이며 실제 점포 고객 구성과 다릅니다. 동네 유형은 별도 기준으로 분류하므로 비중이 가장 큰 항목과 다를 수 있습니다.</li>' +
        '<li>업종 구성: 행정동 안 점포 기준의 현재 구성이며 업종별 성장이나 수익성을 뜻하지 않습니다.</li>' +
        '<li>환경: 교통·경사·접근성 값은 ' + e(r.name) + ' 행정동 전체를 요약한 참고 지표입니다. 접근성 점수는 역까지 걷는 시간·버스·공영 주차면을 합친 임시 식입니다.</li>' +
        '<li>인구: 주민등록 인구·세대수는 행정동 거주 인구 기준이며 방문인구·직장인구와 다른 개념입니다.</li>' +
      '</ul></details>',
    );

    html += '</div>';
    return html;
  }



  #modernComparisonReport(report) {
    const place = hot(report),
      primary = mrcPrimaryKeys(report),
      baseKeys = mrcMetricKeys(report),
      extraKeys = mrcExtraKeys(report),
      allKeys = [...baseKeys, ...extraKeys.filter(k => !baseKeys.includes(k))],
      detail = allKeys.filter(k => !primary.includes(k)),
      count = report.records.length,
      cleanIndustryLabel = String(report.industry || '전체 업종')
        .replace(/\s*·?\s*소상공인365\s*/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim() || '전체 업종',
      kindLabel = place ? '주요상권' : '행정동';

    let html = '<div class="visual-report modern-report compare-modern-report ' + (place ? 'is-hotplace-compare' : 'is-admin-compare') + '"><header class="mr-title"><span>' +
      (place ? '상권비교 · 비교 리포트' : '동네비교 · 비교 리포트') +
      '</span><h1>' + e(kindLabel + ' ' + count + '곳 비교') + '</h1><div class="mr-scope"><span>' +
      e(report.records.map(r => r.name).join(' · ')) + '</span><b>' + e(cleanIndustryLabel + ' · 비교 분석') + '</b></div></header>';

    html += mrSection(
      1,
      '비교 한눈에 보기',
      mrcAreaCards(report, primary) +
        mrNote('같은 지표를 같은 기준으로 나란히 보여줍니다. 수치가 크다고 항상 더 좋은 지역이라는 뜻은 아닙니다.'),
    );

    html += mrSection(
      2,
      '핵심 지표 비교',
      '<div class="mrc-overview-grid">' +
        mrPanel('종합 프로필', mrcRadar(report), 'mrc-panel-radar') +
        '<div class="mrc-primary-viz">' + primary.map(key => mrcMetricVisual(report, key)).join('') + '</div>' +
      '</div>' +
      mrcLegend(report.records) +
      mrcHourlyCompare(report) +
      mrNote('핵심 지표는 값의 성격에 맞는 그래프로 비교하고, 시간대별 방문인구는 동일한 시간축에서 지역별 흐름을 함께 보여줍니다.'),
    );

    if (detail.length) {
      html += mrSection(
        3,
        '세부 지표 비교',
        '<div class="mrc-viz-grid">' + detail.map(key => mrcMetricVisual(report, key)).join('') + '</div>' +
        (place && extraKeys.length ? mrNote('세부 지표 중 거리·경사·교통 수치는 반복적인 점 위치 그래프 대신 지역별 숫자 카드로 표시합니다. 일부 값은 상권 자체가 아니라 주된 행정동 전체의 참고 지표입니다.') : mrNote('세부 지표 중 거리·경사·교통 수치는 지역별 숫자 카드로 표시하며, 서로 단위가 다른 값은 합산하지 않습니다.')),
      );
    }

    html += mrSection(
      4,
      '업종 구성 비교',
      mrcIndustry(report) +
      mrNote('업종 구성은 각 지역의 점포 구성을 도넛으로 보여줍니다. 현재 시점의 구성비이며 성장성이나 수익성을 직접 의미하지 않습니다.'),
    );

    html += mrSection(
      5,
      '비교 요약',
      mrcSummary(report, allKeys) +
      mrNote('요약은 각 지표에서 값이 큰 지역과 수치 차이를 정리한 것입니다. 인과관계나 종합 우열을 판정하지 않습니다.'),
    );

    const periods = [...new Map(allKeys.map(key => metric(report.records[0], key)).filter(Boolean).map(m => [m.label, m.period || '미제공'])).entries()]
      .slice(0, 6)
      .map(([label, period]) => '<div><span>' + e(label) + '</span><strong>' + e(period) + '</strong></div>')
      .join('');
    html += mrSection(
      6,
      '데이터 기준',
      '<div class="mr-data-grid"><div><span>비교 단위</span><strong>' + e(kindLabel) + '</strong></div><div><span>비교 지역 수</span><strong>' + count + '곳</strong></div>' + periods + '</div>' +
      mrNote(place ? '주요상권 자체 값과 주된 행정동 참고값은 공간 단위가 다를 수 있습니다. 지표별 기준 시점을 확인해 해석해야 합니다.' : '행정동별 지표는 기준 시점이 서로 다를 수 있습니다. 방문인구는 가게 손님 수나 매출을 뜻하지 않습니다.'),
    );

    html += '</div>';
    return html;
  }

  render(report, { metric: chosen } = {}) {
    const records = report.records;
    if (!records?.length) return '<p class="empty">선택한 지역이 없습니다.</p>';
    const place = hot(report);
    if (records.length > 1) {
      return this.#modernComparisonReport(report);
    }
    if (records.length === 1 && place && report.hotplaceDetails?.length) {
      return this.#modernPlace(report, records[0]);
    }
    if (records.length === 1 && !place && report.adminAreas?.length) {
      return this.#modernDong(report, records[0]);
    }
    const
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
          '" target="_blank" rel="noopener">상권 데이터 원문</a>' +
          (report.sources?.population
            ? ' · <a href="' + e(report.sources.population) + '" target="_blank" rel="noopener">주민등록 인구</a>'
            : '')
        : '') +
      '</details></div>';
    return html;
  }
}
