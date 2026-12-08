import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ApiError,
  type FetchLike,
  type FetchLikeBody,
  type FetchLikeResponse,
  Octonomy,
  OctonomyMalformedResponseError,
  OctonomyTransportError,
} from "../src";
import { MAX_BODY_BYTES, MAX_ERROR_BODY_BYTES } from "../src/transport";

// Transport hardening (ENG-5, ENG-6, ENG-7, ENG-18, ENG-41, ENG-45). The
// real-socket tests use the platform fetch against a local server, so the
// pre-dispatch classification of the global fetch applies.

const token = "svc_hardening_token_51f0";
const base = { token, tenantId: "acme", apiVersion: "v2" as const };
const tagBody = JSON.stringify({
  data: {
    id: "tag_1",
    tenant_id: "acme",
    name: "Featured",
    slug: "featured",
    type: "label",
    is_active: true,
    usage_count: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
});

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

interface Local {
  baseUrl: string;
  requests: number;
  server: ReturnType<typeof createServer>;
}

const open: Array<ReturnType<typeof createServer>> = [];

async function listen(
  handler: Handler,
  setup?: (server: ReturnType<typeof createServer>) => void,
): Promise<Local> {
  const local: Local = { baseUrl: "", requests: 0, server: createServer() };
  local.server.on("request", (request: IncomingMessage, response: ServerResponse) => {
    local.requests++;
    request.resume();
    request.on("end", () => handler(request, response));
  });
  setup?.(local.server);
  await new Promise<void>((resolve) => local.server.listen(0, "127.0.0.1", resolve));
  local.baseUrl = `http://127.0.0.1:${(local.server.address() as AddressInfo).port}`;
  open.push(local.server);
  return local;
}

afterEach(async () => {
  for (const server of open.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function rejection<T>(promise: Promise<unknown>): Promise<T> {
  return promise.then(
    () => expect.unreachable("should have been rejected"),
    (error: unknown) => error as T,
  );
}

/** Write `total` bytes of a JSON-safe filler in chunks of `chunk` bytes, minding backpressure. */
function stream(
  response: ServerResponse,
  total: number,
  chunk: number,
  prefix = "",
  suffix = "",
): void {
  const filler = Buffer.alloc(chunk, "a");
  let sent = 0;
  response.write(prefix);
  const pump = (): void => {
    while (sent < total) {
      const size = Math.min(chunk, total - sent);
      sent += size;
      if (!response.write(size === chunk ? filler : filler.subarray(0, size))) {
        response.once("drain", pump);
        return;
      }
    }
    response.end(suffix);
  };
  response.on("close", () => {
    sent = total;
  });
  pump();
}

describe("real sockets", () => {
  it("a write to a closed port has no side effects and may be resent", async () => {
    const local = await listen(() => undefined);
    const baseUrl = local.baseUrl;
    await new Promise<void>((resolve) => local.server.close(() => resolve()));
    const client = new Octonomy({ ...base, baseUrl });

    const error = await rejection<OctonomyTransportError>(
      client.tags.update("tag_1", { name: "N" }),
    );

    expect(error.reason).toBe("network");
    expect(error.causeCode).toBe("ECONNREFUSED");
    expect(error.sideEffects).toBe("none");
    expect(error.retryable).toBe(true);
    expect(error.message).toContain("Nothing changed on the server.");
  });

  it("a socket destroyed mid-response leaves a write's side effects unknown", async () => {
    const local = await listen((_request, response) => {
      response.writeHead(200, { "Content-Type": "application/json", "Content-Length": "1000" });
      response.write('{"data":{"id":');
      setTimeout(() => response.socket?.destroy(), 20);
    });
    const client = new Octonomy({ ...base, baseUrl: local.baseUrl });

    const write = await rejection<OctonomyTransportError>(
      client.tags.update("tag_1", { name: "N" }),
    );
    const read = await rejection<OctonomyTransportError>(client.tags.get("tag_1"));

    expect(write.reason).toBe("network");
    expect(write.sideEffects).toBe("unknown");
    expect(write.retryable).toBe(false);
    expect(write.message).toContain('run tags.get("tag_1") to check before retrying.');
    expect(read.sideEffects).toBe("none");
    expect(read.retryable).toBe(true);
  });

  it("stalled headers time out", async () => {
    const local = await listen(() => undefined);
    const client = new Octonomy({ ...base, baseUrl: local.baseUrl, timeout: 200 });

    const error = await rejection<OctonomyTransportError>(client.tags.get("tag_1"));

    expect(error.reason).toBe("timeout");
    expect(error.retryable).toBe(true);
  });

  it("a stalled body times out, and a write's side effects are unknown", async () => {
    const local = await listen((_request, response) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.write('{"data":');
    });
    const client = new Octonomy({ ...base, baseUrl: local.baseUrl, timeout: 200 });

    const started = Date.now();
    const error = await rejection<OctonomyTransportError>(
      client.tags.update("tag_1", { name: "N" }),
    );

    expect(error.reason).toBe("timeout");
    expect(error.sideEffects).toBe("unknown");
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("redirects", () => {
  const cases: Array<[string, string | null, string]> = [
    ["a cross-origin Location", "https://elsewhere.test/api/v2/tags", "https://elsewhere.test"],
    [
      "a Location with credentials",
      "https://admin:hunter2@elsewhere.test/x",
      "https://elsewhere.test",
    ],
    ["a relative Location", "/api/v3/tags", "an unknown location"],
    ["no Location", null, "an unknown location"],
  ];

  it.each(cases)("refuses to follow %s", async (_label, location, named) => {
    const local = await listen((_request, response) => {
      response.writeHead(307, location === null ? {} : { Location: location }).end("moved");
    });
    const client = new Octonomy({ ...base, baseUrl: local.baseUrl });

    const error = await rejection<OctonomyTransportError>(
      client.tags.create({ name: "N", slug: "n", type: "label" }),
    );

    expect(error.reason).toBe("redirect");
    expect(error.message).toContain(`HTTP 307 to ${named}, which the SDK does not follow.`);
    expect(error.message).not.toContain("hunter2");
    expect(error.message).not.toContain("admin");
    expect(error.fix).toContain(
      named === "an unknown location" ? "ask the Octonomy operator" : named,
    );
    expect(error.sideEffects).toBe("unknown");
    expect(error.retryable).toBe(false);
    expect(local.requests).toBe(1);
  });

  it("reports an opaque redirect from an injected fetch as an unknown location", async () => {
    const fetch: FetchLike = async (_url, init) => {
      expect(init.redirect).toBe("manual");
      return { status: 0, type: "opaqueredirect", headers: new Headers(), body: null };
    };
    const client = new Octonomy({ ...base, baseUrl: "https://octonomy.test", fetch });

    const error = await rejection<OctonomyTransportError>(client.tags.get("tag_1"));

    expect(error.reason).toBe("redirect");
    expect(error.message).toContain("HTTP redirect to an unknown location");
  });
});

describe("body caps", () => {
  it("stops reading a 2xx body over 16 MiB", async () => {
    const local = await listen((_request, response) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      stream(response, MAX_BODY_BYTES + 64 * 1024, 64 * 1024, '{"data":{"blob":"', '"}}');
    });
    const client = new Octonomy({ ...base, baseUrl: local.baseUrl });

    const error = await rejection<OctonomyMalformedResponseError>(client.tags.get("tag_1"));

    expect(error).toBeInstanceOf(OctonomyMalformedResponseError);
    expect(error.reason).toBe("response_too_large");
    expect(error.sideEffects).toBe("none");
  });

  it("maps a non-2xx body over 64 KiB by status alone", async () => {
    const local = await listen((_request, response) => {
      response.writeHead(404, { "Content-Type": "application/json" });
      stream(
        response,
        MAX_ERROR_BODY_BYTES * 2,
        4096,
        '{"error":{"code":"conflict","message":"',
        '"}}',
      );
    });
    const client = new Octonomy({ ...base, baseUrl: local.baseUrl });

    const error = await rejection<ApiError>(client.tags.get("tag_1"));

    expect(error.statusCode).toBe(404);
    expect(error.code).toBe("not_found");
    expect(error.serverMessage).toBeNull();
  });

  it("reads 10 concurrent near-cap bodies sent in 1 KiB chunks", async () => {
    const filler = MAX_BODY_BYTES - tagBody.length - 64;
    const local = await listen((_request, response) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      stream(response, filler, 1024, `${tagBody.slice(0, -2)},"blob":"`, '"}}');
    });
    const client = new Octonomy({ ...base, baseUrl: local.baseUrl, timeout: 60_000 });

    const tags = await Promise.all(Array.from({ length: 10 }, () => client.tags.get("tag_1")));

    expect(tags.map((tag) => tag.id)).toEqual(Array(10).fill("tag_1"));
  }, 60_000);

  it("frees the connection of every body it refuses (ENG-45)", async () => {
    // Each refused response streams an endless body, so it closes only when
    // the client gives up the connection. A body the SDK abandoned without
    // cancelling would pin its connection and this response would never
    // close. (A maxConnections = 1 server cannot tell this apart: undici opens
    // a spare connection after the reset, which that server may drop.)
    let inFlight = 0;
    let served = 0;
    const local = await listen((_request, response) => {
      served++;
      inFlight++;
      response.on("close", () => inFlight--);
      if (served <= 10) {
        response.writeHead(200, { "Content-Type": "application/json" });
        stream(response, Number.POSITIVE_INFINITY, 64 * 1024, '{"data":{"blob":"');
      } else if (served <= 20) {
        response.writeHead(302, { Location: "https://elsewhere.test/" });
        stream(response, Number.POSITIVE_INFINITY, 64 * 1024);
      } else {
        response.writeHead(200, { "Content-Type": "application/json" }).end(tagBody);
      }
    });
    const client = new Octonomy({ ...base, baseUrl: local.baseUrl, timeout: 10_000 });

    for (let i = 0; i < 20; i++) {
      const error = await rejection<Error>(client.tags.get("tag_1"));
      expect(error).toBeInstanceOf(
        i < 10 ? OctonomyMalformedResponseError : OctonomyTransportError,
      );
      await vi.waitFor(() => expect(inFlight).toBe(0), { timeout: 5000, interval: 5 });
    }
    const tag = await client.tags.get("tag_1");

    expect(tag.id).toBe("tag_1");
    expect(served).toBe(21);
  }, 60_000);
});

/** A body whose reads never resolve and whose cancel() never settles. */
function stuckBody(): FetchLikeBody & { cancels: number } {
  const body = {
    cancels: 0,
    getReader: () => ({
      read: () => new Promise<never>(() => undefined),
      cancel: () => {
        body.cancels++;
        return new Promise<void>(() => undefined);
      },
      releaseLock: () => undefined,
    }),
  };
  return body;
}

function respond(body: FetchLikeBody | null, status = 200): FetchLikeResponse {
  return { status, type: "basic", headers: new Headers(), body };
}

describe("the deadline, independent of the injected fetch", () => {
  it("settles when fetch ignores the signal and never settles", async () => {
    const fetch: FetchLike = () => new Promise(() => undefined);
    const client = new Octonomy({ ...base, baseUrl: "https://octonomy.test", timeout: 100, fetch });

    const error = await rejection<OctonomyTransportError>(client.tags.get("tag_1"));

    expect(error.reason).toBe("timeout");
  });

  it("settles when the body ignores abort and cancel() never settles", async () => {
    const body = stuckBody();
    const fetch: FetchLike = async () => respond(body);
    const client = new Octonomy({ ...base, baseUrl: "https://octonomy.test", timeout: 100, fetch });

    const error = await rejection<OctonomyTransportError>(client.tags.get("tag_1"));

    expect(error.reason).toBe("timeout");
    expect(body.cancels).toBe(1);
  });

  it("cancels the body of a response that arrives after the deadline", async () => {
    const body = stuckBody();
    let resolveLate: (response: FetchLikeResponse) => void = () => undefined;
    const fetch: FetchLike = () =>
      new Promise((resolve) => {
        resolveLate = resolve;
      });
    const client = new Octonomy({ ...base, baseUrl: "https://octonomy.test", timeout: 50, fetch });

    const error = await rejection<OctonomyTransportError>(client.tags.get("tag_1"));
    resolveLate(respond(body));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(error.reason).toBe("timeout");
    expect(body.cancels).toBe(1);
  });

  it("swallows a rejection that arrives after the deadline", async () => {
    let rejectLate: (error: unknown) => void = () => undefined;
    const fetch: FetchLike = () =>
      new Promise((_resolve, reject) => {
        rejectLate = reject;
      });
    const client = new Octonomy({ ...base, baseUrl: "https://octonomy.test", timeout: 50, fetch });

    const error = await rejection<OctonomyTransportError>(client.tags.get("tag_1"));
    rejectLate(new TypeError("fetch failed"));
    // An unhandled rejection here would fail the run.
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(error.reason).toBe("timeout");
  });

  it("settles once when the caller's abort races the timeout", async () => {
    const fetch: FetchLike = () => new Promise(() => undefined);
    const client = new Octonomy({ ...base, baseUrl: "https://octonomy.test", timeout: 50, fetch });
    const caller = new AbortController();
    setTimeout(() => caller.abort(), 50);

    const error = await rejection<OctonomyTransportError>(
      client.tags.get("tag_1", {}, { signal: caller.signal }),
    );

    expect(["timeout", "aborted"]).toContain(error.reason);
  });
});

describe("writes through an injected fetch", () => {
  it("are unknown after a failure even with a pre-dispatch code (ENG-41)", async () => {
    let delivered = 0;
    // A wrapper whose first attempt reached the server, and whose retry was refused.
    const fetch: FetchLike = async () => {
      delivered++;
      throw Object.assign(new TypeError("fetch failed"), {
        cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
      });
    };
    const client = new Octonomy({ ...base, baseUrl: "https://octonomy.test", fetch });

    const write = await rejection<OctonomyTransportError>(client.tags.delete("tag_1"));
    const read = await rejection<OctonomyTransportError>(client.tags.get("tag_1"));

    expect(delivered).toBe(2);
    expect(write.causeCode).toBe("ECONNREFUSED");
    expect(write.sideEffects).toBe("unknown");
    expect(write.retryable).toBe(false);
    expect(read.sideEffects).toBe("none");
    expect(read.retryable).toBe(true);
  });
});
