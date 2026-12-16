// SQS(pdf-report 큐) 트리거 워커. 응답 저장 API가 넣은 메시지를 받아 PDF를 만들고 메일로 보낸다.
// 실패한 메시지만 batchItemFailures 로 돌려주면 SQS가 재시도하고, maxReceiveCount 를 넘기면 DLQ로 옮긴다.
const { sendPdfReportEmail } = require('../controller/sendPdfReport');

exports.handler = async (event) => {
  const batchItemFailures = [];

  for (const record of event.Records) {
    const startedAt = Date.now();
    let job;
    try {
      job = JSON.parse(record.body);
      await sendPdfReportEmail(job.surveyId, job.toEmail);
      const doneAt = Date.now();
      console.log(
        `[PDF_JOB] ${JSON.stringify({
          surveyId: job.surveyId,
          queueWait: startedAt - job.enqueuedAt,
          work: doneAt - startedAt,
          endToEnd: doneAt - job.enqueuedAt,
          receiveCount: Number(record.attributes?.ApproximateReceiveCount || 1),
        })}`,
      );
    } catch (error) {
      console.error('[PDF_JOB] 실패 messageId=%s surveyId=%s: %s', record.messageId, job?.surveyId, error.message);
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
};
