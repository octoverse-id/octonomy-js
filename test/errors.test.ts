import { inspect } from "node:util";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  AmbiguousResolutionError,
  ApiError,
  type ApiErrorFields,
  AuthenticationError,
  ConflictError,
  ErrorCode,
  type ErrorCodeValue,
  FeatureDisabledError,
  ForbiddenError,
  isApiError,
  NotFoundError,
  OctonomyError,
  OctonomyWalkInterruptedError,
  type RequestContext,
  UnsupportedApiVersionError,
  ValidationError,
  VERSION,
} from "../src";
import { ERROR_TABLE, type ErrorEntry, type RetryPolicy } from "../src/error-table";
import { fixture, makeClient, replay } from "./helpers";

const token = "svc_secret_token_9c1e";

async function caught(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => expect.unreachable("should have been rejected"),
    (error: unknown) => error,
  );
}

function rendered(error: unknown): string[] {
  return [
    String(error),
    inspect(error, { depth: Infinity, showHidden: true }),
    JSON.stringify(error),
  ];
}

function envelope(code: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    error: { code, message: `server says ${code}`, details: {}, request_id: "req_1", ...extra },
  };
}

type ApiClass = abstract new (message: string, fields: ApiErrorFields) => ApiError;

const SERVER_CODES: Array<[ErrorCodeValue, number, ApiClass]> = [
  ["validation_error", 400, ValidationError],
  ["authentication_required", 401, AuthenticationError],
  ["forbidden", 403, ForbiddenError],
  ["not_found", 404, NotFoundError],
  ["conflict", 409, ConflictError],
  ["tenant_mismatch", 400, ValidationError],
  ["application_mismatch", 400, ValidationError],
  ["inactive_tag", 400, ValidationError],
  ["scope_immutable", 409, ConflictError],
  ["namespace_not_supported", 400, UnsupportedApiVersionError],
  ["namespace_invalid", 400, ValidationError],
  ["namespaced_writes_disabled", 403, FeatureDisabledError],
  ["namespace_api_disabled", 503, FeatureDisabledError],
  ["ambiguous_resolution", 400, AmbiguousResolutionError],
];

describe("server codes", () => {
  it("covers every code ErrorCode declares", () => {
    expect(SERVER_CODES.map(([code]) => code).sort()).toEqual(Object.values(ErrorCode).sort());
  });

  it.each(SERVER_CODES)("maps %s (HTTP %i) to its class on a read", async (code, status, Class) => {
    const server = makeClient([{ status, data: envelope(code) }], { apiVersion: "v2" });

    const error = (await caught(server.client.tags.get("tag_1"))) as ApiError;

    expect(error).toBeInstanceOf(Class);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toBeInstanceOf(OctonomyError);
    expect(isApiError(error, code)).toBe(true);
    expect(error.code).toBe(code);
    expect(error.statusCode).toBe(status);
    expect(error.serverMessage).toBe(`server says ${code}`);
    expect(error.requestId).toBe("req_1");
    expect(error.sideEffects).toBe("none");
    expect(error.retryable).toBe(false);
    expect(error.message).toBe(
      `[${code}] GET /api/v2/tags/tag_1: HTTP ${status}: server says ${code}. ` +
        `Nothing changed on the server. Fix: ${error.fix}`,
    );
    expect(error.fix).not.toBe("");
    expect(error.docsUrl).toBe(
      `https://github.com/octoverse-id/octonomy-js/blob/v${VERSION}/docs/errors.md#server-${code}`,
    );
  });

  it.each(SERVER_CODES)("reports the side effects of %s on a write", async (code, status) => {
    const server = makeClient([{ status, data: envelope(code) }], { apiVersion: "v2" });

    const error = (await caught(server.client.tags.update("tag_1", { name: "N" }))) as ApiError;

    // An enveloped 4xx was refused by the server; a 5xx may have half-run.
    const expected = status >= 500 ? "unknown" : "none";
    expect(error.sideEffects).toBe(expected);
    expect(error.retryable).toBe(false);
    if (expected === "unknown") {
      expect(error.message).toContain(
        'The write may have been applied: run tags.get("tag_1") to check before retrying.',
      );
    }
  });

  it("never suggests v1 or dropping the namespace for namespace_api_disabled (DX-10)", async () => {
    const server = makeClient([{ status: 503, data: envelope("namespace_api_disabled") }], {
      apiVersion: "v2",
    });

    const error = (await caught(
      server.client.tags.list({}, { namespace: { type: "merchant", id: "store-42" } }),
    )) as FeatureDisabledError;

    expect(error.fix).toContain("Keep the namespace");
    expect(error.fix).not.toMatch(/apiVersion: "v1"/);
    expect(error.retryable).toBe(false);
  });
});

