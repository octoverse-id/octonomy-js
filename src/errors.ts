import { isRecord, nullableRecord, nullableString } from "./internal";

/**
 * Error codes returned by the Octonomy API in the error envelope
 * ({ error: { code: ... } }). They mirror octonomy/core/errors.py on the server.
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
} as const;

export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Base type for every error thrown by the SDK. */
export class OctonomyError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "OctonomyError";
  }
}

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
export interface ConfigErrorFields {
  reason: ConfigErrorReason;
  /** What to change, without the "Fix:" prefix. */
  fix: string;
}

/**
 * Thrown by `new Octonomy(config)` when the configuration is invalid, before
 * any request is sent. The message describes the defect and never echoes the
 * token or URL credentials; it ends with the `fix` sentence.
 */
export class OctonomyConfigError extends OctonomyError {
  /** What was wrong with the configuration. */
  readonly reason: ConfigErrorReason;
  /** The corrective action, also the message's closing "Fix:" sentence. */
  readonly fix: string;

  constructor(problem: string, fields: ConfigErrorFields) {
    super(`[${fields.reason}] ${problem} Fix: ${fields.fix}`);
    this.name = "OctonomyConfigError";
    this.reason = fields.reason;
    this.fix = fields.fix;
  }
}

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
  | "unserializable_body";

/** The fields of OctonomyUsageError. */
export interface UsageErrorFields {
  reason: UsageErrorReason;
  /** The SDK method that refused, e.g. `"tags.delete"`. */
  operation: string;
  /** What to change, without the "Fix:" prefix. */
  fix: string;
}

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
 */
export class OctonomyUsageError extends OctonomyError {
  /** What was wrong with the call. */
  readonly reason: UsageErrorReason;
  /** The SDK method that refused, e.g. `"tags.delete"`. */
  readonly operation: string;
  /** The corrective action, also the message's closing "Fix:" sentence. */
  readonly fix: string;

  constructor(problem: string, fields: UsageErrorFields) {
    super(
      `[${fields.reason}] ${fields.operation}: ${problem} Nothing was sent. Fix: ${fields.fix}`,
    );
    this.name = "OctonomyUsageError";
    this.reason = fields.reason;
    this.operation = fields.operation;
    this.fix = fields.fix;
  }
}

/**
 * Why a request produced no usable HTTP response: the connection failed
 * (`network`), the client's `timeout` elapsed (`timeout`), or the caller's
 * `signal` aborted (`aborted`).
 */
export type TransportErrorReason = "network" | "timeout" | "aborted";

/** The fields of OctonomyTransportError. */
export interface TransportErrorFields {
  reason: TransportErrorReason;
  causeCode: string | null;
}

/**
 * Thrown when the SDK never received a usable HTTP response: the connection
 * failed, the client's `timeout` elapsed, or the caller's `signal` aborted.
 * Branch on `reason`.
 *
 * The underlying error is never attached as `cause`, because it can hold the
 * request and its `Authorization` header. Only a recognized platform error code
 * survives, as `causeCode`.
 */
export class OctonomyTransportError extends OctonomyError {
  /** What went wrong: `network`, `timeout` or `aborted`. */
  readonly reason: TransportErrorReason;
  /**
   * For a `network` failure, the platform error code found on the underlying
   * error or its causes (e.g. `ECONNREFUSED`, `ENOTFOUND`, `CERT_HAS_EXPIRED`),
   * `"other"` for a code the SDK does not recognize, or null when there was none.
   */
  readonly causeCode: string | null;

  constructor(message: string, fields: TransportErrorFields) {
    super(message);
    this.name = "OctonomyTransportError";
    this.reason = fields.reason;
    this.causeCode = fields.causeCode;
  }
}

/** Where a malformed 2xx came from; the fields of OctonomyMalformedResponseError. */
export interface MalformedResponseFields {
  statusCode: number;
  requestId: string | null;
}

/**
 * Thrown when Octonomy answers with a 2xx whose body breaks the envelope the
 * endpoint guarantees: a single resource without a non-empty
 * `{ "data": { ... } }` object, or a list without a
 * `{ "data": [ ... ], "pagination": { ... } }` pair. The SDK throws instead of
 * returning a zero-valued model, so contract drift fails at the call site.
 *
 * Such a body can come from a server release this SDK does not support, from
 * something in front of the API (a proxy, or a `baseUrl` that is not the API),
 * or from an SDK defect; the body alone does not say which.
 */
