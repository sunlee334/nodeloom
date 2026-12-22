# Proposal

## Why

한글 조합을 확정하는 Enter가 프롬프트에 빈 줄을 추가하거나 노드 이름 편집을 끝낼 수 있다. 편집 명령을 지원하지 않는 브라우저에서는 붙여넣기가 사라지고, 잘못된 가져오기 모드에서는 저장 전에 이미지가 등록된다.

## What Changes

- 조합 중이거나 조합을 끝내는 키로 노드 이름, 줄바꿈, 멘션을 확정하지 않는다.
- 브라우저의 일반 텍스트 편집을 활용해 붙여넣기와 줄바꿈, 실행 취소를 보존한다.
- 단독 가져오기와 준비 후 저장을 구분하고 알 수 없는 모드를 거절한다.
- 내부에서만 쓰는 InputError와 CharacterRef의 공개 표시를 제거한다.

## Capabilities

### New Capabilities

### Modified Capabilities

- `generation-canvas`의 입력 처리와 파일 가져오기 동작을 명확히 한다.

## Impact

캔버스 편집기, POST /api/canvas/import와 관련 브라우저 및 HTTP 테스트에 적용한다. 저장 문서, 이전 실행 기록과 구형 클라이언트의 정상 요청 형식은 유지한다.
