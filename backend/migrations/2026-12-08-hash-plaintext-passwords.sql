-- 평문으로 남아 있는 비밀번호를 bcrypt 해시로 바꾼다 (운영 DB에서 직접 실행, 선택 사항)
--
-- ⚠ 순서: 반드시 "비밀번호 해시 코드"(utils/password.js, UserController.js)가 운영에 배포된 "뒤"에 실행한다.
--   예전 코드는 입력한 비밀번호를 DB 값과 그대로(===) 비교하므로, 먼저 실행하면 모든 사용자가 로그인을 못 한다.
--
-- 새 코드는 평문 행도 로그인에 성공하면 그 자리에서 해시로 바꿔 저장한다.
-- 이 SQL 은 "오래 로그인하지 않은 사용자"의 평문까지 지우기 위한 것이다.
--
-- pgcrypto 의 crypt(비밀번호, gen_salt('bf', 10)) 는 $2a$10$... 형식의 bcrypt 해시를 만들고,
-- 앱(bcryptjs)이 그대로 검증한다 (2026-12-08 loadtest DB 에서 한글 비밀번호 포함 확인).
-- 한 행에 약 0.05~0.1초가 걸리므로 500행씩 나눠서 바꾼다. 2) 를 "UPDATE 0" 이 나올 때까지 반복한다.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1) 아직 평문인 사용자 수
SELECT count(*) AS plaintext_users
FROM "User"
WHERE password !~ '^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$';

-- 2) 500명씩 해시로 바꾸기 (UPDATE 0 이 나올 때까지 반복)
UPDATE "User"
SET password = crypt(password, gen_salt('bf', 10))
WHERE id IN (
  SELECT id FROM "User"
  WHERE password !~ '^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$'
  ORDER BY id
  LIMIT 500
);

-- 3) 다시 1) 을 실행해서 0 인지 확인
