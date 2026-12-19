# Proposal

## Why

검토에서 선택하지 않은 단계의 실행, 저장 충돌, 결과 유실 및 잘못된 광고 참조를 재현했다. 구독 서버와 직접 실행의 차이 때문에 기존 테스트가 일부 경로를 놓쳤다.

## What Changes

승인·선택·재시도를 실제 실행과 연결하고 작업공간과 이력을 보존한다. 이미지 교체, 복원, 광고 재사용과 편집기를 같은 재현 조건으로 검사한다.

## Capabilities

### New Capabilities

없음.

### Modified Capabilities

- `local-runtime` 실행 대기열, 모델 유효성, 문서 저장과 응답 조회
- `generation-canvas` 업로드, 되돌리기, 복원과 프롬프트
- `influencer-campaigns` 사진과 촬영 지시의 출처

## Impact

기존 로컬 DB의 양쪽 문서를 보존한다. 브라우저, 서버, 브리지, 공유 그래프와 검증 모델을 변경하며 외부 서비스에 배포하지 않는다.
