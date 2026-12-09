import { describe, expect, expectTypeOf, it } from "vitest";
import {
  ApiError,
  type HealthRequestOptions,
  NotFoundError,
  Octonomy,
  OctonomyConfigError,
  OctonomyHealth,
  OctonomyMalformedResponseError,
  OctonomyTransportError,
  OctonomyUsageError,
} from "../src";
import { fixture, malformed, replay } from "./corpus";
import { expectCapturedRequest, fakeFetch, header, makeClient } from "./helpers";

const live = fixture("health/live");
const ready = fixture("health/ready");
const unavailable = fixture("health/ready-unavailable");

/** A standalone probe client over a fake fetch. */
function standalone(replies: Parameters<typeof fakeFetch>[0], baseUrl = "https://octonomy.test") {
  const fake = fakeFetch(replies);
  return { health: new OctonomyHealth({ baseUrl, fetch: fake.fetch }), requests: fake.requests };
}

/** Settle a call into what it rejected with. */
const rejection = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => expect.unreachable("resolved"),
    (error: unknown) => error,
  );

describe("health probes", () => {
  it("reads live and ready through the client, at the server root and without credentials", async () => {
    const server = makeClient([replay(live), replay(ready)], {
      actorId: "importer",
      baseUrl: "https://octonomy.test/octonomy",
    });

    const answers = [await server.client.health.live(), await server.client.health.ready()];

    expect(answers).toEqual([
      { ok: true, status: "ok", httpStatus: 200 },
      { ok: true, status: "ok", httpStatus: 200 },
    ]);
    expect(server.requests.map((request) => request.url)).toEqual([
      "https://octonomy.test/octonomy/health/live",
      "https://octonomy.test/octonomy/health/ready",
    ]);
    for (const request of server.requests) {
      expect(header(request, "Authorization")).toBe("");
      expect(header(request, "X-Tenant-ID")).toBe("");
      expect(header(request, "X-Actor-ID")).toBe("");
      expect(header(request, "User-Agent")).toMatch(/^octonomy-js\//);
    }
  });

  it("reads them through a standalone OctonomyHealth, as captured", async () => {
    const { health, requests } = standalone([replay(live), replay(ready)]);

    await health.live();
    await health.ready();

    expectCapturedRequest(requests[0]!, live);
    expectCapturedRequest(requests[1]!, ready);
  });

  it("resolves any 2xx carrying a status as ok, not only the 200 the server sends", async () => {
    const { health } = standalone([
      malformed("a 201 health answer, which no server sends", {
        status: 201,
        body: { status: "ok" },
      }),
    ]);

    expect(await health.live()).toEqual({ ok: true, status: "ok", httpStatus: 201 });
  });

  it("resolves a server that is up but not ready as ok: false, not an error", async () => {
    const { health } = standalone([replay(unavailable)]);

    expect(await health.ready()).toEqual({ ok: false, status: "unavailable", httpStatus: 503 });
  });

  it("decodes a status a newer server adds as a plain string", async () => {
    const { health } = standalone([
      {
        status: 503,
        data: { status: "draining" },
        headers: { "Content-Type": "application/json" },
      },
    ]);

    expect(await health.ready()).toEqual({ ok: false, status: "draining", httpStatus: 503 });
  });

  it.each([
    ["an empty object", {}, "envelope"],
    ["a blank status", { status: " " }, "envelope"],
    ["a numeric status", { status: 1 }, "envelope"],
    ["an HTML page", "<html>it works</html>", "not_json"],
  ])("refuses a 2xx with %s as malformed", async (label, body, reason) => {
    const { health } = standalone([malformed(`health with ${label}`, { status: 200, body })]);

    const error = await rejection(health.live());

    expect(error).toBeInstanceOf(OctonomyMalformedResponseError);
    expect(error).toMatchObject({ reason, statusCode: 200 });
    expect((error as OctonomyMalformedResponseError).context.apiVersion).toBeNull();
  });

  it("maps a 404 without a status to NotFoundError naming the origin and any proxy path", async () => {
    const { health } = standalone([replay(fixture("js/v2/errors/unknown-route"))]);

    const error = await rejection(health.ready());

    expect(error).toBeInstanceOf(NotFoundError);
    const notFound = error as NotFoundError;
    expect(notFound.context).toMatchObject({ apiVersion: null, path: "/health/ready" });
    expect(notFound.fix).toContain("routes `/health`");
    expect(notFound.fix).not.toMatch(/apiVersion|v1/);
  });

  it("maps a 5xx without a status to a retryable ApiError", async () => {
    const { health } = standalone([{ status: 502, data: "bad gateway" }]);

    const error = await rejection(health.live());

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ statusCode: 502, retryable: true, sideEffects: "none" });
  });

  it("rejects with OctonomyTransportError when nothing answers", async () => {
    const health = new OctonomyHealth({
      baseUrl: "https://octonomy.test",
      fetch: () => Promise.reject(new TypeError("fetch failed")),
    });

    const error = await rejection(health.ready());

    expect(error).toBeInstanceOf(OctonomyTransportError);
    expect(error).toMatchObject({ reason: "network", retryable: true });
  });

  it("aborts on the caller's signal", async () => {
    const { health, requests } = standalone([]);

    const error = await rejection(health.live({ signal: AbortSignal.abort() }));

    expect(error).toMatchObject({ reason: "aborted" });
    expect(requests).toHaveLength(0);
  });
});

