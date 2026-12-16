// 응답자 1명을 구분하는 키.
// 회원은 userId, 비회원은 제출할 때마다 새로 만드는 submissionId(UUID)로 센다.
// (비회원은 userId가 NULL이라 COUNT(DISTINCT userId)로 세면 0명으로 빠진다)
const respondentKeySql = (alias = '"Answer"') =>
  `COALESCE(${alias}."userId"::text, ${alias}."submissionId")`;

const respondentKeyOf = (answer) => (answer.userId != null ? `u:${answer.userId}` : `g:${answer.submissionId}`);

// 프론트는 비로그인 응답을 userId 0으로 보낸다. 0/빈값은 비회원(null)으로 정규화한다.
const normalizeUserId = (userId) => {
  const id = Number(userId);
  return Number.isInteger(id) && id > 0 ? id : null;
};

module.exports = { respondentKeySql, respondentKeyOf, normalizeUserId };
