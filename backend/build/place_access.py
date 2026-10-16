"""주요상권 경계 안의 보행로 경사·역까지 거리·접근성 재료. 행정동 값과 같은 규칙으로 상권 경계 안에서만 낸다.

쓰는 법 (ScreenDataBuilder 안에서):

    table = PlaceAccess().table(hot["boundaries"])   # 상권 id → 아래 열
    ScreenDataBuilder.place_scores(access, table)      # 접근성 점수(행정동 206곳과 같은 눈금)

입력 (실제 원자료. git 에 없다)
    data/store/processed/음식주점_가게별_접근성.csv   가게마다 역까지 보행거리·오르막·주변 정류장·노선·주차면
                                                      (scripts/prepare/store_access.py)
    data/store/processed/부산_점포_정제.csv           가게 위치(경도·위도)
    data/osm/processed/부산_보행망_구간.gpkg          보행로 구간마다 길이·평균 경사
                                                      (scripts/prepare/build_walk_network.py)

규칙 (행정동 값과 같다. 동 경계 대신 상권 경계를 쓴다)
    - 역까지·정류장·노선·주차면: 상권 경계 안 음식·주점 가게의 평균. 행정동 표
      data/interim/access/행정동_음식주점_접근성.csv 와 열 이름이 같다.
    - 보행로 경사: 가운데 점이 상권 경계 안에 있는 보행로 구간의 길이가중 평균. 등산로·임도는 뺀다.
    - 경사는 비율(0.05)로 둔다. 화면 자료에 넣을 때 %로 바꾼다.
"""

from __future__ import annotations

import geopandas as gpd
import pandas as pd
from pyproj import Transformer
from shapely.geometry import shape
from shapely.ops import transform

from ..paths import DATA

STORE_ACCESS = DATA / "store" / "processed" / "음식주점_가게별_접근성.csv"
STORES = DATA / "store" / "processed" / "부산_점포_정제.csv"
EDGES = DATA / "osm" / "processed" / "부산_보행망_구간.gpkg"


class PlaceAccess:
    """주요상권 경계 안의 가게·보행로를 골라 평균을 낸다."""

    def __init__(self, store_access=STORE_ACCESS, stores=STORES, edges=EDGES):
        self.store_access, self.stores, self.edges = store_access, stores, edges

    def table(self, boundaries) -> pd.DataFrame:
        """boundaries: 상권 경계 FeatureCollection(경위도, properties.id). 상권 id 를 index 로 한 표를 돌려준다."""
        to_meter = Transformer.from_crs(4326, 5179, always_xy=True).transform
        places = gpd.GeoDataFrame(
            {"상권 id": [f["properties"]["id"] for f in boundaries["features"]]},
            geometry=[
                transform(to_meter, shape(f["geometry"])).buffer(0)
                for f in boundaries["features"]
            ],
            crs=5179,
        )

        # 1. 가게: 위치를 붙여 상권 경계 안에 든 가게만 남긴다
        a = pd.read_csv(
            self.store_access, encoding="utf-8-sig", dtype={"상가업소번호": str}
        )
        xy = pd.read_csv(
            self.stores,
            encoding="utf-8-sig",
            usecols=["상가업소번호", "경도", "위도"],
            dtype={"상가업소번호": str},
        )
        a = a.merge(xy, on="상가업소번호", how="left")
        shops = gpd.GeoDataFrame(
            a, geometry=gpd.points_from_xy(a["경도"], a["위도"]), crs=4326
        ).to_crs(5179)
        inside = gpd.sjoin(shops, places, predicate="within")
        g = inside.groupby("상권 id")
        # 경계 안에 가게가 없는 상권도 한 줄로 남긴다(값은 빈칸)
        out = pd.DataFrame(
            index=pd.Index(places["상권 id"], name="상권 id"),
            data={
                "점포 수(개)": g.size(),
                "계산한 가게 수": g["역까지 보행거리(m)"].count(),
                "주변 정류장 수 평균(개)": g["주변 정류장 수"].mean(),
                "주변 노선 수 평균(개)": g["주변 노선 수"].mean(),
                "역까지 보행거리 평균(m)": g["역까지 보행거리(m)"].mean(),
                "주변 주차면 수 평균(면)": g["주변 공영 주차면 수"].mean(),
                "역까지 경로 평균 경사": g["역까지 경로 평균 경사"].mean(),
                "경로에서 올라간 높이 평균(m)": g["경로에서 올라간 높이(m)"].mean(),
            },
        )
        counts = ["점포 수(개)", "계산한 가게 수"]
        out[counts] = out[counts].fillna(0).astype(int)

        # 2. 보행로: 구간 가운데 점이 상권 경계 안에 있는 구간
        e = gpd.read_file(
            self.edges,
            bbox=tuple(places.total_bounds),
            columns=["길이(m)", "평균 경사", "등산로·임도"],
        )
        e = e[~e["등산로·임도"].astype(bool) & e["평균 경사"].notna()]
        mid = gpd.GeoDataFrame(
            e.drop(columns="geometry"),
            geometry=e.geometry.interpolate(0.5, normalized=True),
            crs=5179,
        )
        walk = gpd.sjoin(mid, places, predicate="within")
        walk = walk.assign(lw=walk["평균 경사"] * walk["길이(m)"]).groupby("상권 id")
        out["보행로 평균 경사"] = walk["lw"].sum() / walk["길이(m)"].sum()
        out["보행로 길이(km)"] = walk["길이(m)"].sum() / 1000
        return out
