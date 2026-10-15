import { Component } from '../core/Component.js';

/* 기존 지도 화면(index.html)에 붙는 '이 자리 어때요?' 여는 버튼. 누르면 분석 페이지(spot.html)로 넘어간다.
   기존 화면에서 하는 일은 이 버튼과 그 스타일(css/spot.css)을 붙이는 것뿐이다. 계산·지도 코드는 spot.html 에서만 읽는다. */

const PIN =
  '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="10" r="2.5" fill="currentColor"/></svg>';

/** 지도 화면 오른쪽 위(지도 도구 왼쪽)의 '이 자리 어때요?' 링크 버튼. */
export class SpotLauncher extends Component {
  /** 스타일과 버튼을 붙인다. */
  start() {
    if (!document.querySelector('link[href="css/spot.css"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'css/spot.css';
      document.head.appendChild(link);
    }
    const a = document.createElement('a');
    a.id = 'spotOpen';
    a.className = 'spot-launch';
    a.href = 'spot.html';
    a.setAttribute('aria-label', '이 자리 어때요? — 지도에서 자리를 찍어 분석하는 페이지로 이동');
    a.innerHTML = `${PIN}<span><b>이 자리 어때요?</b><small>자리를 찍어 분석</small></span>`;
    document.body.appendChild(a);
  }
}
