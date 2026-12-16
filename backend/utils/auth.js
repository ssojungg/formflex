// 로그인 토큰 (회원 보안 2단계)
//
// 로그인에 성공하면 서버가 "출입증"(JWT)을 만들어 httpOnly 쿠키로 준다. 이후 요청마다 브라우저가 쿠키를 자동으로 붙이고,
// 서버는 서명만 확인해서 누구인지 안다. 서버는 아무것도 저장하지 않으므로 Lambda 가 여러 대 떠도 상관없다.
//
// - 토큰 안: sub = 사용자 번호, exp = 만료 시각. JWT_SECRET 으로 서명(HS256). 비밀 키가 없거나 짧으면 실행을 멈춘다.
// - 쿠키: HttpOnly(화면 스크립트가 못 읽음) · Secure(https 만) · SameSite=Lax(다른 사이트에서 보낸 POST 에는 안 붙음).
//   Max-Age 가 없는 "세션 쿠키"라 브라우저를 닫으면 사라진다 (예전 sessionStorage 로그인과 비슷하게). 토큰 자체도 하루 뒤 만료.
// - 쿠키가 화면 주소(운영: formflex-liard.vercel.app)로만 오가도록 Vercel 이 /api 요청을 API Gateway 로 넘겨준다 (frontend/vercel.json).
//   그래서 AWS 주소(execute-api)로 직접 보내는 요청에는 이 쿠키가 아예 안 붙는다.
// - 알아 둘 점: 토큰은 서버에 저장하지 않아서, 만료 전에 하나만 골라 무효로 만들 수는 없다 (로그아웃은 브라우저의 쿠키를 지우는 것).
const jwt = require('jsonwebtoken');

const COOKIE_NAME = 'ff_token';
const USER_TOKEN_TTL_SECONDS = 24 * 60 * 60;
// PDF 리포트: 서버(워커)가 설문 주인 대신 결과 페이지를 여는 동안만 쓰는 짧은 토큰
const REPORT_TOKEN_TTL_SECONDS = 5 * 60;

const getSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET 환경변수가 없거나 32자보다 짧습니다. Lambda 환경변수에 넣어 주세요.');
  }
  return secret;
};

const signUserToken = (userId, ttlSeconds = USER_TOKEN_TTL_SECONDS) =>
  jwt.sign({ sub: String(userId) }, getSecret(), { algorithm: 'HS256', expiresIn: ttlSeconds });

const signReportToken = (ownerId) => signUserToken(ownerId, REPORT_TOKEN_TTL_SECONDS);

// 맞는 토큰이면 사용자 번호, 아니면(없음·위조·만료) null. 비밀 키 설정이 잘못된 경우만 예외를 던진다.
const verifyUserToken = (token) => {
  const secret = getSecret();
  if (!token) return null;
  try {
    const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
    const userId = Number(payload.sub);
    return Number.isInteger(userId) && userId > 0 ? userId : null;
  } catch {
    return null;
  }
};

// API Gateway HTTP API(payload 2.0)는 쿠키를 event.cookies 배열로, 1.0 은 cookie 헤더로 준다.
const readTokenFromEvent = (event) => {
  const parts = Array.isArray(event.cookies)
    ? event.cookies
    : String(event.headers?.cookie || event.headers?.Cookie || '').split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === COOKIE_NAME) return part.slice(eq + 1).trim();
  }
  return null;
};

// 이 요청을 보낸 사람. Lambda(handler.js)는 쿠키로 req.user 를 정한다 (비회원이면 null).
// 로컬 개발용 Express 서버(index.js)에는 이 단계가 없어서(req.user 가 아예 없음) 예전처럼 요청 값을 쓴다.
const actingUserId = (req, legacyUserId) => {
  if (req.user === undefined) return legacyUserId;
  return req.user ? req.user.id : null;
};

const COOKIE_ATTRS = 'Path=/; HttpOnly; Secure; SameSite=Lax';
const loginCookie = (token) => `${COOKIE_NAME}=${token}; ${COOKIE_ATTRS}`;
const logoutCookie = () => `${COOKIE_NAME}=; ${COOKIE_ATTRS}; Max-Age=0`;

module.exports = {
  COOKIE_NAME,
  signUserToken,
  signReportToken,
  verifyUserToken,
  readTokenFromEvent,
  actingUserId,
  loginCookie,
  logoutCookie,
};
