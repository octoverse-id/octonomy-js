# Octonomy TypeScript SDK

[![CI](https://github.com/octoverse-id/octonomy-js/actions/workflows/ci.yml/badge.svg)](https://github.com/octoverse-id/octonomy-js/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@octoverse-id/octonomy.svg)](https://www.npmjs.com/package/@octoverse-id/octonomy)
[![npm next](https://img.shields.io/npm/v/@octoverse-id/octonomy/next.svg?label=npm%40next)](https://www.npmjs.com/package/@octoverse-id/octonomy?activeTab=versions)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/LICENSE)

> **Server-side only, on Node.js 22 or later.** The client holds a service token, so it runs on your
> servers, never in a browser.

The official TypeScript client for [Octonomy](https://github.com/octoverse-id/octonomy), a
multi-tenant, multi-application tag management and taxonomy service. It covers every REST operation
of Octonomy server 3.2.2 (the **v2** API by default, **v1** for servers older than 2.0.0), the health
probes and webhook signature verification. It has no runtime dependencies (it uses the platform
`fetch`) and ships as ESM and CommonJS with type declarations.

## Install

```bash
npm install @octoverse-id/octonomy@next
```

## Before you start

> - **Node.js 22** or later.
> - **An Octonomy server**, 2.0.0 or later (for an older one, set `apiVersion: "v1"`), or the
>   [local dev server](#try-it-against-a-local-octonomy).
> - **A service token** with the `tags:read` scope (`tags:write` to write, `audit:read` for audit
>   logs), and **the tenant ID** it was issued for. Whoever operates your Octonomy server issues both.
> - The examples read them from `OCTONOMY_BASE_URL`, `OCTONOMY_TOKEN` and `OCTONOMY_TENANT_ID`; the
>   assignment example also reads `OCTONOMY_APPLICATION_ID`, an application in that tenant.

## Quickstart

Save this as `quickstart.mjs` and run `node quickstart.mjs`:

```js
import { Octonomy } from "@octoverse-id/octonomy";

const {
  OCTONOMY_BASE_URL: baseUrl = "",
  OCTONOMY_TOKEN: token = "",
  OCTONOMY_TENANT_ID: tenantId = "",
} = process.env;

const client = new Octonomy({ baseUrl, token, tenantId });

const page = await client.tags.list({ type: "color" });
console.log(`${page.pagination.count} color tags`);
for (const tag of page.data) {
  console.log(`- ${tag.slug}: ${tag.name}`);
}
```

On the dev server's seeded tenant it prints:

```text
3 color tags
- green: Green
- maroon: Maroon
- red: Red
```

On a tenant with no color tags, it prints `0 color tags`.
[`examples/quickstart.ts`](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/examples/quickstart.ts)
is the same program in TypeScript.

## Try it against a local Octonomy

With Docker and curl (macOS, Linux or WSL), a checkout runs the quickstart against a throwaway
Octonomy:

```bash
git clone https://github.com/octoverse-id/octonomy-js.git
cd octonomy-js
npm ci --ignore-scripts
make quickstart
```

The first run pulls the server image and boots it; later runs take a couple of seconds. The server
listens on `127.0.0.1` only, `make examples` runs every example against it, and `make dev-server-down`
removes it. See [`docs/development.md`](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/development.md#a-real-octonomy-in-docker).

## If the first call fails

| You get | It means | Fix |
| ------- | -------- | --- |
| `AuthenticationError` (403, `authentication_required`) | The token is missing, wrong, expired or revoked. | Use a current service token issued by this server. |
| `ValidationError` (400, `tenant_mismatch`) | `tenantId` is not the tenant the token was issued for. | Use the token's tenant. |
| `ForbiddenError` (403, `forbidden`) | The token lacks the scope the call needs, or a grant for its namespace. | `tags:read` to read, `tags:write` to write, `audit:read` for audit logs. |
| `NotFoundError` (404) with no server message | `baseUrl` includes a path such as `/api` or `/api/v2`, or the server is older than 2.0.0. | Use the server's origin; for a server older than 2.0.0, add `apiVersion: "v1"`. |
| `OctonomyMalformedResponseError`, `not_json` or `envelope` | Something other than the Octonomy API answered at `baseUrl`. | Check `baseUrl`. |
| `OctonomyMalformedResponseError`, `decode`, naming a field | The server sent a model this release cannot decode (it is verified against server 3.2.2). | Upgrade the SDK, or report the field the message names. |
| `OctonomyTransportError`, `network` (`causeCode` `ECONNREFUSED`) | Nothing listens at `baseUrl`. | Check its host and port, and that the server is up. |
| `OctonomyConfigError`, `browser_runtime` | The code runs where a browser `document` exists. | Run it on a server; in a jsdom test, see [running in tests](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#running-in-tests). |

Every error's message ends with its `Fix:` sentence, and its `docsUrl` links its entry in
[`docs/errors.md`](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/errors.md).

## Runtime support

| | Node.js 22 and 24 | Deno, Bun, edge runtimes | Browsers |
| - | ----------------- | ------------------------ | -------- |
| `Octonomy` | tested | not verified | refused |
| `OctonomyHealth` | tested | not verified | not refused (it holds no token), not supported |
| `verifyWebhook` | tested | not verified; needs Web Crypto | not refused, not supported: the signing secret belongs on your server |

`Octonomy` refuses to start where a browser `document` exists. That is a diagnostic, not a security
boundary: a token in browser-delivered code is exposed before the constructor runs, and Web Workers
and React Native are not detected. Keep the token in server-only configuration, and send it over
`https://`: over `http://` it travels in cleartext, which is fit only for `localhost` or a private
network you trust.

## Tasks

| To | See |
| -- | --- |
| configure the client | [Setting up a client](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#setting-up-a-client) |
| read or write in one application or namespace | [Scoping](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#scoping-applications-and-namespaces) |
| find every method and its endpoint | [`docs/api.md`](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/api.md#methods) |
| read every page of a list | [Walking every page](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#walking-every-page-and-resuming) |
| retry safely after a timeout | [Reconciling an uncertain write](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#reconciling-an-uncertain-write) |
| check the server's health | [Health probes](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/api.md#health-probes) |
| receive a webhook | [Receiving a webhook](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#receiving-a-webhook) |
| test code that uses the SDK | [Running in tests](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#running-in-tests) |
| log, trace or retry requests | [Wrapping the injected fetch](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#wrapping-the-injected-fetch) |
| go through a proxy | [Proxies](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#sending-requests-through-a-proxy) |
| upgrade from 0.1.0 | [`docs/migration.md`](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/migration.md) |

## Authentication and tenant

Every request carries the config's credentials:

| Header | From | Purpose |
| ------ | ---- | ------- |
| `Authorization: Bearer <token>` | `token` | the service token |
| `X-Tenant-ID` | `tenantId` | the tenant every request is scoped to |
| `X-Actor-ID` | `actorId`, or a call's own | who made a write, in the audit log |
| `X-Namespace-Type`, `X-Namespace-ID` | a call's `{ namespace }` (v2) | one request's namespace |
| `X-Request-ID` | a call's `{ requestId }` | correlates the call with the server's logs |

More: [Setting up a client](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#setting-up-a-client) and [correlating requests](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#correlating-requests).

## API version and namespaces

The client targets `/api/v2`; pass `apiVersion: "v1"` for a server older than 2.0.0. A namespace is
set per call, in the options, last; a call without one reads or writes the tenant-wide rows:

```ts
const scoped = { namespace: { type: "merchant", id: "store-42" } };

await client.tags.list({ applicationId: "storefront", includeGlobal: true }, scoped);
```

More: [Scoping](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#scoping-applications-and-namespaces).

## Partial updates

`update()` sends only the keys you set; `null` clears a field that may be empty:

```ts
await client.tags.update(tagId, { description: null }, { actorId: "svc-catalog" });
```

More: [Partial updates](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#partial-updates).

## Errors

A non-2xx answer rejects with a subclass of `ApiError` (`NotFoundError`, `ConflictError`,
`ValidationError`, `AuthenticationError`, `ForbiddenError`, ...); no answer, with
`OctonomyTransportError`; an unusable 2xx, with `OctonomyMalformedResponseError`. A call the SDK can
tell is wrong rejects with `OctonomyUsageError` before anything is sent.

```ts
import { isApiError, NotFoundError } from "@octoverse-id/octonomy";

try {
  await client.tags.get(tagId);
} catch (error) {
  if (error instanceof NotFoundError) console.log("no such tag");
  else if (isApiError(error, "validation_error")) console.log(error.details);
  else throw error;
}
```

A request error says whether it changed anything (`sideEffects`) and whether resending it is safe
(`retryable`); the SDK never retries on its own. **A write that timed out or lost its connection has
an unknown outcome (`sideEffects: "unknown"`): re-read before you retry it.** More:
[Errors and retries](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#errors-and-retries)
and [`docs/errors.md`](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/errors.md).

## Pagination

A list method resolves to one `Page<T>`; `walk()` beside it yields every item, page by page:

```ts
for await (const tag of client.tags.walk({ type: "label" })) {
  console.log(tag.slug);
}
```

More: [Walking every page](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#walking-every-page-and-resuming).

## Resources

| Resource | Methods |
| -------- | ------- |
| Vocabularies (`client.vocabularies`) | create, get, list, walk, update, delete |
| Tags (`client.tags`) | create, get, list, walk, update, delete, resolve; listAliases, listResources, listAuditLogs and their walks |
| Tag aliases (`client.aliases`) | create, get, list, walk, update, delete |
| Assignments (`client.assignments`) | create, remove, bulkAssign, bulkRemove |
| Resource tags (`client.resources`) | listTags, walkTags, replaceTags; listAuditLogs and its walk |
| Audit logs (`client.auditLogs`, scope `audit:read`) | list, walk |
| Health (`client.health`, or `OctonomyHealth` without a token) | live, ready |
| Webhooks | `verifyWebhook`, `verifyWebhookDetailed` |

A delete deactivates: the row is kept with `isActive: false`. A slug `tags.resolve` cannot match is a
`ValidationError`, not a `NotFoundError`. `resources.replaceTags` with no tags removes every tag the
resource has in that application and namespace. More:
[Deletes, removes and replaces](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#deletes-removes-and-replaces)
and [`docs/api.md`](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/api.md).

## Health

`client.health.ready()`, or `new OctonomyHealth({ baseUrl })` without a token, resolves `ok: false`
when the server answers that it is not ready, and rejects when nothing usable answers. A probe is
unauthenticated, so make one authenticated read at startup as well. More:
[Health probes](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/api.md#health-probes).

## Webhooks

`verifyWebhook` checks a delivery's `X-Octonomy-Signature` against its raw body, before you parse it:

```ts
import { verifyWebhook } from "@octoverse-id/octonomy";

const rawBody = await request.arrayBuffer();
const valid = await verifyWebhook({
  secret: process.env.OCTONOMY_WEBHOOK_SIGNING_SECRET ?? "",
  signatureHeader: request.headers.get("X-Octonomy-Signature"),
  rawBody,
});
```

The same event can arrive more than once, so dedupe on the signed body's `id`. More:
[Receiving a webhook](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#receiving-a-webhook).

## Testing

Inject a `fetch` that answers from your test's data, with the server's full response shape; in a
jsdom or happy-dom suite, run SDK tests in the `node` environment. More:
[Running in tests](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md#running-in-tests).

## Documentation

- [Guide](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/guide.md): task walkthroughs.
- [API mapping](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/api.md): methods, endpoints, signatures and models.
- [Errors](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/errors.md): every error and refusal, with its Fix.
- [Migration](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/migration.md): from 0.1.0.
- [Versioning](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/versioning.md): SemVer, supported servers and Node.js lines.
- [Architecture](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/architecture.md) and [development](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/docs/development.md): for contributors.
- [CHANGELOG](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/CHANGELOG.md)

## Contributing and security

See [CONTRIBUTING.md](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/CONTRIBUTING.md),
[CODE_OF_CONDUCT.md](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/CODE_OF_CONDUCT.md) and
[SECURITY.md](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/SECURITY.md).

## License

Apache License 2.0: see [LICENSE](https://github.com/octoverse-id/octonomy-js/blob/v1.0.0-alpha.1/LICENSE).
