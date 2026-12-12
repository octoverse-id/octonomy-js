# Octonomy TypeScript SDK — Agent Instructions

`octonomy-js` (npm: `@octoverse-id/octonomy`) is the official TypeScript client SDK for
[Octonomy](https://github.com/octoverse-id/octonomy), a multi-tenant, multi-application tag management /
taxonomy service. The SDK is a hand-written client with no runtime dependencies, built on the platform `fetch`, for
the stable REST **v1** API
(`/api/v1`), published as dual ESM + CJS.

## Product Rules

These mirror server semantics the client must respect — business rules live on the server; the SDK
stays a faithful, ergonomic client.

- The SDK adds ergonomics, not behavior. Do not encode server-side validation or invariants here.
  The one named exception is the pre-send refusals in `src/guards.ts`, each of which stops a request
  that would silently differ from the call: a namespace or `includeGlobal` on a v1 client (a server
  older than 2.0.0 ignores namespace headers, so a namespaced write would land tenant-wide); a
  malformed namespace part or an unsafe header value (`fetch` strips padding and cannot encode
  non-Latin-1, so the value sent would differ, or `fetch` would fail with an untyped error); an empty,
  `.` or `..` path segment, or one containing `/` (the URL parser collapses dot segments and the
  server decodes `%2F` into a separator, either way sending credentials to another endpoint) or a
  lone UTF-16 surrogate (`encodeURIComponent` would throw an untyped error); a surplus positional
  argument or an undeclared params or options key (a misplaced
  `namespace` would send an unscoped request); a `baseUrl` with userinfo, a query or a fragment; a
  browser runtime (the bearer token would ship to end users). They throw `OctonomyUsageError` or
  `OctonomyConfigError` before any I/O and never echo the token or URL userinfo. Add a refusal only
  with a named harm of this kind. `verifyWebhook`'s refusals (an empty secret, which anyone could
  sign with; a `rawBody` that is not the bytes received, which could never verify) are the same kind,
  and never echo the secret.
- Every request is tenant-scoped via the `X-Tenant-ID` header; `tenantId` is required config. The
  one exception is the health probes (`health.live()`, `health.ready()`, `OctonomyHealth`): they go
  to `{baseUrl}/health/*`, outside `/api/{v}`, with no `Authorization`, `X-Tenant-ID` or
  `X-Actor-ID`, on a transport that holds no token.
- `applicationId` is optional on tags and vocabularies (`null` = shared across the tenant) and is
  required for assignments.
- Tag deletion is **deactivation** on the server, not a hard delete. `delete()` methods call HTTP
  `DELETE` and must document the deactivation semantics rather than implying data loss.
- Tag aliases are alternate identifiers that resolve to canonical tags and follow tenant/application
  compatibility rules.
- Keep the SDK faithful to the vendored specs, `docs/openapi-v2.yaml` (v2) and `docs/openapi.yaml`
  (v1), byte-identical to the server release `test/vendored.json` names; never edit them. Where the
  live server diverges from a spec (the `{data}` / `{data, pagination}` envelopes, say), trust the
  server's real behavior and add a row to `docs/spec-divergences.md` citing the server code and a
  fixture. `test/spec-coverage.test.ts` fails on a spec operation that is neither an entry nor in its
  `PENDING` list, and on a spec input that is neither an entry field nor a divergence row.

## API Client Rules

- One file per resource service (`src/resources/<name>.ts`), reached from a property on `Octonomy`.
  The health probes are the exception: `OctonomyHealth` in `src/health.ts`, also reached as
  `Octonomy.health`, on its own credential-free transport.
- `verifyWebhook` and `verifyWebhookDetailed` (`src/webhook.ts`) are the public functions outside the
  operation table: they send no request. They verify the HMAC alone, as the server signs it (an empty
  body with its own digest verifies), resolve `false` for anything a signature can get wrong, and
  reject only when not handed what they need (an empty secret, a `rawBody` that is neither bytes nor
  a string). `test/webhook.test.ts` classifies every vendored signature vector; a new vector needs a
  row there.
