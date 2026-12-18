# Nodeloom

Apple Silicon Mac에서 여러 레퍼런스로 이미지를 만들고 선택한 시안을 단계별로 변형하는 로컬 웹 앱입니다. [인터뷰 기록](Nodeloom-Interview.html)과 [frame-flow](https://github.com/geusan/frame-flow)를 참고했습니다.

![인물과 설산을 공통 프롬프트에 연결한 알파인 룩북 예제](docs/preview.png)

## 시작하기

Node.js 24.15 이상에서 처음 설치할 때 아래 명령을 실행합니다.

```sh
npm ci
npm run build
npm start
```

[http://127.0.0.1:4173](http://127.0.0.1:4173)을 엽니다. 다음부터는 `npm start`만 실행하면 됩니다. 개발 서버는 `npm run dev`로 실행하며 같은 포트와 저장 위치를 사용합니다. 터미널에서 Ctrl+C로 종료할 수 있습니다.

**키 없이 사용해 보기**

1. 첫 화면의 ‘알파인 룩북’에서 두 번째 시안을 선택하고 **꺼내기**를 누릅니다. 이 Image 노드는 이후 다른 시안을 선택하거나 다시 생성해도 같은 이미지를 가리킵니다.
2. 꺼낸 이미지의 오른쪽 포트를 빈 곳에 끌어 **Upscaler**를 연결합니다. **확대하기**를 누르면 Mac에서 ESRGAN Slim으로 2배 확대합니다.
3. Upscaler의 오른쪽 포트에서 **Output**을 연결하고 **원본 다운로드**를 누릅니다. 파일은 직접 누를 때만 내려받습니다.
4. 두 시안을 비교하려면 생성 노드를 **All**로 전환하고 오른쪽 포트에서 **Compare**를 연결합니다. 나란히 보기, 슬라이더, 격자와 전체 화면을 지원합니다.

내장 ImageGen에 [화보 프롬프트](public/examples/prompt.txt)를 입력해 만든 한 장의 이미지를 [예제 사진 4장](public/examples/)으로 나눴습니다. 앱 최초 실행 시 API 호출 없이 불러옵니다.

## OpenAI로 생성하기

프로젝트 최상위에서 `.env.example`을 `.env`로 복사하고 `OPENAI_API_KEY=` 뒤에 키를 넣습니다. 기존 `.env`가 있으면 그 파일을 편집하세요. 서버를 재시작하고 새로고침합니다. 키는 서버에서만 읽습니다. 상단 설정은 키 유무만 표시하며 실제 인증과 모델 권한은 호출 시 확인됩니다.

- 이미지 3장을 드롭하고 각 Image 제목을 더블클릭해 이름을 바꿉니다. 인물, 배경, 의상 등 역할을 입력합니다. Prompt 또는 생성 노드에서 `@`로 이미지를 선택하면 연결됩니다. 연결선을 직접 드래그해도 됩니다.
- 공통 Prompt를 Image Generator에 연결하고 장면별 지시를 추가합니다. 상세 설정에서 입력 순서와 최종 프롬프트를 확인합니다. 일반 레퍼런스는 한 요청에 합쳐 보냅니다. 같은 파일은 한 번만 첨부합니다.
- **이미지 생성**을 누르고 예상 수량과 비용을 확인한 후 실행합니다. 확인 창이 열린 동안 입력이 바뀌면 실행을 멈춥니다. 다시 실행을 눌러 바뀐 조건을 확인하세요.
- **Auto**는 첫 결과를 기본으로 전달합니다. **Select**와 **Compare**가 선택을 기다릴 때는 노드에서 시안을 미리 보고 **선택한 이미지로 계속**을 누릅니다. 하단의 번호별 버튼은 바로 확정합니다. 확정 전에 중단하면 다음 실행에서 다시 기다립니다. Compare에서 선택한 이미지의 연결을 끊었다면 남은 이미지 중 하나를 다시 선택하세요.
- **All**은 최근 묶음의 각 결과로 다음 작업을 한 번씩 실행합니다. 여러 All을 합칠 때는 Compare로 모으거나 한 곳만 남기고 각각 한 장을 고릅니다.
- 같은 입력과 설정이면 기존 결과를 재사용합니다. 예를 들어 All의 세 요청 중 첫 번째가 성공하고 두 번째가 실패했다면 일반 실행은 남은 두 건만 견적에 포함하고 순서대로 처리합니다. **다시 생성**은 모든 입력을 새로 처리합니다.
- 노드 우클릭 또는 실행 메뉴에서 개별, 여기까지, 여기서부터, 선택 영역, 전체 실행을 고릅니다. 중단은 이후 요청과 늦은 결과의 Canvas 반영을 막습니다. 이미 보낸 요청은 서버에서 완료되고 비용이 발생할 수 있습니다. 응답이 불확실하면 재생성 전에 사용량을 확인하세요.

이미지 생성·편집은 Images API의 [Flare](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare) 또는 [Sunburst](https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst)를 사용합니다. AI Assistant와 Image Analyzer는 Responses API의 `gpt-5.4-mini`를 사용합니다. 이 단계에서 필요한 프롬프트와 참조 이미지가 OpenAI로 전송됩니다. Text Merge, 비교, 확대와 다운로드는 로컬에서 처리합니다.

비용은 [가격 설정](src/price.ts)과 응답 사용량을 바탕으로 요청당 한 번 계산합니다. 상단에는 현재 Canvas 누계와 이 앱의 이번 달 전체 추정액이 표시됩니다. 사용량을 알 수 없는 요청은 합계에서 빠집니다. 실제 청구액과 크레딧은 [구독 크레딧 안내](https://developers.openai.com/api/docs/guides/chatgpt-api-credits)와 [연결한 조직의 크레딧](https://platform.openai.com/settings/organization/billing/credit-grants)에서 확인하세요.

## 편집과 저장

빈 곳을 더블클릭하면 11종 노드를 검색할 수 있습니다. 연결선을 더블클릭하면 해제됩니다. Space 드래그나 트랙패드로 이동하고 핀치 또는 휠로 확대합니다. 휠은 브라우저가 전달하는 스크롤 단위로 구분하므로 기기에 따라 동작이 다를 수 있습니다.

| 조작 | 단축키 |
| --- | --- |
| 화면 맞춤 | F |
| 선택 영역 실행 | ⌘Enter |
| 복사, 붙여넣기, 복제 | ⌘C, ⌘V, ⌘D 또는 Option 드래그 |
| 그룹화 | ⌘G |
| 실행 취소, 다시 실행 | ⌘Z, ⇧⌘Z |
| 지금 저장 | ⌘S |

프로젝트 메뉴에서 Canvas를 만들거나 복제하고 템플릿을 삽입합니다. 하단 저장 아이콘은 선택한 부분 또는 전체를 템플릿으로 보관합니다. 레퍼런스 포함 여부를 고를 수 있으며 실행 이력은 제외합니다. 라이브러리에서 폴더와 태그로 이미지를 검색하거나 즐겨찾기를 지정할 수 있습니다.

- 한 번에 **브라우저 한 탭**에서 편집하세요. 작업공간을 읽을 수 없거나 다른 탭에서 먼저 초기화한 경우 **다시 시도**를 눌러 기존 문서를 엽니다. 동시 편집 내용은 병합하지 않습니다.
- 닫기 전에 상단의 **저장됨** 표시를 확인합니다. 저장 실패 시 해당 표시를 눌러 재시도합니다. 다시 열면 저장된 성공 결과를 재사용할 수 있습니다. 진행 중이던 요청은 자동으로 재전송하지 않습니다.
- 이미지 교체 중 대상 노드를 삭제하면 업로드한 파일은 라이브러리에만 남습니다.
- 기본 폴더는 `~/Library/Application Support/Nodeloom/`입니다. 서버를 종료하고 SQLite 문서와 원본, 썸네일을 포함한 폴더 전체를 백업하세요. `.env`의 `NODELOOM_DATA`와 `PORT`로 저장 위치와 포트를 바꿀 수 있습니다.
- PNG·JPEG·WebP 정지 이미지 한 장당 최대 32 MiB, 3,200만 픽셀입니다. 참조는 요청당 16장, 합계 36 MiB까지입니다. 생성 수는 1~10장, 비율은 1:1, 3:2, 2:3입니다. 로컬 확대는 입력 4,194,304픽셀까지 지원합니다.

## 검증

API 및 실행기 테스트 33개와 Chrome 브라우저 테스트 22개를 통과했습니다. [회귀 테스트](tests/safety.spec.ts)는 임시 데이터 폴더에서 저장 문서와 전송한 요청을 확인합니다. OpenAI 응답은 모의로 처리했습니다. 실제 계정의 인증, 크레딧, 모델별 결과 품질과 청구는 확인하지 않았습니다. 로컬 확대는 예제 625×625를 실제로 처리하고 다운로드한 파일이 1250×1250인지 확인했습니다.

```sh
npm test
npm run e2e
npm audit --omit=dev
```

브라우저 검사는 기본 설치된 macOS Chrome을 사용합니다. 다른 환경에서는 `CHROMIUM_PATH`로 실행 파일을 지정하거나 `npx playwright install chromium`으로 테스트 브라우저를 준비합니다.

### 형식 검증

TLC 2.19는 아래 크기의 모델에서 가능한 실행 순서를 모두 탐색했고 위반을 찾지 못했습니다. 상태 수는 탐색 크기입니다. Lean은 가정에 맞는 모든 입력에 대해 타일 경계를 증명했습니다. 검출 수는 모델 사본에 의도적으로 넣은 결함 중 검사가 잡은 수입니다. 구현을 수작업으로 옮긴 모델에서 확인한 결과이며 실제 브라우저 동작은 별도로 검사했습니다.

| 대상 | 확인한 동작과 전제 | 결과 |
| --- | --- | --- |
| [CanvasRun](tla/CanvasRun.tla) | 단일 모듈·Canvas에서 시작 1~3회, 작업 및 선택 대기 0·1·2·3·5단계. 중복 실행을 거절하며 중단 후 요청과 결과 반영이 멈춥니다. 동기 콜백의 재진입·예외가 없고 정상 종료에는 외부 응답과 실행 재개가 필요합니다. | COMPLETE · 설정 22/22 · 도달 조건 12/12 · 445상태 · 결함 11/11 |
| [LocalJobs](tla/LocalJobs.tla) | 요청 0~5개, ID 0~2개, 종료 0~2회. 한 프로세스가 SQLite에 기록하고 커밋이 유지되면 같은 ID의 작업 전송과 사용량 기록은 각 한 번 이하입니다. 실행 잠금 해제에는 작업 종료가 필요합니다. | COMPLETE · 설정 20/20 · 도달 조건 10/10 · 5,260상태 · 결함 14/14 |
| [WorkspaceSave](tla/WorkspaceSave.tla) | 한 탭에서 편집 0·1·2·3·5회. 한 번에 한 요청만 보내며 이전 저장 응답이 최신 수정을 지우지 않습니다. 편집마다 새 객체를 만들고 서버 기록은 응답 전에 끝납니다. 대기 중인 타이머와 요청이 결국 처리된다고 가정합니다. | COMPLETE · 설정 8/8 · 도달 조건 4/4 · 425상태 · 결함 8/8 |
| [WorkspaceInit](tla/WorkspaceInit.tla) | 탭 1~3개에서 읽기 오류나 동시 초기화로 기존 문서를 덮어쓰지 않습니다. 손상 응답, 중복 전송, 응답 유실과 서버 재시작을 포함합니다. 파서가 입력을 올바르게 판별하고 SQLite 문장이 원자적으로 저장된다고 가정합니다. | COMPLETE · 설정 27/27 · 도달 조건 10/10 · 2,712상태 · 결함 14/14 |
| [RunApproval](tla/RunApproval.tla) | 0~3회 승인 시도, 입력 상태 두 종류, 저장된 Select 후보 1·2·3·5·10장. 입력이 다르면 실행하지 않고 미확정 시안으로 다음 요청을 보내지 않습니다. 입력 비교가 변경을 감지하며 대기에서 풀린 코드가 실행된다고 가정합니다. | COMPLETE · 설정 14/14 · 도달 조건 6/6 · 804상태 · 결함 11/11 |
| [BatchRetry](tla/BatchRetry.tla) | All 입력 1·2·3·5개, 요청당 1·2·10장, 실행 1~3회. 일반 재시도는 성공한 요청을 제외하며 새 설정과 강제 실행에서는 전체를 처리합니다. 순차 실행과 고정 단가, 요청 수량만큼의 성공 응답을 가정합니다. 예제 버튼 동작은 Chrome에서 따로 확인합니다. | COMPLETE · 설정 15/15 · 도달 조건 7/7 · 434상태 · 결함 11/11 |
| [UploadTarget](tla/UploadTarget.tla) | 파일 1개와 Canvas 2개에서 업로드 중 삭제하거나 전환해도 유효한 대상에만 연결합니다. 업로드가 끝나면 라이브러리 갱신을 예약합니다. ID가 고유하고 대기하던 요청이 끝나면 콜백이 중단 없이 실행된다고 가정합니다. | COMPLETE · 설정 12/12 · 도달 조건 6/6 · 42상태 · 결함 9/9 |
| [TileCrop](lean/Model/TileCrop.lean) | 한 축 길이 L이 1~4,194,304이고 시작점이 0~L+127이며 각 타일이 정확히 2배가 될 때, 0부터 시작한 결과가 2L 픽셀을 빈틈과 중복 없이 채웁니다. 부호 있는 수학적 정수를 사용하며 중간값은 JS의 정확한 정수 범위인 절댓값 2⁵³ 미만입니다. | COMPLETE · 선언 43개 · 결함 10/10 · 실제 함수와 274개 입력 대조 통과 |

이 작업공간에는 비교할 커밋이 없어 수정 전 사본과 현재 소스를 대조했습니다. 기존 CanvasRun, LocalJobs, WorkspaceSave는 참조 위치를 갱신했고 TileCrop은 그대로 유지했습니다. 네 모델의 검증 조건이 이전과 같음을 확인했습니다. 이번에 추가한 모델의 범위와 구현 근거는 각 파일 상단에 있습니다. 수정한 앱 코드는 별도로 독립 검토했습니다. 각 모델의 검증 조건에 대한 독립 검토는 수행하지 않았습니다.

Lean 커널은 43개 선언을 다시 검사했고 모든 가정을 동시에 만족하는 사례도 확인했습니다. Lean의 결함 검출 수는 의도적인 변경 후 기존 증명이 실패한 횟수입니다. 실제 서비스 과금, 전원·저장장치 장애, 여러 탭의 동시 편집 병합, 브라우저 강제 종료와 화질은 검증 범위 밖입니다.

<details>
<summary>검사 도구가 출력한 요약</summary>

```text
CanvasRun · COMPLETE
SUMMARY 22 of 22 runs passed, 12 of 12 reach checks passed, 445 distinct states in total
SUMMARY 11 of 11 mutations detected
LocalJobs · COMPLETE
SUMMARY 20 of 20 runs passed, 10 of 10 reach checks passed, 5260 distinct states in total
SUMMARY 14 of 14 mutations detected
WorkspaceSave · COMPLETE
SUMMARY 8 of 8 runs passed, 4 of 4 reach checks passed, 425 distinct states in total
SUMMARY 8 of 8 mutations detected
WorkspaceInit · COMPLETE
SUMMARY 27 of 27 runs passed, 10 of 10 reach checks passed, 2712 distinct states in total
SUMMARY 14 of 14 mutations detected
RunApproval · COMPLETE
SUMMARY 14 of 14 runs passed, 6 of 6 reach checks passed, 804 distinct states in total
SUMMARY 11 of 11 mutations detected
BatchRetry · COMPLETE
SUMMARY 15 of 15 runs passed, 7 of 7 reach checks passed, 434 distinct states in total
SUMMARY 11 of 11 mutations detected
UploadTarget · COMPLETE
SUMMARY 12 of 12 runs passed, 6 of 6 reach checks passed, 42 distinct states in total
SUMMARY 9 of 9 mutations detected
TileCrop · COMPLETE
SUMMARY 10 of 10 mutations detected
```

</details>

재검사할 때 `<skill-dir>`를 agent-formal-verify의 formal-verify 스킬 폴더로 바꿉니다.

```sh
F='<skill-dir>'
export TLC_ENGINE=tlc
bash "$F/scripts/setup.sh" tla
bash "$F/scripts/setup.sh" lean "$PWD/lean"
for model in CanvasRun LocalJobs WorkspaceSave WorkspaceInit RunApproval BatchRetry UploadTarget
do
  bash "$F/scripts/tlc-matrix.sh" "$PWD/tla/$model.matrix"
  python3 "$F/scripts/mutate.py" "$PWD/tla/$model.mutations"
done
bash "$F/scripts/lean-check.sh" "$PWD/lean"
python3 "$F/scripts/mutate.py" "$PWD/lean/Model/TileCrop.mutations"
npm run tiles
```
