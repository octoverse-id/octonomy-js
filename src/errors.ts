import type { ApiVersion, HttpMethod } from "./operation";
import type { Namespace } from "./request";

/**
 * Error codes returned by the Octonomy API in the error envelope
 * ({ error: { code: ... } }). They mirror octonomy/core/errors.py on the
 * server: every code it declares as of server 3.2.2.
 */
export const ErrorCode = {
  Validation: "validation_error",
  AuthRequired: "authentication_required",
  Forbidden: "forbidden",
  NotFound: "not_found",
  Conflict: "conflict",
  TenantMismatch: "tenant_mismatch",
  ApplicationMismatch: "application_mismatch",
  InactiveTag: "inactive_tag",
  /** A change to a row's application or namespace after creation (409). */
  ScopeImmutable: "scope_immutable",
  /** Namespace headers sent to /api/v1 (400). */
  NamespaceNotSupported: "namespace_not_supported",
  /** A structurally unusable namespace on v2, such as the reserved type "global" (400). */
  NamespaceInvalid: "namespace_invalid",
  /** A namespaced write while the deployment has namespaced writes switched off (403). */
  NamespacedWritesDisabled: "namespaced_writes_disabled",
  /** A namespaced v2 request while the deployment has its namespace API switched off (503). */
  NamespaceApiDisabled: "namespace_api_disabled",
  /** More than one equally specific tag or alias matched a resolution (400). */
  AmbiguousResolution: "ambiguous_resolution",
} as const;

export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

/**
 * Whether the server may have changed anything:
 * - `none`: nothing changed (a read, a refusal before dispatch, a connection
 *   that never opened, an enveloped 4xx);
 * - `complete`: the write was applied, but its response could not be decoded;
 * - `unknown`: the write may or may not have been applied (a timeout, a
 *   network failure after dispatch, a 5xx, a malformed or missing response).
 *   Read the resource back before retrying.
 */
export type SideEffects = "none" | "complete" | "unknown";

/**
 * The request an error came from. It never holds the token, the request
 * headers or the request body.
 */
export interface RequestContext {
  /** The API version the request used; null on the unversioned health probes. */
  readonly apiVersion: ApiVersion | null;
  readonly method: HttpMethod;
  /** The request path, e.g. `/api/v2/tags/abc`, without the query string. */
  readonly path: string;
  /** The query parameters sent: the caller's own filter values. */
  readonly query: Readonly<Record<string, string>>;
  /** The namespace the request carried, or null. */
  readonly namespace: Readonly<Namespace> | null;
  /** The SDK version that sent the request. */
  readonly sdkVersion: string;
  /** The server origin, e.g. `https://octonomy.example.com`. */
  readonly origin: string;
  /**
   * The `X-Request-ID` this call sent (`RequestOptions.requestId`), or null.
   * The id the server reported is `ApiError.requestId`.
   */
  readonly requestId: string | null;
}

/** The property under which each SDK error class records its brand. */
const BRAND = Symbol.for("@octoverse-id/octonomy:brand");

/**
 * Brand one instance for one class. Each class constructor brands the
 * instance it builds, so an instance carries the brand of every SDK class in
 * its chain.
 */
function mark(instance: object, brand: symbol): void {
  Object.defineProperty(instance, brand, { value: true });
}

/** Record the brand a class owns; `OctonomyError[Symbol.hasInstance]` reads it. */
function own(target: abstract new (...args: never[]) => unknown, brand: symbol): void {
  Object.defineProperty(target, BRAND, { value: brand });
}

/** What every SDK error carries besides its message. */
export interface OctonomyErrorFields {
  /** What to change, without the "Fix:" prefix. */
  fix: string;
  /** The error's entry in docs/errors.md. */
  docsUrl: string;
}

const OCTONOMY_ERROR = Symbol.for("@octoverse-id/octonomy:OctonomyError");

/**
 * `value instanceof target`: by the brand `target` owns when it is an SDK
 * class, else by the prototype chain (a caller's own subclass).
 */
function isInstance(target: object, value: unknown): boolean {
  const brand: unknown = Object.hasOwn(target, BRAND)
    ? (target as Record<symbol, unknown>)[BRAND]
    : undefined;
  if (typeof brand === "symbol") {
    return (
      typeof value === "object" &&
      value !== null &&
      (value as Record<symbol, unknown>)[brand] === true
    );
  }
  return Function.prototype[Symbol.hasInstance].call(target, value);
}

