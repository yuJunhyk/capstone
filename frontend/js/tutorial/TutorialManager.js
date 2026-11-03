class TutorialManager {
  constructor(steps) {
    this.steps = steps;
    this.index = 0;
    this.active = false;

    this.overlay = null;
    this.highlight = null;
    this.card = null;
    this.target = null;

    this.onPosition = () => this.position();

    this.onKeydown = (event) => {
        if (!this.active) return;

        if (event.key === 'Escape') {
            this.stop();
            return;
        }

        if (event.key === 'Enter') {
            // 입력창에서 Enter를 사용하는 경우는 제외
            if (
                event.target.closest?.(
                    'input, textarea, select, button, [contenteditable="true"]'
                )
            ) {
                return;
            }

            if (event.repeat || event.isComposing) return;

            event.preventDefault();
            this.show(this.index + 1);
        }
    };
  }

  start({ showChatOnExit = false } = {}) {
    if (this.active) return;

    this.showChatOnExit = showChatOnExit;
    this.previousFocus = document.activeElement;
    this.active = true;
    this.index = 0;
    window.app?.chat?.beginTutorial();

    // 강조 영역 바깥을 어둡게 만드는 배경
    this.overlay = document.createElement('div');
    this.overlay.className = 'tutorial-overlay';

    // 강조할 UI 주변의 파란 테두리
    this.highlight = document.createElement('div');
    this.highlight.className = 'tutorial-spotlight';

    // 안내 카드
    this.card = document.createElement('section');
    this.card.className = 'tutorial-card';
    this.card.setAttribute('role', 'dialog');
    this.card.setAttribute('aria-label', '지도 사용법');

    document.body.append(
      this.overlay,
      this.highlight,
      this.card
    );

    window.addEventListener('resize', this.onPosition);
    window.addEventListener('scroll', this.onPosition, true);
    document.addEventListener('keydown', this.onKeydown);

    this.show(0);
  }

  show(index) {
    if (index >= this.steps.length) {
      this.stop();
      return;
    }

    if (index < 0) return;

    this.clearTarget();

    const step = this.steps[index];
    document.body.classList.toggle('tutorial-chat-step', step.selector === '#startReturn');

    // 여러 요소를 하나의 강조 영역으로 묶을 수 있음
    const elements = [
      ...document.querySelectorAll(step.selector)
    ].filter((element) => element.getClientRects().length);

    // 없는 요소는 건너뛰기
    if (!elements.length) {
      this.show(index + 1);
      return;
    }

    this.index = index;
    this.target = elements[0];

    // 진행 정보
    const header = document.createElement('div');
    header.className = 'tutorial-header';

    const label = document.createElement('span');
    label.className = 'tutorial-label';
    label.textContent = '지도 사용법';

    const count = document.createElement('small');
    count.className = 'tutorial-count';
    count.textContent = `${index + 1} / ${this.steps.length}`;

    header.append(label, count);

    // 진행률 표시줄
    const progress = document.createElement('div');
    progress.className = 'tutorial-progress';
    progress.setAttribute('role', 'progressbar');
    progress.setAttribute('aria-valuemin', '0');
    progress.setAttribute('aria-valuemax', String(this.steps.length));
    progress.setAttribute('aria-valuenow', String(index + 1));

    const progressBar = document.createElement('div');
    progressBar.className = 'tutorial-progress-bar';
    progressBar.style.width =
      `${((index + 1) / this.steps.length) * 100}%`;

    progress.appendChild(progressBar);

    // 제목
    const title = document.createElement('h3');
    title.textContent = step.title;

    // 설명
    const description = document.createElement('p');
    description.textContent = step.description;

    // 버튼 영역
    const buttons = document.createElement('div');
    buttons.className = 'tutorial-actions';

    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'tutorial-skip';
    skip.textContent = '건너뛰기';
    skip.onclick = () => this.stop();

    const navigation = document.createElement('div');
    navigation.className = 'tutorial-navigation';

    const previous = document.createElement('button');
    previous.type = 'button';
    previous.textContent = '이전';
    previous.disabled = index === 0;
    previous.onclick = () => this.show(index - 1);

    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'tutorial-next';
    next.textContent =
      index === this.steps.length - 1 ? '완료' : '다음 →';
    next.onclick = () => this.show(index + 1);

    navigation.append(previous, next);
    buttons.append(skip, navigation);

    this.card.replaceChildren(
      header,
      progress,
      title,
      description,
      buttons
    );

    this.position();
    next.focus({ preventScroll: true });
  }

  getTargetRect() {
    const step = this.steps[this.index];
    if (!step) return null;

    const elements = [
      ...document.querySelectorAll(step.selector)
    ].filter((element) => element.getClientRects().length);

    if (!elements.length) return null;

    const rects = elements.map(
      (element) => {
        if (step.bounds === 'text') {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getBoundingClientRect();
        }
        return element.getBoundingClientRect();
      }
    );

    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    const right = Math.max(...rects.map((r) => r.right));
    const bottom = Math.max(...rects.map((r) => r.bottom));

    return {
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top
    };
  }

  position() {
    if (!this.active || !this.card) return;

    const rect = this.getTargetRect();
    if (!rect) return;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    const edge = 16;
    const gap = 20;
    const step = this.steps[this.index];
    const padding = step.padding ?? 6;
    const paddingX = step.paddingX ?? padding;
    const paddingY = step.paddingY ?? padding;

    // 강조 영역 위치
    const spotlightRect = {
      left: Math.max(0, rect.left - paddingX),
      top: Math.max(0, rect.top - paddingY),
      right: Math.min(viewportWidth, rect.right + paddingX),
      bottom: Math.min(viewportHeight, rect.bottom + paddingY)
    };

    // 탭 내부의 버튼은 강조 여백도 탭 막대 안으로 제한한다.
    if (step.contain) {
      const container = this.target?.closest(step.contain);
      if (container) {
        const bounds = container.getBoundingClientRect();
        spotlightRect.left = Math.max(spotlightRect.left, bounds.left + 1);
        spotlightRect.top = Math.max(spotlightRect.top, bounds.top + 1);
        spotlightRect.right = Math.min(spotlightRect.right, bounds.right - 1);
        spotlightRect.bottom = Math.min(spotlightRect.bottom, bounds.bottom - 1);
      }
    }

    if (step.shape === 'circle') {
      const diameter = Math.max(rect.width, rect.height) + padding * 2;
      spotlightRect.left = rect.left + rect.width / 2 - diameter / 2;
      spotlightRect.top = rect.top + rect.height / 2 - diameter / 2;
      spotlightRect.right = spotlightRect.left + diameter;
      spotlightRect.bottom = spotlightRect.top + diameter;
    }

    if (this.highlight) {
      Object.assign(this.highlight.style, {
        left: `${spotlightRect.left}px`,
        top: `${spotlightRect.top}px`,
        width: `${Math.max(0, spotlightRect.right - spotlightRect.left)}px`,
        height: `${Math.max(0, spotlightRect.bottom - spotlightRect.top)}px`,
        borderRadius: step.shape === 'circle' ? '50%' : (step.radius ?? '12px')
      });
    }

    // 카드 크기
    const cardWidth = this.card.offsetWidth;
    const cardHeight = this.card.offsetHeight;

    // 후보 위치: 오른쪽, 왼쪽, 아래, 위
    const candidates = [
      {
        left: rect.right + gap,
        top: rect.top
      },
      {
        left: rect.left - cardWidth - gap,
        top: rect.top
      },
      {
        left: rect.left,
        top: rect.bottom + gap
      },
      {
        left: rect.left,
        top: rect.top - cardHeight - gap
      }
    ];

    const fits = ({ left, top }) => (
      left >= edge &&
      top >= edge &&
      left + cardWidth <= viewportWidth - edge &&
      top + cardHeight <= viewportHeight - edge
    );

    let selected = candidates.find(fits);

    // 네 방향 모두 공간이 부족한 경우
    if (!selected) {
      const clamp = (value, min, max) =>
        Math.max(min, Math.min(value, max));

      const overlapArea = (left, top) => {
        const overlapWidth = Math.max(
          0,
          Math.min(left + cardWidth, rect.right) -
          Math.max(left, rect.left)
        );

        const overlapHeight = Math.max(
          0,
          Math.min(top + cardHeight, rect.bottom) -
          Math.max(top, rect.top)
        );

        return overlapWidth * overlapHeight;
      };

      const adjusted = candidates.map((candidate) => {
        const left = clamp(
          candidate.left,
          edge,
          Math.max(edge, viewportWidth - cardWidth - edge)
        );

        const top = clamp(
          candidate.top,
          edge,
          Math.max(edge, viewportHeight - cardHeight - edge)
        );

        return {
          left,
          top,
          overlap: overlapArea(left, top)
        };
      });

      adjusted.sort((a, b) => a.overlap - b.overlap);
      selected = adjusted[0];
    }

    this.card.style.left = `${selected.left}px`;
    this.card.style.top = `${selected.top}px`;
  }

  clearTarget() {
    if (this.target) {
      this.target.classList.remove('tutorial-highlight');
      this.target = null;
    }
  }

  stop() {
    this.clearTarget();

    this.overlay?.remove();
    this.highlight?.remove();
    this.card?.remove();

    window.removeEventListener('resize', this.onPosition);
    window.removeEventListener('scroll', this.onPosition, true);
    document.removeEventListener('keydown', this.onKeydown);

    this.overlay = null;
    this.highlight = null;
    this.card = null;
    this.active = false;
    if (this.previousFocus?.isConnected) {
      this.previousFocus.focus({ preventScroll: true });
    }
    this.previousFocus = null;
    window.app?.chat?.endTutorial(this.showChatOnExit);
  }
}

