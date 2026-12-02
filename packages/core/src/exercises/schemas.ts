import { z } from "zod";
import { LanguageCodeSchema, type LanguageCode } from "../i18n/language";
import type { FileDto } from "../files/schemas";

const StoredTranslationsSchema = z.record(LanguageCodeSchema, z.string().min(1));

const StoredIllustrationSchema = z.object({
  id: z.string().min(1).max(128),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(127),
  s3Key: z.string().min(1),
});
export type StoredIllustration = z.infer<typeof StoredIllustrationSchema>;

export const ExerciseTypeSchema = z.enum([
  "singleChoice",
  "multipleChoice",
  "trueFalse",
  "matching",
  "openEnded",
]);
export type ExerciseType = z.infer<typeof ExerciseTypeSchema>;

export const DifficultyLevelSchema = z.enum(["easy", "medium", "hard"]);
export type DifficultyLevel = z.infer<typeof DifficultyLevelSchema>;

const OptionsMap = z.record(z.string().min(1).max(4), z.string().min(1));
const StatementsMap = z.record(z.string().min(1).max(4), z.string().min(1));

const ExerciseLocaleBaseSchema = z.object({
  language: LanguageCodeSchema,
  title: z.string().min(1).max(255),
  description: z.string().min(1).max(2048),
});

export const SingleChoiceLocaleSchema = ExerciseLocaleBaseSchema.extend({
  options: OptionsMap,
  solution: z.string().min(1),
}).strict();

export const MultipleChoiceLocaleSchema = ExerciseLocaleBaseSchema.extend({
  options: OptionsMap,
  solution: z.array(z.string().min(1)).min(1),
}).strict();

export const TrueFalseLocaleSchema = ExerciseLocaleBaseSchema.extend({
  statements: StatementsMap,
  solution: z.record(z.string().min(1).max(4), z.boolean()),
}).strict();

export const MatchingLocaleSchema = ExerciseLocaleBaseSchema.extend({
  optionsRowFirst: OptionsMap,
  optionsRowSecond: OptionsMap,
  solution: z.record(z.string().min(1).max(4), z.number().int()),
}).strict();

export const OpenEndedLocaleSchema = ExerciseLocaleBaseSchema.extend({
  solution: z.string().min(1).max(2048),
  steps: z.array(z.string().min(1)).min(1),
}).strict();

const TranslationSchemaByType = {
  singleChoice: SingleChoiceLocaleSchema,
  multipleChoice: MultipleChoiceLocaleSchema,
  trueFalse: TrueFalseLocaleSchema,
  matching: MatchingLocaleSchema,
  openEnded: OpenEndedLocaleSchema,
} as const;

export function parseTranslationForType(
  raw: unknown,
  exerciseType: ExerciseType,
): { ok: true; translation: ExerciseTranslation } | { ok: false; errors: { field: string; message: string }[] } {
  const schema = TranslationSchemaByType[exerciseType];
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, translation: parsed.data as ExerciseTranslation };
  const errors = parsed.error.issues.map((issue) => ({
    field: `translation${issue.path.length ? "." + issue.path.join(".") : ""}`,
    message: issue.message,
  }));
  return { ok: false, errors };
}

