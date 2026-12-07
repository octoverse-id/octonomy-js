import axios, {
  type AxiosAdapter,
  AxiosHeaders,
  type AxiosInstance,
  type AxiosResponse,
} from "axios";
import { ApiError, OctonomyMalformedResponseError, OctonomyTransportError } from "./errors";
import { isRecord, nullableString } from "./internal";
import { type Page, parsePagination } from "./pagination";
import { VERSION } from "./version";

/** Per-call request options. */
export interface RequestOptions {
  /** Overrides the configured actor id for one call (sent as X-Actor-ID). */
  actorId?: string;
  /** Aborts the request when the signal fires. */
  signal?: AbortSignal;
}

/** Configuration the Transport needs; built by the Client from OctonomyConfig. */
export interface TransportConfig {
  baseUrl: string;
  token: string;
  tenantId: string;
  actorId?: string;
  timeout?: number;
  userAgent?: string;
  adapter?: AxiosAdapter;
}

interface RequestArgs {
  method: string;
  path: string;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
  options?: RequestOptions;
}

/** A 2xx response, before its envelope is checked. */
interface Received {
  status: number;
  body: unknown;
  requestId: string | null;
}

const API_PREFIX = "/api/v1";

/**
 * Transport is the single HTTP entry point. It builds requests under the
 * /api/v1 prefix, attaches the auth/tenant headers, sends them through axios,
 * and converts non-2xx responses into typed errors.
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
  private readonly http: AxiosInstance;
  private readonly actorId: string | null;

  constructor(config: TransportConfig) {
    this.actorId = config.actorId ?? null;
    this.http = axios.create({
      baseURL: `${config.baseUrl.replace(/\/+$/, "")}${API_PREFIX}`,
      timeout: config.timeout,
      adapter: config.adapter,
      // The SDK owns status handling so it can map errors to typed exceptions.
      validateStatus: () => true,
      headers: {
        Authorization: `Bearer ${config.token}`,
        "X-Tenant-ID": config.tenantId,
        Accept: "application/json",
        "User-Agent": config.userAgent ?? `octonomy-js/${VERSION}`,
      },
    });
  }

  /**
   * Call a single-resource endpoint and map the object under `data`.
   *
   * @throws OctonomyMalformedResponseError when the 2xx body has no non-empty
   *   JSON object under `data`.
   */
  async one<T>(args: RequestArgs, map: (raw: Record<string, unknown>) => T): Promise<T> {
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
  async many<T>(args: RequestArgs, map: (raw: Record<string, unknown>) => T): Promise<Page<T>> {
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
  async none(args: RequestArgs): Promise<void> {
    await this.send(args);
  }

  /** Send the request and return the 2xx; throw a typed error for anything else. */
  private async send(args: RequestArgs): Promise<Received> {
    const headers: Record<string, string> = {};
    const actor = args.options?.actorId ?? this.actorId;
    if (actor) {
      headers["X-Actor-ID"] = actor;
    }

    let response: AxiosResponse<unknown>;
    try {
      response = await this.http.request({
        method: args.method,
        url: args.path,
        params: args.query,
        data: args.body,
        headers,
        signal: args.options?.signal,
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      throw new OctonomyTransportError(`octonomy: request failed: ${message}`, { cause });
    }

    if (response.status < 200 || response.status >= 300) {
      throw ApiError.fromResponse(response.status, response.data);
    }

    return {
      status: response.status,
      body: response.data,
      requestId: requestIdOf(response.headers),
    };
  }
}

/** The X-Request-ID response header, if the server sent one. */
function requestIdOf(headers: AxiosResponse["headers"]): string | null {
  // axios hands adapters' headers back as AxiosHeaders (case-insensitive get);
  // the raw-object branch only satisfies the declared type.
  const value =
    headers instanceof AxiosHeaders ? headers.get("X-Request-ID") : headers["x-request-id"];
  return nullableString(value);
}

/** An object with at least one key: what a serialized Octonomy resource always is. */
function isResource(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).length > 0;
}

function malformed(
  args: RequestArgs,
  received: Received,
  problem: string,
): OctonomyMalformedResponseError {
  const endpoint = `${args.method} ${API_PREFIX}/${args.path}`;
  return new OctonomyMalformedResponseError(
    `octonomy: malformed response from ${endpoint} (HTTP ${received.status}): ${problem}. ` +
      "The SDK cannot tell which side is out of step: check that baseUrl is the Octonomy API's " +
      "address and that this SDK release supports the server's version; if both hold, report the " +
      "response to the SDK's maintainers as a contract mismatch.",
    { statusCode: received.status, requestId: received.requestId },
  );
}
