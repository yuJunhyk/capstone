"""'이 자리 어때요?' 실제 자료(data/processed/spot): 점포·업종·지하철 출입구·생활인구·인구·주요상권 경계.

실행: .venv/bin/python -m backend.build.spot_base     (그다음 .venv/bin/python -m backend.build.spot_data 로 보행망·정류장)
입력(모두 git 제외. 출처는 data/manifest.csv)
      data/store/raw/소상공인시장진흥공단_상가(상권)정보_부산_202606.csv   상가(상권)정보 부산 2026-06 원자료(지도 화면 빌드와 같은 파일)
      data/boundary/processed/부산_행정동_경계.geojson      행정동 206곳(동네 코드·동네)
      data/raw/living_pop_bdip/일별 행정동 시간 생활인구 월별 일평균.xlsx
      data/raw/subway/부산_지하철_출입구_역연결_누락된역추가.xlsx   
      data/population/processed/202401_202608_부산_행정동별_인구_통합정제본.xlsx   
      data/sbiz365/commercial-boundaries.js, floating-population.json   소상공인365 주요상권 55곳
      하나라도 없으면 만들지 않고 멈춘다(화면은 지금 화면 자료로 계산한다).
출력: data/processed/spot/base.json(업종·출입구·생활인구·인구·주요상권·동네별 업종별 점포 수), data/processed/spot/stores/<동네 코드>.json

지도 화면 전체의 실제 자료(backend.build)와 같은 규칙으로 만든다.
    - 업종 번호(S····): 원자료 대·중·소분류 이름 순서로 붙인다(ScreenDataBuilder.number_industries 와 같은 식).
    - 점포의 동네 코드: 원자료 행정동코드 8자리 + "00".
    - 생활인구: 2025.07~2026.06 12개월, 동 × 시각 평균을 정수로 반올림(ScreenDataBuilder.load_living 과 같은 식).
    - 주요상권 유동인구: HotplaceLoader.load_floating 과 같은 항목.
지하철 출입구는 팀 화면 자료의 '보완' 출입구와 다른 판(누락된 역 추가본)이다. 행정동 경계 밖(150m 넘게 떨어진) 출입구는 뺀다.
"""

from __future__ import annotations

import csv
import json
import math
from collections import Counter
from pathlib import Path

import pandas as pd

from ..paths import DATA

SPOT_DATA = DATA / "processed" / "spot"
STORES = DATA / "store" / "raw" / "소상공인시장진흥공단_상가(상권)정보_부산_202606.csv"
BOUNDARY = DATA / "boundary" / "processed" / "부산_행정동_경계.geojson"
LIVING = DATA / "raw" / "living_pop_bdip" / "일별 행정동 시간 생활인구 월별 일평균.xlsx"
EXITS = DATA / "raw" / "subway" / "부산_지하철_출입구_역연결_누락된역추가.xlsx"
POPULATION = DATA / "population" / "processed" / "202401_202608_부산_행정동별_인구_통합정제본.xlsx"
SBIZ = DATA / "sbiz365"

LIVING_MONTHS = [202507 + i for i in range(6)] + [202601 + i for i in range(6)]
EXIT_EDGE_M = 150
FLOAT_HOURS = ["firstHour", "secondHour", "thirdHour", "fourthHour", "fifthHour", "sixthHour"]
FLOAT_DAYS = ["mon", "tues", "wed", "thur", "fri", "sat", "sun"]
KX, KY = 111320 * math.cos(math.radians(35.15)), 110950


def read_js(path: Path):
    text = path.read_text(encoding="utf-8")
    return json.loads(text[text.index("{") : text.rindex("}") + 1])


def whole(v):
    return None if v is None else (int(v) if float(v).is_integer() else v)


