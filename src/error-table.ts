/**
 * The code table: every server error code and every SDK reason, with the
 * class it throws, what it means, its Fix sentence, its retry policy and its
 * anchor in docs/errors.md (rendered from this table; a test keeps the two in
 * step). The builders below turn a failed request into the error the table
 * describes.
 *
 * @internal
 */

import {
  AmbiguousResolutionError,
  ApiError,
  type ApiErrorFields,
  AuthenticationError,
  type ConfigErrorReason,
  ConflictError,
  type ErrorCodeValue,
  FeatureDisabledError,
  ForbiddenError,
  type MalformedResponseReason,
  NotFoundError,
  type OctonomyError,
  OctonomyMalformedResponseError,
  OctonomyTransportError,
  OctonomyWalkInterruptedError,
  type RequestContext,
  type SideEffects,
  type TransportErrorReason,
  UnsupportedApiVersionError,
  type UsageErrorReason,
  ValidationError,
} from "./errors";
import { isRecord } from "./internal";
import { scrubDetails, scrubText } from "./redact";
import { VERSION } from "./version";

/**
 * When resending the same request unchanged is safe:
 * - `never`;
 * - `if-idempotent`: for an idempotent call: a read, or an
 *   `assignments.create` naming `tagId`;
 * - `if-no-side-effects`: for an idempotent call, or a write that never reached the server;
 * - `by-status`: as `if-idempotent` for 429 and 5xx, else never.
 */
export type RetryPolicy = "never" | "if-idempotent" | "if-no-side-effects" | "by-status";

/** One row of the code table. */
export interface ErrorEntry {
  /** The section of docs/errors.md. */
  readonly group:
    | "server"
    | "response-status"
    | "transport"
    | "response"
    | "config"
    | "usage"
    | "walk";
  /** The server code or SDK reason. */
  readonly key: string;
  /** The class thrown, by name. */
  readonly className: string;
  /** What happened. */
  readonly meaning: string;
  /** The Fix sentence (a site may name specifics, such as the redirect's origin). */
  readonly fix: string;
  readonly retry: RetryPolicy;
  /** The anchor in docs/errors.md. */
  readonly anchor: string;
}

function entry(
  group: ErrorEntry["group"],
  key: string,
  className: string,
  retry: RetryPolicy,
  meaning: string,
  fix: string,
): ErrorEntry {
  return { group, key, className, meaning, fix, retry, anchor: `${group}-${key}` };
}

type ApiErrorClass = new (message: string, fields: ApiErrorFields) => ApiError;

/** The class for each server code. */
const SERVER_CLASSES: Readonly<Record<ErrorCodeValue, ApiErrorClass>> = {
  validation_error: ValidationError,
  authentication_required: AuthenticationError,
  forbidden: ForbiddenError,
  not_found: NotFoundError,
  conflict: ConflictError,
  tenant_mismatch: ValidationError,
  application_mismatch: ValidationError,
  inactive_tag: ValidationError,
  scope_immutable: ConflictError,
  namespace_not_supported: UnsupportedApiVersionError,
  namespace_invalid: ValidationError,
  namespaced_writes_disabled: FeatureDisabledError,
  namespace_api_disabled: FeatureDisabledError,
  ambiguous_resolution: AmbiguousResolutionError,
};

