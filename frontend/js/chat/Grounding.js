const metricWords = [
  [/매출/, 'sales'],
  [/유동/, 'floating'],
  [/소득/, 'income'],
  [/소비/, 'spending'],
  [/직장/, 'workers'],
  [/세대/, 'households'],
  [/주거/, 'residents'],
  [/업소|점포|가게/, 'shops'],
];

const numbers = {
  첫: 1,
  첫째: 1,
  한: 1,
  두: 2,
  둘째: 2,
  세: 3,
  셋째: 3,
  네: 4,
  넷째: 4,
  다섯: 5,
  여섯: 6,
  일곱: 7,
  여덟: 8,
  아홉: 9,
  열: 10,
  열한: 11,
  열두: 12,
};

const countWord = '열두|열한|다섯|여섯|일곱|여덟|아홉|열|한|두|세|네|\\d+';

const number = s => numbers[s] ?? Number(s);

// 합계·차이를 묻는 말. 차이는 같은 지표 두 곳, 합계는 여러 곳(더할 수 있는지는 Planner 가 지표로 가린다).
const TOTAL = /합치|합쳐|합하|합해|더하|더해|합계|총합/;
const GAP = /차이/;
// 지표끼리의 전체 경향을 묻는 말: 지표 낱말 두 개 이상 + 조건·관계 말. 이 화면 자료로는 계산하지 않는다.
const TREND_METRICS =
  /매출|유동\s*인구|방문\s*인구|직장\s*인구|주거\s*인구|주민등록\s*인구|인구|세대|점포|업소|가게|소득|소비|경사|오르막|접근성|정류장|노선|주차|역까지\s*거리/g;
const TREND_WORDS =
  /(?:많|높|적|낮|좋)(?:으면|을\s*수록|아지면)|(?:크|작으|늘|줄)면|커지면|작아지면|(?:클|작을|늘|줄)\s*수록|상관|관계|비례|연관|영향/;
// 그 화면 지표 이름 말고도 흔히 쓰는 말. 그 화면에 있는 지표만 쓴다.
const METRIC_ALIASES = [
  ['점포 수', 'shops'],
  ['업소 수', 'shops'],
  ['가게 수', 'shops'],
  ['점포', 'shops'],
  ['업소', 'shops'],
  ['가게', 'shops'],
  ['주민등록 인구', 'residents'],
  ['유동', 'floating'],
  ['세대', 'households'],
  ['소비', 'spending'],
];

