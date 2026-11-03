"""'이 자리 어때요?'(frontend/js/spot/)가 쓰는 보행망·버스 정류장 화면 자료.

실행: .venv/bin/python -m backend.build.spot_data   실제 자료 → data/processed/spot (git 제외, backend/build/spot_base.py 와 한 벌)
      가상 화면 자료(data/sample/web)는 이 실제 자료로 .venv/bin/python -m backend.build --sample 이 함께 만든다(sample_data.py).
입력: data/osm/walking_network/graph.npz   OSM 보행망(노드 좌표 EPSG:5179, 연결 길이 m). 원본 보행망을 10m 이하로 쪼갠 것
      data/bus/bus-stops.json               부산 버스 정류장 위치·경유 노선(공공데이터포털 정류소 정보에서 정리한 것)
      data/interim/dem/busan_dtm_5m.tif     5m 높이 지도(EPSG:5179, 브이월드 등고선·표고점으로 만든 것). 연결마다 방향별 오르막을 잰다
      세 파일이 없으면 만들지 않고 멈춘다. 화면은 이 자료가 없어도 뜨고, '이 자리 어때요?'는 직선거리만 쓴다.
      data/interim/walk_access/수치지형도_계단_부산.gpkg   국토지리정보원 연속수치지형도 계단 면(N3A_C0390000 부산 3,900개, EPSG:5179, 브이월드, CC BY).
          없어도 만든다(그때는 spot-stairs.json 을 쓰지 않고 화면은 계단 줄을 뺀다).
출력: spot-walk.bin    축약 보행망(갈림길·끝점·정류장 연결점 + 100m 마다 한 점)과 연결마다 방향별 오르막. 이진 배치는 SPOT_WALK_LAYOUT
      spot-stops.json  보행망 배치 정보, 좌표 기준, 정류장 [x, y, 이름, 노선 수, 보행망 노드, 붙는 거리 m, 경유 노선 번호 목록, 정류소 구분(일반·마을·'')]
      spot-stairs.json 계단 [경도, 위도(면 중심), 닿는 축약 연결 번호 목록(spot-walk.bin 의 연결 순서), 구조 코드(STRU)].
          '닿는 연결': 계단 면에서 STAIR_TOUCH_M(10m) 안에 있는 원본 보행망 조각(10m 이하)이 들어간 축약 연결. 화면에 개수만 보이고
          보행 거리·점수에는 쓰지 않는다. spot-walk.bin(SPW2) 배치는 그대로다.

오르막: 노드 높이를 높이 지도에서 읽어 원본 연결(10m 이하)마다 올라간 높이만 방향별로 더한다(내리막은 0).
경사가 CLIMB_MIN_GRADE(3%) 미만인 오르막은 높이 지도 잡음으로 보고 0으로 둔다.
높이 지도 밖·값 없음·지상이 아닌 노드(ground=False, 다리·터널 등으로 봄)가 한쪽이라도 있으면 그 연결의 오르막은 양방향 0이다.
화면이 이 오르막을 평지 거리로 바꿔 더한다(성인 남성 기준: 평지 시속 WALK_SPEED_KMH, 오르막 CLIMB_M_PER_MINUTE m 마다 1분 추가).

좌표는 부산 안 평면 좌표(m)로 저장한다: x = (경도 − 128.70) × 111320·cos35.15°, y = (위도 − 34.85) × 110950.
화면(SpotAnalyzer.js)이 같은 식으로 경위도를 바꾸므로 두 곳의 상수를 같이 고친다.

가상 화면 자료에서 무엇이 실제이고 가상인지는 backend/build/sample_data.py 머리말에 적는다.
"""

from __future__ import annotations

import argparse
import heapq
import json
import random
import struct
from pathlib import Path

import numpy as np

from ..paths import DATA
from .screen_data_builder import CLIMB_M_PER_MINUTE, WALK_SPEED_KMH
from .spot_base import SPOT_DATA

