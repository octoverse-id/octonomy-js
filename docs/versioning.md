# Versioning Policy

`octonomy-js` follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html). This document is the
source of truth for how a change maps to a version bump.

## Version surfaces

| Surface | Where | Meaning |
| ------- | ----- | ------- |
| **SDK version** | `package.json` `version` (canonical for npm) + git tag `vX.Y.Z`, `vX.Y.Z-alpha.N` or `vX.Y.Z-rc.N` | SemVer for the SDK and CHANGELOG. |
| **Runtime constant** | `src/version.ts` `VERSION` | Mirrors `package.json`; used in the default User-Agent. Declared `VERSION: string`, so a version bump leaves the public-API report unchanged. |
| **Targeted server contract** | this document + the vendored `docs/openapi-v2.yaml` and `docs/openapi.yaml` | Which Octonomy REST contract the SDK is written against (currently **v2**, with v1 for older servers; specs from server `3.2.2`). |

The SDK versions **independently** of the Octonomy server. `make version-check` (`TAG=<tag>` to name
one) asserts that `package.json`, both copies in `package-lock.json` and `src/version.ts` agree, that
`CHANGELOG.md` has a dated heading for the version, that the README install line matches the
version's stage, and that the README's links into the repository name the version's tag.

## Prereleases and dist-tags

A release is `X.Y.Z`, `X.Y.Z-alpha.N` or `X.Y.Z-rc.N`; no other prerelease label is releasable.
Prereleases go to the npm dist-tag `next` and stable versions to `latest`, which only ever names a
stable version (barring a recorded recovery, [release.md](release.md#recovery)). The README install
line follows the stage: `npm install @octoverse-id/octonomy@next` for a prerelease and
`npm install @octoverse-id/octonomy` for a stable version.

The road to `1.0.0` is `1.0.0-alpha.1` (a public preview on `next`), then `1.0.0-rc.1` (freezes the
public-API report; after it, a change to the report ships only in another rc), then `1.0.0`, which
carries no code change since the last rc. [release.md](release.md#stages) gives each stage's
dist-tag, install line and CHANGELOG section.

## Pre-1.0 (current: 0.x)

While the SDK is `0.x`, the public API may still change between minor versions as resource coverage is
filled in. We still record every user-facing change in the CHANGELOG and avoid gratuitous breakage.

## Bump rules

Decide the bump from the **most significant** change in the release.

### PATCH — `0.1.x` / `1.0.x`
Backward-compatible **bug fixes**. No change to the public API.
- Examples: fix a header, correct envelope parsing, fix a query param name.

### MINOR — `0.x.0` / `1.x.0`
Backward-compatible **additions** to the public API.
- Examples: a new resource service, a new method, a new optional field on a `*Params` type, a new
  error class.
- In `1.x`, existing callers keep compiling and working unchanged. In `0.x`, additive is preferred but
  a necessary breaking change may ride a minor bump (documented in the CHANGELOG).

### MAJOR — `x.0.0`
Backward-**incompatible** changes to the public API once the SDK is `1.0.0`.
- Examples: removing/renaming an export, changing a method signature, changing a model's field types,
  changing the module/exports layout.

## Server support

| SDK `apiVersion` | URL | Verified | Expected to work, not verified |
| ---------------- | --- | -------- | ------------------------------ |
| `"v2"` (default) | `/api/v2` | server `3.2.2` | servers `2.0.0` to `3.2.1` |
| `"v1"` | `/api/v1` | server `3.2.2`'s v1 API | servers older than `2.0.0` |

v2 adds namespaces (`RequestOptions.namespace`) and `includeGlobal`; on `"v1"` the SDK refuses both
before sending.

**Verified** means server `3.2.2` (tag `v3.2.2`, image digest in `test/vendored.json`): the vendored
specs come from that tag, every success body in the tests replays a response captured from it, and
the integration suite runs against its image. The other rows are untested. Responses are decoded
strictly, so an older server that omits a field this SDK declares fails the call with
`OctonomyMalformedResponseError` reason `decode`, naming the field: report it as a bug. Two known
differences matter for older servers: the tags list has a deterministic order only from `3.2.1`, so a
multi-page walk of tags on an older server can repeat or miss tags; and through `3.2.1`,
`/health/ready` could pass for up to a minute after the server lost its database.

The sibling SDKs target the same surface:

| SDK | Release line | Default API | Older servers |
| --- | ------------ | ----------- | ------------- |
| octonomy-js | `1.x`, from `1.0.0` | `/api/v2`, server `2.0.0` or later | `apiVersion: "v1"` |
| octonomy-php | `2.x` | `/api/v2`, server `2.0.0` or later | v1 |
| octonomy-go | `2.x` | `/api/v2`, server `2.0.0` or later | v1 |

## Node.js support

`engines.node` is `>=22`. CI builds and tests on Node.js 22 and 24, and its `floor` job installs the
packed tarball on Node.js 22.0.0, with no dev tooling, imports and requires it and makes one request
(`make floor-check`). The [proxy recipe](guide.md#sending-requests-through-a-proxy) needs `undici@8`,
so Node.js 22.19.0 or later; CI's `proxy` job runs it as written on 22.19.0 and 24 (`make proxy-check`).
Node.js 20 reached its upstream
end-of-life on 2026-04-30, and the next majors of the build and test toolchain drop it. A Node.js line
past its end-of-life may be dropped in a minor release, announced in the CHANGELOG one minor release
ahead.

## Deprecation

A deprecated API keeps working until the next major release. It carries a `@deprecated` doc tag naming
its replacement, so editors show it on hover, and the CHANGELOG gets a "Deprecated" entry at least one
minor release before the major that removes it.

## Server changes and the SDK version

The server keeps each URL contract (`/api/v1`, `/api/v2`) stable across its releases, so a server
minor or patch release is additive. Surfacing a new field, parameter or endpoint is a **minor** SDK
bump. How the SDK reads a change it does not know yet:

- **A new response field** is ignored until a release declares it. Decoding is strict only for the
  fields a model declares (`docs/api.md`, "Strict decoding").
- **A new value of an informational enum** (a scope type, an audit action, a health status) decodes
  as a string: those fields are typed `OpenEnum<T>`, which keeps the known values for editor hints
  and admits any other string.
- **A new tag-resolution `matched_type`** is a breaking server change. The SDK narrows the resolved
  model on that discriminant, so an unknown value fails to decode rather than reaching code that
  assumes one of the known shapes.
- **A removed or retyped field** is a breaking server change: the call rejects with
  `OctonomyMalformedResponseError` reason `decode`, naming the field.

When targeting a new server release, re-vendor the specs and fixtures (`AGENTS.md`, "Local
Development"), update the table above, and review `docs/spec-divergences.md`.

## Where this shows up

- **Per PR:** keep `CHANGELOG.md` `[Unreleased]` current. Do **not** bump the version in feature/fix
  PRs.
- **At release time:** the version bump (`package.json` + `src/version.ts`) and the git tag happen in a
  dedicated release PR — see the runbook in [`release.md`](release.md).
