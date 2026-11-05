"""기존 주요상권 간단분석 원문에서 검증된 전년동월 업소 수만 만든다."""
import argparse
import hashlib
import json
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


class HotplaceHistoryBuilder:
    @staticmethod
    def normalize(place, raw, download, body):
        def require(condition, reason):
            if not condition:
                raise ValueError(reason)

        require(hashlib.sha256(body).hexdigest() == download.get("sha256"), "원문 해시 불일치")
        url = urlsplit(download["url"])
        query = parse_qs(url.query)
        code = "I21201"
        require(url.hostname == "bigdata.sbiz.or.kr" and url.path == "/gis/simpleAnls/getBizonAvgAmtInfo.json", "출처 불일치")
        require(query.get("bizonNumber") == [place["id"]] and query.get("upjongCd") == [code] and query.get("bzznType") == ["1"], "상권·업종 요청 불일치")
        require(raw.get("upjongTypeMap", {}).get("upjong3cd") == code, "응답 업종 불일치")
        current_period = str(raw.get("storeStdYm", ""))
        require(len(current_period) == 6 and current_period.isdigit() and 1 <= int(current_period[4:]) <= 12, "기준월 미제공")
        previous_period = str(int(current_period[:4]) - 1) + current_period[4:]
        rows = [r for r in raw.get("storeCntAdmin", []) if str(r.get("areaGb")) == "13"]
        by_month = {str(r["yymm"]): r["storeCnt"] for r in rows}
        require(len(by_month) == len(rows), "상권 월별 행 중복")
        current, previous = by_month.get(current_period), by_month.get(previous_period)
        require(type(current) is int and current > 0, "상권 현재값 미제공 또는 구군 대체 가능")
        require(type(previous) is int and previous >= 0, "전년동월 상권 값 미제공")
        require(str(current) == str(raw.get("saleCnt")) and str(previous) == str(raw.get("prevYearCnt")), "요약과 상권 집계행 불일치")
        snapshot = next((r for r in place.get("industries", []) if r["code"] == code), None)
        require(snapshot and snapshot.get("shops") == current and snapshot.get("period", "").replace(".", "").replace("-", "") == current_period, "현재 지도 업종 값·기간 불일치")
        require(bool(raw.get("analyNo")) and bool(download.get("collected_at")), "수집 근거 미제공")
        return dict(area_id=place["id"], industry_code=code, industry_name="카페",
                    current_period=current_period[:4] + "." + current_period[4:],
                    previous_period=previous_period[:4] + "." + previous_period[4:],
                    current=current, previous=previous,
                    source_url=download["url"], collected_at=download["collected_at"],
                    source_sha256=download["sha256"], analysis_id=str(raw["analyNo"]))

    def build(self, context, raw_dir):
        downloads = {Path(row["path"]).name: row for row in map(json.loads, (raw_dir / "downloads.jsonl").read_text().splitlines()) if "/sbiz/reports/" in row["path"]}
        records, excluded = [], []
        for place in context["hotplaces"]["places"]:
            name = place["id"] + "-cafe.json"
            try:
                body = (raw_dir / "sbiz/reports" / name).read_bytes()
                records.append(self.normalize(place, json.loads(body), downloads[name], body))
            except (ValueError, KeyError, FileNotFoundError) as exc:
                excluded.append(dict(area_id=place["id"], reason=str(exc)))
        return dict(schema_version=1, sample=False, records=records), dict(accepted=len(records), excluded=excluded)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ["raw-dir", "context", "output", "audit"]:
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    result, audit = HotplaceHistoryBuilder().build(json.loads(args.context.read_text()), args.raw_dir)
    for target, content in [(args.output, result), (args.audit, audit)]:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(content, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(audit, ensure_ascii=False))
