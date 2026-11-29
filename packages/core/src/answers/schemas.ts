import { pattern as iso8601DurationPattern } from "iso8601-duration";
import { z } from "zod";

export const FeedbackStatusSchema = z.enum([
  "correct",
  "pending",
  "incorrect",
  "failed",
  "completed",
]);
export type FeedbackStatus = z.infer<typeof FeedbackStatusSchema>;

const IdString = z.string().min(1).max(128);

const anchoredIso8601DurationPattern = new RegExp(
  `^${iso8601DurationPattern.source}$`,
);

const DurationSchema = z
  .string()
  .regex(anchoredIso8601DurationPattern, "must be an ISO 8601 duration")
  .refine((v) => /\d/.test(v), "must be an ISO 8601 duration");

export const AnswerPayloadSchema = z.discriminatedUnion("exerciseType", [
  z.object({
    exerciseType: z.literal("singleChoice"),
    answer: z.string(),
    solution: z.string(),
  }),
  z.object({
    exerciseType: z.literal("multipleChoice"),
    answer: z.array(z.string()),
    solution: z.array(z.string()),
  }),
  z.object({
    exerciseType: z.literal("trueFalse"),
    answer: z.record(z.string(), z.boolean()),
    solution: z.record(z.string(), z.boolean()),
  }),
  z.object({
    exerciseType: z.literal("matching"),
    answer: z.record(z.string(), z.number().int()),
    solution: z.record(z.string(), z.number().int()),
  }),
  z.object({
    exerciseType: z.literal("openEnded"),
    answerFileIds: z.array(IdString),
    feedback: z.string().optional(),
    solution: z.string().optional(),
  }),
]);
export type AnswerPayload = z.infer<typeof AnswerPayloadSchema>;

const SubmitAnswerBaseSchema = z.object({ completionTime: DurationSchema });

export const SubmitAnswerPayloadSchema = z.discriminatedUnion("exerciseType", [
  SubmitAnswerBaseSchema.extend({
    exerciseType: z.literal("singleChoice"),
    answer: z.string().min(1),
  }),
  SubmitAnswerBaseSchema.extend({
    exerciseType: z.literal("multipleChoice"),
    answer: z
      .array(z.string().min(1))
      .min(1)
      .refine((a) => new Set(a).size === a.length, "answer entries must be unique"),
  }),
  SubmitAnswerBaseSchema.extend({
    exerciseType: z.literal("trueFalse"),
    answer: z.record(z.string(), z.boolean()),
  }),
  SubmitAnswerBaseSchema.extend({
    exerciseType: z.literal("matching"),
    answer: z.record(z.string(), z.number().int()),
  }),
]);
export type SubmitAnswerPayload = z.infer<typeof SubmitAnswerPayloadSchema>;

type ClosedFormSolution = string | string[] | Record<string, boolean> | Record<string, number>;

function arraysEqualAsSets(a: string[], b: string[]): boolean {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size !== setB.size) return false;
  for (const v of setA) if (!setB.has(v)) return false;
  return true;
}

function recordsEqual<T>(a: Record<string, T>, b: Record<string, T>): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((k) => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k]);
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export type GradeClosedFormResult =
  | { ok: true; points: number; feedbackStatus: "correct" | "incorrect"; answerPayload: AnswerPayload }
  | { ok: false; reason: string };

export function gradeClosedFormAnswer(
  payload: SubmitAnswerPayload,
  solution: ClosedFormSolution,
  maxPoints: number,
): GradeClosedFormResult {
  let isCorrect: boolean;
  let answerPayload: AnswerPayload;
  switch (payload.exerciseType) {
    case "singleChoice": {
      if (typeof solution !== "string") {
        return { ok: false, reason: "expected a string solution for singleChoice" };
      }
      isCorrect = payload.answer === solution;
      answerPayload = { exerciseType: "singleChoice", answer: payload.answer, solution };
      break;
    }
    case "multipleChoice": {
      if (!Array.isArray(solution) || !solution.every((s) => typeof s === "string")) {
        return { ok: false, reason: "expected a string[] solution for multipleChoice" };
      }
      isCorrect = arraysEqualAsSets(payload.answer, solution);
      answerPayload = { exerciseType: "multipleChoice", answer: payload.answer, solution };
      break;
    }
    case "trueFalse": {
      if (!isPlainRecord(solution) || !Object.values(solution).every((v) => typeof v === "boolean")) {
        return { ok: false, reason: "expected a Record<string, boolean> solution for trueFalse" };
      }
      isCorrect = recordsEqual(payload.answer, solution as Record<string, boolean>);
      answerPayload = {
        exerciseType: "trueFalse",
        answer: payload.answer,
        solution: solution as Record<string, boolean>,
      };
      break;
    }
    case "matching": {
      if (!isPlainRecord(solution) || !Object.values(solution).every((v) => typeof v === "number")) {
        return { ok: false, reason: "expected a Record<string, number> solution for matching" };
      }
      isCorrect = recordsEqual(payload.answer, solution as Record<string, number>);
      answerPayload = {
        exerciseType: "matching",
        answer: payload.answer,
        solution: solution as Record<string, number>,
      };
      break;
    }
  }
  return {
    ok: true,
    points: isCorrect ? maxPoints : 0,
    feedbackStatus: isCorrect ? "correct" : "incorrect",
    answerPayload,
  };
}

export const AnswerItemSchema = z.object({
  userId: z.string().min(1),
  exerciseId: IdString,
  id: IdString,
  feedbackStatus: FeedbackStatusSchema,
  points: z.number().min(0),
  submittedAt: z.string().datetime(),
  completionTime: DurationSchema,
  answerPayload: AnswerPayloadSchema,
  version: z.number().int().positive(),
});
export interface AnswerItem extends z.infer<typeof AnswerItemSchema> {}

export interface AnswerListItemDto {
  id: string;
  feedbackStatus: FeedbackStatus;
  points: number;
  submittedAt: string;
}

export function toAnswerListItemDto(item: AnswerItem): AnswerListItemDto {
  return {
    id: item.id,
    feedbackStatus: item.feedbackStatus,
    points: item.points,
    submittedAt: item.submittedAt,
  };
}

export interface AnswerDto {
  id: string;
  exerciseId: string;
  exerciseType: z.infer<typeof AnswerPayloadSchema>["exerciseType"];
  feedbackStatus: FeedbackStatus;
  points: number;
  submittedAt: string;
  completionTime: string;
  answer?: string | string[] | Record<string, boolean> | Record<string, number>;
  solution?: string | string[] | Record<string, boolean> | Record<string, number>;
  answerFileIds?: string[];
  feedback?: string;
}

export function toAnswerDto(item: AnswerItem): AnswerDto {
  const payload = item.answerPayload;
  const base = {
    id: item.id,
    exerciseId: item.exerciseId,
    exerciseType: payload.exerciseType,
    feedbackStatus: item.feedbackStatus,
    points: item.points,
    submittedAt: item.submittedAt,
    completionTime: item.completionTime,
  };
  if (payload.exerciseType === "openEnded") {
    return {
      ...base,
      answerFileIds: payload.answerFileIds,
      ...(payload.feedback !== undefined ? { feedback: payload.feedback } : {}),
      ...(payload.solution !== undefined ? { solution: payload.solution } : {}),
    };
  }
  return { ...base, answer: payload.answer, solution: payload.solution };
}
