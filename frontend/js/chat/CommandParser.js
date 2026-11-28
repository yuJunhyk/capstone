const clean = x => String(x).replace(/\s/g, '').toLowerCase();

const nameClean = x =>
  String(x)
    .replace(/[\s·ㆍ・.]/g, '')
    .toLowerCase();

const nameKey = x => nameClean(x).replace(/역(?=\d+번출구)/g, '');

const genericNames = new Set([
  '부산',
  '상권',
  '동네',
  '지역',
  '행정동',
  '출구',
  '번출구',
  '시장',
  '정류장',
  '우체국',
  '주민센터',
  '센터',
  '학교',
  '호텔',
]);

const fail = message => ({
  status: 'unsupported',
  message,
  actions: [],
});

// 거리 기준 질문은 '이 자리 어때요?' 화면으로 안내한다.
const spatialGuide = () => ({
  ...fail('반경·걸어서 닿는 범위는 질문 창에서 계산하지 않습니다. 지도에서 자리를 직접 골라 볼 수 있어요.'),
  reason: 'unavailable_spatial_query',
  documents: [
    {
      text: '반경 안 점포와 걸어서 닿는 범위는 이 화면에서 볼 수 있습니다.',
      title: '이 자리 어때요?',
      status: '열기',
      action: 'open_spot',
    },
  ],
});

// 선택한 곳이 없는데 "여기"처럼 선택한 곳을 가리키면 먼저 고르게 한다.
const needSelect = (unit, question) => ({
  status: 'needs_clarification',
  message: '먼저 지도나 목록에서 ' + (unit === 'hotplace' ? '상권을' : '동네를') + ' 선택해 주세요.',
  actions: [],
  missing: 'area',
  question,
  standalone: true,
});

// 구체적인 표현을 먼저 찾고, 찾은 부분을 지운 뒤 다음 표현을 찾는다. 마지막의 "경사"만 쓴 요청은 보행로 경사로 본다.
const metricWords = [
  [/역까지\s*(?:가는\s*)?(?:경로|길)?\s*(?:평균\s*)?경사|경로\s*(?:평균\s*)?경사/, 'route_slope'],
  [/오르막|올라간\s*높이/, 'climb'],
  [/역까지\s*(?:보행\s*)?거리|역\s*거리|지하철\s*거리|보행\s*거리/, 'station'],
  [/가파른\s*(?:길|보행로)|급경사/, 'steep'],
  [/보행로\s*(?:평균\s*)?경사|길\s*경사/, 'walk_slope'],
  [/동네\s*(?:평균\s*)?경사|땅\s*경사|지형\s*경사/, 'slope'],
  [/정류장(?:\s*수)?/, 'stops'],
  [/(?:버스\s*)?노선(?:\s*수)?/, 'routes'],
  [/주차면(?:\s*수)?|주차장|주차/, 'parking'],
  [/점포(?:\s*수)?|업소(?:\s*수)?|가게(?:\s*수)?/, 'shops'],
  [/주민\s*소비|소비\s*금액|소비/, 'spending'],
  [/직장\s*인구|직장인(?:\s*수)?/, 'workers'],
  [/세대(?:\s*수)?/, 'households'],
  [/방문\s*인구|유동\s*인구/, 'visit'],
  [/접근성(?:\s*점수)?/, 'access'],
  [/주민등록\s*인구|인구(?:\s*수)?/, 'residents'],
  [/경사도?/, 'walk_slope'],
];

function codesFor(context, choice) {
  if (choice === 'all') return null;
  if (choice.startsWith('csv:')) {
    const item = context.industries.find(i => i.code === choice.slice(4));
    if (!item) throw Error('지원하지 않는 업종입니다.');
    return {
      name: item.name,
      codes: [item.code],
    };
  }
  if (choice.startsWith('grp:')) {
    const group = context.groups?.[choice.slice(4)];
    if (!group) throw Error('지원하지 않는 업종 묶음입니다.');
    return {
      name: group.label + ' 업종',
      codes: group.codes,
    };
  }
  throw Error('지원하지 않는 업종입니다.');
}

/* 주요상권. choice: 'all' | 'sbz:<업종 코드>'. 업종을 고르면 업소·매출이 소상공인365 그 업종 값으로 바뀐다. */
function placeData({ data, context }, choice) {
  const d = structuredClone(data);
  if (choice === 'all') {
    d.meta.industry = '전체 업종 · 소상공인365';
    return d;
  }
  const item = choice.startsWith('sbz:') && context.industries.find(i => i.code === choice.slice(4));
  if (!item) throw Error('지원하지 않는 업종입니다.');
  d.meta.industry = item.name + ' · 소상공인365';
  const places = new Map(context.places.map(p => [p.id, p]));
  for (const r of d.records) {
    const row = places.get(r.id)?.industries.find(x => x.code === item.code);
    for (const key of ['shops', 'sales']) {
      const v = row?.[key] ?? null;
      r.values[key] = v;
      r.display[key] = v == null ? '화면 미표시' : v.toLocaleString('ko-KR') + (key === 'shops' ? '개' : ' 만원');
    }
  }
  for (const m of d.metrics.filter(m => ['shops', 'sales'].includes(m.key)))
    Object.assign(m, {
      definition: item.name + ' ' + m.definition,
      period: context.meta.period['업종'],
      note: context.meta.industry_caution,
    });
  return d;
}