/**
 * Base type for every error thrown by the SDK. Every one carries a `fix`
 * sentence, which also ends its message, and a `docsUrl`.
 *
 * `instanceof` checks a brand rather than the prototype chain, so it holds
 * when the ESM and CommonJS builds of the SDK are both loaded in one process.
 * A subclass you write yourself is checked by its prototype chain as usual.
 */
export class OctonomyError extends Error {
  /** The corrective action, also the message's closing "Fix:" sentence. */
  readonly fix: string;
  /** The error's entry in docs/errors.md, at this SDK release's tag. */
  readonly docsUrl: string;

  constructor(message: string, fields: OctonomyErrorFields, options?: ErrorOptions) {
    super(message, options);
    this.name = "OctonomyError";
    this.fix = fields.fix;
    this.docsUrl = fields.docsUrl;
    mark(this, OCTONOMY_ERROR);
  }

  /**
   * True when `value` carries the brand of the class `instanceof` names. Only
   * an SDK class owns a brand; for any other class (your own subclass) the
   * ordinary prototype check applies.
   */
  static override [Symbol.hasInstance](value: unknown): boolean {
    // `this` is the class on the right of `instanceof`, which may be a
    // subclass: naming OctonomyError here would check the wrong brand.
    // biome-ignore lint/complexity/noThisInStatic: the receiver is the checked class
    return isInstance(this, value);
  }
}
own(OctonomyError, OCTONOMY_ERROR);

/** Why a client configuration was refused. */
export type ConfigErrorReason =
  | "not_an_object"
  | "missing_value"
  | "invalid_header_value"
  | "invalid_base_url"
  | "invalid_api_version"
  | "invalid_timeout"
  | "invalid_fetch"
  | "no_global_fetch"
  | "unknown_key"
  | "retired_key"
  | "browser_runtime";

/** The fields of OctonomyConfigError. */
export interface ConfigErrorFields extends OctonomyErrorFields {
  reason: ConfigErrorReason;
}

const CONFIG_ERROR = Symbol.for("@octoverse-id/octonomy:OctonomyConfigError");

/**
 * Thrown by `new Octonomy(config)` when the configuration is invalid, before
 * any request is sent. The message describes the defect and never echoes the
 * token or URL credentials; it ends with the `fix` sentence.
 */
export class OctonomyConfigError extends OctonomyError {
  /** What was wrong with the configuration. */
  readonly reason: ConfigErrorReason;

  constructor(message: string, fields: ConfigErrorFields) {
    super(message, fields);
    this.name = "OctonomyConfigError";
    this.reason = fields.reason;
    mark(this, CONFIG_ERROR);
  }
}
own(OctonomyConfigError, CONFIG_ERROR);

/** Why a call was refused before any request was sent. */
export type UsageErrorReason =
  | "namespace_on_v1"
  | "include_global_on_v1"
  | "invalid_namespace"
  | "invalid_header_value"
  | "invalid_path_segment"
  | "missing_argument"
  | "surplus_argument"
  | "invalid_slot"
  | "unknown_key"
  | "request_option_in_params"
  | "invalid_param_value"
  | "unserializable_body"
  | "invalid_webhook_secret"
  | "invalid_webhook_body"
  | "no_web_crypto";

/** The fields of OctonomyUsageError. */
export interface UsageErrorFields extends OctonomyErrorFields {
  reason: UsageErrorReason;
  /** The SDK method that refused, e.g. `"tags.delete"`. */
  operation: string;
}

const USAGE_ERROR = Symbol.for("@octoverse-id/octonomy:OctonomyUsageError");

/**
 * Thrown (as a rejection) when an SDK method is called with input it cannot
 * send faithfully: a namespace on a v1 client, an unsafe header value, a path
 * segment such as `..`, a key the method does not declare, an extra positional
 * argument, or a body JSON cannot encode. Nothing was sent, so nothing changed
 * on the server. The message never echoes the token.
 *
 * These are the SDK's only checks of its own: each one stops a request that
 * would reach a different endpoint, a different scope, or fail inside `fetch`
 * with an untyped error. Everything else is left to the server.
 *
 * `verifyWebhook` also rejects with one, for the receiver's own wiring: an
 * empty secret, a `rawBody` that is not the bytes received, or a runtime
 * without Web Crypto. It never echoes the secret.
 */
export class OctonomyUsageError extends OctonomyError {
  /** What was wrong with the call. */
  readonly reason: UsageErrorReason;
  /** The SDK method that refused, e.g. `"tags.delete"`. */
  readonly operation: string;
  /** Always `none`: the call was refused before anything was sent. */
  readonly sideEffects: "none" = "none";
  /** Always false: the same call would be refused again. */
  readonly retryable: false = false;

