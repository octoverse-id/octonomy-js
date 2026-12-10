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
npm run check:docs  # build, then type-check the README and guide snippets and check their links
npm run check       # lint + typecheck + test + check:docs (the pre-push gate)
```

Release and packaging checks (CI's static job runs the first three):

```bash
make package-check          # build, pack ONE tarball and check it: its files, no install hook, no
                            # dependencies, ESM + CJS load by package name, publint, attw
make release-tooling-check  # prove the release scripts pass and fail as documented
make actionlint             # lint the workflows (actionlint on PATH; with shellcheck, their scripts)
make shellcheck             # lint scripts/*.sh and scripts/octonomy-dev-server (shellcheck on PATH)
make version-check          # the version stamps, CHANGELOG, README install line and README link pins agree (TAG=<tag>)
make promotion-check TAG=vX.Y.Z  # a stable release changes only release metadata since its last rc
```

The packed SDK outside the checkout (each installs the tarball with `--ignore-scripts` into an
empty project, so the package name resolves to what was installed):

```bash
make floor-check  # import + require it and make one request on this Node (CI's floor job: 22.0.0)
make proxy-check  # run the guide's proxy recipe as written through a local forward proxy, with
                  # scripts/proxy-check's pinned undici (CI: Node 22.19.0 and 24)
make smoke        # run the packed README's quickstart twice on the dev server, read-only token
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
  server capture in `test/fixtures/`), `vector(name)`, `completed(name, model, page?)`,
  `mutated(fixture, change)` or `malformed(label, response)`. The fake `fetch` refuses a hand-written 2xx, and
  `expectCapturedRequest()` checks the SDK sent the captured request. See `test/fixtures/README.md`.

Transport behavior that depends on the platform `fetch` (a closed port, a body the server stops
sending, a DELETE with a JSON body) is tested against a local `http.createServer` on `127.0.0.1:0`,
and timeouts with Vitest fake timers (`test/fetch-transport.test.ts`).

Tests live in `test/*.test.ts` and run under Vitest. The integration suite in `test/integration/`
runs against a real server (below) and skips without one.

## A real Octonomy in Docker

`scripts/octonomy-harness.sh` boots Octonomy 3.2.2 and Postgres 16 in Docker, both pinned by digest,
published on `127.0.0.1` only, with the database on a tmpfs. Before it reports ready it applies the
migrations, mints its tokens and proves each one, and seeds a corpus that it reads back with exact
counts. It needs Docker and curl (macOS, Linux or WSL) and is ported from octonomy-php's; the header
of the script lists what this copy adds.

**Try the SDK** (the dev server, `127.0.0.1:8001`):

```bash
make quickstart        # run examples/quickstart.ts, booting the dev server first if none is up
make examples          # run every example twice; fails when a second run prints something else
make dev-server        # boot a fresh one and print its OCTONOMY_* variables as exports
make dev-server-down   # remove it
scripts/octonomy-dev-server run path/to/script.ts   # any script, with OCTONOMY_BASE_URL,
                                                    # OCTONOMY_TOKEN, OCTONOMY_TENANT_ID set
```

A first boot takes about a minute once Docker has the images; a warm `make quickstart` takes about
two seconds, its build included. `run` executes the checkout's own `tsx`, never a package npx would
fetch. The examples import `@octoverse-id/octonomy`; the Make targets point `tsx` at
`examples/tsconfig.json`, which resolves it to the built `dist/` as a user's code would. Against your
own server, set the variables yourself and run
`npm run build && TSX_TSCONFIG_PATH=examples/tsconfig.json npx --no-install tsx examples/quickstart.ts`.

**The integration suite** (the harness, `127.0.0.1:8000`):

```bash
make harness-up         # boot, verify and seed; writes .octonomy-harness.env (git-ignored)
make test-integration   # run test/integration against it
make harness-logs       # its container logs, when something failed
make harness-down       # remove it
```

The suite reads the seeded corpus with exact counts, so keep the dev server for experiments: a
write to the harness fails the suite's next run until `make harness-up` re-seeds it. Its tokens are a
wildcard namespace grant, two exact merchant grants (`harness-merchant-a`, `-b`) and a `tags:read`
token (`OCTONOMY_TEST_READ_TOKEN`), proved to be refused a write. CI's `integration` job runs the suite, then
`make quickstart` cold and warm, and records the boot and quickstart times in the job summary.

**Fixtures** (a harness of its own, `127.0.0.1:8002`): `make fixtures` re-captures
`test/fixtures-js/`; see [test/fixtures/README.md](../test/fixtures/README.md).

Set `OCTONOMY_HARNESS_PORT` when port 8000 or 8001 is taken, and `OCTONOMY_FIXTURES_PORT` for
`make fixtures`'s 8002. Server behaviors the suite pins (ENG-51), checked
against 3.2.2:

- A `limit` above 200 is clamped to 200, and an `offset` past the total answers an empty page with
  the total in `count`.
- An id containing `/` is refused before sending: the server decodes `%2F` into a separator, so
  `GET /api/v2/tags/a%2Fb` answers the unknown-route 404, not `not_found`.
- A route the server lacks answers Django's HTML 404 page with no envelope (3.2.2 has no
  `handler404`; nor had 1.0.0, whose `/api/v2` did not exist). The SDK maps it by status and, on a
  v2 client, hints at `apiVersion: "v1"`. No 1.x image is published, so a 1.x answer cannot be
  captured; the 3.2.2 page stands in for it.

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

`.github/workflows/contract-drift.yml` runs this check weekly. Its read-only job finds the newest
server release, diffs its specs with the vendored ones, runs the integration suite against its image
and runs `make verify-corpus`. A second job, the only one that can write, files an issue, or comments
on the open one, from that result alone.