export class OctonomyMalformedResponseError extends OctonomyError {
  /** The HTTP status of the 2xx response. */
  readonly statusCode: number;
  /** The `X-Request-ID` response header, or null when the server sent none. */
  readonly requestId: string | null;

  constructor(message: string, fields: MalformedResponseFields) {
    super(message);
    this.name = "OctonomyMalformedResponseError";
    this.statusCode = fields.statusCode;
    this.requestId = fields.requestId;
  }
}

export interface ApiErrorFields {
  statusCode: number;
  code: string;
  message: string;
  details: Record<string, unknown>;
  requestId: string | null;
}

/**
 * Thrown for any non-2xx response. Carries the HTTP status alongside the
 * server's error envelope. Prefer catching the specific subclasses
 * (NotFoundError, ConflictError, ...) where you need to branch.
 */
export class ApiError extends OctonomyError {
  readonly statusCode: number;
  readonly code: string;
  readonly details: Record<string, unknown>;
  readonly requestId: string | null;

  constructor(fields: ApiErrorFields) {
    super(fields.message);
    this.name = "ApiError";
    this.statusCode = fields.statusCode;
    this.code = fields.code;
    this.details = fields.details;
    this.requestId = fields.requestId;
  }

  /**
   * Build the most specific ApiError subclass for a non-2xx response, decoding
   * the standard envelope and falling back to the HTTP status when it is absent.
   */
  static fromResponse(status: number, body: unknown): ApiError {
    const error = isRecord(body) && isRecord(body.error) ? body.error : {};
    const code = nullableString(error.code) ?? codeFromStatus(status);
    const message = nullableString(error.message) ?? `Octonomy request failed with HTTP ${status}`;
    const fields: ApiErrorFields = {
      statusCode: status,
      code,
      message,
      details: nullableRecord(error.details) ?? {},
      requestId: nullableString(error.request_id),
    };
    const Ctor = errorClassFor(code, status);
    return new Ctor(fields);
  }
}

export class ValidationError extends ApiError {
  constructor(fields: ApiErrorFields) {
    super(fields);
    this.name = "ValidationError";
  }
}

export class AuthenticationError extends ApiError {
  constructor(fields: ApiErrorFields) {
    super(fields);
    this.name = "AuthenticationError";
  }
}

export class ForbiddenError extends ApiError {
  constructor(fields: ApiErrorFields) {
    super(fields);
    this.name = "ForbiddenError";
  }
}

export class NotFoundError extends ApiError {
  constructor(fields: ApiErrorFields) {
    super(fields);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends ApiError {
  constructor(fields: ApiErrorFields) {
    super(fields);
    this.name = "ConflictError";
  }
}

/** Type guard: narrows an unknown caught value to ApiError. */
export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

type ApiErrorConstructor = new (fields: ApiErrorFields) => ApiError;

function errorClassFor(code: string, status: number): ApiErrorConstructor {
  switch (code) {
    case ErrorCode.NotFound:
      return NotFoundError;
    case ErrorCode.Conflict:
      return ConflictError;
    case ErrorCode.Validation:
    case ErrorCode.TenantMismatch:
    case ErrorCode.ApplicationMismatch:
    case ErrorCode.InactiveTag:
      return ValidationError;
    case ErrorCode.AuthRequired:
      return AuthenticationError;
    case ErrorCode.Forbidden:
      return ForbiddenError;
    default:
      return classForStatus(status);
  }
}

function classForStatus(status: number): ApiErrorConstructor {
  switch (status) {
    case 404:
      return NotFoundError;
    case 409:
      return ConflictError;
    case 401:
      return AuthenticationError;
    case 403:
      return ForbiddenError;
    case 400:
      return ValidationError;
    default:
      return ApiError;
  }
}

function codeFromStatus(status: number): string {
  switch (status) {
    case 400:
      return ErrorCode.Validation;
    case 401:
      return ErrorCode.AuthRequired;
    case 403:
      return ErrorCode.Forbidden;
    case 404:
      return ErrorCode.NotFound;
    case 409:
      return ErrorCode.Conflict;
    default:
      return `http_${status}`;
  }
}
