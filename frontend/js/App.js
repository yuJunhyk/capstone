import { PlaceStats } from './core/PlaceStats.js';
import { ReportRenderer } from './report/ReportRenderer.js';
import { AppState } from './state/AppState.js';
import { UnitStore } from './state/UnitStore.js';
import { ContextStore } from './state/ContextStore.js';
import { MapView } from './map/MapView.js';
import { MapLabels } from './map/MapLabels.js';
import { StoreLayer } from './map/StoreLayer.js';
import { AnalysisOverlay } from './map/AnalysisOverlay.js';
import { Layout } from './panels/Layout.js';
import { Sidebar } from './panels/Sidebar.js';
import { DetailPanel } from './panels/DetailPanel.js';
import { ComparePanel } from './panels/ComparePanel.js';
import { ReportDialog } from './panels/ReportDialog.js';
import { InfoPanel } from './panels/InfoPanel.js';
import { DongPanel } from './panels/DongPanel.js';
import { PlacePanel } from './panels/PlacePanel.js';
import { LivingPanel } from './panels/LivingPanel.js';
import { UnitSwitcher } from './panels/UnitSwitcher.js';
import { SelectMenu } from './panels/SelectMenu.js';
import { IndustryPicker } from './panels/IndustryPicker.js';
import { IndustryExplorer } from './panels/IndustryExplorer.js';
import { EvidenceQuery } from './chat/EvidenceQuery.js';
import { CommandParser } from './chat/CommandParser.js';
import { Grounding } from './chat/Grounding.js';
import { Planner } from './chat/Planner.js';
import { ActionRunner } from './chat/ActionRunner.js';
import { AiClient } from './chat/AiClient.js';
import { ChatPanel } from './chat/ChatPanel.js';
import { SpotIntent } from './chat/SpotIntent.js';
import { VoiceInput } from './chat/VoiceInput.js';
import { SpotLauncher } from './spot/SpotLauncher.js';
import { SpotAnalyzer } from './spot/SpotAnalyzer.js';
import { SpotMap } from './spot/SpotMap.js';
import { SpotPanel } from './spot/SpotPanel.js';
import { SpotDistribution } from './spot/SpotDistribution.js';
import { $, fmt } from './core/dom.js';

/**
 * 조립자. 화면 부품을 만들고 서로 이어 준다.
 *
 * 부품은 서로를 직접 import 하지 않고 this.app.<이름> 으로 부른다. 그래서 부품이 무엇에 기대는지는
 * 이 파일의 start() 만 보면 된다. 만드는 순서가 곧 기대는 순서다(뒤에 만든 부품이 앞의 부품을 쓴다).
 * 뒤에 만들어지는 부품을 앞의 부품이 부를 때는 this.app.overlay?.… 처럼 아직 없을 수 있음을 적는다.
 */
export class App {
  // ── 계산 도구: 화면 요소를 건드리지 않는다 ──
  /** @type {PlaceStats} 정렬·순위·중앙값·리포트 자료 */
  stats;
  /** @type {ReportRenderer} 리포트·비교표 HTML */
  reportRenderer;
  /** @type {EvidenceQuery} 지표 정의·출처·연령 구조 찾기 */
  query;
  /** @type {CommandParser} 규칙 기반 질문 해석 */
  commands;
  /** @type {Grounding} 질문 원문에 적힌 조건 우선 */
  grounding;
  /** @type {Planner} 계획 검증과 계산 */
  planner;

  // ── 상태와 자료 ──
  /** @type {AppState} 화면 상태 */
  state;
  /** @type {UnitStore} 단위(주요상권·행정동)별 자료와 경계 */
  units;
  /** @type {ContextStore} 상세 자료와 업종 선택 */
  context;

  // ── 지도 ──
  /** @type {MapView} */
  mapView;
  /** @type {MapLabels} 이름표와 구·군 카드 */
  labels;
  /** @type {StoreLayer} 점포 위치 점 */
  stores;
  /** @type {AnalysisOverlay} 분석 색칠 */
  overlay;

  // ── 패널 ──
  /** @type {Layout} 서랍·탭·패널 접기 */
  layout;
  /** @type {Sidebar} 왼쪽 패널 */
  sidebar;
  /** @type {DetailPanel} 정보 서랍 윗부분 */
  detail;
  /** @type {ComparePanel} 비교 서랍 */
  compare;
  /** @type {ReportDialog} 리포트·자료 정보 창 */
  reports;
  /** @type {InfoPanel} 정보 서랍 아랫부분 틀 */
  info;
  /** @type {DongPanel} 행정동 정보 묶음 */
  dongPanel;
  /** @type {PlacePanel} 주요상권 정보 묶음 */
  placePanel;
  /** @type {LivingPanel} 방문인구·접근성 점수 칸 */
  living;
  /** @type {UnitSwitcher} 단위 바꾸기 */
  unitSwitcher;
  /** @type {SelectMenu} 공통 선택 메뉴 */
  selectMenu;
  /** @type {IndustryPicker} 업종 고르기 버튼 */
  industryPicker;
  /** @type {IndustryExplorer} 업종 선택 → 지표 */
  explorer;

