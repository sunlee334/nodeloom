# Proposal

## Why
사용자가 여러 레퍼런스를 결합한 이미지를 만든 뒤 특정 결과를 고정하고 여러 버전으로 바꿔 볼 수 있어야 한다.

## What Changes
Mac 로컬 웹 앱에서 11종 노드를 연결하고 시안을 비교한다. 이미지와 편집 상태를 자동으로 보관하며 결과는 직접 내려받는다. 구체적인 사용자 결정은 Nodeloom-Interview.html에 기록했다.

## Capabilities
### New Capabilities
- `generation-canvas` 사용자가 참조 입력부터 생성, 분기, 비교, 확대, 다운로드까지 조립하고 반복한다.

### Modified Capabilities

## Impact
React Flow 편집기, Node.js 서버, SQLite와 로컬 파일, OpenAI 호출, 로컬 확대 모델이 필요하다. 초기 프로젝트이며 기존 데이터를 이전하지 않는다.
