# Captured server fixtures

Each `<surface>/<resource>/<case>.json` file (`v1/`, `v2/`, `health/`) is one request/response pair
captured from a real Octonomy server. Tests replay the `response` through the fake `fetch`
(`replay(fixture(name))` in `test/corpus.ts`) and check that the SDK sent the captured `request`
(`expectCapturedRequest()` in `test/helpers.ts`: method, path, query, body, tenant and namespace
headers).

**Every 2xx reply in a test comes from `test/corpus.ts`, never from a hand-written body**, so a test
cannot agree with its author instead of with the server. That is how octonomy-js#49 shipped: the tests
mocked a bare resource, the server wraps it in `{"data": {...}}`, and both create/get/update suites
passed while returning empty models. The fake `fetch` refuses any other 2xx. The sources:

| Source | What it replays |
| ------ | --------------- |
| `replay(fixture(name))` | A file in this directory, as the server sent it. |
| `vector(name)` | A response from octonomy-go's behavior vectors (`test/vectors/behavior_vectors.json`), with the padded and nested bodies its README describes built out. |
| `completed(name, model, page?)` | A success vector whose sparse rows are filled from a captured fixture's resource (and its pagination from `page`), never overriding a field the vector sets. For the vectors this SDK decodes more strictly than octonomy-go. |
| `mutated(fixture, change)` | A fixture with one recorded change (a field dropped or retyped, an unknown field added), for decoder tests. |
| `malformed(label, response)` | A named shape no conforming server sends, such as a proxy's HTML page. |

## Provenance

