"""화면 자료 폴더. 실제 자료가 있으면 그것을, 없으면 저장소에 든 가상 자료를 쓴다."""

from __future__ import annotations

import json
from pathlib import Path

from .paths import REAL_DATA, ROOT, SAMPLE_DATA


class ScreenData:
    """브라우저에 내보내는 화면 자료 한 벌(폴더 하나)."""

    # 지도·목록이 읽는 자료(window.이름=값 꼴의 스크립트)
    PAYLOADS = ("commercial-boundaries.js", "commercial-data.js")
    # 정보 패널·질문 창이 읽는 자료
    CONTEXT_FILES = ("commercial_context.json", "evidence.json")
    # 있으면 내보내고 없어도 화면은 뜨는 자료('이 자리 어때요?'의 보행망·버스 정류장·계단·역 이용객, backend/build/spot_data.py·sample_data.py)
    OPTIONAL_FILES = ("spot-walk.bin", "spot-stops.json", "spot-stairs.json", "spot-stations.json")

    def __init__(self, folder: Path, sample: bool = False):
        self.folder = Path(folder)
        self.sample = sample

    @classmethod
    def choose(cls, prefer_sample: bool = False) -> "ScreenData":
        """실제 자료가 다 있으면 실제 자료를, 없거나 prefer_sample 이면 가상 자료를 고른다."""
        real = cls(REAL_DATA)
        if not prefer_sample and not real.missing():
            return real
        return cls(SAMPLE_DATA, sample=True)

    @property
    def label(self) -> str:
        return "가상 자료" if self.sample else "실제 자료"

    def path(self, name: str) -> Path:
        return self.folder / name

    def store_path(self, name: str) -> Path:
        """동네별 점포 위치 파일(stores/<동네 코드>.json)."""
        return self.folder / "stores" / name

    def missing(self) -> list[str]:
        """없는 필수 파일(저장소 기준 경로). 다 있으면 빈 목록."""
        files = [self.path(name) for name in sorted(self.PAYLOADS + self.CONTEXT_FILES)]
        return [self.relative(p) for p in files if not p.is_file()]

    def relative(self, path: Path) -> str:
        try:
            return str(path.relative_to(ROOT))
        except ValueError:
            return str(path)

    def read_globals(self, name: str = "commercial-data.js") -> dict:
        """window.이름=값; 줄마다 하나씩 든 스크립트를 {이름: 값} 으로 읽는다."""
        loaded = {}
        for line in self.path(name).read_text("utf-8").splitlines():
            if line.startswith("window."):
                key, _, rest = line[len("window.") :].partition("=")
                loaded[key.strip()] = json.loads(rest.strip().rstrip(";"))
        return loaded

    def read_json(self, name: str = "commercial_context.json"):
        return json.loads(self.path(name).read_text("utf-8"))
