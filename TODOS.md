# TODOS

Deferred work from the full-API and npm-publish plan review (2026-12-07). IDs match the plan's TODO-1..TODO-12.

## Server contract

### TODO-4: Shared contract corpus owned by the server repo

**What:** Move the captured fixtures, behavior vectors and webhook vectors into a corpus that the server repo owns and every SDK pins. Fix the server specs so they describe the `{data}` / `{data, pagination}` envelopes and the bulk, DELETE-body and health shapes.

**Why:** Each SDK currently vendors another SDK's captures (this one vendors octonomy-php's), and the specs omit shapes every client depends on. Drift is found late and fixed three times.

**Context:** This SDK vendors octonomy-php's `resources/fixtures` with a manifest and `make verify-corpus`, and ports octonomy-go's `behavior_vectors.json`. The weekly drift workflow diffs the newest server specs. A server-owned corpus would replace all three sources with one pinned artifact. The work lives mostly in the server repo. Raised from P3 to P2 by the CEO review's dual voices.

**Effort:** L
**Priority:** P2
**Depends on:** Server repo agreement on the corpus layout

### TODO-7: Server-side timestamped webhook signatures

**What:** Have the server sign a timestamp with the body (Stripe-style `t=…,v1=…`), and give `verifyWebhook` an optional tolerance so receivers can reject replays.

**Why:** Today the signature covers the body only, so a captured delivery can be replayed indefinitely. Receivers can only dedupe on the signed body's `id`.

**Context:** The webhook docs tell receivers to dedupe on the signed `id` (the `X-Octonomy-Event-ID` header is not covered by the signature). Server signing is in `dispatch.py`. The SDK change is additive: an optional `toleranceSeconds` and a new `verifyWebhookDetailed` reason.

**Effort:** M
**Priority:** P2
**Depends on:** A server release that sends the timestamped header

### TODO-12: Verify the SDK against the oldest claimed servers

**What:** Run the integration suite against the latest 1.x server (v1 API) and server 2.0.0 (v1 and v2) and record the results in `docs/versioning.md`.

**Why:** Every captured fixture comes from server 3.2.2. Strict decoding may reject a field an older server omits, so the compatibility claim is narrowed to 3.2.2 until this runs.

**Context:** `docs/versioning.md` says v1 is verified only on server 3.2.2's v1 API, and that a decode failure on an older server is a bug to report (ENG-13). The PR 8 harness accepts a server image tag. The work is to pin older images and add a manual or scheduled job.

**Effort:** M
**Priority:** P2
**Depends on:** PR 8 (integration harness)

## SDK

### TODO-1: Consumer test kit

**What:** Add a `@octoverse-id/octonomy/testing` subpath with a fake transport that replays captured fixtures, matching octonomy-php's FixtureClient.

**Why:** Applications that use the SDK have to hand-roll fakes of a typed client, which drift from real server responses.

**Context:** This adds a new public subpath, so it is not needed for API parity. The repo's own branded fake `fetch` and fixture replay helpers (`test/helpers.ts`) are the starting point.

**Effort:** M
**Priority:** P3
**Depends on:** 1.0.0 released

### TODO-2: Opt-in retries with backoff for idempotent requests

**What:** Add an opt-in retry policy (attempts, backoff, jitter) for GETs and other idempotent operations.

**Why:** Callers currently wrap the injected `fetch` to retry transient failures.

**Context:** The server has no 429 or rate-limit code, and retrying non-idempotent writes risks double writes. The error table already carries a per-operation `retryable` flag and `sideEffects`, which a policy would read. The guide's `fetch`-wrapping example retries only GETs and `assignments.create`.

**Effort:** M
**Priority:** P3
**Depends on:** None

### TODO-5: Typed webhook event payloads and handler

**What:** Add typed event payloads and a dispatching handler, matching octonomy-go's `webhook/events.go` and `handler.go`.

**Why:** Receivers currently get an untyped parsed body after `verifyWebhook`.

**Context:** Carried from the plan's out-of-scope list. Webhook verification (signature, raw-body types, detailed reasons) ships in 1.0.0. Event typing needs the server's event catalog.

**Effort:** M
**Priority:** P3
**Depends on:** None

### TODO-6: Tag-tree helper

**What:** Add a helper that builds a parent/child tree from a flat tag list, like octonomy-go's `BuildTagTree`.

**Why:** Every consumer that renders hierarchy rebuilds the same tree.

**Context:** Carried from the plan's out-of-scope list. Pure function over `Tag[]`, so it needs no transport work.

**Effort:** S
**Priority:** P3
**Depends on:** None

### TODO-8: Namespace-bound client view

**What:** Add `client.withNamespace(ns)`, returning a view that sends one namespace on every call.

**Why:** Callers that work in one namespace currently repeat `{ namespace }` in every `options` argument.

**Context:** 1.0.0 sets namespaces per request only, with no client-wide default (CEO-V13, taste d10). The view is additive and breaks nothing.

**Effort:** S
**Priority:** P3
**Depends on:** None

### TODO-10: Generic `client.request()` escape hatch

**What:** Add `client.request({ method, path, query, body }, options)` returning envelope-checked `data: unknown`.

**Why:** Gives callers a way to reach endpoints the SDK has not wrapped yet without dropping to raw `fetch` and losing auth, scoping and error mapping.

**Context:** Raised in the CEO review (CEO-V19). It must keep the transport's refusals, error mapping and body handling. It must never return a raw body (AGENTS.md).

**Effort:** S
**Priority:** P3
**Depends on:** None

## Infrastructure

### TODO-3: Edge-runtime smoke CI

**What:** Add CI smoke runs on Bun, Deno and Cloudflare Workers.

**Why:** The `fetch` transport should work on edge runtimes, but only Node is tested.

**Context:** The zero-dependency `fetch` transport (PR 1a) makes this possible. It needs new CI infrastructure, so it is deferred.

**Effort:** S
**Priority:** P3
**Depends on:** PR 1a

### TODO-9: Align octoreview-js's transport with this SDK's

**What:** Bring octoreview-js's transport in line with this one (fetch, timeout, redaction), or record why the two differ.

**Why:** Two Octoverse JS SDKs with different transport behavior confuse users and double the maintenance.

**Context:** Raised in the CEO review (CEO-V19, taste d11). The work lives in the octoreview repo.

**Effort:** M
**Priority:** P3
**Depends on:** 1.0.0 released

### TODO-11: Dev server as an `npx` bin

**What:** Ship the local dev server as `npx octonomy-dev-server run <script>`, either as a separate `@octoverse-id/octonomy-dev-server` package or as a `bin` in this one.

**Why:** An npm-only evaluator without credentials still has to clone the repo to get a local server.

**Context:** It would match octonomy-php and makes a sub-2-minute first call reachable. It wraps the same harness as DX-1. A `bin` in this package would change the exact tarball contract (CEO-SR6) and put executable shell in the published package after the 2026-11-11 incident, so it needs its own package-check rules.

**Effort:** S
**Priority:** P3
**Depends on:** PR 8 (integration harness) and DX-1

## Completed