- Every method follows one signature rule: path segments positional, in path order; every other
  query or body input in one params object; `options?: RequestOptions` always last (on the health
  probes `HealthRequestOptions`, which is `{ signal }` alone: they send no namespace, actor or
  request id); a params slot
  only when the operation has query or body inputs. All return `Promise`, except the walks (`walk()`,
  `tags.walkAliases()`, `tags.walkResources()`, `tags.walkAuditLogs()`, `resources.walkTags()`,
  `resources.walkAuditLogs()`), each of which returns an `AsyncIterableIterator` over every page of
  its list.
- Every method is one entry in its service's operation table (`TAG_OPERATIONS`, …, aggregated in
  `src/operations.ts`), built with `operation()` from `src/operation.ts`, and delegates to
  `Caller.call()` (or `Caller.walk()` for a walk), which runs every pre-send check from the entry
  alone. A walk's entry maps `pageSize` to `limit` and `startOffset` to `offset`, reads its pages
  with `pages()`, and is paged by the one generic `walkPages()` in `src/pagination.ts`. Each params key is declared
  in the entry's `fields` with its wire name and location (`query("application_id")`,
  `body("parent_id")`); the `Fields<P>` type fails to compile when a key is missing.
- Services read a 2xx only through `Transport.one()` (single resource, unwraps `{data: {...}}`),
  `many()` (lists, `{data, pagination}` → `Page<T>`) or `none()` (204); the health probes read the
  bare `{status}` through `probe()`, the one reader without an envelope, which also answers a
  non-2xx that carries a `status`. None of them returns a raw body; a 2xx missing its envelope
  throws `OctonomyMalformedResponseError`. Never add a method that
  hands a service the raw body. `one()` also hands its decoder the status, so an operation with two
  success statuses reports which it got (`assignments.create`: `created` is true on 201, false on
  200); a 2xx outside an entry's `success` list is `unexpected_status`, except on a health probe,
  where any 2xx carrying a `status` is ok (CEO-SR10).
- An entry's `idempotent` is true for a read; a predicate on the params decides it per call where
  resending depends on the input (`assignments.create` is idempotent only when it names `tagId`).
  It sets whether an error is `retryable`, so never mark a write idempotent without that reason.
- Every request goes through `Transport`, which owns the timeout (default 30 s, covering the body),
  the caller's `signal` and the redaction rule: an `OctonomyTransportError` never chains the
  underlying error, which can hold the `Authorization` header, and copies only an allowlisted error
  name and code (`src/redact.ts`). Listeners and timers are released in `finally`. It never follows
  a redirect, reads a 2xx body up to 16 MiB and any other body up to 64 KiB, and cancels every body
  it does not read to its end; the deadline settles the call even if `fetch` ignores `signal`.
- Non-2xx responses reject with a typed error extending `ApiError` (`NotFoundError`, `ConflictError`,
  `ValidationError`, `AuthenticationError`, `ForbiddenError`, `FeatureDisabledError`,
  `UnsupportedApiVersionError`, `AmbiguousResolutionError`); callers use `instanceof` or
  `isApiError(error, code?)`. The SDK never returns error codes.
- Every error is built from the code table in `src/error-table.ts`, which gives each server code and
  SDK reason its class, Fix, retry policy and `docs/errors.md` anchor. A new code or reason is a new
  table row; re-render `docs/errors.md` with `npx vitest run test/errors.test.ts -u`. Errors from a
  request carry `context`, `sideEffects` and `retryable`; every retained string passes through the
  token scrub in `src/redact.ts`. Error classes carry a `Symbol.for` brand (set with `mark`/`own` in
  `src/errors.ts`), so a new class needs both.
