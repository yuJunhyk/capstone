# 백엔드

지도 화면의 뒤쪽이다. 세 가지 일을 한다.

| 폴더·파일 | 하는 일 | 필요한 것 |
|---|---|---|
| `server.py`, `screen_data.py` | 화면(`frontend/`)과 화면 자료를 localhost 에서 내보내고 질문 창 API 를 낸다 | 표준 라이브러리만 |
| `chat/` | 질문 창: 한국어 요청 → 화면 계획 JSON, 설명 질문의 근거 답, 음성 받아쓰기 | 표준 라이브러리 + 이 컴퓨터의 Ollama |
| `build/` | 화면 자료 만들기(실제 자료, 가상 자료) | pandas·shapely·pyproj (`.venv`) |

## 실행

저장소 맨 위 폴더에서 실행한다.

```bash
python3 -m backend                          # 서버. http://127.0.0.1:8770/  (--port, --no-warm, --sample)
python3 -m unittest backend.tests.test_chat # 질문 창 시험 (Ollama 없이 31개, 모델이 있으면 고정 요청 17개를 더 본다)
python3 -m backend.chat.knowledge --sample --check  # 근거 검색 찾기 시험(knowledge_questions.json 의 질문). --dump 파일 로 근거 자료를 Markdown 으로 내보낸다
.venv/bin/python -m backend.build           # 실제 화면 자료 만들기 → data/processed/web (git 제외)
.venv/bin/python -m backend.build --sample  # 가상 화면 자료 만들기 → data/sample/web (git 에 올림). 아래 spot 실제 자료도 먼저 있어야 함
.venv/bin/python -m backend.build.hotplaces # 주요상권 ↔ 행정동 연결 검산 표
.venv/bin/python -m backend.build.spot_base # '이 자리 어때요?' 실제 자료(점포·업종·출입구·생활인구·인구·주요상권) → data/processed/spot (git 제외)
.venv/bin/python -m backend.build.spot_data # '이 자리 어때요?' 보행망·버스 정류장 → data/processed/spot (git 제외). 가상판은 backend.build --sample 이 만든다
```

- 서버는 실제 화면 자료가 있으면 그것을, 없으면 가상 자료를 읽는다. 뜰 때 어느 쪽인지 한 줄로 알려 준다.
- 서버는 화면 폴더와 화면 자료 폴더의 정해진 파일만 내보낸다. 원자료·`.env`·스크립트는 내보내지 않는다.
- '이 자리 어때요?'(지도 화면 위에 씌우는 분석 화면)는 `data/processed/spot`(`SpotFolder`)이 다 있으면 `/data/spot/*`로, 없거나 `--sample`이면 지금 화면 자료와 선택 자료(`ScreenData.OPTIONAL_FILES`: `spot-walk.bin`, `spot-stops.json`)를 쓴다. 자세한 것은 [docs/spot/README.md](../docs/spot/README.md).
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
| `ChatService` | `service.py` | 서버가 부르는 창구: 해석(`interpret`), 근거 답(`answer`), 멈추기(`cancel`), 받아쓰기(`transcribe`), 모델 상태(`status`), 예열(`warm_up`) |
| `Settings` | `settings.py` | `.env` 의 Ollama 주소·모델·생각하기 여부 |
| `Catalog` | `catalog.py` | 두 화면 단위의 이름·지표·업종 목록(화면 자료에서 읽음) |
| `PlanSchema` | `plan.py` | 계획 JSON 의 형식·기본값·검사, reply 의 숫자 지우기 |
| `ChatRequest` | `request.py` | 브라우저가 보낸 요청 문맥 검사 |
| `PromptBuilder` | `prompt.py` | 모델에 보내는 글(규칙 + 카탈로그 + 예시, 요청 문맥) |
| `OllamaClient`, `Stopper` | `ollama.py` | Ollama 와 주고받기, 대답 멈추기 |
| `WhisperEngine` | `whisper.py` | 받아쓰기 전용 모델(whisper.cpp 의 `whisper-server` 를 띄워 127.0.0.1 로만 호출). 없으면 Ollama 모델이 받아 적는다 |
| `TranscriptFixer`, `Sound`, `EchoFilter`, `TopicGuard`, `Recording` | `transcript.py` | 받아 적은 글 고치기(수사→숫자, 띄어쓰기, 지명 대조, 소리가 비슷한 낱말을 지명·주제 낱말로), 한글 소리 견주기, 모델이 따라 적은 지시문 지우기, 주제를 알려 주고 받아 적은 글이 같은 말을 다시 적은 것인지 보기, 녹음 파일 검사 |
| `Knowledge`, `KnowledgeBuilder`, `Searcher`, `Passage` | `knowledge.py` | 근거 자료(설명 조각·자료 카드)를 화면 자료에서 바로 만들고, 질문에 맞는 것을 찾는다 |
| `GroundedAnswer`, `SentenceStream` | `grounded.py` | 근거 답을 붙일 질문인지 정하고, 찾은 근거만 보고 답하게 한 뒤 근거·질문에 없는 숫자가 든 문장을 지운다. 모델이 쓰는 중인 답에서 끝난 문장을 같은 검사에 걸어 하나씩 내보낸다 |

