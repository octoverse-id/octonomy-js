# Architecture

`octonomy-js` is a thin, hand-written client for the Octonomy REST API (`/api/v2` by default, `/api/v1`
when pinned), built on the platform `fetch` with no runtime dependencies, and published as dual ESM +
CJS. The design goal is that an agent (or human) can add a new resource by copying an existing service
file and changing the types, the operation entries and the mapper.

## Layers

| File | Responsibility |
| ---- | -------------- |
| `src/index.ts` | The public surface — re-exports the client, types, and error classes. |
| `src/client.ts` | `Octonomy` class + `OctonomyConfig`; validates config (refusing with `OctonomyConfigError`) and wires services. |
| `src/config.ts` | The config checks `Octonomy` and `OctonomyHealth` share (`baseUrl`, `timeout`, `fetch`, `userAgent`) and the default timeout; `@internal`. |
| `src/webhook.ts` | `verifyWebhook` and `verifyWebhookDetailed`: the webhook signature check, through Web Crypto; it sends no request and touches no transport. |
| `src/health.ts` | `OctonomyHealth`, `HealthStatus` and the health probe entries: a client on its own transport with no API version and no credentials, which `Octonomy.health` also builds. |
| `src/request.ts` | The public per-call types: `RequestOptions` and `Namespace`. |
| `src/operation.ts` | The operation table's building blocks (`operation()`, `query()`/`body()` fields, the `one()`/`many()`/`none()` readers and the health probes' `probe()`) and `Caller`, which checks a call against its entry, builds the request and hands it to `Transport`; `@internal`. |
| `src/operations.ts` | `OPERATIONS`: every service's entries in one list, read by the docs and coverage tests; `@internal`. |
| `src/guards.ts` | The pre-send checks (header values, namespaces, path segments, `baseUrl`, JSON bodies), each describing a defect without echoing the value; `@internal`. |
| `src/transport.ts` | `Transport`: builds `/api/{apiVersion}` URLs (or server-root ones for the health probes), sets headers (none of the credentials on the health transport), runs each `fetch` and body read under one deadline (the client timeout or the caller's `signal`), refuses redirects, reads the body up to its cap and cancels any body it does not finish, maps status → error, and checks the success status and the response envelope in `one()` / `many()` / `none()`. |
| `src/fetch.ts` | `FetchLike` and its request/response types: the structural `fetch` shape the transport calls (the global `fetch` or an injected one). |
| `src/redact.ts` | The allowlists of platform error names and codes a transport error may copy from an underlying failure, and the token scrub every retained error string passes through; `@internal`. |
| `src/errors.ts` | `OctonomyError` base (brand-checked `instanceof`); `ApiError` and its subclasses; `OctonomyConfigError`, `OctonomyUsageError`, `OctonomyTransportError`, `OctonomyMalformedResponseError`, `OctonomyWalkInterruptedError`; `RequestContext`; `isApiError`; `ErrorCode`. |
| `src/error-table.ts` | The code table (class, Fix, retry policy, docs anchor per server code and SDK reason) and the builders that turn a failed request into its error; `docs/errors.md` is rendered from it; `@internal`. |
| `src/pagination.ts` | `Page<T>`, `Pagination`, `ListOptions`, `WalkOptions`, `decodePagination` (the strict pagination decoder) and `walkPages`, the one paging loop behind every `walk()`. |
| `src/decode.ts` | `Raw`, the per-field readers every `fromApi` uses (`string`, `nullableString`, `omittableString`, `namespace`, `bool`, `count`, `object`, `date`, `openEnum`), each throwing a `DecodeFailure` that names the field's path; the RFC 3339 timestamp parser; `OpenEnum<T>`; `@internal`. |
| `src/resources/*.ts` | One per resource: the model type, `*Params` input types, the `fromApi` mapper, the operation entries, and the `*Service` class. |
| `src/internal.ts` | `isRecord`, the plain-object check; `@internal`. |
| `src/version.ts` | The `VERSION` constant (User-Agent + version-check). |

## Request lifecycle

1. A service method (e.g. `client.tags.create`) passes its arguments and its operation entry to
   `Caller.call()`. The caller checks them before any I/O (surplus arguments, path segments, slot
   shapes, undeclared keys, the namespace and header values, a v1 client given v2-only inputs) and
   throws `OctonomyUsageError` on a defect. Otherwise it fills the path, maps each camelCase params key
   to its snake_case wire name in the query or the JSON body, turns `RequestOptions` into headers
   (`X-Actor-ID`, `X-Request-ID`, `X-Namespace-Type`/`X-Namespace-ID`), and calls the entry's reader:
   `transport.one()`, `many()` or `none()`, picked by the endpoint's response shape, with its
   `fromApi` mapper.
2. `Transport` builds `baseUrl + "/api/" + apiVersion + "/" + path` plus the query string (a health
   probe's entry is rooted at `baseUrl` itself), adds the auth/tenant headers (the health transport
   has none) (and `Content-Type: application/json` when there is a body), and calls `fetch`
   with `redirect: "manual"`. The fetch and the body read run as one task, raced against a deadline
   that the client timeout (default 30 s) or the caller's `signal` settles, so the call settles on time
   even when an injected `fetch` ignores `signal`. At the deadline the `AbortController` fires and the
   body reader is cancelled without waiting; a response that arrives later has its body cancelled, and
   a late rejection is swallowed. The timer and the listener are released in `finally`.
3. A 3xx throws `OctonomyTransportError` reason `redirect`, naming only the `Location`'s origin. The
   body is read up to 16 MiB for a 2xx (`response_too_large` beyond it) and 64 KiB for anything else
   (beyond it the error is mapped by status alone), and parsed as JSON when it parses. Every body not
   read to its end is cancelled in `finally`, so none holds a pooled connection. Memory grows with
   the requests in flight: each buffers at most one cap of body bytes, and decoding and parsing them
   briefly takes a few times more (one 16 MiB read peaked near 100 MiB of RSS; 100 concurrent ones
   near 1 GiB).
4. On a 2xx it checks the status against the operation's success list (`unexpected_status`
   otherwise; `none()` accepts only 204) and the envelope, and maps it: `one()` passes the object
   under `data` to `fromApi`, `many()` maps each `data` row and the `pagination` object into a
   `Page`, and `none()` returns nothing. A 2xx missing its envelope throws
   `OctonomyMalformedResponseError` rather than producing a zero-valued model. `fromApi` reads each
   declared field through a `Raw` reader, so a missing or mistyped field throws the same error with
   reason `decode` and the field's path (`data[1].usage_count`); fields it does not declare are
   ignored. On a non-2xx it throws
   the `ApiError` subclass the code table in `src/error-table.ts` names. A request with no usable
   response becomes `OctonomyTransportError` with `reason` `network`, `timeout`, `aborted`,
   `redirect` or `fetch_threw`; it copies only an allowlisted error name and code from the failure
   and never chains it, since the failure can hold the `Authorization` header. No transport method
   hands a service the raw body, so a service cannot skip the envelope check (#49).
5. A `walk()` goes through `Caller.walk()`, which copies the params and the namespace at the call and
   checks them on the first `next()`. `walkPages()` (`src/pagination.ts`) then requests one page at a
   time through the walk's entry, whose `pages()` reader is `many()` plus a check that the page sits
   at the offset asked for (`offset_mismatch` otherwise). It yields the items, checks the caller's
   `signal` before each one, advances by the items received, and stops at an empty page or a null
   `next`, which it never requests. A later page's failure other than an abort is wrapped in
   `OctonomyWalkInterruptedError` with the offset to resume from.

```
caller ─▶ service.method ─▶ Caller.call ─▶ Transport.one/many/none ─▶ fetch ─▶ Octonomy /api/v2
                              │                    │
                              └─ defect → throw OctonomyUsageError (nothing sent)
                                                   │
                                                   ├─ no response (network/timeout/abort), 3xx → throw OctonomyTransportError
                                                   ├─ 2xx, envelope ok → data → fromApi (→ Page for many)
                                                   ├─ 2xx, no envelope, a field that fails to decode, over 16 MiB, wrong status → throw OctonomyMalformedResponseError
                                                   └─ !2xx → throw ApiError subclass (statusCode, code, details, requestId)
```

## Conventions that keep it faithful

- **Contract reference:** `docs/openapi-v2.yaml` and `docs/openapi.yaml` are vendored byte for byte
  from server `v3.2.2`. Model fields mirror them. Where the server differs from its generated spec
  (the `{data}` and `{data, pagination}` envelopes, the bulk and health shapes, omitted null fields),
  the SDK follows the server and `docs/spec-divergences.md` records the difference.
  `test/spec-coverage.test.ts` checks every spec operation and input against `OPERATIONS`, that
  table and a shrinking pending list, and checks `docs/api.md` against `OPERATIONS`.
- **Tests replay the real server:** every 2xx reply comes from `test/corpus.ts`: a fixture captured
  from a running Octonomy (`test/fixtures/`), a behavior vector, a fixture with one recorded change,
  or a named malformed shape. The fake `fetch` refuses a hand-written 2xx. Every octonomy-go behavior
  vector has a committed classification (`test/behavior-vectors.table.ts`), and every one with a
  form in this API runs against the SDK and is held to it. `test/vendored.json` pins
  each vendored file by sha256, and `make verify-corpus` re-fetches them from upstream. See
  `test/fixtures/README.md`.
- **camelCase ↔ snake_case:** the public API is camelCase (idiomatic TS). Each operation entry's
  `fields` names every params key's wire name and whether it goes in the query or the body
  (`undefined` keys are skipped, booleans and numbers stringify in the query), and each resource's
  `fromApi` maps the wire model back. Timestamps parse to `Date`.
- **Typed errors:** callers branch with `instanceof` or `isApiError`; the SDK never returns error
  codes. `noUncheckedIndexedAccess` + `unknown`-first parsing keep hydration total.
- **No hidden behavior:** the client never retries or logs. Logging, tracing, retries and proxies
  are supplied by injecting a `fetch` (`OctonomyConfig.fetch`).

## Multi-tenancy

Every request is scoped to one tenant via `X-Tenant-ID` (`tenantId`, required). Tags and vocabularies
may be shared (`applicationId === null`) or application-specific; assignments always carry an
`applicationId`. The SDK passes these through faithfully — the server enforces isolation.

On the v2 API a request can also be scoped to a namespace inside the tenant, sent as the
`X-Namespace-Type` / `X-Namespace-ID` pair from `RequestOptions.namespace`. There is no client-wide
namespace: a call that forgot it would read or write the tenant-wide data, so each call names its own.
A v1 client refuses a namespace (and `includeGlobal`) rather than send headers an older server ignores.
The guide's [scoping section](guide.md#scoping-applications-and-namespaces) shows where each
combination of application and namespace reads and writes.

## Docs and examples

The docs are tested like code. `scripts/check-docs.ts` (`make check-docs`, part of `make check` and
CI) type-checks every `ts` and `js` block in `README.md` and `docs/guide.md` against the built
package, with `docs/snippet-prelude.d.ts` declaring the values snippets assume (`client`, `tagId`, …);
a block preceded by `<!-- docs-check: skip (<reason>) -->` is left out, for one that needs a package
this repository does not install. It also checks that each link to a repository file and anchor
resolves, and that the README's links are absolute GitHub URLs, since npm shows the README without
`docs/`. They name `main` between releases; a release PR pins them to its tag, and
`scripts/version-check.sh` fails a release whose README names anything else.

Each example in `examples/` imports `@octoverse-id/octonomy`, never `../src`: `examples/tsconfig.json`
clears the root `paths` mapping, so they resolve the package's own `exports` and run against `dist/`,
as a user's code would. `make examples` (`scripts/run-examples.sh`) runs each one twice against the
local dev server and fails when the two outputs differ, so an example finds what an earlier run made
instead of failing on a conflict. The root `tsconfig.json` and `vitest.config.ts` map the package name
to `src/index.ts`, so the tests that import an example type-check and run against the source.

## Extending the client

To add a resource, follow `src/resources/tags.ts`:

1. Read the matching schema(s) in `docs/openapi-v2.yaml` and the rows of
   `docs/spec-divergences.md` that name the endpoint.
2. Add the model interface, `*Params` types, the `fromApi` mapper, an operation entry per endpoint
   (listed in `src/operations.ts`) plus a walk entry beside each list, and a `*Service` class whose
   methods call `Caller.call()` (`Caller.walk()` for a walk).
3. Wire a property onto `Octonomy` and re-export from `src/index.ts`; remove the endpoints from
   `PENDING` in `test/spec-coverage.test.ts`.
4. Add `makeClient`-based Vitest tests that replay captured fixtures, and integration tests in
   `test/integration/` that run against the harness in a namespace of their own.
5. Regenerate `docs/public-api.md`, update `docs/api.md`'s tables, add a walkthrough to
   `docs/guide.md` and an example to `examples/` where the resource needs one, and add a CHANGELOG
   entry. `make check` type-checks the new snippets; `make examples` runs the example twice.

See [roadmap.md](roadmap.md) for what comes next.