- Public types are **camelCase**. Inputs reach the snake_case wire format through the operation
  entry's `fields`, which skip `undefined` keys so PATCH sends only what's set; each resource's
  `fromApi` maps responses back, reading every declared field through the `Raw` readers in
  `src/decode.ts`. A missing or mistyped field rejects with `OctonomyMalformedResponseError` reason
  `decode` naming its path; an undeclared field is ignored. Never default a missing field. Response
  timestamps are parsed to `Date`. An informational enum is an `OpenEnum<T>`, so a new server value
  decodes as a string.
- No new public export without a doc comment and tests. `docs/public-api.md` is the report of
  every exported declaration; `test/api-report.test.ts` fails when the surface changes until you
  regenerate it (`npx vitest run test/api-report.test.ts -u`), so review its diff as part of the
  change. The same test checks `docs/api.md`'s signature and model tables against the
  declarations.

## TypeScript Conventions

- `strict` TypeScript with `noUncheckedIndexedAccess`; **no `any`** (Biome enforces). Prefer `unknown`
  + narrowing (see `src/internal.ts`).
- Named exports only; the public surface is re-exported from `src/index.ts`.
- There are **no runtime dependencies**: the transport uses the platform `fetch` (Node ≥22), and a
  caller can inject another through `OctonomyConfig.fetch` (typed by the structural `FetchLike`). Add
  a runtime dependency only after review. Dev tools (typescript, tsup, vitest, @biomejs/biome) are
  devDependencies.
- Keep the tree Biome-clean (lint + format) and type-clean (`tsc --noEmit`).
- The library throws typed errors; it never logs or calls `process.exit`.
- When changing a non-obvious mapping or semantic, add a comment explaining why.

## Testing Expectations

- Vitest with a fake `fetch` (see `test/helpers.ts` → `makeClient` / `fakeFetch`), which answers from a
  queue and fails on any request beyond it. Assert the request method,
  path, auth headers (`Authorization`, `X-Tenant-ID`), query params, and JSON body; assert the decoded
  model / `Page` on the response side.
- Every 2xx reply comes from `test/corpus.ts`: `replay(fixture(name))` (captured from a real
  server), `vector(name)` (octonomy-go's behavior vectors), `completed(name, model, page?)` (a
  sparse success vector filled from a capture), `mutated(fixture, change)` (one recorded change, for
  decoder tests) or `malformed(label, ...)` (a named shape no conforming server sends).
  The fake `fetch` refuses any other 2xx, so never hand-write a success body. Check a request against
  its capture with `expectCapturedRequest()`. See `test/fixtures/README.md`.
- `test/behavior-vectors.test.ts` runs every octonomy-go behavior vector and holds the outcome to its
  row in `test/behavior-vectors.table.ts` (adopt, strict, diverge with the plan decision, or n/a). A
  new vendored vector needs a row; never mark a divergence adopt.
- Never edit a vendored file (`test/fixtures/`, `test/vectors/`, the specs): `test/corpus.test.ts`
  pins each to its sha256 in `test/vendored.json`, and `make verify-corpus` re-fetches each from its
  upstream commit.
- Test platform behavior (sockets, a body that stalls, a closed port) against a local
  `http.createServer` on `127.0.0.1:0`, and timeouts with Vitest fake timers.
- A resource also gets integration tests in `test/integration/`, run against a real Octonomy by
  `make harness-up && make test-integration` (skipped without a harness). They read the corpus the
  harness seeds with exact counts, so a test that writes does it in a namespace of its own
  (`freshNamespace()`). A response the vendored corpus lacks is captured, never written: add it to
  `scripts/capture-fixtures.ts` (raw `fetch`, never the SDK), run `make fixtures`, and replay it as
  `fixture("js/<name>")`. `test/fixtures-js/` is regenerated, never edited; `test/corpus.test.ts`
  pins it to its manifest.
- Cover success paths, the `{data, pagination}` list envelope + camelCase mapping, and error→class
  mapping (404 → `NotFoundError`, 409 → `ConflictError`, 400 → `ValidationError`).

