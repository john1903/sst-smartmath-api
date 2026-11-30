import { problem, withErrorBoundary } from "@smartmath/core/http";
import type { Handler } from "../exercises/shared";

const BASE_PATH = "/me/answers/stats";

export const stats: Handler = withErrorBoundary(async () => {
  return problem({
    status: 501,
    title: "Not Implemented",
    detail: "Answer statistics aggregation is not yet implemented.",
    instance: BASE_PATH,
  });
});