| | |
| - | - |
| Fixtures | [`octoverse-id/octonomy-php`](https://github.com/octoverse-id/octonomy-php) `resources/fixtures/` at commit `35f2f79e18c368469bdb716f0adf1d2480218826` |
| Behavior vectors | [`octoverse-id/octonomy-go`](https://github.com/octoverse-id/octonomy-go) `testdata/behavior_vectors.json` at commit `676486caf50bbdc0dd9655f09e228e086411f6ca` |
| Signature vectors | [`octoverse-id/octonomy-go`](https://github.com/octoverse-id/octonomy-go) `webhook/testdata/signature_vectors.json` at commit `676486caf50bbdc0dd9655f09e228e086411f6ca`, the file octonomy-php vendors too. octonomy-go's `generate_vectors.py` writes it with the server's own signing code (`octonomy/events/dispatch.py::_webhook_signature`). `test/webhook.test.ts` maps each vector's language-neutral `reason` to this SDK's outcome, and fails on a vector it has not classified. |
| Specs | [`octoverse-id/octonomy`](https://github.com/octoverse-id/octonomy) `docs/openapi.yaml` and `docs/openapi-v2.yaml` at tag `v3.2.2` (commit `872837b8b6e67ad36b83d01a9540c3bcc87efb60`) |
| Server | Octonomy `3.2.2`, image `ghcr.io/octoverse-id/octonomy:3.2.2@sha256:9ccf69eb81d085a2932b320d5c04305a32f46ae23ca4b67a430639b806a13187` |
| Generator | octonomy-php `scripts/capture-fixtures.php` (ids, times and request ids are normalized) |
| License | Apache-2.0, same as this repository |

`test/behavior-vectors.test.ts` gives every behavior vector a committed row in
`test/behavior-vectors.table.ts`: **adopt** (this SDK reaches octonomy-go's outcome, or for a refusal
one `REASONS` lists), **strict** (it decodes more strictly, and reaches Go's outcome once `completed()`
fills the vector), **diverge** (a named plan decision) or **n/a** (the input has no form in this API).
Every response vector, and every request vector with a form here, runs on each surface it names and
is held to its row; an n/a vector does not run. The test fails on a vector without a row, a row
without a vector, a reason `REASONS` does not classify, or a vector field the runner does not model,
so a new vendored vector needs a row.

Every vendored file is byte-identical to its source. `test/vendored.json` records each one's
repository, commit, upstream path and sha256:

- `test/corpus.test.ts` checks each file against its sha256, and that the manifest lists exactly the
  files on disk, offline on every test run.
- `make verify-corpus` re-fetches each file from its repository at its commit and checks the same
  sha256, so a fixture edited together with its manifest entry still fails.

Biome skips this directory, `test/fixtures-js/`, `test/vectors/` and the specs (`biome.json`), so formatting never changes
them.

## Refreshing

Copy the files again from the octonomy-php commit that captured the new server release, update
`test/vendored.json` (the `server` block and each file's entry) and the table above, and run
`make verify-corpus`, then `make fixtures` for the extension below. Do not edit a fixture by hand: if
a test needs a case that isn't captured, add it to octonomy-php's capture script, or to this
repository's when the case is the SDK's own.

## The JS-owned extension (`test/fixtures-js/`)

The exchanges the vendored corpus lacks, captured by this repository from the same server release:

| Fixture | Why it is captured here |
| ------- | ----------------------- |
| `js/v2/errors/namespace-invalid` | `namespace_invalid` (a namespace type without its id). The SDK refuses that before sending, so only a raw request provokes it. |
| `js/v2/errors/scope-immutable` | `scope_immutable` (a PATCH body moving a row to another application). The SDK sends `applicationId` on an update as the query selector, never in the body. |
| `js/v2/errors/unknown-route` | The 404 for a route the server lacks: Django's HTML page, no envelope, since 3.2.2 has no `handler404`. A server older than 2.0.0 answers every v2 request this way; no 1.x image is published, so it is captured from 3.2.2. |
| `js/v2/tag-resolution/no-match` | `tags.resolve` on a slug nothing matches: `validation_error` on `slug`, not a 404. |
| `js/v2/tag-resolution/type-ambiguous` | `tags.resolve` on a slug naming tags of two types: `validation_error` on `type`. |
| `js/v2/tag-assignments/remove-missing` | `assignments.remove` of an assignment that does not exist: 204, as for one that does. |
| `js/v2/resources/replace-empty` | `resources.replaceTags` naming no tags: every tag removed (`created` 0, `removed` 1, `tags` empty). |
| `js/v2/audit-logs/forbidden` | `auditLogs.list` with the harness's `tags:read`-only token: 403 `forbidden`, the scope missing. The vendored `forbidden` capture is the other 403, a namespace the token is not granted. |
| `js/v2/audit-logs/invalid-uuid-filter` | `auditLogs.list` with a `tagId` that is not a UUID: HTTP 500 with Django's HTML page, not an empty page (`docs/spec-divergences.md`). |
| `js/v2/tag-assignments/bulk-assign-unknown-tag` | `assignments.bulkAssign` naming one unknown tag id: `validation_error` on `tag_ids`, and nothing assigned. |

`ambiguous_resolution` has no capture: on 3.2.2 it is unreachable over HTTP. Without an
`application_id` only shared rows are searched, so no slug can tie across applications
(`octonomy/tags/alias_services.py`, the comment above `unique_resolution_match`). Its mapping is
tested with a built envelope.

`make fixtures` boots a harness of its own (`scripts/octonomy-harness.sh`, prefix
`octonomy-js-fixtures`, port 8002), runs `scripts/capture-fixtures.ts` against it with raw `fetch`
(never the SDK), and removes it. The capture normalizes ids, request ids, timestamps and the base URL
exactly as octonomy-php's does, so a second run writes the same bytes. A body that is not JSON is
recorded as its text, and `replay()` sends it as is. `test/fixtures-js/manifest.json` records the
server image and each file's sha256; `test/corpus.test.ts` checks both, and that the image is the one
`test/vendored.json` pins. CI's `integration` job runs `make fixtures` and fails unless it writes the
committed bytes, so a hand edit fails even with its manifest entry edited. Commit a refresh in a PR
of its own. Set `OCTONOMY_FIXTURES_PORT` when port 8002 is taken.
