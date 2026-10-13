"""받아쓰기 전용 모델(Whisper). 이 컴퓨터에 깔린 whisper.cpp 의 whisper-server 를 띄워 127.0.0.1 로만 주고받는다.

준비: brew install whisper.cpp, 모델 파일은 ~/.cache/whisper-cpp/ggml-large-v3-turbo-q5_0.bin
(https://huggingface.co/ggerganov/whisper.cpp 의 같은 이름 파일, 547MB, MIT).
환경변수 WHISPER_MODEL 로 모델 파일을 바꾸고(off 면 끔), WHISPER_PORT 로 포트를 바꾼다.
둘 중 하나라도 없으면 available() 이 False 이고, 받아쓰기는 예전처럼 Ollama 모델이 한다.
"""

from __future__ import annotations

import atexit
import json
import math
import os
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from urllib.request import Request, urlopen


class WhisperEngine:
    """whisper-server 한 개를 필요할 때 띄우고, WAV 를 보내 받아 적은 글을 받는다."""

    BINARY = "whisper-server"
    DEFAULT_MODEL = Path.home() / ".cache/whisper-cpp/ggml-large-v3-turbo-q5_0.bin"
    DEFAULT_PORT = 8178
    START_SECONDS = 60  # 모델을 읽는 한도(초)

    def __init__(self, model=None, port=None):
        chosen = model or os.environ.get("WHISPER_MODEL") or self.DEFAULT_MODEL
        self.model = None if str(chosen) == "off" else Path(chosen).expanduser()
        self.port = int(port or os.environ.get("WHISPER_PORT") or self.DEFAULT_PORT)
        self.binary = shutil.which(self.BINARY)
        self.process, self.lock = None, threading.Lock()

    @property
    def url(self):
        return f"http://127.0.0.1:{self.port}"

    def available(self) -> bool:
        """whisper-server 와 모델 파일이 둘 다 있는지."""
        return bool(self.binary and self.model and self.model.is_file())

    def _up(self) -> bool:
        try:
            with urlopen(self.url + "/", timeout=1):
                return True
        except OSError:
            return False

    def start(self):
        """서버가 안 떠 있으면 띄우고 모델을 다 읽을 때까지 기다린다. 못 띄우면 OSError."""
        with self.lock:
            if self._up():
                return
            if not self.available():
                raise OSError("whisper-server 나 모델 파일이 없습니다")
            if self.process is None or self.process.poll() is not None:
                self.process = subprocess.Popen(
                    [
                        self.binary,
                        "-m",
                        str(self.model),
                        "-l",
                        "ko",
                        "--host",
                        "127.0.0.1",
                        "--port",
                        str(self.port),
                        "-nt",
                    ],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                atexit.register(self.stop)
            deadline = time.monotonic() + self.START_SECONDS
            while not self._up():
                if self.process.poll() is not None or time.monotonic() > deadline:
                    raise OSError("whisper-server 를 띄우지 못했습니다")
                time.sleep(0.3)

    def stop(self):
        if self.process is not None and self.process.poll() is None:
            self.process.terminate()

    def transcribe(self, raw: bytes, seconds: float, timeout=60) -> str:
        """16kHz 모노 WAV 를 한국어 글로 받아 적는다. 실패하면 OSError·ValueError."""
        self.start()
        # 모델은 늘 30초 창(1500칸)을 처리한다. 창을 줄이면 빨라지지만(1.7초 → 768칸 0.8초), 너무 줄이면
        # 같은 문장을 되풀이해 적거나 엉뚱한 글이 나온다(512칸부터 틀리기 시작, 384칸은 못 씀). 그래서 768칸 아래로는 줄이지 않는다.
        fields = {
            "response_format": "json",
            "temperature": "0",
            "language": "ko",
            "audio_ctx": str(min(1500, max(768, math.ceil(seconds * 50) + 64))),
        }
        mark = uuid.uuid4().hex
        parts = [
            f'--{mark}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
            for k, v in fields.items()
        ]
        parts.append(
            f'--{mark}\r\nContent-Disposition: form-data; name="file"; filename="voice.wav"\r\n'
            "Content-Type: audio/wav\r\n\r\n".encode()
            + raw
            + f"\r\n--{mark}--\r\n".encode()
        )
        request = Request(
            self.url + "/inference",
            data=b"".join(parts),
            headers={"Content-Type": f"multipart/form-data; boundary={mark}"},
        )
        with urlopen(request, timeout=timeout) as response:
            reply = json.loads(response.read(512_000))
        if not isinstance(reply, dict) or "text" not in reply:
            raise ValueError("받아 적은 결과를 읽지 못했습니다")
        return " ".join(str(reply["text"]).split())
