import { problem, withErrorBoundary } from "@smartmath/core/http";
import type { Handler } from "../exercises/shared";

const BASE_PATH = "/me/reports";

export const list: Handler = withErrorBoundary(async () => {
  return problem({
    status: 501,
    title: "Not Implemented",
    detail: "Progress report listing is not yet implemented.",
    instance: BASE_PATH,
  });
});

export const create: Handler = withErrorBoundary(async () => {
  return problem({
    status: 501,
    title: "Not Implemented",
    detail: "Progress report generation is not yet implemented.",
    instance: BASE_PATH,
  });
});
