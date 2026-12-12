# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-12

The first stable release, on npm's `latest` dist-tag. It is `1.0.0-rc.1` promoted unchanged: the
code, the type declarations and the public API are the same, and only the version moves. From here
the public API follows Semantic Versioning (see `docs/versioning.md`).

### Changed

- Install with `npm install @octoverse-id/octonomy`. The `next` dist-tag is now for prereleases only.

## [1.0.0-rc.1] - 2026-12-12

The release candidate for `1.0.0`, on npm's `next` dist-tag. It freezes the public API: from here a
change to the public-API report ships only in another release candidate, and `1.0.0` will carry no
code change since the last one.

### Changed

- **Public API and runtime behavior:** unchanged since `1.0.0-alpha.1`. The public-API report is
  unchanged, and the built JavaScript (`dist/index.js`, `dist/index.cjs` and their source maps) is
  byte-identical to the alpha's.
- **Type declarations:** the package is now built with tsup 9 (from 8.5.1). The type declarations end
  with an `export { … }` of the values and an `export type { … }` of the types, instead of one list
  with inline `type` modifiers. Both name the same 115 exports, and the same ones are type-only.
- **Contributors:** developing needs Node 22.18+ or 24.11+, because tsup 9 does. The package still
  supports Node 22.0.0, which CI's `floor` job checks.

## [1.0.0-alpha.1] - 2026-12-12

The first published release: a public preview on npm's `next` dist-tag
(`npm install @octoverse-id/octonomy@next`). It covers every REST operation of Octonomy server 3.2.2
on both API versions (`/api/v2` by default, `/api/v1` for servers older than 2.0.0), the health probes
and webhook signature verification, with no runtime dependencies, as ESM and CommonJS with type
declarations. It includes the client first prepared as 0.1.0 (2026-06-09), which was never published
to npm or tagged; the entries that describe a change (under **Security**, **Fixed** and **Changed**)
are relative to that 0.1.0, and
[docs/migration.md](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/migration.md)
covers moving from it.

