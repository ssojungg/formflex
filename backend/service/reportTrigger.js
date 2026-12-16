const { QueryTypes } = require('sequelize');
const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');
const { sequelize, Survey } = require('../models');
const { respondentKeySql } = require('../utils/respondent');
const { sendPdfReportEmail } = require('../controller/sendPdfReport');

// 설정돼 있으면 PDF 생성을 SQS → 워커 Lambda로 넘기고, 없으면(아직 큐가 없는 환경) 예전처럼 요청 안에서 동기로 만든다.
const PDF_QUEUE_URL = process.env.PDF_QUEUE_URL;

let sqs;
const getSqs = () => {
  if (!sqs) sqs = new SQSClient({});
  return sqs;
};

/**
 * 응답 저장 후 호출. 응답자 수가 목표에 도달했으면 리포트 발송을 "딱 한 번만" 예약한다.
 * @param surveyId
 * @param preloaded 응답 저장 때 이미 읽은 설문(emailReport* 컬럼 포함)이면 다시 조회하지 않는다.
 *        읽은 뒤에 다른 요청이 먼저 발송권을 가져가도 아래 조건부 UPDATE 가 막아 주므로 중복 발송은 없다.
 * @returns {Promise<null | { mode: 'queued' | 'sync', ms: number }>} 예약/발송했으면 방식과 소요 시간
 */
const triggerReportIfReached = async (surveyId, preloaded) => {
  const survey =
    preloaded ||
    (await Survey.findByPk(surveyId, {
      attributes: ['id', 'emailReportEnabled', 'emailReportSent', 'emailReportThreshold', 'reportEmail'],
    }));
  if (!survey || !survey.emailReportEnabled || survey.emailReportSent) return null;

  const [{ cnt }] = await sequelize.query(
    `SELECT COUNT(DISTINCT ${respondentKeySql('a')}) AS cnt
       FROM "Answer" a
       INNER JOIN "Question" q ON a."questionId" = q.id
      WHERE q."surveyId" = :sid AND a."deletedAt" IS NULL`,
    { replacements: { sid: surveyId }, type: QueryTypes.SELECT },
  );
  if (Number(cnt) < survey.emailReportThreshold) return null;

  // 마지막 응답 여러 개가 동시에 들어와도 조건부 UPDATE 를 통과한 한 요청만 발송권을 가진다.
  // (예전: "아직 안 보냄" 확인 → PDF 생성 → sent=true 저장 사이에 다른 요청이 끼어들면 리포트가 중복 발송)
  const [claimed] = await Survey.update(
    { emailReportSent: true },
    { where: { id: surveyId, emailReportSent: false } },
  );
  if (claimed !== 1) return null;

  const startedAt = Date.now();
  try {
    if (PDF_QUEUE_URL) {
      await getSqs().send(
        new SendMessageCommand({
          QueueUrl: PDF_QUEUE_URL,
          MessageBody: JSON.stringify({ surveyId: Number(surveyId), toEmail: survey.reportEmail, enqueuedAt: Date.now() }),
        }),
      );
      return { mode: 'queued', ms: Date.now() - startedAt };
    }
    await sendPdfReportEmail(surveyId, survey.reportEmail);
    return { mode: 'sync', ms: Date.now() - startedAt };
  } catch (error) {
    // 예약/발송에 실패하면 다음 응답이 다시 시도할 수 있게 되돌린다.
    await Survey.update({ emailReportSent: false }, { where: { id: surveyId } });
    throw error;
  }
};

module.exports = { triggerReportIfReached };
