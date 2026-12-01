import { Component } from '../core/Component.js';
import { PLACE_DONGS } from './AiClient.js';

/* 질문 창 → '이 자리 어때요?' 연결 규칙. 바로 처리(AiClient.fast)·에이전트 계획 교정(AiClient.compile, Planner.build)·
   기본 검색(CommandParser.plan) 세 곳이 이 판단 하나를 부른다. 모델은 쓰지 않는다.
   - 자리 분석: "대연3동에 카페 차리면 어때?", "경성대 근처 카페 반경 1km로 봐줘", "서면역7번 출구 편의점 자리 어때?"
   - 추천 순위: "남구에서 카페 하기 좋은 동네", "부산 미용실 추천 동네 5곳", "카페 하기 괜찮은 곳 좀"
   - 비슷한 자리: "여기랑 비슷한데 카페 적은 곳"
   설명을 묻는 말("판정 점수 어떻게 매겨?")은 잡지 않는다(근거 답으로 간다).
   채팅 답의 판정·점수·순위는 SpotPanel.run 이 화면과 같은 계산으로 돌려준 값만 틀 문장에 끼워 넣는다. */

const clean = x =>
  String(x)
    .replace(/[\s·ㆍ・.]/g, '')
    .toLowerCase();
// 역 출구 이름은 '서면역7번 출구'와 '서면 7번 출구'를 같게 본다(CommandParser 의 nameKey 와 같은 규칙)
const key = x => clean(x).replace(/역(?=\d+번출구)/g, '');
const fmtM = m => (m >= 1000 ? `${(m / 1000).toFixed(m % 1000 ? 1 : 0)}km` : `${m}m`);
// 받침에 맞는 조사(카페를, 편의점을, 미용실이, 치킨이). 한글이 아니면 받침 있는 쪽.
const josa = (w, withFinal, without) => {
  const c = String(w).trim().at(-1)?.charCodeAt(0) ?? 0;
  return w + (c < 0xac00 || c > 0xd7a3 || (c - 0xac00) % 28 ? withFinal : without);
};

// 업종 낱말 → '이 자리 어때요?' 업종 묶음 열쇠(SpotAnalyzer 의 GROUPS). 긴 낱말부터 찾는다("스터디카페"가 "카페"로 잡히지 않게).
const GROUP_WORDS = {
  cafe: ['카페', '커피숍', '커피전문점', '커피'],
  bakery: ['베이커리', '디저트', '빵집', '제과점', '빵'],
  korean: ['한식', '백반', '국밥', '한정식'],
  meat: ['고깃집', '고기집', '고기구이', '족발', '보쌈'],
  chicken: ['치킨집', '치킨'],
  snack: ['분식집', '분식', '김밥', '떡볶이'],
  fastfood: ['피자', '햄버거', '버거', '샌드위치'],
  chinese: ['중국집', '중식', '마라탕'],
  japanese: ['일식', '초밥', '돈가스', '라멘'],
  western: ['양식', '파스타'],
  seafood: ['횟집', '해산물'],
  asian: ['아시아음식', '쌀국수', '동남아'],
  bar: ['술집', '주점', '호프', '이자카야'],
  conv: ['편의점'],
  mart: ['슈퍼마켓', '슈퍼', '마트', '반찬가게', '정육점'],
  beauty_shop: ['화장품', '약국'],
  fashion: ['옷가게', '의류', '신발가게'],
  phone: ['휴대폰', '핸드폰'],
  flower: ['꽃집', '꽃가게'],
  pet: ['반려동물', '애견', '펫샵', '동물병원'],
  hair: ['미용실', '헤어샵', '미장원'],
  skin: ['피부관리', '네일샵', '네일'],
  laundry: ['세탁소', '빨래방', '세탁'],
  academy: ['학원'],
  fitness: ['헬스장', '헬스', '요가', '필라테스'],
  study: ['스터디카페', '독서실'],
  karaoke: ['노래방', 'pc방', '피시방'],
  clinic: ['병원', '의원', '치과', '한의원'],
  realty: ['부동산'],
};
// 업종을 되물을 때 보이는 단추
const GROUP_PICKS = ['cafe', 'conv', 'hair', 'chicken', 'korean', 'bar'];
// 되묻는 질문에서 고른 업종·동네가 들어갈 자리(ChatPanel 이 단추 이름으로 바꿔 원래 질문을 다시 보낸다)
const GROUP_SLOT = '{업종}';
const PLACE_SLOT = '{자리}';

