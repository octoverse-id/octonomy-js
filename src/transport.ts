import {
  apiErrorFor,
  malformedErrorFor,
  type RequestFacts,
  type TransportFailure,
  transportErrorFor,
} from "./error-table";
import type {
  MalformedResponseReason,
  OctonomyMalformedResponseError,
  OctonomyTransportError,
  RequestContext,
  TransportErrorReason,
} from "./errors";
import type { FetchLike, FetchLikeBody, FetchLikeInit, FetchLikeResponse } from "./fetch";
import { isRecord } from "./internal";
import type { ApiVersion, HttpMethod } from "./operation";
import { type Page, parsePagination } from "./pagination";
import { causeCodeOf, causeNameOf, isPreDispatchCode, scrubText } from "./redact";
import { VERSION } from "./version";

/** Configuration the Transport needs; built by the Client from OctonomyConfig. */
export interface TransportConfig {
  baseUrl: string;
  apiVersion: ApiVersion;
  token: string;
  tenantId: string;
  actorId?: string;
  /** Milliseconds for the whole exchange, body included; 0 disables. */
  timeout: number;
  userAgent?: string;
  fetch?: FetchLike;
}

/**
 * A request an operation has checked and built (see `Caller.prepare`): the
 * path is encoded, the query mapped, the body serialized.
 */
export interface PreparedRequest {
  /** The SDK method, e.g. "tags.get". */
  operation: string;
  method: HttpMethod;
  /** The encoded path under /api/{v}/, e.g. "tags/abc". */
  path: string;
  /** True when resending the request unchanged is safe (reads). */
  idempotent: boolean;
  /** The 2xx statuses the operation answers with. */
  success: readonly number[];
  /** For a write, the call that shows whether it was applied; null for a read. */
  reread: string | null;
  /** "<METHOD> /api/{v}/<path>" for messages: the path, never the query string. */
  label: string;
  query: Record<string, string>;
  /** The JSON body text, when the request has one. */
  body: string | undefined;
  /** Per-request headers: X-Actor-ID, the namespace pair, X-Request-ID. */
  headers: Record<string, string>;
  signal: AbortSignal | undefined;
}

/** A response body: its JSON value when it parses, or `json: false`. */
type Decoded = { json: true; value: unknown } | { json: false };

/** A 2xx response, before its envelope is checked. */
interface Received {
  status: number;
  body: Decoded;
  requestId: string | null;
  facts: RequestFacts;
}

/**
 * Transport is the single HTTP entry point. It builds requests under the
 * /api/{v} prefix, attaches the auth/tenant headers, sends them through the
 * platform `fetch` (or the injected one), and converts non-2xx responses into
 * typed errors.
 *
 * Services read a 2xx only through one(), many() or none(), chosen by the
 * endpoint's response shape. None of them hands a service the raw body, so a
 * service cannot map the envelope itself and get a zero-valued model back
 * (octonomy-js#49).
 *
 * The server wraps every single resource as `{"data": {...}}`
 * (octonomy/core/responses.py upstream) and every list as
 * `{"data": [...], "pagination": {...}}` (octonomy/core/pagination.py). The
 * vendored docs/openapi.yaml shows the bare resource and a bare array instead;
 * the SDK follows the server.
 *
 * @internal
 */
export class Transport {
  // Private fields keep the token out of util.inspect, JSON.stringify and
  // property enumeration of the client graph.
  readonly #fetch: FetchLike;
  /** True when the caller injected `fetch`: a wrapper may have dispatched before failing. */
  readonly #injected: boolean;
  readonly #apiVersion: ApiVersion;
  readonly #root: string;
  /** The root's path (a baseUrl path prefix plus /api/{v}), for error contexts. */
  readonly #rootPath: string;
  readonly #origin: string;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #token: string;
  readonly #actorId: string | null;
  readonly #timeout: number;

