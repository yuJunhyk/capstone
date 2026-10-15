import { Component } from '../core/Component.js';

/* '이 자리 어때요?' 페이지의 지도 바탕. 배경지도(OSM, 회색조)와 지도 도구(+·−·부산 전체)만 맡는다.
   배경지도 설정은 기존 화면의 js/map/MapView.js 와 같은 값을 쓴다(그쪽을 바꾸면 여기도 맞춘다).
   행정동·구·군·반경·점포 레이어는 SpotMap 이 이 지도 위에 더한다. */

const BASE_STYLE = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors',
    },
  },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#e8f0f2' } },
    { id: 'basemap', type: 'raster', source: 'osm', paint: { 'raster-saturation': -0.8, 'raster-opacity': 0.66 } },
  ],
};

/** spot.html 의 지도(#map)와 지도 도구(#mapTools). */
export class SpotMapView extends Component {
  /** @type {maplibregl.Map|null} */
  map = null;
  /** 지도가 다 떠서 레이어를 더할 수 있는지 */
  ready = false;

  /** 지도를 만들고 다 뜨면 onReady() 를 부른다. 지도 라이브러리를 못 읽으면 false. */
  init(onReady) {
    if (!window.maplibregl) return false;
    this.map = new maplibregl.Map({
      container: 'map',
      center: [129.075, 35.183],
      zoom: 10.6,
      pitch: 0,
      bearing: 0,
      dragRotate: false,
      attributionControl: false,
      style: BASE_STYLE,
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
    this.map.on('load', () => {
      this.ready = true;
      onReady();
    });
    document.getElementById('zoomIn').onclick = () => this.ready && this.map.zoomIn();
    document.getElementById('zoomOut').onclick = () => this.ready && this.map.zoomOut();
    // '부산 전체'는 구·군 선택을 풀고 부산 전체가 보이게 돌아간다
    document.getElementById('reset').onclick = () => this.app.spot?.setDistrict('');
    return true;
  }
}