WALK_GRAPH = DATA / "osm" / "walking_network" / "graph.npz"
BUS_STOPS = DATA / "bus" / "bus-stops.json"
WALK_DEM = DATA / "interim" / "dem" / "busan_dtm_5m.tif"
# 공공데이터포털 '부산광역시_버스 정류소 정보(SHP)_20260912'(15084251, 이용허락범위 제한 없음)의 속성 파일. 있으면 대조에 쓴다(없어도 만든다).
# 노선 정보가 없어 정류장 자료를 대신하지는 않고, 위치 대조와 정류소 구분(일반·마을)에만 쓴다.
BUS_SHP_DBF = DATA / "bus" / "raw" / "bus_stops_shp" / "tl_bus_station_info.dbf"
SHP_MATCH_M = 30  # 우리 정류장과 SHP 정류소를 같은 곳으로 보는 거리
OSM_URL = "https://download.geofabrik.de/asia/south-korea.html"
# 정류장 자료의 원출처: 부산광역시 부산버스정보시스템(BIMS)에서 내려받은 bus-stations.xls·bus-lines.xls 를 정리한 것(정류소 기준일 2026-10-06,
# 팀 연구 저장소 data/catalog/commercial-enrichment-v1.json). 같은 시스템의 공공데이터포털 등록본:
#   부산광역시_부산버스정보시스템(OpenAPI) https://www.data.go.kr/data/15092750/openapi.do — 이용허락범위 제한 없음(팀 수집 manifest 기록)
#   부산광역시_버스 정류소 정보(SHP) https://www.data.go.kr/data/15084251/fileData.do — 이용허락범위 제한 없음(포털 메타데이터, 수정 2025-09-02)
BUS_URL = "https://www.data.go.kr/data/15092750/openapi.do"

# 화면과 같은 평면 좌표 기준(frontend/js/spot/SpotAnalyzer.js)
LON0, LAT0 = 128.7, 34.85
KX, KY = 111320 * np.cos(np.radians(35.15)), 110950
STOP_SNAP_M = 60  # 정류장을 보행망에 붙이는 최대 거리
SPLIT_M = 100  # 갈림길 사이 길이 이보다 길면 중간에 점을 남긴다(화면에서 점포를 길에 붙일 때 직선 근사 오차를 줄임)
SEED = 20261013
# 오르막 1m 를 평지 몇 m 로 칠지(성인 남성 기준, 사용자가 정한 값). 화면 SpotAnalyzer.js 의 CLIMB_FLAT_M 과 같은 식(검산용)
CLIMB_FLAT_M = WALK_SPEED_KMH * 1000 / 60 / CLIMB_M_PER_MINUTE
# 조각의 오르막이 길이의 3% 미만이면 0으로 본다. 높이 지도(등고선 보간)의 잔 떨림이 평지에서 조각마다 0.2m쯤 쌓여
# 서면 같은 평지도 닿는 범위가 11% 줄었다. 3% 미만을 무시하면 평지는 오르막 없을 때의 98%, 산복도로의 오르막은
# 97% 이상 남는다(서면·남포동·감천·영주동으로 확인). 자료 잡음을 걷어내려고 정한 값.
CLIMB_MIN_GRADE = 0.03
# 이진 파일 배치: 머리 16바이트('SPW2', 노드 수 u32, 연결 수 u32, 예비 u32) 뒤에 x·y(u16, m) / 4바이트 정렬 / u·v(u32) /
# 길이(u16, 0.1m) / u→v 오르막(u16, 0.1m) / v→u 오르막(u16, 0.1m). 'SPW1'은 오르막 두 배열이 없던 옛 배치
SPOT_WALK_LAYOUT = "SPW2"
# 계단(국토지리정보원 연속수치지형도 N3A_C0390000 을 부산으로 자른 것). 1:5,000 기준이라 폭 3m 미만 계단은 들어 있지 않다(data/manifest.csv).
STAIRS = DATA / "interim" / "walk_access" / "수치지형도_계단_부산.gpkg"
STAIRS_URL = "https://www.vworld.kr/dtmk/dtmk_ntads_s002.do?svcCde=MK&dsId=30164"
# 계단 면에서 이 거리(m) 안에 있는 보행망 조각을 '계단과 닿는 길'로 본다. 사용자가 정한 값(처음 5m 는 부산 계단의 29%만 길에 닿아 10m 로 넓힘).
STAIR_TOUCH_M = 10
# 넣을 구조 코드(사용자가 정함). SRD001·SRD002 의 뜻은 코드표 원문으로 확인하지 못했다(연구 노트에 '구조(계단/스탠드)' 항목만 있음).
# SRD002(부산 188개)는 이름이 학교·체육공원이 많고 면이 커서(중앙값 101㎡, SRD001 은 27㎡) 운동장 스탠드로 추정해 뺀다.
STAIR_STRU = ("SRD001",)


