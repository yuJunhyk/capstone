import { ChatSession } from './Planner.js';
import { Component } from '../core/Component.js';

const LIMIT = 60000;
// 대화로 고른 말에 근거 답이 뒤따를 때 첫 말풍선에 쓰는 글. 모델의 대화 답은 근거 없이 지은 말이라
// "등급 경계 근처"를 "서비스에 없는 용어"라고 답한 뒤 근거 답이 정의를 붙이는 일이 있었다.
const HOLD = '설명 자료에서 찾아 답하겠습니다.';
// 설명 질문(뜻·출처·방법·이유·주제)에 모델은 '자료를 찾아 보겠습니다' 같은 약속만 적는다(backend/chat/prompt.py).
// 근거 답이 붙지 않거나 실패하면 그 약속을 그대로 두지 않고 이 글로 바꾼다.
const NO_EVIDENCE = "설명 자료에서 맞는 내용을 찾지 못했습니다. '보행로 경사는 어떻게 계산해?'처럼 지표 이름을 넣어 다시 물어 주세요.";

const clean = x =>
  String(x)
    .replace(/[\s·ㆍ・.]/g, '')
    .toLowerCase();

const unitName = u => (u === 'hotplace' ? '주요상권' : '행정동');

// 사람들이 부르는 지명 → 행정동 이름. 주요상권 이름은 소상공인365가 붙인 정류장·출구 이름이라 "광안리" 같은 지명이 없다.
// 근거: 유명 지점 좌표를 행정동 경계에 넣어 본 결과. 좌표는 기억값이라 100m 안팎 오차가 있을 수 있다. 자료에 없는 동네는 건너뛴다.
// '이 자리 어때요?' 연결 규칙(SpotIntent)도 같은 표를 쓴다(동이 둘이면 첫 동).
export const PLACE_DONGS = {
  광안리: ['광안2동', '민락동'],
  해운대: ['우1동'],
  서면: ['부전2동', '부전1동'],
  전포: ['전포1동'],
  전포카페거리: ['전포1동'],
  남포동: ['남포동'],
  광복로: ['남포동'],
  자갈치: ['남포동'],
  국제시장: ['광복동'],
  센텀: ['우2동'],
  센텀시티: ['우2동'],
  벡스코: ['우2동'],
  경성대: ['대연3동'],
  부경대: ['대연3동'],
  사직: ['사직2동'],
  사직야구장: ['사직2동'],
  부산대: ['부곡2동', '장전2동'],
  온천장: ['온천1동'],
  동래: ['온천2동'],
  부산역: ['초량3동', '초량2동'],
  다대포: ['다대1동'],
  태종대: ['동삼2동'],
  장산: ['좌1동', '좌2동'],
  기장: ['기장읍'],
  정관: ['정관읍'],
  정관신도시: ['정관읍'],
  하단: ['하단1동', '하단2동'],
  덕천: ['구포1동', '덕천2동'],
};

const NEAR_KM = 1.5;

const TAIL = /(?:근처|주변|일대|상권|동네|쪽|리|동|역|해수욕장|시장|거리)$/;

// 지명에서 꼬리말을 하나씩 떼어 본 모양들("광안리근처"→"광안리"→"광안"). 두 글자보다 짧아지면 멈춘다.
function stems(mention) {
  const out = [clean(mention)];
  for (let x = out[0]; TAIL.test(x);) {
    x = x.replace(TAIL, '');
    if (x.length < 2) break;
    out.push(x);
  }
  return out;
}

// 지명 → 행정동. 별칭표 결과 뒤에 꼬리말을 뗀 글자로 시작하는 동네를 더한다.
function placeDongs(mention, dongs) {
  const forms = stems(mention),
    byName = new Map(dongs.map(r => [r.name, r])),
    found = [];
  for (const f of forms) for (const name of PLACE_DONGS[f] || []) if (byName.has(name)) found.push(byName.get(name));
  const stem = forms.at(-1);
  if (stem.length >= 2) found.push(...dongs.filter(r => clean(r.name).startsWith(stem)));
  return [...new Set(found)];
}

// 두 글자 이상 겹치는 이름. 숫자가 든 조각("1동")은 겹침으로 보지 않는다.
function partial(stem, records) {
  const grams = [];
  for (let i = 0; i + 2 <= stem.length; i++) {
    const g = stem.slice(i, i + 2);
    if (!/\d/.test(g)) grams.push(g);
  }
  return records
    .map(r => ({
      r,
      n: grams.filter(g => clean(r.name).includes(g)).length,
    }))
    .filter(x => x.n)
    .sort((a, b) => b.n - a.n)
    .map(x => x.r);
}

const km = (a, b) => {
  const rad = Math.PI / 180,
    dLat = (b.lat - a.lat) * rad,
    dLon = (b.lon - a.lon) * rad,
    h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};

const object = w => {
  const c = w.charCodeAt(w.length - 1);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? '을' : '를';
};

const toward = w => {
  const c = w.charCodeAt(w.length - 1),
    last = c >= 0xac00 && c <= 0xd7a3 ? (c - 0xac00) % 28 : 0;
  return last && last !== 8 ? '으로' : '로';
};

const pick = (message, candidates, alias, text, p, unit) => ({
  status: 'needs_clarification',
  message,
  actions: [],
  auto: false,
  missing: 'area',
  candidates,
  alias,
  question: text.trim(),
  proposal: {
    ...structuredClone(p),
    unit,
  },
});

// 찾은 동네에 걸친 주요상권과, 동네 대표점에서 1.5km 안의 주요상권. 없으면 가장 가까운 3곳.
function nearby(dongs, env) {
  const byDong = new Set(dongs.flatMap(d => env.context?.by_dong?.[d.id] || []));
  const list = env.data.records
    .filter(r => Number.isFinite(r.lon) && Number.isFinite(r.lat))
    .map(r => ({
      r,
      km: Math.min(...dongs.map(d => km(r, d))),
    }))
    .sort((a, b) => a.km - b.km);
  const near = list.filter(x => byDong.has(x.r.id) || x.km <= NEAR_KM).slice(0, 10);
  return near.length
    ? {
        list: near,
        within: true,
      }
    : {
        list: list.slice(0, 3),
        within: false,
      };
}

