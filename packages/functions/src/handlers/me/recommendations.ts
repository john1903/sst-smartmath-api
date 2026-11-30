import { problem, withErrorBoundary } from "@smartmath/core/http";
import type { Handler } from "../exercises/shared";

const BASE_PATH = "/me/recommendations";

export const list: Handler = withErrorBoundary(async () => {
  return problem({
    status: 501,
    title: "Not Implemented",
    detail: "Personalised recommendations are not yet implemented.",
    instance: BASE_PATH,
  });
});
