import { z } from "zod";
import { DifficultyLevelSchema, ExerciseTypeSchema } from "../exercises/schemas";
import { LocaleCodeSchema } from "../i18n/language";
import { FeedbackStatusSchema } from "./schemas";

const IdString = z.string().min(1).max(128);

export const ExerciseAnswerFilterIndexItemSchema = z.object({
  userId: z.string().min(1),
  exerciseId: IdString,
  feedbackStatus: FeedbackStatusSchema,
  categoryId: IdString,
  exerciseType: ExerciseTypeSchema,
  difficultyLevel: DifficultyLevelSchema,
  titleSearchable: z.string(),
  locale: LocaleCodeSchema,
});
export interface ExerciseAnswerFilterIndexItem
  extends z.infer<typeof ExerciseAnswerFilterIndexItemSchema> {}
