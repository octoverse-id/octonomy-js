# Migrating from 0.1.0 to 1.0.0

1.0.0 is in development. This page lists the breaking changes merged so far, each as a before/after
pair; the [CHANGELOG](../CHANGELOG.md) has the full list.

## Node.js 22 or later

1.0.0 needs Node.js 22 or later (`engines.node: ">=22"`); Node.js 18 and 20 are end-of-life.

## `adapter` is replaced by `fetch`

The transport is the platform `fetch`, and axios is gone. The constructor refuses `adapter` with
`OctonomyConfigError` reason `retired_key`.

```ts
// 0.1.0
new Octonomy({ baseUrl, token, tenantId, adapter: myAxiosAdapter });

// 1.0.0
new Octonomy({ baseUrl, token, tenantId, fetch: (url, init) => fetch(url, init) });
```

`HTTP_PROXY` and `HTTPS_PROXY` are no longer applied on their own; the README's "Proxies" section
shows how to inject undici's `fetch` with a `ProxyAgent`.

## Every request has a 30-second timeout

0.1.0 had none. Pass `timeout` in milliseconds to change it, or `timeout: 0` to disable it.

## `OctonomyTransportError` no longer has `cause`

It carries `reason` (`network`, `timeout`, `aborted`, `redirect` or `fetch_threw`) and `causeCode`
(such as `ECONNREFUSED`) instead, because the underlying error could hold the `Authorization` header.

## Redirects are refused, and `delete()` needs a 204

0.1.0 followed redirects. 1.0.0 rejects a 3xx with `OctonomyTransportError` reason `redirect`, whose
message names the target's origin: once the Octonomy operator confirms that origin is the server,
set `baseUrl` to it. `delete()` resolved on any 2xx; it now needs 204 No
Content and rejects another 2xx with `OctonomyMalformedResponseError` reason
`unexpected_delete_response`, since a 200 from a proxy or a web host does not mean the tag was
deactivated.

## Error messages are the SDK's; the server's text is `serverMessage`

An `ApiError`'s `message` now names the request, its side effects and the fix. Code that read the
server's text from `message` reads `serverMessage`:

```ts
// 0.1.0
console.log(error.message); // "Tag not found"

// 1.0.0
console.log(error.serverMessage); // "Tag not found"
console.log(error.message); // "[not_found] GET /api/v2/tags/x: HTTP 404: Tag not found. ..."
```

Branch on `code`, the class or `isApiError(error, code)`, never on message text. Three codes moved
to classes of their own: `namespace_not_supported` (`UnsupportedApiVersionError`, no longer a
`ValidationError`), `ambiguous_resolution` (`AmbiguousResolutionError`, no longer a
`ValidationError`) and `namespaced_writes_disabled` (`FeatureDisabledError`, no longer a
`ForbiddenError`). Error constructors take `(message, fields)`, and `ApiError.fromResponse` is gone.

## The client targets `/api/v2`

A server older than 2.0.0 has no v2 API. Pin v1 for it:

```ts
new Octonomy({ baseUrl, token, tenantId, apiVersion: "v1" });
```

## `get()` and `delete()` take params before options

Request options moved from the second argument to the third, after a params object:

```ts
// 0.1.0
await client.tags.get(id, { signal });
await client.tags.delete(id, { actorId: "svc-catalog" });

// 1.0.0
await client.tags.get(id, {}, { signal });
await client.tags.delete(id, {}, { actorId: "svc-catalog" });
```

The 0.1.0 form rejects with `OctonomyUsageError` reason `request_option_in_params` and sends nothing,
so a missed call site fails loudly rather than dropping its options.

## Undeclared keys are refused

A params or options object holding a key the method does not accept rejects with `OctonomyUsageError`
reason `unknown_key`. TypeScript does not catch every case: `client.tags.update(id, tag)` with a `Tag`
model compiles, but throws at run time on the model's `id`, `createdAt` and other read-only keys. Pass
only the fields to change:

```ts
await client.tags.update(tag.id, { name: tag.name, description: tag.description });
```

## Stricter configuration

The constructor now throws `OctonomyConfigError` for an unknown config key, a `tenantId`, `token`,
`actorId` or `userAgent` that is not printable ASCII or has surrounding whitespace, a `baseUrl` with
credentials, a query string or a fragment, and construction where a browser `document` exists (set
`allowBrowser: true` in tests that run under jsdom or happy-dom). The error has `reason` and `fix`
fields.
