"""카탈로그: 두 화면 단위의 이름·지표·업종 목록."""

from __future__ import annotations

from ..screen_data import ScreenData
from .units import UNIT_LABELS, UNITS


class Catalog:
    """화면 자료에서 읽은 이름 목록. 모델 프롬프트와 요청 검사, 받아 적은 글 고치기가 같이 쓴다.

    areas       {단위: {ID: 이름}}   행정동은 "남구 대연3동"처럼 구를 붙인다
    metrics     {단위: {지표 key: {"label", "definition", "unit"}}}
    industries  {"hotplace": [업종 이름…], "dong": [업종 묶음 이름…]}   세부 업종 247개는 넣지 않는다
    """

    def __init__(self, areas: dict, metrics: dict, industries: dict):
        self.areas, self.metrics, self.industries = areas, metrics, industries

    @classmethod
    def load(cls, screen_data: ScreenData) -> "Catalog":
        loaded = screen_data.read_globals("commercial-data.js")
        sources = {"hotplace": loaded["HOTPLACE_DATA"], "dong": loaded["COMMERCIAL_DATA"]}
        context_data = screen_data.read_json("commercial_context.json")
        areas, metrics = {}, {}
        for unit, data in sources.items():
            names = {}
            for row in data["records"]:
                name = row["name"]
                if unit == "dong" and " " not in name and row.get("district"):
                    name = row["district"] + " " + name  # 동 이름만 있으면 구를 붙인다
                names[str(row["id"])] = name
            areas[unit] = names
            metrics[unit] = {
                m["key"]: {k: m.get(k) for k in ("label", "definition", "unit")}
                for m in data["metrics"]
            }
        industries = {
            "hotplace": [row["name"] for row in context_data["hotplaces"]["industries"]],
            "dong": [group["label"] for group in context_data["groups"].values()],
        }
        return cls(areas, metrics, industries)

    def metric_keys(self) -> list:
        """두 단위 지표 key 의 합집합(순서 유지)."""
        keys = []
        for unit in UNITS:
            keys += [k for k in self.metrics[unit] if k not in keys]
        return keys

    def known(self, ids, unit) -> bool:
        """ids 가 모두 그 단위에 있는 ID 이고 겹치지 않는지."""
        return all(type(i) is str and i in self.areas[unit] for i in ids) and len(
            set(ids)
        ) == len(ids)

    def text(self) -> str:
        """프롬프트에 넣을 이름 목록. ID 는 넣지 않는다."""
        lines = []
        for unit in UNITS:
            label = UNIT_LABELS[unit]
            names = list(self.areas[unit].values())
            lines.append(f"[{unit} {label} {len(names)}곳] " + ", ".join(names))
        for unit in UNITS:
            items = [
                f"{k}={m['label']}({m['definition']}, {m['unit']})"
                for k, m in self.metrics[unit].items()
            ]
            lines.append(f"[{unit} 지표 key] " + "; ".join(items))
        lines.append("[hotplace 업종] " + ", ".join(self.industries["hotplace"]))
        lines.append("[dong 업종 묶음] " + ", ".join(self.industries["dong"]))
        return "\n".join(lines)
