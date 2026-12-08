import { describe, expect, it } from "vitest";
import { isApiError, OctonomyError, OctonomyMalformedResponseError } from "../src";
import { fixture, makeClient, malformed, type Reply, replay, vector } from "./helpers";

// Every success body elsewhere is replayed from a real server. These are the
// exceptions: shapes a conforming server cannot produce, taken from
// octonomy-go's sha-pinned behavior vectors where one exists and otherwise
// named with malformed(). They prove that a 2xx missing its envelope fails
// loudly instead of yielding a zero-valued model (octonomy-js#49).

const page = { limit: 50, offset: 0, count: 0, next: null, previous: null };

async function rejection(promise: Promise<unknown>): Promise<OctonomyMalformedResponseError> {
  const error: unknown = await promise.then(
    () => expect.unreachable("should have thrown"),
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(OctonomyMalformedResponseError);
  return error as OctonomyMalformedResponseError;
}

describe("single-resource responses (Transport.one)", () => {
  const envelope = 'expected a non-empty JSON object under "data"';
  const notJson = "the body is not JSON";
  const cases: Array<[string, Reply, string, string]> = [
    // The bare resource: the shape the pre-#49 tests mocked, which the server never sends.
    ["the bare resource", vector("single-resource-without-envelope"), "envelope", envelope],
    [
      "an empty object",
      malformed("an empty object", { status: 200, body: {} }),
      "envelope",
      envelope,
    ],
    ["null data", vector("single-resource-data-null"), "envelope", envelope],
    ["empty-object data", vector("single-resource-data-empty-object"), "envelope", envelope],
    ["array data", vector("single-resource-data-array"), "envelope", envelope],
    ["string data", vector("single-resource-data-scalar"), "envelope", envelope],
    ["number data", vector("single-resource-data-number"), "envelope", envelope],
    [
      "a top-level array",
      malformed("a top-level array", { status: 200, body: [{ id: "tag_1" }] }),
      "envelope",
      envelope,
    ],
    ["non-JSON text", malformed("plain text", { status: 200, body: "OK" }), "not_json", notJson],
    ["an empty body", vector("single-resource-empty-body"), "not_json", notJson],
    ["a whitespace body", vector("single-resource-whitespace-body"), "not_json", notJson],
    ["truncated JSON", vector("single-resource-truncated-json"), "not_json", notJson],
  ];

  it.each(cases)("rejects %s", async (_label, reply, reason, problem) => {
    const server = makeClient([reply]);

    const error = await rejection(server.client.tags.get("tag_1"));

    expect(error).toBeInstanceOf(OctonomyError);
    expect(isApiError(error)).toBe(false);
    expect(error.name).toBe("OctonomyMalformedResponseError");
    expect(error.statusCode).toBe(200);
    expect(error.reason).toBe(reason);
    expect(error.sideEffects).toBe("none");
    expect(error.retryable).toBe(false);
    expect(error.message).toContain(`[${reason}] GET /api/v2/tags/tag_1: HTTP 200: ${problem}.`);
    expect(error.message).toContain("Nothing changed on the server.");
    expect(error.docsUrl).toMatch(new RegExp(`/docs/errors\\.md#response-${reason}$`));
  });

  it("applies to create and update as well as get", async () => {
    const bare = { id: "voc_1", name: "Labels", slug: "labels" };
    const server = makeClient([
      malformed("a bare created resource", { status: 201, body: bare }),
      malformed("a bare updated resource", { status: 200, body: bare }),
    ]);

    const created = await rejection(
      server.client.vocabularies.create({ name: "Labels", slug: "labels" }),
    );
    const updated = await rejection(server.client.vocabularies.update("voc_1", { name: "L" }));

    expect(created.message).toContain("[envelope] POST /api/v2/vocabularies: HTTP 201:");
    expect(created.message).toContain(
      "The write may have been applied: run vocabularies.list({ slug }) to check before retrying.",
    );
    expect(updated.message).toContain("[envelope] PATCH /api/v2/vocabularies/voc_1: HTTP 200:");
    expect(updated.message).toContain('run vocabularies.get("voc_1") to check before retrying.');
    for (const error of [created, updated]) {
      expect(error.sideEffects).toBe("unknown");
      expect(error.retryable).toBe(false);
    }
  });

  it("reports the X-Request-ID response header, or null without one", async () => {
    const server = makeClient([
      malformed("an empty object", {
        status: 200,
        body: {},
        headers: { "X-Request-ID": "req_malformed" },
      }),
      malformed("an empty object", { status: 200, body: {} }),
    ]);

    const named = await rejection(server.client.tags.get("tag_1"));
    const unnamed = await rejection(server.client.tags.get("tag_1"));

    expect(named.requestId).toBe("req_malformed");
    expect(unnamed.requestId).toBeNull();
  });
});

describe("success statuses", () => {
  it("rejects a 2xx the operation never answers with", async () => {
    const server = makeClient([
      vector("single-resource-accepted-not-ok"),
      // A real tag under a 200, answering a create (which answers 201).
      replay(fixture("v2/tags/get")),
    ]);

    const read = await rejection(server.client.tags.get("tag_1"));
    const created = await rejection(
      server.client.tags.create({ name: "N", slug: "n", type: "label" }),
    );

    expect(read.reason).toBe("unexpected_status");
    expect(read.statusCode).toBe(202);
    expect(read.message).toContain("this operation answers 200");
    expect(read.sideEffects).toBe("none");
    expect(created.reason).toBe("unexpected_status");
    expect(created.message).toContain("this operation answers 201");
    expect(created.sideEffects).toBe("unknown");
  });
});

describe("list responses (Transport.many)", () => {
  const data = 'expected a JSON array under "data"';
  const row = 'expected every "data" item to be a non-empty JSON object';
  const pagination = 'expected a JSON object under "pagination"';
  const cases: Array<[string, Reply, string]> = [
    ["an empty object", malformed("an empty object", { status: 200, body: {} }), data],
    ["a top-level array", malformed("a top-level array", { status: 200, body: [] }), data],
    ["object data", vector("list-data-wrong-type"), data],
    ["null data", vector("list-data-null"), data],
    ["no data", vector("list-without-data"), data],
    ["non-JSON text", malformed("plain text", { status: 200, body: "OK" }), "the body is not JSON"],
    ["an empty-object row", vector("list-row-empty-object"), row],
    ["a null row", vector("list-row-null"), row],
    [
      "a scalar row",
      malformed("a scalar row", { status: 200, body: { data: ["tag_1"], pagination: page } }),
      row,
    ],
    ["missing pagination", vector("list-without-pagination"), pagination],
    ["null pagination", vector("list-pagination-null"), pagination],
    ["array pagination", vector("list-pagination-wrong-type"), pagination],
  ];

  it.each(cases)("rejects %s", async (_label, reply, problem) => {
    const server = makeClient([reply]);

    const error = await rejection(server.client.tags.list());

    expect(error.statusCode).toBe(200);
    expect(error.message).toContain("GET /api/v2/tags: HTTP 200: ");
    expect(error.message).toContain(problem);
  });

  // ENG-12: pagination decodes as strictly as a model.
  it.each([
    ["empty pagination", vector("list-pagination-empty-object"), "pagination.limit: missing"],
    [
      "a negative limit",
      vector("list-pagination-limit-negative"),
      "pagination.limit: expected a non-negative integer, got a number",
    ],
  ])("rejects %s as decode, naming the field", async (_label, reply, problem) => {
    const server = makeClient([reply]);

    const error = await rejection(server.client.tags.list());

    expect(error.reason).toBe("decode");
    expect(error.message).toContain(problem);
  });
});

describe("no-content responses (Transport.none)", () => {
  it("resolves on a 204 with no body", async () => {
    const server = makeClient([vector("delete-no-content")]);
    await expect(server.client.tags.delete("tag_1")).resolves.toBeUndefined();
  });

  // An HTML 200 from a proxy or an SPA host must not pass as a delete (DX-8, ENG-3).
  it.each([
    ["a 200 with a payload", vector("delete-answered-with-a-payload")],
    ["an empty 200", vector("delete-answered-with-an-empty-200")],
    ["a 202", vector("delete-answered-with-a-202")],
    [
      "an HTML 200",
      malformed("an HTML page from a proxy", { status: 200, body: "<html>ok</html>" }),
    ],
  ])("rejects %s instead of 204", async (_label, reply) => {
    const server = makeClient([reply]);

    const error = await rejection(server.client.vocabularies.delete("voc_1"));

    expect(error.reason).toBe("unexpected_delete_response");
    expect(error.statusCode).toBe(reply.status);
    expect(error.sideEffects).toBe("unknown");
    expect(error.retryable).toBe(false);
    expect(error.message).toContain('run vocabularies.get("voc_1") to check before retrying.');
  });
});