// =====================================================
// 튜토리얼 9단계
// =====================================================

const tutorialSteps = [
  {
    selector: '#mapTools',
    title: '① 지도 조작',
    description:
      '지도를 확대·축소하거나 부산 전체 보기로 돌아갈 수 있습니다. 지도 글자 크기도 조절할 수 있습니다.'
  },
  {
    selector: '#unitSwitch',
    title: '② 분석 단위 및 업종',
    description:
      '주요상권 55곳과 행정동 206곳을 전환할 수 있습니다. 왼쪽 패널에서 관심 업종도 선택해 보세요.'
  },
  {
    selector: '#search',
    title: '③ 상권 검색 및 목록',
    description:
      '상권명이나 행정동을 검색하고, 아래 목록에서 관심 지역을 선택하면 지도에서 해당 지역을 확인할 수 있습니다.'
  },
  {
    selector: '#metricPills',
    title: '④ 분석 지표',
    description:
      '업소, 매출, 유동인구, 경사도 등 원하는 지표를 선택해 지역별 수치를 비교해 보세요.'
  },
  {
    selector: '#detailOpen, #compareOpen',
    padding: 3,
    radius: '24px',
    title: '⑤ 상권 상세 및 비교',
    description:
      '동네 정보에서 선택한 지역의 상세 지표와 리포트를 확인하고, 비교 탭에서는 관심 상권을 최대 3곳까지 비교할 수 있습니다.'
  },
  {
    selector: '#settingsOpen',
    paddingX: 6,
    paddingY: 1,
    radius: '8px',
    title: '⑥ 지도 설정',
    description:
      '2D·3D 표시, 경계선, 지도 이름표, 배경지도 등을 원하는 방식으로 설정할 수 있습니다.'
  },
  {
    selector: '#analysisOpen',
    title: '⑦ 분석 시각화',
    description:
      '방문인구, 동네 유형, 경사도, 역까지 거리, 접근성 점수 등을 지도 색상으로 비교할 수 있습니다.'
  },
  {
    selector: '#startReturn',
    shape: 'circle',
    padding: 4,
    title: '⑧ AI 챗봇',
    description:
      '상권명이나 행정동 이름을 입력해 분석을 요청할 수 있습니다. 자연어로 궁금한 상권 정보를 질문해 보세요.'
  },
  {
    selector: '#spotOpen',
    padding: 2,
    radius: '24px',
    contain: '#viewTabs',
    title: '⑨ 입지분석',
    description:
      '이 자리 어때요? 버튼을 누르면 별도의 입지분석 화면으로 이동합니다. 지도에서 관심 위치를 선택하고 업종, 탐색 반경, 거리 기준, 영업 시간대 등을 설정해 입지 조건을 살펴볼 수 있습니다.'
  }
];

const tutorial = new TutorialManager(tutorialSteps);

document.getElementById('tutorialStart')
  ?.addEventListener('click', () => tutorial.start());
// 모듈 스크립트가 화면 부품을 구성한 뒤 첫 안내를 표시한다.
const startInitialTutorial = () => {
  requestAnimationFrame(() => tutorial.start({ showChatOnExit: true }));
};
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startInitialTutorial, { once: true });
} else {
  startInitialTutorial();
}