// 설명을 묻는 말: 근거 답으로 보낸다
const EXPLAIN =
  /어떻게\s*(?:매기|매겨|정하|정해|정했|계산|구하|구해|나와|나오|뽑|고르|골라)|기준이?\s*(?:뭐|무엇|뭔)|무슨\s*뜻|뜻이?\s*(?:뭐|무엇)|의미|설명해|왜\s/;
// 거리 기준 질문(예전에는 '질문 창에서 계산하지 않는다'고 안내하던 말)
const SPATIAL = /반경|보행\s*경로|도보\s*경로/;
// 자리를 정해 가게를 내려는 말
const OPEN_CUE = /차리|창업|개업|열면|열까|열어도|오픈|가게\s*(?:내|열|하)|장사|자리/;
const HOW = /어때|어떨까|어떤가|어떻게\s*돼|괜찮|좋을까|될까/;
// 추천 순위를 묻는 말
const RANK_CUE = /(?:좋은|괜찮은|유망한|나은)\s*(?:동네|곳|자리|데|지역|위치|동)|추천|어디(?:가|에|서)?\s*(?:가\s*)?(?:좋|괜찮|나아|나을|차리|열|창업)/;
const NOT_SHOP = /살기|놀기|놀러|데이트|산책|맛집|여행|관광/;
// 다른 화면 지표를 기준으로 말한 순위·추천은 기존 조회에 맡긴다("매출 높은 곳 추천")
const METRIC = /매출|소득|유동\s*인구|인구|소비|경사|오르막|정류장|노선|주차|접근성|세대|승하차|(?:점포|업소|가게)\s*수/;
const SIMILAR = /비슷/;
const HERE = /여기|이\s*자리|이곳|이\s*곳|지금\s*자리|현재\s*자리/;
const WALK = /걸어서|보행|도보/;
const JUST_OPEN = /이\s*자리\s*어때요/;
const RADIUS = /(\d+(?:\.\d+)?)\s*(km|킬로미터|킬로|키로|m|미터)(?![a-z])/i;
const KOR_NUM = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10 };
const COUNT = /(\d+|다섯|여섯|일곱|여덟|아홉|한|두|세|네|열)\s*(?:곳|군데|개|동네|위)|(?:상위|top|탑)\s*(\d+)/i;
// 판정·순위를 답할 때 붙이는 주의
const CAUTION = '판정·순위는 네 요인 점수를 사람이 정한 기준으로 더한 값이며 매출이나 폐업을 예측하지 않습니다.';

/** 질문 창 말을 '이 자리 어때요?' 동작(type 'spot')으로 바꾸고, 그 결과 값으로 채팅 답 문장을 만든다. */
export class SpotIntent extends Component {
  #words = null; // 지명 사전 [[찾을 글자, 곳]] (긴 것부터)
  #groupWords = null; // 업종 낱말 [[찾을 글자, 업종 열쇠]] (긴 것부터)
  #ask = null; // 되물은 질문 { text, missing, answer, joined }

