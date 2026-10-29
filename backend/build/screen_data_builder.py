"""행정동 206개 자료와 소상공인365 주요상권 55곳 → 웹 화면 자료.

실행: .venv/bin/python -m backend.build
입력: data/boundary/processed, data/interim/terrain, data/interim/access,
      data/population/processed, data/store/processed, data/processed/상권분석_데이터.csv
      data/raw/walk_access/15097972_…연령별 주민등록 인구수….csv (없으면 연령 구조만 비움)
      data/raw/living_pop_bdip/일별 행정동 시간 생활인구 월별 일평균.xlsx (없으면 생활인구만 비움)
      data/subway/processed/부산_지하철_출입구_보완.csv
      data/store/processed/음식주점_가게별_접근성.csv, data/osm/processed/부산_보행망_구간.gpkg
        (주요상권 경계 안 보행로 경사·역까지 거리·접근성 점수. place_access.py)
출력: data/processed/web/  (git 제외)
      commercial-data.js        지도·목록·비교가 읽는 지표. 행정동(COMMERCIAL_DATA)과 주요상권(HOTPLACE_DATA)
      commercial-boundaries.js  행정동 경계(COMMERCIAL_BOUNDARIES)와 주요상권 경계(HOTPLACE_BOUNDARIES)
      commercial_context.json   업종별 점포 수, 인구 구조, 지형·접근 상세, 월별 추이,
                                시간대별 생활인구, 지하철 출입구 위치,
                                주요상권 상세(hotplaces: 업종·유동인구·주변 인구·도시철도 승하차·걸친 동)
      evidence.json             지표 정의·자료 출처 (질문 창의 "정의" 조회용)
      stores/<동네 코드>.json    동네별 점포 위치
경사는 원자료에서 비율(0.05)로 저장돼 있고, 화면에는 %(5.0)로 바꿔 넣는다.
"""

from __future__ import annotations

import json
import re
import shutil
from pathlib import Path

import numpy as np
import pandas as pd
from shapely.geometry import mapping, shape
from shapely.ops import unary_union

from ..paths import DATA, REAL_DATA
from .hotplaces import HotplaceLoader
from .place_access import PlaceAccess

D = DATA

BOUNDARY = D / "boundary" / "processed" / "부산_행정동_경계.geojson"
TERRAIN = D / "interim" / "terrain" / "행정동_지형.csv"
WALK = D / "interim" / "terrain" / "행정동_보행로경사.csv"
ACCESS = D / "interim" / "access" / "행정동_음식주점_접근성.csv"
POPULATION = D / "population" / "processed" / "행정동별_인구_월별.csv"
AGE = (
    D
    / "raw"
    / "walk_access"
    / "15097972_지역별(행정동) 성별 연령별 주민등록 인구수_20260831.csv"
)
STORES = D / "store" / "processed" / "부산_점포_정제.csv"
PANEL = D / "processed" / "상권분석_데이터.csv"
LIVING = D / "raw" / "living_pop_bdip" / "일별 행정동 시간 생활인구 월별 일평균.xlsx"
EXITS = D / "subway" / "processed" / "부산_지하철_출입구_보완.csv"

STORE_URL = "https://www.data.go.kr/data/15083033/fileData.do"
POP_URL = "https://jumin.mois.go.kr"
SALES_URL = "https://data.busan.go.kr/bdip/opendata/detail.do?publicdatapk=PD_CS00004"
OSM_URL = "https://download.geofabrik.de/asia/south-korea.html"
DEM_URL = "https://www.vworld.kr/dtmk/dtmk_ntads_s002.do?svcCde=MK&dsId=30185"
BOUNDARY_URL = "https://github.com/vuski/admdongkor/tree/master/ver20260701"
LIVING_URL = "https://data.busan.go.kr/bdip/opendata/detail.do?publicdatapk=PD_LP00003"

# 생활인구는 이 12개월만 평균한다 (기준년월 값)
LIVING_MONTHS = [202507 + i for i in range(6)] + [202601 + i for i in range(6)]
LIVING_PERIOD = "2025.07~2026.06"
HOUSEHOLDS = (
    D / "population" / "raw" / "202601_202608_부산_주민등록인구및세대현황_월간.xlsx"
)
HOUSEHOLD_PERIOD = (
    "2026.08"  # 파일의 마지막 달. load_households 가 라벨로 다시 확인한다
)
LIVING_KINDS = {
    "visit": "평균방문인구수",
    "work": "평균직장인구수",
    "res": "평균주거인구수",
}
# 생활인구 값을 읽을 때 알아야 할 점. 경계 자료의 "구 동" 이름으로 찾는다
LIVING_NOTES = {
    "동구 초량6동": "2024-02 ~ 2025-08에만 저녁 방문인구가 약 4배였습니다. 이유는 확인하지 못했습니다.",
    "강서구 강동동": "주거인구와 방문인구가 기간 중 크게 늘었습니다(신도시 입주로 추정).",
    "영도구 영선1동": "2026-05 한 달만 방문인구가 크게 튀었습니다. 이유는 확인하지 못했습니다.",
    "동래구 사직2동": "4~9월 저녁 방문인구가 겨울의 약 2배입니다(야구장 시즌으로 추정).",
    "연제구 거제4동": "2026년 방문인구가 2023년의 약 1.9배입니다. 이유는 확인하지 못했습니다.",
    "사상구 덕포1동": "2026년 방문인구가 2023년의 약 1.6배입니다. 이유는 확인하지 못했습니다.",
    "북구 만덕3동": "2026년 방문인구가 2023년의 약 0.6배입니다. 이유는 확인하지 못했습니다.",
    "서구 남부민1동": "2026년 방문인구가 2023년의 약 0.7배입니다. 이유는 확인하지 못했습니다.",
    "해운대구 반여2동": "2026년 방문인구가 2023년의 약 0.7배입니다. 이유는 확인하지 못했습니다.",
    "연제구 거제2동": "여름 방문인구가 겨울의 약 1.35배입니다. 이유는 확인하지 못했습니다.",
    "사하구 다대1동": "여름 방문인구가 겨울의 약 1.37배입니다(해수욕장으로 추정).",
    "강서구 대저2동": "공항이 있어 가게 손님이 아닌 방문이 많이 섞입니다(추정).",
    "금정구 금성동": "금정산성이 있어 가게 손님이 아닌 방문이 많이 섞입니다(추정).",
}

