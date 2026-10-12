"""python3 -m backend → 지도 화면 서버를 띄운다. 옵션은 backend/server.py 머리말 참고."""

import argparse

from . import server
from .screen_data import ScreenData


def main():
    parser = argparse.ArgumentParser(
        prog="python3 -m backend",
        description=server.__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--port", type=int, default=8770)
    parser.add_argument(
        "--no-warm", action="store_true", help="서버가 뜰 때 모델을 미리 읽지 않는다"
    )
    parser.add_argument(
        "--sample",
        action="store_true",
        help="실제 화면 자료가 있어도 저장소에 든 가상 자료(data/sample/web)로 띄운다",
    )
    args = parser.parse_args()
    data = ScreenData.choose(prefer_sample=args.sample)
    server.MapServer(args.port, data).run(warm=not args.no_warm)


if __name__ == "__main__":
    main()
