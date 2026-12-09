# Octonomy TypeScript SDK

[![CI](https://github.com/octoverse-id/octonomy-js/actions/workflows/ci.yml/badge.svg)](https://github.com/octoverse-id/octonomy-js/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@octoverse-id/octonomy.svg)](https://www.npmjs.com/package/@octoverse-id/octonomy)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

The official TypeScript client for [Octonomy](https://github.com/octoverse-id/octonomy) — a
multi-tenant, multi-application tag management and taxonomy service. A hand-written client
for the REST API (**v2** by default, **v1** for servers older than 2.0.0) with no runtime dependencies
(it uses the platform `fetch`), shipped as dual ESM + CJS with full type declarations.

> **Status:** pre-release. Every REST operation of Octonomy server 3.2.2 is implemented: vocabularies,
> tags, aliases, assignments, resource tags, audit logs and the health probes, plus webhook signature
> verification. What comes next is in [`docs/roadmap.md`](docs/roadmap.md).

## Install

```bash
npm install @octoverse-id/octonomy
```

Requires Node.js 22 or later. Works in both ESM (`import`) and CommonJS (`require`).

## Quickstart

```ts
import { Octonomy, ConflictError } from "@octoverse-id/octonomy";

const client = new Octonomy({
  baseUrl: "https://octonomy.example.com", // SDK appends /api/v2
  token: "svc_live_...",                   // Authorization: Bearer
  tenantId: "acme",                        // X-Tenant-ID
});

try {
  const tag = await client.tags.create({ name: "Featured", slug: "featured", type: "label" });
  console.log("created tag", tag.id);
} catch (error) {
  if (error instanceof ConflictError) {
    console.log("a tag with this (type, slug) already exists");
  } else {
    throw error;
  }
}
```

A complete, runnable program lives in [`examples/quickstart.ts`](examples/quickstart.ts). With Docker,
`make quickstart` runs it against a throwaway local Octonomy (see
[`docs/development.md`](docs/development.md#a-real-octonomy-in-docker)).

## Authentication and tenant scope

Every request carries credentials from the constructor config:

| Header | Source | Purpose |
| ------ | ------ | ------- |
| `Authorization: Bearer <token>` | `token` | Service token (scopes: `tags:read`, `tags:write`, `audit:read`) |
| `X-Tenant-ID` | `tenantId` | Scopes every request to one tenant |
| `X-Actor-ID` *(optional)* | `actorId` or per-call `{ actorId }` | Attributes mutations in the audit log |
| `X-Namespace-Type`, `X-Namespace-ID` *(optional, v2)* | per-call `{ namespace }` | Scopes one request to a namespace in the tenant |
| `X-Request-ID` *(optional)* | per-call `{ requestId }` | Correlates the call with server logs |

Keep the token in server-side configuration. The client refuses to start where a browser `document`
exists, since a browser would ship the token to every end user; a jsdom or happy-dom test suite should
run SDK tests in the `node` environment, or set `allowBrowser: true` in tests only.

```ts
await client.tags.update(id, { isActive: false }, { actorId: "svc-catalog" });
```

You can also pass:

- `apiVersion`: `"v2"` (the default, for servers 2.0.0 and later) or `"v1"` for an older server.
- `timeout`: milliseconds allowed for each request, including reading the response body. The default
  is 30000; `0` disables it. For a shorter deadline on one call, pass `{ signal }` in its options.
- `userAgent`: replaces the default `octonomy-js/<version>`.
- `fetch`: the `fetch` used for every request, to log, trace or proxy requests. It defaults to the
  global `fetch`.

## Calling methods

Every method takes its path ids first, then one params object for its query or body inputs, then the
request options last:

```ts
const scoped = { namespace: { type: "merchant", id: "store-42" } };

await client.tags.get(tagId, { applicationId: "storefront" }, scoped);
await client.tags.list({ type: "label", includeGlobal: true }, scoped);
await client.tags.update(tagId, { applicationId: "storefront", isActive: false }, {
  ...scoped,
  actorId: "svc-catalog",
});
await client.tags.delete(tagId, { applicationId: "storefront" }, scoped); // deactivates the tag
```

A namespace is set per call; there is no client-wide default, so a call that leaves it out reads or
writes the tenant-wide data. A call the SDK can tell is wrong rejects with `OctonomyUsageError` before
anything is sent: request options inside the params object (the audit-log lists' `actorId` is a
filter there, not the option), an extra argument (such as
`tags.delete(id, {}, {}, scoped)`, whose options sit one position too late), a key the method does not
accept, a namespace or `includeGlobal` on a v1 client, a malformed namespace, or an id of `""`, `.` or
`..`. Its `reason` names the defect and its `fix` says what to change.

## Proxies

Node's global `fetch` does not read `HTTP_PROXY` or `HTTPS_PROXY` on its own. To send requests through
a proxy, inject the `undici` package's `fetch` with its `ProxyAgent`, so both come from one package:

```bash
npm install undici@8   # undici 8 needs Node.js 22.19.0 or later
```

```ts
import { Octonomy } from "@octoverse-id/octonomy";
import { ProxyAgent, fetch as undiciFetch } from "undici";

const dispatcher = new ProxyAgent("http://proxy.internal:3128");

const client = new Octonomy({
  baseUrl: "https://octonomy.example.com",
  token: "svc_live_...",
  tenantId: "acme",
  fetch: (url, init) => undiciFetch(url, { ...init, dispatcher }),
});
```

Node.js 22.21+ and 24.5+ also accept `node --use-env-proxy`, which makes the global `fetch` apply
those variables. The SDK works with it but does not rely on it: earlier 22.x and 24.x releases lack
the flag.

## Errors

Every error extends `OctonomyError` and carries `fix`, the corrective action (also the message's
closing `Fix:` sentence), and `docsUrl`, its entry in [`docs/errors.md`](docs/errors.md). Errors from a
request also carry:

- `sideEffects`: `"none"` (nothing changed on the server), `"complete"` (the write was applied but
  its response could not be decoded) or `"unknown"` (the write may have been applied: the message
  names the read to run before retrying);
- `retryable`: true only when resending the request unchanged is safe. The SDK never retries on its
  own;
- `context`: the request's method, path, query, namespace and origin, never the token, headers or
  body.

Non-2xx responses reject with a typed subclass of `ApiError`, exposing `statusCode`, `code`,
`serverMessage`, `details` and `requestId`:

```ts
import { ErrorCode, isApiError, NotFoundError, ValidationError } from "@octoverse-id/octonomy";

try {
  await client.tags.get(id);
} catch (error) {
  if (error instanceof NotFoundError) {
    // 404
  } else if (error instanceof ValidationError) {
    console.log(error.details); // server data, with the token removed
  } else if (isApiError(error, ErrorCode.NamespacedWritesDisabled)) {
    // error.code is narrowed to "namespaced_writes_disabled"
  }
}
```

A bad config throws `OctonomyConfigError` from the constructor, and a call the SDK can tell is wrong
rejects with `OctonomyUsageError` before anything is sent. Both carry a `reason` and a `fix`, and
neither shows your token.

A request that gets no usable response rejects with `OctonomyTransportError`. Its `reason` is
`network` (with the platform error code, such as `ECONNREFUSED`, in `causeCode`), `timeout`,
`aborted`, `redirect` (the SDK never follows one; the message names only the target's origin) or
`fetch_threw` (an injected `fetch` threw something other than a network error). It never carries the
underlying error, which can hold your token. Check `sideEffects` before retrying a write: a timeout
leaves it `"unknown"`.

A 2xx response the SDK cannot use (not JSON, missing the `{data}` / `{data, pagination}` envelope
its endpoint guarantees, larger than 16 MiB, or a status the operation does not answer, such as a 200
to a delete) rejects with `OctonomyMalformedResponseError` instead of returning an empty model. It
usually means `baseUrl` is not the Octonomy API, or the server runs a release this SDK does not
support.

`instanceof` holds even when an app loads both the ESM and the CommonJS build of the SDK.

## Pagination

List methods resolve to a `Page<T>` with `data` (an array of models) and `pagination`
(limit, offset, count, next, previous):

```ts
const page = await client.tags.list({ type: "label", limit: 50 });
console.log(page.data.length, "of", page.pagination.count);
```

Each list method has a `walk()` beside it that reads every page and yields one item at a time,
requesting the next page only when it needs it:

```ts
for await (const tag of client.tags.walk({ type: "label" })) {
  console.log(tag.slug);
}
```

A failure after the first page throws `OctonomyWalkInterruptedError`; pass its `reachedOffset` back
as `startOffset` to resume. [`docs/api.md`](docs/api.md#walking-every-page) has the details.

## Health probes

`client.health.live()` and `client.health.ready()` probe the server at `{baseUrl}/health/*`, with no
credentials. A process that only checks the server can use `new OctonomyHealth({ baseUrl })`, which
holds no token. An outage arrives either as `ok: false` (the server answered 503 `unavailable`) or as
a rejection (no answer, or an answer without a `status`, such as a proxy's 502), so a readiness check
handles both:

```ts
import { OctonomyHealth } from "@octoverse-id/octonomy";

const health = new OctonomyHealth({ baseUrl: process.env.OCTONOMY_BASE_URL ?? "" });

async function isReady(): Promise<boolean> {
  try {
    return (await health.ready({ signal: AbortSignal.timeout(2000) })).ok;
  } catch (error) {
    const { code, reason } = error as { code?: string; reason?: string };
    console.warn("octonomy not ready:", code ?? reason);
    return false;
  }
}
```

A probe is unauthenticated, so it does not prove which server answered: make one authenticated read
at startup as well. See [`docs/api.md`](docs/api.md#health-probes).

## Webhooks

`verifyWebhook` checks a delivery's `X-Octonomy-Signature` against its raw body, before you parse it:

```ts
import { verifyWebhook } from "@octoverse-id/octonomy";

export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.arrayBuffer();
  const valid = await verifyWebhook({
    secret: process.env.OCTONOMY_WEBHOOK_SIGNING_SECRET ?? "",
    signatureHeader: request.headers.get("X-Octonomy-Signature"),
    rawBody,
  });
  if (!valid) return new Response(null, { status: 401 });
  const event = JSON.parse(new TextDecoder().decode(rawBody));
  // ... dedupe on event.id, then do the work
  return new Response(null, { status: 202 });
}
```

The same event can arrive more than once: the server retries a failed delivery, and can deliver one
again even after your 2xx. The signature has no timestamp either, so dedupe on the signed body's
`id`. `verifyWebhookDetailed` says why a signature failed. See
[`docs/api.md`](docs/api.md#webhooks) for the Express and Fastify recipes, rotation and a checklist,
and [`examples/webhook-receiver.ts`](examples/webhook-receiver.ts) for a complete receiver.

## Implemented resources

| Resource | Status |
| -------- | ------ |
| Vocabularies (`client.vocabularies`) | ✅ create / get / list / walk / update / delete |
| Tags (`client.tags`) | ✅ create / get / list / walk / update / delete, listAliases / walkAliases, listResources / walkResources, listAuditLogs / walkAuditLogs, resolve |
| Tag aliases (`client.aliases`) | ✅ create / get / list / walk / update / delete |
| Assignments (`client.assignments`) | ✅ create / remove / bulkAssign / bulkRemove |
| Resource tags (`client.resources`) | ✅ listTags / walkTags / replaceTags, listAuditLogs / walkAuditLogs |
| Audit logs (`client.auditLogs`, scope `audit:read`) | ✅ list / walk |
| Health (`client.health`, or `OctonomyHealth` without credentials) | ✅ live / ready |
| Webhooks (`verifyWebhook`, `verifyWebhookDetailed`) | ✅ signature verification |

## Common commands

```bash
npm test            # vitest
npm run check       # biome + tsc + vitest
npm run build       # tsup -> dual ESM + CJS + .d.ts
make quickstart     # run examples/quickstart.ts against a local Octonomy in Docker
make help           # list all targets
```

## Documentation

- [Architecture](docs/architecture.md) — how the client is layered.
- [API mapping](docs/api.md) — SDK methods ↔ Octonomy endpoints, auth, scopes.
- [Development](docs/development.md) — setup, quality gates, testing.
- [Versioning](docs/versioning.md) — SemVer policy and which server contract this SDK targets.
- [Release](docs/release.md) — the release runbook: staged npm publishing, approval and recovery.
- [Roadmap](docs/roadmap.md) — what comes next, and the recipe for adding an endpoint.
- [CHANGELOG](CHANGELOG.md)

## Contributing & security

See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and
[SECURITY.md](SECURITY.md). The repository follows
[Conventional Branch](https://conventional-branch.github.io/) naming and Semantic Versioning.

## License

Apache License 2.0 — see [LICENSE](LICENSE).
