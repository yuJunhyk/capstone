const RATE = 16000;

const MAX_SECONDS = 30;

const QUIET_SECONDS = 2;

const GRACE_SECONDS = 1.5;

const SILENT_SECONDS = 8;

const TIMEOUT_MS = 60000;

// 중간 결과: 말이 들린 뒤 2초마다, 녹음이 20초를 넘으면 요청이 커지므로 4초마다 보낸다. 앞 요청이 돌고 있으면 그 차례는 건너뛴다.
const INTERIM_SECONDS = 2;

const INTERIM_LONG_SECONDS = 4;

const INTERIM_LONG_AFTER = 20;

const INTERIM_TIMEOUT_MS = 15000;

// 마이크를 여는 데 0.3~1초가 걸려, 누르자마자 한 말의 첫머리("부경대"의 "부경")가 녹음에서 빠진다.
// 그래서 버튼에 마우스를 올리면 미리 열어 두고(허용해 둔 경우만), 녹음이 끝난 뒤에도 잠깐 열어 둔다. 그동안 브라우저의 마이크 표시가 켜져 있다.
const WARM_AFTER_MS = 20000;

const WARM_BEFORE_MS = 8000;

// 표본 빈도 낮추기: 출력 한 칸에 들어가는 입력 칸들의 평균을 쓴다(간단한 저역 거르기를 겸한다).
function downsample(input, from, to = RATE) {
  if (!input.length || from === to) return Float32Array.from(input);
  const out = new Float32Array(Math.floor((input.length * to) / from));
  if (from < to) {
    // 드물게 더 낮은 빈도면 선형 보간으로 늘린다
    for (let i = 0; i < out.length; i++) {
      const x = (i * from) / to,
        j = Math.floor(x),
        k = Math.min(j + 1, input.length - 1);
      out[i] = input[j] + (input[k] - input[j]) * (x - j);
    }
    return out;
  }
  let start = 0;
  for (let i = 0; i < out.length; i++) {
    const end = Math.min(input.length, Math.round(((i + 1) * from) / to));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = end > start ? sum / (end - start) : input[Math.min(start, input.length - 1)];
    start = end;
  }
  return out;
}

