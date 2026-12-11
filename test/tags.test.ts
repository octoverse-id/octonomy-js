import { describe, expect, it } from "vitest";
import { ConflictError, NotFoundError, type Tag } from "../src";
import { expectCapturedRequest, fixture, makeClient, query, replay, scopeOf } from "./helpers";

// The tag each version's create/get/update fixtures capture, field by field.
// The v2 captures run inside the merchant namespace "harness-merchant-a".
const featured: Record<"v1" | "v2", Tag> = {
  v1: {
    id: "00000000-0000-4000-8000-00000000000a",
    tenantId: "harness-tenant",
    applicationId: "harness-app",
    namespaceType: null,
    namespaceId: null,
    name: "Featured",
    slug: "featured",
    type: "label",
    description: "Hand-picked items",
    parentId: "00000000-0000-4000-8000-000000000009",
    vocabularyId: "00000000-0000-4000-8000-000000000003",
    metadata: { color: "red" },
    isActive: true,
    usageCount: 0,
    createdAt: new Date("2026-01-01T00:00:32Z"),
    updatedAt: new Date("2026-01-01T00:00:33Z"),
  },
  v2: {
    id: "00000000-0000-4000-8000-00000000002d",
    tenantId: "harness-tenant",
    applicationId: "harness-app",
    namespaceType: "merchant",
    namespaceId: "harness-merchant-a",
    name: "Featured",
    slug: "featured",
    type: "label",
    description: "Hand-picked items",
    parentId: "00000000-0000-4000-8000-00000000002c",
    vocabularyId: "00000000-0000-4000-8000-000000000028",
    metadata: { color: "red" },
    isActive: true,
    usageCount: 0,
    createdAt: new Date("2026-01-01T00:00:59Z"),
    updatedAt: new Date("2026-01-01T00:01:00Z"),
  },
};

const updatedAt = { v1: "2026-01-01T00:00:37Z", v2: "2026-01-01T00:01:04Z" };
const deletedId = {
  v1: "00000000-0000-4000-8000-000000000020",
  v2: "00000000-0000-4000-8000-000000000042",
};

