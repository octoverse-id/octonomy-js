# Contributing to octonomy-js

Thanks for contributing! This is the official TypeScript SDK for the Octonomy taxonomy service — a
hand-written client with no runtime dependencies (it uses the platform `fetch`). Please keep it that way.

## Getting started

```bash
git clone https://github.com/octoverse-id/octonomy-js.git
cd octonomy-js
npm ci --ignore-scripts
npm test
```

Install with `--ignore-scripts`, as CI does, so no dependency's install script runs on your machine.

Developing needs Node 22.18+ or 24.11+, because the build tool (tsup 9) does. The published
package itself supports Node 22.0.0 and later. CI's `floor` job installs the built tarball on Node
22.0.0, and `make floor-check` runs the same check on your Node. There are no runtime dependencies;
everything installed is a devDependency.

## Quality gates

Run these before opening a PR; CI runs the same checks and must pass before merge:

```bash
npm run lint        # Biome (lint + format check)
npm run typecheck   # tsc --noEmit
npm test            # Vitest
npm run build       # tsup (dual ESM + CJS + .d.ts)
npm run check:docs  # builds, then type-checks the README and guide snippets and checks their links
```

`npm run check` bundles lint + typecheck + test + the docs check; `make release-check` runs the full
pre-release gate. With Docker and curl, `make examples` runs every example in `examples/` twice
against a local Octonomy, and `make harness-up && make test-integration` runs the integration suite
([docs/development.md](docs/development.md#a-real-octonomy-in-docker)).
Apply formatting/lint fixes with `npm run format` or `npm run lint:fix`.

## Coding conventions

These mirror [AGENTS.md](AGENTS.md):

- `strict` TypeScript, **no `any`** (use `unknown` + narrowing from `src/internal.ts`).
- **No runtime dependencies**; the transport uses the platform `fetch`.
- One file per resource service (`src/resources/*.ts`), reached from a property on `Octonomy`.
- Methods take path ids first, then one params object, then `options?: RequestOptions` last; all
  return `Promise`, except the `walk*()` methods, which return an async iterator.
- Services read a 2xx only through `Transport.one()` / `many()` / `none()`, which check the
  `{data}` / `{data, pagination}` envelope; list methods return `Page<T>`.
- Non-2xx responses reject with typed errors extending `ApiError`; never return error codes.
- Public types are camelCase; per-resource mappers translate to/from the snake_case wire format and
  omit `undefined` keys.
- Keep types faithful to the vendored specs, `docs/openapi-v2.yaml` and `docs/openapi.yaml`; where
  the server differs, follow the server and add a row to `docs/spec-divergences.md`.
- Every public export has a doc comment, and is re-exported from `src/index.ts`.

## Testing expectations

- Vitest + a fake `fetch` (`test/helpers.ts` → `makeClient`). Assert request
  method/path/headers/query/body and the decoded response.
- Replay success responses from the captured server fixtures in `test/fixtures/`; never hand-write a
  success body.
- Cover success, the list envelope + camelCase mapping, and error→class mapping.
- A resource also gets integration tests in `test/integration/`, run against a real Octonomy.
- Snippets in the README and `docs/guide.md` must type-check; examples import
  `@octoverse-id/octonomy`, never `../src`, and must print the same output when run twice.

## Branches, commits, and PRs

- Branch names follow [Conventional Branch](https://conventional-branch.github.io/):
  `<type>/<description>`, types `feature|feat|bugfix|fix|hotfix|release|chore`.
- For planned work tracked by an issue, use `<type>/<issue-number>-<description>` and put
  `Closes #<n>` in the PR body.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/).
- Fill out the PR checklist (lint, typecheck, test, build, docs, CHANGELOG).

## Changelog and versioning

- Add a bullet under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) for any user-facing change.
- **Do not** bump the version in feature/fix PRs. Version bumps happen only in a dedicated
  `release/<version>` PR — see [docs/versioning.md](docs/versioning.md) and
  [docs/release.md](docs/release.md).

## Security

Please report vulnerabilities privately — see [SECURITY.md](SECURITY.md). Do not open a public issue
for security problems.
