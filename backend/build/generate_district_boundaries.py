
import json
from pathlib import Path

from shapely.geometry import shape, mapping
from shapely.ops import unary_union


ROOT = Path(__file__).resolve().parents[2]

SOURCE = (
    ROOT
    / "data"
    / "boundary"
    / "processed"
    / "부산_행정동_경계_20260701.geojson"
)

OUTPUT = ROOT / "frontend" / "district-boundaries.js"

OUTPUT = ROOT / "frontend" / "district-boundaries.js"


def main():
    if not SOURCE.exists():
        raise FileNotFoundError(f"원본 경계 파일을 찾을 수 없습니다: {SOURCE}")

    raw = json.loads(SOURCE.read_text(encoding="utf-8-sig"))

    district_geometries = {}

    for feature in raw["features"]:
        properties = feature["properties"]
        district = properties.get("sggnm")

        if not district:
            continue

        geometry = shape(feature["geometry"])
        district_geometries.setdefault(district, []).append(geometry)

    features = []

    for district, geometries in sorted(district_geometries.items()):
        merged = unary_union(geometries)

        features.append({
            "type": "Feature",
            "properties": {
                "name": district,
                "district": district,
            },
            "geometry": mapping(merged),
        })

    collection = {
        "type": "FeatureCollection",
        "features": features,
    }

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        "window.DISTRICT_BOUNDARIES="
        + json.dumps(
            collection,
            ensure_ascii=False,
            separators=(",", ":"),
        )
        + ";\n",
        encoding="utf-8",
    )

    print(f"생성 완료: {OUTPUT}")
    print(f"구·군 개수: {len(features)}")


if __name__ == "__main__":
    main()
