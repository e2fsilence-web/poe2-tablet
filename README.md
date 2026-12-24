# POE2 서판 시세 사이트
GitHub 서버가 약 30분마다 로그인 없이 카카오 POE2 거래소를 읽고 GitHub Pages 사이트를 갱신합니다.

## 처음 한 번
1. GitHub에서 공개(Public) 저장소를 만들고 이 폴더 **안의** 파일을 모두 올린다 (`.github` 폴더 포함).
2. Settings → Pages → Source를 **GitHub Actions**로 바꾼다.
3. Actions → **시세 수집** → **Run workflow**. 끝나면 `https://아이디.github.io/저장소이름/` 을 연다.

비밀번호, 쿠키, API 키는 쓰지 않는다. 거래소가 조회를 거절하면 우회하지 않고 이유를 사이트에 표시한다.
