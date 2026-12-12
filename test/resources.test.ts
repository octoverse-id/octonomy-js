import { describe, expect, it } from "vitest";
import {
  type ApiError,
  NotFoundError,
  type OctonomyMalformedResponseError,
  type ResourceTag,
  type TagResource,
  ValidationError,
} from "../src";
import { type Fixture, fixture, mutated, replay } from "./corpus";
import { expectCapturedRequest, makeClient, query, scopeOf } from "./helpers";

/** The path segments a capture names, e.g. ["product", "sku-001"] from /resources/product/sku-001/tags. */
function segments(captured: Fixture, from: number, count: number): string[] {
  return captured.request.path
    .split("/")
    .slice(from, from + count)
    .map(decodeURIComponent);
}

const app = (captured: Fixture) => ({
  applicationId: (captured.request.query.application_id ?? "harness-app") as string,
});

// Each capture's rows: [assignment id, tag slug, assigned at] for a resource's
// tags, [resource id, assigned at] for a tag's resources.
const resourceRows = {
  v1: [
    ["00000000-0000-4000-8000-000000000015", "large", "00:00:19"],
    ["00000000-0000-4000-8000-000000000016", "red", "00:00:18"],
  ],
  v2: [
    ["00000000-0000-4000-8000-000000000038", "sale", "00:00:28"],
    ["00000000-0000-4000-8000-000000000039", "red", "00:00:27"],
  ],
} as const;

const tagRows = {
  v1: [
    ["sku-002", "00:00:20"],
    ["sku-001", "00:00:18"],
  ],
  v2: [["sku-001", "00:00:28"]],
} as const;