# key, 짧은 이름, 정의, 단위, 기준, 설명, 자료 이름, 출처 주소
METRICS = [
    (
        "shops",
        "점포",
        "점포 수",
        "개",
        "2026.06",
        "소상공인시장진흥공단 상가(상권)정보의 점포 수. 업종을 고르면 그 업종 점포 수로 바뀜",
        "소상공인시장진흥공단 상가(상권)정보",
        STORE_URL,
    ),
    (
        "visit",
        "방문인구",
        "방문인구 하루 평균(24시간 평균)",
        "명",
        "2025.07~2026.06",
        "통신사 기지국 신호로 센 값. 그 동에 살지도 일하지도 않는데 그 시간에 있는 사람 수의 하루 평균. 가게 손님 수가 아님",
        "부산광역시 빅데이터 혁신플랫폼 생활인구",
        LIVING_URL,
    ),
    # 합계 금액은 인구와 거의 같이 움직여(실제 자료 206개 동 상관 0.957) 인구 많은 동을 다시 보여 줄 뿐이라,
    # 주민 1명당으로 나눠 동네 주민의 씀씀이를 견준다. 칸 이름(spending)은 질문 창·리포트가 쓰므로 그대로 둔다.
    (
        "spending",
        "1인당 소비",
        "주민 1명당 하루 소비 금액(11개 업종 합계 ÷ 주민등록 인구)",
        "원",
        "2026.07",
        "부산시 소비매출 자료(2026.07 월별 일평균)를 주민등록 인구(2026.08)로 나눈 값. 결제한 사람이 사는 동 기준처럼 움직이는 값이라 가게 매출로 쓰지 않음. 인구가 적은 상업지 동은 값이 크게 나올 수 있음",
        "부산광역시 빅데이터 혁신플랫폼",
        SALES_URL,
    ),
    (
        "households",
        "세대수",
        "주민등록 세대수",
        "세대",
        HOUSEHOLD_PERIOD,
        "행정안전부 주민등록 세대수(월말 기준)",
        "행정안전부 주민등록 인구 및 세대현황",
        POP_URL,
    ),
    (
        "workers",
        "직장인구",
        "낮(10~16시) 직장인구 평균",
        "명",
        LIVING_PERIOD,
        "통신사 기지국 신호로 센 값. 그 동이 일하는 곳(평일 9~18시에 30% 이상 머문 동)인 사람 수의 낮 시간 평균",
        "부산광역시 빅데이터 혁신플랫폼 생활인구",
        LIVING_URL,
    ),
    (
        "residents",
        "인구",
        "주민등록 인구",
        "명",
        "2026.08",
        "행정안전부 주민등록 인구(월말 기준)",
        "행정안전부 주민등록 인구",
        POP_URL,
    ),
    (
        "walk_slope",
        "보행로 경사",
        "동네 보행로 평균 경사",
        "%",
        "2026.09",
        "동네 안 보행로 구간의 평균 경사. OSM 보행망에 5m 높이 지도를 겹쳐 계산한 값",
        "보행망·높이 지도",
        OSM_URL,
    ),
    (
        "steep",
        "가파른 길",
        "경사 10% 넘는 보행로 비율",
        "%",
        "2026.09",
        "동네 보행로 길이 가운데 경사가 10%를 넘는 구간의 비율",
        "보행망·높이 지도",
        OSM_URL,
    ),
    (
        "slope",
        "동네 경사",
        "동네 평균 경사(땅 전체)",
        "%",
        "2025.08",
        "5m 높이 지도로 계산한 동네 땅 전체의 평균 경사. 산·임야도 포함",
        "국토지리정보원 연속수치지형도",
        DEM_URL,
    ),
    (
        "route_slope",
        "역까지 경사",
        "음식·주점 가게에서 역까지 경로 평균 경사",
        "%",
        "2026.09",
        "가게 → 가장 가까운 역 출입구 보행 경로의 평균 경사를 동네 평균으로 낸 값. 음식·주점 가게 기준",
        "보행망·높이 지도",
        OSM_URL,
    ),
    (
        "climb",
        "역까지 오르막",
        "역까지 경로에서 올라간 높이 평균",
        "m",
        "2026.09",
        "가게 → 역 방향 오르막을 모두 더한 높이의 동네 평균. 음식·주점 가게 기준",
        "보행망·높이 지도",
        OSM_URL,
    ),
    (
        "station",
        "역까지 거리",
        "음식·주점 가게에서 역까지 보행거리 평균",
        "m",
        "2026.09",
        "가장 가까운 지하철·경전철·동해선 출입구까지 보행망을 따라 잰 거리의 동네 평균",
        "보행망·지하철 출입구",
        OSM_URL,
    ),
    (
        "stops",
        "정류장",
        "가게 주변 버스 정류장 수 평균",
        "개",
        "2026.09",
        "가게에서 보행거리 400m 안 정류장 수의 동네 평균. 좌표 미확정 정류장 639개는 빠져 있음",
        "부산광역시 버스 정류소·BIMS",
        "https://www.data.go.kr/data/15084251/fileData.do",
    ),
    (
        "routes",
        "버스 노선",
        "가게 주변 버스 노선 수 평균",
        "개",
        "2026.09",
        "가게에서 보행거리 400m 안 정류장을 지나는 노선 수의 동네 평균",
        "부산광역시 BIMS",
        "https://www.data.go.kr/data/15092750/openapi.do",
    ),
    (
        "parking",
        "주차면",
        "가게 주변 공영 주차면 수 평균",
        "면",
        "2026.07",
        "가게에서 보행거리 400m 안 공영 주차장 주차면 수의 동네 평균. 구·군별 등록 편차가 큼",
        "전국주차장정보표준데이터",
        "https://www.data.go.kr/data/15012896/standard.do",
    ),
    (
        "access",
        "접근성 점수",
        "접근성 점수(임시 식, 경사 반영)",
        "점",
        "2026.09",
        "역까지 걷는 시간(오르막 10m당 1분 추가)·버스·공영 주차면을 부산 206개 동 안의 백분위로 바꿔 평균한 임시 점수. 오르막 환산은 성인 남성 걷기 기준으로 정했고 요소 비중은 아직 임시값",
        "보행망·버스·주차장",
        OSM_URL,
    ),
]

CREDITS = [
    (
        "행정동 경계",
        "본 데이터는 통계청 통계지리정보서비스(SGIS, https://sgis.kostat.go.kr)에서 공공누리 제1유형으로 개방한 행정동 경계를 가공한 것이며"
        "(가공: vuski/admdongkor, https://github.com/vuski/admdongkor), CC BY 4.0으로 배포됩니다.",
    ),
    ("높이·경사", "국토지리정보원 연속수치지형도(브이월드), CC BY"),
    ("보행망", "© OpenStreetMap contributors (ODbL)"),
    ("소비매출", "부산광역시 빅데이터 혁신플랫폼"),
    ("점포", "소상공인시장진흥공단 상가(상권)정보"),
    ("버스", "부산광역시(공공데이터포털·부산버스정보시스템)"),
    ("인구", "행정안전부 주민등록 인구"),
    ("주차장", "전국주차장정보표준데이터(공공데이터포털)"),
    (
        "생활인구",
        "부산광역시 빅데이터 혁신플랫폼 「일별 행정동 시간 생활인구 월별 일평균」",
    ),
    (
        "지하철 출입구",
        "© OpenStreetMap contributors (ODbL). 팀원이 OpenStreetMap에서 정리한 출입구 625개에 같은 지도에서 123개를 보탬",
    ),
]
# 접근성 점수(임시 식)에 쓰는 값
# 걷기 빠르기·오르막 환산은 성인 남성 기준으로 사용자가 정한 값이다. '이 자리 어때요?' 보행 거리
# (frontend/js/spot/SpotAnalyzer.js 의 WALK_SPEED_KMH·CLIMB_M_PER_MINUTE, spot_data.py 검산)도 같은 값을 쓴다. 바꾸면 같이 바꾼다.
WALK_SPEED_KMH = 5  # 평지에서 걷는 빠르기(시속)
CLIMB_M_PER_MINUTE = 10  # 오르막 10m를 1분으로 침 (네이스미스 규칙)
ACCESS_WEIGHTS = {
    "station": 1,
    "bus": 1,
    "parking": 1,
}  # 요소 비중. 팀이 정한 값이 아니다