  /** 질문 하나를 '이 자리 어때요?' 계획으로 바꾼다. 연결할 질문이 아니면 null(다른 흐름이 처리). */
  plan(text) {
    try {
      if (!this.app.spot || !this.app.spotAnalyzer?.ready) return null;
      const q = this.#resume(String(text || '').trim()),
        I = this.read(q);
      return I ? this.#plan(I, q) : null;
    } catch {
      return null;
    }
  }
  /** 원문을 읽어 무엇을(view) 어디서(place·gu) 어떤 업종(group)·반경·거리 방식으로 할지 고른다. 아니면 null. */
  read(q) {
    if (!q || q.length > 120 || EXPLAIN.test(q)) return null;
    let rest = key(q),
      plain = q;
    const places = [],
      gus = [];
    for (const [k, v] of this.#lexicon()) {
      if (!rest.includes(k)) continue;
      (v.kind === 'gu' ? gus : places).push(v);
      rest = rest.split(k).join('|');
      plain = plain.split(v.said).join(' ');
    }
    const group = this.#groupIn(rest),
      here = HERE.test(q),
      spatial = SPATIAL.test(q),
      metric = METRIC.test(q),
      rankCue = RANK_CUE.test(q) && !NOT_SHOP.test(q);
    let view = null;
    if (JUST_OPEN.test(q) && !group && !places.length && !gus.length && !spatial && !rankCue && !SIMILAR.test(q)) view = 'open';
    else if (SIMILAR.test(q) && (here || group || this.app.spot.current()?.point)) view = 'similar';
    else if (rankCue && !metric && !spatial) view = 'rank';
    else if (spatial || (!metric && (OPEN_CUE.test(q) || (group && HOW.test(q))) && (places.length || here || group))) view = 'analyze';
    if (!view) return null;
    const notes = [],
      r = plain.match(RADIUS);
    let radius = r ? Number(r[1]) * (/^(?:k|킬|키)/i.test(r[2]) ? 1000 : 1) : null;
    if (radius != null) {
      const fixed = Math.max(100, Math.min(1500, Math.round(radius / 50) * 50));
      if (fixed !== radius) notes.push(`반경은 100m~1.5km 안에서 50m 단위로 보므로 ${fmtM(fixed)}로 봤습니다.`);
      radius = fixed;
    }
    const c = plain.match(COUNT),
      count = c ? Number(c[2] || KOR_NUM[c[1]] || c[1]) : null;
    // "대연동"처럼 숫자 동을 줄여 말하면 그 이름으로 시작하는 동네를 고르게 한다
    let ambiguous = null;
    if (!places.length && !here) {
      const m = plain.match(/([가-힣]{2,4})동(?=$|[\s,.?!]|에|은|는|이|의|쪽|근처|으로|로|엔)/),
        list = m ? this.app.units.sources.dong.records.filter(d => new RegExp(`^${m[1]}\\d+(?:·\\d+)?동$`).test(d.name)) : [];
      if (list.length === 1) places.push({ kind: 'dong', id: list[0].id, name: list[0].name, district: list[0].district, said: m[0] });
      else if (list.length) ambiguous = { alias: m[0], candidates: list };
    }
    const place = places[0] || null;
    if (place?.alias && PLACE_DONGS[place.alias]?.length > 1) notes.push(`${josa(place.alias, '은', '는')} ${josa(place.name, '으로', '로')} 봤습니다.`);
    return {
      view, group, place, here, ambiguous, notes, text: q,
      gu: gus.length ? gus[0].name : /부산\s*전체|부산\s*(?:에서|에|의)?\s/.test(q) ? '' : null,
      radius, mode: WALK.test(q) ? 'walk' : null,
      limit: count && count >= 1 ? Math.min(10, count) : null,
    };
  }
  /** SpotPanel.run 이 돌려준 값으로 채팅 답 문장을 만든다. 숫자는 그 값을 그대로 옮긴다(모델이 쓰지 않음). */
  say(out, spot = {}) {
    if (!out || out.error) return `'이 자리 어때요?' 결과를 받지 못했습니다. ${out?.message || '화면이 닫혔거나 다른 조작으로 바뀌었습니다.'}`;
    if (out.view === 'open') return "'이 자리 어때요?' 화면을 열었습니다. 지도에서 자리를 누르거나 업종·범위를 골라 보세요.";
    const n = v => Number(v).toLocaleString('ko-KR');
    // 채팅 말풍선은 줄바꿈을 그대로 보이므로(white-space:pre-wrap) 머리·판정·좋은 점·후보마다 줄을 나눈다.
    if (out.view === 'rank') {
      const head = `${out.gu || '부산 전체'} ${out.group} 추천 순위(동네마다 가게가 가장 많이 모인 곳, 반경 ${fmtM(out.radius)}·직선)`;
      if (!out.rows.length) return `${head}: 판정할 수 있는 동네가 없습니다.`;
      return `${head}\n${out.rows.map((r, i) => `${i + 1}. ${r.name}${out.gu ? '' : `(${r.district})`} ${r.grade} ${r.score}점`).join('\n')}`;
    }
    if (out.view === 'similar') {
      const head = `${out.dong} 자리(반경 ${fmtM(out.radius)})와 주변 환경이 비슷하고 ${josa(out.group, '이', '가')} 더 적은 곳`;
      if (!out.items.length) return `${head}을 찾지 못했습니다.`;
      return `${head}\n${out.items.map((it, i) => `${i + 1}. ${it.district} ${it.name}(비슷함 ${it.similarity}%, 같은 업종 ${n(it.same)}곳)`).join('\n')}\n추천이 아니라 비교해 볼 후보입니다.`;
    }
    const where = spot.place && spot.place !== out.dong ? `${spot.place}(${out.dong})` : out.dong,
      head = `${where} · ${out.group} · 반경 ${fmtM(out.radius)}(${out.mode === 'walk' ? '보행' : '직선'})`,
      body = out.hold
        ? ['판정 보류(네 요인 중 둘 이상을 매기지 못함).']
        : [
            `${out.grade} ${out.score}점/${out.max}점.`,
            out.good.length ? `좋은 점: ${out.good.join(' · ')}.` : '',
            out.bad.length ? `걸리는 점: ${out.bad.join(' · ')}.` : '',
            out.capped ? "점수는 추천 구간이지만 같은 업종이 매우 많아 '보통'까지만 매깁니다." : '',
          ];
    return [head, ...body, `반경 안 같은 업종 ${n(out.same)}곳.`, out.modeNote || ''].filter(Boolean).join('\n');
  }

