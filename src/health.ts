import {
  type ConnectionConfig,
  DEFAULT_TIMEOUT_MS,
  refuse,
  requireObject,
  validateEndpoint,
  validateRuntime,
} from "./config";
import type { OpenEnum } from "./decode";
import type { FetchLike } from "./fetch";
import { Caller, operation, probe } from "./operation";
import { Transport } from "./transport";

/**
 * The server's word for its state: `"ok"`, or `"unavailable"` when a
 * readiness check fails. Open (ENG-50): a newer server's word decodes as a
 * plain string.
 */
export type HealthState = OpenEnum<"ok" | "unavailable">;

/**
 * A health probe's answer. `ok` is true when the server answered 2xx with a
 * `status`; a server that is up but not ready answers 503 `unavailable`,
 * which is `ok: false`, not an error. An answer without a `status` (a proxy's
 * 502, a 404 from the wrong `baseUrl`, a redirect) and no answer at all (a
 * refused connection, a timeout) reject instead.
 */
export interface HealthStatus {
  ok: boolean;
  /** The server's word for its state, e.g. `"ok"`. */
  status: HealthState;
  /** The HTTP status the probe got, e.g. 200 or 503. */
  httpStatus: number;
}

/** Configuration for `OctonomyHealth`: how to reach the server, and no credentials. */
export interface OctonomyHealthConfig {
  /**
   * The Octonomy server's origin, as for `OctonomyConfig.baseUrl`. The probes
   * go to `{baseUrl}/health/live` and `{baseUrl}/health/ready`, outside
   * `/api/{v}`.
   */
  baseUrl: string;
  /** Milliseconds allowed for each probe, body included. Defaults to 30000; `0` disables it. */
  timeout?: number;
  /** The `fetch` used for every probe; defaults to the global `fetch`. */
  fetch?: FetchLike;
  /** Overrides the default `octonomy-js/<version>` User-Agent. */
  userAgent?: string;
}

/**
 * The one option a probe takes: a probe sends no namespace and no actor, and
 * the server reads no request id from it.
 */
export interface HealthRequestOptions {
  /** Aborts the probe, e.g. `AbortSignal.timeout(2000)` for a tighter deadline. */
  signal?: AbortSignal;
}

const CONFIG_KEYS: ReadonlySet<string> = new Set([
  "baseUrl",
  "timeout",
  "fetch",
  "userAgent",
] satisfies (keyof OctonomyHealthConfig)[]);

/**
 * The probes, at the server root rather than under /api/{v}. `success` names
 * the status 3.2.2 sends; `probe()` does not check it, since a probe's answer
 * is its `status` at any HTTP status, and any 2xx carrying one is ok
 * (CEO-SR10). @internal
 */
export const HEALTH_OPERATIONS = {
  live: operation<undefined, HealthStatus>({
    name: "health.live",
    method: "GET",
    base: "server",
    path: "health/live",
    fields: null,
    success: [200],
    idempotent: true,
    reread: null,
    options: ["signal"],
    read: probe,
  }),
  ready: operation<undefined, HealthStatus>({
    name: "health.ready",
    method: "GET",
    base: "server",
    path: "health/ready",
    fields: null,
    success: [200],
    idempotent: true,
    reread: null,
    options: ["signal"],
    read: probe,
  }),
};

/**
 * Probes an Octonomy server's liveness and readiness. It sends no
 * credentials, and holds none, so a process that only checks the server
 * needs no token; `Octonomy.health` is one on the client's own `baseUrl`.
 * Unlike `Octonomy`, it may run where a browser `document` exists.
 *
 * An outage arrives either as `ok: false` (the server answered, not ready)
 * or as a rejection (no answer, or an answer without a `status`), so a
 * readiness check handles both:
 *
 * ```ts
 * async function isReady(health: OctonomyHealth): Promise<boolean> {
 *   try {
 *     return (await health.ready({ signal: AbortSignal.timeout(2000) })).ok;
 *   } catch (error) {
 *     const { code, reason } = error as { code?: string; reason?: string };
 *     console.warn("octonomy not ready:", code ?? reason);
 *     return false;
 *   }
 * }
 * ```
 *
 * A probe's answer does not prove which server answered: it is
 * unauthenticated. Make one authenticated read at startup to check the
 * token, the tenant and the server together.
 */
export class OctonomyHealth {
  readonly #caller: Caller;

  /** @throws OctonomyConfigError when the configuration is invalid. */
  constructor(config: OctonomyHealthConfig) {
    requireObject(config, "{ baseUrl }");
    validateKeys(config as unknown as Record<string, unknown>);
    validateEndpoint(config as ConnectionConfig);
    validateRuntime(config as ConnectionConfig);
    const transport = new Transport({
      baseUrl: config.baseUrl,
      apiVersion: null,
      token: null,
      tenantId: null,
      timeout: config.timeout ?? DEFAULT_TIMEOUT_MS,
      userAgent: config.userAgent,
      fetch: config.fetch,
    });
    this.#caller = new Caller(transport, null);
  }

  /**
   * Whether the server process is up (GET /health/live). Resolves to `ok:
   * true` with status `"ok"` while it runs.
   *
   * Any answer other than a redirect that carries a `status` resolves, with
   * `ok` false when its HTTP status is not 2xx. Without one, a non-2xx answer
   * rejects with an `ApiError` for its status and a 2xx with
   * OctonomyMalformedResponseError; a redirect, or no answer, rejects with
   * OctonomyTransportError. A probe sends no token, so it does not show that
   * requests will authenticate.
   */
  live(options?: HealthRequestOptions | null): Promise<HealthStatus> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(HEALTH_OPERATIONS.live, [options], arguments);
  }

  /**
   * Whether the server can serve requests (GET /health/ready): `ok: true`
   * when its dependencies answer, `ok: false` with status `"unavailable"`
   * (HTTP 503) when one does not. An answer without a `status`, or none at
   * all, rejects as `live()` describes.
   */
  ready(options?: HealthRequestOptions | null): Promise<HealthStatus> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(HEALTH_OPERATIONS.ready, [options], arguments);
  }
}

function validateKeys(config: Record<string, unknown>): void {
  for (const key of Object.keys(config)) {
    if (CONFIG_KEYS.has(key) || config[key] === undefined) {
      continue;
    }
    if (key === "token" || key === "tenantId" || key === "actorId") {
      throw refuse(
        "unknown_key",
        `the config has \`${key}\`, but OctonomyHealth sends no credentials: the probes need none.`,
        `remove \`${key}\`; use Octonomy for authenticated calls.`,
      );
    }
    throw refuse(
      "unknown_key",
      `the config has the key \`${key}\`, which OctonomyHealth does not accept. Accepted keys: ` +
        `${[...CONFIG_KEYS].sort().join(", ")}.`,
      `remove \`${key}\`, or check its spelling.`,
    );
  }
}
