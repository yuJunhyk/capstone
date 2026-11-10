import { Component } from '../core/Component.js';

/* 기존 지도 화면(index.html) 위쪽 탭 막대에 붙는 '이 자리 어때요?' 탭.
   열려 있는 동안 기존 화면의 왼쪽 패널·서랍·지도 이름표는
   가려 두기만 하고(body.spot-on, css/spot.css) 기존 화면 상태는 바꾸지 않는다. 닫으면 열기 전 화면이 그대로 돌아온다. */

const PIN =
  '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="10" r="2.5" fill="currentColor"/></svg>';

/** 탭 막대(동네 정보 | 비교 | 분석) 끝의 '이 자리 어때요?' 탭. */
export class SpotLauncher extends Component {
  /** @type {HTMLButtonElement|null} */
  #tab = null;
  #opening = false;

  /** 분석 화면이 열려 있는지 */
  get isOpen() {
    return document.body.classList.contains('spot-on');
  }

  /** 스타일과 탭을 붙인다. */
  start() {
    if (!document.querySelector('link[href="css/spot.css"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'css/spot.css';
      // 스타일이 늦게 붙으면 칸 폭이 바뀌므로 그때 탭 막대 자리를 다시 잡는다.
      link.onload = () => window.dispatchEvent(new Event('resize'));
      document.head.appendChild(link);
    }
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = 'spotOpen';
    tab.className = 'spot-launch';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', 'false');
    tab.tabIndex = -1;
    tab.setAttribute('aria-label', '이 자리 어때요? — 지도에서 자리를 찍어 분석하는 화면 열기');
    tab.innerHTML = `${PIN}이 자리 어때요?`;
    tab.onclick = () => (this.isOpen ? this.close() : this.open());
    // 탭 막대 안 칸이 바뀌면 탭 막대 자리(Layout)를 다시 잡는다.
    document.getElementById('viewTabs').appendChild(tab);
    this.#tab = tab;
    window.dispatchEvent(new Event('resize'));

    // 열려 있는 동안 다른 탭(동네 정보·비교·분석 시각화)을 누르면 이 화면을 먼저 닫고 그 탭이 원래대로 열리게 한다.
    document.getElementById('viewTabs').addEventListener(
      'click',
      e => {
        const other = e.target.closest('[role=tab]');
        if (!other || other === tab || !this.isOpen) return;
        this.close(false);
        // 그 탭이 이미 열려 있던 것(가려져 있었을 뿐)이면 기존 처리가 '닫기'로 받지 않게 클릭을 여기서 멈춘다 → 그 화면이 그대로 보인다
        if (other.getAttribute('aria-selected') === 'true') e.stopPropagation();
      },
      true,
    );
    document.addEventListener(
      'click',
      e => {
        if (!this.isOpen || !e.target.closest('#reset')) return;
        e.stopPropagation();
        this.app.spot?.setDistrict('');
      },
      true,
    );
    // Esc 로 닫는다(대화상자가 열려 있으면 대화상자만 닫힌다).
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && this.isOpen && !document.querySelector('.spot-ui dialog[open]')) this.close();
    });
  }

  /** 분석 화면을 연다. 지도와 상세 자료(commercial_context.json)가 아직이면 준비될 때까지 기다린다. */
  async open() {
    if (this.isOpen || this.#opening || !this.app.spot) return;
    this.#opening = true;
    this.#tab.setAttribute('aria-busy', 'true');
    try {
      for (let i = 0; i < 300 && !(this.app.mapView?.ready && this.app.spotAnalyzer?.ready); i++) await new Promise(r => setTimeout(r, 100));
      if (!(this.app.mapView?.ready && this.app.spotAnalyzer?.ready)) return;
      // 지도에 떠 있는 기존 안내 팝업(동네 이름 등)은 닫는다
      document.querySelectorAll('.maplibregl-popup').forEach(p => p.remove());
      document.body.classList.add('spot-on');
      this.#sync(true);
      await this.app.spot.show();
    } finally {
      this.#opening = false;
      this.#tab.removeAttribute('aria-busy');
    }
  }

  /* 분석 화면을 닫고 열기 전의 기존 화면으로 돌아간다. focus=false 면 초점을 옮기지 않는다(다른 탭을 눌러 닫힐 때). */
  close(focus = true) {
    if (!this.isOpen) return;
    this.app.spot?.hide();
    document.body.classList.remove('spot-on');
    this.#sync(false);
    window.dispatchEvent(new Event('resize')); // 탭 막대·지도 여백을 기존 화면 기준으로 다시 잡는다
    if (focus) this.#tab.focus();
  }

  // 탭 표시를 맞춘다. 열려 있는 동안 다른 탭의 선택 표시는 css/spot.css(body.spot-on)가 잠시 지운다.
  #sync(on) {
    this.#tab.setAttribute('aria-selected', String(on));
    this.#tab.setAttribute('aria-expanded', String(on));
  }
}
