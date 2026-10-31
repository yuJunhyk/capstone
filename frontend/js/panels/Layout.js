import { $ } from '../core/dom.js';
import { Component } from '../core/Component.js';

const viewTabs = [
  ['detailOpen', 'detail'],
  ['compareOpen', 'compare'],
  ['analysisOpen', 'analysis'],
];

// 서랍이 실제로 보이는지. 좁은 화면에서 패널을 접었거나 질문 창이 가리면 보이지 않는다(넓은 화면은 접어도 서랍이 보인다).
const drawerShown = () => {
  const style = getComputedStyle($('drawer'));
  return !$('drawer').hidden && style.display !== 'none' && style.visibility !== 'hidden';
};

/** 화면 배치: 서랍(정보·비교) 열고 닫기, 분석 화면 전환, 왼쪽 패널 접기, 탭 막대 자리, 화면 읽기 알림. */
export class Layout extends Component {
  // 선택 알림, 지도 빈 곳 누르기에 쓰는 값.
  #selectionKey = '';
  #noteTimer = 0;
  signalMapChange() {
    window.dispatchEvent(new Event('map-state-change'));
  }
  // 서랍(동네 정보·비교)을 열고 닫는다. 서랍을 열면 왼쪽 패널은 기본 내용으로 돌아온다.
  // 넓은 화면에서는 지도를 넓게 쓰려고 서랍이 왼쪽 패널 자리에 대신 들어오고, 머리줄의 ‹ 로 패널로 돌아간다(× 대신).
  openDrawer(kind) {
    this.signalMapChange();
    this.state.drawer = kind;
    if (kind) this.state.panel = null;
    $('workspace').classList.toggle('has-drawer', !!kind);
    $('workspace').classList.toggle('compare-mode', kind === 'compare');
    $('drawer').hidden = !kind;
    $('inspectorBody').hidden = kind !== 'detail';
    $('comparison').hidden = kind !== 'compare';
    $('drawerTitle').textContent = this.app.units.word() + (kind === 'compare' ? ' 비교' : ' 정보');
    $('drawerEyebrow').textContent = kind === 'compare' ? '후보별 지표' : '선택한 ' + this.app.units.word();
    // 왼쪽 패널 내용을 s.panel 에 맞춘다. 질문 창이 s 를 되돌린 뒤에도 이 길로 맞춰진다.
    const analysis = this.state.panel === 'analysis';
    $('controlsBody').hidden = analysis;
    $('analysisPanel').hidden = !analysis;
    if (analysis) {
      $('settings').hidden = true;
      $('settingsOpen').setAttribute('aria-expanded', 'false');
    }
    // 위쪽 탭 막대의 선택 표시를 화면과 맞춘다. 열린 화면이 없으면 첫 탭이 키보드 진입점이 된다.
    for (const [id, name] of viewTabs) {
      const on = name === 'analysis' ? analysis : kind === name;
      $(id).setAttribute('aria-selected', String(on));
      $(id).setAttribute('aria-expanded', String(on));
      $(id).tabIndex = on || (!kind && !analysis && name === 'detail') ? 0 : -1;
    }
    this.#syncDrawerOver();
    if (kind) this.setCollapsed(false);
    this.#placeTabs();
    if (this.app.mapView.ready) this.app.mapView.map.triggerRepaint();
  }
  // 분석 기능은 서랍이 아니라 왼쪽 패널의 내용을 바꿔서 보여 준다. 열려 있던 서랍은 닫는다.
  #openAnalysis(on) {
    this.state.panel = on ? 'analysis' : null;
    this.openDrawer(on ? null : this.state.drawer);
    if (on) {
      this.setCollapsed(false);
      $('analysisPanel').scrollTop = 0;
    }
  }
  // 서랍이 왼쪽 패널 자리에 대신 들어오는지(넓은 화면, 서랍이 열렸을 때). 창 폭이 바뀌면 다시 맞춘다.
  #syncDrawerOver() {
    const over = innerWidth > 900 && !!this.state.drawer;
    $('workspace').classList.toggle('drawer-over', over);
    $('drawerBack').hidden = !over;
    $('closeDrawer').hidden = over;
  }
  setCollapsed(collapsed) {
    $('workspace').classList.toggle('is-collapsed', collapsed);
    $('toggleControls').textContent = collapsed ? '›' : '‹';
    $('toggleControls').setAttribute('aria-expanded', String(!collapsed));
    $('toggleControls').setAttribute('aria-label', this.app.units.word() + (collapsed ? ' 목록 열기' : ' 목록 접기'));
    this.#placeTabs();
    if (this.app.mapView.ready) this.app.mapView.map.triggerRepaint();
  }
  mapPadding() {
    if (innerWidth <= 680)
      return {
        left: 20,
        right: 20,
        top: 130,
        bottom: 80,
      };
    const sidebar = document.querySelector('.sidebar').getBoundingClientRect();
    const drawer = $('drawer').getBoundingClientRect();
    const chat = document.body.classList.contains('chat-is-open');
    let left = sidebar.width ? sidebar.right + 20 : 20;
    if (drawerShown()) left = Math.max(left, drawer.right + 20);
    // 질문 창 폭(400px, 크게 보기는 520px · prototype.css)과 양옆 여백
    const right = chat ? Math.min(document.body.classList.contains('chat-is-max') ? 560 : 440, innerWidth - 40) : 20;
    // 좁은 화면에서 양쪽 패널이 지도 중심을 밀어내지 않도록 여백을 제한한다.
    left = Math.max(20, Math.min(left, innerWidth - right - 160));
    return {
      left,
      right,
      top: 90,
      bottom: 50,
    };
  }
  // 탭 막대는 왼쪽 패널·서랍·질문 창을 뺀 지도 영역의 위쪽 가운데에 둔다.
  // 서랍이 넓어 지도 쪽 자리가 모자라면 서랍을 조금 내리고 그 위에 올린다. 좁은 화면의 자리는 prototype.css 가 정한다.
  #placeTabs() {
    const bar = $('viewTabs'),
      work = $('workspace');
    const p = this.mapPadding(),
      chat = document.body.classList.contains('chat-is-open'),
      max = document.body.classList.contains('chat-is-max');
    // 지도 도구(확대·축소)는 오른쪽 위 구석에 둔다. 채팅 창이 그 자리까지 올라올 때만(크게 보기, 낮은 화면) 창 왼쪽으로 비킨다.
    // 창 높이는 prototype.css 와 같은 식이다. 자리는 prototype.css 가 이 값으로 정한다(좁은 화면은 쓰지 않는다).
    const chatTop = innerHeight - 68 - (max ? innerHeight - 88 : Math.min(600, innerHeight - 112)),
      beside = chat && chatTop < $('mapTools').getBoundingClientRect().bottom + 12;
    document.body.style.setProperty('--tools-right', (beside ? Math.max(14, p.right - 6) : 14) + 'px');
    // 지도 출처 글자는 왼쪽 패널·서랍의 오른쪽에서 시작한다.
    document.body.style.setProperty('--map-left', (work.classList.contains('is-collapsed') && !drawerShown() ? 0 : p.left - 20) + 'px');
    // 좁은 화면에서 펼친 패널은 아래에서 올라오므로 출처 글자를 패널 위로 올린다. 접으면 패널이 위로 가서 바닥에 둔다.
    const sheet = innerWidth <= 680 && !work.classList.contains('is-collapsed');
    document.body.style.setProperty('--map-bottom', (sheet ? Math.max(0, innerHeight - work.getBoundingClientRect().top) : 0) + 'px');
    bar.style.maxWidth = '';
    if (innerWidth <= 680) {
      bar.style.removeProperty('--tabs-x');
      work.classList.remove('tabs-above');
      return;
    }
    // 오른쪽 위 지도 도구(폭 46px, prototype.css)와 여백 자리를 비운다. 도구가 채팅 창 위 구석에 있으면 창 폭 안이라 따로 비우지 않는다.
    let from = p.left,
      to = innerWidth - p.right - (chat && !beside ? 0 : 60);
    const above = drawerShown() && to - from < bar.offsetWidth;
    work.classList.toggle('tabs-above', above);
    if (above) {
      const box = $('drawer').getBoundingClientRect();
      from = box.left;
      to = Math.min(box.right, to);
    }
    bar.style.setProperty('--tabs-x', (from + to) / 2 + 'px'); // 가운데 x. prototype.css 가 transform 으로 옮긴다
    bar.style.maxWidth = Math.max(120, to - from) + 'px';
  }
  // 고른 곳이 바뀌었으면 한 번 알린다(selection-change). 고르기·해제·단위 바꾸기·되돌리기 모두 render() 나 selectPlace() 를 지나 여기로 온다.
  signalSelection() {
    const key = this.state.selected == null ? '' : this.state.unit + ':' + this.state.selected;
    if (key === this.#selectionKey) return;
    this.#selectionKey = key;
    if (key) this.flashNote();
    window.dispatchEvent(new Event('selection-change'));
  }
  // 화면 읽기 프로그램에 2초 동안 알린다. 글자 없이 부르면 바로 지운다.
  flashNote(text) {
    clearTimeout(this.#noteTimer);
    $('selectionStatus').textContent = text || '';
    if (text) this.#noteTimer = setTimeout((...args) => this.flashNote(...args), 2000);
  }
  start() {
    $('toggleControls').onclick = () => this.setCollapsed(!$('workspace').classList.contains('is-collapsed'));
    $('detailOpen').onclick = () => this.openDrawer(this.state.drawer === 'detail' ? null : 'detail');
    // 분석 기능은 행정동 단위 자료다. 주요상권 화면에서 누르면 그 상권의 주된 동네를 고른 행정동 화면으로 바꿔서 연다.
    $('analysisOpen').onclick = () => {
      if (this.state.unit === 'dong') {
        this.#openAnalysis(this.state.panel !== 'analysis');
        return;
      }
      // 고른 상권이 없으면 고를 곳 없이 행정동 화면으로 넘어가고, 돌아가기 버튼만 보여 준다.
      const from = this.app.units.selected();
      this.app.unitSwitcher.set('dong', from?.main_dong.id);
      $('analysisFromLead').hidden = !from;
      $('analysisFromName').textContent = from?.name || '';
      $('analysisFrom').hidden = false;
      this.#openAnalysis(true);
    };
    $('analysisBack').onclick = () => this.app.unitSwitcher.set('hotplace');
    // 닫으면 누른 버튼이 사라지므로 초점을 분석 탭으로 돌려준다.
    $('analysisClose').onclick = () => {
      this.#openAnalysis(false);
      $('analysisOpen').focus();
    };
    // 탭 막대 안에서는 좌우 화살표·Home·End 로 옮겨 다닌다.
    $('viewTabs').onkeydown = event => {
      const tabs = [...$('viewTabs').querySelectorAll('[role=tab]')],
        i = tabs.indexOf(document.activeElement);
      const next = {
        ArrowRight: i + 1,
        ArrowLeft: i - 1,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (i < 0 || next == null) return;
      event.preventDefault();
      tabs[(next + tabs.length) % tabs.length].focus();
    };
    $('closeDrawer').onclick = () => this.openDrawer(null);
    // 서랍을 닫고 왼쪽 패널로 돌아간다. 사라지는 버튼 대신 패널 접기 버튼으로 초점을 옮긴다.
    $('drawerBack').onclick = () => {
      this.openDrawer(null);
      $('toggleControls').focus();
    };
    if (innerWidth <= 680) this.setCollapsed(true);
    new ResizeObserver(() => {
      this.#placeTabs();
      if (this.app.mapView.ready) this.app.mapView.map.triggerRepaint();
    }).observe($('workspace'));
    new ResizeObserver((...args) => this.#placeTabs(...args)).observe($('drawer'));
    window.addEventListener('resize', () => {
      this.#syncDrawerOver();
      this.#placeTabs();
    });
    new MutationObserver(() => {
      this.#placeTabs();
      this.app.labels.repaint();
      setTimeout((...args) => this.app.labels.repaint(...args), 350);
    }).observe(document.body, {
      attributes: true,
      attributeFilter: ['class'],
    });
  }
}
