"""화면(frontend/)과 화면 자료를 localhost 에서 열고, 질문 창 API 를 낸다. 표준 라이브러리만 쓴다.

실행: python3 -m backend [--port 8770] [--no-warm] [--sample]
실제 화면 자료(data/processed/web)가 없으면 저장소에 든 가상 자료(data/sample/web)를 쓴다.
원자료·인증키(.env)·스크립트는 내보내지 않는다.

질문 창 API(이 컴퓨터의 Ollama 만 부른다. 설정은 .env 의 OLLAMA_* 세 줄, 자세한 것은 backend/chat):
  GET  /api/chat/status     모델 준비 여부·음성 받아쓰기 가능 여부
  POST /api/chat/interpret  한국어 요청 → 화면 계획 JSON (숫자는 브라우저 조회 코드가 계산)
  POST /api/chat/answer     계획 뒤에 붙이는 근거 답(interpret 가 answer_wanted 를 켠 질문만)
  POST /api/chat/answer-stream  같은 근거 답을 NDJSON 줄로: 숫자 검사를 통과한 문장마다
                            {"type":"sentence","text"}, 끝에 {"type":"done","answer"} 또는 {"type":"error"}
  POST /api/chat/transcribe 16kHz 모노 WAV(base64) → 받아 적은 글
  POST /api/chat/cancel     생성 중인 계획 요청 멈추기({"request_id": interpret 에 넣은 값})
POST 는 같은 주소(127.0.0.1·localhost 같은 포트)에서 온 요청만 받는다:
Origin 또는 Referer 가 같은 호스트, X-Map-Client: 1, Content-Type: application/json.
서버가 뜰 때 모델을 미리 읽어 둔다(--no-warm 으로 끔).
"""

from __future__ import annotations

import json
import re
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from .chat import ChatError, ChatService
from .paths import FRONTEND, ROOT
from .screen_data import ScreenData
from .spot_folder import SpotFolder


class StaticRouter:
    """요청 주소 → 내보낼 파일. 화면 폴더와 화면 자료 폴더의 정해진 파일만 내보낸다."""

    def __init__(self, frontend: Path, screen_data: ScreenData):
        self.frontend, self.screen_data = Path(frontend), screen_data
        self.spot = SpotFolder.choose(screen_data)  # '이 자리 어때요?' 실제 자료(없으면 None)
        self.missing = self.frontend / "__not_found__"

    def resolve(self, url: str) -> Path:
        path = unquote(urlsplit(url).path).lstrip("/") or "index.html"
        data = self.screen_data
        if path in data.PAYLOADS:
            return data.path(path)
        if path == "index.html":  # '이 자리 어때요?' 별도 페이지(spot.html)를 없애 index.html 만 남김
            return self.frontend / path
        # 화면 코드와 스타일: frontend/js/**.js, frontend/css/*.css
        if re.fullmatch(r"js/(?:[\w-]+/)*[\w.-]+\.js", path) or re.fullmatch(
            r"css/[\w.-]+\.css", path
        ):
            return self.frontend / path
        if path.startswith("data/") and path[5:] in data.CONTEXT_FILES + data.OPTIONAL_FILES:
            return data.path(path[5:])
        if path.startswith("data/spot/"):
            return (self.spot and self.spot.path(path[10:])) or self.missing
        if re.fullmatch(r"data/stores/\d{10}\.json", path):
            return data.store_path(path.rsplit("/", 1)[1])
        if path.startswith("vendor/"):
            target = (self.frontend / path).resolve()
            if target.is_relative_to(self.frontend / "vendor") and target.suffix in {
                ".js",
                ".css",
                ".woff2",
                ".txt",
            }:
                return target
        return self.missing


