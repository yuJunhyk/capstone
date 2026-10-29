import { Component } from '../core/Component.js';

/* 기존 지도 화면(index.html) 위쪽 탭 막대에 붙는 '이 자리 어때요?' 칸. 누르면 분석 페이지(spot.html)로 넘어간다.
   기존 화면에서 하는 일은 이 칸과 그 스타일(css/spot.css)을 붙이는 것뿐이다. 계산·지도 코드는 spot.html 에서만 읽는다. */

const PIN =
  '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="10" r="2.5" fill="currentColor"/></svg>';

/** 탭 막대(동네 정보 | 비교 | 분석 시각화) 끝의 '이 자리 어때요?' 링크 칸. */
export class SpotLauncher extends Component {
  /** 스타일과 칸을 붙인다. */
  start() {
    if (!document.querySelector('link[href="css/spot.css"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'css/spot.css';
      // 스타일이 늦게 붙으면 칸 폭이 바뀌므로 그때 탭 막대 자리를 다시 잡는다.
      link.onload = () => window.dispatchEvent(new Event('resize'));
      document.head.appendChild(link);
    }
    const a = document.createElement('a');
    a.id = 'spotOpen';
    a.className = 'spot-launch';
    a.href = 'spot.html';
    a.setAttribute('aria-label', '이 자리 어때요? — 지도에서 자리를 찍어 분석하는 페이지로 이동');
    a.innerHTML = `${PIN}이 자리 어때요?<span class="go" aria-hidden="true">↗</span>`;
    // 탭 막대 안 칸이 바뀌면 탭 막대 자리(Layout)를 다시 잡는다.
    document.getElementById('viewTabs').appendChild(a);
    window.dispatchEvent(new Event('resize'));
  }
}
