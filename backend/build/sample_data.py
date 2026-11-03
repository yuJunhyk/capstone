"""실제 화면 자료(data/processed/web) → 저장소에 올리는 가상 화면 자료(data/sample/web).

실행: .venv/bin/python -m backend.build --sample
먼저 실제 자료를 만들어 둔다: .venv/bin/python -m backend.build (지도 화면),
backend.build.spot_base → backend.build.spot_data ('이 자리 어때요?', data/processed/spot). ScreenDataBuilder·HotplaceLoader 를 고쳐
화면 자료의 틀이 바뀌면 이 명령을 다시 돌려 data/sample/web 을 함께 커밋한다. 같은 입력이면 늘 같은 결과가 나온다(SEED).

왜 만드는가
    소상공인365 화면 표시값은 대회 출품 서비스 전용이라 저장소에 올리지 않는다. 팀원이 저장소만 받아도
    화면을 띄워 기능을 고치고 확인할 수 있게, 틀은 실제와 같고 수치는 실제가 아닌 자료를 따로 둔다.
    서버는 실제 화면 자료가 없으면 이 가상 자료를 읽고, 화면에는 "가상 자료" 띠가 뜬다.

무엇이 실제이고 무엇이 가상인가
    실제  행정동 이름·경계·대표점(CC BY 4.0), 지하철 출입구 위치(ODbL), 역 이름·번호,
          주요상권 55곳의 이름·주소·대표 위치·업종 이름, 지표 이름·정의·출처 표기
    가상  행정동 수치 전부: 지표·업종별 점포 수·인구 구조·생활인구·접근성·지형·추이를 동끼리 통째로 바꿔 붙였다.
              어느 동의 수치도 그 동의 실제 값이 아니다. 부산 전체 합계와 분포는 그대로다.
          점포 위치: 바꿔 붙인 점포 수만큼 그 동 경계 안에 무작위로 찍었다. 상호·주소는 넣지 않는다.
          주요상권 수치 전부: 지표 8개, 상권 경계 안 값 3개(보행로 경사·역까지 거리·접근성 점수)와 가게 수,
              업종별 업소·매출, 유동인구를 난수로 새로 만들었다(실제 값의 범위만 한 자리 수로 참고).
          주요상권 경계: 대표 위치를 중심으로 한 임의 크기의 16각형.
              걸친 동네와 비율은 이 도형으로 다시 계산하고(HotplaceLoader 그대로), 경계 안 점포 수는 가상 점포 위치로 다시 센다.
          도시철도 승하차: 역끼리 통째로 바꿔 붙이고 역마다 임의 배율을 곱했다.
          주요상권 지표 정의 문서: 제목·주소만 남기고 본문은 뺐다.
    '이 자리 어때요?' 보행망·버스 정류장(spot-walk.bin·spot-stops.json, data/processed/spot 에서 만든다)
    실제  보행망 모양(OSM, ODbL)·정류장 위치와 이름
    가상  정류장별 경유 노선 수·목록: 정류장끼리 통째로 바꿔 붙였다(SPOT_SEED). 어느 정류장의 노선도 그 정류장의 실제 값이 아니다.
    '이 자리 어때요?' 계단·역 이용객(spot-stairs.json·spot-stations.json, 표시만 하고 점수에는 쓰지 않는다)
    실제  계단 위치와 닿는 보행망 연결(국토지리정보원 연속수치지형도(브이월드), CC BY. data/processed/spot 의 것을 그대로.
          파일 meta.attribution 에 "… · 계단 위치는 실제 값"을 적는다)
    가상  역별 하루 승하차: 출입구 역명을 실제 자료와 같은 규칙(spot_base.ridership)으로 맞춘 뒤, 값만 역끼리 통째로 바꿔 붙이고
          역마다 임의 배율(0.6~1.6배)을 곱했다(SPOT_SEED + 1). 동해선·경전철 '자료 없음'은 그대로다.
"""

from __future__ import annotations

import copy
import json
import math
import random
import re
import shutil
import tempfile
from collections import Counter
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import shape

from ..paths import REAL_DATA, SAMPLE_DATA
from ..screen_data import ScreenData
from .hotplaces import PLACE_VALUES, SOURCE, HotplaceLoader, read_js
from .screen_data_builder import district_boundaries, dump
from .spot_base import SPOT_DATA, ridership, station_key

