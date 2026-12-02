import { GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { Resource } from "sst";
import { z } from "zod";
import { ddb } from "@smartmath/utils/dynamodb";
import { batchGetAll } from "@smartmath/utils/dynamodbBatchGet";
import { readClaims } from "@smartmath/core/auth";
import {
  AnswerItemSchema,
  FeedbackStatusSchema,
  toAnswerDto,
  toAnswerListItemDto,
  type AnswerItem,
} from "@smartmath/core/answers";
import {
  DifficultyLevelSchema,
  ExerciseItemSchema,
  ExerciseTypeSchema,
  languageCategoryKey,
  toExerciseListItemDto,
  toUserExerciseView,
  type ExerciseItem,
} from "@smartmath/core/exercises";
import { acceptLanguageFromHeaders } from "@smartmath/core/i18n";
import {
  internalError,
  invalidCursor,
  invalidQueryParams,
  notFound,
  ok,
  isDynamoValidationException,
  withErrorBoundary,
} from "@smartmath/core/http";
import {
  InvalidCursorError,
  ListQuerySchema,
  decodeCursor,
  encodeCursor,
} from "@smartmath/core/pagination";
import {
  buildExerciseFilterExpression,
  presignIllustrationUri,
  type Handler,
} from "../exercises/shared";

const BASE_PATH = "/me/exercises";
const instanceFor = (id: string) => `${BASE_PATH}/${id}`;

const ListMyExercisesQuerySchema = ListQuerySchema.extend({
  query: z.string().min(1).max(255).optional(),
  categoryId: z.string().min(1).max(128).optional(),
  exerciseType: ExerciseTypeSchema.optional(),
  difficultyLevel: DifficultyLevelSchema.optional(),
  feedbackStatus: FeedbackStatusSchema.optional(),
});

async function batchGetAnswers(
  userId: string,
  exerciseIds: string[],
): Promise<Map<string, AnswerItem>> {
  const byExerciseId = new Map<string, AnswerItem>();
  if (!exerciseIds.length) return byExerciseId;

  const responses = await batchGetAll({
    [Resource.Answers.name]: {
      Keys: exerciseIds.map((exerciseId) => ({ userId, exerciseId })),
    },
  });
  for (const raw of responses[Resource.Answers.name] ?? []) {
    const parsed = AnswerItemSchema.safeParse(raw);
    if (parsed.success) byExerciseId.set(parsed.data.exerciseId, parsed.data);
    else console.error("Skipping malformed answer row", parsed.error);
  }
  return byExerciseId;
}

async function batchGetExercises(exerciseIds: string[]): Promise<Map<string, ExerciseItem>> {
  const byId = new Map<string, ExerciseItem>();
  if (!exerciseIds.length) return byId;

  const responses = await batchGetAll({
    [Resource.Exercises.name]: { Keys: exerciseIds.map((id) => ({ id })) },
  });
  for (const raw of responses[Resource.Exercises.name] ?? []) {
    const parsed = ExerciseItemSchema.safeParse(raw);
    if (parsed.success) byId.set(parsed.data.id, parsed.data);
    else
      console.error(
        `Skipping malformed exercise row id=${(raw as { id?: unknown }).id}`,
        parsed.error,
      );
  }
  return byId;
}

export const list: Handler = withErrorBoundary(async (event) => {
  const { sub } = readClaims(event);
  const parsed = ListMyExercisesQuerySchema.safeParse(event.queryStringParameters ?? {});
  if (!parsed.success) return invalidQueryParams(parsed.error, BASE_PATH);
  const { cursor, limit, categoryId, exerciseType, difficultyLevel, feedbackStatus, query } =
    parsed.data;
  const lang = acceptLanguageFromHeaders(event.headers);

  let exclusiveStartKey: Record<string, unknown> | undefined;
  try {
    exclusiveStartKey = cursor ? decodeCursor(cursor) : undefined;
  } catch (err) {
    if (err instanceof InvalidCursorError) return invalidCursor(BASE_PATH);
    throw err;
  }

  if (feedbackStatus) {
    const filter = buildExerciseFilterExpression({
      query,
      categoryId,
      exerciseType,
      difficultyLevel,
    });
    const languageExpr = "language = :lang";
    const expr = filter.expr ? `${filter.expr} AND ${languageExpr}` : languageExpr;
    let res;
    try {
      res = await ddb.send(
        new QueryCommand({
          TableName: Resource.ExerciseAnswerFilterIndex.name,
          IndexName: "byUserStatus",
          KeyConditionExpression: "userId = :uid AND feedbackStatus = :fs",
          FilterExpression: expr,
          ExpressionAttributeValues: {
            ":uid": sub,
            ":fs": feedbackStatus,
            ":lang": lang,
            ...filter.values,
          },
          Limit: limit,
          ExclusiveStartKey: exclusiveStartKey,
        }),
      );
    } catch (err) {
      if (exclusiveStartKey && isDynamoValidationException(err)) return invalidCursor(BASE_PATH);
      throw err;
    }

    const exerciseIds: string[] = [];
    for (const raw of res.Items ?? []) {
      const id = (raw as { exerciseId?: unknown }).exerciseId;
      if (typeof id === "string") exerciseIds.push(id);
      else console.error("Skipping malformed filter index row", raw);
    }

    const [exercisesById, answersByExerciseId] = await Promise.all([
      batchGetExercises(exerciseIds),
      batchGetAnswers(sub, exerciseIds),
    ]);

    const items = exerciseIds
      .map((id) => exercisesById.get(id))
      .filter((e): e is ExerciseItem => Boolean(e))
      .map((exercise) => {
        const answer = answersByExerciseId.get(exercise.id);
        return {
          exercise: toExerciseListItemDto(exercise),
          ...(answer ? { answer: toAnswerListItemDto(answer) } : {}),
        };
      });

    return ok({
      items,
      nextCursor: res.LastEvaluatedKey ? encodeCursor(res.LastEvaluatedKey) : undefined,
    });
  }

  const filter = buildExerciseFilterExpression({ query, exerciseType, difficultyLevel });
  let res;
  try {
    res = await ddb.send(
      categoryId
        ? new QueryCommand({
            TableName: Resource.Exercises.name,
            IndexName: "byLanguageCategory",
            KeyConditionExpression: "languageCategory = :lc",
            FilterExpression: filter.expr,
            ExpressionAttributeValues: {
              ":lc": languageCategoryKey(lang, categoryId),
              ...filter.values,
            },
            Limit: limit,
            ExclusiveStartKey: exclusiveStartKey,
            ScanIndexForward: false,
          })
        : new QueryCommand({
            TableName: Resource.Exercises.name,
            IndexName: "byLanguage",
            KeyConditionExpression: "language = :lang",
            FilterExpression: filter.expr,
            ExpressionAttributeValues: { ":lang": lang, ...filter.values },
            Limit: limit,
            ExclusiveStartKey: exclusiveStartKey,
            ScanIndexForward: false,
          }),
    );
  } catch (err) {
    if (exclusiveStartKey && isDynamoValidationException(err)) return invalidCursor(BASE_PATH);
    throw err;
  }

  const exercises: ExerciseItem[] = [];
  for (const raw of res.Items ?? []) {
    const p = ExerciseItemSchema.safeParse(raw);
    if (p.success) exercises.push(p.data);
    else console.error(`Skipping malformed exercise row id=${(raw as { id?: unknown }).id}`, p.error);
  }

  const answersByExerciseId = await batchGetAnswers(sub, exercises.map((e) => e.id));

  const items = exercises.map((exercise) => {
    const answer = answersByExerciseId.get(exercise.id);
    return {
      exercise: toExerciseListItemDto(exercise),
      ...(answer ? { answer: toAnswerListItemDto(answer) } : {}),
    };
  });

  return ok({
    items,
    nextCursor: res.LastEvaluatedKey ? encodeCursor(res.LastEvaluatedKey) : undefined,
  });
});

export const get: Handler = withErrorBoundary(async (event) => {
  const { sub } = readClaims(event);
  const id = event.pathParameters?.id ?? "";

  const [exerciseRes, answerRes] = await Promise.all([
    ddb.send(new GetCommand({ TableName: Resource.Exercises.name, Key: { id } })),
    ddb.send(
      new GetCommand({
        TableName: Resource.Answers.name,
        Key: { userId: sub, exerciseId: id },
      }),
    ),
  ]);

  if (!exerciseRes.Item) return notFound("Exercise", instanceFor(id));
  const exerciseParsed = ExerciseItemSchema.safeParse(exerciseRes.Item);
  if (!exerciseParsed.success) {
    console.error(`Malformed exercise ${id} in DynamoDB`, exerciseParsed.error);
    return internalError("Stored exercise data is malformed", instanceFor(id));
  }
  const exercise = exerciseParsed.data;

  let answer: AnswerItem | undefined;
  if (answerRes.Item) {
    const answerParsed = AnswerItemSchema.safeParse(answerRes.Item);
    if (answerParsed.success) answer = answerParsed.data;
    else console.error(`Malformed answer for user=${sub} exercise=${id}`, answerParsed.error);
  }

  return ok({
    exercise: await toUserExerciseView(exercise, presignIllustrationUri),
    ...(answer ? { answer: toAnswerDto(answer) } : {}),
  });
});
