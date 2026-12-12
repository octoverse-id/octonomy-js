import { describe, expect, expectTypeOf, it } from "vitest";
import {
  isApiError,
  OctonomyMalformedResponseError,
  type TagAlias,
  type TagResolution,
  ValidationError,
} from "../src";
import {
  expectCapturedRequest,
  fixture,
  makeClient,
  mutated,
  query,
  replay,
  scopeOf,
} from "./helpers";

// The alias each version's create/get fixtures capture, field by field. The
// v2 captures run inside the merchant namespace "harness-merchant-a".
const staffPick: Record<"v1" | "v2", TagAlias> = {
  v1: {
    id: "00000000-0000-4000-8000-00000000001f",
    tenantId: "harness-tenant",
    applicationId: "harness-app",
    namespaceType: null,
    namespaceId: null,
    tagId: "00000000-0000-4000-8000-00000000000a",
    name: "Staff Pick",
    slug: "staff-pick",
    metadata: { source: "editorial" },
    isActive: true,
    createdAt: new Date("2026-01-01T00:00:46Z"),
    updatedAt: new Date("2026-01-01T00:00:47Z"),
  },
  v2: {
    id: "00000000-0000-4000-8000-000000000041",
    tenantId: "harness-tenant",
    applicationId: "harness-app",
    namespaceType: "merchant",
    namespaceId: "harness-merchant-a",
    tagId: "00000000-0000-4000-8000-00000000002d",
    name: "Staff Pick",
    slug: "staff-pick",
    metadata: { source: "editorial" },
    isActive: true,
    createdAt: new Date("2026-01-01T00:01:13Z"),
    updatedAt: new Date("2026-01-01T00:01:14Z"),
  },
};

const renamedAt = { v1: "2026-01-01T00:00:48Z", v2: "2026-01-01T00:01:15Z" };