# 출처 문서에 붙일 주소. 여기 없는 항목은 예전처럼 OSM 주소가 붙는다
CREDIT_URLS = {
    "행정동 경계": BOUNDARY_URL,
    "점포": STORE_URL,
    "소비매출": SALES_URL,
    "높이·경사": DEM_URL,
    "생활인구": LIVING_URL,
}

LIMITATIONS = [
    "교통·경로 경사 지표는 음식·주점 가게 기준으로 계산한 동네 평균입니다. 다른 업종에 그대로 적용되지 않습니다.",
    "1인당 소비는 결제한 사람이 사는 동 기준처럼 움직이는 주민 소비를 주민등록 인구로 나눈 값이라 가게 매출이나 상권 성과로 해석하지 않습니다. 인구가 적은 상업지 동은 값이 크게 나올 수 있습니다.",
    "주차면은 공영 주차장만 포함하며 구·군별 등록 편차가 큽니다.",
    "버스 정류장 가운데 좌표가 확정되지 않은 639개는 빠져 있습니다.",
    "지표마다 기준 시점이 다릅니다(지형 2025.08, 점포 2026.06, 소비 2026.07, 인구 2026.08, 보행망·버스 2026.09, 생활인구 2025.07~2026.06 평균).",
    "방문인구는 통신사 기지국 신호로 센 값으로, 그 동에 살지도 일하지도 않는데 그 시간에 있는 사람 수입니다. 가게 손님 수나 매출이 아닙니다.",
    "한 시점의 값으로 성장·인과·창업 수익성을 판단하지 않습니다.",
    "접근성 점수는 임시 식입니다. 오르막 환산(10m를 1분)은 성인 남성 걷기 기준으로 정했고, 요소 비중은 아직 임시값입니다.",
    "동네 유형과 붐비는 시간대는 생활인구로 나눈 임시 분류입니다. 나누는 기준은 팀이 정한 값이 아닙니다.",
]

# 동네 유형·붐비는 시간대(임시 기준). 시각은 양 끝을 포함한다
DAY_HOURS = (10, 16)
EVENING_HOURS = (18, 21)
TYPE_TOP = 0.8  # 직장 몫·방문 몫이 이 백분위수 이상이면 업무·방문으로 본다
TYPE_RES_CUT = 50.0
TYPES = ["주거 중심", "업무 중심", "방문 중심", "업무·방문 중심", "혼합"]
RHYTHM_CUTS = [0.7, 0.9, 1.1]
RHYTHMS = ["낮에 크게 몰림", "낮에 더 붐빔", "낮·저녁 비슷", "저녁에 더 붐빔"]

# 화면의 업종 여섯 묶음 (web/commercial-industry-ui.js와 같은 기준)
LARGE_GROUP = {
    "음식": "food",
    "소매": "retail",
    "예술·스포츠": "leisure",
    "교육": "education",
    "숙박": "lodging",
}
GROUP_LABEL = {
    "food": "음식",
    "retail": "소매",
    "service": "서비스",
    "leisure": "오락",
    "education": "교육",
    "lodging": "숙박",
}
AGE_BANDS = [f"{a}~{a + 9}세" for a in range(0, 100, 10)] + ["100세 이상"]


def num(value, digits=1):
    """빈칸은 None으로 남긴다. 0으로 바꾸지 않는다."""
    if value is None or pd.isna(value):
        return None
    value = round(float(value), digits)
    return int(value) if digits == 0 or value == int(value) else value


def dump(path: Path, payload, prefix="", suffix=""):
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    path.write_text(prefix + text + suffix, encoding="utf-8")
    return path.stat().st_size


def district_boundaries(features, district_of):
    """행정동 경계를 구·군끼리 합친 경계(FeatureCollection). 실제·가상 자료가 같이 쓴다.

    features     행정동 경계 Feature 목록(properties.id = 동네 코드)
    district_of  {동네 코드: 구·군 이름}. 예: {"2623051000": "부산진구", …}
    """
    groups = {}
    for f in features:
        groups.setdefault(district_of[f["properties"]["id"]], []).append(
            shape(f["geometry"])
        )
    out = []
    for name, shapes in sorted(groups.items()):
        coords = json.loads(
            json.dumps(mapping(unary_union(shapes))),
            parse_float=lambda x: round(float(x), 6),
        )
        out.append(
            {
                "type": "Feature",
                "properties": {"name": name, "district": name},
                "geometry": coords,
            }
        )
    return {"type": "FeatureCollection", "features": out}


