## Why
Nodeloom을 Mac의 Docker Desktop에서 실행하고 사용하던 작업공간을 그대로 연다.

## What Changes
- Docker Compose가 빌드한 웹 앱과 API를 한 컨테이너에서 제공한다.
- 호스트의 로컬 주소와 기존 데이터 경로를 유지한다.

## Capabilities
### Modified Capabilities
- `generation-canvas`에 로컬 컨테이너 실행 방식을 추가한다.

## Impact
서버의 수신 주소 설정, Docker 빌드와 실행, README에 한정한다.
