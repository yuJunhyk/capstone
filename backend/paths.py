"""폴더 위치. 저장소 맨 위 폴더를 기준으로 잡는다."""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
DATA = ROOT / "data"
# 실제 화면 자료: backend.build 가 만든다. git 에 올리지 않는다.
REAL_DATA = DATA / "processed" / "web"
# 가상 화면 자료: 틀은 실제와 같고 수치는 실제가 아니다. git 에 올린다.
SAMPLE_DATA = DATA / "sample" / "web"
