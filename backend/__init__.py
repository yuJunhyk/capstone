"""지도 화면의 뒤쪽(백엔드).

- server.py      화면(frontend/)과 화면 자료를 localhost 에서 내보내고 질문 창 API 를 낸다. 표준 라이브러리만 쓴다.
- screen_data.py 화면 자료 폴더 고르기(실제 자료 또는 저장소에 든 가상 자료)와 읽기.
- chat/          질문 창: 한국어 요청 → 화면 계획 JSON, 음성 받아쓰기. 이 컴퓨터의 Ollama 만 쓴다.
- build/         화면 자료 만들기(pandas·shapely 필요, .venv 로 실행).

실행: python3 -m backend          (서버)
      .venv/bin/python -m backend.build   (화면 자료 만들기)
"""