  constructor(message: string, fields: UsageErrorFields) {
    super(message, fields);
    this.name = "OctonomyUsageError";
    this.reason = fields.reason;
    this.operation = fields.operation;
    mark(this, USAGE_ERROR);
  }
}
own(OctonomyUsageError, USAGE_ERROR);

/** What every error from a sent (or attempted) request carries. */
export interface RequestErrorFields extends OctonomyErrorFields {
  /** The request the error came from. */
  context: RequestContext;
  sideEffects: SideEffects;
  retryable: boolean;
}

/**
 * Why a request produced no usable HTTP response:
 * - `network`: the connection failed (see `causeCode`);
 * - `timeout`: the client's `timeout` elapsed;
 * - `aborted`: the caller's `signal` aborted;
 * - `redirect`: the server answered with a redirect, which the SDK never follows;
 * - `fetch_threw`: an injected `fetch` threw something other than a network
 *   error (see `trace`).
 */
export type TransportErrorReason = "network" | "timeout" | "aborted" | "redirect" | "fetch_threw";

/** The fields of OctonomyTransportError. */
export interface TransportErrorFields extends RequestErrorFields {
  reason: TransportErrorReason;
  causeCode: string | null;
  trace: readonly string[];
}

const TRANSPORT_ERROR = Symbol.for("@octoverse-id/octonomy:OctonomyTransportError");

/**
 * Thrown when the SDK never received a usable HTTP response. Branch on
 * `reason`; `sideEffects` says whether a write may have been applied and
 * `retryable` whether resending it unchanged is safe.
 *
 * The underlying error is never attached as `cause`, because it can hold the
 * request and its `Authorization` header. Only a recognized platform error code
 * survives, as `causeCode`.
 */
export class OctonomyTransportError extends OctonomyError {
  /** What went wrong. */
  readonly reason: TransportErrorReason;
  /**
   * For a `network` failure, the platform error code found on the underlying
   * error or its causes (e.g. `ECONNREFUSED`, `ENOTFOUND`, `CERT_HAS_EXPIRED`),
   * `"other"` for a code the SDK does not recognize, or null when there was none.
   */
  readonly causeCode: string | null;
  /**
   * For `fetch_threw`, up to five stack-frame locations of the thrown error
   * (no messages), so the failing wrapper can be found; empty otherwise.
   */
  readonly trace: readonly string[];
  readonly context: RequestContext;
  readonly sideEffects: SideEffects;
  readonly retryable: boolean;

  constructor(message: string, fields: TransportErrorFields) {
    super(message, fields);
    this.name = "OctonomyTransportError";
    this.reason = fields.reason;
    this.causeCode = fields.causeCode;
    this.trace = fields.trace;
    this.context = fields.context;
    this.sideEffects = fields.sideEffects;
    this.retryable = fields.retryable;
    mark(this, TRANSPORT_ERROR);
  }
}
own(OctonomyTransportError, TRANSPORT_ERROR);

/**
 * Why a 2xx response could not be used:
 * - `not_json`: the body is not JSON;
 * - `envelope`: the JSON lacks the `{data}` or `{data, pagination}` envelope;
 * - `decode`: the envelope holds a model this release cannot decode;
 * - `offset_mismatch`: a page came back for a different offset than requested;
 * - `response_too_large`: the body exceeded 16 MiB;
 * - `unexpected_delete_response`: a delete answered something other than 204;
 * - `unexpected_status`: a 2xx status the operation does not answer with.
 */
export type MalformedResponseReason =
  | "not_json"
  | "envelope"
  | "decode"
  | "offset_mismatch"
  | "response_too_large"
  | "unexpected_delete_response"
  | "unexpected_status";

/** The fields of OctonomyMalformedResponseError. */
export interface MalformedResponseFields extends RequestErrorFields {
  reason: MalformedResponseReason;
  statusCode: number;
  requestId: string | null;
}

const MALFORMED_ERROR = Symbol.for("@octoverse-id/octonomy:OctonomyMalformedResponseError");

/**
 * Thrown when Octonomy answers with a 2xx the SDK cannot use: a body that is
 * not JSON or breaks the envelope the endpoint guarantees, a body over the
 * size cap, or a status the operation does not answer with. The SDK throws
 * instead of returning a zero-valued model, so contract drift fails at the
 * call site.
 *
 * Such a body can come from a server release this SDK does not support, from
 * something in front of the API (a proxy, or a `baseUrl` that is not the API),
 * or from an SDK defect; the body alone does not say which.
 */
