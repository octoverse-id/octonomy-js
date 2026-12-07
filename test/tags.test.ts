import { describe, expect, it } from "vitest";
import { ConflictError, NotFoundError, type Tag } from "../src";
import { expectCapturedRequest, fixture, makeClient, query, replay } from "./helpers";

// The tag test/fixtures/v1/tags/{create,get,update}.json capture, field by field.
const featured: Tag = {
  id: "00000000-0000-4000-8000-00000000000a",
  tenantId: "harness-tenant",
  applicationId: "harness-app",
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
};

describe("TagService", () => {
  it("creates a tag, unwrapping the {data} envelope", async () => {
    const captured = fixture("v1/tags/create");
    const server = makeClient([replay(captured)]);

    const tag = await server.client.tags.create({
      applicationId: "harness-app",
      name: "Featured",
      slug: "featured",
      type: "label",
      description: "Hand-picked items",
      parentId: "00000000-0000-4000-8000-000000000009",
      vocabularyId: "00000000-0000-4000-8000-000000000003",
      metadata: { color: "red" },
    });

    expectCapturedRequest(server.requests[0]!, captured);
    expect(tag).toEqual(featured);
  });

  it("gets a tag, unwrapping the {data} envelope", async () => {
    const captured = fixture("v1/tags/get");
    const server = makeClient([replay(captured)]);

    const tag = await server.client.tags.get("00000000-0000-4000-8000-00000000000a");

    expectCapturedRequest(server.requests[0]!, captured);
    expect(tag).toEqual({ ...featured, usageCount: 1 });
  });

  it("updates a tag, sending only the set fields and unwrapping the {data} envelope", async () => {
    const captured = fixture("v1/tags/update");
    const server = makeClient([replay(captured)]);

    const tag = await server.client.tags.update("00000000-0000-4000-8000-00000000000a", {
      description: "Hand-picked by the merchandising team",
      metadata: { color: "red", rank: 1 },
    });

    expectCapturedRequest(server.requests[0]!, captured);
    expect(tag).toEqual({
      ...featured,
      description: "Hand-picked by the merchandising team",
      metadata: { color: "red", rank: 1 },
      usageCount: 1,
      updatedAt: new Date("2026-01-01T00:00:37Z"),
    });
  });

  it("deletes (deactivates) a tag", async () => {
    const captured = fixture("v1/tags/delete");
    const server = makeClient([replay(captured)]);

    await expect(
      server.client.tags.delete("00000000-0000-4000-8000-000000000020"),
    ).resolves.toBeUndefined();

    expectCapturedRequest(server.requests[0]!, captured);
  });

  it("lists tags from the {data, pagination} envelope with camelCase mapping", async () => {
    const captured = fixture("v1/tags/list");
    const server = makeClient([replay(captured)]);

    const page = await server.client.tags.list();

    expectCapturedRequest(server.requests[0]!, captured);
    expect(page.data.map((tag) => tag.slug)).toEqual(["green", "large", "maroon", "red"]);
    // The server omits parent_id on a root tag; the model reports null.
    expect(page.data[0]!.parentId).toBeNull();
    expect(page.data[2]).toEqual<Tag>({
      id: "00000000-0000-4000-8000-000000000007",
      tenantId: "harness-tenant",
      applicationId: null,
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

  it("lists a middle page with next and previous links", async () => {
    const captured = fixture("v1/tags/list-page");
    const server = makeClient([replay(captured)]);

    const page = await server.client.tags.list({ limit: 1, offset: 1 });

    expectCapturedRequest(server.requests[0]!, captured);
    expect(page.data.map((tag) => tag.slug)).toEqual(["green"]);
    expect(page.pagination).toEqual({
      limit: 1,
      offset: 1,
      count: 6,
      next: "http://127.0.0.1:8000/api/v1/tags?limit=1&offset=2",
      previous: "http://127.0.0.1:8000/api/v1/tags?limit=1",
    });
  });

  it("lists an empty page", async () => {
    const captured = fixture("v1/tags/list-empty");
    const server = makeClient([replay(captured)]);

    const page = await server.client.tags.list({ slug: "no-such-tag" });

    expectCapturedRequest(server.requests[0]!, captured);
    expect(page.data).toEqual([]);
    expect(page.pagination.count).toBe(0);
  });

  it("sends every list parameter", async () => {
    const server = makeClient([replay(fixture("v1/tags/list-empty"))]);

    await server.client.tags.list({
      applicationId: "commerce",
      includeShared: true,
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

  it("rejects a duplicate with ConflictError", async () => {
    const server = makeClient([
      { status: 409, data: { error: { code: "conflict", message: "duplicate slug" } } },
    ]);

    await expect(
      server.client.tags.create({ name: "Featured", slug: "featured", type: "label" }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("rejects a missing tag with NotFoundError", async () => {
    const server = makeClient([
      { status: 404, data: { error: { code: "not_found", message: "Resource not found." } } },
    ]);
    await expect(server.client.tags.get("missing")).rejects.toBeInstanceOf(NotFoundError);
  });
});