// 원문 업종 표현("카페", "치킨", "음식 업종")을 그 단위 화면의 업종 선택 값으로 바꾼다. 못 찾으면 missing.
const synonyms = {
  커피숍: '카페',
  커피전문점: '카페',
  커피: '카페',
  치킨집: '치킨',
  분식집: '분식',
  빵집: '빵',
  술집: '요리주점',
};

// 조회할 것이 없는 말인지. 서버가 chat 으로 답했거나, 조회 계획으로 잘못 답했어도 지명·지표·조회 낱말이 없는 짧은 말이면 대화로 본다.
// (모델이 "안녕?"에 scope:'selected' 조회 계획을 내면 지금 고른 곳의 표가 다시 붙는다.)
const PROMISE = /(?:보여|찾아|조회해|분석해|표시해|알려)\s*(?:드리겠|드립니다|드릴게|보겠)|하겠습니다/;

function why(error, timeout) {
  if (timeout) return '에이전트 응답이 60초 안에 오지 않아 기본 검색으로 처리했습니다.';
  if (error?.name === 'TypeError' && !error.code) return '에이전트 서버에 연결하지 못해 기본 검색으로 처리했습니다.';
  switch (error.code) {
    case 'unavailable':
      return '에이전트(Ollama)가 꺼져 있거나 준비되지 않아 기본 검색으로 처리했습니다. Ollama 를 켜면 다시 쓸 수 있어요.';
    case 'invalid_plan':
      return '에이전트가 요청을 실행 계획으로 바꾸지 못해 기본 검색으로 처리했습니다.';
    case 'plan_mismatch':
      return '에이전트 해석이 화면 자료와 맞지 않아 기본 검색으로 처리했습니다.';
  }
  if (error.status === 413) return '요청이 너무 길어 기본 검색으로 처리했습니다.';
  return (
    (/[가-힣]/.test(error?.message || '')
      ? error.message.replace(/[.。]?$/, '. ')
      : '에이전트 요청을 처리하지 못했습니다. ') + '기본 검색으로 처리했습니다.'
  );
}

// ── 빠른 길 ── 쉬운 요청은 모델을 부르지 않고 규칙 조회로 바로 답한다. 조금이라도 애매하면 null 을 돌려 모델로 보낸다.
// 주요상권에만 있는 지표 낱말 / 행정동에서 보는 지표 낱말. 인구·세대·직장인구·소비처럼 두 단위에 다 있거나 낱말이 없으면 지금 단위.
const HOT_WORDS = /매출|소득|유동\s*인구|업소/;

const DONG_WORDS = /경사|오르막|가파른|완만한|평탄한|정류장|노선|주차|방문\s*인구|접근성|점포|주민\s*소비/;