def to5179(lon, lat):
    """경위도(GRS80) → EPSG:5179 정방향."""
    a = 6378137.0
    f = 1 / 298.257222101
    e2 = f * (2 - f)
    ep2 = e2 / (1 - e2)
    k0 = 0.9996
    lat0, lon0 = np.radians(38.0), np.radians(127.5)

    def m(p):
        return a * (
            (1 - e2 / 4 - 3 * e2**2 / 64 - 5 * e2**3 / 256) * p
            - (3 * e2 / 8 + 3 * e2**2 / 32 + 45 * e2**3 / 1024) * np.sin(2 * p)
            + (15 * e2**2 / 256 + 45 * e2**3 / 1024) * np.sin(4 * p)
            - (35 * e2**3 / 3072) * np.sin(6 * p)
        )

    p, lam = np.radians(np.asarray(lat, float)), np.radians(np.asarray(lon, float))
    n = a / np.sqrt(1 - e2 * np.sin(p) ** 2)
    t, c = np.tan(p) ** 2, ep2 * np.cos(p) ** 2
    aa = (lam - lon0) * np.cos(p)
    x = (
        k0
        * n
        * (
            aa
            + (1 - t + c) * aa**3 / 6
            + (5 - 18 * t + t**2 + 72 * c - 58 * ep2) * aa**5 / 120
        )
    )
    y = k0 * (
        m(p)
        - m(lat0)
        + n
        * np.tan(p)
        * (
            aa**2 / 2
            + (5 - t + 9 * c + 4 * c**2) * aa**4 / 24
            + (61 - 58 * t + t**2 + 600 * c - 330 * ep2) * aa**6 / 720
        )
    )
    return x + 1_000_000, y + 2_000_000


def from5179(x, y):
    """EPSG:5179 → 경위도. 정방향 식을 뉴턴법으로 되풀어 푼다(오차 1cm 미만)."""
    lon, lat = np.full(len(x), 129.05), np.full(len(x), 35.15)
    for _ in range(8):
        fx, fy = to5179(lon, lat)
        dx, dy = x - fx, y - fy
        h = 1e-5
        ax, ay = to5179(lon + h, lat)
        bx, by = to5179(lon, lat + h)
        j11, j21, j12, j22 = (ax - fx) / h, (ay - fy) / h, (bx - fx) / h, (by - fy) / h
        det = j11 * j22 - j12 * j21
        lon += (j22 * dx - j12 * dy) / det
        lat += (-j21 * dx + j11 * dy) / det
    return lon, lat


def local_xy(lon, lat):
    return (np.asarray(lon) - LON0) * KX, (np.asarray(lat) - LAT0) * KY


def dijkstra(indptr, nbr, w, src, limit):
    """src 에서 limit(m)까지의 최단거리 {노드: 거리}. 검산용."""
    dist, heap = {src: 0.0}, [(0.0, src)]
    while heap:
        d, a = heapq.heappop(heap)
        if d > dist.get(a, 1e18):
            continue
        for p in range(indptr[a], indptr[a + 1]):
            b, nd = nbr[p], d + w[p]
            if nd <= limit and nd < dist.get(b, 1e18):
                dist[b] = nd
                heapq.heappush(heap, (nd, b))
    return dist


