const groups = [
  {
    id: 'food',
    label: '음식',
  },
  {
    id: 'retail',
    label: '소매',
  },
  {
    id: 'service',
    label: '서비스',
  },
  {
    id: 'leisure',
    label: '오락',
  },
  {
    id: 'education',
    label: '교육',
  },
  {
    id: 'lodging',
    label: '숙박',
  },
];

const largeGroup = {
  음식: 'food',
  소매: 'retail',
  '예술·스포츠': 'leisure',
  교육: 'education',
  숙박: 'lodging',
};

const icons = {
  all: '<circle cx="12" cy="12" r="9"/><path d="M7 15l2-6 2 6m-3.3-2h2.6M13 9v6h4"/>',
  food: '<path d="M5 3v6m3-6v6M2 3v6c0 2 6 2 6 0M5 11v10M17 3c-4 3-4 10 0 10h2V3h-2Zm2 10v8"/>',
  retail: '<path d="M4 8h16l1 13H3L4 8Zm4 0V6a4 4 0 0 1 8 0v2"/>',
  service: '<path d="M20 4H4a1 1 0 0 0-1 1v15l5-4h12a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1Z"/><path d="M7 8h10M7 12h6"/>',
  leisure:
    '<path d="M7 7h10c2 0 3 2 4 9s-3 4-5 0H8c-2 4-6 7-5 0S5 7 7 7Z"/><path d="M7 10v5m-2.5-2.5h5M16 11h.1M18 14h.1"/>',
  education: '<path d="M12 6C8 3 5 3 2 4v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-3-1-6-1-10 2Zm0 0v15"/>',
  lodging: '<path d="M3 11V5m0 12v4m18-4v4M3 17h18v-5a2 2 0 0 0-2-2h-8v7M3 11h8M5 7h3v4H5V7Z"/>',
  detail: '<path d="M12 4v16M4 12h16"/>',
};

const escape = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    char =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[char],
  );