`ChatService` 는 설정 읽는 함수와 `OllamaClient` 를 생성자에서 받는다. 시험에서는 이 둘을 가짜로 바꿔 끼워 모델 없이 돌린다(`tests/test_chat.py`).

### 근거 답(설명 질문)

- **흐름**: `/api/chat/interpret` 가 계획과 `answer_wanted` 를 낸다. 브라우저는 첫 답(조회 결과, 대화면 "설명 자료에서 찾아 답하겠습니다.")을 먼저 그린 뒤 같은 본문과 계획으로 `/api/chat/answer-stream` 을 불러 근거 답을 이어 붙인다(같은 답을 한 번에 주는 `/api/chat/answer` 도 남아 있다).
- **문장 스트리밍**(`/api/chat/answer-stream`, `SentenceStream`): 모델이 근거 답 JSON(`{"answer": …, "used": […]}`)을 쓰는 동안 `answer` 글을 읽어, 문장이 끝날 때마다(마침표·물음표·느낌표 뒤 공백) `finish()` 와 같은 숫자 검사에 걸고 통과한 문장만 NDJSON 한 줄 `{"type":"sentence","text"}` 로 보낸다. 끝 줄은 `{"type":"done","answer"}`(최종 글·근거) 또는 `{"type":"error"}`. 글자 단위로 흘리지 않는 이유: 숫자 검사가 문장 단위라, 글자째 보이면 근거에 없는 숫자가 잠깐 보였다가 지워진다. '찾은 자료로는 답하기 어렵습니다.' 한 문장뿐인 답은 버려지므로 첫 문장이 이것이면 다음 문장이 올 때까지 붙잡아 둔다. `answer` 가 맨 앞에 오지 않으면 흘리지 않고 끝에 한 번에 보낸다. 길이 한도 등으로 끝나지 못하면 이미 보낸 문장으로 답한다. 브라우저가 떠나 쓰기가 실패하면 cancelled 로 Ollama 연결을 닫고 잠금을 놓는다. 서버는 HTTP/1.0 이라 길이 없이 쓰고 연결을 닫아 끝을 알린다. 두 요청은 각각 60초 한도. 근거가 없거나 답을 못 지으면 `answer` 는 None 이다. 모델은 한 번에 하나만 돌린다(잠금. 다음 요청은 20초까지 기다리고 넘으면 429). 브라우저는 근거 답을 기다리는 동안 입력창을 열어 두고, 새 질문이 오면 근거 답 요청을 끊으면서 `/api/chat/cancel` 을 보낸다. 서버는 연결 끊김을 스스로 알아채지 않으므로 이 취소가 Ollama 연결을 닫고 잠금을 놓는다. 취소가 요청보다 먼저 닿으면 그 번호를 1분 동안 기억해 뒤늦게 온 요청을 바로 끝낸다(`ChatService.cancelled`). 실제 모델로 잰 값: 근거 답 1.5초 뒤 취소하면 새 질문 7.1초, 먼저 온 취소는 근거 답 요청이 0.0초에 끝나고 새 질문 5.7초, 취소하지 않으면 새 질문이 17.3초 걸렸다.
- **붙이는 조건**(`GroundedAnswer.wanted`): 합계·차이 계획(`task=describe`, `explain` 이 `sum`·`difference`)에는 붙이지 않는다(화면 조회 코드가 값을 계산해 첫 답에 보인다). 이유 묻기(`task=describe`, `explain=reason`) / 계획의 `explain` 이 `definition`·`source`·`method` 이고 지표가 있을 때(계획의 `metric`, 없으면 질문에 든 지표 이름) / 승하차 말과 역 이름, 또는 지명과 인구·연령 말 / 지표 이름과 정의·뜻·의미·출처가 함께, 또는 지명 없이 '지표 이름 + 뭐야' / 그 밖에는 대화(`task=chat`)이거나 질문에 왜·이유·어떻게·어느·무슨 뜻·의미·정의·출처·돼?·되나·맞아 가 있고, 지명 카드가 있거나 맨 위 조각 점수가 문턱(대화 8.0, 그 밖 9.0) 이상일 때.
- **설명 조각**: 행정동 화면 문서(`evidence.json`)의 지표 정의·출처·주의·방법, 화면 자료 `meta` 의 범위·한계, 주요상권 지표 정의·출처(`commercial-data.js` 의 `note`·`source_label`), 주요상권 문서(실제 자료만 본문 있음), '이 자리 어때요?' 설명서 `docs/spot/README.md` 절, 용어 풀이 `chat/glossary.md` 7개, 자료 목록 `data/manifest.csv` 비고. 가상 자료 120개, 실제 자료 130개(주요상권 문서 10개가 더 있음).
- **자료 카드**: 주요상권 55장·행정동 206장(값·순위·가운데 값·가까운 곳). 질문에 따라 업종 줄, 주민등록 인구·남녀·연령대 6묶음 줄, 도시철도역 카드(역번호별 마지막 달 하루 평균·112개 중 순위·월별 값)를 붙인다.
- **찾기**: 지명·업종·역 이름은 이름 대조, 설명 조각은 글자 두 개 단위 BM25(표준 라이브러리). 끝바꿈으로 글자 두 개가 갈리는 낱말은 한 꼴로 모은다(`Searcher.SAME`: 빠진·빠져·빠졌 → 빠지. "정류장이 빠진 데도 있어?"가 '좌표 미확정 정류장 639개는 빠져 있습니다'에 닿게).
- **화면 가리기**: 조각마다 화면(행정동·주요상권·구분 없음)을 붙인다. 질문에 든 곳이 한 화면뿐이면 그 화면 → 아니면 질문의 '행정동'·'주요상권'('발달상권') 낱말(둘 다면 가리지 않음) → 그것도 없으면 지금 보는 화면 단위. 설명서·용어 풀이·자료 목록·카드는 늘 본다.
- **계획 보강**: 계획의 `explain` 이 `definition`·`source`·`method` 이고 지표가 있으면 찾는 글 앞에만 "지표 이름 + 정의/출처/정의 방법"을 붙인다. 카드·화면 판단은 원래 질문으로 한다.
- **주제 목록**(`Knowledge.topics`): 용어 풀이 7개, 설명서 절 15개(1·3·4절 제외), 손으로 묶은 화면 자료 주제 8개(행정동 자료의 한계, 방문인구 계산 방법 등), 모두 30개. 안내문에 묶음별 한 줄로 넣고, 모델이 지표가 아닌 설명을 묻는 말에 계획의 `topic` 으로 하나 고른다. 모델이 주제를 고르지 않았을 때는 화면 말로 묻는 좁은 낱말 짝으로 주제를 대신 고른다(`Knowledge.TOPIC_WORDS`·`topic_hint`: "버스 등급" → '버스 접근'). 이렇게 고른 주제도 근거 답을 붙이는 조건에 든다. 근거 답은 그 주제의 조각에서 먼저 2개를 뽑고 나머지를 전체 찾기로 채운다("숫자가 좀 틀릴 수도 있어?" → 표본 오차). 이름은 가상·실제 자료가 같다.
- **숫자 검사**: 답의 숫자가 근거·질문에 없으면 그 문장을 지운다(쉼표·앞자리 0 무시). '찾은 자료로는 답하기 어렵습니다.'뿐인 답은 붙이지 않는다.
- **손으로 고칠 파일**: 용어 풀이 `chat/glossary.md` 는 손으로 쓴 글이라 '이 자리 어때요?'의 정해 둔 값(20점 간격, 600곳·250곳, 30개·15개 미만, ±4점·±6점, 1~2.5점)이 글에 박혀 있다. 그 값을 바꾸면 이 파일도 같이 고친다. 나머지 조각·카드는 서버가 켜질 때 화면 자료·설명서에서 새로 만든다.
- **시험·검산**: `--check` 가상 자료 53개 모두 통과(2026-11-03, main 4988f9a). 주제 칸이 없는 33개 모두(전에 떨어지던 "정류장이 빠진 데도 있어?"·"버스 등급은 어떻게 매겨?"는 같은 꼴 낱말·주제 대체로 풀림), 조각 제목과 다른 말로 쓴 주제 칸 있는 20개 모두(`--no-topic` 으로 주제 없이 돌리면 8개). unittest 31개 통과. 화면 지표 값 3,956개가 모두 카드에 그대로 있다(가상·실제 모두).
- **내보내 보기**: `python3 -m backend.chat.knowledge --sample --dump 파일` 로 근거 자료 전체를 Markdown 으로 볼 수 있다.

