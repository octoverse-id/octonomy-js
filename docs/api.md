# API mapping

How SDK methods map to Octonomy REST endpoints. The contract is the vendored
[`openapi-v2.yaml`](openapi-v2.yaml) (v2) and [`openapi.yaml`](openapi.yaml) (v1), both from server
`3.2.2`; where the live server differs from them, the SDK follows the server and
[`spec-divergences.md`](spec-divergences.md) records the difference. This page is the client-side
view; `test/spec-coverage.test.ts` checks it against the operation table.

## Base URL and headers

The client targets `baseUrl + /api/v2` by default, or `baseUrl + /api/v1` with `apiVersion: "v1"` (for
a server older than 2.0.0). Every request carries:

| Header | Source | Required |
| ------ | ------ | -------- |
| `Authorization: Bearer <token>` | `token` | yes |
| `X-Tenant-ID` | `tenantId` | yes |
| `X-Actor-ID` | `actorId` or per-call `{ actorId }` | no |
| `X-Namespace-Type`, `X-Namespace-ID` | per-call `{ namespace: { type, id } }` (v2 only) | no |
| `X-Request-ID` | per-call `{ requestId }` | no |
| `Accept: application/json` | always | — |
| `Content-Type: application/json` | requests with a body | — |
| `User-Agent` | `userAgent` (default `octonomy-js/<version>`) | — |

## Scopes

Service tokens carry scopes enforced by the server: `tags:read`, `tags:write`, `audit:read`. Read
methods need `tags:read`; mutating methods need `tags:write`.

## Signature rule

Every method takes its path ids positionally, in path order; then one params object holding every
other query or body input; then `options?: RequestOptions` (`namespace`, `signal`, `actorId`,
`requestId`) last. A method has a params slot only when its endpoint has query or body inputs.
`null` and `undefined` in a slot both mean "none".

## Implemented

| SDK method | HTTP | Path | Params (camelCase → wire) |
| ---------- | ---- | ---- | ------------------------- |
| `client.vocabularies.create(params, options?)` | POST | `/vocabularies` | body: `name`, `slug`, `applicationId`, `description`, `metadata`, `isActive` |
| `client.vocabularies.get(id, params?, options?)` | GET | `/vocabularies/{id}` | query: `applicationId` → `application_id`, `includeGlobal` → `include_global` |
| `client.vocabularies.list(params?, options?)` | GET | `/vocabularies` | query: `applicationId`, `includeShared`, `includeGlobal`, `isActive`, `query` → `q`, `slug`, `limit`, `offset` |
| `client.vocabularies.update(id, params, options?)` | PATCH | `/vocabularies/{id}` | query: `applicationId`; body: `name`, `slug`, `description`, `metadata`, `isActive`, all optional |
| `client.vocabularies.delete(id, params?, options?)` | DELETE | `/vocabularies/{id}` | query: `applicationId` → `application_id` |
| `client.tags.create(params, options?)` | POST | `/tags` | body: `name`, `slug`, `type`, `applicationId`, `description`, `parentId`, `vocabularyId`, `metadata`, `isActive` |
| `client.tags.get(id, params?, options?)` | GET | `/tags/{id}` | query: `applicationId`, `includeGlobal` |
| `client.tags.list(params?, options?)` | GET | `/tags` | query: `applicationId`, `includeShared`, `includeGlobal`, `isActive`, `parentId`, `query` → `q`, `slug`, `type`, `vocabularyId`, `limit`, `offset` |
| `client.tags.update(id, params, options?)` | PATCH | `/tags/{id}` | query: `applicationId`; body: `name`, `slug`, `type`, `description`, `parentId`, `vocabularyId`, `metadata`, `isActive`, all optional |
| `client.tags.delete(id, params?, options?)` | DELETE | `/tags/{id}` | query: `applicationId` |

Each camelCase key maps to its snake_case wire name (`applicationId` → `application_id`,
`includeShared` → `include_shared`); `query` maps to `q`. Query booleans serialize to
`"true"`/`"false"`; a `null` query value is not sent, while a `null` body value is sent as JSON `null`
(clearing the field on update). `includeGlobal` is v2-only.

