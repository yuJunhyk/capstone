const clone = x => structuredClone(x);

const clean = x =>
  String(x)
    .replace(/[\s·ㆍ・.]/g, '')
    .toLowerCase();

const messages = {
  area: '어느 상권인지 골라주세요.',
  criterion: '어떤 기준으로 후보를 볼까요? 매출이나 점포 수부터 비교할 수 있어요.',
  competition_proxy: '경쟁 정도를 점포 수로 살펴볼까요? 점포 수만으로 경쟁 강도를 단정할 수는 없어요.',
  comparison_targets: '비교할 대상을 골라주세요. 예: 첫 번째와 세 번째',
  previous_result: '먼저 상권을 조회하거나 비교해주세요.',
  valid_position: '직전 결과 안의 순서로 골라주세요.',
  nonempty_targets: '남길 상권을 한 곳 이상 골라주세요.',
  comparison_limit: '비교·리포트는 최대 세 곳입니다. 포함할 대상을 골라주세요.',
};

const reasons = {
  unknown_area: '수집한 주요상권·행정동 이름에서 해당 지역을 찾지 못했습니다. 동네 이름이나 역 이름으로 말해 주세요.',
  unavailable_period: '요청한 기간의 자료가 없습니다.',
  unavailable_metric_industry: '그 업종과 지표 조합의 자료는 연결되어 있지 않습니다.',
  unavailable_spatial_query: '반경·걸어서 닿는 범위는 질문 창에서 계산하지 않습니다. 지도에서 자리를 직접 골라 볼 수 있어요.',
  unavailable_prediction: '예측·수익·성공률을 계산하는 기능은 연결되어 있지 않습니다.',
  forbidden_tool: '허용된 조회·지도 기능만 실행할 수 있습니다.',
  result_limit: '한 번에 조회할 수 있는 상권은 최대 10곳입니다.',
  unsupported_condition: '요청한 조건을 모두 처리할 수 없습니다.',
  unavailable_trend:
    '이 화면 자료로는 답할 수 없습니다. 지표끼리의 전체 경향(예: 유동인구가 많으면 매출도 높은지)은 계산하지 않습니다. 곳마다 값을 보거나 두 곳의 같은 지표를 비교할 수는 있어요.',
};

// 더해도 뜻이 맞는 지표: 곳마다 따로 센 개수·인원. 지표 정의(화면 자료의 metrics[].definition·note)를 보고 정했다.
//   행정동  점포 수 · 주민등록 세대수 · 주민등록 인구 · 직장인구(그 동이 일하는 곳인 사람 수) · 방문인구
//   주요상권 업소 수 · 세대 수 · 주거인구 수 · 직장인구 수 · 유동인구(상권 경계 55곳은 서로 겹치지 않는다, 실제 자료)
// 서로 겹치지 않는 곳의 시간 평균 인원은 더하면 '합친 곳의 시간 평균'이 된다(사용자가 정함). 이런 지표는 AVERAGE_SUM 에
// 그 평균의 이름을 적고, 답에 '평균 합계'라고 밝힌다. 방문인구는 화면에서 시각을 골라도 질문 창은 하루 평균 값으로 계산한다.
// 그 밖의 지표는 1인당 값·분모 미상 평균·비율·평균 거리·점수라 더하지 않고 곳마다 값과 차이만 보인다(NOT_ADDITIVE 에 그 까닭).
// 주요상권의 방문인구(dong_visit)는 상권이 아니라 주된 행정동의 값이라 두 상권이 같은 동을 두 번 더할 수 있어 더하지 않는다.
const ADDITIVE = {
  dong: ['shops', 'households', 'residents', 'workers', 'visit'],
  hotplace: ['shops', 'households', 'residents', 'workers', 'floating'],
};
const AVERAGE_SUM = {
  dong: { visit: '하루 평균', workers: '낮(10~16시) 평균' },
  hotplace: { floating: '일 평균' },
};
const NOT_ADDITIVE = {
  dong: {
    spending: '주민 1명당 값',
    walk_slope: '평균 경사',
    steep: '비율',
    slope: '평균 경사',
    route_slope: '평균 경사',
    climb: '가게마다 잰 높이의 평균',
    station: '가게마다 잰 거리의 평균',
    stops: '가게 주변 정류장 수의 평균',
    routes: '가게 주변 노선 수의 평균',
    parking: '가게 주변 주차면 수의 평균',
    access: '백분위로 매긴 점수',
  },
  hotplace: {
    sales: '평균 매출',
    income: '평균 금액',
    spending: '평균 금액',
    walk_slope: '평균 경사',
    station: '가게마다 잰 거리의 평균',
    access: '점수',
    dong_visit: '주된 행정동의 하루 평균',
  },
};