export function validateTranslationInvariants(
  t: ExerciseTranslation,
  exerciseType: ExerciseType,
): { field: string; message: string }[] {
  const errors: { field: string; message: string }[] = [];
  const prefix = "translation";
  switch (exerciseType) {
    case "singleChoice": {
      const tt = t as z.infer<typeof SingleChoiceLocaleSchema>;
      if (!Object.keys(tt.options).includes(tt.solution)) {
        errors.push({
          field: `${prefix}.solution`,
          message: "solution must be a key in options",
        });
      }
      break;
    }
    case "multipleChoice": {
      const tt = t as z.infer<typeof MultipleChoiceLocaleSchema>;
      if (new Set(tt.solution).size !== tt.solution.length) {
        errors.push({
          field: `${prefix}.solution`,
          message: "solution entries must be unique",
        });
      }
      if (!tt.solution.every((k) => Object.keys(tt.options).includes(k))) {
        errors.push({
          field: `${prefix}.solution`,
          message: "solution entries must all be keys in options",
        });
      }
      break;
    }
    case "trueFalse": {
      const tt = t as z.infer<typeof TrueFalseLocaleSchema>;
      const statementKeys = Object.keys(tt.statements);
      const solutionKeys = Object.keys(tt.solution);
      if (!solutionKeys.every((k) => statementKeys.includes(k))) {
        errors.push({
          field: `${prefix}.solution`,
          message: "solution keys must all appear in statements",
        });
      }
      if (!statementKeys.every((k) => solutionKeys.includes(k))) {
        errors.push({
          field: `${prefix}.solution`,
          message: "every statement must have a solution entry",
        });
      }
      break;
    }
    case "matching": {
      const tt = t as z.infer<typeof MatchingLocaleSchema>;
      if (
        !Object.keys(tt.solution).every((k) =>
          Object.keys(tt.optionsRowFirst).includes(k),
        )
      ) {
        errors.push({
          field: `${prefix}.solution`,
          message: "solution keys must all appear in optionsRowFirst",
        });
      }
      const secondRowKeys = Object.keys(tt.optionsRowSecond);
      if (
        !Object.values(tt.solution).every((v) =>
          secondRowKeys.includes(String(v)),
        )
      ) {
        errors.push({
          field: `${prefix}.solution`,
          message: "solution values must all be keys in optionsRowSecond",
        });
      }
      break;
    }
    case "openEnded":
      break;
  }
  return errors;
}

export const ExerciseTranslationSchema = z.union([
  SingleChoiceLocaleSchema,
  MultipleChoiceLocaleSchema,
  TrueFalseLocaleSchema,
  MatchingLocaleSchema,
  OpenEndedLocaleSchema,
]);
export type ExerciseTranslation = z.infer<typeof ExerciseTranslationSchema>;

const IdString = z.string().min(1).max(128);

const MAX_DETAILED_REQUIREMENT_IDS = 99;

function runRequestInvariants(
  body: { detailedRequirementIds?: string[] },
  ctx: z.RefinementCtx,
) {
  if (
    body.detailedRequirementIds &&
    new Set(body.detailedRequirementIds).size !==
      body.detailedRequirementIds.length
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["detailedRequirementIds"],
      message: "detailedRequirementIds must be unique",
    });
  }
}

export const CreateExerciseRequestSchema = z
  .object({
    categoryId: IdString,
    detailedRequirementIds: z.array(IdString).min(1).max(MAX_DETAILED_REQUIREMENT_IDS),
    exerciseType: ExerciseTypeSchema,
    difficultyLevel: DifficultyLevelSchema,
    maxPoints: z.number().positive(),
    translation: z.unknown(),
  })
  .superRefine((body, ctx) => runRequestInvariants(body, ctx));
export type CreateExerciseRequest = z.infer<typeof CreateExerciseRequestSchema>;

export const UpdateExerciseRequestSchema = z
  .object({
    categoryId: IdString,
    detailedRequirementIds: z.array(IdString).min(1).max(MAX_DETAILED_REQUIREMENT_IDS),
    difficultyLevel: DifficultyLevelSchema,
    maxPoints: z.number().positive(),
    translation: z.unknown(),
  })
  .partial()
  .superRefine((body, ctx) => runRequestInvariants(body, ctx));
export type UpdateExerciseRequest = z.infer<typeof UpdateExerciseRequestSchema>;

export const EXERCISE_ENTITY = "exercise" as const;

export function languageCategoryKey(language: LanguageCode, categoryId: string): string {
  return `${language}#${categoryId}`;
}

