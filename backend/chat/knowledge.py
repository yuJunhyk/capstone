"""근거 검색: 질문 창이 '왜·어떻게' 질문에 답할 때 읽을 글을 만들고 찾는다.

글은 두 갈래다.
  설명 조각  지표 정의·출처(evidence.json), 화면 자료의 범위·한계 문구, 주요상권 지표 정의·출처(commercial-data.js 의 note·source_label),
             '이 자리 어때요?' 설명서(docs/spot/README.md)의 절, 용어 풀이(glossary.md), 자료 목록(data/manifest.csv)의 자료별 비고
  자료 카드  주요상권 55곳·행정동 206곳마다 값·순위·가운데 값·가까운 곳을 글로 적은 것. 숫자는 화면 자료에서만 가져온다.
             질문에 따라 업종 줄, 주민등록 인구·연령 줄, 도시철도역 카드를 붙인다

원인 문장("관광객이 많아서")은 만들지 않는다. 자료로 비교한 사실만 적는다.
찾을 때는 질문에 맞는 화면(행정동·주요상권)의 조각만 본다. 설명서·용어 풀이·자료 목록·카드는 늘 본다.
파일로 저장하지 않고 지금 읽는 화면 자료 폴더에서 바로 만든다(화면 숫자와 어긋나지 않게).

  python3 -m backend.chat.knowledge --sample              조각·카드 수
  python3 -m backend.chat.knowledge --sample --dump 파일  사람이 읽는 문서(Markdown)로 내보내기
  python3 -m backend.chat.knowledge --sample --check      찾기 시험(knowledge_questions.json)
  python3 -m backend.chat.knowledge --sample --check --no-topic   질문의 topic 칸을 무시하고 찾기 시험(전후 비교)
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import re
import statistics
import sys
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

from ..paths import DATA, ROOT
from ..screen_data import ScreenData
from .units import UNIT_LABELS


@dataclass(frozen=True)
class Passage:
    """찾아서 모델에 넘기는 글 하나.

    kind    "설명" 또는 "자료 카드"
    source  어디서 왔는지(파일·절·주소). 답 아래 출처로 보인다
    screen  어느 화면 자료에 대한 글인지("dong"·"hotplace"). 화면 구분이 없는 글(설명서·용어 풀이·자료 목록·카드)은 None
    """

    id: str
    kind: str
    title: str
    text: str
    source: str
    screen: str | None = None


def clean(text: str) -> str:
    return re.sub(r"\s+", "", str(text)).lower()


def number(value, unit: str = "") -> str:
    """화면과 같은 꼴의 숫자: 천 단위 쉼표, 소수는 필요한 만큼만."""
    if isinstance(value, float) and not value.is_integer():
        text = f"{value:,.1f}"
    else:
        text = f"{int(round(value)):,}"
    return text + unit


def km(a: dict, b: dict) -> float:
    """두 곳(lon·lat)의 거리(km). 부산 안이라 평면 근사로 충분하다."""
    dx = (
        (a["lon"] - b["lon"])
        * 111.32
        * math.cos(math.radians((a["lat"] + b["lat"]) / 2))
    )
    dy = (a["lat"] - b["lat"]) * 110.57
    return math.hypot(dx, dy)


class Ranking:
    """한 지표의 비교 집단. 큰 순서의 공동순위(1, 1, 3)와 가운데 값."""

    def __init__(self, values: dict):
        self.values = {k: v for k, v in values.items() if isinstance(v, (int, float))}
        ordered = sorted(self.values.values(), reverse=True)
        self.first = {}
        for i, v in enumerate(ordered):
            self.first.setdefault(v, i + 1)
        self.median = statistics.median(ordered) if ordered else None

    def __len__(self):
        return len(self.values)

    def rank(self, key):
        v = self.values.get(key)
        return None if v is None else self.first[v]


class KnowledgeBuilder:
    """화면 자료 폴더 한 벌과 저장소 문서에서 설명 조각을 만든다. 자료 카드는 Knowledge 가 만든다."""

    GUIDE = ROOT / "docs" / "spot" / "README.md"
    MANIFEST = DATA / "manifest.csv"
    GUIDE_NAME = "'이 자리 어때요?' 설명서"
    GLOSSARY = Path(__file__).with_name(
        "glossary.md"
    )  # 사용자용 용어 풀이(백분위·등급·경계 근처 등)
    # 설명서에서 빼는 절: 사용자가 묻지 않을 개발용 내용과, 4절 자료 번호만 가리켜 떼어 읽으면 뜻이 없는 5절
    GUIDE_SKIP = ("목차", "폴더와 파일", "자료 다시 만들기", "화면 항목별 사용 자료")
    PIECE_MAX = 900  # 조각 하나의 글자 수 한도. 넘으면 빈 줄에서 나눈다
    # backend/build/sample_data.py 의 SAMPLE_TEXT. 가상 자료에서 본문을 뺀 문서는 넣지 않는다
    EMPTY_TEXT = "가상 자료에는 이 문서의 본문을 넣지 않았습니다."

    def __init__(self, screen_data: ScreenData):
        self.screen_data = screen_data
        self.globals = screen_data.read_globals("commercial-data.js")
        self.context = screen_data.read_json("commercial_context.json")
        self.evidence = screen_data.read_json("evidence.json")

    def passages(self) -> list[Passage]:
        return (
            self.from_evidence()
            + self.from_meta()
            + self.from_guide()
            + self.from_glossary()
            + self.from_manifest()
        )

    # ---------- 지표 정의·출처 ----------
    def from_evidence(self) -> list[Passage]:
        """제목 앞에 어느 화면의 문서인지 붙인다. 원문의 "이 화면에는"이 조각만 떼면 어느 화면인지 모르게 되기 때문이다
        (행정동 화면의 '매출 자료 주의'를 주요상권 매출 설명에 옮겨 쓴 일이 있었다).
        주요상권 문서는 접두어를 hotplace-doc- 로 둔다. from_meta 의 지표 정의(hotplace-metric-*)와 id 가 겹쳤다(실제 자료).
        """
        groups = (
            ("", "행정동 화면 · ", "dong", self.evidence["documents"]),
            (
                "hotplace-doc-",
                "주요상권 · ",
                "hotplace",
                self.context["hotplaces"].get("evidence", []),
            ),
        )
        return [
            Passage(
                prefix + d["id"],
                "설명",
                label + d["title"],
                d["text"],
                d.get("url") or "evidence.json",
                screen,
            )
            for prefix, label, screen, docs in groups
            for d in docs
            if d.get("text")
            and d["text"] != self.EMPTY_TEXT
            and d.get("kind") != "support"
        ]

    # ---------- 화면 자료의 범위·한계 문구 ----------
    def from_meta(self) -> list[Passage]:
        dong, hot = self.globals["COMMERCIAL_DATA"], self.globals["HOTPLACE_DATA"]
        meta = dong["meta"]
        out = [
            Passage(
                "dong-coverage",
                "설명",
                "행정동 화면 자료의 범위",
                meta["coverage"],
                "commercial-data.js",
                "dong",
            ),
            Passage(
                "dong-ranking",
                "설명",
                "행정동 순위 매기는 방법",
                meta["method"],
                "commercial-data.js",
                "dong",
            ),
        ]
        out += [
            Passage(
                f"dong-limit-{i + 1}",
                "설명",
                "행정동 화면 자료의 한계",
                text,
                "commercial-data.js",
                "dong",
            )
            for i, text in enumerate(meta.get("limitations", []))
        ]
        hmeta = self.context["hotplaces"]["meta"]
        for key in ("coverage", "note", "match"):
            if hmeta.get(key):
                out.append(
                    Passage(
                        f"hotplace-{key}",
                        "설명",
                        "주요상권 화면 자료의 범위",
                        hmeta[key],
                        "commercial_context.json",
                        "hotplace",
                    )
                )
        units = {m["key"]: m for m in self.context["hotplaces"]["metrics"]}
        for m in hot["metrics"]:
            note = units.get(m["key"], {}).get("note") or m.get("note")
            period = units.get(m["key"], {}).get("period") or m.get("period")
            text = f"{m['label']}: {m['definition']}({m['unit']}"
            text += f", {period} 기준)." if period else ")."
            if note:
                text += " " + note
            # 출처 이름은 본문에, 주소는 source 에 둔다(답 아래 '근거:' 줄에 링크로 보인다).
            # 주요상권 매출 출처를 물었을 때 행정동 화면의 소비매출 출처를 찾은 일이 있었다
            if m.get("source_label"):
                text += f" 출처: {m['source_label']}."
            out.append(
                Passage(
                    f"hotplace-metric-{m['key']}",
                    "설명",
                    f"주요상권 {m['label']} 정의·출처",
                    text,
                    m.get("source") or "commercial-data.js",
                    "hotplace",
                )
            )
        return out

    # ---------- '이 자리 어때요?' 설명서 ----------
    def from_guide(self) -> list[Passage]:
        if not self.GUIDE.is_file():
            return []
        sections, title, lines = [], None, []
        for line in self.GUIDE.read_text("utf-8").splitlines():
            head = re.match(r"(#{2,3})\s+(.*)", line)
            if head:
                if title:
                    sections.append((title, lines))
                title, lines = head.group(2).strip(), []
            elif title:
                lines.append(line)
        if title:
            sections.append((title, lines))

        out, skipping = [], False
        for title, lines in sections:
            top = re.match(r"(\d+)\.\s", title)  # "6. 산출 방법과 근거" 같은 큰 절
            if top:
                skipping = any(word in title for word in self.GUIDE_SKIP)
            if skipping or any(word in title for word in self.GUIDE_SKIP):
                continue
            body = self.plain("\n".join(lines)).strip()
            if len(body) < 20:  # 제목만 있는 큰 절
                continue
            number_ = re.match(r"(\d+(?:\.\d+)?)", title)
            base = "guide-" + (number_.group(1) if number_ else str(len(out)))
            for i, piece in enumerate(self.split(body)):
                out.append(
                    Passage(
                        base if i == 0 else f"{base}-{i + 1}",
                        "설명",
                        f"{self.GUIDE_NAME} {title}" + (" (이어서)" if i else ""),
                        piece,
                        "docs/spot/README.md",
                    )
                )
        return out

    def from_glossary(self) -> list[Passage]:
        """용어 풀이: '## 제목'마다 조각 하나. 제목 위의 머리말(이 파일의 안내)은 넣지 않는다."""
        if not self.GLOSSARY.is_file():
            return []
        out = []
        for block in re.split(r"^##\s+", self.GLOSSARY.read_text("utf-8"), flags=re.M)[
            1:
        ]:
            title, _, body = block.partition("\n")
            out.append(
                Passage(
                    f"glossary-{len(out) + 1}",
                    "설명",
                    f"'이 자리 어때요?' 용어 풀이 · {title.strip()}",
                    self.plain(body).strip(),
                    "backend/chat/glossary.md",
                )
            )
        return out

    # 코드 파일·경로를 가리키는 `…` (spot_data.py, data/raw/…, SpotAnalyzer.js)
    CODE_FILE = re.compile(
        r"`[^`]*(?:/|\.(?:js|py|json|csv|bin|npz|xlsx|geojson)\b)[^`]*`"
    )
    # 한글이 없는 `…` 는 코드 이름이다 (MIN_GROUP, percentile, #pointType)
    CODE_NAME = re.compile(r"`[^`가-힣]+`")

    @classmethod
    def plain(cls, text: str) -> str:
        """설명서는 개발자도 읽는 글이라 코드 이름이 섞여 있다. 모델이 그것을 답에 옮기지 않게 걷어 낸다
        ("비슷한 자리는 어떻게 찾아?"에 "#pointType·similar 인자로 찾는다"고 답한 일이 있었다).
          코드 블록 그림 → 뺌
          코드 파일·경로가 든 문장 → 문장째 뺌. 표 줄은 그 낱말만 지움
          그 밖의 코드 이름 → 낱말만 지움. 표 칸이 코드 이름뿐이라 비면 '—'
          ("| `MIN_GROUP` | 30 |"가 "| | 30 |"이 되어 무엇의 값인지 모르게 된 일이 있었다)
          **굵게** → 굵게,  [글](주소) → 글"""
        text = re.sub(r"```.*?```", "", text, flags=re.S)
        lines = []
        for line in text.splitlines():
            if not line.lstrip().startswith("|"):
                line = " ".join(
                    s
                    for s in re.split(r"(?<=[.다])\s+", line)
                    if not cls.CODE_FILE.search(s)
                )
                if not line.strip() and lines and lines[-1].strip():
                    continue  # 문장을 모두 뺀 줄
            if line.lstrip().startswith("|"):
                cells = line.split("|")
                line = "|".join(
                    (
                        " — "
                        if c.strip()
                        and not cls.CODE_NAME.sub("", cls.CODE_FILE.sub("", c)).strip(
                            " ·,()"
                        )
                        else c
                    )
                    for c in cells
                )
            line = cls.CODE_FILE.sub("", line)
            line = cls.CODE_NAME.sub("", line)
            line = re.sub(r"[,·]\s*\)", ")", line)  # (500m 안, ) → (500m 안)
            line = re.sub(r"\(\s*[·,]?\s*\)", "", line)  # 비어 버린 괄호
            lines.append(re.sub(r"(?<=\S) {2,}", " ", line))
        text = "\n".join(lines)
        text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
        text = text.replace("**", "").replace("`", "")
        return re.sub(r"\n{3,}", "\n\n", text)

    def split(self, body: str) -> list[str]:
        """긴 글을 빈 줄에서 나눠 PIECE_MAX 안으로 맞춘다. 한 덩이가 그보다 길면 그대로 둔다."""
        pieces, current = [], ""
        for block in re.split(r"\n\s*\n", body):
            if current and len(current) + len(block) > self.PIECE_MAX:
                pieces.append(current.strip())
                current = ""
            current += block + "\n\n"
        if current.strip():
            pieces.append(current.strip())
        return pieces

    # ---------- 자료 목록 ----------
    def from_manifest(self) -> list[Passage]:
        if not self.MANIFEST.is_file():
            return []
        out = []
        with self.MANIFEST.open(encoding="utf-8") as f:
            for row in csv.DictReader(f):
                notes = row.get("notes", "").strip()
                if not notes or re.fullmatch(r"[0-9a-f]{64}", notes):
                    continue
                text = (
                    f"제공: {row['provider']}. 기간: {row['observed_period']}. "
                    f"라이선스: {row['license']}. 비고: {notes}"
                )
                out.append(
                    Passage(
                        "manifest-" + row["dataset_id"],
                        "설명",
                        "자료 목록: " + row["title"],
                        text,
                        row.get("source_url") or "data/manifest.csv",
                    )
                )
        return out


class Searcher:
    """설명 조각을 글자 두 개씩 끊어 BM25 로 점수를 매긴다. 형태소 분석기 없이 조사가 붙은 말도 겹치게 한다."""

    K1, B = 1.2, 0.75
    WORD = re.compile(r"[가-힣]+|[a-z]+|\d+(?:\.\d+)?")
    # 묻는 말투라 뜻이 없는 낱말. 이것끼리 겹쳐서 점수가 나지 않게 뺀다
    ASKING = re.compile(
        r"(뭐야|뭔가요|뭐예요|무엇|무슨|어떻게|어떤|왜|알려\s*줘|알려\s*주세요|설명해\s*줘|궁금해|이야|인가요|거야|건가요|이렇게|그렇게)"
    )

    def __init__(self, passages: list[Passage]):
        self.passages = passages
        self.docs = [
            Counter(self.terms(p.title + " " + p.title + " " + p.text))
            for p in passages
        ]
        self.lengths = [sum(d.values()) for d in self.docs]
        self.average = sum(self.lengths) / max(len(self.lengths), 1)
        seen = Counter()
        for d in self.docs:
            seen.update(d.keys())
        n = len(self.docs)
        self.idf = {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in seen.items()}

    # 끝바꿈으로 글자 두 개가 갈리는 낱말을 한 꼴로 모은다. 글자 두 개 단위라 "빠진"(질문)과 "빠져"(조각)가 겹치지 않아
    # "정류장이 빠진 데도 있어?"가 '좌표 미확정 정류장 639개는 빠져 있습니다'에 닿지 않았다. 고칠 때는 낱말 하나씩 좁게 넣는다
    SAME = ((re.compile(r"빠[지진져졌짐]"), "빠지"),)

    @classmethod
    def terms(cls, text: str) -> list[str]:
        out = []
        text = str(text).lower()
        for pattern, same in cls.SAME:
            text = pattern.sub(same, text)
        for word in cls.WORD.findall(text):
            if "가" <= word[0] <= "힣" and len(word) > 1:
                out += [word[i : i + 2] for i in range(len(word) - 1)]
            else:
                out.append(word)
        return out

    def search(
        self,
        question: str,
        k: int = 3,
        screen: str | None = None,
        ids: list[str] | None = None,
    ) -> list[tuple[float, Passage]]:
        """screen 을 주면 다른 화면의 조각은 건너뛴다. 화면 구분이 없는 조각(screen=None)은 늘 본다.
        ids 를 주면 그 조각만 보고, 점수가 0이어도 넣는다(점수가 같으면 원래 순서)."""
        query = Counter(self.terms(self.ASKING.sub(" ", question)))
        scored = []
        for doc, length, passage in zip(self.docs, self.lengths, self.passages):
            if ids is not None and passage.id not in ids:
                continue
            if screen and passage.screen and passage.screen != screen:
                continue
            score = 0.0
            for term in query:
                tf = doc.get(term)
                if tf:
                    score += (
                        self.idf[term]
                        * tf
                        * (self.K1 + 1)
                        / (tf + self.K1 * (1 - self.B + self.B * length / self.average))
                    )
            if score > 0 or ids is not None:
                scored.append((score, passage))
        scored.sort(
            key=(lambda x: -x[0]) if ids is not None else (lambda x: (-x[0], x[1].id))
        )
        return scored[:k]


class Knowledge:
    """설명 조각 + 자료 카드. 질문 하나를 받아 읽을 글을 고른다."""

    CARD_MAX = 3
    NEAR = 3  # 카드에 적는 가까운 주요상권 수
    # 화면과 같은 업종 별칭(frontend/js/chat/AiClient.js 의 synonyms 중 주요상권 업종에 닿는 것)
    INDUSTRY_WORDS = {
        "커피숍": "카페",
        "커피전문점": "카페",
        "커피": "카페",
        "치킨집": "치킨",
        "분식집": "김밥/만두/분식",
        "빵집": "빵/도넛",
        "술집": "요리 주점",
    }
    # 주민등록 인구·연령을 묻는 말. '방문인구'·'유동인구'·'생활인구'는 다른 지표라 빼고 본다
    PEOPLE = re.compile(
        r"(?<!방문)(?<!유동)(?<!생활)인구|주민|연령|고령|나이|노인|어르신|청년|젊은"
    )
    # 도시철도 승하차를 묻는 말. 이런 말과 역 이름이 함께 있어야 역 카드를 붙인다(역 이름 '서면'이 상권 이름에도 있어서)
    TRANSIT = re.compile(
        r"승하차|승차|하차|지하철|도시철도|전철|이용객|이용\s*건수|타고|내리"
    )
    # 연령대 묶음: 화면 기본 검색(EvidenceQuery.js)과 같다
    AGE_GROUPS = (
        ("19세 이하", ("0~9세", "10~19세")),
        ("20대", ("20~29세",)),
        ("30대", ("30~39세",)),
        ("40대", ("40~49세",)),
        ("50대", ("50~59세",)),
        ("60세 이상", ("60~69세", "70~79세", "80~89세", "90~99세", "100세 이상")),
    )
    # 손으로 묶는 주제(이름 → 조각 id). 화면 자료 조각은 제목이 같거나("행정동 화면 자료의 한계" 10개)
    # 지표 정의와 한계 문구가 흩어져 있어 제목으로 묶을 수 없다. 자료에 없는 id 는 건너뛴다.
    # '접두어*글머리'는 id 가 접두어로 시작하고 본문이 글머리로 시작하는 조각(글머리가 비면 접두어의 조각 전부).
    # 한계 문구는 번호로 적지 않는다. 가상 자료는 맨 앞에 '가상 자료입니다' 문구가 하나 더 있어 번호가 하나씩 밀린다
    TOPIC_GROUPS = {
        "행정동 자료의 한계": ("dong-limit-*",),
        "접근성 점수 계산 방법": ("method-access", "dong-limit-*접근성 점수는"),
        "방문인구 계산 방법": ("method-living", "dong-limit-*방문인구는"),
        "동네 유형": ("method-type", "dong-limit-*동네 유형과"),
        "붐비는 시간대": ("method-rhythm", "dong-limit-*동네 유형과"),
        "매출 자료 주의": ("caution-sales", "dong-limit-*1인당 소비는"),
        "행정동 자료의 범위": ("dong-coverage", "dong-ranking"),
        "주요상권 자료의 범위": (
            "hotplace-coverage",
            "hotplace-note",
            "hotplace-match",
        ),
    }
    # 화면 말로 물어 모델이 주제를 고르지 못하는 말 → 주제 이름. 계획에 주제가 없을 때만 쓴다(topic_hint).
    # '이 자리 어때요?' 화면은 버스 접근을 짧은 말 등급으로 보이는데 설명서 절 이름은 '버스 접근'이라
    # "버스 등급은 어떻게 매겨?"에 모델이 주제를 고르지 않았다. 일반 규칙보다 좁게, 낱말 짝 하나씩 넣는다
    TOPIC_WORDS = (
        (re.compile(r"버스\s*(?:접근\s*)?등급|등급[^?]{0,6}버스"), "버스 접근"),
        # '이 자리 어때요?' 판정·추천 순위 설명(설명서 6.16·6.17). "판정 점수"가 접근성 점수 조각으로 가지 않게
        (re.compile(r"추천순위"), "추천 순위"),
        (re.compile(r"판정|추천[·,/]?보통|비추천"), "판정"),
    )
    # 지표 이름 대신 흔히 쓰는 짧은 말 → 화면 지표 이름(metrics_in)
    SHORT_METRICS = {"경사": "보행로 경사"}
    # 설명서에서 주제로 삼지 않는 절: 실행 흐름·자료 흐름·데이터 목록
    GUIDE_TOPIC_SKIP = ("1", "3", "4")
    TOPIC_PICK = 2  # 주제 안에서 먼저 뽑는 조각 수

    def __init__(self, screen_data: ScreenData):
        builder = KnowledgeBuilder(screen_data)
        self.sample = screen_data.sample
        self.passages = builder.passages()
        twice = [i for i, n in Counter(p.id for p in self.passages).items() if n > 1]
        if twice:
            raise ValueError(f"설명 조각 id 가 겹칩니다: {', '.join(sorted(twice))}")
        self.searcher = Searcher(self.passages)
        self.shelves = self.topic_shelves()
        self.topics = {
            name: ids for shelf in self.shelves.values() for name, ids in shelf.items()
        }
        self.dong = builder.globals["COMMERCIAL_DATA"]
        self.hot = builder.globals["HOTPLACE_DATA"]
        self.hot_context = builder.context["hotplaces"]
        self.places = {p["id"]: p for p in self.hot_context["places"]}
        self.dong_names = {r["id"]: r["name"] for r in self.dong["records"]}
        self.by_dong = self.hot_context.get("by_dong", {})
        self.areas = {a["id"]: a for a in builder.context.get("areas", [])}
        self.population_meta = builder.context.get("meta", {})
        # 주민등록 인구 순위는 행정동 206곳으로 매긴다. 주요상권은 대표 행정동의 인구라 같은 순위를 쓴다
        self.population_rank = Ranking(
            {
                (a.get("population") or {})
                .get("code"): (a.get("population") or {})
                .get("values", {})
                .get("all", {})
                .get("total")
                for a in self.areas.values()
            }
        )
        # 도시철도 역: 같은 이름(환승역)은 역번호별로 한 카드에 묶는다
        self.transit = self.hot_context.get("transit", {})
        self.stations = {}
        for station in self.transit.get("stations", []):
            self.stations.setdefault(station["name"], []).append(station)
        self.rankings = {
            "hotplace": {
                m["key"]: Ranking(
                    {r["id"]: r["values"].get(m["key"]) for r in self.hot["records"]}
                )
                for m in self.hot["metrics"]
            },
            "dong": {
                m["key"]: Ranking(
                    {r["id"]: r["values"].get(m["key"]) for r in self.dong["records"]}
                )
                for m in self.dong["metrics"]
            },
        }

    # ---------- 주제 목록 ----------
    def topic_shelves(self) -> dict[str, dict[str, list[str]]]:
        """묶음(안내문의 한 줄) → 주제 이름 → 조각 id. 모델이 질문에 맞는 주제를 고르면 그 조각 안에서 먼저 찾는다.
        조각 제목과 다른 말로 물으면("숫자가 좀 틀릴 수도 있어?" → 표본 오차) 글자 두 개 단위 찾기로는 닿지 않는다.
          용어 풀이  제목의 '· ' 뒤
          설명서     절 번호와 괄호를 뗀 절 이름. 나뉜 조각('(이어서)')은 같은 주제에 붙는다
          화면 자료  TOPIC_GROUPS"""
        glossary, guide = {}, {}
        for p in self.passages:
            if p.id.startswith("glossary-"):
                glossary.setdefault(p.title.split("· ", 1)[-1].strip(), []).append(p.id)
            elif p.id.startswith("guide-"):
                head = re.match(
                    r"(\d+)(?:\.\d+)?\.?\s+(.*)",
                    p.title.removeprefix(KnowledgeBuilder.GUIDE_NAME).strip(),
                )
                if not head or head.group(1) in self.GUIDE_TOPIC_SKIP:
                    continue
                name = re.sub(r"\s*\([^)]*\)", "", head.group(2)).strip()
                guide.setdefault(name, []).append(p.id)

        def matches(pattern: str, passage: Passage) -> bool:
            prefix, star, head = pattern.partition("*")
            if not star:
                return passage.id == pattern
            return passage.id.startswith(prefix) and passage.text.startswith(head)

        groups = {
            name: [
                p.id
                for pattern in patterns
                for p in self.passages
                if matches(pattern, p)
            ]
            for name, patterns in self.TOPIC_GROUPS.items()
        }
        shelves = {
            "'이 자리 어때요?' 용어": glossary,
            "'이 자리 어때요?' 설명서": guide,
            "행정동·주요상권 화면 자료": {n: ids for n, ids in groups.items() if ids},
        }
        names = Counter(n for shelf in shelves.values() for n in shelf)
        twice = sorted(n for n, c in names.items() if c > 1)
        if twice:
            raise ValueError(f"주제 이름이 겹칩니다: {', '.join(twice)}")
        return shelves

    def topic_hint(self, question: str) -> str | None:
        """계획에 주제가 없을 때 질문 낱말로 고르는 주제(TOPIC_WORDS). 해당 없으면 None."""
        for pattern, name in self.TOPIC_WORDS:
            if name in self.topics and pattern.search(clean(question)):
                return name
        return None

    def topic_labels(self) -> list[str]:
        """주제 이름 목록(용어 → 설명서 → 화면 자료 순서). 계획 형식과 안내문이 같은 목록을 쓴다."""
        return list(self.topics)

    # ---------- 자료 카드 ----------
    def cards(self) -> list[Passage]:
        return (
            [self.card("hotplace", r["id"]) for r in self.hot["records"]]
            + [self.card("dong", r["id"]) for r in self.dong["records"]]
            + [self.station_card(name) for name in self.stations]
        )

    def card(
        self, unit: str, area_id: str, industry: str | None = None, people: bool = False
    ) -> Passage:
        """people=True 면 주민등록 인구·연령대 줄을 붙인다(질문에 인구·연령을 묻는 말이 있을 때)."""
        if unit == "hotplace":
            record = next(r for r in self.hot["records"] if r["id"] == area_id)
            title = f"[주요상권] {record['name']} · {record.get('address', '')}"
            lines = self.metric_lines(unit, record, self.hot["metrics"])
            lines += self.hotplace_lines(record, industry)
            if people:
                population = self.places.get(area_id, {}).get("population")
                lines += self.people_lines(
                    population,
                    f"대표 행정동 {(population or {}).get('name', '')}",
                    "상권 경계 안 인구가 아니라 대표 행정동 전체 인구입니다.",
                )
        else:
            record = next(r for r in self.dong["records"] if r["id"] == area_id)
            title = f"[행정동] {record['district']} {record['name']}"
            lines = self.metric_lines(unit, record, self.dong["metrics"])
            hot = [
                self.places[h]["name"]
                for h in self.by_dong.get(area_id, [])
                if h in self.places
            ]
            if hot:
                lines.append("이 동에 걸친 주요상권: " + ", ".join(hot))
            if people:
                lines += self.people_lines(
                    self.areas.get(area_id, {}).get("population"), record["name"]
                )
        if self.sample:
            title += " · 가상 자료"
        return Passage(
            f"card-{unit}-{area_id}",
            "자료 카드",
            title,
            "\n".join("- " + x for x in lines),
            UNIT_LABELS[unit] + " 화면 자료",
        )

    def metric_lines(self, unit: str, record: dict, metrics: list) -> list[str]:
        n_label = "55곳" if unit == "hotplace" else "206곳"
        same = [
            r
            for r in (self.dong["records"] if unit == "dong" else [])
            if r.get("district") == record.get("district")
        ]
        lines = []
        for m in metrics:
            value = record["values"].get(m["key"])
            if not isinstance(value, (int, float)):
                lines.append(f"{m['label']}: 값 없음")
                continue
            ranking = self.rankings[unit][m["key"]]
            text = (
                f"{m['label']} {number(value, m['unit'])}: {len(ranking)}곳 중 큰 순서 {ranking.rank(record['id'])}위, "
                f"가운데 값 {number(ranking.median, m['unit'])}"
            )
            if same:
                local = Ranking({r["id"]: r["values"].get(m["key"]) for r in same})
                text += f", {record['district']} {len(local)}곳 중 {local.rank(record['id'])}위"
            if m.get("period"):
                text += f" ({m['period']} 기준)"
            lines.append(text)
        if not lines:
            lines.append(f"{n_label} 지표 없음")
        return lines

    def hotplace_lines(self, record: dict, industry: str | None) -> list[str]:
        place = self.places.get(record["id"], {})
        lines = []
        dongs = [
            f"{self.dong_names.get(d['id'], d['id'])}({number(d['share'])}%)"
            for d in place.get("dongs", [])
        ]
        if dongs:
            lines.append("걸친 행정동(상권 넓이 중 비율): " + ", ".join(dongs))
        near = sorted(
            (
                (km(place, p), p)
                for p in self.places.values()
                if p["id"] != record["id"]
            ),
            key=lambda x: x[0],
        )[: self.NEAR]
        if near:
            lines.append(
                "가까운 주요상권: "
                + ", ".join(f"{p['name']}({d:.1f}km)" for d, p in near)
            )
        if industry:
            lines += self.industry_lines(place, industry, [p for _, p in near])
        return lines

    def industry_lines(self, place: dict, industry: str, near: list) -> list[str]:
        def row(p):
            return next(
                (i for i in p.get("industries", []) if i["name"] == industry), None
            )

        mine = row(place)
        if not mine:
            return [f"{industry}: 이 상권에는 자료 없음"]
        lines = []
        for key, label, unit in (("shops", "업소", "개"), ("sales", "매출", "만원")):
            values = {p["id"]: (row(p) or {}).get(key) for p in self.places.values()}
            ranking = Ranking(values)
            if not isinstance(mine.get(key), (int, float)):
                lines.append(f"{industry} {label}: 값 없음")
                continue
            lines.append(
                f"{industry} {label} {number(mine[key], unit)}: {industry} {label} 값이 있는 {len(ranking)}곳 중 큰 순서 "
                f"{ranking.rank(place['id'])}위, 가운데 값 {number(ranking.median, unit)} ({mine.get('period', '')} 기준)"
            )
        others = []
        for p in near:
            r = row(p)
            if r:
                shops = (
                    "값 없음" if r.get("shops") is None else number(r["shops"], "개")
                )
                sales = (
                    "값 없음" if r.get("sales") is None else number(r["sales"], "만원")
                )
                others.append(f"{p['name']} 업소 {shops}·매출 {sales}")
        if others:
            lines.append(f"가까운 주요상권의 {industry}: " + "; ".join(others))
        return lines

    def people_lines(
        self, population: dict | None, where: str, note: str = ""
    ) -> list[str]:
        """주민등록 인구 합계·순위, 남녀, 연령대(화면 기본 검색과 같은 묶음)."""
        values = (population or {}).get("values", {})
        total = values.get("all", {}).get("total")
        if not isinstance(total, (int, float)):
            return [f"{where} 주민등록 인구: 자료 없음"]
        period = population.get("period", "")
        lines = [
            f"{where} 주민등록 인구 {number(total, '명')} ({period} 기준): 행정동 {len(self.population_rank)}곳 중 "
            f"큰 순서 {self.population_rank.rank(population.get('code'))}위, 가운데 값 {number(self.population_rank.median, '명')}"
            + (f". {note}" if note else "")
        ]
        if "male" in values and "female" in values:
            lines.append(
                f"남자 {number(values['male']['total'], '명')}, 여자 {number(values['female']['total'], '명')}"
            )
        bands = values["all"].get("age_bands", {})
        if bands:
            parts = []
            for label, keys in self.AGE_GROUPS:
                n = sum(bands.get(k, 0) for k in keys)
                parts.append(f"{label} {number(n, '명')}({n / total * 100:.1f}%)")
            lines.append("연령대: " + ", ".join(parts))
        source = self.population_meta.get("population_source")
        if source:
            lines.append(f"출처: 행정안전부 주민등록 인구({source})")
        return lines

    def station_card(self, name: str) -> Passage:
        """도시철도 역 하나(환승역은 역번호별). 월별 하루 평균 이용건수(승차+하차)와 마지막 달 순위."""
        meta = self.transit.get("meta", {})
        every = [s for group in self.stations.values() for s in group]

        def daily(station, period):
            month = next((m for m in station["months"] if m["period"] == period), None)
            if not month:
                return None
            # 화면 기본 검색과 같게 정수로 반올림한다
            return round(month["board"]["daily_mean"] + month["alight"]["daily_mean"])

        def month_name(
            period,
        ):  # 2026-03 → 2026년 3월 ("2026년 3월 서면역 승하차"를 모델이 2026-03 에 잇지 못했다)
            year, month = period.split("-")
            return f"{year}년 {int(month)}월"

        group = self.stations[name]
        lines = []
        if len(group) > 1:
            lines.append(
                f"{name}역은 역번호 {len(group)}개({', '.join(s['code'] for s in group)})로 따로 집계된다(환승역)"
            )
        for station in group:
            months = station["months"]
            last = months[-1]["period"]
            ranking = Ranking({s["code"]: daily(s, last) for s in every})
            lines.append(
                f"역번호 {station['code']} 하루 평균 이용건수(승차+하차) {month_name(last)}: {number(daily(station, last), '건')}, "
                f"역번호 {len(ranking)}개 중 큰 순서 {ranking.rank(station['code'])}위, 가운데 값 {number(ranking.median, '건')}"
            )
            lines.append(
                f"역번호 {station['code']} 월별 하루 평균 이용건수: "
                + ", ".join(
                    f"{month_name(m['period'])} {number(daily(station, m['period']), '건')}"
                    for m in months
                )
            )
        if meta.get("definition"):
            lines.append("자료 뜻: " + meta["definition"])
        if meta.get("transfer_note"):
            lines.append("환승역: " + meta["transfer_note"])
        title = f"[도시철도역] {name}" + ("" if name.endswith("역") else "역")
        if self.sample:
            title += " · 가상 자료"
        return Passage(
            f"card-station-{name}",
            "자료 카드",
            title,
            "\n".join("- " + x for x in lines),
            meta.get("source_url", "도시철도 승하차"),
        )

    # ---------- 질문에서 찾기 ----------
    def industry_in(self, question: str) -> str | None:
        said = clean(question)
        for word in sorted(self.INDUSTRY_WORDS, key=len, reverse=True):
            if word in said:
                return self.INDUSTRY_WORDS[word]
        for item in self.hot_context["industries"]:
            parts = [item["name"]] + item["name"].split("/")
            if any(len(x) > 1 and clean(x) in said for x in parts):
                return item["name"]
        return None

    def areas_in(self, question: str) -> list[tuple[str, str]]:
        """질문에 이름이 그대로 든 곳 [(단위, ID)]. 행정동 이름과 '상권'이 함께 있으면 그 동에 걸친 주요상권도."""
        said = clean(question)
        found = [
            ("hotplace", r["id"])
            for r in self.hot["records"]
            if clean(r["name"]) in said
        ]
        dongs = [r["id"] for r in self.dong["records"] if clean(r["name"]) in said]
        if "상권" in said and not found:
            found += [("hotplace", h) for d in dongs for h in self.by_dong.get(d, [])]
        found += [("dong", d) for d in dongs]
        unique = []
        for item in found:
            if item not in unique:
                unique.append(item)
        return unique[: self.CARD_MAX]

    def stations_in(self, question: str) -> list[str]:
        """승하차를 묻는 말과 함께 이름이 든 역. 긴 이름부터 보고, 더 긴 이름에 들어 있는 짧은 이름은 뺀다."""
        if not self.TRANSIT.search(question):
            return []
        said, found = clean(question), []
        for name in sorted(self.stations, key=len, reverse=True):
            if clean(name) in said and not any(clean(name) in clean(f) for f in found):
                found.append(name)
        return found[: self.CARD_MAX]

    def metrics_in(self, question: str) -> list[str]:
        """질문에 이름이 그대로 든 화면 지표("매출 정의"의 매출). 긴 이름부터 보고 더 긴 이름에 든 짧은 이름은 뺀다.
        지표 이름 없이 '경사'만 쓴 말은 보행로 경사로 본다(기본 검색 CommandParser 와 같은 규칙).
        "경사는 어떤 자료로 계산했어?"가 지표를 못 찾아 근거 답 없이 '찾아 보겠습니다'로 끝난 일이 있었다."""
        said, found = clean(question), []
        labels = {m["label"] for m in self.hot["metrics"] + self.dong["metrics"]}
        for label in sorted(labels, key=len, reverse=True):
            if clean(label) in said and not any(
                clean(label) in clean(f) for f in found
            ):
                found.append(label)
        for word, label in self.SHORT_METRICS.items():
            if (
                word in said
                and label in labels
                and not any(word in clean(f) for f in found)
            ):
                found.append(label)
        return found

    def metric_label(self, key: str | None) -> str | None:
        """계획의 지표 key → 화면 이름(sales → 매출). 주요상권·행정동 지표에서 처음 맞는 것."""
        return next(
            (
                m["label"]
                for m in self.hot["metrics"] + self.dong["metrics"]
                if m["key"] == key
            ),
            None,
        )

    def wants_people(self, question: str) -> bool:
        return bool(self.PEOPLE.search(question))

    def screen_for(self, question: str, unit: str | None = None) -> str | None:
        """어느 화면의 설명 조각만 찾을지. 질문에 든 곳이 한 화면뿐이면 그 화면, 아니면 질문의 '행정동'·'주요상권' 낱말
        (둘 다 있으면 None, 가리지 않음), 그것도 없으면 지금 보는 화면 단위(unit).
        주요상권 화면에서 "매출이 뭐야?"에 행정동 화면의 '매출 자료 주의'(주민 기준 소비)를 찾은 일이 있었다."""
        units = {u for u, _ in self.areas_in(question)}
        if len(units) == 1:
            return units.pop()
        said = clean(question)
        dong = "행정동" in said
        hot = "주요상권" in said or "발달상권" in said
        if dong or hot:
            return None if dong and hot else ("dong" if dong else "hotplace")
        return unit

    def find(
        self,
        question: str,
        k: int = 3,
        unit: str | None = None,
        boost: str = "",
        topic: str | None = None,
    ) -> dict:
        """unit 은 지금 보는 화면 단위. 질문에 화면을 가릴 말이 없을 때 그 화면 조각만 찾는다(screen_for).
        topic 은 계획에서 모델이 고른 주제 이름. topics 에 있으면 그 조각 안에서 먼저 TOPIC_PICK 개까지 뽑는다.
        없으면 질문 낱말로 고른 주제(topic_hint)를 쓴다.
        boost 는 찾기에만 앞에 붙이는 말(지표 이름·묻는 종류). 카드·화면은 원래 질문으로 가린다.
        "매출 자료는 어디서 온 거야?"는 '출처'라는 낱말이 없어 출처 조각의 점수가 나지 않았다."""
        industry = self.industry_in(question)
        people = self.wants_people(question)
        cards = [
            self.card(unit_, area, industry if unit_ == "hotplace" else None, people)
            for unit_, area in self.areas_in(question)
        ] + [self.station_card(name) for name in self.stations_in(question)]
        screen = self.screen_for(question, unit)
        text = f"{boost} {question}".strip()
        if topic not in self.topics:
            topic = self.topic_hint(question)
        picked = []
        if topic in self.topics:
            # 모델이 고른 주제의 조각을 먼저 둔다. 조각 제목과 다른 말로 물으면 전체 찾기로는 닿지 않는다.
            # 주제 안에서는 화면을 가리지 않는다(모델이 이미 주제로 골랐다)
            picked = [
                p
                for _, p in self.searcher.search(
                    text, min(self.TOPIC_PICK, k), ids=self.topics[topic]
                )
            ]
        rest = [
            p
            for _, p in self.searcher.search(text, k + len(picked), screen)
            if p not in picked
        ]
        return {
            "industry": industry,
            "cards": cards,
            "passages": (picked + rest)[:k],
        }

    # ---------- 사람이 읽는 문서 ----------
    def markdown(self) -> str:
        label = "가상 자료" if self.sample else "실제 자료"
        lines = [
            f"# 질문 창 근거 자료 ({label})",
            "",
            "`python3 -m backend.chat.knowledge --dump` 로 만든 문서다. 질문 창 모델이 읽는 글과 같다.",
            "",
            f"- 설명 조각 {len(self.passages)}개, 자료 카드 {len(self.hot['records'])}장(주요상권) + {len(self.dong['records'])}장(행정동)",
            "- 업종 줄은 질문에 업종이 있을 때만 카드에 붙는다. 아래 맨 끝에 예시 한 장을 둔다.",
            "",
            "## 설명 조각",
            "",
        ]
        for p in self.passages:
            lines += [
                f"### `{p.id}` {p.title}",
                "",
                f"출처: {p.source}",
                "",
                p.text,
                "",
            ]
        lines += ["## 자료 카드", ""]
        for p in self.cards():
            lines += [f"### `{p.id}` {p.title}", "", p.text, ""]
        example = self.find("남포역8번 출구 카페 매출이 왜 높아?")["cards"]
        if example:
            lines += [
                "## 업종 줄이 붙은 카드 예시 (질문: 남포역8번 출구 카페 매출이 왜 높아?)",
                "",
                example[0].text,
                "",
            ]
        return "\n".join(lines)


QUESTIONS = Path(__file__).with_name("knowledge_questions.json")


def check(knowledge: Knowledge, k: int = 3, topic: bool = True) -> int:
    """찾기 시험. 질문마다 정답 조각이 상위 k 개 안에 드는지, 정답 카드가 다 나오는지 본다. 통과한 수를 돌려준다.
    질문의 topic 칸은 모델이 고를 주제다. topic=False 면 그 칸을 무시한다(주제로 좁히기 전후 비교)."""
    questions = json.loads(QUESTIONS.read_text("utf-8"))["questions"]
    passed = 0
    tally = Counter()  # (topic 칸 있음, 통과) → 수
    print(f"{'결과':<4} | 질문 | 정답 | 찾은 것(상위 {k})")
    for q in questions:
        found = knowledge.find(
            q["q"], k, unit=q.get("unit"), topic=q.get("topic") if topic else None
        )
        got = [p.id for p in found["passages"]]
        cards = [p.id for p in found["cards"]]
        ok_passage = not q.get("expect") or any(e in got for e in q["expect"])
        ok_card = all(c in cards for c in q.get("cards", []))
        ok = ok_passage and ok_card
        passed += ok
        tally["topic" in q, ok] += 1
        print(
            f"{'통과' if ok else '실패':<4} | {q['q']} | {q.get('expect', []) + q.get('cards', [])} | {got + cards}"
        )
    print(f"\n{passed}/{len(questions)} 통과 ({passed / len(questions):.0%})")
    for has, label in ((False, "topic 칸 없는 질문"), (True, "topic 칸 있는 질문")):
        total = tally[has, True] + tally[has, False]
        if total:
            print(f"  {label}: {tally[has, True]}/{total} 통과")
    return passed


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--sample", action="store_true", help="가상 자료로 만든다")
    parser.add_argument(
        "--dump", type=Path, help="사람이 읽는 Markdown 문서를 이 파일로 쓴다"
    )
    parser.add_argument("--check", action="store_true", help="찾기 시험을 돌린다")
    parser.add_argument(
        "--no-topic",
        action="store_true",
        help="찾기 시험에서 질문의 topic 칸을 무시한다",
    )
    args = parser.parse_args(argv)
    knowledge = Knowledge(ScreenData.choose(prefer_sample=args.sample))
    kinds = Counter(p.id.split("-")[0] for p in knowledge.passages)
    print(
        f"[{'가상 자료' if knowledge.sample else '실제 자료'}] 설명 조각 {len(knowledge.passages)}개 {dict(kinds)}, "
        f"자료 카드 {len(knowledge.hot['records'])} + {len(knowledge.dong['records'])}장, 주제 {len(knowledge.topics)}개"
    )
    if args.dump:
        args.dump.write_text(knowledge.markdown(), encoding="utf-8")
        print("내보냄:", args.dump)
    if args.check:
        check(knowledge, topic=not args.no_topic)


if __name__ == "__main__":
    sys.exit(main())
