/** 글꼴에 의존하지 않는 의미 아이콘. 외부 파일·아이콘 폰트 없이 인쇄한다. */
export function reportIcon(label = '') {
  const icons = [
    [/경사|가파른|고도/, '<path d="m3 19 17-14v14H3Zm7-1v-5m5 5V9"/>'],
    [/시간|방문활동/, '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>'],
    [/매출|소득|소비|금액/, '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M6 9v6m12-6v6"/>'],
    [/점포|업종|가게/, '<path d="M4 10v11h16V10M3 10l2-7h14l2 7M3 10h18M9 21v-7h6v7"/>'],
    [/정류장|노선|버스/, '<rect x="5" y="3" width="14" height="16" rx="3"/><path d="M5 11h14M8 19v2m8-2v2M8 15h1m6 0h1"/>'],
    [/역|거리|접근성|경사 미반영/, '<path d="M12 22s8-8 8-14a8 8 0 0 0-16 0c0 6 8 14 8 14Z"/><circle cx="12" cy="8" r="3"/>'],
    [/세대|주거|유형/, '<path d="m2 11 10-8 10 8M5 9v12h14V9M9 21v-7h6v7"/>'],
    [/인구|방문|유동|종사|거주/, '<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v3"/>'],
  ];
  const body = icons.find(([pattern]) => pattern.test(label))?.[1] || '<path d="M4 20V10m8 10V4m8 16v-7M2 20h20"/>';
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + '</svg>';
}
