# 백엔드

지도 화면의 뒤쪽이다. 세 가지 일을 한다.

| 폴더·파일 | 하는 일 | 필요한 것 |
|---|---|---|
| `server.py`, `screen_data.py` | 화면(`frontend/`)과 화면 자료를 localhost 에서 내보내고 질문 창 API 를 낸다 | 표준 라이브러리만 |
| `chat/` | 질문 창: 한국어 요청 → 화면 계획 JSON, 음성 받아쓰기 | 표준 라이브러리 + 이 컴퓨터의 Ollama |
| `build/` | 화면 자료 만들기(실제 자료, 가상 자료) | pandas·shapely·pyproj (`.venv`) |

## 실행

저장소 맨 위 폴더에서 실행한다.

```bash
python3 -m backend                          # 서버. http://127.0.0.1:8770/  (--port, --no-warm, --sample)
python3 -m unittest backend.tests.test_chat # 질문 창 시험 (Ollama 없이 22개, 모델이 있으면 고정 요청 17개를 더 본다)
.venv/bin/python -m backend.build           # 실제 화면 자료 만들기 → data/processed/web (git 제외)
.venv/bin/python -m backend.build --sample  # 가상 화면 자료 만들기 → data/sample/web (git 에 올림)
.venv/bin/python -m backend.build.hotplaces # 주요상권 ↔ 행정동 연결 검산 표
.venv/bin/python -m backend.build.spot_base # '이 자리 어때요?' 실제 자료(점포·업종·출입구·생활인구·인구·주요상권) → data/processed/spot (git 제외)
.venv/bin/python -m backend.build.spot_data # '이 자리 어때요?' 보행망·버스 정류장 → data/processed/spot (git 제외)
.venv/bin/python -m backend.build.spot_data --sample  # 같은 자료의 가상판 → data/sample/web (git 에 올림)
```

- 서버는 실제 화면 자료가 있으면 그것을, 없으면 가상 자료를 읽는다. 뜰 때 어느 쪽인지 한 줄로 알려 준다.
- 서버는 화면 폴더와 화면 자료 폴더의 정해진 파일만 내보낸다. 원자료·`.env`·스크립트는 내보내지 않는다.
- '이 자리 어때요?'(`spot.html`)는 `data/processed/spot`(`SpotFolder`)이 다 있으면 `/data/spot/*`로 그것을, 없거나 `--sample`이면 지금 화면 자료와 선택 자료(`ScreenData.OPTIONAL_FILES`: `spot-walk.bin`, `spot-stops.json`)를 쓴다. 자세한 것은 [docs/spot/README.md](../docs/spot/README.md).
- 질문 창 API 는 같은 주소(127.0.0.1·localhost 같은 포트)에서 온 요청만 받는다. 설정은 `.env` 의 `OLLAMA_*` 세 줄이다(`.env.example` 참고).

## 클래스

### 서버

| 클래스 | 파일 | 하는 일 |
|---|---|---|
| `MapServer` | `server.py` | 서버. 파일 길잡이와 질문 창을 갖고 있고 요청 처리기가 꺼내 쓴다 |
| `RequestHandler` | `server.py` | 요청 하나 처리: 파일은 `StaticRouter`, API 는 `ChatService` 에 맡긴다 |
| `StaticRouter` | `server.py` | 요청 주소 → 내보낼 파일 |
| `ScreenData` | `screen_data.py` | 화면 자료 폴더 한 벌. 실제/가상 고르기, 자료 읽기 |
| `SpotFolder` | `spot_folder.py` | '이 자리 어때요?' 실제 자료 폴더(`data/processed/spot`). 다 있을 때만 `/data/spot/*` 로 내보낸다 |

### 질문 창 (`chat/`)

| 클래스 | 파일 | 하는 일 |
|---|---|---|
| `ChatService` | `service.py` | 서버가 부르는 창구: 해석(`interpret`), 멈추기(`cancel`), 받아쓰기(`transcribe`), 모델 상태(`status`), 예열(`warm_up`) |
| `Settings` | `settings.py` | `.env` 의 Ollama 주소·모델·생각하기 여부 |
| `Catalog` | `catalog.py` | 두 화면 단위의 이름·지표·업종 목록(화면 자료에서 읽음) |
| `PlanSchema` | `plan.py` | 계획 JSON 의 형식·기본값·검사, reply 의 숫자 지우기 |
| `ChatRequest` | `request.py` | 브라우저가 보낸 요청 문맥 검사 |
| `PromptBuilder` | `prompt.py` | 모델에 보내는 글(규칙 + 카탈로그 + 예시, 요청 문맥) |
| `OllamaClient`, `Stopper` | `ollama.py` | Ollama 와 주고받기, 대답 멈추기 |
| `WhisperEngine` | `whisper.py` | 받아쓰기 전용 모델(whisper.cpp 의 `whisper-server` 를 띄워 127.0.0.1 로만 호출). 없으면 Ollama 모델이 받아 적는다 |
| `TranscriptFixer`, `Sound`, `EchoFilter`, `TopicGuard`, `Recording` | `transcript.py` | 받아 적은 글 고치기(수사→숫자, 띄어쓰기, 지명 대조, 소리가 비슷한 낱말을 지명·주제 낱말로), 한글 소리 견주기, 모델이 따라 적은 지시문 지우기, 주제를 알려 주고 받아 적은 글이 같은 말을 다시 적은 것인지 보기, 녹음 파일 검사 |

