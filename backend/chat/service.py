"""질문 창 API 의 창구. 서버는 이 클래스만 부른다."""

from __future__ import annotations

import base64
import binascii
import json
import threading
import time
from functools import cached_property
from urllib.error import URLError

from ..screen_data import ScreenData
from .catalog import Catalog
from .errors import ChatError
from .ollama import OllamaClient, Stopper
from .plan import PlanSchema
from .prompt import PromptBuilder
from .request import ChatRequest
from .settings import Settings
from .transcript import Recording, TranscriptFixer
from .units import VERSION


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
    TRANSCRIBE_PROMPT = "이 음성을 한국어 글로 그대로 받아 적어라. 설명·따옴표 없이 받아 적은 문장만 출력."

    def __init__(self, screen_data: ScreenData, settings=Settings.load, client=None):
        self.screen_data = screen_data
        self._settings = settings
        self.client = client or OllamaClient()
        self.lock = threading.Lock()
        # 생성 중인 계획 요청: request_id → 취소 표시(Stopper)
        self.running = {}
        self._running_lock = threading.Lock()

    # ---------- 화면 자료에서 읽어 한 번 만들어 두는 것 ----------
    @cached_property
    def catalog(self) -> Catalog:
        return Catalog.load(self.screen_data)

    @cached_property
    def schema(self) -> PlanSchema:
        return PlanSchema(self.catalog)

    @cached_property
    def prompts(self) -> PromptBuilder:
        return PromptBuilder(self.catalog)

    @cached_property
    def fixer(self) -> TranscriptFixer:
        return TranscriptFixer(self.catalog)

    def settings(self) -> Settings:
        """검사를 마친 설정."""
        return self._settings().checked()

    # ---------- 계획 해석 ----------
    def interpret(self, payload) -> dict:
        """요청 본문 → 검사한 계획. 실패하면 ChatError."""
        request = ChatRequest.parse(payload, self.catalog)
        request_id, stop = request.request_id, Stopper()
        if request_id:
            with self._running_lock:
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
                return self._generate(request, stop)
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

    # ---------- 받아쓰기 ----------
    def transcribe(self, audio_b64, fmt="wav", seconds=None, partial=False) -> dict:
        """WAV 음성을 한국어 글로 받아 적는다. seconds 는 브라우저가 잰 길이(참고용, 검사는 파일로 한다).
        partial=True 는 녹음 중 중간 결과다. 짧게(60토큰) 받아 적고 같은 교정을 한다."""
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
        # /v1/chat/completions(input_audio)는 num_ctx를 못 정해 모델을 4096 문맥으로 다시 읽는다.
        # 그러면 다음 계획 요청이 모델을 또 다시 읽어 30초 넘게 걸린다(Ollama 0.35.0에서 확인).
        # 그래서 /api/chat 의 images 칸에 WAV를 넣고 계획 요청과 같은 num_ctx로 보낸다.
        body = {
            "model": conf.model,
            "messages": [
                {
                    "role": "user",
                    "content": self.TRANSCRIBE_PROMPT,
                    "images": [base64.b64encode(raw).decode()],
                }
            ],
            "stream": False,
            "think": False,
            "options": {
                "temperature": 0,
                "num_ctx": self.NUM_CTX,
                "num_predict": 60 if partial else 120,  # 중간 결과는 짧게
                "seed": 42,
            },
            "keep_alive": self.KEEP_ALIVE,
        }
        self._hold()
        started = time.monotonic()
        try:
            raw_reply = self.client.post_json(conf.base + "/api/chat", body, 60)
            text = raw_reply["message"]["content"]
        except (URLError, TimeoutError, OSError) as error:
            raise self.client.friendly_error(error) from None
        except (ValueError, KeyError, TypeError, IndexError):
            raise ChatError(
                "invalid_response", "받아 적은 결과를 읽지 못했습니다.", 502
            ) from None
        finally:
            self.lock.release()
        text = (
            " ".join(str(text or "").split()).strip("\"'“”‘’「」『』` ")[:200].strip()
        )
        if not text:
            raise ChatError(
                "empty_transcript",
                "말소리를 알아듣지 못했습니다. 조금 더 크게 다시 말씀해주세요.",
                422,
            )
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
            "model": conf.model,
            "seconds": round(length, 2),
            "elapsed_ms": round((time.monotonic() - started) * 1000),
        }

    # ---------- 상태·예열 ----------
    def status(self) -> dict:
        """모델이 준비됐는지, 음성 받아쓰기가 되는지."""
        conf = self._settings()
        result = {
            "schema_version": VERSION,
            "configured": False,
            "provider": "ollama",
            "model": conf.model,
            "audio": False,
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
                result["audio"] = "audio" in (shown.get("capabilities") or [])
            except (OSError, ValueError, AttributeError, TypeError):
                pass
        return result

    def warm_up(self) -> threading.Thread:
        """서버가 뜰 때 모델과 고정 프롬프트를 미리 읽어 둔다. 실패해도 조용히 넘어간다."""

        def run():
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
