import { $ } from '../core/dom.js';
import { Component } from '../core/Component.js';

/** 행정동 화면의 업종 선택을 지표에 잇는다(점포 지표가 고른 업종의 점포 수로 바뀐다). */
export class IndustryExplorer extends Component {
  #picker = null;
  #box;
  #host;
  constructor(app) {
    super(app);
    this.#box = document.createElement('div');
    this.#box.className = 'only-dong industry-box';
    this.#box.innerHTML =
      '<div class="industry-heading"><strong>업종</strong><span id="industrySelected">전체 업종</span></div><div id="industryPicker"></div><p id="industryScopeHint" class="period">업종을 고르면 점포 지표가 그 업종 점포 수로 바뀝니다</p>';
    $('hotIndustry').after(this.#box);
    this.#host = $('industryPicker');
    window.addEventListener('commercial-context-ready', (...args) => this.#setup(...args));
    for (const name of ['chat-state-change', 'unit-change'])
      window.addEventListener(name, (...args) => this.#sync(...args));
    this.#setup();
  }
  #selectionFor(choice) {
    if (choice.startsWith('grp:')) {
      const group = this.app.context.data.groups[choice.slice(4)];
      if (group)
        return {
          kind: 'group',
          id: choice.slice(4),
          label: group.label,
          codes: group.codes,
        };
    }
    if (choice.startsWith('csv:')) {
      const item = this.app.context.data.industries.find(i => i.code === choice.slice(4));
      if (item)
        return {
          kind: 'detail',
          id: item.code,
          label: item.name,
          codes: [item.code],
        };
    }
    return {
      kind: 'all',
      id: 'all',
      label: '전체 업종',
      codes: [],
    };
  }
  // 질문 창이 업종을 바꾸거나 단위가 바뀌었을 때도 버튼 표시를 맞춘다.
  #sync() {
    if (!this.#picker || !this.app.context.data || this.state.unit !== 'dong') return;
    const selection = this.#selectionFor(this.app.context.industryChoice);
    this.#picker.setSelection(selection);
    $('industrySelected').textContent = selection.label;
  }
  #setup() {
    if (this.#picker || !this.app.context.data || !this.app.industryPicker) return;
    this.#picker = this.app.industryPicker.mount({
      host: this.#host,
      industries: this.app.context.data.industries,
      onSelect: next => {
        $('industrySelected').textContent = next.label;
        this.app.context.applyIndustry(
          next.kind === 'all' ? 'all' : next.kind === 'group' ? 'grp:' + next.id : 'csv:' + next.id,
        );
        if (next.kind !== 'all' && this.state.metric !== 'shops') this.app.sidebar.changeMetric('shops');
      },
    });
    this.#sync();
  }
}
