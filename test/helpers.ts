import { readFileSync } from "node:fs";
import {
  type AxiosAdapter,
  AxiosHeaders,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from "axios";
import { expect } from "vitest";
import { Octonomy, type OctonomyConfig } from "../src";

export interface MockResponse {
  status: number;
  data: unknown;
  headers?: Record<string, string>;
}

export interface MockServer {
  client: Octonomy;
  requests: InternalAxiosRequestConfig[];
}

/** Build a client backed by a queue of canned responses via a mock axios adapter. */
export function makeClient(
  responses: MockResponse[],
  config: Partial<OctonomyConfig> = {},
): MockServer {
  const requests: InternalAxiosRequestConfig[] = [];
  let index = 0;

  const adapter: AxiosAdapter = async (request) => {
    requests.push(request);
    const next = responses[index++] ?? { status: 200, data: {} };
    const response: AxiosResponse = {
      data: next.data,
      status: next.status,
      statusText: "",
      headers: new AxiosHeaders(next.headers),
      config: request,
    };
    return response;
  };

  const client = new Octonomy({
    baseUrl: "https://octonomy.test",
    token: "test-token",
    tenantId: "tenant-1",
    adapter,
    ...config,
  });

  return { client, requests };
}

export function lastRequest(server: MockServer): InternalAxiosRequestConfig {
  const request = server.requests.at(-1);
  if (!request) {
    throw new Error("no request was captured");
  }
  return request;
}

export function fullUrl(request: InternalAxiosRequestConfig): string {
  return `${request.baseURL ?? ""}/${request.url ?? ""}`;
}

export function method(request: InternalAxiosRequestConfig): string {
  return (request.method ?? "").toUpperCase();
}

export function header(request: InternalAxiosRequestConfig, name: string): string {
  const value = request.headers.get(name);
  return value == null ? "" : String(value);
}

export function jsonBody(request: InternalAxiosRequestConfig): Record<string, unknown> {
  if (typeof request.data !== "string" || request.data === "") {
    return {};
  }
  return JSON.parse(request.data) as Record<string, unknown>;
}

export function query(request: InternalAxiosRequestConfig): Record<string, string> {
  return (request.params as Record<string, string> | undefined) ?? {};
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
 * Replay a fixture's response through the mock adapter as the JSON text the
 * server sent (an empty string for a bodiless 204), so axios decodes it as it
 * would off the wire.
 */
export function replay(captured: Fixture): MockResponse {
  const { status, headers, body } = captured.response;
  return { status, headers, data: body === null ? "" : JSON.stringify(body) };
}

/** Assert the SDK sent the request the fixture was captured from. */
export function expectCapturedRequest(
  request: InternalAxiosRequestConfig,
  captured: Fixture,
): void {
  expect(method(request)).toBe(captured.request.method);
  expect(new URL(fullUrl(request)).pathname).toBe(captured.request.path);
  expect(query(request)).toEqual(captured.request.query);
  expect(jsonBody(request)).toEqual(captured.request.body ?? {});
}
