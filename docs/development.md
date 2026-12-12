# Development

## Setup

```bash
git clone https://github.com/octoverse-id/octonomy-js.git
cd octonomy-js
npm ci --ignore-scripts   # or: make install
npm test
```

Requires Node 22+. There are no runtime dependencies; dev tools (TypeScript, tsup, Vitest, Biome)
install with `npm ci --ignore-scripts`.

Install with `--ignore-scripts`, as CI does: no dependency's `preinstall`, `install` or `postinstall`
script runs on your machine. The SDK's own toolchain needs none of them (the esbuild and Biome binaries
arrive as optional platform packages). Use `npm ci`, not `npm install`, so the lockfile is installed as
committed.

## Quality gates

```bash
npm run lint        # Biome (lint + format check)
npm run lint:fix    # apply lint fixes
npm run format      # apply formatting
npm run typecheck   # tsc --noEmit
npm test            # Vitest
npm run build       # tsup -> dual ESM + CJS + .d.ts
npm run check       # lint + typecheck + test (fast pre-push gate)
```

Release and packaging checks (CI's static job runs the first three):

```bash
make package-check          # build, pack ONE tarball and check it: its files, no install hook, no
                            # dependencies, ESM + CJS load by package name, publint, attw
make release-tooling-check  # prove the release scripts pass and fail as documented
make actionlint             # lint the workflows (actionlint on PATH; with shellcheck, their scripts)
make version-check          # the version stamps, CHANGELOG and README install line agree (TAG=<tag>)
make promotion-check TAG=vX.Y.Z  # a stable release changes only release metadata since its last rc
```

`make release-check` runs the full pre-release gate (lint, typecheck, test, package-check,
release-tooling-check, version-check). [release.md](release.md) is the release runbook.

## Testing approach

Tests use a fake `fetch` (via `test/helpers.ts` → `makeClient`) so no network is involved. It answers
from a queue of canned responses and fails on any request beyond it:

- **Request side:** method, full URL, `Authorization` and `X-Tenant-ID` headers, query params, and
  JSON body — read back through `lastRequest`, `query`, `jsonBody`, `header`.
- **Response side:** the decoded model / `Page`, camelCase mapping, and error→class assertions via
  `rejects.toBeInstanceOf(...)` or a try/catch on `ApiError`.
- **Captured fixtures:** every 2xx reply comes from `test/corpus.ts`: `replay(fixture(name))` (a real
  server capture in `test/fixtures/`), `vector(name)`, `mutated(fixture, change)` or
  `malformed(label, response)`. The fake `fetch` refuses a hand-written 2xx, and
  `expectCapturedRequest()` checks the SDK sent the captured request. See `test/fixtures/README.md`.

Transport behavior that depends on the platform `fetch` (a closed port, a body the server stops
sending, a DELETE with a JSON body) is tested against a local `http.createServer` on `127.0.0.1:0`,
and timeouts with Vitest fake timers (`test/fetch-transport.test.ts`).

Tests live in `test/*.test.ts` and run under Vitest.

## Running against a local Octonomy

Start an Octonomy server (see that repo's README), create a service token, then run the example:

```bash
OCTONOMY_BASE_URL=http://localhost:8000 \
OCTONOMY_TOKEN=svc_... \
OCTONOMY_TENANT_ID=acme \
npx tsx examples/quickstart.ts
```

## Keeping the contract current

`docs/openapi-v2.yaml` and `docs/openapi.yaml` are vendored byte for byte from a server release tag,
with the fixtures octonomy-php captured from that release; `test/vendored.json` records where each file
came from and its sha256. When targeting a new server release:

1. Copy both specs from the server's release tag and the fixtures from the octonomy-php commit that
   captured that release; update `test/vendored.json`.
2. Run `make verify-corpus`, which re-fetches every file from its recorded commit and compares
   sha256s.
3. Run `make check`. `test/spec-coverage.test.ts` names any new operation or input the SDK does not
   cover; reconcile the model types and decoders, and review
   [spec-divergences.md](spec-divergences.md).
4. Record the release in [versioning.md](versioning.md).
