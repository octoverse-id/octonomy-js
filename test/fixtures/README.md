# Captured server fixtures

Each `v1/<resource>/<case>.json` file is one request/response pair captured from a real Octonomy
server. Tests replay the `response` through the mock axios adapter (`fixture()` + `replay()` in
`test/helpers.ts`) and check the SDK sent the captured `request` (`expectCapturedRequest()`).

**Success responses in tests come from these files, never from hand-written bodies**, so a test cannot
agree with its author instead of with the server. That is how octonomy-js#49 shipped: the tests mocked
a bare resource, the server wraps it in `{"data": {...}}`, and both create/get/update suites passed
while returning empty models. Only shapes a conforming server cannot produce (a missing envelope, for
example) are written by hand, in `test/transport.test.ts`.

## Provenance

| | |
| - | - |
| Source | [`octoverse-id/octonomy-php`](https://github.com/octoverse-id/octonomy-php) `resources/fixtures/` at commit `35f2f79e18c368469bdb716f0adf1d2480218826` |
| Server | Octonomy `3.2.2`, image `ghcr.io/octoverse-id/octonomy:3.2.2@sha256:9ccf69eb81d085a2932b320d5c04305a32f46ae23ca4b67a430639b806a13187` |
| Generator | octonomy-php `scripts/capture-fixtures.php` (ids, times and request ids are normalized) |
| License | Apache-2.0, same as this repository |

The files are byte-identical to the source; each matches the `sha256` recorded for it in the source
`resources/fixtures/manifest.json`. Biome skips this directory (`biome.json`) so formatting never
changes them.

## Refreshing

Copy the files again from the octonomy-php commit that captured the new server release, check them
against that commit's `manifest.json`, and update the table above. Do not edit a fixture by hand: if a
test needs a case that isn't captured, add it to octonomy-php's capture script first.
