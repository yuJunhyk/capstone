"""질문 창 API 의 창구. 서버는 이 클래스만 부른다."""

from __future__ import annotations

import base64
import binascii
import json
import threading
import time
from contextlib import contextmanager
from functools import cached_property
from urllib.error import URLError

from ..screen_data import ScreenData
from .catalog import Catalog
from .errors import ChatError
from .grounded import GroundedAnswer, SentenceStream
from .knowledge import Knowledge
from .ollama import OllamaClient, Stopper
from .plan import PlanSchema
from .prompt import PromptBuilder
from .request import ChatRequest
from .settings import Settings
from .transcript import EchoFilter, Recording, TopicGuard, TranscriptFixer
from .units import VERSION
from .whisper import WhisperEngine


class ChatService:
    """한국어 요청을 화면 계획으로 해석하고, 음성을 받아 적고, 모델 상태를 알려 준다.

    모델 요청은 한 번에 하나씩만 보낸다(노트북 메모리 보호). 생성 중인 요청은 번호로 기억해 두었다가
    화면에서 대답을 멈추면(Esc) 그 요청의 연결을 닫는다.

    settings  설정을 읽는 함수. 부를 때마다 .env 를 다시 읽어, 서버를 켠 채 설정을 바꿔도 따라간다.
    client    Ollama 와 주고받는 객체. 시험에서는 가짜로 바꿔 끼운다.
    """

    NUM_CTX = 8192
    KEEP_ALIVE = "30m"
    GENERATE_SECONDS = 60  # 계획 하나를 기다리는 한도(초)
    TRANSCRIBE_PROMPT = (
        "너는 받아쓰기 기계다. 사용자가 보낸 음성을 한국어 글로 그대로 받아 적는다. "
        "설명·따옴표 없이 받아 적은 문장만 출력한다. 말소리가 없으면 아무것도 출력하지 않는다."
    )
    # 주제를 알려 주는 지시문. 지명·주제 낱말을 더 잘 받아 적지만(광안리·센텀시티·서면역), 말이 없거나 모자라면
    # 주제에 맞는 문장을 지어낸다(무음 5초 → "부산 상권 중에 제일 활기찬 곳이 어디예요?"). 그래서 최종 결과에서만
    # 한 번 더 부르고, 위 지시문으로 받아 적은 글을 다시 적은 것일 때만 받는다(TopicGuard).
    # 낱말 목록이나 지명 전체를 넣으면 낱말을 빼먹거나 질문에 대답을 해서 넣지 않는다.
    # 비워 두면 한 번만 부른다.
    TRANSCRIBE_TOPIC_PROMPT = (
        "너는 받아쓰기 기계다. 음성은 주로 부산의 상권과 동네를 묻는 말이다. "
        "사용자가 보낸 음성을 한국어 글로 그대로 받아 적는다. 설명·따옴표 없이 받아 적은 문장만 출력한다. "
        "들리지 않은 말을 지어내거나 질문에 답하지 않는다. 말소리가 없으면 아무것도 출력하지 않는다."
    )

    def __init__(
        self, screen_data: ScreenData, settings=Settings.load, client=None, whisper=None
    ):
        self.screen_data = screen_data
        self._settings = settings
        self.client = client or OllamaClient()
        # 받아쓰기 전용 모델. 깔려 있으면 받아쓰기는 이쪽이 하고, 없거나 실패하면 Ollama 모델이 한다.
        self.whisper = whisper or WhisperEngine()
        self.lock = threading.Lock()
        # 생성 중인 계획 요청: request_id → 취소 표시(Stopper)
        self.running = {}
        # 아직 도착하지 않은 요청에 먼저 온 취소: request_id → 받은 시각. 근거 답 요청이 서버에 닿기 전에
        # 브라우저가 끊고 취소를 보내면, 뒤늦게 닿은 그 요청이 잠금을 쥐고 새 질문을 기다리게(429) 하지 않도록 바로 끝낸다.
        self.cancelled = {}
        self._running_lock = threading.Lock()

    # ---------- 화면 자료에서 읽어 한 번 만들어 두는 것 ----------
    @cached_property
    def catalog(self) -> Catalog:
        return Catalog.load(self.screen_data)

    @cached_property
    def schema(self) -> PlanSchema:
        return PlanSchema(self.catalog, self.grounded.knowledge.topic_labels())

    @cached_property
    def prompts(self) -> PromptBuilder:
        return PromptBuilder(self.catalog, self.grounded.knowledge.shelves)

    @cached_property
    def fixer(self) -> TranscriptFixer:
        return TranscriptFixer(self.catalog)

    @cached_property
    def grounded(self) -> GroundedAnswer:
        return GroundedAnswer(Knowledge(self.screen_data))

    def settings(self) -> Settings:
        """검사를 마친 설정."""
        return self._settings().checked()

    # ---------- 계획 해석 ----------
    def interpret(self, payload) -> dict:
        """요청 본문 → 검사한 계획. 실패하면 ChatError.
        answer_wanted 가 True 면 브라우저가 첫 답을 보인 뒤 answer() 를 따로 불러 근거 답을 이어 붙인다.
        두 번을 한 요청에 묶으면 근거 답까지 24~42초를 빈 화면으로 기다려야 했다(가상 자료)."""
        request = ChatRequest.parse(payload, self.catalog)
        with self._running(request.request_id) as stop:
            result = self._generate(request, stop)
        result["answer_wanted"] = self.grounded.wanted(
            result["plan"], request.message, unit=request.unit
        )
        return result

    def answer(self, payload, on_sentence=None) -> dict:
        """첫 답 뒤에 부르는 두 번째 요청. 본문은 interpret 와 같고 plan(interpret 가 돌려준 계획)이 더 붙는다.
        근거가 없거나 답을 못 지으면 answer 가 None 이다(첫 답이 이미 나가 있으므로 실패로 보지 않는다).
        on_sentence 를 주면 숫자 검사를 통과한 문장을 쓰이는 대로 하나씩 넘긴다(/api/chat/answer-stream).
        돌려주는 answer.text 는 그 문장들을 이은 글이다."""
        if not isinstance(payload, dict) or "plan" not in payload:
            raise ChatError("invalid_request", "근거 답 요청 형식이 올바르지 않습니다.")
        body = dict(payload)
        plan = body.pop("plan")
        request = ChatRequest.parse(body, self.catalog)
        PlanSchema.validate(plan, self.schema.spec)
        answer = None
        if self.grounded.wanted(plan, request.message, unit=request.unit):
            with self._running(request.request_id) as stop:
                answer = self._answer(request, plan, stop, on_sentence)
        return {"schema_version": VERSION, "answer": answer}

    @contextmanager
    def _running(self, request_id):
        """모델 요청 하나를 돌리는 동안: 멈추기(Esc)용 번호를 표에 올리고 잠금을 잡는다. 취소 표시(Stopper)를 건넨다."""
        stop = Stopper()
        if request_id:
            with self._running_lock:
                if self.cancelled.pop(request_id, None) is not None:
                    raise ChatError("cancelled", "요청을 취소했습니다.", 409)
                if request_id in self.running:
                    raise ChatError(
                        "duplicate_request",
                        "같은 번호의 요청을 이미 처리 중입니다.",
                        409,
                    )
                self.running[request_id] = stop
        try:
            self._hold(stop)
            try:
                yield stop
            finally:
                self.lock.release()
        finally:  # 성공·실패·취소 모두 표에서 지운다
            if request_id:
                with self._running_lock:
                    self.running.pop(request_id, None)

    def cancel(self, request_id) -> bool:
        """생성 중인 계획 요청에 취소 표시를 켜고 그 요청의 Ollama 연결을 닫는다.
        그 번호의 요청이 돌고 있으면 True, 없으면 False."""
        if not ChatRequest.check_id(request_id):
            raise ChatError("invalid_request", "요청 번호 형식이 올바르지 않습니다.")
        with self._running_lock:
            stop = self.running.get(request_id)
            if stop is None:
                now = time.monotonic()
                for key in [k for k, t in self.cancelled.items() if now - t > 60]:
                    del self.cancelled[key]  # 끝내 오지 않은 요청의 취소는 1분 뒤 잊는다
                if len(self.cancelled) < 256:
                    self.cancelled[request_id] = now
        if stop is None:
            return False
        stop.set()
        return True

    def _hold(self, stop=None):
        """앞 요청이 끝날 때까지 잠깐 기다린다. 너무 오래 걸리면 다시 요청하게 한다.
        기다리는 동안 취소 표시가 켜지면 바로 끝낸다."""
        deadline = time.monotonic() + 20
        while not self.lock.acquire(timeout=0.2):
            if stop is not None and stop.is_set():
                raise ChatError("cancelled", "요청을 취소했습니다.", 409)
            if time.monotonic() >= deadline:
                raise ChatError(
                    "busy", "앞 요청을 처리 중입니다. 잠시 후 다시 요청해주세요.", 429
                )

    def _generate(self, request: ChatRequest, stop=None) -> dict:
        conf = self.settings()
        # 모든 필드를 필수로 둔다. 일부만 필수로 두면 gemma4:e4b가 reply 뒤에서 끝내
        # mentions·metric·limit·apply를 빠뜨렸다(남포동 분석해줘 → mentions 비고 apply false).
        body = {
            "model": conf.model,
            "messages": [
                {"role": "system", "content": self.prompts.system},
                {"role": "user", "content": self.prompts.user(request)},
            ],
            "stream": True,  # 한 줄씩 받아야 중간에 멈출 수 있다
            "think": conf.thinking,
            "format": self.schema.spec,
            "options": {
                "temperature": 0,
                "num_ctx": self.NUM_CTX,
                "num_predict": 2048 if conf.thinking else 800,
                "seed": 42,
            },
            "keep_alive": self.KEEP_ALIVE,
        }
        started = time.monotonic()
        try:
            text, raw = self.client.read_stream(
                conf.base + "/api/chat", body, self.GENERATE_SECONDS, stop
            )
            if raw.get("done") is not True or raw.get("done_reason") == "length":
                raise ChatError(
                    "incomplete",
                    "모델이 해석을 끝내지 못했습니다. 요청을 짧게 다시 말씀해주세요.",
                    502,
                )
            plan, dropped = self.schema.finish(json.loads(text))
            usage = {
                k: raw.get(k)
                for k in (
                    "prompt_eval_count",
                    "eval_count",
                    "load_duration",
                    "prompt_eval_duration",
                    "eval_duration",
                    "total_duration",
                )
            }
            return {
                "schema_version": VERSION,
                "plan": plan,
                "provider": "ollama",
                "model": conf.model,
                "usage": usage,
                "elapsed_ms": round((time.monotonic() - started) * 1000),
                "reply_dropped": dropped,
            }
        except (URLError, TimeoutError, OSError) as error:  # HTTPError 포함
            raise self.client.friendly_error(error) from None
        except (ValueError, KeyError, TypeError, IndexError, AttributeError):
            raise ChatError(
                "invalid_response", "모델의 해석 결과를 검증하지 못했습니다.", 502
            ) from None

    def _answer(
        self, request: ChatRequest, plan: dict, stop=None, on_sentence=None
    ) -> dict | None:
        """설명 질문이면 근거를 찾아 그 글만 보고 답하게 한다. 근거가 없거나 답을 못 지으면 None(계획만 간다).
        멈추기(Esc)는 그대로 올려 보내고, 그 밖의 실패는 계획 답을 살리려고 삼킨다.
        문장을 이미 내보낸 뒤 끝까지 읽지 못하면(길이 한도·형식 오류) 내보낸 문장만으로 답한다."""
        passages = self.grounded.material(request, plan)
        if not passages:
            return None
        conf = self.settings()
        body = {
            "model": conf.model,
            "messages": self.grounded.messages(request.message, passages, plan),
            "stream": True,
            "think": False,
            "format": GroundedAnswer.SPEC,
            "options": {
                "temperature": 0,
                "num_ctx": self.NUM_CTX,
                "num_predict": 600,
                "seed": 42,
            },
            "keep_alive": self.KEEP_ALIVE,
        }
        started = time.monotonic()
        stream = (
            SentenceStream(self.grounded, passages, request.message, on_sentence)
            if on_sentence
            else None
        )
        try:
            text, raw = self.client.read_stream(
                conf.base + "/api/chat",
                body,
                self.GENERATE_SECONDS,
                stop,
                stream.feed if stream else None,
            )
            if raw.get("done") is not True or raw.get("done_reason") == "length":
                answer = stream.answer() if stream else None
            else:
                answer = self.grounded.finish(
                    json.loads(text), passages, request.message
                )
        except ChatError as error:
            if error.code == "cancelled":
                raise
            answer = stream.answer() if stream else None
        except (URLError, TimeoutError, OSError, ValueError, TypeError, AttributeError):
            answer = stream.answer() if stream else None
        if answer:
            answer["elapsed_ms"] = round((time.monotonic() - started) * 1000)
        return answer

    # ---------- 받아쓰기 ----------
    def transcribe(self, audio_b64, fmt="wav", seconds=None, partial=False) -> dict:
        """WAV 음성을 한국어 글로 받아 적는다. seconds 는 브라우저가 잰 길이(참고용, 검사는 파일로 한다).
        partial=True 는 녹음 중 중간 결과다. 짧게(60토큰) 한 번만 받아 적고 같은 교정을 한다.
        최종 결과는 주제를 알려 주는 지시문으로 한 번 더 받아 적어, 같은 말을 다시 적은 것이면 그쪽을 쓴다.
        받아 적은 글은 따라 적은 지시문을 지운 뒤 주제(지명·주제 낱말)에 맞춰 고친다."""
        if partial is None:
            partial = False
        if not isinstance(partial, bool):
            raise ChatError("invalid_request", "녹음 요청 형식이 올바르지 않습니다.")
        if fmt != "wav":
            raise ChatError(
                "invalid_audio", "이 녹음 형식은 받지 않습니다. 다시 녹음해주세요.", 422
            )
        if not isinstance(audio_b64, str) or not audio_b64:
            raise ChatError(
                "invalid_request", "녹음이 비어 있습니다. 다시 녹음해주세요."
            )
        if audio_b64.startswith("data:"):
            audio_b64 = audio_b64.split(",", 1)[-1]  # data:audio/wav;base64, 머리 떼기
        if len(audio_b64) > Recording.MAX_CHARS:
            raise ChatError(
                "body_size", "녹음이 너무 깁니다. 30초 안으로 말씀해주세요.", 413
            )
        try:
            raw = base64.b64decode(audio_b64, validate=True)
        except (binascii.Error, ValueError):
            raise ChatError(
                "invalid_audio", "녹음을 읽지 못했습니다. 다시 녹음해주세요.", 422
            ) from None
        length = Recording.seconds(raw)
        conf = self.settings()
        audio = base64.b64encode(raw).decode()
        started = time.monotonic()
        text, engine = "", conf.model
        if self.whisper.available():
            if not Recording.has_speech(raw):
                text = None  # 말소리가 없다. 모델을 부르지 않는다
            else:
                try:
                    text = self.whisper.transcribe(raw, length)
                    text = text.strip("\"'“”‘’「」『』` ")[:200].strip() or None
                    engine = "whisper:" + self.whisper.model.name
                except (OSError, ValueError):
                    text = ""  # 실패하면 아래에서 Ollama 모델로 받아 적는다
        if text is None:
            raise ChatError(
                "empty_transcript",
                "말소리를 알아듣지 못했습니다. 조금 더 크게 다시 말씀해주세요.",
                422,
            )
        if not text:
            text = self._listen_twice(conf, audio, partial)
        try:
            fixed, changes = self.fixer.fix(text)
        except (OSError, ValueError, KeyError, TypeError):
            fixed, changes = text, []  # 카탈로그를 못 읽으면 받아 적은 그대로 돌려준다
        return {
            "text": fixed or text,
            "original": text,
            "corrected": bool(fixed) and fixed != text,
            "changes": changes if fixed and fixed != text else [],
            "partial": partial,
            "model": engine,
            "seconds": round(length, 2),
            "elapsed_ms": round((time.monotonic() - started) * 1000),
        }

    def _listen_twice(self, conf: Settings, audio, partial) -> str:
        """Ollama 모델로 받아 적는다(Whisper 가 없을 때). 중간 결과는 짧게 한 번, 최종 결과는 주제 지시문으로 한 번 더."""
        self._hold()
        try:
            text = self._listen(
                conf, audio, self.TRANSCRIBE_PROMPT, 60 if partial else 120
            )
            if text and not partial and self.TRANSCRIBE_TOPIC_PROMPT:
                try:
                    again = self._listen(conf, audio, self.TRANSCRIBE_TOPIC_PROMPT, 120)
                except ChatError:
                    again = ""  # 두 번째가 실패하면 첫 결과를 쓴다
                if TopicGuard.same_speech(text, again):
                    text = again
        finally:
            self.lock.release()
        if not text:
            raise ChatError(
                "empty_transcript",
                "말소리를 알아듣지 못했습니다. 조금 더 크게 다시 말씀해주세요.",
                422,
            )
        return text

    def _listen(self, conf: Settings, audio, prompt, num_predict) -> str:
        """음성(base64 WAV)을 지시문 하나로 받아 적은 글. 따라 적은 지시문과 앞뒤 따옴표는 지운다. 잠금은 부르는 쪽이 잡는다."""
        # /v1/chat/completions(input_audio)는 num_ctx를 못 정해 모델을 4096 문맥으로 다시 읽는다.
        # 그러면 다음 계획 요청이 모델을 또 다시 읽어 30초 넘게 걸린다(Ollama 0.35.0에서 확인).
        # 그래서 /api/chat 의 images 칸에 WAV를 넣고 계획 요청과 같은 num_ctx로 보낸다.
        body = {
            "model": conf.model,
            # 지시문을 음성과 같은 칸에 두면 말이 없거나 0.5초쯤으로 짧을 때 모델이 지시문을 받아 적는다
            # ("서면상 이 음성을 한국어 글로 그대로 받아 적어라…"). 지시문은 시스템 칸에, 음성만 사용자 칸에 둔다.
            "messages": [
                {"role": "system", "content": prompt},
                {"role": "user", "content": "", "images": [audio]},
            ],
            "stream": False,
            "think": False,
            "options": {
                "temperature": 0,
                "num_ctx": self.NUM_CTX,
                "num_predict": num_predict,
                "seed": 42,
            },
            "keep_alive": self.KEEP_ALIVE,
        }
        try:
            reply = self.client.post_json(conf.base + "/api/chat", body, 60)
            text = reply["message"]["content"]
        except (URLError, TimeoutError, OSError) as error:
            raise self.client.friendly_error(error) from None
        except (ValueError, KeyError, TypeError, IndexError):
            raise ChatError(
                "invalid_response", "받아 적은 결과를 읽지 못했습니다.", 502
            ) from None
        # 그래도 지시문을 따라 적었으면 그 부분을 잘라 낸다. 남는 글이 없으면 못 알아들은 것으로 본다.
        text = EchoFilter.strip(text, prompt)
        return " ".join(text.split()).strip("\"'“”‘’「」『』` ")[:200].strip()

    # ---------- 상태·예열 ----------
    def status(self) -> dict:
        """모델이 준비됐는지, 음성 받아쓰기가 되는지."""
        conf = self._settings()
        result = {
            "schema_version": VERSION,
            "configured": False,
            "provider": "ollama",
            "model": conf.model,
            "audio": self.whisper.available(),  # 받아쓰기 전용 모델이 있으면 Ollama 와 상관없이 된다
            "base": "local" if conf.local else "remote",
        }
        try:
            conf.checked()
            data = self.client.get_json(conf.base + "/api/tags", 1)
            names = {m.get("name") for m in data.get("models", [])} | {
                m.get("model") for m in data.get("models", [])
            }
            result["configured"] = conf.model in names
        except (ChatError, OSError, ValueError, AttributeError, TypeError):
            return result
        if result["configured"]:
            try:
                shown = self.client.post_json(
                    conf.base + "/api/show", {"model": conf.model}, 2
                )
                result["audio"] = result["audio"] or "audio" in (
                    shown.get("capabilities") or []
                )
            except (OSError, ValueError, AttributeError, TypeError):
                pass
        return result

    def warm_up(self) -> threading.Thread:
        """서버가 뜰 때 모델과 고정 프롬프트를 미리 읽어 둔다. 실패해도 조용히 넘어간다."""

        def run():
            try:
                if self.whisper.available():
                    started = time.monotonic()
                    self.whisper.start()
                    print(
                        f"받아쓰기 모델 준비 {time.monotonic() - started:.1f}초 ({self.whisper.model.name})",
                        flush=True,
                    )
            except Exception:
                pass
            try:
                conf = self.settings()
                started = time.monotonic()
                body = {
                    "model": conf.model,
                    "messages": [
                        {"role": "system", "content": self.prompts.system},
                        {"role": "user", "content": "준비"},
                    ],
                    "stream": False,
                    "think": conf.thinking,
                    # 실제 요청과 num_ctx가 같아야 모델을 다시 읽지 않는다
                    "options": {
                        "temperature": 0,
                        "num_ctx": self.NUM_CTX,
                        "num_predict": 1,
                        "seed": 42,
                    },
                    "keep_alive": self.KEEP_ALIVE,
                }
                self.client.post_json(conf.base + "/api/chat", body, 180)
                print(
                    f"모델 예열 {time.monotonic() - started:.1f}초 ({conf.model})",
                    flush=True,
                )
            except Exception:
                pass

        thread = threading.Thread(target=run, name="모델 예열", daemon=True)
        thread.start()
        return thread
