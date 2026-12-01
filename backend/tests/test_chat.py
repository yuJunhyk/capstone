"""질문 창(backend.chat) 시험. 표준 라이브러리 unittest만 쓴다.

실행: python3 -m unittest backend.tests.test_chat -v
화면 자료가 있어야 한다(실제 자료가 없으면 저장소에 든 가상 자료로 돈다. 이름·지표 목록은 둘이 같다).
- Ollama 없이 도는 시험: 카탈로그, 계획 검사, reply 숫자 지우기, 요청 문맥, WAV 검사, 받아 적은 글 고치기(소리가 비슷한 낱말, 따라 적은 지시문 지우기 포함), 한 줄씩 읽기·대답 멈추기.
- 실제 Ollama 시험: 모델이 없으면 건너뛴다. 고정 요청 17개(조회 12개 + 대화 5개)의 계획을 표로 보인다(기대와 달라도 실패로 두지 않음).
  CHAT_PLAN_COLD=1 이면 먼저 모델을 내려 첫 호출이 모델 읽기를 포함하게 한다.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
import socket
import threading
import time
import unittest
import wave
from unittest import mock
from urllib.request import Request, urlopen

os.environ["WHISPER_MODEL"] = "off"  # 시험에서는 받아쓰기 전용 모델을 띄우지 않는다

from backend.chat import (  # noqa: E402
    Catalog,
    ChatError,
    ChatRequest,
    ChatService,
    EchoFilter,
    OllamaClient,
    PlanSchema,
    PromptBuilder,
    Recording,
    Settings,
    Sound,
    Stopper,
    TopicGuard,
    TranscriptFixer,
    WhisperEngine,
)
from backend.chat import ollama as ollama_module
from backend.chat.grounded import GroundedAnswer, SentenceStream
from backend.chat.knowledge import Passage
from backend.chat.units import VERSION
from backend.paths import ROOT
from backend.screen_data import ScreenData

DATA = ScreenData.choose()
CATALOG = Catalog.load(DATA)
LOCAL_MODEL = Settings.LOCAL_MODELS[0]


def fake_settings():
    """아무도 받지 않는 주소를 가리키는 설정. 모델을 부르지 않는 시험에 쓴다."""
    return Settings(base="http://127.0.0.1:9", model=LOCAL_MODEL, thinking=False)


def wav_bytes(seconds=1.0, rate=16000, channels=1, width=2):
    """무음 WAV 바이트."""
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as audio:
        audio.setnchannels(channels)
        audio.setsampwidth(width)
        audio.setframerate(rate)
        audio.writeframes(b"\x00" * int(rate * seconds) * channels * width)
    return buffer.getvalue()


def area_id(unit, name):
    """이름(행정동은 '대연3동'처럼 동 이름만 써도 됨)으로 ID를 찾는다."""
    for key, value in CATALOG.areas[unit].items():
        if name in (value, value.split(" ", 1)[-1]):
            return key
    raise KeyError(name)


def plan_of(**fields):
    return {"status": "ready", "task": "query", "scope": "selected", **fields}


class CatalogTest(unittest.TestCase):
    def test_two_units(self):
        cat = CATALOG
        self.assertEqual(len(cat.areas["hotplace"]), 55)
        self.assertEqual(len(cat.areas["dong"]), 206)
        self.assertIn("남구 대연3동", cat.areas["dong"].values())
        self.assertIn("서면역7번 출구", cat.areas["hotplace"].values())
        self.assertIn("sales", cat.metrics["hotplace"])
        self.assertNotIn("sales", cat.metrics["dong"])
        self.assertIn("walk_slope", cat.metrics["dong"])
        self.assertEqual(
            set(cat.metrics["dong"]["walk_slope"]), {"label", "definition", "unit"}
        )
        self.assertEqual(len(cat.industries["hotplace"]), 15)
        self.assertIn("카페", cat.industries["hotplace"])
        self.assertEqual(
            cat.industries["dong"],
            ["음식", "소매", "서비스", "오락", "교육", "숙박"],
        )

    def test_schema(self):
        spec = PlanSchema(CATALOG).spec
        fields = spec["properties"]
        self.assertEqual(spec["required"], list(fields))
        self.assertEqual(fields["unit"]["enum"], [None, "hotplace", "dong"])
        self.assertEqual(
            fields["industry"], {"type": ["string", "null"], "maxLength": 30}
        )
        self.assertEqual(fields["reply"]["maxLength"], 400)  # 대화형 답 한도
        self.assertIn("chat", fields["task"]["enum"])
        for key in (
            "sales",
            "floating",
            "walk_slope",
            "steep",
            "dong_visit",
            "access",
            None,
        ):
            self.assertIn(key, fields["metric"]["enum"])
        self.assertEqual(list(fields)[-1], "reply")

    def test_prompt_names_only(self):
        text = PromptBuilder(CATALOG).system
        self.assertIn("부전2동", text)
        self.assertIn("남포역7번 출구", text)
        self.assertNotIn(area_id("dong", "부전2동"), text)  # ID는 넣지 않는다


class ValidateTest(unittest.TestCase):
    def setUp(self):
        self.schema = PlanSchema(CATALOG)

    def test_defaults_filled(self):
        plan, dropped = self.schema.finish(plan_of(unit="dong", scope="named", mentions=["남포동"], apply=True))
        self.assertEqual(set(plan), set(PlanSchema.defaults()))
        self.assertEqual(plan["reply"], "")
        self.assertFalse(dropped)

    def test_rejects_bad_plans(self):
        bad = [
            {"foo": 1},
            {"unit": "city"},
            {"limit": 11},
            {"metric": "profit"},
            {"industry": "가" * 31},
            {"positions": [0]},
            {"mentions": ["a"] * 11},
            {"filters": [{"metric": "sales", "op": "lt"}]},
            {"apply": "yes"},
        ]
        for fields in bad:
            with self.subTest(fields=fields), self.assertRaises(ChatError) as caught:
                self.schema.finish(plan_of(**fields))
            self.assertEqual(caught.exception.code, "invalid_plan")
        with self.assertRaises(ChatError):
            self.schema.finish({"task": "query", "scope": "all"})  # status 없음

    def test_reply_digits(self):
        cases = [
            ("매출 상위 5곳을 보여 드립니다.", [], "", True),
            (
                "부전2동과 남포동을 비교합니다.",
                ["부전2동", "남포동"],
                "부전2동과 남포동을 비교합니다.",
                False,
            ),
            (
                "서면역7번 출구 주요상권 상세를 엽니다.",
                [],
                "서면역7번 출구 주요상권 상세를 엽니다.",
                False,
            ),
            ("지도를 2D로 바꿉니다.", [], "지도를 2D로 바꿉니다.", False),
            ("평균 매출은 ３천만원입니다.", [], "", True),
        ]
        for reply, mentions, expected, dropped in cases:
            with self.subTest(reply=reply):
                plan, was_dropped = self.schema.finish(plan_of(reply=reply, mentions=mentions))
                self.assertEqual((plan["reply"], was_dropped), (expected, dropped))
        plan, _ = self.schema.finish(plan_of(reply="가" * 300))
        self.assertEqual(len(plan["reply"]), 160)

    def test_chat_reply(self):
        """대화형 답: 단위가 붙은 수치만 막고, 비거나 버려지면 기본 문장을 채운다."""
        intro = "부산 주요상권 55곳과 행정동 206곳의 지표를 지도에서 비교해 드립니다."
        cases = [
            ("안녕하세요! 무엇을 도와드릴까요?", None, False),
            (intro, None, False),
            ("대연3동은 지도를 3D로 바꾸면 경사가 잘 보입니다.", None, False),
            ("서면역7번 출구 매출은 3천만원입니다.", PlanSchema.CHAT_REPLY_DEFAULT, True),
            ("그 동네 방문인구는 5만 명입니다.", PlanSchema.CHAT_REPLY_DEFAULT, True),
            ("접근성 80점으로 1위입니다.", PlanSchema.CHAT_REPLY_DEFAULT, True),
            ("", PlanSchema.CHAT_REPLY_DEFAULT, False),
        ]
        for reply, expected, dropped in cases:
            with self.subTest(reply=reply):
                plan, was_dropped = self.schema.finish(plan_of(task="chat", reply=reply))
                self.assertEqual(
                    (plan["reply"], was_dropped), (expected or reply, dropped)
                )
        plan, _ = self.schema.finish(plan_of(task="chat", reply="가" * 500))
        self.assertEqual(len(plan["reply"]), 400)
        # 같은 문장도 조회 답(task=query)에서는 숫자가 있어 지운다
        plan, was_dropped = self.schema.finish(plan_of(reply=intro))
        self.assertEqual((plan["reply"], was_dropped), ("", True))

    def test_chat_resets_query_fields(self):
        """모델이 조회 조건을 남겨도 대화에서는 기본값으로 되돌린다(이전 결과를 다시 보여 주지 않게)."""
        plan, _ = self.schema.finish(plan_of(
                task="chat",
                scope="previous",
                apply=True,
                mentions=["남포동"],
                metric="sales",
                limit=5,
                compare=True,
                reply="안녕하세요",
            ))
        self.assertEqual(plan, {**PlanSchema.defaults(), "task": "chat", "reply": "안녕하세요"})


class ContextTest(unittest.TestCase):
    def setUp(self):
        self.cat = CATALOG
        self.prompts = PromptBuilder(CATALOG)

    def payload(self, **fields):
        return {
            "schema_version": VERSION,
            "message": "보여줘",
            "unit": "hotplace",
            **fields,
        }

    def test_unit_required(self):
        bad = [
            {"unit": None},
            {"unit": "city"},
            {"schema_version": "chat-plan-2"},
            {"provider": "gemini"},
            {
                "state": {"selected": area_id("dong", "대연3동")}
            },  # hotplace 화면에 행정동 ID
            {"state": {"pins": [area_id("dong", "남포동")]}},
            {"snapshots": [{"unit": "hotplace", "ids": [area_id("dong", "남포동")]}]},
            {"state": {"metric": "profit"}},
            {"state": {"industry": "카페"}},
            {
                "snapshots": [
                    {"ids": [area_id("hotplace", "서면역7번 출구")], "industry": "grp:"}
                ]
            },
            {"extra": 1},
        ]
        for fields in bad:
            with self.subTest(fields=fields), self.assertRaises(ChatError) as caught:
                ChatRequest.parse(self.payload(**fields), self.cat)
            self.assertEqual(caught.exception.code, "invalid_request")

    def test_industry_codes(self):
        for code in ("all", "grp:food", "csv:S0219", "sbz:I21006", None):
            with self.subTest(code=code):
                ctx = ChatRequest.parse(
                    self.payload(
                        state={"industry": code},
                        snapshots=[
                            {
                                "ids": [area_id("hotplace", "서면역7번 출구")],
                                "industry": code,
                            }
                        ],
                    ),
                    self.cat,
                )
                self.assertEqual(
                    (ctx.state["industry"], ctx.snapshots[0]["industry"]),
                    (code, code),
                )
                if code:
                    self.assertIn(
                        code, self.prompts.user(ctx)
                    )  # 값 그대로 모델 문맥에 넘긴다

    def test_units_checked_separately(self):
        dong = area_id("dong", "대연3동")
        hotplace = area_id("hotplace", "서면역7번 출구")
        ctx = ChatRequest.parse(
            self.payload(
                unit="dong",
                state={"selected": dong, "industry": "all", "metric": "walk_slope"},
                snapshots=[
                    {"unit": "hotplace", "ids": [hotplace], "metric": "sales"},
                    {"ids": [dong]},
                ],
            ),
            self.cat,
        )
        self.assertEqual(ctx.unit, "dong")
        self.assertEqual([row["unit"] for row in ctx.snapshots], ["hotplace", "dong"])
        text = self.prompts.user(ctx)
        self.assertIn("현재 화면 단위: dong", text)
        self.assertIn("남구 대연3동", text)
        self.assertIn("서면역7번 출구", text)
        self.assertNotIn(dong, text)


class AudioTest(unittest.TestCase):
    def test_wav_check(self):
        self.assertEqual(Recording.seconds(wav_bytes(1.0)), 1.0)
        bad = [
            wav_bytes(1.0, rate=8000),
            wav_bytes(1.0, channels=2),
            wav_bytes(1.0, width=1),
            wav_bytes(31.0),
            wav_bytes(0.0),
            b"not a wav file",
            b"",
        ]
        for raw in bad:
            with self.subTest(size=len(raw)), self.assertRaises(ChatError) as caught:
                Recording.seconds(raw)
            self.assertEqual(
                (caught.exception.code, caught.exception.status), ("invalid_audio", 422)
            )

    def test_transcribe_rejects_before_model(self):
        service = ChatService(DATA, settings=fake_settings)
        good = base64.b64encode(wav_bytes(1.0)).decode()
        cases = [
            ((good, "mp3"), "invalid_audio", 422),
            (("@@@", "wav"), "invalid_audio", 422),
            (("A" * (Recording.MAX_CHARS + 4), "wav"), "body_size", 413),
            ((None, "wav"), "invalid_request", 400),
            (
                (base64.b64encode(wav_bytes(1.0, rate=44100)).decode(), "wav"),
                "invalid_audio",
                422,
            ),
        ]
        for args, code, status in cases:
            with self.subTest(code=code), self.assertRaises(ChatError) as caught:
                service.transcribe(*args)
            self.assertEqual(
                (caught.exception.code, caught.exception.status), (code, status)
            )


class TranscriptFixTest(unittest.TestCase):
    """받아 적은 글 고치기(수사→숫자, 띄어쓰기, 카탈로그 이름 대조, 소리가 비슷한 낱말)와 따라 적은 지시문 지우기. Ollama 없이 돈다."""

    def test_normalize_transcript(self):
        fixer = TranscriptFixer(CATALOG)
        cases = [
            ("대연 삼동 상권 분석해 줘", "대연3동 상권 분석해 줘"),
            ("서면역 칠번 출구 상권 분석해줘", "서면역7번 출구 상권 분석해줘"),
            ("부전 이동이랑 남포동 비교해줘", "부전2동이랑 남포동 비교해줘"),
            ("경성대 부경대역 일번 출구 보여줘", "경성대·부경대역1번 출구 보여줘"),
            ("하단역 십이번 출구", "하단역12번 출구"),
            ("서면역 십삼번 출구", "서면역13번 출구"),
            ("범일이동 상권", "범일2동 상권"),  # 붙여 쓴 수사, 앞 글자 '일'은 지명
            ("이호선 타고 가", "2호선 타고 가"),
            # 아래는 그대로 둔다
            ("지도를 이차원으로 바꿔줘", "지도를 이차원으로 바꿔줘"),
            ("이동 수단 알려줘", "이동 수단 알려줘"),
            (
                "광안리 근처 상권 분석해줘",
                "광안리 근처 상권 분석해줘",
            ),  # 카탈로그에 없음
            ("부산에서 이동하는 법", "부산에서 이동하는 법"),
            (
                "수영역 이번에 가볼까",
                "수영역 이번에 가볼까",
            ),  # '이번'은 출구가 따라올 때만
            (
                "가야동 상권",
                "가야동 상권",
            ),  # 숫자가 다른 이름(가야2동)으로 넘겨짚지 않는다
            ("대연동 상권", "대연동 상권"),  # 대연1·3·4·5·6동 여러 곳이 걸림
            ("대연3동 상권 분석해 줘", "대연3동 상권 분석해 줘"),
        ]
        for said, want in cases:
            with self.subTest(said=said):
                fixed, changes = fixer.fix(said)
                self.assertEqual(fixed, want)
                self.assertEqual(bool(changes), said != want)
        self.assertEqual(
            fixer.fix("대연 삼동 상권 분석해 줘")[1],
            [["대연 삼동", "대연3동"]],
        )
        long_text = fixer.fix("대연 삼동 상권 " * 60)[0]
        self.assertLessEqual(len(long_text), 200)

    def test_sound_alike_words(self):
        """4단계: 소리가 비슷하게 받아 적힌 낱말을 지명·주제 낱말로 바꾼다."""
        fixer = TranscriptFixer(CATALOG)
        cases = [
            ("강앙리 분석해 줘", "광안리 분석해 줘"),  # 가까운 소리 둘(ㅏ·ㅘ, 받침 ㅇ·ㄴ)
            ("헤운데 카페 매출 상위 다섯 곳", "해운대 카페 매출 상위 다섯 곳"),
            ("관할리 상관 분석해줘", "광안리 상권 분석해줘"),  # 지명 자리라 0.5 더 받는다
            ("광활리 상권 어때", "광안리 상권 어때"),
            ("설문 3권 분석해 줘", "서면 상권 분석해 줘"),  # 3권 → 상권, 실제로 받아 적힌 '설문'
            ("서면 상관 분석해 줘", "서면 상권 분석해 줘"),
            ("서명 근처 상권", "서면 근처 상권"),  # 두 글자는 지명 자리에서 가까운 소리 하나만
            ("대한 삼동이랑 남포동 비교해 줘", "대연3동이랑 남포동 비교해 줘"),
            ("민낙동 분석해 줘", "민락동 분석해 줘"),
            ("유동잉구 많은 곳", "유동인구 많은 곳"),
            ("편이점 매출", "편의점 매출"),
            ("북영대 근처 상권 분석해줘", "부경대 근처 상권 분석해줘"),  # 받침이 뒤 글자로 넘어간 것
            ("구경대 상권 분석해줘", "부경대 상권 분석해줘"),  # 부르는 지명은 다른 소리 하나까지
            ("강앙리 . 상권 분석해 줘.", "광안리 . 상권 분석해 줘."),  # 마침표만 있는 낱말이 끼어도 된다
        ]
        for said, want in cases:
            with self.subTest(said=said):
                self.assertEqual(fixer.fix(said)[0], want)
        self.assertEqual(
            fixer.fix("강앙리 상권 분석해 줘")[1], [["강앙리", "광안리"]]
        )
        untouched = [
            "서명 분석해 줘",  # 지명 자리가 아니면 두 글자는 두지 않는다
            "대형 상권 보여줘",
            "기존 상권이랑 비교해줘",
            "동네 상권 알려줘",
            "인기 상권 알려줘",
            "전부 상권 보여줘",
            "그건 상관없어",
            "상관 관계 보여줘",
            "상황 분석해 줘",
            "신호등 근처 상권",  # 신호동과 아예 다른 소리(ㅡ·ㅗ)
            "수영로 근처 상권",
            "세대주 많은 동네",
            "영도 상권 분석해줘",
            "송도 근처 상권",
            "청사포 상권 어때",
            "수영구 상권 분석해줘",
            "센터 근처 상권",
            "전부 이동해 줘",
            "장사 잘되는 곳 알려줘",
            "부산에 있는 카페",
            "오늘 날씨 어때",
            "안녕하세요 반갑습니다",
            "내일 회의는 몇 시에 시작해",
            "지도를 삼차원으로 바꿔 줘",
            "매출 상위 다섯 곳 보여 줘",
            "보행로 경사 가파른 동네 알려 줘",
            "접근성 점수 높은 동네 알려 줘",
            "전포 카페거리 상권 어때",
            "방문인구 많은 동네 다섯 곳",
            "하단역 근처 편의점 매출",
        ]
        for said in untouched:
            with self.subTest(said=said):
                self.assertEqual(fixer.fix(said), (said, []))

    def test_sound_gap(self):
        self.assertEqual(len(Sound.LAST), 28)
        self.assertEqual(Sound.parts("광"), ("ㄱ", "ㅘ", "ㅇ"))
        self.assertEqual(Sound.parts("낮"), ("ㄴ", "ㅏ", "ㄷ"))  # 받침은 대표 소리
        self.assertIsNone(Sound.parts("3"))
        self.assertEqual(Sound.gap("강앙리", "광안리"), (1.0, 0.5))
        self.assertEqual(Sound.gap("낫", "낮"), (0.0, 0.0))
        self.assertEqual(Sound.gap("북영대", "부경대"), (0.0, 0.0))  # 받침을 뒤로 넘기면 같은 소리
        self.assertEqual(Sound.gap("신호등", "신호동"), (1.0, 1.0))
        self.assertIsNone(Sound.gap("서면", "서면역"))  # 글자 수가 다름
        self.assertIsNone(Sound.gap("대연3동", "대연4동"))  # 숫자가 다름

    def test_spoken_places_match_frontend(self):
        """사람들이 부르는 지명 목록이 화면의 별칭표(PLACE_DONGS)와 같은지."""
        source = (ROOT / "frontend/js/chat/AiClient.js").read_text("utf-8")
        block = re.search(r"const PLACE_DONGS = \{(.*?)\n\};", source, re.S).group(1)
        keys = re.findall(r"^\s*([가-힣A-Za-z0-9]+):", block, re.M)
        self.assertEqual(sorted(TranscriptFixer.SPOKEN), sorted(keys))

    def test_echo_filter(self):
        """모델이 지시문을 따라 적은 부분만 지운다."""
        prompt = ChatService.TRANSCRIBE_PROMPT
        cases = [
            (prompt, ""),
            ("서면상 " + prompt, "서면상"),
            ("서면 상권 분석해 줘 " + prompt.replace(".", "").replace("·", " "), "서면 상권 분석해 줘"),
            ("광야 " + prompt[:40], "광야"),  # 토큰 한도에서 잘린 지시문
            ("광안리 " + prompt + " 상권 분석해 줘", "광안리 상권 분석해 줘"),
            (prompt + " " + prompt, ""),
            ("서면 상권 분석해 줘", "서면 상권 분석해 줘"),
            ("받아 적어 줘", "받아 적어 줘"),  # 짧게 겹치는 말은 그대로
            ("", ""),
        ]
        for said, want in cases:
            with self.subTest(said=said[:30]):
                self.assertEqual(EchoFilter.strip(said, prompt), want)

    def test_transcribe_drops_echo(self):
        """지시문은 시스템 칸에, 음성만 사용자 칸에 보낸다. 따라 적은 지시문은 지우고, 그것뿐이면 못 알아들은 것으로 본다."""
        good = base64.b64encode(wav_bytes(1.0)).decode()
        plain, topic = ChatService.TRANSCRIBE_PROMPT, ChatService.TRANSCRIBE_TOPIC_PROMPT
        sent, replies = [], {}

        class FakeClient(OllamaClient):
            def post_json(self, url, body, timeout):
                sent.append(body["messages"])
                return {"message": {"content": replies[body["messages"][0]["content"]]}}

        service = ChatService(DATA, settings=fake_settings, client=FakeClient())
        replies.update({plain: "강앙리 상권 분석해 줘 " + plain, topic: topic})
        first = service.transcribe(good)
        self.assertEqual(
            (first["text"], first["original"], first["changes"]),
            ("광안리 상권 분석해 줘", "강앙리 상권 분석해 줘", [["강앙리", "광안리"]]),
        )
        self.assertEqual([m["role"] for m in sent[0]], ["system", "user"])
        self.assertEqual((sent[0][1]["content"], len(sent[0][1]["images"])), ("", 1))
        self.assertEqual([m[0]["content"] for m in sent], [plain, topic])
        for reply in (plain, ""):
            replies[plain] = reply
            with self.assertRaises(ChatError) as caught:
                service.transcribe(good)
            self.assertEqual(
                (caught.exception.code, caught.exception.status),
                ("empty_transcript", 422),
            )
        self.assertEqual(len(sent), 4)  # 첫 결과가 비면 두 번째는 부르지 않는다

    def test_whisper_path(self):
        """받아쓰기 전용 모델이 있으면 그쪽으로 받아 적는다. 말소리가 없으면 부르지 않고, 실패하면 Ollama 모델로 넘어간다."""
        loud = io.BytesIO()
        with wave.open(loud, "wb") as audio:
            audio.setnchannels(1)
            audio.setsampwidth(2)
            audio.setframerate(16000)
            audio.writeframes(b"".join((b"\x00\x20", b"\x00\xe0")[i % 2] for i in range(16000)))
        self.assertTrue(Recording.has_speech(loud.getvalue()))
        self.assertFalse(Recording.has_speech(wav_bytes(3.0)))
        self.assertFalse(WhisperEngine().available())  # WHISPER_MODEL=off
        calls = []

        class FakeWhisper:
            model = type("M", (), {"name": "fake.bin"})

            def __init__(self, reply):
                self.reply = reply

            def available(self):
                return True

            def transcribe(self, raw, seconds):
                calls.append(seconds)
                if isinstance(self.reply, Exception):
                    raise self.reply
                return self.reply

        class FakeClient(OllamaClient):
            def post_json(self, url, body, timeout):
                return {"message": {"content": "남포동 보여줘"}}

        def service(reply):
            return ChatService(DATA, fake_settings, FakeClient(), FakeWhisper(reply))

        speech = base64.b64encode(loud.getvalue()).decode()
        silent = base64.b64encode(wav_bytes(2.0)).decode()
        got = service("북영대 근처 상권 분석해줘.").transcribe(speech)
        self.assertEqual((got["original"], got["model"]), ("북영대 근처 상권 분석해줘.", "whisper:fake.bin"))
        with self.assertRaises(ChatError) as caught:
            service("감사합니다.").transcribe(silent)
        self.assertEqual(caught.exception.code, "empty_transcript")
        self.assertEqual(len(calls), 1)  # 무음은 모델을 부르지 않았다
        fallback = service(OSError("꺼짐")).transcribe(speech)
        self.assertEqual((fallback["text"], fallback["model"]), ("남포동 보여줘", LOCAL_MODEL))
        self.assertTrue(service("").status()["audio"])

    def test_topic_guard(self):
        """주제를 알려 주고 받아 적은 글은 같은 말을 다시 적은 것일 때만 받는다."""
        cases = [
            ("관련 일상권 분석해 줘", "광안리 상권 분석해 줘", True),
            ("빌라동이랑 방한이동 비교해 줘", "민락동이랑 광안리동 비교해 줘", True),
            ("신텀 시티 상관 분석해 줘", "센텀시티 상권 분석해 줘", True),
            ("남포동 보여줘", "남포동 보여줘.", True),
            ("", "부산 상권 중에 제일 활기찬 곳이 어디예요?", False),  # 무음에서 지어낸 문장
            ("오늘의", "오늘 부산 상권은 어때요?", False),  # 말보다 길게 지어냄
            ("덕천역 유동 인구 알려줘", "덕천역 유동인구는 15000명입니다.", False),  # 질문에 대답함
            ("전포 카페거리 상권 어때", "상권 어때", False),  # 낱말을 빼먹음
            ("남포동 보여줘", "", False),
        ]
        for plain, hinted, want in cases:
            with self.subTest(hinted=hinted):
                self.assertEqual(TopicGuard.same_speech(plain, hinted), want)

    def test_transcribe_topic_pass(self):
        """최종 결과는 주제 지시문으로 한 번 더 받아 적는다. 같은 말을 다시 적은 것이면 그쪽을, 아니면 첫 결과를 쓴다."""
        good = base64.b64encode(wav_bytes(1.0)).decode()
        plain, topic = ChatService.TRANSCRIBE_PROMPT, ChatService.TRANSCRIBE_TOPIC_PROMPT
        calls, replies = [], {}

        class FakeClient(OllamaClient):
            def post_json(self, url, body, timeout):
                calls.append(body["messages"][0]["content"])
                reply = replies[calls[-1]]
                if isinstance(reply, Exception):
                    raise reply
                return {"message": {"content": reply}}

        service = ChatService(DATA, settings=fake_settings, client=FakeClient())
        cases = [
            ("신텀 시티 상권 분석해 줘", "센텀시티 상권 분석해 줘", "센텀시티 상권 분석해 줘"),
            ("오늘의", "오늘 부산 상권은 어때요?", "오늘의"),  # 지어낸 문장은 버린다
            ("남포동 보여줘", OSError("끊김"), "남포동 보여줘"),  # 두 번째가 실패하면 첫 결과
        ]
        for first, second, want in cases:
            with self.subTest(first=first):
                replies.update({plain: first, topic: second})
                self.assertEqual(service.transcribe(good)["original"], want)
        calls.clear()
        self.assertEqual(service.transcribe(good, "wav", 1.0, True)["original"], "남포동 보여줘")
        self.assertEqual(calls, [plain])  # 중간 결과는 한 번만
        with mock.patch.object(ChatService, "TRANSCRIBE_TOPIC_PROMPT", ""):
            calls.clear()
            service.transcribe(good)
            self.assertEqual(calls, [plain])  # 비워 두면 한 번만

    def test_korean_number(self):
        wants = {"삼": 3, "십": 10, "십삼": 13, "이십": 20, "이십일": 21, "삼십": 30}
        for word, want in wants.items():
            self.assertEqual(TranscriptFixer.korean_number(word), want)
        for word in ("일이", "십십", "삼삼", ""):
            self.assertIsNone(TranscriptFixer.korean_number(word))

    def test_transcribe_keys_and_partial(self):
        """모델 호출만 바꿔 끼워 응답 키와 partial 처리(짧게 받아 적기)를 본다."""
        good = base64.b64encode(wav_bytes(1.0)).decode()
        sent = []
        replies = ["대연 삼동 상권 분석해 줘", "남포동 보여줘", "남포동 보여줘"]

        class FakeClient(OllamaClient):
            def post_json(self, url, body, timeout):
                sent.append(body["options"]["num_predict"])
                return {"message": {"content": replies[len(sent) - 1]}}

        service = ChatService(DATA, settings=fake_settings, client=FakeClient())
        first = service.transcribe(good, "wav", 1.0, True)
        second = service.transcribe(good)
        with self.assertRaises(ChatError) as caught:
            service.transcribe(good, "wav", 1.0, "yes")
        self.assertEqual(sent, [60, 120, 120])  # 중간 결과 한 번, 최종 결과 두 번
        self.assertEqual(caught.exception.code, "invalid_request")
        keys = {
            "text",
            "original",
            "corrected",
            "changes",
            "partial",
            "model",
            "seconds",
            "elapsed_ms",
        }
        self.assertEqual(set(first), keys)
        self.assertEqual(
            (first["text"], first["original"], first["corrected"], first["partial"]),
            ("대연3동 상권 분석해 줘", "대연 삼동 상권 분석해 줘", True, True),
        )
        self.assertEqual(first["changes"], [["대연 삼동", "대연3동"]])
        self.assertEqual(
            (
                second["text"],
                second["original"],
                second["corrected"],
                second["changes"],
                second["partial"],
            ),
            ("남포동 보여줘", "남포동 보여줘", False, [], False),
        )


class FakeOllama:
    """Ollama 연결 흉내(http.client.HTTPConnection 자리). 줄을 내기 전에 before(줄 번호)를 부른다.
    연결이 닫히면(shutdown) 실제처럼 더 읽을 것이 없어진다."""

    status, headers = 200, {}

    def __init__(self, rows, before=None):
        self.lines = [
            json.dumps(row, ensure_ascii=False).encode() + b"\n" for row in rows
        ]
        self.before, self.sent, self.closed, self.cut = before, [], False, False
        self.sock = self  # shutdown()을 받는다

    def __call__(self, host, port=None, timeout=None):
        return self

    def connect(self):
        pass

    def request(self, method, path, body, headers):
        self.sent.append(json.loads(body))

    def getresponse(self):
        return self

    def __iter__(self):
        for index, line in enumerate(self.lines):
            if self.before:
                self.before(index)
            if self.cut:
                return
            yield line

    def shutdown(self, how):
        self.cut = True

    def close(self):
        self.closed = True


def stream_rows(text, size=7):
    """글을 몇 글자씩 잘라 Ollama 줄 응답처럼 만든다. 마지막 줄은 done."""
    rows = [
        {"message": {"content": text[i : i + size]}, "done": False}
        for i in range(0, len(text), size)
    ]
    last = {"message": {"content": ""}, "done": True, "done_reason": "stop"}
    return rows + [{**last, "eval_count": len(rows)}]


class StreamCancelTest(unittest.TestCase):
    """계획 응답을 한 줄씩 읽기와 대답 멈추기. Ollama 없이 돈다."""

    def setUp(self):
        self.client = OllamaClient()
        self.service = ChatService(DATA, settings=fake_settings)
        self.payload = {
            "schema_version": VERSION,
            "message": "남포동 분석해줘",
            "unit": "hotplace",
        }
        plan = plan_of(
            unit="dong",
            scope="named",
            mentions=["남포동"],
            apply=True,
            reply="남포동 행정동 상세를 엽니다.",
        )
        self.plan = json.dumps(plan, ensure_ascii=False)

    def test_read_stream_joins_lines(self):
        ollama = FakeOllama(stream_rows("가나다라마바사아자차카타파하"))
        with mock.patch.object(ollama_module, "HTTPConnection", ollama):
            text, last = self.client.read_stream(
                "http://127.0.0.1:9/api/chat", {"stream": True}, 60
            )
        self.assertEqual(text, "가나다라마바사아자차카타파하")
        self.assertEqual((last["done"], last["done_reason"]), (True, "stop"))
        self.assertEqual(ollama.sent, [{"stream": True}])
        self.assertTrue(ollama.closed)

    def test_read_stream_stops_when_cancelled(self):
        stop = Stopper()
        ollama = FakeOllama(
            stream_rows("가" * 70), before=lambda i: i == 3 and stop.set()
        )
        with mock.patch.object(ollama_module, "HTTPConnection", ollama):
            with self.assertRaises(ChatError) as caught:
                self.client.read_stream("http://127.0.0.1:9/api/chat", {}, 60, stop)
        self.assertEqual(
            (caught.exception.code, caught.exception.status), ("cancelled", 409)
        )
        self.assertTrue(ollama.cut)  # 취소가 연결을 닫았다
        self.assertTrue(ollama.closed)

    def test_cancel_wakes_blocked_read(self):
        """모델이 바빠 첫 줄이 오지 않을 때(답 없는 서버로 흉내)도 취소하면 바로 끝난다."""
        server = socket.socket()
        server.bind(("127.0.0.1", 0))
        server.listen(1)
        self.addCleanup(server.close)
        url = "http://127.0.0.1:%d/api/chat" % server.getsockname()[1]
        stop, result = Stopper(), {}

        def run():
            started = time.monotonic()
            try:
                self.client.read_stream(url, {}, 30, stop)
            except ChatError as error:
                result["code"] = error.code
            result["seconds"] = time.monotonic() - started

        thread = threading.Thread(target=run)
        thread.start()
        time.sleep(0.3)  # 응답 머리를 기다리며 막혀 있는 때
        self.assertTrue(thread.is_alive())
        stop.set()
        thread.join(2)
        self.assertFalse(thread.is_alive())
        self.assertEqual(result["code"], "cancelled")
        self.assertLess(result["seconds"], 1.0)
        with self.assertRaises(ChatError) as caught:  # 이미 취소된 표시로 시작
            self.client.read_stream(url, {}, 30, stop)
        self.assertEqual(caught.exception.code, "cancelled")

    def test_interpret_streams_and_clears_table(self):
        running = []
        ollama = FakeOllama(
            stream_rows(self.plan),
            before=lambda i: i == 0 and running.append(list(self.service.running)),
        )
        with mock.patch.object(ollama_module, "HTTPConnection", ollama):
            result = self.service.interpret({**self.payload, "request_id": "r-1"})
            plain = self.service.interpret(self.payload)  # request_id 없이도 된다
        self.assertTrue(ollama.sent[0]["stream"])
        self.assertEqual(running, [["r-1"], []])  # 생성 중에만 표에 있다
        self.assertEqual(result["plan"]["mentions"], ["남포동"])
        self.assertEqual(plain["plan"], result["plan"])
        self.assertEqual(self.service.running, {})
        self.assertFalse(self.service.lock.locked())
        self.assertFalse(self.service.cancel("r-1"))  # 끝난 요청은 멈출 것이 없다

    def test_cancel_stops_running_request(self):
        answers = []
        ollama = FakeOllama(
            stream_rows(self.plan),
            before=lambda i: i == 2 and answers.append(self.service.cancel("r-2")),
        )
        with mock.patch.object(ollama_module, "HTTPConnection", ollama):
            with self.assertRaises(ChatError) as caught:
                self.service.interpret({**self.payload, "request_id": "r-2"})
        self.assertEqual(answers, [True])
        self.assertEqual(
            (caught.exception.code, caught.exception.status), ("cancelled", 409)
        )
        self.assertTrue(ollama.cut)
        self.assertEqual(self.service.running, {})
        self.assertFalse(self.service.lock.locked())  # 잠금을 풀어 다음 요청이 바로 들어간다

    def test_request_id_checked(self):
        for bad in ("", "a b", "가", "x" * 65, 7):
            with self.subTest(request_id=bad), self.assertRaises(
                ChatError
            ) as caught:
                self.service.interpret({**self.payload, "request_id": bad})
            self.assertEqual(caught.exception.code, "invalid_request")
        with self.assertRaises(ChatError):
            self.service.cancel("a b")
        self.assertFalse(self.service.cancel("no-such-request"))
        self.assertEqual(self.service.running, {})


class AnswerStreamTest(unittest.TestCase):
    """근거 답 문장 스트리밍(SentenceStream·answer(on_sentence)·/api/chat/answer-stream). Ollama 없이 돈다."""

    PASSAGES = [
        Passage(
            "spot-grade",
            "doc",
            "판정 정의",
            "네 요인 점수를 더해 16점 만점으로 매기고 11점 이상이면 추천입니다. 표본 비율은 3.5%입니다.",
            "",
        )
    ]
    ANSWER = (
        "판정 점수는 16점 만점입니다. 11점 이상이면 추천입니다. 지어낸 99점 문장입니다. "
        '표본 비율은 3.5%이고 "보통"은 그 아래입니다.'
    )

    def setUp(self):
        self.grounded = GroundedAnswer(None)
        self.raw = json.dumps({"answer": self.ANSWER, "used": [1]}, ensure_ascii=False)

    def stream(self, text, size=3, question="판정 점수 어떻게 매겨?"):
        out = []
        stream = SentenceStream(self.grounded, self.PASSAGES, question, out.append)
        for i in range(0, len(text), size):
            stream.feed(text[i : i + size])
        return out, stream

    def test_sentences_match_finish(self):
        for size in (1, 3, 7, 50):
            with self.subTest(size=size):
                out, stream = self.stream(self.raw, size)
                final = self.grounded.finish(json.loads(self.raw), self.PASSAGES, "판정 점수 어떻게 매겨?")
                self.assertEqual(" ".join(out), final["text"])
                self.assertEqual(stream.dropped, ["지어낸 99점 문장입니다."])
                self.assertIn('"보통"', out[-1])  # 따옴표 풀어 쓰기

    def test_sentence_waits_for_end(self):
        """'3.5'의 마침표나 끝나지 않은 마지막 문장은 아직 내보내지 않는다."""
        cut = self.raw.index("3.5") + 2
        out, _ = self.stream(self.raw[:cut], 1)
        self.assertEqual(out, ["판정 점수는 16점 만점입니다.", "11점 이상이면 추천입니다."])

    def test_nothing_alone_is_held(self):
        nothing = json.dumps({"answer": GroundedAnswer.NOTHING, "used": []}, ensure_ascii=False)
        out, stream = self.stream(nothing)
        self.assertEqual(out, [])
        self.assertIsNone(stream.answer())
        more = json.dumps(
            {"answer": GroundedAnswer.NOTHING + " 다만 16점 만점입니다.", "used": []},
            ensure_ascii=False,
        )
        out, _ = self.stream(more)
        self.assertEqual(out, [GroundedAnswer.NOTHING, "다만 16점 만점입니다."])

    def test_answer_not_first_falls_back(self):
        other = json.dumps({"used": [1], "answer": self.ANSWER}, ensure_ascii=False)
        out, stream = self.stream(other)
        self.assertEqual(out, [])
        self.assertTrue(stream.broken)

    def service_answer(self, on_sentence=None, rows=None):
        service = ChatService(DATA, settings=fake_settings)
        base = {"schema_version": VERSION, "message": "판정 점수 어떻게 매겨?", "unit": "dong"}
        plan_text = json.dumps(plan_of(unit="dong", scope="all", reply="찾아 답하겠습니다."), ensure_ascii=False)
        with mock.patch.object(ollama_module, "HTTPConnection", FakeOllama(stream_rows(plan_text))):
            plan = service.interpret(base)["plan"]
        ollama = FakeOllama(rows or stream_rows(self.raw))
        with mock.patch.object(ollama_module, "HTTPConnection", ollama), mock.patch.object(
            service.grounded, "wanted", return_value=True
        ), mock.patch.object(service.grounded, "material", return_value=self.PASSAGES):
            result = service.answer({**base, "request_id": "s-1", "plan": plan}, on_sentence)
        return service, result

    def test_service_streams_sentences(self):
        sentences = []
        service, result = self.service_answer(sentences.append)
        self.assertEqual(" ".join(sentences), result["answer"]["text"])
        self.assertEqual(len(sentences), 3)
        self.assertEqual(result["answer"]["sources"][0]["title"], "판정 정의")
        self.assertFalse(service.lock.locked())
        _, plain = self.service_answer()  # on_sentence 없이도 같은 답
        self.assertEqual(plain["answer"]["text"], result["answer"]["text"])

    def test_cut_off_keeps_sent_sentences(self):
        """길이 한도로 끝나지 못해도 이미 보낸 문장으로 답한다."""
        rows = stream_rows(self.raw[: self.raw.index("지어낸")])
        rows[-1]["done_reason"] = "length"
        sentences = []
        _, result = self.service_answer(sentences.append, rows)
        self.assertEqual(sentences, ["판정 점수는 16점 만점입니다.", "11점 이상이면 추천입니다."])
        self.assertEqual(result["answer"]["text"], " ".join(sentences))

    def test_leaving_client_cancels(self):
        def gone(_):
            raise ChatError("cancelled", "요청을 취소했습니다.", 409)

        with self.assertRaises(ChatError) as caught:
            self.service_answer(gone)
        self.assertEqual(caught.exception.code, "cancelled")

    def test_http_endpoint_sends_lines(self):
        from backend.server import MapServer

        service = ChatService(DATA, settings=fake_settings)
        server = MapServer(0, DATA, chat=service)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        port = server.server_port
        result = {"schema_version": VERSION, "answer": {"text": "가. 나.", "sources": []}}

        def fake_answer(payload, on_sentence=None):
            on_sentence("가.")
            on_sentence("나.")
            return result

        with mock.patch.object(service, "answer", side_effect=fake_answer):
            request = Request(
                f"http://127.0.0.1:{port}/api/chat/answer-stream",
                data=json.dumps({"message": "x"}).encode(),
                headers={
                    "Content-Type": "application/json",
                    "X-Map-Client": "1",
                    "Origin": f"http://127.0.0.1:{port}",
                },
            )
            with urlopen(request, timeout=5) as response:
                kind = response.headers["Content-Type"]
                lines = [json.loads(x) for x in response.read().decode().splitlines()]
        self.assertTrue(kind.startswith("application/x-ndjson"))
        self.assertEqual(
            lines,
            [
                {"type": "sentence", "text": "가."},
                {"type": "sentence", "text": "나."},
                {"type": "done", **result},
            ],
        )


# 고정 요청: 번호, 요청, 보낼 때 화면 단위, 추가 문맥, 기대값
# 단위는 일부러 기대와 반대로 보내 단위 바꾸기를 함께 본다(7·11·12는 단위 기대 없음, 10은 dong 상태).
# 13~16은 대화(조회 없음), 17은 대화 규칙이 '그중' 조회를 깨지 않는지 본다. 13·17은 이전 결과 5곳이 있는 상태.
def live_cases():
    top5 = list(CATALOG.areas["hotplace"])[:5]
    previous = {
        "history": [
            {"role": "user", "text": "매출 상위 5곳"},
            {"role": "assistant", "text": "매출 상위 곳을 보여 드렸습니다."},
        ],
        "snapshots": [
            {
                "unit": "hotplace",
                "ids": top5,
                "industry": None,
                "metric": "sales",
                "comparison": False,
                "applied": True,
                "limit": 5,
            }
        ],
    }
    here = {
        "state": {
            "selected": area_id("dong", "대연3동"),
            "industry": None,
            "metric": None,
            "mode": "3d",
            "pins": [],
        }
    }
    return [
        (
            1,
            "남포동 분석해줘",
            "hotplace",
            {},
            {"unit": "dong", "scope": "named", "mentions": ["남포동"], "apply": True},
        ),
        (
            2,
            "서면역7번 출구 상권 분석해줘",
            "dong",
            {},
            {
                "unit": "hotplace",
                "scope": "named",
                "mentions": ["서면역7번 출구"],
                "apply": True,
            },
        ),
        (
            3,
            "매출 상위 5곳",
            "dong",
            {},
            {"unit": "hotplace", "scope": "all", "metric": "sales", "limit": 5},
        ),
        (
            4,
            "보행로 경사 가파른 동네 5곳",
            "hotplace",
            {},
            {"unit": "dong", "scope": "all", "metric": "walk_slope", "limit": 5},
        ),
        (
            5,
            "카페 매출 높은 세 곳 비교해서 지도에 보여줘",
            "dong",
            {},
            {
                "unit": "hotplace",
                "scope": "all",
                "industry": "카페",
                "metric": "sales",
                "limit": 3,
                "compare": True,
            },
        ),
        (
            6,
            "부전2동이랑 남포동 비교해줘",
            "hotplace",
            {},
            {
                "unit": "dong",
                "scope": "named",
                "mentions": ["부전2동", "남포동"],
                "compare": True,
            },
        ),
        (
            7,
            "그중 첫 번째 빼고 보여줘",
            "hotplace",
            previous,
            {"scope": "previous", "exclude_positions": [1], "apply": True},
        ),
        (
            8,
            "방문인구 많은 동네",
            "hotplace",
            {},
            {"unit": "dong", "metric": "visit"},
        ),
        (
            9,
            "대연3동 접근성 점수 알려줘",
            "hotplace",
            {},
            {
                "unit": "dong",
                "scope": "named",
                "mentions": ["대연3동"],
                "metric": "access",
                "apply": False,
            },
        ),
        (10, "여기 매출 알려줘", "dong", here, {"unit": "hotplace", "metric": "sales"}),
        (
            11,
            "창업하기 괜찮은 곳",
            "hotplace",
            {},
            {"status": "needs_clarification", "missing": "criterion"},
        ),
        (12, "지도를 2D로 바꿔줘", "hotplace", {}, {"task": "change", "mode": "2d"}),
        (
            13,
            "안녕?",
            "hotplace",
            previous,
            {"task": "chat", "scope": "selected", "apply": False},
        ),
        (14, "고마워", "hotplace", {}, {"task": "chat", "apply": False}),
        (15, "넌 뭘 할 수 있어?", "hotplace", {}, {"task": "chat", "apply": False}),
        (
            16,
            "경사가 왜 상권에 중요해?",
            "hotplace",
            {},
            {"task": "chat", "apply": False},
        ),
        (
            17,
            "그중 첫 번째 보여줘",
            "hotplace",
            previous,
            {"task": "query", "scope": "previous"},
        ),
    ]


class LiveOllamaTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.service = ChatService(DATA)
        state = cls.service.status()
        if not state["configured"]:
            raise unittest.SkipTest(
                "Ollama 또는 모델이 없어 실제 모델 시험을 건너뜁니다."
            )
        cls.model = state["model"]

    def test_fixed_requests(self):
        service = self.service
        conf = service.settings()
        if (
            os.environ.get("CHAT_PLAN_COLD") == "1"
        ):  # 모델을 내려 첫 호출이 모델 읽기를 포함하게 한다
            body = json.dumps({"model": conf.model, "keep_alive": 0}).encode()
            urlopen(
                Request(
                    conf.base + "/api/generate",
                    data=body,
                    headers={"Content-Type": "application/json"},
                ),
                timeout=30,
            ).read()
        shown = (
            "task",
            "unit",
            "status",
            "scope",
            "mentions",
            "metric",
            "industry",
            "limit",
            "compare",
            "apply",
        )
        rows, times = [], []
        raw_plans = (
            []
        )  # 모델이 낸 그대로의 계획. 대화에서 서버가 되돌린 값을 표에 적으려고 본다
        real_finish = service.schema.finish

        def spy(plan):
            raw_plans.append(plan)
            return real_finish(plan)

        for number, message, unit, extra, expected in live_cases():
            payload = {
                "schema_version": VERSION,
                "message": message,
                "unit": unit,
                **extra,
            }
            started = time.monotonic()
            raw_plans.clear()
            try:
                with mock.patch.object(service.schema, "finish", spy):
                    result = service.interpret(payload)
            except ChatError as error:
                rows.append(
                    f"{number:>2} | {message} | 현재 {unit} | 오류 {error.code}: {error}"
                )
                times.append(time.monotonic() - started)
                continue
            seconds = time.monotonic() - started
            times.append(seconds)
            plan, usage = result["plan"], result["usage"]
            actual = {**plan, "unit": plan["unit"] or unit}  # null이면 현재 단위 유지
            differ = [
                f"{k}(기대 {json.dumps(v, ensure_ascii=False)})"
                for k, v in expected.items()
                if actual[k] != v
            ]
            others = {
                k: plan[k]
                for k in (
                    "mode",
                    "missing",
                    "reason",
                    "positions",
                    "exclude_positions",
                    "direction",
                    "highlight",
                )
                if plan[k] != PlanSchema.defaults()[k]
            }
            raw = raw_plans[-1] if raw_plans and isinstance(raw_plans[-1], dict) else {}
            reset = [
                f"{k}={json.dumps(raw[k], ensure_ascii=False)}"
                for k in (
                    "status",
                    "unit",
                    "scope",
                    "mentions",
                    "positions",
                    "metric",
                    "limit",
                    "apply",
                )
                if plan["task"] == "chat" and k in raw and raw[k] != plan[k]
            ]
            cells = [f"{k}={json.dumps(plan[k], ensure_ascii=False)}" for k in shown]
            rows.append(
                f"{number:>2} | {message} | 현재 {unit} | "
                + " ".join(cells)
                + f" | 그밖 {json.dumps(others, ensure_ascii=False)} | reply={json.dumps(plan['reply'], ensure_ascii=False)}"
                + (" (숫자 있어 지움)" if result["reply_dropped"] else "")
                + f" | {seconds:.1f}초 (모델 읽기 {usage['load_duration'] / 1e9:.1f}초, 입력 {usage['prompt_eval_count']} 토큰, 출력 {usage['eval_count']} 토큰)"
                + (" | 다름: " + ", ".join(differ) if differ else " | 기대와 같음")
                + (
                    " | 모델 원출력을 기본값으로 되돌림: " + ", ".join(reset)
                    if reset
                    else ""
                )
            )
        print(f"\n[{self.model}] 고정 요청 {len(rows)}개", flush=True)
        print("\n".join(rows), flush=True)
        print(
            f"첫 호출 {times[0]:.1f}초, 그 뒤 {len(times) - 1}개 평균 {sum(times[1:]) / (len(times) - 1):.1f}초"
            f"(최소 {min(times[1:]):.1f}, 최대 {max(times[1:]):.1f})",
            flush=True,
        )
        self.assertEqual(len(rows), len(live_cases()))


if __name__ == "__main__":
    unittest.main(verbosity=2)
