// 설문 응답 화면 주소 만들기 (2026-12-09)
// 예전에는 설문을 만들 때 https://www.formflex.site/responseform?id=… 를 DB(url 칸)에 저장하고, 공유 메일이 그 값을 그대로 썼다.
// formflex.site 는 DNS 가 없어서 메일 링크가 열리지 않았다. 이제 링크가 필요할 때마다 FRONTEND_URL(실제 화면 주소)로 새로 만든다.
// 그래서 예전에 만든 설문(DB 에 예전 주소가 남아 있는 것)도 메일에는 맞는 링크가 나간다.
// FRONTEND_URL 이 없으면 지금 운영 화면 주소를 쓴다 (handler.js 의 허용 화면 주소 기본값과 같은 주소).
const DEFAULT_FRONTEND_URL = 'https://formflex-liard.vercel.app';

function frontendBaseUrl() {
  return (process.env.FRONTEND_URL || DEFAULT_FRONTEND_URL).trim().replace(/\/+$/, '');
}

function surveyResponseUrl(surveyId) {
  return `${frontendBaseUrl()}/responseform?id=${encodeURIComponent(surveyId)}`;
}

module.exports = { frontendBaseUrl, surveyResponseUrl };