## Local Development

- Run `make check` before pushing and `make release-check` before a release. A change to what the
  package ships, to `publish.yml` or to a release script also runs `make package-check`,
  `make release-tooling-check`, `make actionlint` and `make shellcheck`; each release script's documented exit codes
  are tested in `scripts/release-tooling-test.sh`. A change to the README quickstart, the guide's
  proxy recipe or the engines floor also runs `make smoke`, `make proxy-check` or `make floor-check`.
- Keep the README quickstart, `examples/quickstart.ts`, and `package.json`/`Makefile` scripts current
  with the public API. Each topic has one home: the README links to `docs/guide.md` for walkthroughs
  and to `docs/api.md` for reference. `make check` type-checks every `ts`/`js` block in the README and
  the guide against the built package and checks their links (`scripts/check-docs.ts`); mark a block
  that needs an uninstalled package with `<!-- docs-check: skip (<reason>) -->`. The README's links
  into the repository are absolute, because npm shows it without `docs/`: `blob/main/` between
  releases, and a release PR pins them to `blob/v<version>/` (`make version-check` enforces it).
- Examples import `@octoverse-id/octonomy`, never `../src`, and find what an earlier run made rather
  than re-create it: `make examples` runs each twice against the dev server and fails when the outputs
  differ.
- To target a new server release, vendor both specs from its tag and the fixtures octonomy-php
  captured from it, update `test/vendored.json` (repository, commit, upstream path, sha256 per file)
  and run `make verify-corpus`. Record the release in `docs/versioning.md` and review
  `docs/spec-divergences.md` against it.

## Development Pipeline

- Branch names must follow Conventional Branch naming from
  https://conventional-branch.github.io/.
- Use `<type>/<description>` with lowercase alphanumerics, hyphens, and dots only where valid.
- Allowed branch types are `feature`, `feat`, `bugfix`, `fix`, `hotfix`, `release`, and `chore`.
- Example branch names: `feature/tag-assignments`, `fix/pagination-decode`, `chore/update-agent-rules`.
- When the user explicitly asks to implement an approved development plan, such as
  `PLEASE IMPLEMENT THIS PLAN`, create a GitHub issue before creating the development branch.
- If the user provides an existing issue number, use that issue instead of creating a duplicate.
- New plan-tracking issues must include the plan summary, key implementation tasks, and acceptance
  checks.
- If GitHub issue creation fails, stop and report the blocker instead of implementing untracked work.
- Planned-development branches must include the issue number using
  `<type>/<issue-number>-<short-description>`, for example `feature/12-tag-assignments`.
- PR bodies for planned development must include `Closes #<issue-number>` and summarize how the
  implementation maps back to the approved plan.
- Releases follow Semantic Versioning: cut them with the runbook in `docs/release.md` and the policy
  in `docs/versioning.md`. The SDK version lives in `package.json` (and mirrored in `src/version.ts`)
  and is released by a git tag `vX.Y.Z`, `vX.Y.Z-alpha.N` or `vX.Y.Z-rc.N` on the release PR's merge
  commit; `publish.yml` stages the checked tarball on npm, and the owner approves it with npm 2FA.
  Never run `npm publish` by hand. Version bumps and tags happen only in a dedicated
  `release/<version>` PR, never in feature or fix PRs.
- The `code-review/` directory is reserved for local code review pipeline artifacts.
- Review agents must write findings to `code-review/findings.md`.
- Patch agents must read `code-review/findings.md`, apply valid fixes, and write the patch summary to
  `code-review/patches.md`.
- Agents must never stage or commit `code-review/findings.md`, `code-review/patches.md`, or any other
  generated review artifact.
- After creating a PR, remove all local files under `code-review/` except the tracked
  `code-review/.gitkeep` placeholder.

## Web Browsing

- Use the `/browse` skill from gstack for all web browsing.
- Do not use `mcp__claude-in-chrome__*` tools.