const SERVER_ENTRIES: Readonly<Record<ErrorCodeValue, ErrorEntry>> = {
  validation_error: entry(
    "server",
    "validation_error",
    "ValidationError",
    "never",
    "The server rejected the input; `details` names the fields.",
    "correct the fields `details` names, then send the request again.",
  ),
  authentication_required: entry(
    "server",
    "authentication_required",
    "AuthenticationError",
    "never",
    "The token is missing, malformed, expired or revoked.",
    "check that `token` is a current service token issued by this Octonomy server.",
  ),
  forbidden: entry(
    "server",
    "forbidden",
    "ForbiddenError",
    "never",
    "The token lacks the scope this call needs, or a grant for the namespace and application it names.",
    "use a token with the scope the call needs: `tags:read` for reads, `tags:write` for " +
      "writes, `audit:read` for audit logs. A namespaced call also needs a grant for that " +
      "namespace, and must name the granted `applicationId`.",
  ),
  not_found: entry(
    "server",
    "not_found",
    "NotFoundError",
    "never",
    "No row with this id exists in the request's tenant, application and namespace.",
    "check the id, and the `applicationId` and namespace the call sent: a row outside them " +
      "is not found.",
  ),
  conflict: entry(
    "server",
    "conflict",
    "ConflictError",
    "never",
    "The write collides with an existing row, such as a duplicate slug.",
    "read the existing row and update it, or send a different slug.",
  ),
  tenant_mismatch: entry(
    "server",
    "tenant_mismatch",
    "ValidationError",
    "never",
    "The token is not granted the tenant the request names in `X-Tenant-ID`.",
    "set `tenantId` to the tenant this token was issued for, or use a token granted that tenant.",
  ),
  application_mismatch: entry(
    "server",
    "application_mismatch",
    "ValidationError",
    "never",
    "A tag cannot be used in the application the request names.",
    "use a tag shared across the tenant (no `applicationId`) or one created in this application.",
  ),
  inactive_tag: entry(
    "server",
    "inactive_tag",
    "ValidationError",
    "never",
    "The tag is deactivated and cannot be used.",
    "reactivate the tag with `tags.update(id, { isActive: true })`, or use an active tag.",
  ),
  scope_immutable: entry(
    "server",
    "scope_immutable",
    "ConflictError",
    "never",
    "A row's application or namespace cannot change after creation.",
    "create a new row in the target application or namespace instead of moving this one.",
  ),
  namespace_not_supported: entry(
    "server",
    "namespace_not_supported",
    "UnsupportedApiVersionError",
    "never",
    "The request carried a namespace to the v1 API, which has none.",
    'keep the namespace and use a client with `apiVersion: "v2"` against a server ≥2.0.0.',
  ),
  namespace_invalid: entry(
    "server",
    "namespace_invalid",
    "ValidationError",
    "never",
    "The server refused the namespace, such as one with the reserved type `global`.",
    "send a namespace the server accepts, or omit it for the tenant-wide data.",
  ),
  namespaced_writes_disabled: entry(
    "server",
    "namespaced_writes_disabled",
    "FeatureDisabledError",
    "never",
    "The deployment has namespaced writes switched off, its default.",
    "ask the Octonomy operator to enable namespaced writes (`OCTONOMY_NAMESPACE_WRITE_ENABLED`). " +
      "Keep the namespace: without it the write would land tenant-wide.",
  ),
  namespace_api_disabled: entry(
    "server",
    "namespace_api_disabled",
    "FeatureDisabledError",
    "never",
    "The deployment has its v2 namespace API switched off.",
    "check that `baseUrl` is the Octonomy server's origin, then have the Octonomy operator " +
      "enable the namespace API (`OCTONOMY_NAMESPACE_V2_API_ENABLED`) or upgrade the server to " +
      "≥2.0.0. Keep the namespace: dropping it, or switching to v1, would reach the tenant-wide data.",
  ),
  ambiguous_resolution: entry(
    "server",
    "ambiguous_resolution",
    "AmbiguousResolutionError",
    "never",
    "More than one equally specific tag or alias matched.",
    "narrow the resolution with `applicationId`, `type` or a vocabulary so one tag matches.",
  ),
};

const UNKNOWN_CODE = entry(
  "response-status",
  "unknown_code",
  "by status",
  "by-status",
  "The server sent an error code this SDK release does not know. The class follows the status.",
  "report the code and the request id to the Octonomy operator, and upgrade the SDK if a newer " +
    "release knows the code.",
);

const NO_ENVELOPE = entry(
  "response-status",
  "no_envelope",
  "by status",
  "by-status",
  "A non-2xx without the Octonomy error envelope: a proxy, a load balancer, or a path the " +
    "server does not route. `code` is derived from the status (`not_found` for 404, " +
    "`http_<status>` where none applies).",
  "check that `baseUrl` is the Octonomy server's origin and that nothing in front of it answers " +
    "for it; a server older than 2.0.0 has no `/api/v2`.",
);