export const ExerciseItemSchema = z.object({
  id: IdString,
  entity: z.literal(EXERCISE_ENTITY),
  exerciseType: ExerciseTypeSchema,
  difficultyLevel: DifficultyLevelSchema,
  maxPoints: z.number().positive(),
  categoryId: IdString,
  languageCategory: z.string(),
  categoryTranslations: StoredTranslationsSchema,
  detailedRequirementIds: z.array(IdString).min(1),
  detailedRequirementTranslations: z.record(IdString, StoredTranslationsSchema),
  illustrations: z.array(StoredIllustrationSchema).default([]),
  language: LanguageCodeSchema,
  title: z.string().min(1).max(255),
  description: z.string().min(1).max(2048),
  options: OptionsMap.optional(),
  statements: StatementsMap.optional(),
  optionsRowFirst: OptionsMap.optional(),
  optionsRowSecond: OptionsMap.optional(),
  solution: z.unknown().optional(),
  steps: z.array(z.string().min(1)).optional(),
  titleSearchable: z.string(),
  version: z.number().int().positive().default(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export interface ExerciseItem extends z.infer<typeof ExerciseItemSchema> {}

export interface ExerciseAdminDto {
  id: string;
  exerciseType: ExerciseType;
  difficultyLevel: DifficultyLevel;
  maxPoints: number;
  categoryId: string;
  detailedRequirementIds: string[];
  illustrations?: FileDto[];
  language: LanguageCode;
  title: string;
  description: string;
  options?: Record<string, string>;
  statements?: Record<string, string>;
  optionsRowFirst?: Record<string, string>;
  optionsRowSecond?: Record<string, string>;
  solution?: unknown;
  steps?: string[];
}

export async function toExerciseAdminDto(
  item: ExerciseItem,
  presignUri: (s3Key: string) => Promise<string>,
): Promise<ExerciseAdminDto> {
  const illustrations: FileDto[] = await Promise.all(
    item.illustrations.map(async (ill) => ({
      id: ill.id,
      fileName: ill.fileName,
      uri: await presignUri(ill.s3Key),
      mimeType: ill.mimeType,
    })),
  );
  return {
    id: item.id,
    exerciseType: item.exerciseType,
    difficultyLevel: item.difficultyLevel,
    maxPoints: item.maxPoints,
    categoryId: item.categoryId,
    detailedRequirementIds: item.detailedRequirementIds,
    illustrations: illustrations.length ? illustrations : undefined,
    language: item.language,
    title: item.title,
    description: item.description,
    options: item.options,
    statements: item.statements,
    optionsRowFirst: item.optionsRowFirst,
    optionsRowSecond: item.optionsRowSecond,
    solution: item.solution,
    steps: item.steps,
  };
}

export function titleSearchableFrom(title: string): string {
  return title.toLowerCase().trim();
}

export interface ExerciseListItemDto {
  id: string;
  title: string;
  difficultyLevel: DifficultyLevel;
  exerciseType: ExerciseType;
  maxPoints: number;
}

export function toExerciseListItemDto(item: ExerciseItem): ExerciseListItemDto {
  return {
    id: item.id,
    title: item.title,
    difficultyLevel: item.difficultyLevel,
    exerciseType: item.exerciseType,
    maxPoints: item.maxPoints,
  };
}

export interface UserExerciseView {
  id: string;
  exerciseType: ExerciseType;
  difficultyLevel: DifficultyLevel;
  maxPoints: number;
  title: string;
  description: string;
  illustrations?: FileDto[];
  options?: Record<string, string>;
  statements?: Record<string, string>;
  optionsRowFirst?: Record<string, string>;
  optionsRowSecond?: Record<string, string>;
}

export async function toUserExerciseView(
  item: ExerciseItem,
  presignUri: (s3Key: string) => Promise<string>,
): Promise<UserExerciseView> {
  const illustrations: FileDto[] = await Promise.all(
    item.illustrations.map(async (ill) => ({
      id: ill.id,
      fileName: ill.fileName,
      uri: await presignUri(ill.s3Key),
      mimeType: ill.mimeType,
    })),
  );
  const base: UserExerciseView = {
    id: item.id,
    exerciseType: item.exerciseType,
    difficultyLevel: item.difficultyLevel,
    maxPoints: item.maxPoints,
    title: item.title,
    description: item.description,
    illustrations: illustrations.length ? illustrations : undefined,
  };
  switch (item.exerciseType) {
    case "singleChoice":
    case "multipleChoice":
      return { ...base, options: item.options };
    case "trueFalse":
      return { ...base, statements: item.statements };
    case "matching":
      return {
        ...base,
        optionsRowFirst: item.optionsRowFirst,
        optionsRowSecond: item.optionsRowSecond,
      };
    case "openEnded":
      return base;
  }
}
