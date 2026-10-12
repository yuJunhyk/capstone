"""질문 창. 한국어 요청을 화면 계획 JSON 으로 바꾸고, 음성을 글로 받아 적는다. 이 컴퓨터의 Ollama 만 쓴다.

모델은 의도(어느 화면 단위·어느 곳·어떤 지표)만 낸다. 숫자·순위는 브라우저 조회 코드가 계산한다.

클래스
    ChatService      서버가 부르는 창구(해석·취소·받아쓰기·모델 상태·예열)
    Settings         .env 의 OLLAMA_* 세 줄
    Catalog          두 화면 단위의 이름·지표·업종 목록
    PlanSchema       계획의 형식·기본값·검사
    ChatRequest      검사한 요청 문맥
    PromptBuilder    모델에 보내는 글(규칙·카탈로그·예시, 요청 문맥)
    OllamaClient     Ollama 와 주고받기, Stopper(취소 표시)
    TranscriptFixer  받아 적은 글 고치기(수사→숫자, 띄어쓰기, 지명 대조)
"""

from .catalog import Catalog
from .errors import ChatError
from .ollama import OllamaClient, Stopper
from .plan import PlanSchema
from .prompt import PromptBuilder
from .request import ChatRequest
from .service import ChatService
from .settings import Settings
from .transcript import Recording, TranscriptFixer

__all__ = [
    "Catalog",
    "ChatError",
    "ChatRequest",
    "ChatService",
    "OllamaClient",
    "PlanSchema",
    "PromptBuilder",
    "Recording",
    "Settings",
    "Stopper",
    "TranscriptFixer",
]
