"""소상공인365 "주요상권(발달상권)" 55곳을 행정동에 붙이고, 주요상권 화면과 동네 정보 패널이 쓸 자료로 만든다.

쓰는 법 (ScreenDataBuilder 안에서):

    loader = HotplaceLoader()                         # 원본 폴더는 data/sbiz365. 다른 폴더를 주면 그 폴더를 읽는다
    hot = loader.load(features)                       # features: 행정동 경계 Feature 목록
    context["hotplaces"] = hot                        # 동네 정보 패널·상권 정보 패널용
    loader.page_data(hot, records, areas, metrics, …) # 주요상권 화면의 지표·목록용 (window.HOTPLACE_DATA)

인자
    boundary_features  행정동 경계 Feature 목록(경위도). 동네 코드(10자리)는
                       properties["id"] 또는 properties["동네 코드"] 에서 읽는다.
                       None 이면 data/boundary/processed/부산_행정동_경계.geojson 을 직접 읽는다.

반환 (dict. 화면 코드 frontend/js 의 정보 패널이 이 이름을 그대로 쓴다)
    {"meta": {"source", "collected_at", "period": {"기본", "유동인구", "업종"}, "count",
              "coverage", "note", "match", "boundary_note", "industry_note"},
     "metrics": [{"key", "label", "definition", "unit", "period", "note"} × 8],   # 원본 그대로
     "hours": [["05~09시", "firstHour"], … 6개], "days": [["월", "mon"], … 7개],
     "places": [{"id", "name", "address", "district", "dong_code"(원본 대표 행정동 8자리), "lon", "lat",
                 "values": {8개}, "display": {8개},
                 "total", "counts": {업종 코드: 점포 수},      # 상권 경계 안 점포(상가정보 공간 집계). 원본 그대로
                 "population": {…},                             # 대표 행정동 전체 주민등록 인구. 원본 그대로
                 "store_dongs": ["2638058000", …],              # 조금이라도 걸친 동(점포 위치를 읽을 동)
                 "floating": {"day_avg", "hours": [6개 %], "days": [7개 %],
                              "weekday", "weekend", "period"} 또는 None,
                 "industries": [{"code", "name", "shops": n|None, "sales": n|None, "period"} …],  # 업소 수 큰 순
                 "dongs": [{"id": "2638058000", "share": 82.5, "main": True}, …]}],       # 겹친 비율 큰 순
     "by_dong": {"2638058000": ["10177", …]},   # 동네 코드 → 걸친 상권 id (주된 동인 것 먼저)
     "boundaries": FeatureCollection (properties: id, name. 좌표 소수 6자리),
     "industries": [{"code", "name"} × 15],        # 소상공인365 업종별 업소·매출이 있는 업종
     "store_industries": {업종 코드: 이름},        # counts 에 나오는 상가정보 업종
     "transit": {"meta", "hours", "stations"},     # 도시철도 역번호별 승하차. 원본 그대로
     "evidence": [지표 정의·수집 방법 문서 11건]}  # 지원·교육 공고 2건은 뺌

입력 (data/sbiz365/. capstone/prototype 에서 복사한 소상공인365 화면 표시값)
    commercial-data.js          55곳 × 지표 8개 (2026.06, 세대수·주거인구는 2026.01)
    commercial-boundaries.js    55곳 경계 (화면 복원 경계, 측량용 아님)
    floating-population.json    유동인구 일 평균·시간대 6구간·요일 비중 (2026.07)
    industry-snapshot.json      업종 15개의 업소 수·매출 (2026.07)
    store-counts.json           상권 경계 안 업종별 점포 수(2026.06)와 대표 행정동 주민등록 인구(2026.08)
    transit_context.json        도시철도 역번호별 승하차 월별·시간대별 일 평균 (2026.01~08)
    evidence.json               지표 정의·수집 방법 문서

주의
    - 대회 출품 서비스 전용 자료다. 외부 배포하지 않는다.
    - 상권은 행정동보다 작은 구역이다. 여기서는 "어느 동에 걸쳐 있는가"만 계산하고
      상권 값을 행정동 값으로 나누거나 합치지 않는다.
    - 업종 표에서 업소·매출이 모두 비어 있는 줄(지도에 표시되지 않은 업종)은 뺀다. 0으로 바꾸지 않는다.

직접 실행하면 검산 표를 찍는다.
    .venv/bin/python -m backend.build.hotplaces
"""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

