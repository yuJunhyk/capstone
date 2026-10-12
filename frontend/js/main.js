/* 시작점. index.html 이 지도 라이브러리(vendor/maplibre-gl.js)와 화면 자료(commercial-data.js,
   commercial-boundaries.js)를 먼저 읽은 뒤 이 파일을 모듈로 읽는다. */
import { App } from './App.js';

const app = new App();
// 브라우저 콘솔에서 상태와 부품을 살펴볼 수 있게 내놓는다(예: app.state, app.mapView.map).
window.app = app;
app.start();
