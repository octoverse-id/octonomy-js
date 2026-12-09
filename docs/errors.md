# Errors

<!-- Rendered from src/error-table.ts by test/errors.test.ts. After changing the table, run
     `npx vitest run test/errors.test.ts -u` and commit the result. -->

Every error the SDK throws extends `OctonomyError`. Each carries `fix`, the corrective action
(also the message's closing `Fix:` sentence), and `docsUrl`, its entry on this page. Errors from a
request also carry `context` (the request, never the token, headers or body), `sideEffects` and
`retryable`. Messages read `[<code or reason>] <METHOD> <path>: <what>. <side effects> Fix: <fix>`.

`context.query` holds the call's query parameters as sent, filters and search text included, and
`JSON.stringify(error)` serializes `context`: mind what you log.

## Side effects and retries

- `sideEffects: "none"`: nothing changed on the server: a read, a refusal before sending, a
  connection that never opened, or an error the server returned with its envelope (a 4xx).
- `sideEffects: "complete"`: the write was applied, but its response could not be decoded.
- `sideEffects: "unknown"`: the write may or may not have been applied: a timeout, a network
  failure after sending, a 5xx, or a response without the Octonomy envelope. The message names
  the read to run before retrying.
- `retryable` is true only when resending the request unchanged is safe. An idempotent call is
  a read, or an `assignments.create` naming its tag by `tagId`: a create by alias is not, since
  the alias may be re-pointed between two attempts. The SDK never retries
  on its own. Each entry below states its policy.

## Server error codes

<a id="server-validation_error"></a>

### `validation_error`

- **Class:** `ValidationError`
- **Meaning:** The server rejected the input; `details` names the fields.
- **Fix:** Correct the fields `details` names, then send the request again.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-authentication_required"></a>

### `authentication_required`

- **Class:** `AuthenticationError`
- **Meaning:** The token is missing, malformed, expired or revoked.
- **Fix:** Check that `token` is a current service token issued by this Octonomy server.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-forbidden"></a>

### `forbidden`

- **Class:** `ForbiddenError`
- **Meaning:** The token lacks the scope this call needs, or a grant for the namespace and application it names.
- **Fix:** Use a token with the scope the call needs: `tags:read` for reads, `tags:write` for writes, `audit:read` for audit logs. A namespaced call also needs a grant for that namespace, and must name the granted `applicationId`.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-not_found"></a>

### `not_found`

- **Class:** `NotFoundError`
- **Meaning:** No row with this id exists in the request's tenant, application and namespace.
- **Fix:** Check the id, and the `applicationId` and namespace the call sent: a row outside them is not found.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-conflict"></a>

### `conflict`

- **Class:** `ConflictError`
- **Meaning:** The write collides with an existing row, such as a duplicate slug.
- **Fix:** Read the existing row and update it, or send a different slug.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-tenant_mismatch"></a>

### `tenant_mismatch`

- **Class:** `ValidationError`
- **Meaning:** The token is not granted the tenant the request names in `X-Tenant-ID`.
- **Fix:** Set `tenantId` to the tenant this token was issued for, or use a token granted that tenant.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-application_mismatch"></a>

### `application_mismatch`

- **Class:** `ValidationError`
- **Meaning:** A tag cannot be used in the application the request names.
- **Fix:** Use a tag shared across the tenant (no `applicationId`) or one created in this application.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-inactive_tag"></a>

### `inactive_tag`

- **Class:** `ValidationError`
- **Meaning:** The tag is deactivated and cannot be used.
- **Fix:** Reactivate the tag with `tags.update(id, { isActive: true })`, or use an active tag.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-scope_immutable"></a>

### `scope_immutable`

- **Class:** `ConflictError`
- **Meaning:** A row's application or namespace cannot change after creation.
- **Fix:** Create a new row in the target application or namespace instead of moving this one.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-namespace_not_supported"></a>

### `namespace_not_supported`

- **Class:** `UnsupportedApiVersionError`
- **Meaning:** The request carried a namespace to the v1 API, which has none.
- **Fix:** Keep the namespace and use a client with `apiVersion: "v2"` against a server ≥2.0.0.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-namespace_invalid"></a>

### `namespace_invalid`

- **Class:** `ValidationError`
- **Meaning:** The server refused the namespace, such as one with the reserved type `global`.
- **Fix:** Send a namespace the server accepts, or omit it for the tenant-wide data.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-namespaced_writes_disabled"></a>

### `namespaced_writes_disabled`

- **Class:** `FeatureDisabledError`
- **Meaning:** The deployment has namespaced writes switched off, its default.
- **Fix:** Ask the Octonomy operator to enable namespaced writes (`OCTONOMY_NAMESPACE_WRITE_ENABLED`). Keep the namespace: without it the write would land tenant-wide.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-namespace_api_disabled"></a>

### `namespace_api_disabled`

- **Class:** `FeatureDisabledError`
- **Meaning:** The deployment has its v2 namespace API switched off.
- **Fix:** Check that `baseUrl` is the Octonomy server's origin, then have the Octonomy operator enable the namespace API (`OCTONOMY_NAMESPACE_V2_API_ENABLED`) or upgrade the server to ≥2.0.0. Keep the namespace: dropping it, or switching to v1, would reach the tenant-wide data.
- **Retryable:** never: resending unchanged fails the same way.

<a id="server-ambiguous_resolution"></a>

### `ambiguous_resolution`

- **Class:** `AmbiguousResolutionError`
- **Meaning:** More than one equally specific tag or alias matched.
- **Fix:** Narrow the resolution with `applicationId`, `type` or a vocabulary so one tag matches.
- **Retryable:** never: resending unchanged fails the same way.

## Error responses without a known code

<a id="response-status-unknown_code"></a>

### `unknown_code`

- **Class:** by HTTP status (`NotFoundError` for 404, …, else `ApiError`)
- **Meaning:** The server sent an error code this SDK release does not know. The class follows the status.
- **Fix:** Report the code and the request id to the Octonomy operator, and upgrade the SDK if a newer release knows the code.
- **Retryable:** for an idempotent call on 429 or a 5xx; never otherwise.

<a id="response-status-no_envelope"></a>

### `no_envelope`

- **Class:** by HTTP status (`NotFoundError` for 404, …, else `ApiError`)
- **Meaning:** A non-2xx without the Octonomy error envelope: a proxy, a load balancer, or a path the server does not route. `code` is derived from the status (`not_found` for 404, `http_<status>` where none applies).
- **Fix:** Check that `baseUrl` is the Octonomy server's origin and that nothing in front of it answers for it; a server older than 2.0.0 has no `/api/v2`.
- **Retryable:** for an idempotent call on 429 or a 5xx; never otherwise.

## Transport errors (`OctonomyTransportError`)

<a id="transport-network"></a>

### `network`

- **Class:** `OctonomyTransportError`
- **Meaning:** The connection failed before a complete response arrived; `causeCode` names the platform error.
- **Fix:** Check that `baseUrl` is reachable from this host: DNS, TLS, firewalls and any proxy between them (docs/guide.md, "Sending requests through a proxy").
- **Retryable:** for an idempotent call, or a write whose `sideEffects` is `"none"`.

<a id="transport-timeout"></a>

### `timeout`

- **Class:** `OctonomyTransportError`
- **Meaning:** The client's `timeout` elapsed before the whole response, body included, arrived.
- **Fix:** Raise `timeout` if the server is slow but healthy, or check the network path to it.
- **Retryable:** for an idempotent call, or a write whose `sideEffects` is `"none"`.

<a id="transport-aborted"></a>

### `aborted`

- **Class:** `OctonomyTransportError`
- **Meaning:** The caller's `signal` aborted the request.
- **Fix:** Nothing, if the abort was intended; otherwise find what aborted the signal.
- **Retryable:** never: resending unchanged fails the same way.

<a id="transport-redirect"></a>

### `redirect`

- **Class:** `OctonomyTransportError`
- **Meaning:** The server, or something in front of it, answered with a redirect. The SDK never follows one: following can turn a write into a GET and carry the token to another host.
- **Fix:** Confirm with the Octonomy operator that the redirect's origin is the Octonomy server before changing `baseUrl` to it.
- **Retryable:** never: resending unchanged fails the same way.

<a id="transport-fetch_threw"></a>

### `fetch_threw`

- **Class:** `OctonomyTransportError`
- **Meaning:** The injected `fetch` threw something other than a network error; `trace` holds where.
- **Fix:** Fix the `fetch` passed as `config.fetch`: it must return a response, or reject with the platform's network error.
- **Retryable:** never: resending unchanged fails the same way.

## Unusable 2xx responses (`OctonomyMalformedResponseError`)

<a id="response-not_json"></a>

### `not_json`

- **Class:** `OctonomyMalformedResponseError`
- **Meaning:** A 2xx whose body is not JSON.
- **Fix:** Check that `baseUrl` is the Octonomy API's origin: something else answered.
- **Retryable:** never: resending unchanged fails the same way.

<a id="response-envelope"></a>

### `envelope`

- **Class:** `OctonomyMalformedResponseError`
- **Meaning:** A 2xx whose JSON lacks the `{data}` or `{data, pagination}` envelope its endpoint guarantees, or, from a health probe, a non-blank `status`.
- **Fix:** Check that `baseUrl` is the Octonomy API's origin and that this SDK release supports the server's version; if both hold, report the response to the SDK's maintainers.
- **Retryable:** never: resending unchanged fails the same way.

<a id="response-decode"></a>

### `decode`

- **Class:** `OctonomyMalformedResponseError`
- **Meaning:** A 2xx with a valid envelope holding a model this SDK release cannot decode.
- **Fix:** Upgrade the SDK, or report the field the message names to the SDK's maintainers.
- **Retryable:** never: resending unchanged fails the same way.

<a id="response-offset_mismatch"></a>

### `offset_mismatch`

- **Class:** `OctonomyMalformedResponseError`
- **Meaning:** A page came back for a different offset than requested, so a walk would repeat items.
- **Fix:** Check that nothing between this client and the server drops the `offset` query parameter.
- **Retryable:** never: resending unchanged fails the same way.

<a id="response-response_too_large"></a>

### `response_too_large`

- **Class:** `OctonomyMalformedResponseError`
- **Meaning:** A 2xx body over 16 MiB; the SDK stopped reading it.
- **Fix:** Request less per page (a smaller `limit`), or check that `baseUrl` is the Octonomy API.
- **Retryable:** never: resending unchanged fails the same way.

<a id="response-unexpected_delete_response"></a>

### `unexpected_delete_response`

- **Class:** `OctonomyMalformedResponseError`
- **Meaning:** A delete answered with a 2xx other than 204 No Content, which Octonomy never sends.
- **Fix:** Check that `baseUrl` is the Octonomy API and that nothing in front of it rewrites responses.
- **Retryable:** never: resending unchanged fails the same way.

<a id="response-unexpected_status"></a>

### `unexpected_status`

- **Class:** `OctonomyMalformedResponseError`
- **Meaning:** A 2xx status this operation never answers with.
- **Fix:** Check that this SDK release supports the server's version and that nothing in front of it rewrites responses.
- **Retryable:** never: resending unchanged fails the same way.

## Configuration refusals (`OctonomyConfigError`)

<a id="config-not_an_object"></a>

### `not_an_object`

- **Class:** `OctonomyConfigError`
- **Meaning:** The config is not a plain object.
- **Fix:** Pass an object: `{ baseUrl, token, tenantId }` for Octonomy, `{ baseUrl }` for OctonomyHealth.
- **Retryable:** never: resending unchanged fails the same way.

<a id="config-missing_value"></a>

### `missing_value`

- **Class:** `OctonomyConfigError`
- **Meaning:** `baseUrl`, `token` or `tenantId` is missing or empty (OctonomyHealth needs only `baseUrl`).
- **Fix:** Pass each one the client needs: all three for Octonomy, `baseUrl` for OctonomyHealth.
- **Retryable:** never: resending unchanged fails the same way.

<a id="config-invalid_header_value"></a>

### `invalid_header_value`

- **Class:** `OctonomyConfigError`
- **Meaning:** `tenantId`, `token`, `actorId` or `userAgent` is blank, padded with whitespace, or not printable ASCII; `fetch` would change or reject it. A bad token is described, never shown.
- **Fix:** Pass the value as printable ASCII with no surrounding whitespace.
- **Retryable:** never: resending unchanged fails the same way.

<a id="config-invalid_base_url"></a>

### `invalid_base_url`

- **Class:** `OctonomyConfigError`
- **Meaning:** `baseUrl` is not an http(s) URL, or holds credentials, a query string or a fragment.
- **Fix:** Pass the server origin, with an optional path prefix, e.g. `https://octonomy.example.com`.
- **Retryable:** never: resending unchanged fails the same way.

<a id="config-invalid_api_version"></a>

### `invalid_api_version`

- **Class:** `OctonomyConfigError`
- **Meaning:** `apiVersion` is neither `"v1"` nor `"v2"`.
- **Fix:** Use `"v2"` for a server ≥2.0.0, or `"v1"` for an older one.
- **Retryable:** never: resending unchanged fails the same way.

<a id="config-invalid_timeout"></a>

### `invalid_timeout`

- **Class:** `OctonomyConfigError`
- **Meaning:** `timeout` is not an integer from 0 to 2147483647.
- **Fix:** Pass whole milliseconds, or 0 to disable the timeout.
- **Retryable:** never: resending unchanged fails the same way.

<a id="config-invalid_fetch"></a>

### `invalid_fetch`

- **Class:** `OctonomyConfigError`
- **Meaning:** `fetch` is not a function.
- **Fix:** Pass a function with the shape of `fetch()`, or omit it to use the global `fetch`.
- **Retryable:** never: resending unchanged fails the same way.

<a id="config-no_global_fetch"></a>

### `no_global_fetch`

- **Class:** `OctonomyConfigError`
- **Meaning:** The runtime has no global `fetch`.
- **Fix:** Use Node.js 22 or later, or pass a `fetch` implementation.
- **Retryable:** never: resending unchanged fails the same way.

<a id="config-unknown_key"></a>

### `unknown_key`

- **Class:** `OctonomyConfigError`
- **Meaning:** The config has a key the client does not accept, such as a client-wide `namespace`.
- **Fix:** Remove the key, or check its spelling; a namespace is set per request.
- **Retryable:** never: resending unchanged fails the same way.

<a id="config-retired_key"></a>

### `retired_key`

- **Class:** `OctonomyConfigError`
- **Meaning:** The config has `adapter`, the axios hook that 1.0.0 replaced with `fetch`.
- **Fix:** Inject a `fetch` instead; docs/migration.md shows the change.
- **Retryable:** never: resending unchanged fails the same way.

<a id="config-browser_runtime"></a>

### `browser_runtime`

- **Class:** `OctonomyConfigError`
- **Meaning:** A browser `document` exists, and a browser would ship the token to every end user.
- **Fix:** Call the SDK from server-side code. Set `allowBrowser: true` only in tests under jsdom or happy-dom, or in a server runtime whose DOM polyfill defines `document`.
- **Retryable:** never: resending unchanged fails the same way.

## Call refusals (`OctonomyUsageError`)

<a id="usage-namespace_on_v1"></a>

### `namespace_on_v1`

- **Class:** `OctonomyUsageError`
- **Meaning:** A namespace on a v1 client, which an older server would ignore.
- **Fix:** Keep the namespace and use a client with `apiVersion: "v2"` against a server ≥2.0.0.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-include_global_on_v1"></a>

### `include_global_on_v1`

- **Class:** `OctonomyUsageError`
- **Meaning:** `includeGlobal` on a v1 client.
- **Fix:** Use a client with `apiVersion: "v2"` against a server ≥2.0.0.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-invalid_namespace"></a>

### `invalid_namespace`

- **Class:** `OctonomyUsageError`
- **Meaning:** The namespace is not `{ type, id }` with header-safe parts, or uses the reserved type `global`.
- **Fix:** Pass printable-ASCII `type` and `id` with no surrounding whitespace, or omit the namespace.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-invalid_header_value"></a>

### `invalid_header_value`

- **Class:** `OctonomyUsageError`
- **Meaning:** `actorId` or `requestId` is blank, padded with whitespace, or not printable ASCII.
- **Fix:** Pass the value as printable ASCII with no surrounding whitespace.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-invalid_path_segment"></a>

### `invalid_path_segment`

- **Class:** `OctonomyUsageError`
- **Meaning:** An id is not a string, is empty, `.` or `..`, or contains `/`, any of which would change the request path, or holds a lone UTF-16 surrogate, which a URL cannot encode.
- **Fix:** Pass the id of an existing row.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-missing_argument"></a>

### `missing_argument`

- **Class:** `OctonomyUsageError`
- **Meaning:** A required id or params object is missing.
- **Fix:** Pass it; the message names the method's signature.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-surplus_argument"></a>

### `surplus_argument`

- **Class:** `OctonomyUsageError`
- **Meaning:** An argument past the method's last parameter, such as options one position too late.
- **Fix:** Pass request options last, and query or body inputs in the params object.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-invalid_slot"></a>

### `invalid_slot`

- **Class:** `OctonomyUsageError`
- **Meaning:** A params or options argument that is not a plain object, or a `verifyWebhook` input that is not one.
- **Fix:** Pass an object literal, or undefined.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-unknown_key"></a>

### `unknown_key`

- **Class:** `OctonomyUsageError`
- **Meaning:** A params or options key the method does not declare.
- **Fix:** Remove or rename the key; the message lists the accepted keys.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-request_option_in_params"></a>

### `request_option_in_params`

- **Class:** `OctonomyUsageError`
- **Meaning:** `signal`, `namespace`, `actorId` or `requestId` inside the params object of a method that does not declare it (the audit-log lists declare `actorId` as a filter).
- **Fix:** Move it to the options object, the method's last argument.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-invalid_param_value"></a>

### `invalid_param_value`

- **Class:** `OctonomyUsageError`
- **Meaning:** A query value that is not a string, number or boolean, a `signal` that is not an AbortSignal, or a `verifyWebhook` `signatureHeader` that is not a string, null or undefined.
- **Fix:** Pass the value the method's types name.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-unserializable_body"></a>

### `unserializable_body`

- **Class:** `OctonomyUsageError`
- **Meaning:** A request body JSON cannot encode: a cycle or a bigint.
- **Fix:** Pass plain JSON values: strings, numbers, booleans, null, arrays and plain objects.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-invalid_webhook_secret"></a>

### `invalid_webhook_secret`

- **Class:** `OctonomyUsageError`
- **Meaning:** `verifyWebhook`'s `secret` is empty or not a string, as an unset environment variable gives (a signature under an empty key proves nothing), or the runtime's Web Crypto refused it as an HMAC key.
- **Fix:** Pass the secret the server signs with, its `OCTONOMY_WEBHOOK_SIGNING_SECRET`.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-invalid_webhook_body"></a>

### `invalid_webhook_body`

- **Class:** `OctonomyUsageError`
- **Meaning:** `verifyWebhook`'s `rawBody` is not the body as received: not a string, `ArrayBuffer` or typed array (such as the object a JSON body parser made), or a buffer that was transferred.
- **Fix:** Pass the bytes received, before any parsing: `express.raw()` gives a Buffer, a Web `Request` gives `await request.arrayBuffer()`.
- **Retryable:** never: resending unchanged fails the same way.

<a id="usage-no_web_crypto"></a>

### `no_web_crypto`

- **Class:** `OctonomyUsageError`
- **Meaning:** The runtime has no Web Crypto (`globalThis.crypto.subtle`), which `verifyWebhook` uses, or its HMAC verify failed.
- **Fix:** Use Node.js 22 or later, or another runtime with Web Crypto's HMAC.
- **Retryable:** never: resending unchanged fails the same way.

## Interrupted walks (`OctonomyWalkInterruptedError`)

<a id="walk-interrupted"></a>

### `interrupted`

- **Class:** `OctonomyWalkInterruptedError`
- **Meaning:** A page after a walk's first failed; `cause` holds its error and `reachedOffset` where to resume.
- **Fix:** Handle `cause`, then pass `reachedOffset` back as `startOffset` to resume the walk.
- **Retryable:** never: resending unchanged fails the same way.
