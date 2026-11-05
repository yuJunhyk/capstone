const point = p => Number.isFinite(p?.lon) && Number.isFinite(p?.lat) && Math.abs(p.lon) <= 180 && Math.abs(p.lat) <= 90;
const month = value => {
  const m = String(value || '').match(/^(\d{4})[.-](\d{1,2})$/);
  return m && +m[2] >= 1 && +m[2] <= 12 ? m[1] + '-' + m[2].padStart(2, '0') : null;
};
const distance = (a, b) => {
  const rad = x => x * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
};

/** 주요상권 단일 리포트의 동일 업종·기준월 비교. 원본 자료와 행정동 계산을 수정하지 않는다. */
export class HotplaceComparison {
  static build(places, id, code, metrics, industry) {
    const selected = places.find(p => p.id === id);
    if (!selected) return null;
    const snapshot = p => {
      const source = code ? p.industries?.find(row => row.code === code) : p.values;
      return Object.fromEntries(['sales', 'shops'].map(key => [key, {
        value: Number.isFinite(source?.[key]) && source[key] >= 0 ? source[key] : null,
        period: code ? source?.period ?? null : metrics.find(m => m.key === key)?.period ?? null,
      }]));
    };
    const current = snapshot(selected);
    const row = (p, km, isCurrent = false) => ({
      id: p.id, name: p.name, distanceKm: km, isCurrent,
      location: point(p) ? [p.lon, p.lat] : null,
      metrics: Object.fromEntries(Object.entries(snapshot(p)).map(([key, item]) => {
        const validMonth = month(item.period), reference = month(current[key].period);
        const status = !validMonth || !reference ? '기준월 미제공' : validMonth !== reference ? '기준월 다름' : item.value === null ? '미제공' : '확인';
        return [key, { ...item, value: status === '확인' ? item.value : null, status }];
      })),
    });
    const neighbors = point(selected) ? places.filter(p => p.id !== id && point(p))
      .map(p => ({ p, km: distance(selected, p) }))
      .sort((a, b) => a.km - b.km || String(a.p.id).localeCompare(String(b.p.id)))
      .slice(0, 5).map(({ p, km }) => row(p, km)) : [];
    return {
      industry, code, coordinateAvailable: point(selected),
      excludedCoordinates: places.filter(p => p.id !== id && !point(p)).length,
      rows: [row(selected, 0, true), ...neighbors],
    };
  }
}
