import {
  ApiError,
  OctonomyMalformedResponseError,
  OctonomyTransportError,
  type TransportErrorReason,
} from "./errors";
import type { FetchLike, FetchLikeBody, FetchLikeInit, FetchLikeResponse } from "./fetch";
import { isRecord } from "./internal";
import type { ApiVersion, HttpMethod } from "./operation";
import { type Page, parsePagination } from "./pagination";
import { causeCodeOf, causeNameOf } from "./redact";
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
  /** "<METHOD> /api/{v}/<path>" for messages: the path, never the query string. */
  label: string;
  query: Record<string, string>;
  /** The JSON body text, when the request has one. */
  body: string | undefined;
  /** Per-request headers: X-Actor-ID, the namespace pair, X-Request-ID. */
  headers: Record<string, string>;
  signal: AbortSignal | undefined;
}

/** A 2xx response, before its envelope is checked. */
interface Received {
  status: number;
  body: unknown;
  requestId: string | null;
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
  readonly #root: string;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #token: string;
  readonly #actorId: string | null;
  readonly #timeout: number;

  constructor(config: TransportConfig) {
    // Resolve the global at call time, and never call it as a method: a
    // browser-style fetch throws "Illegal invocation" when `this` is not the
    // global object.
    this.#fetch = config.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#root = `${config.baseUrl.replace(/\/+$/, "")}/api/${config.apiVersion}`;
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
    const data = isRecord(received.body) ? received.body.data : undefined;
    if (!isResource(data)) {
      throw malformed(args, received, 'expected a non-empty JSON object under "data"');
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
    const body = isRecord(received.body) ? received.body : {};
    const rows = body.data;
    if (!Array.isArray(rows)) {
      throw malformed(args, received, 'expected a JSON array under "data"');
    }
    if (!rows.every(isResource)) {
      throw malformed(args, received, 'expected every "data" item to be a non-empty JSON object');
    }
    if (!isRecord(body.pagination)) {
      throw malformed(args, received, 'expected a JSON object under "pagination"');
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

    const response = await this.exchange(buildUrl(this.#root, args), init, args);
    const body = decodeBody(response.text);
    if (response.status < 200 || response.status >= 300) {
      throw ApiError.fromResponse(response.status, body);
    }
    return { status: response.status, body, requestId: response.requestId };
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
  ): Promise<{ status: number; text: string; requestId: string | null }> {
    const callerSignal = args.signal;
    if (callerSignal?.aborted) {
      throw this.transportError("aborted", args, null);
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
      throw this.transportError(stopped ?? "network", args, error);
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
   */
  private transportError(
    reason: TransportErrorReason,
    args: PreparedRequest,
    error: unknown,
  ): OctonomyTransportError {
    const endpoint = args.label;
    if (reason === "timeout") {
      return new OctonomyTransportError(
        `octonomy: ${endpoint} timed out after ${this.#timeout} ms. The client timeout covers ` +
          "the whole exchange, including reading the response body; raise `timeout` if the " +
          "server is slow but healthy.",
        { reason, causeCode: null },
      );
    }
    if (reason === "aborted") {
      return new OctonomyTransportError(
        `octonomy: ${endpoint} was aborted by the caller's signal.`,
        { reason, causeCode: null },
      );
    }
    const causeCode = causeCodeOf(error, this.#token);
    const detail = [causeNameOf(error), causeCode].filter((part) => part !== null).join(", ");
    return new OctonomyTransportError(
      `octonomy: ${endpoint} failed before a response arrived (${detail}). Check that baseUrl ` +
        "is reachable from this host, including any proxy between them.",
      { reason, causeCode },
    );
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

/**
 * The response body as JSON when it parses, else the raw text (an empty body
 * stays ""), as the earlier axios transport decoded it: the envelope checks and the
 * status-based error fallback then see the same values.
 */
function decodeBody(text: string): unknown {
  if (text === "") {
    return "";
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** An object with at least one key: what a serialized Octonomy resource always is. */
function isResource(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).length > 0;
}

function malformed(
  args: PreparedRequest,
  received: Received,
  problem: string,
): OctonomyMalformedResponseError {
  const endpoint = args.label;
  return new OctonomyMalformedResponseError(
    `octonomy: malformed response from ${endpoint} (HTTP ${received.status}): ${problem}. ` +
      "The SDK cannot tell which side is out of step: check that baseUrl is the Octonomy API's " +
      "address and that this SDK release supports the server's version; if both hold, report the " +
      "response to the SDK's maintainers as a contract mismatch.",
    { statusCode: received.status, requestId: received.requestId },
  );
}
