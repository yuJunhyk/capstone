"""'이 자리 어때요?'(frontend/js/spot/)가 쓰는 보행망·버스 정류장 화면 자료.

실행: .venv/bin/python -m backend.build.spot_data            실제 자료 → data/processed/spot (git 제외, backend/build/spot_base.py 와 한 벌)
      .venv/bin/python -m backend.build.spot_data --sample   가상 화면 자료 → data/sample/web (git 에 올림)
입력: data/osm/walking_network/graph.npz   OSM 보행망(노드 좌표 EPSG:5179, 연결 길이 m). 원본 보행망을 10m 이하로 쪼갠 것
      data/bus/bus-stops.json               부산 버스 정류장 위치·경유 노선(공공데이터포털 정류소 정보에서 정리한 것)
      두 파일이 없으면 만들지 않고 멈춘다. 화면은 이 자료가 없어도 뜨고, '이 자리 어때요?'는 직선거리만 쓴다.
출력: spot-walk.bin    축약 보행망(갈림길·끝점·정류장 연결점 + 100m 마다 한 점). 이진 배치는 SPOT_WALK_LAYOUT
      spot-stops.json  보행망 배치 정보, 좌표 기준, 정류장 [x, y, 이름, 노선 수, 보행망 노드, 붙는 거리 m, 경유 노선 번호 목록, 정류소 구분(일반·마을·'')]

좌표는 부산 안 평면 좌표(m)로 저장한다: x = (경도 − 128.70) × 111320·cos35.15°, y = (위도 − 34.85) × 110950.
화면(SpotAnalyzer.js)이 같은 식으로 경위도를 바꾸므로 두 곳의 상수를 같이 고친다.

가상 화면 자료에서
    실제  보행망 모양(OSM, ODbL)·정류장 위치와 이름(행정동 경계·지하철 출입구처럼 지리 정보)
    가상  정류장별 경유 노선 수: 정류장끼리 통째로 바꿔 붙였다(SEED 고정). 어느 정류장의 노선 수도 그 정류장의 실제 값이 아니다.
"""

from __future__ import annotations

import argparse
import heapq
import json
import random
import struct
from pathlib import Path

import numpy as np

from ..paths import DATA, SAMPLE_DATA
from .spot_base import SPOT_DATA

