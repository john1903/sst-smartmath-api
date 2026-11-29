import type { APIGatewayProxyResultV2 } from "aws-lambda";
import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { Resource } from "sst";
import { ddb } from "@smartmath/utils/dynamodb";
import { newId } from "@smartmath/utils/id";
import { readClaims } from "@smartmath/core/auth";
import {
  AnswerItemSchema,
  ExerciseAnswerFilterIndexItemSchema,
  SubmitAnswerPayloadSchema,
  gradeClosedFormAnswer,
  toAnswerDto,
  type AnswerItem,
} from "@smartmath/core/answers";
import {
  ExerciseItemSchema,
  resolveExerciseTranslation,
  type ExerciseItem,
} from "@smartmath/core/exercises";
import { DEFAULT_LANGUAGE } from "@smartmath/core/i18n";
import {
  badRequest,
  internalError,
  notFound,
  ok,
  problem,
  withErrorBoundary,
} from "@smartmath/core/http";
import type { Handler } from "../exercises/shared";

const instanceFor = (id: string) => `/me/exercises/${id}/answer`;

export const put: Handler = withErrorBoundary(async (event) => {
  const { sub } = readClaims(event);
  const id = event.pathParameters?.id ?? "";

  let body: unknown;
  try {
    body = JSON.parse(event.body ?? "");
  } catch {
    return problem({ status: 400, title: "Invalid JSON body", instance: instanceFor(id) });
  }

  const [exerciseRes, existingRes] = await Promise.all([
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
  const exercise: ExerciseItem = exerciseParsed.data;

  if (exercise.exerciseType === "openEnded") {
    return routeOpenEndedAnswerToSqs(id);
  }

  let existingAnswer: AnswerItem | undefined;
  if (existingRes.Item) {
    const existingParsed = AnswerItemSchema.safeParse(existingRes.Item);
    if (!existingParsed.success) {
      console.error(`Malformed answer for user=${sub} exercise=${id} in DynamoDB`, existingParsed.error);
      return internalError("Stored answer data is malformed", instanceFor(id));
    }
    existingAnswer = existingParsed.data;
  }

  return resolveClosedFormAnswer(sub, id, body, exercise, existingAnswer);
});

function routeOpenEndedAnswerToSqs(id: string): APIGatewayProxyResultV2 {
  return problem({
    status: 501,
    title: "Not Implemented",
    detail:
      "openEnded answer submission will be routed to asynchronous AI grading via SQS; this is not yet implemented.",
    instance: instanceFor(id),
  });
}

async function resolveClosedFormAnswer(
  sub: string,
  id: string,
  body: unknown,
  exercise: ExerciseItem,
  existingAnswer: AnswerItem | undefined,
): Promise<APIGatewayProxyResultV2> {
  const parsed = SubmitAnswerPayloadSchema.safeParse(body);
  if (!parsed.success) return badRequest(parsed.error, instanceFor(id));
  const payload = parsed.data;

  if (exercise.exerciseType !== payload.exerciseType) {
    return problem({
      status: 400,
      title: "exerciseType mismatch",
      detail: `This exercise is of type ${exercise.exerciseType}, not ${payload.exerciseType}.`,
      instance: instanceFor(id),
    });
  }

  const translation = resolveExerciseTranslation(exercise.translations, DEFAULT_LANGUAGE) as {
    solution: string | string[] | Record<string, boolean> | Record<string, number>;
  };
  const graded = gradeClosedFormAnswer(payload, translation.solution, exercise.maxPoints);
  if (!graded.ok) {
    console.error(`Malformed solution for exercise ${id}: ${graded.reason}`);
    return internalError("Stored exercise data is malformed", instanceFor(id));
  }
  const { points, feedbackStatus, answerPayload } = graded;

  const prevVersion = existingAnswer?.version ?? 0;
  const answer: AnswerItem = AnswerItemSchema.parse({
    userId: sub,
    exerciseId: id,
    id: existingAnswer?.id ?? newId(),
    feedbackStatus,
    points,
    submittedAt: new Date().toISOString(),
    completionTime: payload.completionTime,
    answerPayload,
    version: prevVersion + 1,
  });

  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: Resource.Answers.name,
              Item: answer,
              ConditionExpression: prevVersion
                ? "version = :prev"
                : "attribute_not_exists(exerciseId)",
              ExpressionAttributeValues: prevVersion ? { ":prev": prevVersion } : undefined,
            },
          },
          {
            Put: {
              TableName: Resource.ExerciseAnswerFilterIndex.name,
              Item: ExerciseAnswerFilterIndexItemSchema.parse({
                userId: sub,
                exerciseId: id,
                feedbackStatus,
                categoryId: exercise.categoryId,
                exerciseType: exercise.exerciseType,
                difficultyLevel: exercise.difficultyLevel,
                titleSearchable: exercise.titleSearchable,
              }),
            },
          },
        ],
      }),
    );
  } catch (err: unknown) {
    const name = (err as { name?: string } | null)?.name;
    const reasons = (err as { CancellationReasons?: { Code?: string }[] } | null)
      ?.CancellationReasons;
    if (
      name === "TransactionCanceledException" &&
      reasons?.some((r) => r.Code === "ConditionalCheckFailed")
    ) {
      return problem({
        status: 409,
        title: "Conflict",
        detail: "This answer was submitted concurrently. Refetch and retry.",
        instance: instanceFor(id),
      });
    }
    throw err;
  }

  const dto = toAnswerDto(answer);
  if (existingAnswer) return ok(dto);
  return {
    statusCode: 201,
    headers: { "content-type": "application/json", location: instanceFor(id) },
    body: JSON.stringify(dto),
  };
}
