export const bucket = new sst.aws.Bucket("Uploads");

export const categoriesTable = new sst.aws.Dynamo("Categories", {
  fields: { id: "string" },
  primaryIndex: { hashKey: "id" },
});

export const requirementsTable = new sst.aws.Dynamo("Requirements", {
  fields: { id: "string", categoryId: "string" },
  primaryIndex: { hashKey: "id" },
  globalIndexes: {
    byCategory: { hashKey: "categoryId", rangeKey: "id" },
  },
});

export const exercisesTable = new sst.aws.Dynamo("Exercises", {
  fields: {
    id: "string",
    categoryId: "string",
    language: "string",
    languageCategory: "string",
    entity: "string",
    createdAt: "string",
  },
  primaryIndex: { hashKey: "id" },
  globalIndexes: {
    byCategory: { hashKey: "categoryId", rangeKey: "createdAt" },
    byLanguage: { hashKey: "language", rangeKey: "createdAt" },
    byLanguageCategory: { hashKey: "languageCategory", rangeKey: "createdAt" },
    all: { hashKey: "entity", rangeKey: "createdAt" },
  },
});

export const answersTable = new sst.aws.Dynamo("Answers", {
  fields: {
    userId: "string",
    exerciseId: "string",
  },
  primaryIndex: { hashKey: "userId", rangeKey: "exerciseId" },
});

export const exerciseAnswerFilterIndexTable = new sst.aws.Dynamo(
  "ExerciseAnswerFilterIndex",
  {
    fields: {
      userId: "string",
      exerciseId: "string",
      feedbackStatus: "string",
    },
    primaryIndex: { hashKey: "userId", rangeKey: "exerciseId" },
    globalIndexes: {
      byUserStatus: { hashKey: "userId", rangeKey: "feedbackStatus" },
    },
  },
);

export const filesTable = new sst.aws.Dynamo("Files", {
  fields: { id: "string" },
  primaryIndex: { hashKey: "id" },
});

export const usersTable = new sst.aws.Dynamo("Users", {
  fields: { id: "string" },
  primaryIndex: { hashKey: "id" },
});
