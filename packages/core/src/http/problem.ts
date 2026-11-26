import type { APIGatewayProxyResultV2 } from "aws-lambda";
import type { ZodError } from "zod";

export interface ProblemDetail {
  status: number;
  title: string;
  type?: string;
  detail?: string;
  instance?: string;
  errors?: { field?: string; message: string }[];
}

export function problem(p: ProblemDetail): APIGatewayProxyResultV2 {
  const body = {
    type: p.type ?? "about:blank",
    status: p.status,
    title: p.title,
    ...(p.detail !== undefined ? { detail: p.detail } : {}),
    ...(p.instance !== undefined ? { instance: p.instance } : {}),
    ...(p.errors !== undefined ? { errors: p.errors } : {}),
  };
  return {
    statusCode: p.status,
    headers: { "content-type": "application/problem+json" },
    body: JSON.stringify(body),
  };
}

export function ok(json: unknown, status = 200): APIGatewayProxyResultV2 {
  return {
    statusCode: status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(json),
  };
}

export function forbidden(
  detail?: string,
  instance?: string,
): APIGatewayProxyResultV2 {
  return problem({
    status: 403,
    title: "Forbidden",
    detail,
    instance,
  });
}

export function badRequest(
  error: ZodError,
  instance?: string,
): APIGatewayProxyResultV2 {
  return problem({
    status: 400,
    title: "Invalid request body",
    instance,
    errors: error.issues.map((i) => ({
      field: i.path.join("."),
      message: i.message,
    })),
  });
}

export function notFound(
  resource: string,
  instance?: string,
): APIGatewayProxyResultV2 {
  return problem({
    status: 404,
    title: `${resource} not found`,
    instance,
  });
}

export function internalError(
  detail?: string,
  instance?: string,
): APIGatewayProxyResultV2 {
  return problem({
    status: 500,
    title: "Internal server error",
    detail,
    instance,
  });
}

export function invalidCursor(instance?: string): APIGatewayProxyResultV2 {
  return problem({
    status: 400,
    title: "Invalid cursor",
    detail: "The provided cursor is malformed.",
    instance,
  });
}

export function invalidQueryParams(
  error: ZodError,
  instance?: string,
): APIGatewayProxyResultV2 {
  return problem({
    status: 400,
    title: "Invalid query parameters",
    instance,
    errors: error.issues.map((i) => ({
      field: i.path.join("."),
      message: i.message,
    })),
  });
}

export function isDynamoValidationException(err: unknown): boolean {
  return (
    !!err &&
    typeof err === "object" &&
    "name" in err &&
    (err as { name?: string }).name === "ValidationException"
  );
}

export function withErrorBoundary<E extends { rawPath?: string }>(
  handler: (event: E) => Promise<APIGatewayProxyResultV2>,
): (event: E) => Promise<APIGatewayProxyResultV2> {
  return async (event) => {
    try {
      return await handler(event);
    } catch (err) {
      console.error("Unhandled handler error", err);
      return internalError(undefined, event.rawPath);
    }
  };
}
