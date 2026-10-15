import json
from pathlib import Path

from shapely.geometry import shape, mapping
from shapely.ops import unary_union


ROOT = Path(__file__).resolve().parents[2]

SOURCE_DIR = ROOT / "data" / "boundary" / "processed"
SOURCE_FILES = list(SOURCE_DIR.glob("*20260701.geojson"))

if len(SOURCE_FILES) != 1:
    raise FileNotFoundError(
        f"Expected exactly one GeoJSON file in {SOURCE_DIR}, "
        f"found {len(SOURCE_FILES)}"
    )

SOURCE = SOURCE_FILES[0]
OUTPUT = ROOT / "frontend" / "district-boundaries.js"


def main():
    if not SOURCE.exists():
        raise FileNotFoundError(f"Source boundary file not found: {SOURCE}")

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

    print(f"Generated: {OUTPUT}")
    print(f"District count: {len(features)}")


if __name__ == "__main__":
    main()