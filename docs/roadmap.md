# Roadmap

The foundation (transport, auth, errors, pagination) and the **Vocabularies**, **Tags** and **Tag
aliases** resources, with slug resolution, are implemented. The resources below are queued for future work. Each is a self-contained unit that
follows the established pattern.

## How to add a resource (the recipe)

Copy `src/resources/tags.ts` (+ `test/tags.test.ts`) as the template, then:

1. Read the matching schema(s) in [`openapi-v2.yaml`](openapi-v2.yaml) and the rows of
   [`spec-divergences.md`](spec-divergences.md) that name the endpoint.
2. Add the model interface, `*Params` input types, the `fromApi` mapper, an operation entry per
   endpoint (path segments, `fields` with wire names, and the `one()` / `many()` / `none()` reader
   by the endpoint's response shape; add it to `src/operations.ts`), a walk entry (`pages()`) beside
   each list, and the `*Service` class whose methods delegate to `Caller.call()` (`Caller.walk()`
   for a walk) under the signature rule in AGENTS.md.
3. Wire a property onto `Octonomy` (`src/client.ts`), re-export the new types/class from
   `src/index.ts`, and remove the endpoints from `PENDING` in `test/spec-coverage.test.ts`.
4. Add `makeClient`-based Vitest tests that replay fixtures captured from a real server (see
   [`test/fixtures/README.md`](../test/fixtures/README.md); assert method/path/headers/query/body;
   cover the error envelope), regenerate [`public-api.md`](public-api.md), update
   [`api.md`](api.md)'s tables, and add a `## [Unreleased]` CHANGELOG entry.
5. Extend `test/integration/` against the harness corpus (`make harness-up && make test-integration`),
   and capture any response the vendored corpus lacks with `make fixtures`.

Each item below is a good single GitHub issue (`feature/<n>-<slug>`).

## Tag assignments

Link tags to external resources; idempotent writes (re-assigning returns 200, not 201). Schemas:
`Assignment`, `AssignmentWrite`, `BulkAssign`, `BulkRemove`.

- `client.assignments.create()` → POST `/tag-assignments`
- `client.assignments.remove()` → DELETE `/tag-assignments`
- `client.assignments.bulkAssign()` → POST `/tag-assignments/bulk-assign`
- `client.assignments.bulkRemove()` → POST `/tag-assignments/bulk-remove`

Note: assignment writes accept `tagId`, `aliasId`, or `aliasSlug`. Watch for the
`application_mismatch` and `inactive_tag` error codes (already on `ErrorCode`).

## Resource tags

Read or replace the full tag set on a resource. Schemas: `ResourceTag`, `ResourceReplace`,
`TagResource`.

- `client.resources.listTags(type, id)` → GET `/resources/{resource_type}/{resource_id}/tags`
- `client.resources.replaceTags(type, id, ...)` → POST `/resources/{resource_type}/{resource_id}/tags`
- `client.tags.listResources()` → GET `/tags/{tag_id}/resources`

## Audit logs

Append-only mutation history (needs the `audit:read` scope). Schema: `AuditLog`.

- `client.auditLogs.list()` → GET `/audit-logs` (with filters)
- `client.tags.listAuditLogs()` → GET `/tags/{tag_id}/audit-logs`
- `client.resources.listAuditLogs(type, id)` → GET `/resources/{resource_type}/{resource_id}/audit-logs`

## Health

Unauthenticated liveness/readiness probes. These live **outside** `/api/v1`, so they need a small
transport variant (or a dedicated method) that skips the prefix and auth headers.

- `client.health.live()` → GET `/health/live`
- `client.health.ready()` → GET `/health/ready`
