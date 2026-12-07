# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Security
- CI, `make install` and the documented setup install with `npm ci --ignore-scripts`, so no
  dependency lifecycle script runs in CI or on a maintainer's machine. CI actions are pinned by commit
  SHA, and the Dependabot auto-merge workflow is removed: a maintainer reviews and merges every dependency
  update. ([#52](https://github.com/octoverse-id/octonomy-js/issues/52))

### Fixed
- `create()`, `get()` and `update()` on `client.tags` and `client.vocabularies` returned a zero-valued
  model (every string `""`, `createdAt` at 1970-01-01) against a real server. The server wraps each
  single resource in `{"data": {...}}` and the SDK mapped the wrapper itself. They now return the
  resource under `data`. ([#49](https://github.com/octoverse-id/octonomy-js/issues/49))

### Added
- `FetchLike` and its request and response types: the structural `fetch` shape `OctonomyConfig.fetch`
  accepts. The global `fetch` and undici's `fetch` both fit it.
- `OctonomyMalformedResponseError` (with `statusCode` and `requestId`), thrown when a 2xx response is
  missing the envelope its endpoint guarantees, instead of returning an empty model or page.

### Changed
- **Breaking:** a list method that receives a 2xx without a well-formed `{data, pagination}` envelope
  now throws `OctonomyMalformedResponseError`. It used to resolve to an empty `Page`.
- **Breaking:** the minimum supported Node version is now 22 (`engines.node: ">=22"`). Node 18
  and Node 20 have reached end-of-life (Node 20 on 2026-04-30), and the next majors of the test and
  build tools drop them. CI covers Node 22 and 24, and the bundle targets `node22`.
  ([#54](https://github.com/octoverse-id/octonomy-js/issues/54))
- **Breaking:** the transport uses the platform `fetch` instead of axios, so the package has no
  runtime dependencies. `OctonomyConfig.adapter` is removed; inject a `fetch` through the new
  `OctonomyConfig.fetch` instead.
- **Breaking:** `HTTP_PROXY` and `HTTPS_PROXY` are no longer applied automatically (axios read
  them; Node's global `fetch` does not). Inject undici's `fetch` with a `ProxyAgent`, as the README's
  "Proxies" section shows.
- **Breaking:** every request has a 30-second default timeout, covering the whole exchange including
  the response body (before, there was none). `timeout: 0` disables it, and a `timeout` that is not
  an integer from 0 to 2147483647 throws `OctonomyConfigError`.
- **Breaking:** `OctonomyTransportError` no longer carries the underlying error as `cause`, because
  that error could hold the request's `Authorization` header. It exposes `reason` (`network`,
  `timeout` or `aborted`) and `causeCode` (a recognized platform code such as `ECONNREFUSED`)
  instead, and its constructor takes `(message, { reason, causeCode })`. A call whose `signal` is
  already aborted rejects without sending.

## [0.1.0] - 2026-06-09

Initial release of the Octonomy TypeScript SDK. Targets the stable Octonomy REST **v1** API
(server release `1.0.0`, served under `/api/v1`). axios is the only runtime dependency; published as
dual ESM + CJS with type declarations.

### Added
- Client foundation: `Octonomy` with config validation, an axios-backed transport that sets
  `Authorization`, `X-Tenant-ID`, optional `X-Actor-ID`, `Accept`, and `User-Agent`, an injectable
  axios `adapter`, and per-call `RequestOptions` (`actorId`, `signal`).
- Typed error classes: `ApiError` (with `statusCode`, `code`, `details`, `requestId`) and
  `NotFoundError`, `ConflictError`, `ValidationError`, `AuthenticationError`, `ForbiddenError`, plus
  `OctonomyError`, `OctonomyConfigError`, `OctonomyTransportError`, the `isApiError` guard, and
  `ErrorCode` constants — decoded from the `{error:{code,message,details,request_id}}` envelope.
- Pagination: generic `Page<T>` and `Pagination` parsed from the `{data, pagination}` envelope.
- `VocabularyService` (`client.vocabularies`): create, get, list, update, delete.
- `TagService` (`client.tags`): create, get, list (full filter set), update, delete.
- camelCase public types with per-resource mappers to/from the snake_case wire format; timestamps
  parsed to `Date`.
- Runnable `examples/quickstart.ts` and a vendored `docs/openapi.yaml` contract reference.

[Unreleased]: https://github.com/octoverse-id/octonomy-js/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/octoverse-id/octonomy-js/releases/tag/v0.1.0
