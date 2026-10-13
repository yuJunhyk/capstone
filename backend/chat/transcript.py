"""음성 받아쓰기의 앞뒤 처리: 녹음 파일 검사, 따라 적은 지시문 지우기, 받아 적은 글 고치기."""

from __future__ import annotations

import difflib
import io
import re
import struct
import wave

from .catalog import Catalog
from .errors import ChatError
from .units import UNITS


class Recording:
    """브라우저가 보낸 녹음(WAV)."""

    MAX_CHARS = 1_500_000  # base64 글자 수. 30초 WAV(약 0.96MB)가 들어간다
    MAX_SECONDS = 30

    @classmethod
    def seconds(cls, raw: bytes) -> float:
        """16kHz·모노·16비트·30초 이하 WAV 인지 보고 길이(초)를 돌려준다."""
        hint = "다시 녹음해주세요(30초 안)."
        try:
            with wave.open(io.BytesIO(raw)) as audio:
                rate, channels, width, frames = (
                    audio.getframerate(),
                    audio.getnchannels(),
                    audio.getsampwidth(),
                    audio.getnframes(),
                )
        except (wave.Error, EOFError, struct.error, ValueError):
            raise ChatError(
                "invalid_audio", "녹음을 읽지 못했습니다. " + hint, 422
            ) from None
        if rate != 16000 or channels != 1 or width != 2:
            raise ChatError("invalid_audio", "녹음 형식이 맞지 않습니다. " + hint, 422)
        seconds = frames / rate
        if frames == 0 or seconds > cls.MAX_SECONDS:
            raise ChatError(
                "invalid_audio", "녹음이 비었거나 30초를 넘습니다. " + hint, 422
            )
        return seconds

    @staticmethod
    def has_speech(raw: bytes) -> bool:
        """말소리로 볼 만큼 큰 소리가 0.25초 넘게 있는지(0.02초 조각의 소리 크기가 0.015 넘는 것). 화면의 판정과 같은 기준이다.
        Whisper 는 무음·잡음에서 "감사합니다." 같은 없는 말을 적으므로 부르기 전에 걸러 낸다."""
        with wave.open(io.BytesIO(raw)) as audio:
            samples = memoryview(audio.readframes(audio.getnframes())).cast("h")
        loud = 0
        for start in range(0, len(samples) - 319, 320):
            frame = samples[start : start + 320]
            if sum(x * x for x in frame) > 320 * (0.015 * 32768) ** 2:
                loud += 1
                if loud >= 13:
                    return True
        return False


class EchoFilter:
    """모델이 지시문을 따라 적은 부분 지우기.

    말소리가 없거나 아주 짧으면 gemma4:e4b 가 받아 적을 말 대신 지시문을 그대로 적는다
    ("서면상 이 음성을 한국어 글로 그대로 받아 적어라…"). 받아 적은 글에서 지시문과
    6글자 넘게 이어서 겹치는 곳을 찾아 처음 겹친 곳부터 마지막 겹친 곳까지 잘라 낸다.
    """

    LETTERS = re.compile(r"[0-9A-Za-z가-힣]")  # 견줄 때 보는 글자. 공백·문장부호는 뺀다
    MIN_RUN = 6

    @classmethod
    def strip(cls, text, instruction):
        """지시문을 따라 적은 부분을 뺀 글. 겹치는 곳이 없으면 받은 글 그대로."""
        text = str(text or "")
        guide = "".join(cls.LETTERS.findall(instruction))
        for _ in range(3):  # 두 번 따라 적은 경우까지 지운다
            keep = [i for i, ch in enumerate(text) if cls.LETTERS.match(ch)]
            flat = "".join(text[i] for i in keep)
            matcher = difflib.SequenceMatcher(None, flat, guide, autojunk=False)
            runs = [b for b in matcher.get_matching_blocks() if b.size >= cls.MIN_RUN]
            if not runs:
                break
            start = keep[runs[0].a]
            end = keep[runs[-1].a + runs[-1].size - 1] + 1
            text = text[:start].rstrip() + " " + text[end:].lstrip(" .,!?·…")
        return text.strip()


