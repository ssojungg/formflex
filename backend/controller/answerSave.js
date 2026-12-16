const { sequelize, Survey, Question, Answer, Choice } = require('../models');
const { randomUUID } = require('crypto');
const { normalizeUserId } = require('../utils/respondent');
const { actingUserId } = require('../utils/auth');
const { triggerReportIfReached } = require('../service/reportTrigger');

// 검증에 실패하면 상태 코드와 메시지를 담아 던진다 (아래 catch 에서 그대로 응답)
class AnswerError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const isObjective = (questionData, question) =>
  (questionData.type === 'CHECKBOX' && Array.isArray(question.objContent)) ||
  questionData.type == 'DROPDOWN' ||
  questionData.type == 'MULTIPLE_CHOICE';

/**
 * 요청을 검증하고 "저장할 Answer 행"과 "선택지별 count 증가량"을 만든다. DB에 접근하지 않는다.
 * 검사 순서와 메시지는 예전(문항마다 바로 INSERT 하던) 코드와 같다.
 * 예전엔 검증 도중 실패하면 이미 INSERT 한 것을 롤백했는데, 지금은 다 검증한 뒤에 한 번에 쓰므로 결과는 같다.
 */
const buildRows = ({ questions, surveyId, userId, submissionId, questionMap, choiceMap, existingAnswers }) => {
  // 이 회원이 전에 고른 선택지 (같은 선택지를 다시 보내면 저장하지 않는다)
  const existingSet = new Set(existingAnswers.filter((a) => a.objContent).map((a) => `${a.questionId}_${a.objContent}`));
  const rows = [];
  const increments = new Map(); // choiceId → 증가량

  const addObjective = (questionId, choiceId) => {
    rows.push({ questionId, userId, submissionId, objContent: choiceId, subContent: null });
    increments.set(choiceId, (increments.get(choiceId) || 0) + 1);
  };

  for (const question of questions) {
    const questionData = questionMap.get(question.questionId);
    if (!questionData) throw new AnswerError(400, `Question with Id ${question.questionId} not found`);
    if (questionData.surveyId != surveyId) throw new AnswerError(404, '설문에 해당 질문이 없습니다.');

    if (isObjective(questionData, question)) {
      for (const objContentItem of question.objContent) {
        const option = choiceMap.get(objContentItem);
        if (!option) throw new AnswerError(400, `Choice with Id ${objContentItem} not found`);
        if (option.questionId != question.questionId) throw new AnswerError(404, '질문에 해당 선택지가 없습니다.');

        const alreadyAnswered = existingSet.has(`${question.questionId}_${objContentItem}`);
        if (questionData.type === 'CHECKBOX') {
          // 체크박스는 여러 개 선택 가능
          if (!alreadyAnswered) addObjective(question.questionId, objContentItem);
          continue;
        }
        // 객관식(MULTIPLE_CHOICE) / 드롭다운은 하나만
        if (question.objContent.length > 1) throw new AnswerError(409, '하나만 선택해주세요.');
        if (!alreadyAnswered) addObjective(question.questionId, question.objContent[0]);
      }
    } else {
      // 주관식
      const subContent = question.subContent || null;
      const alreadyAnswered = existingAnswers.find((a) => a.questionId === question.questionId && a.subContent === subContent);
      if (!alreadyAnswered) rows.push({ questionId: question.questionId, userId, submissionId, subContent, objContent: null });
    }
  }
  return { rows, increments };
};

/**
 * POST /api/surveys/:id — 설문 응답 저장
 *
 * 예전: 트랜잭션 연결 하나로 조회 3번을 줄 세워 하고, 문항·선택지마다 INSERT 와 count UPDATE 를 하나씩 기다렸다.
 *       문항 5개 설문이면 DB 왕복이 약 17번 (Lambda 서울 ↔ DB 싱가포르 한 번에 약 60ms → 저장에만 약 1초).
 * 지금: ① 필요한 조회 4개를 동시에 보내고 ② 메모리에서 검증한 뒤 ③ INSERT 한 번 + count UPDATE 한 번으로 묶어 쓴다.
 *       DB 왕복 약 5번 (BEGIN, INSERT, UPDATE, COMMIT + 동시 조회 1번).
 */