SEED = 7
# '이 자리 어때요?' 정류장 노선을 섞는 난수. 예전 spot_data.py --sample 과 같은 값이라 같은 실제 자료면 같은 가상 파일이 나온다.
SPOT_SEED = 20261013
SPOT_FILES = ("spot-walk.bin", "spot-stops.json")
SAMPLE_NOTE = (
    "가상 자료입니다. 이름·행정동 경계·대표 위치만 실제이고 수치와 주요상권 경계는 실제 값이 아닙니다. "
    "행정동 수치는 동끼리 통째로 뒤바꾼 것이고, 주요상권 수치는 새로 만든 값입니다."
)
SAMPLE_BOUNDARY = (
    "가상 경계: 대표 위치를 중심으로 한 임의 크기의 16각형. 실제 상권 경계가 아님."
)
SAMPLE_TEXT = "가상 자료에는 이 문서의 본문을 넣지 않았습니다."
# 행정동 자료에서 그 동에 그대로 두는 칸(이름·위치). 나머지는 모두 다른 동의 것으로 바꾼다.
RECORD_KEEP = (
    "id",
    "name",
    "lon",
    "lat",
    "address",
    "district",
    "dong_code",
    "category",
)
AREA_KEEP = ("id", "name", "dong_code", "period", "source")
# 가상 상권 도형의 반지름 범위(m). 실제 넓이와 관계없이 고른다.
RADIUS_M = (180, 380)
# 유동인구 비중을 만들 때 쓰는 밑그림(시간대 6구간·요일 7개). 어느 상권의 실제 값도 아니다.
HOUR_SHAPE = [8, 13, 18, 22, 25, 14]
DAY_SHAPE = [14.5, 14.5, 14.5, 14.5, 14.5, 14.5, 13]


def loose_range(values):
    """실제 값들의 범위를 유효숫자 한 자리로만 남긴다. 개별 값은 가상 자료에 쓰지 않는다."""

    def one_digit(value, up):
        if value <= 0:
            return 1
        step = 10 ** math.floor(math.log10(value))
        return (math.ceil if up else math.floor)(value / step) * step

    low, high = min(values), max(values)
    low = max(1, one_digit(low, False))
    return low, max(one_digit(high, True), low + 1)


def renumber(text, value):
    """표시 글의 숫자만 바꾼다: ('1,234 만원', 300) → '300 만원'."""
    return re.sub(r"\d[\d,.]*", f"{value:,}", text, count=1)