// The same mapping, from responses captured off Octonomy 3.2.2 (make fixtures,
// test/fixtures-js/) rather than built envelopes: the codes the vendored corpus
// has no capture of, and the 404 a server without the route answers.
describe("captured from the server", () => {
  it("maps namespace_invalid to ValidationError with the server's details", async () => {
    const pair = fixture("js/v2/errors/namespace-invalid");
    const server = makeClient([replay(pair)], { apiVersion: "v2" });

    const error = (await caught(
      server.client.tags.list({}, { namespace: { type: "merchant", id: "store-42" } }),
    )) as ValidationError;

    expect(error).toBeInstanceOf(ValidationError);
    expect(error.code).toBe("namespace_invalid");
    expect(error.statusCode).toBe(400);
    expect(error.serverMessage).toBe("X-Namespace-Type requires X-Namespace-ID.");
    expect(error.details).toEqual({
      "X-Namespace-ID": ["This header is required when a namespace type is sent."],
    });
    expect(error.requestId).toBe(pair.response.headers["X-Request-ID"]);
  });

  it("maps scope_immutable to ConflictError: nothing changed, re-create instead", async () => {
    const server = makeClient([replay(fixture("js/v2/errors/scope-immutable"))], {
      apiVersion: "v2",
    });

    const error = (await caught(
      server.client.tags.update("tag_1", { name: "N" }),
    )) as ConflictError;

    expect(error).toBeInstanceOf(ConflictError);
    expect(isApiError(error, "scope_immutable")).toBe(true);
    expect(error.statusCode).toBe(409);
    expect(error.details).toEqual({
      application_id: ["This field is immutable; re-create the row in the target scope."],
    });
    expect(error.sideEffects).toBe("none");
    expect(error.retryable).toBe(false);
  });

  it("maps the unknown-route 404 page by status, with the request id and the v2 hint", async () => {
    const pair = fixture("js/v2/errors/unknown-route");
    expect(pair.response.headers["Content-Type"]).toMatch(/^text\/html/);
    const server = makeClient([replay(pair)], { apiVersion: "v2" });

    const error = (await caught(server.client.tags.get("tag_1"))) as NotFoundError;

    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.code).toBe("not_found");
    expect(error.serverMessage).toBeNull();
    expect(error.requestId).toBe(pair.response.headers["X-Request-ID"]);
    expect(error.message).toContain("HTTP 404 without an Octonomy error envelope");
    expect(error.message).not.toContain("<html");
    expect(error.fix).toContain('use `apiVersion: "v1"` with it');
  });
});

