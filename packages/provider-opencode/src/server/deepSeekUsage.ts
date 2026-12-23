import * as NodeSqlite from "node:sqlite";

import type { DeepSeekFreeUsage } from "@t3tools/contracts/providerUsageLimits";
import * as DateTime from "effect/DateTime";

function emptyPeriod() {
  return { requests: 0, input: 0, output: 0, reasoning: 0, cached: 0, cost: 0, limits: 0 };
}

function positive(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

// OpenCode 2 copies the parent's messages into a fork with identical sequence and
// creation time. Only suppress a copy when the matching original still exists.
const excludeForkCopies = `
  AND NOT EXISTS (
    SELECT 1 FROM session_v2 AS fork
    JOIN session_message AS original
      ON original.session_id = fork.fork_session_id AND original.seq = m.seq
      AND original.time_created = m.time_created
    WHERE fork.id = m.session_id AND fork.fork_session_id IS NOT NULL
      AND m.time_created < fork.time_created
  )`;

/** Host-local calendar windows. Project only counters and error metadata, never message bodies. */
export function readDeepSeekUsage(
  databasePath: string,
  nowMs: number,
): DeepSeekFreeUsage | undefined {
  const midnight = DateTime.startOf(
    DateTime.makeZonedUnsafe(nowMs, { timeZone: DateTime.zoneMakeLocal() }),
    "day",
  );
  const todayStart = DateTime.toEpochMillis(midnight);
  const weekStart = DateTime.toEpochMillis(DateTime.subtract(midnight, { days: 6 }));
  const today = emptyPeriod();
  const week = emptyPeriod();
  let lastLimit = 0;
  let lastSuccess = 0;
  let retryAt = 0;

  try {
    const db = new NodeSqlite.DatabaseSync(databasePath, { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 50");
      const hasForks = db
        .prepare("SELECT 1 FROM pragma_table_info('session_v2') WHERE name = 'fork_session_id'")
        .get();
      // Use session_message_time_created_idx and stream rows. OpenCode stats counts
      // failed assistant steps too, but not idle events, compactions or parts.
      const steps = db.prepare(`
        SELECT m.time_created, m.time_updated,
          data ->> '$.time.completed' AS completed,
          data ->> '$.tokens.input' AS input, data ->> '$.tokens.output' AS output,
          data ->> '$.tokens.reasoning' AS reasoning,
          data ->> '$.tokens.cache.read' AS cache_read,
          data ->> '$.tokens.cache.write' AS cache_write,
          data ->> '$.cost' AS cost,
          NULLIF(json_type(data, '$.error'), 'null') AS error,
          data ->> '$.error.status' AS status, data ->> '$.error.type' AS error_type,
          data ->> '$.error.retryAfterMs' AS delay,
          data ->> '$.retry.error.status' AS retry_status,
          data ->> '$.retry.error.type' AS retry_type,
          data ->> '$.retry.at' AS retry_at
        FROM session_message AS m
        WHERE m.time_created BETWEEN ? AND ? AND m.type = 'assistant'
          AND CASE WHEN json_valid(data) THEN
            data ->> '$.model.providerID' = 'opencode'
            AND data ->> '$.model.id' = 'deepseek-v4.1-flash-free'
          END
          ${hasForks ? excludeForkCopies : ""}
      `);
      for (const row of steps.iterate(weekStart, nowMs)) {
        const limit = row.status === 429 || row.error_type === "provider.free-limit";
        const retryLimit = row.retry_status === 429 || row.retry_type === "provider.free-limit";
        const completed = positive(row.completed);
        const observed = completed || positive(row.time_updated) || positive(row.time_created);
        const input = positive(row.input);
        const output = positive(row.output);
        const reasoning = positive(row.reasoning);
        const cached = positive(row.cache_read) + positive(row.cache_write);
        if ((limit || retryLimit) && observed >= lastLimit) {
          lastLimit = observed;
          retryAt =
            limit && positive(row.delay)
              ? observed + positive(row.delay)
              : retryLimit
                ? positive(row.retry_at)
                : 0;
        }
        if (!row.error && completed && input + output + reasoning + cached > 0) {
          lastSuccess = Math.max(lastSuccess, completed);
        }
        for (const period of positive(row.time_created) >= todayStart ? [today, week] : [week]) {
          period.requests++;
          period.input += input;
          period.output += output;
          period.reasoning += reasoning;
          period.cached += cached;
          period.cost += positive(row.cost);
          if (limit || retryLimit) period.limits++;
        }
      }
    } finally {
      db.close();
    }
  } catch {
    // The optional local database may be missing, locked or from an unsupported version.
    return undefined;
  }
  if (!week.requests) return undefined;
  return {
    today,
    week,
    ...(lastLimit && lastLimit <= nowMs
      ? { lastLimitAt: DateTime.formatIso(DateTime.makeUnsafe(lastLimit)) }
      : {}),
    ...(lastSuccess && lastSuccess <= nowMs
      ? { lastSuccessAt: DateTime.formatIso(DateTime.makeUnsafe(lastSuccess)) }
      : {}),
    ...(retryAt > lastLimit && retryAt <= 8.64e15 && lastSuccess < lastLimit
      ? { retryAt: DateTime.formatIso(DateTime.makeUnsafe(retryAt)) }
      : {}),
  };
}