const TRANSPORT_ENTRIES: Readonly<Record<TransportErrorReason, ErrorEntry>> = {
  network: entry(
    "transport",
    "network",
    "OctonomyTransportError",
    "if-no-side-effects",
    "The connection failed before a complete response arrived; `causeCode` names the platform " +
      "error.",
    "check that `baseUrl` is reachable from this host: DNS, TLS, firewalls and any proxy between " +
      'them (docs/guide.md, "Sending requests through a proxy").',
  ),
  timeout: entry(
    "transport",
    "timeout",
    "OctonomyTransportError",
    "if-no-side-effects",
    "The client's `timeout` elapsed before the whole response, body included, arrived.",
    "raise `timeout` if the server is slow but healthy, or check the network path to it.",
  ),
  aborted: entry(
    "transport",
    "aborted",
    "OctonomyTransportError",
    "never",
    "The caller's `signal` aborted the request.",
    "nothing, if the abort was intended; otherwise find what aborted the signal.",
  ),
  redirect: entry(
    "transport",
    "redirect",
    "OctonomyTransportError",
    "never",
    "The server, or something in front of it, answered with a redirect. The SDK never follows " +
      "one: following can turn a write into a GET and carry the token to another host.",
    "confirm with the Octonomy operator that the redirect's origin is the Octonomy server before " +
      "changing `baseUrl` to it.",
  ),
  fetch_threw: entry(
    "transport",
    "fetch_threw",
    "OctonomyTransportError",
    "never",
    "The injected `fetch` threw something other than a network error; `trace` holds where.",
    "fix the `fetch` passed as `config.fetch`: it must return a response, or reject with the " +
      "platform's network error.",
  ),
};

const RESPONSE_ENTRIES: Readonly<Record<MalformedResponseReason, ErrorEntry>> = {
  not_json: entry(
    "response",
    "not_json",
    "OctonomyMalformedResponseError",
    "never",
    "A 2xx whose body is not JSON.",
    "check that `baseUrl` is the Octonomy API's origin: something else answered.",
  ),
  envelope: entry(
    "response",
    "envelope",
    "OctonomyMalformedResponseError",
    "never",
    "A 2xx whose JSON lacks the `{data}` or `{data, pagination}` envelope its endpoint guarantees, or, from a health probe, a non-blank `status`.",
    "check that `baseUrl` is the Octonomy API's origin and that this SDK release supports the " +
      "server's version; if both hold, report the response to the SDK's maintainers.",
  ),
  decode: entry(
    "response",
    "decode",
    "OctonomyMalformedResponseError",
    "never",
    "A 2xx with a valid envelope holding a model this SDK release cannot decode.",
    "upgrade the SDK, or report the field the message names to the SDK's maintainers.",
  ),
  offset_mismatch: entry(
    "response",
    "offset_mismatch",
    "OctonomyMalformedResponseError",
    "never",
    "A page came back for a different offset than requested, so a walk would repeat items.",
    "check that nothing between this client and the server drops the `offset` query parameter.",
  ),
  response_too_large: entry(
    "response",
    "response_too_large",
    "OctonomyMalformedResponseError",
    "never",
    "A 2xx body over 16 MiB; the SDK stopped reading it.",
    "request less per page (a smaller `limit`), or check that `baseUrl` is the Octonomy API.",
  ),
  unexpected_delete_response: entry(
    "response",
    "unexpected_delete_response",
    "OctonomyMalformedResponseError",
    "never",
    "A delete answered with a 2xx other than 204 No Content, which Octonomy never sends.",
    "check that `baseUrl` is the Octonomy API and that nothing in front of it rewrites responses.",
  ),
  unexpected_status: entry(
    "response",
    "unexpected_status",
    "OctonomyMalformedResponseError",
    "never",
    "A 2xx status this operation never answers with.",
    "check that this SDK release supports the server's version and that nothing in front of it " +
      "rewrites responses.",
  ),
};