  // 되물은 뒤 짧게 답한 말("카페", "대연3동")은 앞 질문에 붙여 다시 읽는다.
  // 한 질문을 여러 곳(기본 검색·바로 처리·계획 교정)이 차례로 불러도 같은 답이 나오게 붙인 결과를 기억해 둔다.
  #resume(q) {
    const A = this.#ask;
    if (!A) return q;
    if (A.answer === q) return A.joined;
    if (A.answer == null && q !== A.text && this.#isAnswer(q, A.missing)) {
      A.answer = q;
      A.joined = `${q} ${A.text}`;
      return A.joined;
    }
    if (q !== A.text) this.#ask = null;
    return q;
  }
  // 되물음에 대한 짧은 답인지: 다른 요청 낱말 없이 업종(또는 자리) 이름만 있는 말
  #isAnswer(q, missing) {
    if (q.length > 20 || [EXPLAIN, SPATIAL, OPEN_CUE, RANK_CUE, METRIC, SIMILAR].some(re => re.test(q))) return false;
    const k = key(q);
    return missing === 'group' ? !!this.#groupIn(k) : this.#lexicon().some(([w, v]) => v.kind !== 'gu' && k.includes(w));
  }
  // 읽은 내용 → 질문 창 계획(동작 type 'spot' 하나) 또는 되묻기
  #plan(I, q) {
    const S = this.app.spot,
      A = this.app.spotAnalyzer,
      cur = S.current(),
      notes = [...I.notes];
    if (I.view === 'open') return this.#go({ view: 'open' }, "'이 자리 어때요?' 화면을 엽니다.", {}, notes);
    // 업종: 말한 업종 → (추천 순위가 아니면) 열려 있는 화면의 업종 → 되묻기
    const group = I.group?.key || (I.view !== 'rank' && cur?.group) || null;
    if (!group) return this.#askGroup(q);
    const label = A.item(group)?.label || group;
    if (I.view === 'rank') {
      const gu = I.gu ?? I.place?.district ?? (I.here ? cur?.gu : null) ?? '',
        radius = I.radius || 500;
      if (I.gu == null && I.place) notes.push(`${josa(I.place.alias || I.place.name, '이', '가')} 있는 ${gu} 안에서 순위를 셉니다.`);
      notes.push(CAUTION);
      return this.#go(
        { view: 'rank', gu, group, radius, limit: I.limit || 5 },
        `'이 자리 어때요?'에서 ${gu || '부산 전체'} ${label} 추천 순위를 계산합니다(동네마다 가게가 가장 많이 모인 곳을 반경 ${fmtM(radius)}·직선으로 분석).`,
        { view: 'rank', group: label },
        notes,
      );
    }
    // 자리: 말한 곳 → 여기(분석 중인 자리 → 고른 동네 → 지도 화면에서 고른 곳) → 되묻기
    if (!I.place && I.ambiguous) return this.#askPlace(q, I.ambiguous);
    const at = I.place || (I.view === 'similar' && cur?.point ? null : this.#here(cur));
    if (!at && !(I.view === 'similar' && cur?.point)) return this.#askPlace(q);
    const where = !at
        ? '지금 분석 중인 자리'
        : at.kind === 'point'
          ? `지금 분석 중인 자리(${at.name})`
          : at.kind === 'dong'
            ? `${at.alias ? `${at.alias}(${at.name})` : at.name}의 가게가 가장 많이 모인 곳`
            : at.name,
      spot = { view: I.view, group: label, place: at && at.kind !== 'point' ? at.alias || at.name : '' },
      action = { view: I.view, group, ...(at?.kind === 'dong' ? { dong: at.id } : at ? { lng: at.lng, lat: at.lat } : {}) };
    if (I.view === 'similar') {
      if (I.radius) action.radius = I.radius;
      if (I.mode) action.mode = I.mode;
      return this.#go(action, `'이 자리 어때요?'에서 ${josa(where, '과', '와')} 비슷하고 ${josa(label, '이', '가')} 더 적은 곳을 찾습니다.`, spot, notes);
    }
    Object.assign(action, { radius: I.radius || 500, mode: I.mode || 'line' });
    notes.push(CAUTION);
    return this.#go(
      action,
      `'이 자리 어때요?'에서 ${where}에 ${josa(label, '을', '를')} 낸다고 보고 분석합니다(반경 ${fmtM(action.radius)}, ${action.mode === 'walk' ? '보행' : '직선'}).`,
      spot,
      notes,
    );
  }
  // 바로 적용하는 계획 하나
  #go(action, message, spot, notes) {
    return { status: 'completed', message, actions: [{ type: 'spot', ...action }], auto: true, spot, assumptions: notes };
  }
  // '여기': 분석 중인 자리 → '이 자리 어때요?'에서 고른 동네 → 지도 화면에서 고른 동네·상권
  #here(cur) {
    const U = this.app.units.sources,
      dong = id => {
        const r = U.dong.records.find(x => x.id === id);
        return r && { kind: 'dong', id: r.id, name: r.name, district: r.district };
      };
    if (cur?.point) return { kind: 'point', name: cur.dongName || '지금 자리', ...cur.point };
    if (cur?.dong) return dong(cur.dong);
    const s = this.state;
    if (s.selected == null) return null;
    if (s.unit === 'dong') return dong(s.selected);
    const h = U.hotplace.records.find(x => x.id === s.selected);
    return h && Number.isFinite(h.lon) ? { kind: 'hotplace', id: h.id, name: h.name, district: h.district, lng: h.lon, lat: h.lat } : null;
  }
  #askGroup(q) {
    const picks = GROUP_PICKS.map(k => this.app.spotAnalyzer.item(k)).filter(Boolean);
    this.#ask = { text: q, missing: 'group' };
    return {
      status: 'needs_clarification',
      message: `어떤 업종으로 볼까요? 아래에서 고르거나 업종 이름(예: ${picks.slice(0, 3).map(i => i.label).join(', ')})을 적어 주세요.`,
      actions: [],
      auto: false,
      missing: 'spot_group',
      candidates: picks.map(i => ({ id: i.key, name: i.label })),
      alias: GROUP_SLOT,
      question: `${GROUP_SLOT} ${q}`,
      standalone: true,
    };
  }
  #askPlace(q, amb = null) {
    this.#ask = { text: q, missing: 'place' };
    return {
      status: 'needs_clarification',
      message: amb
        ? `'${amb.alias}'을(를) 어느 동네로 볼까요?`
        : "어느 자리를 볼까요? 동네 이름(예: 대연3동), 부르는 이름(예: 서면, 경성대), 역 출구(예: 서면역7번 출구)로 적어 주세요. '이 자리 어때요?' 화면 지도에서 눌러도 됩니다.",
      actions: [],
      auto: false,
      missing: 'spot_place',
      candidates: amb ? amb.candidates.map(r => ({ id: r.id, name: r.name })) : [],
      alias: amb ? amb.alias : PLACE_SLOT,
      question: amb ? q : `${PLACE_SLOT} ${q}`,
      standalone: true,
    };
  }
  // 지명 사전: 주요상권(역 출구 등) · 행정동 · 부르는 이름(PLACE_DONGS, 동이 둘이면 첫 동) · 구·군. 긴 이름부터 찾는다.
  #lexicon() {
    if (this.#words) return this.#words;
    const U = this.app.units.sources,
      byName = new Map(U.dong.records.map(r => [r.name, r])),
      dong = (r, said, alias = null) => ({ kind: 'dong', id: r.id, name: r.name, district: r.district, said, alias });
    this.#words = [
      ...U.hotplace.records.filter(r => Number.isFinite(r.lon) && Number.isFinite(r.lat)).map(r => [key(r.name), { kind: 'hotplace', id: r.id, name: r.name, district: r.district, lng: r.lon, lat: r.lat, said: r.name }]),
      ...U.dong.records.map(r => [key(r.name), dong(r, r.name)]),
      ...Object.entries(PLACE_DONGS)
        .map(([alias, names]) => {
          const r = names.map(n => byName.get(n)).find(Boolean);
          return r && [key(alias), dong(r, alias, alias)];
        })
        .filter(Boolean),
      ...this.app.spotMap.districts().map(g => [key(g), { kind: 'gu', name: g, said: g }]),
    ]
      .filter(([k]) => k.length >= 2)
      .sort((a, b) => b[0].length - a[0].length);
    return this.#words;
  }
  // 업종 묶음 찾기(낱말표와 묶음 이름). 없으면 null.
  #groupIn(text) {
    const A = this.app.spotAnalyzer;
    if (!this.#groupWords) {
      const words = Object.entries(GROUP_WORDS).flatMap(([k, list]) => list.map(w => [clean(w), k]));
      for (const g of A.groups()) for (const it of g.items) words.push([clean(it.label.replace(/\(.*\)/, '')), it.key]);
      this.#groupWords = words.sort((a, b) => b[0].length - a[0].length);
    }
    for (const [w, k] of this.#groupWords) if (text.includes(w) && A.item(k)) return A.item(k);
    return null;
  }
}