describe.each(["v1", "v2"] as const)("TagAliasService on %s", (version) => {
  const alias = staffPick[version];
  // A v2 capture names its application in the query of every call but create.
  const app = version === "v2" ? { applicationId: "harness-app" } : {};

  function serve(name: string) {
    const captured = fixture(`${version}/tag-aliases/${name}`);
    return { captured, server: makeClient([replay(captured)], { apiVersion: version }) };
  }

  it("creates an alias, sending tagId as tag_id", async () => {
    const { captured, server } = serve("create");

    const created = await server.client.aliases.create(
      {
        applicationId: "harness-app",
        tagId: alias.tagId,
        name: "Staff Pick",
        slug: "staff-pick",
        metadata: { source: "editorial" },
      },
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(created).toEqual(alias);
  });

  it("gets an alias", async () => {
    const { captured, server } = serve("get");

    const got = await server.client.aliases.get(alias.id, app, scopeOf(captured));

    expectCapturedRequest(server.requests[0]!, captured);
    expect(got).toEqual(alias);
  });

  it("lists aliases with their pagination", async () => {
    const { captured, server } = serve("list");

    const page = await server.client.aliases.list(app, scopeOf(captured));

    expectCapturedRequest(server.requests[0]!, captured);
    const slugs = version === "v2" ? ["promo"] : ["big", "scarlet"];
    expect(page.data.map((row) => row.slug)).toEqual(slugs);
    expect(page.pagination).toEqual({
      limit: 50,
      offset: 0,
      count: slugs.length,
      next: null,
      previous: null,
    });
  });

  it("walks every alias, a page of 200 at a time", async () => {
    const { captured, server } = serve("list");

    const slugs: string[] = [];
    for await (const row of server.client.aliases.walk(app, scopeOf(captured))) {
      slugs.push(row.slug);
    }

    expect(slugs).toEqual(version === "v2" ? ["promo"] : ["big", "scarlet"]);
    expect(query(server.requests[0]!)).toEqual({
      ...captured.request.query,
      limit: "200",
      offset: "0",
    });
  });

  it("updates an alias, sending only what is set", async () => {
    const { captured, server } = serve("update");

    const renamed = await server.client.aliases.update(
      alias.id,
      { ...app, name: "Staff Picks" },
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(renamed).toEqual({
      ...alias,
      name: "Staff Picks",
      updatedAt: new Date(renamedAt[version]),
    });
  });

  it("deactivates an alias with DELETE", async () => {
    const { captured, server } = serve("delete");

    await expect(
      server.client.aliases.delete(alias.id, app, scopeOf(captured)),
    ).resolves.toBeUndefined();

    expectCapturedRequest(server.requests[0]!, captured);
  });
});

describe.each(["v1", "v2"] as const)("a tag's aliases on %s", (version) => {
  const captured = fixture(`${version}/tags/aliases`);
  const tagId =
    version === "v2"
      ? "00000000-0000-4000-8000-00000000002b"
      : "00000000-0000-4000-8000-000000000008";
  const app = version === "v2" ? { applicationId: "harness-app" } : {};
  const slug = version === "v2" ? "promo" : "scarlet";

  it("lists them (GET /tags/{tagId}/aliases)", async () => {
    const server = makeClient([replay(captured)], { apiVersion: version });

    const page = await server.client.tags.listAliases(tagId, app, scopeOf(captured));

    expectCapturedRequest(server.requests[0]!, captured);
    expect(page.data.map((row) => [row.slug, row.tagId])).toEqual([[slug, tagId]]);
    expect(page.pagination.count).toBe(1);
  });

  it("walks them under the tag's path", async () => {
    const server = makeClient([replay(captured)], { apiVersion: version });

    const slugs: string[] = [];
    for await (const row of server.client.tags.walkAliases(tagId, app, scopeOf(captured))) {
      slugs.push(row.slug);
    }

    expect(slugs).toEqual([slug]);
    expect(new URL(server.requests[0]!.url).pathname).toBe(captured.request.path);
    expect(query(server.requests[0]!)).toEqual({
      ...captured.request.query,
      limit: "200",
      offset: "0",
    });
  });
});

describe("tags.resolve", () => {
  it.each([
    ["v1", "tag", { slug: "red", type: "color" }, "red", null],
    ["v1", "alias", { slug: "scarlet" }, "red", "scarlet"],
    ["v2", "tag", { applicationId: "harness-app", slug: "sale", type: "label" }, "sale", null],
    ["v2", "alias", { applicationId: "harness-app", slug: "promo" }, "sale", "promo"],
  ] as const)(
    "resolves on %s through a %s, sending the query the capture did",
    async (version, kind, params, tag, alias) => {
      const captured = fixture(`${version}/tag-resolution/${kind}`);
      const server = makeClient([replay(captured)], { apiVersion: version });

      const found = await server.client.tags.resolve(params, scopeOf(captured));

      expectCapturedRequest(server.requests[0]!, captured);
      // A read sends no body, though its params object is required.
      expect(server.requests[0]!.body).toBeUndefined();
      expect(found.matchedType).toBe(kind);
      expect(found.tag.slug).toBe(tag);
      expect(found.matchedAlias?.slug ?? null).toBe(alias);
      if (found.matchedType === "alias") {
        expect(found.matchedAlias.tagId).toBe(found.tag.id);
      }
    },
  );

  // Captured from 3.2.2 (make fixtures): neither failure is a NotFoundError.
  it.each([
    ["no-match", "js-capture-no-such-slug", "slug", "No active tag or alias matched this slug."],
    ["type-ambiguous", "red", "type", "Multiple canonical tags match this slug; provide type."],
  ])("answers %s with a ValidationError on `%s`", async (name, slug, _field, says) => {
    const captured = fixture(`js/v2/tag-resolution/${name}`);
    const server = makeClient([replay(captured)]);

    const error = await server.client.tags.resolve({ slug }).then(
      () => expect.unreachable("resolved"),
      (caught: unknown) => caught as ValidationError,
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(error).toBeInstanceOf(ValidationError);
    expect(isApiError(error, "validation_error")).toBe(true);
    expect(error.details).toEqual({ [_field]: [says] });
    expect(error.sideEffects).toBe("none");
  });

  it("narrows matchedAlias on matchedType", () => {
    expectTypeOf<
      Extract<TagResolution, { matchedType: "alias" }>["matchedAlias"]
    >().toEqualTypeOf<TagAlias>();
    expectTypeOf<
      Extract<TagResolution, { matchedType: "tag" }>["matchedAlias"]
    >().toEqualTypeOf<null>();
  });

  it("sends scope and includeGlobal", async () => {
    const captured = fixture("v2/tag-resolution/alias");
    const server = makeClient([replay(captured)]);

    await server.client.tags.resolve(
      { applicationId: "harness-app", slug: "promo", scope: "global", includeGlobal: true },
      scopeOf(captured),
    );

    expect(query(server.requests[0]!)).toEqual({
      application_id: "harness-app",
      slug: "promo",
      scope: "global",
      include_global: "true",
    });
  });

  async function decodeFailure(change: Parameters<typeof mutated>[1], kind = "alias") {
    const captured = fixture(`v2/tag-resolution/${kind}`);
    const server = makeClient([mutated(captured, change)]);
    const error = await server.client.tags.resolve({ slug: "x" }).then(
      () => expect.unreachable("decoded"),
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(OctonomyMalformedResponseError);
    expect((error as OctonomyMalformedResponseError).reason).toBe("decode");
    return (error as OctonomyMalformedResponseError).message;
  }

  it("refuses a matched_type it does not know, since the union would lie", async () => {
    expect(await decodeFailure({ path: ["data", "matched_type"], set: "synonym" })).toContain(
      'data.matched_type: expected one of "tag", "alias", got "synonym"',
    );
  });

  it("refuses an alias match without the alias, and a tag match with one", async () => {
    expect(await decodeFailure({ path: ["data", "matched_alias"], set: null })).toContain(
      'data.matched_alias: expected an object when matched_type is "alias", got null',
    );
    expect(await decodeFailure({ path: ["data", "matched_type"], set: "tag" })).toContain(
      'data.matched_alias: expected null when matched_type is "tag", got an object',
    );
  });

  it("requires every key, matched_alias included, and names nested paths", async () => {
    expect(await decodeFailure({ path: ["data", "matched_alias"], drop: true }, "tag")).toContain(
      "data.matched_alias: missing (expected a JSON object or null)",
    );
    expect(await decodeFailure({ path: ["data", "tag"], drop: true })).toContain(
      "data.tag: missing (expected a JSON object)",
    );
    expect(await decodeFailure({ path: ["data", "matched_alias", "slug"], drop: true })).toContain(
      "data.matched_alias.slug: missing (expected a string)",
    );
    expect(await decodeFailure({ path: ["data", "tag", "usage_count"], set: "2" })).toContain(
      "data.tag.usage_count: expected a non-negative integer, got a string",
    );
  });
});
