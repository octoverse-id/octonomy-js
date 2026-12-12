import { expect } from "vitest";
import { type FetchLike, Octonomy, type OctonomyConfig } from "../src";
import { type Fixture, isSourced, type Reply } from "./corpus";

export {
  completed,
  describeMutation,
  type Fixture,
  fixture,
  type Mutation,
  malformed,
  mutated,
  type Reply,
  replay,
  vector,
} from "./corpus";

/**
 * A hand-written reply. Only error statuses may be written by hand (AGENTS.md
 * forbids hand-written success bodies); a 2xx comes from a `Reply`.
 */
export interface MockResponse {
  status: number;
  /** A string is sent as-is; anything else is sent as its JSON text. */
  data: unknown;
  headers?: Record<string, string>;
}

/** What the fake fetch can answer with. */
export type Queued = Reply | MockResponse;

/** One request the fake fetch received. */
export interface CapturedRequest {
  method: string;
  /** The absolute URL, query string included. */
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
  signal: AbortSignal;
}

export interface MockServer {
  client: Octonomy;
  requests: CapturedRequest[];
}

/** Statuses whose responses cannot carry a body. */
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

/** Refuse a hand-written 2xx: success bodies come from the corpus (ENG-24). */
function checkSourced(next: Queued, position: number): void {
  if (!isSourced(next) && next.status >= 200 && next.status < 300) {
    throw new Error(
      `reply #${position} is a hand-written ${next.status}: a success body comes from ` +
        "fixture()/replay(), vector(), mutated() or malformed() in test/corpus.ts",
    );
  }
}

/** Build the platform Response a fake fetch returns for a queued reply. */
export function toResponse(next: Queued): Response {
  const text = isSourced(next)
    ? next.text
    : typeof next.data === "string"
      ? next.data
      : JSON.stringify(next.data);
  const body = NULL_BODY_STATUSES.has(next.status) || text === null || text === "" ? null : text;
  return new Response(body, { status: next.status, headers: next.headers });
}

/**
 * A fake fetch that answers from a queue of replies and records every request.
 * A hand-written 2xx in the queue throws here, before any request; a request
 * beyond the queue fails as "unexpected request #n".
 */
export function fakeFetch(responses: Queued[]): {
  fetch: FetchLike;
  requests: CapturedRequest[];
} {
  for (const [index, next] of responses.entries()) {
    checkSourced(next, index + 1);
  }
  const requests: CapturedRequest[] = [];
  const fetch: FetchLike = async (url, init) => {
    requests.push({
      method: init.method,
      url,
      headers: { ...init.headers },
      body: init.body,
      signal: init.signal,
    });
    const next = responses[requests.length - 1];
    if (next === undefined) {
      throw new Error(`unexpected request #${requests.length}: ${init.method} ${url}`);
    }
    checkSourced(next, requests.length);
    return toResponse(next);
  };
  return { fetch, requests };
}

/** Build a client backed by a queue of canned responses via a fake fetch. */
export function makeClient(responses: Queued[], config: Partial<OctonomyConfig> = {}): MockServer {
  const fake = fakeFetch(responses);
  const client = new Octonomy({
    baseUrl: "https://octonomy.test",
    token: "test-token",
    // The tenant the fixtures were captured under; the API version is the
    // SDK's default (v2) unless a test passes one.
    tenantId: "harness-tenant",
    fetch: fake.fetch,
    ...config,
  });
  return { client, requests: fake.requests };
}

export function lastRequest(server: MockServer): CapturedRequest {
  const request = server.requests.at(-1);
  if (!request) {
    throw new Error("no request was captured");
  }
  return request;
}

/** The request URL without its query string. */
export function fullUrl(request: CapturedRequest): string {
  const url = new URL(request.url);
  return `${url.origin}${url.pathname}`;
}

export function method(request: CapturedRequest): string {
  return request.method.toUpperCase();
}

/** A request header by case-insensitive name, or "" when absent. */
export function header(request: CapturedRequest, name: string): string {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(request.headers)) {
    if (key.toLowerCase() === wanted) {
      return value;
    }
  }
  return "";
}

export function jsonBody(request: CapturedRequest): Record<string, unknown> {
  if (request.body === undefined || request.body === "") {
    return {};
  }
  return JSON.parse(request.body) as Record<string, unknown>;
}

export function query(request: CapturedRequest): Record<string, string> {
  return Object.fromEntries(new URL(request.url).searchParams);
}

/** Request options a call sent, which the fixture does not record. */
export interface Sent {
  actorId?: string;
  requestId?: string;
}

/**
 * Assert the SDK sent the request the fixture was captured from: method, path,
 * query, JSON body, and the headers a call should send (ENG-2). The tenant and
 * the namespace pair come from the fixture; the actor and request id from the
 * options the call passed (`sent`), or the fixture when it recorded them.
 */
export function expectCapturedRequest(
  request: CapturedRequest,
  captured: Fixture,
  sent: Sent = {},
): void {
  const wanted = captured.request;
  expect(method(request)).toBe(wanted.method);
  expect(new URL(request.url).pathname).toBe(wanted.path);
  expect(query(request)).toEqual(wanted.query);
  expect(request.body === undefined ? null : JSON.parse(request.body)).toEqual(wanted.body);
  // A health capture sent no credentials, and neither may the SDK.
  expect(header(request, "Authorization")).toMatch(
    wanted.credential === "none" ? /^$/ : /^Bearer \S+$/,
  );
  expect(header(request, "X-Tenant-ID")).toBe(wanted.headers["X-Tenant-ID"] ?? "");
  expect(header(request, "X-Namespace-Type")).toBe(wanted.headers["X-Namespace-Type"] ?? "");
  expect(header(request, "X-Namespace-ID")).toBe(wanted.headers["X-Namespace-ID"] ?? "");
  expect(header(request, "X-Actor-ID")).toBe(sent.actorId ?? wanted.headers["X-Actor-ID"] ?? "");
  expect(header(request, "X-Request-ID")).toBe(
    sent.requestId ?? wanted.headers["X-Request-ID"] ?? "",
  );
}

/** The namespace a fixture was captured in, as request options. */
export function scopeOf(
  captured: Fixture,
): { namespace: { type: string; id: string } } | undefined {
  const type = captured.request.headers["X-Namespace-Type"];
  const id = captured.request.headers["X-Namespace-ID"];
  return type === undefined || id === undefined ? undefined : { namespace: { type, id } };
}
