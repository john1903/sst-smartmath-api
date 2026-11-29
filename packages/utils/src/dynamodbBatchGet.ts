import { BatchGetCommand } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./dynamodb";

const MAX_ATTEMPTS = 5;

export async function batchGetAll(
  requestItems: Record<string, { Keys: Record<string, unknown>[] }>,
): Promise<Record<string, Record<string, unknown>[]>> {
  const tables = Object.keys(requestItems).filter(
    (t) => requestItems[t].Keys.length > 0,
  );
  const result: Record<string, Record<string, unknown>[]> = {};
  for (const table of tables) result[table] = [];
  if (!tables.length) return result;

  let request: Record<string, { Keys: Record<string, unknown>[] }> = Object.fromEntries(
    tables.map((t) => [t, requestItems[t]]),
  );
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const res = await ddb.send(new BatchGetCommand({ RequestItems: request }));
    for (const table of tables) {
      for (const row of res.Responses?.[table] ?? []) result[table].push(row);
    }
    const unprocessed = res.UnprocessedKeys ?? {};
    if (!Object.keys(unprocessed).length) return result;
    if (attempt === MAX_ATTEMPTS - 1) {
      throw new Error("batchGetAll: BatchGet did not converge after retries");
    }
    await new Promise((r) => setTimeout(r, 50 * 2 ** attempt));
    request = unprocessed as Record<string, { Keys: Record<string, unknown>[] }>;
  }
  return result;
}
