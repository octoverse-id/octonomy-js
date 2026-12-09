# Spec divergences

The vendored specs, [`openapi.yaml`](openapi.yaml) (v1) and [`openapi-v2.yaml`](openapi-v2.yaml) (v2),
are byte-identical to the Octonomy server's at tag `v3.2.2` (`test/vendored.json` pins each file by
sha256). drf-spectacular generates them from the server's serializers, so they miss what the views and
the response helpers do around those serializers. Where the live server differs from its spec, the SDK
follows the server. Each difference is recorded here, with the server code (at commit `872837b`) and
the captured fixture (under `test/fixtures/`) that show it.

`test/spec-coverage.test.ts` reads the [Inputs](#inputs) table together with both specs. Review a change
to this page as you would a change to code.

## Responses

| Operation | The spec says | The server sends | Evidence |
| --------- | ------------- | ---------------- | -------- |
| Every single-resource read and write | the bare model | `{"data": {...}}` | `octonomy/core/responses.py`; `v2/tags/get.json` |
| Every list | a bare array of models | `{"data": [...], "pagination": {"limit", "offset", "count", "next", "previous"}}` | `octonomy/core/pagination.py`; `v2/tags/list.json` |
| Every error | `ErrorResponse` at 503 only (and 409 on a PATCH) | the same `{"error": {...}}` body at 400, 403, 404, 409 and 503 | `v2/errors/*.json` |
| `POST /tag-assignments/bulk-assign` | an array of `Assignment` | `{"data": {"created", "existing", "skipped", "assignments"}}`: three counts and the assignments | `v2/tag-assignments/bulk-assign.json` |
| `POST /tag-assignments/bulk-remove` | no body schema | `{"data": {"removed"}}`: a count | `v2/tag-assignments/bulk-remove.json` |
| `POST /resources/{resource_type}/{resource_id}/tags` (replace) | an array of `ResourceTag` | `{"data": {"created", "removed", "tags"}}`: two counts and the resource's tags | `v2/resources/replace.json` |
| Every Tag (`Tag`, and the tags inside other models) | `parent_id` and `vocabulary_id` required, nullable | each key omitted when its value is null: a dotted source through a nullable relation (`"parent.id"`), which DRF skips when it reaches `None` | `octonomy/tags/serializers.py`; `v2/tags/update-clear.json` |
| `GET /health/live`, `GET /health/ready` | no body | a bare `{"status": "ok"}` with no envelope; `ready` answers 503 `{"status": "unavailable"}` when a dependency is down | `health/*.json` |

A missing credential answers 403 `authentication_required`, not 401 (`v2/errors/authentication-required.json`).
The SDK maps the error by its code, so it is still an `AuthenticationError`.

## Requests

| Operation | The spec says | The server reads | Evidence |
| --------- | ------------- | ---------------- | -------- |
| `DELETE /tag-assignments` | no request body | a JSON body: `application_id`, `tag_id`, `resource_type`, `resource_id` | `AssignmentDeleteSerializer(data=request.data)`, `octonomy/assignments/views.py:91`; `v2/tag-assignments/delete.json` |
| `POST /resources/{resource_type}/{resource_id}/tags` (replace) | `resource_type` and `resource_id` in the body as well as the path | the path's values, which replace any the body sends | `octonomy/assignments/views.py:237`; `v2/resources/replace.json` |
| `POST /tags`, `POST /vocabularies`, `POST /tag-aliases` | `application_id` in the query and in the body | the body's; in a namespace, a query value is copied into a body that has none, and a global create does not copy it | `create_payload_with_scope`, `octonomy/core/selectors.py:129` |
| The assignment writes (`POST /tag-assignments`, `DELETE /tag-assignments`, `POST /tag-assignments/bulk-assign`, `POST /tag-assignments/bulk-remove`, `POST /resources/{resource_type}/{resource_id}/tags`) | `application_id` in the query and in the body | the body's, which is required; a query value only joins the token's grant check, and nothing copies it | `application_ids_from_request`, `octonomy/core/auth.py:152`; `octonomy/assignments/views.py` |
| The audit-log lists (`GET /audit-logs`, `GET /tags/{tag_id}/audit-logs`, `GET /resources/{resource_type}/{resource_id}/audit-logs`) | `tag_id` and `operation_id` filters as plain strings | each value matched against a UUID column: one that is not a UUID raises an unhandled error, answered as HTTP 500 with Django's HTML page, not an empty page | `filter_audit_logs`, `octonomy/audit/selectors.py:24`; `js/v2/audit-logs/invalid-uuid-filter.json` |
| Every update (`PATCH`) | `application_id` in the query and in the body | the query value scopes the lookup; a body value that differs from the resource's answers 409 `scope_immutable` | `guard_scope_immutable`, `octonomy/core/selectors.py:229` |

## Inputs

Each row is a spec input the SDK does not expose, or an input the SDK sends that the spec lacks. The
spec-coverage test fails on a spec input that is neither an SDK field nor a row here, and on a row the
SDK contradicts. Operations use the spec's path under `/api/{v}`; an input is `query <name>` or
`body <name>`; the SDK column is `not exposed` or `sent, not in the spec`.

| Operation | Input | SDK | Why |
| --------- | ----- | --- | --- |
| `POST /tags` | `query application_id` | not exposed | The server copies it into the body only in a namespace, so `create()` sends `applicationId` in the body, where it scopes every create. |
| `POST /vocabularies` | `query application_id` | not exposed | As for `POST /tags`. |
| `PATCH /tags/{tag_id}` | `body application_id` | not exposed | A resource's scope cannot change: a different value answers 409 `scope_immutable` and the same one changes nothing. `update()` sends `applicationId` as the query parameter that scopes the lookup. |
| `PATCH /vocabularies/{vocabulary_id}` | `body application_id` | not exposed | As for `PATCH /tags/{tag_id}`. |
| `POST /tag-aliases` | `query application_id` | not exposed | As for `POST /tags`. |
| `PATCH /tag-aliases/{alias_id}` | `body application_id` | not exposed | As for `PATCH /tags/{tag_id}`. |
| `POST /tag-assignments` | `query application_id` | not exposed | The server reads the body's `application_id`, which is required; a query value only joins the token's grant check (`application_ids_from_request`, `octonomy/core/auth.py:152`), and nothing copies it into the body. |
| `DELETE /tag-assignments` | `query application_id` | not exposed | As for `POST /tag-assignments`. |
| `DELETE /tag-assignments` | `body application_id` | sent, not in the spec | The request body the spec omits (see [Requests](#requests)). |
| `DELETE /tag-assignments` | `body tag_id` | sent, not in the spec | As for `body application_id`. |
| `DELETE /tag-assignments` | `body resource_type` | sent, not in the spec | As for `body application_id`. |
| `DELETE /tag-assignments` | `body resource_id` | sent, not in the spec | As for `body application_id`. |
| `POST /tag-assignments/bulk-assign` | `query application_id` | not exposed | As for `POST /tag-assignments`. |
| `POST /tag-assignments/bulk-remove` | `query application_id` | not exposed | As for `POST /tag-assignments`. |
| `POST /resources/{resource_type}/{resource_id}/tags` | `query application_id` | not exposed | As for `POST /tag-assignments`. |
| `POST /resources/{resource_type}/{resource_id}/tags` | `body resource_type` | not exposed | The path names the resource, and its values replace the body's (see [Requests](#requests)). |
| `POST /resources/{resource_type}/{resource_id}/tags` | `body resource_id` | not exposed | As for `body resource_type`. |
