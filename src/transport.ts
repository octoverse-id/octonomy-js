import { DecodeFailure, Raw } from "./decode";
import {
  apiErrorFor,
  malformedErrorFor,
  type RequestFacts,
  type TransportFailure,
  transportErrorFor,
} from "./error-table";
import {
  type MalformedResponseReason,
  OctonomyError,
  type OctonomyMalformedResponseError,
  type OctonomyTransportError,
  type RequestContext,
  type TransportErrorReason,
} from "./errors";
import type {
  FetchLike,
  FetchLikeBody,
  FetchLikeBodyReader,
  FetchLikeInit,
  FetchLikeResponse,
} from "./fetch";
import type { HealthStatus } from "./health";
import { isRecord } from "./internal";
import type { ApiVersion, Base, Decode, DecodeOne, HttpMethod } from "./operation";
import { decodePagination, type Page } from "./pagination";
import {
  causeCodeOf,
  causeNameOf,
  isPreDispatchCode,
  rawNameOf,
  scrubText,
  traceOf,
} from "./redact";
import { VERSION } from "./version";

/**
 * Configuration the Transport needs; built by the Client from OctonomyConfig,
 * or by OctonomyHealth with no API version and no credentials.
 */
export interface TransportConfig {
  baseUrl: string;
  /** Null for a transport that reaches only the server root (the health probes). */
  apiVersion: ApiVersion | null;
  /** Null for the credential-free health transport, which sends neither header. */
  token: string | null;
  tenantId: string | null;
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
  /** Where `path` is rooted: under /api/{v}/, or at the server root. */
  base: Base;
  /** The encoded path under its base, e.g. "tags/abc". */
  path: string;
  /** True when resending the request unchanged is safe; see `Operation.idempotent`. */
  idempotent: boolean;
  /** The 2xx statuses the operation answers with. */
  success: readonly number[];
  /** For a write, the call that shows whether it was applied; null for a read. */
  reread: string | null;
  /** "<METHOD> /api/{v}/<path>" (or "<METHOD> /<path>" at the server root) for messages, never the query string. */
  label: string;
  query: Record<string, string>;
  /** The JSON body text, when the request has one. */
  body: string | undefined;
  /** Per-request headers: X-Actor-ID, the namespace pair, X-Request-ID. */
  headers: Record<string, string>;
  signal: AbortSignal | undefined;
}

/**
 * The most a 2xx body may hold, in decoded bytes counted as the stream is
 * read (never from Content-Length). Beyond it the read stops and the request
 * rejects, so a runaway body cannot exhaust the caller's memory.
 */
export const MAX_BODY_BYTES = 16 * 1024 * 1024;

/** The most of a non-2xx body read; beyond it the error is mapped by status alone. */
export const MAX_ERROR_BODY_BYTES = 64 * 1024;

