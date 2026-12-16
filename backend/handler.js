'use strict';

require('dotenv').config();

const {
  signup,
  login,
  isEmailRepeated,
  logout,
  updateProfile,
  getMyInfo,
} = require('./controller/UserController');
const {
  createSurveyWithQuestionsAndChoices,
} = require('./controller/surveyCreate');
const {
  ModifySurveyWithQuestionsAndChoices,
} = require('./controller/surveyModify');
const { getUserSurveys } = require('./controller/formAllUser');
const { getSurveyById } = require('./controller/surveyContentRead');
const { surveyAnswered } = require('./controller/surveyAnswered');
const { surveyResult } = require('./controller/surveyResult');
const { showAllSurveys } = require('./controller/showAllSurveys');
const { deleteSurveyAndRelatedData } = require('./controller/surveyDelete');
const { createAnswer } = require('./controller/answerSave');
const { getUrl } = require('./controller/getSurveyUrl');
const {
  sendSurveyEmailWithSurveyId,
  sendReportEmail,
} = require('./controller/urlShare');
const { getAnswerByuserId } = require('./controller/answerReadByuserId');
const { getResultsByResponses } = require('./controller/getResultsByRes');
const {
  generatePresignedUploadUrl,
  getFileFromS3,
  deleteFileFromS3,
} = require('./controller/imageUpload');
const { generateChoices, generateSummary } = require('./controller/gemini');
const { createImageUploadUrl, redirectToImage } = require('./controller/images');

const { Question, Answer, Choice, Survey } = require('./models');
const { readTokenFromEvent, verifyUserToken } = require('./utils/auth');
const { sequelize } = require('./models');
const Excel = require('exceljs');
//const { Models } = require('openai/resources/models.mjs');

let isDbConnected = false;

// 화면 주소 목록. 로그인 쿠키를 쓰므로 "아무 사이트나 허용"하면 안 된다.
// (운영·개발·테스트 API 는 API Gateway 의 CORS 설정이 이 헤더를 덮어쓰지만, 화면은 Vercel 을 거쳐 같은 주소로 부르므로 CORS 가 필요 없다)
// 기본값 첫 번째가 지금 실제 운영 화면 주소(Vercel 기본 주소)다. formflex.site 는 2026-12-09 기준 DNS 가 없어서 접속이 안 되지만,
// 도메인을 다시 연결할 때를 위해 남겨 둔다. 주소가 바뀌면 Lambda 환경변수 CORS_ORIGINS 로 덮어쓴다 (쉼표로 여러 개).
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS || 'https://formflex-liard.vercel.app,https://formflex.site,https://www.formflex.site')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

// dev Lambda(formflex-dev)는 PR 미리보기 화면도 받는다. 미리보기 주소는 브랜치·배포마다 바뀌어서 목록 대신 모양으로 확인한다
// (formflex-git-<브랜치>-ssojunggs-projects.vercel.app, formflex-<배포ID>-ssojunggs-projects.vercel.app). 운영은 위 목록과 정확히 같은 주소만.
const PREVIEW_ORIGIN = /^https:\/\/formflex-[a-z0-9-]+-ssojunggs-projects\.vercel\.app$/;
const ALLOW_PREVIEW_ORIGINS = process.env.AWS_LAMBDA_FUNCTION_NAME === 'formflex-dev';
const isAllowedOrigin = (origin) =>
  ALLOWED_ORIGINS.includes(origin) || (ALLOW_PREVIEW_ORIGINS && PREVIEW_ORIGIN.test(origin));

const getOrigin = (event) => event.headers?.origin || event.headers?.Origin;

