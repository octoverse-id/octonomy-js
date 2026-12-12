import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import type { RequestOptions } from "../src";
import { captured, isSourced, vendored } from "./corpus";
import {
  completed,
  expectCapturedRequest,
  type Fixture,
  fakeFetch,
  fixture,
  makeClient,
  malformed,
  mutated,
  replay,
  scopeOf,
  vector,
} from "./helpers";

// The corpus is vendored byte for byte (decision 4): these tests pin every
// file to the manifest, so an edit to a fixture fails here rather than
// quietly changing what "the server sends" means.

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const manifest = vendored();

/** Every file under a directory, as a repository-relative path. */
function filesUnder(directory: string): string[] {
  return readdirSync(`${ROOT}${directory}`, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath.slice(ROOT.length)}/${entry.name}`)
    .sort();
}

describe("the vendored-file manifest (test/vendored.json)", () => {
  it.each(Object.entries(manifest.files))("pins %s to its sha256", (local, entry) => {
    const digest = createHash("sha256")
      .update(readFileSync(`${ROOT}${local}`))
      .digest("hex");

    expect(digest).toBe(entry.sha256);
  });

  it("lists every vendored file and nothing else", () => {
    const onDisk = [
      ...filesUnder("test/fixtures").filter((path) => path !== "test/fixtures/README.md"),
      ...filesUnder("test/vectors"),
      "docs/openapi.yaml",
      "docs/openapi-v2.yaml",
    ].sort();

    expect(Object.keys(manifest.files).sort()).toEqual(onDisk);
  });

  it.each(Object.entries(manifest.files))("records where %s came from", (_local, entry) => {
    expect(entry.repository).toMatch(/^octoverse-id\/octonomy(-go|-php)?$/);
    expect(entry.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(entry.path).not.toMatch(/(^|\/)\.\.?(\/|$)|^\//);
  });

  it("names the server release both specs describe, pinned by digest", () => {
    const v1 = parse(readFileSync(`${ROOT}docs/openapi.yaml`, "utf8")) as {
      info: { version: string };
    };
    const v2 = parse(readFileSync(`${ROOT}docs/openapi-v2.yaml`, "utf8")) as {
      info: { version: string };
    };

    expect(v1.info.version).toBe(manifest.server.version);
    expect(v2.info.version).toBe(manifest.server.version);
    expect(manifest.server.tag).toBe(`v${manifest.server.version}`);
    expect(manifest.server.image).toMatch(
      new RegExp(
        `^ghcr\\.io/octoverse-id/octonomy:${manifest.server.version}@sha256:[0-9a-f]{64}$`,
      ),
    );
  });

  it.each(
    Object.keys(manifest.files)
      .filter((path) => path.startsWith("test/fixtures/"))
      .map((path) => path.slice("test/fixtures/".length, -".json".length)),
  )("reads %s as a request/response pair", (name) => {
    const captured = fixture(name);

    expect(captured.request.method).toMatch(/^(GET|POST|PUT|PATCH|DELETE)$/);
    expect(captured.request.path).toMatch(/^\/(api\/v[12]|health)\//);
    expect(Number.isInteger(captured.response.status)).toBe(true);
    if (!name.startsWith("health/")) {
      // The tenant-mismatch captures send a second harness tenant on purpose.
      expect(captured.request.headers["X-Tenant-ID"]).toMatch(/^harness-(other-)?tenant$/);
    }
  });
});

// The extension this repository captures itself (make fixtures): the exchanges
// the vendored corpus lacks. It is regenerated, never edited: an edit to a
// fixture fails here unless its manifest entry was edited too, and CI's
// integration job re-captures it and requires the committed bytes.
describe("the JS-captured extension (test/fixtures-js/manifest.json)", () => {
  const extension = captured();

  it.each(Object.entries(extension.fixtures))("pins %s to its sha256", (path, digest) => {
    const actual = createHash("sha256")
      .update(readFileSync(`${ROOT}test/fixtures-js/${path}`))
      .digest("hex");

    expect(`sha256:${actual}`).toBe(digest);
  });

  it("lists every captured file and nothing else", () => {
    const onDisk = filesUnder("test/fixtures-js")
      .filter((path) => path !== "test/fixtures-js/manifest.json")
      .map((path) => path.slice("test/fixtures-js/".length));

    expect(Object.keys(extension.fixtures).sort()).toEqual(onDisk);
  });

  it("was captured from the server release the vendored corpus pins", () => {
    expect(extension.server.image).toBe(manifest.server.image);
    expect(extension.server.version).toBe(manifest.server.version);
    expect(extension.generator).toBe("scripts/capture-fixtures.ts");
  });

  it.each(Object.keys(extension.fixtures).map((path) => `js/${path.slice(0, -".json".length)}`))(
    "reads %s as a request/response pair",
    (name) => {
      const pair = fixture(name);

      expect(pair.request.method).toMatch(/^(GET|POST|PUT|PATCH|DELETE)$/);
      expect(pair.request.path).toMatch(/^\/(api\/v[12]|health)\//);
      expect(pair.request.headers["X-Tenant-ID"]).toBe("harness-tenant");
      expect(Number.isInteger(pair.response.status)).toBe(true);
    },
  );
});

describe("the sources of a 2xx reply (ENG-24, ENG-47)", () => {
  it("refuses a hand-written 2xx before any request is made", () => {
    expect(() => fakeFetch([{ status: 200, data: { data: {} } }])).toThrow(
      "reply #1 is a hand-written 200",
    );
    expect(() => makeClient([replay(fixture("v2/tags/get")), { status: 204, data: null }])).toThrow(
      "reply #2 is a hand-written 204",
    );
  });

  it("allows a hand-written error status", () => {
    expect(() => fakeFetch([{ status: 503, data: "upstream down" }])).not.toThrow();
  });

  it("refuses a copy of a sourced reply", () => {
    const copy = { ...replay(fixture("v2/tags/get")) };

    expect(isSourced(copy)).toBe(false);
    expect(() => fakeFetch([copy])).toThrow("reply #1 is a hand-written 200");
  });

  it("fails a request beyond the queue", async () => {
    // The transport reports a throwing fetch without its message (it may hold
    // credentials), so this calls the fake fetch directly.
    const fake = fakeFetch([replay(fixture("v2/tags/get"))]);
    const init = { method: "GET", headers: {}, signal: new AbortController().signal };
    await fake.fetch("https://octonomy.test/api/v2/tags/x", init);

    await expect(fake.fetch("https://octonomy.test/api/v2/tags/y", init)).rejects.toThrow(
      "unexpected request #2: GET https://octonomy.test/api/v2/tags/y",
    );
  });

  it("sources each reply it builds", () => {
    const captured = fixture("v2/tags/get");

    expect(isSourced(replay(captured))).toBe(true);
    expect(isSourced(vector("delete-no-content"))).toBe(true);
    expect(isSourced(mutated(captured, { path: ["data", "x"], set: 1 }))).toBe(true);
    expect(isSourced(malformed("no envelope", { status: 200, body: {} }))).toBe(true);
  });

  it("builds a nested vector body: depth `[` then depth `]` in place of the placeholder", () => {
    const text = vector("nesting-at-the-limit").text ?? "";

    expect(text).not.toContain("@NEST@");
    expect(text).toBe(
      `{"data":{"id":"t-1","metadata":{"deep":${"[".repeat(9997)}${"]".repeat(9997)}}}}`,
    );
  });

  it("builds a padded vector body: spaces up to exactly pad_to_bytes", () => {
    const text = vector("body-at-the-ceiling").text ?? "";

    expect(Buffer.byteLength(text)).toBe(33554432);
    expect(text.trimEnd()).toBe('{"data":{"id":"t-1","slug":"summer-sale"}}');
  });

  it("completes a vector's rows from a capture without changing a field the vector sets", () => {
    const model = fixture("v2/tags/get");
    const page = fixture("v2/tags/list");
    const reply = completed("list-page", model, page);
    const body = JSON.parse(reply.text ?? "") as {
      data: Record<string, unknown>[];
      pagination: Record<string, unknown>;
    };
    const row = (model.response.body as { data: Record<string, unknown> }).data;

    expect(isSourced(reply)).toBe(true);
    expect(reply.source).toBe(
      "vector list-page completed from fixture v2/tags/get and v2/tags/list",
    );
    expect(body.data.map((r) => [r.id, r.slug])).toEqual([
      ["t-1", "a"],
      ["t-2", "b"],
    ]);
    expect(body.data[0]).toEqual({ ...row, id: "t-1", slug: "a" });
    expect(body.pagination).toEqual({
      ...(page.response.body as { pagination: Record<string, unknown> }).pagination,
      limit: 50,
      offset: 0,
      count: 2,
      next: null,
    });
  });

  it("keeps a completed vector's nesting and an identity of only whitespace", () => {
    const nested = completed("nesting-at-the-limit", fixture("v2/tags/get")).text ?? "";
    const blank = JSON.parse(
      completed("single-resource-id-whitespace", fixture("v1/tags/get")).text ?? "",
    );

    expect(nested).toContain(`"deep":${"[".repeat(9997)}${"]".repeat(9997)}`);
    expect(blank.data.id).toBe("   ");
  });

  it("refuses to complete a vector that pins a defect, which filling would erase", () => {
    const model = fixture("v2/tags/get");

    expect(() => completed("single-resource-data-empty-object", model)).toThrow(
      'vector single-resource-data-empty-object pins "not_a_resource", not ok',
    );
    expect(() => completed("list-pagination-null", model, fixture("v2/tags/list"))).toThrow(
      "not ok",
    );
  });

  it("refuses a vector it does not have", () => {
    expect(() => vector("no-such-vector")).toThrow('no response vector named "no-such-vector"');
  });

  it("refuses to drop a field the fixture lacks", () => {
    expect(() =>
      mutated(fixture("v2/tags/get"), { path: ["data", "not_a_field"], drop: true }),
    ).toThrow("nothing to drop at data.not_a_field dropped in v2/tags/get");
  });
});

describe("expectCapturedRequest (ENG-2)", () => {
  const captured = fixture("v2/tags/get");

  async function sent(options?: RequestOptions) {
    const server = makeClient([replay(captured)]);
    const id = captured.request.path.split("/").at(-1) ?? "";
    await server.client.tags.get(id, { applicationId: "harness-app" }, options);
    const request = server.requests[0];
    if (request === undefined) {
      throw new Error("no request");
    }
    return request;
  }

  it("passes the request the fixture was captured from", async () => {
    expectCapturedRequest(await sent(scopeOf(captured)), captured);
  });

  it("fails a request that drops the fixture's namespace", async () => {
    const request = await sent();

    expect(() => expectCapturedRequest(request, captured)).toThrow();
  });

  it("fails a request whose actor differs from the one the call sent", async () => {
    const request = await sent({ ...scopeOf(captured), actorId: "user_1" });

    expect(() => expectCapturedRequest(request, captured)).toThrow();
    expectCapturedRequest(request, captured, { actorId: "user_1" });
  });

  it("fails a request the fixture was not captured from", async () => {
    const request = await sent(scopeOf(captured));
    const other: Fixture = fixture("v2/tags/delete");

    expect(() => expectCapturedRequest(request, other)).toThrow();
  });
});
