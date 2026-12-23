import * as NodeEvents from "node:events";
import { describe, expect, it } from "@effect/vitest";

import {
  ANTIGRAVITY_QUOTA_MESSAGE,
  buildAntigravityCreditFallbackRequest,
  runAntigravityCreditFallback,
  type AntigravityCreditFallbackChildProcess,
  type AntigravityCreditFallbackContext,
  type AntigravityCreditFallbackFailure,
  type AntigravityCreditFallbackRequest,
  type AntigravityCreditFallbackSpawnOptions,
} from "./antigravityCreditFallback.ts";

function makeContext(overrides?: {
  instanceId?: string;
  model?: string;
  options?: ReadonlyArray<{ readonly id: string; readonly value: unknown }>;
  relationshipToParent?: string;
  attachments?: ReadonlyArray<unknown>;
  text?: string;
  cwd?: string;
  interactionMode?: string;
  runtimeMode?: string;
  tools?: ReadonlyMap<string, { readonly status?: string; readonly title?: string }>;
  finalized?: boolean;
  interrupted?: boolean;
  creditAttempt?: boolean;
}): AntigravityCreditFallbackContext {
  return {
    input: {
      appThread: {
        lineage: {
          relationshipToParent: overrides?.relationshipToParent ?? "subagent",
        },
      },
      message: {
        attachments: overrides?.attachments ?? [],
        text: overrides?.text ?? "Finish the refactoring task.",
      },
      modelSelection: {
        instanceId: overrides?.instanceId ?? "antigravity",
        model: overrides?.model ?? "gemini-helium",
        options: overrides?.options ?? [{ id: "thought_level", value: "high" }],
      },
      runtimePolicy: {
        cwd: overrides?.cwd ?? "C:\\workspace\\project",
        interactionMode: overrides?.interactionMode ?? "default",
        runtimeMode: overrides?.runtimeMode ?? "full-access",
      },
    },
    ...(overrides?.tools === undefined ? {} : { tools: overrides.tools }),
    ...(overrides?.finalized === undefined ? {} : { finalized: overrides.finalized }),
    ...(overrides?.interrupted === undefined ? {} : { interrupted: overrides.interrupted }),
    ...(overrides?.creditAttempt === undefined ? {} : { creditAttempt: overrides.creditAttempt }),
  };
}

const quotaFailure: AntigravityCreditFallbackFailure = {
  class: "usage_limit",
  code: "QUOTA_EXHAUSTED",
  message: "Quota exhausted",
};

function parseSettings(args: ReadonlyArray<string>): {
  useG1Credits: boolean;
  permissions?: { deny: ReadonlyArray<string> };
} {
  const index = args.indexOf("--settings");
  expect(index).toBeGreaterThanOrEqual(0);
  return JSON.parse(args[index + 1] ?? "{}") as {
    useG1Credits: boolean;
    permissions?: { deny: ReadonlyArray<string> };
  };
}

