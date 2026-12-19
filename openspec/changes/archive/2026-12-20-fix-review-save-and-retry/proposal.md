# Proposal

## Why

기존 문서 덮어쓰기, 결과 추가 후 저장 실패, 중복 실행, 취소 재시도 실패, 검수용 원본 중복과 첫 개행 누락을 로컬에서 재현했다.

## What Changes

기존 문서의 저장 조건과 실행 계획의 유효성을 확인한다. 취소 실패 뒤 재시도를 허용하고, 검수에서도 원본을 비교하며, 편집기의 첫 빈 줄을 보존한다.

## Capabilities

### New Capabilities

없음.

### Modified Capabilities

- `local-runtime` 문서 저장, 실행 승인 및 취소
- `influencer-campaigns` 검수용 원본 선택과 확인
- `generation-canvas` 문장 시작의 빈 줄

## Impact

브라우저·로컬 서버·공통 그래프와 회귀 검사를 갱신한다. 구버전 탭에서 기존 문서를 저장하려면 최신 버전을 다시 읽어야 한다. 실제 계정과 사용자의 저장 폴더는 검사에 사용하지 않는다.