const CONFIG_ENTRIES: Readonly<Record<ConfigErrorReason, ErrorEntry>> = {
  not_an_object: entry(
    "config",
    "not_an_object",
    "OctonomyConfigError",
    "never",
    "The config is not a plain object.",
    "pass an object: `{ baseUrl, token, tenantId }` for Octonomy, `{ baseUrl }` for OctonomyHealth.",
  ),
  missing_value: entry(
    "config",
    "missing_value",
    "OctonomyConfigError",
    "never",
    "`baseUrl`, `token` or `tenantId` is missing or empty (OctonomyHealth needs only `baseUrl`).",
    "pass each one the client needs: all three for Octonomy, `baseUrl` for OctonomyHealth.",
  ),
  invalid_header_value: entry(
    "config",
    "invalid_header_value",
    "OctonomyConfigError",
    "never",
    "`tenantId`, `token`, `actorId` or `userAgent` is blank, padded with whitespace, or not " +
      "printable ASCII; `fetch` would change or reject it. A bad token is described, never shown.",
    "pass the value as printable ASCII with no surrounding whitespace.",
  ),
  invalid_base_url: entry(
    "config",
    "invalid_base_url",
    "OctonomyConfigError",
    "never",
    "`baseUrl` is not an http(s) URL, or holds credentials, a query string or a fragment.",
    "pass the server origin, with an optional path prefix, e.g. `https://octonomy.example.com`.",
  ),
  invalid_api_version: entry(
    "config",
    "invalid_api_version",
    "OctonomyConfigError",
    "never",
    '`apiVersion` is neither `"v1"` nor `"v2"`.',
    'use `"v2"` for a server ≥2.0.0, or `"v1"` for an older one.',
  ),
  invalid_timeout: entry(
    "config",
    "invalid_timeout",
    "OctonomyConfigError",
    "never",
    "`timeout` is not an integer from 0 to 2147483647.",
    "pass whole milliseconds, or 0 to disable the timeout.",
  ),
  invalid_fetch: entry(
    "config",
    "invalid_fetch",
    "OctonomyConfigError",
    "never",
    "`fetch` is not a function.",
    "pass a function with the shape of `fetch()`, or omit it to use the global `fetch`.",
  ),
  no_global_fetch: entry(
    "config",
    "no_global_fetch",
    "OctonomyConfigError",
    "never",
    "The runtime has no global `fetch`.",
    "use Node.js 22 or later, or pass a `fetch` implementation.",
  ),
  unknown_key: entry(
    "config",
    "unknown_key",
    "OctonomyConfigError",
    "never",
    "The config has a key the client does not accept, such as a client-wide `namespace`.",
    "remove the key, or check its spelling; a namespace is set per request.",
  ),
  retired_key: entry(
    "config",
    "retired_key",
    "OctonomyConfigError",
    "never",
    "The config has `adapter`, the axios hook that 1.0.0 replaced with `fetch`.",
    "inject a `fetch` instead; docs/migration.md shows the change.",
  ),
  browser_runtime: entry(
    "config",
    "browser_runtime",
    "OctonomyConfigError",
    "never",
    "A browser `document` exists, and a browser would ship the token to every end user.",
    "call the SDK from server-side code. Set `allowBrowser: true` only in tests under jsdom or " +
      "happy-dom, or in a server runtime whose DOM polyfill defines `document`.",
  ),
};

