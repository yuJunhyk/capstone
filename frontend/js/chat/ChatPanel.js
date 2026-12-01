import { ChatSession } from './Planner.js';
import { $, esc, fmt } from '../core/dom.js';
import { industryData, transitData } from '../state/ContextStore.js';
import { Component } from '../core/Component.js';

const HINT = 'Enter 전송 · Shift+Enter 줄바꿈';

const unitName = u => (u === 'hotplace' ? '주요상권' : '행정동');

const icon = {
  chat: '<svg class="ask-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3H3V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10M7 13h6"/></svg>',
  // 전송(엔터 기호) / 답변 중단(네모)
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 5v7a3 3 0 0 1-3 3H6"/><path d="m10 11-4 4 4 4"/></svg>',
  stop: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2"/></svg>',
  // 크게 보기 / 원래 크기로
  grow: '<svg class="max-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/></svg>',
  shrink:
    '<svg class="max-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10h-6V4M4 14h6v6M14 10l7-7M10 14l-7 7"/></svg>',
  close:
    '<svg class="ask-close" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
};

const status = text => {
  $('chatStatus').textContent = text;
};

function started() {
  $('chatEmpty').hidden = true;
  $('chatNew').hidden = false;
}

function button(parent, label, handler) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.onclick = handler;
  parent.appendChild(b);
  return b;
}

// 처리 방식과 모델 연결 상태.
function engineLine(text, on) {
  $('chatModel').classList.toggle('is-on', on);
  $('chatModel').querySelector('span').textContent = text;
}

// 예시 질문. 기본 검색은 단위를 스스로 바꾸지 않으므로, 예시가 가리키는 단위로 먼저 바꾼다.
const examples = [
  ['서면역7번 출구 상권 분석해줘', 'hotplace'],
  ['남포동 분석해줘', 'dong'],
  ['매출 상위 5곳', 'hotplace'],
  ['보행로 경사 가파른 동네 5곳', 'dong'],
];

function safeLink(parent, label, url) {
  try {
    const u = new URL(url, location.href);
    if (!['http:', 'https:'].includes(u.protocol)) return;
    const a = document.createElement('a');
    a.textContent = label;
    a.href = u.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    parent.appendChild(a);
  } catch {}
}

// 에이전트가 쓴 문장 말풍선. 숫자는 아래 표가 자료에서 계산한 값이다.
function replyBubble(text, tagged = true) {
  const bubble = document.createElement('div');
  bubble.className = 'chat-reply';
  const tag = document.createElement('span');
  tag.className = 'chat-reply-tag';
  tag.textContent = '에이전트';
  const p = document.createElement('p');
  p.textContent = text;
  // "에이전트" 꼬리표는 모델이 쓴 글에만 붙인다. 바로 처리한 답의 문장은 틀에 맞춘 글이다.
  if (tagged) bubble.append(tag, p);
  else bubble.append(p);
  return bubble;
}