`ChatService` 는 설정 읽는 함수와 `OllamaClient` 를 생성자에서 받는다. 시험에서는 이 둘을 가짜로 바꿔 끼워 모델 없이 돌린다(`tests/test_chat.py`).

### 화면 자료 만들기 (`build/`)

| 클래스 | 파일 | 하는 일 |
|---|---|---|
| `ScreenDataBuilder` | `screen_data_builder.py` | 원자료(경계·지형·접근성·인구·점포·생활인구)를 읽어 화면 자료 한 벌을 쓴다. 지표 이름·정의는 이 파일의 `METRICS` |
| `HotplaceLoader` | `hotplaces.py` | 소상공인365 주요상권 원본 폴더를 읽어 행정동에 붙인다. 걸친 동네 값은 `DONG_VALUES` |
| `SampleDataBuilder` | `sample_data.py` | 실제 화면 자료에서 틀이 같은 가상 화면 자료를 만든다 |
| `SpotBaseBuilder` | `spot_base.py` | '이 자리 어때요?' 실제 자료의 점포(`stores/`)·업종·지하철 출입구·생활인구·주민등록 인구·주요상권 경계와 유동인구(`base.json`). 입력은 머리말 참고(모두 git 제외). 업종 번호·생활인구 계산은 `ScreenDataBuilder` 와 같은 식 |
| `SpotDataBuilder` | `spot_data.py` | '이 자리 어때요?'의 보행망(축약)·버스 정류장 화면 자료(`spot-walk.bin`, `spot-stops.json`). 입력은 `data/osm/walking_network/graph.npz`, `data/bus/bus-stops.json`(둘 다 git 제외). 축약 전후 최단거리를 몇천 쌍 비교해 다르면 멈춘다. `data/raw/bus/tl_bus_station_info.dbf`(공공데이터포털 정류소 SHP)가 있으면 정류장 위치를 대조하고 정류소 구분(일반·마을)을 붙인다 |

## 가상 자료

소상공인365 화면 표시값은 대회 출품 서비스 전용이라 저장소에 올리지 않는다. 대신 틀은 실제와 같고 수치는 실제가 아닌 자료를 `data/sample/web/` 에 두어, 저장소만 받아도 화면을 띄워 기능을 고치고 확인할 수 있게 했다.

| 무엇 | 가상 자료에서 |
|---|---|
| 행정동 이름·경계·대표점, 지하철 출입구 위치, 역 이름 | 실제 그대로 |
| 주요상권 55곳의 이름·주소·대표 위치·업종 이름 | 실제 그대로 |
| 행정동 수치(지표·업종별 점포 수·인구 구조·생활인구·접근성·지형·추이) | 동끼리 통째로 바꿔 붙임. 어느 동의 수치도 그 동의 실제 값이 아니다 |
| 점포 위치 | 바꿔 붙인 점포 수만큼 동 경계 안에 무작위로 찍음. 상호·주소 없음 |
| 주요상권 수치(지표 8개, 업종별 업소·매출, 유동인구) | 난수로 새로 만듦. 실제 값의 범위만 한 자리 수로 참고 |
| 주요상권 경계 | 대표 위치를 중심으로 한 임의 크기의 16각형. 걸친 동네·경계 안 점포 수는 이 도형으로 다시 계산 |
| 도시철도 승하차 | 역끼리 통째로 바꾸고 역마다 임의 배율을 곱함 |
| 주요상권 지표 정의 문서 | 제목·주소만 남기고 본문은 뺌 |
| 보행망 모양·버스 정류장 위치와 이름 (`spot-walk.bin`, `spot-stops.json`) | 실제 그대로(OSM·공공데이터 지리 정보) |
| 버스 정류장별 경유 노선 수 | 정류장끼리 통째로 바꿔 붙임(`spot_data.py` 의 SEED) |

- 만들 때마다 검산표를 찍는다(실제 값과 같은 칸 0개, 점포 수·경계 안 점포 수 일치 등). 하나라도 틀리면 멈춘다.
- 같은 입력이면 늘 같은 결과가 나온다. `ScreenDataBuilder`·`HotplaceLoader` 를 고쳐 화면 자료의 틀이 바뀌면 `--sample` 을 다시 돌려 함께 커밋한다.
- **숫자가 맞는지 보는 확인, 시연, 대회 제출본은 실제 자료로 한다.** 가상 자료로 띄운 화면에는 "가상 자료" 띠가 붙는다.