class SpotDataBuilder:
    """보행망을 축약하고 정류장을 붙여 '이 자리 어때요?' 화면 자료 두 파일을 쓴다."""

    def __init__(self, graph: Path = WALK_GRAPH, stops: Path = BUS_STOPS):
        self.graph, self.stops = Path(graph), Path(stops)

    def build(self):
        missing = [
            str(p) for p in (self.graph, self.stops, WALK_DEM) if not p.is_file()
        ]
        if missing:
            raise SystemExit("입력 자료가 없습니다: " + ", ".join(missing))
        out = SPOT_DATA
        out.mkdir(parents=True, exist_ok=True)
        walk, keep_info = self._walk()
        stops = self._stops(keep_info)
        (out / "spot-walk.bin").write_bytes(walk["bin"])
        stairs = self._stairs(keep_info)
        if stairs is not None:
            stairs["meta"]["walk_edges"] = walk["edges"]  # 화면이 같은 보행망의 연결 번호인지 확인할 때 쓴다
            (out / "spot-stairs.json").write_text(json.dumps(stairs, ensure_ascii=False, separators=(",", ":")), "utf-8")
        payload = {
            "meta": {
                "origin": [LON0, LAT0],
                "k": [round(float(KX), 6), KY],
                "walk": {
                    "layout": SPOT_WALK_LAYOUT,
                    "nodes": walk["nodes"],
                    "edges": walk["edges"],
                    "split_m": SPLIT_M,
                    "source": "OpenStreetMap 보행망(ODbL) · 갈림길·끝점·정류장 연결점과 100m 마다 한 점만 남겨 축약 · 오르막 반영(높이: 국토지리정보원 연속수치지형도 등고선·표고점, 브이월드, CC BY)",
                    "source_url": OSM_URL,
                    "climb": f"오르막 {CLIMB_M_PER_MINUTE}m = 1분, 평지 시속 {WALK_SPEED_KMH}km, 성인 남성 기준, 경사 3% 미만 오르막은 무시",
                },
                "stops": {
                    "count": len(stops),
                    "snap_m": STOP_SNAP_M,
                    "shp_check": self.shp_check,
                    "source": "부산광역시 부산버스정보시스템(BIMS) 정류소·노선 자료를 정리한 정류장 위치·경유 노선(기준일 2026-10-06) · 공공데이터포털 15092750·15084251, 이용허락범위 제한 없음",
                    "source_url": BUS_URL,
                },
                "sample": False,
                "note": "",
            },
            "stops": stops,
        }
        (out / "spot-stops.json").write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")), "utf-8"
        )
        print(
            f"보행망 노드 {walk['nodes']:,} · 연결 {walk['edges']:,} · 정류장 {len(stops):,} → {out}"
        )
        for name in ("spot-walk.bin", "spot-stops.json", "spot-stairs.json"):
            if (out / name).is_file():
                print(f"  {name} {(out / name).stat().st_size / 1e6:.2f} MB")

    # ── 보행망 축약 ──
    def _walk(self):
        g = np.load(self.graph)
        xy, ground, u, v, length = (
            g["xy"],
            g["ground"],
            g["u"].astype(np.int64),
            g["v"].astype(np.int64),
            g["length"],
        )
        n = len(xy)
        # 양방향 연결을 한 번씩만(같은 쌍은 짧은 쪽)
        key = np.minimum(u, v) * n + np.maximum(u, v)
        order = np.lexsort((length, key))
        key, length, first = key[order], length[order], np.ones(len(order), bool)
        first[1:] = key[1:] != key[:-1]
        a, b, w = key[first] // n, key[first] % n, length[first]
        ok = a != b
        a, b, w = a[ok], b[ok], w[ok]
        # 방향별 오르막(a→b 로 갈 때 올라가는 높이, b→a 로 갈 때 올라가는 높이). 높이를 모르는 노드가 끼면 둘 다 0.
        # 경사가 CLIMB_MIN_GRADE 미만인 오르막은 높이 지도 잡음으로 보고 0으로 둔다(축약해서 더하기 전에)
        z = self._heights(xy, ground)
        known = np.isfinite(z[a]) & np.isfinite(z[b])
        dz = np.where(known, z[b] - z[a], 0.0)
        min_up = CLIMB_MIN_GRADE * w
        up_ab, up_ba = np.where(dz >= min_up, dz, 0.0), np.where(
            -dz >= min_up, -dz, 0.0
        )
        src, dst, ww = np.r_[a, b], np.r_[b, a], np.r_[w, w]
        order = np.argsort(src, kind="stable")
        nbr, wt = dst[order], ww[order]
        # 칸(방향 있는 연결)마다 원본 연결 번호(a·b·w 의 순서). 계단이 닿는 원본 조각 → 축약 연결을 찾을 때 쓴다
        seg_of = np.r_[np.arange(len(a)), np.arange(len(a))][order]
        # upf: 이 칸 방향(src→dst)으로 갈 때 오르막, upb: 반대 방향(dst→src)으로 갈 때 오르막
        upf, upb = np.r_[up_ab, up_ba][order], np.r_[up_ba, up_ab][order]
        indptr = np.zeros(n + 1, np.int64)
        np.add.at(indptr, src + 1, 1)
        indptr = np.cumsum(indptr)
        deg = np.diff(indptr)

        # 정류장 연결점(지상 노드)
        stops = self._stop_records()
        sx, sy = to5179(
            np.array([s["lon"] for s in stops]), np.array([s["lat"] for s in stops])
        )
        snap_node, snap_d = self._snap(xy, ground, sx, sy)

        keep = deg != 2
        keep[deg == 0] = False
        keep[snap_node[snap_node >= 0]] = True

        # 1차: 갈림길 사이가 SPLIT_M 보다 길면 중간 점을 남길 노드로 표시한다(양쪽 끝에서 한 번씩 걸으므로 점이 조금 더 남을 수 있다)
        marks = np.zeros(n, bool)
        for k in np.where(keep)[0]:
            for p in range(indptr[k], indptr[k + 1]):
                prev, cur, acc = k, nbr[p], wt[p]
                while not keep[cur] and cur != k:
                    if acc >= SPLIT_M:
                        marks[cur] = True
                        acc = 0.0
                    q0, q1 = indptr[cur], indptr[cur] + 1
                    q = q1 if nbr[q0] == prev else q0
                    prev, cur, acc = cur, nbr[q], acc + wt[q]
        keep |= marks

        # 2차: 남길 노드끼리 잇는 연결을 만든다. 길이와 오르막을 방향별로 더한다(작은 번호 → 큰 번호 방향을 앞에 둔다).
        # 같은 두 노드 사이 길이 여럿이면(양쪽에서 두 번 나오는 같은 길 포함) 길이·양방향 걷는 값이 모두 나은 쪽만 남기고,
        # 하나는 짧고 다른 하나는 덜 가파르면 둘 다 남긴다(어느 방향으로든 최단값이 축약 전과 같도록).
        def cost(c):
            return c[0] + c[1] * CLIMB_FLAT_M, c[0] + c[2] * CLIMB_FLAT_M

        def worse(c, o):  # c 가 o 보다 나은 점이 없음
            (cf, cb), (of, ob) = cost(c), cost(o)
            return c[0] >= o[0] - 1e-6 and cf >= of - 1e-6 and cb >= ob - 1e-6

        edges = {}
        # 원본 연결 → 그 연결이 들어간 축약 연결의 두 끝(남길 노드 쌍). 끝으로 돌아오는 고리 길은 축약에서 빠지므로 -1 그대로
        seg_pair = np.full((len(a), 2), -1, np.int64)
        for k in np.where(keep)[0]:
            for p in range(indptr[k], indptr[k + 1]):
                prev, cur, acc, fu, bu = k, nbr[p], wt[p], upf[p], upb[p]
                chain = [seg_of[p]]
                while not keep[cur]:
                    q0, q1 = indptr[cur], indptr[cur] + 1
                    q = q1 if nbr[q0] == prev else q0
                    prev, cur, acc, fu, bu = (
                        cur,
                        nbr[q],
                        acc + wt[q],
                        fu + upf[q],
                        bu + upb[q],
                    )
                    chain.append(seg_of[q])
                    if cur == k:
                        break
                if cur == k:
                    continue
                e, c = (k, cur) if k < cur else (cur, k), (
                    (acc, fu, bu) if k < cur else (acc, bu, fu)
                )
                seg_pair[chain] = e
                have = edges.setdefault(e, [])
                if any(worse(c, o) for o in have):
                    continue
                have[:] = [o for o in have if not worse(o, c)] + [c]
        kept = np.where(keep)[0]
        new_id = np.full(n, -1, np.int64)
        new_id[kept] = np.arange(len(kept))
        rows = [(x, y, *c) for (x, y), cs in edges.items() for c in cs]
        # 남길 노드 쌍 → 그 쌍의 첫 축약 연결 번호. 같은 쌍 사이 길이 여럿이어도 화면의 '닿은 길'은 두 끝의 거리로만 정해지므로 하나면 된다
        first_row, i = {}, 0
        for pair, cs in edges.items():
            first_row[pair] = i
            i += len(cs)
        eu = np.array([new_id[r[0]] for r in rows], np.uint32)
        ev = np.array([new_id[r[1]] for r in rows], np.uint32)
        el, e_up, e_down = (np.array([r[i] for r in rows]) for i in (2, 3, 4))
        assert (
            max(el.max(), e_up.max(), e_down.max()) < 6553.5
        ), "연결 길이·오르막이 u16(0.1m) 범위를 넘습니다"
        parallel = len(rows) - len(edges)
        climbing = float(np.mean((e_up > 0) | (e_down > 0)))
        print(
            f"오르막: 높이를 아는 원본 연결 {known.mean() * 100:.1f}% · 축약 연결 중 오르막이 있는 것 {climbing * 100:.1f}% · 같은 두 점 사이 덜 가파른 길로 더 남긴 연결 {parallel:,}"
        )
        self._check(indptr, nbr, wt, upf, kept, eu, ev, el, e_up, e_down)

        lon, lat = from5179(xy[kept, 0], xy[kept, 1])
        lx, ly = local_xy(lon, lat)
        assert lx.min() >= 0 and ly.min() >= 0 and lx.max() < 65535 and ly.max() < 65535
        m = len(eu)
        head = struct.pack("<4sIII", SPOT_WALK_LAYOUT.encode(), len(kept), m, 0)
        body = [
            np.round(lx).astype("<u2").tobytes(),
            np.round(ly).astype("<u2").tobytes(),
        ]
        pad = (-len(head) - 4 * len(kept)) % 4  # u32 배열을 4바이트 경계에 맞춘다
        body.append(b"\0" * pad)
        body += [eu.astype("<u4").tobytes(), ev.astype("<u4").tobytes()]
        body += [
            np.round(arr * 10).astype("<u2").tobytes() for arr in (el, e_up, e_down)
        ]
        return {
            "bin": head + b"".join(body),
            "nodes": int(len(kept)),
            "edges": int(m),
        }, {
            "new_id": new_id,
            "snap_node": snap_node,
            "snap_d": snap_d,
            "stops": stops,
            "xy": xy,
            "seg_ab": (a, b),
            "seg_pair": seg_pair,
            "first_row": first_row,
        }

    def _stairs(self, info):
        """계단 면마다 대표점(면 중심, 경위도)과 닿는 축약 연결 번호. 계단 자료가 없으면 None."""
        if not STAIRS.is_file():
            print("  계단 자료 없음 → spot-stairs.json 을 쓰지 않음:", STAIRS)
            return None
        import geopandas as gpd
        import shapely

        g = gpd.read_file(STAIRS)
        assert g.crs and g.crs.to_epsg() == 5179, g.crs
        by_stru = {str(k): int(v) for k, v in g["STRU"].value_counts().items()}
        g = g[g["STRU"].isin(STAIR_STRU)].reset_index(drop=True)
        xy, (a, b), seg_pair, first_row = info["xy"], info["seg_ab"], info["seg_pair"], info["first_row"]
        # 원본 조각(10m 이하) 중 축약 연결에 들어간 것만 선분으로 만들어 계단 면과 STAIR_TOUCH_M 안인지 본다
        ok = np.where(seg_pair[:, 0] >= 0)[0]
        lines = shapely.linestrings(np.stack([xy[a[ok]], xy[b[ok]]], axis=1))
        tree = shapely.STRtree(lines)
        stair_i, line_i = tree.query(g.geometry.values, predicate="dwithin", distance=STAIR_TOUCH_M)
        touch = [set() for _ in range(len(g))]
        for si, li in zip(stair_i, line_i):
            u, v = seg_pair[ok[li]]
            touch[si].add(first_row[(int(u), int(v))])
        cen = g.geometry.centroid
        lon, lat = from5179(cen.x.values, cen.y.values)
        rows = [[round(float(lon[i]), 6), round(float(lat[i]), 6), sorted(touch[i]), str(g["STRU"].iloc[i])] for i in range(len(g))]
        on_walk = sum(1 for r in rows if r[2])
        print(f"계단: 부산 {sum(by_stru.values()):,}개({by_stru}) 중 {len(rows):,}개 넣음 · 보행망 {STAIR_TOUCH_M}m 안 {on_walk:,}개")
        return {
            "meta": {
                "attribution": "국토지리정보원 연속수치지형도(브이월드), CC BY",
                "source": "국토지리정보원 연속수치지형도 계단(N3A_C0390000), 브이월드, CC BY",
                "source_url": STAIRS_URL,
                "period": "브이월드 갱신 2026-09-21",
                "count": len(rows),
                "on_walk": on_walk,
                "touch_m": STAIR_TOUCH_M,
                "stru": list(STAIR_STRU),
                "by_stru": by_stru,
                "note": "1:5,000 지형도라 폭 3m 미만 계단은 수록 대상이 아님. 구조 코드 SRD002 는 운동장 스탠드로 추정해 뺌(코드표 원문 미확인). 화면에는 개수만 보이고 보행 거리·점수에는 반영하지 않음. 대표점은 면 중심",
                "sample": False,
            },
            "stairs": rows,
        }

    def _heights(self, xy, ground):
        """노드마다 높이 지도(5m 칸)에서 읽은 높이(m). 지도 밖·값 없음·지상이 아닌 노드는 nan."""
        import rasterio

        with rasterio.open(WALK_DEM) as src:
            band, nodata, (h, w), t = src.read(1), src.nodata, src.shape, src.transform
        col = np.floor((xy[:, 0] - t.c) / t.a).astype(np.int64)
        row = np.floor((xy[:, 1] - t.f) / t.e).astype(np.int64)
        inside = (col >= 0) & (col < w) & (row >= 0) & (row < h)
        z = np.full(len(xy), np.nan)
        z[inside] = band[row[inside], col[inside]]
        if nodata is not None:
            z[z == nodata] = np.nan
        z[~ground] = np.nan
        print(
            f"높이: 노드 {len(xy):,}개 중 {np.isfinite(z).sum():,}개 읽음(지도 밖 {(~inside).sum():,} · 지상 아님 {(~ground).sum():,})"
        )
        return z

    def _check(self, indptr, nbr, wt, upf, kept, eu, ev, el, e_up, e_down):
        """축약 전후 최단거리(길이만, 그리고 길이 + 오르막 × CLIMB_FLAT_M)가 같은지 몇 쌍으로 확인한다. 다르면 멈춘다."""
        k = len(kept)
        src, dst = np.r_[eu, ev].astype(np.int64), np.r_[ev, eu].astype(np.int64)
        order = np.argsort(src, kind="stable")
        cnbr, cw = dst[order], np.r_[el, el][order]
        cclimb = (np.r_[el, el] + np.r_[e_up, e_down] * CLIMB_FLAT_M)[order]
        climb = wt + upf * CLIMB_FLAT_M
        cptr = np.zeros(k + 1, np.int64)
        np.add.at(cptr, src + 1, 1)
        cptr = np.cumsum(cptr)
        for label, full_w, small_w in (
            ("최단거리", wt, cw),
            ("오르막 포함 최단값", climb, cclimb),
        ):
            rng = random.Random(SEED)
            pairs = worst = 0
            for s in rng.sample(range(k), 12):
                full = dijkstra(indptr, nbr, full_w, int(kept[s]), 1500)
                small = dijkstra(cptr, cnbr, small_w, s, 1500)
                for t, d in small.items():
                    d0 = full.get(int(kept[t]))
                    if d0 is not None and d <= 1400:
                        worst = max(worst, abs(d - d0))
                        pairs += 1
            assert (
                pairs > 100 and worst < 0.05
            ), f"보행망 축약 검산 실패({label}): {pairs}쌍, 최대 차이 {worst:.3f}m"
            print(f"축약 검산: {pairs:,}쌍 {label} 일치(최대 차이 {worst:.3f}m)")

    # ── 정류장 ──
    def _stop_records(self):
        rows = json.loads(self.stops.read_text("utf-8"))["records"]
        out = []
        for r in rows:
            if not r.get("coordinate_valid") or "부산광역시" not in r.get("cities", []):
                continue
            lon, lat = float(r["coordinates"][0][0]), float(r["coordinates"][0][1])
            ids = sorted(set(r.get("routes") or []))
            out.append(
                {
                    "lon": lon,
                    "lat": lat,
                    "name": (r.get("names") or [""])[0],
                    "routes": len(ids),
                    "route_ids": ids,
                }
            )
        return out

    def _shp_kinds(self, stops):
        """정류장마다 SHP_MATCH_M 안 가장 가까운 공식 정류소의 구분('일반'·'마을'). 없으면 ''. SHP 파일이 없으면 모두 ''."""
        if not BUS_SHP_DBF.is_file():
            print("  정류소 SHP 없음 → 정류소 구분은 비움:", BUS_SHP_DBF.name)
            return [""] * len(stops), None
        raw = BUS_SHP_DBF.read_bytes()
        n, head, size = struct.unpack("<I", raw[4:8])[0], *struct.unpack(
            "<HH", raw[8:12]
        )
        fields, pos = [], 32
        while raw[pos] != 0x0D:
            fields.append((raw[pos : pos + 11].split(b"\0")[0].decode(), raw[pos + 16]))
            pos += 32
        shp = []
        for k in range(n):
            rec, at, row = raw[head + k * size : head + (k + 1) * size], 1, {}
            for name, ln in fields:
                row[name] = rec[at : at + ln].decode("utf-8", "replace").strip()
                at += ln
            shp.append(row)
        sx, sy = local_xy(
            [float(r["gpsx"]) for r in shp], [float(r["gpsy"]) for r in shp]
        )
        cell, grid = 50.0, {}
        for j, (x, y) in enumerate(zip(sx, sy)):
            grid.setdefault((int(x // cell), int(y // cell)), []).append(j)
        ox, oy = local_xy([s["lon"] for s in stops], [s["lat"] for s in stops])
        kinds = []
        for x, y in zip(ox, oy):
            best, kind = SHP_MATCH_M, ""
            for da in (-1, 0, 1):
                for db in (-1, 0, 1):
                    for j in grid.get((int(x // cell) + da, int(y // cell) + db), ()):
                        d = float(np.hypot(sx[j] - x, sy[j] - y))
                        if d <= best:
                            best, kind = d, shp[j]["stoptype"]
            kinds.append(kind)
        matched = sum(1 for k in kinds if k)
        print(
            f"정류소 SHP {n:,}개와 대조: 우리 정류장 {len(stops):,}개 중 {matched:,}개({matched / len(stops) * 100:.0f}%)가 {SHP_MATCH_M}m 안에 있음"
        )
        return kinds, {"count": n, "matched": matched, "match_m": SHP_MATCH_M}

    def _snap(self, xy, ground, sx, sy):
        """정류장마다 STOP_SNAP_M 안의 가장 가까운 지상 보행망 노드. 없으면 -1."""
        cell = 50.0
        gidx = np.where(ground)[0]
        cx, cy = np.floor(xy[gidx, 0] / cell).astype(np.int64), np.floor(
            xy[gidx, 1] / cell
        ).astype(np.int64)
        grid = {}
        for i, a, b in zip(gidx, cx, cy):
            grid.setdefault((a, b), []).append(i)
        node, dist = np.full(len(sx), -1, np.int64), np.full(len(sx), np.inf)
        for j, (x, y) in enumerate(zip(sx, sy)):
            a, b = int(x // cell), int(y // cell)
            for da in (-2, -1, 0, 1, 2):
                for db in (-2, -1, 0, 1, 2):
                    for i in grid.get((a + da, b + db), ()):
                        d = float(np.hypot(xy[i, 0] - x, xy[i, 1] - y))
                        if d < dist[j]:
                            node[j], dist[j] = i, d
        node[dist > STOP_SNAP_M] = -1
        return node, dist

    def _stops(self, info):
        stops, new_id, snap_node, snap_d = (
            info["stops"],
            info["new_id"],
            info["snap_node"],
            info["snap_d"],
        )
        kinds, self.shp_check = self._shp_kinds(stops)
        # 경유 노선(이름 → 번호). 화면이 '걸어서 400m 안 서로 다른 노선 수'를 셀 때 쓴다.
        names = sorted({n for s in stops for n in s["route_ids"]})
        index = {n: i for i, n in enumerate(names)}
        routes = [(s["routes"], [index[n] for n in s["route_ids"]]) for s in stops]
        lx, ly = local_xy([s["lon"] for s in stops], [s["lat"] for s in stops])
        rows = []
        for i, s in enumerate(stops):
            node = int(new_id[snap_node[i]]) if snap_node[i] >= 0 else -1
            rows.append(
                [
                    round(float(lx[i]), 1),
                    round(float(ly[i]), 1),
                    s["name"],
                    int(routes[i][0]),
                    node,
                    round(float(snap_d[i]), 1) if node >= 0 else None,
                    routes[i][1],
                    kinds[i],
                ]
            )
        return rows


def main():
    parser = argparse.ArgumentParser(
        prog="python -m backend.build.spot_data",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.parse_args()
    SpotDataBuilder().build()


if __name__ == "__main__":
    main()