class SpotBaseBuilder:
    """원자료를 읽어 '이 자리 어때요?' 실제 자료(base.json, stores/)를 쓴다."""

    def __init__(self, out: Path = SPOT_DATA):
        self.out = Path(out)

    def build(self):
        need = [STORES, BOUNDARY, LIVING, EXITS, POPULATION, SBIZ / "commercial-boundaries.js", SBIZ / "floating-population.json"]
        missing = [str(p.relative_to(DATA.parent)) for p in need if not p.is_file()]
        if missing:
            raise SystemExit("입력 자료가 없습니다(아무것도 쓰지 않음):\n  " + "\n  ".join(missing))
        dongs = self.dongs()
        industries, stores = self.stores(set(dongs))
        base = {
            "meta": {
                "sample": False,
                "store_source": "소상공인시장진흥공단 상가(상권)정보 https://www.data.go.kr/data/15083033/fileData.do",
                "store_period": "2026-06",
                "living_source": "부산광역시 빅데이터 혁신플랫폼 「일별 행정동 시간 생활인구 월별 일평균」 https://data.busan.go.kr/bdip/opendata/detail.do?publicdatapk=PD_LP00003",
                "living_period": "2025.07~2026.06",
                "exits_source": "OpenStreetMap 출입구 노드를 팀원이 역에 연결·누락 역 추가(ODbL)",
                "population_source": "행정안전부 주민등록 인구(팀원 정리 통합정제본) https://jumin.mois.go.kr",
                "hotplace_source": "소상공인365 주요상권 55곳 https://bigdata.sbiz.or.kr/#/hotplace/gis",
                "boundary_source": "admdongkor ver20260701 (CC BY 4.0)",
            },
            "industries": industries,
            # 동네별 업종별 점포 수(경쟁 여유의 보조 지표 '방문인구 대비 같은 업종 점포'에 씀)
            "counts": {code: dict(sorted(Counter(r[2] for r in rows).items())) for code, rows in sorted(stores.items())},
            "exits": self.exits(dongs),
            "living": self.living(set(dongs)),
            "population": self.population(set(dongs)),
            "hotplaces": self.hotplaces(),
        }
        base["meta"]["population_period"] = base["population"].pop("_period")
        base["meta"]["store_count"] = sum(len(v) for v in stores.values())
        base["meta"]["exit_count"] = len(base["exits"])
        if self.out.exists():
            for f in (self.out / "stores").glob("*.json"):
                f.unlink()
        (self.out / "stores").mkdir(parents=True, exist_ok=True)
        (self.out / "base.json").write_text(json.dumps(base, ensure_ascii=False, separators=(",", ":")), "utf-8")
        for code, rows in stores.items():
            payload = {"area_id": code, "period": "2026-06", "fields": ["name", "branch", "industry_code", "lon", "lat", "address"], "rows": rows}
            (self.out / "stores" / f"{code}.json").write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), "utf-8")
        print(
            f"점포 {base['meta']['store_count']:,}개({len(stores)}개 동) · 업종 {len(industries)}개 · 출입구 {len(base['exits'])}개 · "
            f"생활인구 {len(base['living'])}개 동 · 인구 {len(base['population'])}개 동({base['meta']['population_period']}) · "
            f"주요상권 {len(base['hotplaces']['features'])}곳 → {self.out}"
        )

    # ── 행정동 ──
    def dongs(self):
        """동네 코드 → 평면 좌표(m) 다각형 목록 [[바깥 고리, 구멍…], …]."""
        raw = json.loads(BOUNDARY.read_text("utf-8"))
        out = {}
        for f in raw["features"]:
            g = f["geometry"]
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
            out[str(f["properties"]["동네 코드"])] = [[[((x - 128.7) * KX, (y - 34.85) * KY) for x, y in ring] for ring in poly] for poly in polys]
        assert len(out) == 206, len(out)
        return out

    # ── 점포·업종 ──
    def stores(self, codes):
        with open(STORES, encoding="utf-8-sig", newline="") as f:
            rows = list(csv.DictReader(f))
        kinds = sorted({(r["상권업종대분류명"], r["상권업종중분류명"], r["상권업종소분류명"]) for r in rows})
        large = {n: f"L{i + 1:02d}" for i, n in enumerate(sorted({k[0] for k in kinds}))}
        medium = {m: f"M{i + 1:03d}" for i, m in enumerate(sorted({k[:2] for k in kinds}))}
        industries, code_of = [], {}
        for i, (l, m, s) in enumerate(kinds):
            code_of[(l, m, s)] = f"S{i + 1:04d}"
            industries.append({"large_code": large[l], "large_name": l, "medium_code": medium[(l, m)], "medium_name": m, "code": f"S{i + 1:04d}", "name": s})
        out, outside = {}, 0
        for r in rows:
            dong = r["행정동코드"].strip() + "00"
            if dong not in codes:
                outside += 1
                continue
            out.setdefault(dong, []).append([
                r["상호명"], r["지점명"], code_of[(r["상권업종대분류명"], r["상권업종중분류명"], r["상권업종소분류명"])],
                round(float(r["경도"]), 6), round(float(r["위도"]), 6), r["도로명주소"],
            ])
        print(f"점포 원자료 {len(rows):,}개 · 206개 동 밖 코드 {outside}개")
        return industries, out

    # ── 지하철 출입구 ──
    def exits(self, dongs):
        df = pd.read_excel(EXITS)
        seen, out, dropped = set(), [], []
        for r in df.itertuples(index=False):
            lng, lat = round(float(r.경도), 6), round(float(r.위도), 6)
            if (lng, lat) in seen:
                continue
            seen.add((lng, lat))
            x, y = (lng - 128.7) * KX, (lat - 34.85) * KY
            if self._edge(dongs, x, y) > EXIT_EDGE_M:
                dropped.append(r.역명)
                continue
            out.append([lng, lat, str(r.역명)])
        print(f"출입구 {len(df)}행 → {len(out)}개(경계 밖 {len(dropped)}개: {sorted(set(dropped))})")
        return out

    @staticmethod
    def _edge(dongs, x, y):
        """점이 어느 행정동 안이면 0, 아니면 가장 가까운 경계선까지 거리(m)."""
        best = math.inf
        for polys in dongs.values():
            for poly in polys:
                ring = poly[0]
                inside = False
                for i in range(len(ring)):
                    (x1, y1), (x2, y2) = ring[i - 1], ring[i]
                    if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                        inside = not inside
                    dx, dy = x2 - x1, y2 - y1
                    t = max(0, min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy or 1)))
                    best = min(best, math.hypot(x - x1 - t * dx, y - y1 - t * dy))
                if inside:
                    return 0
        return best

    # ── 생활인구(방문인구 24시간) ──
    def living(self, codes):
        df = pd.read_excel(LIVING)
        df = df[df["기준년월"].isin(LIVING_MONTHS)].copy()
        df["동네 코드"] = df["행정동코드"].astype(str)
        df["시각"] = df["시간대"].str[:2].astype(int)
        mean = df.groupby(["동네 코드", "시각"])["평균방문인구수"].mean().round().unstack("시각")
        return {c: [int(v) for v in mean.loc[c].tolist()] for c in mean.index if c in codes and mean.loc[c].notna().all()}

    # ── 주민등록 인구(최신 달) ──
    def population(self, codes):
        df = pd.read_excel(POPULATION)
        df["동네 코드"] = df["동네 코드"].astype(str)
        latest = sorted(df["기간"].astype(str).unique())[-1]
        now = df[df["기간"].astype(str) == latest]
        out = {r["동네 코드"]: int(r["인구(명)"]) for _, r in now.iterrows() if r["동네 코드"] in codes and pd.notna(r["인구(명)"])}
        out["_period"] = latest
        return out

    # ── 주요상권 55곳 경계·유동인구 ──
    def hotplaces(self):
        bounds = read_js(SBIZ / "commercial-boundaries.js")
        raw = json.loads((SBIZ / "floating-population.json").read_text("utf-8"))
        floating = {}
        for r in raw["records"]:
            p = r.get("population") or {}
            if p.get("dayAvg") is None:
                continue
            floating[r["area_id"]] = {
                "day_avg": whole(p["dayAvg"]),
                "hours": [p.get(k) for k in FLOAT_HOURS],
                "days": [p.get(k) for k in FLOAT_DAYS],
                "weekday": p.get("day"),
                "weekend": p.get("weekend"),
                "period": str(r["period"]).replace("-", "."),
            }
        feats = [
            {"type": "Feature", "properties": {"id": f["properties"]["id"], "name": f["properties"]["name"], "floating": floating.get(f["properties"]["id"])}, "geometry": f["geometry"]}
            for f in bounds["features"]
        ]
        return {"type": "FeatureCollection", "features": feats}


def main():
    SpotBaseBuilder().build()


if __name__ == "__main__":
    main()
