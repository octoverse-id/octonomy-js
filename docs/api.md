# API mapping

How SDK methods map to Octonomy REST endpoints. The contract is the vendored
[`openapi-v2.yaml`](openapi-v2.yaml) (v2) and [`openapi.yaml`](openapi.yaml) (v1), both from server
`3.2.2`; where the live server differs from them, the SDK follows the server and
[`spec-divergences.md`](spec-divergences.md) records the difference. This page is the client-side
view; `test/spec-coverage.test.ts` checks it against the operation table.

## Base URL and headers

The client targets `baseUrl + /api/v2` by default, or `baseUrl + /api/v1` with `apiVersion: "v1"` (for
a server older than 2.0.0). Every request carries the headers below, except the health probes, which
go to `baseUrl + /health/*` with neither credential header (see [Health probes](#health-probes)):

| Header | Source | Required |
| ------ | ------ | -------- |
| `Authorization: Bearer <token>` | `token` | yes |
| `X-Tenant-ID` | `tenantId` | yes |
| `X-Actor-ID` | `actorId` or per-call `{ actorId }` | no |
| `X-Namespace-Type`, `X-Namespace-ID` | per-call `{ namespace: { type, id } }` (v2 only) | no |
| `X-Request-ID` | per-call `{ requestId }` | no |
| `Accept: application/json` | always | — |
| `Content-Type: application/json` | requests with a body | — |
| `User-Agent` | `userAgent` (default `octonomy-js/<version>`) | — |

## Scopes

Service tokens carry scopes enforced by the server: `tags:read`, `tags:write`, `audit:read`. Read
methods need `tags:read`; mutating methods need `tags:write`; the audit-log methods
(`auditLogs.list()`, `tags.listAuditLogs()`, `resources.listAuditLogs()` and their walks) need
`audit:read`. A token without the scope a call needs gets a `ForbiddenError`.

## Signature rule

Every method takes its path ids positionally, in path order; then one params object holding every
other query or body input; then `options?: RequestOptions` (`namespace`, `signal`, `actorId`,
`requestId`) last. A method has a params slot only when its endpoint has query or body inputs.
`null` and `undefined` in a slot both mean "none".

Method names follow one verb rule:

| Verb | Means |
| ---- | ----- |
| `create` | Creates one resource. |
| `get` | Reads one resource by id. |
| `list` | Reads one page of a collection (`limit`, `offset`) and returns a `Page`. |
| `walk` | Reads every page of a collection, yielding one item at a time (see [Walking every page](#walking-every-page)). |
| `update` | Changes the fields of one resource by id; only the keys you set are sent. |
| `delete` | Deactivates one resource by id (Octonomy never hard-deletes a tag, vocabulary or alias). |
| `resolve` | Finds the one resource a slug names (`tags.resolve`). |
| `remove` | Detaches a tag from a resource: `assignments.remove` deletes one assignment. |
| `bulkAssign`, `bulkRemove` | The batch writes: several tags on one resource in one call. |
| `replaceTags` | Sets a resource's tags: assigns the tags named and removes every other. |

A method on one resource's sub-collection names it after the verb: `tags.listAliases(tagId)` and
`tags.walkAliases(tagId)` read the aliases of one tag, `tags.listResources(tagId)` the resources it is
assigned to, `resources.listTags(resourceType, resourceId, params)` the tags on one resource, and
`tags.listAuditLogs(tagId)` and `resources.listAuditLogs(resourceType, resourceId)` the history of
one tag or resource.

## Methods

| SDK method | HTTP | Path | Params (camelCase → wire) |
| ---------- | ---- | ---- | ------------------------- |
| `client.vocabularies.create(params, options?)` | POST | `/vocabularies` | body: `name`, `slug`, `applicationId`, `description`, `metadata`, `isActive` |
| `client.vocabularies.get(id, params?, options?)` | GET | `/vocabularies/{id}` | query: `applicationId` → `application_id`, `includeGlobal` → `include_global` |
| `client.vocabularies.list(params?, options?)` | GET | `/vocabularies` | query: `applicationId`, `includeShared`, `includeGlobal`, `isActive`, `query` → `q`, `slug`, `limit`, `offset` |
| `client.vocabularies.walk(params?, options?)` | GET | `/vocabularies` | query: as `list()`, with `pageSize` → `limit` and `startOffset` → `offset` in place of those two; one request per page |
| `client.vocabularies.update(id, params, options?)` | PATCH | `/vocabularies/{id}` | query: `applicationId`; body: `name`, `slug`, `description`, `metadata`, `isActive`, all optional |
| `client.vocabularies.delete(id, params?, options?)` | DELETE | `/vocabularies/{id}` | query: `applicationId` → `application_id` |
| `client.tags.create(params, options?)` | POST | `/tags` | body: `name`, `slug`, `type`, `applicationId`, `description`, `parentId`, `vocabularyId`, `metadata`, `isActive` |
| `client.tags.get(id, params?, options?)` | GET | `/tags/{id}` | query: `applicationId`, `includeGlobal` |
| `client.tags.list(params?, options?)` | GET | `/tags` | query: `applicationId`, `includeShared`, `includeGlobal`, `isActive`, `parentId`, `query` → `q`, `slug`, `type`, `vocabularyId`, `limit`, `offset` |
| `client.tags.walk(params?, options?)` | GET | `/tags` | query: as `list()`, with `pageSize` → `limit` and `startOffset` → `offset` in place of those two; one request per page |
| `client.tags.update(id, params, options?)` | PATCH | `/tags/{id}` | query: `applicationId`; body: `name`, `slug`, `type`, `description`, `parentId`, `vocabularyId`, `metadata`, `isActive`, all optional |
| `client.tags.delete(id, params?, options?)` | DELETE | `/tags/{id}` | query: `applicationId` |
| `client.tags.listAliases(tagId, params?, options?)` | GET | `/tags/{tagId}/aliases` | query: `applicationId`, `includeShared`, `includeGlobal`, `isActive`, `limit`, `offset` |
| `client.tags.walkAliases(tagId, params?, options?)` | GET | `/tags/{tagId}/aliases` | query: as `listAliases()`, with `pageSize` → `limit` and `startOffset` → `offset` in place of those two; one request per page |
| `client.tags.resolve(params, options?)` | GET | `/tag-resolution` | query: `slug` (required), `applicationId`, `type` (narrows canonical tags only), `scope` (`"global"` or `"merchant"`), `includeGlobal` |
| `client.aliases.create(params, options?)` | POST | `/tag-aliases` | body: `tagId` → `tag_id`, `name`, `slug`, `applicationId`, `metadata`, `isActive` |
| `client.aliases.get(id, params?, options?)` | GET | `/tag-aliases/{id}` | query: `applicationId`, `includeGlobal` |
| `client.aliases.list(params?, options?)` | GET | `/tag-aliases` | query: `applicationId`, `includeShared`, `includeGlobal`, `isActive`, `query` → `q`, `slug`, `tagId`, `limit`, `offset` |
| `client.aliases.walk(params?, options?)` | GET | `/tag-aliases` | query: as `list()`, with `pageSize` → `limit` and `startOffset` → `offset` in place of those two; one request per page |
| `client.aliases.update(id, params, options?)` | PATCH | `/tag-aliases/{id}` | query: `applicationId`; body: `tagId`, `name`, `slug`, `metadata`, `isActive`, all optional |
| `client.aliases.delete(id, params?, options?)` | DELETE | `/tag-aliases/{id}` | query: `applicationId` |
| `client.assignments.create(params, options?)` | POST | `/tag-assignments` | body: `applicationId`, `resourceType`, `resourceId`, exactly one of `tagId`, `aliasId` → `alias_id`, `aliasSlug` → `alias_slug`, and `assignedBy` |
| `client.assignments.remove(params, options?)` | DELETE | `/tag-assignments` | body: `applicationId`, `tagId`, `resourceType`, `resourceId`, all required |
| `client.assignments.bulkAssign(params, options?)` | POST | `/tag-assignments/bulk-assign` | body: `applicationId`, `resourceType`, `resourceId`, `tagIds` → `tag_ids`, `aliasSlugs` → `alias_slugs` (one or both), `assignedBy` |
| `client.assignments.bulkRemove(params, options?)` | POST | `/tag-assignments/bulk-remove` | body: `applicationId`, `resourceType`, `resourceId`, `tagIds` |
| `client.tags.listResources(tagId, params?, options?)` | GET | `/tags/{tagId}/resources` | query: `applicationId`, `resourceType` → `resource_type`, `includeGlobal`, `limit`, `offset` |
| `client.tags.walkResources(tagId, params?, options?)` | GET | `/tags/{tagId}/resources` | query: as `listResources()`, with `pageSize` → `limit` and `startOffset` → `offset` in place of those two; one request per page |
| `client.resources.listTags(resourceType, resourceId, params, options?)` | GET | `/resources/{resourceType}/{resourceId}/tags` | query: `applicationId` (required), `includeInactive` → `include_inactive`, `type`, `includeGlobal`, `limit`, `offset` |
| `client.resources.walkTags(resourceType, resourceId, params, options?)` | GET | `/resources/{resourceType}/{resourceId}/tags` | query: as `listTags()`, with `pageSize` → `limit` and `startOffset` → `offset` in place of those two; one request per page |
| `client.resources.replaceTags(resourceType, resourceId, params, options?)` | POST | `/resources/{resourceType}/{resourceId}/tags` | body: `applicationId`, `tagIds`, `aliasSlugs`, `assignedBy` |
| `client.auditLogs.list(params?, options?)` | GET | `/audit-logs` | query: `action`, `actorId` → `actor_id`, `applicationId`, `entityType` → `entity_type`, `entityId` → `entity_id`, `tagId` → `tag_id`, `resourceType`, `resourceId`, `operationId` → `operation_id`, `includeGlobal`, `limit`, `offset` |
| `client.auditLogs.walk(params?, options?)` | GET | `/audit-logs` | query: as `list()`, with `pageSize` → `limit` and `startOffset` → `offset` in place of those two; one request per page |
| `client.tags.listAuditLogs(tagId, params?, options?)` | GET | `/tags/{tagId}/audit-logs` | query: `action`, `actorId`, `applicationId`, `operationId`, `includeGlobal`, `limit`, `offset` |
| `client.tags.walkAuditLogs(tagId, params?, options?)` | GET | `/tags/{tagId}/audit-logs` | query: as `listAuditLogs()`, with `pageSize` → `limit` and `startOffset` → `offset` in place of those two; one request per page |
| `client.resources.listAuditLogs(resourceType, resourceId, params?, options?)` | GET | `/resources/{resourceType}/{resourceId}/audit-logs` | query: `action`, `actorId`, `applicationId`, `operationId`, `includeGlobal`, `limit`, `offset` |
| `client.resources.walkAuditLogs(resourceType, resourceId, params?, options?)` | GET | `/resources/{resourceType}/{resourceId}/audit-logs` | query: as `listAuditLogs()`, with `pageSize` → `limit` and `startOffset` → `offset` in place of those two; one request per page |
| `client.health.live(options?)` | GET | `/health/live` | none; at the server root, not under `/api/{v}`; `options` takes only `signal` |
| `client.health.ready(options?)` | GET | `/health/ready` | none; at the server root, not under `/api/{v}`; `options` takes only `signal` |

Each camelCase key maps to its snake_case wire name (`applicationId` → `application_id`,
`includeShared` → `include_shared`); `query` maps to `q`. Query booleans serialize to
`"true"`/`"false"`; a `null` query value is not sent, while a `null` body value is sent as JSON `null`
(clearing the field on update). `includeGlobal` is v2-only.

`applicationId` is a body field on `create()`, where it sets the new resource's application, and a
query parameter everywhere else, where it scopes the call to that application. On the assignment
writes it is a required body field: it names the application the assignment belongs to. A token granted only
some applications must name one; the server answers 400 `application_mismatch` otherwise. A
resource's application cannot change (the server answers 409 `scope_immutable`), so `update()` never
sends it in the body.

## Signatures

Every method's declared parameters and return type, as the published declarations give them;
each also takes `options?: RequestOptions | null` last. `test/api-report.test.ts` checks this
table against the declarations the compiler emits.

| Method | Path arguments | Params | Returns |
| ------ | -------------- | ------ | ------- |
| `vocabularies.create` | — | `VocabularyCreateParams` | `Promise<Vocabulary>` |
| `vocabularies.get` | `id: string` | `VocabularyGetParams`, optional | `Promise<Vocabulary>` |
| `vocabularies.list` | — | `VocabularyListParams`, optional | `Promise<Page<Vocabulary>>` |
| `vocabularies.walk` | — | `VocabularyWalkParams`, optional | `AsyncIterableIterator<Vocabulary>` |
| `vocabularies.update` | `id: string` | `VocabularyUpdateParams` | `Promise<Vocabulary>` |
| `vocabularies.delete` | `id: string` | `VocabularyDeleteParams`, optional | `Promise<void>` |
| `tags.create` | — | `TagCreateParams` | `Promise<Tag>` |
| `tags.get` | `id: string` | `TagGetParams`, optional | `Promise<Tag>` |
| `tags.list` | — | `TagListParams`, optional | `Promise<Page<Tag>>` |
| `tags.walk` | — | `TagWalkParams`, optional | `AsyncIterableIterator<Tag>` |
| `tags.update` | `id: string` | `TagUpdateParams` | `Promise<Tag>` |
| `tags.delete` | `id: string` | `TagDeleteParams`, optional | `Promise<void>` |
| `tags.listAliases` | `tagId: string` | `TagAliasesListParams`, optional | `Promise<Page<TagAlias>>` |
| `tags.walkAliases` | `tagId: string` | `TagAliasesWalkParams`, optional | `AsyncIterableIterator<TagAlias>` |
| `tags.listResources` | `tagId: string` | `TagResourcesListParams`, optional | `Promise<Page<TagResource>>` |
| `tags.walkResources` | `tagId: string` | `TagResourcesWalkParams`, optional | `AsyncIterableIterator<TagResource>` |
| `tags.listAuditLogs` | `tagId: string` | `TagAuditLogsListParams`, optional | `Promise<Page<AuditLog>>` |
| `tags.walkAuditLogs` | `tagId: string` | `TagAuditLogsWalkParams`, optional | `AsyncIterableIterator<AuditLog>` |
| `tags.resolve` | — | `TagResolveParams` | `Promise<TagResolution>` |
| `aliases.create` | — | `TagAliasCreateParams` | `Promise<TagAlias>` |
| `aliases.get` | `id: string` | `TagAliasGetParams`, optional | `Promise<TagAlias>` |
| `aliases.list` | — | `TagAliasListParams`, optional | `Promise<Page<TagAlias>>` |
| `aliases.walk` | — | `TagAliasWalkParams`, optional | `AsyncIterableIterator<TagAlias>` |
| `aliases.update` | `id: string` | `TagAliasUpdateParams` | `Promise<TagAlias>` |
| `aliases.delete` | `id: string` | `TagAliasDeleteParams`, optional | `Promise<void>` |
| `assignments.create` | — | `AssignmentCreateParams` | `Promise<AssignmentCreateResult>` |
| `assignments.remove` | — | `AssignmentRemoveParams` | `Promise<void>` |
| `assignments.bulkAssign` | — | `BulkAssignParams` | `Promise<BulkAssignResult>` |
| `assignments.bulkRemove` | — | `BulkRemoveParams` | `Promise<BulkRemoveResult>` |
| `resources.listTags` | `resourceType: string`, `resourceId: string` | `ResourceTagsListParams` | `Promise<Page<ResourceTag>>` |
| `resources.walkTags` | `resourceType: string`, `resourceId: string` | `ResourceTagsWalkParams` | `AsyncIterableIterator<ResourceTag>` |
| `resources.replaceTags` | `resourceType: string`, `resourceId: string` | `ResourceTagsReplaceParams` | `Promise<ResourceTagsReplaceResult>` |
| `resources.listAuditLogs` | `resourceType: string`, `resourceId: string` | `ResourceAuditLogsListParams`, optional | `Promise<Page<AuditLog>>` |
| `resources.walkAuditLogs` | `resourceType: string`, `resourceId: string` | `ResourceAuditLogsWalkParams`, optional | `AsyncIterableIterator<AuditLog>` |
| `auditLogs.list` | — | `AuditLogListParams`, optional | `Promise<Page<AuditLog>>` |
| `auditLogs.walk` | — | `AuditLogWalkParams`, optional | `AsyncIterableIterator<AuditLog>` |
| `health.live` | — | — | `Promise<HealthStatus>` |
| `health.ready` | — | — | `Promise<HealthStatus>` |

## Scoped calls

Every method, called in a namespace. The namespace goes in the options object, last; the
application goes in the params object. A call without `scoped` reads or writes the tenant-wide data
instead, so pass it on every call that should stay in the namespace:

```ts
const scoped = { namespace: { type: "merchant", id: "store-42" } };
const app = { applicationId: "storefront" };

await client.vocabularies.create({ ...app, name: "Colors", slug: "colors" }, scoped);
await client.vocabularies.get(vocabularyId, app, scoped);
await client.vocabularies.list({ ...app, includeGlobal: true }, scoped);
for await (const vocabulary of client.vocabularies.walk(app, scoped)) console.log(vocabulary.slug);
await client.vocabularies.update(vocabularyId, { ...app, name: "Colours" }, scoped);
await client.vocabularies.delete(vocabularyId, app, scoped);

await client.tags.create({ ...app, name: "Sale", slug: "sale", type: "label" }, scoped);
await client.tags.get(tagId, app, scoped);
await client.tags.list({ ...app, type: "label" }, scoped);
for await (const tag of client.tags.walk({ ...app, type: "label" }, scoped)) console.log(tag.slug);
await client.tags.update(tagId, { ...app, isActive: false }, scoped);
await client.tags.delete(tagId, app, scoped);
await client.tags.listAliases(tagId, app, scoped);
for await (const alias of client.tags.walkAliases(tagId, app, scoped)) console.log(alias.slug);
await client.tags.resolve({ ...app, slug: "promo" }, scoped);

await client.aliases.create({ ...app, tagId, name: "Promo", slug: "promo" }, scoped);
await client.aliases.get(aliasId, app, scoped);
await client.aliases.list({ ...app, tagId }, scoped);
for await (const alias of client.aliases.walk({ ...app, tagId }, scoped)) console.log(alias.slug);
await client.aliases.update(aliasId, { ...app, name: "Promotion" }, scoped);
await client.aliases.delete(aliasId, app, scoped);

const sku = { ...app, resourceType: "product", resourceId: "sku-42" };
await client.assignments.create({ ...sku, tagId }, scoped);
await client.assignments.remove({ ...sku, tagId }, scoped);
await client.assignments.bulkAssign({ ...sku, tagIds: [tagId], aliasSlugs: ["promo"] }, scoped);
await client.assignments.bulkRemove({ ...sku, tagIds: [tagId] }, scoped);
await client.tags.listResources(tagId, app, scoped);
for await (const resource of client.tags.walkResources(tagId, app, scoped)) console.log(resource.resourceId);
await client.resources.listTags("product", "sku-42", app, scoped);
for await (const row of client.resources.walkTags("product", "sku-42", app, scoped)) console.log(row.tag.slug);
await client.resources.replaceTags("product", "sku-42", { ...app, tagIds: [tagId] }, scoped);

await client.auditLogs.list({ ...app, action: "tag.updated" }, scoped);
for await (const row of client.auditLogs.walk({ ...app, tagId }, scoped)) console.log(row.action);
await client.tags.listAuditLogs(tagId, app, scoped);
for await (const row of client.tags.walkAuditLogs(tagId, app, scoped)) console.log(row.action);
await client.resources.listAuditLogs("product", "sku-42", app, scoped);
for await (const row of client.resources.walkAuditLogs("product", "sku-42", app, scoped)) console.log(row.action);
```

`tags.resolve` searches the request's scope ladder, most specific first: the namespace with the
application, then the application's global rows, then the tenant-shared ones; without `applicationId`
only the tenant-shared rows are searched. A namespaced request reaches the global rows only when it
opts in (`includeGlobal`, or `scope: "global"`). `type` narrows the canonical tags matched; a match
through an alias is not filtered by it, so check `tag.type` when the type matters. A canonical tag
wins over an alias with the same slug. A slug that matches nothing is a `ValidationError` whose `details` carry
`slug`, not a `NotFoundError`.

## Health probes

`client.health` and the standalone `OctonomyHealth` probe the server without credentials:
`GET {baseUrl}/health/live` and `GET {baseUrl}/health/ready` send no `Authorization`, `X-Tenant-ID`
or `X-Actor-ID`. `new OctonomyHealth({ baseUrl, timeout?, fetch?, userAgent? })` holds no token, so a
process that only checks the server needs none, and it may run where a browser `document` exists.
Each probe takes only `{ signal }` and resolves to `HealthStatus { ok, status, httpStatus }`:

| The server answers | The probe |
| ------------------ | --------- |
| any 2xx with `{"status": "<non-blank>"}` | resolves `ok: true` |
| a 4xx or 5xx with `{"status": ...}`, e.g. 503 `{"status": "unavailable"}` | resolves `ok: false` |
| a 2xx without a usable `status`, or with a body over 16 MiB | rejects with `OctonomyMalformedResponseError` (`not_json`, `envelope` or `response_too_large`) |
| a 4xx or 5xx without one (or with a body over 64 KiB, which is not read) | rejects with an `ApiError` by status; its `context.apiVersion` is null, and a 404's Fix names the origin and any proxy path |
| a 3xx | rejects with `OctonomyTransportError` reason `redirect`; it is not followed |
| nothing: refused, timed out, aborted | rejects with `OctonomyTransportError` |

So an outage arrives either way, and a readiness check handles both:

```ts
async function isReady(health: OctonomyHealth): Promise<boolean> {
  try {
    return (await health.ready({ signal: AbortSignal.timeout(2000) })).ok;
  } catch (error) {
    const { code, reason } = error as { code?: string; reason?: string };
    console.warn("octonomy not ready:", code ?? reason);
    return false;
  }
}
```

A probe is unauthenticated, so its answer does not prove which server answered. Make one
authenticated read at startup to check the token, the tenant and the server together.

## Webhooks

When the server's outbox delivers to a webhook, it signs each delivery's body with HMAC-SHA256 under
its `OCTONOMY_WEBHOOK_SIGNING_SECRET` and sends `X-Octonomy-Signature: sha256=<hex>`. The signature
covers the body's bytes alone. `verifyWebhook` checks it; it sends no request and needs no client:

```ts
import { verifyWebhook } from "@octoverse-id/octonomy";

const valid = await verifyWebhook({
  secret: process.env.OCTONOMY_WEBHOOK_SIGNING_SECRET ?? "",
  signatureHeader: request.headers.get("X-Octonomy-Signature"),
  rawBody: await request.arrayBuffer(),
});
```

- `rawBody` is the body exactly as received: a Buffer, an `ArrayBuffer`, any typed array, or a string
  (hashed as UTF-8, so only a lossless decoding verifies). Verify before parsing: a body parsed and
  re-serialized is not the bytes the server signed.
- `signatureHeader` takes `Headers.get()` and Express `req.get()` as they are; `null` or `undefined`
  resolves `false`.
- It resolves `true` only for exactly `sha256=` followed by the 64 hex digits (either case; spaces and
  tabs around the header are trimmed) of this body's HMAC under `secret`, compared in constant time.
  Anything else resolves `false`.
- It rejects with `OctonomyUsageError` only when it is not handed what it needs: an empty `secret`
  (`invalid_webhook_secret`), a `rawBody` that is neither bytes nor a string, or a transferred buffer
  (`invalid_webhook_body`), a key or argument it does not take, or a runtime whose Web Crypto is
  missing or fails (`no_web_crypto`). The message never shows the secret. It copies the body's bytes
  at the call, so a later write to your buffer does not change the answer.

`verifyWebhookDetailed` takes the same input and resolves `{ valid: true, reason: null }` or
`{ valid: false, reason }`, for your own logs; do not send the reason back:

| `reason` | The delivery |
| -------- | ------------ |
| `missing_header` | has no `X-Octonomy-Signature`, or a blank one |
| `bad_prefix` | has a header that does not start with exactly `sha256=` |
| `malformed_hex` | has something other than 64 hex digits after `sha256=` |
| `mismatch` | has a well-formed signature that is not this body's under this secret |

### Receiving deliveries

Read the raw body, verify, and only then parse. With Express, use `express.raw()` on the webhook
route and pass errors to `next`: when `express.raw()` skips a request (another `Content-Type`, or no
body), `req.body` is not bytes and `verifyWebhook` rejects, and Express 4 does not catch a rejected
handler.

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
  ([`TODOS.md`](../TODOS.md) TODO-7).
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

The SDK does not type the event body yet ([`TODOS.md`](../TODOS.md) TODO-5): parse it as JSON after
verifying.

## Walking every page

`walk()` reads a whole collection, one request per page, and yields one item at a time:

```ts
for await (const tag of client.tags.walk({ type: "label" })) {
  if (tag.slug === "sale") break; // nothing more is requested
}
```

- **Params:** the list's filters, with `pageSize` (sent as `limit`; default 200, the most the server
  serves in one page) and `startOffset` (sent as `offset`; default 0) in place of `limit` and
  `offset`. The params and the namespace are read when `walk()` is called, so changing them
  afterwards has no effect; the `signal` stays live. A bad param rejects on the first iteration,
  before anything is sent.
- **Paging:** each page must come back at the offset asked for, or the walk rejects with
  `OctonomyMalformedResponseError` reason `offset_mismatch` (a proxy that drops `offset` would
  otherwise serve page one forever). The next offset is the previous one plus the items received;
  the walk ends at an empty page or when `next` is null, and never requests the `next` URL.
- **Errors:** a failure of the first page rejects as `list()` would. An abort through `signal` rejects
  with `OctonomyTransportError` reason `aborted`, unwrapped, even between two items of a page already
  received. Any other failure of a later page throws `OctonomyWalkInterruptedError`: its `cause` is
  the page's own error, and its `reachedOffset` is the offset of the first item not yet yielded, so
  passing it back as `startOffset` resumes the walk.
- **Concurrent writes:** offsets are positions, not bookmarks. A write during a walk can shift later
  pages, so an item may be skipped or yielded twice. Walk with a filter that does not change while
  it runs, de-duplicate on a unique key (`id`; `assignmentId` for a `ResourceTag`; `resourceType`
  with `resourceId` for a `TagResource`), or walk while nothing writes. Against a server older than 3.2.1 the
  tags list has no stable order, so a tag walk longer than one page can repeat or miss tags even when
  nothing writes.

## Models

The models the methods return, and the models they hold, with each field's declared type.
`test/api-report.test.ts` checks these tables against the declarations the compiler emits.

### `Vocabulary`

Returned by `vocabularies.create`, `vocabularies.get`, `vocabularies.list`, `vocabularies.walk`, `vocabularies.update`.

| Field | Type |
| ----- | ---- |
| `id` | `string` |
| `tenantId` | `string` |
| `applicationId` | `string \| null` |
| `namespaceType` | `string \| null` |
| `namespaceId` | `string \| null` |
| `name` | `string` |
| `slug` | `string` |
| `description` | `string \| null` |
| `metadata` | `Record<string, unknown>` |
| `isActive` | `boolean` |
| `createdAt` | `Date` |
| `updatedAt` | `Date` |

### `Tag`

Returned by `tags.create`, `tags.get`, `tags.list`, `tags.walk`, `tags.update`.

| Field | Type |
| ----- | ---- |
| `id` | `string` |
| `tenantId` | `string` |
| `applicationId` | `string \| null` |
| `namespaceType` | `string \| null` |
| `namespaceId` | `string \| null` |
| `name` | `string` |
| `slug` | `string` |
| `type` | `string` |
| `description` | `string \| null` |
| `parentId` | `string \| null` |
| `vocabularyId` | `string \| null` |
| `metadata` | `Record<string, unknown>` |
| `isActive` | `boolean` |
| `usageCount` | `number` |
| `createdAt` | `Date` |
| `updatedAt` | `Date` |

### `TagAlias`

Returned by `tags.listAliases`, `tags.walkAliases`, `aliases.create`, `aliases.get`, `aliases.list`, `aliases.walk`, `aliases.update`.

| Field | Type |
| ----- | ---- |
| `id` | `string` |
| `tenantId` | `string` |
| `applicationId` | `string \| null` |
| `namespaceType` | `string \| null` |
| `namespaceId` | `string \| null` |
| `tagId` | `string` |
| `name` | `string` |
| `slug` | `string` |
| `metadata` | `Record<string, unknown>` |
| `isActive` | `boolean` |
| `createdAt` | `Date` |
| `updatedAt` | `Date` |

### `TagResource`

Returned by `tags.listResources`, `tags.walkResources`.

| Field | Type |
| ----- | ---- |
| `applicationId` | `string` |
| `namespaceType` | `string \| null` |
| `namespaceId` | `string \| null` |
| `resourceType` | `string` |
| `resourceId` | `string` |
| `assignedBy` | `string \| null` |
| `assignedAt` | `Date` |

### `AuditLog`

Returned by `tags.listAuditLogs`, `tags.walkAuditLogs`, `resources.listAuditLogs`, `resources.walkAuditLogs`, `auditLogs.list`, `auditLogs.walk`.

| Field | Type |
| ----- | ---- |
| `id` | `string` |
| `tenantId` | `string` |
| `applicationId` | `string \| null` |
| `namespaceType` | `string \| null` |
| `namespaceId` | `string \| null` |
| `action` | `AuditAction` |
| `entityType` | `AuditEntityType` |
| `entityId` | `string` |
| `tagId` | `string \| null` |
| `resourceType` | `string \| null` |
| `resourceId` | `string \| null` |
| `actorId` | `string \| null` |
| `requestId` | `string \| null` |
| `operationId` | `string` |
| `changes` | `Record<string, unknown>` |
| `metadata` | `Record<string, unknown>` |
| `createdAt` | `Date` |

### `TagResolution`

Returned by `tags.resolve`.

```ts
type TagResolution = {
    matchedType: "tag";
    matchedAlias: null;
    tag: Tag;
} | {
    matchedType: "alias";
    matchedAlias: TagAlias;
    tag: Tag;
};
```

### `AssignmentCreateResult`

Returned by `assignments.create`.

| Field | Type |
| ----- | ---- |
| `assignment` | `Assignment` |
| `created` | `boolean` |

### `BulkAssignResult`

Returned by `assignments.bulkAssign`.

| Field | Type |
| ----- | ---- |
| `created` | `number` |
| `existing` | `number` |
| `skipped` | `number` |
| `assignments` | `Assignment[]` |

### `BulkRemoveResult`

Returned by `assignments.bulkRemove`.

| Field | Type |
| ----- | ---- |
| `removed` | `number` |

### `ResourceTag`

Returned by `resources.listTags`, `resources.walkTags`.

| Field | Type |
| ----- | ---- |
| `assignmentId` | `string` |
| `namespaceType` | `string \| null` |
| `namespaceId` | `string \| null` |
| `assignedBy` | `string \| null` |
| `assignedAt` | `Date` |
| `tag` | `Tag` |

### `ResourceTagsReplaceResult`

Returned by `resources.replaceTags`.

| Field | Type |
| ----- | ---- |
| `created` | `number` |
| `removed` | `number` |
| `tags` | `Tag[]` |

### `HealthStatus`

Returned by `health.live`, `health.ready`.

| Field | Type |
| ----- | ---- |
| `ok` | `boolean` |
| `status` | `HealthState` |
| `httpStatus` | `number` |

### `Assignment`

Held in `AssignmentCreateResult`, `BulkAssignResult`.

| Field | Type |
| ----- | ---- |
| `id` | `string` |
| `tenantId` | `string` |
| `applicationId` | `string` |
| `namespaceType` | `string \| null` |
| `namespaceId` | `string \| null` |
| `tagId` | `string` |
| `resourceType` | `string` |
| `resourceId` | `string` |
| `assignedBy` | `string \| null` |
| `assignedAt` | `Date` |

## Refusals

A call the SDK can tell is wrong rejects with `OctonomyUsageError` before any I/O. Its `reason` is one
of `namespace_on_v1`, `include_global_on_v1`, `invalid_namespace`, `invalid_header_value`,
`invalid_path_segment`, `missing_argument`, `surplus_argument`, `invalid_slot`, `unknown_key`,
`request_option_in_params`, `invalid_param_value` or `unserializable_body`, and its `fix` says what to
change. `verifyWebhook` adds `invalid_webhook_secret`, `invalid_webhook_body` and `no_web_crypto`
([Webhooks](#webhooks)). The constructor throws `OctonomyConfigError` for a bad config (an unknown key such as the
retired `adapter`, an unsafe header value, a `baseUrl` with credentials, a query or a fragment, a
browser runtime without `allowBrowser: true`). Neither error shows the token or URL credentials.

## Responses

- **Single resource:** the model object (e.g. `Tag`) unwrapped from the server's `{data: {...}}`,
  camelCase, timestamps as `Date`. On v2, `Tag` and `Vocabulary` carry `namespaceType` and
  `namespaceId` (both null outside a namespace, and always null on v1).
- **List:** `Page<T>` = `{ data: T[]; pagination: { limit, offset, count, next, previous } }`.
- **Delete:** resolves to `void` (deactivation on the server).
- **Resource tags:** `resources.replaceTags()` resolves to `{ created, removed, tags }`: the counts of
  assignments made and deleted, and the tags the resource has afterwards in that application and the
  request's namespace (plain `Tag` models). The spec documents an array of `ResourceTag`; the SDK
  follows the server.
- **Assignments:** `create()` resolves to `{ assignment, created }`: `created` is true on the
  server's 201 and false on its 200, when the tag was already on the resource. `remove()` resolves to
  `void`, also when no such assignment existed: the server answers 204 either way. The bulk writes
  resolve to their counts (`BulkAssignResult`, `BulkRemoveResult`); the spec documents an array and
  no body, and the SDK follows the server ([spec-divergences.md](spec-divergences.md)).
- **Audit logs:** `AuditLog` rows, newest first. `action` and `entityType` are open: a value a newer
  server adds decodes as a plain string. Filters match exactly; `tagId` and `operationId` must be
  UUIDs, since on 3.2.2 any other value answers HTTP 500 ([spec-divergences.md](spec-divergences.md)).
  A namespaced read must name its `applicationId`, and with `includeGlobal` adds that application's
  global rows only: rows with no application never appear in it. `changes` and `metadata` are plain objects, as the server
  recorded them. The `actorId` filter matches the recorded actor (`AuditLog.actorId`); it is not the
  `actorId` request option, which sends `X-Actor-ID` for the call itself, and a call may set both.
- **Health:** a bare `{ status }`, the one body without an envelope, read into `HealthStatus`
  ([Health probes](#health-probes)).
- **Errors:** `{ error: { code, message, details, request_id } }` → a typed `ApiError` subclass.
- **Malformed 2xx:** a success response missing its `{data}` / `{data, pagination}` envelope throws
  `OctonomyMalformedResponseError` (`statusCode`, `requestId` from the `X-Request-ID` header) instead
  of returning an empty model or page. It is not an `ApiError`: the server reported success, but the
  body breaks the contract, usually because `baseUrl` points somewhere other than the API or the
  server runs a release this SDK does not support.
- **Strict decoding:** every field a model declares must arrive with its documented JSON type, or
  the call rejects with `OctonomyMalformedResponseError` reason `decode`, naming the field's path
  (`data[1].usage_count: expected a non-negative integer, got a string`). Timestamps must be RFC 3339
  (microseconds are truncated to milliseconds). Fields the SDK does not declare are ignored, so a
  newer server can add fields without breaking a client. `Tag.parentId` and `Tag.vocabularyId` read
  as null when the server omits them, as it does for a null value.

## Error codes → classes

| Code | HTTP | Class |
| ---- | ---- | ----- |
| `validation_error`, `tenant_mismatch`, `application_mismatch`, `inactive_tag`, `namespace_invalid` | 400 | `ValidationError` |
| `namespace_not_supported` | 400 | `UnsupportedApiVersionError` |
| `ambiguous_resolution` | 400 | `AmbiguousResolutionError` |
| `authentication_required` | 401 | `AuthenticationError` |
| `forbidden` | 403 | `ForbiddenError` |
| `namespaced_writes_disabled` | 403 | `FeatureDisabledError` |
| `not_found` | 404 | `NotFoundError` |
| `conflict`, `scope_immutable` | 409 | `ConflictError` |
| `namespace_api_disabled` | 503 | `FeatureDisabledError` |
| (unknown code, or no envelope) | 400/401/403/404/409 | the class for that status |
| (unknown code, or no envelope) | any other | `ApiError` |

Every `ApiError` exposes `statusCode`, `code`, `serverMessage`, `details`, `requestId` (the
envelope's, else the `X-Request-ID` response header), `context`, `sideEffects`, `retryable`, `fix` and
`docsUrl`. The string codes are available as `ErrorCode`. [`errors.md`](errors.md) lists every code
and SDK reason with its Fix and retry policy.

