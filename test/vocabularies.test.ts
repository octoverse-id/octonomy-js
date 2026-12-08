import { describe, expect, it } from "vitest";
import type { Vocabulary } from "../src";
import {
  expectCapturedRequest,
  fixture,
  header,
  makeClient,
  query,
  replay,
  scopeOf,
} from "./helpers";

// The vocabulary each version's create/get/update fixtures capture, field by
// field. The v2 captures run inside the merchant namespace "harness-merchant-a".
const labels: Record<"v1" | "v2", Vocabulary> = {
  v1: {
    id: "00000000-0000-4000-8000-000000000003",
    tenantId: "harness-tenant",
    applicationId: "harness-app",
    namespaceType: null,
    namespaceId: null,
    name: "Labels",
    slug: "labels",
    description: "Merchandising labels",
    metadata: { owner: "catalog" },
    isActive: true,
    createdAt: new Date("2026-01-01T00:00:29Z"),
    updatedAt: new Date("2026-01-01T00:00:30Z"),
  },
  v2: {
    id: "00000000-0000-4000-8000-000000000028",
    tenantId: "harness-tenant",
    applicationId: "harness-app",
    namespaceType: "merchant",
    namespaceId: "harness-merchant-a",
    name: "Labels",
    slug: "labels",
    description: "Merchandising labels",
    metadata: { owner: "catalog" },
    isActive: true,
    createdAt: new Date("2026-01-01T00:00:54Z"),
    updatedAt: new Date("2026-01-01T00:00:55Z"),
  },
};

const updatedAt = { v1: "2026-01-01T00:00:31Z", v2: "2026-01-01T00:00:56Z" };
const deletedId = {
  v1: "00000000-0000-4000-8000-000000000004",
  v2: "00000000-0000-4000-8000-000000000029",
};