// 주요상권 화면의 지표 낱말. 접근성·역까지 거리·보행로 경사는 상권 경계 안의 값, 방문인구는 주된 행정동의 값(걸친 동네 값)이다.
const placeWords = [
  [/매출/, 'sales'],
  [/유동/, 'floating'],
  [/소득/, 'income'],
  [/소비/, 'spending'],
  [/직장/, 'workers'],
  [/세대/, 'households'],
  [/주거/, 'residents'],
  [/업소|점포|가게/, 'shops'],
  [/접근성/, 'access'],
  [/방문\s*인구/, 'dong_visit'],
  [/역까지\s*거리|역\s*거리/, 'station'],
  [/보행로\s*경사|경사/, 'walk_slope'],
];

const placeMetricText =
  /매출|업소\s*수|유동인구|소득|소비|직장인구|주거인구|세대수|업소|점포|가게|접근성\s*점수|접근성|방문\s*인구|역까지\s*거리|역\s*거리|보행로\s*경사|경사도?/g;

/** 규칙 기반 질문 해석: 지원하는 문형만 해석해 화면과 분리된 실행 계획을 만든다. 서버나 모델을 부르지 않는다. */
export class CommandParser {
  // 동네 이름을 찾기 전에 지표·일반 낱말을 같은 길이의 구분 문자로 가린다. ("행정동"의 "정동"이 "송정동"으로 잡히지 않게)
  #maskWords;
  // '이 자리 어때요?' 연결 규칙(SpotIntent). 없으면(시험 등) 거리 질문은 예전처럼 안내만 한다.
  #spot;
  constructor({ spot = null } = {}) {
    this.#spot = spot;
    this.#maskWords = new RegExp(
      [
        '행정동',
        '동네',
        '지역',
        '상권',
        '전체\\s*업종',
        '업종',
        '주민등록',
        ...metricWords.map(([re]) => re.source),
      ].join('|'),
      'g',
    );
  }
  matchMetrics(q) {
    let rest = q;
    const keys = [];
    for (const [re, key] of metricWords)
      if (re.test(rest)) {
        if (!keys.includes(key)) keys.push(key);
        rest = rest.replace(new RegExp(re.source, 'g'), ' ');
      }
    return {
      keys,
      rest,
    };
  }
  #mask(q) {
    return q.replace(this.#maskWords, m => '|'.repeat(m.length));
  }
  /* choice: 'all' | 'csv:<업종 코드>' | 'grp:<업종 묶음>'. 업종을 고르면 점포 지표만 그 업종 점포 수로 바뀐다. */
  dataFor(env, choice) {
    const { data, context } = env;
    if (data.meta.unit === 'hotplace') return placeData(env, choice);
    const d = structuredClone(data),
      picked = codesFor(context, choice);
    if (!picked) {
      d.meta.industry = '전체 업종';
      return d;
    }
    d.meta.industry = picked.name;
    const areas = new Map(context.areas.map(a => [a.id, a]));
    for (const r of d.records) {
      const a = areas.get(r.id);
      r.values.shops = picked.codes.reduce((n, code) => n + (a?.counts[code] || 0), 0);
      r.display.shops = r.values.shops.toLocaleString('ko-KR') + '개';
    }
    Object.assign(
      d.metrics.find(m => m.key === 'shops'),
      {
        definition: picked.name + ' 점포 수',
        note: context.meta.limitations,
        source: context.meta.store_source,
      },
    );
    return d;
  }
  resolve(q, records) {
    // 정규화 위치를 원문에 대응시켜 후보 선택 시 띄어쓴 입력도 정확히 치환한다.
    let text = '';
    const offsets = [];
    for (let i = 0; i < q.length; i++) {
      const c = nameClean(q[i]);
      if (c) {
        text += c;
        offsets.push(i);
      }
    }
    const names = records.map(r => ({
      r,
      clean: nameClean(r.name),
      key: nameKey(r.name),
    }));
    const maxLength = Math.max(0, ...names.map(n => n.clean.length)),
      matches = [];
    for (let start = 0; start < text.length; start++)
      for (let end = Math.min(text.length, start + maxLength); end >= start + 2; end--) {
        const part = text.slice(start, end);
        const suffix = text.slice(end);
        if (
          genericNames.has(part) ||
          /^\d/.test(part) ||
          (/^[역번]?\d/.test(suffix) && !/^\d+(?:곳|군데)/.test(suffix))
        )
          continue;
        const key = nameKey(part),
          exact = names.filter(n => n.key === key);
        const candidates = (
          exact.length ? exact : names.filter(n => n.clean.includes(part) || n.key.includes(key))
        ).map(n => n.r);
        if (candidates.length) {
          matches.push({
            start,
            end,
            candidates,
          });
          break;
        }
      }
    matches.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
    const chosen = [];
    for (const m of matches) if (!chosen.some(x => m.start < x.end && m.end > x.start)) chosen.push(m);
    chosen.sort((a, b) => a.start - b.start);
    const mentions = chosen.map(m => ({
      ...m,
      text: q.slice(offsets[m.start], offsets[m.end - 1] + 1),
    }));
    const ambiguous = mentions.find(m => m.candidates.length > 1);
    if (ambiguous)
      return {
        candidates: ambiguous.candidates,
        alias: ambiguous.text,
      };
    return {
      ids: [...new Set(mentions.map(m => m.candidates[0].id))],
      mentions,
    };
  }
  #planPlace(input, env, previous) {
    let q = input.trim();
    const { data, state, context } = env;
    if (
      /하지\s*마|지\s*마|말고|아니|않|제외|빼고|취소|폐업|예측|수익|추천|방문자|성공률|성장률|작년|내년|지난|미래|월별|추이|최근\s*\d|20(?!26)\d{2}/.test(
        q,
      )
    )
      return fail(
        '이 표현은 기본 조회에서 지원하지 않습니다. 상권 찾기, 지표 변경, 순위·비교 요청을 한 가지씩 입력해주세요.',
      );
    const modes = [...q.matchAll(/([23])\s*[dD]/g)];
    if (modes.length) {
      if (
        modes.length !== 1 ||
        !/^(?:지도(?:를)?\s*)?[23]\s*d(?:로)?\s*(?:바꿔줘|변경해줘|전환해줘|보여줘|켜줘)?[.!?]*$/i.test(q)
      )
        return fail('지도 모드는 “지도를 2D로 바꿔줘”처럼 한 가지씩 요청해주세요.');
      return {
        status: 'completed',
        message: modes[0][1] + 'D 지도로 바꿨습니다.',
        actions: [
          {
            type: 'mode',
            value: modes[0][1] + 'd',
          },
        ],
        auto: true,
      };
    }
    if (/(?:리포트|보고서)/.test(q)) {
      if (!previous?.ids?.length)
        return fail('먼저 상권을 조회하거나 비교한 뒤 “이 결과를 리포트로 만들어줘”라고 요청해주세요.');
      if (previous.ids.length > 3)
        return fail('리포트는 최대 3곳입니다. “그중 첫 번째와 세 번째 비교해줘”처럼 대상을 먼저 골라주세요.');
      if (
        !/^(?:이\s*)?(?:비교|결과)?(?:를|의)?\s*(?:리포트|보고서)(?:로)?\s*(?:만들어줘|보여줘|열어줘|생성해줘)?[.!?]*$/.test(
          q,
        )
      )
        return fail('먼저 원하는 조건으로 조회하고 “이 결과를 리포트로 만들어줘”라고 요청해주세요.');
      return {
        status: 'completed',
        message: '확정된 조회 결과로 리포트를 열었습니다.',
        actions: [
          {
            type: 'report',
            result: structuredClone(previous),
          },
        ],
        auto: true,
      };
    }
    // 역 승하차·지표 정의는 상권을 고르지 않고 바로 읽기 전용 조회로 넘긴다(역 이름은 조회 쪽에서 찾는다).
    if (/승하차|지하철|도시철도|정의|분모|뜻|뭐야/.test(q))
      return {
        status: 'query',
        query: q,
        actions: [],
      };
    // 상권 이름을 찾기 전에 지표·일반 낱말을 같은 길이의 구분 문자로 가린다("주민등록"이 "주민센터"로 잡히지 않게).
    const hidden = q
      .replace(placeMetricText, m => '|'.repeat(m.length))
      .replace(/주민등록|인구|업종|상권|지역|지도/g, m => '|'.repeat(m.length));
    const r = this.resolve(
      hidden.replace(/^부산\s+/, m => ' '.repeat(m.length)),
      data.records,
    );
    if (r.candidates)
      return {
        status: 'needs_clarification',
        message: '어느 상권인가요? 선택하면 원래 요청을 이어갑니다.',
        actions: [],
        candidates: r.candidates,
        alias: r.alias,
        question: q,
      };
    for (const m of [...r.mentions].reverse()) q = q.replace(m.text, m.candidates[0].name);
    const t = clean(q);
    let choice = /현재\s*화면|여기/.test(q) ? state.industry : previous?.industry || state.industry;
    const local = context.industries
      .filter(i => t.includes(clean(i.name)))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (/전체\s*업종/.test(q)) choice = 'all';
    else if (local) choice = 'sbz:' + local.code;
    const matched = placeWords.filter(([re]) => re.test(local ? q.split(local.name).join(' ') : q));
    if (matched.length > 1)
      return fail('기본 조회는 한 번에 지표 하나를 지원합니다. 매출 또는 업소 수로 나누어 요청해주세요.');
    let key = matched[0]?.[1] || (/현재\s*화면|여기/.test(q) ? state.metric : previous?.metric || state.metric);
    if (!matched.length && local) key = 'shops';
    let ids = r.ids;
    if (/그중|그\s*중|첫\s*번째|두\s*번째|세\s*번째|\d+\s*번째/.test(q)) {
      if (!previous?.ids?.length) return fail('먼저 순위를 조회해주세요. 직전 결과에서 순서대로 선택할 수 있습니다.');
      const ordinals = [...q.matchAll(/(첫|두|세|네|다섯|\d+)\s*번째/g)].map(
        m =>
          ({
            첫: 1,
            두: 2,
            세: 3,
            네: 4,
            다섯: 5,
          })[m[1]] || Number(m[1]),
      );
      if (ordinals.some(n => n < 1 || n > previous.ids.length))
        return fail('직전 조회 결과에 없는 순서입니다. 표시된 결과 안에서 선택해주세요.');
      ids = ordinals.length ? [...new Set(ordinals.map(n => previous.ids[n - 1]))] : previous.ids;
    } else if (/여기|현재\s*상권|선택한\s*상권/.test(q)) {
      if (state.selected == null) return needSelect('hotplace', input.trim());
      ids = [state.selected];
    }
    if (/실제\s*업소|업소\s*위치|점포\s*위치/.test(q)) {
      if (!/켜|꺼|표시|보여|숨겨/.test(q))
        return fail('“여기 업소 위치 켜줘” 또는 “여기 업소 위치 꺼줘”로 요청해주세요.');
      if (ids.length > 1) return fail('업소 위치는 상권 한 곳을 선택해주세요.');
      if (!ids[0] && state.selected == null) return needSelect('hotplace', input.trim());
      const on = !/꺼|숨겨/.test(q);
      return {
        status: 'completed',
        message: '선택 상권의 업소 위치를 ' + (on ? '표시했습니다.' : '숨겼습니다.'),
        auto: true,
        actions: [
          {
            type: 'select',
            id: ids[0] || state.selected,
          },
          {
            type: 'stores',
            value: on,
          },
        ],
      };
    }
    // 인구는 읽기 전용 조회로 넘긴다.
    if (/주민등록|연령|고령/.test(q) || (/인구/.test(q) && !matched.length)) {
      const query = /여기|현재\s*상권|선택한\s*상권/.test(q)
        ? (data.records.find(x => x.id === state.selected)?.name || '') + ' ' + q
        : q;
      return {
        status: 'query',
        query,
        actions: [],
      };
    }
    const view = this.dataFor(env, choice),
      metric = view.metrics.find(m => m.key === key);
    if (!metric) return fail('지원하지 않는 지표입니다.');
    const month = q.match(/2026\s*(?:년|[-./])\s*(\d{1,2})/);
    if (month && Number(month[1]) !== Number(metric.period.split(/[.-]/)[1]))
      return fail('요청한 기준월의 자료가 없습니다. 이 지표는 ' + metric.period + ' 자료입니다.');
    const ranking = /상위|하위|높은|낮은|많은|적은|큰|작은|먼|가까운|순위|\d+\s*곳/.test(q);
    const regionRequest = ids.length > 0 && !ranking && !/그중|그\s*중|번째|여기|현재\s*상권|선택한\s*상권/.test(q);
    const compare = /비교/.test(q) || (regionRequest && ids.length > 1);
    const execute = /보여|바꿔|변경|전환|표시|비교|찾아|이동|열어|추가/.test(q);
    if (/바꿔|변경|전환/.test(q) && !ids.length && !ranking) {
      if (!matched.length && !local && !/전체\s*업종/.test(q))
        return fail('“업소 수로 바꿔줘” 또는 “카페로 바꿔줘”처럼 요청해주세요.');
      return {
        status: 'completed',
        message: view.meta.industry + ' · ' + metric.label + ' 지표를 적용했습니다.',
        auto: true,
        actions: [
          {
            type: 'industry',
            value: choice,
          },
          {
            type: 'metric',
            value: key,
          },
        ],
      };
    }
    if (!ids.length && !ranking)
      return fail('지원 예시: “서면역7번 출구 보여줘”, “매출 상위 5곳”, “카페 매출 상위 5곳”, “지도를 2D로 바꿔줘”.');
    // 해석하지 못한 지명·조건이 남으면 수집 상권 전체로 조용히 바꾸지 않고 멈춘다.
    let rest = q;
    for (const word of [
      ...data.records.map(x => x.name),
      local?.name,
      '전체 업종',
      '현재 화면',
      '현재 상권',
      '선택한 상권',
      '그중',
      '그 중',
      '여기',
      '부산',
      '상권',
      '지도',
    ])
      if (word) rest = rest.split(word).join(' ');
    rest = rest
      .replace(/2026\s*(?:년|[-./])\s*\d{1,2}\s*월?/g, ' ')
      .replace(/(첫|두|세|네|다섯|\d+)\s*번째/g, ' ')
      .replace(placeMetricText, ' ')
      .replace(
        /상위|하위|가장|제일|높은|낮은|많은|적은|큰|작은|먼|가까운|순위|순으로|순|\d+\s*곳|분석해줘|분석해주세요|분석|지역|보여줘|알려줘|표시해줘|비교해줘|찾아줘|열어줘|이동해줘|추가해줘|비교|추가|이랑|랑|하고|곳|군데|에서|으로|로|에|를|을|은|는|이|가|와|과|의|만|수|[.!?,\s]/g,
        '',
      );
    if (rest)
      return fail(
        ids.length
          ? '대상이나 추가 동작을 모두 해석하지 못했습니다. 정확한 상권명과 “보여줘” 또는 “비교해줘”로 요청해주세요.'
          : '추가 지역·조건을 해석하지 못했습니다. “부산 카페 매출 상위 5곳”처럼 수집 상권 전체 범위로 요청해주세요.',
      );
    if (ranking && !ids.length) {
      const n = Number(q.match(/(\d+)\s*곳/)?.[1] || 5);
      if (n < 1 || n > 10) return fail('지도 순위는 1~10곳을 조회할 수 있습니다.');
      const ascending = /하위|낮은|적은|작은|가까운/.test(q);
      ids = view.records
        .filter(x => Number.isFinite(x.values[key]))
        .sort((a, b) => (ascending ? 1 : -1) * (a.values[key] - b.values[key]) || a.id.localeCompare(b.id))
        .slice(0, n)
        .map(x => x.id);
    }
    if (compare && /추가/.test(q)) ids = [...new Set([...state.pins, ...ids])];
    if (compare && ids.length > 3)
      return fail('비교는 최대 3곳입니다. “그중 첫 번째와 세 번째 비교해줘”처럼 대상을 골라주세요.');
    if (ids.length > 10 || !ids.length) return fail('표시할 유효한 결과가 없습니다.');
    const rows = ids.map(id => {
      const rec = view.records.find(x => x.id === id),
        value = rec.values[key];
      return {
        id,
        name: rec.name,
        value,
        unit: metric.unit,
        period: metric.period,
        source: metric.source || view.meta.source,
        rank:
          value == null
            ? null
            : 1 + view.records.filter(x => Number.isFinite(x.values[key]) && x.values[key] > value).length,
      };
    });
    const result = {
      ids,
      rows,
      industry: choice,
      metric: key,
      data: view,
    };
    const actions = [
      {
        type: 'industry',
        value: choice,
      },
      {
        type: 'metric',
        value: key,
      },
    ];
    if (compare)
      actions.push({
        type: 'compare',
        ids,
      });
    else if (ids.length === 1 && !ranking)
      actions.push({
        type: 'select',
        id: ids[0],
      });
    else
      actions.push({
        type: 'highlight',
        ids,
      });
    return {
      status: 'completed',
      message:
        (compare ? '선택한 상권을 비교합니다.' : '수집 상권 ' + view.records.length + '곳 범위의 결과입니다.') +
        ' ' +
        view.meta.industry +
        ' · ' +
        metric.definition +
        ' · ' +
        metric.period +
        ' (순위는 결측을 제외한 전체 유효값 기준)' +
        (key === 'sales' ? '\n매출 평균의 분모는 미확인입니다. 점포당 매출·상권 총매출로 단정할 수 없습니다.' : '') +
        (metric.group ? '\n' + metric.note : ''),
      sources: [metric.source || view.meta.source],
      result,
      rows,
      actions,
      regionRequest,
      auto: execute || regionRequest,
    };
  }
  plan(input, env, previous = null) {
    let q = input.trim();
    const { data, state, context } = env;
    if (!q) return fail('요청을 입력해주세요.');
    // 선택 해제는 두 단위에서 같다. "취소"가 아래 부정 표현 검사에 걸리기 전에 먼저 본다.
    if (/^(?:지금\s*)?선택(?:을|한\s*곳)?\s*(?:해제|취소|풀어)\s*(?:해)?\s*(?:줘|주세요|줄래)?[.!?]*$/.test(q))
      return state.selected == null
        ? {
            status: 'completed',
            message: '지금 선택한 곳이 없습니다.',
            actions: [],
            auto: false,
          }
        : {
            status: 'completed',
            message: '선택을 해제했습니다.',
            actions: [
              {
                type: 'deselect',
              },
            ],
            auto: true,
          };
    // '이 자리 어때요?' 질문(자리 분석·추천 순위·비슷한 자리)은 두 단위 모두 그 화면으로 보낸다(바로 처리·계획 교정과 같은 판단).
    const spot = this.#spot?.plan(q);
    if (spot) return spot;
    // 거기서도 못 푼 거리 기준 질문은 두 단위 모두 같은 안내로 답한다.
    if (/반경|보행\s*경로|도보\s*경로/.test(q)) return spatialGuide();
    if (data.meta.unit === 'hotplace') return this.#planPlace(q, env, previous);
    // 기본 조회는 부정·조건·미래 예측·복잡한 다중 명령을 임의 해석하지 않는다.
    if (
      /하지\s*마|지\s*마|말고|아니|않|제외|빼고|취소|폐업|예측|수익|추천|성공률|성장률|작년|내년|지난|미래|월별|추이|최근\s*\d|20(?!26)\d{2}/.test(
        q,
      )
    )
      return fail(
        '이 표현은 기본 조회에서 지원하지 않습니다. 동네 찾기, 지표 변경, 순위·비교 요청을 한 가지씩 입력해주세요.',
      );
    const asksMeaning = /연령|고령|나이|정의|출처|뜻|뭐야|무엇/.test(q);
    if (/매출/.test(q) && !asksMeaning)
      return fail(
        '이 자료에는 가게 위치 기준 매출이 없습니다. 부산시 소비매출은 결제한 사람이 사는 동 기준처럼 움직여 주민 1명당 “1인당 소비”로만 조회할 수 있습니다.',
      );
    if (/승하차/.test(q))
      return fail(
        '도시철도 승하차는 주요상권 화면의 상권 정보에서 볼 수 있습니다. 질문 창에서는 아직 조회하지 못합니다.',
      );
    const modes = [...q.matchAll(/([23])\s*[dD]/g)];
    if (modes.length) {
      if (
        modes.length !== 1 ||
        !/^(?:지도(?:를)?\s*)?[23]\s*d(?:로)?\s*(?:바꿔줘|변경해줘|전환해줘|보여줘|켜줘)?[.!?]*$/i.test(q)
      )
        return fail('지도 모드는 “지도를 2D로 바꿔줘”처럼 한 가지씩 요청해주세요.');
      return {
        status: 'completed',
        message: modes[0][1] + 'D 지도로 바꿨습니다.',
        actions: [
          {
            type: 'mode',
            value: modes[0][1] + 'd',
          },
        ],
        auto: true,
      };
    }
    if (/(?:리포트|보고서)/.test(q)) {
      if (!previous?.ids?.length)
        return fail('먼저 동네를 조회하거나 비교한 뒤 “이 결과를 리포트로 만들어줘”라고 요청해주세요.');
      if (previous.ids.length > 3)
        return fail('리포트는 최대 3곳입니다. “그중 첫 번째와 세 번째 비교해줘”처럼 대상을 먼저 골라주세요.');
      if (
        !/^(?:이\s*)?(?:비교|결과)?(?:를|의)?\s*(?:리포트|보고서)(?:로)?\s*(?:만들어줘|보여줘|열어줘|생성해줘)?[.!?]*$/.test(
          q,
        )
      )
        return fail('먼저 원하는 조건으로 조회하고 “이 결과를 리포트로 만들어줘”라고 요청해주세요.');
      return {
        status: 'completed',
        message: '확정된 조회 결과로 리포트를 열었습니다.',
        actions: [
          {
            type: 'report',
            result: structuredClone(previous),
          },
        ],
        auto: true,
      };
    }
    const r = this.resolve(
      this.#mask(q).replace(/^부산\s+/, m => ' '.repeat(m.length)),
      data.records,
    );
    if (r.candidates)
      return {
        status: 'needs_clarification',
        message: '어느 동네인가요? 선택하면 원래 요청을 이어갑니다.',
        actions: [],
        candidates: r.candidates,
        alias: r.alias,
        question: q,
      };
    // 뒤쪽부터 치환해 앞선 이름의 일부가 재치환되지 않게 한다.
    for (const m of [...r.mentions].reverse()) q = q.replace(m.text, m.candidates[0].name);
    const t = clean(q);
    let choice = /현재\s*화면|여기/.test(q) ? state.industry : previous?.industry || state.industry;
    const local = context.industries
      .filter(i => clean(i.name).length >= 2 && t.includes(clean(i.name)))
      .sort((a, b) => b.name.length - a.name.length)[0];
    const group = Object.entries(context.groups || {}).find(([, g]) =>
      new RegExp(g.label + '\\s*(?:업종|점|집)').test(q),
    );
    if (/전체\s*업종/.test(q)) choice = 'all';
    else if (local) choice = 'csv:' + local.code;
    else if (group) choice = 'grp:' + group[0];
    const matched = this.matchMetrics(local ? q.split(local.name).join(' ') : q);
    if (matched.keys.length > 1) return fail('기본 조회는 한 번에 지표 하나를 지원합니다. 지표를 나누어 요청해주세요.');
    let key = matched.keys[0] || (/현재\s*화면|여기/.test(q) ? state.metric : previous?.metric || state.metric);
    if (!matched.keys.length && (local || group)) key = 'shops';
    let ids = r.ids;
    if (/그중|그\s*중|첫\s*번째|두\s*번째|세\s*번째|\d+\s*번째/.test(q)) {
      if (!previous?.ids?.length) return fail('먼저 순위를 조회해주세요. 직전 결과에서 순서대로 선택할 수 있습니다.');
      const ordinals = [...q.matchAll(/(첫|두|세|네|다섯|\d+)\s*번째/g)].map(
        m =>
          ({
            첫: 1,
            두: 2,
            세: 3,
            네: 4,
            다섯: 5,
          })[m[1]] || Number(m[1]),
      );
      if (ordinals.some(n => n < 1 || n > previous.ids.length))
        return fail('직전 조회 결과에 없는 순서입니다. 표시된 결과 안에서 선택해주세요.');
      ids = ordinals.length ? [...new Set(ordinals.map(n => previous.ids[n - 1]))] : previous.ids;
    } else if (/여기|현재\s*(?:상권|동네)|선택한\s*(?:상권|동네)/.test(q)) {
      if (state.selected == null) return needSelect('dong', input.trim());
      ids = [state.selected];
    }
    if (/(?:점포|업소|가게)\s*위치/.test(q)) {
      if (!/켜|꺼|표시|보여|숨겨/.test(q))
        return fail('“여기 점포 위치 켜줘” 또는 “여기 점포 위치 꺼줘”로 요청해주세요.');
      if (ids.length > 1) return fail('점포 위치는 동네 한 곳을 선택해주세요.');
      const id = ids[0] || state.selected;
      if (id == null) return needSelect('dong', input.trim());
      const on = !/꺼|숨겨/.test(q);
      return {
        status: 'completed',
        message: '선택한 동네의 점포 위치를 ' + (on ? '표시했습니다.' : '숨겼습니다.'),
        auto: true,
        actions: [
          {
            type: 'select',
            id,
          },
          {
            type: 'stores',
            value: on,
          },
        ],
      };
    }
    // 연령 구조·지표 정의·출처는 읽기 전용 조회로 넘긴다.
    if (asksMeaning) {
      let query = q;
      if (/여기|현재\s*(?:상권|동네)|선택한\s*(?:상권|동네)/.test(q))
        query = (data.records.find(x => x.id === state.selected)?.name || '') + ' ' + q;
      return {
        status: 'query',
        query,
        actions: [],
      };
    }
    const view = this.dataFor(env, choice),
      metric = view.metrics.find(m => m.key === key);
    if (!metric) return fail('지원하지 않는 지표입니다.');
    const month = q.match(/2026\s*(?:년|[-./])\s*(\d{1,2})/);
    if (month && Number(month[1]) !== Number(metric.period.split(/[.-]/)[1]))
      return fail('요청한 기준월의 자료가 없습니다. 이 지표는 ' + metric.period + ' 자료입니다.');
    const ranking = /상위|하위|높은|낮은|많은|적은|큰|작은|먼|가까운|완만한|평탄한|가파른|순위|\d+\s*(?:곳|군데)/.test(
      q,
    );
    const regionRequest =
      ids.length > 0 && !ranking && !/그중|그\s*중|번째|여기|현재\s*(?:상권|동네)|선택한\s*(?:상권|동네)/.test(q);
    const compare = /비교/.test(q) || (regionRequest && ids.length > 1);
    const execute = /보여|바꿔|변경|전환|표시|비교|찾아|이동|열어|추가/.test(q);
    const change = /바꿔|변경|전환/.test(q) && !ids.length && !ranking;
    if (change) {
      if (!matched.keys.length && !local && !group && !/전체\s*업종/.test(q))
        return fail('“보행로 경사로 바꿔줘” 또는 “카페로 바꿔줘”처럼 요청해주세요.');
      return {
        status: 'completed',
        message: view.meta.industry + ' · ' + metric.label + ' 지표를 적용했습니다.',
        auto: true,
        actions: [
          {
            type: 'industry',
            value: choice,
          },
          {
            type: 'metric',
            value: key,
          },
        ],
      };
    }
    if (!ids.length && !ranking)
      return fail('지원 예시: “남포동 보여줘”, “보행로 경사 상위 5곳”, “지도를 2D로 바꿔줘”.');
    // 해석하지 못한 지명·조건이 남으면 부산 전체로 조용히 바꾸지 않고 멈춘다.
    let rest = q;
    for (const word of [
      ...data.records.map(x => x.name),
      local?.name,
      group?.[1].label,
      '전체 업종',
      '현재 화면',
      '현재 상권',
      '현재 동네',
      '선택한 상권',
      '선택한 동네',
      '그중',
      '그 중',
      '여기',
      '부산',
      '상권',
      '동네',
      '지역',
      '행정동',
      '지도',
      '업종',
    ])
      if (word) rest = rest.split(word).join(' ');
    rest = this.matchMetrics(rest)
      .rest.replace(/2026\s*(?:년|[-./])\s*\d{1,2}\s*월?/g, ' ')
      .replace(/(첫|두|세|네|다섯|\d+)\s*번째/g, ' ')
      .replace(
        /상위|하위|가장|제일|높은|낮은|많은|적은|큰|작은|먼|가까운|완만한|평탄한|가파른|순위|순으로|순서|순|\d+\s*(?:곳|군데)|분석해줘|분석해주세요|분석|보여줘|알려줘|표시해줘|비교해줘|찾아줘|열어줘|이동해줘|추가해줘|비교|추가|기준|평균|비율|이랑|랑|하고|곳|군데|에서|으로|로|에|를|을|은|는|이|가|와|과|의|만|수|점|집|[.!?,\s]/g,
        '',
      );
    if (rest)
      return fail(
        ids.length
          ? '대상이나 추가 동작을 모두 해석하지 못했습니다. 정확한 동네 이름과 “보여줘” 또는 “비교해줘”로 요청해주세요.'
          : '추가 지역·조건을 해석하지 못했습니다. 구·군 조건은 아직 지원하지 않습니다. “보행로 경사 상위 5곳”처럼 부산 전체 범위로 요청해주세요.',
      );
    if (ranking && !ids.length) {
      const n = Number(q.match(/(\d+)\s*(?:곳|군데)/)?.[1] || 5);
      if (n < 1 || n > 10) return fail('지도 순위는 1~10곳을 조회할 수 있습니다.');
      const ascending = /하위|낮은|적은|작은|가까운|완만한|평탄한/.test(q);
      ids = view.records
        .filter(x => Number.isFinite(x.values[key]))
        .sort((a, b) => (ascending ? 1 : -1) * (a.values[key] - b.values[key]) || a.id.localeCompare(b.id))
        .slice(0, n)
        .map(x => x.id);
    }
    if (compare && /추가/.test(q)) ids = [...new Set([...state.pins, ...ids])];
    if (compare && ids.length > 3)
      return fail('비교는 최대 3곳입니다. “그중 첫 번째와 세 번째 비교해줘”처럼 대상을 골라주세요.');
    if (ids.length > 10 || !ids.length) return fail('표시할 유효한 결과가 없습니다.');
    const rows = ids.map(id => {
      const rec = view.records.find(x => x.id === id),
        value = rec.values[key];
      return {
        id,
        name: rec.name,
        value,
        unit: metric.unit,
        period: metric.period,
        source: metric.source || view.meta.source,
        rank:
          value == null
            ? null
            : 1 + view.records.filter(x => Number.isFinite(x.values[key]) && x.values[key] > value).length,
      };
    });
    const result = {
      ids,
      rows,
      industry: choice,
      metric: key,
      data: view,
    };
    const actions = [
      {
        type: 'industry',
        value: choice,
      },
      {
        type: 'metric',
        value: key,
      },
    ];
    if (compare)
      actions.push({
        type: 'compare',
        ids,
      });
    else if (ids.length === 1 && !ranking)
      actions.push({
        type: 'select',
        id: ids[0],
      });
    else
      actions.push({
        type: 'highlight',
        ids,
      });
    return {
      status: 'completed',
      message:
        (compare ? '선택한 동네를 비교합니다.' : '부산 행정동 ' + view.records.length + '곳 범위의 결과입니다.') +
        ' ' +
        view.meta.industry +
        ' · ' +
        metric.definition +
        ' · ' +
        metric.period +
        ' (순위는 값이 큰 순서, 자료 없는 동 제외)\n' +
        metric.note,
      sources: [metric.source || view.meta.source],
      result,
      rows,
      actions,
      regionRequest,
      auto: execute || regionRequest,
    };
  }
}
