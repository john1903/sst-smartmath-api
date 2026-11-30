import { problem, withErrorBoundary } from "@smartmath/core/http";
import type { Handler } from "../exercises/shared";

const BASE_PATH = "/me/token-usage";

export const get: Handler = withErrorBoundary(async () => {
  return problem({
    status: 501,
    title: "Not Implemented",
    detail: "Token usage reporting is not yet implemented.",
    instance: BASE_PATH,
  });
});
