"""질문 창 모델 설정. .env(있으면)와 환경변수의 OLLAMA_* 세 줄만 읽는다. 다른 키는 읽지 않는다."""

from __future__ import annotations

import os
import re
from pathlib import Path

from ..paths import ROOT
from .errors import ChatError


class Settings:
    """Ollama 주소·모델·생각하기 여부."""

    NAMES = ("OLLAMA_BASE_URL", "OLLAMA_MODEL", "OLLAMA_THINK")
    LOCAL_MODELS = ("gemma4:e4b", "gemma4:12b", "qwen3:8b")
    DEFAULT_BASE = "http://127.0.0.1:11434"

    def __init__(self, base: str, model: str, thinking: bool = False):
        self.base, self.model, self.thinking = base, model, thinking

    @classmethod
    def load(cls, root: Path = ROOT) -> "Settings":
        """세 설정값만 읽는다. 값이 맞는지는 checked() 가 본다."""
        values = {}
        path = root / ".env"
        if path.is_file():
            for line in path.read_text("utf-8-sig").splitlines():
                key, sep, value = line.partition("=")
                if sep and key.strip() in cls.NAMES:  # 인증키 같은 다른 줄은 건너뛴다
                    values[key.strip()] = value.strip().strip("\"'")
        values.update({k: os.environ[k] for k in cls.NAMES if k in os.environ})
        return cls(
            base=(values.get("OLLAMA_BASE_URL") or cls.DEFAULT_BASE).rstrip("/"),
            model=values.get("OLLAMA_MODEL") or cls.LOCAL_MODELS[0],
            thinking=values.get("OLLAMA_THINK") == "1",
        )

    @property
    def local(self) -> bool:
        """주소가 이 컴퓨터인지."""
        return (
            re.fullmatch(r"https?://(?:127\.0\.0\.1|localhost)(?::\d{1,5})?", self.base)
            is not None
        )

    def checked(self) -> "Settings":
        """주소 꼴과 허용 모델인지 본다. 맞지 않으면 ChatError."""
        if not re.fullmatch(r"https?://[\w.-]+(?::\d{1,5})?", self.base):
            raise ChatError(
                "not_configured",
                "질문 해석 모델의 주소 설정을 확인해주세요(.env 의 OLLAMA_BASE_URL).",
                503,
            )
        if self.model not in self.LOCAL_MODELS:
            raise ChatError(
                "not_configured",
                "허용된 모델(" + ", ".join(self.LOCAL_MODELS) + ")로 설정해주세요.",
                503,
            )
        return self