class SampleDataBuilder:
    """실제 화면 자료를 읽어 틀이 같은 가상 화면 자료를 만든다."""

    def __init__(
        self, real: Path = REAL_DATA, out: Path = SAMPLE_DATA, source: Path = SOURCE
    ):
        self.real = ScreenData(real)
        self.out = Path(out)
        self.source = Path(
            source
        )  # 소상공인365 원본 폴더(형식을 그대로 따라 가짜 원본을 만든다)
        self.random = random.Random(SEED)

    # ---------- 전체 흐름 ----------
    def build(self) -> dict:
        missing = self.real.missing()
        if missing:
            raise SystemExit(
                "실제 화면 자료가 없습니다. 먼저 .venv/bin/python -m backend.build 를 실행하세요: "
                + ", ".join(missing)
            )
        spot_missing = [n for n in SPOT_FILES if not (SPOT_DATA / n).is_file()]
        if spot_missing:
            raise SystemExit(
                "'이 자리 어때요?' 실제 자료가 없습니다. 먼저 .venv/bin/python -m backend.build.spot_base, "
                "backend.build.spot_data 를 실행하세요: " + ", ".join(spot_missing)
            )
        data = self.real.read_globals("commercial-data.js")["COMMERCIAL_DATA"]
        features = self.real.read_globals("commercial-boundaries.js")[
            "COMMERCIAL_BOUNDARIES"
        ]["features"]
        context = self.real.read_json("commercial_context.json")
        real_hot = context["hotplaces"]

        records, areas, donor = self.swap_dongs(data["records"], context["areas"])
        # 구·군 경계: 행정동 경계와 구·군 이름은 실제 그대로이므로 실제 자료와 같은 모양이 나온다.
        districts = district_boundaries(features, {r["id"]: r["district"] for r in records})
        shapes = {f["properties"]["id"]: shape(f["geometry"]) for f in features}
        stores = self.scatter_stores(areas, shapes)
        with tempfile.TemporaryDirectory() as folder:
            self.fake_hotplace_inputs(Path(folder), areas, shapes, stores)
            loader = HotplaceLoader(source=Path(folder))
            hot = loader.load(features)
            hot_data = loader.page_data(
                hot,
                records,
                areas,
                data["metrics"],
                context["living"]["period"],
                data["meta"]["credits"],
                self.fake_place_values(self.real.read_globals()["HOTPLACE_DATA"]),
            )

        data = {**data, "records": records}
        context = {**context, "hotplaces": hot, "areas": areas}
        self.mark(data, hot_data, context)
        self.check(
            data,
            hot_data,
            context,
            stores,
            donor,
            real_hot,
            self.real.read_globals("commercial-data.js")["COMMERCIAL_DATA"],
        )
        sizes = self.write(data, hot_data, features, context, stores, districts)
        sizes.update(self.write_spot())
        print("\n파일\t크기")
        for name, size in sizes.items():
            print(f"{name}\t{size / 1e6:.2f} MB")
        print(f"\n출력 폴더: {self.out}")
        return sizes

    # ---------- 행정동: 수치 묶음을 동끼리 통째로 바꾼다 ----------
    def swap_map(self, keys) -> dict:
        """키 → 수치를 가져올 다른 키. 섞은 순서에서 한 칸씩 밀어 제자리에 남는 키가 없게 한다."""
        order = sorted(keys)
        self.random.shuffle(order)
        return {key: order[(i + 1) % len(order)] for i, key in enumerate(order)}

    def swap_dongs(self, records, areas):
        record_of = {r["id"]: r for r in records}
        area_of = {a["id"]: a for a in areas}
        donor = self.swap_map(record_of)
        new_records = []
        for r in records:
            source = record_of[donor[r["id"]]]
            new_records.append(
                {k: (r[k] if k in RECORD_KEEP else copy.deepcopy(source[k])) for k in r}
            )
        new_areas = []
        for a in areas:
            source = copy.deepcopy(area_of[donor[a["id"]]])
            source.update({k: a[k] for k in AREA_KEEP})
            source["population"].update(
                code=a["population"]["code"], name=a["population"]["name"]
            )
            # 특정 동의 사정을 적은 알림은 다른 동에 붙으면 틀린 말이 되므로 예시 문구로 바꾼다
            if (source.get("living") or {}).get("note"):
                source["living"]["note"] = "가상 자료의 예시 알림입니다."
            new_areas.append(source)
        return new_records, new_areas, donor

    # ---------- 점포 위치: 점포 수만큼 동 경계 안에 무작위로 찍는다 ----------
    @staticmethod
    def random_points(geometry, count, rng):
        """도형 안의 점 count 개. (경도 배열, 위도 배열)"""
        min_x, min_y, max_x, max_y = geometry.bounds
        xs, ys = np.empty(0), np.empty(0)
        while len(xs) < count:
            x = rng.uniform(min_x, max_x, 2 * count + 16)
            y = rng.uniform(min_y, max_y, 2 * count + 16)
            keep = shapely.contains_xy(geometry, x, y)
            xs, ys = np.concatenate([xs, x[keep]]), np.concatenate([ys, y[keep]])
        return np.round(xs[:count], 5), np.round(ys[:count], 5)

    def scatter_stores(self, areas, shapes) -> dict:
        """동네 코드 → 점포 줄([상호, 지점, 업종 코드, 경도, 위도, 주소]). 업종별 수는 그 동의 (바꿔 붙인) 점포 수와 같다."""
        stores = {}
        for area in areas:
            codes = [
                code for code, count in area["counts"].items() for _ in range(count)
            ]
            xs, ys = self.random_points(
                shapes[area["id"]],
                len(codes),
                np.random.default_rng([SEED, int(area["id"])]),
            )
            stores[area["id"]] = [
                ["가상 점포", "", code, float(x), float(y), ""]
                for code, x, y in zip(codes, xs, ys)
            ]
        return stores

    # ---------- 주요상권: 원본과 같은 형식의 가짜 원본을 만든다 ----------
    def draw(self, low, high, avoid=None):
        """범위 안에서 자릿수가 고르게 나오는 정수 하나. avoid(실제 값)와는 다르게 뽑는다."""
        while True:
            value = int(
                round(math.exp(self.random.uniform(math.log(low), math.log(high))))
            )
            if value != avoid:
                return value

    def shares(self, base):
        """밑그림을 흔들어 합이 100 인 비중(소수 1자리)을 만든다."""
        raw = [b * self.random.uniform(0.75, 1.25) for b in base]
        values = [round(v / sum(raw) * 100, 1) for v in raw]
        values[-1] = round(100 - sum(values[:-1]), 1)
        return values

    def fake_shape(self, lon, lat):
        radius, turn = self.random.uniform(*RADIUS_M), self.random.uniform(
            0, 2 * math.pi
        )
        ring = []
        for i in range(16):
            angle = turn + 2 * math.pi * i / 16
            ring.append(
                [
                    round(
                        lon
                        + radius
                        * math.cos(angle)
                        / (111320 * math.cos(math.radians(lat))),
                        6,
                    ),
                    round(lat + radius * math.sin(angle) / 111320, 6),
                ]
            )
        return {"type": "Polygon", "coordinates": [ring + [ring[0]]]}

    def fake_place_values(self, real_hot):
        """상권 경계 안 값(보행로 경사·역까지 거리·접근성 점수)과 가게 수: 실제 값의 범위(한 자리 수) 안에서 새로 뽑는다.

        양 끝 10%씩은 범위에서 뺀다. 역까지 거리는 한 상권(정관신도시시장 약 10km)이 범위를 넓혀
        역 출구 앞 상권에도 몇 km 가 찍혔다.
        """

        def middle(values):
            values = sorted(values)
            return loose_range(values[len(values) // 10 : len(values) - len(values) // 10])

        keys = [v[0] for v in PLACE_VALUES]
        rows = real_hot["records"]
        ranges = {
            k: middle([r["values"][k] for r in rows if r["values"].get(k) is not None])
            for k in keys
        }
        stores = middle([r["food_stores"] for r in rows if r.get("food_stores")])
        out = {}
        for r in rows:
            # 빈 값은 빈 채로 둔다
            out[r["id"]] = {
                k: None
                if r["values"].get(k) is None
                else self.draw(*ranges[k], avoid=r["values"][k])
                for k in keys
            }
            out[r["id"]]["stores"] = self.draw(*stores, avoid=r.get("food_stores"))
        return out

    def fake_hotplace_inputs(self, folder: Path, areas, shapes, stores):
        """folder 에 소상공인365 원본 7개 파일과 같은 형식의 가짜 원본을 쓴다."""
        source = self.source
        write = lambda name, payload, prefix="", suffix="": dump(
            folder / name, payload, prefix, suffix
        )  # noqa: E731

        # 1. 지표 8개: 지표마다 실제 값의 범위(한 자리 수) 안에서 새로 뽑는다
        data = read_js(source / "commercial-data.js")
        keys = [m["key"] for m in data["metrics"]]
        ranges = {
            k: loose_range(
                [r["values"][k] for r in data["records"] if r["values"][k] is not None]
            )
            for k in keys
        }
        for r in data["records"]:
            for k in keys:
                if r["values"][k] is None:
                    continue  # 빈 값은 빈 채로 둔다
                r["values"][k] = self.draw(*ranges[k], avoid=r["values"][k])
                r["display"][k] = renumber(r["display"][k], r["values"][k])
        write("commercial-data.js", data, "window.COMMERCIAL_DATA=", ";\n")

        # 2. 경계: 대표 위치를 중심으로 한 16각형
        features = [
            {
                "type": "Feature",
                "properties": {
                    "id": r["id"],
                    "name": r["name"],
                    "source": "가상 도형",
                    "precision": SAMPLE_BOUNDARY,
                },
                "geometry": self.fake_shape(r["lon"], r["lat"]),
            }
            for r in data["records"]
        ]
        write(
            "commercial-boundaries.js",
            {"type": "FeatureCollection", "features": features},
            "window.COMMERCIAL_BOUNDARIES=",
            ";\n",
        )

        # 3. 유동인구: 일 평균은 가상 유동인구 지표 근처, 시간대·요일 비중은 밑그림을 흔든 값
        floating = json.loads(
            (source / "floating-population.json").read_text(encoding="utf-8")
        )
        value_of = {r["id"]: r["values"] for r in data["records"]}
        hour_keys = list(floating["hours"])
        day_keys = ["mon", "tues", "wed", "thur", "fri", "sat", "sun"]
        for r in floating["records"]:
            p = r.get("population") or {}
            if p.get("dayAvg") is None:
                continue
            hours, days = self.shares(HOUR_SHAPE), self.shares(DAY_SHAPE)
            p.update(zip(hour_keys, hours))
            p.update(zip(day_keys, days))
            p["day"], p["weekend"] = round(sum(days[:5]), 1), round(sum(days[5:]), 1)
            p["dayAvg"] = int(
                value_of[r["area_id"]]["floating"] * self.random.uniform(0.95, 1.05)
            )
            r["weekday_sum"], r["hour_sum"] = round(sum(days), 1), round(sum(hours), 1)
            r["analysis_id"] = "sample"
        write("floating-population.json", floating)

        # 4. 업종 15개의 업소·매출
        industry = json.loads(
            (source / "industry-snapshot.json").read_text(encoding="utf-8")
        )
        for field in ("shops", "sales"):
            low, high = loose_range(
                [
                    r[field]["value"]
                    for r in industry["records"]
                    if r[field]["value"] is not None
                ]
            )
            for r in industry["records"]:
                if r[field]["value"] is None:
                    continue
                value = self.draw(low, high, avoid=r[field]["value"])
                r[field]["value"] = float(value)
                r[field]["display"] = renumber(r[field]["display"], value)
        write("industry-snapshot.json", industry)

        # 5. 경계 안 점포 수(가상 점포 위치로 다시 센다)와 대표 행정동 인구(가상 행정동 자료의 것)
        counts = json.loads((source / "store-counts.json").read_text(encoding="utf-8"))
        geometry_of = {f["properties"]["id"]: shape(f["geometry"]) for f in features}
        area_of = {a["id"]: a for a in areas}
        codes = [i["code"] for i in counts["industries"]]
        for a in counts["areas"]:
            geometry = geometry_of[a["id"]]
            rows = [
                row
                for code, dong in shapes.items()
                if dong.intersects(geometry)
                for row in stores[code]
            ]
            inside = (
                shapely.contains_xy(
                    geometry, [row[3] for row in rows], [row[4] for row in rows]
                )
                if rows
                else []
            )
            a["total"] = int(np.sum(inside))
            picked = self.random.sample(
                codes, min(len(codes), self.random.randint(15, 45))
            )
            weights = [1 / (i + 1) for i in range(len(picked))]
            split = Counter(self.random.choices(picked, weights, k=a["total"]))
            a["counts"] = dict(sorted(split.items(), key=lambda item: -item[1]))
            a["population"]["values"] = copy.deepcopy(
                area_of[a["population"]["code"]]["population"]["values"]
            )
        counts["extracted_from"] = "가상 자료"
        counts["meta"]["geometry"] = SAMPLE_BOUNDARY
        write("store-counts.json", counts)

        # 6. 도시철도 승하차: 역끼리 통째로 바꾸고 역마다 임의 배율을 곱한다
        transit = json.loads(
            (source / "transit_context.json").read_text(encoding="utf-8")
        )
        months_of = {s["code"]: s["months"] for s in transit["stations"]}
        donor = self.swap_map(months_of)
        for station in transit["stations"]:
            factor = math.exp(self.random.uniform(math.log(0.6), math.log(1.6)))
            station["months"] = [
                self.scale_month(m, factor)
                for m in copy.deepcopy(months_of[donor[station["code"]]])
            ]
        write("transit_context.json", transit)

        # 7. 지표 정의 문서: 제목·주소만 남긴다
        evidence = json.loads((source / "evidence.json").read_text(encoding="utf-8"))
        evidence["documents"] = [
            {
                "id": d["id"],
                "kind": d["kind"],
                "title": d["title"],
                "url": d["url"],
                "excerpt": SAMPLE_TEXT,
                "text": SAMPLE_TEXT,
            }
            for d in evidence["documents"]
            if d["kind"] != "support"
        ]
        write("evidence.json", evidence)

    @classmethod
    def scale_month(cls, month, factor):
        """한 달 승하차 수치에 배율을 곱한다. 날 수는 그대로 두고, 일 평균은 합계에서 다시 낸다."""

        def scale(value, key=None):
            if isinstance(value, dict):
                return {k: scale(v, k) for k, v in value.items()}
            if isinstance(value, list):
                return [scale(v) for v in value]
            if (
                key == "days"
                or isinstance(value, bool)
                or not isinstance(value, (int, float))
            ):
                return value
            return (
                int(round(value * factor))
                if isinstance(value, int)
                else round(value * factor, 2)
            )

        out = {"period": month["period"], "days": month["days"]}
        for side in ("board", "alight"):
            out[side] = scale(month[side])
            out[side]["daily_mean"] = round(out[side]["total"] / month["days"], 2)
        return out

    # ---------- 가상 자료 표시 ----------
    @staticmethod
    def mark(data, hot_data, context):
        """화면이 "가상 자료" 띠를 띄우고, 자료 정보·리포트의 주의 첫 줄에 가상 자료임이 나오게 한다."""
        for meta in (data["meta"], hot_data["meta"]):
            meta["sample"] = True
            meta["coverage"] = "가상 자료 · " + meta["coverage"]
            meta["limitations"] = [SAMPLE_NOTE, *meta.get("limitations", [])]
        hot_data["meta"]["credits"] = [
            {
                "name": "가상 자료",
                "text": "주요상권의 이름·주소·대표 위치만 소상공인365 주요상권 목록에서 왔고, 수치와 경계는 실제 값이 아닙니다.",
            },
            *hot_data["meta"]["credits"][1:],
        ]
        context["meta"]["sample"] = True
        hot_meta = context["hotplaces"]["meta"]
        hot_meta["sample"] = True
        hot_meta["note"] = SAMPLE_NOTE
        hot_meta["coverage"] = "가상 자료 · " + hot_meta["coverage"]

    # ---------- 검산 ----------
    def check(self, data, hot_data, context, stores, donor, real_hot, real_data):
        """가상 자료에 실제 값이 남지 않았는지, 틀이 실제와 같은지, 서로 맞물리는 수가 맞는지 본다. 틀리면 멈춘다."""
        real_place = {p["id"]: p for p in real_hot["places"]}
        hot = context["hotplaces"]
        same_values = sum(
            p["values"][k] == real_place[p["id"]]["values"][k]
            for p in hot["places"]
            for k in p["values"]
            if p["values"][k] is not None
        )
        real_rows = {
            (p["id"], i["code"]): i for p in real_hot["places"] for i in p["industries"]
        }
        same_industry = sum(
            i[f] is not None and i[f] == real_rows[(p["id"], i["code"])][f]
            for p in hot["places"]
            for i in p["industries"]
            for f in ("shops", "sales")
        )
        real_points = {
            tuple(c)
            for f in real_hot["boundaries"]["features"]
            for c in f["geometry"]["coordinates"][0]
        }
        shared_points = sum(
            tuple(c) in real_points
            for f in hot["boundaries"]["features"]
            for c in f["geometry"]["coordinates"][0]
        )
        same_floating = sum(
            bool(p["floating"])
            and p["floating"]["hours"]
            == (real_place[p["id"]]["floating"] or {}).get("hours")
            for p in hot["places"]
        )
        real_record = {r["id"]: r for r in real_data["records"]}
        same_dong = sum(
            r["values"] == real_record[r["id"]]["values"] for r in data["records"]
        )
        kept_text = sum(d["text"] != SAMPLE_TEXT for d in hot["evidence"])
        bad_stores = sum(
            len(stores[a["id"]]) != a["total"]
            or a["total"] != sum(a["counts"].values())
            for a in context["areas"]
        )
        hot_shapes = {
            f["properties"]["id"]: shape(f["geometry"])
            for f in hot["boundaries"]["features"]
        }
        bad_totals = 0
        for p in hot["places"]:
            rows = [row for code in p["store_dongs"] for row in stores[code]]
            inside = (
                int(
                    np.sum(
                        shapely.contains_xy(
                            hot_shapes[p["id"]],
                            [r[3] for r in rows],
                            [r[4] for r in rows],
                        )
                    )
                )
                if rows
                else 0
            )
            bad_totals += inside != p["total"] or p["total"] != sum(
                p["counts"].values()
            )
        frame = lambda value: (
            {k: frame(v) for k, v in value.items()}
            if isinstance(value, dict)
            else None  # 값의 종류는 곳마다 다를 수 있어 칸 이름만 견준다
        )  # noqa: E731
        same_frame = (
            frame(data["records"][0]) == frame(real_data["records"][0])
            and set(hot["places"][0]) == set(real_hot["places"][0])
            and set(hot) == set(real_hot)
            and [m["key"] for m in hot_data["metrics"]][:8]
            == [m["key"] for m in real_hot["metrics"]]
        )
        print("\n검산\t값\t기대")
        rows = [
            ("주요상권 지표가 실제 값과 같은 칸", same_values, 0),
            ("업종별 업소·매출이 실제 값과 같은 칸", same_industry, 0),
            ("주요상권 경계 꼭짓점이 실제 경계와 같은 점", shared_points, 0),
            ("유동인구 시간대 비중이 실제와 같은 상권", same_floating, 0),
            ("지표 정의 문서에 본문이 남은 것", kept_text, 0),
            ("행정동 지표가 그 동의 실제 값과 같은 동", same_dong, 0),
            (
                "수치를 자기 자신에게서 가져온 동",
                sum(k == v for k, v in donor.items()),
                0,
            ),
            ("점포 줄 수 ≠ 점포 수(업종별 합)인 동", bad_stores, 0),
            ("경계 안 가상 점포 수 ≠ 상권 점포 수인 상권", bad_totals, 0),
            ("틀(칸 이름·종류)이 실제와 다름", int(not same_frame), 0),
            ("주요상권 수", len(hot["places"]), len(real_hot["places"])),
            ("행정동 수", len(data["records"]), len(real_data["records"])),
            (
                "부산 점포 합계",
                sum(len(v) for v in stores.values()),
                context["busan_store_total"],
            ),
        ]
        for name, value, expected in rows:
            print(f"{name}\t{value:,}\t{expected:,}")
        wrong = [name for name, value, expected in rows if value != expected]
        if wrong:
            raise SystemExit("가상 자료 검산 실패: " + ", ".join(wrong))

    # ---------- 쓰기 ----------
    def write_spot(self) -> dict:
        """'이 자리 어때요?' 보행망·버스 정류장의 가상판을 쓴다. 보행망은 실제 그대로, 정류장은 경유 노선(수·목록)만 정류장끼리 바꿔 붙인다."""
        walk = (SPOT_DATA / "spot-walk.bin").read_bytes()
        stops = json.loads((SPOT_DATA / "spot-stops.json").read_text(encoding="utf-8"))
        rows = stops["stops"]  # [x, y, 이름, 노선 수, 보행망 노드, 붙는 거리, 경유 노선 번호 목록, 정류소 구분]
        real = [(r[3], r[6]) for r in rows]
        routes = list(real)
        random.Random(SPOT_SEED).shuffle(routes)
        for r, (count, ids) in zip(rows, routes):
            r[3], r[6] = count, ids
        same = sum(a[0] == b[0] for a, b in zip(real, routes))
        print(f"'이 자리 어때요?' 정류장 {len(rows):,}곳 노선을 섞음 · 노선 수가 우연히 실제와 같은 정류장 {same:,}곳")
        stops["meta"]["sample"] = True
        stops["meta"]["note"] = "가상 자료: 보행망 모양·정류장 위치와 이름은 실제, 정류장별 노선 수는 정류장끼리 바꿔 붙인 값"
        (self.out / "spot-walk.bin").write_bytes(walk)
        (self.out / "spot-stops.json").write_text(json.dumps(stops, ensure_ascii=False, separators=(",", ":")), "utf-8")
        sizes = {name: (self.out / name).stat().st_size for name in SPOT_FILES}
        sizes.update(self.write_spot_extras())
        return sizes

    def write_spot_extras(self) -> dict:
        """계단(실제 그대로)과 역 이용객(가짜 값). 입력이 없으면 그 파일을 쓰지 않는다(화면은 그 줄을 뺀다)."""
        sizes, dump_ = {}, lambda v: json.dumps(v, ensure_ascii=False, separators=(",", ":"))
        stairs_in = SPOT_DATA / "spot-stairs.json"
        if stairs_in.is_file():
            stairs = json.loads(stairs_in.read_text(encoding="utf-8"))
            stairs["meta"]["sample"] = True
            # 가상 자료 폴더에 있어도 계단 위치는 실제 값이다. 출처를 맨 앞에 밝힌다.
            stairs["meta"] = {"attribution": "국토지리정보원 연속수치지형도(브이월드), CC BY · 계단 위치는 실제 값", **{k: v for k, v in stairs["meta"].items() if k != "attribution"}}
            stairs["meta"]["note"] = "가상 자료 폴더에 실제 계단 위치를 그대로 둠(CC BY). " + stairs["meta"]["note"]
            (self.out / "spot-stairs.json").write_text(dump_(stairs), "utf-8")
            sizes["spot-stairs.json"] = (self.out / "spot-stairs.json").stat().st_size
        transit_in = self.source / "transit_context.json"
        if transit_in.is_file():
            transit = json.loads(transit_in.read_text(encoding="utf-8"))
            exits = json.loads((self.out / "commercial_context.json").read_text(encoding="utf-8"))["exits"]
            keys = [station_key(name, lat) for _, lat, name in exits]
            stations, unmatched = ridership(keys, transit)
            got = [k for k, v in stations.items() if "daily" in v]
            real = [(stations[k]["board"], stations[k]["alight"]) for k in got]
            rng = random.Random(SPOT_SEED + 1)
            fake = list(real)
            rng.shuffle(fake)
            for k, (b, a) in zip(got, fake):
                f = math.exp(rng.uniform(math.log(0.6), math.log(1.6)))
                st = stations[k]
                st["board"], st["alight"] = round(b * f), round(a * f)
                st["daily"] = st["board"] + st["alight"]
            tm = transit["meta"]
            payload = {
                "meta": {
                    "sample": True,
                    "note": "가상 자료: 역 이름 맞추기는 실제와 같고, 하루 승하차 값은 역끼리 바꿔 붙이고 임의 배율을 곱한 값",
                    "source": f"공공데이터포털 3057229 도시철도 역번호별 게이트 승차·하차 {tm['unit']}(data/manifest.csv 제공처 표기: 부산교통공사) {tm['source_url']}",
                    "period": tm["period"].replace("/", "~"),
                    "definition": tm["definition"],
                    "transfer_note": tm["transfer_note"],
                },
                "exit_station": keys,
                "stations": stations,
            }
            (self.out / "spot-stations.json").write_text(dump_(payload), "utf-8")
            sizes["spot-stations.json"] = (self.out / "spot-stations.json").stat().st_size
            print(f"'이 자리 어때요?' 역 이용객(가상): 출입구 {len(keys)}개 · 역 {len(stations)}곳 · 값 섞은 역 {len(got)}곳 · 이름 안 맞음 {unmatched}")
        return sizes

    def write(self, data, hot_data, features, context, stores, districts) -> dict:
        if self.out.exists():
            shutil.rmtree(self.out)
        compact = lambda value: json.dumps(
            value, ensure_ascii=False, separators=(",", ":")
        )  # noqa: E731
        sizes = {
            "commercial-data.js": dump(
                self.out / "commercial-data.js",
                data,
                "window.COMMERCIAL_DATA=",
                ";\nwindow.HOTPLACE_DATA=" + compact(hot_data) + ";\n",
            ),
            "commercial-boundaries.js": dump(
                self.out / "commercial-boundaries.js",
                {"type": "FeatureCollection", "features": features},
                "window.COMMERCIAL_BOUNDARIES=",
                ";\nwindow.HOTPLACE_BOUNDARIES="
                + compact(context["hotplaces"]["boundaries"])
                + ";\nwindow.DISTRICT_BOUNDARIES="
                + compact(districts)
                + ";\n",
            ),
            "commercial_context.json": dump(
                self.out / "commercial_context.json", context
            ),
        }
        shutil.copy(self.real.path("evidence.json"), self.out / "evidence.json")
        sizes["evidence.json"] = (self.out / "evidence.json").stat().st_size
        sizes["stores/*.json"] = sum(
            dump(
                self.out / "stores" / f"{code}.json",
                {
                    "area_id": code,
                    "period": "2026-06",
                    "fields": [
                        "name",
                        "branch",
                        "industry_code",
                        "lon",
                        "lat",
                        "address",
                    ],
                    "rows": rows,
                },
            )
            for code, rows in stores.items()
        )
        return sizes


if __name__ == "__main__":
    SampleDataBuilder().build()
