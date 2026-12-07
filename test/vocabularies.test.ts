import { describe, expect, it } from "vitest";
import type { Vocabulary } from "../src";
import { expectCapturedRequest, fixture, header, makeClient, query, replay } from "./helpers";

// The vocabulary test/fixtures/v1/vocabularies/{create,get,update}.json capture, field by field.
const labels: Vocabulary = {
  id: "00000000-0000-4000-8000-000000000003",
  tenantId: "harness-tenant",
  applicationId: "harness-app",
  name: "Labels",
  slug: "labels",
  description: "Merchandising labels",
  metadata: { owner: "catalog" },
  isActive: true,
  createdAt: new Date("2026-01-01T00:00:29Z"),
  updatedAt: new Date("2026-01-01T00:00:30Z"),
};

describe("VocabularyService", () => {
  it("creates a vocabulary, unwrapping the {data} envelope", async () => {
    const captured = fixture("v1/vocabularies/create");
    const server = makeClient([replay(captured)]);

    const vocab = await server.client.vocabularies.create({
      applicationId: "harness-app",
      name: "Labels",
      slug: "labels",
      description: "Merchandising labels",
      metadata: { owner: "catalog" },
    });

    const request = server.requests[0]!;
    expectCapturedRequest(request, captured);
    expect(header(request, "Content-Type")).toBe("application/json");
    expect(vocab).toEqual(labels);
  });

  it("gets a vocabulary, unwrapping the {data} envelope", async () => {
    const captured = fixture("v1/vocabularies/get");
    const server = makeClient([replay(captured)]);

    const vocab = await server.client.vocabularies.get("00000000-0000-4000-8000-000000000003");

    expectCapturedRequest(server.requests[0]!, captured);
    expect(vocab).toEqual(labels);
  });

  it("updates a vocabulary, sending only the set fields and unwrapping the {data} envelope", async () => {
    const captured = fixture("v1/vocabularies/update");
    const server = makeClient([replay(captured)]);

    const vocab = await server.client.vocabularies.update("00000000-0000-4000-8000-000000000003", {
      description: "Labels the merchandising team curates",
    });

    expectCapturedRequest(server.requests[0]!, captured);
    expect(vocab).toEqual({
      ...labels,
      description: "Labels the merchandising team curates",
      updatedAt: new Date("2026-01-01T00:00:31Z"),
    });
  });

  it("deletes (deactivates) a vocabulary", async () => {
    const captured = fixture("v1/vocabularies/delete");
    const server = makeClient([replay(captured)]);

    await expect(
      server.client.vocabularies.delete("00000000-0000-4000-8000-000000000004"),
    ).resolves.toBeUndefined();

    expectCapturedRequest(server.requests[0]!, captured);
  });

  it("lists vocabularies from the {data, pagination} envelope with camelCase mapping", async () => {
    const captured = fixture("v1/vocabularies/list");
    const server = makeClient([replay(captured)]);

    const page = await server.client.vocabularies.list();

    expectCapturedRequest(server.requests[0]!, captured);
    expect(page.data).toEqual<Vocabulary[]>([
      {
        id: "00000000-0000-4000-8000-000000000001",
        tenantId: "harness-tenant",
        applicationId: null,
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

  it("sends every list parameter", async () => {
    const server = makeClient([replay(fixture("v1/vocabularies/list"))]);

    await server.client.vocabularies.list({
      applicationId: "commerce",
      includeShared: true,
      isActive: false,
      limit: 10,
      offset: 20,
    });

    expect(query(server.requests[0]!)).toEqual({
      application_id: "commerce",
      include_shared: "true",
      is_active: "false",
      limit: "10",
      offset: "20",
    });
  });
});