export class OctonomyMalformedResponseError extends OctonomyError {
  readonly reason: MalformedResponseReason;
  /** The HTTP status of the 2xx response. */
  readonly statusCode: number;
  /** The `X-Request-ID` response header, or null when the server sent none. */
  readonly requestId: string | null;
  readonly context: RequestContext;
  readonly sideEffects: SideEffects;
  readonly retryable: boolean;

  constructor(message: string, fields: MalformedResponseFields) {
    super(message, fields);
    this.name = "OctonomyMalformedResponseError";
    this.reason = fields.reason;
    this.statusCode = fields.statusCode;
    this.requestId = fields.requestId;
    this.context = fields.context;
    this.sideEffects = fields.sideEffects;
    this.retryable = fields.retryable;
    mark(this, MALFORMED_ERROR);
  }
}
own(OctonomyMalformedResponseError, MALFORMED_ERROR);

/** The fields of ApiError. */
export interface ApiErrorFields extends RequestErrorFields {
  statusCode: number;
  /** The server's code, or one derived from the status when the response had no envelope. */
  code: string;
  /** The server's own message (token removed), or null when the response had none. */
  serverMessage: string | null;
  details: Record<string, unknown>;
  requestId: string | null;
}

const API_ERROR = Symbol.for("@octoverse-id/octonomy:ApiError");

/**
 * Thrown for any non-2xx response. Carries the HTTP status alongside the
 * server's error envelope. Prefer catching the specific subclasses
 * (NotFoundError, ConflictError, ...) where you need to branch, or use
 * `isApiError(error, code)`.
 */
export class ApiError extends OctonomyError {
  readonly statusCode: number;
  /**
   * The server's error code. A response without the Octonomy envelope (from a
   * proxy, say) gets one derived from the status (`not_found` for 404, ...),
   * or `http_<status>`.
   */
  readonly code: string;
  /** The server's own message, with the token removed; null when it sent none. */
  readonly serverMessage: string | null;
  /** The server's `details`: server data, with the token removed. */
  readonly details: Record<string, unknown>;
  /** The server's request id: the envelope's, else the `X-Request-ID` response header. */
  readonly requestId: string | null;
  readonly context: RequestContext;
  readonly sideEffects: SideEffects;
  readonly retryable: boolean;

  constructor(message: string, fields: ApiErrorFields) {
    super(message, fields);
    this.name = "ApiError";
    this.statusCode = fields.statusCode;
    this.code = fields.code;
    this.serverMessage = fields.serverMessage;
    this.details = fields.details;
    this.requestId = fields.requestId;
    this.context = fields.context;
    this.sideEffects = fields.sideEffects;
    this.retryable = fields.retryable;
    mark(this, API_ERROR);
  }
}
own(ApiError, API_ERROR);

const VALIDATION_ERROR = Symbol.for("@octoverse-id/octonomy:ValidationError");

/**
 * The server rejected the input (400): `validation_error`, `tenant_mismatch`,
 * `application_mismatch`, `inactive_tag` or `namespace_invalid`.
 */
export class ValidationError extends ApiError {
  constructor(message: string, fields: ApiErrorFields) {
    super(message, fields);
    this.name = "ValidationError";
    mark(this, VALIDATION_ERROR);
  }
}
own(ValidationError, VALIDATION_ERROR);

const AUTHENTICATION_ERROR = Symbol.for("@octoverse-id/octonomy:AuthenticationError");

/** The token was missing, invalid or expired (401 `authentication_required`). */
export class AuthenticationError extends ApiError {
  constructor(message: string, fields: ApiErrorFields) {
    super(message, fields);
    this.name = "AuthenticationError";
    mark(this, AUTHENTICATION_ERROR);
  }
}
own(AuthenticationError, AUTHENTICATION_ERROR);

const FORBIDDEN_ERROR = Symbol.for("@octoverse-id/octonomy:ForbiddenError");

/** The token lacks the scope the call needs (403 `forbidden`). */
export class ForbiddenError extends ApiError {
  constructor(message: string, fields: ApiErrorFields) {
    super(message, fields);
    this.name = "ForbiddenError";
    mark(this, FORBIDDEN_ERROR);
  }
}
own(ForbiddenError, FORBIDDEN_ERROR);

const NOT_FOUND_ERROR = Symbol.for("@octoverse-id/octonomy:NotFoundError");

