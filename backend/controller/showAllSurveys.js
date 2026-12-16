const { performance } = require('perf_hooks');
const { sequelize } = require('../models');
const { respondentKeySql } = require('../utils/respondent');

// 대시보드(커뮤니티) 설문 목록 + 제목 검색: GET /api/surveys/:id/all?page=&limit=&title=&attendCount|deadline|oldest
//
// 예전에는 요청마다 설문 전부(테스트 DB 4,600개)와 모든 설문의 참여자 수를 읽은 뒤
// JavaScript로 제목을 거르고 정렬해서 18개만 잘라 보냈다 (DB 왕복 3~4번). 설문이 늘수록 느려지는 구조였다.
// 지금은 쿼리 1번(DB 왕복 1번)으로 DB가 제목으로 거르고(LIKE) 정렬해서 한 쪽(기본 18개)만 돌려준다.
// 참여자 수와 "내가 응답했는지"도 그 쪽의 설문만 센다. (응답 많은 순일 때만 모든 설문의 참여자 수를 DB 안에서 센다)
// 서버(Lambda)와 DB 사이 왕복이 1번에 약 65ms라, 쿼리를 나누지 않고 한 번에 보내는 것이 중요하다.

const DEFAULT_LIMIT = 18;
const MAX_LIMIT = 100; // 한 번에 너무 많이 가져가지 못하게
const MAX_PAGE = 100000;
const MAX_TITLE_LENGTH = 100; // 제목은 50자까지라, 이보다 긴 검색어로 찾을 설문은 없다

// 같은 정렬 값끼리는 id로 순서를 고정한다 → 쪽을 넘겨도 설문이 겹치거나 빠지지 않는다
const ORDER_BY = {
  latest: 's."createdAt" DESC, s.id DESC',
  oldest: 's."createdAt" ASC, s.id ASC',
  deadline: 's.deadline ASC NULLS LAST, s.id ASC', // 마감일 없는 설문은 맨 뒤
  attendCount: 'COALESCE(c.cnt, 0) DESC, s."createdAt" DESC, s.id DESC',
};

// 화면은 ?attendCount=true / ?deadline=true / ?oldest=true 로 정렬을 고른다 (아무것도 없으면 최신순)
const sortOf = (query) => ['attendCount', 'deadline', 'oldest'].find((key) => key in query) || 'latest';

const toInt = (value, fallback, min, max) => {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) ? Math.min(Math.max(n, min), max) : fallback;
};

// 검색어 속 % _ ! 를 글자 그대로 찾도록 ! 를 붙인다 (LIKE ... ESCAPE '!')
const likePattern = (text) => `%${text.replace(/[!%_]/g, '!$&')}%`;
const titleFilter = (title) => (title ? ` AND s.title LIKE :pattern ESCAPE '!'` : '');

// 응답 많은 순일 때만 붙는다: 설문마다 참여자 수 (지운 질문·응답은 빼고, 회원은 userId·비회원은 제출 번호로 센다)
const ATTEND_COUNT_JOIN = `
  LEFT JOIN (
    SELECT q."surveyId", COUNT(DISTINCT ${respondentKeySql('a')}) AS cnt
    FROM "Answer" a
    JOIN "Question" q ON q.id = a."questionId" AND q."deletedAt" IS NULL
    WHERE a."deletedAt" IS NULL
    GROUP BY q."surveyId"
  ) c ON c."surveyId" = s.id`;

