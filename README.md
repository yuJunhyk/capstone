# 부산 상권 접근성 분석
캡스톤디자인 · 지형을 고려한 교통 접근성의 상권 분석 기여도 평가

정류장·역까지의 거리뿐 아니라 가는 길의 경사까지 반영하면 상권 성과(매출 또는 방문량) 예측이 나아지는지 검증하고, 두 상권의 접근성을 비교하는 웹 지도를 만든다.

이 저장소에는 그 웹 지도(프로토타입)의 코드가 들어 있다. 부산의 주요상권 55곳과 행정동 206곳을 지도에서 보고 비교하고, 글이나 말로 물어볼 수 있다.

## 바로 실행

파이썬 3.11 이상만 있으면 된다. 따로 설치할 것은 없다.

```bash
git clone https://github.com/yuJunhyk/capstone.git
cd capstone
python3 -m backend        # 브라우저에서 http://127.0.0.1:8770/ 을 연다. 종료는 Ctrl+C
```

- 저장소에 든 **가상 자료**로 뜬다. 화면 맨 위에 "가상 자료 · 수치는 실제 값이 아닙니다" 띠가 붙는다.
- 배경지도는 인터넷이 있어야 보인다.
- 질문 창의 AI(에이전트)는 그 컴퓨터에 [Ollama](https://ollama.com)와 모델(`ollama pull gemma4:e4b`)이 있을 때만 켜진다. 없으면 정해진 문형을 해석하는 "기본 검색"으로 동작하고, 지도·정보·분석 기능은 그대로 쓴다.

## 구조

| 폴더·파일 | 내용 | 자세한 설명 |
|---|---|---|
| `frontend/` | 지도 화면. 브라우저에서 도는 코드(`js/`), 스타일(`css/`), 지도 라이브러리(`vendor/`) | [frontend/README.md](frontend/README.md) |
| `backend/` | 서버(`server.py`), 질문 창(`chat/`), 화면 자료 만들기(`build/`), 시험(`tests/`) | [backend/README.md](backend/README.md) |
| `frontend/js/spot/`, `docs/spot/` | '이 자리 어때요?'(지도 화면 위에 씌우는 분석 화면)와 설명서(파일·자료·계산 방법·한계) | [docs/spot/README.md](docs/spot/README.md) |
| `data/sample/web/` | 가상 화면 자료. 틀은 실제와 같고 수치는 실제 값이 아니다 | [backend/README.md](backend/README.md)의 "가상 자료" |
| `requirements.txt` | 화면 자료를 만들 때 쓰는 파이썬 패키지 | 아래 "개발 환경" |
| `.env.example` | 설정 양식. `.env` 로 복사해 쓴다 | 아래 "개발 환경" |

프론트엔드와 백엔드 모두 파일 하나에 클래스 하나를 두었다. 어떤 클래스가 있고 어디를 고치면 되는지는 각 폴더의 README 에 표로 적혀 있다.

## 개발 환경

**화면을 띄우고 화면 코드를 고칠 때**는 준비할 것이 없다. 서버는 파이썬 표준 라이브러리만 쓴다.

```bash
python3 -m backend                            # 서버 (--port 8771 로 포트 바꾸기, --sample 로 가상 자료 강제)
python3 -m unittest backend.tests.test_chat   # 질문 창 시험
```

**화면 자료를 다시 만들 때**만 가상 환경과 실제 자료가 필요하다.

```bash
python3 -m venv .venv                         # Python 3.11 이상
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m backend.build             # 실제 화면 자료 → data/processed/web (git 제외)
.venv/bin/python -m backend.build --sample    # 가상 화면 자료 → data/sample/web (git 에 올림)
```

질문 창의 Ollama 주소·모델을 기본값과 다르게 쓰려면 `cp .env.example .env` 뒤 `OLLAMA_*` 세 줄을 고친다. 비워 두면 이 컴퓨터의 Ollama 와 `gemma4:e4b` 를 쓴다.

## 데이터 규칙

1. **실제 자료는 저장소에 올리지 않는다.** `data/` 아래에서 git 에 올라가는 것은 가상 자료(`data/sample/`)뿐이다. 소상공인365 화면 표시값은 대회 출품 서비스 전용이라 팀 밖으로 내보내지 않는다.
2. 실제 자료가 있는 컴퓨터에서는 서버가 실제 자료(`data/processed/web/`)를 먼저 읽는다. **숫자가 맞는지 보는 확인, 시연, 제출본은 실제 자료로 한다.**
3. 화면 자료의 틀을 바꿨으면(`backend/build/`) 가상 자료를 다시 만들어 같은 PR 에 넣는다.
4. 원자료는 `data/raw/`에 받은 그대로 두고 **수정하지 않는다.**
5. 자료를 추가하면 `data/manifest.csv`에 출처·수집일·관측 기준일·라이선스를 남긴다.
6. 인증키는 `.env`에만 둔다. 코드·커밋·메신저에 올리지 않는다.

## 협업 매뉴얼

### 작업 흐름

```
이슈 만들기 → 브랜치 만들기 → 작업·커밋 → 푸시 → PR → 팀원 1명 확인 → Squash and merge
```

### 브랜치 종류

| 브랜치 | 용도 | 예시 |
|---|---|---|
| `main` | 최종본 (직접 작업 금지) | |
| `feat/` | 고치는 것 말고 나머지 전부 (기능, 데이터 처리, 분석, 문서, 설정) | `feat/map-zoom-buttons`, `feat/slope-metric-group` |
| `fix/` | 버그 수정 | `fix/label-overlap` |

- 브랜치 이름: `종류/짧은-설명` (영어 소문자, 단어 사이 `-`)
- 커밋 메시지: `종류: 한 줄 설명` (예: `feat: 지도 확대·축소 버튼 추가`, `fix: 구·군 카드 겹침 수정`)

### 규칙

1. `main`에서 직접 작업하지 않는다.
2. 브랜치는 `feat/` 아니면 `fix/`.
3. PR을 올리고 팀원 1명이 확인한 뒤 합친다.
4. 최종 발표 1주 전부터는 `fix/`만 합친다.
5. 최종 발표가 끝나면 작업을 마친다. 그때의 `main`이 최종본이다.

### 처음 한 번

```bash
git config --global user.name "내 이름"
git config --global user.email "GitHub 가입 이메일"
git clone https://github.com/yuJunhyk/capstone.git
cd capstone
```

### 작업 순서

```bash
# 1. 최신 main 받고 브랜치 만들기
git checkout main
git pull
git checkout -b feat/map-zoom-buttons

# 2. 작업 후 커밋·푸시
git add .
git commit -m "feat: 지도 확대·축소 버튼 추가"
git push -u origin feat/map-zoom-buttons
```

3. GitHub에서 **Compare & pull request** → base가 `main`인지 확인 → 리뷰어 1명 지정 → 생성
4. 승인되면 **Squash and merge**
5. 내 컴퓨터 정리

```bash
git checkout main
git pull
git branch -D feat/map-zoom-buttons
```

### 작업 중 main이 바뀌었을 때

```bash
git checkout main
git pull
git checkout feat/map-zoom-buttons
git merge main
```

충돌이 나면 `<<<<<<<` ~ `>>>>>>>` 부분에서 남길 코드만 남기고 아래를 실행한다.

```bash
git add .
git commit --no-edit
git push
```