describe.each(["v1", "v2"] as const)("ResourceService on %s", (version) => {
  const namespace =
    version === "v2"
      ? { namespaceType: "merchant", namespaceId: "harness-merchant-a" }
      : { namespaceType: null, namespaceId: null };

  it("lists a resource's tags, each with its assignment", async () => {
    const captured = fixture(`${version}/resources/tags`);
    const server = makeClient([replay(captured)], { apiVersion: version });
    const [type, id] = segments(captured, 4, 2);

    const page = await server.client.resources.listTags(
      type ?? "",
      id ?? "",
      app(captured),
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(
      page.data.map((row) => [row.assignmentId, row.tag.slug, row.assignedAt.toISOString()]),
    ).toEqual(
      resourceRows[version].map(([assignment, slug, at]) => [
        assignment,
        slug,
        `2026-01-01T${at}.000Z`,
      ]),
    );
    const first: Omit<ResourceTag, "tag"> = {
      assignmentId: resourceRows[version][0][0],
      ...namespace,
      assignedBy: "octonomy-php-harness",
      assignedAt: new Date(`2026-01-01T${resourceRows[version][0][2]}Z`),
    };
    expect(page.data[0]).toMatchObject(first);
    expect(page.pagination.count).toBe(2);
  });

  it("walks a resource's tags under its path, a page of 200 at a time", async () => {
    const captured = fixture(`${version}/resources/tags`);
    const server = makeClient([replay(captured)], { apiVersion: version });
    const [type, id] = segments(captured, 4, 2);

    const slugs: string[] = [];
    for await (const row of server.client.resources.walkTags(
      type ?? "",
      id ?? "",
      app(captured),
      scopeOf(captured),
    )) {
      slugs.push(row.tag.slug);
    }

    expect(slugs).toEqual(resourceRows[version].map(([, slug]) => slug));
    expect(new URL(server.requests[0]!.url).pathname).toBe(captured.request.path);
    expect(query(server.requests[0]!)).toEqual({
      ...captured.request.query,
      limit: "200",
      offset: "0",
    });
  });

  it("replaces a resource's tags, counting what it made and removed", async () => {
    const captured = fixture(`${version}/resources/replace`);
    const server = makeClient([replay(captured)], { apiVersion: version });
    const [type, id] = segments(captured, 4, 2);
    const sent = captured.request.body as { tag_ids: string[] };

    const result = await server.client.resources.replaceTags(
      type ?? "",
      id ?? "",
      { applicationId: "harness-app", tagIds: sent.tag_ids, assignedBy: "octonomy-php-capture" },
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect([result.created, result.removed]).toEqual([1, 1]);
    expect(result.tags.map((tag) => [tag.id, tag.slug])).toEqual([[sent.tag_ids[0], "featured"]]);
  });

  it("lists the resources a tag is assigned to", async () => {
    const captured = fixture(`${version}/tags/resources`);
    const server = makeClient([replay(captured)], { apiVersion: version });
    const [tagId] = segments(captured, 4, 1);
    const params = version === "v2" ? app(captured) : {};

    const page = await server.client.tags.listResources(tagId ?? "", params, scopeOf(captured));

    expectCapturedRequest(server.requests[0]!, captured);
    const expected: TagResource[] = tagRows[version].map(([resourceId, at]) => ({
      applicationId: "harness-app",
      ...namespace,
      resourceType: "product",
      resourceId,
      assignedBy: "octonomy-php-harness",
      assignedAt: new Date(`2026-01-01T${at}Z`),
    }));
    expect(page.data).toEqual(expected);
  });

  it("walks the resources a tag is assigned to under its path", async () => {
    const captured = fixture(`${version}/tags/resources`);
    const server = makeClient([replay(captured)], { apiVersion: version });
    const [tagId] = segments(captured, 4, 1);
    const params = version === "v2" ? app(captured) : {};

    const ids: string[] = [];
    for await (const row of server.client.tags.walkResources(
      tagId ?? "",
      params,
      scopeOf(captured),
    )) {
      ids.push(row.resourceId);
    }

    expect(ids).toEqual(tagRows[version].map(([resourceId]) => resourceId));
    expect(new URL(server.requests[0]!.url).pathname).toBe(captured.request.path);
  });
});

describe("resource tag pages and errors", () => {
  it("walks past page one keeping both path segments", async () => {
    const captured = fixture("v2/resources/tags");
    const server = makeClient([
      // A page that points on, then the page at the offset the walk asks for.
      mutated(captured, { path: ["pagination", "next"], set: "https://octonomy.test/more" }),
      mutated(captured, { path: ["pagination", "offset"], set: 2 }),
    ]);

    const walked = [];
    for await (const row of server.client.resources.walkTags(
      "product",
      "sku 1",
      { applicationId: "harness-app" },
      scopeOf(captured),
    )) {
      walked.push(row);
    }

    expect(walked).toHaveLength(4);
    expect(server.requests.map((request) => new URL(request.url).pathname)).toEqual([
      "/api/v2/resources/product/sku%201/tags",
      "/api/v2/resources/product/sku%201/tags",
    ]);
    expect(server.requests.map((request) => query(request).offset)).toEqual(["0", "2"]);
  });

  it("maps a missing tag to NotFoundError and a bad replace to ValidationError", async () => {
    const server = makeClient([
      replay(fixture("v2/errors/not-found")),
      replay(fixture("v2/errors/validation-error")),
    ]);

    const missing = await server.client.tags.listResources("t").catch((error: unknown) => error);
    const invalid = await server.client.resources
      .replaceTags("product", "sku-1", { applicationId: "app", tagIds: ["x"] })
      .catch((error: unknown) => error);

    expect(missing).toBeInstanceOf(NotFoundError);
    expect(invalid).toBeInstanceOf(ValidationError);
    expect((invalid as ValidationError).sideEffects).toBe("none");
  });
});

describe("resources.replaceTags", () => {
  it("removes every tag when it names none (captured from 3.2.2)", async () => {
    const captured = fixture("js/v2/resources/replace-empty");
    const server = makeClient([replay(captured)]);
    const [type, id] = segments(captured, 4, 2);

    const result = await server.client.resources.replaceTags(type ?? "", id ?? "", {
      applicationId: "harness-app",
      tagIds: [],
    });

    expectCapturedRequest(server.requests[0]!, captured);
    expect(result).toEqual({ created: 0, removed: 1, tags: [] });
  });

  it("names the walk to re-read when its outcome is unknown", async () => {
    const server = makeClient([{ status: 502, data: "" }]);

    const error = await server.client.resources
      .replaceTags("product", "sku-9", { applicationId: "app", tagIds: [] })
      .then(
        () => expect.unreachable("resolved"),
        (caught: unknown) => caught as ApiError,
      );

    expect(error.sideEffects).toBe("unknown");
    expect(error.retryable).toBe(false);
    expect(error.message).toContain(
      'run resources.walkTags("product", "sku-9", { applicationId, includeInactive: true }) to check',
    );
  });

  it("names a nested tag's path when it fails to decode", async () => {
    const server = makeClient([
      mutated(fixture("v2/resources/replace"), {
        path: ["data", "tags", 0, "usage_count"],
        set: "1",
      }),
    ]);

    const error = await server.client.resources
      .replaceTags("product", "sku-4", { applicationId: "harness-app", tagIds: ["t"] })
      .then(
        () => expect.unreachable("resolved"),
        (caught: unknown) => caught as OctonomyMalformedResponseError,
      );

    expect(error.reason).toBe("decode");
    expect(error.message).toContain(
      "data.tags[0].usage_count: expected a non-negative integer, got a string",
    );
    expect(error.sideEffects).toBe("complete");
  });
});