// 16비트 PCM 모노 WAV. 머리 44바이트 + 소리 2바이트씩.
function encodeWav(samples, rate = RATE) {
  const bytes = new Uint8Array(44 + samples.length * 2),
    view = new DataView(bytes.buffer);
  const text = (at, value) => {
    for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i);
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

// 큰 배열을 한 번에 펼치면 호출 스택이 넘치므로 32KB씩 나눠 글자로 바꾼다.
function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// 받아쓴 글: 앞뒤 공백·따옴표를 떼고 줄바꿈은 띄어쓰기로.
function cleanText(value) {
  return String(value ?? '')
    .trim()
    .replace(/^["'`“”‘’「」『』]+|["'`“”‘’「」『』]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const MIC = {
  audio: {
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
  },
};

const ICON =
  '<svg class="chat-mic-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="9" y="3" width="6" height="11.5" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg><span class="chat-mic-level" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';

const SERVER_MESSAGES = {
  invalid_audio: '녹음을 읽지 못했습니다. 다시 말해 주세요',
  empty_transcript: '소리를 알아듣지 못했습니다. 다시 말해 주세요',
  unavailable: '받아쓰기를 지금 쓸 수 없습니다. 잠시 뒤 다시 시도해 주세요',
  body_size: '녹음이 너무 깁니다. 30초 안으로 말해 주세요',
};

function call(s, name, ...values) {
  try {
    s.handlers?.[name]?.(...values);
  } catch (error) {
    console.error(error);
  }
}

// 버튼 모양: idle 기본, starting 마이크 켜는 중, listening 듣는 중, busy 받아 적는 중
function paint(button, mode) {
  button.classList.toggle('is-starting', mode === 'starting');
  button.classList.toggle('is-listening', mode === 'listening');
  button.classList.toggle('is-busy', mode === 'busy');
  button.setAttribute('aria-pressed', String(mode === 'starting' || mode === 'listening'));
  if (mode === 'busy') {
    button.setAttribute('aria-busy', 'true');
    if (!button.disabled) {
      button.disabled = true;
      button.dataset.voiceBusy = '1';
    }
  } else {
    button.removeAttribute('aria-busy');
    if (button.dataset.voiceBusy) {
      button.disabled = false;
      delete button.dataset.voiceBusy;
    }
  }
  if (mode !== 'listening') button.style.removeProperty('--level');
  button.title =
    {
      starting: '마이크를 켜는 중',
      listening: '다시 누르면 받아 적습니다 · Esc 취소',
      busy: '받아 적는 중',
    }[mode] || '음성으로 입력';
}

function micMessage(error) {
  const name = error?.name || '';
  if (/NotAllowed|Permission|Security/.test(name))
    return '마이크 사용을 허용해 주세요. 주소창 옆 사이트 설정에서 바꿀 수 있습니다';
  if (/NotFound|DevicesNotFound|Overconstrained/.test(name))
    return '마이크를 찾지 못했습니다. 마이크가 연결되어 있는지 확인해 주세요';
  if (/NotReadable|TrackStart|Abort/.test(name))
    return '마이크를 켜지 못했습니다. 다른 프로그램이 마이크를 쓰고 있는지 확인해 주세요';
  return '마이크를 켜지 못했습니다. 다시 시도해 주세요';
}

// 서버가 고친 곳 목록: [고치기 전, 고친 뒤] 글자 쌍만 남긴다.
function changeList(value) {
  return Array.isArray(value)
    ? value
        .filter(
          pair =>
            Array.isArray(pair) &&
            typeof pair[0] === 'string' &&
            typeof pair[1] === 'string' &&
            pair[0].trim() &&
            pair[0] !== pair[1],
        )
        .map(pair => [pair[0].trim(), pair[1].trim()])
    : [];
}

// 타이머·중간 요청·소리 받는 함수를 뗀다. 마이크는 그대로 둔다.
function detach(s) {
  clearInterval(s.timer);
  if (s.partial) {
    s.partial.abort();
    s.partial = null;
  }
  if (s.track) s.track.onended = null;
  if (s.node) {
    s.node.onaudioprocess = null;
    if (s.node.port) s.node.port.onmessage = null;
  }
}

// 마이크와 소리 처리기를 닫는다. 여러 번 불러도 된다.
function closeAudio(a) {
  a.stream?.getTracks().forEach(track => track.stop());
  try {
    a.source?.disconnect();
  } catch {}
  try {
    a.node?.disconnect();
  } catch {}
  try {
    a.mute?.disconnect();
  } catch {}
  if (a.context && a.context.state !== 'closed')
    try {
      a.context.close()?.catch?.(() => {});
    } catch {}
  a.stream = a.source = a.node = a.mute = a.context = null;
}

// 마이크·소리 처리기·타이머·중간 요청을 모두 정리한다. 여러 번 불러도 된다.
function release(s) {
  detach(s);
  closeAudio(s);
}

function merge(chunks, length) {
  const out = new Float32Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

// 처음부터 지금까지 모은 소리 전체를 16kHz WAV 요청 본문으로 만든다(최대 30초).
function payload(s, partial) {
  const samples = downsample(merge(s.chunks, s.length), s.rate).subarray(0, MAX_SECONDS * RATE);
  const data = {
    audio: toBase64(encodeWav(samples)),
    format: 'wav',
    seconds: Math.round((samples.length / RATE) * 10) / 10,
  };
  if (partial) data.partial = true;
  return JSON.stringify(data);
}

function post(body, signal) {
  return fetch('/api/chat/transcribe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Map-Client': '1',
    },
    body,
    signal,
  });
}

/** 음성 입력. 마이크 소리를 16kHz 모노 WAV 로 만들어 같은 호스트 서버에만 보내 받아 적는다. 소리는 이 컴퓨터 밖으로 나가지 않는다. */
export class VoiceInput {
  #Context;
  supported;
  #SCRIPT_URL;
  #current = null;
  #audioReady = null;
  #statusCheck = null;
  // 미리 열어 둔 마이크: { stream, context, source, node, mute, rate, timer }
  #warm = null;
  #warming = null;
  constructor() {
    this.#Context = window.AudioContext || window.webkitAudioContext;
    this.supported = !!(window.isSecureContext && navigator.mediaDevices?.getUserMedia && this.#Context);
    this.#SCRIPT_URL = new URL('./voice-worklet.js', import.meta.url).href;
    // Esc: 듣는 중이거나 받아 적는 중이면 취소한다. 질문 창이 함께 닫히지 않도록 먼저 가로챈다.
    window.addEventListener(
      'keydown',
      event => {
        if (event.key !== 'Escape' || event.isComposing || !this.#current) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this.#cancel(this.#current, '음성 입력을 취소했습니다');
      },
      true,
    );
    // 다른 탭으로 가거나 화면을 닫으면 마이크를 끈다.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.#current && this.#current.phase !== 'busy')
        this.#cancel(this.#current, '화면을 벗어나 음성 입력을 멈췄습니다');
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.#dropWarm();
    });
    window.addEventListener('pagehide', () => {
      this.stop();
      this.#dropWarm();
    });
    document.querySelectorAll('.chat-mic').forEach((...args) => this.mount(...args));
    if (this.supported) this.available();
    window.dispatchEvent(new Event('voice-ready'));
  }
  // 서버가 받아쓰기를 할 수 있는지 묻는다. 대답이 없으면 모름으로 두고 녹음은 막지 않는다.
  available() {
    if (!this.supported) return Promise.resolve(false);
    if (this.#statusCheck) return this.#statusCheck;
    const abort = new AbortController(),
      timer = setTimeout(() => abort.abort(), 4000);
    this.#statusCheck = fetch('/api/chat/status', {
      headers: {
        'X-Map-Client': '1',
      },
      cache: 'no-store',
      signal: abort.signal,
    })
      .then(response => (response.ok ? response.json() : null))
      .then(info => {
        this.#audioReady = typeof info?.audio === 'boolean' ? info.audio : null;
        return this.#audioReady !== false;
      })
      .catch(() => {
        this.#audioReady = null;
        return true;
      })
      .finally(() => {
        clearTimeout(timer);
        this.#statusCheck = null;
      });
    return this.#statusCheck;
  }
  mount(button) {
    if (!button || button.querySelector('.chat-mic-icon')) return button;
    button.innerHTML = ICON;
    button.classList.add('chat-mic');
    if (!button.getAttribute('type')) button.setAttribute('type', 'button');
    if (!button.hasAttribute('aria-label')) button.setAttribute('aria-label', '음성으로 입력');
    if (!button.hasAttribute('aria-pressed')) button.setAttribute('aria-pressed', 'false');
    if (!button.title) button.title = this.supported ? '음성으로 입력' : '이 브라우저에서는 음성 입력을 쓸 수 없습니다';
    button.addEventListener('pointerenter', () => this.#prewarm());
    button.addEventListener('focus', () => this.#prewarm());
    return button;
  }
  #serverMessage(status, data) {
    if (data?.error === 'unavailable') this.#audioReady = false;
    const message = typeof data?.message === 'string' ? data.message.trim() : '';
    return (
      message ||
      SERVER_MESSAGES[data?.error] ||
      (status === 404 ? '이 서버에는 받아쓰기 기능이 없습니다' : '받아쓰기에 실패했습니다. 잠시 뒤 다시 시도해 주세요')
    );
  }
  // 버튼을 처음 상태로 돌리고 지금 진행을 끝낸다. 받아 적는 동안 꺼졌던 버튼에 초점을 돌려준다.
  #dropWarm() {
    if (!this.#warm) return;
    clearTimeout(this.#warm.timer);
    closeAudio(this.#warm);
    this.#warm = null;
  }
  // 녹음에 쓰던 마이크를 닫지 않고 잠깐 열어 둔다. 쓸 수 없는 상태면 닫는다.
  #park(s, ms = WARM_AFTER_MS) {
    detach(s);
    const live = s.stream?.getAudioTracks()[0]?.readyState === 'live';
    if (!live || !s.node || !s.context || s.context.state === 'closed' || document.hidden) return closeAudio(s);
    this.#dropWarm();
    this.#warm = {
      stream: s.stream,
      context: s.context,
      source: s.source,
      node: s.node,
      mute: s.mute,
      rate: s.rate,
      timer: setTimeout(() => this.#dropWarm(), ms),
    };
    s.stream = s.source = s.node = s.mute = s.context = null;
  }
  // 마이크를 이미 허용해 둔 경우에만, 버튼에 마우스를 올렸을 때 미리 연다.
  #prewarm() {
    if (!this.supported || this.#current || this.#warm || this.#warming || this.#audioReady === false) return;
    this.#warming = (async () => {
      const a = {
        rate: RATE,
      };
      try {
        const permission = await navigator.permissions?.query({
          name: 'microphone',
        });
        if (permission?.state !== 'granted') return;
        a.stream = await navigator.mediaDevices.getUserMedia(MIC);
        try {
          a.context = new this.#Context({
            sampleRate: RATE,
          });
        } catch {}
        await this.#connect(a);
        if (this.#warm) closeAudio(a);
        else this.#park(a, WARM_BEFORE_MS);
      } catch {
        closeAudio(a);
      }
    })().finally(() => {
      this.#warming = null;
    });
  }
  #settle(s) {
    this.#park(s);
    s.phase = 'done';
    if (this.#current === s) this.#current = null;
    paint(s.button, 'idle');
    const active = document.activeElement;
    if (s.hadFocus && (!active || active === document.body || active === s.button))
      s.button.focus({
        preventScroll: true,
      });
  }
  #fail(s, message) {
    this.#settle(s);
    call(s, 'onError', message);
  }
  #cancel(s, message) {
    s.abort?.abort();
    this.#settle(s);
    if (message) call(s, 'onStatus', message);
  }
  async #begin(button, handlers) {
    // seq: 요청마다 하나씩 늘리는 번호. 가장 최근에 보낸 요청의 답만 반영한다.
    const s = {
      button,
      handlers,
      phase: 'starting',
      chunks: [],
      length: 0,
      rate: RATE,
      level: 0,
      peak: 0,
      speech: 0,
      quiet: 0,
      shown: -1,
      interim: typeof handlers?.onInterim === 'function',
      nextInterim: INTERIM_SECONDS,
      interimText: '',
      seq: 0,
      partial: null,
    };
    this.#current = s;
    paint(button, 'starting');
    call(s, 'onStatus', '마이크를 켜는 중…');
    try {
      if (this.#warming) await this.#warming;
      if (s !== this.#current) return;
      const warm = this.#warm;
      if (warm && warm.stream.getAudioTracks()[0]?.readyState === 'live' && warm.context.state !== 'closed') {
        // 미리 열어 둔 마이크를 그대로 쓴다. 기다림 없이 바로 녹음이 시작된다.
        clearTimeout(warm.timer);
        this.#warm = null;
        Object.assign(s, warm, {
          timer: undefined,
        });
        if (s.context.state === 'suspended') await s.context.resume().catch(() => {});
        this.#listen(s);
      } else {
        this.#dropWarm();
        // 누른 순간에 바로 만들어야 브라우저가 소리 처리를 막지 않는다.
        try {
          s.context = new this.#Context({
            sampleRate: RATE,
          });
        } catch {
          try {
            s.context = new this.#Context();
          } catch {}
        }
      }
      if (this.#audioReady === false && !(await this.available())) {
        const error = Error('unavailable');
        error.voiceMessage = '받아쓰기를 지금 쓸 수 없습니다. 서버에서 음성 모델이 켜져 있는지 확인해 주세요';
        throw error;
      }
      if (s !== this.#current) return release(s);
      if (!s.stream) {
        s.stream = await navigator.mediaDevices.getUserMedia(MIC);
        if (s !== this.#current) return release(s);
        await this.#connect(s);
        if (s !== this.#current) return release(s);
      }
    } catch (error) {
      if (s !== this.#current) return release(s);
      return this.#fail(s, error.voiceMessage || micMessage(error));
    }
    s.phase = 'listening';
    s.started = performance.now();
    paint(button, 'listening');
    s.track = s.stream.getAudioTracks()[0];
    if (s.track)
      s.track.onended = () => {
        if (s === this.#current && s.phase === 'listening') {
          if (s.length / s.rate >= 0.5) this.#finish(s, 'ended');
          else this.#fail(s, '마이크 연결이 끊겼습니다. 다시 시도해 주세요');
        }
      };
    this.#tick(s);
    s.timer = setInterval(() => this.#tick(s), 250);
  }
  async #connect(s) {
    if (!s.context) s.context = new this.#Context();
    let source;
    try {
      source = s.context.createMediaStreamSource(s.stream);
    } catch {
      // 파이어폭스는 마이크와 표본 빈도가 다른 처리기를 거부한다. 기본 빈도로 다시 만들고 보낼 때 줄인다.
      try {
        s.context.close()?.catch?.(() => {});
      } catch {}
      s.context = new this.#Context();
      source = s.context.createMediaStreamSource(s.stream);
    }
    const context = s.context;
    if (context.state === 'suspended') await context.resume().catch(() => {});
    s.rate = context.sampleRate;
    s.source = source;
    // 모은 소리를 스피커로 내보내지 않도록 크기 0 으로 이어 둔다(처리기가 계속 돌게 하는 용도).
    s.mute = context.createGain();
    s.mute.gain.value = 0;
    s.mute.connect(context.destination);
    if (context.audioWorklet && typeof AudioWorkletNode === 'function') {
      try {
        await context.audioWorklet.addModule(this.#SCRIPT_URL);
        s.node = new AudioWorkletNode(context, 'voice-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
          channelCount: 1,
          channelCountMode: 'explicit',
          channelInterpretation: 'speakers',
        });
      } catch {
        s.node = null;
      }
    }
    if (!s.node) {
      // 작업 공간을 못 쓰는 브라우저는 예전 방식으로 4096칸씩 받는다.
      s.node = context.createScriptProcessor(4096, 1, 1);
    }
    this.#listen(s);
    source.connect(s.node);
    s.node.connect(s.mute);
  }
  // 소리 조각을 이 녹음(s)이 받게 잇는다. 미리 열어 둔 마이크를 다시 쓸 때도 부른다.
  #listen(s) {
    if (s.node.port) s.node.port.onmessage = event => this.#take(s, event.data);
    else s.node.onaudioprocess = event => this.#take(s, new Float32Array(event.inputBuffer.getChannelData(0)));
  }
  // 소리 조각을 모으고, 소리 크기로 막대 높이와 조용함을 판정한다. 시간은 받은 소리 길이로 잰다.
  #take(s, chunk) {
    if (s !== this.#current || s.phase !== 'listening' || !chunk?.length) return;
    s.chunks.push(chunk);
    s.length += chunk.length;
    let sum = 0;
    for (let i = 0; i < chunk.length; i++) sum += chunk[i] * chunk[i];
    const rms = Math.sqrt(sum / chunk.length),
      seconds = chunk.length / s.rate,
      elapsed = s.length / s.rate;
    // -55dB~-10dB 를 막대 0~1 로. 커질 땐 바로, 작아질 땐 천천히.
    const level = Math.max(0, Math.min(1, (20 * Math.log10(rms + 1e-6) + 55) / 45));
    s.level = level > s.level ? level : s.level * 0.8 + level * 0.2;
    s.button.style.setProperty('--level', s.level.toFixed(3));
    // 조용함 기준: 가장 큰 소리의 12%, 단 0.008~0.03 사이. 말소리는 그 1.5배(최소 0.015) 넘는 소리가 0.25초 이상.
    s.peak = Math.max(s.peak, rms);
    const quietLine = Math.min(0.03, Math.max(0.008, s.peak * 0.12));
    if (rms > Math.max(0.015, quietLine * 1.5)) s.speech += seconds;
    s.quiet = rms < quietLine ? s.quiet + seconds : 0;
    const heard = s.speech >= 0.25;
    if (elapsed >= MAX_SECONDS) this.#finish(s, 'limit');
    else if (heard && elapsed >= GRACE_SECONDS && s.quiet >= QUIET_SECONDS) this.#finish(s, 'quiet');
    else if (!heard && elapsed >= SILENT_SECONDS) this.#finish(s, 'silent');
    else if (heard) this.#interim(s, elapsed); // 말이 아직 없었으면 중간 요청을 보내지 않는다
  }
  #tick(s) {
    if (s !== this.#current || s.phase !== 'listening') return;
    const wall = (performance.now() - s.started) / 1000;
    if (!s.length && wall > 1.5 && s.context?.state === 'suspended') s.context.resume().catch(() => {});
    if (!s.length && wall > 4) return this.#fail(s, '마이크 소리를 받지 못했습니다. 다시 시도해 주세요');
    if (wall >= MAX_SECONDS + 2) return this.#finish(s, 'limit'); // 소리가 늦게 와도 30초 근처에서 끊는다
    const shown = Math.min(MAX_SECONDS, Math.floor(wall));
    if (shown !== s.shown) {
      s.shown = shown;
      call(s, 'onStatus', `듣는 중 · ${shown}초` + (shown >= MAX_SECONDS - 5 ? ' · 30초에 자동으로 멈춤' : ''));
    }
  }
  // 중간 차례가 되면 다음 차례를 정하고, 앞 요청이 아직 돌고 있으면 이번 차례는 건너뛴다.
  #interim(s, elapsed) {
    if (!s.interim || elapsed < s.nextInterim) return;
    s.nextInterim = elapsed + (elapsed > INTERIM_LONG_AFTER ? INTERIM_LONG_SECONDS : INTERIM_SECONDS);
    if (!s.partial) this.#sendInterim(s);
  }
  // 중간 결과는 상태 문구를 바꾸지 않고 onInterim 으로만 알린다. 실패하면 조용히 넘어가고, 서버가 partial 을 거부(400)하면 이번 녹음의 중간 결과만 끈다.
  async #sendInterim(s) {
    const id = ++s.seq,
      abort = new AbortController(),
      timer = setTimeout(() => abort.abort(), INTERIM_TIMEOUT_MS);
    s.partial = abort;
    let response = null,
      data = null;
    try {
      response = await post(payload(s, true), abort.signal);
      data = await response.json().catch(() => null);
    } catch {
    } finally {
      clearTimeout(timer);
      if (s.partial === abort) s.partial = null;
    }
    if (s !== this.#current || s.phase !== 'listening' || id !== s.seq || !response) return; // 멈춘 뒤나 더 새 요청이 나간 뒤 온 답은 버린다
    if (response.status === 400) {
      s.interim = false;
      return;
    }
    if (!response.ok || !data || data.error) return;
    const text = cleanText(data.text);
    if (text && text !== s.interimText) {
      s.interimText = text;
      call(s, 'onInterim', text);
    }
  }
  async #finish(s, reason) {
    if (s.phase !== 'listening') return;
    s.hadFocus = document.activeElement === s.button;
    s.phase = 'busy';
    this.#park(s);
    paint(s.button, 'busy'); // release 가 돌고 있는 중간 요청을 취소한다
    const id = ++s.seq;
    if (reason === 'silent') return this.#fail(s, '소리가 들리지 않았습니다. 마이크를 확인하고 다시 말해 주세요');
    if (s.length / s.rate < 0.4) return this.#fail(s, '녹음이 너무 짧습니다. 버튼을 누르고 말한 뒤 다시 눌러 주세요');
    call(s, 'onStatus', reason === 'limit' ? '30초가 되어 멈췄습니다 · 받아 적는 중…' : '받아 적는 중…');
    const body = payload(s, false);
    s.chunks = [];
    s.abort = new AbortController();
    const timeout = setTimeout(() => {
      s.timedOut = true;
      s.abort.abort();
    }, TIMEOUT_MS);
    const slow = setTimeout(() => {
      if (s === this.#current) call(s, 'onStatus', '받아 적는 중… 처음 한 번은 준비에 30초쯤 걸릴 수 있습니다');
    }, 8000);
    let response,
      data = null;
    try {
      response = await post(body, s.abort.signal);
      data = await response.json().catch(() => null);
    } catch {
      if (s !== this.#current) return;
      if (!s.timedOut) return this.#fail(s, '받아쓰기 서버에 연결하지 못했습니다. 서버가 켜져 있는지 확인해 주세요');
    } finally {
      clearTimeout(timeout);
      clearTimeout(slow);
    }
    if (s !== this.#current || id !== s.seq) return;
    if (s.timedOut) return this.#fail(s, '받아 적기가 60초 안에 끝나지 않았습니다. 잠시 뒤 다시 시도해 주세요');
    if (!response.ok || !data || data.error) return this.#fail(s, this.#serverMessage(response.status, data));
    const text = cleanText(data.text);
    if (!text) return this.#fail(s, '소리를 알아듣지 못했습니다. 다시 말해 주세요');
    // 지명 교정 정보: original·corrected 는 서버 값을 그대로 넘기고(없으면 original 은 받은 글, corrected 는 null), changes 는 글자 쌍 목록으로 다듬는다.
    const changes = changeList(data.changes);
    const detail = {
      original: typeof data.original === 'string' ? data.original : text,
      corrected: data.corrected ?? null,
      changes,
    };
    // 중간 결과와 같은 글이어도 onText 는 꼭 부른다(최종 확정 신호).
    this.#settle(s);
    call(s, 'onText', text, detail);
    call(s, 'onStatus', '받아 적었습니다 · 확인 후 전송하세요'); // 고친 곳은 따로 알리지 않는다
  }
  // 꺼져 있으면 듣기 시작, 듣는 중이면 멈추고 받아 적기. 한 번에 한 버튼만 켜진다.
  toggle(button, handlers = {}) {
    if (!button) return;
    this.mount(button);
    if (this.#current?.button === button) {
      if (this.#current.phase === 'listening') this.#finish(this.#current, 'button');
      else if (this.#current.phase === 'starting') this.#cancel(this.#current, '음성 입력을 취소했습니다');
      return;
    }
    if (this.#current) this.#cancel(this.#current);
    if (!this.supported)
      return call(
        {
          handlers,
        },
        'onError',
        window.isSecureContext === false
          ? '음성 입력은 이 컴퓨터에서 연 화면(127.0.0.1)이나 보안 연결 주소에서만 쓸 수 있습니다'
          : '이 브라우저에서는 음성 입력을 쓸 수 없습니다',
      );
    return this.#begin(button, handlers);
  }
  // 진행 중인 것을 모두 취소한다. 안내 글을 넘기면 상태로 알린다.
  stop(message) {
    if (this.#current) this.#cancel(this.#current, typeof message === 'string' ? message : '');
  }
}