from pyproj import Transformer
from shapely.geometry import mapping, shape
from shapely.ops import transform

from ..paths import DATA

SOURCE = DATA / "sbiz365"
BOUNDARY = DATA / "boundary" / "processed" / "부산_행정동_경계.geojson"

NOTE = "소상공인365 화면 표시값 · 교내 캡스톤 확인용 · 외부 배포 없음"
MIN_SHARE = 10.0  # 상권 넓이의 몇 % 이상이 걸쳐야 그 동에 붙이는가
HOURS = [
    ["05~09시", "firstHour"],
    ["09~12시", "secondHour"],
    ["12~14시", "thirdHour"],
    ["14~18시", "fourthHour"],
    ["18~23시", "fifthHour"],
    ["23~05시", "sixthHour"],
]
DAYS = [
    ["월", "mon"],
    ["화", "tues"],
    ["수", "wed"],
    ["목", "thur"],
    ["금", "fri"],
    ["토", "sat"],
    ["일", "sun"],
]
METRIC_FIELDS = ["key", "label", "definition", "unit", "period", "note"]


def read_js(path: Path):
    """window.이름={…} 꼴의 파일에서 값만 읽는다."""
    text = path.read_text(encoding="utf-8")
    return json.loads(text[text.index("{") : text.rindex("}") + 1])


def dot(period: str) -> str:
    return period.replace("-", ".")


def whole(value):
    """8.0 → 8. 빈 값은 그대로 둔다."""
    if value is None:
        return None
    return int(value) if float(value).is_integer() else value


# 주요상권 화면에 덧붙이는 상권 경계 안의 값. 행정동 값과 같은 규칙으로 상권 경계 안에서만 낸다
# (screen_data_builder.place_values). 값을 주지 않으면(page_data 의 place_values=None) 빈칸이다.
# (지표 key, 이름, 정의, 같은 규칙의 행정동 지표 key, 단위, 기준, 설명)
PLACE_VALUES = [
    ("walk_slope", "보행로 경사", "상권 안 보행로 평균 경사", "walk_slope", None, None,
     "상권 경계 안 보행로 구간의 평균 경사(길이가중, 등산로·임도 제외). OSM 보행망에 5m 높이 지도를 겹쳐 계산한 값"),
    ("station", "역까지 거리", "상권 안 음식·주점 가게에서 역까지 보행거리 평균", "station", None, None,
     "상권 경계 안 음식·주점 가게마다 가장 가까운 지하철·경전철·동해선 출입구까지 보행망을 따라 잰 거리의 평균. 경계 안 가게가 적으면 값이 크게 흔들립니다"),
    ("access", "접근성 점수", "상권 안 음식·주점 가게 기준 접근성 점수(경사 반영 · 임시 식)", "access", "점", "2026.07~09",
     "역까지 걷는 시간·버스·공영 주차면을 합친 임시 점수(0~100). 상권 안 가게 평균을 부산 행정동 206곳의 분포에 놓아 매겨 행정동 점수와 같은 눈금입니다. 오르막 환산은 성인 남성 걷기 기준으로 정했고, 요소 비중은 아직 임시값입니다"),
]
# 주요상권 화면에 덧붙이는 "걸친 동네 값". 상권 안 값이 자료에 없어 상권이 가장 넓게 걸친 행정동(주된 동)의 값을 그대로 옮긴다.
# (지표 key, 이름, 정의, 행정동 지표 key 또는 None, 단위, 기준)
DONG_VALUES = [
    ("dong_visit", "방문인구", "주된 행정동의 하루 평균 방문인구", None, "명", None),
]
DONG_NOTE = "상권 값이 아닙니다. 상권이 가장 넓게 걸친 행정동(주된 동) 전체의 값입니다."
PLACE_LIMITATIONS = [  # prototype commercial-core.js 의 리포트 주의 문구 그대로
    "업종별 분석이 아닌 업종 미선택 상태의 지도 통계입니다.",
    "월 평균 매출의 평균 분모는 미확인입니다. 상권 총매출이나 점포당 매출로 단정하지 않습니다.",
    "세대수·주거인구는 2026.01, 다른 지표는 2026.06 기준입니다.",
    "소득·소비의 금액 집계 기간 및 공간 집계 단위는 미확인입니다.",
    "상권의 면적과 업종 구성이 달라 규모 차이가 순위에 영향을 줄 수 있습니다.",
    "한 시점의 통계로 성장률·인과관계·창업 수익성을 판단하지 않습니다.",
    "출처와 집계 조건을 보존한 교내 탐색용 자료이며, 예측 모델의 과거 입력으로 사용하지 않습니다.",
]