  constructor(config: TransportConfig) {
    // Resolve the global at call time, and never call it as a method: a
    // browser-style fetch throws "Illegal invocation" when `this` is not the
    // global object.
    this.#fetch = config.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#injected = config.fetch !== undefined;
    this.#apiVersion = config.apiVersion;
    this.#root = `${config.baseUrl.replace(/\/+$/, "")}/api/${config.apiVersion}`;
    const root = new URL(this.#root);
    this.#rootPath = root.pathname.replace(/\/+$/, "");
    this.#origin = root.origin;
    this.#token = config.token;
    this.#actorId = config.actorId ?? null;
    this.#timeout = config.timeout;
    this.#headers = {
      Authorization: `Bearer ${config.token}`,
      "X-Tenant-ID": config.tenantId,
      Accept: "application/json",
      "User-Agent": config.userAgent ?? `octonomy-js/${VERSION}`,
    };
  }

  /**
   * Call a single-resource endpoint and map the object under `data`.
   *
   * @throws OctonomyMalformedResponseError when the 2xx body has no non-empty
   *   JSON object under `data`.
   */
  async one<T>(args: PreparedRequest, map: (raw: Record<string, unknown>) => T): Promise<T> {
    const received = await this.send(args);
    const body = jsonBody(received);
    const data = isRecord(body) ? body.data : undefined;
    if (!isResource(data)) {
      throw malformed(received, "envelope", 'expected a non-empty JSON object under "data"');
    }
    return map(data);
  }

  /**
   * Call a list endpoint and map its `{data, pagination}` envelope into a Page.
   * The whole envelope is checked before any row is mapped.
   *
   * @throws OctonomyMalformedResponseError when `data` is not an array of
   *   non-empty objects, or `pagination` is not an object.
   */
  async many<T>(args: PreparedRequest, map: (raw: Record<string, unknown>) => T): Promise<Page<T>> {
    const received = await this.send(args);
    const decoded = jsonBody(received);
    const body = isRecord(decoded) ? decoded : {};
    const rows = body.data;
    if (!Array.isArray(rows)) {
      throw malformed(received, "envelope", 'expected a JSON array under "data"');
    }
    if (!rows.every(isResource)) {
      throw malformed(
        received,
        "envelope",
        'expected every "data" item to be a non-empty JSON object',
      );
    }
    if (!isRecord(body.pagination)) {
      throw malformed(received, "envelope", 'expected a JSON object under "pagination"');
    }
    return { data: rows.map(map), pagination: parsePagination(body.pagination) };
  }

  /**
   * Call an endpoint that answers 204 No Content (delete/deactivate). Any body
   * a 2xx carries is ignored.
   */
  async none(args: PreparedRequest): Promise<void> {
    await this.send(args);
  }