/** 질문 창. 첫 화면은 흐린 지도 위 가운데 대화창, 지도 화면에서는 오른쪽 아래 채팅 버튼으로 여는 창이다. 같은 요소의 배치만 바뀌고 대화 내역은 하나다. */
export class ChatPanel extends Component {
  #ai;
  #session;
  #previous = null;
  #busy = false;
  #turn = 0;
  #open = false;
  #closeTimer;
  #pending = null;
  #landing = false;
  #quietUnit = false;
  #unread = false;
  #voice = null;
  #asked = '';
  #host;
  #log;
  #input;
  #mic;
  // 녹음 중 중간 글은 회색 기울임으로 보이기만 하고 보내지 않는다. 녹음 전에 적어 둔 글(기준 글) 뒤에 띄어 붙인다.
  // 최종 글이 오면 바꾸고, 취소·실패로 끝나면 기준 글로 되돌린다.
  #voiceNote;
  #resultSelection = 0;
  constructor(app) {
    super(app);
    this.#ai =
      typeof this.app.ai !== 'undefined'
        ? this.app.ai
        : {
            status: async () => ({
              configured: false,
            }),
            cancel() {},
            interpret: async () => {
              throw Error('에이전트를 불러오지 못했습니다.');
            },
          };
    this.#session = new ChatSession();
    this.#host = document.createElement('section');
    this.#host.className = 'chat-anchor';
    this.#host.setAttribute('aria-label', '질문');
    this.#host.innerHTML = `<div class="chat-search-bar">
    <form id="chatForm" class="chat-form"><label for="chatInput">질문</label><div class="chat-compose"><textarea id="chatInput" maxlength="500" rows="1" placeholder="상권이나 동네 이름, 궁금한 내용을 입력하세요" aria-describedby="chatStatus"></textarea><button type="button" class="chat-mic" aria-label="음성으로 입력" aria-pressed="false" hidden>${icon.mic}</button><button id="chatSend" class="primary" type="submit" aria-label="전송" title="전송 (Enter)">${icon.send}</button><button id="chatCancel" type="button" aria-label="답변 중단 (Esc)" title="답변 중단 (Esc)" hidden>${icon.stop}</button></div></form>
    <button id="startReturn" class="start-return" type="button" aria-label="채팅 열기" aria-controls="chatWindow" aria-expanded="false">${icon.chat}${icon.close}</button>
  </div>
  <button id="chatLauncher" class="chat-launcher" aria-label="질문 열기" aria-controls="chatWindow" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3H3V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10M7 13h6"/></svg></button>
  <section id="chatWindow" class="chat-window" role="dialog" aria-labelledby="chatTitle" hidden>
    <header class="chat-head"><div class="chat-head-text"><h2 id="chatTitle"><span class="start-only">부산 상권분석</span><span class="map-only">채팅</span></h2><label class="sr-only" for="chatEngine">질문 처리 방식</label><select id="chatEngine" disabled><option value="basic">연결 확인 중</option></select></div>
      <div class="chat-head-tools"><p id="chatModel" class="chat-model start-only" role="status"><i aria-hidden="true"></i><span>연결 확인 중…</span></p>
        <button id="startMap" class="chat-tool start-only" type="button">지도에서 직접 탐색 <span aria-hidden="true">↗</span></button>
        <button id="chatNew" class="chat-tool" type="button" hidden>새 대화</button>
        <button id="guideOpen" class="chat-icon map-only" type="button" aria-label="이용 안내" title="이용 안내" aria-controls="startGuide" aria-expanded="false">?</button>
        <button id="chatMax" class="chat-icon map-only" type="button" aria-label="크게 보기" title="크게 보기" aria-pressed="false">${icon.grow}${icon.shrink}</button></div></header>
    <aside id="startGuide" class="start-guide" hidden><strong>이렇게 써 보세요</strong><p>상권이나 동네 이름을 적거나 말하면 지도로 넘어가 결과를 보여 드립니다. 두세 곳을 적으면 비교합니다.</p><p>주요상권 55곳과 행정동 206곳 가운데에서 찾고, 이름이 겹치면 고를 수 있게 물어봅니다. 숫자는 화면 자료에서 계산하며, 에이전트는 요청의 뜻만 해석합니다.</p><button id="dismissGuide" type="button">확인했어요</button></aside>
    <div id="chatMessages" class="chat-messages" role="region" aria-label="대화 내역" tabindex="0">
      <div id="chatEmpty" class="chat-empty"><h3>무엇을 분석해 드릴까요?</h3><p>상권이나 동네 이름을 적거나 말해 주세요.</p><p id="chatEmptyNote" class="chat-empty-note" hidden></p><div class="chat-examples" aria-label="예시 질문"></div></div>
    </div>
    <p id="chatStatus" class="chat-status" role="status">${HINT}</p>
  </section>`;
    document.body.appendChild(this.#host);
    this.#log = $('chatMessages');
    this.#input = $('chatInput');
    this.#mic = this.#host.querySelector('.chat-mic');
    this.#viewport();
    window.visualViewport?.addEventListener('resize', (...args) => this.#viewport(...args));
    window.visualViewport?.addEventListener('scroll', (...args) => this.#viewport(...args));
    window.addEventListener('resize', () => {
      this.#viewport();
      if (this.#open && !this.#landing && innerWidth <= 1050 && !$('workspace').classList.contains('is-collapsed'))
        this.app.layout.setCollapsed(true);
    });
    this.#input.addEventListener('input', (...args) => this.#grow(...args));
    $('startReturn').onclick = () => this.#toggle(!this.#open);
    $('startMap').onclick = () => this.#showMap(false);
    $('chatMax').onclick = () => this.#maximize(!document.body.classList.contains('chat-is-max'));
    $('guideOpen').onclick = () => {
      const g = $('startGuide');
      g.hidden = !g.hidden;
      $('guideOpen').setAttribute('aria-expanded', String(!g.hidden));
    };
    $('dismissGuide').onclick = () => {
      $('startGuide').hidden = true;
      $('guideOpen').setAttribute('aria-expanded', 'false');
      try {
        localStorage.setItem('commercial-guide-v1', 'seen');
      } catch {}
      this.#input.focus();
    };
    $('chatLauncher').onclick = () => this.#toggle(true);
    if ($('queryOpen')) {
      $('queryOpen').setAttribute('aria-controls', 'chatWindow');
      $('queryOpen').onclick = () => {
        if (this.#landing) return;
        this.#toggle(!this.#open);
      };
    }
    // 가운데 대화창은 첫 화면이라 Esc 로 닫지 않는다. 옆 패널만 접는다.
    // Esc 순서: 음성 녹음·받아 적는 중이면 음성 모듈이 먼저 가로챈다 → 답(첫 답·근거 답)을 기다리는 중이면 중단(첫 화면 포함) → 열린 dialog 가 있으면 그쪽 → 지도 화면이면 패널 접기.
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (this.#busy || this.#pending?.follow) {
        e.preventDefault();
        this.#abort();
        return;
      }
      if (document.querySelector('dialog[open]')) return;
      if (this.#open && !this.#landing) {
        e.preventDefault();
        this.#toggle(false);
      }
    });
    document.addEventListener('focusin', e => {
      if (
        this.#landing ||
        !this.#open ||
        this.#host.contains(e.target) ||
        e.target.closest('.select-menu') ||
        document.querySelector('dialog[open]')
      )
        return;
      const a = e.target.getBoundingClientRect(),
        b = $('chatWindow').getBoundingClientRect();
      if (a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom) this.#toggle(false, false);
    });
    this.#ai.status().then(info => {
      $('chatEngine').replaceChildren();
      for (const [value, label] of [
        ...(info.configured ? [['agent', '에이전트']] : []),
        ['basic', '기본 검색'],
      ]) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        $('chatEngine').appendChild(option);
      }
      $('chatEngine').value = info.configured ? 'agent' : 'basic';
      $('chatEngine').disabled = this.#busy;
      engineLine(info.configured ? '에이전트 · 맥북에서 실행' : '기본 검색만 가능', info.configured);
      $('chatEmptyNote').hidden = info.configured;
      $('chatEmptyNote').textContent = '지금은 기본 검색만 됩니다. Ollama 를 켜면 에이전트를 씁니다.';
    });
    $('chatEngine').onchange = () => {
      const agent = $('chatEngine').value === 'agent';
      engineLine(agent ? '에이전트 · 맥북에서 실행' : '기본 검색 · 정해진 문형만', agent);
    };
    for (const [text, unit] of examples)
      button(this.#host.querySelector('.chat-examples'), text, () => {
        if (this.#busy) return;
        if ($('chatEngine').value !== 'agent' && this.state.unit !== unit) this.app.unitSwitcher.set(unit);
        this.#submit(text);
      });
    // 화면에서 단위를 바꾸면 직전 결과("그중 첫 번째" 등)는 다른 단위의 것이라 잇지 않는다. 질문 창이 바꾼 경우는 결과를 잇는다.
    window.addEventListener('unit-change', () => {
      if (this.#quietUnit) return;
      this.#previous = null;
      this.#session.pending = null;
      if ($('chatEmpty').hidden)
        this.#add(
          (this.state.unit === 'hotplace'
            ? '주요상권 ' + this.app.units.data.records.length + '곳'
            : '행정동 ' + this.app.units.data.records.length + '곳') +
            ' 화면으로 바꿨습니다. 이제 이 범위에서 찾습니다.',
        );
    });
    $('chatCancel').onclick = (...args) => this.#abort(...args);
    // 새 대화: 내역·세션을 비운다. 지도 화면은 그대로 둔다.
    // 브라우저 확인 창(confirm)은 뜨지 않는 환경이 있어, 3초 안에 한 번 더 누르면 지운다.
    let newTimer;
    const disarm = () => {
      clearTimeout(newTimer);
      delete $('chatNew').dataset.armed;
      $('chatNew').textContent = '새 대화';
    };
    $('chatNew').onclick = () => {
      if (!$('chatNew').dataset.armed) {
        $('chatNew').dataset.armed = '1';
        $('chatNew').textContent = '한 번 더 눌러 지우기';
        newTimer = setTimeout(disarm, 3000);
        return;
      }
      disarm();
      if (this.#busy || this.#pending?.follow) {
        this.#ai.cancel();
        this.#finishProgress();
        this.#loading(false);
      }
      this.#turn++;
      this.#previous = null;
      this.#session.history = [];
      this.#session.snapshots = [];
      this.#session.pending = null;
      for (const n of this.#log.querySelectorAll('.chat-message')) n.remove();
      $('chatEmpty').hidden = false;
      $('chatNew').hidden = true;
      this.#input.value = '';
      this.#input.classList.remove('is-interim');
      this.#voiceNote.hidden = true;
      this.#grow();
      status(HINT);
      this.#input.focus();
    };
    document.addEventListener('DOMContentLoaded', (...args) => this.#voiceCheck(...args));
    window.addEventListener('load', (...args) => this.#voiceCheck(...args));
    window.addEventListener('voice-ready', (...args) => this.#voiceCheck(...args));
    this.#voiceNote = document.createElement('p');
    this.#voiceNote.className = 'chat-voice-note';
    this.#voiceNote.hidden = true;
    $('chatWindow').prepend(this.#voiceNote);
    if (typeof MutationObserver !== 'undefined')
      new MutationObserver(() => {
        if (this.#voice && !this.#recording()) this.#voiceEnd();
      }).observe(this.#mic, {
        attributes: true,
        attributeFilter: ['class'],
      });
    this.#input.addEventListener('input', () => {
      this.#voiceNote.hidden = true;
    });
    this.#mic.onclick = () => {
      if (!this.app.voice) return;
      if (!this.#recording()) {
        // 새로 녹음하면 입력창을 비워 이번에 받아 적은 글만 보이게 한다. 취소하거나 실패하면 before 를 되돌린다.
        this.#voice = {
          before: this.#input.value,
        };
        this.#input.value = '';
        this.#grow();
        this.#voiceNote.hidden = true;
      }
      this.app.voice.toggle(this.#mic, {
        onInterim: t => {
          const text = String(t || '').trim();
          if (text && this.#voice) this.#voiceShow(text, true);
        },
        onText: t => {
          const text = String(t || '').trim();
          if (!this.#voice)
            this.#voice = {
              before: this.#input.value,
            };
          if (text) this.#voiceShow(text, false);
          else this.#input.value = this.#voice.before;
          this.#input.classList.remove('is-interim');
          this.#voice = null;
          this.#grow();
          this.#voiceNote.hidden = true; // 고친 곳은 따로 알리지 않는다
          this.#input.focus();
        },
        onStatus: t => status(t),
        onError: m => {
          this.#voiceEnd();
          status(m);
        },
      });
    };
    $('chatForm').onsubmit = e => {
      e.preventDefault();
      this.#send(this.#input.value);
    };
    this.#input.onkeydown = e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        this.#send(e.currentTarget.value);
      }
    };
    this.#showStart();
  }
  #viewport() {
    const v = window.visualViewport;
    this.#host.style.setProperty('--chat-viewport', (v?.height || innerHeight) + 'px');
    this.#host.style.setProperty(
      '--chat-keyboard',
      Math.max(0, innerHeight - (v?.height || innerHeight) - (v?.offsetTop || 0)) + 'px',
    );
  }
  // 가운데 대화창에서는 입력줄이 내용만큼 자란다. 옆 패널에서는 한 줄로 둔다.
  #grow() {
    this.#input.style.height = '';
    if (this.#landing) this.#input.style.height = Math.min(this.#input.scrollHeight, 168) + 'px';
  }
  // 새 답변 표시: 패널이 닫혀 있을 때 답이 끝나면 여는 버튼들 오른쪽 위에 작은 빨간 원을 띄운다. 패널을 열면 지운다.
  #labels() {
    $('startReturn').setAttribute(
      'aria-label',
      (this.#open ? '채팅 닫기' : '채팅 열기') + (this.#unread ? ' · 새 답변' : ''),
    );
    $('chatLauncher').setAttribute(
      'aria-label',
      '질문 열기' + (this.#busy ? ' · 요청 처리 중' : '') + (this.#unread ? ' · 새 답변' : ''),
    );
    const q = $('queryOpen');
    if (q) {
      if (this.#unread) q.setAttribute('aria-label', q.firstChild.textContent.trim() + ' · 새 답변');
      else q.removeAttribute('aria-label');
    }
  }
  #markUnread(value) {
    this.#unread = value;
    for (const b of ['startReturn', 'chatLauncher', 'queryOpen'].map(id => $(id)).filter(Boolean)) {
      let dot = b.querySelector('.chat-unread');
      if (!dot && value) {
        dot = document.createElement('span');
        dot.className = 'chat-unread';
        dot.setAttribute('aria-hidden', 'true');
        b.appendChild(dot);
      }
      if (dot) dot.hidden = !value;
    }
    this.#labels();
  }
  // 첫 화면(가운데 대화창)은 늘 열려 있으므로 띄우지 않는다.
  #answered() {
    if (!this.#landing && !this.#open) this.#markUnread(true);
  }
  // 튜토리얼은 실제 지도 기능을 보여 준 뒤 기존 채팅 첫 화면으로 돌아온다.
  beginTutorial() {
    this.#showMap(false);
    document.body.classList.add('tutorial-active');
  }

  endTutorial(showChat = false) {
    document.body.classList.remove('tutorial-active', 'tutorial-chat-step');
    if (showChat) this.#showStart();
  }

  #toggle(value, focus = true) {
    this.#open = value;
    clearTimeout(this.#closeTimer);
    const panel = $('chatWindow');
    panel.inert = !this.#open;
    $('chatForm').inert = !this.#open;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // 넓은 화면의 지도 화면에서는 카드가 열릴 때처럼 통째로 내려가며 닫힌다. 그동안은 카드 모양(is-open)을 그대로 둔다.
    const fold = !this.#open && !still && !this.#landing && innerWidth > 680 && this.#host.classList.contains('is-open');
    this.#host.classList.toggle('is-open', this.#open || fold);
    this.#host.classList.toggle('is-closing', fold);
    panel.classList.toggle('is-closing', !this.#open);
    if (this.#open) panel.hidden = false;
    else if (still) panel.hidden = true;
    else
      this.#closeTimer = setTimeout(() => {
        panel.hidden = true;
        this.#host.classList.remove('is-closing');
        if (!this.#open) this.#host.classList.remove('is-open');
      }, 180);
    $('chatLauncher').hidden = this.#open;
    document.body.classList.toggle('chat-is-open', this.#open);
    this.#markUnread(this.#open ? false : this.#unread);
    for (const id of ['chatLauncher', 'queryOpen', 'startReturn'])
      $(id)?.setAttribute('aria-expanded', String(this.#open));
    if (this.#open && !this.#landing && innerWidth <= 1050) this.app.layout.setCollapsed(true);
    if (focus) (this.#open ? this.#input : $('startReturn')).focus();
  }
  // 지도 화면의 창을 오른쪽에 세로로 꽉 차게 키우거나 되돌린다. body 클래스로 두어 지도 여백(Layout)도 따라 바뀐다.
  #maximize(value) {
    document.body.classList.toggle('chat-is-max', value);
    const b = $('chatMax'),
      label = value ? '원래 크기로' : '크게 보기';
    b.setAttribute('aria-pressed', String(value));
    b.setAttribute('aria-label', label);
    b.title = label;
    this.#log.scrollTop = this.#log.scrollHeight;
  }
  // 지도 화면으로. withChat 이면 옆 패널을 열어 둔다.
  // explore 가 거짓이면(답을 적용하고 넘어갈 때) 검색칸 대신 "검색·질문" 버튼에 초점을 둔다(휴대폰 자판이 뜨지 않게).
  #showMap(withChat = false, explore = true) {
    this.#landing = false;
    document.body.classList.remove('chat-start');
    document.querySelector('main').inert = false;
    $('chatWindow').setAttribute('aria-modal', 'false');
    $('startReturn').hidden = false;
    this.#toggle(withChat, false);
    this.#grow();
    if (this.app.mapView.ready) this.app.mapView.map.resize();
    (withChat
      ? this.#input
      : !explore
        ? $('startReturn')
        : $('workspace').classList.contains('is-collapsed')
          ? $('toggleControls')
          : $('search')
    ).focus();
    this.#log.scrollTop = this.#log.scrollHeight;
  }
  // 흐린 지도 위 가운데 대화창으로. 대화 내역은 그대로 이어진다.
  #showStart() {
    this.#landing = true;
    document.body.classList.add('chat-start');
    document.querySelector('main').inert = true;
    $('chatWindow').setAttribute('aria-modal', 'true');
    $('startReturn').hidden = true;
    this.#toggle(true);
    this.#grow();
    this.#log.scrollTop = this.#log.scrollHeight;
  }
  #add(text, role = 'assistant') {
    if (role === 'user') started();
    const node = document.createElement('article');
    node.className = 'chat-message ' + role;
    const p = document.createElement('p');
    p.textContent = text;
    node.appendChild(p);
    this.#log.appendChild(node);
    this.#log.scrollTop = this.#log.scrollHeight;
    return node;
  }
  #loading(value) {
    this.#busy = value;
    $('chatSend').disabled = value;
    $('chatSend').hidden = value;
    $('chatCancel').hidden = !value;
    this.#input.readOnly = value;
    $('chatEngine').disabled = value;
    this.#mic.disabled = value;
    this.#log.setAttribute('aria-busy', String(value));
    this.#host.classList.toggle('is-busy', value);
    this.#labels();
    for (const b of this.#host.querySelectorAll('.chat-examples button')) b.disabled = value;
  }
  // 기다리는 표시: 에이전트 말풍선 자리에 점 세 개와 경과 초만 보인다. 취소는 입력줄의 취소 버튼.
  #startProgress(request, text) {
    const node = this.#add('');
    node.classList.add('chat-pending');
    node.innerHTML =
      '<span class="chat-dots" role="img" aria-label="답변을 기다리는 중"><i></i><i></i><i></i></span><span class="chat-elapsed" aria-hidden="true">0초</span><span class="chat-esc-hint">Esc로 중단</span>';
    this.#pending = {
      node,
      request,
      text,
      timer: null,
    };
    request.started = performance.now();
    this.#pending.timer = setInterval(() => {
      if (!this.#pending || this.#pending.request.turn !== request.turn) return;
      node.querySelector('.chat-elapsed').textContent = Math.floor((performance.now() - request.started) / 1000) + '초';
    }, 1000);
    status('답변을 기다리는 중…');
    this.#log.scrollTop = this.#log.scrollHeight;
  }
  #finishProgress(message) {
    if (!this.#pending) return;
    clearInterval(this.#pending.timer);
    const node = this.#pending.node;
    this.#pending = null;
    if (message) {
      node.classList.remove('chat-pending');
      const p = document.createElement('p');
      p.textContent = message;
      node.replaceChildren(p);
    } else node.remove();
  }
  // 답을 기다리는 중에 멈춘다(중단 버튼·Esc). 요청을 끊고 원래 질문을 입력창에 되돌린다. 중단한 요청은 대화 이력에 남기지 않는다.
  #abort() {
    // 근거 답을 기다리던 중이면 첫 답은 이미 나갔다. 점만 지우고 질문은 되돌리지 않는다.
    // 차례 번호와 대기 질문은 그대로 둔다(첫 답의 후보 버튼이 계속 눌리게).
    if (this.#dropFollow()) {
      status('근거 답을 멈췄습니다.');
      return;
    }
    if (!this.#busy) return;
    const text = this.#pending?.text || this.#asked;
    this.#turn++;
    this.#session.pending = null;
    this.#ai.cancel();
    this.#finishProgress('중단했습니다.');
    this.#loading(false);
    this.#input.value = text;
    this.#grow();
    this.#input.focus();
    status('중단했습니다. 입력창에서 내용을 고쳐 다시 보낼 수 있어요.');
  }
  // 기다리던 근거 답을 끊는다: 브라우저 요청을 끊고 서버(/api/chat/cancel)에도 알려 모델 생성과 잠금을 바로 놓게 한 뒤
  // '근거 찾는 중' 점을 지운다. 기다리던 근거 답이 없으면 false.
  #dropFollow() {
    if (!this.#pending?.follow) return false;
    this.#ai.cancel();
    this.#finishProgress();
    return true;
  }
  // 음성 입력. 음성 모듈이 없거나 이 브라우저에서 못 쓰면 버튼을 숨긴다.
  #voiceCheck() {
    this.#mic.hidden = !(this.app.voice && this.app.voice.supported);
  }
  #recording() {
    return this.#mic.matches('.is-starting,.is-listening,.is-busy');
  }
  // 받아 적은 글만 보인다. 앞서 입력창에 있던 글(지난 녹음 결과 포함)에 이어 붙이지 않는다.
  #voiceShow(text, interim) {
    this.#input.value = text.slice(0, 500);
    this.#input.classList.toggle('is-interim', interim);
    this.#grow();
  }
  #voiceEnd() {
    if (!this.#voice) return;
    this.#input.value = this.#voice.before;
    this.#input.classList.remove('is-interim');
    this.#grow();
    this.#voice = null;
  }
  // 받아 적는 중에는 중간 글을 보내지 않는다.
  #send(text) {
    if (this.#voice && this.#recording()) {
      status('받아 적기가 끝난 뒤 보내 주세요.');
      return;
    }
    this.#submit(text);
  }
  // 질문 창이 단위를 바꾸는 동작은 조용히 실행한다(직전 결과를 잇기 위해).
  // '이 자리 어때요?' 동작이면 그 계산이 끝나면 풀리는 약속을 돌려준다.
  #run(id, actions, expected) {
    this.#quietUnit = true;
    try {
      return this.app.actions.execute(id, actions, expected);
    } finally {
      this.#quietUnit = false;
    }
  }
  // 가운데 대화창에서 화면에 적용했으면 지도로 넘어간다. 좁은 화면은 지도가 보이게 패널을 접는다.
  #afterApply() {
    if (this.#landing) this.#showMap(innerWidth > 680, false);
    else if (innerWidth <= 1050 && this.state.drawer) this.#toggle(false);
  }
  #rows(node, values, plan) {
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
// 근처 상권을 찾은 결과(거리가 붙은 행)는 수치를 물은 것이 아니므로 이름과 거리만 적는다. 순위·비교처럼 지표를 물은 결과만 수치를 적는다.
    const near = values.some(r => Number.isFinite(r.distance));
    const sub = r =>
      near
        ? Number.isFinite(r.distance)
          ? '약 ' + r.distance + 'km'
          : ''
        : esc(r.period || '') + (r.rank != null ? ' · 전체 ' + r.rank + '위' : '');
    wrap.innerHTML = `<table><thead><tr><th>이름</th>${near ? '' : '<th>수치</th>'}</tr></thead><tbody>${values.map((r, i) => `<tr><th>${i + 1}. ${esc(r.name)}<small>${sub(r)}</small></th>${near ? '' : `<td>${fmt(r.value)} ${esc(r.unit || '')}</td>`}</tr>`).join('')}</tbody></table>`;
    let feedback = null,
      controls = null;
    values.forEach((row, i) => {
      if (!plan.result?.data?.records.some(r => r.id === row.id)) return;
      const cell = wrap.querySelectorAll('tbody th')[i],
        meta = cell.querySelector('small');
      const target = document.createElement('button');
      target.type = 'button';
      target.className = 'chat-area-link';
      target.textContent = i + 1 + '. ' + row.name;
      target.dataset.chatArea = row.id;
      target.setAttribute('aria-label', row.name + ' 선택·상세 보기');
      cell.replaceChildren(target, meta);
      target.onclick = () => {
        if (this.#busy) {
          status('현재 요청이 끝나면 고를 수 있습니다.');
          return;
        }
        if (!feedback) {
          feedback = document.createElement('p');
          feedback.className = 'chat-feedback';
          controls = document.createElement('div');
          controls.className = 'chat-result-actions';
          const foot = node.querySelector('.chat-foot');
          if (foot) foot.before(feedback, controls);
          else node.append(feedback, controls);
        }
        try {
          const unit = plan.result.unit,
            actions = [
              {
                type: 'industry',
                value: plan.result.industry,
              },
              {
                type: 'metric',
                value: plan.result.metric,
              },
              {
                type: 'select',
                id: row.id,
              },
            ];
          if (unit && unit !== this.state.unit)
            actions.unshift({
              type: 'unit',
              value: unit,
            });
          this.#run('result-selection-' + ++this.#resultSelection, actions, this.app.actions.revision);
          const selected = {
            ...structuredClone(plan.result),
            ids: [row.id],
            rows: [structuredClone(row)],
            comparison: false,
            limit: null,
          };
          this.#previous = selected;
          const resultId = this.#session.remember(selected, true);
          this.#session.say('user', row.name + ' 선택');
          this.#session.say('assistant', row.name + '을(를) 선택하고 상세 정보를 열었습니다.');
          this.#turn++;
          this.#host.querySelectorAll('.chat-choices button').forEach(b => (b.disabled = true));
          feedback.textContent =
            (actions[0].type === 'unit' ? unitName(unit) + ' 화면으로 바꿨습니다. ' : '') +
            row.name +
            '을(를) 선택하고 상세 정보를 열었습니다.';
          status(feedback.textContent);
          controls.replaceChildren();
          this.#afterApply();
        } catch (e) {
          feedback.textContent = e.message;
          status('고르지 못했습니다. ' + e.message);
        }
      };
    });
    node.appendChild(wrap);
  }
  #present(plan, request) {
    if (plan.status === 'query') {
      const today = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Seoul',
      }).format(new Date());
      plan = {
        ...this.app.query.ask(plan.query, request.env, today),
        actions: [],
      };
    }
    // 인사·잡담·사용법 답: 말풍선 하나만 보인다. 직전 결과·대기 질문·화면은 건드리지 않는다.
    if (plan.status === 'chat') {
      const node = this.#add(request.reply ? '' : plan.message);
      if (request.reply) node.replaceChildren(replyBubble(request.reply));
      if (request.notice) {
        const p = document.createElement('p');
        p.className = 'chat-feedback chat-note';
        p.textContent = request.notice;
        node.appendChild(p);
      }
      this.#log.scrollTop = this.#log.scrollHeight;
      status('답변 완료');
      return;
    }
    // 카드 순서: 에이전트 말풍선 → 결과 표·후보 버튼 → 단위 안내·적용 → 맨 아래 작은 줄(걸린 시간).
    const hasRows = Array.isArray(plan.rows) && plan.rows.length > 0;
    const node = this.#add(hasRows ? '조회 결과' : plan.message);
    if (request.reply) node.prepend(replyBubble(request.reply, !request.fast));
    if (request.notice) {
      const p = document.createElement('p');
      p.className = 'chat-feedback chat-note';
      p.textContent = request.notice;
      node.appendChild(p);
    }
    if (plan.rows) this.#rows(node, plan.rows, plan);
    // 합계·차이 문장(Planner 가 계산). 표가 있으면 머리가 '조회 결과'라 message 가 보이지 않으므로 표 아래에 따로 적는다
    if (plan.summary && hasRows) {
      const p = document.createElement('p');
      p.className = 'chat-summary';
      p.textContent = plan.summary;
      node.appendChild(p);
    }
    if (plan.assumptions?.length) {
      const p = document.createElement('p');
      p.className = 'chat-feedback chat-note';
      p.textContent = plan.assumptions.join(' ');
      node.appendChild(p);
    }
    for (const d of plan.documents || []) {
      const p = document.createElement('p');
      p.textContent = d.text;
      node.appendChild(p);
      if (d.action === 'open_spot') {
        // 이 자리 어때요? 는 지도 위에 씌우는 화면이라 주소로 가지 않고 탭을 연다.
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chat-link';
        b.textContent = d.title + ' · ' + d.status;
        b.onclick = () => this.app.spotLauncher?.open();
        node.appendChild(b);
      } else safeLink(node, d.title + ' · ' + d.status, d.url);
    }
    for (const url of plan.sources || []) {
      const p = document.createElement('p');
      safeLink(p, '자료 출처', url);
      node.appendChild(p);
    }
    if (plan.status === 'needs_clarification') {
      // "먼저 선택해 주세요"처럼 고를 후보가 없는 안내는 대기 질문으로 남기지 않는다.
      this.#session.pending = plan.standalone
        ? null
        : {
            message: plan.question || request.text,
            missing: plan.missing || 'area',
            revision: request.revision,
            env: request.env,
          };
      const choices = document.createElement('div');
      choices.className = 'chat-choices';
      node.appendChild(choices);
      const choose = selected => {
        if (request.turn !== this.#turn) return;
        choices.querySelectorAll('button').forEach(b => (b.disabled = true));
        const question = (plan.question || request.text).replace(plan.alias, selected.map(c => c.name).join('와 '));
        if (plan.proposal) {
          const proposal = structuredClone(plan.proposal);
          proposal.status = 'ready';
          proposal.missing = 'none';
          proposal.resume = false;
          for (const key of ['mentions', 'exclude_mentions'])
            proposal[key] = proposal[key].flatMap(x => (x === plan.alias ? selected.map(c => c.name) : [x]));
          this.#submit(question, {
            ...request,
            proposal,
          });
        } else
          this.#submit(question, {
            ...request,
            continuation: true,
          });
      };
      if (plan.selection_count > 1 && plan.candidates?.length) {
        const selected = new Set(),
          targets = [];
        const count = document.createElement('p');
        count.className = 'chat-feedback';
        count.textContent = '0 / ' + plan.selection_count + '곳 선택';
        choices.appendChild(count);
        for (const candidate of plan.candidates) {
          const b = button(choices, candidate.name, () => {
            if (request.turn !== this.#turn) return;
            if (selected.has(candidate.id)) selected.delete(candidate.id);
            else if (selected.size < plan.selection_count) selected.add(candidate.id);
            for (const [id, target] of targets) target.setAttribute('aria-pressed', String(selected.has(id)));
            count.textContent = selected.size + ' / ' + plan.selection_count + '곳 선택';
            confirm.disabled = selected.size !== plan.selection_count;
          });
          b.setAttribute('aria-pressed', 'false');
          targets.push([candidate.id, b]);
        }
        const confirm = button(choices, '선택한 ' + plan.selection_count + '곳 비교', () =>
          choose(plan.candidates.filter(c => selected.has(c.id))),
        );
        confirm.disabled = true;
        confirm.dataset.confirmAreas = 'true';
      } else for (const candidate of plan.candidates || []) button(choices, candidate.name, () => choose([candidate]));
      if (plan.missing === 'criterion')
        for (const [label, text] of [
          ['매출 높은 세 곳', '매출 높은 세 곳부터'],
          ['점포 수 낮은 세 곳', '점포 수 낮은 세 곳부터'],
        ])
          button(choices, label, () => this.#submit(text));
      if (plan.missing === 'competition_proxy')
        button(choices, '점포 수 기준으로 보기', () => this.#submit('점포 수 적은 순서로 보여줘'));
      if (!choices.children.length) choices.remove();
    } else this.#session.pending = null;
    let resultId = null;
    if (plan.result) {
      plan.result.query_id = 'local-' + request.turn;
      plan.result.unit = plan.result.unit || plan.result.data?.meta?.unit || this.state.unit;
      plan.result.comparison = !!(plan.comparison || plan.actions?.some(a => a.type === 'compare'));
      this.#previous = structuredClone(plan.result);
      resultId = this.#session.remember(plan.result, false);
    }
    let completion = '조회 완료';
    if (plan.actions?.length) {
      const switching = plan.actions.find(a => a.type === 'unit');
      if (switching) {
        const p = document.createElement('p');
        p.className = 'chat-unit-note';
        p.textContent =
          '이 결과는 ' +
          unitName(switching.value) +
          ' 자료입니다. 적용하면 ' +
          unitName(switching.value) +
          ' 화면으로 바꿉니다.';
        node.appendChild(p);
      }
      const controls = document.createElement('div');
      controls.className = 'chat-result-actions';
      node.appendChild(controls);
      const feedback = document.createElement('p');
      feedback.className = 'chat-feedback';
      node.appendChild(feedback);
      const id = 'action-' + request.turn;
      const apply = expected => {
        try {
          const job = this.#run(id, plan.actions, expected);
          if (resultId) this.#session.applied(resultId, true);
          applyButton.disabled = true;
          applyButton.hidden = true;
          const selected = plan.actions.find(a => a.type === 'select');
          completion = plan.spot
            ? "'이 자리 어때요?' 화면을 열었습니다."
            : (switching ? unitName(switching.value) + ' 화면으로 바꿨습니다. ' : '') +
              (selected
                ? (plan.rows?.find(r => r.id === selected.id)?.name || '고른 곳') + ' 선택 · 상세 정보를 열었습니다.'
                : '지도에 적용했습니다.');
          feedback.textContent = completion;
          feedback.classList.add('chat-done');
          status(completion);
          this.#afterApply();
          if (job) this.#spotAnswer(job, node, plan);
        } catch (e) {
          feedback.textContent = e.message;
          completion = '적용하지 못했습니다. ' + e.message;
          status(completion);
        }
      };
      const applyButton = button(controls, '현재 화면에 적용', () => apply(this.app.actions.revision));
      applyButton.className = 'primary';
      if (plan.auto && request.revision === this.app.actions.revision) apply(request.revision);
      else if (plan.auto) {
        feedback.textContent = '요청 후 화면이 바뀌어 자동 적용하지 않았습니다.';
        completion = feedback.textContent;
      } else completion = '조회 결과를 확인하고 현재 화면에 적용할 수 있습니다.';
    }
    // 맨 아래 작은 줄: 걸린 시간만 적는다. 모델 없이 바로 처리해 0.0초로 반올림되는 답은 적지 않는다
    // ('이 자리 어때요?'처럼 뒤에서 도는 계산 시간이 빠져 있어 오해를 부른다).
    const foot = document.createElement('div');
    foot.className = 'chat-foot';
    const seconds = request.started ? ((performance.now() - request.started) / 1000).toFixed(1) : null;
    if (seconds && seconds !== '0.0') {
      const meta = document.createElement('small');
      meta.className = 'chat-meta';
      meta.textContent = seconds + '초';
      foot.appendChild(meta);
    }
    if (foot.children.length) node.appendChild(foot);
    this.#log.scrollTop = this.#log.scrollHeight;
    status(
      ['needs_clarification', 'clarify'].includes(plan.status)
        ? '추가 선택 또는 입력이 필요합니다.'
        : plan.status === 'unsupported'
          ? '요청을 실행하지 않았습니다. 답변의 안내를 확인해주세요.'
          : completion,
    );
  }
  // '이 자리 어때요?' 계산이 끝나면 돌려받은 값으로 틀 문장(SpotIntent.say)을 붙인다.
  // 판정·점수·순위는 화면의 판정 칸·추천 순위와 같은 값이고 모델이 쓰지 않는다. 그동안 입력창은 열려 있다.
  async #spotAnswer(job, node, plan) {
    const p = document.createElement('p'),
      foot = node.querySelector('.chat-foot');
    p.className = 'chat-summary';
    p.textContent = plan.spot?.view === 'rank' ? '동네마다 분석하는 중…' : '계산하는 중…';
    if (foot) foot.before(p);
    else node.appendChild(p);
    const out = await Promise.resolve(job).catch(() => null);
    p.textContent = this.app.spotIntent.say(out, plan.spot);
    this.#session.say('assistant', p.textContent);
    this.#log.scrollTop = this.#log.scrollHeight;
    status(out && !out.error ? "'이 자리 어때요?' 결과를 적었습니다." : p.textContent);
    this.#answered();
  }
  // 첫 답 아래에 근거 답을 이어 붙인다. 기다리는 동안 점 세 개를 다시 보이고 Esc로 멈출 수 있다.
  // 숫자 검사를 통과한 문장이 오는 대로 말풍선에 한 문장씩 더한다(점 세 개는 말풍선 아래에 남아 쓰는 중임을 보인다).
  // 기다리는 동안 입력창은 열려 있다. 새 질문을 보내면 #submit 이 이 요청을 끊는다(#dropFollow).
  // 근거가 없거나 시간이 넘으면 조용히 첫 답만 남긴다. 문장이 이미 보였으면 그 문장은 남긴다.
  async #follow(follow, request) {
    this.#startProgress({ turn: request.turn }, request.text);
    this.#pending.follow = true;
    const started = performance.now();
    let answer = null,
      node = null,
      text = null;
    const pending = this.#pending.node;
    const show = sentence => {
      if (request.turn !== this.#turn) return;
      if (!node) {
        node = document.createElement('article');
        node.className = 'chat-message assistant chat-answer is-streaming';
        const bubble = replyBubble('');
        text = bubble.querySelector('p');
        node.appendChild(bubble);
        if (pending.isConnected) pending.before(node);
        else this.#log.appendChild(node);
      }
      const span = document.createElement('span');
      span.className = 'chat-sentence';
      span.textContent = (text.childNodes.length ? ' ' : '') + sentence;
      text.appendChild(span);
      status('근거 답을 쓰는 중…');
      this.#log.scrollTop = this.#log.scrollHeight;
    };
    try {
      answer = await this.#ai.answer(follow, show);
    } catch {
      // 사용자가 멈춤. #abort가 점을 지웠다. 이미 보인 문장은 남기고 멈췄다고 적는다
      if (node) {
        node.classList.remove('is-streaming');
        node.appendChild(this.#note('중단했습니다.', 'chat-stopped'));
      }
      return;
    }
    if (request.turn !== this.#turn) return;
    this.#finishProgress();
    if (!answer) {
      if (node) {
        // 문장 몇 개를 보인 뒤 끊겼다(시간 초과 등)
        node.classList.remove('is-streaming');
        node.appendChild(this.#note('근거 답이 끝까지 오지 않았습니다.', 'chat-stopped'));
        this.#session.say('assistant', text.textContent);
      } else if (follow.fallback) {
        // 대화로 고른 말은 첫 말풍선에 기다림 글만 보였으므로, 근거 답이 없으면 모델의 대화 답을 보인다
        this.#add('').replaceChildren(replyBubble(follow.fallback));
        this.#session.say('assistant', follow.fallback);
      }
      this.#log.scrollTop = this.#log.scrollHeight;
      status('답변 완료');
      return;
    }
    if (!node) show(answer.text);
    // 끝 줄의 글이 최종 글이다. 흘려 보인 문장과 같지만 다르면 최종 글로 맞춘다
    else if (text.textContent !== answer.text) text.textContent = answer.text;
    node.classList.remove('is-streaming');
    // 답이 읽은 근거의 제목을 붙인다. 주소가 있는 근거는 원문으로 잇는다.
    if (answer.sources.length) {
      const p = document.createElement('p');
      p.className = 'chat-sources';
      const label = document.createElement('span');
      label.className = 'chat-sources-label';
      label.textContent = '근거';
      p.appendChild(label);
      answer.sources.forEach((s, i) => {
        if (i) p.append(' · ');
        if (/^https?:\/\//.test(s.source)) safeLink(p, s.title, s.source);
        else p.append(s.title);
      });
      node.appendChild(p);
    }
    if (answer.partial) node.appendChild(this.#note('근거 답이 끝까지 오지 않았습니다.', 'chat-stopped'));
    const foot = document.createElement('div');
    foot.className = 'chat-foot';
    const meta = document.createElement('small');
    meta.className = 'chat-meta';
    meta.textContent = '근거 답 ' + ((performance.now() - started) / 1000).toFixed(1) + '초';
    foot.appendChild(meta);
    node.appendChild(foot);
    this.#session.say('assistant', answer.text);
    this.#log.scrollTop = this.#log.scrollHeight;
    status('답변 완료');
    this.#answered();
  }
  #note(text, className) {
    const p = document.createElement('p');
    p.className = className;
    p.textContent = text;
    return p;
  }
  async #submit(text, continuation = null) {
    if (this.#busy || !text.trim()) return;
    if (text.length > (continuation?.proposal ? 1000 : 500)) {
      status('500자 이내로 입력해주세요.');
      return;
    }
    // 근거 답을 기다리는 중에 새 질문이 오면 그 근거 답은 버린다(앞 질문의 첫 답은 남는다).
    this.#dropFollow();
    this.#turn++;
    this.#asked = text;
    this.#host.querySelectorAll('.chat-choices button').forEach(b => (b.disabled = true));
    // 다른 단위의 직전 결과는 지금 화면 자료에 없으므로 기본 검색에 넘기지 않는다.
    const prior = this.#previous?.unit && this.#previous.unit !== this.state.unit ? null : this.#previous;
    let follow = null;
    let request = {
      text,
      turn: this.#turn,
      revision: continuation?.revision ?? this.app.actions.revision,
      env: continuation?.env || this.app.actions.env(),
      previous: continuation?.previous || prior,
      label: continuation?.label || '기본 검색',
      session: this.#session,
    };
    const useAI = $('chatEngine').value === 'agent' && !continuation?.continuation;
    this.#add(text, 'user');
    this.#input.value = '';
    this.#input.classList.remove('is-interim');
    this.#voiceNote.hidden = true;
    this.#grow();
    this.#loading(true);
    status('답변을 기다리는 중…');
    await new Promise(resolve => requestAnimationFrame(resolve));
    if (request.turn !== this.#turn) return;
    try {
      if (!this.app.context.data || !industryData || !transitData || !this.app.context.evidence)
        throw Error('자료를 읽는 중입니다. 잠시 후 다시 요청해주세요.');
      let plan;
      const legacy = this.app.commands.plan(text, request.env, request.previous);
      // 기본 검색 모드에서만 기본 검색의 원문 찾기(뜻·정의·출처, 역 승하차, 주민등록 인구·연령)로 바로 답한다.
      // 에이전트 모드에서는 이런 질문도 모델에 보내 근거 답(자료 카드·설명 조각)으로 답한다.
      if (
        !useAI &&
        legacy.status === 'query' &&
        !this.#session.pending &&
        !/그중|아까|이\s*둘|그\s*둘/.test(text)
      )
        plan = legacy;
      else if (continuation?.proposal) {
        // 후보를 고른 뒤 잇는 계획. 에이전트 계획이면 단위 바꾸기도 다시 붙인다.
        if (useAI && this.#ai.compile) {
          const built = this.#ai.compile(continuation.proposal, text, request, this.#session);
          plan = built.plan;
          request = {
            ...built.request,
            reply: '',
            label: request.label,
          };
        } else plan = this.app.planner.build(continuation.proposal, request.env, this.#session, text);
      } else if (useAI) {
        // 쉬운 요청은 모델을 부르지 않고 바로 처리한다. 규칙이 못 푸는 말만 모델로 보낸다.
        const began = performance.now(),
          quick = this.#ai.fast ? this.#ai.fast(text, request, this.#session) : null;
        if (quick) {
          plan = quick.plan;
          request = {
            ...quick.request,
            started: began,
            fast: true,
            label: '바로 처리',
            reply: quick.reply || '',
            normalized: quick.normalized,
          };
        } else {
          this.#startProgress(request, text);
          const ai = await this.#ai.interpret(text, request);
          if (request.turn !== this.#turn) return;
          plan = ai.plan;
          follow = ai.follow || null;
          if (ai.request)
            request = {
              ...ai.request,
              started: request.started,
            };
          Object.assign(request, {
            label: ai.label,
            notice: ai.notice,
            reply: ai.reply || '',
            normalized: ai.normalized,
          });
        }
      } else
        plan =
          this.app.planner.greet(text, [this.app.actions.envFor('hotplace'), this.app.actions.envFor('dong')]) ||
          this.app.commands.plan(text, request.env, request.previous);
      this.#session.say('user', text);
      this.#session.say('assistant', request.reply || plan.message || '조회 결과');
      this.#finishProgress();
      this.#present(plan, request);
      this.#answered();
      if (follow) {
        // 첫 답이 나왔으니 입력창을 연다. 근거 답은 아래에서 따로 기다린다.
        this.#loading(false);
        await this.#follow(follow, request);
      }
    } catch (e) {
      if (request.turn !== this.#turn) return;
      this.#finishProgress();
      this.#add(
        '요청을 처리하지 못했습니다. 입력창의 요청을 고치거나 다시 보내 주세요.' +
          (/[가-힣]/.test(e?.message || '') ? ' (' + e.message + ')' : ''),
      );
      this.#input.value = text;
      this.#grow();
      status('처리하지 못했습니다.');
      this.#answered();
    } finally {
      if (request.turn === this.#turn) {
        this.#finishProgress();
        const focusCancel = document.activeElement === $('chatCancel');
        this.#loading(false);
        if (focusCancel && this.#open) this.#input.focus();
      }
    }
  }
}