class TopicGuard:
    """주제를 알려 주고 받아 적은 글을 받아도 되는지 본다.

    주제를 알려 주면 모델이 지명을 더 잘 적지만, 말이 없거나 모자랄 때는 주제에 맞는 문장을 지어낸다.
    그래서 주제 없이 받아 적은 글과 견주어, 같은 말을 다르게 적은 것(글자 수가 2 안쪽으로 다르고 절반 넘게 겹침)만 받는다.
    """

    @staticmethod
    def same_speech(plain, hinted) -> bool:
        """hinted 가 plain 과 같은 말을 다시 적은 것인지. 둘 중 하나라도 비었으면 False."""
        letters = EchoFilter.LETTERS
        a, b = "".join(letters.findall(plain or "")), "".join(letters.findall(hinted or ""))
        if not a or not b or abs(len(a) - len(b)) > 2:
            return False
        return difflib.SequenceMatcher(None, a, b, autojunk=False).ratio() >= 0.5


def _near_sounds():
    """비슷한 소리 표: (자리, 낱자, 낱자) → 차이. 자리는 0 초성, 1 중성, 2 받침(대표 소리)."""
    table = {}
    for place, cost, groups in (
        (0, 0.5, "ㄱㄲㅋ ㄷㄸㅌ ㅂㅃㅍ ㅈㅉㅊ ㅅㅆ ㅇㅎ ㄴㄹ"),
        (1, 0.2, "ㅐㅔ ㅒㅖ ㅙㅚㅞ"),
        (
            1,
            0.5,
            "ㅏㅑ ㅓㅕ ㅗㅛ ㅜㅠ ㅐㅒ ㅔㅖ ㅏㅘ ㅓㅝ ㅗㅘ ㅜㅝ ㅘㅝ ㅐㅙ ㅔㅞ ㅐㅞ ㅔㅙ ㅐㅚ ㅔㅚ"
            " ㅣㅟ ㅡㅢ ㅣㅢ ㅔㅢ ㅓㅗ ㅡㅜ ㅡㅓ",
        ),
        (2, 0.5, "ㄴㅁㅇ ㄱㄷㅂ ㄴㄹ"),
    ):
        for group in groups.split():
            for a in group:
                for b in group:
                    if a != b:
                        table.setdefault((place, a, b), cost)
    return table