describe("responses without a known code", () => {
  it("names the request id for an unknown code and keeps a 5xx read retryable", async () => {
    const server = makeClient(
      [
        { status: 500, data: envelope("database_on_fire") },
        { status: 500, data: envelope("database_on_fire") },
      ],
      { apiVersion: "v2" },
    );

    const read = (await caught(server.client.tags.get("tag_1"))) as ApiError;
    const write = (await caught(server.client.tags.delete("tag_1"))) as ApiError;

    expect(read.constructor).toBe(ApiError);
    expect(read.code).toBe("database_on_fire");
    expect(read.fix).toContain('does not know the server code "database_on_fire"');
    expect(read.fix).toContain("request id req_1");
    expect(read.retryable).toBe(true);
    expect(read.docsUrl).toMatch(/#response-status-unknown_code$/);
    expect(write.sideEffects).toBe("unknown");
    expect(write.retryable).toBe(false);
  });

  const noEnvelope: Array<[number, string, ApiClass, boolean]> = [
    [400, "validation_error", ValidationError, false],
    [401, "authentication_required", AuthenticationError, false],
    [403, "forbidden", ForbiddenError, false],
    [404, "not_found", NotFoundError, false],
    [409, "conflict", ConflictError, false],
    [429, "http_429", ApiError, true],
    [502, "http_502", ApiError, true],
    [503, "http_503", ApiError, true],
  ];

  it.each(noEnvelope)("maps a bare %i by status", async (status, code, Class, retryableRead) => {
    const server = makeClient(
      [
        { status, data: "<html>upstream</html>", headers: { "X-Request-ID": "req_hdr" } },
        { status, data: "" },
      ],
      { apiVersion: "v2" },
    );

    const read = (await caught(server.client.tags.get("tag_1"))) as ApiError;
    const write = (await caught(server.client.tags.update("tag_1", { name: "N" }))) as ApiError;

    expect(read).toBeInstanceOf(Class);
    expect(read.code).toBe(code);
    expect(read.serverMessage).toBeNull();
    expect(read.requestId).toBe("req_hdr");
    expect(read.message).toContain(`HTTP ${status} without an Octonomy error envelope`);
    expect(read.message).not.toContain("upstream");
    expect(read.retryable).toBe(retryableRead);
    expect(read.sideEffects).toBe("none");
    expect(read.docsUrl).toMatch(/#response-status-no_envelope$/);
    expect(write.sideEffects).toBe("unknown");
    expect(write.retryable).toBe(false);
  });

  it("falls back to the X-Request-ID header when the envelope has no request id", async () => {
    const server = makeClient(
      [
        {
          status: 404,
          data: envelope("not_found", { request_id: undefined }),
          headers: { "X-Request-ID": "req_hdr" },
        },
      ],
      { apiVersion: "v2" },
    );
    const error = (await caught(server.client.tags.get("tag_1"))) as ApiError;
    expect(error.requestId).toBe("req_hdr");
  });

  it("gives a v2 404 without a namespace the version hint", async () => {
    const server = makeClient([{ status: 404, data: "" }], { apiVersion: "v2" });
    const error = (await caught(server.client.tags.get("tag_1"))) as ApiError;
    expect(error.fix).toContain('use `apiVersion: "v1"` with it');
  });

  it("never gives a namespaced 404 the v1 hint (DX-10)", async () => {
    const server = makeClient([{ status: 404, data: "" }], { apiVersion: "v2" });
    const error = (await caught(
      server.client.tags.get("tag_1", {}, { namespace: { type: "merchant", id: "store-42" } }),
    )) as ApiError;
    expect(error.fix).toContain("Keep the namespace");
    expect(error.fix).not.toContain("v1");
  });

  it("gives a v1 404 no version hint", async () => {
    const server = makeClient([{ status: 404, data: "" }], { apiVersion: "v1" });
    const error = (await caught(server.client.tags.get("tag_1"))) as ApiError;
    expect(error.fix).not.toContain("apiVersion");
  });
});

describe("request context", () => {
  it("describes the request without the token, headers or body", async () => {
    const server = makeClient([{ status: 409, data: envelope("conflict") }], {
      apiVersion: "v2",
      baseUrl: "https://gateway.test/octonomy/",
      token,
    });

    const error = (await caught(
      server.client.tags.list(
        { slug: "red", limit: 5 },
        { namespace: { type: "merchant", id: "store-42" }, requestId: "req-mine" },
      ),
    )) as ApiError;

    expect(error.context).toEqual({
      apiVersion: "v2",
      method: "GET",
      path: "/octonomy/api/v2/tags",
      query: { slug: "red", limit: "5" },
      namespace: { type: "merchant", id: "store-42" },
      sdkVersion: VERSION,
      origin: "https://gateway.test",
      requestId: "req-mine",
    } satisfies RequestContext);
    expect(Object.isFrozen(error.context)).toBe(true);
    expect(error.message).toContain("GET /octonomy/api/v2/tags:");
    expect(error.message).not.toContain("slug=red");
  });

  it("scrubs the token from the namespace, request id and origin it keeps", async () => {
    const server = makeClient([{ status: 404, data: envelope("not_found") }], {
      apiVersion: "v2",
      baseUrl: `https://${token}.gateway.test`,
      token,
    });

    const error = (await caught(
      server.client.tags.get(
        "tag_1",
        {},
        { namespace: { type: token, id: token }, requestId: `req-${token}` },
      ),
    )) as ApiError;

    for (const text of rendered(error)) {
      expect(text).not.toContain(token);
    }
    expect(error.context.namespace).toEqual({ type: "[redacted]", id: "[redacted]" });
    expect(error.context.requestId).toBe("req-[redacted]");
    expect(error.context.origin).toBe("https://[redacted].gateway.test");
  });
});

describe("the token scrub", () => {
  it("removes the token from every string the server echoes back", async () => {
    const body = {
      error: {
        code: "validation_error",
        message: `bad header Bearer ${token}`,
        request_id: token,
        details: {
          header: `Bearer ${token}`,
          [`key_${token}`]: "nested key",
          list: [{ deep: token }],
        },
      },
    };
    // A JSON "__proto__" key must stay a plain key in the copy, not a prototype.
    const text = JSON.stringify(body).replace('"details":{', '"details":{"__proto__":"plain key",');
    const server = makeClient([{ status: 400, data: text }], { apiVersion: "v2", token });

    const error = (await caught(server.client.tags.get("tag_1"))) as ApiError;

    for (const text of rendered(error)) {
      expect(text).not.toContain(token);
    }
    expect(error.serverMessage).toBe("bad header [redacted]");
    expect(error.requestId).toBe("[redacted]");
    expect(error.details).toMatchObject({ header: "[redacted]", "key_[redacted]": "nested key" });
    expect(Object.getPrototypeOf(error.details)).toBe(Object.prototype);
    expect(Object.hasOwn(error.details, "__proto__")).toBe(true);
  });

  it("bounds a deeply nested 64 KiB details without throwing", async () => {
    const depth = 8000;
    const nested = `${'{"a":'.repeat(depth)}"${token}"${"}".repeat(depth)}`;
    const text = `{"error":{"code":"validation_error","message":"m","details":${nested}}}`;
    expect(text.length).toBeGreaterThan(40_000);
    const server = makeClient([{ status: 400, data: text }], { apiVersion: "v2", token });

    const error = (await caught(server.client.tags.get("tag_1"))) as ApiError;

    expect(error).toBeInstanceOf(ValidationError);
    for (const rendering of rendered(error)) {
      expect(rendering).not.toContain(token);
    }
    expect(JSON.stringify(error.details)).toContain("[truncated]");
  });

  it("bounds a wide details at 10,000 values", async () => {
    // 12,000 zeros fit under the 64 KiB error-body cap.
    const wide = Array.from({ length: 12_000 }, () => 0);
    const server = makeClient([
      { status: 400, data: envelope("validation_error", { details: { wide } }) },
    ]);

    const error = (await caught(server.client.tags.get("tag_1"))) as ApiError;
    const kept = (error.details.wide as unknown[]).length;

    expect(kept).toBeLessThanOrEqual(10_001);
    expect((error.details.wide as unknown[]).at(-1)).toBe("[truncated]");
  });
});

describe("isApiError", () => {
  it("narrows the code to the literal it checks", () => {
    const error: unknown = null;
    if (isApiError(error, ErrorCode.NotFound)) {
      expectTypeOf(error.code).toEqualTypeOf<"not_found">();
    }
    if (isApiError(error)) {
      expectTypeOf(error.code).toEqualTypeOf<string>();
    }
  });

  it("is false for other errors and other codes", async () => {
    const server = makeClient([{ status: 404, data: envelope("not_found") }]);
    const error = await caught(server.client.tags.get("tag_1"));
    expect(isApiError(error, "conflict")).toBe(false);
    expect(isApiError(new Error("x"))).toBe(false);
    expect(isApiError(null)).toBe(false);
  });
});

describe("the error brand", () => {
  it("lets a caller's subclass match only its own instances", async () => {
    class MyError extends ApiError {}
    const server = makeClient([{ status: 404, data: envelope("not_found") }]);
    const sdkError = (await caught(server.client.tags.get("tag_1"))) as ApiError;
    const fields: ApiErrorFields = {
      statusCode: sdkError.statusCode,
      code: sdkError.code,
      serverMessage: null,
      details: {},
      requestId: null,
      context: sdkError.context,
      sideEffects: "none",
      retryable: false,
      fix: "f",
      docsUrl: "d",
    };
    const mine = new MyError("m", fields);

    expect(mine).toBeInstanceOf(MyError);
    expect(mine).toBeInstanceOf(ApiError);
    expect(mine).toBeInstanceOf(OctonomyError);
    expect(sdkError).not.toBeInstanceOf(MyError);
    expect(mine).not.toBeInstanceOf(NotFoundError);
  });

  it("does not match a plain object or an Error", () => {
    expect({}).not.toBeInstanceOf(OctonomyError);
    expect(new Error("x")).not.toBeInstanceOf(OctonomyError);
  });
});

describe("OctonomyWalkInterruptedError", () => {
  it("keeps the page's error as a typed cause and the offset to resume from", async () => {
    const server = makeClient([{ status: 503, data: "" }]);
    const page = (await caught(server.client.tags.list())) as ApiError;
    const error = new OctonomyWalkInterruptedError("walk stopped", {
      reachedOffset: 150,
      cause: page,
      fix: "resume",
      docsUrl: "d",
    });
    expect(error.cause).toBe(page);
    expectTypeOf(error.cause).toEqualTypeOf<OctonomyError>();
    expect(error.reachedOffset).toBe(150);
    expect(error).toBeInstanceOf(OctonomyError);
  });
});

const GROUP_TITLES: Record<ErrorEntry["group"], string> = {
  server: "Server error codes",
  "response-status": "Error responses without a known code",
  transport: "Transport errors (`OctonomyTransportError`)",
  response: "Unusable 2xx responses (`OctonomyMalformedResponseError`)",
  config: "Configuration refusals (`OctonomyConfigError`)",
  usage: "Call refusals (`OctonomyUsageError`)",
  walk: "Interrupted walks (`OctonomyWalkInterruptedError`)",
};

const RETRY_TEXT: Record<RetryPolicy, string> = {
  never: "never: resending unchanged fails the same way",
  "if-idempotent": "for an idempotent call only",
  "if-no-side-effects": 'for an idempotent call, or a write whose `sideEffects` is `"none"`',
  "by-status": "for an idempotent call on 429 or a 5xx; never otherwise",
};

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** docs/errors.md, rendered from the code table. */
function renderErrorsDoc(): string {
  const lines = [
    "# Errors",
    "",
    "<!-- Rendered from src/error-table.ts by test/errors.test.ts. After changing the table, run",
    "     `npx vitest run test/errors.test.ts -u` and commit the result. -->",
    "",
    "Every error the SDK throws extends `OctonomyError`. Each carries `fix`, the corrective action",
    "(also the message's closing `Fix:` sentence), and `docsUrl`, its entry on this page. Errors from a",
    "request also carry `context` (the request, never the token, headers or body), `sideEffects` and",
    "`retryable`. Messages read `[<code or reason>] <METHOD> <path>: <what>. <side effects> Fix: <fix>`.",
    "",
    "`context.query` holds the call's query parameters as sent, filters and search text included, and",
    "`JSON.stringify(error)` serializes `context`: mind what you log.",
    "",
    "## Side effects and retries",
    "",
    '- `sideEffects: "none"`: nothing changed on the server: a read, a refusal before sending, a',
    "  connection that never opened, or an error the server returned with its envelope (a 4xx).",
    '- `sideEffects: "complete"`: the write was applied, but its response could not be decoded.',
    '- `sideEffects: "unknown"`: the write may or may not have been applied: a timeout, a network',
    "  failure after sending, a 5xx, or a response without the Octonomy envelope. The message names",
    "  the read to run before retrying.",
    "- `retryable` is true only when resending the request unchanged is safe. An idempotent call is",
    "  a read, or an `assignments.create` naming its tag by `tagId`: a create by alias is not, since",
    "  the alias may be re-pointed between two attempts. The SDK never retries",
    "  on its own. Each entry below states its policy.",
    "",
  ];
  let group: ErrorEntry["group"] | null = null;
  for (const row of ERROR_TABLE) {
    if (row.group !== group) {
      group = row.group;
      lines.push(`## ${GROUP_TITLES[group]}`, "");
    }
    lines.push(
      `<a id="${row.anchor}"></a>`,
      "",
      `### \`${row.key}\``,
      "",
      `- **Class:** ${row.className === "by status" ? "by HTTP status (`NotFoundError` for 404, …, else `ApiError`)" : `\`${row.className}\``}`,
      `- **Meaning:** ${row.meaning}`,
      `- **Fix:** ${capitalize(row.fix)}`,
      `- **Retryable:** ${RETRY_TEXT[row.retry]}.`,
      "",
    );
  }
  return lines.join("\n");
}

describe("docs/errors.md", () => {
  it("has one unique anchor per row", () => {
    const anchors = ERROR_TABLE.map((row) => row.anchor);
    expect(new Set(anchors).size).toBe(anchors.length);
  });

  it("matches the code table", async () => {
    await expect(renderErrorsDoc()).toMatchFileSnapshot("../docs/errors.md");
  });
});