const USAGE_ENTRIES: Readonly<Record<UsageErrorReason, ErrorEntry>> = {
  namespace_on_v1: entry(
    "usage",
    "namespace_on_v1",
    "OctonomyUsageError",
    "never",
    "A namespace on a v1 client, which an older server would ignore.",
    'keep the namespace and use a client with `apiVersion: "v2"` against a server ≥2.0.0.',
  ),
  include_global_on_v1: entry(
    "usage",
    "include_global_on_v1",
    "OctonomyUsageError",
    "never",
    "`includeGlobal` on a v1 client.",
    'use a client with `apiVersion: "v2"` against a server ≥2.0.0.',
  ),
  invalid_namespace: entry(
    "usage",
    "invalid_namespace",
    "OctonomyUsageError",
    "never",
    "The namespace is not `{ type, id }` with header-safe parts, or uses the reserved type " +
      "`global`.",
    "pass printable-ASCII `type` and `id` with no surrounding whitespace, or omit the namespace.",
  ),
  invalid_header_value: entry(
    "usage",
    "invalid_header_value",
    "OctonomyUsageError",
    "never",
    "`actorId` or `requestId` is blank, padded with whitespace, or not printable ASCII.",
    "pass the value as printable ASCII with no surrounding whitespace.",
  ),
  invalid_path_segment: entry(
    "usage",
    "invalid_path_segment",
    "OctonomyUsageError",
    "never",
    "An id is not a string, is empty, `.` or `..`, or contains `/`, any of which would change the request path, or holds a lone UTF-16 surrogate, which a URL cannot encode.",
    "pass the id of an existing row.",
  ),
  missing_argument: entry(
    "usage",
    "missing_argument",
    "OctonomyUsageError",
    "never",
    "A required id or params object is missing.",
    "pass it; the message names the method's signature.",
  ),
  surplus_argument: entry(
    "usage",
    "surplus_argument",
    "OctonomyUsageError",
    "never",
    "An argument past the method's last parameter, such as options one position too late.",
    "pass request options last, and query or body inputs in the params object.",
  ),
  invalid_slot: entry(
    "usage",
    "invalid_slot",
    "OctonomyUsageError",
    "never",
    "A params or options argument that is not a plain object, or a `verifyWebhook` input that is " +
      "not one.",
    "pass an object literal, or undefined.",
  ),
  unknown_key: entry(
    "usage",
    "unknown_key",
    "OctonomyUsageError",
    "never",
    "A params or options key the method does not declare.",
    "remove or rename the key; the message lists the accepted keys.",
  ),
  request_option_in_params: entry(
    "usage",
    "request_option_in_params",
    "OctonomyUsageError",
    "never",
    "`signal`, `namespace`, `actorId` or `requestId` inside the params object of a method that does not declare it (the audit-log lists declare `actorId` as a filter).",
    "move it to the options object, the method's last argument.",
  ),
  invalid_param_value: entry(
    "usage",
    "invalid_param_value",
    "OctonomyUsageError",
    "never",
    "A query value that is not a string, number or boolean, a `signal` that is not an " +
      "AbortSignal, or a `verifyWebhook` `signatureHeader` that is not a string, null or undefined.",
    "pass the value the method's types name.",
  ),
  unserializable_body: entry(
    "usage",
    "unserializable_body",
    "OctonomyUsageError",
    "never",
    "A request body JSON cannot encode: a cycle or a bigint.",
    "pass plain JSON values: strings, numbers, booleans, null, arrays and plain objects.",
  ),
  invalid_webhook_secret: entry(
    "usage",
    "invalid_webhook_secret",
    "OctonomyUsageError",
    "never",
    "`verifyWebhook`'s `secret` is empty or not a string, as an unset environment variable " +
      "gives (a signature under an empty key proves nothing), or the runtime's Web Crypto refused " +
      "it as an HMAC key.",
    "pass the secret the server signs with, its `OCTONOMY_WEBHOOK_SIGNING_SECRET`.",
  ),
  invalid_webhook_body: entry(
    "usage",
    "invalid_webhook_body",
    "OctonomyUsageError",
    "never",
    "`verifyWebhook`'s `rawBody` is not the body as received: not a string, `ArrayBuffer` or " +
      "typed array (such as the object a JSON body parser made), or a buffer that was transferred.",
    "pass the bytes received, before any parsing: `express.raw()` gives a Buffer, a Web " +
      "`Request` gives `await request.arrayBuffer()`.",
  ),
  no_web_crypto: entry(
    "usage",
    "no_web_crypto",
    "OctonomyUsageError",
    "never",
    "The runtime has no Web Crypto (`globalThis.crypto.subtle`), which `verifyWebhook` uses, or " +
      "its HMAC verify failed.",
    "use Node.js 22 or later, or another runtime with Web Crypto's HMAC.",
  ),
};

const WALK_ENTRY = entry(
  "walk",
  "interrupted",
  "OctonomyWalkInterruptedError",
  "never",
  "A page after a walk's first failed; `cause` holds its error and `reachedOffset` where to " +
    "resume.",
  "handle `cause`, then pass `reachedOffset` back as `startOffset` to resume the walk.",
);

/** Every row, in docs/errors.md order. */
export const ERROR_TABLE: readonly ErrorEntry[] = [
  ...Object.values(SERVER_ENTRIES),
  UNKNOWN_CODE,
  NO_ENVELOPE,
  ...Object.values(TRANSPORT_ENTRIES),
  ...Object.values(RESPONSE_ENTRIES),
  ...Object.values(CONFIG_ENTRIES),
  ...Object.values(USAGE_ENTRIES),
  WALK_ENTRY,
];