### 화면 자료 만들기 (`build/`)

| 클래스 | 파일 | 하는 일 |
|---|---|---|
| `ScreenDataBuilder` | `screen_data_builder.py` | 원자료(경계·지형·접근성·인구·점포·생활인구)를 읽어 화면 자료 한 벌을 쓴다. 지표 이름·정의는 이 파일의 `METRICS` |
| `HotplaceLoader` | `hotplaces.py` | 소상공인365 주요상권 원본 폴더를 읽어 행정동에 붙인다. 걸친 동네 값은 `DONG_VALUES` |
| `SampleDataBuilder` | `sample_data.py` | 실제 화면 자료에서 틀이 같은 가상 화면 자료를 만든다 |
| `SpotBaseBuilder` | `spot_base.py` | '이 자리 어때요?' 실제 자료의 점포(`stores/`)·업종·지하철 출입구·생활인구·주민등록 인구·주요상권 경계와 유동인구(`base.json`). 입력은 머리말 참고(모두 git 제외). 업종 번호·생활인구 계산은 `ScreenDataBuilder` 와 같은 식 |
| `SpotDataBuilder` | `spot_data.py` | '이 자리 어때요?'의 보행망(축약)·버스 정류장 화면 자료(`spot-walk.bin`, `spot-stops.json`). 입력은 `data/osm/walking_network/graph.npz`, `data/bus/bus-stops.json`, 높이 지도 `data/interim/dem/busan_dtm_5m.tif`(모두 git 제외). 높이 지도로 연결마다 방향별 오르막을 더해 담는다(`SPW2`). 축약 전후 최단거리(길이만, 오르막 포함)를 몇천 쌍 비교해 다르면 멈춘다. `data/raw/bus/tl_bus_station_info.dbf`(공공데이터포털 정류소 SHP)가 있으면 정류장 위치를 대조하고 정류소 구분(일반·마을)을 붙인다 |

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