/** The row does not exist in the request's scope (404 `not_found`). */
export class NotFoundError extends ApiError {
  constructor(message: string, fields: ApiErrorFields) {
    super(message, fields);
    this.name = "NotFoundError";
    mark(this, NOT_FOUND_ERROR);
  }
}
own(NotFoundError, NOT_FOUND_ERROR);

const CONFLICT_ERROR = Symbol.for("@octoverse-id/octonomy:ConflictError");

/** The write conflicts with existing data (409 `conflict` or `scope_immutable`). */
export class ConflictError extends ApiError {
  constructor(message: string, fields: ApiErrorFields) {
    super(message, fields);
    this.name = "ConflictError";
    mark(this, CONFLICT_ERROR);
  }
}
own(ConflictError, CONFLICT_ERROR);

const FEATURE_DISABLED_ERROR = Symbol.for("@octoverse-id/octonomy:FeatureDisabledError");

/**
 * The deployment has a feature the request needs switched off:
 * `namespaced_writes_disabled` (403) or `namespace_api_disabled` (503). It is
 * an operator setting, not a token or input problem; dropping the namespace
 * would send the request tenant-wide instead.
 */
export class FeatureDisabledError extends ApiError {
  constructor(message: string, fields: ApiErrorFields) {
    super(message, fields);
    this.name = "FeatureDisabledError";
    mark(this, FEATURE_DISABLED_ERROR);
  }
}
own(FeatureDisabledError, FEATURE_DISABLED_ERROR);

const UNSUPPORTED_API_VERSION_ERROR = Symbol.for(
  "@octoverse-id/octonomy:UnsupportedApiVersionError",
);

/** The API version the request used does not support it (400 `namespace_not_supported`). */
export class UnsupportedApiVersionError extends ApiError {
  constructor(message: string, fields: ApiErrorFields) {
    super(message, fields);
    this.name = "UnsupportedApiVersionError";
    mark(this, UNSUPPORTED_API_VERSION_ERROR);
  }
}
own(UnsupportedApiVersionError, UNSUPPORTED_API_VERSION_ERROR);

const AMBIGUOUS_RESOLUTION_ERROR = Symbol.for("@octoverse-id/octonomy:AmbiguousResolutionError");

/** More than one equally specific tag or alias matched (400 `ambiguous_resolution`). */
export class AmbiguousResolutionError extends ApiError {
  constructor(message: string, fields: ApiErrorFields) {
    super(message, fields);
    this.name = "AmbiguousResolutionError";
    mark(this, AMBIGUOUS_RESOLUTION_ERROR);
  }
}
own(AmbiguousResolutionError, AMBIGUOUS_RESOLUTION_ERROR);

/** The fields of OctonomyWalkInterruptedError. */
export interface WalkInterruptedFields extends OctonomyErrorFields {
  /** The offset of the first item not yet yielded: pass it back as `startOffset` to resume. */
  reachedOffset: number;
  /** The error that stopped the walk. */
  cause: OctonomyError;
}

const WALK_INTERRUPTED_ERROR = Symbol.for("@octoverse-id/octonomy:OctonomyWalkInterruptedError");

/**
 * Thrown by a `walk()` when a page after the first fails. The items before
 * `reachedOffset` were yielded; passing `reachedOffset` back as `startOffset`
 * resumes the walk. `cause` is the page's own error.
 */
export class OctonomyWalkInterruptedError extends OctonomyError {
  /** The offset of the first item not yet yielded. */
  readonly reachedOffset: number;
  /** The error that stopped the walk. */
  override readonly cause: OctonomyError;

  constructor(message: string, fields: WalkInterruptedFields) {
    super(message, fields);
    this.name = "OctonomyWalkInterruptedError";
    this.reachedOffset = fields.reachedOffset;
    this.cause = fields.cause;
    mark(this, WALK_INTERRUPTED_ERROR);
  }
}
own(OctonomyWalkInterruptedError, WALK_INTERRUPTED_ERROR);

/**
 * Type guard: narrows an unknown caught value to ApiError, and with `code`, to
 * an ApiError carrying exactly that code.
 *
 * ```ts
 * if (isApiError(error, ErrorCode.NotFound)) { ... } // error.code: "not_found"
 * ```
 */
export function isApiError(error: unknown): error is ApiError;
export function isApiError<C extends string>(
  error: unknown,
  code: C,
): error is ApiError & { readonly code: C };
export function isApiError(error: unknown, code?: string): boolean {
  return error instanceof ApiError && (code === undefined || error.code === code);
}