describe.each(["v1", "v2"] as const)("VocabularyService on %s", (version) => {
  const vocabulary = labels[version];
  // A v2 capture names its application in the query of every call but create.
  const app = version === "v2" ? { applicationId: "harness-app" } : {};

  function serve(name: string) {
    const captured = fixture(`${version}/vocabularies/${name}`);
    return { captured, server: makeClient([replay(captured)], { apiVersion: version }) };
  }

  it("creates a vocabulary, unwrapping the {data} envelope", async () => {
    const { captured, server } = serve("create");

    const created = await server.client.vocabularies.create(
      {
        applicationId: "harness-app",
        name: "Labels",
        slug: "labels",
        description: "Merchandising labels",
        metadata: { owner: "catalog" },
      },
      scopeOf(captured),
    );

    const request = server.requests[0]!;
    expectCapturedRequest(request, captured);
    expect(header(request, "Content-Type")).toBe("application/json");
    expect(created).toEqual(vocabulary);
  });

  it("gets a vocabulary", async () => {
    const { captured, server } = serve("get");

    const got = await server.client.vocabularies.get(vocabulary.id, app, scopeOf(captured));

    expectCapturedRequest(server.requests[0]!, captured);
    expect(got).toEqual(vocabulary);
  });

  it("updates a vocabulary, sending only the set fields", async () => {
    const { captured, server } = serve("update");

    const updated = await server.client.vocabularies.update(
      vocabulary.id,
      { ...app, description: "Labels the merchandising team curates" },
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(updated).toEqual({
      ...vocabulary,
      description: "Labels the merchandising team curates",
      updatedAt: new Date(updatedAt[version]),
    });
  });

  it("deletes (deactivates) a vocabulary", async () => {
    const { captured, server } = serve("delete");

    await expect(
      server.client.vocabularies.delete(deletedId[version], app, scopeOf(captured)),
    ).resolves.toBeUndefined();

    expectCapturedRequest(server.requests[0]!, captured);
  });

  it("lists vocabularies from the {data, pagination} envelope", async () => {
    const { captured, server } = serve("list");

    const page = await server.client.vocabularies.list(app, scopeOf(captured));

    expectCapturedRequest(server.requests[0]!, captured);
    const wire = captured.response.body as { data: unknown[]; pagination: unknown };
    expect(page.data).toHaveLength(wire.data.length);
    expect(page.pagination).toEqual(wire.pagination);
  });
});

describe("VocabularyService on v1, field by field", () => {
  it("maps list rows, reading the namespace pair v1 strips as null", async () => {
    const captured = fixture("v1/vocabularies/list");
    const server = makeClient([replay(captured)], { apiVersion: "v1" });

    const page = await server.client.vocabularies.list();

    expectCapturedRequest(server.requests[0]!, captured);
    expect(page.data).toEqual<Vocabulary[]>([
      {
        id: "00000000-0000-4000-8000-000000000001",
        tenantId: "harness-tenant",
        applicationId: null,
        namespaceType: null,
        namespaceId: null,
        name: "Colors",
        slug: "colors",
        description: "Shared by every application in the tenant",
        metadata: {},
        isActive: true,
        createdAt: new Date("2026-01-01T00:00:02Z"),
        updatedAt: new Date("2026-01-01T00:00:03Z"),
      },
      {
        id: "00000000-0000-4000-8000-000000000002",
        tenantId: "harness-tenant",
        applicationId: "harness-app",
        namespaceType: null,
        namespaceId: null,
        name: "Sizes",
        slug: "sizes",
        description: null,
        metadata: {},
        isActive: true,
        createdAt: new Date("2026-01-01T00:00:04Z"),
        updatedAt: new Date("2026-01-01T00:00:05Z"),
      },
    ]);
    expect(page.pagination).toEqual({ limit: 50, offset: 0, count: 2, next: null, previous: null });
  });
});

describe("VocabularyService on v2 namespaces", () => {
  const scope = { namespace: { type: "merchant", id: "harness-merchant-a" } };
  const id = "00000000-0000-4000-8000-000000000028";

  it("lists global vocabularies unscoped, with a null namespace pair", async () => {
    const captured = fixture("v2/vocabularies/list-global");
    const server = makeClient([replay(captured)]);

    const page = await server.client.vocabularies.list();

    expectCapturedRequest(server.requests[0]!, captured);
    expect(page.data.map((row) => [row.slug, row.namespaceType, row.namespaceId])).toEqual([
      ["colors", null, null],
      ["labels", null, null],
      ["sizes", null, null],
    ]);
  });

  it("adds global vocabularies to a namespaced list with includeGlobal", async () => {
    const captured = fixture("v2/vocabularies/list-include-global");
    const server = makeClient([replay(captured)]);

    const page = await server.client.vocabularies.list(
      { applicationId: "harness-app", includeGlobal: true },
      scope,
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(page.data.map((row) => [row.slug, row.namespaceType])).toEqual([
      ["colors", null],
      ["harness-probe-a", "merchant"],
      ["labels", null],
      ["sizes", null],
    ]);
  });

  it("clears the description with null", async () => {
    const captured = fixture("v2/vocabularies/update-clear");
    const server = makeClient([replay(captured)]);

    const vocabulary = await server.client.vocabularies.update(
      id,
      { applicationId: "harness-app", description: null },
      scope,
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(vocabulary.description).toBeNull();
  });

  it("keeps numeric metadata keys as an object, not an array", async () => {
    const captured = fixture("v2/vocabularies/update-numeric-metadata");
    const server = makeClient([replay(captured)]);

    const vocabulary = await server.client.vocabularies.update(
      id,
      { applicationId: "harness-app", metadata: { "0": "a", "1": "b" } },
      scope,
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(vocabulary.metadata).toEqual({ "0": "a", "1": "b" });
    expect(Array.isArray(vocabulary.metadata)).toBe(false);
  });

  it("clears metadata with an empty object", async () => {
    const captured = fixture("v2/vocabularies/update-empty-metadata");
    const server = makeClient([replay(captured)]);

    const vocabulary = await server.client.vocabularies.update(
      id,
      { applicationId: "harness-app", metadata: {} },
      scope,
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(vocabulary.metadata).toEqual({});
  });
});

describe("VocabularyService list parameters", () => {
  it("sends every list parameter", async () => {
    const server = makeClient([replay(fixture("v2/vocabularies/list-global"))]);

    await server.client.vocabularies.list({
      applicationId: "commerce",
      includeShared: true,
      includeGlobal: true,
      isActive: false,
      query: "lab",
      slug: "labels",
      limit: 10,
      offset: 20,
    });

    expect(query(server.requests[0]!)).toEqual({
      application_id: "commerce",
      include_shared: "true",
      include_global: "true",
      is_active: "false",
      q: "lab",
      slug: "labels",
      limit: "10",
      offset: "20",
    });
  });
});