/** The URL of an anchor in docs/errors.md, at this release's tag. */
export function docsUrlFor(anchor: string): string {
  return `https://github.com/octoverse-id/octonomy-js/blob/v${VERSION}/docs/errors.md#${anchor}`;
}

/** The docs URL for a config or usage reason. */
export function refusalDocsUrl(group: "config", reason: ConfigErrorReason): string;
export function refusalDocsUrl(group: "usage", reason: UsageErrorReason): string;
export function refusalDocsUrl(group: "config" | "usage", reason: string): string {
  const row =
    group === "config"
      ? CONFIG_ENTRIES[reason as ConfigErrorReason]
      : USAGE_ENTRIES[reason as UsageErrorReason];
  return docsUrlFor(row.anchor);
}

/** A usage refusal's table Fix, for a refusal whose Fix is its row's. */
export function usageFix(reason: UsageErrorReason): string {
  return USAGE_ENTRIES[reason].fix;
}

/**
 * The error a walk throws when a page after its first fails. `cause` is the
 * page's own error, already scrubbed; `reachedOffset` is the offset of the
 * first item not yet yielded, which resumes the walk as `startOffset`.
 */
export function walkInterruptedFor(
  operation: string,
  reachedOffset: number,
  cause: OctonomyError,
): OctonomyWalkInterruptedError {
  // The cause's message opens with its code or reason in brackets.
  const tag = /^\[([^\]]+)\]/.exec(cause.message)?.[1];
  const failure = tag === undefined ? cause.name : `${cause.name} [${tag}]`;
  return new OctonomyWalkInterruptedError(
    `[${WALK_ENTRY.key}] ${operation}: the page at offset ${reachedOffset} failed with ` +
      `${failure}; every item before it was yielded. Fix: ${WALK_ENTRY.fix}`,
    { reachedOffset, cause, fix: WALK_ENTRY.fix, docsUrl: docsUrlFor(WALK_ENTRY.anchor) },
  );
}

/** What the builders know about the failed request. */
export interface RequestFacts {
  readonly context: RequestContext;
  /** True for a read, or an operation whose repeat has the effect of one call. */
  readonly idempotent: boolean;
  /** The call that re-reads what a write touched, e.g. `tags.get("tag_1")`; null for a read. */
  readonly reread: string | null;
  /** The configured token, removed from every string the error keeps. */
  readonly token: string;
}

function isWrite(context: RequestContext): boolean {
  return context.method !== "GET";
}

/** Resolve a retry policy for one request. */
export function retryableFor(
  policy: RetryPolicy,
  idempotent: boolean,
  sideEffects: SideEffects,
  status: number | null,
): boolean {
  switch (policy) {
    case "never":
      return false;
    case "if-idempotent":
      return idempotent;
    case "if-no-side-effects":
      return idempotent || sideEffects === "none";
    case "by-status":
      return status !== null && (status === 429 || status >= 500) && idempotent;
  }
}

function sideEffectsSentence(facts: RequestFacts, sideEffects: SideEffects): string {
  const reread = facts.reread ?? "a read of the same resource";
  switch (sideEffects) {
    case "none":
      return "Nothing changed on the server.";
    case "complete":
      return `The write was applied: run ${reread} to read the result.`;
    case "unknown":
      return `The write may have been applied: run ${reread} to check before retrying.`;
  }
}

/** `[<code or reason>] <METHOD> <path>: <what>. <side effects> Fix: <fix>`, token removed. */
function compose(
  facts: RequestFacts,
  tag: string,
  what: string,
  sideEffects: SideEffects,
  fix: string,
): string {
  const { context } = facts;
  const sentence = what.endsWith(".") ? what : `${what}.`;
  return scrubText(
    `[${tag}] ${context.method} ${context.path}: ${sentence} ` +
      `${sideEffectsSentence(facts, sideEffects)} Fix: ${fix}`,
    facts.token,
  );
}

/** The longest server message quoted into an error message. */
const MAX_QUOTED = 500;

function quote(text: string): string {
  return text.length > MAX_QUOTED ? `${text.slice(0, MAX_QUOTED)}…` : text;
}