`applicationId` is a body field on `create()`, where it sets the new resource's application, and a
query parameter everywhere else, where it scopes the call to that application. A token granted only
some applications must name one; the server answers 400 `application_mismatch` otherwise. A resource's application cannot change (the server answers 409
`scope_immutable`), so `update()` never sends it in the body. A scoped call:

```ts
await client.tags.delete(tagId, { applicationId: "storefront" }, {
  namespace: { type: "merchant", id: "store-42" },
});
```

## Refusals

A call the SDK can tell is wrong rejects with `OctonomyUsageError` before any I/O. Its `reason` is one
of `namespace_on_v1`, `include_global_on_v1`, `invalid_namespace`, `invalid_header_value`,
`invalid_path_segment`, `missing_argument`, `surplus_argument`, `invalid_slot`, `unknown_key`,
`request_option_in_params`, `invalid_param_value` or `unserializable_body`, and its `fix` says what to
change. The constructor throws `OctonomyConfigError` for a bad config (an unknown key such as the
retired `adapter`, an unsafe header value, a `baseUrl` with credentials, a query or a fragment, a
browser runtime without `allowBrowser: true`). Neither error shows the token or URL credentials.

## Responses

- **Single resource:** the model object (e.g. `Tag`) unwrapped from the server's `{data: {...}}`,
  camelCase, timestamps as `Date`. On v2, `Tag` and `Vocabulary` carry `namespaceType` and
  `namespaceId` (both null outside a namespace, and always null on v1).
- **List:** `Page<T>` = `{ data: T[]; pagination: { limit, offset, count, next, previous } }`.
- **Delete:** resolves to `void` (deactivation on the server).
- **Errors:** `{ error: { code, message, details, request_id } }` → a typed `ApiError` subclass.
- **Malformed 2xx:** a success response missing its `{data}` / `{data, pagination}` envelope throws
  `OctonomyMalformedResponseError` (`statusCode`, `requestId` from the `X-Request-ID` header) instead
  of returning an empty model or page. It is not an `ApiError`: the server reported success, but the
  body breaks the contract, usually because `baseUrl` points somewhere other than the API or the
  server runs a release this SDK does not support.
- **Strict decoding:** every field a model declares must arrive with its documented JSON type, or
  the call rejects with `OctonomyMalformedResponseError` reason `decode`, naming the field's path
  (`data[1].usage_count: expected a non-negative integer, got a string`). Timestamps must be RFC 3339
  (microseconds are truncated to milliseconds). Fields the SDK does not declare are ignored, so a
  newer server can add fields without breaking a client. `Tag.parentId` and `Tag.vocabularyId` read
  as null when the server omits them, as it does for a null value.

## Error codes → classes

| Code | HTTP | Class |
| ---- | ---- | ----- |
| `validation_error`, `tenant_mismatch`, `application_mismatch`, `inactive_tag`, `namespace_invalid` | 400 | `ValidationError` |
| `namespace_not_supported` | 400 | `UnsupportedApiVersionError` |
| `ambiguous_resolution` | 400 | `AmbiguousResolutionError` |
| `authentication_required` | 401 | `AuthenticationError` |
| `forbidden` | 403 | `ForbiddenError` |
| `namespaced_writes_disabled` | 403 | `FeatureDisabledError` |
| `not_found` | 404 | `NotFoundError` |
| `conflict`, `scope_immutable` | 409 | `ConflictError` |
| `namespace_api_disabled` | 503 | `FeatureDisabledError` |
| (unknown code, or no envelope) | 400/401/403/404/409 | the class for that status |
| (unknown code, or no envelope) | any other | `ApiError` |

Every `ApiError` exposes `statusCode`, `code`, `serverMessage`, `details`, `requestId` (the
envelope's, else the `X-Request-ID` response header), `context`, `sideEffects`, `retryable`, `fix` and
`docsUrl`. The string codes are available as `ErrorCode`. [`errors.md`](errors.md) lists every code
and SDK reason with its Fix and retry policy.

## Not yet implemented

Tag aliases, tag resolution, tag assignments (incl. bulk), resource tags, audit logs, and health — see
[roadmap.md](roadmap.md).