describe.each(["v1", "v2"] as const)("TagService on %s", (version) => {
  const tag = featured[version];
  // A v2 capture names its application in the query of every call but create.
  const app = version === "v2" ? { applicationId: "harness-app" } : {};

  function serve(name: string) {
    const captured = fixture(`${version}/tags/${name}`);
    return { captured, server: makeClient([replay(captured)], { apiVersion: version }) };
  }

  it("creates a tag, unwrapping the {data} envelope", async () => {
    const { captured, server } = serve("create");

    const created = await server.client.tags.create(
      {
        applicationId: "harness-app",
        name: "Featured",
        slug: "featured",
        type: "label",
        description: "Hand-picked items",
        parentId: tag.parentId,
        vocabularyId: tag.vocabularyId,
        metadata: { color: "red" },
      },
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(created).toEqual(tag);
  });

  it("gets a tag", async () => {
    const { captured, server } = serve("get");

    const got = await server.client.tags.get(tag.id, app, scopeOf(captured));

    expectCapturedRequest(server.requests[0]!, captured);
    expect(got).toEqual({ ...tag, usageCount: 1 });
  });

  it("updates a tag, sending only the set fields", async () => {
    const { captured, server } = serve("update");

    const updated = await server.client.tags.update(
      tag.id,
      {
        ...app,
        description: "Hand-picked by the merchandising team",
        metadata: { color: "red", rank: 1 },
      },
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(updated).toEqual({
      ...tag,
      description: "Hand-picked by the merchandising team",
      metadata: { color: "red", rank: 1 },
      usageCount: 1,
      updatedAt: new Date(updatedAt[version]),
    });
  });

  it("deletes (deactivates) a tag", async () => {
    const { captured, server } = serve("delete");

    await expect(
      server.client.tags.delete(deletedId[version], app, scopeOf(captured)),
    ).resolves.toBeUndefined();

    expectCapturedRequest(server.requests[0]!, captured);
  });

  it("lists tags from the {data, pagination} envelope", async () => {
    const { captured, server } = serve("list");

    const page = await server.client.tags.list(app, scopeOf(captured));

    expectCapturedRequest(server.requests[0]!, captured);
    const wire = captured.response.body as { data: unknown[]; pagination: unknown };
    expect(page.data).toHaveLength(wire.data.length);
    expect(page.pagination).toEqual(wire.pagination);
    // The server omits parent_id on a root tag; the model reports null.
    const root = page.data.find((row) => row.slug === "red");
    expect(root?.parentId).toBeNull();
  });

  it("lists a middle page with next and previous links", async () => {
    const { captured, server } = serve("list-page");

    const page = await server.client.tags.list({ ...app, limit: 1, offset: 1 }, scopeOf(captured));

    expectCapturedRequest(server.requests[0]!, captured);
    expect(page.data).toHaveLength(1);
    expect(page.pagination.limit).toBe(1);
    expect(page.pagination.offset).toBe(1);
    expect(page.pagination.next).toMatch(new RegExp(`/api/${version}/tags\\?`));
    expect(page.pagination.previous).toMatch(new RegExp(`/api/${version}/tags\\?`));
  });

  it("lists an empty page", async () => {
    const { captured, server } = serve("list-empty");

    const page = await server.client.tags.list({ ...app, slug: "no-such-tag" }, scopeOf(captured));

    expectCapturedRequest(server.requests[0]!, captured);
    expect(page.data).toEqual([]);
    expect(page.pagination.count).toBe(0);
  });
});

describe("TagService on v1, field by field", () => {
  it("maps a list row, reading the namespace pair v1 strips as null", async () => {
    const captured = fixture("v1/tags/list");
    const server = makeClient([replay(captured)], { apiVersion: "v1" });

    const page = await server.client.tags.list();

    expect(page.data.map((row) => row.slug)).toEqual(["green", "large", "maroon", "red"]);
    expect(page.data[2]).toEqual<Tag>({
      id: "00000000-0000-4000-8000-000000000007",
      tenantId: "harness-tenant",
      applicationId: null,
      namespaceType: null,
      namespaceId: null,
      name: "Maroon",
      slug: "maroon",
      type: "color",
      description: null,
      parentId: "00000000-0000-4000-8000-000000000008",
      vocabularyId: "00000000-0000-4000-8000-000000000001",
      metadata: {},
      isActive: true,
      usageCount: 0,
      createdAt: new Date("2026-01-01T00:00:10Z"),
      updatedAt: new Date("2026-01-01T00:00:11Z"),
    });
    expect(page.pagination).toEqual({ limit: 50, offset: 0, count: 4, next: null, previous: null });
  });
});

describe("TagService updates on v2", () => {
  const scope = { namespace: { type: "merchant", id: "harness-merchant-a" } };
  const id = "00000000-0000-4000-8000-00000000002d";

  it("clears nullable fields with null; the server then omits parent_id and vocabulary_id", async () => {
    const captured = fixture("v2/tags/update-clear");
    const server = makeClient([replay(captured)]);

    const tag = await server.client.tags.update(
      id,
      { applicationId: "harness-app", description: null, parentId: null, vocabularyId: null },
      scope,
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(tag.description).toBeNull();
    expect(tag.parentId).toBeNull();
    expect(tag.vocabularyId).toBeNull();
  });

  it("sends an empty body when only the scope is given", async () => {
    const captured = fixture("v2/tags/update-nothing");
    const server = makeClient([replay(captured)]);

    await server.client.tags.update(id, { applicationId: "harness-app" }, scope);

    expectCapturedRequest(server.requests[0]!, captured);
  });

  it("round-trips empty and nested metadata as JSON objects", async () => {
    const empty = fixture("v2/tags/update-empty-metadata");
    const nested = fixture("v2/tags/update-nested-metadata");
    const metadata = {
      attrs: {},
      ids: { "0": "a", "1": "b" },
      ranks: [2, 1],
      rows: [{ k: {} }],
      labels: [],
    };
    const server = makeClient([replay(empty), replay(nested)]);

    const cleared = await server.client.tags.update(
      id,
      { applicationId: "harness-app", metadata: {} },
      scope,
    );
    const kept = await server.client.tags.update(
      id,
      { applicationId: "harness-app", metadata },
      scope,
    );

    expectCapturedRequest(server.requests[0]!, empty);
    expectCapturedRequest(server.requests[1]!, nested);
    expect(cleared.metadata).toEqual({});
    expect(kept.metadata).toEqual(metadata);
  });
});

describe("TagService list parameters", () => {
  it("sends every list parameter", async () => {
    const server = makeClient([replay(fixture("v2/tags/list-empty"))]);

    await server.client.tags.list({
      applicationId: "commerce",
      includeShared: true,
      includeGlobal: true,
      isActive: false,
      parentId: "tag_parent",
      query: "promo",
      slug: "sale",
      type: "label",
      vocabularyId: "voc_1",
      limit: 25,
      offset: 50,
    });

    expect(query(server.requests[0]!)).toEqual({
      application_id: "commerce",
      include_shared: "true",
      include_global: "true",
      is_active: "false",
      parent_id: "tag_parent",
      q: "promo",
      slug: "sale",
      type: "label",
      vocabulary_id: "voc_1",
      limit: "25",
      offset: "50",
    });
  });
});

describe("TagService errors", () => {
  it("rejects a duplicate with ConflictError", async () => {
    const server = makeClient([replay(fixture("v2/errors/conflict"))]);

    await expect(
      server.client.tags.create({ name: "Featured", slug: "featured", type: "label" }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("rejects a missing tag with NotFoundError", async () => {
    const server = makeClient([replay(fixture("v2/errors/not-found"))]);

    await expect(server.client.tags.get("missing")).rejects.toBeInstanceOf(NotFoundError);
  });
});
