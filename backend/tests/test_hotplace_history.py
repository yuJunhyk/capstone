"""주요상권 전년동월 자료의 원문 무결성·공간 단위·기간 계약 합성 시험."""
import hashlib
import json
import unittest
from backend.build.hotplace_history_builder import HotplaceHistoryBuilder


class HotplaceHistoryTest(unittest.TestCase):
    def fixture(self):
        place = dict(id="a", industries=[dict(code="I21201", period="2026.07", shops=3)])
        raw = dict(upjongTypeMap=dict(upjong3cd="I21201"), storeStdYm="202607", saleCnt="3", prevYearCnt="5", analyNo="test",
                   storeCntAdmin=[dict(areaGb="13", yymm="202607", storeCnt=3), dict(areaGb="13", yymm="202507", storeCnt=5)])
        return place, raw

    def normalize(self, place, raw, **changes):
        body = json.dumps(raw).encode()
        download = dict(url="https://bigdata.sbiz.or.kr/gis/simpleAnls/getBizonAvgAmtInfo.json?bizonNumber=a&upjongCd=I21201&bzznType=1",
                        collected_at="2026-10-06", sha256=hashlib.sha256(body).hexdigest())
        download.update(changes)
        return HotplaceHistoryBuilder.normalize(place, raw, download, body)

    def test_verified_pair_and_previous_zero(self):
        place, raw = self.fixture()
        row = self.normalize(place, raw)
        self.assertEqual((row["previous_period"], row["current_period"], row["previous"], row["current"]), ("2025.07", "2026.07", 5, 3))
        raw["prevYearCnt"] = "0"; raw["storeCntAdmin"][1]["storeCnt"] = 0
        self.assertEqual(self.normalize(place, raw)["previous"], 0)

    def test_hash_and_request_scope(self):
        place, raw = self.fixture()
        with self.assertRaisesRegex(ValueError, "해시"):
            self.normalize(place, raw, sha256="changed")
        with self.assertRaisesRegex(ValueError, "요청"):
            self.normalize(place, raw, url="https://bigdata.sbiz.or.kr/gis/simpleAnls/getBizonAvgAmtInfo.json?bizonNumber=other&upjongCd=I21201&bzznType=1")

    def test_district_rows_and_ambiguous_current_zero(self):
        place, raw = self.fixture()
        raw["storeCntAdmin"] = [dict(areaGb="12", yymm="202607", storeCnt=99)]
        with self.assertRaises(ValueError): self.normalize(place, raw)
        place, raw = self.fixture()
        raw["storeCntAdmin"][0]["storeCnt"] = 0;raw["saleCnt"] = "0";place["industries"][0]["shops"] = 0
        with self.assertRaises(ValueError): self.normalize(place, raw)

    def test_period_and_snapshot_mismatch(self):
        place, raw = self.fixture()
        raw["storeCntAdmin"][1]["yymm"] = "202506"
        with self.assertRaises(ValueError): self.normalize(place, raw)
        place, raw = self.fixture();place["industries"][0]["shops"] = 4
        with self.assertRaises(ValueError): self.normalize(place, raw)


if __name__ == "__main__":
    unittest.main()