// 규칙 조회가 숫자로만 개수를 읽으므로 "세 곳" 같은 말은 모델로 보낸다.
const COUNT_WORDS = /(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*(?:곳|군데|개)|몇\s*(?:곳|군데|개)/;

const HERE = /여기|현재\s*(?:상권|동네)|선택한\s*(?:상권|동네)/;

const RANKING = /상위|하위|높은|낮은|많은|적은|큰|작은|먼|가까운|완만한|평탄한|가파른|순위|\d+\s*(?:곳|군데)/;

const OTHER_TERMS =
  /\d+\s*(?:곳|군데|개)|상위|하위|순위|비교|많은|적은|높은|낮은|가장|제일|인구|소비|거리|업종|세대|말고|빼|제외|않|지\s*마/;

const batchim = w => {
  const c = String(w).charCodeAt(String(w).length - 1);
  return c >= 0xac00 && c <= 0xd7a3 ? (c - 0xac00) % 28 : 0;
};

// 요청 글에 그대로 들어 있는 이름. 긴 이름부터 찾아 지워 "사직1동주민센터"가 "사직1동"으로, "구서1동"이 "서1동"으로도 잡히지 않게 한다.
function namesIn(text, hot, dong) {
  let rest = clean(text);
  const found = {
    hotplace: [],
    dong: [],
  };
  const all = [
    ...hot.data.records.map(r => ['hotplace', r, clean(r.name)]),
    ...dong.data.records.map(r => ['dong', r, clean(r.name)]),
  ].sort((a, b) => b[2].length - a[2].length);
  for (const [unit, r, name] of all)
    if (rest.includes(name)) {
      found[unit].push(r);
      rest = rest.split(name).join('|');
    }
  return found;
}

// 틀에 맞춘 짧은 문장. 숫자는 개수만 쓰고 자료 수치는 쓰지 않는다. 표가 없는 답은 본문 문장이 이미 짧으므로 비운다.
function phrase(plan, text, unit) {
  const rows = plan.rows || [],
    view = plan.result?.data;
  if (!rows.length || !view) return '';
  const metric = view.metrics.find(m => m.key === plan.result.metric),
    names = rows.map(r => r.name);
  if (plan.actions.some(a => a.type === 'compare'))
    return (
      names.slice(0, -1).join(', ') +
      (batchim(names.at(-2)) ? '과 ' : '와 ') +
      names.at(-1) +
      object(names.at(-1)) +
      ' 비교합니다.'
    );
  if (names.length === 1)
    return plan.auto
      ? names[0] + ' ' + unitName(unit) + ' 상세를 엽니다.'
      : names[0] + '의 ' + metric.label + object(metric.label) + ' 찾았습니다.';
  const end = plan.auto ? '보여 드립니다.' : '찾았습니다.';
  if (!RANKING.test(text)) return unitName(unit) + ' ' + names.length + '곳을 ' + end;
  const industry =
    plan.result.industry !== 'all' ? (view.meta.industry || '').replace(/ · 소상공인365$/, '') + ' ' : '';
  return (
    industry +
    metric.label +
    (batchim(metric.label) ? '이 ' : '가 ') +
    (/하위|낮은|적은|작은|가까운|완만한|평탄한/.test(text) ? '낮은' : '높은') +
    ' 순으로 ' +
    unitName(unit) +
    ' ' +
    names.length +
    '곳을 ' +
    end
  );
}

/** 에이전트(이 컴퓨터의 Ollama) 해석 연결. 같은 주소의 해석 API 만 부르고, 규칙으로 확실히 풀리는 요청은 모델 없이 바로 처리한다. */
export class AiClient extends Component {
  #configured = false;
  #model = '';
  #audio = false;
  #controller = null;
  #requestId = null;
  // 그 단위 이름에서 못 찾는 지명인지. 화면 계획 교정(resolveMention)과 같은 기준이다.
  #missing(mention, records) {
    const token = clean(mention);
    if (records.some(r => clean(r.name) === token)) return false;
    const r = this.app.commands.resolve(mention, records);
    return !r.candidates && (!r.ids.length || !r.mentions?.some(m => clean(m.text) === token));
  }
  // 근처 주요상권 목록을 규칙 조회와 같은 모양의 완료 계획으로 만든다.
  #nearbyPlan(p, env, dongs, name, text) {
    const found = nearby(dongs, env),
      industry = p.industry || env.state.industry,
      key = p.metric || env.state.metric;
    const view = this.app.commands.dataFor(env, industry),
      metric = view.metrics.find(m => m.key === key);
    if (!metric)
      return {
        status: 'unsupported',
        reason: 'unavailable_metric_industry',
        message: '그 업종과 지표 조합의 자료는 연결되어 있지 않습니다.',
        actions: [],
        auto: false,
      };
    const value = x => view.records.find(r => r.id === x.r.id).values[key];
    let items = found.list;
    const tests = {
      lt: (a, b) => a < b,
      lte: (a, b) => a <= b,
      gt: (a, b) => a > b,
      gte: (a, b) => a >= b,
      eq: (a, b) => a === b,
    };
    for (const f of p.filters)
      items = items.filter(
        x =>
          Number.isFinite(view.records.find(r => r.id === x.r.id).values[f.metric]) &&
          tests[f.op](view.records.find(r => r.id === x.r.id).values[f.metric], f.value),
      );
    // "근처 매출 상위 3곳"처럼 개수를 말하면 근처 상권 안에서 순위를 매긴다.
    if (p.limit)
      items = items
        .filter(x => Number.isFinite(value(x)))
        .sort((a, b) => (p.direction === 'asc' ? 1 : -1) * (value(a) - value(b)))
        .slice(0, p.limit);
    const where =
      name +
      '(' +
      dongs
        .slice(0, 2)
        .map(d => d.name)
        .join('·') +
      (dongs.length > 2 ? ' 등' : '') +
      ')';
    if (!items.length)
      return {
        status: 'completed',
        message: where + ' 근처 주요상권 가운데 조건에 맞는 곳이 없습니다.',
        actions: [],
        auto: false,
      };
    const ids = items.map(x => x.r.id);
    const rows = items.map(x => {
      const v = value(x);
      return {
        id: x.r.id,
        name: x.r.name,
        value: v,
        unit: metric.unit,
        period: metric.period,
        source: metric.source || view.meta.source,
        rank: Number.isFinite(v)
          ? 1 + view.records.filter(r => Number.isFinite(r.values[key]) && r.values[key] > v).length
          : null,
        distance: Math.round(x.km * 10) / 10,
      };
    });
    let message = where + ' 근처 주요상권 ' + rows.length + '곳입니다. 상권 이름은 소상공인365가 붙인 것입니다. ';
    message += found.within
      ? '찾은 동네에 걸친 상권과 동네 대표점에서 ' +
        NEAR_KM +
        'km 안의 상권을 ' +
        (p.limit ? '모아 ' + metric.label + ' 순으로 골랐습니다' : '가까운 순으로 담았습니다') +
        '(거리는 동네 대표점에서 잰 직선거리).'
      : NEAR_KM +
        'km 안에는 없어 가까운 순으로 보여 드립니다: ' +
        rows.map(r => r.name + ' 약 ' + r.distance + 'km').join(', ') +
        '.';
    message += ' ' + view.meta.industry + ' · ' + metric.definition + ' · ' + metric.period;
    const result = {
      ids,
      rows,
      industry,
      metric: key,
      data: view,
      comparison: false,
      limit: p.limit,
      period: metric.period,
    };
    const actions = [
      {
        type: 'industry',
        value: industry,
      },
      {
        type: 'metric',
        value: key,
      },
      ids.length === 1 && /분석/.test(text)
        ? {
            type: 'select',
            id: ids[0],
          }
        : {
            type: 'highlight',
            ids,
          },
    ];
    return {
      status: 'completed',
      message,
      rows,
      result,
      actions,
      auto: true,
      sources: [metric.source || view.meta.source].filter(Boolean),
      regionRequest: true,
      within: found.within,
    };
  }
  // 지명 요청 가운데 그 단위 이름에서 못 찾는 이름을 동네로 풀어 다시 찾는다. 해당 없으면 null(원래 계획 교정으로).
  #near(p, env, view, text, unit) {
    if (p.status !== 'ready' || p.scope !== 'named' || !['query', 'describe'].includes(p.task)) return null;
    const said = clean(text) + '|' + clean(view.pending?.message || '');
    // 모델이 지어낸 이름은 다루지 않는다. 요청 글에 있는 지명만 푼다.
    const dongEnv = unit === 'dong' ? env : this.app.actions.envFor('dong'),
      hotEnv = unit === 'hotplace' ? env : this.app.actions.envFor('hotplace');
    // 주요상권을 찾는데 동네 이름을 그대로 말했으면("대연3동 상권") 이름이 비슷한 상권을 고르게 하지 않고 그 동네 근처로 본다.
    const sameName = (m, records) => records.filter(r => clean(r.name) === clean(m));
    const isDong = m =>
      unit === 'hotplace' && !sameName(m, env.data.records).length && sameName(m, dongEnv.data.records).length > 0;
    const mention = p.mentions.find(
      m => (isDong(m) || this.#missing(m, env.data.records)) && stems(m).some(x => said.includes(x)),
    );
    if (!mention) return null;
    const dongs = isDong(mention) ? sameName(mention, dongEnv.data.records) : placeDongs(mention, dongEnv.data.records),
      name = mention.trim(),
      stem = stems(mention).at(-1);
    if (!dongs.length) {
      // 동네를 못 찾으면 이름이 두 글자 이상 겹치는 곳을 고르게 한다. 행정동 화면에서는 주요상권 후보를 그 주된 동네로 바꾼다.
      const dongById = new Map(dongEnv.data.records.map(r => [r.id, r]));
      const list =
        unit === 'dong'
          ? [
              ...partial(stem, dongEnv.data.records),
              ...partial(stem, hotEnv.data.records).map(r => dongById.get(r.main_dong?.id)),
            ]
          : [...partial(stem, hotEnv.data.records), ...partial(stem, dongEnv.data.records)];
      const candidates = [...new Set(list.filter(Boolean))].slice(0, 8);
      if (candidates.length)
        return pick(
          "'" + name + "'" + object(name) + ' 그대로 찾지 못했습니다. 이름이 비슷한 곳 가운데 골라주세요.',
          candidates,
          mention,
          text,
          p,
          unit,
        );
      return {
        status: 'unsupported',
        reason: 'unknown_area',
        message:
          '수집한 주요상권 ' +
          hotEnv.data.records.length +
          '곳과 행정동 ' +
          dongEnv.data.records.length +
          "곳에서 '" +
          name +
          "'" +
          object(name) +
          ' 찾지 못했습니다. 동네 이름(예: 광안2동)이나 역 이름(예: 수영역)으로 말해 주세요.',
        actions: [],
        auto: false,
      };
    }
    if (unit === 'dong') {
      if (dongs.length > 1)
        return pick(
          "'" + name + "'" + object(name) + ' 어느 동네로 볼까요? 선택하면 원래 요청을 이어갑니다.',
          dongs,
          mention,
          text,
          p,
          unit,
        );
      // 한 동네면 그 이름으로 바꿔 계획 교정을 잇는다. 남은 지명도 같은 방식으로 푼다.
      const next = structuredClone(p),
        target = dongs[0].name,
        changed = text.includes(mention) ? text.split(mention).join(target) : text + ' ' + target;
      next.mentions = p.mentions.map(m => (m === mention ? target : m));
      const plan = this.#near(next, env, view, changed, unit) || this.app.planner.build(next, env, view, changed);
      plan.assumptions = [
        ...(plan.assumptions || []),
        "'" + name + "'" + object(name) + ' ' + target + toward(target) + ' 보고 찾았습니다.',
      ];
      return plan;
    }
    const found = nearby(dongs, env);
    // 비교·여러 곳 요청은 근처 상권 가운데 하나를 고르게 한 뒤 원래 계획을 잇는다.
    if (p.compare || p.mentions.length > 1 || p.report)
      return pick(
        "'" + name + "' 근처 주요상권 가운데 골라주세요. 상권 이름은 소상공인365가 붙인 것입니다.",
        found.list.map(x => x.r),
        mention,
        text,
        p,
        unit,
      );
    // 반경·예측·기간 같은 공통 검사는 지명을 뺀 요청으로 계획 교정에 맡긴다.
    const guard = this.app.planner.build(
      {
        ...structuredClone(p),
        scope: 'all',
        mentions: [],
        positions: [],
        exclude_positions: [],
        exclude_mentions: [],
        limit: 1,
        compare: false,
        report: false,
        explain: 'none',
        stores: null,
      },
      env,
      view,
      text.split(mention).join(' '),
    );
    if (guard.status === 'unsupported') return guard;
    return this.#nearbyPlan(p, env, dongs, name, text);
  }
  async status() {
    try {
      const r = await fetch('/api/chat/status', {
        cache: 'no-store',
      });
      if (!r.ok) throw Error();
      const d = await r.json();
      this.#configured = d.configured === true;
      this.#model = d.model || '';
      this.#audio = d.audio === true;
    } catch {
      this.#configured = false;
      this.#model = '';
      this.#audio = false;
    }
    return {
      configured: this.#configured,
      model: this.#model,
      audio: this.#audio,
    };
  }
  // 서버에도 중단을 알린다. 응답은 기다리지 않고 실패는 무시한다.
  #stopServer() {
    if (!this.#requestId) return;
    const id = this.#requestId;
    this.#requestId = null;
    try {
      fetch('/api/chat/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Map-Client': '1',
        },
        body: JSON.stringify({
          request_id: id,
        }),
        keepalive: true,
      })?.catch?.(() => {});
    } catch {}
  }
  cancel() {
    this.#controller?.abort('cancel');
    this.#controller = null;
    this.#stopServer();
  }
  industryFor(text, env) {
    if (text == null || text === '')
      return {
        value: null,
      };
    if (this.app.planner.industryChoices(env).includes(text))
      return {
        value: text,
      };
    const raw = clean(text).replace(/(?:업종|업소|가게|점포|매장|가맹점)$/, '');
    if (/^(?:전체|모든|모두|전)$/.test(raw))
      return {
        value: 'all',
      };
    const c = env.context,
      hot = env.data.meta?.unit === 'hotplace',
      key = synonyms[raw] || raw;
    if (!c?.industries || !key)
      return {
        missing: true,
      };
    const prefix = hot ? 'sbz:' : 'csv:',
      tokens = i => [i.name, ...i.name.split('/')].map(clean);
    const exact = c.industries.find(i => tokens(i).includes(key));
    if (exact)
      return {
        value: prefix + exact.code,
      };
    if (!hot) {
      const group = Object.entries(c.groups || {}).find(([, g]) => clean(g.label) === key);
      if (group)
        return {
          value: 'grp:' + group[0],
        };
    }
    // 앞부분이 같은 이름만 넓게 찾는다("아이스"→"아이스크림"). "음식"이 "간이 음식점"으로 잡히지 않게 한다.
    const part =
      key.length >= 2 &&
      c.industries.filter(i => tokens(i).some(t => t.startsWith(key))).sort((a, b) => a.name.length - b.name.length)[0];
    return part
      ? {
          value: prefix + part.code,
        }
      : {
          missing: true,
        };
  }
  // 계약 응답의 계획을 그 단위 화면의 값으로 맞춘다. 맞출 수 없는 업종·지표는 unsupported 로 넘긴다.
  #fit(raw, env, text) {
    const d = this.app.planner.defaults(),
      p = {};
    for (const k of Object.keys(d)) p[k] = k in raw ? structuredClone(raw[k]) : d[k];
    p.reply = typeof p.reply === 'string' ? p.reply.trim().slice(0, 400) : '';
    if (!['hotplace', 'dong'].includes(p.unit)) p.unit = null;
    const keys = env.data.metrics.map(m => m.key),
      industry = this.industryFor(p.industry, env);
    // 모델이 다른 단위의 지표 key 를 썼으면 이 단위의 같은 뜻 key 로 바꾼다(주요상권의 dong_* 는 주된 행정동 값).
    const sameKey = k => {
      if (k == null || keys.includes(k)) return k;
      const other = k.startsWith('dong_') ? k.slice(5) : 'dong_' + k;
      return keys.includes(other) ? other : k;
    };
    p.metric = sameKey(p.metric);
    if (Array.isArray(p.filters))
      p.filters = p.filters.map(f =>
        f && typeof f === 'object'
          ? {
              ...f,
              metric: sameKey(f.metric),
            }
          : f,
      );
    const bad =
      industry.missing ||
      (p.metric !== null && !keys.includes(p.metric)) ||
      (Array.isArray(p.filters) && p.filters.some(f => !keys.includes(f?.metric)));
    p.industry = industry.missing ? null : industry.value;
    if (p.metric !== null && !keys.includes(p.metric)) p.metric = null;
    if (Array.isArray(p.filters)) p.filters = p.filters.filter(f => keys.includes(f?.metric));
    if (bad && ['ready', 'needs_clarification'].includes(p.status))
      Object.assign(p, {
        status: 'unsupported',
        reason: 'unavailable_metric_industry',
        missing: 'none',
      });
    const grounding = this.app.planner.grounding;
    // 원문이 지명 여러 곳의 합계나 두 곳의 같은 지표 차이를 물으면 그 계획으로 고친다(모델이 조회·비교로 골라도).
    // 값은 Planner.build 가 계산한다. 지명은 모델이 원문에서 옮긴 mentions 를 쓴다.
    const arithmetic =
      p.status === 'ready' && p.scope === 'named' && Array.isArray(p.mentions)
        ? grounding?.arithmetic(text, env, p.mentions, p.metric, p.explain)
        : null;
    if (arithmetic)
      Object.assign(p, arithmetic, {
        task: 'describe',
        apply: false,
        compare: false,
        highlight: false,
        report: false,
        limit: null,
        positions: [],
      });
    // "분석해줘"는 지도에 보여 달라는 요청으로 본다. 부정 표현이 있으면 그대로 둔다.
    if (
      p.task === 'query' &&
      /분석\s*해|분석해/.test(text) &&
      !/(?:보여주|바꾸|표시하|분석하)지\s*(?:마|말)/.test(text)
    )
      p.apply = true;
    // 지명 요청에 개수·순위 말이 없으면 모델이 붙인 개수·순서는 버린다.
    if (p.scope === 'named' && !/\d|상위|하위|곳|군데/.test(text)) {
      p.limit = null;
      p.positions = [];
    }
    return p;
  }
  // 모델이 이해한 내용을 짧은 문장으로. 숫자는 쓰지 않고 조건만 적는다.
  #describe(p, env, unit) {
    const metric = env.data.metrics.find(m => m.key === p.metric)?.label;
    const parts = [unitName(unit) + ' 화면'];
    if (p.mentions.length) parts.push('대상 ' + p.mentions.join(', '));
    else if (p.scope === 'all') parts.push('전체에서 순위');
    else if (['previous', 'last_comparison', 'first_comparison'].includes(p.scope)) parts.push('직전 결과에서');
    if (p.industry && p.industry !== 'all')
      parts.push(
        '업종 ' + (this.app.commands.dataFor(env, p.industry).meta.industry || '').replace(/ · 소상공인365$/, ''),
      );
    if (metric) parts.push('지표 ' + metric);
    if (p.limit) parts.push((p.direction === 'asc' ? '하위 ' : '상위 ') + p.limit + '곳');
    if (p.compare) parts.push('비교');
    return parts.join(' · ');
  }
  #bothUnits() {
    try {
      return [this.app.actions.envFor('hotplace'), this.app.actions.envFor('dong')];
    } catch {
      return [];
    }
  }
  #talk(raw, text, session) {
    const reply = typeof raw.reply === 'string' ? raw.reply.trim().slice(0, 400) : '';
    if (raw.task === 'chat')
      return {
        reply,
      };
    if (
      raw.resume === true ||
      !['ready', 'needs_clarification'].includes(raw.status) ||
      !['query', 'describe'].includes(raw.task) ||
      raw.mentions?.length
    )
      return null;
    const said = clean(text),
      envs = this.#bothUnits();
    if (Object.keys(PLACE_DONGS).some(k => said.includes(k)) || !this.app.planner.smallTalk(text, envs)) return null;
    // 되묻기에 답을 기다리는 중이면 인사·감사 말만 대화로 본다("응", "전부" 같은 답을 가로채지 않게).
    if (session.pending && !this.app.planner.greet(text, envs)) return null;
    // 조회하겠다는 약속 문장은 쓰지 않는다(보여 줄 결과가 없으므로).
    return {
      reply: PROMISE.test(reply) ? '' : reply,
    };
  }
  // 계획 하나를 화면 동작으로 만든다. 다른 단위를 가리키면 그 단위 자료로 계산하고 맨 앞에 단위 바꾸기를 둔다.
  compile(raw, text, request, session) {
    // '이 자리 어때요?' 질문(자리 분석·추천 순위·비슷한 자리)은 모델이 다른 것으로 해석했어도 원문 규칙으로 그 화면을 연다.
    // 되묻기에 답하는 말은 건드리지 않는다.
    const spot = raw?.resume !== true ? this.app.spotIntent?.plan(text) : null;
    if (spot) return { plan: spot, unit: null, normalized: "'이 자리 어때요?' 규칙으로 처리", reply: '', request };
    // 원문이 지표끼리의 전체 경향("유동인구 많으면 매출도 높아?")을 물으면 모델 계획(대화·조회)과 상관없이
    // '이 화면 자료로는 답할 수 없다'로 안내한다. 되묻기에 답하는 말은 건드리지 않는다.
    if (raw?.resume !== true && this.app.planner.grounding?.asksTrend(text))
      raw = {
        ...raw,
        task: 'query',
        status: 'unsupported',
        reason: 'unavailable_trend',
        missing: 'none',
        apply: false,
      };
    // 대화 답은 단위 전환·지명 다시 찾기·잡음 정리를 건너뛰고 말풍선만 낸다.
    const chat = this.#talk(raw, text, session);
    if (chat) {
      const plan = this.app.planner.build(
        {
          ...this.app.planner.defaults(),
          task: 'chat',
          reply: chat.reply,
        },
        request.env,
        session,
        text,
      );
      return {
        plan,
        unit: null,
        normalized: '',
        reply: plan.message,
        request,
      };
    }
    const current = this.state.unit;
    let unit = ['hotplace', 'dong'].includes(raw.unit) ? raw.unit : current;
    // 단위를 말하지 않은 지명 요청은 "상권"이면 주요상권, "동네·행정동·동"이면 행정동으로 본다.
    if (!['hotplace', 'dong'].includes(raw.unit) && raw.scope === 'named')
      unit = /상권/.test(text)
        ? 'hotplace'
        : /동네|행정동|(?:^|\s)동(?=\s|$|[을를은는이가에의도만])/.test(text)
          ? 'dong'
          : current;
    const env = this.app.actions.envFor(unit),
      p = this.#fit(raw, env, text);
    // 다른 단위의 직전 결과·대기 질문은 이 단위 자료에 없으므로 같은 단위의 것만 잇는다.
    const same = x => (x.unit || x.data?.meta?.unit || current) === unit;
    const view = {
      pending:
        session.pending &&
        (!session.pending.env ||
          same({
            unit: session.pending.env.data?.meta?.unit,
          }))
          ? session.pending
          : null,
      snapshots: (session.snapshots || []).filter(same),
    };
    const plan = this.#near(p, env, view, text, unit) || this.app.planner.build(p, env, view, text);
    if (unit !== current && plan.actions?.length)
      plan.actions.unshift({
        type: 'unit',
        value: unit,
      });
    if (plan.result) plan.result.unit = unit;
    let normalized;
    try {
      normalized = this.#describe(p, env, unit);
    } catch {}
    // 실행하지 못한 계획과 "먼저 선택해 주세요" 안내에는 모델 말풍선을 붙이지 않는다(보여 주겠다는 약속만 남지 않게).
    return {
      plan,
      unit: unit !== current ? unit : null,
      normalized,
      reply: plan.status === 'unsupported' || plan.standalone ? '' : p.reply,
      request: {
        ...request,
        env,
        unit,
        previous: request.previous?.unit && request.previous.unit !== unit ? null : request.previous,
      },
    };
  }
  async interpret(text, request) {
    const session = request.session || new ChatSession();
    this.#controller?.abort('cancel');
    const current = new AbortController();
    this.#controller = current;
    const timer = setTimeout(() => current.abort('timeout'), LIMIT),
      started = performance.now();
    try {
      const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      this.#requestId = id;
      const body = {
        ...session.payload(text, request.env.state, this.state.unit),
        request_id: id,
      };
      const r = await fetch('/api/chat/interpret', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Map-Client': '1',
        },
        body: JSON.stringify(body),
        signal: current.signal,
      });
      let data = null;
      try {
        data = await r.json();
      } catch {}
      if (!r.ok || !data?.plan || typeof data.plan !== 'object' || Array.isArray(data.plan)) {
        const error = Error(data?.message || '');
        error.code = data?.error || (r.ok ? 'invalid_plan' : '');
        error.status = r.status;
        throw error;
      }
      const used = data.model || this.#model || 'gemma4:e4b';
      let built;
      try {
        built = this.compile(data.plan, text, request, session);
      } catch (e) {
        const error = Error(e.message);
        error.code = 'plan_mismatch';
        throw error;
      }
      // 경향 질문은 화면에서 거절했으므로 근거 답을 붙이지 않는다
      // '이 자리 어때요?'로 보낸 질문은 화면이 계산한 값으로 답하므로 근거 답도 붙이지 않는다
      const follow = data.answer_wanted === true && built.plan.reason !== 'unavailable_trend' && !built.plan.spot,
        chat = built.plan.status === 'chat',
        // 설명 질문이라 모델 말풍선이 '찾아 보겠습니다' 약속인지('이 자리 어때요?'로 보낸 질문은 제외)
        promised = !!built.reply && !built.plan.spot && (['definition', 'source', 'method', 'reason'].includes(data.plan.explain) || !!data.plan.topic);
      return {
        plan: built.plan,
        request: built.request,
        unit: built.unit,
        normalized: built.normalized,
        label: '에이전트 해석 · ' + used,
        reply: follow && chat ? HOLD : !follow && promised ? NO_EVIDENCE : built.reply,
        elapsed: Number.isFinite(data.elapsed_ms) ? data.elapsed_ms : Math.round(performance.now() - started),
        // 설명 질문이면 첫 답을 보인 뒤 answer()로 근거 답을 이어 붙인다. 근거 답이 없으면 모델의 대화 답(fallback)을 보인다
        follow: follow ? { body, plan: data.plan, fallback: promised ? NO_EVIDENCE : chat ? built.reply : '' } : null,
      };
    } catch (error) {
      // 사용자가 취소한 요청은 그대로 멈춘다. 시간 초과·연결·형식 오류는 기본 검색으로 바꾼다.
      if (current.signal.aborted && current.signal.reason !== 'timeout') throw error;
      if (current.signal.reason === 'timeout') this.#stopServer();
      const plan =
        this.app.planner.greet(text, this.#bothUnits()) || this.app.commands.plan(text, request.env, request.previous);
      return {
        plan,
        label: '기본 검색으로 전환',
        reply: '',
        notice: why(error, current.signal.reason === 'timeout'),
        elapsed: Math.round(performance.now() - started),
      };
    } finally {
      clearTimeout(timer);
      if (this.#controller === current) {
        this.#controller = null;
        this.#requestId = null;
      }
    }
  }
  // 첫 답 뒤에 근거 답을 받는다. 근거가 없거나 시간이 넘거나 연결이 끊기면 null(첫 답만 남는다). 사용자가 멈추면 오류를 올린다.
  // /api/chat/answer-stream 은 숫자 검사를 통과한 문장을 한 줄씩 보낸다. 문장마다 onSentence(글)를 부르고,
  // 끝 줄(done)의 답을 돌려준다. 끝 줄 없이 끊기면 받은 문장까지만 partial 로 돌려준다.
  async answer(follow, onSentence = null) {
    this.#controller?.abort('cancel');
    const current = new AbortController();
    this.#controller = current;
    const timer = setTimeout(() => current.abort('timeout'), LIMIT),
      started = performance.now();
    try {
      const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      this.#requestId = id;
      const r = await fetch('/api/chat/answer-stream', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Map-Client': '1',
        },
        body: JSON.stringify({
          ...follow.body,
          request_id: id,
          plan: follow.plan,
        }),
        signal: current.signal,
      });
      if (!r.ok) return null;
      let data = null;
      const sent = [];
      const handle = line => {
        if (!line.trim()) return;
        const event = JSON.parse(line);
        if (event.type === 'sentence' && typeof event.text === 'string') {
          sent.push(event.text);
          onSentence?.(event.text);
        } else if (event.type === 'done') data = event;
      };
      try {
        if (r.body?.getReader) {
          const reader = r.body.getReader(),
            decoder = new TextDecoder();
          let rest = '';
          for (;;) {
            const { value, done } = await reader.read();
            rest += decoder.decode(value || new Uint8Array(), { stream: !done });
            const lines = rest.split('\n');
            rest = lines.pop();
            lines.forEach(handle);
            if (done) break;
          }
          handle(rest);
        } else (await r.text()).split('\n').forEach(handle);
      } catch (error) {
        if (current.signal.aborted) throw error;
        // 줄 중간에 연결이 끊기면 받은 문장까지만 남긴다
      }
      const answer = data?.answer;
      if (typeof answer?.text !== 'string' || !answer.text)
        return sent.length && !data
          ? { text: sent.join(' '), sources: [], partial: true, elapsed: Math.round(performance.now() - started) }
          : null;
      return {
        text: answer.text,
        sources: Array.isArray(answer.sources) ? answer.sources : [],
        elapsed: Number.isFinite(answer.elapsed_ms) ? answer.elapsed_ms : Math.round(performance.now() - started),
      };
    } catch (error) {
      if (current.signal.aborted && current.signal.reason !== 'timeout') throw error;
      if (current.signal.reason === 'timeout') this.#stopServer();
      return null;
    } finally {
      clearTimeout(timer);
      if (this.#controller === current) {
        this.#controller = null;
        this.#requestId = null;
      }
    }
  }
  fast(text, request, session) {
    try {
      const q = String(text).trim(),
        current = this.state.unit;
      // '이 자리 어때요?' 질문은 모델 없이 바로 그 화면으로 보낸다(기본 검색·계획 교정과 같은 판단, SpotIntent).
      const spot = this.app.spotIntent?.plan(q);
      if (spot) return { plan: spot, unit: null, normalized: "'이 자리 어때요?' 규칙으로 처리", reply: '', request };
      // 되묻기에 답하는 중이거나 한글로 센 개수가 있으면 모델로.
      if (!q || q.length > 60 || session?.pending || COUNT_WORDS.test(q)) return null;
      const hot = this.app.actions.envFor('hotplace'),
        dong = this.app.actions.envFor('dong'),
        found = namesIn(q, hot, dong),
        grounding = this.app.planner.grounding;
      // 지표끼리의 전체 경향("유동인구 많으면 매출도 높아?")은 이 화면 자료로 답할 수 없다고 바로 안내한다.
      if (grounding?.asksTrend(q))
        return {
          plan: this.app.planner.build(
            {
              ...this.app.planner.defaults(),
              status: 'unsupported',
              reason: 'unavailable_trend',
            },
            request.env,
            session,
            q,
          ),
          unit: null,
          normalized: '모델 없이 규칙으로 처리',
          reply: '',
          request,
        };
      if (found.hotplace.length && found.dong.length) return null;
      // 이름이 정확한 곳 여러 곳의 합계, 두 곳의 같은 지표 차이: 계획만 만들고 값은 Planner 가 계산한다.
      // 후보를 물어야 하는 말("서면")이나 지표가 없거나 둘 이상인 말은 모델로.
      for (const [unit, env, records] of [
        ['hotplace', hot, found.hotplace],
        ['dong', dong, found.dong],
      ]) {
        const said = clean(q),
          names = [...records].sort((a, b) => said.indexOf(clean(a.name)) - said.indexOf(clean(b.name))).map(r => r.name),
          arithmetic = grounding?.arithmetic(q, env, names);
        if (!arithmetic) continue;
        const built = this.compile(
          {
            ...this.app.planner.defaults(),
            ...arithmetic,
            task: 'describe',
            scope: 'named',
            mentions: names,
            unit,
          },
          q,
          request,
          session,
        );
        if (built.plan.status !== 'completed') return null;
        return {
          ...built,
          normalized: [built.normalized, '모델 없이 규칙으로 처리'].filter(Boolean).join(' · '),
          reply: '',
        };
      }
      // "○○ (근처) 상권 분석해줘": ○○ 이 동네 이름·별칭표 지명·동네 이름 앞부분이면 근처 주요상권을 바로 찾는다. 다른 조건이 섞이면 모델로.
      if (/상권/.test(q) && !found.hotplace.length) {
        const m = q
          .replace(/^부산\s+/, '')
          .match(
            /^(.{2,14}?)\s*(?:근처|주변|일대)?\s*상권\s*(?:을|은|이|좀|에는|엔)?\s*(?:분석|보여|뭐|찾아|알려|어때|있)/,
          );
        const place = m?.[1].trim().replace(/의$/, ''),
          other = place ? q.split(place).join(' ') : q;
        if (place && !HOT_WORDS.test(other) && !DONG_WORDS.test(other) && !OTHER_TERMS.test(other)) {
          const exact = found.dong.length === 1 && clean(found.dong[0].name) === clean(place);
          if (
            exact ||
            (!found.dong.length &&
              this.#missing(place, hot.data.records) &&
              placeDongs(place, dong.data.records).length)
          ) {
            const built = this.compile(
              {
                ...this.app.planner.defaults(),
                scope: 'named',
                mentions: [place],
                unit: 'hotplace',
                apply: true,
              },
              q,
              request,
              session,
            );
            if (built.plan.status === 'completed' && built.plan.regionRequest)
              return {
                ...built,
                normalized: [built.normalized, '모델 없이 규칙으로 처리'].filter(Boolean).join(' · '),
                reply: built.plan.within
                  ? place + ' 근처 주요상권을 찾았습니다.'
                  : place + ' 근처 ' + NEAR_KM + 'km 안에는 주요상권이 없어 가까운 곳을 찾았습니다.',
              };
          }
        }
        // 동네 이름과 "상권"이 함께 있는데 위 꼴이 아니면 판단이 엇갈리므로 모델로.
        if (found.dong.length) return null;
      }
      const h = HOT_WORDS.test(q),
        d = DONG_WORDS.test(q);
      let unit;
      if (found.hotplace.length) unit = 'hotplace';
      else if (found.dong.length) unit = 'dong';
      else {
        if (h && d) return null;
        unit = h ? 'hotplace' : d ? 'dong' : current;
      }
      // "여기"는 지금 화면에서 고른 곳이므로 다른 단위로 넘기지 않는다. 이름 없이 지표만 바꾸는 말("경사로 바꿔줘")도 화면 단위까지 바꾸지 않도록 모델에 맡긴다.
      if (
        unit !== current &&
        (HERE.test(q) || (!found.hotplace.length && !found.dong.length && /바꿔|변경|전환/.test(q) && !RANKING.test(q)))
      )
        return null;
      // "상권"이라고 했는데 행정동으로 풀리면 판단이 엇갈리므로 모델로.
      if (unit === 'dong' && /상권/.test(q)) return null;
      const env = unit === current ? request.env : this.app.actions.envFor(unit);
      const previous = request.previous && (request.previous.unit || current) === unit ? request.previous : null;
      const plan = this.app.commands.plan(q, env, previous);
      // 원문 찾기('query': 뜻·정의, 역 승하차, 주민등록 인구·연령)는 모델에 보내 근거 답으로 답한다.
      if (!['completed', 'needs_clarification'].includes(plan.status)) return null;
      // 다른 단위의 후보 고르기는 이어 가는 길이 없으므로 모델로.
      if (plan.status === 'needs_clarification' && unit !== current) return null;
      // 순위·한 곳 선택은 바로 적용한다. "알려줘/얼마/몇"처럼 값만 묻는 말이면 적용하지 않는다.
      if (plan.status === 'completed' && plan.result)
        plan.auto = !(
          /알려|얼마|몇|어때|뭐야/.test(q) &&
          !/보여|봐\s*줘|비교|바꿔|변경|전환|열어|띄워|켜|꺼|분석|표시|찾아|이동/.test(q)
        );
      if (unit !== current && plan.actions?.length)
        plan.actions.unshift({
          type: 'unit',
          value: unit,
        });
      if (plan.result) plan.result.unit = unit;
      const rows = plan.rows || [],
        label = plan.result?.data?.metrics.find(m => m.key === plan.result.metric)?.label;
      const normalized = [
        unitName(unit) + ' 화면',
        '모델 없이 규칙으로 처리',
        ...(rows.length ? ['대상 ' + (rows.length <= 3 ? rows.map(r => r.name).join(', ') : rows.length + '곳')] : []),
        ...(label && rows.length ? ['지표 ' + label] : []),
      ].join(' · ');
      return {
        plan,
        unit: unit !== current ? unit : null,
        normalized,
        reply: phrase(plan, q, unit),
        request: {
          ...request,
          env,
          unit,
          previous,
        },
      };
    } catch {
      return null;
    }
  }
  get configured() {
    return this.#configured;
  }
  get model() {
    return this.#model;
  }
  get audio() {
    return this.#audio;
  }
}
