import * as NodeSqlite from "node:sqlite";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { readDeepSeekUsage } from "./deepSeekUsage.ts";

const model = { providerID: "opencode", id: "deepseek-v4.1-flash-free" };
const tokens = { input: 10, output: 2, reasoning: 3, cache: { read: 50, write: 5 } };
const localTime = (day: number, hour = 0) =>
  DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(
      { year: 2026, month: 12, day, hour },
      { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
    ),
  );
const now = localTime(23, 12);
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const fixture = Effect.gen(function* () {
  const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const filename = (yield* Path.Path).join(dir, "opencode.db");
  const db = yield* Effect.acquireRelease(
    Effect.sync(() => new NodeSqlite.DatabaseSync(filename)),
    (database) => Effect.sync(() => database.close()),
  );
  db.exec(`
    CREATE TABLE session_v2 (id TEXT PRIMARY KEY, fork_session_id TEXT, time_created INTEGER);
    CREATE TABLE session_message (session_id TEXT, seq INTEGER, type TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);
    CREATE INDEX session_message_time_created_idx ON session_message(time_created);
  `);
  let seq = 0;
  const add = (created: number, data: object, type = "assistant") => {
    db.prepare("INSERT INTO session_message VALUES ('original', ?, ?, ?, ?, ?)").run(
      ++seq,
      type,
      created,
      created + 10,
      JSON.stringify({ model, time: { created, completed: created + 5 }, ...data }),
    );
  };
  return { db, add, read: () => readDeepSeekUsage(filename, now) };
});

describe("OpenCode DeepSeek free usage", () => {
  it.effect(
    "counts local calendar steps, excluding fork copies, compactions and other providers",
    () =>
      Effect.gen(function* () {
        const { db, add, read } = yield* fixture;
        add(localTime(17) - 1, { tokens });
        add(now - 400, { tokens, model: { ...model, providerID: "other" } });
        add(now - 300, { tokens, model: { ...model, id: "deepseek-paid" } });
        add(now - 200, { tokens }, "compaction");
        db.exec(
          "INSERT INTO session_message VALUES ('original', 5, 'assistant', " +
            now +
            ", " +
            now +
            ", '{')",
        );
        assert.isUndefined(read());
        add(localTime(17), { tokens, cost: 0.01 });
        add(localTime(23), { tokens });
        db.prepare("INSERT INTO session_v2 VALUES ('fork','original',?)").run(now);
        db.exec(
          "INSERT INTO session_message SELECT 'fork',seq,type,time_created,time_updated,data FROM session_message WHERE session_id = 'original'",
        );
        const result = read();
        assert.deepEqual(result?.today, {
          requests: 1,
          input: 10,
          output: 2,
          reasoning: 3,
          cached: 55,
          cost: 0,
          limits: 0,
        });
        assert.deepEqual(result?.week, {
          requests: 2,
          input: 20,
          output: 4,
          reasoning: 6,
          cached: 110,
          cost: 0.01,
          limits: 0,
        });
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("uses the newest provider retry hint and clears it only on a later success", () =>
    Effect.gen(function* () {
      const { add, read } = yield* fixture;
      add(now - 5000, { tokens });
      add(now - 4000, { error: { type: "provider.free-limit", status: 429, retryAfterMs: 60000 } });
      add(now - 3500, { error: { type: "aborted", message: "429" } });
      const result = read();
      assert.equal(result?.today.requests, 3);
      assert.equal(result?.today.limits, 1);
      assert.equal(result?.lastLimitAt, iso(now - 3995));
      assert.equal(result?.retryAt, iso(now - 3995 + 60000));
      add(now - 3000, { error: { status: 429 } });
      assert.isUndefined(read()?.retryAt);
      add(now - 2000, { retry: { error: { status: 429 }, at: now + 15000 } });
      assert.equal(read()?.retryAt, iso(now + 15000));
      add(now - 1000, { tokens });
      const recovered = read();
      assert.equal(recovered?.today.limits, 3);
      assert.isUndefined(recovered?.retryAt);
      assert.equal(recovered?.lastSuccessAt, iso(now - 995));
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
