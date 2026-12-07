# dripcoffee

디스코드 서버 **가입 면접 봇**이에요. (discord.js v14 + TypeScript + SQLite)

새 멤버가 질문에 답해 지원서를 내면 운영진 채널에 올라가고, 운영진이 **승인/거절** 버튼으로 심사해요. 승인되면 지정한 역할이 자동으로 부여돼요.

## 요구 사항

- Node.js 20 이상
- 디스코드 봇 애플리케이션 ([Developer Portal](https://discord.com/developers/applications))

## 설치 및 실행

```bash
npm install
cp .env.example .env   # BOT_TOKEN, CLIENT_ID (선택: GUILD_ID, DATABASE_PATH) 입력
npm run build
npm run deploy         # 슬래시 명령 등록 (GUILD_ID가 있으면 해당 서버에만 즉시 등록)
npm start
```

| 환경 변수 | 필수 | 설명 |
| --- | --- | --- |
| `BOT_TOKEN` | ✅ | 봇 토큰. 절대 커밋하지 마세요. |
| `CLIENT_ID` | 등록 시 ✅ | 애플리케이션 ID (`npm run deploy`에서 사용) |
| `GUILD_ID` | | 개발용 서버 ID. 비우면 전역 등록(반영까지 시간이 걸릴 수 있어요). |
| `DATABASE_PATH` | | SQLite 파일 경로. 기본값 `./data/interview.db` |

### 봇 초대 권한

- 스코프: `bot`, `applications.commands`
- 권한: 역할 관리(Manage Roles), 채널 보기, 메시지 보내기, 링크 첨부(Embed Links)
- 봇 역할은 **승인 시 부여할 역할보다 위**에 있어야 해요.
- 특권 인텐트는 필요 없어요.

## 사용법

### 운영진 (`/면접설정`, 서버 관리 권한 필요)

| 명령 | 설명 |
| --- | --- |
| `/면접설정 채널 <채널>` | 지원서가 올라갈 심사 채널 지정 |
| `/면접설정 역할 <역할>` | 승인 시 부여할 역할 지정 |
| `/면접설정 질문추가 <내용>` | 질문 추가 (최대 5개, 질문당 45자) |
| `/면접설정 질문삭제 <번호>` | 질문 삭제 |
| `/면접설정 보기` | 현재 설정과 질문 목록 확인 |
| `/면접설정 패널 [안내문]` | 현재 채널에 "지원하기" 버튼 패널 게시 |

심사 버튼(승인/거절)은 **역할 관리** 권한이 있는 멤버만 사용할 수 있어요. 거절 시 사유를 입력하면 지원자에게 DM으로 전달돼요.

### 지원자

`/면접` 명령 또는 패널의 **지원하기** 버튼 → 질문에 답변 → 제출. 결과는 DM으로 안내돼요(DM을 막아 두었다면 생략돼요).
심사 대기 중인 지원서가 있으면 중복 지원할 수 없고, 거절된 뒤에는 다시 지원할 수 있어요.

## 구조

```
src/
  main.ts                    # 클라이언트 생성, 상호작용 라우팅, 전역 오류 처리
  deploy-commands.ts         # 슬래시 명령 등록
  config.ts                  # 환경 변수 로드
  commands/                  # /면접, /면접설정
  interactions/              # 지원 모달, 승인/거절 처리, customId 정의
  db/                        # SQLite 스키마, 저장소
  utils/permissions.ts       # 권한·역할 계층 검증
```