// 한 쪽의 설문 + 조건에 맞는 전체 개수 + 그 설문들의 참여자 수·응답 여부를 쿼리 1번으로 가져온다
//   page : 조건에 맞는 설문을 정렬해서 한 쪽만 자른다. COUNT(*) OVER () = 자르기 전 전체 개수, rn = 정렬 순서
//   stats: 그 쪽 설문들만 참여자 수(회원은 userId·비회원은 제출 번호)와 이 사람이 응답했는지 센다 (지운 질문·응답은 뺀다)
const findPage = ({ sort, title, limit, offset, userId }) =>
  sequelize.query(
    `WITH page AS (
       SELECT s.id, s."userId", s.title, s.open, s."mainImageUrl", s."createdAt", s."updatedAt", s.deadline,
              COUNT(*) OVER () AS "totalCount",
              ROW_NUMBER() OVER (ORDER BY ${ORDER_BY[sort]}) AS rn
       FROM "Survey" s${sort === 'attendCount' ? ATTEND_COUNT_JOIN : ''}
       WHERE s."deletedAt" IS NULL${titleFilter(title)}
       ORDER BY rn
       LIMIT :limit OFFSET :offset
     ),
     stats AS (
       SELECT q."surveyId", COUNT(DISTINCT ${respondentKeySql('a')}) AS cnt, BOOL_OR(a."userId" = :userId) AS attended
       FROM "Answer" a
       JOIN "Question" q ON q.id = a."questionId" AND q."deletedAt" IS NULL
       WHERE a."deletedAt" IS NULL AND q."surveyId" IN (SELECT id FROM page)
       GROUP BY q."surveyId"
     )
     SELECT p.*, COALESCE(st.cnt, 0) AS "attendCount", COALESCE(st.attended, false) AS "isAttended"
     FROM page p
     LEFT JOIN stats st ON st."surveyId" = p.id
     ORDER BY p.rn`,
    {
      replacements: { pattern: title ? likePattern(title) : null, limit, offset, userId },
      type: sequelize.QueryTypes.SELECT,
    },
  );

// 끝보다 뒤 쪽을 달라고 해서 page 가 비었을 때만 쓴다 (쪽 수를 알려 주려고)
const countSurveys = async (title) => {
  const [row] = await sequelize.query(
    `SELECT COUNT(*) AS total FROM "Survey" s WHERE s."deletedAt" IS NULL${titleFilter(title)}`,
    { replacements: { pattern: title ? likePattern(title) : null }, type: sequelize.QueryTypes.SELECT },
  );
  return Number(row.total);
};

const showAllSurveys = async (req, res) => {
  const start = performance.now();

  try {
    const sort = sortOf(req.query);
    const title = typeof req.query.title === 'string' ? req.query.title : '';
    const limit = toInt(req.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
    const page = toInt(req.query.page, 1, 1, MAX_PAGE);
    // handler.js(actAs)가 주소의 번호를 로그인한 사람 번호로 바꿔 둔다 (로그인 안 했으면 0 → 응답함 표시 없음)
    const userId = toInt(req.params.id, 0, 0, Number.MAX_SAFE_INTEGER);

    if (title.length > MAX_TITLE_LENGTH) {
      return res.status(208).json({ message: '검색된 설문지가 없습니다' });
    }

    const rows = await findPage({ sort, title, limit, offset: (page - 1) * limit, userId });
    let total = rows.length ? Number(rows[0].totalCount) : 0;
    if (!rows.length && page > 1) total = await countSurveys(title);

    if (total === 0) {
      // 예전과 같은 응답: 설문이 하나도 없으면 204, 검색 결과가 없으면 208
      return title
        ? res.status(208).json({ message: '검색된 설문지가 없습니다' })
        : res.status(204).json({ message: '작성된 설문지가 없습니다' });
    }

    const surveys = rows.map((row) => ({
      surveyId: row.id,
      ownerId: row.userId,
      title: row.title,
      open: row.open,
      mainImageUrl: row.mainImageUrl || null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      deadline: row.deadline,
      isAttended: row.isAttended === true,
      attendCount: Number(row.attendCount),
    }));

    // 검색어는 남기지 않는다 (있었는지만)
    console.log(
      `[SURVEY_LIST] sort=${sort} search=${title ? 'yes' : 'no'} page=${page} limit=${limit} ` +
        `rows=${surveys.length} total=${total} ms=${(performance.now() - start).toFixed(1)}`,
    );

    // 응답 모양은 예전과 같다: 검색 안 함 → surveys, 검색 → sortedList
    return res.status(200).json({
      [title ? 'sortedList' : 'surveys']: surveys,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.log(error);
    return res.status(500).json({ message: '데이터를 불러오는데 실패했습니다' });
  }
};

module.exports = { showAllSurveys };
