/* '이 자리 어때요?' 페이지(spot.html)의 시작점. spot.html 이 지도 라이브러리와 화면 자료(commercial-data.js,
   commercial-boundaries.js)를 먼저 읽은 뒤 이 파일을 모듈로 읽는다. 기존 화면의 main.js 와 같은 짜임이다. */
import { SpotApp } from './spot/SpotApp.js';

const app = new SpotApp();
// 브라우저 콘솔에서 살펴볼 수 있게 내놓는다(예: await app.spotAnalyzer.evaluate({...})).
window.app = app;
app.start();
