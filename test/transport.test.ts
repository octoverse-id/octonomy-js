import { describe, expect, it } from "vitest";
import { isApiError, OctonomyError, OctonomyMalformedResponseError } from "../src";
import { fixture, makeClient } from "./helpers";

// Every success body elsewhere is replayed from a real server. These are the
// synthetic exceptions: shapes a conforming server cannot produce, used to
// prove that a 2xx missing its envelope fails loudly instead of yielding a
// zero-valued model (octonomy-js#49).

const page = { limit: 50, offset: 0, count: 0, next: null, previous: null };
const requestId = "req_malformed";

async function rejection(promise: Promise<unknown>): Promise<OctonomyMalformedResponseError> {
  const error: unknown = await promise.then(
    () => expect.unreachable("should have thrown"),
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(OctonomyMalformedResponseError);
  return error as OctonomyMalformedResponseError;
}

describe("single-resource responses (Transport.one)", () => {
  const malformed: Array<[string, unknown]> = [
    // The bare resource: the shape the pre-#49 tests mocked, which the server never sends.
    ["the bare resource", { id: "tag_1", name: "Featured", slug: "featured" }],
    ["an empty object", {}],
    ["null data", { data: null }],
    ["empty-object data", { data: {} }],
    ["array data", { data: [{ id: "tag_1" }] }],
    ["string data", { data: "tag_1" }],
    ["a top-level array", [{ id: "tag_1" }]],
    ["non-JSON text", "OK"],
    ["an empty body", ""],
  ];

  it.each(malformed)("rejects %s", async (_label, body) => {
    const server = makeClient([
      { status: 200, data: body, headers: { "X-Request-ID": requestId } },
    ]);

    const error = await rejection(server.client.tags.get("tag_1"));

    expect(error).toBeInstanceOf(OctonomyError);
    expect(isApiError(error)).toBe(false);
    expect(error.name).toBe("OctonomyMalformedResponseError");
    expect(error.statusCode).toBe(200);
    expect(error.requestId).toBe(requestId);
    expect(error.message).toContain("GET /api/v1/tags/tag_1 (HTTP 200)");
    expect(error.message).toContain('expected a non-empty JSON object under "data"');
  });

  it("applies to create and update as well as get", async () => {
    const bare = { status: 201, data: { id: "voc_1", name: "Labels", slug: "labels" } };
    const server = makeClient([bare, { ...bare, status: 200 }]);

    const created = await rejection(
      server.client.vocabularies.create({ name: "Labels", slug: "labels" }),
    );
    const updated = await rejection(server.client.vocabularies.update("voc_1", { name: "L" }));

    expect(created.message).toContain("POST /api/v1/vocabularies (HTTP 201)");
    expect(updated.message).toContain("PATCH /api/v1/vocabularies/voc_1 (HTTP 200)");
  });

  it("reports a null requestId when the server sent no X-Request-ID", async () => {
    const server = makeClient([{ status: 200, data: {} }]);
    const error = await rejection(server.client.tags.get("tag_1"));
    expect(error.requestId).toBeNull();
  });
});

describe("list responses (Transport.many)", () => {
  const malformed: Array<[string, unknown, string]> = [
    ["an empty object", {}, 'expected a JSON array under "data"'],
    ["a top-level array", [], 'expected a JSON array under "data"'],
    ["object data", { data: {}, pagination: page }, 'expected a JSON array under "data"'],
    ["non-JSON text", "OK", 'expected a JSON array under "data"'],
    ["an empty-object row", { data: [{}], pagination: page }, "non-empty JSON object"],
    ["a null row", { data: [null], pagination: page }, "non-empty JSON object"],
    ["a scalar row", { data: ["tag_1"], pagination: page }, "non-empty JSON object"],
    ["missing pagination", { data: [] }, 'expected a JSON object under "pagination"'],
    ["array pagination", { data: [], pagination: [] }, 'expected a JSON object under "pagination"'],
  ];

  it.each(malformed)("rejects %s", async (_label, body, problem) => {
    const server = makeClient([
      { status: 200, data: body, headers: { "X-Request-ID": requestId } },
    ]);

    const error = await rejection(server.client.tags.list());

    expect(error.statusCode).toBe(200);
    expect(error.requestId).toBe(requestId);
    expect(error.message).toContain("GET /api/v1/tags (HTTP 200)");
    expect(error.message).toContain(problem);
  });
});

describe("no-content responses (Transport.none)", () => {
  it("resolves on a 204 with no body", async () => {
    const server = makeClient([{ status: 204, data: "" }]);
    await expect(server.client.tags.delete("tag_1")).resolves.toBeUndefined();
  });

  it("ignores a body on a 2xx", async () => {
    const server = makeClient([{ status: 200, data: fixture("v1/tags/get").response.body }]);
    await expect(server.client.vocabularies.delete("voc_1")).resolves.toBeUndefined();
  });
});
