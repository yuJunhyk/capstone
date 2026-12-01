"""Ollama 와 주고받기. 이 컴퓨터(또는 설정한 주소)의 Ollama 만 부른다."""

from __future__ import annotations

import json
import socket
import threading
import time
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from .errors import ChatError


class Stopper(threading.Event):
    """취소 표시. 켤 때 등록해 둔 Ollama 연결도 닫아, 첫 줄을 기다리며 막혀 있는 읽기를 바로 깨운다."""

    def __init__(self):
        super().__init__()
        self.sock, self.guard = None, threading.Lock()

    def attach(self, sock):
        with self.guard:
            self.sock = sock

    def set(self):
        super().set()
        with self.guard:
            sock = self.sock
        if sock is not None:
            try:
                # close()와 달리 다른 스레드에서 막혀 있는 읽기를 바로 깨운다
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass  # 이미 닫힌 연결


class OllamaClient:
    """Ollama HTTP API 호출. 상태를 갖지 않아 시험에서 가짜로 바꿔 끼우기 쉽다."""

    def get_json(self, url, timeout):
        with urlopen(url, timeout=timeout) as response:
            return json.loads(response.read(256_000))

    def post_json(self, url, body, timeout):
        request = Request(
            url,
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urlopen(request, timeout=timeout) as response:
            return json.loads(response.read(512_000))

    def read_stream(self, url, body, timeout, stop=None, on_text=None):
        """Ollama 가 한 줄씩(NDJSON) 보내는 답을 읽어 글을 이어 붙인다. (이어 붙인 글, 마지막 줄)을 돌려준다.
        취소 표시(Stopper)가 켜지면 취소하는 쪽에서 이 연결을 닫는다. 모델이 바빠 첫 줄을 기다리며
        막혀 있던 읽기도 바로 깨져 cancelled 로 끝난다. 연결이 닫히면 Ollama 도 생성을 멈춘다.
        on_text 를 주면 줄마다 새로 온 글 조각을 넘긴다(근거 답 문장 스트리밍). 여기서 ChatError 를 올리면
        읽기를 멈추고 연결을 닫는다(브라우저가 떠난 때)."""
        cancelled = ChatError("cancelled", "요청을 취소했습니다.", 409)
        target = urlsplit(url)
        kind = HTTPSConnection if target.scheme == "https" else HTTPConnection
        conn = kind(target.hostname, target.port, timeout=timeout)
        started, parts, size = time.monotonic(), [], 0
        try:
            conn.connect()
            if hasattr(stop, "attach"):
                stop.attach(conn.sock)  # 이제부터 취소가 이 연결을 닫을 수 있다
            if stop is not None and stop.is_set():
                raise cancelled
            conn.request(
                "POST",
                target.path,
                json.dumps(body).encode(),
                {"Content-Type": "application/json", "Connection": "close"},
            )
            response = (
                conn.getresponse()
            )  # 모델이 바쁘거나 읽는 중이면 여기서 오래 기다린다
            if response.status != 200:
                raise HTTPError(url, response.status, "모델 오류", response.headers, None)
            for line in response:
                if stop is not None and stop.is_set():
                    raise cancelled
                if time.monotonic() - started > timeout:
                    raise TimeoutError
                size += len(line)
                if size > 512_000:
                    raise ValueError("응답이 너무 깁니다")
                if not line.strip():
                    continue
                row = json.loads(line)
                if "error" in row:
                    raise ValueError("모델 오류")
                piece = row.get("message", {}).get("content") or ""
                parts.append(piece)
                if on_text is not None and piece:
                    on_text(piece)
                if row.get("done") is True:
                    return "".join(parts), row
        except (OSError, HTTPException, ValueError) as error:
            if stop is not None and stop.is_set():
                raise cancelled from None  # 취소로 연결이 닫혀 읽기가 깨진 것
            if isinstance(error, HTTPException) and not isinstance(error, OSError):
                raise OSError("모델 연결이 끊겼습니다") from None
            raise
        finally:
            conn.close()  # 닫아야 Ollama 도 멈춘다(시간 초과·오류 때도)
        if stop is not None and stop.is_set():
            raise cancelled
        return "".join(parts), {}

    @staticmethod
    def friendly_error(error) -> ChatError:
        """모델 연결 오류를 쉬운 안내로 바꾼다. 원문 오류는 내보내지 않는다."""
        if isinstance(error, HTTPError):
            if error.code == 404:
                return ChatError(
                    "not_configured",
                    "설정한 모델이 설치되어 있지 않습니다. ollama pull 로 받아주세요.",
                    503,
                )
            return ChatError(
                "unavailable",
                "모델을 사용할 수 없습니다. Ollama 실행 상태를 확인해주세요.",
                503,
            )
        return ChatError(
            "unavailable",
            "질문 해석 모델이 응답하지 않습니다. Ollama가 켜져 있는지 확인하거나 잠시 후 다시 시도해주세요.",
            503,
        )