const createAnswer = async (req, res) => {
  const startedAt = Date.now();
  const surveyId = req.params.id;
  let t;
  try {
    const { questions } = req.body;
    // 회원인지는 쿠키로 정한다 (본문의 userId 는 믿지 않는다). 비회원은 null 로 저장하고,
    // 이번 제출을 묶는 submissionId 로 응답자를 구분한다.
    const userId = normalizeUserId(actingUserId(req, req.body.userId));
    const submissionId = randomUUID();
    const questionIds = questions.map((q) => q.questionId);
    const allObjIds = questions.flatMap((q) => q.objContent || []);

    // ① 조회 4개를 서로 다른 연결로 동시에 (왕복 1번 시간)
    const [survey, questionDatas, choices, existingAnswers] = await Promise.all([
      Survey.findByPk(surveyId, {
        attributes: ['id', 'emailReportEnabled', 'emailReportSent', 'emailReportThreshold', 'reportEmail'],
      }),
      Question.findAll({ where: { id: questionIds }, attributes: ['id', 'surveyId', 'type'] }),
      Choice.findAll({ where: { id: allObjIds }, attributes: ['id', 'questionId'] }),
      // 비회원은 이전 제출과 구분할 방법이 없으므로 중복 검사를 하지 않는다.
      userId
        ? Answer.findAll({ where: { questionId: questionIds, userId }, attributes: ['questionId', 'objContent', 'subContent'] })
        : [],
    ]);
    if (!survey) {
      return res.status(400).json({ message: '설문이 존재하지 않습니다.' });
    }

    // ② 메모리에서 검증 + 저장할 행 만들기
    const { rows, increments } = buildRows({
      questions,
      surveyId,
      userId,
      submissionId,
      questionMap: new Map(questionDatas.map((q) => [q.id, q])),
      choiceMap: new Map(choices.map((c) => [c.id, c])),
      existingAnswers,
    });

    // ③ 한 번에 쓰기. 저장할 게 없으면(전부 이미 낸 답) 트랜잭션도 열지 않는다.
    if (rows.length) {
      // bulkCreate 는 "검증 → createdAt 채우기" 순서다 (create() 는 반대).
      // 모델이 createdAt 을 allowNull:false 로 직접 선언하고 있어서, 미리 넣어 두지 않으면 모든 행이 검증에서 떨어진다.
      const now = new Date();
      for (const row of rows) {
        row.createdAt = now;
        row.updatedAt = now;
      }
      t = await sequelize.transaction();
      await Answer.bulkCreate(rows, { transaction: t, validate: true });
      // 증가량이 같은 선택지끼리 UPDATE 한 번 (보통 전부 +1 이라 한 번이면 끝)
      const idsByAmount = new Map();
      for (const [choiceId, by] of increments) idsByAmount.set(by, [...(idsByAmount.get(by) || []), choiceId]);
      for (const [by, ids] of idsByAmount) {
        await Choice.increment('count', { by, where: { id: ids }, transaction: t });
      }
      await t.commit();
      t = null;
    }
    const savedAt = Date.now();

    // try/catch로 감싼 이유 : 리포트 예약/발송이 실패하더라도 이미 응답 저장은 완료됐으니까 응답자한테 에러를 보여주면 안됨
    try {
      // ①에서 읽어 둔 설문 설정을 넘겨서 다시 조회하지 않는다 (리포트를 안 켠 설문은 추가 쿼리 0번)
      const report = await triggerReportIfReached(surveyId, survey);
      if (report) {
        console.log(`[ANSWER_TIMING] ${JSON.stringify({ surveyId: Number(surveyId), mode: report.mode, save: savedAt - startedAt, report: report.ms, total: Date.now() - startedAt })}`);
      }
    } catch (emailError) {
      console.error('[EMAIL_REPORT] 발송 실패 surveyId=%s', surveyId);
      console.error('[EMAIL_REPORT] 에러 메시지:', emailError.message);
      console.error('[EMAIL_REPORT] 에러 코드:', emailError.code);
      console.error('[EMAIL_REPORT] 스택:', emailError.stack);
    }
    res.status(201).json({ message: '저장되었습니다.' });
  } catch (caught) {
    if (t) await t.rollback();
    // bulkCreate 의 검증 실패는 메시지가 빈 AggregateError 로 감싸져 온다.
    // 예전 create() 와 같은 메시지("string violation: ...")를 주려고 첫 번째 원본 에러를 꺼낸다.
    const error = caught?.name === 'AggregateError' && caught.errors?.[0]?.errors ? caught.errors[0].errors : caught;
    if (error instanceof AnswerError) {
      return res.status(error.status).json({ message: error.message });
    }
    res
      .status(500)
      .json({ message: '저장을 실패하였습니다. : ' + error.message });
  }
};

module.exports = { createAnswer };