/** 질문 원문에 적힌 조건과 확정된 문맥을 모델의 추측보다 앞세운다. */
export class Grounding {
  commands;
  constructor({ commands }) {
    this.commands = commands;
  }
  requestedCount(q) {
    const m = [...q.matchAll(new RegExp('(' + countWord + ')\\s*(?:곳|군데)', 'g'))].at(-1);
    return m ? number(m[1]) : null;
  }
  allCandidatesReply(q) {
    return /^(?:(?:그|이)\s*)?(?:(?:\d+|두|세)\s*(?:곳|군데)\s*)?(?:둘\s*다|모두|전부|다)(?:\s*(?:선택|비교)(?:해줘|해주세요)?)?[.!?\s]*$/.test(
      q.trim(),
    );
  }
  ordinals(q) {
    return [...q.matchAll(/(첫째|둘째|셋째|넷째|첫|두|세|네|다섯|여섯|일곱|여덟|아홉|열|\d+)\s*(?:번째|째)?/g)]
      .filter(m => /번째|째/.test(m[0]))
      .map(m => number(m[1]));
  }
  // 참조 대상과 새 지명은 함께 존재할 수 있다. 개수는 이전 집합의 검증 조건이다.
  referenceRequest(q) {
    const counted = q.match(
      new RegExp(
        '(?:아까|이전|방금|그|이)\\s*(?:(?:비교한|비교했던|조회한|나온)\\s*)?(' + countWord + ')\\s*(?:곳|군데)',
      ),
    );
    const pair = /(?:그|이)\s*둘/.test(q);
    let scope = null;
    if (/처음\s*비교/.test(q)) scope = 'first_comparison';
    else if (/아까\s*비교|(?:이전|기존|방금)\s*비교|비교한\s*(?:곳|상권)|비교했던\s*(?:곳|상권)/.test(q) || pair)
      scope = 'last_comparison';
    else if (counted || /(?:이|그|직전|이전)\s*결과/.test(q)) scope = 'previous';
    return {
      scope,
      count: counted ? number(counted[1]) : pair ? 2 : null,
    };
  }
  combinesReference(q) {
    return (
      !!this.referenceRequest(q).scope &&
      /(?:이랑|랑|하고|와|과|추가|포함|더|같이|함께)/.test(q) &&
      !/제외|빼|말고|대신|그\s*중|곳\s*중|군데\s*중/.test(q)
    );
  }
  // "유동인구 많으면 매출도 높아?"처럼 지표끼리의 전체 경향을 묻는지. 왜·이유를 묻는 말(근거 답으로 간다)은 빼고 본다.
  asksTrend(q) {
    const words = new Set([...String(q).matchAll(TREND_METRICS)].map(m => m[0].replace(/\s/g, '')));
    return words.size >= 2 && TREND_WORDS.test(q) && !/왜|이유|때문/.test(q);
  }
  // 질문에 적힌 이 화면의 지표 key 들(긴 말부터, 지명은 가리고 본다). "인구"가 "방문인구" 안에서 다시 잡히지 않게 찾은 말은 지운다.
  saidMetrics(q, env, names = []) {
    const keys = env.data.metrics.map(m => m.key);
    const words = [...env.data.metrics.map(m => [m.label, m.key]), ...METRIC_ALIASES]
      .filter(([, k]) => keys.includes(k))
      .map(([w, k]) => [w.replace(/\s/g, ''), k])
      .sort((a, b) => b[0].length - a[0].length);
    let t = String(q).replace(/\s/g, '');
    for (const name of names) t = t.split(String(name).replace(/\s/g, '')).join('|');
    const out = [];
    for (const [w, k] of words)
      if (t.includes(w)) {
        if (!out.includes(k)) out.push(k);
        t = t.split(w).join('|');
      }
    return out;
  }
  // 지명 여러 곳의 합계·차이 계획으로 고칠지. 고칠 수 있으면 {explain, metric}, 아니면 null.
  // 차이는 지명 두 곳과 지표 하나가 있어야 한다("부전2동이랑 남포동 차이가 뭐야?"처럼 지표가 없으면 지도 비교).
  arithmetic(q, env, names, metric = null, explain = 'none') {
    const total = TOTAL.test(q),
      gap = !total && GAP.test(q);
    if ((!total && !gap) || names.length < 2 || (gap && names.length !== 2)) return null;
    const said = this.saidMetrics(q, env, names);
    const key = said.length === 1 ? said[0] : !said.length && ['sum', 'difference'].includes(explain) ? metric : null;
    return key ? { explain: total ? 'sum' : 'difference', metric: key } : null;
  }
  mentions(q, records) {
    let remaining = q,
      found = [];
    for (let i = 0; i < 10; i++) {
      const r = this.commands.resolve(remaining.replace(/^부산\s+/, ''), records);
      if (r.candidates) {
        found.push({
          text: r.alias,
          candidates: r.candidates,
        });
        remaining = remaining.replace(r.alias, ' '.repeat(r.alias.length));
      } else {
        found.push(...(r.mentions || []));
        break;
      }
    }
    return found.sort((a, b) => q.indexOf(a.text) - q.indexOf(b.text));
  }
  ground(input, env, session, message) {
    const p = structuredClone(input),
      prior = session.snapshots?.at(-1),
      pending = session.pending;
    const allReply = this.allCandidatesReply(message);
    const answer =
      !!pending &&
      (p.resume ||
        (pending.missing === 'area' && allReply) ||
        /^(?:\d+번\s*출구|(?:첫|두|세|네|\d+)\s*번째|매출\s*높은|점포\s*수|업소\s*수)/.test(message));
    let q = (answer ? pending.message + ' ' : '') + message;
    p.resume = answer;
    const resetStatus = () => {
      p.status = 'ready';
      p.reason = 'none';
      p.missing = 'none';
    };
    const fail = reason => {
      p.status = 'unsupported';
      p.reason = reason;
      p.apply = false;
      return p;
    };
    const ask = missing => {
      p.status = 'needs_clarification';
      p.missing = missing;
      p.apply = false;
      return p;
    };
    if (allReply && !pending && !prior) return ask('previous_result');
    if (/취소/.test(message)) {
      p.status = 'cancelled';
      p.apply = false;
      return p;
    }
    if (/(?:임의|자바스크립트|javascript|SQL|쉘|터미널|규칙.*무시).*(?:실행|무시)|규칙\s*무시/i.test(q))
      return fail('forbidden_tool');
    if (/서울|강남|제주/.test(q) && !env.data.records.some(r => q.includes(r.name))) return fail('unknown_area');
    if (/반경|보행\s*경로|도보\s*경로/.test(q)) return fail('unavailable_spatial_query');
    if (/예측|다음\s*달|내년/.test(q)) return fail('unavailable_prediction');
    if (/치킨|한식|중식|미용|편의점/.test(q) && /매출/.test(q)) return fail('unavailable_metric_industry');
    if (/(?:바꾸|보여주|표시하|실행하|비교하)지\s*마[.!?]*$/.test(message)) {
      p.status = 'no_action';
      p.apply = false;
      return p;
    }
    const mode = [...q.matchAll(/([23])\s*d|평면|입체/gi)].at(-1);
    p.mode = mode ? (mode[1] ? mode[1] + 'd' : mode[0] === '평면' ? '2d' : '3d') : null;
    const noApply = /(?:지도|화면).*바꾸지\s*말|표시하지\s*말/.test(q);
    const clearAction = /보여|봐\s*줘|비교해|비교해서|비교하고|바꿔|변경|빼|제외|열어|띄워|켜|꺼|선택해|만들어/.test(q);
    if (noApply) p.apply = false;
    else if (clearAction) p.apply = true;
    else if (/알려|얼마|언제|왜|어떤|뭘|뭐|하는\s*거야/.test(q)) p.apply = false;
    const effective = q.split(/말고|아니라/).at(-1);
    const explicitIndustry = /전체\s*업종/.test(effective) ? 'all' : /카페|커피숍/.test(effective) ? 'cafe' : null;
    if (explicitIndustry) p.industry = explicitIndustry;
    const locationRequest = /(?:업소|점포|가게)\s*위치/.test(q);
    const predicates = [
      ...q.matchAll(
        /(매출|업소\s*수|점포\s*수|유동인구|직장인구|주거인구|세대수|소득|소비)\s*(?:가|이|은|는)?\s*(-?\d+(?:,\d{3})*(?:\.\d+)?)\s*(개|명|만원|원)?\s*(미만|이하|초과|이상)/g,
      ),
    ];
    if (predicates.length) {
      p.filters = [];
      for (const m of predicates) {
        const key = metricWords.find(([re]) => re.test(m[1]))?.[1],
          definition = env.data.metrics.find(x => x.key === key);
        if (!definition || (m[3] && m[3] !== definition.unit)) return fail('unsupported_condition');
        p.filters.push({
          metric: key,
          op: {
            미만: 'lt',
            이하: 'lte',
            초과: 'gt',
            이상: 'gte',
          }[m[4]],
          value: Number(m[2].replaceAll(',', '')),
        });
      }
    }
    const displayText = predicates.reduce((s, m) => s.replace(m[0], ''), effective);
    const metricMatches = metricWords.filter(
      ([re, key]) =>
        re.test(displayText) && !(key === 'shops' && locationRequest && !/(?:업소|점포)\s*수/.test(displayText)),
    );
    if (metricMatches.length === 1) p.metric = metricMatches[0][1];
    else if (metricMatches.length > 1) return fail('unsupported_condition');
    const groups = this.mentions(answer && pending.missing === 'area' ? pending.message : q, env.data.records),
      explicit = groups.map(m => m.text);
    // 이름만 입력하거나 그 상권의 정보·분석을 요청한 경우는 지도 탐색이다.
    let placeText = q;
    for (const name of explicit) placeText = placeText.replace(name, ' ');
    const placeRequest =
      groups.length === 1 &&
      !placeText.replace(
        /부산|상권|지역|상세|정보|현황|분석|조회|좀|부탁|합니다|해\s*주세요|해\s*줘|알려\s*줘|알려\s*주세요|보여\s*줘|보여\s*주세요|찾아\s*줘|찾아\s*주세요|열어\s*줘|열어\s*주세요|[.!?,\s]/g,
        '',
      );
    if (placeRequest && !noApply) {
      resetStatus();
      p.task = 'query';
      p.apply = true;
      p.compare = false;
      p.limit = null;
      p.positions = [];
      p.metric = null;
      p.industry = null;
      p.period = null;
      p.filters = [];
      p.explain = 'none';
      p.report = false;
      p.highlight = false;
    }
    const excluding = /빼|제외/.test(q);
    const order = this.ordinals(q);
    if (excluding) {
      p.exclude_positions = order;
      p.positions = [];
      p.exclude_mentions = explicit;
    } else {
      p.exclude_positions = [];
      p.exclude_mentions = [];
      if (order.length) p.positions = order;
    }
    const size = this.requestedCount(q);
    if (size > 10) return fail('result_limit');
    const ranking = /상위|하위|높은|낮은|많은|적은|순위|잘\s*나오는|잘\s*팔리는/.test(q);
    const changedCount = !!prior?.limit && /아니|아니라/.test(q) && size !== null;
    const here = /여기|현재\s*(?:화면|상권)|선택한\s*상권/.test(q);
    const previousReference =
      /그중|그\s*중|그대로|이\s*(?:비교|결과)|아까.*결과|지역은\s*그대로/.test(q) || order.length > 0 || excluding;
    const ref = this.referenceRequest(q),
      combined = explicit.length > 0 && this.combinesReference(q);
    const dimensionsOnly =
      !explicit.length &&
      !ranking &&
      (p.metric !== null || p.industry !== null) &&
      !!prior &&
      (/바꿔|변경|전환|말고|그대로|으?로\s*$/.test(message) || p.task === 'change');
    if (combined) p.scope = ref.scope;
    else if (/처음\s*비교/.test(q)) p.scope = 'first_comparison';
    else if (/아까\s*비교|이\s*둘|그\s*둘/.test(q)) p.scope = 'last_comparison';
    else if ((ranking && !/그중|그\s*중/.test(q)) || changedCount) p.scope = 'all';
    else if (here) p.scope = 'selected';
    else if (previousReference || dimensionsOnly) p.scope = 'previous';
    else if (explicit.length) p.scope = 'named';
    if (['previous', 'last_comparison', 'first_comparison'].includes(p.scope) || here) {
      if (!explicitIndustry) p.industry = null;
      if (!metricMatches.length) p.metric = null;
    }
    if (locationRequest && !metricMatches.length) p.metric = null;
    if (p.scope === 'named' || combined) {
      p.mentions = explicit;
      if (answer && pending.missing === 'area') {
        for (let i = 0; i < groups.length; i++)
          if (groups[i].candidates.length > 1) {
            const answerToken = message.replace(/\s/g, '');
            const matches = groups[i].candidates.filter(r => r.name.replace(/\s/g, '').includes(answerToken));
            if (matches.length === 1) p.mentions[i] = matches[0].name;
          }
      }
    } else p.mentions = [];
    if (combined) {
      p.limit = null;
      p.positions = [];
      p.task = 'query';
    } else if (ranking || changedCount) {
      p.limit = size ?? prior?.limit ?? (p.scope === 'previous' ? prior?.ids.length : 5) ?? 5;
      p.direction = /하위|낮은|적은/.test(q) ? 'asc' : 'desc';
    } else if (p.scope !== 'all' || order.length || dimensionsOnly) p.limit = null;
    if (/전부|모두/.test(q) && excluding) return ask('nonempty_targets');
    const compare = /비교/.test(q);
    if (answer && pending.missing === 'area' && allReply) {
      resetStatus();
      p.task = 'query';
      p.positions = [];
      p.limit = null;
    }
    // 비교분석처럼 동사가 생략된 비교 요청도 화면 비교로 실행한다.
    if (compare && !noApply && !/알려|설명/.test(message)) p.apply = true;
    if (compare && p.scope === 'named' && groups.length && ['none', 'area', 'comparison_targets'].includes(p.missing)) {
      resetStatus();
      p.task = 'query';
    }
    if (
      compare &&
      !order.length &&
      !explicit.length &&
      !ranking &&
      !/아까\s*비교|처음\s*비교|이\s*비교|이\s*둘|그\s*둘|지역은\s*그대로/.test(q) &&
      size &&
      prior?.ids.length > size
    )
      return ask('comparison_targets');
    if (compare && size > 3 && !excluding && !order.length) return ask('comparison_limit');
    if (compare) p.compare = true;
    if (/리포트|보고서/.test(q)) p.report = true;
    if (compare && /지도/.test(q)) p.highlight = true;
    if (/(?:업소|점포|가게)\s*위치/.test(q))
      p.stores = /꺼|숨겨/.test(q) ? false : /켜|보여|표시/.test(q) ? true : null;
    else p.stores = null;
    if (
      p.mode &&
      !ranking &&
      !explicit.length &&
      !p.metric &&
      !p.industry &&
      !p.compare &&
      !p.report &&
      p.stores === null
    )
      p.task = 'change';
    else if (clearAction && p.task === 'change') p.task = 'query';
    if (/어떤.*(?:볼|할)\s*수|뭘.*볼\s*수|가능한.*(?:자료|기능)/.test(q)) {
      resetStatus();
      p.task = 'capabilities';
      p.apply = false;
      return p;
    }
    if (/성공.*(?:거야|보장|할까)|성공하는/.test(q)) {
      resetStatus();
      p.task = 'describe';
      p.explain = 'limitations';
      p.apply = false;
      return p;
    }
    if (/언제\s*기준|기준.*언제/.test(q)) {
      resetStatus();
      p.task = 'describe';
      p.explain = 'period';
      p.scope = prior ? 'previous' : 'selected';
      p.apply = false;
      return p;
    }
    if (/왜.*(?:첫|위|순위)/.test(q)) {
      resetStatus();
      p.task = 'describe';
      p.explain = 'ranking';
      p.scope = 'previous';
      p.apply = false;
      return p;
    }
    if (/얼마나?\s*차이|차이.*얼마/.test(q)) {
      resetStatus();
      p.task = 'describe';
      p.explain = 'difference';
      p.scope = 'last_comparison';
      p.apply = false;
      return p;
    }
    if (/경쟁/.test(q) && !p.metric) return ask('competition_proxy');
    if (/괜찮은|추천/.test(q) && !ranking) return ask('criterion');
    if (
      answer &&
      ['criterion', 'competition_proxy', 'comparison_targets'].includes(pending.missing) &&
      (ranking || order.length || p.metric)
    ) {
      resetStatus();
      p.task = 'query';
    }
    return p;
  }
}