describe("health probe refusals", () => {
  it.each(["namespace", "actorId", "requestId"])(
    "refuses the request option %s, sending nothing",
    async (key) => {
      const { health, requests } = standalone([]);
      const value = key === "namespace" ? { type: "merchant", id: "m" } : "x";

      const error = await rejection(
        (health.ready as (options: unknown) => Promise<unknown>)({ [key]: value }),
      );

      expect(error).toBeInstanceOf(OctonomyUsageError);
      expect(error).toMatchObject({ reason: "unknown_key", operation: "health.ready" });
      expect((error as OctonomyUsageError).message).toContain("Accepted keys: `signal`");
      expect(requests).toHaveLength(0);
    },
  );

  it("refuses a surplus argument", async () => {
    const { health, requests } = standalone([]);

    const error = await rejection(
      (health.live as (...args: unknown[]) => Promise<unknown>)({}, {}),
    );

    expect(error).toMatchObject({ reason: "surplus_argument" });
    expect(requests).toHaveLength(0);
  });

  it("types its options as the signal alone", () => {
    expectTypeOf<HealthRequestOptions>().toEqualTypeOf<{ signal?: AbortSignal }>();
    const { health } = standalone([]);
    // @ts-expect-error a probe takes no namespace
    void health.ready({ namespace: { type: "merchant", id: "m" } }).catch(() => undefined);
  });
});

describe("OctonomyHealth config", () => {
  it.each([
    ["a missing baseUrl", {}, "missing_value"],
    [
      "a baseUrl with credentials",
      { baseUrl: "https://user:pw@octonomy.test" },
      "invalid_base_url",
    ],
    [
      "a token, which it never sends",
      { baseUrl: "https://octonomy.test", token: "t" },
      "unknown_key",
    ],
    ["a tenant", { baseUrl: "https://octonomy.test", tenantId: "t" }, "unknown_key"],
    ["a negative timeout", { baseUrl: "https://octonomy.test", timeout: -1 }, "invalid_timeout"],
    [
      "a fetch that is not a function",
      { baseUrl: "https://octonomy.test", fetch: 1 },
      "invalid_fetch",
    ],
    [
      "a padded userAgent",
      { baseUrl: "https://octonomy.test", userAgent: " ua" },
      "invalid_header_value",
    ],
  ])("refuses %s", (_label, config, reason) => {
    const build = () => new OctonomyHealth(config as never);

    expect(build).toThrow(OctonomyConfigError);
    expect(build).toThrow(expect.objectContaining({ reason }));
  });

  it("constructs where a browser document exists, since it holds no credential", () => {
    const global = globalThis as { document?: unknown };
    global.document = {};
    try {
      expect(() => new OctonomyHealth({ baseUrl: "https://octonomy.test" })).not.toThrow();
    } finally {
      delete global.document;
    }
  });

  it("knows no token, even when the client built it from one", async () => {
    // A transport scrubs its own token from what an error keeps. The health
    // transport has none, so a body echoing the client's token is kept as
    // sent: proof it never held the token, beside the headers it never sent.
    const token = "secret-token-value";
    const echoed = {
      status: 400,
      data: { error: { code: "validation_error", message: `echo ${token}`, details: {} } },
      headers: { "Content-Type": "application/json" },
    };
    const server = makeClient([echoed, echoed], { token });

    const probed = await rejection(server.client.health.live());
    const read = await rejection(server.client.tags.list());

    expect((probed as ApiError).serverMessage).toBe(`echo ${token}`);
    expect((read as ApiError).serverMessage).not.toContain(token);
    expect(header(server.requests[0]!, "Authorization")).toBe("");
  });
});

describe("Octonomy config order", () => {
  it.each([
    ["a baseUrl with credentials", { baseUrl: "https://u:p@octonomy.test" }, "invalid_base_url"],
    ["a padded userAgent", { userAgent: " ua" }, "invalid_header_value"],
  ])("refuses %s before a bad apiVersion, as it always has", (_label, defect, reason) => {
    const build = () =>
      new Octonomy({
        baseUrl: "https://octonomy.test",
        token: "t",
        tenantId: "t",
        apiVersion: "v3" as never,
        ...defect,
      });

    expect(build).toThrow(expect.objectContaining({ reason }));
  });
});
