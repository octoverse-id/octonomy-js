/**
 * The configuration checks `Octonomy` and `OctonomyHealth` share: how a
 * client reaches the server (`baseUrl`, `timeout`, `fetch`, `userAgent`).
 *
 * @internal
 */

import { refusalDocsUrl } from "./error-table";
import { type ConfigErrorReason, OctonomyConfigError } from "./errors";
import { baseUrlDefect, headerValueDefect, isPlainObject, typeOf } from "./guards";

/** The default request timeout, in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 30_000;

/** The largest delay `setTimeout` accepts (2³¹−1 ms, about 24.8 days). */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** The keys both clients take to reach the server. */
export interface ConnectionConfig {
  baseUrl: string;
  timeout?: number;
  userAgent?: string;
  fetch?: unknown;
}

export function refuse(
  reason: ConfigErrorReason,
  problem: string,
  fix: string,
): OctonomyConfigError {
  return new OctonomyConfigError(`[${reason}] ${problem} Fix: ${fix}`, {
    reason,
    fix,
    docsUrl: refusalDocsUrl("config", reason),
  });
}

/** Refuse a config that is not a plain object; `example` shows the expected shape. */
export function requireObject(config: unknown, example: string): void {
  if (!isPlainObject(config)) {
    throw refuse(
      "not_an_object",
      `the config is ${typeOf(config)}, not a plain object.`,
      `pass an object such as ${example}.`,
    );
  }
}

/** Refuse a header value `fetch` would change or reject; the token's value is never shown. */
export function validateHeaderValue(key: string, value: unknown): void {
  if (value === undefined) {
    return;
  }
  const defect = headerValueDefect(value);
  if (defect !== null) {
    const hidden = key === "token" ? "; the value is not shown" : "";
    throw refuse(
      "invalid_header_value",
      `${key} ${defect}${hidden}. It is sent as an HTTP header, and fetch would change or reject it.`,
      `pass ${key} as printable ASCII with no surrounding whitespace.`,
    );
  }
}

/**
 * Check where the client sends its requests: `baseUrl` and the `userAgent`
 * header. `Octonomy` runs its `apiVersion` check between this and
 * `validateRuntime`, keeping the order its refusals have always had.
 */
export function validateEndpoint(config: ConnectionConfig): void {
  if (config.baseUrl === undefined || config.baseUrl === null || config.baseUrl === "") {
    throw refuse("missing_value", "baseUrl is required.", "pass baseUrl in the config.");
  }
  validateHeaderValue("userAgent", config.userAgent);
  const urlDefect = baseUrlDefect(config.baseUrl);
  if (urlDefect !== null) {
    throw refuse("invalid_base_url", urlDefect.problem, urlDefect.fix);
  }
}

/** Check how the client sends its requests: `timeout` and `fetch`. */
export function validateRuntime(config: ConnectionConfig): void {
  validateTimeout(config.timeout);
  if (config.fetch !== undefined && typeof config.fetch !== "function") {
    throw refuse(
      "invalid_fetch",
      `fetch is ${typeOf(config.fetch)}, not a function.`,
      "pass a function with the shape of fetch(), or omit it to use the global fetch.",
    );
  }
  if (config.fetch === undefined && typeof globalThis.fetch !== "function") {
    throw refuse(
      "no_global_fetch",
      "this runtime has no global fetch.",
      "use Node.js 22 or later, or pass a fetch implementation as config.fetch.",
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
    const shown = typeof timeout === "number" ? String(timeout) : typeOf(timeout);
    throw refuse(
      "invalid_timeout",
      `timeout must be an integer number of milliseconds from 0 to ${MAX_TIMEOUT_MS}, got ${shown}.`,
      "pass a whole number of milliseconds, or 0 to disable the timeout.",
    );
  }
}