class HotplaceLoader:
    """소상공인365 주요상권 원본(폴더 하나)을 읽어 화면 자료로 만든다.

    source    원본 7개 파일이 든 폴더. 가상 자료를 만들 때는 가짜 원본 폴더를 준다.
    boundary  행정동 경계 파일. load() 에 경계를 직접 주면 읽지 않는다.
    """

    def __init__(self, source: Path = SOURCE, boundary: Path = BOUNDARY):
        self.source, self.boundary = Path(source), Path(boundary)

    def dong_shapes(self, boundary_features):
        """동네 코드 → 미터 좌표 도형."""
        if boundary_features is None:
            boundary_features = json.loads(self.boundary.read_text(encoding="utf-8"))["features"]
        to_meter = Transformer.from_crs(4326, 5179, always_xy=True).transform
        out = {}
        for f in boundary_features:
            p = f["properties"]
            code = str(p.get("id") or p["동네 코드"])
            geom = transform(to_meter, shape(f["geometry"]))
            out[code] = geom if geom.is_valid else geom.buffer(0)
        return out, to_meter

    def load_floating(self):
        raw = json.loads((self.source / "floating-population.json").read_text(encoding="utf-8"))
        # 원본의 구간 순서·시각이 여기 적은 것과 같은지 확인한다.
        assert [v.replace("-", "~") + "시" for v in raw["hours"].values()] == [
            h[0] for h in HOURS
        ]
        out = {}
        for r in raw["records"]:
            p = r.get("population") or {}
            if p.get("dayAvg") is None:
                continue
            out[r["area_id"]] = {
                "day_avg": whole(p["dayAvg"]),
                "hours": [p.get(key) for _, key in HOURS],
                "days": [p.get(key) for _, key in DAYS],
                "weekday": p.get("day"),  # 월~금 비중의 합과 같다(검산함)
                "weekend": p.get("weekend"),
                "period": dot(r["period"]),
            }
        return out

    def load_industries(self):
        raw = json.loads((self.source / "industry-snapshot.json").read_text(encoding="utf-8"))
        out: dict[str, list] = {}
        for r in raw["records"]:
            shops, sales = whole(r["shops"]["value"]), whole(r["sales"]["value"])
            if shops is None and sales is None:
                continue
            out.setdefault(r["area_id"], []).append(
                {
                    "code": r["industry_code"],
                    "name": r["industry_name"],
                    "shops": shops,
                    "sales": sales,
                    "period": dot(r["period"]),
                }
            )
        for rows in out.values():
            rows.sort(key=lambda x: (x["shops"] is None, -(x["shops"] or 0), x["name"]))
        names = sorted({(r["industry_name"], r["industry_code"]) for r in raw["records"]})
        return out, raw.get("missing_policy", ""), [{"code": c, "name": n} for n, c in names]

    def load_store_counts(self):
        """상권 경계 안 점포 수와 대표 행정동 인구. prototype 이 집계해 둔 값을 그대로 읽는다."""
        raw = json.loads((self.source / "store-counts.json").read_text(encoding="utf-8"))
        names = {i["code"]: i["name"] for i in raw["industries"]}
        return {a["id"]: a for a in raw["areas"]}, names, raw["meta"]

    def load_definitions(self):
        raw = json.loads((self.source / "evidence.json").read_text(encoding="utf-8"))
        keep = ["id", "kind", "title", "url", "excerpt", "text"]
        return [
            {k: d[k] for k in keep if k in d}
            for d in raw["documents"]
            if d["kind"] != "support"
        ]

    def load(self, boundary_features=None) -> dict:
        """원본 7개 파일을 읽어 주요상권 55곳을 행정동에 붙인 자료를 만든다(머리말의 "반환" 참고)."""
        data = read_js(self.source / "commercial-data.js")
        bounds = read_js(self.source / "commercial-boundaries.js")
        dongs, to_meter = self.dong_shapes(boundary_features)
        floating = self.load_floating()
        industries, missing_policy, industry_list = self.load_industries()
        counts, store_names, store_meta = self.load_store_counts()
        transit = json.loads((self.source / "transit_context.json").read_text(encoding="utf-8"))
        shapes = {f["properties"]["id"]: f for f in bounds["features"]}

        places, features, by_dong = [], [], {}
        for r in data["records"]:
            f = shapes[r["id"]]
            geom = transform(to_meter, shape(f["geometry"]))
            if not geom.is_valid:
                geom = geom.buffer(0)
            shares = []
            for code, dong in dongs.items():
                if not geom.intersects(dong):
                    continue
                share = geom.intersection(dong).area / geom.area * 100
                if share > 0:
                    shares.append((share, code))
            shares.sort(reverse=True)
            # 가장 많이 걸친 동은 10%에 못 미쳐도 붙인다(어느 동에도 안 붙는 상권이 없게).
            kept = [(s, c) for i, (s, c) in enumerate(shares) if i == 0 or s >= MIN_SHARE]
            linked = [
                {"id": c, "share": round(s, 1), "main": i == 0}
                for i, (s, c) in enumerate(kept)
            ]
            for d in linked:
                by_dong.setdefault(d["id"], []).append(
                    (not d["main"], -d["share"], r["id"])
                )
            places.append(
                {
                    "id": r["id"],
                    "name": r["name"],
                    "address": r["address"],
                    "district": r["district"],
                    "dong_code": r["dong_code"],
                    "lon": round(r["lon"], 6),
                    "lat": round(r["lat"], 6),
                    "values": r["values"],
                    "display": r["display"],
                    "floating": floating.get(r["id"]),
                    "industries": industries.get(r["id"], []),
                    "dongs": linked,
                    "total": counts[r["id"]]["total"],
                    "counts": counts[r["id"]]["counts"],
                    "population": counts[r["id"]]["population"],
                    "store_dongs": [c for _, c in shares],
                }
            )
            features.append(
                {
                    "type": "Feature",
                    "properties": {"id": r["id"], "name": r["name"]},
                    "geometry": json.loads(
                        json.dumps(mapping(shape(f["geometry"]))),
                        parse_float=lambda x: round(float(x), 6),
                    ),
                }
            )

        meta = data["meta"]
        return {
            "meta": {
                "source": meta["source"],
                "collected_at": meta["collected_at"],
                "period": {"기본": "2026.06", "유동인구": "2026.07", "업종": "2026.07"},
                "count": len(places),
                "coverage": meta["coverage"],
                "note": NOTE,
                "match": f"상권 넓이의 {MIN_SHARE:.0f}% 이상이 걸친 행정동에 붙임",
                "boundary_note": bounds["features"][0]["properties"]["precision"],
                "industry_note": missing_policy,
                # 첫 문장은 prototype industry_context.json 의 notes 에 적힌 문구다.
                "industry_caution": "매출 평균의 분모 미확인. 총매출이나 점포당 매출로 단정하지 않음. "
                f"{missing_policy}. 유동인구 등 나머지 지표는 지역 공통 값이며 고른 업종의 고객 수가 아님.",
                "store_source": store_meta["store_source"],
                "store_period": dot(store_meta["store_period"]),
                "store_limitations": store_meta["limitations"],
                "population_source": store_meta["population_source"],
                "population_period": dot(store_meta["population_period"]),
            },
            "metrics": [{k: m[k] for k in METRIC_FIELDS} for m in data["metrics"]],
            "hours": HOURS,
            "days": DAYS,
            "places": places,
            "by_dong": {
                code: [x[2] for x in sorted(rows)] for code, rows in sorted(by_dong.items())
            },
            "boundaries": {"type": "FeatureCollection", "features": features},
            "industries": industry_list,
            "store_industries": store_names,
            "transit": transit,
            "evidence": self.load_definitions(),
        }

    def page_data(self, hot, dong_records, dong_areas, dong_metrics, living_period, credits, place_values=None):
        """주요상권 화면의 지표·목록 자료(window.HOTPLACE_DATA).

        원본 지표 8개 뒤에 상권 경계 안 값 3개(PLACE_VALUES)와 걸친 동네 값 1개(DONG_VALUES)를 붙인다.
        place_values: 상권 id → {walk_slope, station, access, stores}. 없으면 상권 경계 안 값은 빈칸.
        """
        record_of = {r["id"]: r for r in dong_records}
        area_of = {a["id"]: a for a in dong_areas}
        metric_of = {m["key"]: m for m in dong_metrics}
        place_values = place_values or {}
        metrics = [dict(m, source=hot["meta"]["source"], source_label="소상공인365") for m in hot["metrics"]]
        for key, label, definition, dong_key, unit, period, note in PLACE_VALUES:
            base = metric_of[dong_key]
            metrics.append(
                {
                    "key": key,
                    "label": label,
                    "definition": definition,
                    "unit": unit or base["unit"],
                    "period": period or base["period"],
                    "update_cycle": "-",
                    "note": note + ".",
                    "source_label": base["source_label"],
                    "source": base.get("source", ""),
                }
            )
        for key, label, definition, dong_key, unit, period in DONG_VALUES:
            base = metric_of.get(dong_key, {})
            if key == "dong_visit":
                note = "통신사 기지국 신호로 센 값. 그 동에 살지도 일하지도 않는데 그 시간에 있는 사람 수이며 가게 손님 수가 아닙니다. 소상공인365 유동인구와 다른 자료라 합치거나 비율을 내지 않습니다."
                source_label = "부산광역시 빅데이터 혁신플랫폼 생활인구"
                period = living_period
            else:
                note = base["note"]
                source_label = base["source_label"]
            metrics.append(
                {
                    "key": key,
                    "label": label,
                    "definition": definition,
                    "unit": unit or base["unit"],
                    "period": period or base["period"],
                    "update_cycle": "-",
                    "note": f"{DONG_NOTE} {note}",
                    "source_label": source_label,
                    "source": base.get("source", ""),
                    "group": "dong",
                }
            )
        units = {m["key"]: m["unit"] for m in metrics}
        records = []
        for p in hot["places"]:
            main = next(d for d in p["dongs"] if d["main"])
            dong, area = record_of[main["id"]], area_of[main["id"]]
            inside = place_values.get(p["id"]) or {}
            extra = {
                **{v[0]: inside.get(v[0]) for v in PLACE_VALUES},
                "dong_visit": (area.get("living") or {}).get("visit_avg"),
            }
            records.append(
                {
                    "id": p["id"],
                    "name": p["name"],
                    "lon": p["lon"],
                    "lat": p["lat"],
                    "address": p["address"],
                    "district": p["district"],
                    "dong_code": p["dong_code"],
                    "category": "발달상권",
                    "main_dong": {"id": main["id"], "name": dong["name"], "share": main["share"]},
                    # 상권 경계 안 음식·주점 가게 수(역까지 거리·접근성 점수를 낸 가게)
                    "food_stores": inside.get("stores"),
                    "values": {**p["values"], **extra},
                    "display": {
                        **p["display"],
                        **{k: "자료 없음" if v is None else f"{v:,}{units[k]}" for k, v in extra.items()},
                    },
                }
            )
        place_keys = [v[0] for v in PLACE_VALUES]
        extra_keys = [v[0] for v in DONG_VALUES]
        meta = hot["meta"]
        return {
            "meta": {
                "unit": "hotplace",
                "brand": "경사도 기반 부산 상권분석",
                "source": meta["source"],
                "source_label": "소상공인365",
                "collected_at": meta["collected_at"],
                "category": "발달상권",
                "industry": "전체 업종 · 소상공인365",
                "count": len(records),
                "coverage": meta["coverage"],
                "location": "기둥은 소상공인365 지도 마커의 대표 좌표에 놓음. 경계는 화면 복원 자료이며 측량용이 아님",
                "purpose": NOTE + ".",
                "report_title": "부산 발달상권 비교 리포트",
                "method": f"순위는 수집한 부산 발달상권 {len(records)}곳 내 내림차순 공동순위(1, 1, 3). 필터와 무관한 고정 비교 집단.",
                "limitations": PLACE_LIMITATIONS
                + [
                    "보행로 경사·역까지 거리·접근성 점수는 상권 경계 안의 값입니다. 역까지 거리·접근성 점수는 경계 안 음식·주점 가게 기준이라 가게가 적은 상권은 값이 크게 흔들립니다.",
                    "‘걸친 동네 값’(방문인구)은 상권 값이 아니라 상권이 가장 넓게 걸친 행정동 전체의 값입니다. 방문인구 자료는 행정동보다 작은 단위가 없습니다.",
                    "방문인구(통신사 기지국 신호 · 행정동)와 소상공인365 유동인구(상권)는 다른 자료입니다. 합치거나 비율을 내지 않습니다.",
                    "접근성 점수는 임시 식입니다. 오르막 환산(10m를 1분)은 성인 남성 걷기 기준으로 정했고, 요소 비중은 아직 임시값입니다.",
                    NOTE + ".",
                ],
                "credits": [
                    {"name": "주요상권 지표·경계·유동인구·업종", "text": "소상공인시장진흥공단 소상공인365 화면 표시값을 팀이 모은 것. " + NOTE},
                    {"name": "도시철도 승하차", "text": "부산교통공사 역번호별 승하차(공공데이터포털)"},
                    *credits,
                ],
                "radar_keys": ["sales", "shops", "floating", "workers", "residents"],
                "compare_keys": ["sales", "shops", "floating", "workers", "residents", *place_keys],
                "compare_extra": {"title": "걸친 동네 값", "keys": extra_keys, "note": DONG_NOTE},
                # 상권 경계 안 묶음은 주의 문구를 비워 둔다: 리포트가 주요상권 묶음의 주의 문구 뒤에 '주된 동 값끼리 비교'를 덧붙인다
                "report_groups": [
                    {"title": "길·접근 · 상권 경계 안", "keys": place_keys, "note": ""},
                    {"title": "걸친 동네 값 · 주된 행정동", "keys": extra_keys, "note": DONG_NOTE},
                ],
            },
            "metrics": metrics,
            "records": records,
        }

    def check(self, result, boundary_features=None):
        """검산 표. 값이 무엇을 세는지 원본 숫자로 다시 맞춰 본다."""
        data = read_js(self.source / "commercial-data.js")
        raw_dong = {r["id"]: r["dong_code"] for r in data["records"]}
        if boundary_features is None:
            boundary_features = json.loads(self.boundary.read_text(encoding="utf-8"))["features"]
        names = {}
        for f in boundary_features:
            p = f["properties"]
            names[str(p.get("id") or p["동네 코드"])] = p.get("동네") or p.get("name")
        places = result["places"]
        print(f"상권 수: {len(places)} (원본 meta.count {data['meta']['count']})")
        print(f"상권이 하나라도 붙은 동: {len(result['by_dong'])} / {len(names)}")
        spread = Counter(len(v) for v in result["by_dong"].values())
        print("동마다 붙은 상권 수 분포:", dict(sorted(spread.items())))
        most = sorted(result["by_dong"].items(), key=lambda x: -len(x[1]))[:5]
        by_id = {p["id"]: p for p in places}
        for code, ids in most:
            print(
                f"  {names[code]} {len(ids)}곳:", ", ".join(by_id[i]["name"] for i in ids)
            )
        print(
            "상권마다 붙은 동 수 분포:",
            dict(sorted(Counter(len(p["dongs"]) for p in places).items())),
        )
        low = [
            (p["name"], p["dongs"][0]["share"])
            for p in places
            if sum(d["share"] for d in p["dongs"]) < 90
        ]
        print("붙인 동의 겹친 비율 합이 90% 미만인 상권(나머지는 10% 미만 조각):", low)

        print("\n원본 대표 행정동(8자리)과 주된 동이 다른 상권:")
        differ = 0
        for p in places:
            main = p["dongs"][0]
            if main["id"][:8] != raw_dong[p["id"]]:
                differ += 1
                raw_name = next(
                    (n for c, n in names.items() if c[:8] == raw_dong[p["id"]]),
                    "경계 파일에 없는 코드",
                )
                raw_share = next(
                    (d["share"] for d in p["dongs"] if d["id"][:8] == raw_dong[p["id"]]),
                    None,
                )
                print(
                    f"  {p['id']} {p['name']}: 원본 {raw_dong[p['id']]} {raw_name}"
                    f"(겹침 {raw_share if raw_share is not None else '10% 미만'}%) → 주된 동 {main['id']} {names[main['id']]}({main['share']}%)"
                )
        print(f"  합계 {differ}곳")

        print("\n값 예시:")
        for word in ("서면역", "남포역", "해운대구"):
            p = next((x for x in places if word in x["name"] + x["address"]), None)
            if not p:
                print(f"  이름·주소에 {word!r} 가 든 상권 없음")
                continue
            fl = p["floating"]
            print(f"  [{p['id']}] {p['name']} · {p['address']}")
            print(
                "    걸친 동:",
                ", ".join(
                    f"{names[d['id']]} {d['share']}%" + ("(주된 동)" if d["main"] else "")
                    for d in p["dongs"]
                ),
            )
            print("    지표:", p["display"])
            if fl:
                print(
                    f"    유동인구({fl['period']}): 일 평균 {fl['day_avg']:,}명 · 시간대 {fl['hours']} 합 {sum(fl['hours']):.1f}"
                )
                print(
                    f"      요일 {fl['days']} 합 {sum(fl['days']):.1f} · 주중 {fl['weekday']} (월~금 합 {sum(fl['days'][:5]):.1f}) · 주말 {fl['weekend']} (토·일 합 {sum(fl['days'][5:]):.1f})"
                )
            print(
                "    업종(업소 큰 순 5개):",
                [(i["name"], i["shops"], i["sales"]) for i in p["industries"][:5]],
                f"· 전체 {len(p['industries'])}줄",
            )

        none_values = Counter(
            k for p in places for k, v in p["values"].items() if v is None
        )
        zero_values = Counter(k for p in places for k, v in p["values"].items() if v == 0)
        print(
            "\n지표 8개 중 값이 없는(None) 칸:",
            sum(none_values.values()),
            dict(none_values),
        )
        print(
            "값이 0인 칸(원문 표시값. 누락과 구분):",
            sum(zero_values.values()),
            dict(zero_values),
        )
        print("유동인구 자료가 없는 상권:", sum(p["floating"] is None for p in places))
        off = [
            p["name"]
            for p in places
            if p["floating"]
            and abs(sum(p["floating"]["days"][:5]) - p["floating"]["weekday"]) > 0.25
        ]
        print("주중 비중이 월~금 합과 0.25%p 넘게 다른 상권:", off)
        rows = [i for p in places for i in p["industries"]]
        print(
            f"업종 줄: {len(rows)} (원본 825줄 중 업소·매출이 모두 빈 줄 제외) · 업소 없음 {sum(i['shops'] is None for i in rows)}"
            f" · 매출 없음 {sum(i['sales'] is None for i in rows)} · 업종 줄이 하나도 없는 상권 {sum(not p['industries'] for p in places)}"
        )
        text = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
        print(
            f"\n결과 크기: {len(text.encode('utf-8')) / 1024:.1f} KB (경계 {len(json.dumps(result['boundaries'], separators=(',', ':'))) / 1024:.1f} KB)"
        )
        return text


if __name__ == "__main__":
    loader = HotplaceLoader()
    loader.check(loader.load())