class RequestHandler(SimpleHTTPRequestHandler):
    """요청 하나를 처리한다. 파일은 StaticRouter 가, 질문 창 API 는 ChatService 가 맡는다(둘 다 서버가 갖고 있다)."""

    # 질문 창 POST 주소와 본문 크기 한도(바이트)
    API_LIMITS = {
        "/api/chat/interpret": 32 * 1024,
        "/api/chat/answer": 40 * 1024,  # interpret 본문 + 계획
        "/api/chat/answer-stream": 40 * 1024,
        "/api/chat/transcribe": 2 * 1024 * 1024,
        "/api/chat/cancel": 1024,
    }

    def api_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def api_error(self, code, error, message):
        return self.api_json(code, {"error": error, "message": message})

    def api_stream(self, chat, payload):
        """근거 답을 문장마다 한 줄(NDJSON)씩 보낸다. 머리는 첫 줄을 쓸 때 보내므로, 그 전의 실패는
        보통 오류 응답(JSON)으로 간다. HTTP/1.0 이라 길이 없이 쓰고 연결을 닫아 끝을 알린다.
        브라우저가 떠나 쓰기가 실패하면 cancelled 를 올려 Ollama 연결을 닫고 잠금을 놓게 한다."""
        started = False

        def send(event):
            nonlocal started
            if not started:
                self.send_response(200)
                self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.end_headers()
                started = True
            line = json.dumps(event, ensure_ascii=False) + "\n"
            try:
                self.wfile.write(line.encode("utf-8"))
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                raise ChatError("cancelled", "요청을 취소했습니다.", 409) from None

        self.close_connection = True
        try:
            result = chat.answer(
                payload, on_sentence=lambda text: send({"type": "sentence", "text": text})
            )
            send({"type": "done", **result})
            return
        except ChatError as error:
            code, error_code, message = error.status, error.code, str(error)
        except (ValueError, UnicodeError):
            code, error_code, message = (
                400,
                "invalid_request",
                "요청 형식이 올바르지 않습니다. 화면을 새로고침해주세요.",
            )
        except Exception as error:  # 원문 오류는 서버 기록에만 남긴다
            self.log_error("근거 답 스트림 실패: %s", type(error).__name__)
            code, error_code, message = 500, "server_error", "근거 답을 짓지 못했습니다."
        if not started:
            return self.api_error(code, error_code, message)
        try:
            send({"type": "error", "error": error_code, "message": message})
        except ChatError:
            pass  # 브라우저가 이미 떠났다

    def local_origin(self, strict):
        """Host 가 이 서버이고, Origin(없으면 Referer)도 같은 호스트인지 본다.
        strict 면 Origin·Referer 중 하나는 꼭 있어야 한다(POST)."""
        host = self.headers.get("Host", "")
        port = self.server.server_port
        if host not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            return False
        origin = self.headers.get("Origin")
        if origin is not None:
            return origin == "http://" + host
        referer = self.headers.get("Referer")
        if referer is not None:
            return referer == "http://" + host or referer.startswith(
                "http://" + host + "/"
            )
        return not strict

    def do_GET(self):
        # 고친 파일을 바로 보도록 항상 새 응답을 준다.
        if "If-Modified-Since" in self.headers:
            del self.headers["If-Modified-Since"]
        if urlsplit(self.path).path == "/api/chat/status":
            if not self.local_origin(strict=False):
                return self.api_error(
                    403, "forbidden", "이 지도 화면에서만 쓸 수 있습니다."
                )
            try:
                return self.api_json(200, self.server.chat.status())
            except Exception:
                return self.api_error(
                    500, "server_error", "모델 상태를 확인하지 못했습니다."
                )
        if urlsplit(self.path).path.startswith("/api/"):
            return self.api_error(404, "not_found", "없는 주소입니다.")
        return super().do_GET()

    def do_POST(self):
        path = urlsplit(self.path).path
        limit = self.API_LIMITS.get(path)
        if limit is None:
            return self.api_error(404, "not_found", "없는 주소입니다.")
        if (
            not self.local_origin(strict=True)
            or self.headers.get("X-Map-Client") != "1"
        ):
            return self.api_error(
                403, "forbidden", "이 지도 화면에서만 쓸 수 있습니다."
            )
        if (
            self.headers.get("Content-Type", "").split(";")[0].strip()
            != "application/json"
        ):
            return self.api_error(415, "content_type", "요청 형식이 올바르지 않습니다. 화면을 새로고침해주세요.")
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = -1
        if not 0 < length <= limit:
            return self.api_error(413, "body_size", "요청이 비었거나 너무 큽니다.")
        chat = self.server.chat
        try:
            payload = json.loads(self.rfile.read(length))
            if path == "/api/chat/interpret":
                return self.api_json(200, chat.interpret(payload))
            if path == "/api/chat/answer":
                return self.api_json(200, chat.answer(payload))
            if path == "/api/chat/answer-stream":
                return self.api_stream(chat, payload)
            if path == "/api/chat/cancel":
                if not isinstance(payload, dict) or set(payload) != {"request_id"}:
                    raise ChatError(
                        "invalid_request", "취소 요청 형식이 올바르지 않습니다."
                    )
                done = chat.cancel(payload["request_id"])
                return self.api_json(200, {"cancelled": done})
            if not isinstance(payload, dict) or set(payload) - {
                "audio",
                "format",
                "seconds",
                "partial",
            }:
                raise ChatError(
                    "invalid_request", "녹음 요청 형식이 올바르지 않습니다."
                )
            result = chat.transcribe(
                payload.get("audio"),
                payload.get("format", "wav"),
                payload.get("seconds"),
                payload.get("partial", False),  # 녹음 중 중간 결과 요청
            )
            return self.api_json(200, result)
        except ChatError as error:
            return self.api_error(error.status, error.code, str(error))
        except (ValueError, UnicodeError):
            return self.api_error(
                400, "invalid_request", "요청 형식이 올바르지 않습니다. 화면을 새로고침해주세요."
            )
        except Exception as error:  # 원문 오류는 서버 기록에만 남긴다
            self.log_error("질문 창 처리 실패: %s", type(error).__name__)
            return self.api_error(
                500,
                "server_error",
                "요청을 처리하지 못했습니다. 기본 조회를 이용해주세요.",
            )

    def translate_path(self, path):
        return str(self.server.router.resolve(path))

    def list_directory(self, path):
        self.send_error(404)
        return None

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format, *args):
        if not str(args[1] if len(args) > 1 else "").startswith("2"):
            super().log_message(format, *args)


