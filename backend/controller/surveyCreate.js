const { sequelize } = require('../models');
const { Survey, Question, Choice } = require('../models');
const { actingUserId } = require('../utils/auth');
const { surveyImageError } = require('../utils/imageUrl');
const { frontendBaseUrl, surveyResponseUrl } = require('../utils/surveyLink');

const createSurveyWithQuestionsAndChoices = async (req, res) => {
  const t = await sequelize.transaction();

  try {
    const surveyData = req.body.survey ? JSON.parse(req.body.survey) : req.body;
    // 설문 주인 = 로그인한 사람 (요청 본문의 userId 는 믿지 않는다)
    const userId = actingUserId(req, surveyData.userId);
    const {
      title,
      description,
      open,
      font,
      color,
      buttonStyle,
      mainImageUrl,
      deadline,
      questions,
      emailReportEnabled,
      emailReportThreshold,
      reportEmail,
    } = surveyData;

    // 사진 주소 확인: 사진을 글자로 바꾼 값(data URL)은 500자 칸을 넘어 DB 오류(500)가 났다 → 400 으로 알려 준다
    const imageError = surveyImageError(mainImageUrl, questions);
    if (imageError) {
      await t.rollback();
      return res.status(400).json({ message: imageError, code: 'BAD_IMAGE_URL' });
    }

    // surveyUrl을 미리 정의
    // 주소는 실제 화면 주소(FRONTEND_URL)로 만든다. 예전엔 열리지 않는 www.formflex.site 로 고정이었다 (utils/surveyLink.js)
    const surveyUrl = `${frontendBaseUrl()}/surveys/placeholder`;

    const survey = await Survey.create(
      {
        userId,
        title,
        description,
        open,
        url: surveyUrl,
        font,
        color,
        buttonStyle,
        mainImageUrl,
        deadline,
        emailReportEnabled: emailReportEnabled || false,
        emailReportThreshold: emailReportEnabled ? emailReportThreshold : null,
        reportEmail: emailReportEnabled ? reportEmail : null, // 기능을 끈 상태면 임계값이랑 이메일 null 이 될 수 있도록
        emailReportSent: false,
      },
      { transaction: t },
    );

    const surveyId = survey.id;
    const updatedSurveyUrl = surveyResponseUrl(surveyId);

    await Survey.update(
      { url: updatedSurveyUrl },
      {
        where: { id: surveyId },
        transaction: t,
      },
    );

    for (const [index, question] of questions.entries()) {
      if (
        ![
          'MULTIPLE_CHOICE',
          'SUBJECTIVE_QUESTION',
          'CHECKBOX',
          'DROPDOWN',
        ].includes(question.type)
      ) {
        throw new Error('Invalid question type');
      }

      const newQuestion = await Question.create(
        {
          surveyId,
          type: question.type,
          content: question.content,
          imageUrl: question.imageUrl,
          orderIndex: index, // 이슈 4: 작성자가 배치한 순서 보존
          format: question.format, // 이슈 5: subjective 세부 타입 (없으면 null)
        },
        { transaction: t },
      );

      if (question.choices && question.choices.length > 0) {
        for (const choice of question.choices) {
          await Choice.create(
            {
              questionId: newQuestion.id,
              option: choice.option,
            },
            { transaction: t },
          );
        }
      }
    }

    await t.commit();
    res.status(201).json({ message: '설문 생성 완료', surveyId: surveyId });
  } catch (error) {
    await t.rollback();
    res.status(500).json({ message: '설문 생성 오류', error: error.message });
  }
};

module.exports = { createSurveyWithQuestionsAndChoices };
