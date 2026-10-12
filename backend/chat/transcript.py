"""음성 받아쓰기의 앞뒤 처리: 녹음 파일 검사와 받아 적은 글 고치기."""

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


class TranscriptFixer:
    """받아 적은 글을 카탈로그 이름에 맞춰 고친다.

    음성 모델이 "대연3동"을 "대연 삼동"처럼 받아 적으면 지명 대조가 안 된다.
    1단계 수사→숫자, 2단계 띄어 쓴 숫자 붙이기, 3단계 카탈로그 이름 대조. 문장 나머지는 그대로 둔다.
    """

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

    def __init__(self, catalog: Catalog):
        self.table = self._name_table(catalog)
        self.prefixes = self._number_prefixes(self.table)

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

    def _near_names(self, text, taken):
        """정확히 맞는 이름이 없는 낱말(1~3개 이어 붙임, 끝 조사 뗌)을 4글자 이상 이름과 한 글자 차이로 찾는다.
        숫자가 다르면('가야동'→'가야2동') 다른 곳이므로 두지 않고, 겹치는 자리에 여러 이름이 걸리면 두지 않는다."""
        table = self.table
        names = [
            (k, re.sub(r"\D", "", k)) for k, v in table.items() if v[2] and len(k) >= 4
        ]
        words = list(re.finditer(r"\S+", text))
        hits = []  # (원문 시작, 끝, 걸린 이름 키, 견준 낱말 길이)
        for i, first in enumerate(words):
            for last in words[i : i + 3]:
                spots = [
                    j
                    for j in range(first.start(), last.end())
                    if not self.NAME_GAPS.match(text[j])
                ]
                flat = "".join(text[j] for j in spots)
                stems = [flat] + [
                    flat[: -len(p)]
                    for p in self.PARTICLES
                    if flat.endswith(p) and len(flat) > len(p)
                ]
                for stem in stems:
                    start, end = first.start(), spots[len(stem) - 1] + 1
                    if any(taken[start:end]):
                        continue
                    digits = re.sub(r"\D", "", stem)
                    for key, key_digits in names:
                        if (
                            abs(len(key) - len(stem)) <= 1
                            and key_digits == digits
                            and self.one_edit(stem, key)
                        ):
                            hits.append((start, end, key, len(stem)))
        chosen, group = [], []
        for hit in sorted(hits) + [None]:
            if group and (hit is None or hit[0] >= max(h[1] for h in group)):
                if len({table[h[2]][1] for h in group}) == 1:  # 한 곳만 걸렸을 때만
                    best = min(
                        group, key=lambda h: (abs(h[3] - len(h[2])), h[1] - h[0])
                    )
                    chosen.append((best[0], best[1], table[best[2]][0]))
                group = []
            if hit is not None:
                group.append(hit)
        return chosen

    def _match_names(self, text):
        """3단계: 공백·가운뎃점을 뺀 글에서 카탈로그 이름을 찾아 원문 자리를 정식 이름으로 바꾼다(긴 이름부터)."""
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
        edits += self._near_names(text, taken)
        for start, end, label in sorted(edits, reverse=True):
            text = text[:start] + label + text[end:]
        return text
