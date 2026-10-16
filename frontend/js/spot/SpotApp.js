import { UnitStore } from '../state/UnitStore.js';
import { SelectMenu } from '../panels/SelectMenu.js';
import { SpotContext } from './SpotContext.js';
import { SpotMapView } from './SpotMapView.js';
import { SpotAnalyzer } from './SpotAnalyzer.js';
import { SpotMap } from './SpotMap.js';
import { SpotPanel } from './SpotPanel.js';

/**
 * '이 자리 어때요?' 페이지(spot.html)의 조립자. 기존 지도 화면의 App 과 같은 방식으로 부품을 만들고 this.app.<이름> 으로 잇는다.
 *
 * 순서: 화면 자료(UnitStore, commercial-data.js·commercial-boundaries.js) → 상세 자료(SpotContext) → 지도(SpotMapView)
 *      → 계산(SpotAnalyzer) → 지도 그리기(SpotMap) → 패널(SpotPanel). 지도와 상세 자료가 둘 다 준비되면 패널을 연다.
 */
export class SpotApp {
  /** 부품이 읽는 화면 상태. 이 페이지는 늘 행정동 206곳 단위이고 분석 색칠은 없다. */
  state = { unit: 'dong', layers: [] };
  /** @type {UnitStore} 행정동·주요상권 화면 자료와 경계(기존 화면과 같은 클래스) */
  units;
  /** @type {SpotContext} commercial_context.json */
  context;
  /** @type {SpotMapView} 배경지도와 지도 도구 */
  mapView;
  /** @type {SpotAnalyzer} 반경 점포·비교 백분위·시간대·비슷한 자리 계산 */
  spotAnalyzer;
  /** @type {SpotMap} 행정동·구·군 묶음 지도와 반경 표시 */
  spotMap;
  /** @type {SpotPanel} 위쪽 막대·오른쪽 패널·대화상자 */
  spot;
  /** @type {SelectMenu} 기존 화면과 같은 모양의 선택 메뉴 */
  selectMenu;

  /** 부품을 만들고 자료와 지도가 준비되면 패널을 연다. */
  async start() {
    const status = document.getElementById('spotStatus');
    const fail = html => {
      status.hidden = false;
      status.innerHTML = html;
    };
    if (!window.COMMERCIAL_DATA || !window.COMMERCIAL_BOUNDARIES) {
      fail('화면 자료(commercial-data.js)를 읽지 못했습니다. 서버를 <code>python -m backend</code> 로 띄웠는지 확인하세요. <a href="./">기존 화면으로</a>');
      return;
    }
    this.units = new UnitStore(this);
    document.getElementById('sampleBadge').hidden = !this.units.isSample;
    this.context = new SpotContext();
    this.mapView = new SpotMapView(this);
    this.spotAnalyzer = new SpotAnalyzer(this);
    this.spotMap = new SpotMap(this);
    this.spot = new SpotPanel(this);
    this.selectMenu = new SelectMenu();
    const mapReady = new Promise(resolve => {
      if (!this.mapView.init(resolve)) fail('지도 라이브러리를 읽지 못했습니다. <a href="./">기존 화면으로</a>');
    });
    try {
      await Promise.all([this.context.load(), mapReady]);
    } catch (error) {
      console.error(error);
      fail('상세 자료(commercial_context.json)를 읽지 못했습니다. 새로고침해 보세요. <a href="./">기존 화면으로</a>');
      return;
    }
    await this.spot.show();
    status.hidden = true;
  }
}