  /** Send the request and return the 2xx; throw a typed error for anything else. */
  private async send(args: PreparedRequest): Promise<Received> {
    const headers: Record<string, string> = { ...this.#headers };
    if (this.#actorId !== null) {
      headers["X-Actor-ID"] = this.#actorId;
    }
    Object.assign(headers, args.headers);
    const init: Omit<FetchLikeInit, "signal"> = { method: args.method, headers };
    if (args.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = args.body;
    }

    const facts = this.facts(args);
    const response = await this.exchange(buildUrl(this.#root, args), init, args, facts);
    const body = decodeBody(response.text);
    if (response.status < 200 || response.status >= 300) {
      throw apiErrorFor(facts, response.status, body.json ? body.value : null, response.requestId);
    }
    return { status: response.status, body, requestId: response.requestId, facts };
  }

  /**
   * What an error from this request may say about it: the request context
   * (never the token, headers or body), the operation's idempotency and its
   * re-read call.
   */
  private facts(args: PreparedRequest): RequestFacts {
    const token = this.#token;
    const namespaceType = args.headers["X-Namespace-Type"];
    const namespaceId = args.headers["X-Namespace-ID"];
    const query: Record<string, string> = {};
    for (const [key, value] of Object.entries(args.query)) {
      query[key] = scrubText(value, token);
    }
    const context: RequestContext = Object.freeze({
      apiVersion: this.#apiVersion,
      method: args.method,
      path: scrubText(`${this.#rootPath}/${args.path}`, token),
      query: Object.freeze(query),
      namespace:
        namespaceType !== undefined && namespaceId !== undefined
          ? Object.freeze({ type: namespaceType, id: namespaceId })
          : null,
      sdkVersion: VERSION,
      origin: this.#origin,
      requestId: args.headers["X-Request-ID"] ?? null,
    });
    return { context, idempotent: args.idempotent, reread: args.reread, token };
  }

  /**
   * Run one fetch and read its whole body under the client timeout and the
   * caller's signal. Both feed one AbortController through listeners released
   * in `finally`: `AbortSignal.any` would leave dependent signals on a reused
   * caller signal until garbage collection.
   */
  private async exchange(
    url: string,
    init: Omit<FetchLikeInit, "signal">,
    args: PreparedRequest,
    facts: RequestFacts,
  ): Promise<{ status: number; text: string; requestId: string | null }> {
    const callerSignal = args.signal;
    if (callerSignal?.aborted) {
      // Refused before dispatch: nothing reached the server.
      throw this.transportError(facts, "aborted", null, true);
    }

    const controller = new AbortController();
    let stopped: "timeout" | "aborted" | null = null;
    const onAbort = (): void => {
      stopped ??= "aborted";
      controller.abort();
    };
    callerSignal?.addEventListener("abort", onAbort, { once: true });
    const timer =
      this.#timeout > 0
        ? setTimeout(() => {
            stopped ??= "timeout";
            controller.abort();
          }, this.#timeout)
        : undefined;

    const fetchImpl = this.#fetch;
    try {
      const response: FetchLikeResponse = await fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
      const text = await readText(response.body);
      return {
        status: response.status,
        text,
        requestId: response.headers.get("X-Request-ID"),
      };
    } catch (error) {
      throw this.transportError(facts, stopped ?? "network", error, false);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      callerSignal?.removeEventListener("abort", onAbort);
    }
  }

  /**
   * Build the error for a request that got no usable response. The underlying
   * error is read for its name and code only and never attached, so nothing it
   * carries (the request, its headers) reaches the caller's logs.
   *
   * A write's side effects are `none` only when the failure proves the request
   * never left: an already-aborted signal, or, through the global `fetch`, a
   * cause such as ECONNREFUSED. Through an injected `fetch` they stay
   * `unknown`, since a wrapper may have dispatched an earlier attempt.
   */
  private transportError(
    facts: RequestFacts,
    reason: TransportErrorReason,
    error: unknown,
    refusedBeforeDispatch: boolean,
  ): OctonomyTransportError {
    const causeCode = reason === "network" ? causeCodeOf(error, this.#token) : null;
    const failure: TransportFailure = {
      reason,
      preDispatch:
        refusedBeforeDispatch ||
        (reason === "network" && !this.#injected && isPreDispatchCode(causeCode)),
      causeName: reason === "network" ? causeNameOf(error) : null,
      causeCode,
      timeoutMs: this.#timeout,
      redirect: null,
      trace: [],
    };
    return transportErrorFor(facts, failure);
  }
}

/** The request URL: the API root, the service's path and its query string. */
function buildUrl(root: string, args: PreparedRequest): string {
  const search = new URLSearchParams(args.query).toString();
  return search === "" ? `${root}/${args.path}` : `${root}/${args.path}?${search}`;
}

/**
 * Read a whole response body as UTF-8 text. Chunks are collected and joined
 * once rather than concatenated per read.
 */
async function readText(body: FetchLikeBody | null): Promise<string> {
  if (body === null) {
    return "";
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      chunks.push(chunk.value);
      size += chunk.value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(joined);
}

/** The response body as JSON when it parses; an empty or non-JSON body is `json: false`. */
function decodeBody(text: string): Decoded {
  if (text === "") {
    return { json: false };
  }
  try {
    return { json: true, value: JSON.parse(text) as unknown };
  } catch {
    return { json: false };
  }
}

/** The 2xx's JSON value; a body that is not JSON is `not_json`. */
function jsonBody(received: Received): unknown {
  if (!received.body.json) {
    throw malformed(received, "not_json", "the body is not JSON");
  }
  return received.body.value;
}

/** An object with at least one key: what a serialized Octonomy resource always is. */
function isResource(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).length > 0;
}

function malformed(
  received: Received,
  reason: MalformedResponseReason,
  problem: string,
): OctonomyMalformedResponseError {
  return malformedErrorFor(received.facts, reason, received.status, received.requestId, problem);
}
