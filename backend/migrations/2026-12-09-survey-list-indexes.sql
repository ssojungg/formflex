-- 응답자 수 세기를 빠르게 하는 인덱스 2개 (운영 DB에 한 번 실행, 선택)
-- 기존: "Answer"·"Question" 표에 기본 키 인덱스만 있어서, 설문 몇 개의 응답자 수만 셀 때도 응답 표 전체를 처음부터 훑었다.
--       대시보드 목록(18개씩), 응답 저장 뒤 리포트 목표 확인(설문 1개)이 이 방식이다.
-- 변경: 질문 → 설문 번호, 응답 → 질문 번호로 바로 찾는 인덱스.
--
-- 실행 방법
-- - CONCURRENTLY 는 만드는 동안에도 응답 저장(쓰기)을 막지 않는다. 대신 트랜잭션(BEGIN … COMMIT) 안에서는 실행되지 않으니
--   아래 CREATE 두 줄을 한 줄씩 따로 실행한다. SQL 도구가 자동으로 트랜잭션을 거는 설정이면(자동 커밋 꺼짐) 켜고 실행한다.
-- - 코드 배포 전·후 아무 때나 실행해도 된다. 코드는 인덱스가 있든 없든 똑같이 동작하고, 빨라지기만 한다.
-- - 중간에 실패하면 쓸 수 없는(INVALID) 인덱스가 남을 수 있다. 아래 "확인"에서 false 가 나오면
--   DROP INDEX CONCURRENTLY IF EXISTS "그 이름"; 을 실행한 뒤 다시 만든다.
-- - 되돌리기: DROP INDEX CONCURRENTLY IF EXISTS "Answer_questionId_idx"; 그리고 DROP INDEX CONCURRENTLY IF EXISTS "Question_surveyId_idx";

CREATE INDEX CONCURRENTLY IF NOT EXISTS "Question_surveyId_idx" ON "Question" ("surveyId");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "Answer_questionId_idx" ON "Answer" ("questionId");

-- 확인: 두 줄이 나오고 indisvalid 가 둘 다 true 여야 한다.
-- SELECT c.relname, i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
--  WHERE c.relname IN ('Question_surveyId_idx', 'Answer_questionId_idx');