class Sound:
    """한글 소리 견주기. 글자를 초성·중성·받침으로 풀어 비슷한 소리끼리는 차이를 작게 센다.

    음성 모델은 "광안리"를 "강앙리"처럼 소리가 가까운 글자로 틀린다.
    낱자 하나의 차이: 같은 소리 0, 거의 같은 소리 0.2(ㅐ·ㅔ), 가까운 소리 0.5(ㄱ·ㅋ, ㅏ·ㅘ, 받침 ㄴ·ㅇ), 다른 소리 1.
    """

    FIRST = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
    MIDDLE = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
    # 받침 28가지를 소리 나는 대로 일곱 가지(ㄱㄴㄷㄹㅁㅂㅇ)와 없음(빈칸)으로 묶는다: 낫·낮·낯은 같은 소리
    LAST = " ㄱㄱㄱㄴㄴㄴㄷㄹㄱㅁㄹㄹㄹㅂㄹㅁㅂㅂㄷㄷㅇㄷㄷㄱㄷㅂㄷ"
    NEAR = _near_sounds()

    @classmethod
    def parts(cls, ch):
        """한글 한 글자 → (초성, 중성, 받침 대표 소리). 한글이 아니면 None."""
        code = ord(ch) - 0xAC00
        if not 0 <= code < 11172:
            return None
        return cls.FIRST[code // 588], cls.MIDDLE[code % 588 // 28], cls.LAST[code % 28]

    @classmethod
    def units(cls, text, carry=False):
        """글을 글자마다 (초성, 중성, 받침)으로 푼다. 한글이 아닌 글자는 그대로 둔다.
        carry 면 받침을 뒤 글자의 빈 초성(ㅇ)으로 넘긴다: '북영대'와 '부경대'는 소리가 같다(둘 다 ㅂㅜ·ㄱㅕㅇ·ㄷㅐ)."""
        out = [cls.parts(ch) or ch for ch in text]
        if carry:
            for i in range(len(out) - 1):
                here, after = out[i], out[i + 1]
                if (
                    isinstance(here, tuple)
                    and isinstance(after, tuple)
                    and after[0] == "ㅇ"
                    and here[2] in "ㄱㄴㄷㄹㅁㅂ"
                ):
                    out[i], out[i + 1] = (here[0], here[1], " "), (here[2], *after[1:])
        return out

    @classmethod
    def gap(cls, a, b):
        """두 글의 소리 차이: (차이 합, 가장 큰 낱자 차이). 글자 수가 다르거나 한글 아닌 글자가 다르면 None.
        글자 그대로 견준 것과 받침을 뒤로 넘겨 견준 것 가운데 차이가 작은 쪽을 낸다."""
        if len(a) != len(b):
            return None
        if a == b:
            return 0.0, 0.0
        best = None
        for carry in (False, True):
            total = worst = 0.0
            for p, q in zip(cls.units(a, carry), cls.units(b, carry)):
                if p == q:
                    continue
                if not isinstance(p, tuple) or not isinstance(q, tuple):
                    total = None
                    break
                for place in range(3):
                    if p[place] != q[place]:
                        cost = cls.NEAR.get((place, p[place], q[place]), 1.0)
                        total += cost
                        worst = max(worst, cost)
            if total is not None and (best is None or total < best[0]):
                best = (total, worst)
        return best


class TranscriptFixer:
    """받아 적은 글을 이 화면의 주제(부산 상권·동네)에 맞춰 고친다.

    음성 모델이 "대연3동"을 "대연 삼동", "광안리"를 "강앙리"처럼 받아 적으면 지명 대조가 안 된다.
    1단계 수사→숫자, 2단계 띄어 쓴 숫자 붙이기, 3단계 카탈로그 이름 대조,
    4단계 소리가 비슷한 낱말을 지명·주제 낱말로 바꾸기. 문장 나머지는 그대로 둔다.
    """

    # 사람들이 부르는 지명. frontend/js/chat/AiClient.js 의 PLACE_DONGS 와 같은 목록이다(시험이 둘을 견준다).
    SPOKEN = (
        "광안리",
        "해운대",
        "서면",
        "전포",
        "전포카페거리",
        "남포동",
        "광복로",
        "자갈치",
        "국제시장",
        "센텀",
        "센텀시티",
        "벡스코",
        "경성대",
        "부경대",
        "사직",
        "사직야구장",
        "부산대",
        "온천장",
        "동래",
        "부산역",
        "다대포",
        "태종대",
        "장산",
        "기장",
        "정관",
        "정관신도시",
        "하단",
        "덕천",
    )
    # 지표·업종 이름 말고도 이 화면에서 늘 쓰는 낱말. 다른 낱말로 바꾸지 않는다
    TOPIC_WORDS = (
        "상권",
        "주요상권",
        "행정동",
        "동네",
        "근처",
        "주변",
        "일대",
        "인근",
        "분석",
        "비교",
    )
    # 소리 차이가 커서 규칙으로는 못 잡지만 실제로 이렇게 받아 적힌 지명. 지명 자리에서만 바꾼다
    HEARD = {"설문": "서면"}
    TOPIC = "상권"
    AFTER_TOPIC = (
        "분석",
        "비교",
        "보여",
        "알려",
        "어때",
        "추천",
        "정보",
        "순위",
        "찾아",
        "현황",
        "조회",
    )
    DIGIT_SOUNDS = dict(zip("0123456789", "영일이삼사오육칠팔구"))
    PLACE_TAILS = (
        "상권",
        "근처",
        "주변",
        "일대",
        "인근",
        "쪽",
    )  # 바로 앞이 지명 자리임을 알려 주는 말

    KOREAN_DIGITS = {
        "일": 1,
        "이": 2,
        "삼": 3,
        "사": 4,
        "오": 5,
        "육": 6,
        "칠": 7,
        "팔": 8,
        "구": 9,
    }
    KOREAN_NUMBER = re.compile(r"([일이삼사오육칠팔구십]{1,3})(동|번|호선|가)")
    SPACED_NUMBER = re.compile(r"([가-힣·.]+)\s+(\d+)(동|번|호선|가)")
    PLACE_NUMBER = re.compile(
        r"(\D+?)\d+(동|번|호선|가)"
    )  # 이름 안 숫자 앞 글자: 대연3동 → 대연
    EXIT_AFTER = re.compile(r"\s*출구")
    DONG_STEM = re.compile(r"(\D+?)(?:제?\d+)?([동읍면])$")  # 대연3동 → 대연 + 동
    STATION = re.compile(r"(.+?역)\d+번 출구$")  # 서면역7번 출구 → 서면역
    SPOKEN_DONG = re.compile(
        r"(?<=..)([삼사오육칠팔구])동$"
    )  # 대한삼동 → 대한3동. 일·이는 '일동·이동'이 흔한 낱말이라 뺀다
    NAME_GAPS = re.compile(r"[\s·ㆍ.]")  # 이름 대조 때 빼는 글자: 공백·가운뎃점·마침표
    PARTICLES = (
        "에서",
        "으로",
        "이랑",
        "하고",
        "까지",
        "부터",
        "에",
        "로",
        "랑",
        "과",
        "와",
        "은",
        "는",
        "이",
        "가",
        "을",
        "를",
        "의",
        "도",
        "만",
    )
    PLACE_AFTER = re.compile(
        "(?:" + "|".join(PARTICLES) + r")?\s*(?:" + "|".join(PLACE_TAILS) + ")"
    )

    def __init__(self, catalog: Catalog):
        self.table = self._name_table(catalog)
        self.prefixes = self._number_prefixes(self.table)
        self.words = self._word_table(catalog, self.table)
        self.by_length = {}  # 글자 수 → [(키, 바꿀 글, 종류)]
        for key, (label, kind) in self.words.items():
            self.by_length.setdefault(len(key), []).append((key, label, kind))
        # 4글자 이상 이름은 한 글자를 더하거나 뺀 것도 찾는다: [(키, 키 안의 숫자)]
        self.long_names = [
            (k, re.sub(r"\D", "", k))
            for k, v in self.table.items()
            if v[2] and len(k) >= 4
        ]

    def fix(self, text):
        """받아 적은 글을 고친다. (고친 글, [[고치기 전, 고친 뒤], …])를 돌려준다. 고칠 것이 없으면 (같은 글, [])."""
        original = " ".join(str(text or "").split())[:200]
        fixed = self._join_numbers(self._spell_numbers(original))
        fixed = " ".join(self._match_names(fixed).split())[:200].strip()
        if fixed == original:
            return original, []
        return fixed, self.changed_words(original, fixed)

    @classmethod
    def korean_number(cls, word):
        """한글 수사를 숫자로: '삼'→3, '십삼'→13, '이십일'→21. 수사 꼴이 아니면 None."""
        digits = cls.KOREAN_DIGITS
        head, ten, tail = word.partition("십")
        if not ten:
            return digits.get(word) if len(word) == 1 else None
        if len(head) > 1 or len(tail) > 1:
            return None
        if (head and head not in digits) or (tail and tail not in digits):
            return None
        return digits.get(head, 1) * 10 + digits.get(tail, 0)

    @staticmethod
    def changed_words(before, after):
        """바뀐 낱말 묶음: [['대연 삼동', '대연3동'], …]."""
        a, b = before.split(), after.split()
        matcher = difflib.SequenceMatcher(None, a, b, autojunk=False)
        return [
            [" ".join(a[i1:i2]), " ".join(b[j1:j2])]
            for tag, i1, i2, j1, j2 in matcher.get_opcodes()
            if tag != "equal"
        ]

    @staticmethod
    def one_edit(a, b):
        """두 글이 정확히 한 글자(바꿈·더함·뺌) 차이인지."""
        if len(a) > len(b):
            a, b = b, a
        if a == b or len(b) - len(a) > 1:
            return False
        i = 0
        while i < len(a) and a[i] == b[i]:
            i += 1
        return a[i + (len(a) == len(b)) :] == b[i + 1 :]

    @classmethod
    def _name_table(cls, catalog: Catalog):
        """대조표: 키(공백·가운뎃점 뺌) → (바꿀 이름, 정식 전체 이름, 한 글자 차이 허용).
        행정동은 '남구 대연3동'과 '대연3동' 둘 다 넣는다. 한 글자 차이는 짧은 이름에만 쓴다."""
        table = {}
        for unit in UNITS:
            for name in catalog.areas[unit].values():
                short = name.split(" ", 1)[-1] if unit == "dong" else name
                labels = (
                    [(short, True)] if short == name else [(name, False), (short, True)]
                )
                for label, near in labels:
                    table.setdefault(cls.NAME_GAPS.sub("", label), (label, name, near))
        return table

    @classmethod
    def _word_table(cls, catalog: Catalog, table):
        """소리로 견줄 낱말표: 키(공백·가운뎃점 뺌) → (바꿀 글, 종류). 같은 키는 먼저 넣은 것이 남는다.
        name 자료의 이름 / spoken 사람들이 부르는 지명 / place 동 이름 앞부분·역·구 / term 지표·업종 같은 주제 낱말"""
        words = {}

        def add(label, kind):
            key = cls.NAME_GAPS.sub("", label or "")
            if len(key) >= 2:
                words.setdefault(key, (label, kind))

        for label, _, near in table.values():
            if near:
                add(label, "name")
        for label in cls.SPOKEN:
            add(label, "spoken")
        for name in catalog.areas["dong"].values():
            district, _, short = name.rpartition(" ")
            add(district, "place")  # 해운대구
            add(district[:-1], "place")  # 해운대
            found = cls.DONG_STEM.match(short)
            if found:
                add(found.group(1) + found.group(2), "place")  # 대연동
                add(found.group(1), "place")  # 대연
        for name in catalog.areas["hotplace"].values():
            found = cls.STATION.match(name)
            if found:
                add(found.group(1), "place")  # 서면역
        labels = list(cls.TOPIC_WORDS)
        for unit in UNITS:
            labels += [m["label"] for m in catalog.metrics[unit].values()]
            for name in catalog.industries[unit]:
                labels += name.split("/")  # 국/탕/찌개류
        for label in labels:
            add(label, "term")
            for part in (label or "").split():
                add(part, "term")  # 보행로 경사 → 보행로, 경사
        return words

    @classmethod
    def _number_prefixes(cls, table):
        """숫자 앞 지명 글자: {'동': {'대연', …}, '번': {'서면역', …}}."""
        prefixes = {}
        for key, (_, _, near) in table.items():
            found = cls.PLACE_NUMBER.match(key)
            if found and near:
                prefixes.setdefault(found.group(2), set()).add(found.group(1))
        return prefixes

    def _after_place(self, suffix, before):
        """바로 앞 낱말이 지명 앞부분('대연')으로 끝나는지. 한 글자 앞부분('우')은 낱말이 같을 때만."""
        prefixes = self.prefixes.get(suffix, ())
        words = before.split()
        word = self.NAME_GAPS.sub("", words[-1]) if words else ""
        return any(word == p or (len(p) > 1 and word.endswith(p)) for p in prefixes)

    def _spell_numbers(self, text):
        """1단계: 지명·출구 문맥의 한글 수사만 숫자로('대연 삼동'→'대연 3동', '칠번 출구'→'7번 출구')."""
        start = 0
        while True:
            found = self.KOREAN_NUMBER.search(text, start)
            if not found:
                return text
            word, suffix = found.groups()
            value = self.korean_number(word)
            exit_after = suffix == "번" and self.EXIT_AFTER.match(text, found.end())
            if word + suffix == "이번" and not exit_after:
                value = None  # '서면역 이번에'의 '이번'은 흔한 낱말이라 '출구'가 따라올 때만 바꾼다
            if value is not None and (
                exit_after
                or suffix == "호선"
                or self._after_place(suffix, text[: found.start()])
            ):
                text = text[: found.start()] + str(value) + text[found.end(1) :]
                start = found.start() + len(str(value))
            else:
                start = found.start() + 1  # '범일이동'처럼 한 글자 뒤에서 다시 본다

    def _join_numbers(self, text):
        """2단계: 띄어 쓴 숫자를 붙인다('대연 3동'→'대연3동', '서면역 7번 출구'→'서면역7번 출구')."""

        def join(found):
            word, number, suffix = found.groups()
            station_exit = (
                suffix == "번"
                and word.endswith("역")
                and self.EXIT_AFTER.match(found.string, found.end())
            )
            if station_exit or self._after_place(suffix, word):
                return word + number + suffix
            return found.group(0)

        return self.SPACED_NUMBER.sub(join, text)

    def _topic_word(self, text, taken):
        """'상권'을 비슷한 소리로 적은 낱말을 고친다('상관 분석해줘'·'3권 분석해줘' → '상권 분석해줘').
        '상관'은 흔한 낱말이라 뒤에 분석·비교 같은 말이 오거나 바로 앞이 지명일 때만 바꾼다.
        두 글자를 두 글자로 바꾸므로 글자 자리(taken)는 그대로다."""
        words = list(re.finditer(r"\S+", text))
        for i, found in enumerate(words):
            at, word = found.start(), found.group()
            head, rest = word[:2], word[2:]
            if len(head) < 2 or head == self.TOPIC or any(taken[at : at + 2]):
                continue
            if rest and rest not in self.PARTICLES:
                continue  # '상관없어'는 그대로
            sound = "".join(self.DIGIT_SOUNDS.get(ch, ch) for ch in head)  # 3권 → 삼권
            gap = Sound.gap(sound, self.TOPIC)
            if gap is None or gap[0] > 1.0 or gap[1] > 0.5:
                continue
            after = words[i + 1].group() if i + 1 < len(words) else ""
            before = words[i - 1] if i else None
            if after.startswith(self.AFTER_TOPIC) or (
                before is not None and self._is_place(before, taken)
            ):
                text = text[:at] + self.TOPIC + text[at + 2 :]
        return text

    def _is_place(self, found, taken):
        """그 낱말(끝 조사는 뗌)이 아는 지명인지."""
        if taken[found.start()]:
            return True
        flat = self.NAME_GAPS.sub("", found.group())
        return any(
            self.words.get(stem, ("", "term"))[1] != "term"
            for stem, _ in self._stems(flat)
        )

    def _stems(self, flat):
        """낱말에서 끝 조사나 '상권·근처' 같은 꼬리말을 뗀 모양들: [(글, 뗀 꼬리말이 지명 자리를 알려 주는지)]."""
        stems = [(flat, False)]
        for tails, place in ((self.PARTICLES, False), (self.PLACE_TAILS, True)):
            stems += [
                (flat[: -len(tail)], place)
                for tail in tails
                if flat.endswith(tail) and len(flat) > len(tail)
            ]
        return stems

    def _candidates(self, form, place):
        """낱말 하나에 걸리는 후보: (바꿀 글, 소리 차이)들. 이미 아는 낱말이면 (None, 0) 하나만 낸다.

        place 는 뒤에 '상권·근처'가 따라오는 지명 자리인지. 허용하는 차이는 이렇다.
        - 두 글자: 지명 자리에서 사람들이 부르는 지명과 가까운 소리 하나 차이(서명 → 서면)일 때만.
          두 글자 낱말은 서로 너무 가까워(기존·기장, 인기·인구) 더 넓히지 않는다.
        - 세 글자 이상: 가까운 소리끼리만 어긋났고 합이 1 이하(강앙리 → 광안리). 다섯 글자부터는 1.5 이하.
          지명 자리의 지명은 0.5 더 받는다(관할리 상권 → 광안리 상권).
          아예 다른 소리가 하나라도 끼면 받지 않는다(신호등·신호동, 세대주·세대수는 다른 낱말).
          다만 사람들이 부르는 지명(광안리·부경대 등 28개)은 다른 소리 하나, 합 1 이하까지 받는다(구경대 → 부경대).
        - 4글자 이상인 자료의 이름은 한 글자를 바꾸거나 더하거나 뺀 것(숫자는 같아야 함)."""
        if form in self.words:
            yield None, 0.0
            return
        if place and form in self.HEARD:
            yield self.HEARD[form], 1.0
        size = len(form)
        for key, label, kind in self.by_length.get(size, ()):
            gap = Sound.gap(form, key)
            if gap is None:
                continue
            total, worst = gap
            if size == 2:
                near = place and kind == "spoken" and total <= 0.5
            else:
                limit = 1.5 if size >= 5 else 1.0
                if place and kind != "term":
                    limit += 0.5
                # 사람들이 부르는 지명 28개는 아예 다른 소리 하나까지 받는다(구경대 → 부경대)
                near = (worst <= 0.5 and total <= limit) or (
                    kind == "spoken" and total <= 1.0
                )
            if near:
                yield label, total
        digits = re.sub(r"\D", "", form)
        for key, key_digits in self.long_names:
            if (
                abs(len(key) - size) <= 1
                and key_digits == digits
                and self.one_edit(form, key)
            ):
                gap = Sound.gap(form, key)
                yield self.table[key][0], gap[0] if gap else 1.5

    def _near_words(self, text, taken):
        """4단계: 정확히 맞는 이름이 없는 낱말(1~3개 이어 붙임, 끝 조사 뗌)을 소리가 비슷한 지명·주제 낱말로 바꾼다.
        겹치는 자리에 차이가 0.5 안쪽으로 비슷한 다른 후보가 있으면(아는 낱말 포함) 넘겨짚지 않고 둔다."""
        hits = {}  # (원문 시작, 끝, 바꿀 글 또는 None) → 소리 차이
        words = list(re.finditer(r"\S+", text))
        for i, first in enumerate(words):
            for last in words[i : i + 3]:
                spots = [
                    j
                    for j in range(first.start(), last.end())
                    if not self.NAME_GAPS.match(text[j])
                ]
                flat = "".join(text[j] for j in spots)
                if not flat:
                    continue  # 마침표만 있는 낱말
                for stem, place in self._stems(flat):
                    start, end = first.start(), spots[len(stem) - 1] + 1
                    if any(taken[start:end]):
                        continue
                    place = place or bool(self.PLACE_AFTER.match(text, end))
                    forms = [stem]
                    # 수사를 숫자로 바꾼 모양도 견준다. 글자 수가 같아 자리는 그대로다
                    spoken = self.SPOKEN_DONG.search(stem)
                    if spoken:
                        number = self.KOREAN_DIGITS[spoken.group(1)]
                        forms.append(f"{stem[: spoken.start()]}{number}동")
                    for form in forms:
                        for label, cost in self._candidates(form, place):
                            hit = (start, end, label)
                            hits[hit] = min(cost, hits.get(hit, cost))
        chosen = []
        # 차이가 작은 것부터, 같으면 좁은 자리부터 고른다
        order = sorted(hits.items(), key=lambda h: (h[1], h[0][1] - h[0][0]))
        for (start, end, label), cost in order:
            if label is None or any(s < end and start < e for s, e, _ in chosen):
                continue
            rival = any(
                s < end and start < e and other != label and rival_cost < cost + 0.5
                for (s, e, other), rival_cost in hits.items()
            )
            if not rival:
                chosen.append((start, end, label))
        return chosen

    def _match_names(self, text):
        """3·4단계: 공백·가운뎃점을 뺀 글에서 카탈로그 이름을 찾아 원문 자리를 정식 이름으로 바꾸고(긴 이름부터),
        남은 낱말은 소리가 비슷한 지명·주제 낱말로 바꾼다."""
        table = self.table
        keep = [i for i, ch in enumerate(text) if not self.NAME_GAPS.match(ch)]
        flat = "".join(text[i] for i in keep)
        taken = [False] * len(text)
        edits = []  # (원문 시작, 끝, 바꿀 이름)
        for key in sorted(table, key=len, reverse=True):
            at = flat.find(key)
            while at >= 0:
                start, end = keep[at], keep[at + len(key) - 1] + 1
                if not any(taken[start:end]):
                    taken[start:end] = [True] * (end - start)
                    edits.append((start, end, table[key][0]))
                at = flat.find(key, at + 1)
        text = self._topic_word(text, taken)
        edits += self._near_words(text, taken)
        for start, end, label in sorted(edits, reverse=True):
            text = text[:start] + label + text[end:]
        return text
