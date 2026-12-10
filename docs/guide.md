# Guide

Task walkthroughs for the Octonomy TypeScript SDK. The method → endpoint, signature and model tables
are in [`api.md`](api.md); every error and refusal, with its Fix, is in [`errors.md`](errors.md).
Each snippet below is type-checked by `make check`; `client`, `tagId`, `vocabularyId`, `aliasId` and
`request` stand for values your own code has ([`snippet-prelude.d.ts`](snippet-prelude.d.ts)).

- [Setting up a client](#setting-up-a-client)
- [Calling methods](#calling-methods)
- [Scoping: applications and namespaces](#scoping-applications-and-namespaces)
- [Correlating requests](#correlating-requests)
- [Partial updates](#partial-updates)
- [Errors and retries](#errors-and-retries)
- [Reconciling an uncertain write](#reconciling-an-uncertain-write)
- [Walking every page, and resuming](#walking-every-page-and-resuming)
- [Deletes, removes and replaces](#deletes-removes-and-replaces)
- [Receiving a webhook](#receiving-a-webhook)
- [Running in tests](#running-in-tests)
- [Wrapping the injected fetch](#wrapping-the-injected-fetch)
- [Sending requests through a proxy](#sending-requests-through-a-proxy)

## Setting up a client

```ts
import { Octonomy } from "@octoverse-id/octonomy";

const octonomy = new Octonomy({
  baseUrl: "https://octonomy.example.com", // the server's origin: the SDK appends /api/v2
  token: process.env.OCTONOMY_TOKEN ?? "",
  tenantId: "acme",
});
```

| Key | Default | What it does |
| --- | ------- | ------------ |
| `baseUrl` | required | The server's origin, or a proxy path in front of it. Never `/api` or `/api/v2`: the SDK appends those. |
| `token` | required | A service token, sent as `Authorization: Bearer`. Its scopes: `tags:read`, `tags:write`, `audit:read`. |
| `tenantId` | required | Sent as `X-Tenant-ID` on every request. A token is bound to one tenant. |
| `apiVersion` | `"v2"` | `"v1"` for a server older than 2.0.0, which has no namespaces. |
| `actorId` | none | The default `X-Actor-ID`, attributing writes in the audit log. A call's own `actorId` overrides it. |
| `timeout` | `30000` | Milliseconds for each request, reading its body included; `0` disables it. |
| `userAgent` | `octonomy-js/<version>` | The `User-Agent` header. |
| `fetch` | the global `fetch` | The `fetch` the client calls: see [wrapping it](#wrapping-the-injected-fetch) and [proxies](#sending-requests-through-a-proxy). |
| `allowBrowser` | `false` | Lets the client start where a browser `document` exists: in a jsdom or happy-dom test ([running in tests](#running-in-tests)), or on a server whose DOM polyfill defines `document`. Never in a browser. |

A config the SDK can tell is wrong (a missing value, a `baseUrl` with credentials, a query or a
fragment, a header value `fetch` would change) throws `OctonomyConfigError` from the constructor.

**Keep the token on the server.** Read it from server-only configuration, never from code that is
shipped to a browser. The client refuses to start where a browser `document` exists, but that is a
diagnostic, not a security boundary: a token in browser-delivered code is exposed before
`new Octonomy()` runs, and Web Workers and React Native are not detected at all.

**Use `https://`.** Over `http://` the token travels in cleartext. Use `http://` only for a server on
`localhost` or on a private network you trust.

## Calling methods

Every method takes its path ids first, then one params object for its query or body inputs, then
the request options last ([signature rule](api.md#signature-rule)):

```ts
const options = { actorId: "svc-catalog" };

await client.tags.get(tagId, { applicationId: "storefront" });
await client.tags.list({ type: "label", isActive: true });
await client.tags.update(tagId, { applicationId: "storefront", name: "Sale" }, options);
await client.tags.delete(tagId, { applicationId: "storefront" }, options); // deactivates it
```

`null` and `undefined` in a slot both mean "none". A call the SDK can tell is wrong rejects with
`OctonomyUsageError` before anything is sent: a request option inside the params object, an extra
argument (such as options one position too late), a key the method does not take, an id of `""`,
`.` or `..`, or a namespace on a v1 client. Its `reason` names the defect and its `fix` says what to
change ([refusals](api.md#refusals)).

## Scoping: applications and namespaces

- **`applicationId`** names the application a row belongs to. On a write, it is where the row lands:
  leave it out for a row shared by every application in the tenant. On a read, it limits the result
  to that application's rows and the shared ones.
- **`includeShared`** (lists, default `true`): with `applicationId`, `false` drops the shared rows.
- **`namespace`** (a request option, v2 only) scopes one request to a namespace, such as a merchant.
  A request without it reads or writes the global, tenant-wide rows.
- **`includeGlobal`** (v2 reads): a namespaced read also returns the global rows.

Where a write lands:

| | Global (tenant-wide) | In a namespace (v2 only) |
| - | -------------------- | ------------------------ |
| **One application** | params `{ applicationId }`, no namespace | params `{ applicationId }`, options `{ namespace }` |
| **Shared by every application** | no `applicationId`, no namespace | not possible: a namespace sits below an application, so a namespaced call must name one (or the server answers 403) |

What a read returns:

| To read | v1 and v2 | v2 only |
| ------- | --------- | ------- |
| the rows outside any namespace, of every application the token may read (on v1, every row) | `list()` | |
| one application's rows, and the shared ones | `list({ applicationId })` | |
| one application's rows only | `list({ applicationId, includeShared: false })` | |
| one namespace's rows | | `list({ applicationId }, { namespace })` |
| one namespace's rows, and the global ones | | `list({ applicationId, includeGlobal: true }, { namespace })` |

There is no client-wide namespace: a call that leaves it out reaches the global rows, so a namespaced
write that forgets it lands tenant-wide. Keep the namespace in one value and pass it on every call:

```ts
const scoped = { namespace: { type: "merchant", id: "store-42" } };
const app = { applicationId: "storefront" };

const sale = await client.tags.create({ ...app, name: "Sale", slug: "sale", type: "label" }, scoped);
const labels = await client.tags.list({ ...app, type: "label", includeGlobal: true }, scoped);
await client.assignments.create(
  { ...app, tagId: sale.id, resourceType: "product", resourceId: "sku-42" },
  scoped,
);
console.log(labels.pagination.count);
```

A namespace or `includeGlobal` on a v1 client rejects with `OctonomyUsageError` before anything is
sent: a server older than 2.0.0 would ignore the namespace headers and write tenant-wide. Every
method's scoped form is in [`api.md`](api.md#scoped-calls).

## Correlating requests

`actorId` (the client's, or a call's own) is sent as `X-Actor-ID` and recorded as the audit log's
`actorId`. `requestId` is sent as `X-Request-ID`: the server logs the request under it and records it
in the audit log. An `ApiError` carries the server's `requestId` for the failed request; quote it in
a bug report.

```ts
await client.tags.update(
  tagId,
  { isActive: false },
  { actorId: "svc-catalog", requestId: "nightly-sync-0042" },
);
```

Both are header values: printable ASCII without surrounding whitespace, or the call rejects with
`OctonomyUsageError` (`invalid_header_value`).

## Partial updates

`update()` sends only the keys you set. A key left out, or `undefined`, is not sent and keeps its
value; `null` clears a field that may be empty, such as a tag's `description`, `parentId` or
`vocabularyId`:

```ts
await client.tags.update(tagId, { description: null, isActive: true });
```

`applicationId` in an update's params is sent as the `application_id` query parameter: it scopes the
lookup that finds the row, as it does on `get()` and `delete()`, and is not a new value. A row cannot
move to another application: create it there and deactivate the old one.

## Errors and retries

Every error extends `OctonomyError` and carries `fix` (the message's closing `Fix:` sentence) and
`docsUrl`, its entry in [`errors.md`](errors.md). An error from a request also carries:

- `sideEffects`: `"none"` (nothing changed), `"complete"` (the write was applied, but its response
  could not be decoded) or `"unknown"` (the write may have been applied);
- `retryable`: true only when resending the same request is safe;
- `context`: the method, path, query, namespace and origin, never the token, headers or body.

The SDK never retries on its own. Resend a `retryable` error at most 3 times in all, with a growing
delay, then escalate with its `requestId`. A write whose `sideEffects` is `"unknown"` (a timeout, or
a connection lost after the request was sent) may have landed: reconcile before you resend it.

```ts
import { isApiError, OctonomyTransportError } from "@octoverse-id/octonomy";

try {
  await client.tags.get(tagId);
} catch (error) {
  if (isApiError(error, "not_found")) {
    console.log("no such tag", error.requestId);
  } else if (error instanceof OctonomyTransportError) {
    console.log(error.reason, error.retryable); // e.g. "timeout", true
  } else {
    throw error;
  }
}
```

`context.query` holds your filters, search text included, and `JSON.stringify(error)` serializes it:
mind what you log.

## Reconciling an uncertain write

Before resending a write whose `sideEffects` is `"unknown"`, read in the same tenant, application and
namespace:

| The write | Read | Then |
| --------- | ---- | ---- |
| `tags.create` | `tags.walk({ applicationId, includeShared: false, type, slug })` | a row whose `applicationId` is the one you sent: it landed |
| `vocabularies.create` | `vocabularies.walk({ applicationId, includeShared: false, slug })` | a row whose `applicationId` is the one you sent: it landed |
| `aliases.create` | `aliases.walk({ applicationId, includeShared: false, slug })` | a row whose `applicationId` is the one you sent: it landed |
| `assignments.create` by `tagId` | none needed | resend it: the server finds the assignment the first attempt made |
| `assignments.create` by `aliasId` or `aliasSlug`, `remove`, `bulkAssign`, `bulkRemove`, `resources.replaceTags` | `resources.walkTags(resourceType, resourceId, { applicationId, includeInactive: true })`, every page | compare with what you meant to set; without `includeInactive`, an assignment of an inactive tag looks removed |
| any `update` | `get(id, { applicationId })` | compare the fields you sent |
| any `delete` | `get(id, { applicationId })` | `isActive: false`: it landed |

Match a create's `applicationId` exactly (`null` for a shared row): a shared row and an application's
row can have the same slug. `includeShared: false` leaves an application's read with its own rows,
but no filter leaves a read with the shared rows alone, so a shared create walks every application's
rows and keeps the one whose `applicationId` is `null`.

An assignment created by alias is not safe to resend blindly: the alias may point at another tag by
then. For example, a shared tag create that finds an earlier attempt's tag instead of making a
second one:

```ts
import { setTimeout } from "node:timers/promises";
import { ConflictError, type Tag } from "@octoverse-id/octonomy";

async function ensureTag(slug: string, name: string): Promise<Tag> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      if (attempt > 1) {
        // An earlier attempt, or another writer, may have made it. Only the shared row
        // counts: an application's tag can have the same slug.
        for await (const tag of client.tags.walk({ type: "label", slug })) {
          if (tag.applicationId === null) return tag;
        }
      }
      return await client.tags.create({ name, slug, type: "label" });
    } catch (error) {
      const again =
        error instanceof ConflictError ||
        (error as { sideEffects?: string }).sideEffects === "unknown" ||
        (error as { retryable?: boolean }).retryable === true;
      if (!again || attempt === 3) throw error; // escalate, with the error's requestId
      await setTimeout(500 * 2 ** (attempt - 1));
    }
  }
}
```

## Walking every page, and resuming

`walk()` reads a list page by page and yields one item at a time. A failure on a page after the first
throws `OctonomyWalkInterruptedError`: `cause` is the page's own error and `reachedOffset` is where
to resume, as `startOffset`. Items before it were already yielded. A failure of the first page,
a resumed walk's included, throws the page's own error, as `list()` would.

```ts
import { setTimeout } from "node:timers/promises";
import { OctonomyWalkInterruptedError } from "@octoverse-id/octonomy";

let startOffset = 0;
for (let attempt = 1; ; attempt += 1) {
  try {
    for await (const tag of client.tags.walk({ type: "label", pageSize: 100, startOffset })) {
      console.log(tag.slug);
    }
    break;
  } catch (error) {
    const interrupted = error instanceof OctonomyWalkInterruptedError;
    const cause = interrupted ? error.cause : error;
    if (attempt === 3 || (cause as { retryable?: boolean }).retryable !== true) throw error;
    if (interrupted) startOffset = error.reachedOffset;
    await setTimeout(500 * 2 ** (attempt - 1));
  }
}
```

A write made during a walk can shift later pages, so an item may be skipped or yielded twice.

## Deletes, removes and replaces

| Call | On the server | Called again |
| ---- | ------------- | ------------ |
| `tags.delete` | deactivates the tag and its aliases; it stays readable with `isActive: false` | resolves |
| `aliases.delete` | deactivates the alias, which stops resolving; while its tag is active, `update(id, { isActive: true })` reactivates it | resolves |
| `vocabularies.delete` | deactivates the vocabulary; it and its history are kept | resolves |
| `assignments.remove` | deletes the assignment | resolves (204 whether or not it existed) |
| `assignments.bulkRemove` | deletes the assignments; an id that names none is skipped | resolves; `removed` counts what was deleted |
| `resources.replaceTags` | sets the resource's tags in one application and namespace, deleting the others; `[]` deletes them all | resolves |

`replaceTags` and `bulkAssign` are all or nothing: a tag the request may not assign rejects with a
`ValidationError` and changes nothing. A slug that `tags.resolve` cannot match is a
`ValidationError` whose `details` carry `slug`, not a `NotFoundError`.

```ts
await client.resources.replaceTags("product", "sku-42", { applicationId: "storefront", tagIds: [] });
```

## Receiving a webhook

[`api.md`](api.md#webhooks) describes `verifyWebhook` and `verifyWebhookDetailed`; this section is
how to use them.

### Receiving deliveries

Read the raw body, verify, and only then parse. With Express, use `express.raw()` on the webhook
route and pass errors to `next`: when `express.raw()` skips a request (another `Content-Type`, or no
body), `req.body` is not bytes and `verifyWebhook` rejects, and Express 4 does not catch a rejected
handler.

<!-- docs-check: skip (needs express) -->

```ts
app.post("/octonomy/webhooks", express.raw({ type: "application/json" }), async (req, res, next) => {
  try {
    const valid = await verifyWebhook({
      secret,
      signatureHeader: req.get("X-Octonomy-Signature"),
      rawBody: req.body,
    });
    if (!valid) return void res.sendStatus(401);
    const event = JSON.parse(req.body.toString("utf8"));
    // ... record event.id, enqueue the work (below)
    res.sendStatus(202);
  } catch (error) {
    next(error);
  }
});
```

With Fastify, keep the route's JSON body as a Buffer in a plugin of its own:

<!-- docs-check: skip (needs fastify) -->

```ts
app.register(async (webhooks) => {
  webhooks.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => {
    done(null, body);
  });
  webhooks.post("/octonomy/webhooks", async (request, reply) => {
    const header = request.headers["x-octonomy-signature"];
    const valid = await verifyWebhook({
      secret,
      signatureHeader: typeof header === "string" ? header : null,
      // A request with no body and no Content-Type leaves request.body undefined.
      rawBody: (request.body as Buffer | undefined) ?? "",
    });
    if (!valid) return reply.code(401).send();
    // ... parse, record event.id, enqueue the work (below)
    return reply.code(202).send();
  });
});
```

With the Web `Request` API (Node 22, Deno, Bun, edge route handlers), read the body once with
`await request.arrayBuffer()`. [`examples/webhook-receiver.ts`](../examples/webhook-receiver.ts) is a
complete receiver, tested against the signature vectors.

### Redeliveries, replays and rotation

- **Dedupe on the signed body's `id`.** The same event can arrive more than once. A delivery that
  gets no 2xx within the server's timeout has failed, even if a 2xx comes later. A dispatcher run with
  `--retry-failed` sends a failed event again with backoff, up to `OCTONOMY_OUTBOX_MAX_ATTEMPTS`
  attempts (default 5), then dead-letters it. A dispatcher that stalls past its claim timeout sends its
  event again, even after your 2xx. The `X-Octonomy-Event-ID` header holds the same value as the
  body's `id`, but the signature does not cover it. Record the
  `id` as `received` in the same transaction that enqueues the work, and mark it `done` after the
  work's idempotent effect. A redelivered `received` id enqueues the work again, since its first
  worker may have crashed; a `done` id is acknowledged without it.
- **Replays.** The signature has no timestamp, so a captured delivery verifies again later. The `id`
  record above stops it from running twice; rejecting it outright needs a server-side timestamp
  ([`TODOS.md`](../TODOS.md), TODO-7).
- **Rotation.** While the server moves to a new secret, verify with the new one, then the old.

### An unexpected `false`

`verifyWebhookDetailed` names the cause:

1. `mismatch`, most often: the body was parsed and re-serialized (a JSON body parser ran first), read
   by a logger or middleware, decompressed or re-encoded by a proxy, or cut short by a size cap. Pass
   the bytes as received.
2. `mismatch` with the bytes intact: the secret differs from the server's
   `OCTONOMY_WEBHOOK_SIGNING_SECRET`, or the server has moved to a new one.
3. `missing_header`: the request has no `X-Octonomy-Signature`; a proxy may drop it, or the request
   did not come from the server.
4. `bad_prefix` or `malformed_hex`: the header was rewritten on the way, or did not come from the
   server, which sends exactly `sha256=` and 64 lower-case hex digits.

The SDK does not type the event body yet ([`TODOS.md`](../TODOS.md), TODO-5): parse it as JSON after
verifying.

## Running in tests

For unit tests, inject a `fetch` that answers from your test's own data. The SDK decodes every
response strictly, so a fake must send the server's full shape: copy a real response, as below, or
the captures in this repository's `test/fixtures/`.

```ts
import { type FetchLike, Octonomy } from "@octoverse-id/octonomy";

const featured = {
  id: "00000000-0000-4000-8000-00000000002d",
  tenant_id: "acme",
  application_id: null,
  namespace_type: null,
  namespace_id: null,
  name: "Featured",
  slug: "featured",
  type: "label",
  description: null,
  parent_id: null,
  vocabulary_id: null,
  metadata: {},
  is_active: true,
  usage_count: 0,
  created_at: "2026-01-01T00:00:00.000000Z",
  updated_at: "2026-01-01T00:00:00.000000Z",
};

const fakeFetch: FetchLike = async (url, init) => {
  if (init.method === "GET" && new URL(url).pathname === `/api/v2/tags/${featured.id}`) {
    return new Response(JSON.stringify({ data: featured }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response(null, { status: 404 });
};

const test = new Octonomy({ baseUrl: "https://octonomy.test", token: "t", tenantId: "acme", fetch: fakeFetch });
const tag = await test.tags.get(featured.id);
console.log(tag.slug, tag.createdAt.toISOString());
```

A test runner that simulates a browser (jsdom, happy-dom) defines `document`, so the client refuses
to start there. Run SDK tests in the `node` environment (`// @vitest-environment node` at the top of
the file), or pass `allowBrowser: true` in tests only.

For tests against a real server, `make dev-server` in a checkout of this repository runs a local
Octonomy in Docker, and `sh scripts/octonomy-dev-server vars` prints its `OCTONOMY_*` variables
([`development.md`](development.md#a-real-octonomy-in-docker)).

## Wrapping the injected fetch

The `fetch` option is where logging, metrics, tracing and retries go. The SDK hands it the request's
headers, `Authorization` included: never log `init` raw.

```ts
import { setTimeout } from "node:timers/promises";
import { type FetchLike, Octonomy } from "@octoverse-id/octonomy";

const HIDDEN = new Set(["authorization", "x-actor-id"]);

/** Whether resending this request is safe: a read, or an assignment create naming its tag by id. */
function resendable(url: string, method: string, body: string | undefined): boolean {
  if (method === "GET") return true;
  const createsAssignment = method === "POST" && new URL(url).pathname.endsWith("/tag-assignments");
  return createsAssignment && body !== undefined && "tag_id" in JSON.parse(body);
}

function instrumented(inner: FetchLike): FetchLike {
  return async (url, init) => {
    const headers = { ...init.headers, "X-Trace-Id": crypto.randomUUID() };
    const loggable = Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name, HIDDEN.has(name.toLowerCase()) ? "[hidden]" : value]),
    );
    const path = new URL(url).pathname;
    for (let attempt = 1; ; attempt += 1) {
      const started = performance.now();
      try {
        const response = await inner(url, { ...init, headers });
        console.info("octonomy", init.method, path, response.status, `${Math.round(performance.now() - started)} ms`);
        return response;
      } catch (error) {
        console.warn("octonomy", init.method, path, "failed", { attempt, headers: loggable });
        if (attempt === 3 || init.signal.aborted || !resendable(url, init.method, init.body)) throw error;
        await setTimeout(200 * attempt, undefined, { signal: init.signal });
      }
    }
  };
}

const traced = new Octonomy({
  baseUrl: "https://octonomy.example.com",
  token: process.env.OCTONOMY_TOKEN ?? "",
  tenantId: "acme",
  fetch: instrumented((url, init) => fetch(url, init)),
});
console.log(traced.tags !== undefined);
```

- It resends only reads and assignment creates that name `tag_id`: any other write may have landed
  before its connection failed ([reconciling](#reconciling-an-uncertain-write)).
- The client's `timeout` spans every attempt, since the wrapper runs inside it.
- Through an injected `fetch`, a write's transport failure has `sideEffects: "unknown"`, whatever its
  cause: the SDK cannot tell whether a wrapper sent an earlier attempt. Reads and `tagId` creates
  stay `retryable`.

## Sending requests through a proxy

Node's global `fetch` does not read `HTTP_PROXY` or `HTTPS_PROXY` on its own. To send requests through
a proxy, install `undici` in your project and inject its `fetch` with its `ProxyAgent`, so both come
from one package:

```bash
npm install undici@8   # undici 8 needs Node.js 22.19.0 or later
```

<!-- docs-check: skip (needs undici, which this repository does not install) -->

```ts
import { Octonomy } from "@octoverse-id/octonomy";
import { ProxyAgent, fetch as undiciFetch } from "undici";

const dispatcher = new ProxyAgent("http://proxy.internal:3128");

const client = new Octonomy({
  baseUrl: "https://octonomy.example.com",
  token: process.env.OCTONOMY_TOKEN ?? "",
  tenantId: "acme",
  fetch: (url, init) => undiciFetch(url, { ...init, dispatcher }),
});
```

CI runs this block as written through a local forward proxy on Node.js 22.19.0 and 24, and fails if
any request reaches the server without the proxy.

Node.js 22.21+ and 24.5+ also accept `node --use-env-proxy`, which makes the global `fetch` apply
those variables. The SDK works with it but does not rely on it: earlier 22.x and 24.x releases lack
the flag.
