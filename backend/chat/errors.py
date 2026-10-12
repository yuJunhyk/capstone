"""질문 창 오류."""


class ChatError(Exception):
    """화면에 보여 줄 쉬운 안내와 상태코드. 모델 원문 오류·주소·키는 넣지 않는다."""

    def __init__(self, code, message, status=400):
        super().__init__(message)
        self.code, self.status = code, status
