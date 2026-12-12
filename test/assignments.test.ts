import { describe, expect, it } from "vitest";
import {
  type ApiError,
  type Assignment,
  type AssignmentCreateParams,
  Octonomy,
  OctonomyMalformedResponseError,
  OctonomyTransportError,
  ValidationError,
} from "../src";
import { fixture, mutated, replay, vector } from "./corpus";
import { expectCapturedRequest, jsonBody, makeClient, scopeOf } from "./helpers";

// The assignment each version's create fixtures capture. The v2 captures run
// inside the merchant namespace "harness-merchant-a".
const onSku3: Record<"v1" | "v2", Assignment> = {
  v1: {
    id: "00000000-0000-4000-8000-00000000000b",
    tenantId: "harness-tenant",
    applicationId: "harness-app",
    namespaceType: null,
    namespaceId: null,
    tagId: "00000000-0000-4000-8000-00000000000a",
    resourceType: "product",
    resourceId: "sku-003",
    assignedBy: "octonomy-php-capture",
    assignedAt: new Date("2026-01-01T00:00:35Z"),
  },
  v2: {
    id: "00000000-0000-4000-8000-00000000002e",
    tenantId: "harness-tenant",
    applicationId: "harness-app",
    namespaceType: "merchant",
    namespaceId: "harness-merchant-a",
    tagId: "00000000-0000-4000-8000-00000000002d",
    resourceType: "product",
    resourceId: "sku-003",
    assignedBy: "octonomy-php-capture",
    assignedAt: new Date("2026-01-01T00:01:02Z"),
  },
};

// Each bulk-assign capture: two tag ids, one already on the resource, and an
// alias slug resolving to a third tag. [assignment id, tag id, assigned at].
const bulkRows = {
  v1: [
    ["00000000-0000-4000-8000-00000000000b", "00000000-0000-4000-8000-00000000000a", "00:00:35"],
    ["00000000-0000-4000-8000-000000000013", "00000000-0000-4000-8000-000000000005", "00:00:39"],
    ["00000000-0000-4000-8000-000000000014", "00000000-0000-4000-8000-000000000008", "00:00:40"],
  ],
  v2: [
    ["00000000-0000-4000-8000-00000000002e", "00000000-0000-4000-8000-00000000002d", "00:01:02"],
    ["00000000-0000-4000-8000-000000000036", "00000000-0000-4000-8000-00000000002a", "00:01:06"],
    ["00000000-0000-4000-8000-000000000037", "00000000-0000-4000-8000-00000000002b", "00:01:07"],
  ],
} as const;

const sku3 = { applicationId: "harness-app", resourceType: "product", resourceId: "sku-003" };

async function caught(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => expect.unreachable("resolved"),
    (error: unknown) => error,
  );
}