function getCorsHeaders(event) {
  const origin = getOrigin(event);
  const headers = {
    'Access-Control-Allow-Methods': 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Accept,X-Requested-With',
    Vary: 'Origin',
  };
  if (origin && isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

const jsonResponse = (statusCode, body, corsHeaders) => ({
  statusCode,
  headers: corsHeaders,
  body: JSON.stringify(body),
});

// 다른 사이트가 사용자 브라우저로 몰래 보내는 요청(CSRF) 막기: 데이터를 바꾸는 요청은 우리 화면에서 온 것만 받는다.
// SameSite=Lax 쿠키가 1차로 막고, 이건 2차 방어. Origin 이 없는 요청(서버·k6·curl)은 브라우저가 아니라서 통과.
const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const isForeignOrigin = (method, event) => {
  const origin = getOrigin(event);
  return STATE_CHANGING.has(method) && origin !== undefined && !isAllowedOrigin(origin);
};

// 라우트마다 누가 부를 수 있는지 (auth):
//   public   누구나
//   optional 누구나. 로그인했으면 req.user 에 그 사람 (비회원 응답 등)
//   user     로그인한 사람만
//   self     로그인한 본인만 — 주소의 사용자 번호(selfParam, 기본 id)가 쿠키의 사람과 같아야 한다
//   owner    설문을 만든 사람만 — 주소의 설문 번호(id)로 설문 주인을 확인한다
// actAs: 주소의 사용자 번호를 무시하고 로그인한 사람 번호(비회원이면 0)로 바꿔 넣는다.
const AUTH_LEVELS = new Set(['public', 'optional', 'user', 'self', 'owner']);

const deny = (statusCode, message, code) => ({ statusCode, body: { message, code } });

async function authorize(route, req, event) {
  if (route.auth === 'public') return null;
  const userId = verifyUserToken(readTokenFromEvent(event));
  req.user = userId ? { id: userId } : null;
  if (route.actAs) req.params[route.actAs] = String(userId || 0);
  if (route.auth === 'optional') return null;
  if (!userId) return deny(401, '로그인이 필요합니다.', 'AUTH_REQUIRED');

  if (route.auth === 'self') {
    if (Number(req.params[route.selfParam || 'id']) !== userId) {
      return deny(403, '다른 계정으로 로그인되어 있어요. 다시 로그인해 주세요.', 'AUTH_MISMATCH');
    }
  } else if (route.auth === 'owner') {
    const surveyId = Number(req.params.id);
    const survey = Number.isInteger(surveyId) && surveyId > 0
      ? await Survey.findByPk(surveyId, { attributes: ['id', 'userId'] })
      : null;
    if (!survey) return deny(404, '설문을 찾을 수 없습니다.', 'NOT_FOUND');
    if (survey.userId !== userId) return deny(403, '내가 만든 설문만 할 수 있어요.', 'NOT_OWNER');
  }
  return null;
}

function matchPath(pattern, path) {
  const paramNames = [];
  const regexStr =
    '^' +
    pattern.replace(/:(\w+)/g, (_, name) => {
      paramNames.push(name);
      return '([^/]+)';
    }) +
    '$';
  const regex = new RegExp(regexStr);
  const match = regex.exec(path);

  if (!match) {
    return null;
  }

  const params = {};
  paramNames.forEach((name, i) => {
    params[name] = decodeURIComponent(match[i + 1]);
  });
  return params;
}

//Lambda event -> Express 스타일 req 변환
function createReq(event, pathParams) {
  let body = {};
  if (event.body) {
    try {
      body = JSON.parse(event.body);
    } catch (e) {
      body = event.body;
    }
  }
  return {
    body,
    params: pathParams || {},
    query: event.queryStringParameters || {},
    headers: event.headers || {},
  };
}
//컨트롤러 호출 -> lambda 응답 변환
function callController(controllerFn, req, corsHeaders) {
  return new Promise((resolve) => {
    const res = {
      _statusCode: 200,
      _cookies: [],
      status(code) {
        this._statusCode = code;
        return this;
      },
      // Set-Cookie (HTTP API payload 2.0 은 응답의 cookies 배열로 보낸다)
      setCookie(cookie) {
        this._cookies.push(cookie);
        return this;
      },
      json(data) {
        resolve({
          statusCode: this._statusCode,
          headers: corsHeaders,
          body: typeof data === 'string' ? data : JSON.stringify(data),
          ...(this._cookies.length ? { cookies: this._cookies } : {}),
        });
      },
      // 다른 주소로 넘겨주기 (사진 보기: 잠깐 쓸 수 있는 S3 주소로)
      redirect(location, cacheControl) {
        resolve({
          statusCode: 302,
          headers: { ...corsHeaders, Location: location, ...(cacheControl ? { 'Cache-Control': cacheControl } : {}) },
          body: '',
        });
      },
      download() {
        resolve({
          statusCode: 501,
          headers: corsHeaders,
          body: JSON.stringify({ message: '파일 다운로드가 안됩니다' }),
        });
      },
    };

    Promise.resolve(controllerFn(req, res)).catch((err) => {
      resolve({
        statusCode: 500,
        headers: corsHeaders,
        body: JSON.stringify({
          message: '인터넷 서버 오류',
          error: err.message,
        }),
      });
    });
  });
}

// 엑셀 다운도르 헨들러
async function handleExcelDownload(req, corsHeaders) {
  const surveyId = req.params.id;
  const workbook = new Excel.Workbook();
  const worksheet = workbook.addWorksheet('설문 응답');
  try {
    const questions = await Question.findAll({ where: { surveyId } });
    if (!questions.length) {
      return {
        statusCode: 404,
        headers: corsHeaders,
        body: JSON.stringify({
          message: '설문지를 찾을 수 없거나 설문지가 없습니다',
        }),
      };
    }
    const header = ['익명 ID', ...questions.map((q) => q.content)];
    worksheet.addRow(header);
    worksheet.columns = [
      { width: 10 },
      ...header.slice(1).map(() => ({ width: 45 })),
    ];

    const questionIds = questions.map((q) => q.id);

    const answers = await Answer.findAll({
      where: { questionId: questionIds },
    });

    const choiceIds = [
      ...new Set(answers.filter((a) => a.objContent).map((a) => a.objContent)),
    ];
    const choices = choiceIds.length
      ? await Choice.findAll({ where: { id: choiceIds } })
      : [];
    const choiceMap = new Map(choices.map((c) => [c.id, c.option]));

    const userData = {};
    for (const answer of answers) {
      const uid = answer.userId;
      if (!userData[uid]) userData[uid] = {};
      if (!userData[uid][answer.questionId])
        userData[uid][answer.questionId] = [];

      if (answer.objContent) {
        userData[uid][answer.questionId].push(
          choiceMap.get(answer.objContent) || 'N/A',
        );
      } else {
        userData[uid][answer.questionId].push(answer.subContent || 'N/A');
      }
    }

    Object.keys(userData).forEach((userId) => {
      const row = [userId];
      questions.forEach((q) => {
        const cellData = userData[userId][q.id];
        row.push(cellData ? cellData.join(', ') : 'N/A');
      });
      worksheet.addRow(row);
    });

    const buffer = await workbook.xlsx.writeBuffer();
    return {
      statusCode: 200,
      headers: {
        ...corsHeaders,
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename=survey+${surveyId}.xlsx`,
      },
      body: buffer.toString('base64'),
      isBase64Encoded: true,
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: corsHeaders,
      body: JSON.stringify({ message: '엑셀 생성 오류', error: err.message }),
    };
  }
}

//라우트 정의
const routes = [
  //User
  { method: 'POST', path: '/api/users/signup', handler: signup, auth: 'public' },
  { method: 'POST', path: '/api/users/login', handler: login, auth: 'public' },
  { method: 'POST', path: '/api/users/logout', handler: logout, auth: 'public' },
  // 설문 사진: 올리기 주소는 로그인한 사람만, 보기는 누구나 (설문은 공유 링크로 누구나 보므로) — controller/images.js
  { method: 'POST', path: '/api/images/upload-url', handler: createImageUploadUrl, auth: 'user' },
  { method: 'GET', path: '/api/images/:name', handler: redirectToImage, auth: 'public' },
  {
    method: 'POST',
    path: '/api/users/:email/check-email',
    handler: isEmailRepeated,
    auth: 'public',
  },
  // 이름·비밀번호 바꾸기 (로그인한 본인 + 지금 비밀번호 확인)
  { method: 'PATCH', path: '/api/users/:id', handler: updateProfile, auth: 'self' },
  { method: 'GET', path: '/api/users/:id', handler: getMyInfo, auth: 'self' },

  // Gemini
  {
    method: 'POST',
    path: '/api/surveys/gemini/choices',
    handler: generateChoices,
    auth: 'user',
  },
  {
    method: 'POST',
    path: '/api/surveys/gemini/summary',
    handler: generateSummary,
    auth: 'user',
  },

  //survey
  {
    method: 'POST',
    path: '/api/surveys',
    handler: createSurveyWithQuestionsAndChoices,
    auth: 'user',
  },
  {
    method: 'PUT',
    path: '/api/surveys/:id',
    handler: ModifySurveyWithQuestionsAndChoices,
    auth: 'owner',
  },
  {
    method: 'DELETE',
    path: '/api/surveys/:id',
    handler: deleteSurveyAndRelatedData,
    auth: 'owner',
  },
  {
    method: 'GET',
    path: '/api/surveys/:userId/answers/:surveyId',
    handler: getAnswerByuserId,
    auth: 'self',
    selfParam: 'userId',
  },
  // :id = 사용자 번호 (내 설문 / 내가 응답한 설문)
  { method: 'GET', path: '/api/surveys/:id/forms', handler: getUserSurveys, auth: 'self' },
  { method: 'GET', path: '/api/surveys/:id/join', handler: surveyAnswered, auth: 'self' },
  { method: 'GET', path: '/api/surveys/:id/results', handler: surveyResult, auth: 'owner' },
  {
    method: 'GET',
    path: '/api/surveys/:id/all',
    handler: showAllSurveys,
    // 커뮤니티 목록은 누구나. 단 "응답함" 표시는 주소의 번호가 아니라 로그인한 사람 기준 (남의 응답 기록이 안 보이게)
    auth: 'optional',
    actAs: 'id',
  },
  {
    method: 'GET',
    path: '/api/surveys/:id/urls',
    handler: getUrl,
    auth: 'owner',
  },
  {
    method: 'GET',
    path: '/api/surveys/:id/list',
    handler: getResultsByResponses,
    auth: 'owner',
  },
  // 응답 화면용 설문 내용은 링크를 받은 누구나 (주인 메일 등 민감한 값은 안 담음)
  { method: 'GET', path: '/api/surveys/:id', handler: getSurveyById, auth: 'public' },
  // 응답 제출: 비회원도 가능. 회원 여부는 요청 본문의 userId 가 아니라 쿠키로 정한다
  { method: 'POST', path: '/api/surveys/:id', handler: createAnswer, auth: 'optional' },
  {
    method: 'GET',
    path: '/api/surveys/:id/report-upload-url',
    auth: 'owner',
    handler: async (req, res) => {
      try {
        const s3Key = `tmp/reports/${Date.now()}_survey${req.params.id}.pdf`;
        const uploadUrl = await generatePresignedUploadUrl(s3Key);
        res.status(200).json({ uploadUrl, s3Key });
      } catch (error) {
        res.status(500).json({ message: error.message || '서버 오류 발생' });
      }
    },
  },
  {
    method: 'POST',
    path: '/api/surveys/:id/report-email',
    auth: 'owner',
    handler: async (req, res) => {
      const { email, surveyTitle, s3Key } = req.body;
      if (!email)
        return res.status(400).json({ message: 'email 필드가 필요합니다' });
      if (!s3Key)
        return res.status(400).json({ message: 's3Key 필드가 필요합니다' });
      try {
        const pdfBuffer = await getFileFromS3(s3Key);
        const result = await sendReportEmail(email, pdfBuffer, surveyTitle);
        deleteFileFromS3(
          `https://${process.env.AWS_BUCKET}.s3.${process.env.AWS_S3_REGION}.amazonaws.com/${s3Key}`,
        ).catch(() => {});
        res.status(200).json(result);
      } catch (error) {
        res.status(500).json({ message: error.message || '서버 오류 발생' });
      }
    },
  },
  {
    method: 'POST',
    path: '/api/surveys/:id/share',
    auth: 'owner',
    handler: async (req, res) => {
      const surveyId = req.params.id;
      const { emails } = req.body;
      if (!Array.isArray(emails)) {
        return res
          .status(400)
          .json({ message: 'emails 필드가 배열 형식이 아닙니다' });
      }
      try {
        const response = await sendSurveyEmailWithSurveyId(surveyId, emails);
        res.status(200).json(response);
      } catch (error) {
        res.status(500).json({ message: error.message || '서버 오류 발생' });
      }
    },
  },
];

const EXCEL_ROUTE = { auth: 'owner' };

// auth 를 빠뜨린 라우트가 있으면 Lambda 가 아예 뜨지 않게 한다 (실수로 공개되는 것 방지)
for (const route of routes) {
  if (!AUTH_LEVELS.has(route.auth)) {
    throw new Error(`라우트 권한(auth)이 없습니다: ${route.method} ${route.path}`);
  }
}

// 권한 검사 → 컨트롤러 실행. 비밀 키 설정 오류 같은 예외는 500 으로 (메시지는 로그에만)
async function runRoute(route, req, event, corsHeaders, run) {
  try {
    const denied = await authorize(route, req, event);
    if (denied) return jsonResponse(denied.statusCode, denied.body, corsHeaders);
  } catch (error) {
    console.error('[AUTH]', error?.stack || String(error));
    return jsonResponse(500, { message: '서버 오류가 발생했습니다.' }, corsHeaders);
  }
  return run();
}

//메인 lambda핸들러
exports.handler = async (event) => {
  const method = event.requestContext?.http?.method || event.httpMethod;
  const rawPath = event.rawPath || event.path;
  const path = rawPath.replace(/^.*\/formflex-[^/]+/, '');
  const corsHeaders = getCorsHeaders(event);
  //CORS preflight
  if (method === 'OPTIONS') {
    return { statusCode: 200, headers: corsHeaders, body: '' };
  }
  if (isForeignOrigin(method, event)) {
    return jsonResponse(403, { message: '허용되지 않은 출처의 요청입니다.', code: 'BAD_ORIGIN' }, corsHeaders);
  }

  //DB 연결 (clod start시 한번만)
  if (!isDbConnected) {
    await sequelize.authenticate();
    isDbConnected = true;
  }

  //엑셀 다운로드 (별도 처리)
  const excelParams = matchPath('/api/surveys/:id/download', path);
  if (method === 'GET' && excelParams) {
    const req = createReq(event, excelParams);
    return runRoute(EXCEL_ROUTE, req, event, corsHeaders, () => handleExcelDownload(req, corsHeaders));
  }

  //라우트 매칭
  for (const route of routes) {
    if (route.method !== method) continue;
    const params = matchPath(route.path, path);
    if (params) {
      const req = createReq(event, params);
      return runRoute(route, req, event, corsHeaders, () => callController(route.handler, req, corsHeaders));
    }
  }

  //매칭 안되면 404
  return {
    statusCode: 404,
    headers: corsHeaders,
    body: JSON.stringify({
      message: `${method} ${path} 라우트를 찾을 수 없습니다`,
    }),
  };
};
