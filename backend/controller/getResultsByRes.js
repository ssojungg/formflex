const { User, Choice, Answer, Question, Survey } = require('../models');
const { respondentKeyOf } = require('../utils/respondent');

const getResultsByResponses = async (req, res) => {
  try {
    const surveyId = req.params.id;
    const survey = await Survey.findByPk(surveyId);
    if (!survey) {
      return res.status(404).send('Survey not found');
    }
    const questions = await Question.findAll({
      where: { surveyId: surveyId },
      // 열(Q1, Q2…) 순서 = 설문 문항 순서. ORDER BY 가 없으면 Postgres 실행 계획에 따라 섞여 나온다
      // (응답 일괄 저장 후 QA 에서 드롭다운이 Q1 으로 나온 것을 발견). /results·설문 상세와 같은 기준을 쓰고,
      // 응답은 id 순으로 읽어서 응답자 행도 제출 순서대로 나오게 한다.
      order: [['orderIndex', 'ASC'], ['id', 'ASC'], [Answer, 'id', 'ASC']],
      include: [
        {
          model: Choice,
          attributes: ['id', 'option', 'count'],
        },
        {
          model: Answer,
          include: [
            {
              model: User,
              attributes: ['id'],
            },
          ],
        },
      ],
    });

    // 결과 객체
    const surveyData = {
      title: survey.title, // 설문 제목
      list: {
        head: questions.map((q) => q.content), // 질문
        rows: [], // 각 사용자의 응답
      },
    };

    // A map to store user answers by userId
    const userAnswersMap = {};

    // 질문 반복하면서 응답과 선택지 mapping
    questions.forEach((question) => {
      question.Answers.forEach((answer) => {
        const choiceMap = question.Choices.reduce((map, choice) => {
          map[choice.id] = choice.option;
          return map;
        }, {});

        // 사용자 답변 배열 초기화 (비회원은 userId가 없으므로 제출 단위로 묶는다)
        const key = respondentKeyOf(answer);
        if (!userAnswersMap[key]) {
          userAnswersMap[key] = {
            userId: answer.userId,
            createdAt: answer.createdAt.toISOString(),
            responses: new Array(questions.length).fill(''),
          };
        }
        // 질문에 맞는 사용자의 답변 할당함
        const questionIndex = questions.findIndex(
          (q) => q.id === answer.questionId,
        );
        if (questionIndex !== -1) {
          // responses[questionIndex]가 배열인지 확인하고, 답변 추가
          if (
            !Array.isArray(
              userAnswersMap[key].responses[questionIndex],
            )
          ) {
            userAnswersMap[key].responses[questionIndex] = [];
          }
          const response = answer.subContent || choiceMap[answer.objContent];
          userAnswersMap[key].responses[questionIndex].push(response);
        }
      });
    });

    // Add user answers to the rows
    surveyData.list.rows = Object.values(userAnswersMap);

    res.json(surveyData);
  } catch (error) {
    console.error('Error fetching survey data:', error);
    res.status(500).send('Internal Server Error');
  }
};
module.exports = { getResultsByResponses };
