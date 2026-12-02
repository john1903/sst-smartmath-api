import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyEventV2WithJWTAuthorizer,
} from "aws-lambda";
import {
  DeleteObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { Resource } from "sst";
import Busboy from "busboy";
import { batchGetAll } from "@smartmath/utils/dynamodbBatchGet";
import { newId } from "@smartmath/utils/id";
import { presignedGetUrl, s3 } from "@smartmath/utils/s3";
import { CategoryItemSchema } from "@smartmath/core/static/categories";
import { RequirementItemSchema } from "@smartmath/core/static/requirements";
import type { StoredIllustration } from "@smartmath/core/exercises";
import type { LanguageCode } from "@smartmath/core/i18n";

type Translations = Partial<Record<LanguageCode, string>>;

export type Handler = (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
) => Promise<import("aws-lambda").APIGatewayProxyResultV2>;

export interface DenormResult {
  categoryTranslations: Translations;
  detailedRequirementTranslations: Record<string, Translations>;
  missingCategory: boolean;
  missingRequirementIds: string[];
}

export async function denormalizeReferences(
  categoryId: string,
  detailedRequirementIds: string[],
): Promise<DenormResult> {
  const uniqReqIds = [...new Set(detailedRequirementIds)];
  const catTable = Resource.Categories.name;
  const reqTable = Resource.Requirements.name;

  const responses = await batchGetAll({
    [catTable]: { Keys: [{ id: categoryId }] },
    [reqTable]: { Keys: uniqReqIds.map((id) => ({ id })) },
  });

  const catRow = responses[catTable]?.[0];
  const category = catRow ? CategoryItemSchema.safeParse(catRow) : undefined;

  const parsedReqs = (responses[reqTable] ?? [])
    .map((r) => RequirementItemSchema.safeParse(r))
    .filter((p): p is Extract<typeof p, { success: true }> => p.success)
    .map((p) => p.data);
  const reqById = new Map(parsedReqs.map((r) => [r.id, r]));

  const missingRequirementIds = uniqReqIds.filter((id) => !reqById.has(id));

  const detailedRequirementTranslations: Record<string, Translations> = {};
  for (const r of parsedReqs) {
    detailedRequirementTranslations[r.id] = r.translations;
  }

  return {
    categoryTranslations: category?.success ? category.data.translations : {},
    detailedRequirementTranslations,
    missingCategory: !category?.success,
    missingRequirementIds,
  };
}

export function presignIllustrationUri(s3Key: string): Promise<string> {
  return presignedGetUrl(Resource.Uploads.name, s3Key);
}

export function isConditionFailed(err: unknown): boolean {
  const e = err as { name?: string; CancellationReasons?: { Code?: string }[] } | null;
  if (e?.name === "ConditionalCheckFailedException") return true;
  if (e?.name === "TransactionCanceledException") {
    return Boolean(e.CancellationReasons?.some((r) => r.Code === "ConditionalCheckFailed"));
  }
  return false;
}

export interface ExerciseFilterExpression {
  expr?: string;
  values: Record<string, unknown>;
}

export function buildExerciseFilterExpression(filters: {
  query?: string;
  categoryId?: string;
  exerciseType?: string;
  difficultyLevel?: string;
}): ExerciseFilterExpression {
  const clauses: string[] = [];
  const values: Record<string, unknown> = {};
  if (filters.query) {
    clauses.push("contains(titleSearchable, :q)");
    values[":q"] = filters.query.toLowerCase();
  }
  if (filters.categoryId) {
    clauses.push("categoryId = :cid");
    values[":cid"] = filters.categoryId;
  }
  if (filters.exerciseType) {
    clauses.push("exerciseType = :et");
    values[":et"] = filters.exerciseType;
  }
  if (filters.difficultyLevel) {
    clauses.push("difficultyLevel = :dl");
    values[":dl"] = filters.difficultyLevel;
  }
  return { expr: clauses.length ? clauses.join(" AND ") : undefined, values };
}

const MAX_ILLUSTRATION_BYTES = 5 * 1024 * 1024;
export const MAX_ILLUSTRATIONS = 5;

export type MultipartFile = { fileName: string; mimeType: string; body: Buffer };

export function isMultipart(headers: Record<string, string | undefined>): boolean {
  const ct = headers["content-type"] ?? headers["Content-Type"] ?? "";
  return ct.toLowerCase().startsWith("multipart/form-data");
}

export function parseMultipartFiles(
  event: APIGatewayProxyEventV2,
): Promise<MultipartFile[]> {
  return new Promise((resolve, reject) => {
    const contentType =
      event.headers["content-type"] ?? event.headers["Content-Type"] ?? "";
    const busboy = Busboy({
      headers: { "content-type": contentType },
      limits: {
        fileSize: MAX_ILLUSTRATION_BYTES,
        files: MAX_ILLUSTRATIONS,
        fields: 0,
      },
    });

    const files: MultipartFile[] = [];
    let exceededLimit = false;

    busboy.on("file", (_field, stream, info) => {
      const chunks: Buffer[] = [];
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("limit", () => {
        exceededLimit = true;
      });
      stream.on("end", () => {
        files.push({
          fileName: info.filename,
          mimeType: info.mimeType,
          body: Buffer.concat(chunks),
        });
      });
    });

    busboy.on("error", reject);
    busboy.on("finish", () => {
      if (exceededLimit) {
        reject(Object.assign(new Error("Illustration too large"), { code: 413 }));
        return;
      }
      if (files.length === 0) {
        reject(new Error("At least one file part is required"));
        return;
      }
      resolve(files);
    });

    if (!event.isBase64Encoded) {
      reject(
        new Error(
          "multipart body must be base64-encoded (API Gateway binary media type not configured for multipart/form-data)",
        ),
      );
      return;
    }
    busboy.end(Buffer.from(event.body ?? "", "base64"));
  });
}

export async function uploadIllustrations(
  exerciseId: string,
  files: MultipartFile[],
): Promise<StoredIllustration[]> {
  return Promise.all(
    files.map(async (f) => {
      const id = newId();
      const s3Key = `exercises/${exerciseId}/illustrations/${id}/${f.fileName}`;
      await s3.send(
        new PutObjectCommand({
          Bucket: Resource.Uploads.name,
          Key: s3Key,
          Body: f.body,
          ContentType: f.mimeType,
        }),
      );
      return { id, fileName: f.fileName, mimeType: f.mimeType, s3Key };
    }),
  );
}

export async function deleteIllustrations(
  illustrations: StoredIllustration[],
): Promise<void> {
  await Promise.all(
    illustrations.map((ill) =>
      s3
        .send(
          new DeleteObjectCommand({
            Bucket: Resource.Uploads.name,
            Key: ill.s3Key,
          }),
        )
        .catch((err) => {
          console.error(
            `Failed to delete illustration S3 object ${ill.s3Key}`,
            err,
          );
        }),
    ),
  );
}
