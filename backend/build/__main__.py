"""python -m backend.build → 화면 자료를 만든다. --sample 을 붙이면 가상 화면 자료를 만든다."""

import argparse


def main():
    parser = argparse.ArgumentParser(prog="python -m backend.build", description=__doc__)
    parser.add_argument("--sample", action="store_true", help="실제 화면 자료에서 가상 화면 자료(data/sample/web)를 만든다")
    args = parser.parse_args()
    if args.sample:
        from .sample_data import SampleDataBuilder

        SampleDataBuilder().build()
    else:
        from .screen_data_builder import ScreenDataBuilder

        ScreenDataBuilder().build()


if __name__ == "__main__":
    main()
