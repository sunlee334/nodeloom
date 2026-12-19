## Why
사용자는 ChatGPT 구독으로 이미지를 만들고 텍스트를 작성하며 작업마다 GPT와 추론 강도를 바꾸고 싶다.

## What Changes
- 인터페이스 언어를 한국어 또는 English로 즉시 바꾸고 브라우저별 선택을 유지한다.
- Mac의 Codex 로그인에서 받은 모델과 추론 강도를 설정 및 노드에서 선택한다.
- Docker에서 구독 작업을 로컬 연결 프로그램에 전달한다. API 키로 자동 전환하지 않는다.

## Capabilities
### Modified Capabilities
- `generation-canvas`의 모델 선택, 실행 승인, 결과 복원

## Impact
Mac의 Codex CLI, Docker 네트워크, 편집기와 로컬 기록에 적용한다.
