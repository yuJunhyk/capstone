const chevron =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>';

/** 원래 select 의 값·change 계약을 그대로 두고 모양만 바꾼 공통 선택 메뉴. */
export class SelectMenu {
  #fields = new Map();
  #opened = null;
  #serial = 0;
  constructor() {
    if (document.readyState === 'complete') this.#start();
    else
      document.addEventListener('DOMContentLoaded', (...args) => this.#start(...args), {
        once: true,
      });
  }
  #close(restore = false) {
    if (!this.#opened) return;
    const { field, popup } = this.#opened;
    this.#opened = null;
    popup.remove();
    field.button.setAttribute('aria-expanded', 'false');
    field.button.removeAttribute('aria-activedescendant');
    field.button.removeAttribute('aria-controls');
    if (restore) field.button.focus();
  }
  #sync(field) {
    const { select, button, value } = field,
      text = select.selectedOptions[0]?.textContent || '선택';
    if (value.textContent !== text) value.textContent = text;
    if (button.disabled !== select.disabled) button.disabled = select.disabled;
    if (this.#opened?.field === field && select.disabled) this.#close();
  }
  #enhance(select) {
    if (this.#fields.has(select) || select.hidden || select.id === 'place' || select.id === 'metric') return;
    const label = [...select.labels].map(x => x.textContent.trim()).join(' ') || '항목 선택';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'select-trigger';
    button.id = select.id + 'Control';
    button.setAttribute('role', 'combobox');
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    button.innerHTML = '<span class="select-value"></span>' + chevron;
    select.classList.add('native-select');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    select.after(button);
    const field = {
      select,
      button,
      label,
      value: button.querySelector('.select-value'),
    };
    this.#fields.set(select, field);
    this.#sync(field);
    for (const labelNode of select.labels)
      labelNode.addEventListener('click', event => {
        event.preventDefault();
        button.focus();
      });
    button.onclick = () => (this.#opened?.field === field ? this.#close(true) : this.#open(field));
    button.onkeydown = event => {
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        this.#open(field, event.key);
      }
    };
  }
  #open(field, key) {
    const self = this;
    if (field.select.disabled) return;
    this.#close();
    this.#sync(field);
    const popup = document.createElement('div');
    popup.className = 'select-menu';
    const list = document.createElement('div');
    list.className = 'select-options';
    list.id = 'selectOptions' + ++this.#serial;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', field.label);
    list.tabIndex = -1;
    const options = [...field.select.options].map(option => ({
      option,
      group: option.parentElement.tagName === 'OPTGROUP' ? option.parentElement.label : '',
      disabled: option.disabled || option.parentElement.disabled,
    }));
    const searchable = options.length > 10;
    let search,
      visible = [],
      active = -1;
    if (searchable) {
      search = document.createElement('input');
      search.type = 'text';
      search.className = 'select-search';
      search.placeholder = '검색어 입력';
      search.setAttribute('aria-label', field.label + ' 검색');
      search.setAttribute('role', 'combobox');
      search.setAttribute('aria-autocomplete', 'list');
      search.setAttribute('aria-expanded', 'true');
      search.setAttribute('aria-controls', list.id);
      popup.append(search);
    }
    popup.append(list);
    document.body.append(popup);
    this.#opened = {
      field,
      popup,
    };
    field.button.setAttribute('aria-expanded', 'true');
    field.button.setAttribute('aria-controls', list.id);
    const focusHost = search || list;
    function highlight(index) {
      active = index;
      visible.forEach((entry, i) => entry.node.classList.toggle('is-active', i === active));
      const entry = visible[active];
      if (entry) {
        focusHost.setAttribute('aria-activedescendant', entry.node.id);
        entry.node.scrollIntoView({
          block: 'nearest',
        });
      } else focusHost.removeAttribute('aria-activedescendant');
    }
    function choose(entry) {
      if (!entry || entry.disabled) return;
      field.select.value = entry.option.value;
      field.select.dispatchEvent(
        new Event('change', {
          bubbles: true,
        }),
      );
      self.#sync(field);
      self.#close(true);
    }
    function draw() {
      list.replaceChildren();
      visible = [];
      let previousGroup = null;
      const query = (search?.value || '').trim().toLocaleLowerCase('ko');
      for (const entry of options) {
        if (query && !entry.option.textContent.toLocaleLowerCase('ko').includes(query)) continue;
        if (entry.group && entry.group !== previousGroup) {
          const heading = document.createElement('div');
          heading.className = 'select-group';
          heading.textContent = entry.group;
          heading.setAttribute('role', 'presentation');
          list.append(heading);
        }
        previousGroup = entry.group;
        const node = document.createElement('div');
        node.className = 'select-option';
        node.id = list.id + '-' + entry.option.index;
        node.setAttribute('role', 'option');
        node.setAttribute('aria-selected', String(entry.option.selected));
        node.setAttribute('aria-disabled', String(!!entry.disabled));
        const text = document.createElement('span');
        text.textContent = entry.option.textContent;
        node.append(text);
        if (entry.option.selected) {
          const check = document.createElement('span');
          check.className = 'select-check';
          check.textContent = '✓';
          check.setAttribute('aria-hidden', 'true');
          node.append(check);
        }
        entry.node = node;
        node.onclick = () => choose(entry);
        list.append(node);
        if (!entry.disabled) visible.push(entry);
      }
      if (!list.childElementCount) {
        const empty = document.createElement('p');
        empty.className = 'select-empty';
        empty.textContent = '검색 결과가 없습니다';
        empty.setAttribute('role', 'status');
        list.append(empty);
      }
      highlight(visible.findIndex(entry => entry.option.selected));
      if (active < 0 && visible.length) highlight(0);
    }
    draw();
    const rect = field.button.getBoundingClientRect(),
      view = window.visualViewport;
    const width = Math.min(Math.max(rect.width, 230), innerWidth - 24),
      bottom = (view?.height || innerHeight) + (view?.offsetTop || 0);
    const below = bottom - rect.bottom - 18,
      above = rect.top - (view?.offsetTop || 0) - 18,
      down = below >= 220 || below >= above;
    const room = Math.max(70, down ? below : above),
      searchHeight = searchable ? 50 : 0;
    list.style.maxHeight = Math.max(40, Math.min(250, room - searchHeight - 14)) + 'px';
    popup.style.width = width + 'px';
    popup.style.left = Math.max(12, Math.min(rect.left, innerWidth - width - 12)) + 'px';
    popup.style.top = (down ? rect.bottom + 6 : Math.max(12, rect.top - popup.offsetHeight - 6)) + 'px';
    if (search) search.oninput = draw;
    popup.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.#close(true);
      } else if (event.key === 'Tab') this.#close(true);
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (visible.length)
          highlight((active + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length);
      } else if (event.key === 'Enter' || (!search && event.key === ' ')) {
        event.preventDefault();
        choose(visible[active]);
      } else if (!search && (event.key === 'Home' || event.key === 'End')) {
        event.preventDefault();
        highlight(event.key === 'Home' ? 0 : visible.length - 1);
      }
    };
    focusHost.focus();
    if (key === 'End') highlight(visible.length - 1);
    else if (key === 'Home') highlight(0);
    else highlight(active);
  }
  #syncAll() {
    document.querySelectorAll('select').forEach((...args) => this.#enhance(...args));
    this.#fields.forEach((...args) => this.#sync(...args));
  }
  #start() {
    this.#syncAll();
    new MutationObserver(records => {
      if (
        records.some(
          record =>
            !record.target.parentElement?.closest('.select-menu,.select-trigger') &&
            !record.target.closest?.('.select-menu,.select-trigger'),
        )
      )
        this.#syncAll();
    }).observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'selected'],
    });
    document.addEventListener('change', () =>
      queueMicrotask(() => this.#fields.forEach((...args) => this.#sync(...args))),
    );
    for (const name of ['map-state-change', 'chat-state-change'])
      window.addEventListener(name, () => queueMicrotask(() => this.#fields.forEach((...args) => this.#sync(...args))));
    document.addEventListener(
      'pointerdown',
      event => {
        if (
          this.#opened &&
          !this.#opened.popup.contains(event.target) &&
          !this.#opened.field.button.contains(event.target)
        )
          this.#close();
      },
      true,
    );
    document.addEventListener(
      'scroll',
      event => {
        if (this.#opened && !this.#opened.popup.contains(event.target)) this.#close();
      },
      true,
    );
    window.addEventListener('resize', () => this.#close());
  }
}