### Security
- CI, `make install` and the documented setup install with `npm ci --ignore-scripts`, so no
  dependency lifecycle script runs in CI or on a maintainer's machine. CI actions are pinned by commit
  SHA, and the Dependabot auto-merge workflow is removed: a maintainer reviews and merges every dependency
  update. ([#52](https://github.com/octoverse-id/octonomy-js/issues/52))
- Every string an SDK error keeps (message, `fix`, `code`, `causeCode`, `requestId`,
  `serverMessage`, `trace`, and each `details` key and value) has the configured token removed, bare
  or as `Bearer <token>`. `details` is copied to depth 32 and 10,000 values, beyond which content
  reads `"[truncated]"`, so a hostile error body cannot exhaust the stack.
  ([#58](https://github.com/octoverse-id/octonomy-js/issues/58))
- Redirects are not followed. A 3xx rejects with `OctonomyTransportError` reason `redirect`, naming
  only the `Location`'s origin (never its credentials, path or query): following one could turn a
  POST into a GET or send the tenant headers to another host.
- Response bodies are read up to a cap: 16 MiB for a 2xx, beyond which the call rejects with
  `OctonomyMalformedResponseError` reason `response_too_large`, and 64 KiB for an error body, beyond
  which the error is mapped by its status alone. A misrouted or hostile server can no longer make the
  SDK buffer an unbounded body. ([#58](https://github.com/octoverse-id/octonomy-js/issues/58))
- Releases are staged, not published, from CI: a release tag's workflow packs and checks one tarball
  and runs `npm stage publish` on exactly that file through npm trusted publishing (no stored
  token), and nothing is public until the owner approves the stage with npm 2FA. Every packed
  tarball is checked to ship only `dist/`, `package.json`, `README.md`, `LICENSE`, `NOTICE` and
  `CHANGELOG.md`, and to declare no `preinstall`, `install`, `postinstall` or `prepare` script and no
  dependencies, so an install hook can never run on a consumer's machine. `docs/release.md` is the
  runbook. ([#64](https://github.com/octoverse-id/octonomy-js/issues/64))

### Fixed
- `create()`, `get()` and `update()` on `client.tags` and `client.vocabularies` returned a zero-valued
  model (every string `""`, `createdAt` at 1970-01-01) against a real server. The server wraps each
  single resource in `{"data": {...}}` and the SDK mapped the wrapper itself. They now return the
  resource under `data`. ([#49](https://github.com/octoverse-id/octonomy-js/issues/49))
- The timeout holds even when an injected `fetch` ignores `signal` or a body's `cancel()` never
  settles. A body the SDK does not read to its end (a redirect, a capped body, a response that
  arrives after the deadline) is cancelled, so it does not hold a pooled connection.
  ([#58](https://github.com/octoverse-id/octonomy-js/issues/58))

### Added
- The client first prepared as 0.1.0:
  - `Octonomy` with config validation and per-call `RequestOptions`. It sends `Authorization`,
    `X-Tenant-ID`, `Accept`, `User-Agent` and an optional `X-Actor-ID`.
  - Typed errors decoded from the `{error: {code, message, details, request_id}}` envelope:
    `ApiError` (with `statusCode`, `code`, `details` and `requestId`) and its `NotFoundError`,
    `ConflictError`, `ValidationError`, `AuthenticationError` and `ForbiddenError` subclasses,
    `OctonomyError`, `OctonomyConfigError`, `OctonomyTransportError`, the `isApiError` guard and
    `ErrorCode`.
  - `Page<T>` and `Pagination`, from the `{data, pagination}` envelope.
  - `client.tags` (`TagService`) and `client.vocabularies` (`VocabularyService`): create, get, list,
    update, delete.
  - camelCase public types mapped to and from the snake_case wire format, with timestamps parsed to
    `Date`, and `examples/quickstart.ts`.
- `FetchLike` and its request and response types: the structural `fetch` shape `OctonomyConfig.fetch`
  accepts. The global `fetch` and undici's `fetch` both fit it.
- `OctonomyMalformedResponseError` (with `statusCode` and `requestId`), thrown when a 2xx response is
  missing the envelope its endpoint guarantees, instead of returning an empty model or page.
- `OctonomyConfig.apiVersion` (`"v2"`, the default, or `"v1"`) and the `client.apiVersion` getter.
  ([#56](https://github.com/octoverse-id/octonomy-js/issues/56))
- `RequestOptions.namespace` (`{ type, id }`, v2 only), sent as `X-Namespace-Type` and
  `X-Namespace-ID`, and `RequestOptions.requestId`, sent as `X-Request-ID`. There is no client-wide
  namespace.
- A params object on `get()` and `delete()` (`TagGetParams`, `TagDeleteParams`,
  `VocabularyGetParams`, `VocabularyDeleteParams`) with `applicationId`, sent as `application_id`;
  `includeGlobal` (v2 only, sent as `include_global`) on `get()` and `list()`; and `query` (sent as
  `q`) and `slug` on `vocabularies.list()`, which the server accepted but the SDK did not send.
- `OctonomyUsageError` (`reason`, `operation`, `fix`), the rejection for a call the SDK can tell is
  wrong, raised before anything is sent: request options inside params, a surplus positional
  argument, a key the method does not declare, a params or options slot that is not a plain object, a
  namespace or `includeGlobal` on a v1 client, a malformed namespace (padded, blank, non-ASCII, or
  the reserved type `global`), an unsafe `actorId` or `requestId` header value, an empty, `.` or `..`
  id or one containing `/` (the server decodes `%2F` into a path separator, so the request would reach
  another route; [#66](https://github.com/octoverse-id/octonomy-js/issues/66)) or a lone UTF-16
  surrogate (no URL can encode it; [#72](https://github.com/octoverse-id/octonomy-js/issues/72)), a
  missing required argument, and a body JSON cannot encode. The message never shows the token.
- `OctonomyConfig.allowBrowser`, and `reason` and `fix` on `OctonomyConfigError`.
- `docs/migration.md`, the before/after page for moving from 0.1.0.
- An agent-ready error contract ([#58](https://github.com/octoverse-id/octonomy-js/issues/58)).
  Every error carries `fix` (the message's closing `Fix:` sentence) and `docsUrl` (its entry in the
  new `docs/errors.md`). `ApiError`, `OctonomyTransportError` and `OctonomyMalformedResponseError`
  add `context` (a `RequestContext`: API version, method, path, query, namespace, SDK version,
  origin and the request id sent; never the token, headers or body), `sideEffects` (`none`,
  `complete` or `unknown`) and `retryable` (true only when resending unchanged is safe; the SDK still
  never retries). Messages read `[<code or reason>] <METHOD> <path>: <what>. <side effects> Fix:
  <fix>`, and a write whose side effects are unknown names the read to run before retrying.
- `ErrorCode` covers all 14 server codes. New classes: `FeatureDisabledError`
  (`namespaced_writes_disabled`, `namespace_api_disabled`), `UnsupportedApiVersionError`
  (`namespace_not_supported`), `AmbiguousResolutionError` (`ambiguous_resolution`), and
  `OctonomyWalkInterruptedError` for the `walk()` methods.
- `ApiError.serverMessage`, and `ApiError.requestId` falling back to the `X-Request-ID` response
  header. `OctonomyMalformedResponseError.reason`: `not_json` for a 2xx that is not JSON, `envelope`
  for one missing its envelope, `response_too_large`, `unexpected_status` for a 2xx the operation
  does not answer (a 202 to a read, say), and `unexpected_delete_response`.
- `OctonomyTransportError.reason` `redirect`, and `fetch_threw` for an injected `fetch` that throws
  something other than the platform's network `TypeError` or an `AbortError`: a defect in the
  wrapper, reported with `trace` (at most five stack frames, without the message).
- `isApiError(error, code)`, which narrows `error.code` to that code.
- `instanceof` checks a brand, so it holds across the ESM and CommonJS builds loaded in one process.
- `namespaceType` and `namespaceId` on `Tag` and `Vocabulary`: the namespace a resource belongs to on
  v2, both null for a resource outside a namespace and always null on v1.
  ([#60](https://github.com/octoverse-id/octonomy-js/issues/60))
- `OctonomyMalformedResponseError.reason` `decode`, for a 2xx whose model fails to decode (below).
- `tags.walk()` and `vocabularies.walk()`, which read every page of a list and yield one item at a
  time (`for await`), requesting the next page only when needed, so a `break` sends nothing more.
  Their params (`TagWalkParams`, `VocabularyWalkParams`) are the list's filters with `pageSize`
  (default 200, the server's maximum) and `startOffset` (`WalkOptions`) in place of `limit` and
  `offset`. A walk advances by the items received and never requests the `next` URL; a page served
  at another offset than requested rejects with `OctonomyMalformedResponseError` reason
  `offset_mismatch`; a later page's failure throws `OctonomyWalkInterruptedError`, whose
  `reachedOffset` resumes the walk as `startOffset`. An abort is never wrapped and stops the walk
  even between two items of a page already received.
  ([#62](https://github.com/octoverse-id/octonomy-js/issues/62))
- `docs/public-api.md`, the report of every exported declaration, which a test keeps current; and
  signature, scoped-call and model tables in `docs/api.md`, checked against the declarations.
- `docs/spec-divergences.md`, recording where the server 3.2.2 differs from its generated specs,
  and the vendored v2 spec `docs/openapi-v2.yaml` beside v1's, both byte-identical to server `v3.2.2`.
- Documentation and examples ([#80](https://github.com/octoverse-id/octonomy-js/issues/80)):
  - `docs/guide.md`, task walkthroughs: client setup, the signature rule, scoping by application and
    namespace, request correlation, partial updates, errors and retries, reconciling a write whose
    outcome is unknown, resuming a walk, deletes and replaces, receiving a webhook, running in tests,
    wrapping the injected `fetch`, and proxies.
  - A README that starts with what you need (Node.js 22, a server, a token and its tenant), a
    JavaScript quickstart with its expected output, a local-server walkthrough, a table of first-call
    failures, a runtime support matrix and a task index. Its links into the repository are absolute,
    since the npm package ships no `docs/`, and each release pins them to its tag.
  - An example per resource group in `examples/` (tags, aliases, assignments, audit logs, health),
    each importing the package by name; `make examples` runs each twice against a local Octonomy
    and fails when the outputs differ.
  - `make check` type-checks every snippet in the README and the guide against the built package
    and checks their links and anchors (`make check-docs`).
  - `docs/versioning.md` states which servers are verified (3.2.2, on both API versions) and which
    are only expected to work, the Node.js policy and the deprecation policy.
- Conformance checks ([#82](https://github.com/octoverse-id/octonomy-js/issues/82)):
  - Every octonomy-go behavior vector (78 response, 55 request) has a committed classification: the
    same outcome as Go's, stricter decoding that reaches Go's outcome once the sparse vector is
    filled from a capture, a divergence naming its plan decision, or an input this API cannot
    express (21 request vectors). Every other vector runs against the SDK on each surface it names,
    and its outcome is held to its row.
  - `smoke.yml` installs a release candidate (a publish run's checked tarball, or a version on npm)
    with `--ignore-scripts` outside the checkout, and runs the quickstart from the README it ships
    twice against Octonomy 3.2.2 with a read-only token. Its summary records the tag, commit, sha512
    and stage id.
  - CI runs `make check` on Node.js 22 and 24, installs the packed tarball on Node.js 22.0.0 and
    makes a request, and runs the guide's proxy recipe as written through a local forward proxy on
    Node.js 22.19.0 and 24 with a pinned undici.
  - A weekly contract-drift workflow checks the newest server release's specs, image and the
    vendored corpus, and files an issue when they drift; the job that can write never runs the
    server.
- Webhook signature verification ([#78](https://github.com/octoverse-id/octonomy-js/issues/78)):
  - `verifyWebhook({ secret, signatureHeader, rawBody })` resolves `true` only when
    `X-Octonomy-Signature` is exactly `sha256=` and the 64 hex digits (either case, surrounding
    spaces and tabs trimmed) of the HMAC-SHA256 of `rawBody`'s bytes under `secret`, compared in
    constant time through Web Crypto. A missing, malformed or wrong signature resolves `false`.
  - `verifyWebhookDetailed(...)` resolves `{ valid, reason }`, `reason` being `missing_header`,
    `bad_prefix`, `malformed_hex` or `mismatch` (null when valid).
  - `rawBody` is `string | ArrayBuffer | ArrayBufferView`; `signatureHeader` is
    `string | null | undefined`.
  - Both reject with `OctonomyUsageError` for an empty secret (`invalid_webhook_secret`), a `rawBody`
    that is neither bytes nor a string, or a transferred buffer (`invalid_webhook_body`), an input key
    or argument they do not take, or a runtime whose Web Crypto is missing or fails (`no_web_crypto`),
    never echoing the secret. The body's bytes are copied at the call.
  - Tested against octonomy-go's signature vectors, vendored and pinned. An empty body with its own
    correct digest verifies: the SDK checks the HMAC alone, as octonomy-php does.
  - `docs/guide.md` gives Express, Fastify and Web `Request` recipes, deduping on the signed `id`,
    rotation and a checklist for an unexpected `false`; `examples/webhook-receiver.ts` is a
    complete receiver.
- Health probes ([#76](https://github.com/octoverse-id/octonomy-js/issues/76)):
  - `client.health.live()` and `client.health.ready()` request `{baseUrl}/health/live` and
    `/health/ready`, outside `/api/{v}`, sending no `Authorization`, `X-Tenant-ID` or `X-Actor-ID`.
  - `OctonomyHealth`, built from `{ baseUrl, timeout?, fetch?, userAgent? }`, probes without
    holding a token, and may run where a browser `document` exists.
  - Both resolve to `HealthStatus { ok, status, httpStatus }`. A server that answers 503
    `unavailable` resolves `ok: false`; a 2xx without a usable `status` rejects as malformed; a 4xx
    or 5xx without one rejects with an `ApiError` whose `context.apiVersion` is null; a redirect or
    no answer rejects with `OctonomyTransportError`. A probe takes only `{ signal }`.
- Audit logs ([#74](https://github.com/octoverse-id/octonomy-js/issues/74)), with a token holding
  `audit:read`:
  - `client.auditLogs` (`AuditLogService`): `list()` and `walk()` read the server's record of each
    change to vocabularies, tags, aliases and assignments, newest first, filtered by `action`,
    `actorId`, `applicationId`, `entityType`, `entityId`, `tagId`, `resourceType`, `resourceId`
    and `operationId`. `tagId` and `operationId` must be UUIDs: on 3.2.2 any other value answers
    HTTP 500.
  - `tags.listAuditLogs()` / `walkAuditLogs()` and `resources.listAuditLogs()` /
    `walkAuditLogs()` read one tag's or one resource's history.
  - The `AuditLog` model. `action` (`AuditAction`) and `entityType` (`AuditEntityType`) are open:
    a value a newer server adds decodes as a string. The `actorId` filter matches the recorded
    actor; the `actorId` request option still sends `X-Actor-ID`, and a call may set both.
  - The `forbidden` Fix also names the other cause of a 403: a namespaced call needs a grant for
    that namespace and must name the granted `applicationId`.
- Resource tags ([#72](https://github.com/octoverse-id/octonomy-js/issues/72)):
  - `client.resources` (`ResourceService`): `listTags()` and `walkTags()` read the tags on one of
    your resources, each with its assignment (`ResourceTag`); `replaceTags()` sets them, in one
    application and the request's namespace, and resolves to `{ created, removed, tags }`. Naming
    no tags removes them all.
  - `tags.listResources()` and `tags.walkResources()` read the resources a tag is assigned to
    (`TagResource`).
- Tag assignments ([#70](https://github.com/octoverse-id/octonomy-js/issues/70)):
  - `client.assignments` (`AssignmentService`): `create()`, `remove()`, `bulkAssign()` and
    `bulkRemove()`.
  - `create()` names the tag by `tagId`, `aliasId` or `aliasSlug`, and resolves to
    `{ assignment, created }`: `created` is true on the server's 201 and false on its 200, when the
    tag was already on the resource. A create by `tagId` is idempotent, so its errors are
    `retryable` as a read's are; a create by alias is not, since the alias may be re-pointed between
    two attempts.
  - `remove()` deletes one assignment and resolves also when there was none to remove; the bulk
    writes resolve to their counts (`BulkAssignResult`, `BulkRemoveResult`).
- Tag aliases and slug resolution ([#68](https://github.com/octoverse-id/octonomy-js/issues/68)):
  - `client.aliases` (`TagAliasService`) creates, gets, lists, walks, updates and deactivates aliases.
  - `tags.listAliases()` and `tags.walkAliases()` read one tag's aliases.
  - `tags.resolve({ slug, ... })` returns a `TagResolution`, narrowed on `matchedType`: `"tag"`,
    or `"alias"` with the matched alias. A slug that matches nothing rejects with a
    `ValidationError` on `slug`, not a `NotFoundError`.
- `make quickstart` runs `examples/quickstart.ts` against a throwaway Octonomy 3.2.2 in Docker,
  booting one first if none is up; `make dev-server` boots one and prints its `OCTONOMY_*`
  variables, and `make dev-server-down` removes it. The quickstart can now run any number of times.
  An integration suite (`make harness-up`, `make test-integration`) checks tags and vocabularies
  against a real server in CI, and `make fixtures` captures the error responses the vendored corpus
  lacks into `test/fixtures-js/`. ([#66](https://github.com/octoverse-id/octonomy-js/issues/66))

### Changed
- The package also ships `NOTICE` and `CHANGELOG.md`, and declares no `prepublishOnly` script.
  ([#64](https://github.com/octoverse-id/octonomy-js/issues/64))
- `VERSION` is typed `string` instead of its literal value, so a release changes no declaration.
- **Breaking:** responses are decoded strictly. A 2xx whose model lacks a declared field or carries
  it with the wrong JSON type rejects with `OctonomyMalformedResponseError` reason `decode`, naming the
  field's path (`data[1].usage_count: expected a non-negative integer, got a string`); 0.1.0 filled
  in `""`, `0`, `false` or 1970-01-01. Timestamps must be RFC 3339 (microseconds are truncated to
  milliseconds), and pagination's `limit`, `offset` and `count` must be non-negative integers.
  Fields the SDK does not declare are still ignored. A write that fails to decode reports
  `sideEffects` `complete`. ([#60](https://github.com/octoverse-id/octonomy-js/issues/60))
- **Breaking:** `Tag.metadata`, `Vocabulary.metadata` and the `metadata` params are
  `Record<string, unknown>`, no longer `| null`: the server always sends an object and refuses
  `null`.
- **Breaking:** `tags.update()` and `vocabularies.update()` send `applicationId` as the
  `application_id` query parameter, which scopes the lookup as it does for `get()` and `delete()`. It
  used to go in the PATCH body, where any value other than the resource's own is answered with 409
  `scope_immutable`. `applicationId: null` on `update()` no longer compiles.
- **Breaking:** a list method that receives a 2xx without a well-formed `{data, pagination}` envelope
  now throws `OctonomyMalformedResponseError`. It used to resolve to an empty `Page`.
- **Breaking:** the client targets `/api/v2` by default. Set `apiVersion: "v1"` for a server older
  than 2.0.0. ([#56](https://github.com/octoverse-id/octonomy-js/issues/56))
- **Breaking:** every method follows one signature rule: path ids, then a params object, then
  `RequestOptions` last. `tags.get()`, `tags.delete()`, `vocabularies.get()` and
  `vocabularies.delete()` now take `(id, params?, options?)`, so their options move from the second
  argument to the third. The 0.1.0 form (`get(id, { signal })`) rejects with `OctonomyUsageError`
  reason `request_option_in_params` and sends nothing.
- **Breaking:** a params or options object holding a key the method does not declare rejects with
  `OctonomyUsageError` reason `unknown_key`. A model passed to `update()` compiles but is refused for
  its read-only keys.
- **Breaking:** the constructor throws `OctonomyConfigError` for an unknown config key (the retired
  `adapter` with reason `retired_key`, and a config-level `namespace`), a `tenantId`, `token`,
  `actorId` or `userAgent` that is not printable ASCII or has surrounding whitespace, a `baseUrl` with
  credentials, a query string, a fragment or a scheme other than http(s), an unknown `apiVersion`, and
  construction where a browser `document` exists unless `allowBrowser: true` is set. Its message
  reads `[reason] problem Fix: fix` and never shows the token or URL credentials.
- **Breaking:** an `ApiError`'s `message` is the SDK's (`[not_found] GET /api/v2/tags/x: HTTP 404:
  …`); the server's own text moved to `serverMessage`. `namespace_not_supported` and
  `ambiguous_resolution` no longer match `ValidationError`, and `namespaced_writes_disabled` no
  longer matches `ForbiddenError`: each has its own class (above). Every error class's constructor
  takes `(message, fields)`, `fields` holding the new required properties, and
  `ApiError.fromResponse` is removed. ([#58](https://github.com/octoverse-id/octonomy-js/issues/58))
- **Breaking:** the minimum supported Node version is now 22 (`engines.node: ">=22"`). Node 18
  and Node 20 have reached end-of-life (Node 20 on 2026-04-30), and the next majors of the test and
  build tools drop them. CI covers Node 22 and 24, and the bundle targets `node22`.
  ([#54](https://github.com/octoverse-id/octonomy-js/issues/54))
- **Breaking:** the transport uses the platform `fetch` instead of axios, so the package has no
  runtime dependencies. `OctonomyConfig.adapter` is removed; inject a `fetch` through the new
  `OctonomyConfig.fetch` instead.
- **Breaking:** `HTTP_PROXY` and `HTTPS_PROXY` are no longer applied automatically (axios read
  them; Node's global `fetch` does not). Inject undici's `fetch` with a `ProxyAgent`, as the guide's
  [proxy section](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#sending-requests-through-a-proxy)
  shows.
- **Breaking:** every request has a 30-second default timeout, covering the whole exchange including
  the response body (before, there was none). `timeout: 0` disables it, and a `timeout` that is not
  an integer from 0 to 2147483647 throws `OctonomyConfigError`.
- **Breaking:** `delete()` resolves only on 204 No Content. Any other 2xx (an HTML 200 from a proxy,
  say) rejects with `OctonomyMalformedResponseError` reason `unexpected_delete_response`, since the
  deactivation may not have happened. ([#58](https://github.com/octoverse-id/octonomy-js/issues/58))
- **Breaking:** `OctonomyTransportError` no longer carries the underlying error as `cause`, because
  that error could hold the request's `Authorization` header. It exposes `reason` (`network`,
  `timeout` or `aborted`) and `causeCode` (a recognized platform code such as `ECONNREFUSED`)
  instead. A call whose `signal` is already aborted rejects without sending.

[Unreleased]: https://github.com/octoverse-id/octonomy-js/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/octoverse-id/octonomy-js/compare/v1.0.0-rc.1...v1.0.0
[1.0.0-rc.1]: https://github.com/octoverse-id/octonomy-js/compare/v1.0.0-alpha.1...v1.0.0-rc.1
[1.0.0-alpha.1]: https://github.com/octoverse-id/octonomy-js/releases/tag/v1.0.0-alpha.1