// 받침 유무에 따라 조사를 고른다(부전2동과, 서면역7번 출구와). 한글이 아니면 받침 있는 쪽을 쓴다.
function josa(word, withFinal, withoutFinal) {
  const c = String(word).trim().at(-1)?.charCodeAt(0) ?? 0;
  if (c < 0xac00 || c > 0xd7a3) return word + withFinal;
  return word + ((c - 0xac00) % 28 ? withFinal : withoutFinal);
}

// 값들의 소수 자릿수에 맞춰 더하거나 뺀 값을 다듬는다(3.1 - 2.9 = 0.2, 0.20000000000000018 이 아니게).
function tidy(x, values) {
  const places = Math.max(0, ...values.map(v => (String(v).split('.')[1] || '').length));
  return Number(x.toFixed(places));
}

const amount = (v, unit) => v.toLocaleString('ko-KR', { maximumFractionDigits: 6 }) + (unit ? ' ' + unit : '');

function stop(status, message, extra = {}) {
  return {
    status,
    message,
    actions: [],
    auto: false,
    ...extra,
  };
}

const ask = (missing, extra = {}) =>
  stop('needs_clarification', messages[missing] || '조건을 조금 더 알려주세요.', {
    missing,
    ...extra,
  });

// 거리 기준 질문은 '이 자리 어때요?' 화면으로 안내한다.
const spatialGuide = {
  text: '반경 안 점포와 걸어서 닿는 범위는 이 화면에서 볼 수 있습니다.',
  title: '이 자리 어때요?',
  status: '열기',
  action: 'open_spot',
};

const unsupported = reason =>
  stop('unsupported', reasons[reason] || reasons.unsupported_condition, {
    reason,
    ...(reason === 'unavailable_spatial_query' ? { documents: [spatialGuide] } : {}),
  });

const chatDefault = '무엇을 도와드릴까요? 상권이나 동네 이름을 말하거나 적어 주세요.';

// 조회와 상관없는 짧은 말인지. 15자 이하이고 지명·지표·업종·조회 낱말이 하나도 없어야 한다. envs 는 두 단위의 자료.
const lookupWords =
  /그중|그\s*중|아까|여기|저기|거기|번째|비교|보여|분석|순위|상위|하위|알려|찾아|열어|바꿔|변경|켜|꺼|지도|[23]\s*d|리포트|보고서|되돌|취소|적용|높은|낮은|많은|적은|어디|상권|동네|행정동|결과|현재|선택|(?:^|\s)이(?=\s|$|거|것|건|곳|둘|쪽)/i;

const metricText =
  /매출|업소|점포|가게|유동|소득|소비|직장|세대|주거|인구|접근성|방문|경사|오르막|거리|정류장|노선|주차|지표|업종|승하차|지하철/;

export class ChatSession {
  constructor() {
    this.history = [];
    this.snapshots = [];
    this.pending = null;
    this.sequence = 0;
  }
  say(role, text) {
    this.history.push({
      role,
      text: String(text).slice(0, 500),
    });
    this.history = this.history.slice(-12);
  }
  remember(result, applied = false) {
    const copy = clone(result);
    copy.id = 'result-' + ++this.sequence;
    copy.applied = applied;
    this.snapshots.push(copy);
    this.snapshots = this.snapshots.slice(-5);
    this.pending = null;
    return copy.id;
  }
  applied(id, value) {
    const item = this.snapshots.find(x => x.id === id);
    if (item) item.applied = value;
  }
  payload(message, state, unit = state.unit || null) {
    return {
      schema_version: 'chat-plan-3',
      message,
      unit,
      state: {
        industry: state.industry,
        metric: state.metric,
        selected: state.selected ?? null,
        pins: state.pins || [],
        mode: state.mode,
      },
      history: clone(this.history),
      snapshots: this.snapshots.slice(-5).map(x => ({
        ids: x.ids,
        industry: x.industry,
        metric: x.metric,
        comparison: !!x.comparison,
        applied: !!x.applied,
        limit: x.limit ?? null,
        unit: x.unit || x.data?.meta?.unit || null,
      })),
      pending: this.pending
        ? {
            message: this.pending.message,
            missing: this.pending.missing,
          }
        : null,
    };
  }
}

