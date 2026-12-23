# 릴스 스튜디오에 로컬 ComfyUI 연결하기

Mac에서 Nodeloom 서버와 ComfyUI를 함께 실행하면 설치한 영상 모델로 릴스를 만들 수 있습니다. Nodeloom은 로컬 모델을 설치하거나 내려받지 않습니다.

## 워크플로 준비

1. ComfyUI에서 동영상 한 장면과 얼굴 사진, 전신 사진, 지시문을 입력받는 워크플로를 준비하세요. 출력은 **Save Video** 노드로 MP4 한 개를 저장하세요.
2. 샘플 파일로 먼저 실행해 동영상이 ComfyUI의 `output`에 저장되는지 확인하세요. 워크플로와 사용자 지정 노드에 외부 API 호출이나 파일 전송이 있는지도 확인하세요. 로컬 모드는 Nodeloom에서 fal을 호출하지 않습니다. ComfyUI 노드의 외부 통신은 사용자가 관리합니다.
3. 해당 워크플로를 API 형식으로 내보내세요. 노드 ID마다 `class_type`과 `inputs`가 있는 JSON 파일을 사용합니다.
4. 파일에서 다음 입력값을 바꾸세요. 각 기호는 해당 `inputs` 항목의 값 전체여야 합니다. 노드 간 연결은 그대로 두세요.

| 입력값           | 실행 시 전달하는 자료               |
| ---------------- | ----------------------------------- |
| `"{{video}}"`    | 선택한 구간의 소리 없는 MP4 파일명  |
| `"{{face}}"`     | 얼굴 JPEG 파일명                    |
| `"{{body}}"`     | 전신 JPEG 파일명                    |
| `"{{prompt}}"`   | 검토 화면의 지시문                  |
| `"{{duration}}"` | 선택 사항. 정수 초 단위의 구간 길이 |

예를 들어 **Load Image** 노드 두 개의 `inputs.image`에 각각 `"{{face}}"`와 `"{{body}}"`를 입력합니다. **Load Video** 노드의 `inputs.file`에는 `"{{video}}"`를, 긍정 프롬프트 노드의 `inputs.text`에는 `"{{prompt}}"`를 입력합니다.

5. 원하는 모드별로 워크플로를 저장하세요. 파일당 최대 1 MiB까지 지원합니다. 동작 적용은 `motion.json`, 인물 교체는 `replace.json`, 연출 참고는 `style.json`입니다. 각 모드에 맞는 모델과 노드 구성을 직접 선택하세요.

## Nodeloom 연결

프로젝트의 `.env`에 워크플로 폴더의 절대 경로와 ComfyUI 주소를 설정하세요. 아래 예시의 경로는 실제 폴더 경로로 바꾸세요.

```dotenv
NODELOOM_COMFY_WORKFLOWS=/Users/me/ComfyUI/reels
NODELOOM_COMFY_URL=http://127.0.0.1:8188
```

주소를 생략하면 `http://127.0.0.1:8188`을 사용합니다. HTTP 주소의 호스트는 `127.0.0.1`, `localhost` 또는 `[::1]`이어야 합니다. Docker의 루프백은 컨테이너 내부를 가리킵니다. Mac에서 실행하는 ComfyUI에 연결하려면 Nodeloom도 Mac에서 직접 실행하세요.

워크플로나 환경 변수를 변경한 뒤에는 Nodeloom 서버를 다시 시작하세요. 릴스 스튜디오에서 로컬 엔진을 고르고 해당 모드가 표시되는지 확인하세요. 서버 시작 시에는 파일 형식과 필수 기호만 검사합니다. 모델과 노드의 호환성은 실제로 실행해야 알 수 있습니다.

승인하면 Nodeloom이 [ComfyUI 서버 API](https://docs.comfy.org/development/comfyui-server/comms_routes)를 통해 입력 파일을 보내고 작업을 접수합니다. 작업 기록에 저장된 첫 번째 출력 MP4를 가져옵니다. 작업을 조회할 때까지 ComfyUI의 기록과 결과를 유지하세요. 입력과 결과 파일은 ComfyUI에도 남으므로 보관할 필요가 없으면 해당 앱에서 정리하세요.
