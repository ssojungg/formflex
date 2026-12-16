-- 비로그인 응답 허용 (운영 DB에 한 번 실행)
-- 기존: Answer.userId NOT NULL + User FK → 프론트가 비로그인 응답을 userId 0으로 보내면 FK 위반으로 500
-- 변경: 비회원은 userId NULL, 제출 단위를 묶는 submissionId(UUID)로 응답자를 구분
BEGIN;
ALTER TABLE "Answer" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "Answer" ADD COLUMN IF NOT EXISTS "submissionId" VARCHAR(36);
COMMIT;
