## ADDED Requirements

### Requirement: 로컬 Docker 실행
앱은 Docker Compose로 실행해도 Mac의 로컬 주소에서 기존 작업공간과 이미지에 접근할 수 있어야 한다 (SHALL).

#### Scenario: 컨테이너 시작
- **WHEN** Docker Desktop에서 Compose로 서비스를 시작한다
- **THEN** 기본 주소 127.0.0.1의 4173 포트에서 웹 앱과 API가 응답하고 기존 로컬 요청 검사도 유지된다

#### Scenario: 컨테이너 재생성
- **WHEN** 같은 데이터 폴더로 컨테이너를 다시 만든다
- **THEN** 저장한 작업공간과 이미지 파일이 그대로 열린다
