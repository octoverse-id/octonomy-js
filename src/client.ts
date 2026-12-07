import { OctonomyConfigError } from "./errors";
import type { FetchLike } from "./fetch";
import { TagService } from "./resources/tags";
import { VocabularyService } from "./resources/vocabularies";
import { Transport } from "./transport";

/** The default request timeout, in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 30_000;

/** The largest delay `setTimeout` accepts (2³¹−1 ms, about 24.8 days). */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** Configuration for the Octonomy client. */
export interface OctonomyConfig {
  /** Octonomy origin, e.g. "https://octonomy.example.com". The SDK appends /api/v1. */
  baseUrl: string;
  /** Service token sent as `Authorization: Bearer <token>`. */
  token: string;
  /** Tenant id sent as `X-Tenant-ID`; scopes every request. */
  tenantId: string;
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
   * one to log or trace requests, or to route them through a proxy (see the
   * README). The SDK calls it with a string URL and never as a method.
   */
  fetch?: FetchLike;
}

/**
 * The entry point to the Octonomy API.
 *
 * ```ts
 * const client = new Octonomy({ baseUrl, token, tenantId });
 * const tag = await client.tags.create({ name: "Featured", slug: "featured", type: "label" });
 * ```
 */
export class Octonomy {
  /** Manages tenant-scoped tag groupings. */
  readonly vocabularies: VocabularyService;
  /** Manages the core tagging units. */
  readonly tags: TagService;

  constructor(config: OctonomyConfig) {
    validateConfig(config);
    const transport = new Transport({
      baseUrl: config.baseUrl,
      token: config.token,
      tenantId: config.tenantId,
      actorId: config.actorId,
      timeout: config.timeout ?? DEFAULT_TIMEOUT_MS,
      userAgent: config.userAgent,
      fetch: config.fetch,
    });
    this.vocabularies = new VocabularyService(transport);
    this.tags = new TagService(transport);
  }
}

function isBlank(value: string | undefined): boolean {
  return value === undefined || value.trim() === "";
}

function validateConfig(config: OctonomyConfig): void {
  if (typeof config !== "object" || config === null) {
    throw new OctonomyConfigError("octonomy: a config object is required");
  }
  if (isBlank(config.baseUrl)) {
    throw new OctonomyConfigError("octonomy: baseUrl is required");
  }
  if (isBlank(config.token)) {
    throw new OctonomyConfigError("octonomy: token is required");
  }
  if (isBlank(config.tenantId)) {
    throw new OctonomyConfigError("octonomy: tenantId is required");
  }
  let parsed: URL;
  try {
    parsed = new URL(config.baseUrl);
  } catch {
    throw new OctonomyConfigError(
      `octonomy: baseUrl must be an absolute URL, got "${config.baseUrl}"`,
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new OctonomyConfigError(
      `octonomy: baseUrl must be an http(s) URL, got "${config.baseUrl}"`,
    );
  }
  validateTimeout(config.timeout);
  if (config.fetch !== undefined && typeof config.fetch !== "function") {
    throw new OctonomyConfigError("octonomy: fetch must be a function with the shape of fetch()");
  }
  if (config.fetch === undefined && typeof globalThis.fetch !== "function") {
    throw new OctonomyConfigError(
      "octonomy: this runtime has no global fetch. Use Node.js 22 or later, or pass a fetch " +
        "implementation as config.fetch.",
    );
  }
}

function validateTimeout(timeout: unknown): void {
  if (timeout === undefined) {
    return;
  }
  if (
    typeof timeout !== "number" ||
    !Number.isInteger(timeout) ||
    timeout < 0 ||
    timeout > MAX_TIMEOUT_MS
  ) {
    const shown = typeof timeout === "number" ? String(timeout) : `a ${typeof timeout}`;
    throw new OctonomyConfigError(
      `octonomy: timeout must be an integer number of milliseconds from 0 to ${MAX_TIMEOUT_MS} ` +
        `(0 disables it), got ${shown}`,
    );
  }
}
