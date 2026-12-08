import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { type FetchLike, Octonomy, type OctonomyConfig } from "../src";

export interface MockResponse {
  status: number;
  /** A string is sent as-is; anything else is sent as its JSON text. */
  data: unknown;
  headers?: Record<string, string>;
}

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

/** Build the platform Response a fake fetch returns for a canned response. */
export function toResponse(next: MockResponse): Response {
  const text = typeof next.data === "string" ? next.data : JSON.stringify(next.data);
  const body = NULL_BODY_STATUSES.has(next.status) || text === "" ? null : text;
  return new Response(body, { status: next.status, headers: next.headers });
}

/**
 * A fake fetch that answers from a queue of canned responses and records every
 * request. A request beyond the queue fails as "unexpected request #n".
 */
export function fakeFetch(responses: MockResponse[]): {
  fetch: FetchLike;
  requests: CapturedRequest[];
} {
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
    return toResponse(next);
  };
  return { fetch, requests };
}

/** Build a client backed by a queue of canned responses via a fake fetch. */
export function makeClient(
  responses: MockResponse[],
  config: Partial<OctonomyConfig> = {},
): MockServer {
  const fake = fakeFetch(responses);
  const client = new Octonomy({
    baseUrl: "https://octonomy.test",
    token: "test-token",
    tenantId: "tenant-1",
    // The vendored fixtures are v1 captures; a v2 test passes apiVersion "v2".
    apiVersion: "v1",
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

/**
 * A request/response pair captured from a real Octonomy server, vendored under
 * test/fixtures/ (see the README there). Success responses in tests come from
 * these, never from hand-written bodies, so a test cannot agree with its author
 * instead of with the server (octonomy-js#49).
 */
export interface Fixture {
  request: {
    method: string;
    path: string;
    query: Record<string, string>;
    body: Record<string, unknown> | null;
  };
  response: {
    status: number;
    headers: Record<string, string>;
    body: unknown;
  };
}

/** Load a captured fixture by name, e.g. `fixture("v1/tags/create")`. */
export function fixture(name: string): Fixture {
  const file = new URL(`./fixtures/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(file, "utf8")) as Fixture;
}

/**
 * Replay a fixture's response through the fake fetch as the JSON text the
 * server sent (no body for a 204), so the SDK decodes it as it would off the
 * wire.
 */
export function replay(captured: Fixture): MockResponse {
  const { status, headers, body } = captured.response;
  return { status, headers, data: body === null ? "" : JSON.stringify(body) };
}

/** Assert the SDK sent the request the fixture was captured from. */
export function expectCapturedRequest(request: CapturedRequest, captured: Fixture): void {
  expect(method(request)).toBe(captured.request.method);
  expect(new URL(request.url).pathname).toBe(captured.request.path);
  expect(query(request)).toEqual(captured.request.query);
  expect(jsonBody(request)).toEqual(captured.request.body ?? {});
}
