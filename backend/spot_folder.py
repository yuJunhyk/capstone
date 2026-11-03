"""'이 자리 어때요?' 전용 실제 자료 폴더(data/processed/spot). backend/build/spot_base.py · spot_data.py 가 만든다. git 에 올리지 않는다.

지도 화면 전체의 실제 자료(data/processed/web)는 팀 원자료가 다 있어야 만들 수 있다. '이 자리 어때요?'는 점포·행정동 경계·지하철 출입구·
생활인구·주요상권 경계·보행망·버스 정류장만 있으면 되므로 이 폴더를 따로 둔다.
필수 파일이 하나라도 없으면 쓰지 않는다(서버는 /data/spot/* 에 404 를 주고, 화면은 지금 화면 자료로 계산한다).
python3 -m backend --sample 로 띄우면 이 폴더도 쓰지 않는다.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

from .paths import DATA
from .screen_data import ScreenData

SPOT_DATA = DATA / "processed" / "spot"


class SpotFolder:
    """'이 자리 어때요?' 실제 자료 한 벌. 다 있을 때만 파일을 내보낸다."""

    REQUIRED = ("base.json", "spot-walk.bin", "spot-stops.json")
    # 있으면 내보내고 없어도 쓰는 자료(계단, backend/build/spot_data.py). 없으면 화면이 계단 줄을 뺀다.
    OPTIONAL = ("spot-stairs.json",)

    def __init__(self, folder: Path = SPOT_DATA):
        self.folder = Path(folder)

    @classmethod
    def choose(cls, screen_data: ScreenData) -> "SpotFolder | None":
        """쓸 수 있으면 폴더를, 아니면 None. --sample 로 띄웠으면 None(가상 자료만 쓴다).
        --sample 여부는 팀 코드(ScreenData·__main__)를 고치지 않으려고 실행 인자에서 직접 본다."""
        if screen_data.sample and ("--sample" in sys.argv or not ScreenData.choose().sample):
            return None
        spot = cls()
        return None if spot.missing() else spot

    def missing(self) -> list[str]:
        out = [name for name in self.REQUIRED if not (self.folder / name).is_file()]
        if not any((self.folder / "stores").glob("*.json")):
            out.append("stores/*.json")
        return out

    def path(self, name: str) -> Path | None:
        """주소의 /data/spot/ 뒤 부분 → 파일. 정해진 파일만."""
        if name in self.REQUIRED or re.fullmatch(r"stores/\d{10}\.json", name):
            return self.folder / name
        if name in self.OPTIONAL and (self.folder / name).is_file():
            return self.folder / name
        return None