function classForStatus(status: number): ApiErrorClass {
  switch (status) {
    case 400:
      return ValidationError;
    case 401:
      return AuthenticationError;
    case 403:
      return ForbiddenError;
    case 404:
      return NotFoundError;
    case 409:
      return ConflictError;
    default:
      return ApiError;
  }
}

function codeFromStatus(status: number): string {
  switch (status) {
    case 400:
      return "validation_error";
    case 401:
      return "authentication_required";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    default:
      return `http_${status}`;
  }
}

/** The Fix for a non-2xx without the envelope, by status and request (DX-10). */
function noEnvelopeFix(context: RequestContext, status: number): string {
  if (status === 404) {
    if (context.apiVersion === null) {
      return (
        "check that `baseUrl` is the Octonomy server's origin and that any proxy in front of " +
        "it routes `/health`."
      );
    }
    if (context.namespace !== null) {
      return (
        "check that `baseUrl` is the Octonomy server's origin. If it is, the server may " +
        "predate 2.0.0 and lack `/api/v2`: a human must upgrade it to ≥2.0.0. Keep the " +
        "namespace: dropping it would reach the tenant-wide data."
      );
    }
    if (context.apiVersion === "v2") {
      return (
        "check that `baseUrl` is the Octonomy server's origin. A server older than 2.0.0 " +
        'has no `/api/v2`: upgrade it, or use `apiVersion: "v1"` with it.'
      );
    }
    return (
      "check that `baseUrl` is the Octonomy server's origin, with any path prefix a proxy " +
      "in front of it needs."
    );
  }
  if (status === 429) {
    return (
      "slow down: the server or a proxy is rate-limiting this client. Wait before " +
      "resending, and resend unchanged only when `retryable` is true."
    );
  }
  if (status >= 500) {
    return (
      "the server, or something in front of it, failed without the Octonomy error " +
      "envelope; check the server's health and any proxy, then resend later if `retryable` " +
      "is true, or re-read first if it is not."
    );
  }
  if (status === 401 || status === 403) {
    return (
      "a proxy or gateway in front of the API refused the request; check its access rules, " +
      "then the token."
    );
  }
  return NO_ENVELOPE.fix;
}

/** Build the ApiError for a non-2xx response. `body` is null when it was not read. */
export function apiErrorFor(
  facts: RequestFacts,
  status: number,
  body: unknown,
  headerRequestId: string | null,
): ApiError {
  const { token } = facts;
  const envelope = isRecord(body) && isRecord(body.error) ? body.error : null;
  const serverCode =
    envelope !== null && typeof envelope.code === "string" && envelope.code !== ""
      ? scrubText(envelope.code, token)
      : null;
  const enveloped = serverCode !== null && envelope !== null;
  const serverMessage =
    enveloped && typeof envelope.message === "string" ? scrubText(envelope.message, token) : null;
  const details =
    enveloped && isRecord(envelope.details) ? scrubDetails(envelope.details, token) : {};
  const bodyRequestId =
    enveloped && typeof envelope.request_id === "string" && envelope.request_id !== ""
      ? envelope.request_id
      : null;
  const rawRequestId = bodyRequestId ?? headerRequestId;
  const requestId = rawRequestId === null ? null : scrubText(rawRequestId, token);

  const known = serverCode !== null && Object.hasOwn(SERVER_ENTRIES, serverCode);
  const row = known
    ? SERVER_ENTRIES[serverCode as ErrorCodeValue]
    : enveloped
      ? UNKNOWN_CODE
      : NO_ENVELOPE;
  const Class = known ? SERVER_CLASSES[serverCode as ErrorCodeValue] : classForStatus(status);
  const code = serverCode ?? codeFromStatus(status);

  const write = isWrite(facts.context);
  const sideEffects: SideEffects = !write || (enveloped && status < 500) ? "none" : "unknown";
  const retryable = retryableFor(row.retry, facts.idempotent, sideEffects, status);

  let fix: string;
  let what: string;
  if (enveloped) {
    what = `HTTP ${status}${serverMessage === null ? "" : `: ${quote(serverMessage)}`}`;
    fix = known
      ? row.fix
      : `this SDK release does not know the server code "${code}". Report it to the Octonomy ` +
        `operator with request id ${requestId ?? "(none sent)"}, and upgrade the SDK if a ` +
        "newer release knows the code.";
  } else {
    what =
      `HTTP ${status} without an Octonomy error envelope` +
      (status === 404 ? ", so this path may not exist at `baseUrl`" : "");
    fix = noEnvelopeFix(facts.context, status);
  }
  fix = scrubText(fix, token);
  return new Class(compose(facts, code, what, sideEffects, fix), {
    statusCode: status,
    code,
    serverMessage,
    details,
    requestId,
    context: facts.context,
    sideEffects,
    retryable,
    fix,
    docsUrl: docsUrlFor(row.anchor),
  });
}