describe.each(["v1", "v2"] as const)("AssignmentService on %s", (version) => {
  const assignment = onSku3[version];

  function serve(name: string) {
    const captured = fixture(`${version}/tag-assignments/${name}`);
    return { captured, server: makeClient([replay(captured)], { apiVersion: version }) };
  }

  it("creates an assignment: created is true on the server's 201", async () => {
    const { captured, server } = serve("create");

    const result = await server.client.assignments.create(
      { ...sku3, tagId: assignment.tagId, assignedBy: "octonomy-php-capture" },
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(result).toEqual({ assignment, created: true });
  });

  it("finds an existing assignment: created is false on the server's 200", async () => {
    const { captured, server } = serve("create-existing");

    const result = await server.client.assignments.create(
      { ...sku3, tagId: assignment.tagId, assignedBy: "octonomy-php-capture" },
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(result).toEqual({ assignment, created: false });
  });

  it("removes an assignment with a DELETE that carries a body", async () => {
    const { captured, server } = serve("delete");

    await expect(
      server.client.assignments.remove({ ...sku3, tagId: assignment.tagId }, scopeOf(captured)),
    ).resolves.toBeUndefined();

    expectCapturedRequest(server.requests[0]!, captured);
    expect(server.requests[0]!.method).toBe("DELETE");
  });

  it("bulk-assigns tag ids and alias slugs, counting created and existing", async () => {
    const { captured, server } = serve("bulk-assign");
    const sent = captured.request.body as { tag_ids: string[]; alias_slugs: string[] };

    const result = await server.client.assignments.bulkAssign(
      {
        ...sku3,
        tagIds: sent.tag_ids,
        aliasSlugs: sent.alias_slugs,
        assignedBy: "octonomy-php-capture",
      },
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect([result.created, result.existing, result.skipped]).toEqual([2, 1, 0]);
    expect(result.assignments).toEqual(
      bulkRows[version].map(([id, tagId, at]) => ({
        ...assignment,
        id,
        tagId,
        assignedAt: new Date(`2026-01-01T${at}Z`),
      })),
    );
  });

  it("bulk-removes tag ids, counting what it deleted", async () => {
    const { captured, server } = serve("bulk-remove");
    const sent = captured.request.body as { tag_ids: string[] };

    const result = await server.client.assignments.bulkRemove(
      { ...sku3, tagIds: sent.tag_ids },
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(result).toEqual({ removed: 1 });
  });
});

describe("assignments.create", () => {
  it("sends an alias target as alias_id or alias_slug, and nothing it was not given", async () => {
    const captured = fixture("v2/tag-assignments/create");
    const server = makeClient([replay(captured), replay(captured)]);

    await server.client.assignments.create({ ...sku3, aliasId: "a1" });
    await server.client.assignments.create({ ...sku3, aliasSlug: "promo", assignedBy: null });

    expect(jsonBody(server.requests[0]!)).toEqual({
      application_id: "harness-app",
      resource_type: "product",
      resource_id: "sku-003",
      alias_id: "a1",
    });
    expect(jsonBody(server.requests[1]!)).toEqual({
      application_id: "harness-app",
      resource_type: "product",
      resource_id: "sku-003",
      alias_slug: "promo",
      assigned_by: null,
    });
  });

  it("rejects a 2xx other than 200 and 201: the assignment may have been made", async () => {
    const server = makeClient([vector("single-resource-accepted-not-ok")]);

    const error = (await caught(
      server.client.assignments.create({ ...sku3, tagId: "t1" }),
    )) as OctonomyMalformedResponseError;

    expect(error).toBeInstanceOf(OctonomyMalformedResponseError);
    expect(error.reason).toBe("unexpected_status");
    expect(error.statusCode).toBe(202);
    expect(error.message).toContain("this operation answers 200 or 201");
    expect(error.sideEffects).toBe("unknown");
    expect(error.message).toContain(
      "resources.walkTags(resourceType, resourceId, { applicationId, includeInactive: true })",
    );
  });

  // ENG-4, ENG-40: resending a create by tagId finds what the first attempt
  // made; resending one by alias may assign another tag.
  const targets: Array<[string, Record<string, unknown>, boolean]> = [
    ["tagId", { tagId: "t1" }, true],
    ["aliasId", { aliasId: "a1" }, false],
    ["aliasSlug", { aliasSlug: "promo" }, false],
    // Two targets is a 400, but a resend after a lost answer is not proven safe.
    ["tagId and aliasId", { tagId: "t1", aliasId: "a1" }, false],
    ["tagId and aliasSlug", { tagId: "t1", aliasSlug: "promo" }, false],
    // What plain JavaScript can pass: no tag id at all.
    ["a null tagId", { tagId: null, aliasSlug: "promo" }, false],
  ];

  it.each(targets)(
    "is retryable after a bare 502 only when it names its tag by tagId alone (%s)",
    async (_, target, retryable) => {
      const server = makeClient([{ status: 502, data: "" }]);

      const error = (await caught(
        server.client.assignments.create({ ...sku3, ...target } as AssignmentCreateParams),
      )) as ApiError;

      expect(error.sideEffects).toBe("unknown");
      expect(error.retryable).toBe(retryable);
      expect(error.fix).toContain("resend later if `retryable` is true");
    },
  );

  it.each(targets)(
    "is retryable after a transport failure only by tagId alone (%s)",
    async (_, target, retryable) => {
      const octonomy = new Octonomy({
        baseUrl: "https://octonomy.test",
        token: "t",
        tenantId: "t",
        fetch: () => Promise.reject(new TypeError("fetch failed")),
      });

      const error = (await caught(
        octonomy.assignments.create({ ...sku3, ...target } as AssignmentCreateParams),
      )) as OctonomyTransportError;

      expect(error).toBeInstanceOf(OctonomyTransportError);
      expect(error.sideEffects).toBe("unknown");
      expect(error.retryable).toBe(retryable);
    },
  );

  it("keeps the other assignment writes non-retryable after a bare 502", async () => {
    const server = makeClient([
      { status: 502, data: "" },
      { status: 502, data: "" },
      { status: 502, data: "" },
    ]);

    const errors = (await Promise.all([
      caught(server.client.assignments.remove({ ...sku3, tagId: "t1" })),
      caught(server.client.assignments.bulkAssign({ ...sku3, tagIds: ["t1"] })),
      caught(server.client.assignments.bulkRemove({ ...sku3, tagIds: ["t1"] })),
    ])) as ApiError[];

    expect(errors.map((error) => error.retryable)).toEqual([false, false, false]);
  });

  it("maps the inactive_tag error the server captured to a ValidationError", async () => {
    const captured = fixture("v2/errors/inactive-tag");
    const server = makeClient([replay(captured)]);
    const sent = captured.request.body as { tag_id: string };

    const error = (await caught(
      server.client.assignments.create(
        { ...sku3, tagId: sent.tag_id, assignedBy: "octonomy-php-capture" },
        scopeOf(captured),
      ),
    )) as ValidationError;

    expectCapturedRequest(server.requests[0]!, captured);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.code).toBe("inactive_tag");
    expect(error.details).toEqual({ tag_id: ["Inactive tags cannot be assigned."] });
    expect(error.retryable).toBe(false);
  });
});

// Captured from 3.2.2 (make fixtures).
describe("the server's answers the vendored corpus lacks", () => {
  it("resolves a remove of an assignment that does not exist: the server answers 204", async () => {
    const captured = fixture("js/v2/tag-assignments/remove-missing");
    const server = makeClient([replay(captured)]);
    const sent = captured.request.body as { tag_id: string; resource_id: string };

    await expect(
      server.client.assignments.remove({
        ...sku3,
        tagId: sent.tag_id,
        resourceId: sent.resource_id,
      }),
    ).resolves.toBeUndefined();

    expectCapturedRequest(server.requests[0]!, captured);
  });

  it("rejects a whole bulk assign when one tag id is unknown", async () => {
    const captured = fixture("js/v2/tag-assignments/bulk-assign-unknown-tag");
    const server = makeClient([replay(captured)]);
    const sent = captured.request.body as { tag_ids: string[]; resource_id: string };

    const error = (await caught(
      server.client.assignments.bulkAssign({
        ...sku3,
        resourceId: sent.resource_id,
        tagIds: sent.tag_ids,
      }),
    )) as ValidationError;

    expectCapturedRequest(server.requests[0]!, captured);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.details).toEqual({ tag_ids: [`Unknown tag ids: ${sent.tag_ids[1]}`] });
    expect(error.sideEffects).toBe("none");
  });
});

describe("decoding the bulk results", () => {
  async function decodeFailure(path: Array<string | number>, set: unknown): Promise<string> {
    const server = makeClient([mutated(fixture("v2/tag-assignments/bulk-assign"), { path, set })]);
    const error = await caught(server.client.assignments.bulkAssign({ ...sku3, tagIds: ["t1"] }));
    expect(error).toBeInstanceOf(OctonomyMalformedResponseError);
    expect((error as OctonomyMalformedResponseError).reason).toBe("decode");
    return (error as OctonomyMalformedResponseError).message;
  }

  it("names the path of a bad assignment in the list", async () => {
    expect(await decodeFailure(["data", "assignments", 2, "tag_id"], 7)).toContain(
      "data.assignments[2].tag_id: expected a string, got a number",
    );
    expect(await decodeFailure(["data", "assignments", 1], "x")).toContain(
      "data.assignments[1]: expected a JSON object, got a string",
    );
  });

  it("refuses a bulk-remove result without its count as no result at all", async () => {
    const captured = fixture("v2/tag-assignments/bulk-remove");
    const server = makeClient([mutated(captured, { path: ["data", "removed"], drop: true })]);

    const error = (await caught(
      server.client.assignments.bulkRemove({ ...sku3, tagIds: ["t1"] }),
    )) as OctonomyMalformedResponseError;

    expect(error.reason).toBe("envelope");
    expect(error.sideEffects).toBe("unknown");
  });

  it("requires the assignments to be an array", async () => {
    expect(await decodeFailure(["data", "assignments"], {})).toContain(
      "data.assignments: expected an array of JSON objects, got an object",
    );
  });
});
