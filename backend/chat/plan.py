"""계획 JSON 의 형식·기본값·검사. 모델이 낸 계획은 여기서 기본값을 채우고 검사한 뒤에만 브라우저로 간다."""

from __future__ import annotations

import math
import re
from functools import cached_property

from .catalog import Catalog
from .errors import ChatError
from .units import UNITS


class PlanSchema:
    """한 카탈로그에 맞는 계획 형식."""

    REPLY_MAX = 160
    CHAT_REPLY_MAX = 400  # 대화형 답(task=chat)의 길이 한도
    CHAT_REPLY_DEFAULT = (
        "무엇을 도와드릴까요? 상권이나 동네 이름을 말하거나 적어 주세요."
    )
    # 지표에 대해 묻는 종류(뜻·출처·세는 방법). 대화로 골라도 explain·metric 을 남겨 근거 찾기에 쓴다
    ASKED = ("definition", "source", "method")
    # 대화형 답에서 막는 숫자: 단위가 붙어 자료 수치처럼 보이는 것(3천만원, 5만 명, 1위, 80점, 12%, 300m)
    DATA_NUMBER = re.compile(
        r"[0-9０-９][0-9０-９,.]*\s*(?:[십백천만억조]\s*)*(?:만원|원|명|세대|위|점|%|％|km|m)"
    )

    def __init__(self, catalog: Catalog, topics=()):
        """topics 는 근거 찾기의 주제 이름 목록(Knowledge.topic_labels). 비면 topic 은 null 만 받는다."""
        self.catalog = catalog
        self.topics = list(topics)

    @cached_property
    def spec(self) -> dict:
        """JSON 스키마. 모델의 출력 형식으로도 쓰고(모든 필드 필수) 검사에도 쓴다."""

        def enum(values, nullable=False):
            return {
                "type": ["string", "null"] if nullable else "string",
                "enum": ([None] if nullable else []) + values,
            }

        def array(kind="string"):
            return {"type": "array", "items": {"type": kind}, "maxItems": 10}

        keys = self.catalog.metric_keys()
        fields = {
            "status": enum(
                [
                    "ready",
                    "needs_clarification",
                    "unsupported",
                    "cancelled",
                    "no_action",
                ]
            ),
            "task": {
                **enum(["query", "change", "describe", "capabilities", "chat"]),
                "description": "chat=인사·감사·잡담·사용법·일반 질문. 조회하지 않고 reply로만 답한다",
            },
            "unit": {
                **enum(list(UNITS), True),
                "description": "요청이 가리키는 화면 단위. 상권·역 출구·시장·거리 이름이나 매출·유동인구·업소 요청은 hotplace, "
                "동·읍·면 이름이나 경사·오르막·방문인구·접근성·동네 유형·붐비는 시간대 요청은 dong, 알 수 없으면 null(현재 단위 유지)",
            },
            "scope": {
                **enum(
                    [
                        "all",
                        "named",
                        "selected",
                        "previous",
                        "last_comparison",
                        "first_comparison",
                    ]
                ),
                "description": "요청의 대상. 지명=named, 순위=all, 그중/조건수정=previous, 여기=selected. 화면 state를 복사하지 말 것.",
            },
            "mentions": array(),
            "positions": array("integer"),
            "exclude_mentions": array(),
            "exclude_positions": array("integer"),
            "industry": {"type": ["string", "null"], "maxLength": 30},
            "metric": enum(keys, True),
            "period": {"type": ["string", "null"]},
            "limit": {"type": ["integer", "null"], "minimum": 1, "maximum": 10},
            "direction": enum(["asc", "desc"]),
            "filters": {
                "type": "array",
                "maxItems": 3,
                "items": {
                    "type": "object",
                    "properties": {
                        "metric": enum(keys),
                        "op": enum(["lt", "lte", "gt", "gte", "eq"]),
                        "value": {"type": "number"},
                    },
                    "required": ["metric", "op", "value"],
                    "additionalProperties": False,
                },
            },
            "compare": {"type": "boolean"},
            "highlight": {"type": "boolean"},
            "report": {"type": "boolean"},
            "stores": {"type": ["boolean", "null"]},
            "mode": {
                **enum(["2d", "3d"], True),
                "description": "지도 모드를 바꾸라는 명시 요청만. state.mode는 출력하지 않는다.",
            },
            "apply": {
                "type": "boolean",
                "description": "보여줘/봐줘/분석/비교/변경/제외/리포트 요청이면 true. 알려줘/설명/금지는 false.",
            },
            "resume": {"type": "boolean"},
            "explain": enum(
                [
                    "none",
                    "difference",
                    "sum",
                    "ranking",
                    "period",
                    "limitations",
                    "reason",
                ]
                + list(self.ASKED)
            ),
            "topic": {
                **enum(self.topics, True),
                "description": "지표가 아닌 설명(용어·계산 방법·자료의 한계·범위)을 묻는 말이면 주제 목록에서 하나. 그 밖에는 null",
            },
            "missing": enum(
                [
                    "none",
                    "area",
                    "criterion",
                    "competition_proxy",
                    "comparison_targets",
                    "previous_result",
                    "valid_position",
                    "nonempty_targets",
                    "comparison_limit",
                ]
            ),
            "reason": enum(
                [
                    "none",
                    "unknown_area",
                    "unavailable_period",
                    "unavailable_metric_industry",
                    "unavailable_spatial_query",
                    "unavailable_prediction",
                    "forbidden_tool",
                    "result_limit",
                    "unsupported_condition",
                    "unavailable_trend",
                ]
            ),
            "reply": {
                "type": "string",
                "maxLength": self.CHAT_REPLY_MAX,
                "description": "사용자에게 보여 줄 한두 문장. 숫자·순위·금액을 쓰지 않는다(코드가 계산해 따로 보여 줌). "
                "무엇을 열거나 비교하는지, 추가로 물을 것이 있는지만. "
                "task=chat이면 대화하듯 세 문장 이내로 답한다(자료 수치는 쓰지 않음)",
            },
        }
        return {
            "type": "object",
            "properties": fields,
            "required": list(fields),
            "additionalProperties": False,
        }

    @staticmethod
    def defaults() -> dict:
        return {
            "status": "ready",
            "task": "query",
            "unit": None,
            "scope": "selected",
            "mentions": [],
            "positions": [],
            "exclude_mentions": [],
            "exclude_positions": [],
            "industry": None,
            "metric": None,
            "period": None,
            "limit": None,
            "direction": "desc",
            "filters": [],
            "compare": False,
            "highlight": False,
            "report": False,
            "stores": None,
            "mode": None,
            "apply": False,
            "resume": False,
            "explain": "none",
            "topic": None,
            "missing": "none",
            "reason": "none",
            "reply": "",
        }

    @classmethod
    def validate(cls, value, spec, path="plan"):
        """값이 스키마에 맞는지 본다. 맞지 않으면 ChatError(invalid_plan)."""
        types = spec.get("type", [])
        types = types if isinstance(types, list) else [types]
        ok = {
            "null": value is None,
            "object": type(value) is dict,
            "array": type(value) is list,
            "string": type(value) is str,
            "integer": type(value) is int,
            "number": type(value) in (int, float),
            "boolean": type(value) is bool,
        }
        if not any(ok.get(t, False) for t in types) or (
            "enum" in spec and value not in spec["enum"]
        ):
            raise ChatError(
                "invalid_plan", "해석 결과의 형식을 확인하지 못했습니다.", 422
            )
        if value is None:
            return
        if isinstance(value, dict):
            fields = spec["properties"]
            if set(value) != set(fields):
                raise ChatError("invalid_plan", "허용되지 않은 계획 필드입니다.", 422)
            for key in fields:
                cls.validate(value[key], fields[key], path + "." + key)
        if isinstance(value, list):
            if len(value) > spec.get("maxItems", 10):
                raise ChatError("invalid_plan", "조회 조건이 너무 많습니다.", 422)
            for item in value:
                cls.validate(item, spec["items"], path)
        if type(value) in (int, float):
            if (
                not math.isfinite(value)
                or value < spec.get("minimum", -1e15)
                or value > spec.get("maximum", 1e15)
            ):
                raise ChatError("invalid_plan", "조회 범위가 올바르지 않습니다.", 422)
        if isinstance(value, str) and len(value) > spec.get("maxLength", 120):
            raise ChatError("invalid_plan", "해석한 조건이 너무 깁니다.", 422)

    def clean_reply(self, plan):
        """reply 에 숫자가 있으면 지운다. 지명 속 숫자(부전2동, 서면역7번 출구)와 2D·3D 는 숫자로 보지 않는다.
        대화(task=chat)는 단위가 붙은 자료 수치(3천만원·5만 명·1위·80점)만 막는다. '55곳'·'206곳'은 둔다."""
        text = plan["reply"]
        allowed = (
            set(plan["mentions"])
            | set(plan["exclude_mentions"])
            | {"2D", "3D", "2d", "3d"}
        )
        for names in self.catalog.areas.values():
            for name in names.values():
                allowed.add(name)
                allowed.add(name.split(" ", 1)[-1])  # "남구 대연3동" → "대연3동"
        rest = text
        for word in sorted(
            (w for w in allowed if w and re.search(r"\d", w)), key=len, reverse=True
        ):
            rest = rest.replace(word, " ")
        blocked = (
            self.DATA_NUMBER if plan["task"] == "chat" else re.compile(r"[0-9０-９]")
        )
        if blocked.search(rest):
            return "", True
        return text, False

    def finish(self, plan):
        """모델 출력에 기본값을 채우고 검사한다. 돌려주는 값: (계획, reply 를 지웠는지)."""
        if not isinstance(plan, dict) or not all(
            k in plan for k in ("status", "task", "scope")
        ):
            raise ChatError(
                "invalid_plan", "필수 해석 조건을 확인하지 못했습니다.", 422
            )
        plan = {**self.defaults(), **plan}
        if plan["reply"] is None:
            plan["reply"] = ""
        chat = plan["task"] == "chat"
        if isinstance(plan["reply"], str):
            limit = self.CHAT_REPLY_MAX if chat else self.REPLY_MAX
            plan["reply"] = " ".join(plan["reply"].split())[:limit]
        # 목록에 없는 주제는 계획 전체를 버리지 않고 null 로 둔다(주제는 근거 찾기에만 쓴다)
        if plan["topic"] not in self.topics:
            plan["topic"] = None
        self.validate(plan, self.spec)
        if any(not 1 <= n <= 10 for n in plan["positions"] + plan["exclude_positions"]):
            raise ChatError("invalid_plan", "결과 순서를 확인해주세요.", 422)
        if chat:
            # 대화는 조회하지 않는다. 모델이 scope=previous 등을 남겨도 이전 결과가 다시 나오지 않게 기본값으로 되돌린다.
            # 다만 지표의 뜻·출처·방법을 묻는 말이면 explain·metric 은 남긴다(조회에는 쓰지 않고 근거 찾기에만 쓴다).
            # "매출 자료는 어디서 온 거야?"를 대화로 맞게 골랐는데 출처·매출이 지워져 근거 답이 붙지 않은 일이 있었다.
            # 고른 주제(topic)도 같은 까닭으로 남긴다. 주제가 있으면 explain 이 none 이어도 남긴다.
            asked = (
                {"explain": plan["explain"], "metric": plan["metric"]}
                if plan["explain"] in self.ASKED
                else {}
            )
            if plan["topic"]:
                asked["topic"] = plan["topic"]
            plan = {**self.defaults(), "task": "chat", "reply": plan["reply"], **asked}
        plan["reply"], dropped = self.clean_reply(plan)
        if chat and not plan["reply"]:
            plan["reply"] = self.CHAT_REPLY_DEFAULT
        return plan, dropped