  // ── 질문 창 ──
  /** @type {ActionRunner} 질문 결과 적용·되돌리기 */
  actions;
  /** @type {AiClient} 에이전트 해석 연결 */
  ai;
  /** @type {ChatPanel} 질문 창 */
  chat;
  /** @type {SpotIntent} 질문 창 → '이 자리 어때요?' 연결 규칙과 채팅 답 문장 */
  spotIntent;
  /** @type {VoiceInput} 음성 입력 */
  voice;

  // ── 이 자리 어때요?
  /** @type {SpotLauncher} 위쪽 탭 막대의 '이 자리 어때요?' 탭 */
  spotLauncher;
  /** @type {SpotAnalyzer} 반경 점포·비교 백분위·시간대·비슷한 자리 계산 */
  spotAnalyzer;
  /** @type {SpotMap} 분석 화면의 지도 그리기(기존 지도 위에 sp- 레이어를 더함) */
  spotMap;
  /** @type {SpotPanel} 분석 화면의 왼쪽 패널·대화상자 */
  spot;
  /** @type {SpotDistribution} 업종 분포 보기(점 밀도·동별 개수·마우스 돋보기) */
  spotDist;

  /** 부품을 만들고 화면을 처음 그린다. */
  start() {
    this.stats = new PlaceStats();
    this.reportRenderer = new ReportRenderer();
    this.#mapPage();
    this.query = new EvidenceQuery();
    // 질문 창 → '이 자리 어때요?' 연결 규칙. 기본 검색·계획 교정·바로 처리가 같이 쓴다(이 자리 어때요? 부품은 쓸 때 this 로 찾는다).
    this.spotIntent = new SpotIntent(this);
    this.commands = new CommandParser({ spot: this.spotIntent });
    this.#safely('정보 패널', () => this.#infoPanels());
    this.grounding = new Grounding({ commands: this.commands });
    this.planner = new Planner({ commands: this.commands, grounding: this.grounding, spot: this.spotIntent });
    this.#safely('질문 결과 적용', () => (this.actions = new ActionRunner(this)));
    this.#safely('에이전트 연결', () => (this.ai = new AiClient(this)));
    this.#safely('질문 창', () => (this.chat = new ChatPanel(this)));
    this.#safely('업종 선택', () => {
      this.industryPicker = new IndustryPicker();
      this.explorer = new IndustryExplorer(this);
    });
    this.#safely('분석 색칠', () => (this.overlay = new AnalysisOverlay(this)));
    this.#safely('음성 입력', () => (this.voice = new VoiceInput()));
    this.#safely('이 자리 어때요?', () => {
      this.spotAnalyzer = new SpotAnalyzer(this);
      this.spotMap = new SpotMap(this);
      this.spot = new SpotPanel(this);
      // 업종 분포 보기
      this.spotDist = new SpotDistribution(this);
      this.spotLauncher = new SpotLauncher(this);
      this.spotLauncher.start();
    });
  }

  /** 지표나 조건이 바뀌었을 때 화면 전체(범례·목록·정보·지도)를 다시 맞춘다. */
  render() {
    this.layout.signalMapChange();
    const m = this.units.metric();
    $('metricNote').textContent = m.note || '';
    $('metric').value = this.state.metric;
    this.sidebar.syncPills();
    $('legendTitle').textContent = m.definition;
    $('legendMax').textContent = fmt(this.units.maxValue(this.state.metric)) + ' ' + m.unit;
    $('period').textContent = m.period + ' 기준 · ' + m.unit;
    this.sidebar.renderRanking();
    this.detail.render();
    this.mapView.update();
    this.layout.signalSelection();
  }

  /** 지도 화면 본체: 자료 → 상태 → 패널과 지도. 이벤트를 잇고 처음 한 번 그린 뒤 지도를 연다. */
  #mapPage() {
    this.units = new UnitStore(this);
    this.state = new AppState(this.units.data.metrics[0].key);
    // 가상 자료로 띄웠으면 화면 맨 위에 띠를 붙여, 캡처나 발표 자료에 가짜 수치가 실제 값처럼 들어가지 않게 한다.
    $('sampleBadge').hidden = !this.units.isSample;
    this.layout = new Layout(this);
    this.mapView = new MapView(this);
    this.labels = new MapLabels(this);
    this.sidebar = new Sidebar(this);
    this.detail = new DetailPanel(this);
    this.compare = new ComparePanel(this);
    this.reports = new ReportDialog(this);
    for (const part of [this.sidebar, this.detail, this.compare, this.reports, this.mapView, this.layout, this.labels])
      part.start();
    this.render();
    this.mapView.init();
  }

  /** 정보 서랍의 묶음들. 틀(InfoPanel)을 먼저 만들어야 나머지가 그 안의 요소에 이벤트를 이을 수 있다. */
  #infoPanels() {
    this.context = new ContextStore(this);
    this.stores = new StoreLayer(this);
    this.dongPanel = new DongPanel(this);
    this.living = new LivingPanel(this);
    this.placePanel = new PlacePanel(this);
    this.info = new InfoPanel(this);
    this.unitSwitcher = new UnitSwitcher(this);
    for (const part of [this.info, this.stores, this.dongPanel, this.placePanel, this.context]) part.start();
    this.selectMenu = new SelectMenu();
  }

  /** 부품 하나가 실패해도 나머지 화면은 뜨도록, 만들 때의 오류를 여기서 붙잡아 기록한다. */
  #safely(label, work) {
    try {
      work();
    } catch (error) {
      console.error(`[${label}] 부품을 시작하지 못했습니다`, error);
    }
  }
}