## 주요상권 전년동월 자료

`build/hotplace_history_builder.py`는 기존 수집 로그의 SHA-256, 요청 상권 ID·업종·상권 유형, 응답 업종, 상권 집계행과 두 시점, 현재 지도 값·기간을 대조한다. 검증에 실패한 상권은 감사 기록에 이유를 남기고 제외한다. 현재 값 0은 간단분석의 대체 응답과 구별이 불확실해 제외하며, 검증된 전년 값 0은 보존한다. 기존 화면 자료를 덮어쓰지 않는 별도 선택 파일이다.

저장소 내부에 원문과 수집 로그를 준비한 뒤 다음처럼 실행한다. `--raw-dir` 아래에는 `downloads.jsonl`과 `sbiz/reports/<상권ID>-cafe.json`이 필요하다. 원문·실제 결과는 Git에 올리지 않는다.

```bash
python3 -m backend.build.hotplace_history_builder --raw-dir data/raw/commercial-enrichment-v1/2026-10-06 --context data/processed/web/commercial_context.json --output data/processed/web/hotplace-history.json --audit artifacts/hotplace-history-audit.json
python3 -m unittest backend.tests.test_hotplace_history
```

상위 연구 프로젝트에서는 `python scripts/run.py scripts/sbiz365/build_industry_history.py`로 내부 원문 검증·가공·클론 반입을 실행한다. 선택 파일이 없어도 기존 실제/가상 화면 자료 선택과 리포트 로딩은 유지한다.