class MapServer(ThreadingHTTPServer):
    """지도 화면 서버. 파일 길잡이(router)와 질문 창(chat)을 갖고 있고, 요청 처리기가 이를 꺼내 쓴다."""

    # 브라우저가 여러 파일을 한꺼번에 열 때 연결을 버리지 않게 대기열을 넉넉히 둔다.
    request_queue_size = 128

    def __init__(self, port: int, screen_data: ScreenData, frontend: Path = FRONTEND, chat: ChatService | None = None):
        self.screen_data = screen_data
        self.frontend = Path(frontend)
        self.router = StaticRouter(self.frontend, screen_data)
        self.chat = chat or ChatService(screen_data)
        missing = self.missing_files()
        if missing:
            raise SystemExit(
                "화면을 띄울 파일이 없습니다: " + ", ".join(missing)
                + "\n실제 자료는 .venv/bin/python -m backend.build 로 만들고, 가상 자료는 저장소의 data/sample/web 에 들어 있습니다."
            )
        super().__init__(("127.0.0.1", port), RequestHandler)

    def missing_files(self) -> list[str]:
        required = [self.frontend / "index.html", self.frontend / "vendor" / "maplibre-gl.js"]
        return [str(p.relative_to(ROOT)) if p.is_relative_to(ROOT) else str(p) for p in required if not p.is_file()] + self.screen_data.missing()

    def run(self, warm: bool = True):
        """Ctrl+C 를 누를 때까지 요청을 받는다."""
        port = self.server_port
        print(f"지도: http://127.0.0.1:{port}/  | 화면 자료: {self.screen_data.label} ({self.screen_data.relative(self.screen_data.folder)}) | 종료: Ctrl+C", flush=True)
        if warm:
            self.chat.warm_up()  # 백그라운드에서 모델을 미리 읽는다. 끝나면 "모델 예열 …초" 한 줄
        try:
            self.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            self.server_close()
