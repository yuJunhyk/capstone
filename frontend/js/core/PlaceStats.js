const value = (r, key) => r.values[key];

const maximum = values => {
  const a = values.filter(Number.isFinite);
  return a.length ? Math.max(...a) : null;
};

/** 지도·비교표·리포트가 같이 쓰는 계산(정렬·순위·중앙값·리포트 자료). 화면 요소를 건드리지 않는다. */
export class PlaceStats {
  sorted(records, key) {
    return [...records].sort(
      (a, b) =>
        Number(value(a, key) == null) - Number(value(b, key) == null) ||
        value(b, key) - value(a, key) ||
        a.id.localeCompare(b.id),
    );
  }
  rank(records, key, v) {
    return v == null ? null : 1 + records.filter(r => value(r, key) != null && value(r, key) > v).length;
  }
  median(values) {
    const a = values.filter(Number.isFinite).sort((a, b) => a - b),
      n = a.length;
    return n ? (a[Math.floor((n - 1) / 2)] + a[Math.floor(n / 2)]) / 2 : null;
  }
  report(data, ids) {
    return {
      title: data.meta.report_title || '동네 비교 리포트',
      generated_at: new Date().toISOString(),
      source: data.meta.source,
      collected_at: data.meta.collected_at,
      coverage: data.meta.coverage,
      industry: data.meta.industry,
      location: data.meta.location,
      unit: data.meta.unit,
      sample_size: data.records.length,
      extra: data.meta.compare_extra,
      method: data.meta.method || '',
      brand: data.meta.brand,
      source_label: data.meta.source_label,
      radar_keys: data.meta.radar_keys,
      compare_keys: data.meta.compare_keys,
      groups: data.meta.report_groups,
      records: ids
        .map(id => data.records.find(r => r.id === id))
        .filter(Boolean)
        .map(r => ({
          id: r.id,
          name: r.name,
          address: r.address,
          representative_location: [r.lon, r.lat],
          // 주요상권: 역까지 거리·접근성 점수를 낸 상권 경계 안 음식·주점 가게 수
          food_stores: r.food_stores,
          indicators: data.metrics.map(m => ({
            ...m,
            value: value(r, m.key),
            source: m.source || data.meta.source,
            source_display: r.display[m.key],
            rank: this.rank(data.records, m.key, value(r, m.key)),
            sample_median: this.median(data.records.map(x => value(x, m.key))),
            sample_max: maximum(data.records.map(x => value(x, m.key))),
            sample_count: data.records.filter(x => Number.isFinite(value(x, m.key))).length,
          })),
        })),
      limitations: [...(data.meta.limitations || [])],
    };
  }
}
