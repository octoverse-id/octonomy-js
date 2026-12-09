# Roadmap

Every REST operation of Octonomy server 3.2.2 is implemented: the foundation (transport, auth,
errors, pagination), **Vocabularies**, **Tags**, **Tag aliases** (with slug resolution), **Tag
assignments**, **Resource tags**, **Audit logs** and the **Health** probes, plus webhook signature
verification (`verifyWebhook`). The release work that remains is tracked in
[EPIC #51](https://github.com/octoverse-id/octonomy-js/issues/51); typed webhook events (TODO-5) and
timestamped signatures, which need a server release (TODO-7), are in [`TODOS.md`](../TODOS.md). When
the server gains an endpoint, add it with the recipe below.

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
