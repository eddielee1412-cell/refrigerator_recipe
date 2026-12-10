# 냉장고 레시피

냉장고 사진에서 재료를 인식하고 레시피를 추천하는 웹 앱. 1단계(사진 업로드, 재료 인식, 재료 편집), 2단계(레시피 추천), 3단계(닉네임 프로필, 레시피 저장)가 구현되어 있습니다. 프로필과 저장 레시피는 Supabase에 보관됩니다.

## Supabase 설정 (레시피 저장)

1. 프로젝트를 만들고 [마이그레이션 SQL](supabase/migrations/001_profiles_and_recipes.sql)을 실행합니다.
2. Authentication 설정에서 **Anonymous sign-ins**를 켭니다.
3. Authentication의 URL 설정에서 Site URL이 `http://localhost:3000`인지 확인합니다 (메일 링크가 돌아오는 주소).
4. `.env`에 `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`를 넣습니다. secret 키는 넣지 않습니다.

기본 메일 서비스는 Supabase 조직 팀원 주소로만, 시간당 적은 수만 보낼 수 있습니다. 다른 사용자에게 이메일 연결을 제공하려면 SMTP를 따로 설정해야 합니다. 공개 배포 전에는 CAPTCHA 설정을 권장합니다.

## 실행

Node.js 22 이상이 필요합니다. `.env.example`을 참고해 `.env`를 만든 뒤:

```powershell
npm.cmd install
```

```powershell
npm.cmd start
```

브라우저에서 http://localhost:3000 을 엽니다.

## 테스트

```powershell
npm.cmd test
```

## 구조

| 경로 | 역할 |
|---|---|
| `server.js` | 정적 파일 제공, `POST /api/recognize`, `POST /api/recipes` |
| `lib/` | OpenRouter 호출, 응답 정제 |
| `public/` | 화면 (HTML/CSS/JS) |

API 키는 서버에서만 읽습니다. 서버는 기본적으로 이 PC(127.0.0.1)에서만 접속할 수 있습니다.

## 요구사항 문서

[PRD_Step1](PRD_Step1.md) · [PRD_Step2](PRD_Step2.md) · [PRD_Step3](PRD_Step3.md)
