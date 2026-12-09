import {
  DEFAULT_TIMEOUT_MS,
  refuse,
  requireObject,
  validateEndpoint,
  validateHeaderValue,
  validateRuntime,
} from "./config";
import type { FetchLike } from "./fetch";
import { OctonomyHealth } from "./health";
import { type ApiVersion, Caller } from "./operation";
import { TagAliasService } from "./resources/aliases";
import { AssignmentService } from "./resources/assignments";
import { AuditLogService } from "./resources/audit-logs";
import { ResourceService } from "./resources/resources";
import { TagService } from "./resources/tags";
import { VocabularyService } from "./resources/vocabularies";
import { Transport } from "./transport";

/** Configuration for the Octonomy client. */
export interface OctonomyConfig {
  /**
   * The Octonomy server's origin, e.g. "https://octonomy.example.com", without
   * a path such as `/api`: the SDK appends `/api/{apiVersion}`. It may not hold
   * credentials, a query string or a fragment.
   */
  baseUrl: string;
  /** Service token sent as `Authorization: Bearer <token>`. */
  token: string;
  /** Tenant id sent as `X-Tenant-ID`; scopes every request. */
  tenantId: string;
  /**
   * The API surface: `"v2"` (the default; servers ≥2.0.0, with namespaces) or
   * `"v1"` (servers older than 2.0.0). Fixed for the client's lifetime.
   */
  apiVersion?: ApiVersion;
  /** Default actor id sent as `X-Actor-ID` (overridable per call). */
  actorId?: string;
  /**
   * Milliseconds allowed for each request, covering the whole exchange
   * including reading the response body. Defaults to 30000; `0` disables the
   * timeout. Must be an integer from 0 to 2147483647. For a shorter deadline on
   * one call, pass `signal` in its `RequestOptions`.
   */
  timeout?: number;
  /** Overrides the default `octonomy-js/<version>` User-Agent. */
  userAgent?: string;
  /**
   * The `fetch` used for every request; defaults to the global `fetch`. Inject
   * one to log or trace requests, or to route them through a proxy (docs/guide.md,
   * "Wrapping the injected fetch" and "Sending requests through a proxy"). The
   * SDK calls it with a string URL and never as a method.
   */
  fetch?: FetchLike;
  /**
   * Allow construction where a browser `document` exists. The SDK refuses by
   * default because a browser would ship the tenant's bearer token to every
   * end user. Set it only in a test suite that runs under jsdom or happy-dom,
   * or in a server runtime whose DOM polyfill (SSR) defines `document`. It is
   * not a promise that the SDK supports browsers.
   */
  allowBrowser?: boolean;
}

const CONFIG_KEYS: ReadonlySet<string> = new Set([
  "baseUrl",
  "token",
  "tenantId",
  "apiVersion",
  "actorId",
  "timeout",
  "userAgent",
  "fetch",
  "allowBrowser",
] satisfies (keyof OctonomyConfig)[]);

/**
 * The entry point to the Octonomy API.
 *
 * ```ts
 * const client = new Octonomy({ baseUrl, token, tenantId });
 * const tag = await client.tags.create({ name: "Featured", slug: "featured", type: "label" });
 * ```
 *
 * The SDK is for server-side code: the token grants access to the whole tenant.
 */
export class Octonomy {
  /** Manages tenant-scoped tag groupings. */
  readonly vocabularies: VocabularyService;
  /** Manages the core tagging units, and resolves slugs to them. */
  readonly tags: TagService;
  /** Manages tag aliases: alternate slugs that resolve to a canonical tag. */
  readonly aliases: TagAliasService;
  /** Assigns tags to the caller's resources, and removes them. */
  readonly assignments: AssignmentService;
  /** Reads and sets the tags on one of the caller's resources, and reads its history. */
  readonly resources: ResourceService;
  /** Reads the audit log, the record of each change to the tenant's data (scope `audit:read`). */
  readonly auditLogs: AuditLogService;
  /**
   * Probes the server's liveness and readiness, without credentials: an
   * `OctonomyHealth` on this client's `baseUrl`, `timeout`, `fetch` and
   * `userAgent`, holding no token.
   */
  readonly health: OctonomyHealth;
  readonly #apiVersion: ApiVersion;

