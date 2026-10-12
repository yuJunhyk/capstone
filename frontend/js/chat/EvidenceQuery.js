const clean = x => String(x).replace(/\s/g, '').toLowerCase();

/** 연령 구조·지표 정의·출처를 읽기 전용으로 찾아 준다. 숫자를 새로 만들지 않는다. */
export class EvidenceQuery {
  status(doc, today) {
    if (doc.kind !== 'support') return '지표·방법';
    if (doc.end && doc.end < today) return '접수기간 종료';
    if (doc.start && doc.start > today) return '접수 시작 전';
    return '공고 기간 내 · 접수 현황 원문 확인';
  }
  evidence(query, docs, today) {
    const terms = query
      .replace(/[?？.,]/g, ' ')
      .split(/\s+/)
      .filter(x => x.length > 1);
    const support = /지원|공고|교육|임차료|마케팅/.test(query);
    return docs
      .filter(d => !support || d.kind === 'support')
      .map(d => {
        const text = d.title + ' ' + d.text;
        return {
          ...d,
          status: this.status(d, today),
          score:
            terms.reduce((n, t) => n + (text.includes(t) ? 2 : 0), 0) +
            (/임차료/.test(query) && /임차료/.test(text) ? 5 : 0) +
            (/마케팅|교육/.test(query) && /교육/.test(text) ? 5 : 0) +
            (support ? 1 : 0),
        };
      })
      .filter(d => d.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
  }
  resolve(query, records) {
    const q = clean(query),
      exact = records.filter(r => q.includes(clean(r.name)));
    if (exact.length)
      return {
        records: exact,
      };
    const candidates = records.filter(r => {
      const alias = r.name.split(/역|우체국|주민센터/)[0];
      return alias.length >= 2 && q.includes(clean(alias));
    });
    const groups = new Map();
    for (const r of candidates) {
      const k = r.name.split(/역|우체국|주민센터/)[0];
      groups.set(k, [...(groups.get(k) || []), r]);
    }
    if ([...groups.values()].some(g => g.length > 1))
      return {
        ambiguous: candidates,
      };
    return {
      records: candidates,
    };
  }
  // 주요상권 화면. 문구와 기준은 prototype 의 조회를 따른다.
  #askPlace(q, { data, context, evidence: corpus, transit }, today) {
    if (/정의|뜻|차이|분모|출처|무엇|뭐야/.test(q)) {
      const docs = this.evidence(
        q.replace(/정의|뜻|차이|출처|무엇|뭐야|알려줘|보여줘|[?？]/g, ' '),
        corpus.documents,
        today,
      );
      return {
        message: docs.length
          ? '저장된 원문 근거입니다.'
          : '저장된 근거에서 일치하는 문서를 찾지 못했습니다. 예: 매출 정의',
        documents: docs,
      };
    }
    if (/승하차|지하철|도시철도/.test(q)) {
      const requested = q.match(/2026\s*(?:년|[-./])\s*(\d{1,2})/),
        months = transit.stations[0].months.map(m => m.period);
      const month = requested ? '2026-' + requested[1].padStart(2, '0') : months.at(-1);
      if (!months.includes(month))
        return {
          message:
            '승하차는 ' + months[0].replace('-', '.') + '~' + months.at(-1).replace('-', '.') + ' 자료만 확보했습니다.',
        };
      const station = transit.stations.filter(t => clean(q).includes(clean(t.name)));
      return station.length
        ? {
            message: month + ' 역번호별 일 평균 이용건수입니다. 상권 유동인구나 고유 방문자 수가 아닙니다.',
            rows: station.map(t => {
              const m = t.months.find(x => x.period === month);
              return {
                name: t.name + ' (' + t.code + ')',
                value: Math.round(m.board.daily_mean + m.alight.daily_mean),
                unit: '건/일',
                period: month.replace('-', '.'),
              };
            }),
            sources: [transit.meta.source_url],
          }
        : {
            message: '역 이름을 함께 입력하세요. 예: 서면역 승하차',
          };
    }
    const resolved = this.resolve(q, data.records);
    if (resolved.ambiguous)
      return {
        message: '이름에 해당하는 상권이 여러 곳입니다. 아래의 정확한 상권명을 넣어 다시 질문하세요.',
        candidates: resolved.ambiguous,
      };
    if (/주민등록|연령|고령|인구/.test(q)) {
      if (!resolved.records.length)
        return {
          message: '주민등록 인구는 정확한 상권명으로 질문하세요. 예: 서면역7번 출구 주민등록 인구',
        };
      return {
        message:
          context.meta.population_period + ' 대표 행정동 전체 주민등록 인구입니다. 상권 경계 내부 인구가 아닙니다.',
        rows: resolved.records.map(r => {
          const p = context.places.find(a => a.id === r.id).population;
          return {
            name: r.name + ' / ' + p.name,
            value: p.values.all.total,
            unit: '명',
          };
        }),
        sources: [context.meta.population_source],
      };
    }
    return {
      message: '지원하는 질문 예: 매출 상위 5곳 / 서면역7번 출구 주민등록 인구 / 서면역 승하차 / 매출 정의',
    };
  }
  ask(query, env, today) {
    const q = query.trim(),
      { data, context, evidence: corpus } = env;
    if (data.meta.unit === 'hotplace')
      return q
        ? this.#askPlace(q, env, today)
        : {
            message: '상권명, 지표 또는 “정의”를 입력하세요.',
          };
    if (!q)
      return {
        message: '동네 이름, 지표 또는 “정의”를 입력하세요.',
      };
    if (/정의|뜻|차이|출처|무엇|뭐야/.test(q)) {
      const docs = this.evidence(
        q.replace(/정의|뜻|차이|출처|무엇|뭐야|알려줘|보여줘|[?？]/g, ' '),
        corpus.documents,
        today,
      );
      return {
        message: docs.length
          ? '자료에 적어 둔 정의와 출처입니다.'
          : '일치하는 지표 정의를 찾지 못했습니다. 예: 보행로 경사 정의',
        documents: docs,
      };
    }
    const resolved = this.resolve(q, data.records);
    if (resolved.ambiguous)
      return {
        message: '이름에 해당하는 동네가 여러 곳입니다. 아래의 정확한 이름을 넣어 다시 질문하세요.',
        candidates: resolved.ambiguous,
      };
    if (/연령|고령|나이/.test(q)) {
      if (!resolved.records.length)
        return {
          message: '연령 구조는 동네 이름과 함께 질문하세요. 예: 남포동 연령',
        };
      const record = resolved.records[0],
        p = context.areas.find(a => a.id === record.id)?.population,
        bands = p?.values?.all?.age_bands || {};
      const value = keys => keys.reduce((n, k) => n + (bands[k] || 0), 0);
      if (!Object.keys(bands).length)
        return {
          message: record.name + '의 연령 구조 자료가 없습니다.',
        };
      const groups = [
        ['19세 이하', ['0~9세', '10~19세']],
        ['20대', ['20~29세']],
        ['30대', ['30~39세']],
        ['40대', ['40~49세']],
        ['50대', ['50~59세']],
        ['60세 이상', ['60~69세', '70~79세', '80~89세', '90~99세', '100세 이상']],
      ];
      return {
        message:
          record.name +
          ' 주민등록 인구의 연령대별 인원입니다. ' +
          p.period.replace('-', '.') +
          ' 기준, 합계 ' +
          p.values.all.total.toLocaleString('ko-KR') +
          '명.',
        rows: groups.map(([name, keys]) => ({
          name: record.name + ' · ' + name,
          value: value(keys),
          unit: '명',
          period: p.period.replace('-', '.'),
        })),
        sources: [context.meta.population_source],
      };
    }
    return {
      message: '지원하는 질문 예: 보행로 경사 상위 5곳 / 남포동 연령 / 보행로 경사 정의',
    };
  }
}
