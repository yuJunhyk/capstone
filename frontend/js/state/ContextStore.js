import { $, esc } from '../core/dom.js';
import { Component } from '../core/Component.js';
import { HotplaceComparison } from '../report/HotplaceComparison.js';

// 기존 질문 창이 기대하는 자리만 채운다. 주요상권 화면의 승하차는 contextData.hotplaces.transit 를 쓴다.
export const industryData = {
  records: [],
  notes: [],
  meta: {},
};

export const transitData = {
  stations: [],
  hours: [],
  meta: {},
};

/** 상세 자료(commercial_context.json·evidence.json)를 읽어 갖고 있고, 업종 선택을 지표에 적용한다. */
export class ContextStore extends Component {
  /* 지도와 같은 패널에서 상세 정보를 묶음으로 연결한다.
     행정동 화면: 사람, 길·교통, 가게, 주요상권, 추이. 주요상권 화면: 업종, 유동인구, 주변 인구, 도시철도, 걸친 동네. */
  original;
  data;
  evidence;
  history;
  industryChoice = 'all';
  constructor(app) {
    super(app);
    this.original = this.app.units.sources[this.state.unit];
  }
  area(id) {
    return this.data?.areas.find(x => x.id === id);
  }
  hotplaces() {
    return this.data?.hotplaces;
  }
  hotplace(id) {
    return this.hotplaces()?.places.find(p => p.id === id);
  }
  // 업종 선택·질문 창이 쓰는 단위별 자료. 주요상권은 places 에 업종별 업소·매출이 들어 있다.
  #unitContext() {
    return this.state.unit === 'hotplace' ? this.hotplaces() : this.data;
  }
  industryName(code) {
    return this.data?.industries.find(i => i.code === code)?.name || '';
  }
  // choice: 'all' | 'csv:<업종 코드>' | 'grp:<업종 묶음>'
  codesOf(choice) {
    return !choice || choice === 'all' || choice.startsWith('sbz:')
      ? null
      : choice.startsWith('csv:')
        ? [choice.slice(4)]
        : this.data.groups[choice.slice(4)]?.codes || [];
  }
  choiceName(choice) {
    return !choice || choice === 'all'
      ? '전체 업종'
      : choice.startsWith('csv:')
        ? this.data.industries.find(i => i.code === choice.slice(4))?.name || '선택 업종'
        : (this.data.groups[choice.slice(4)]?.label || '선택') + ' 업종';
  }
  applyIndustry(choice) {
    if (!this.data) return;
    const next = this.app.commands.dataFor(
      {
        data: this.original,
        context: this.#unitContext(),
      },
      choice,
    );
    this.industryChoice = choice;
    this.app.units.data.records = next.records;
    this.app.units.data.metrics = next.metrics;
    this.app.units.data.meta = next.meta;
    // 주요상권 화면의 업종 목록. 행정동 화면은 commercial-explore.js 의 업종 버튼이 맞춘다.
    if (this.state.unit === 'hotplace') {
      $('industryChoice').value = choice;
      $('industryNote').textContent = choice === 'all' ? '' : '업소·매출: 선택 업종 · 그 외: 지역 공통';
    }
    this.app.render();
    if (this.state.drawer === 'compare') this.app.compare.show();
    this.app.stores.render();
  }
  /* 리포트에 업종 구성과 인구 구조를 붙인다. 질문 창이 확정한 결과는 그 결과의 업종(choice)을 따른다. */
  decorateReport(report, ids, choice = this.industryChoice) {
    if (!this.data) return report;
    if (report.unit === 'hotplace') {
      const H = this.hotplaces(),
        places = ids.map((...args) => this.hotplace(...args)).filter(Boolean),
        code = choice.startsWith('sbz:') ? choice.slice(4) : null;
      const scope = code ? H.industries.find(i => i.code === code)?.name || '선택 업종' : '전체 업종';
      if (ids.length === 1) report.nearbyComparison = HotplaceComparison.build(
        H.places, ids[0], code, this.app.units.sources.hotplace.metrics, scope,
      );
      if (ids.length === 1 && this.history?.schema_version === 1 && Array.isArray(this.history.records) && this.history.sample === !!H.meta.sample) {
        report.industryHistory = (this.history.records || []).filter(row => {
          const current = places[0]?.industries?.find(i => i.code === row.industry_code);
          return row.area_id === ids[0] && (!code || row.industry_code === code) &&
            current?.period === row.current_period && current?.shops === row.current &&
            Number.isInteger(row.current) && row.current >= 0 && Number.isInteger(row.previous) && row.previous >= 0 &&
            /^\d{4}\.\d{2}$/.test(row.current_period) &&
            row.previous_period === (Number(row.current_period.slice(0, 4)) - 1) + row.current_period.slice(4);
        });
      }
      report.composition = places.map(p => ({
        name: p.name,
        total: code ? p.counts[code] || 0 : p.total,
        allTotal: p.total,
        scope,
        rows: Object.entries(p.counts)
          .filter(([c]) => !code || c === code)
          .map(([c, value]) => ({
            name: H.store_industries[c] || c,
            value,
          })),
      }));
      report.populations = structuredClone(places.map(p => p.population));
      report.spanned = places.map(p => ({
        name: p.name,
        dongs: p.dongs.map(d => ({
          name: this.area(d.id)?.name || d.id,
          share: d.share,
          main: d.main,
        })),
      }));

      // 새 단일 상권 리포트가 사용하는 상세 원자료.
      // 화면에 없는 값을 새로 만들지 않고 현재 프로젝트에 이미 들어 있는 자료만 넘긴다.
      const dongSource = this.app.units.sources.dong;
      const dongMetrics = dongSource?.metrics || [];
      const dongRecords = dongSource?.records || [];
      const allVisit = this.data.areas.map(a => a.living?.visit_avg).filter(Number.isFinite);
      const mean = values => {
        const valid = values.filter(Number.isFinite);
        return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
      };
      const median = values => {
        const valid = values.filter(Number.isFinite).sort((a, b) => a - b);
        if (!valid.length) return null;
        const mid = Math.floor(valid.length / 2);
        return valid.length % 2 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
      };

      report.hotplaceDetails = structuredClone(places);
      report.hotplaceMeta = structuredClone(H.meta);
      report.hotplaceVisitPeriod = this.data.living?.period || null;
      report.hotplaceHours = structuredClone(H.hours || []);
      report.hotplaceDays = structuredClone(H.days || []);
      report.mainAreas = places.map(p => {
        const main = p.dongs.find(d => d.main) || p.dongs[0];
        if (!main) return null;
        const area = this.area(main.id);
        const dongRecord = dongRecords.find(x => x.id === main.id);
        const districtPrefix = String(main.id).slice(0, 5);
        const districtAreas = this.data.areas.filter(a => String(a.id).slice(0, 5) === districtPrefix);
        const visit = area?.living?.visit_avg;
        const visitRank = Number.isFinite(visit) ? 1 + allVisit.filter(v => v > visit).length : null;
        const values = Object.fromEntries(
          dongMetrics.map(m => [m.key, dongRecord?.values?.[m.key] ?? null]),
        );
        const ranks = Object.fromEntries(
          dongMetrics.map(m => {
            const value = dongRecord?.values?.[m.key];
            const valid = dongRecords.map(r => r.values?.[m.key]).filter(Number.isFinite);
            const rank = Number.isFinite(value) ? 1 + valid.filter(v => v > value).length : null;
            return [m.key, rank];
          }),
        );
        return {
          id: main.id,
          name: area?.name || main.id,
          share: main.share,
          area: area ? structuredClone(area) : null,
          values,
          ranks,
          sampleCount: dongRecords.length,
          visitRank,
          visitSampleCount: allVisit.length,
          visitBusanAverage: mean(allVisit),
          visitBusanMedian: median(allVisit),
          visitDistrictAverage: mean(districtAreas.map(a => a.living?.visit_avg)),
        };
      });
      // 아래 문구는 prototype 의 리포트 문구 그대로다.
      report.method = '선택한 업종·출처별 관측값으로 순위를 계산. 결측 제외, 공동순위. 인구는 대표 행정동 전체.';
      report.limitations = report.limitations.filter(x => !x.includes('업종별 분석이 아닌'));
      report.limitations.push(
        '확장 주민등록 인구는 ' +
          H.meta.population_period +
          ' 행정동 전체이며 원래 소상공인365 주거인구와 별도 자료입니다.',
      );
      report.sources = {
        store: H.meta.store_source,
        population: H.meta.population_source,
        transit: H.transit.meta.source_url,
      };
      return report;
    }
    const codes = this.codesOf(choice),
      areas = ids.map((...args) => this.area(...args)).filter(Boolean);
    report.composition = areas.map(a => {
      const rows = Object.entries(a.counts)
        .filter(([code]) => !codes || codes.includes(code))
        .map(([code, value]) => ({
          name: this.data.industries.find(i => i.code === code)?.name || code,
          value,
        }));
      return {
        name: a.name,
        total: rows.reduce((n, r) => n + r.value, 0),
        allTotal: a.total,
        scope: this.choiceName(choice),
        rows,
      };
    });
    report.populations = structuredClone(areas.map(a => a.population));
    // 단일 행정동 새 리포트가 쓰는 상세 원자료.
    // 기존 화면에 이미 있는 생활인구·접근성·추이 자료만 넘긴다.
    report.adminAreas = structuredClone(areas);
    report.adminTrend = structuredClone(this.data.trend || {});
    report.adminMeta = structuredClone(this.data.meta || {});
    report.sources = {
      store: this.data.meta.store_source,
      population: this.data.meta.population_source,
    };
    return report;
  }
  async #load() {
    try {
      [this.data, this.evidence, this.history] = await Promise.all([
        ...['commercial_context', 'evidence'].map(async n => {
          const r = await fetch('/data/' + n + '.json');
          if (!r.ok) throw Error(n);
          return r.json();
        }),
        fetch('/data/hotplace-history.json').then(r => r.ok ? r.json() : null).catch(() => null),
      ]);
      const H = this.hotplaces();
      $('industryChoice').innerHTML =
        '<option value="all">전체 업종 · 소상공인365</option>' +
        H.industries.map(i => `<option value="sbz:${i.code}">${esc(i.name)} · 소상공인365</option>`).join('');
      $('industryChoice').disabled = false;
      $('transitStation').innerHTML =
        '<option value="">역 직접 선택</option>' +
        [...H.transit.stations]
          .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
          .map(t => `<option value="${t.code}">${esc(t.name)} (${t.code})</option>`)
          .join('');
      $('transitMonth').innerHTML = H.transit.stations[0].months
        .map(m => `<option value="${m.period}">${m.period}</option>`)
        .join('');
      $('transitMonth').value = H.transit.stations[0].months.at(-1).period;
      this.app.unitSwitcher.status();
      $('trendKind').innerHTML =
        '<option value="pop">주민등록 인구</option>' +
        this.data.trend.spend_kinds.map(k => `<option value="spend:${esc(k)}">주민 소비 · ${esc(k)}</option>`).join('');
      this.applyIndustry(this.industryChoice);
      this.app.info.render();
      window.dispatchEvent(new Event('commercial-context-ready'));
    } catch (error) {
      $('contextLoad').textContent = '상세 정보를 불러오지 못했습니다. 다시 시도하세요.';
      $('retryContext').hidden = false;
    }
  }
  start() {
    $('industryChoice').onchange = () => this.applyIndustry($('industryChoice').value);
    $('retryContext').onclick = () => {
      $('retryContext').hidden = true;
      this.#load();
    };
    this.#load();
  }
}
