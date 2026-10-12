"""질문 창 요청의 문맥. 브라우저가 보낸 값을 검사해 모델에 넘길 것만 남긴다."""

from __future__ import annotations

import re

from .catalog import Catalog
from .errors import ChatError
from .units import UNITS, VERSION


class ChatRequest:
    """검사를 마친 요청 한 건.

    message     사용자가 한 말(1~500자)
    unit        보낼 때의 화면 단위
    state       {"industry", "metric", "selected", "pins", "mode"}
    history     [{"role", "text"}]  최근 12개까지
    snapshots   이전 결과 [{"unit", "ids", "industry", "metric", "comparison", "applied", "limit"?}]  5개까지
    pending     되묻는 중인 이전 요청 {"message", "missing"} 또는 None
    request_id  대답을 멈출 때 쓰는 번호 또는 None
    """

    REQUEST_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")
    # 브라우저가 보내는 화면 업종 표기: 전체, 묶음, 세부 업종 코드, 소상공인365 업종 코드
    INDUSTRY_CODE = re.compile(
        r"(all|grp:[A-Za-z0-9_]{1,20}|csv:[A-Za-z0-9_]{1,20}|sbz:[A-Za-z0-9_]{1,20})"
    )
    ALLOWED_KEYS = {
        "schema_version",
        "message",
        "unit",
        "state",
        "history",
        "snapshots",
        "pending",
        "provider",
        "request_id",
        "ui_revision",
    }

    def __init__(self, message, unit, state, history, snapshots, pending, request_id):
        self.message, self.unit, self.state = message, unit, state
        self.history, self.snapshots = history, snapshots
        self.pending, self.request_id = pending, request_id

    @classmethod
    def check_id(cls, request_id) -> bool:
        return type(request_id) is str and cls.REQUEST_ID.fullmatch(request_id) is not None

    @classmethod
    def parse(cls, payload, catalog: Catalog) -> "ChatRequest":
        """요청 본문을 검사한다. 맞지 않으면 ChatError(invalid_request)."""
        if not isinstance(payload, dict) or set(payload) - cls.ALLOWED_KEYS:
            raise ChatError("invalid_request", "대화 요청 형식이 올바르지 않습니다.")
        if payload.get("schema_version") != VERSION:
            raise ChatError("invalid_request", "대화 화면을 새로고침해주세요.")
        if payload.get("provider", "ollama") != "ollama":
            raise ChatError("invalid_request", "이 컴퓨터의 로컬 모델만 사용합니다.")
        request_id = payload.get(
            "request_id"
        )  # 없어도 된다. 있으면 cancel()로 멈출 수 있다
        if request_id is not None and not cls.check_id(request_id):
            raise ChatError("invalid_request", "요청 번호 형식이 올바르지 않습니다.")
        message = payload.get("message")
        if not isinstance(message, str) or not 1 <= len(message.strip()) <= 500:
            raise ChatError("invalid_request", "요청은 1~500자로 입력해주세요.")
        unit = payload.get("unit")
        if unit not in UNITS:
            raise ChatError(
                "invalid_request", "화면 단위 정보가 빠졌습니다. 화면을 새로고침해주세요."
            )
        keys = catalog.metric_keys()

        def conditions(item):
            if not isinstance(item, dict):
                raise ChatError("invalid_request", "대화 조건을 확인해주세요.")
            industry, metric = item.get("industry"), item.get("metric")
            if industry is not None and (
                type(industry) is not str or not cls.INDUSTRY_CODE.fullmatch(industry)
            ):
                raise ChatError("invalid_request", "지원하지 않는 업종 조건입니다.")
            if metric is not None and metric not in keys:
                raise ChatError("invalid_request", "지원하지 않는 지표 조건입니다.")
            return {"industry": industry, "metric": metric}

        state = payload.get("state", {})
        current = conditions(state)
        if state.get("selected") is not None and not catalog.known(
            [state["selected"]], unit
        ):
            raise ChatError("invalid_request", "선택한 곳을 확인해주세요.")
        current["selected"] = state.get("selected")
        pins = state.get("pins", [])
        if not isinstance(pins, list) or len(pins) > 3 or not catalog.known(pins, unit):
            raise ChatError("invalid_request", "현재 비교 대상을 확인해주세요.")
        current["pins"] = pins
        current["mode"] = (
            state.get("mode", "3d") if state.get("mode", "3d") in ("2d", "3d") else "3d"
        )
        history = payload.get("history", [])
        if not isinstance(history, list) or len(history) > 12:
            raise ChatError("invalid_request", "대화 길이를 확인해주세요.")
        turns = []
        for turn in history:
            if (
                not isinstance(turn, dict)
                or turn.get("role") not in ("user", "assistant")
                or not isinstance(turn.get("text"), str)
                or len(turn["text"]) > 500
            ):
                raise ChatError("invalid_request", "이전 대화 형식을 확인해주세요.")
            turns.append({"role": turn["role"], "text": turn["text"]})
        snapshots = payload.get("snapshots", [])
        if not isinstance(snapshots, list) or len(snapshots) > 5:
            raise ChatError("invalid_request", "이전 결과 개수를 확인해주세요.")
        clean = []
        for row in snapshots:
            item = conditions(row)
            where = row.get("unit", unit)
            if where not in UNITS:
                raise ChatError("invalid_request", "이전 결과의 화면 단위를 확인해주세요.")
            ids = row.get("ids")
            if (
                not isinstance(ids, list)
                or not 1 <= len(ids) <= 10
                or not catalog.known(ids, where)
            ):
                raise ChatError("invalid_request", "이전 결과 대상을 확인해주세요.")
            item.update(
                unit=where,
                ids=ids,
                comparison=row.get("comparison") is True,
                applied=row.get("applied") is True,
            )
            if row.get("limit") is not None:
                if type(row["limit"]) is not int or not 1 <= row["limit"] <= 10:
                    raise ChatError("invalid_request", "이전 결과 범위를 확인해주세요.")
                item["limit"] = row["limit"]
            clean.append(item)
        pending = payload.get("pending")
        if pending is not None:
            if (
                not isinstance(pending, dict)
                or not isinstance(pending.get("message"), str)
                or len(pending["message"]) > 1000
            ):
                raise ChatError("invalid_request", "대기 중 요청을 확인해주세요.")
            pending = {
                "message": pending["message"],
                "missing": str(pending.get("missing", ""))[:50],
            }
        return cls(
            message=message.strip(),
            unit=unit,
            state=current,
            history=turns,
            snapshots=clean,
            pending=pending,
            request_id=request_id,
        )