class ScreenDataBuilder:
    """원자료(경계·지형·접근성·인구·점포·생활인구·주요상권)를 읽어 화면 자료 한 벌을 만든다.

    out        화면 자료를 쓸 폴더. 쓰기 전에 폴더를 비운다.
    hotplaces  주요상권 원본을 읽는 객체. 가상 자료를 만들 때는 가짜 원본을 읽는 객체를 준다.
    """

    def __init__(self, out: Path = REAL_DATA, hotplaces: HotplaceLoader | None = None):
        self.out = Path(out)
        self.hotplaces = hotplaces or HotplaceLoader()

    def load_boundaries(self):
        raw = json.loads(BOUNDARY.read_text(encoding="utf-8"))
        features, base = [], {}
        for f in raw["features"]:
            p = f["properties"]
            code = str(p["동네 코드"])
            district, name = p["동네"].split(" ", 1)
            geom = shape(f["geometry"])
            point = geom.representative_point()
            if geom.geom_type == "MultiPolygon" and len(geom.geoms) == 1:
                geom = geom.geoms[0]
            coords = json.loads(
                json.dumps(mapping(geom)), parse_float=lambda x: round(float(x), 6)
            )
            features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "id": code,
                        "name": name,
                        "source": "admdongkor 2026-07",
                        "precision": "행정동 경계",
                    },
                    "geometry": coords,
                }
            )
            base[code] = {
                "id": code,
                "name": name,
                "district": district,
                "address": f"부산광역시 {district} {name}",
                "lon": round(point.x, 6),
                "lat": round(point.y, 6),
                "dong_code": code,
                "category": "행정동",
                "area_km2": num(p.get("면적(km²)"), 3),
            }
        return features, base

    def load_age(self):
        """동네 코드 → {all/male/female: {total, age_bands}}. 원본이 없으면 빈 dict."""
        if not AGE.is_file():
            print("  연령별 인구 원본 없음 → 연령 구조는 비움:", AGE.name)
            return {}
        df = pd.read_csv(AGE, encoding="cp949")
        df = df[df["시도명"] == "부산광역시"]
        cols = {"male": {}, "female": {}}
        for c in df.columns:
            m = re.fullmatch(r"(\d+)세(?:이상)?\s*(남자|여자)", c)
            if m:
                cols["male" if m.group(2) == "남자" else "female"][c] = min(
                    int(m.group(1)) // 10, 10
                )
        out = {}
        for _, row in df.iterrows():
            entry = {}
            for kind, mapping_ in cols.items():
                bands = dict.fromkeys(AGE_BANDS, 0)
                for c, i in mapping_.items():
                    bands[AGE_BANDS[i]] += int(row[c])
                entry[kind] = {
                    "total": int(row["남자" if kind == "male" else "여자"]),
                    "age_bands": bands,
                }
            entry["all"] = {
                "total": int(row["계"]),
                "age_bands": {
                    b: entry["male"]["age_bands"][b] + entry["female"]["age_bands"][b]
                    for b in AGE_BANDS
                },
            }
            out[str(int(row["행정기관코드"]))] = entry
        return out

    def load_households(self):
        """동네 코드 → 주민등록 세대수(파일의 마지막 달). 원본이 없으면 {}."""
        if not HOUSEHOLDS.is_file():
            print("  세대현황 원본 없음 → 세대수는 비움:", HOUSEHOLDS.name)
            return {}
        raw = pd.read_excel(HOUSEHOLDS, header=None)
        labels = raw.iloc[1].tolist()
        months = [
            (i, v) for i, v in enumerate(labels) if isinstance(v, str) and "년" in v
        ]
        col, label = months[-1]
        assert raw.iloc[2, col + 1] == "세대수", raw.iloc[2, col : col + 3].tolist()
        expect = label.replace("년", ".").replace("월", "").replace(" ", "")
        assert expect == HOUSEHOLD_PERIOD, (expect, HOUSEHOLD_PERIOD)
        out = {}
        for code, value in zip(raw[0], raw[col + 1]):
            code = "" if pd.isna(code) else str(code).strip()
            if re.fullmatch(r"\d{10}", code) and not pd.isna(value):
                out[code] = int(str(value).replace(",", ""))
        print(f"세대수 {label} · 동 {len(out)}개")
        return out

    def load_living(self, base):
        """(전체 요약, 동네 코드 → 시간대별 생활인구). 원본이 없으면 (None, {})."""
        if not LIVING.is_file():
            print("  생활인구 원본 없음 → 생활인구는 비움:", LIVING.name)
            return None, {}
        print("생활인구 읽는 중(20~30초):", LIVING.name)
        df = pd.read_excel(LIVING)
        print(f"생활인구 읽음 {len(df):,}행")
        df = df[df["기준년월"].isin(LIVING_MONTHS)].copy()
        df["동네 코드"] = df["행정동코드"].astype(str)
        df["시각"] = df["시간대"].str[:2].astype(int)
        months = df.groupby("동네 코드")["기준년월"].nunique()
        # 동 × 시각 평균을 정수로. 화면에 나가는 값은 모두 이 반올림한 값에서 나온다
        mean = df.groupby(["동네 코드", "시각"])[list(LIVING_KINDS.values())].mean()
        wide = {k: mean[col].unstack("시각").round() for k, col in LIVING_KINDS.items()}
        hours = list(range(24))
        by_code = {}
        for code, b in base.items():
            if months.get(code, 0) != len(LIVING_MONTHS):
                continue
            rows = {k: [int(v) for v in wide[k].loc[code, hours]] for k in LIVING_KINDS}
            visit = rows["visit"]
            by_code[code] = rows | {
                "visit_avg": round(sum(visit) / 24),
                "peak": visit.index(max(visit)),
                "note": LIVING_NOTES.get(f"{b['district']} {b['name']}"),
            }
        # 낮 시간 구성(주거·직장·방문 몫)과 저녁÷낮 방문인구. 반올림해 화면에 나가는 값으로 유형을 나눈다
        span = lambda row, hours: sum(row[hours[0] : hours[1] + 1]) / (
            hours[1] - hours[0] + 1
        )
        for row in by_code.values():
            day = {k: span(row[k], DAY_HOURS) for k in LIVING_KINDS}
            total = sum(day.values())
            row["share"] = (
                {k: round(v / total * 100, 1) for k, v in day.items()}
                if total
                else None
            )
            row["evening_ratio"] = (
                round(span(row["visit"], EVENING_HOURS) / day["visit"], 2)
                if day["visit"]
                else None
            )
        shares = pd.DataFrame([v["share"] for v in by_code.values() if v["share"]])
        work_cut, visit_cut = (
            round(float(shares[k].quantile(TYPE_TOP)), 1) for k in ("work", "visit")
        )
        for row in by_code.values():
            share, ratio = row["share"], row["evening_ratio"]
            if share is None:
                row["type"] = None
            else:
                work, visit = share["work"] >= work_cut, share["visit"] >= visit_cut
                row["type"] = (
                    "업무·방문 중심"
                    if work and visit
                    else (
                        "업무 중심"
                        if work
                        else (
                            "방문 중심"
                            if visit
                            else "주거 중심" if share["res"] >= TYPE_RES_CUT else "혼합"
                        )
                    )
                )
            row["rhythm"] = (
                None if ratio is None else RHYTHMS[sum(ratio >= c for c in RHYTHM_CUTS)]
            )
        type_counts = {t: sum(v["type"] == t for v in by_code.values()) for t in TYPES}
        rhythm_counts = {
            r: sum(v["rhythm"] == r for v in by_code.values()) for r in RHYTHMS
        }
        ratios = pd.Series([v["evening_ratio"] for v in by_code.values()]).dropna()
        print(
            f"  동네 유형 경계: 직장 몫 {work_cut}% · 방문 몫 {visit_cut}% · 주거 몫 {TYPE_RES_CUT}% → {type_counts}"
        )
        print(
            f"  저녁÷낮 방문인구 10% {ratios.quantile(0.1):.2f} · 가운데 {ratios.median():.2f} · 90% {ratios.quantile(0.9):.2f}"
            f" → {rhythm_counts}"
        )
        for name in [
            "남포동",
            "부전2동",
            "정관읍",
            "민락동",
            "금성동",
            "녹산동",
            "중앙동",
        ]:
            for code, b in base.items():
                if b["name"] == name and code in by_code:
                    v = by_code[code]
                    print(
                        f"    {b['district']} {name}: {v['share']} · {v['type']} · 저녁÷낮 {v['evening_ratio']} · {v['rhythm']}"
                    )
        noted = [c for c, v in by_code.items() if v["note"]]
        print(
            f"생활인구 {LIVING_PERIOD} · {len(LIVING_MONTHS)}개월이 모두 있는 동 {len(by_code)}개"
            f" · 알림을 붙인 동 {len(noted)}개(정한 것 {len(LIVING_NOTES)}개)"
        )
        # 색 단계 경계: 동 × 시각 방문인구 전체의 20·40·60·80 백분위수, 유효숫자 2자리
        every = pd.Series([v for row in by_code.values() for v in row["visit"]])
        breaks = [int(float(f"{q:.2g}")) for q in every.quantile([0.2, 0.4, 0.6, 0.8])]
        if sorted(set(breaks)) != breaks:
            raise SystemExit(f"생활인구 색 단계 경계가 겹치거나 순서가 틀림: {breaks}")
        busan = {
            k: [sum(row[k][h] for row in by_code.values()) for h in hours]
            for k in LIVING_KINDS
        }
        busan["visit_avg"] = round(sum(busan["visit"]) / 24)
        summary = {
            "period": LIVING_PERIOD,
            "months": len(LIVING_MONTHS),
            "source": LIVING_URL,
            "breaks": breaks,
            "busan": busan,
            "type_rule": {
                "day_hours": list(DAY_HOURS),
                "work_cut": work_cut,
                "visit_cut": visit_cut,
                "res_cut": TYPE_RES_CUT,
            },
            "types": TYPES,
            "type_counts": type_counts,
            "rhythm_rule": {
                "day_hours": list(DAY_HOURS),
                "evening_hours": list(EVENING_HOURS),
                "cuts": RHYTHM_CUTS,
            },
            "rhythms": RHYTHMS,
            "rhythm_counts": rhythm_counts,
        }
        print(f"  방문인구 {len(every):,}개 값 · 색 단계 경계 {breaks}")
        return summary, by_code

    @staticmethod
    def access_parts(table):
        """접근성 점수의 재료. 행정동 표와 상권 표(PlaceAccess)가 같은 열 이름을 쓴다."""
        flat = table["역까지 보행거리 평균(m)"] / (WALK_SPEED_KMH * 1000 / 60)
        return {
            "flat": flat,
            "slope": flat + table["경로에서 올라간 높이 평균(m)"] / CLIMB_M_PER_MINUTE,
            "stops": table["주변 정류장 수 평균(개)"],
            "routes": table["주변 노선 수 평균(개)"],
            "parking": table["주변 주차면 수 평균(면)"],
        }

    @staticmethod
    def access_score(pct, walk):
        """재료별 백분위(pct) → 점수. walk 는 역까지 걷는 시간 재료(slope: 경사 반영, flat: 평지)."""
        w = ACCESS_WEIGHTS
        station = 100 - pct[walk]
        bus = (pct["stops"] + pct["routes"]) / 2
        return (
            station * w["station"] + bus * w["bus"] + pct["parking"] * w["parking"]
        ) / sum(w.values())

    @staticmethod
    def access_scores(access):
        """동네 코드 → 접근성 점수(임시 식). on은 경사 반영, off는 평지로 친 값."""

        def percentile(col):
            # 값이 클수록 큰 0~100. 동점은 평균 순위
            return (col.rank(method="average") - 1) / (len(col) - 1) * 100

        parts = ScreenDataBuilder.access_parts(access)
        pct = {k: percentile(v) for k, v in parts.items()}
        dist = access["역까지 보행거리 평균(m)"]
        climb = access["경로에서 올라간 높이 평균(m)"]
        flat, slope = parts["flat"], parts["slope"]
        station = {"on": 100 - pct["slope"], "off": 100 - pct["flat"]}
        bus = (pct["stops"] + pct["routes"]) / 2
        parking = pct["parking"]
        score = {
            k: ScreenDataBuilder.access_score(pct, walk).round(1)
            for k, walk in (("on", "slope"), ("off", "flat"))
        }
        # 순위는 화면에 나가는 소수 1자리 점수가 큰 순서의 공동순위(1, 1, 3)
        rank = {k: score[k].rank(method="min", ascending=False) for k in score}
        return {
            code: {
                "dist_m": num(dist[code], 0),
                "climb_m": num(climb[code]),
                "flat_min": num(flat[code]),
                "slope_min": num(slope[code]),
                "parts": {
                    "station": {k: num(station[k][code]) for k in ("on", "off")},
                    "bus": num(bus[code]),
                    "parking": num(parking[code]),
                },
                "score": {k: num(score[k][code]) for k in ("on", "off")},
                "rank": {k: int(rank[k][code]) for k in ("on", "off")},
            }
            for code in access.index
        }

    @staticmethod
    def place_values(access, places):
        """상권 id → 상권 경계 안 값 {walk_slope(%), station(m), access(점), stores(가게 수)}.

        access 는 행정동 표, places 는 PlaceAccess 표. 접근성 점수는 상권의 재료 값을 행정동 206곳의
        분포에 놓아(행정동 백분위 사이를 직선으로 이어) 매기므로 행정동 점수와 같은 눈금이다.
        행정동 범위 밖 값은 0 또는 100 으로 붙는다.
        """
        dong, place = ScreenDataBuilder.access_parts(
            access
        ), ScreenDataBuilder.access_parts(places)
        pct = {}
        for key, col in dong.items():
            col = col.dropna().sort_values()
            ranks = (col.rank(method="average") - 1) / (len(col) - 1) * 100
            pct[key] = pd.Series(
                np.interp(place[key], col.to_numpy(), ranks.to_numpy()),
                index=places.index,
            ).where(place[key].notna())
        score = ScreenDataBuilder.access_score(pct, "slope")
        return {
            pid: {
                "walk_slope": num(row["보행로 평균 경사"] * 100),
                "station": num(row["역까지 보행거리 평균(m)"], 0),
                "access": num(score[pid]),
                "stores": int(row["점포 수(개)"]),
            }
            for pid, row in places.iterrows()
        }

    def load_exits(self):
        """지하철·경전철·동해선 출입구 [[경도, 위도, 역명], ...]. 부산 밖 출입구는 뺀다."""
        df = pd.read_csv(EXITS, encoding="utf-8-sig")
        print(
            f"지하철 출입구 {len(df)}개 · 역 이름 {df['역명'].nunique()}개 · 부산 밖 {int(df['부산 밖'].sum())}개"
        )
        df = df[~df["부산 밖"].astype(bool)]
        return [
            [round(float(r.경도), 6), round(float(r.위도), 6), r.역명]
            for r in df.itertuples(index=False)
        ]

    def build(self):
        """원자료를 읽어 화면 자료 한 벌을 self.out 에 쓴다. 쓴 파일의 크기를 돌려준다."""
        features, base = self.load_boundaries()
        codes = list(base)
        print(f"경계 {len(codes)}개 동")
        # 읽는 데 오래 걸리는 생활인구를 먼저 읽고, 그 뒤에 예전 출력을 지운다
        living, living_of = self.load_living(base)
        households = self.load_households()
        exits = self.load_exits()
        if self.out.exists():
            shutil.rmtree(self.out)

        def table(path, **kw):
            df = pd.read_csv(path, **kw)
            df["동네 코드"] = df["동네 코드"].astype(str)
            return df

        terrain = table(TERRAIN).set_index("동네 코드")
        walk = table(WALK).set_index("동네 코드")
        access = table(ACCESS).set_index("동네 코드")
        score_of = self.access_scores(access)
        print(f"접근성 점수(임시 식)를 낸 동 {sum(c in score_of for c in codes)}개")
        pop = table(POPULATION)
        stores = table(STORES)
        panel = table(
            PANEL, usecols=["동네 코드", "기간", "업종", "일평균 소비금액(원)"]
        )

        industries, groups, large_code = self.number_industries(stores)
        inside = stores[stores["동네 코드"].isin(codes)]
        counts = inside.groupby(["동네 코드", "code"]).size()
        totals = inside.groupby("동네 코드").size()
        print(
            f"점포 {len(stores):,}개 · 동네에 배정된 점포 {len(inside):,}개 · 업종 {len(industries)}개 · 대분류 {sorted(large_code)}"
        )

        # --- 인구: 최신 달 값과 월별 추이
        pop_periods = sorted(pop["기간"].unique())
        pop_wide = pop.pivot_table(
            index="동네 코드", columns="기간", values="인구(명)", aggfunc="first"
        )
        pop_latest = pop_periods[-1]
        age = self.load_age()
        print(
            f"인구 {pop_periods[0]} ~ {pop_latest} · 연령 구조가 붙은 동 {sum(c in age for c in codes)}개"
        )

        # --- 주민 소비: 최신 달 11개 업종 합계와 업종별 월별 추이
        spend_periods = sorted(panel["기간"].unique())
        spend_kinds = sorted(panel["업종"].unique())
        spend_latest = spend_periods[-1]
        spend_total = (
            panel[panel["기간"] == spend_latest]
            .groupby("동네 코드")["일평균 소비금액(원)"]
            .sum()
        )
        spend_wide = panel.pivot_table(
            index=["동네 코드", "업종"],
            columns="기간",
            values="일평균 소비금액(원)",
            aggfunc="first",
        )
        spend_all = (
            panel.groupby(["동네 코드", "기간"])["일평균 소비금액(원)"]
            .sum()
            .unstack("기간")
        )
        print(
            f"주민 소비 {spend_periods[0]} ~ {spend_latest} · 업종 {len(spend_kinds)}개"
        )

        def pick(frame, code, column, scale=1.0, digits=1):
            if code not in frame.index or pd.isna(frame.at[code, column]):
                return None
            return num(frame.at[code, column] * scale, digits)

        records, areas = [], []
        for code in codes:
            b = base[code]
            residents = (
                num(pop_wide.at[code, pop_latest], 0)
                if code in pop_wide.index
                else None
            )
            values = {
                "walk_slope": pick(walk, code, "동네 보행로 평균 경사", 100),
                "steep": pick(walk, code, "경사 10% 넘는 보행로 비율", 100),
                "slope": pick(terrain, code, "동네 평균 경사", 100),
                "route_slope": pick(access, code, "역까지 경로 평균 경사", 100),
                "climb": pick(access, code, "경로에서 올라간 높이 평균(m)"),
                "station": pick(access, code, "역까지 보행거리 평균(m)", digits=0),
                "stops": pick(access, code, "주변 정류장 수 평균(개)"),
                "routes": pick(access, code, "주변 노선 수 평균(개)"),
                "parking": pick(access, code, "주변 주차면 수 평균(면)"),
                "shops": int(totals.get(code, 0)),
                "residents": residents,
                "spending": (
                    num(spend_total[code] / residents, 0)
                    if code in spend_total.index and residents
                    else None
                ),
                # 분석 탭과 같은 값: 접근성 점수(경사 반영), 방문인구 하루 평균
                "access": (score_of.get(code) or {}).get("score", {}).get("on"),
                "visit": (living_of.get(code) or {}).get("visit_avg"),
                # 낮(10~16시, 양 끝 포함) 직장인구 평균, 주민등록 세대수
                "workers": (
                    round(sum((living_of[code]["work"])[10:17]) / 7)
                    if code in living_of
                    else None
                ),
                "households": households.get(code),
            }
            display = {
                m[0]: (
                    "자료 없음" if values[m[0]] is None else f"{values[m[0]]:,}{m[3]}"
                )
                for m in METRICS
            }
            records.append(
                {
                    k: b[k]
                    for k in (
                        "id",
                        "name",
                        "lon",
                        "lat",
                        "address",
                        "district",
                        "dong_code",
                        "category",
                    )
                }
                | {"values": values, "display": display}
            )
            own = (
                counts[code].to_dict()
                if code in counts.index.get_level_values(0)
                else {}
            )
            population = {
                "code": code,
                "name": f"{b['district']} {b['name']}",
                "level": "dong",
                "period": pop_latest,
                "values": age.get(code)
                or {
                    k: {
                        "total": values["residents"] if k == "all" else None,
                        "age_bands": {},
                    }
                    for k in ("all", "male", "female")
                },
            }
            areas.append(
                {
                    "id": code,
                    "name": b["name"],
                    "dong_code": code,
                    "period": "2026-06",
                    "source": "store_csv_dong_code",
                    "total": values["shops"],
                    "counts": {k: int(v) for k, v in own.items()},
                    "population": population,
                    "living": living_of.get(code),
                    "access_score": score_of.get(code),
                    "terrain": {
                        "elevation": pick(terrain, code, "동네 평균 고도(m)"),
                        "relief": pick(terrain, code, "동네 높이 편차(m)"),
                        "steep_land": pick(terrain, code, "경사 10% 넘는 땅 비율", 100),
                        "walk_km": pick(walk, code, "보행로 길이(km)"),
                        "area_km2": b["area_km2"],
                    },
                    "access": {
                        "food_shops": pick(access, code, "점포 수(개)", digits=0),
                        "computed": pick(access, code, "계산한 가게 수", digits=0),
                        "target": pick(access, code, "대상 가게 수", digits=0),
                        "near_station": pick(access, code, "역 1km 안 가게 비율", 100),
                    },
                    "trend": {
                        "pop": [
                            (
                                num(pop_wide.at[code, p], 0)
                                if code in pop_wide.index
                                else None
                            )
                            for p in pop_periods
                        ],
                        "spend": {
                            "전체": [
                                (
                                    num(spend_all.at[code, p] / 1e6, 1)
                                    if code in spend_all.index
                                    and not pd.isna(spend_all.at[code, p])
                                    else None
                                )
                                for p in spend_periods
                            ]
                        }
                        | {
                            k: [
                                (
                                    num(spend_wide.at[(code, k), p] / 1e6, 2)
                                    if (code, k) in spend_wide.index
                                    and not pd.isna(spend_wide.at[(code, k), p])
                                    else None
                                )
                                for p in spend_periods
                            ]
                            for k in spend_kinds
                        },
                    },
                }
            )

        metrics = [
            {
                "key": k,
                "label": label,
                "definition": definition,
                "unit": unit,
                "period": period,
                "update_cycle": "-",
                "note": note,
                "source_label": source_label,
                "source": url,
            }
            for k, label, definition, unit, period, note, source_label, url in METRICS
        ]
        data = {
            "meta": {
                "unit": "dong",
                "brand": "경사도 기반 부산 상권분석",
                "source": BOUNDARY_URL,
                "source_label": "자료 출처 목록은 자료 정보 참고",
                "collected_at": "2026-09-24",
                "category": "행정동",
                "industry": "전체 업종",
                "count": len(records),
                "coverage": f"부산 행정동 {len(records)}곳 전체. 경계는 2026-07-01 기준.",
                "location": "기둥은 행정동 경계 안의 대표점에 놓음",
                "purpose": "캡스톤디자인 팀 내부 확인용 프로토타입",
                "report_title": "부산 동네 비교 리포트",
                "method": f"순위는 부산 행정동 {len(records)}곳 안에서 값이 큰 순서의 공동순위(1, 1, 3). 필터와 무관한 고정 비교 집단.",
                "limitations": LIMITATIONS,
                "credits": [{"name": n, "text": t} for n, t in CREDITS],
                # 주요상권과 같은 틀(가게·사람) 뒤에 경사·교통을 둔다.
                "radar_keys": [
                    "shops",
                    "visit",
                    "workers",
                    "residents",
                    "walk_slope",
                    "station",
                ],
                "compare_keys": [
                    "shops",
                    "visit",
                    "spending",
                    "households",
                    "workers",
                    "residents",
                    "walk_slope",
                    "steep",
                    "route_slope",
                    "station",
                    "access",
                ],
                "report_groups": [
                    {
                        "title": "경사",
                        "keys": [
                            "walk_slope",
                            "steep",
                            "slope",
                            "route_slope",
                            "climb",
                        ],
                    },
                    {
                        "title": "교통 접근",
                        "keys": ["station", "stops", "routes", "parking", "access"],
                    },
                    {
                        "title": "사람·가게",
                        "keys": [
                            "shops",
                            "visit",
                            "spending",
                            "households",
                            "workers",
                            "residents",
                        ],
                    },
                ],
            },
            "metrics": metrics,
            "records": records,
        }
        # 소상공인365 주요상권 55곳(대회 출품 서비스 전용, 배포 없음)
        hot = self.hotplaces.load(features)
        context = {
            "meta": {
                "store_period": "2026-06",
                "population_period": pop_latest,
                "store_source": STORE_URL,
                "population_source": POP_URL,
                "sales_source": SALES_URL,
                "geometry": "행정동 경계(admdongkor 2026-07). 점포는 원자료의 행정동 코드로 배정",
                "limitations": "소상공인시장진흥공단 상가(상권)정보 2026-06 한 시점. 폐업 여부 열은 없음",
            },
            "busan_store_total": int(len(stores)),
            "industries": industries,
            "groups": groups,
            "trend": {
                "pop_periods": pop_periods,
                "spend_periods": spend_periods,
                "spend_kinds": ["전체", *spend_kinds],
            },
            "living": living,
            "exits": exits,
            # 주요상권 상세. 걸친 행정동에 붙여 둔다.
            "hotplaces": hot,
            "areas": areas,
        }
        # 상권 경계 안의 보행로 경사·역까지 거리·접근성 점수(행정동과 같은 규칙)
        place_values = self.place_values(access, PlaceAccess().table(hot["boundaries"]))
        hot_data = self.hotplaces.page_data(
            hot,
            records,
            areas,
            metrics,
            LIVING_PERIOD,
            data["meta"]["credits"],
            place_values,
        )
        documents = self.documents(metrics, records, living)
        districts = district_boundaries(
            features, {c: b["district"] for c, b in base.items()}
        )
        sizes = self.write(
            data, hot_data, features, hot, context, documents, inside, districts
        )
        self.report(records, metrics, hot_data, sizes)
        return sizes

    def number_industries(self, stores):
        """점포 원자료의 업종 분류에 화면용 번호(L··/M···/S····)를 붙인다. stores 에 code 열을 더하고 (업종 목록, 여섯 묶음, 대분류 번호)를 돌려준다."""
        # --- 점포: 업종 코드는 원자료 분류 이름 순서로 붙인 화면용 번호
        kinds = (
            stores[["상권업종대분류명", "상권업종중분류명", "상권업종소분류명"]]
            .drop_duplicates()
            .sort_values(["상권업종대분류명", "상권업종중분류명", "상권업종소분류명"])
            .reset_index(drop=True)
        )
        large_code = {
            n: f"L{i + 1:02d}"
            for i, n in enumerate(sorted(kinds["상권업종대분류명"].unique()))
        }
        medium_code = {
            k: f"M{i + 1:03d}"
            for i, k in enumerate(
                sorted(set(zip(kinds["상권업종대분류명"], kinds["상권업종중분류명"])))
            )
        }
        industries, code_of = [], {}
        for i, (large, medium, small) in enumerate(
            kinds.itertuples(index=False, name=None)
        ):
            code = f"S{i + 1:04d}"
            code_of[(large, medium, small)] = code
            industries.append(
                {
                    "large_code": large_code[large],
                    "large_name": large,
                    "medium_code": medium_code[(large, medium)],
                    "medium_name": medium,
                    "code": code,
                    "name": small,
                }
            )
        stores["code"] = [
            code_of[k]
            for k in zip(
                stores["상권업종대분류명"],
                stores["상권업종중분류명"],
                stores["상권업종소분류명"],
            )
        ]
        groups = {
            gid: {
                "label": label,
                "codes": [
                    i["code"]
                    for i in industries
                    if LARGE_GROUP.get(i["large_name"], "service") == gid
                ],
            }
            for gid, label in GROUP_LABEL.items()
        }
        return industries, groups, large_code

    def documents(self, metrics, records, living):
        """질문 창의 "정의" 조회에 쓰는 문서: 지표 정의, 출처 표기, 주의, 계산 방식."""
        documents = [
            {
                "id": "metric-" + m["key"],
                "kind": "method",
                "title": f"{m['label']} 정의",
                "url": m["source"],
                "excerpt": m["definition"],
                "text": f"{m['label']}: {m['definition']} ({m['unit']}, {m['period']} 기준). {m['note']}. 자료: {m['source_label']}.",
            }
            for m in metrics
        ]
        documents += [
            {
                "id": "credit-" + str(i),
                "kind": "method",
                "title": f"{n} 출처",
                "url": CREDIT_URLS.get(n, OSM_URL),
                "excerpt": t,
                "text": f"{n} 출처 표기: {t}",
            }
            for i, (n, t) in enumerate(CREDITS)
        ]
        documents.append(
            {
                "id": "caution-sales",
                "kind": "method",
                "title": "매출 자료 주의",
                "url": SALES_URL,
                "excerpt": "가게 기준 매출 자료는 없음",
                "text": "매출: 이 화면에는 가게 위치 기준 매출이 없습니다. 부산시 소비매출은 결제한 사람이 사는 동 기준처럼 움직여 주민 1명당 '1인당 소비'로만 보여 줍니다.",
            }
        )
        documents.append(
            {
                "id": "method-access",
                "kind": "method",
                "title": "접근성 점수 정의",
                "url": OSM_URL,
                "excerpt": "역까지 걷는 시간·버스·주차를 같은 비중으로 합친 임시 점수(0~100)",
                "text": "접근성 점수(임시 식): 역, 버스, 주차 세 요소를 같은 비중으로 평균한 0~100 점수. 음식·주점 가게 기준 동네 평균으로 계산. "
                f"평지로 친 걷는 시간(분) = 역까지 보행거리 평균(m)을 시속 {WALK_SPEED_KMH}km로 걸은 시간. "
                f"경사 반영 걷는 시간(분) = 평지 시간 + 경로에서 올라간 높이 평균(m) ÷ {CLIMB_M_PER_MINUTE} (오르막 {CLIMB_M_PER_MINUTE}m를 1분으로 침, 네이스미스 규칙에서 가져와 성인 남성 걷기 기준으로 정한 환산). "
                f"요소마다 부산 행정동 {len(records)}곳 안에서 줄을 세워 0~100으로 바꿈(가장 작은 동 0, 가장 큰 동 100, 동점은 평균 순위). "
                "역 요소 = 100 − 걷는 시간의 줄 세운 값(걷는 시간이 짧을수록 높음). 버스 요소 = 주변 정류장 수와 주변 노선 수를 줄 세운 값의 평균. 주차 요소 = 주변 공영 주차면 수를 줄 세운 값. "
                "경사 반영을 끄면 역 요소만 평지 시간으로 바뀜. 오르막 환산은 성인 남성 걷기 기준으로 정했고, 요소 비중은 아직 임시값.",
            }
        )
        documents.append(
            {
                "id": "method-living",
                "kind": "method",
                "title": "방문인구 정의",
                "url": LIVING_URL,
                "excerpt": "그 동에 살지도 일하지도 않는데 그 시간에 있는 사람 수",
                "text": "통신사 기지국 신호 기반. 주거지는 전월 00~06시에 가장 오래 머문 동, 직장지는 전월 평일 09~18시에 30% 이상 머문 동, 방문지는 둘 다 아닌 동. 평일·주말을 나누지 않은 하루 평균. 2025.07~2026.06 12개월 평균. 가게 손님 수가 아님.",
            }
        )
        if living:
            rule = living["type_rule"]
            day = f"낮({DAY_HOURS[0]}~{DAY_HOURS[1]}시)"
            evening = f"저녁({EVENING_HOURS[0]}~{EVENING_HOURS[1]}시)"
            documents.append(
                {
                    "id": "method-type",
                    "kind": "method",
                    "title": "동네 유형 정의",
                    "url": LIVING_URL,
                    "excerpt": f"{day}에 그 동네에 있는 사람의 주거·직장·방문 몫으로 나눈 임시 분류",
                    "text": f"동네 유형(임시 기준): {day} 주거·직장·방문 생활인구 평균을 내고 셋의 합에서 각자의 몫(%)을 구함. "
                    f"직장 몫이 {rule['work_cut']}% 이상(부산 행정동의 상위 20% 경계)이고 방문 몫이 {rule['visit_cut']}% 이상(상위 20% 경계)이면 업무·방문 중심, "
                    f"직장 몫만 넘으면 업무 중심, 방문 몫만 넘으면 방문 중심, 둘 다 아니고 주거 몫이 {rule['res_cut']}% 이상이면 주거 중심, 나머지는 혼합. "
                    "동 수: "
                    + ", ".join(f"{k} {v}곳" for k, v in living["type_counts"].items())
                    + ". "
                    f"{LIVING_PERIOD} 평균, 평일·주말을 나누지 않음. 나누는 기준은 팀이 정한 값이 아님.",
                }
            )
            documents.append(
                {
                    "id": "method-rhythm",
                    "kind": "method",
                    "title": "붐비는 시간대 정의",
                    "url": LIVING_URL,
                    "excerpt": f"{evening} 방문인구 평균 ÷ {day} 방문인구 평균으로 나눈 임시 분류",
                    "text": f"붐비는 시간대(임시 기준): {evening} 방문인구 평균을 {day} 방문인구 평균으로 나눈 값. "
                    f"{RHYTHM_CUTS[0]} 미만은 낮에 크게 몰림, {RHYTHM_CUTS[0]} 이상 {RHYTHM_CUTS[1]} 미만은 낮에 더 붐빔, "
                    f"{RHYTHM_CUTS[1]} 이상 {RHYTHM_CUTS[2]} 미만은 낮·저녁 비슷, {RHYTHM_CUTS[2]} 이상은 저녁에 더 붐빔. "
                    "동 수: "
                    + ", ".join(
                        f"{k} {v}곳" for k, v in living["rhythm_counts"].items()
                    )
                    + ". "
                    f"{LIVING_PERIOD} 평균, 평일·주말을 나누지 않음. 방문인구는 가게 손님 수가 아님. 나누는 기준은 팀이 정한 값이 아님.",
                }
            )

        return documents

    def write(
        self, data, hot_data, features, hot, context, documents, inside, districts
    ):
        """화면 자료 파일을 쓴다. {파일 이름: 크기}를 돌려준다."""
        sizes = {
            "commercial-data.js": dump(
                self.out / "commercial-data.js",
                data,
                "window.COMMERCIAL_DATA=",
                ";\nwindow.HOTPLACE_DATA="
                + json.dumps(hot_data, ensure_ascii=False, separators=(",", ":"))
                + ";\n",
            ),
            "commercial-boundaries.js": dump(
                self.out / "commercial-boundaries.js",
                {"type": "FeatureCollection", "features": features},
                "window.COMMERCIAL_BOUNDARIES=",
                ";\nwindow.HOTPLACE_BOUNDARIES="
                + json.dumps(
                    hot["boundaries"], ensure_ascii=False, separators=(",", ":")
                )
                + ";\nwindow.DISTRICT_BOUNDARIES="
                + json.dumps(districts, ensure_ascii=False, separators=(",", ":"))
                + ";\n",
            ),
            "commercial_context.json": dump(
                self.out / "commercial_context.json", context
            ),
            "evidence.json": dump(
                self.out / "evidence.json",
                {
                    "meta": {
                        "coverage": "지표 정의와 자료 출처",
                        "method": "docs·manifest에 적힌 내용을 옮김",
                    },
                    "documents": documents,
                },
            ),
        }
        store_bytes = 0
        for code, part in inside.groupby("동네 코드"):
            rows = [
                [
                    "" if pd.isna(r.상호명) else r.상호명,
                    "" if pd.isna(r.지점명) else r.지점명,
                    r.code,
                    round(float(r.경도), 6),
                    round(float(r.위도), 6),
                    "" if pd.isna(r.도로명주소) else r.도로명주소,
                ]
                for r in part.itertuples(index=False)
            ]
            store_bytes += dump(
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
        sizes["stores/*.json"] = store_bytes

        return sizes

    def report(self, records, metrics, hot_data, sizes):
        """검산표: 값이 들어간 동 수와 범위, 파일 크기."""
        # --- 검산표: 값이 들어간 동 수와 범위
        print("\n지표\t값 있는 동\t최소\t중앙값\t최대\t단위")
        frame = pd.DataFrame([r["values"] for r in records])
        for m in metrics:
            col = frame[m["key"]].dropna()
            print(
                f"{m['label']}\t{len(col)}\t{col.min():,}\t{col.median():,.1f}\t{col.max():,}\t{m['unit']}"
            )
        print("\n주요상권 지표\t값 있는 곳\t최소\t중앙값\t최대\t단위")
        hot_frame = pd.DataFrame([r["values"] for r in hot_data["records"]])
        for m in hot_data["metrics"]:
            col = hot_frame[m["key"]].dropna()
            print(
                f"{m['label']}\t{len(col)}\t{col.min():,}\t{col.median():,.1f}\t{col.max():,}\t{m['unit']}"
            )
        for r in hot_data["records"][:3]:
            print(r["id"], r["name"], r["main_dong"], r["display"])
        print("\n파일\t크기")
        for name, size in sizes.items():
            print(f"{name}\t{size / 1e6:.2f} MB")
        print(f"\n출력 폴더: {self.out}")