/** 공통 계획의 검증과 계산. 모델은 숫자와 화면 코드를 만들지 않고, 순위·수치는 여기서 화면 자료로 계산한다. */
export class Planner {
  grounding;
  commands;
  // '이 자리 어때요?' 연결 규칙(SpotIntent). 없으면 거리 질문은 예전처럼 안내만 한다.
  spot;
  constructor({ commands, grounding, spot = null }) {
    this.commands = commands;
    this.grounding = grounding;
    this.spot = spot;
  }
  defaults() {
    return {
      status: 'ready',
      task: 'query',
      scope: 'selected',
      mentions: [],
      positions: [],
      exclude_mentions: [],
      exclude_positions: [],
      industry: null,
      metric: null,
      period: null,
      limit: null,
      direction: 'desc',
      filters: [],
      compare: false,
      highlight: false,
      report: false,
      stores: null,
      mode: null,
      apply: false,
      resume: false,
      explain: 'none',
      // 근거 찾기의 주제 이름(서버 Knowledge.topic_labels). 브라우저는 쓰지 않고 근거 답 요청에 그대로 돌려보낸다.
      topic: null,
      missing: 'none',
      reason: 'none',
      unit: null,
      reply: '',
    };
  }
  // 그 단위 화면의 업종 선택 값. 주요상권은 'sbz:<코드>', 행정동은 'csv:<코드>'·'grp:<묶음>'.
  industryChoices(env) {
    const c = env.context,
      hot = env.data.meta?.unit === 'hotplace';
    if (!c?.industries) return ['all'];
    return [
      'all',
      ...c.industries.map(i => (hot ? 'sbz:' : 'csv:') + i.code),
      ...(hot ? [] : Object.keys(c.groups || {}).map(k => 'grp:' + k)),
    ];
  }
  validate(p, env) {
    const d = this.defaults();
    if (
      !p ||
      typeof p !== 'object' ||
      Object.keys(p).length !== Object.keys(d).length ||
      Object.keys(p).some(k => !(k in d))
    )
      throw Error('계획 형식을 확인해주세요.');
    for (const k of ['compare', 'highlight', 'report', 'apply', 'resume'])
      if (typeof p[k] !== 'boolean') throw Error('동작 조건을 확인해주세요.');
    for (const k of ['mentions', 'exclude_mentions'])
      if (
        !Array.isArray(p[k]) ||
        p[k].length > 10 ||
        p[k].some(x => typeof x !== 'string' || !x.trim() || x.length > 120)
      )
        throw Error('지역 조건을 확인해주세요.');
    for (const k of ['positions', 'exclude_positions'])
      if (!Array.isArray(p[k]) || p[k].length > 10 || p[k].some(x => !Number.isInteger(x) || x < 1 || x > 10))
        throw Error('결과 순서를 확인해주세요.');
    if (
      !['ready', 'needs_clarification', 'unsupported', 'cancelled', 'no_action'].includes(p.status) ||
      !['query', 'change', 'describe', 'capabilities', 'chat'].includes(p.task) ||
      !['all', 'named', 'selected', 'previous', 'last_comparison', 'first_comparison'].includes(p.scope)
    )
      throw Error('허용되지 않은 계획입니다.');
    if (p.industry !== null && !this.industryChoices(env).includes(p.industry))
      throw Error('이 화면에서 고를 수 없는 업종입니다.');
    if (![null, 'hotplace', 'dong'].includes(p.unit) || typeof p.reply !== 'string' || p.reply.length > 400)
      throw Error('계획 형식을 확인해주세요.');
    // 주제 목록은 서버가 검사한다. 여기서는 형식만 본다.
    if (p.topic !== null && typeof p.topic !== 'string') throw Error('계획 형식을 확인해주세요.');
    if (p.metric !== null && !env.data.metrics.some(m => m.key === p.metric)) throw Error('지표를 확인해주세요.');
    if (p.period !== null && (typeof p.period !== 'string' || !/^\d{4}[-.]\d{2}$/.test(p.period)))
      throw Error('기간 형식을 확인해주세요.');
    if (p.limit !== null && (!Number.isInteger(p.limit) || p.limit < 1 || p.limit > 10))
      throw Error('조회는 1~10곳입니다.');
    if (
      !['asc', 'desc'].includes(p.direction) ||
      ![null, '2d', '3d'].includes(p.mode) ||
      ![null, true, false].includes(p.stores)
    )
      throw Error('표시 조건을 확인해주세요.');
    if (
      ![
        'none',
        'difference',
        'sum',
        'ranking',
        'period',
        'limitations',
        'reason',
        'definition',
        'source',
        'method',
      ].includes(p.explain) ||
      !['none', ...Object.keys(messages)].includes(p.missing) ||
      !['none', ...Object.keys(reasons)].includes(p.reason)
    )
      throw Error('설명 조건을 확인해주세요.');
    if (
      !Array.isArray(p.filters) ||
      p.filters.length > 3 ||
      p.filters.some(
        f =>
          !f ||
          Object.keys(f).sort().join() !== 'metric,op,value' ||
          !env.data.metrics.some(m => m.key === f.metric) ||
          !['lt', 'lte', 'gt', 'gte', 'eq'].includes(f.op) ||
          !Number.isFinite(f.value),
      )
    )
      throw Error('필터 조건을 확인해주세요.');
  }
  smallTalk(text, envs = []) {
    const q = String(text).trim();
    if (!q || q.length > 15 || /\d/.test(q) || lookupWords.test(q) || metricText.test(q)) return false;
    const t = clean(q);
    return !envs.some(env => {
      const r = this.commands.resolve(q, env.data.records);
      return (
        r.candidates ||
        r.ids?.length ||
        (env.context?.industries || []).some(i => clean(i.name).length >= 2 && t.includes(clean(i.name)))
      );
    });
  }
  // 기본 검색에서 인사·감사 말에는 거절 대신 짧은 답을 한다.
  greet(text, envs = []) {
    if (!this.smallTalk(text, envs)) return null;
    const t = clean(text);
    if (/안녕|하이|헬로|hello|^hi|반가|반갑/.test(t))
      return stop('chat', '안녕하세요. 상권이나 동네 이름을 적으면 지도에서 찾아 드립니다. 예: 남포동 보여줘');
    if (/고마워|고맙|감사|땡큐|thank/.test(t))
      return stop('chat', '도움이 되었다면 다행입니다. 더 볼 상권이나 동네가 있으면 이름을 적어 주세요.');
    return null;
  }
  #resolveMention(mention, env, message, pending) {
    const token = clean(mention),
      raw = clean(message),
      prior = clean(pending?.message || '');
    // 명확화 응답은 원질문과 답변의 실제 이름 조각으로만 확장한다.
    const grounded =
      raw.includes(token) ||
      prior.includes(token) ||
      env.data.records.some(
        r =>
          clean(r.name) === token &&
          raw.length >= 2 &&
          token.includes(raw.replace(/(?:보여줘|비교해줘)$/, '')) &&
          prior.length >= 2 &&
          this.commands.resolve(pending?.message || '', env.data.records).candidates?.some(c => c.id === r.id),
      );
    if (!grounded)
      return {
        error: 'unknown_area',
      };
    const direct = env.data.records.filter(r => clean(r.name) === token);
    if (direct.length === 1)
      return {
        ids: [direct[0].id],
      };
    const r = this.commands.resolve(mention, env.data.records);
    if (r.candidates)
      return {
        candidates: r.candidates,
        alias: mention,
      };
    if (!r.ids.length || !r.mentions?.some(m => clean(m.text) === token))
      return {
        error: 'unknown_area',
      };
    return {
      ids: r.ids,
    };
  }
  reference(p, session, env) {
    const snapshots = session.snapshots || [];
    if (p.scope === 'last_comparison')
      return (
        snapshots.filter(x => x.comparison).at(-1) ||
        (env?.state.pins?.length
          ? {
              ids: [...env.state.pins],
              industry: env.state.industry,
              metric: env.state.metric,
              comparison: true,
            }
          : null)
      );
    if (p.scope === 'first_comparison') return snapshots.find(x => x.comparison);
    return snapshots.at(-1);
  }
  build(input, env, session = {}, message = '') {
    let p = clone(input);
    this.validate(p, env);
    // 원문이 '이 자리 어때요?' 질문이면 모델 계획(되묻기·대화·거절 포함)과 상관없이 그 화면을 연다. 되묻기에 답하는 말은 건드리지 않는다.
    const spot = message && !p.resume ? this.spot?.plan(message) : null;
    if (spot) return spot;
    const pending = p.resume ? session.pending : null;
    // 인사·잡담·사용법 같은 대화는 아무것도 조회하지 않는다. 직전 결과와 대기 질문도 그대로 둔다.
    if (p.task === 'chat') return stop('chat', p.reply.trim() || chatDefault);
    if (p.status === 'cancelled') return stop('cancelled', '대기 중인 요청을 취소했습니다.');
    if (p.status === 'no_action') return stop('no_action', '화면을 변경하지 않았습니다.');
    if (p.status === 'unsupported') return unsupported(p.reason);
    if (p.status === 'needs_clarification')
      return ask(p.missing, {
        question: pending?.message || message,
        proposal: p,
      });
    const originalMessage = (pending?.message || '') + ' ' + message;
    const combined =
      ['previous', 'last_comparison', 'first_comparison'].includes(p.scope) &&
      p.mentions.length > 0 &&
      this.grounding.combinesReference(originalMessage);
    const requestingAction = /보여|봐\s*줘|비교해|비교해서|바꿔|변경|빼|제외|열어|띄워|켜|꺼/.test(originalMessage);
    const noApply = /(?:보여주|바꾸|표시하|실행하|비교하)지\s*(?:마|말)/.test(message);
    if (noApply) p.apply = false;
    // 명확한 실행 표현과 부정은 모델 출력보다 원문 계약을 우선한다.
    else if (requestingAction && p.task !== 'describe' && p.task !== 'capabilities') p.apply = true;
    if (p.mode && !/[23]\s*d|평면|입체/i.test(originalMessage)) p.mode = null;
    const named = this.commands.resolve(message.replace(/^부산\s+/, ''), env.data.records);
    if (
      p.scope !== 'named' &&
      !combined &&
      (named.ids?.length || named.candidates) &&
      !p.exclude_mentions.length &&
      !/제외|빼|말고/.test(message) &&
      p.task === 'query'
    )
      return unsupported('unsupported_condition');
    if (/비교해|비교해서|비교하고/.test(originalMessage) && !p.compare && p.task !== 'describe')
      return unsupported('unsupported_condition');
    if (/그중|그\s*중/.test(message) && !['previous', 'last_comparison', 'first_comparison'].includes(p.scope))
      return unsupported('unsupported_condition');
    if (
      /말고/.test(message) &&
      session.snapshots?.length &&
      !/여기|현재\s*화면|[23]\s*d|평면|입체/i.test(message) &&
      p.scope === 'selected'
    )
      return unsupported('unsupported_condition');
    if (p.filters.length) {
      const numeric = [...originalMessage.matchAll(/-?\d+(?:,\d{3})*(?:\.\d+)?/g)].map(m =>
        Number(m[0].replaceAll(',', '')),
      );
      const korean = {
        한: 1,
        두: 2,
        세: 3,
        네: 4,
        다섯: 5,
        여섯: 6,
        일곱: 7,
        여덟: 8,
        아홉: 9,
        열: 10,
      };
      for (const m of originalMessage.matchAll(/(한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*개/g))
        numeric.push(korean[m[1]]);
      if (p.filters.some(f => !numeric.includes(f.value))) return unsupported('unsupported_condition');
    }
    // 공급자와 무관한 필수 조건 검사. 부정 실행을 화면 변경으로 바꾸지 않는다.
    if (/(?:지도|화면)(?:는|를|을)?\s*바꾸지\s*말|표시하지\s*말/.test(message)) p.apply = false;
    if (/^(?:지도를?\s*)?[23][dD](?:로)?\s*바꾸지\s*마[.!?]*$/.test(message))
      return stop('no_action', '화면을 변경하지 않았습니다.');
    if (/반경|도보\s*경로/.test(originalMessage)) return unsupported('unavailable_spatial_query');
    if (/(?:예측해|예측해서|다음\s*달|내년)/.test(originalMessage)) return unsupported('unavailable_prediction');
    if (/(?:서울|강남|제주)\s*(?:상권|매출|보여|카페|지역)/.test(originalMessage)) return unsupported('unknown_area');
    if (/(?:열한|열두|1[1-9]|[2-9]\d)\s*(?:곳|군데)/.test(originalMessage)) return unsupported('result_limit');
    if (/(?:네|다섯|여섯|[4-9]|10)\s*(?:곳|군데)\s*(?:을|를)?\s*비교/.test(originalMessage))
      return ask('comparison_limit');
    const explicitPeriods = [...originalMessage.matchAll(/(20\d{2})\s*(?:년|[-./])\s*(\d{1,2})\s*월?/g)].map(
      m => m[1] + '-' + m[2].padStart(2, '0'),
    );
    const source = this.reference(p, session, env);
    const fromScreen = p.scope === 'selected' || /현재\s*화면/.test(message);
    const basis = fromScreen ? env.state : source || env.state;
    const industry = p.industry || basis.industry || env.state.industry;
    const key = p.metric || basis.metric || env.state.metric;
    const assumptions = [];
    // 업종 조건은 업종을 고르면 값이 바뀌는 지표에서만 밝힌다(CommandParser.dataFor: 행정동은 점포 수, 주요상권은 업소 수·매출).
    const byIndustry = (env.data.meta?.unit === 'hotplace' ? ['shops', 'sales'] : ['shops']).includes(key);
    if (p.industry === null && !fromScreen && source && byIndustry)
      assumptions.push('직전 결과의 업종 조건을 유지했습니다.');
    if (p.metric === null && !fromScreen && source) assumptions.push('직전 결과의 지표를 유지했습니다.');
    const view =
      source?.data && industry === source.industry ? clone(source.data) : this.commands.dataFor(env, industry);
    const metric = view.metrics.find(m => m.key === key);
    if (!metric) return unsupported('unavailable_metric_industry');
    const period = String(metric.period).replace('.', '-');
    if ((p.period && p.period.replace('.', '-') !== period) || explicitPeriods.some(x => x !== period))
      return unsupported('unavailable_period');
    if (p.task === 'capabilities')
      return stop(
        'completed',
        '현재 주요상권 ' +
          env.data.records.length +
          '곳에서 ' +
          env.data.metrics.map(m => m.label + '(' + m.period + ')').join(', ') +
          '를 조회할 수 있어요. 카페 전용 지표는 매출·점포 수이며 나머지는 지역 전체 값입니다. 행정동 점포·시간대·보행 연구는 대화 조회에 아직 연결되지 않았습니다.',
        {
          available_metrics: env.data.metrics.map(m => m.key),
          period,
        },
      );
    if (p.explain === 'limitations')
      return stop(
        'completed',
        '매출 지표만으로 창업 성공이나 수익을 판단할 수 없습니다. 비용·경쟁·입지·기간을 함께 검토해야 하며 이 자료는 성공을 보장하지 않습니다.',
      );
    if (p.task === 'change' && p.mode && p.metric === null && p.industry === null && p.stores === null)
      return {
        status: 'completed',
        message: p.mode.toUpperCase() + ' 지도 표시를 요청했습니다.',
        actions: p.apply
          ? [
              {
                type: 'mode',
                value: p.mode,
              },
            ]
          : [],
        auto: p.apply,
      };
    let ids = [];
    if (p.scope === 'all') ids = view.records.map(r => r.id);
    else if (p.scope === 'selected') {
      // 선택한 곳이 없으면 먼저 고르게 한다. 지표·업종만 바꾸는 요청은 대상 없이 진행한다.
      if (env.state.selected) ids = [env.state.selected];
      else if (p.task !== 'change' || p.stores !== null)
        return ask('area', {
          message:
            '먼저 지도나 목록에서 ' + (env.data.meta?.unit === 'hotplace' ? '상권을' : '동네를') + ' 선택해 주세요.',
          standalone: true,
        });
    } else if (['previous', 'last_comparison', 'first_comparison'].includes(p.scope)) {
      if (!source) return ask('previous_result');
      const expected = combined ? this.grounding.referenceRequest(originalMessage).count : null;
      if (expected !== null && source.ids.length !== expected) return ask('comparison_targets');
      ids = [...source.ids];
    }
    if (p.scope === 'named' || combined) {
      if (!p.mentions.length) return ask('area');
      for (const mention of p.mentions) {
        const found = this.#resolveMention(mention, env, message, pending);
        if (found.error) return unsupported(found.error);
        if (found.candidates) {
          const allReply = !!pending && pending.missing === 'area' && this.grounding.allCandidatesReply(message);
          const requested =
            p.scope === 'named' && p.mentions.length === 1 && p.compare
              ? this.grounding.requestedCount((pending?.message || message).split(/말고|대신/).at(-1))
              : null;
          const replyCount = allReply
            ? (this.grounding.requestedCount(message) ?? (/둘/.test(message) ? 2 : null))
            : null;
          const count = replyCount ?? requested;
          const takeAll = allReply
            ? replyCount === null || replyCount === found.candidates.length
            : requested > 1 && requested === found.candidates.length;
          if (takeAll) {
            ids.push(...found.candidates.map(r => r.id));
            continue;
          }
          const selectionCount = count ?? (p.scope === 'named' && p.mentions.length === 1 && p.compare ? 2 : 1);
          if (selectionCount > found.candidates.length)
            return ask('comparison_targets', {
              message:
                '찾은 후보는 ' + found.candidates.length + '곳입니다. 비교할 상권 이름이나 개수를 다시 알려주세요.',
            });
          return ask('area', {
            candidates: found.candidates,
            alias: mention,
            question: (pending?.message || message).trim(),
            proposal: p,
            selection_count: selectionCount,
            ...(selectionCount > 1
              ? {
                  message: '비교할 상권 ' + selectionCount + '곳을 선택해주세요. 선택을 마친 뒤 비교합니다.',
                }
              : {}),
          });
        }
        ids.push(...found.ids);
      }
      ids = [...new Set(ids)];
      const expected =
        p.scope === 'named' && p.compare && !p.limit
          ? this.grounding.requestedCount((pending?.message || message).split(/말고|대신/).at(-1))
          : null;
      if (expected !== null && ids.length !== expected) return ask('comparison_targets');
      if (combined) assumptions.push('이전 대상 ' + source.ids.length + '곳을 유지하고 새 상권을 추가했습니다.');
    }
    if (!ids.every(id => view.records.some(r => r.id === id))) return unsupported('unknown_area');
    // 조건 모집단을 먼저 확정한 뒤 상위 개수를 고른다.
    if (p.limit !== null && p.scope === 'previous' && source?.limit) ids = view.records.map(r => r.id);
    const tests = {
      lt: (a, b) => a < b,
      lte: (a, b) => a <= b,
      gt: (a, b) => a > b,
      gte: (a, b) => a >= b,
      eq: (a, b) => a === b,
    };
    for (const filter of p.filters) {
      const definition = view.metrics.find(m => m.key === filter.metric);
      if (!definition || String(definition.period).replace('.', '-') !== period)
        return unsupported('unsupported_condition');
      ids = ids.filter(id => {
        const v = view.records.find(r => r.id === id).values[filter.metric];
        return Number.isFinite(v) && tests[filter.op](v, filter.value);
      });
    }
    // 개수 수정은 저장된 순위의 전체 모집단에서 다시 구한다.
    if (p.limit !== null) {
      ids = ids
        .filter(id => Number.isFinite(view.records.find(r => r.id === id).values[key]))
        .sort((a, b) => {
          const av = view.records.find(r => r.id === a).values[key],
            bv = view.records.find(r => r.id === b).values[key];
          return (p.direction === 'asc' ? 1 : -1) * (av - bv) || a.localeCompare(b);
        })
        .slice(0, p.limit);
    }
    if (p.positions.length) {
      if (p.positions.some(n => n > ids.length)) return ask('valid_position');
      ids = [...new Set(p.positions.map(n => ids[n - 1]))];
    }
    if (p.exclude_positions.some(n => n > ids.length)) return ask('valid_position');
    const excluded = new Set(p.exclude_positions.map(n => ids[n - 1]));
    for (const mention of p.exclude_mentions) {
      const found = this.#resolveMention(mention, env, message, pending);
      if (found.error) return unsupported(found.error);
      if (found.candidates)
        return ask('area', {
          candidates: found.candidates,
          alias: mention,
          question: originalMessage.trim(),
          proposal: p,
        });
      if (found.ids.some(id => !ids.includes(id))) return ask('valid_position');
      found.ids.forEach(id => excluded.add(id));
    }
    ids = ids.filter(id => !excluded.has(id));
    if (!ids.length && !(p.task === 'change' && p.scope === 'selected')) return ask('nonempty_targets');
    if (p.explain === 'ranking') ids = ids.slice(0, 1);
    const comparison =
      p.compare ||
      (source?.comparison &&
        ['previous', 'last_comparison', 'first_comparison'].includes(p.scope) &&
        p.task !== 'describe');
    if ((comparison || p.report) && ids.length > 3) return ask('comparison_limit');
    if (ids.length > 10) return unsupported('result_limit');
    const rows = ids.map(id => {
      const r = view.records.find(x => x.id === id),
        value = r.values[key];
      return {
        id,
        name: r.name,
        value,
        unit: metric.unit,
        period: metric.period,
        source: metric.source || view.meta.source,
        rank: Number.isFinite(value)
          ? 1 + view.records.filter(x => Number.isFinite(x.values[key]) && x.values[key] > value).length
          : null,
      };
    });
    const result = {
      ids,
      rows,
      industry,
      metric: key,
      data: view,
      comparison,
      limit: p.limit,
      period: metric.period,
    };
    let messageText = view.meta.industry + ' · ' + metric.definition + ' · ' + metric.period;
    if (industry === 'cafe' && !['sales', 'shops'].includes(key))
      messageText += ' · 이 지표는 카페 전용이 아닌 지역 전체 값입니다.';
    if (key === 'sales') messageText += ' · 매출의 평균 분모는 미확인입니다.';
    if (p.explain === 'difference' || p.explain === 'sum') {
      // 합계·차이는 여기서 계산한다(모델은 무엇을 계산할지만 정한다). 차이는 같은 지표 두 곳, 합계는 더할 수 있는 지표만.
      const sum = p.explain === 'sum';
      if (sum ? rows.length < 2 : rows.length !== 2) return ask('comparison_targets');
      if (rows.some(r => !Number.isFinite(r.value)))
        return stop(
          'completed',
          '자료가 없는 곳이 있어 ' + (sum ? '합계를' : '차이를') + ' 계산할 수 없습니다.',
          {
            result,
            rows,
            summary: '자료가 없는 곳이 있어 ' + (sum ? '합계를' : '차이를') + ' 계산할 수 없습니다.',
          },
        );
      const unitKey = view.meta?.unit === 'hotplace' ? 'hotplace' : 'dong';
      const values = rows.map(r => r.value),
        each = rows.map(r => josa(r.name, '은', '는') + ' ' + amount(r.value, metric.unit)).join(', '),
        tail = ' ' + metric.period + ' 기준입니다.';
      const gap = () => (rows.length === 2 ? tidy(Math.abs(values[0] - values[1]), values) : null);
      if (sum && ADDITIVE[unitKey].includes(key)) {
        result.sum = tidy(
          values.reduce((a, b) => a + b, 0),
          values,
        );
        const average = AVERAGE_SUM[unitKey][key];
        messageText = average
          ? each +
            '이고, ' +
            josa(average, '을', '를') +
            ' 합치면 ' +
            amount(result.sum, metric.unit) +
            '입니다(평균 합계: ' +
            (rows.length === 2 ? '두 곳' : rows.length + '곳') +
            '을 합친 곳의 ' +
            average +
            ').' +
            tail
          : each + '이고, 합치면 ' + amount(result.sum, metric.unit) + '입니다.' + tail;
      } else if (sum) {
        // 더할 수 없는 지표는 곳마다 값과 (두 곳이면) 차이만 보인다
        const why = NOT_ADDITIVE[unitKey][key] || '곳마다 센 개수·인원이 아닌 값';
        result.difference = gap();
        messageText =
          josa(metric.label, '은', '는') +
          ' ' +
          josa(why, '이라', '라') +
          ' 더할 수 없습니다. ' +
          each +
          (result.difference === null ? '입니다.' : '이고, 차이는 ' + amount(result.difference, metric.unit) + '입니다.') +
          tail;
      } else {
        result.difference = gap();
        messageText = each + '이고, 차이는 ' + amount(result.difference, metric.unit) + '입니다.' + tail;
      }
    } else if (p.explain === 'ranking')
      messageText =
        rows[0].name +
        '의 ' +
        metric.label +
        '은 ' +
        String(rows[0].value) +
        ' ' +
        metric.unit +
        '입니다. 저장된 결과의 첫 번째이며, 전체 유효값에서 ' +
        String(rows[0].rank) +
        '위입니다. 결과의 정렬·필터 조건에 따른 순서입니다.';
    else if (p.explain === 'period') messageText = '이 결과의 ' + metric.label + ' 기준은 ' + metric.period + '입니다.';
    const actions = [];
    if (p.apply) {
      if (p.task !== 'describe') {
        if (p.task !== 'change' || p.industry !== null || p.metric !== null)
          actions.push(
            {
              type: 'industry',
              value: industry,
            },
            {
              type: 'metric',
              value: key,
            },
          );
        if (p.mode)
          actions.push({
            type: 'mode',
            value: p.mode,
          });
        if (p.task !== 'change') {
          if (p.highlight || (!comparison && ids.length > 1))
            actions.push({
              type: 'highlight',
              ids,
            });
          if (comparison)
            actions.push({
              type: 'compare',
              ids,
            });
          else if (ids.length === 1)
            actions.push({
              type: 'select',
              id: ids[0],
            });
        }
        if (p.stores !== null) {
          if (ids.length !== 1) return ask('area');
          actions.push({
            type: 'stores',
            value: p.stores,
          });
        }
        if (p.report)
          actions.push({
            type: 'report',
            result: clone(result),
          });
      }
    }
    const response = {
      status: 'completed',
      message: messageText,
      assumptions,
      sources: [metric.source || view.meta.source].filter(Boolean),
      result,
      rows,
      actions,
      auto: p.apply,
      proposal: p,
      comparison,
    };
    // 합계·차이 문장. 결과 표가 있으면 화면은 message 대신 '조회 결과' 머리만 쓰므로(ChatPanel.#present) 따로 넘겨 표 아래에 보인다
    if (p.explain === 'sum' || p.explain === 'difference') response.summary = messageText;
    if (p.task === 'change') {
      delete response.result;
      delete response.rows;
      response.message = '표시 조건을 변경합니다.';
      response.conditionChange = {
        industry,
        metric: key,
      };
    }
    return response;
  }
  compile(input, env, session, message) {
    this.validate(input, env);
    const grounded = this.grounding.ground(input, env, session, message);
    return {
      ...this.build(grounded, env, session, message),
      grounded,
    };
  }
}
