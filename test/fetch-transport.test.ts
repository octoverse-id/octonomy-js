import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type FetchLike,
  Octonomy,
  type OctonomyConfig,
  OctonomyConfigError,
  OctonomyTransportError,
} from "../src";
import { Transport } from "../src/transport";
import { type CapturedRequest, fakeFetch, fixture, replay, toResponse } from "./helpers";

const base = { baseUrl: "https://octonomy.test", token: "test-token", tenantId: "tenant-1" };

/** Settle a promise into a value the test can inspect, without an unhandled rejection. */
function outcome<T>(promise: Promise<T>): { settled: () => boolean; result: Promise<unknown> } {
  let done = false;
  const result = promise.then(
    (value) => {
      done = true;
      return value;
    },
    (error: unknown) => {
      done = true;
      return error;
    },
  );
  return { settled: () => done, result };
}

async function transportError(promise: Promise<unknown>): Promise<OctonomyTransportError> {
  const error = await promise.then(
    () => expect.unreachable("should have rejected"),
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(OctonomyTransportError);
  return error as OctonomyTransportError;
}

/** A fetch that never answers on its own and rejects once its signal aborts. */
function hangingFetch(): { fetch: FetchLike; requests: CapturedRequest[] } {
  const requests: CapturedRequest[] = [];
  const fetch: FetchLike = (url, init) => {
    requests.push({
      method: init.method,
      url,
      headers: init.headers,
      body: init.body,
      signal: init.signal,
    });
    return new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
    });
  };
  return { fetch, requests };
}

/** A fetch whose 200 response sends headers and then stalls its body until the signal aborts. */
function slowBodyFetch(): FetchLike {
  return async (_url, init) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"data":'));
        init.signal.addEventListener("abort", () => controller.error(init.signal.reason), {
          once: true,
        });
      },
    });
    return new Response(body, { status: 200 });
  };
}