/** What one exchange produced. `text` is null for a non-2xx body over its cap. */
interface Exchanged {
  status: number;
  text: string | null;
  requestId: string | null;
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
 * /api/{v} prefix (or at the server root, for the health probes), attaches
 * the auth/tenant headers (none on the credential-free health transport),
 * sends them through the platform `fetch` (or the injected one), and
 * converts non-2xx responses into typed errors.
 *
 * Services read a 2xx only through one(), many() or none(), chosen by the
 * endpoint's response shape; the health probes read their bare `{status}`
 * through probe(), the one reader without an envelope. None of them hands a service the raw body, so a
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
  readonly #apiVersion: ApiVersion | null;
  /** The server root: `baseUrl` without a trailing slash. */
  readonly #server: string;
  /** The server root's path (a baseUrl path prefix, or ""), for error contexts. */
  readonly #serverPath: string;
  readonly #origin: string;
  readonly #headers: Readonly<Record<string, string>>;
  /** The token to scrub from what an error retains; "" when there is none. */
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
    this.#server = config.baseUrl.replace(/\/+$/, "");
    const server = new URL(this.#server);
    this.#serverPath = server.pathname.replace(/\/+$/, "");
    this.#origin = server.origin;
    this.#token = config.token ?? "";
    this.#actorId = config.actorId ?? null;
    this.#timeout = config.timeout;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": config.userAgent ?? `octonomy-js/${VERSION}`,
    };
    // The health transport has no credentials, and sends neither header
    // (CEO-SR10): a probe needs none, and a process that only probes should
    // hold no token.
    if (config.token !== null && config.tenantId !== null) {
      headers.Authorization = `Bearer ${config.token}`;
      headers["X-Tenant-ID"] = config.tenantId;
    }
    this.#headers = headers;
  }

  /** The API version of a request under /api/{v}; only the health transport has none. */
  #version(): ApiVersion {
    if (this.#apiVersion === null) {
      throw new Error("internal: an /api request on a transport without an API version");
    }
    return this.#apiVersion;
  }

  /** The request URL: its base, the service's path and its query string. */
  #url(args: PreparedRequest): string {
    const root = args.base === "server" ? this.#server : `${this.#server}/api/${this.#version()}`;
    const search = new URLSearchParams(args.query).toString();
    return search === "" ? `${root}/${args.path}` : `${root}/${args.path}?${search}`;
  }

  /**
   * Call a single-resource endpoint and decode the object under `data`.
   *
   * @throws OctonomyMalformedResponseError with reason `envelope` when the 2xx
   *   body has no non-empty JSON object under `data`, and `decode` when a
   *   declared field is missing or has the wrong type.
   */
  async one<T>(args: PreparedRequest, decode: DecodeOne<T>): Promise<T> {
    const received = await this.send(args);
    expectStatus(received, args);
    const body = jsonBody(received);
    const data = isRecord(body) ? body.data : undefined;
    if (!isResource(data)) {
      throw malformed(received, "envelope", 'expected a non-empty JSON object under "data"');
    }
    const response = { status: received.status };
    return decoding(received, () => decode(new Raw(data, "data", this.#version()), response));
  }

  /**
   * Call a list endpoint and decode its `{data, pagination}` envelope into a
   * Page. The whole envelope is checked before any row is decoded.
   *
   * @throws OctonomyMalformedResponseError with reason `envelope` when `data`
   *   is not an array of non-empty objects or `pagination` is not an object,
   *   and `decode` when a declared field of a row or of `pagination` is
   *   missing or has the wrong type. With `echoOffset`, also `offset_mismatch`
   *   when `pagination.offset` differs from the offset the request sent.
   */
  async many<T>(args: PreparedRequest, decode: Decode<T>, echoOffset = false): Promise<Page<T>> {
    const received = await this.send(args);
    expectStatus(received, args);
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
    const pagination = body.pagination;
    if (!isRecord(pagination)) {
      throw malformed(received, "envelope", 'expected a JSON object under "pagination"');
    }
    const version = this.#version();
    const page = decoding(received, () => ({
      data: rows.map((row, index) => decode(new Raw(row, `data[${index}]`, version))),
      pagination: decodePagination(new Raw(pagination, "pagination", version)),
    }));
    // A walk advances by offset. A server or proxy that ignores `offset` serves
    // page one again, and the walk would repeat it forever (CEO-SR17).
    const sent = Number(args.query.offset ?? "0");
    if (echoOffset && page.pagination.offset !== sent) {
      throw malformed(
        received,
        "offset_mismatch",
        `asked for offset ${sent}, but the page is at offset ${page.pagination.offset}`,
      );
    }
    return page;
  }

  /**
   * The error a request would reject with if sent now under an aborted
   * signal: `aborted`, nothing sent. A walk throws it when the caller aborts
   * between two items it already holds.
   */
  abortedError(args: PreparedRequest): OctonomyTransportError {
    return this.transportError(this.facts(args), { reason: "aborted", preDispatch: true });
  }

  /**
   * Call an endpoint that answers 204 No Content (delete/deactivate). Any
   * other 2xx rejects: an HTML 200 from a proxy or an SPA host would
   * otherwise report a delete that never happened (octonomy-go asserts 204).
   */
  async none(args: PreparedRequest): Promise<void> {
    const received = await this.send(args);
    if (received.status !== 204) {
      throw malformed(
        received,
        "unexpected_delete_response",
        "expected 204 No Content; the delete may not have happened",
      );
    }
  }

  /**
   * Read a health probe's bare `{status}` body: the one reader without an
   * envelope (CEO-SR10). A non-blank `status` string is the answer at any
   * HTTP status: `ok` is true on a 2xx and false otherwise, as for the 503
   * `unavailable`. Without one, a 2xx is malformed and any other status is
   * an ApiError.
   */
  async probe(args: PreparedRequest): Promise<HealthStatus> {
    const { response, body, facts } = await this.answer(args);
    const ok = response.status >= 200 && response.status < 300;
    const status = body.json ? healthStatusOf(body.value) : null;
    if (status !== null) {
      return { ok, status, httpStatus: response.status };
    }
    if (!ok) {
      throw apiErrorFor(facts, response.status, body.json ? body.value : null, response.requestId);
    }
    throw malformedErrorFor(
      facts,
      body.json ? "envelope" : "not_json",
      response.status,
      response.requestId,
      "expected a JSON object with a non-blank `status` string",
    );
  }

  /** Send the request and return the 2xx; throw a typed error for anything else. */
  private async send(args: PreparedRequest): Promise<Received> {
    const { response, body, facts } = await this.answer(args);
    if (response.status < 200 || response.status >= 300) {
      throw apiErrorFor(facts, response.status, body.json ? body.value : null, response.requestId);
    }
    return { status: response.status, body, requestId: response.requestId, facts };
  }

  /** Send the request and decode whatever body came back, at any status. */
  private async answer(
    args: PreparedRequest,
  ): Promise<{ response: Exchanged; body: Decoded; facts: RequestFacts }> {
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
    const response = await this.exchange(this.#url(args), init, args, facts);
    const body: Decoded = response.text === null ? { json: false } : decodeBody(response.text);
    return { response, body, facts };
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
    // Every caller-supplied string is scrubbed, not just the path and query: a
    // namespace part or request id can hold the token by mistake, and the
    // context is serialized with the error.
    const requestId = args.headers["X-Request-ID"];
    const context: RequestContext = Object.freeze({
      apiVersion: args.base === "server" ? null : this.#version(),
      method: args.method,
      path: scrubText(
        args.base === "server"
          ? `${this.#serverPath}/${args.path}`
          : `${this.#serverPath}/api/${this.#version()}/${args.path}`,
        token,
      ),
      query: Object.freeze(query),
      namespace:
        namespaceType !== undefined && namespaceId !== undefined
          ? Object.freeze({
              type: scrubText(namespaceType, token),
              id: scrubText(namespaceId, token),
            })
          : null,
      sdkVersion: VERSION,
      origin: scrubText(this.#origin, token),
      requestId: requestId === undefined ? null : scrubText(requestId, token),
    });
    return { context, idempotent: args.idempotent, reread: args.reread, token };
  }

  /**
   * Run one fetch and read its body under the client timeout and the caller's
   * signal. The fetch and the read run as one task, raced once against a
   * deadline that the timer or the caller's abort settles. So the call
   * settles on time even when an injected fetch ignores `signal` or a body
   * stalls: at the deadline the reader is cancelled (never awaited), a late
   * response's body is cancelled, and a late rejection is swallowed.
   *
   * The timer and the listener are released in `finally`; `AbortSignal.any`
   * would leave dependent signals on a reused caller signal until garbage
   * collection.
   */
  private async exchange(
    url: string,
    init: Omit<FetchLikeInit, "signal">,
    args: PreparedRequest,
    facts: RequestFacts,
  ): Promise<Exchanged> {
    const callerSignal = args.signal;
    if (callerSignal?.aborted) {
      // Refused before dispatch: nothing reached the server.
      throw this.transportError(facts, { reason: "aborted", preDispatch: true });
    }

    const controller = new AbortController();
    const deadline = deferred();
    let reader: FetchLikeBodyReader | null = null;
    let stopped = false;
    const stop = (reason: "timeout" | "aborted"): void => {
      if (stopped) {
        return;
      }
      stopped = true;
      // Settle first, so the caller's rejection wins any race with the
      // fetch's own reaction to the abort.
      deadline.reject(this.transportError(facts, { reason }));
      controller.abort();
      if (reader !== null) {
        cancelQuietly(reader);
      }
    };
    const onAbort = (): void => stop("aborted");
    callerSignal?.addEventListener("abort", onAbort, { once: true });
    const timer = this.#timeout > 0 ? setTimeout(() => stop("timeout"), this.#timeout) : undefined;

    const work = this.receive(url, { ...init, signal: controller.signal }, facts, (taken) => {
      reader = taken;
      if (stopped) {
        cancelQuietly(taken);
      }
    });
    // After the deadline wins, a late rejection has no one to reach.
    work.catch(ignore);
    try {
      return await Promise.race([work, deadline.promise]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      callerSignal?.removeEventListener("abort", onAbort);
    }
  }

  /**
   * Fetch and read the body. Redirects are never followed (`redirect:
   * "manual"`): following one can turn a POST into a GET or carry the token
   * to another host. A 2xx body is read up to 16 MiB, a non-2xx body up to
   * 64 KiB. Every body not read to its end is cancelled in `finally` (a 3xx,
   * a cap, a throw between headers and body), so none holds a pooled
   * connection.
   */
  private async receive(
    url: string,
    init: FetchLikeInit,
    facts: RequestFacts,
    track: (reader: FetchLikeBodyReader) => void,
  ): Promise<Exchanged> {
    let response: FetchLikeResponse;
    try {
      response = await this.#fetch(url, { ...init, redirect: "manual" });
    } catch (error) {
      throw this.failure(facts, error, false);
    }
    const body = response.body;
    let released = false;
    try {
      if (init.signal.aborted) {
        // The deadline already settled the call; drop the late response.
        throw new Error("late response");
      }
      const status = response.status;
      const requestId = response.headers.get("X-Request-ID");
      if (response.type === "opaqueredirect" || (status >= 300 && status < 400)) {
        throw this.transportError(facts, {
          reason: "redirect",
          redirect: { status, origin: originOf(response.headers.get("Location")) },
        });
      }
      const ok = status >= 200 && status < 300;
      const read = await readCapped(body, ok ? MAX_BODY_BYTES : MAX_ERROR_BODY_BYTES, track);
      released = true;
      if (ok && read === null) {
        throw malformedErrorFor(
          facts,
          "response_too_large",
          status,
          requestId,
          `the body exceeded ${MAX_BODY_BYTES} bytes, so the SDK stopped reading it`,
        );
      }
      return { status, text: read, requestId };
    } catch (error) {
      if (error instanceof OctonomyError) {
        throw error;
      }
      throw this.failure(facts, error, true);
    } finally {
      if (!released) {
        discard(body);
      }
    }
  }

  /**
   * Classify what `fetch`, or a body read, threw. Through an injected `fetch`,
   * anything but the platform's network `TypeError` or an `AbortError` is a
   * defect in the wrapper (`fetch_threw`), reported with its stack frames.
   */
  private failure(
    facts: RequestFacts,
    error: unknown,
    afterHeaders: boolean,
  ): OctonomyTransportError {
    const name = rawNameOf(error);
    const platform = name === "TypeError" || name === "AbortError" || name === "TimeoutError";
    if (this.#injected && !platform) {
      return this.transportError(facts, {
        reason: "fetch_threw",
        causeName: causeNameOf(error),
        trace: traceOf(error),
      });
    }
    const causeCode = causeCodeOf(error, this.#token);
    return this.transportError(facts, {
      reason: "network",
      causeName: causeNameOf(error),
      causeCode,
      // Only a failure before any response can prove nothing was sent, and
      // only through the global fetch (ENG-41).
      preDispatch: !afterHeaders && !this.#injected && isPreDispatchCode(causeCode),
    });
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
    failure: Partial<TransportFailure> & { reason: TransportErrorReason },
  ): OctonomyTransportError {
    return transportErrorFor(facts, {
      preDispatch: false,
      causeName: null,
      causeCode: null,
      timeoutMs: this.#timeout,
      redirect: null,
      trace: [],
      ...failure,
    });
  }
}

/** A health body's `status`: a non-blank string, or null for anything else. */
function healthStatusOf(value: unknown): string | null {
  if (!isRecord(value)) {
    return null;
  }
  const status = value.status;
  return typeof status === "string" && status.trim() !== "" ? status : null;
}

function ignore(): void {}

/** A promise that only rejects, and its reject function. */
function deferred(): { promise: Promise<never>; reject: (error: unknown) => void } {
  let reject: (error: unknown) => void = ignore;
  const promise = new Promise<never>((_resolve, settle) => {
    reject = settle;
  });
  return { promise, reject };
}

/** Cancel a reader without waiting: a `cancel()` that never settles must not hold the call. */
function cancelQuietly(reader: FetchLikeBodyReader): void {
  try {
    reader.cancel().catch(ignore);
  } catch {
    // Already released or errored: nothing left to free.
  }
}

/** Cancel a body that was not read, so it does not pin a pooled connection. */
function discard(body: FetchLikeBody | null): void {
  if (body === null) {
    return;
  }
  try {
    cancelQuietly(body.getReader());
  } catch {
    // Locked or already consumed.
  }
}

/** The origin a Location header names, or null when it is missing, relative or not http(s). */
function originOf(location: string | null): string | null {
  if (location === null) {
    return null;
  }
  try {
    const url = new URL(location);
    // `origin` never includes userinfo.
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * Read a body as UTF-8 text, or null once it exceeds `cap` bytes (the reader
 * is then cancelled). Chunks are collected and joined once rather than
 * concatenated per read, and no read is raced: the deadline cancels the
 * reader instead.
 */
async function readCapped(
  body: FetchLikeBody | null,
  cap: number,
  track: (reader: FetchLikeBodyReader) => void,
): Promise<string | null> {
  if (body === null) {
    return "";
  }
  const reader = body.getReader();
  track(reader);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      size += chunk.value.byteLength;
      if (size > cap) {
        cancelQuietly(reader);
        return null;
      }
      chunks.push(chunk.value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // A pending read after cancel: the lock goes with the stream.
    }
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

/** A 2xx outside the operation's success statuses is `unexpected_status`. */
function expectStatus(received: Received, args: PreparedRequest): void {
  if (!args.success.includes(received.status)) {
    throw malformed(
      received,
      "unexpected_status",
      `this operation answers ${args.success.join(" or ")}`,
    );
  }
}

/** The 2xx's JSON value; a body that is not JSON is `not_json`. */
function jsonBody(received: Received): unknown {
  if (!received.body.json) {
    throw malformed(received, "not_json", "the body is not JSON");
  }
  return received.body.value;
}

/** Run a decoder, reporting a missing or mistyped field as `decode` with its path. */
function decoding<T>(received: Received, decode: () => T): T {
  try {
    return decode();
  } catch (error) {
    if (error instanceof DecodeFailure) {
      throw malformed(received, "decode", `${error.path}: ${error.problem}`);
    }
    throw error;
  }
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
