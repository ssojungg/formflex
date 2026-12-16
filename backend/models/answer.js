module.exports = (sequelize, DataTypes) => {
  const Answer = sequelize.define(
    'Answer',
    {
      id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true,
      },
      questionId: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: {
          model: 'Question',
          key: 'id',
        },
      },
      // 비회원 응답은 NULL
      userId: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
          model: 'User',
          key: 'id',
        },
      },
      // 한 번의 제출을 묶는 ID. 비회원 응답자 수를 셀 때 사용 (회원은 userId로 센다)
      submissionId: {
        type: DataTypes.STRING(36),
        allowNull: true,
      },
      subContent: {
        type: DataTypes.STRING(500),
      },
      objContent: {
        type: DataTypes.INTEGER,
      },
      createdAt: {
        type: DataTypes.DATE,
        allowNull: false,
      },
      updatedAt: {
        type: DataTypes.DATE,
      },
      deletedAt: {
        type: DataTypes.DATE,
      },
    },
    {
      tableName: 'Answer',
      timestamps: true,
      paranoid: true,
    },
  );

  return Answer;
};