describe("the FetchLike type", () => {
  it("accepts the global fetch", () => {
    // A compile-time check: tsc fails this file if the global fetch stops fitting.
    const global: FetchLike = globalThis.fetch;
    expect(typeof global).toBe("function");
  });

  it("is what the client calls by default", async () => {
    const fake = fakeFetch([replay(fixture("v2/tags/get"))]);
    vi.stubGlobal("fetch", fake.fetch);
    try {
      const client = new Octonomy(base);
      await client.tags.get("tag_1");
      expect(fake.requests[0]?.url).toBe("https://octonomy.test/api/v2/tags/tag_1");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("package", () => {
  it("has no runtime dependencies", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies ?? {}).toEqual({});
  });
});

describe("timeout config", () => {
  const invalid: unknown[] = [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31, "1000", null];

  it.each(invalid)("rejects timeout %s at construction", (timeout) => {
    const config = { ...base, timeout } as unknown as OctonomyConfig;
    expect(() => new Octonomy(config)).toThrow(OctonomyConfigError);
  });

  it.each([0, 1, 2 ** 31 - 1])("accepts timeout %s", (timeout) => {
    expect(() => new Octonomy({ ...base, timeout, fetch: hangingFetch().fetch })).not.toThrow();
  });

  it("rejects a fetch that is not a function", () => {
    const config = { ...base, fetch: "fetch" } as unknown as OctonomyConfig;
    expect(() => new Octonomy(config)).toThrow(OctonomyConfigError);
  });

  it("explains a runtime with no global fetch", () => {
    vi.stubGlobal("fetch", undefined);
    try {
      expect(() => new Octonomy(base)).toThrow(/Node\.js 22 or later/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("timeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("defaults to 30 seconds", async () => {
    vi.useFakeTimers();
    const client = new Octonomy({ ...base, fetch: hangingFetch().fetch });
    const call = outcome(client.tags.get("tag_1"));

    await vi.advanceTimersByTimeAsync(29_999);
    expect(call.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const error = (await call.result) as OctonomyTransportError;
    expect(error).toBeInstanceOf(OctonomyTransportError);
    expect(error.reason).toBe("timeout");
    expect(error.causeCode).toBeNull();
    expect(error.message).toContain(
      "[timeout] GET /api/v2/tags/tag_1: no complete response within the 30000 ms timeout.",
    );
  });

  it("uses the configured timeout", async () => {
    vi.useFakeTimers();
    const client = new Octonomy({ ...base, timeout: 250, fetch: hangingFetch().fetch });
    const call = outcome(client.tags.list());

    await vi.advanceTimersByTimeAsync(249);
    expect(call.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const error = (await call.result) as OctonomyTransportError;
    expect(error.reason).toBe("timeout");
    expect(error.message).toContain(
      "[timeout] GET /api/v2/tags: no complete response within the 250 ms",
    );
  });

  it("is disabled by 0", async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const client = new Octonomy({ ...base, timeout: 0, fetch: hangingFetch().fetch });
    const call = outcome(client.tags.get("tag_1", {}, { signal: caller.signal }));

    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(call.settled()).toBe(false);

    caller.abort();
    expect(((await call.result) as OctonomyTransportError).reason).toBe("aborted");
  });

  it("covers a body that is still being read", async () => {
    vi.useFakeTimers();
    const client = new Octonomy({ ...base, timeout: 1000, fetch: slowBodyFetch() });
    const call = outcome(client.tags.get("tag_1"));

    await vi.advanceTimersByTimeAsync(999);
    expect(call.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(((await call.result) as OctonomyTransportError).reason).toBe("timeout");
  });

  it("clears its timer once the response is read", async () => {
    vi.useFakeTimers();
    const fake = fakeFetch([replay(fixture("v2/tags/get"))]);
    const client = new Octonomy({ ...base, fetch: fake.fetch });

    await client.tags.get("tag_1");

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("caller signal", () => {
  it("rejects an already-aborted signal before fetch is called", async () => {
    const fake = fakeFetch([replay(fixture("v2/tags/get"))]);
    const client = new Octonomy({ ...base, fetch: fake.fetch });

    const error = await transportError(
      client.tags.get("tag_1", {}, { signal: AbortSignal.abort() }),
    );

    expect(error.reason).toBe("aborted");
    expect(error.message).toContain(
      "[aborted] GET /api/v2/tags/tag_1: the caller's signal aborted the request.",
    );
    expect(error.sideEffects).toBe("none");
    expect(fake.requests).toHaveLength(0);
  });

  it("aborts a request in flight, before the timeout", async () => {
    const caller = new AbortController();
    const client = new Octonomy({ ...base, fetch: hangingFetch().fetch });
    const call = client.tags.get("tag_1", {}, { signal: caller.signal });

    caller.abort();

    expect((await transportError(call)).reason).toBe("aborted");
  });

  it("leaves no listener on a signal reused for sequential requests", async () => {
    const caller = new AbortController();
    const add = vi.spyOn(caller.signal, "addEventListener");
    const remove = vi.spyOn(caller.signal, "removeEventListener");
    const captured = replay(fixture("v2/tags/get"));
    const fake = fakeFetch([captured, captured, captured]);
    const client = new Octonomy({ ...base, fetch: fake.fetch });

    for (let i = 0; i < 3; i++) {
      await client.tags.get("tag_1", {}, { signal: caller.signal });
    }

    expect(add).toHaveBeenCalledTimes(3);
    expect(remove.mock.calls.map((call) => call[1])).toEqual(add.mock.calls.map((call) => call[1]));
  });

  it("aborts two concurrent requests sharing a signal during their body reads", async () => {
    const caller = new AbortController();
    const add = vi.spyOn(caller.signal, "addEventListener");
    const remove = vi.spyOn(caller.signal, "removeEventListener");
    const client = new Octonomy({ ...base, fetch: slowBodyFetch() });

    const first = client.tags.get("tag_1", {}, { signal: caller.signal });
    const second = client.tags.list(undefined, { signal: caller.signal });
    await new Promise((resolve) => setTimeout(resolve, 10));
    caller.abort();

    expect((await transportError(first)).reason).toBe("aborted");
    expect((await transportError(second)).reason).toBe("aborted");
    expect(add).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledTimes(2);
  });
});

describe("transport-error redaction", () => {
  const token = "svc_secret_token_4f2a";

  function rendered(error: unknown): string[] {
    return [String(error), inspect(error, { depth: 10 }), JSON.stringify(error)];
  }

  it("never chains or echoes what an injected fetch throws", async () => {
    const fetch: FetchLike = async () => {
      const socket = Object.assign(new Error(`socket closed after Bearer ${token}`), {
        code: "ECONNRESET",
        authorization: `Bearer ${token}`,
      });
      throw Object.assign(new TypeError(`fetch failed for ${token}`, { cause: socket }), {
        request: { headers: { Authorization: `Bearer ${token}` } },
      });
    };
    const client = new Octonomy({ ...base, token, fetch });

    const error = await transportError(client.tags.get("tag_1"));

    expect(error.reason).toBe("network");
    expect(error.causeCode).toBe("ECONNRESET");
    expect(error.cause).toBeUndefined();
    expect(error.message).toContain(
      "[network] GET /api/v2/tags/tag_1: the request failed before a complete response arrived " +
        "(TypeError, ECONNRESET).",
    );
    for (const text of rendered(error)) {
      expect(text).not.toContain(token);
    }
  });

  it("reports an unrecognized code as other", async () => {
    const fetch: FetchLike = async () => {
      throw Object.assign(new TypeError("fetch failed"), { code: "SOMETHING_ODD" });
    };
    const client = new Octonomy({ ...base, token, fetch });

    const error = await transportError(client.tags.get("tag_1"));

    expect(error.reason).toBe("network");
    expect(error.causeCode).toBe("other");
    expect(error.message).toContain("(TypeError, other)");
    for (const text of rendered(error)) {
      expect(text).not.toContain(token);
    }
  });

  it("reports what an injected fetch threw as fetch_threw, with an unrecognized name as other", async () => {
    const fetch: FetchLike = async () => {
      throw Object.assign(new Error(`boom ${token}`), { name: token, code: "SOMETHING_ODD" });
    };
    const client = new Octonomy({ ...base, token, fetch });

    const error = await transportError(client.tags.get("tag_1"));

    expect(error.reason).toBe("fetch_threw");
    expect(error.causeCode).toBeNull();
    expect(error.message).toContain(
      "the injected fetch threw other instead of returning a response",
    );
    expect(error.fix).toContain("config.fetch");
    expect(error.trace.length).toBeGreaterThan(0);
    expect(error.trace.length).toBeLessThanOrEqual(5);
    expect(error.trace.join("\n")).not.toContain("boom");
    for (const text of rendered(error)) {
      expect(text).not.toContain(token);
    }
  });

  it("does not keep a code that contains the token", async () => {
    const shaped = "UND_ERR_SECRETTOKEN";
    const fetch: FetchLike = async () => {
      throw Object.assign(new TypeError("fetch failed"), { code: shaped });
    };
    const client = new Octonomy({ ...base, token: shaped, fetch });

    const error = await transportError(client.tags.get("tag_1"));

    expect(error.causeCode).toBe("other");
    for (const text of rendered(error)) {
      expect(text).not.toContain(shaped);
    }
  });

  it("handles a thrown non-error value", async () => {
    const fetch: FetchLike = async () => {
      throw `Bearer ${token}`;
    };
    const client = new Octonomy({ ...base, token, fetch });

    const error = await transportError(client.tags.get("tag_1"));

    expect(error.reason).toBe("fetch_threw");
    expect(error.causeCode).toBeNull();
    expect(error.trace).toEqual([]);
    for (const text of rendered(error)) {
      expect(text).not.toContain(token);
    }
  });

  it("keeps the token out of an inspected or serialized client", () => {
    const client = new Octonomy({ ...base, token, fetch: hangingFetch().fetch });
    expect(inspect(client, { depth: 10, showHidden: true })).not.toContain(token);
    expect(JSON.stringify(client)).not.toContain(token);
  });
});

describe("over a real socket", () => {
  interface Seen {
    method: string;
    url: string;
    headers: IncomingMessage["headers"];
    body: string;
  }

  async function listen(
    handler: (request: IncomingMessage, response: ServerResponse, seen: Seen) => void,
  ): Promise<{ baseUrl: string; seen: Seen[]; close: () => Promise<void> }> {
    const seen: Seen[] = [];
    const server = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => {
        body += chunk;
      });
      request.on("end", () => {
        const entry = {
          method: request.method ?? "",
          url: request.url ?? "",
          headers: request.headers,
          body,
        };
        seen.push(entry);
        handler(request, response, entry);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return {
      baseUrl: `http://127.0.0.1:${port}`,
      seen,
      close: () =>
        new Promise((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    };
  }

  it("sends DELETE with a JSON body", async () => {
    const server = await listen((_request, response) => {
      response.writeHead(204).end();
    });
    try {
      const transport = new Transport({
        ...base,
        baseUrl: server.baseUrl,
        apiVersion: "v2",
        timeout: 5000,
      });
      await transport.none({
        operation: "assignments.remove",
        method: "DELETE",
        base: "api",
        path: "tag-assignments",
        idempotent: false,
        success: [204],
        reread: null,
        label: "DELETE /api/v2/tag-assignments",
        query: {},
        body: JSON.stringify({
          tag_id: "tag_1",
          application_id: "app",
          resource_type: "product",
          resource_id: "p1",
        }),
        headers: {},
        signal: undefined,
      });

      const [request] = server.seen;
      expect(request?.method).toBe("DELETE");
      expect(request?.url).toBe("/api/v2/tag-assignments");
      expect(request?.headers["content-type"]).toBe("application/json");
      expect(JSON.parse(request?.body ?? "")).toEqual({
        tag_id: "tag_1",
        application_id: "app",
        resource_type: "product",
        resource_id: "p1",
      });
    } finally {
      await server.close();
    }
  });

  it("sends the headers and query the server decodes back", async () => {
    const captured = fixture("v2/tags/list-empty");
    const server = await listen((_request, response) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(captured.response.body));
    });
    try {
      const client = new Octonomy({ ...base, baseUrl: server.baseUrl, actorId: "svc-sync" });
      await client.tags.list({ query: "red & blue/50% ünïcode", slug: "a+b" });

      const [request] = server.seen;
      const url = new URL(request?.url ?? "", server.baseUrl);
      expect(url.pathname).toBe("/api/v2/tags");
      expect(Object.fromEntries(url.searchParams)).toEqual({
        q: "red & blue/50% ünïcode",
        slug: "a+b",
      });
      expect(request?.headers.authorization).toBe("Bearer test-token");
      expect(request?.headers["x-tenant-id"]).toBe("tenant-1");
      expect(request?.headers["x-actor-id"]).toBe("svc-sync");
      expect(request?.headers.accept).toBe("application/json");
      expect(request?.headers["content-type"]).toBeUndefined();
    } finally {
      await server.close();
    }
  });

  it("reports a closed port as a network failure with its code", async () => {
    const server = await listen((_request, response) => response.end());
    const { baseUrl } = server;
    await server.close();

    const client = new Octonomy({ ...base, baseUrl });
    const error = await transportError(client.tags.get("tag_1"));

    expect(error.reason).toBe("network");
    expect(error.causeCode).toBe("ECONNREFUSED");
    expect(error.message).toContain("ECONNREFUSED");
  });

  it("times out on a body the server stops sending", async () => {
    const server = await listen((_request, response) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.write('{"data":');
    });
    try {
      const client = new Octonomy({ ...base, baseUrl: server.baseUrl, timeout: 200 });
      const error = await transportError(client.tags.get("tag_1"));
      expect(error.reason).toBe("timeout");
    } finally {
      await server.close();
    }
  });

  it("reads a 2xx through the platform fetch exactly as the fake one", async () => {
    const captured = fixture("v2/tags/get");
    const server = await listen((_request, response) => {
      const replayed = toResponse(replay(captured));
      response.writeHead(replayed.status, {
        "Content-Type": "application/json",
        "X-Request-ID": "req_1",
      });
      void replayed.text().then((text) => response.end(text));
    });
    try {
      const client = new Octonomy({ ...base, baseUrl: server.baseUrl });
      const tag = await client.tags.get("00000000-0000-4000-8000-00000000002d");
      expect(tag.slug).toBe("featured");
    } finally {
      await server.close();
    }
  });
});
