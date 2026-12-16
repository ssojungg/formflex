// 설문에 저장할 사진 주소 확인 (2026-12-09)
// 비어 있음 / 이 서버의 사진 주소(/api/images/…) / 500자 이하 http(s) 주소(예전에 올린 S3 사진)만 받는다.
// 사진 파일을 글자로 바꾼 값(data URL)은 DB 칸(500자)을 넘어 500 에러가 났으므로, 미리 400 으로 알려 준다.
const MAX_IMAGE_URL_LENGTH = 500;

function imageUrlError(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return '사진 주소 형식이 올바르지 않습니다.';
  if (value.startsWith('data:')) return '사진을 다시 올려 주세요. (사진 파일을 글자로 바꾼 값은 저장할 수 없어요)';
  if (value.length > MAX_IMAGE_URL_LENGTH) return '사진 주소가 너무 깁니다.';
  if (!/^\/api\/images\/[\w.-]+$/.test(value) && !/^https?:\/\/\S+$/.test(value)) {
    return '사진 주소 형식이 올바르지 않습니다.';
  }
  return null;
}

// 설문 표지 사진 + 질문 사진 중 첫 번째 문제 (없으면 null)
function surveyImageError(mainImageUrl, questions) {
  const questionError = Array.isArray(questions)
    ? questions.map((question) => imageUrlError(question?.imageUrl)).find(Boolean)
    : null;
  return imageUrlError(mainImageUrl) || questionError || null;
}

module.exports = { imageUrlError, surveyImageError };
