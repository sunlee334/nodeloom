# Proposal
## Why
작업공간 초기화, 비용 승인과 실제 요청, 이미지 선택, 부분 재실행 및 업로드에서 기존 사용자 데이터를 잃거나 의도와 다른 요청을 전송할 수 있다. 코드 리뷰 nodeloom-5wp의 재현 사례 6개를 해결한다.
## What Changes
- 유효한 빈 응답에서만 작업공간을 초기화하고 이미 있는 문서를 보호한다.
- 승인 대상을 고정하고 편집 시 다시 확인한다. Compare 및 Select의 후속 입력을 검증한다.
- 부분 성공을 보존하고 업로드 완료 시 유효한 대상에만 연결한다.
## Capabilities
### New Capabilities
### Modified Capabilities
- `generation-canvas` 저장, 수동 실행 및 결과 전달에 대한 보호 조건을 추가한다.
## Impact
React 편집기, 실행기, 로컬 API와 SQLite에 저장하는 작업공간 문서, 회귀 테스트와 검증 모델. 기존 문서와 호환하며 외부 호출을 추가하지 않는다.
