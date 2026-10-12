"""질문 창(backend.chat) 시험. 표준 라이브러리 unittest만 쓴다.

실행: python3 -m unittest backend.tests.test_chat -v
화면 자료가 있어야 한다(실제 자료가 없으면 저장소에 든 가상 자료로 돈다. 이름·지표 목록은 둘이 같다).
- Ollama 없이 도는 시험: 카탈로그, 계획 검사, reply 숫자 지우기, 요청 문맥, WAV 검사, 받아 적은 글 고치기, 한 줄씩 읽기·대답 멈추기.
- 실제 Ollama 시험: 모델이 없으면 건너뛴다. 고정 요청 17개(조회 12개 + 대화 5개)의 계획을 표로 보인다(기대와 달라도 실패로 두지 않음).
  CHAT_PLAN_COLD=1 이면 먼저 모델을 내려 첫 호출이 모델 읽기를 포함하게 한다.
"""

from __future__ import annotations

import base64
import io
import json
import os
import socket
import threading
import time
import unittest
import wave
from unittest import mock
from urllib.request import Request, urlopen

from backend.chat import (
    Catalog,
    ChatError,
    ChatRequest,
    ChatService,
    OllamaClient,
    PlanSchema,
    PromptBuilder,
    Recording,
    Settings,
    Stopper,
    TranscriptFixer,
)
from backend.chat import ollama as ollama_module
from backend.chat.units import VERSION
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
            "dong_access",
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
    """받아 적은 글 고치기(수사→숫자, 띄어쓰기, 카탈로그 이름 대조). Ollama 없이 돈다."""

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

    def test_korean_number(self):
        wants = {"삼": 3, "십": 10, "십삼": 13, "이십": 20, "이십일": 21, "삼십": 30}
        for word, want in wants.items():
            self.assertEqual(TranscriptFixer.korean_number(word), want)
        for word in ("일이", "십십", "삼삼", ""):
            self.assertIsNone(TranscriptFixer.korean_number(word))

    def test_transcribe_keys_and_partial(self):
        """모델 호출만 바꿔 끼워 응답 키와 partial 처리(짧게 받아 적기)를 본다."""
        good = base64.b64encode(wav_bytes(1.0)).decode()
        sent, replies = [], ["대연 삼동 상권 분석해 줘", "남포동 보여줘"]

        class FakeClient(OllamaClient):
            def post_json(self, url, body, timeout):
                sent.append(body["options"]["num_predict"])
                return {"message": {"content": replies[len(sent) - 1]}}

        service = ChatService(DATA, settings=fake_settings, client=FakeClient())
        first = service.transcribe(good, "wav", 1.0, True)
        second = service.transcribe(good)
        with self.assertRaises(ChatError) as caught:
            service.transcribe(good, "wav", 1.0, "yes")
        self.assertEqual(sent, [60, 120])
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