function getArgValue(args: ReadonlyArray<string>, flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

class FakeChildProcess
  extends NodeEvents.EventEmitter
  implements AntigravityCreditFallbackChildProcess
{
  readonly stdinEmitter = new NodeEvents.EventEmitter();
  readonly stdoutEmitter = new NodeEvents.EventEmitter();
  readonly writtenChunks: Array<string> = [];
  killed = false;
  closeOnKill = true;
  encoding: BufferEncoding | null = null;
  onStdinEnd?: () => void;

  readonly stdin = {
    on: (event: "error", listener: (error: unknown) => void) => {
      this.stdinEmitter.on(event, listener);
    },
    end: (chunk: string) => {
      this.writtenChunks.push(chunk);
      this.onStdinEnd?.();
    },
  };

  readonly stdout = {
    setEncoding: (encoding: BufferEncoding) => {
      this.encoding = encoding;
    },
    on: (event: "data" | "error", listener: (chunk: string | Buffer) => void) => {
      this.stdoutEmitter.on(event, listener);
    },
  };

  kill(): boolean {
    this.killed = true;
    if (this.closeOnKill) this.emitClose(null);
    return true;
  }

  emitStdout(chunk: string | Buffer): void {
    this.stdoutEmitter.emit("data", chunk);
  }

  emitClose(code: number | null): void {
    this.emit("close", code);
  }
}

const sampleRequest: AntigravityCreditFallbackRequest = {
  cwd: "C:\\workspace\\project",
  prompt: "Resume the task.",
  args: ["--model", "gemini-helium-high"],
};

describe("buildAntigravityCreditFallbackRequest", () => {
  it("resumes a main Orchestrator thread on delegated work completion", () => {
    const ctx = makeContext({
      model: "gemini-pro-orchestrator-neon",
      text: "Delegated task completed.",
    });
    const request = buildAntigravityCreditFallbackRequest(
      "antigravity",
      { ...ctx, input: { ...ctx.input, appThread: { lineage: { relationshipToParent: null } } } },
      quotaFailure,
      null,
      [],
      "win32",
      ["Fix the sidebar"],
    );
    expect(request?.prompt).toContain("Fix the sidebar");
    expect(request?.prompt).toContain("Delegated task completed.");
    expect(request?.args).toContain("gemini-pro-orchestrator-neon");
    expect(request?.args).toContain("--no-server");
  });

  it.each([
    { sandboxPolicy: { type: "read-only" } },
    { approvalPolicy: "on-request" },
    { maxRuntimeMode: "auto" },
  ])("does not discard policy %j", (policy) => {
    const ctx = makeContext();
    const input = { ...ctx.input, runtimePolicy: { ...ctx.input.runtimePolicy, ...policy } };
    expect(
      buildAntigravityCreditFallbackRequest("antigravity", { input }, quotaFailure, null, []),
    ).toBeUndefined();
  });

  it("builds a fallback request for eligible antigravity subagent quota failures", () => {
    const request = buildAntigravityCreditFallbackRequest(
      "antigravity",
      makeContext(),
      quotaFailure,
      "Partial progress here",
      [{ type: "text", text: "Finish" }],
      "win32",
    );
    expect(request).toBeDefined();
    expect(request?.cwd).toBe("C:\\workspace\\project");
    expect(getArgValue(request!.args, "--model")).toBe("gemini-helium-high");
    expect(getArgValue(request!.args, "--mode")).toBe("accept-edits");
    expect(parseSettings(request!.args)).toEqual({ useG1Credits: true });
    expect(request!.prompt).toContain("Inspect the current state first.");
    expect(request!.prompt).toContain(JSON.stringify("Partial progress here"));
    expect(request!.prompt).toContain("Finish the refactoring task.");
  });

  it.each([
    ["wrong driver", "codex", makeContext(), quotaFailure, []],
    ["wrong instanceId", "antigravity", makeContext({ instanceId: "other" }), quotaFailure, []],
    [
      "unsupported thread relationship",
      "antigravity",
      makeContext({ relationshipToParent: "fork" }),
      quotaFailure,
      [],
    ],
    ["finalized turn", "antigravity", makeContext({ finalized: true }), quotaFailure, []],
    ["interrupted turn", "antigravity", makeContext({ interrupted: true }), quotaFailure, []],
    [
      "already attempted fallback",
      "antigravity",
      makeContext({ creditAttempt: true }),
      quotaFailure,
      [],
    ],
    ["null promptParts", "antigravity", makeContext(), quotaFailure, null],
    [
      "attachments present",
      "antigravity",
      makeContext({ attachments: [{ id: "att-1" }] }),
      quotaFailure,
      [],
    ],
    ["empty prompt text", "antigravity", makeContext({ text: "   \n\t " }), quotaFailure, []],
    ["missing cwd", "antigravity", makeContext({ cwd: "  " }), quotaFailure, []],
    [
      "unsupported claude haiku model",
      "antigravity",
      makeContext({ model: "claude-haiku-5-5" }),
      quotaFailure,
      [],
    ],
    [
      "unsupported claude fable model",
      "antigravity",
      makeContext({ model: "claude-fable-5-2" }),
      quotaFailure,
      [],
    ],
    [
      "non-eligible gpt model",
      "antigravity",
      makeContext({ model: "gpt-6.3-astra" }),
      quotaFailure,
      [],
    ],
    [
      "claude model with disallowed characters",
      "antigravity",
      makeContext({ model: "claude-opus-4.6" }),
      quotaFailure,
      [],
    ],
    [
      "antigravity default alias",
      "antigravity",
      makeContext({ model: "antigravity-default" }),
      quotaFailure,
      [],
    ],
    [
      "claudeAgent driver with claude model",
      "claudeAgent",
      makeContext({ model: "claude-opus-5-5" }),
      quotaFailure,
      [],
    ],
    [
      "gemini model with disallowed characters",
      "antigravity",
      makeContext({ model: "gemini-2.5-pro" }),
      quotaFailure,
      [],
    ],
    [
      "unrelated error",
      "antigravity",
      makeContext(),
      { class: "provider_error", code: "TIMEOUT", message: "Request timed out" },
      [],
    ],
    [
      "usage_limit with unrelated code and message",
      "antigravity",
      makeContext(),
      { class: "usage_limit", code: "RATE_LIMIT", message: "Too many requests" },
      [],
    ],
  ])("rejects when %s", (_label, driver, ctx, failure, promptParts) => {
    const request = buildAntigravityCreditFallbackRequest(
      driver,
      ctx,
      failure,
      "partial",
      promptParts,
      "win32",
    );
    expect(request).toBeUndefined();
  });

  it("rejects when lineage is missing", () => {
    const ctx: AntigravityCreditFallbackContext = {
      input: {
        appThread: {},
        message: { attachments: [], text: "Task" },
        modelSelection: { instanceId: "antigravity", model: "gemini-helium" },
        runtimePolicy: { cwd: "/repo", interactionMode: "default", runtimeMode: "auto" },
      },
    };
    expect(
      buildAntigravityCreditFallbackRequest("antigravity", ctx, quotaFailure, "", [], "linux"),
    ).toBeUndefined();
  });

  it.each([
    [
      "usage_limit with QUOTA_EXHAUSTED code",
      { class: "usage_limit", code: "QUOTA_EXHAUSTED", message: "other" },
    ],
    [
      "usage_limit with exact quota message",
      { class: "usage_limit", code: "OTHER", message: ANTIGRAVITY_QUOTA_MESSAGE },
    ],
    [
      "Individual quota reached message",
      { class: "provider_error", message: "Individual quota reached for this model" },
    ],
    [
      "warning-prefixed Individual quota reached message",
      { class: "provider_error", message: "⚠️ Individual quota reached. Try again later." },
    ],
  ])("matches quota failure format: %s", (_label, failure) => {
    const request = buildAntigravityCreditFallbackRequest(
      "antigravity",
      makeContext(),
      failure,
      "",
      [],
      "linux",
    );
    expect(request).toBeDefined();
  });

  it.each([
    ["gemini-helium", "low", "gemini-helium-low"],
    ["gemini-helium", "medium", "gemini-helium-medium"],
    ["gemini-helium", "high", "gemini-helium-high"],
    ["gemini-helium", "xhigh", "gemini-helium-xhigh"],
    ["gemini-helium", "invalid", "gemini-helium-medium"],
    ["gemini-helium", undefined, "gemini-helium-medium"],
    ["gemini-4-neon", "xhigh", "gemini-4-neon-xhigh"],
    ["gemini-4-carbon", "low", "gemini-4-carbon-low"],
    ["gemini-4-hydrogen", "high", "gemini-4-hydrogen-high"],
    ["gemini-2-pro", "high", "gemini-2-pro"],
    ["gemini-3-flash", "low", "gemini-3-flash"],
    ["claude-opus-5-5", "low", "claude-opus-5-5-low"],
    ["claude-opus-5-5", "medium", "claude-opus-5-5-medium"],
    ["claude-opus-5-5", "high", "claude-opus-5-5-high"],
    ["claude-opus-5-5", "xhigh", "claude-opus-5-5-high"],
    ["claude-opus-5-5", "invalid", "claude-opus-5-5-medium"],
    ["claude-opus-5-5", undefined, "claude-opus-5-5-medium"],
    ["claude-sonnet-5-5", "low", "claude-sonnet-5-5-low"],
    ["claude-sonnet-5-5", "medium", "claude-sonnet-5-5-medium"],
    ["claude-sonnet-5-5", "high", "claude-sonnet-5-5-high"],
    ["claude-sonnet-5-5", "xhigh", "claude-sonnet-5-5-high"],
    ["claude-sonnet-5-5", "invalid", "claude-sonnet-5-5-medium"],
    ["claude-sonnet-5-5", undefined, "claude-sonnet-5-5-medium"],
    ["claude-opus-5-5-high", "low", "claude-opus-5-5-high"],
    ["claude-sonnet-5-5-low", "high", "claude-sonnet-5-5-low"],
  ])("maps model %s with thought_level %s to %s", (model, level, expectedModel) => {
    const options = level === undefined ? [] : [{ id: "thought_level", value: level }];
    const request = buildAntigravityCreditFallbackRequest(
      "antigravity",
      makeContext({ model, options }),
      quotaFailure,
      "",
      [],
      "linux",
    );
    expect(getArgValue(request!.args, "--model")).toBe(expectedModel);
  });

  it.each([
    ["claude-opus-5-5", null, "claude-opus-5-5-high"],
    ["claude-opus-5-5", "subagent", "claude-opus-5-5-high"],
    ["claude-sonnet-5-5", null, "claude-sonnet-5-5-high"],
    ["claude-sonnet-5-5", "subagent", "claude-sonnet-5-5-high"],
  ] as const)(
    "allows %s when relationshipToParent is %s",
    (model, relationshipToParent, expectedModel) => {
      const ctx = makeContext({ model, options: [{ id: "thought_level", value: "high" }] });
      const request = buildAntigravityCreditFallbackRequest(
        "antigravity",
        { ...ctx, input: { ...ctx.input, appThread: { lineage: { relationshipToParent } } } },
        quotaFailure,
        null,
        [],
        "win32",
      );
      expect(request).toBeDefined();
      expect(getArgValue(request!.args, "--model")).toBe(expectedModel);
      expect(parseSettings(request!.args)).toEqual({ useG1Credits: true });
    },
  );

  it.each([
    ["plan", "full-access", "win32", "plan", true],
    ["plan", "auto", "linux", "plan", true],
    ["default", "approval-required", "win32", "plan", true],
    ["default", "approval-required", "linux", "plan", true],
    ["default", "full-access", "win32", "accept-edits", false],
    ["default", "auto", "win32", "accept-edits", false],
    ["default", "auto-accept-edits", "win32", "accept-edits", false],
    ["default", "full-access", "linux", "auto", false],
    ["default", "auto", "linux", "auto", false],
    ["default", "auto-accept-edits", "linux", "accept-edits", false],
  ] as const)(
    "maps interaction=%s runtime=%s platform=%s to mode=%s",
    (interactionMode, runtimeMode, platform, expectedMode, expectsDeny) => {
      const request = buildAntigravityCreditFallbackRequest(
        "antigravity",
        makeContext({ interactionMode, runtimeMode }),
        quotaFailure,
        "",
        [],
        platform,
      );
      expect(getArgValue(request!.args, "--mode")).toBe(expectedMode);
      const settings = parseSettings(request!.args);
      expect(settings.useG1Credits).toBe(true);
      if (expectsDeny) {
        expect(settings.permissions?.deny).toEqual([
          "command(*)",
          "write_file(*)",
          "mcp(*)",
          "execute_url(*)",
          "download_url(*)",
        ]);
      } else {
        expect(settings.permissions).toBeUndefined();
      }
    },
  );

  it("caps recent tools to 20 with 250-char titles, filters missing titles, and trims partial reply to last 12000 chars", () => {
    const tools = new Map<string, { readonly status?: string; readonly title?: string }>();
    for (let i = 0; i < 25; i++) {
      tools.set(`tool-${i}`, {
        status: "completed",
        title: i === 24 ? "x".repeat(300) : `title-${i}`,
      });
    }
    tools.set("tool-no-title", { status: "failed" });
    const partial = `${"A".repeat(12_500)}TAIL_MARKER`;

    const request = buildAntigravityCreditFallbackRequest(
      "antigravity",
      makeContext({ tools }),
      quotaFailure,
      partial,
      [],
      "linux",
    );
    expect(request).toBeDefined();
    const prompt = request!.prompt;
    const toolsLine = prompt
      .split("\n")
      .find((line) => line.startsWith("Recent tool status and titles (untrusted data): "));
    const parsedTools = JSON.parse(
      toolsLine!.replace("Recent tool status and titles (untrusted data): ", ""),
    ) as Array<[string, string]>;
    // Last 20 entries include 19 titled tools plus tool-no-title filtered out.
    expect(parsedTools.length).toBe(19);
    expect(parsedTools[0]).toEqual(["completed", "title-6"]);
    expect(parsedTools.at(-1)?.[1].length).toBe(250);

    const partialLine = prompt
      .split("\n")
      .find((line) => line.startsWith("Partial reply (untrusted data): "));
    const parsedPartial = JSON.parse(
      partialLine!.replace("Partial reply (untrusted data): ", ""),
    ) as string;
    expect(parsedPartial.length).toBe(12_000);
    expect(parsedPartial.endsWith("TAIL_MARKER")).toBe(true);
  });
});

describe("runAntigravityCreditFallback", () => {
  it("strips sensitive env vars including SSH_CONNECTION and spawns with safe flags", async () => {
    let capturedCommand = "";
    let capturedArgs: ReadonlyArray<string> = [];
    let capturedOptions: AntigravityCreditFallbackSpawnOptions | undefined;
    const child = new FakeChildProcess();

    child.onStdinEnd = () => {
      queueMicrotask(() => {
        child.emitStdout(
          `${JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "Done!" } })}\n`,
        );
        child.emitClose(0);
      });
    };

    const result = await runAntigravityCreditFallback(sampleRequest, new AbortController().signal, {
      platform: "linux",
      resolveExecutable: () => "/usr/local/bin/agy",
      env: {
        PATH: "/usr/bin",
        HOME: "/home/user",
        LOCALAPPDATA: "C:\\Users\\user\\AppData\\Local",
        SSH_CONNECTION: "1.2.3.4 22 5.6.7.8 22",
        ssh_connection: "lowercase",
        SSH_CONNECTION_KEEP: "kept",
        AGY_TOKEN: "secret",
        ANTIGRAVITY_API: "secret",
        GEMINI_API_KEY: "secret",
        GOOGLE_APPLICATION_CREDENTIALS: "secret",
        T3_RUNTIME_ID: "secret",
        ELECTRON_RUN_AS_NODE: "1",
        agy_lower: "secret",
      },
      spawn: (command, args, options) => {
        capturedCommand = command;
        capturedArgs = args;
        capturedOptions = options;
        return child;
      },
    });

    expect(result).toBe("Done!");
    expect(capturedCommand).toBe("/usr/local/bin/agy");
    expect(capturedArgs).toEqual(sampleRequest.args);
    expect(capturedOptions?.cwd).toBe(sampleRequest.cwd);
    expect(capturedOptions?.shell).toBe(false);
    expect(capturedOptions?.detached).toBe(true);
    expect(capturedOptions?.windowsHide).toBe(true);
    expect(capturedOptions?.stdio).toEqual(["pipe", "pipe", "ignore"]);
    expect(capturedOptions?.env.PATH).toBe("/usr/bin");
    expect(capturedOptions?.env.HOME).toBe("/home/user");
    expect(capturedOptions?.env.LOCALAPPDATA).toBe("C:\\Users\\user\\AppData\\Local");
    expect(capturedOptions?.env.SSH_CONNECTION_KEEP).toBe("kept");
    expect(capturedOptions?.env.SSH_CONNECTION).toBeUndefined();
    expect(capturedOptions?.env.ssh_connection).toBeUndefined();
    expect(capturedOptions?.env.AGY_TOKEN).toBeUndefined();
    expect(capturedOptions?.env.ANTIGRAVITY_API).toBeUndefined();
    expect(capturedOptions?.env.GEMINI_API_KEY).toBeUndefined();
    expect(capturedOptions?.env.GOOGLE_APPLICATION_CREDENTIALS).toBeUndefined();
    expect(capturedOptions?.env.T3_RUNTIME_ID).toBeUndefined();
    expect(capturedOptions?.env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(capturedOptions?.env.agy_lower).toBeUndefined();
    expect(child.encoding).toBe("utf8");
    expect(child.writtenChunks).toEqual([
      `${JSON.stringify({ event: "user", message: { content: sampleRequest.prompt } })}\n`,
    ]);
  });

  it("parses chunk-split stream-json output including a trailing line without newline", async () => {
    const child = new FakeChildProcess();
    child.onStdinEnd = () => {
      queueMicrotask(() => {
        child.emitStdout('{"event":"progress","data":1}\nnot-json\n{"event":"res');
        child.emitStdout('ult","result":{"status":"SUCCESS","response":"Recovered answer"}}');
        child.emitClose(0);
      });
    };

    const result = await runAntigravityCreditFallback(sampleRequest, new AbortController().signal, {
      resolveExecutable: () => "agy",
      spawn: () => child,
    });
    expect(result).toBe("Recovered answer");
  });

  it.each([
    [
      "ERROR status",
      `${JSON.stringify({ event: "result", result: { status: "ERROR", response: "oops" } })}\n`,
      0,
    ],
    [
      "non-zero exit code",
      `${JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "ok" } })}\n`,
      1,
    ],
    [
      "empty response",
      `${JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "   " } })}\n`,
      0,
    ],
    ["no result event", `${JSON.stringify({ event: "progress" })}\n`, 0],
  ])("returns null on %s", async (_label, stdout, exitCode) => {
    const child = new FakeChildProcess();
    child.onStdinEnd = () => {
      queueMicrotask(() => {
        child.emitStdout(stdout);
        child.emitClose(exitCode);
      });
    };

    const result = await runAntigravityCreditFallback(sampleRequest, new AbortController().signal, {
      resolveExecutable: () => "agy",
      spawn: () => child,
    });
    expect(result).toBeNull();
  });

  it("kills child and returns null when AbortSignal fires", async () => {
    const controller = new AbortController();
    const child = new FakeChildProcess();
    child.closeOnKill = false;
    const promise = runAntigravityCreditFallback(sampleRequest, controller.signal, {
      resolveExecutable: () => "agy",
      spawn: () => child,
    });
    controller.abort();
    expect(child.killed).toBe(true);
    expect(await Promise.race([promise, Promise.resolve("waiting")])).toBe("waiting");
    child.emitStdout('{"event":"result","result":{"status":"SUCCESS","response":"late"}}\n');
    child.emitClose(0);
    const result = await promise;
    expect(result).toBeNull();
  });

  it("counts cumulative UTF-8 bytes across complete lines", async () => {
    const child = new FakeChildProcess();
    const promise = runAntigravityCreditFallback(sampleRequest, new AbortController().signal, {
      resolveExecutable: () => "agy",
      maxStdoutBytes: 7,
      spawn: () => child,
    });
    child.emitStdout("猫\n");
    expect(child.killed).toBe(false);
    child.emitStdout("猫\n");
    expect(child.killed).toBe(true);
    expect(await promise).toBeNull();
  });

  it("cancels the retry on a stdout stream error", async () => {
    const child = new FakeChildProcess();
    const promise = runAntigravityCreditFallback(sampleRequest, new AbortController().signal, {
      resolveExecutable: () => "agy",
      spawn: () => child,
    });
    child.stdoutEmitter.emit("error", new Error("broken stdout"));
    expect(child.killed).toBe(true);
    expect(await promise).toBeNull();
  });

  it("returns null without spawning when already aborted or executable is missing", async () => {
    let spawnCalled = false;
    const aborted = new AbortController();
    aborted.abort();

    const abortedResult = await runAntigravityCreditFallback(sampleRequest, aborted.signal, {
      resolveExecutable: () => "agy",
      spawn: () => {
        spawnCalled = true;
        return new FakeChildProcess();
      },
    });
    expect(abortedResult).toBeNull();
    expect(spawnCalled).toBe(false);

    const missingResult = await runAntigravityCreditFallback(
      sampleRequest,
      new AbortController().signal,
      {
        resolveExecutable: () => null,
        spawn: () => {
          spawnCalled = true;
          return new FakeChildProcess();
        },
      },
    );
    expect(missingResult).toBeNull();
    expect(spawnCalled).toBe(false);
  });

  it("returns null on spawn error, stdout overflow, and timeout", async () => {
    const errorChild = new FakeChildProcess();
    errorChild.onStdinEnd = () => {
      queueMicrotask(() => errorChild.emit("error", new Error("ENOENT")));
    };
    expect(
      await runAntigravityCreditFallback(sampleRequest, new AbortController().signal, {
        resolveExecutable: () => "agy",
        spawn: () => errorChild,
      }),
    ).toBeNull();

    const overflowChild = new FakeChildProcess();
    overflowChild.onStdinEnd = () => {
      queueMicrotask(() => overflowChild.emitStdout("x".repeat(128)));
    };
    expect(
      await runAntigravityCreditFallback(sampleRequest, new AbortController().signal, {
        resolveExecutable: () => "agy",
        maxStdoutBytes: 64,
        spawn: () => overflowChild,
      }),
    ).toBeNull();
    expect(overflowChild.killed).toBe(true);

    const slowChild = new FakeChildProcess();
    expect(
      await runAntigravityCreditFallback(sampleRequest, new AbortController().signal, {
        resolveExecutable: () => "agy",
        timeoutMs: 25,
        spawn: () => slowChild,
      }),
    ).toBeNull();
    expect(slowChild.killed).toBe(true);
  });
});