const icon = id => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[id]}</svg>`;

function buildCatalog(industries) {
  const seen = new Set();
  const rows = industries.filter(row => row.code && !seen.has(row.code) && seen.add(row.code));
  return groups.map(group => ({
    ...group,
    rows: rows.filter(row => (largeGroup[row.large_name] || 'service') === group.id),
  }));
}

/** 업종 고르기 버튼 묶음. 업종 코드는 원자료 소분류를 그대로 두고 화면에서만 여섯 묶음으로 안내한다. */
export class IndustryPicker {
  #serial = 0;
  mount({ host, industries, onSelect }) {
    if (!host || !Array.isArray(industries)) throw new TypeError('업종 목록과 표시할 요소가 필요합니다.');
    const catalog = buildCatalog(industries);
    const allCodes = catalog.flatMap(group => group.rows.map(row => row.code));
    const uid = `industry-picker-${++this.#serial}`;
    let current = {
      kind: 'all',
      id: 'all',
      label: '전체 업종',
      codes: [...allCodes],
    };
    let opener = null;
    let destroyed = false;
    const selectedGroups = new Set();
    const root = document.createElement('div');
    root.className = 'industry-picker';
    root.innerHTML = `<div class="industry-shortcuts" role="group" aria-label="업종 선택">${[
      {
        id: 'all',
        label: '전체 업종',
      },
      ...groups,
      {
        id: 'detail',
        label: '세부 업종',
      },
    ]
      .map(
        group =>
          `<button type="button" class="industry-shortcut" data-industry-group="${group.id}" ${group.id === 'detail' ? 'aria-haspopup="dialog"' : 'aria-pressed="false"'}>${icon(group.id)}<span>${group.label}</span></button>`,
      )
      .join('')}</div><p class="industry-selection" hidden></p>`;
    host.append(root);
    const dialog = document.createElement('dialog');
    dialog.className = 'industry-dialog';
    dialog.setAttribute('aria-labelledby', `${uid}-title`);
    dialog.innerHTML = `<header class="industry-dialog-header"><h2 id="${uid}-title">업종 필터</h2><button type="button" class="industry-close" aria-label="업종 필터 닫기">×</button></header><div class="industry-search-wrap"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 5 5"/></svg><input class="industry-search" type="search" placeholder="업종 검색" aria-label="업종 검색" autocomplete="off"></div><div class="industry-options"></div>`;
    document.body.append(dialog);
    const options = dialog.querySelector('.industry-options');
    const search = dialog.querySelector('.industry-search');
    const radioName = `${uid}-choice`;
    function choice(kind, id, label, codes) {
      return {
        kind,
        id,
        label,
        codes: [...codes],
      };
    }
    function selected(kind, id) {
      return current.kind === kind && current.id === id;
    }
    function renderSelection() {
      root.querySelectorAll('[data-industry-group]').forEach(button => {
        const id = button.dataset.industryGroup;
        const active = id === 'detail' ? current.kind === 'detail' : current.id === id;
        button.classList.toggle('industry-active', active);
        if (id !== 'detail') button.setAttribute('aria-pressed', String(active));
      });
      const summary = root.querySelector('.industry-selection');
      summary.hidden = current.kind !== 'detail';
      summary.textContent = current.kind === 'detail' ? current.label : '';
    }
    function radio(kind, id, label) {
      return `<label class="industry-radio"><input type="radio" name="${radioName}" data-kind="${kind}" value="${escape(id)}" ${selected(kind, id) ? 'checked' : ''}><span>${escape(label)}</span></label>`;
    }
    function renderOptions() {
      const term = search.value.trim().toLocaleLowerCase('ko');
      let total = 0;
      const sections = catalog
        .map(group => {
          const groupMatch = group.label.toLocaleLowerCase('ko').includes(term);
          const rows = group.rows.filter(
            row =>
              groupMatch || `${row.name} ${row.medium_name} ${row.large_name}`.toLocaleLowerCase('ko').includes(term),
          );
          if (!rows.length) return '';
          total += rows.length;
          const open = Boolean(term) || selectedGroups.has(group.id);
          const mediums = new Map();
          rows.forEach(row => {
            const key = row.medium_code || row.large_code;
            if (!mediums.has(key))
              mediums.set(key, {
                label: row.medium_name || row.large_name,
                rows: [],
              });
            mediums.get(key).rows.push(row);
          });
          return `<section class="industry-group"><div class="industry-group-header">${radio('group', group.id, group.label)}<button class="industry-expand" type="button" data-expand="${group.id}" aria-expanded="${open}" aria-controls="${uid}-${group.id}"><span>${open ? '접기' : '세부 업종'}</span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 7 5 5 5-5"/></svg></button></div><div class="industry-group-items" id="${uid}-${group.id}" ${open ? '' : 'hidden'}>${[
            ...mediums.values(),
          ]
            .sort((a, b) => a.label.localeCompare(b.label, 'ko'))
            .map(
              medium =>
                `<section class="industry-medium"><h3>${escape(medium.label)}</h3>${medium.rows
                  .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
                  .map(row => radio('detail', row.code, row.name))
                  .join('')}</section>`,
            )
            .join('')}</div></section>`;
        })
        .join('');
      options.innerHTML = `${!term || '전체 업종'.includes(term) ? `<div class="industry-all">${radio('all', 'all', '전체 업종')}<span class="industry-default">기본</span></div>` : ''}${sections}${!total ? '<p class="industry-empty" role="status">검색한 업종이 없습니다.</p>' : ''}`;
    }
    function close() {
      if (dialog.open) dialog.close();
    }
    function choose(kind, id) {
      if (kind === 'all') current = choice('all', 'all', '전체 업종', allCodes);
      else if (kind === 'group') {
        const group = catalog.find(item => item.id === id);
        if (!group) return;
        current = choice(
          'group',
          id,
          group.label,
          group.rows.map(row => row.code),
        );
      } else {
        const row = catalog.flatMap(group => group.rows).find(item => item.code === id);
        if (!row) return;
        current = choice('detail', id, row.name, [row.code]);
      }
      renderSelection();
      close();
      if (typeof onSelect === 'function')
        onSelect({
          ...current,
          codes: [...current.codes],
        });
    }
    root.addEventListener('click', event => {
      const button = event.target.closest('[data-industry-group]');
      if (!button) return;
      const id = button.dataset.industryGroup;
      if (id !== 'detail') return choose(id === 'all' ? 'all' : 'group', id);
      opener = button;
      search.value = '';
      selectedGroups.clear();
      const group = catalog.find(item => current.id === item.id || item.rows.some(row => row.code === current.id));
      if (group) selectedGroups.add(group.id);
      renderOptions();
      dialog.showModal();
      search.focus();
    });
    search.addEventListener('input', renderOptions);
    dialog.querySelector('.industry-close').addEventListener('click', close);
    dialog.addEventListener('close', () => {
      if (!destroyed && opener?.isConnected) opener.focus();
    });
    options.addEventListener('change', event => {
      const input = event.target.closest('input[data-kind]');
      if (input) choose(input.dataset.kind, input.value);
    });
    options.addEventListener('click', event => {
      const button = event.target.closest('[data-expand]');
      if (!button) return;
      const id = button.dataset.expand;
      const panel = document.getElementById(`${uid}-${id}`);
      const open = button.getAttribute('aria-expanded') !== 'true';
      if (open) selectedGroups.add(id);
      else selectedGroups.delete(id);
      button.setAttribute('aria-expanded', String(open));
      button.querySelector('span').textContent = open ? '접기' : '세부 업종';
      panel.hidden = !open;
    });
    renderSelection();
    return {
      setSelection(selection) {
        if (destroyed || !selection) return;
        current = {
          ...selection,
          codes: [...(selection.codes || [])],
        };
        renderSelection();
        if (dialog.open) renderOptions();
      },
      destroy() {
        destroyed = true;
        close();
        root.remove();
        dialog.remove();
      },
    };
  }
}