WALK_GRAPH = DATA / "osm" / "walking_network" / "graph.npz"
BUS_STOPS = DATA / "bus" / "bus-stops.json"
# 공공데이터포털 '부산광역시_버스 정류소 정보(SHP)_20260912'(15084251, 이용허락범위 제한 없음)의 속성 파일. 있으면 대조에 쓴다(없어도 만든다).
# 노선 정보가 없어 정류장 자료를 대신하지는 않고, 위치 대조와 정류소 구분(일반·마을)에만 쓴다.
BUS_SHP_DBF = DATA / "raw" / "bus" / "tl_bus_station_info.dbf"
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
# 이진 파일 배치: 머리 16바이트('SPW1', 노드 수 u32, 연결 수 u32, 예비 u32) 뒤에 x·y(u16, m) / u·v(u32) / 길이(u16, 0.1m)
SPOT_WALK_LAYOUT = "SPW1"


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
    x = k0 * n * (aa + (1 - t + c) * aa**3 / 6 + (5 - 18 * t + t**2 + 72 * c - 58 * ep2) * aa**5 / 120)
    y = k0 * (
        m(p) - m(lat0)
        + n * np.tan(p) * (aa**2 / 2 + (5 - t + 9 * c + 4 * c**2) * aa**4 / 24 + (61 - 58 * t + t**2 + 600 * c - 330 * ep2) * aa**6 / 720)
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

    def build(self, sample: bool = False):
        missing = [str(p) for p in (self.graph, self.stops) if not p.is_file()]
        if missing:
            raise SystemExit("입력 자료가 없습니다: " + ", ".join(missing))
        out = SAMPLE_DATA if sample else SPOT_DATA
        out.mkdir(parents=True, exist_ok=True)
        walk, keep_info = self._walk()
        stops = self._stops(keep_info, sample)
        (out / "spot-walk.bin").write_bytes(walk["bin"])
        payload = {
            "meta": {
                "origin": [LON0, LAT0],
                "k": [round(float(KX), 6), KY],
                "walk": {
                    "layout": SPOT_WALK_LAYOUT,
                    "nodes": walk["nodes"],
                    "edges": walk["edges"],
                    "split_m": SPLIT_M,
                    "source": "OpenStreetMap 보행망(ODbL) · 갈림길·끝점·정류장 연결점과 100m 마다 한 점만 남겨 축약 · 경사 미반영",
                    "source_url": OSM_URL,
                },
                "stops": {
                    "count": len(stops),
                    "snap_m": STOP_SNAP_M,
                    "shp_check": self.shp_check,
                    "source": "부산광역시 부산버스정보시스템(BIMS) 정류소·노선 자료를 정리한 정류장 위치·경유 노선(기준일 2026-10-06) · 공공데이터포털 15092750·15084251, 이용허락범위 제한 없음",
                    "source_url": BUS_URL,
                },
                "sample": sample,
                "note": "가상 자료: 보행망 모양·정류장 위치와 이름은 실제, 정류장별 노선 수는 정류장끼리 바꿔 붙인 값" if sample else "",
            },
            "stops": stops,
        }
        (out / "spot-stops.json").write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), "utf-8")
        print(f"보행망 노드 {walk['nodes']:,} · 연결 {walk['edges']:,} · 정류장 {len(stops):,} → {out}")
        for name in ("spot-walk.bin", "spot-stops.json"):
            print(f"  {name} {(out / name).stat().st_size / 1e6:.2f} MB")

    # ── 보행망 축약 ──
    def _walk(self):
        g = np.load(self.graph)
        xy, ground, u, v, length = g["xy"], g["ground"], g["u"].astype(np.int64), g["v"].astype(np.int64), g["length"]
        n = len(xy)
        # 양방향 연결을 한 번씩만(같은 쌍은 짧은 쪽)
        key = np.minimum(u, v) * n + np.maximum(u, v)
        order = np.lexsort((length, key))
        key, length, first = key[order], length[order], np.ones(len(order), bool)
        first[1:] = key[1:] != key[:-1]
        a, b, w = key[first] // n, key[first] % n, length[first]
        ok = a != b
        a, b, w = a[ok], b[ok], w[ok]
        src, dst, ww = np.r_[a, b], np.r_[b, a], np.r_[w, w]
        order = np.argsort(src, kind="stable")
        nbr, wt = dst[order], ww[order]
        indptr = np.zeros(n + 1, np.int64)
        np.add.at(indptr, src + 1, 1)
        indptr = np.cumsum(indptr)
        deg = np.diff(indptr)

        # 정류장 연결점(지상 노드)
        stops = self._stop_records()
        sx, sy = to5179(np.array([s["lon"] for s in stops]), np.array([s["lat"] for s in stops]))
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
        # 2차: 남길 노드끼리 잇는 연결을 만든다(양쪽에서 두 번 나오므로 짧은 쪽 하나)
        edges = {}
        for k in np.where(keep)[0]:
            for p in range(indptr[k], indptr[k + 1]):
                prev, cur, acc = k, nbr[p], wt[p]
                while not keep[cur]:
                    q0, q1 = indptr[cur], indptr[cur] + 1
                    q = q1 if nbr[q0] == prev else q0
                    prev, cur, acc = cur, nbr[q], acc + wt[q]
                    if cur == k:
                        break
                if cur == k:
                    continue
                e = (min(k, cur), max(k, cur))
                if e not in edges or acc < edges[e]:
                    edges[e] = acc
        kept = np.where(keep)[0]
        new_id = np.full(n, -1, np.int64)
        new_id[kept] = np.arange(len(kept))
        eu = np.array([new_id[x] for x, _ in edges], np.uint32)
        ev = np.array([new_id[y] for _, y in edges], np.uint32)
        el = np.array(list(edges.values()))
        assert el.max() < 6553.5, "연결 길이가 u16(0.1m) 범위를 넘습니다"
        self._check(indptr, nbr, wt, kept, eu, ev, el)

        lon, lat = from5179(xy[kept, 0], xy[kept, 1])
        lx, ly = local_xy(lon, lat)
        assert lx.min() >= 0 and ly.min() >= 0 and lx.max() < 65535 and ly.max() < 65535
        m = len(eu)
        head = struct.pack("<4sIII", SPOT_WALK_LAYOUT.encode(), len(kept), m, 0)
        body = [np.round(lx).astype("<u2").tobytes(), np.round(ly).astype("<u2").tobytes()]
        pad = (-len(head) - 4 * len(kept)) % 4  # u32 배열을 4바이트 경계에 맞춘다
        body.append(b"\0" * pad)
        body += [eu.astype("<u4").tobytes(), ev.astype("<u4").tobytes(), np.round(el * 10).astype("<u2").tobytes()]
        return {"bin": head + b"".join(body), "nodes": int(len(kept)), "edges": int(m)}, {
            "new_id": new_id,
            "snap_node": snap_node,
            "snap_d": snap_d,
            "stops": stops,
        }

    def _check(self, indptr, nbr, wt, kept, eu, ev, el):
        """축약 전후 최단거리가 같은지 몇 쌍으로 확인한다. 다르면 멈춘다."""
        k = len(kept)
        src, dst = np.r_[eu, ev].astype(np.int64), np.r_[ev, eu].astype(np.int64)
        order = np.argsort(src, kind="stable")
        cnbr, cw = dst[order], np.r_[el, el][order]
        cptr = np.zeros(k + 1, np.int64)
        np.add.at(cptr, src + 1, 1)
        cptr = np.cumsum(cptr)
        rng = random.Random(SEED)
        pairs = worst = 0
        for s in rng.sample(range(k), 12):
            full = dijkstra(indptr, nbr, wt, int(kept[s]), 1500)
            small = dijkstra(cptr, cnbr, cw, s, 1500)
            for t, d in small.items():
                d0 = full.get(int(kept[t]))
                if d0 is not None and d <= 1400:
                    worst = max(worst, abs(d - d0))
                    pairs += 1
        assert pairs > 100 and worst < 0.05, f"보행망 축약 검산 실패: {pairs}쌍, 최대 차이 {worst:.3f}m"
        print(f"축약 검산: {pairs:,}쌍 최단거리 일치(최대 차이 {worst:.3f}m)")

    # ── 정류장 ──
    def _stop_records(self):
        rows = json.loads(self.stops.read_text("utf-8"))["records"]
        out = []
        for r in rows:
            if not r.get("coordinate_valid") or "부산광역시" not in r.get("cities", []):
                continue
            lon, lat = float(r["coordinates"][0][0]), float(r["coordinates"][0][1])
            ids = sorted(set(r.get("routes") or []))
            out.append({"lon": lon, "lat": lat, "name": (r.get("names") or [""])[0], "routes": len(ids), "route_ids": ids})
        return out

    def _shp_kinds(self, stops):
        """정류장마다 SHP_MATCH_M 안 가장 가까운 공식 정류소의 구분('일반'·'마을'). 없으면 ''. SHP 파일이 없으면 모두 ''."""
        if not BUS_SHP_DBF.is_file():
            print("  정류소 SHP 없음 → 정류소 구분은 비움:", BUS_SHP_DBF.name)
            return [""] * len(stops), None
        raw = BUS_SHP_DBF.read_bytes()
        n, head, size = struct.unpack("<I", raw[4:8])[0], *struct.unpack("<HH", raw[8:12])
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
        sx, sy = local_xy([float(r["gpsx"]) for r in shp], [float(r["gpsy"]) for r in shp])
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
        print(f"정류소 SHP {n:,}개와 대조: 우리 정류장 {len(stops):,}개 중 {matched:,}개({matched / len(stops) * 100:.0f}%)가 {SHP_MATCH_M}m 안에 있음")
        return kinds, {"count": n, "matched": matched, "match_m": SHP_MATCH_M}

    def _snap(self, xy, ground, sx, sy):
        """정류장마다 STOP_SNAP_M 안의 가장 가까운 지상 보행망 노드. 없으면 -1."""
        cell = 50.0
        gidx = np.where(ground)[0]
        cx, cy = np.floor(xy[gidx, 0] / cell).astype(np.int64), np.floor(xy[gidx, 1] / cell).astype(np.int64)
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

    def _stops(self, info, sample):
        stops, new_id, snap_node, snap_d = info["stops"], info["new_id"], info["snap_node"], info["snap_d"]
        kinds, self.shp_check = self._shp_kinds(stops)
        # 경유 노선(이름 → 번호). 화면이 '걸어서 400m 안 서로 다른 노선 수'를 셀 때 쓴다.
        names = sorted({n for s in stops for n in s["route_ids"]})
        index = {n: i for i, n in enumerate(names)}
        routes = [(s["routes"], [index[n] for n in s["route_ids"]]) for s in stops]
        if sample:
            random.Random(SEED).shuffle(routes)  # 가상 자료: 노선 수와 노선 목록을 정류장끼리 통째로 바꿔 붙인다
        lx, ly = local_xy([s["lon"] for s in stops], [s["lat"] for s in stops])
        rows = []
        for i, s in enumerate(stops):
            node = int(new_id[snap_node[i]]) if snap_node[i] >= 0 else -1
            rows.append([round(float(lx[i]), 1), round(float(ly[i]), 1), s["name"], int(routes[i][0]), node, round(float(snap_d[i]), 1) if node >= 0 else None, routes[i][1], kinds[i]])
        return rows


def main():
    parser = argparse.ArgumentParser(prog="python -m backend.build.spot_data", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--sample", action="store_true", help="가상 화면 자료(data/sample/web)로 쓴다")
    SpotDataBuilder().build(sample=parser.parse_args().sample)


if __name__ == "__main__":
    main()
