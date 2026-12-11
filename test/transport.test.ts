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
  const envelope = 'expected a non-empty JSON object under "data"';
  const malformed: Array<[string, unknown, string, string]> = [
    // The bare resource: the shape the pre-#49 tests mocked, which the server never sends.
    [
      "the bare resource",
      { id: "tag_1", name: "Featured", slug: "featured" },
      "envelope",
      envelope,
    ],
    ["an empty object", {}, "envelope", envelope],
    ["null data", { data: null }, "envelope", envelope],
    ["empty-object data", { data: {} }, "envelope", envelope],
    ["array data", { data: [{ id: "tag_1" }] }, "envelope", envelope],
    ["string data", { data: "tag_1" }, "envelope", envelope],
    ["a top-level array", [{ id: "tag_1" }], "envelope", envelope],
    ["non-JSON text", "OK", "not_json", "the body is not JSON"],
    ["an empty body", "", "not_json", "the body is not JSON"],
  ];

  it.each(malformed)("rejects %s", async (_label, body, reason, problem) => {
    const server = makeClient([
      { status: 200, data: body, headers: { "X-Request-ID": requestId } },
    ]);

    const error = await rejection(server.client.tags.get("tag_1"));

    expect(error).toBeInstanceOf(OctonomyError);
    expect(isApiError(error)).toBe(false);
    expect(error.name).toBe("OctonomyMalformedResponseError");
    expect(error.statusCode).toBe(200);
    expect(error.requestId).toBe(requestId);
    expect(error.reason).toBe(reason);
    expect(error.sideEffects).toBe("none");
    expect(error.retryable).toBe(false);
    expect(error.message).toContain(`[${reason}] GET /api/v1/tags/tag_1: HTTP 200: ${problem}.`);
    expect(error.message).toContain("Nothing changed on the server.");
    expect(error.docsUrl).toMatch(new RegExp(`/docs/errors\\.md#response-${reason}$`));
  });

  it("applies to create and update as well as get", async () => {
    const bare = { status: 201, data: { id: "voc_1", name: "Labels", slug: "labels" } };
    const server = makeClient([bare, { ...bare, status: 200 }]);

    const created = await rejection(
      server.client.vocabularies.create({ name: "Labels", slug: "labels" }),
    );
    const updated = await rejection(server.client.vocabularies.update("voc_1", { name: "L" }));

    expect(created.message).toContain("[envelope] POST /api/v1/vocabularies: HTTP 201:");
    expect(created.message).toContain(
      "The write may have been applied: run vocabularies.list({ slug }) to check before retrying.",
    );
    expect(updated.message).toContain("[envelope] PATCH /api/v1/vocabularies/voc_1: HTTP 200:");
    expect(updated.message).toContain('run vocabularies.get("voc_1") to check before retrying.');
    for (const error of [created, updated]) {
      expect(error.sideEffects).toBe("unknown");
      expect(error.retryable).toBe(false);
    }
  });

  it("reports a null requestId when the server sent no X-Request-ID", async () => {
    const server = makeClient([{ status: 200, data: {} }]);
    const error = await rejection(server.client.tags.get("tag_1"));
    expect(error.requestId).toBeNull();
  });
});

describe("success statuses", () => {
  it("rejects a 2xx the operation never answers with", async () => {
    const server = makeClient([
      { status: 202, data: fixture("v1/tags/get").response.body },
      { status: 200, data: fixture("v1/tags/get").response.body },
    ]);

    const read = await rejection(server.client.tags.get("tag_1"));
    const created = await rejection(
      server.client.tags.create({ name: "N", slug: "n", type: "label" }),
    );

    expect(read.reason).toBe("unexpected_status");
    expect(read.message).toContain("this operation answers 200");
    expect(read.sideEffects).toBe("none");
    expect(created.reason).toBe("unexpected_status");
    expect(created.message).toContain("this operation answers 201");
    expect(created.sideEffects).toBe("unknown");
  });
});

describe("list responses (Transport.many)", () => {
  const malformed: Array<[string, unknown, string]> = [
    ["an empty object", {}, 'expected a JSON array under "data"'],
    ["a top-level array", [], 'expected a JSON array under "data"'],
    ["object data", { data: {}, pagination: page }, 'expected a JSON array under "data"'],
    ["non-JSON text", "OK", "the body is not JSON"],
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
    expect(error.message).toContain("GET /api/v1/tags: HTTP 200: ");
    expect(error.message).toContain(problem);
  });
});

describe("no-content responses (Transport.none)", () => {
  it("resolves on a 204 with no body", async () => {
    const server = makeClient([{ status: 204, data: "" }]);
    await expect(server.client.tags.delete("tag_1")).resolves.toBeUndefined();
  });

  // An HTML 200 from a proxy or an SPA host must not pass as a delete (DX-8, ENG-3).
  it.each([
    [200, fixture("v1/tags/get").response.body],
    [200, "<html>ok</html>"],
    [200, ""],
    [202, ""],
  ])("rejects a %i instead of 204", async (status, data) => {
    const server = makeClient([{ status, data }]);

    const error = await rejection(server.client.vocabularies.delete("voc_1"));

    expect(error.reason).toBe("unexpected_delete_response");
    expect(error.statusCode).toBe(status);
    expect(error.sideEffects).toBe("unknown");
    expect(error.retryable).toBe(false);
    expect(error.message).toContain('run vocabularies.get("voc_1") to check before retrying.');
  });
});