  /** @throws OctonomyConfigError when the configuration is invalid. */
  constructor(config: OctonomyConfig) {
    validateConfig(config);
    this.#apiVersion = config.apiVersion ?? "v2";
    const transport = new Transport({
      baseUrl: config.baseUrl,
      apiVersion: this.#apiVersion,
      token: config.token,
      tenantId: config.tenantId,
      actorId: config.actorId,
      timeout: config.timeout ?? DEFAULT_TIMEOUT_MS,
      userAgent: config.userAgent,
      fetch: config.fetch,
    });
    const caller = new Caller(transport, this.#apiVersion);
    this.vocabularies = new VocabularyService(caller);
    this.tags = new TagService(caller);
    this.aliases = new TagAliasService(caller);
    this.assignments = new AssignmentService(caller);
    this.resources = new ResourceService(caller);
    this.auditLogs = new AuditLogService(caller);
    this.health = new OctonomyHealth({
      baseUrl: config.baseUrl,
      timeout: config.timeout,
      fetch: config.fetch,
      userAgent: config.userAgent,
    });
  }

  /** The API surface every request of this client uses (`/api/v1` or `/api/v2`). */
  get apiVersion(): ApiVersion {
    return this.#apiVersion;
  }
}

function validateConfig(config: OctonomyConfig): void {
  requireObject(config, "{ baseUrl, token, tenantId }");
  validateKeys(config as unknown as Record<string, unknown>);
  if (
    typeof (globalThis as { document?: unknown }).document !== "undefined" &&
    config.allowBrowser !== true
  ) {
    throw refuse(
      "browser_runtime",
      "a browser document exists here, and a browser would ship the tenant's bearer token to " +
        "every end user, so the client refuses to start.",
      "call Octonomy from server-side code. A test suite under jsdom or happy-dom should run SDK " +
        'tests in the "node" environment, or set allowBrowser: true in tests only; a server ' +
        "runtime whose DOM polyfill (SSR) defines document should set allowBrowser: true.",
    );
  }
  for (const key of ["baseUrl", "token", "tenantId"] as const) {
    if (config[key] === undefined || config[key] === null || config[key] === "") {
      throw refuse("missing_value", `${key} is required.`, `pass ${key} in the config.`);
    }
  }
  for (const key of ["tenantId", "token", "actorId"] as const) {
    validateHeaderValue(key, config[key]);
  }
  validateEndpoint(config);
  if (config.apiVersion !== undefined && config.apiVersion !== "v1" && config.apiVersion !== "v2") {
    throw refuse(
      "invalid_api_version",
      'apiVersion must be "v1" or "v2".',
      'use "v2" for a server ≥2.0.0, or "v1" for an older one.',
    );
  }
  validateRuntime(config);
}

function validateKeys(config: Record<string, unknown>): void {
  for (const key of Object.keys(config)) {
    if (CONFIG_KEYS.has(key) || config[key] === undefined) {
      continue;
    }
    if (key === "adapter") {
      throw refuse(
        "retired_key",
        "the config has `adapter`, the axios hook that 1.0.0 replaced with `fetch`.",
        "inject a fetch function as `fetch` instead; docs/migration.md shows the change.",
      );
    }
    if (key === "namespace") {
      throw refuse(
        "unknown_key",
        "the config has `namespace`, but a client has no namespace default: a call that forgot " +
          "it would reach the tenant-wide data.",
        "pass the namespace per request, in each method's options: { namespace: { type, id } }.",
      );
    }
    throw refuse(
      "unknown_key",
      `the config has the key \`${key}\`, which the client does not accept. Accepted keys: ` +
        `${[...CONFIG_KEYS].sort().join(", ")}.`,
      `remove \`${key}\`, or check its spelling.`,
    );
  }
}
