import { $, fmt } from '../core/dom.js';
import { Component } from '../core/Component.js';

/* 동네 정보 패널의 아랫부분: 이동 버튼 줄과 접고 펴는 묶음 다섯 개. 묶음은 한 번만 만들기 때문에 동네를 바꿔도 접힘 상태가 남는다. */
const groupBox = (key, title, open, body, hidden) =>
  `<details class="group-box" id="group${key}"${open ? ' open' : ''}${hidden ? ' hidden' : ''}><summary><span class="group-text"><span class="group-title">${title}</span><span class="group-sub" id="group${key}Sub"></span></span></summary><div class="group-body">${body}</div></details>`;

/** 정보 서랍의 아랫부분 틀: 이동 버튼 줄과 접고 펴는 묶음을 한 번 만들고, 고른 곳에 맞는 묶음을 그리게 한다. */
export class InfoPanel extends Component {
  #filters;
  // 인쇄할 때는 접힌 묶음도 펴서 보이고, 끝나면 되돌린다.
  #groupsClosed = [];
  constructor(app) {
    super(app);
    this.#filters = $('metric').closest('.filters');
  }
  render() {
    if (!this.app.context.data) return;
    this.app.dongPanel.renderHotMap();
    // 고른 곳이 없으면 지도의 상권 점선(위)과 점포 점만 지운다. 패널 묶음은 숨겨져 있어 그대로 둔다.
    if (this.state.selected == null) {
      this.app.stores.render();
      return;
    }
    if (this.state.unit === 'hotplace') {
      this.app.placePanel.render();
      this.app.stores.render();
      return;
    }
    const html = this.app.dongPanel.sectionsHTML(this.state.selected);
    $('contextBody').innerHTML = html.shops;
    $('contextPeople').innerHTML = html.people;
    $('contextRoad').innerHTML = html.road;
    $('groupShopsSub').textContent =
      html.count == null
        ? ''
        : `점포 ${fmt(html.count)}개 · ${this.app.context.choiceName(this.app.context.industryChoice)}`;
    this.app.living.renderVisit();
    this.app.living.renderAccess();
    this.app.dongPanel.renderTrend();
    this.app.stores.render();
    this.app.dongPanel.renderHot();
    this.app.dongPanel.renderGroupHeads();
  }
  start() {
    this.#filters.insertAdjacentHTML(
      'afterbegin',
      '<div id="hotIndustry" class="only-hotplace industry-box"><label for="industryChoice">업종 · 소상공인365</label><select id="industryChoice" disabled><option>업종 불러오는 중…</option></select><p id="industryNote" class="period"></p></div>',
    );
    $('controlsBody')
      .querySelector('.sidebar-footer')
      .insertAdjacentHTML(
        'beforebegin',
        '<button id="queryOpen" class="query-open">상권에 대해 질문하기 <span>↗</span></button><p id="contextLoad" class="context-load" role="status">상세 정보 불러오는 중…</p><button id="retryContext" hidden>상세 정보 다시 불러오기</button>',
      );
    $('inspectorBody').insertAdjacentHTML(
      'beforeend',
      '<div id="dongBody" class="only-dong"><nav id="groupNav" class="group-nav" aria-label="동네 정보 묶음으로 이동">' +
        [
          ['People', '사람'],
          ['Road', '길·교통'],
          ['Shops', '가게'],
          ['Hot', '주요상권'],
          ['Trend', '추이'],
        ]
          .map(
            ([key, label]) =>
              `<button type="button" data-group="${key}"${key === 'Hot' ? ' hidden' : ''}>${label}</button>`,
          )
          .join('') +
        '</nav>' +
        groupBox(
          'People',
          '사람',
          true,
          '<section class="context-section" id="livingSection" hidden><h2>시간대별 방문인구</h2><div id="livingBody"></div></section><div id="contextPeople"></div>',
        ) +
        groupBox(
          'Road',
          '길·교통',
          true,
          '<section class="context-section" id="accessSection" hidden><h2>접근성 점수 <span class="access-tag">임시 식</span></h2><div id="accessBody"></div></section><div id="contextRoad"></div>',
        ) +
        groupBox(
          'Shops',
          '가게',
          false,
          '<div id="contextBody"></div><div id="dongStoreSlot"><div id="storeBox"><label class="check"><input type="checkbox" id="storePoints"><span id="storeLabel">상권 안 업소 위치 표시</span></label><p id="storePointStatus" class="hint"></p></div></div>',
        ) +
        groupBox(
          'Hot',
          '이 동네의 주요상권',
          true,
          '<label class="check" id="hotLinesLabel"><input type="checkbox" id="hotLines" checked>상권 경계를 지도에 점선으로 표시</label><div id="hotBody" class="context-section hot-section"></div>',
          true,
        ) +
        groupBox(
          'Trend',
          '추이',
          false,
          '<section class="context-section"><h2>월별 추이</h2><label for="trendKind">항목</label><select id="trendKind"><option value="">읽는 중</option></select><div id="trendChart"></div></section>',
        ) +
        '</div>' +
        /* 주요상권 화면: 원본 상권 정보(업종·유동인구·주변 인구·도시철도) 뒤에 우리 자료(걸친 동네)를 붙인다. */ '<div id="placeBody" class="only-hotplace"><nav id="placeNav" class="group-nav" aria-label="상권 정보 묶음으로 이동">' +
        [
          ['PlaceShops', '업종'],
          ['PlaceFloat', '유동인구'],
          ['PlacePeople', '주변 인구'],
          ['PlaceTransit', '도시철도'],
          ['PlaceDong', '걸친 동네'],
        ]
          .map(
            ([key, label]) =>
              `<button type="button" data-group="${key}"${key === 'PlaceDong' ? ' class="is-ours"' : ''}>${label}</button>`,
          )
          .join('') +
        '</nav>' +
        groupBox('PlaceShops', '업종', true, '<div id="placeStoreSlot"></div><div id="placeShops"></div>') +
        groupBox(
          'PlaceFloat',
          '유동인구 · 시간대·요일',
          true,
          '<div id="placeFloat" class="context-section hot-section"></div>',
        ) +
        groupBox('PlacePeople', '주변 행정동 인구', false, '<div id="placePeople"></div>') +
        groupBox(
          'PlaceTransit',
          '도시철도',
          false,
          '<div id="placeStations"></div><section class="context-section"><h2>도시철도 이용 추이</h2><label for="transitStation">역 · 집계 번호</label><select id="transitStation"><option>읽는 중</option></select><div class="context-selects"><div><label for="transitMonth">기준월</label><select id="transitMonth"></select></div><div><label for="transitKind">구분</label><select id="transitKind"><option value="board">승차</option><option value="alight">하차</option></select></div></div><div id="transitChart"></div></section>',
        ) +
        groupBox(
          'PlaceDong',
          '이 상권이 걸친 동네의 지형·접근·방문',
          true,
          '<div id="placeDong" class="context-section hot-section span-section"></div>',
        ) +
        '</div>',
    );
    $('groupPlaceDong').classList.add('is-ours');
    this.app.living.start();
    // 이동 버튼: 묶음을 펴고 패널 안에서만 그 자리로 옮긴다.
    $('groupNav').onclick = $('placeNav').onclick = event => {
      const button = event.target.closest('[data-group]');
      if (!button) return;
      const box = $('group' + button.dataset.group),
        pane = $('inspectorBody');
      box.open = true;
      pane.scrollTo({
        top:
          pane.scrollTop +
          box.getBoundingClientRect().top -
          pane.getBoundingClientRect().top -
          event.currentTarget.offsetHeight,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
      box.querySelector('summary').focus({
        preventScroll: true,
      });
    };
    this.app.living.bind($('placeDong'), false);
    const hot = this.state.unit === 'hotplace';
    $('storeLabel').textContent = hot ? '상권 안 업소 위치 표시' : '동네 안 점포 위치 표시';
    $(hot ? 'placeStoreSlot' : 'dongStoreSlot').append($('storeBox'));
    window.addEventListener('beforeprint', () => {
      this.#groupsClosed = [...document.querySelectorAll('.group-box:not([open])')];
      this.#groupsClosed.forEach(box => {
        box.open = true;
      });
    });
    window.addEventListener('afterprint', () => {
      this.#groupsClosed.forEach(box => {
        box.open = false;
      });
      this.#groupsClosed = [];
    });
  }
}