/** What the transport learned about a request that got no usable response. */
export interface TransportFailure {
  reason: TransportErrorReason;
  /** True when the request provably never reached the server. */
  preDispatch: boolean;
  /** The allowlisted platform error name, `other`, or null. */
  causeName: string | null;
  causeCode: string | null;
  /** The client timeout, for `timeout`. */
  timeoutMs: number;
  /** For `redirect`: the status and the Location origin (null when unknown). */
  redirect: { status: number; origin: string | null } | null;
  trace: readonly string[];
}

/** Build the OctonomyTransportError for a request that got no usable response. */
export function transportErrorFor(
  facts: RequestFacts,
  failure: TransportFailure,
): OctonomyTransportError {
  const row = TRANSPORT_ENTRIES[failure.reason];
  const sideEffects: SideEffects =
    !isWrite(facts.context) || failure.preDispatch ? "none" : "unknown";
  const retryable = retryableFor(row.retry, facts.idempotent, sideEffects, null);
  let what: string;
  let fix = row.fix;
  switch (failure.reason) {
    case "network": {
      const detail = [failure.causeName, failure.causeCode].filter((part) => part !== null);
      what =
        "the request failed before a complete response arrived" +
        (detail.length > 0 ? ` (${detail.join(", ")})` : "");
      break;
    }
    case "timeout":
      what = `no complete response within the ${failure.timeoutMs} ms timeout`;
      break;
    case "aborted":
      what = "the caller's signal aborted the request";
      break;
    case "redirect": {
      const origin = failure.redirect?.origin ?? null;
      const status = failure.redirect?.status ?? 0;
      what =
        `HTTP ${status === 0 ? "redirect" : status} to ${origin ?? "an unknown location"}, ` +
        "which the SDK does not follow";
      fix =
        origin === null
          ? "ask the Octonomy operator for the server's origin: something at `baseUrl` " +
            "redirects without a usable location."
          : `confirm with the Octonomy operator that ${origin} is the Octonomy server before ` +
            "changing `baseUrl` to it; never adopt a redirect's origin automatically.";
      break;
    }
    case "fetch_threw":
      what = `the injected fetch threw ${failure.causeName ?? "a value"} instead of returning a response`;
      break;
  }
  fix = scrubText(fix, facts.token);
  return new OctonomyTransportError(compose(facts, failure.reason, what, sideEffects, fix), {
    reason: failure.reason,
    causeCode: failure.causeCode,
    trace: failure.trace.map((frame) => scrubText(frame, facts.token)),
    context: facts.context,
    sideEffects,
    retryable,
    fix,
    docsUrl: docsUrlFor(row.anchor),
  });
}

/** Build the OctonomyMalformedResponseError for an unusable 2xx. */
export function malformedErrorFor(
  facts: RequestFacts,
  reason: MalformedResponseReason,
  statusCode: number,
  requestId: string | null,
  problem: string,
): OctonomyMalformedResponseError {
  const row = RESPONSE_ENTRIES[reason];
  const sideEffects: SideEffects = !isWrite(facts.context)
    ? "none"
    : reason === "decode"
      ? "complete"
      : "unknown";
  const retryable = retryableFor(row.retry, facts.idempotent, sideEffects, statusCode);
  const fix = scrubText(row.fix, facts.token);
  return new OctonomyMalformedResponseError(
    compose(facts, reason, `HTTP ${statusCode}: ${problem}`, sideEffects, fix),
    {
      reason,
      statusCode,
      requestId: requestId === null ? null : scrubText(requestId, facts.token),
      context: facts.context,
      sideEffects,
      retryable,
      fix,
      docsUrl: docsUrlFor(row.anchor),
    },
  );
}
