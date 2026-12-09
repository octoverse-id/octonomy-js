/**
 * Aliases and slug resolution against the seeded corpus: global `scarlet`
 * (shared, on `red`) and `big` (in the application, on `large`), and merchant
 * A's `promo` (on `sale`). Writes run in a namespace of their own.
 */

import { expect, it } from "vitest";
import { type TagResolution, ValidationError } from "../../src";
import { client, describeHarness, freshNamespace, harness, merchant } from "./harness";

const slugs = (rows: Array<{ slug: string }>): string[] => rows.map((row) => row.slug).sort();

/** The ValidationError a resolve rejects with, and the detail key it names. */
async function unresolved(promise: Promise<TagResolution>): Promise<string[]> {
  const error = await promise.then(
    () => expect.unreachable("resolved"),
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ValidationError);
  return Object.keys((error as ValidationError).details);
}

describeHarness("aliases, as seeded", () => {
  it("lists each partition's aliases", async () => {
    const h = harness();
    const app = { applicationId: h.applicationId };
    expect(slugs((await client().aliases.list(app)).data)).toEqual(["big", "scarlet"]);
    expect(slugs((await client().aliases.list(app, merchant(h.namespaceAId))).data)).toEqual([
      "promo",
    ]);
    expect((await client().aliases.list(app, merchant(h.namespaceBId))).data).toEqual([]);
    expect(slugs((await client({ apiVersion: "v1" }).aliases.list(app)).data)).toEqual([
      "big",
      "scarlet",
    ]);
  });

  it("lists and walks one tag's aliases, and gets one by id", async () => {
    const octonomy = client();
    const red = (await octonomy.tags.list({ slug: "red" })).data[0];
    expect(red?.namespaceId).toBeNull();
    const listed = await octonomy.tags.listAliases(red?.id ?? "");
    expect(slugs(listed.data)).toEqual(["scarlet"]);
    const walked = [];
    for await (const alias of octonomy.tags.walkAliases(red?.id ?? "", { pageSize: 1 })) {
      walked.push(alias);
    }
    expect(walked).toEqual(listed.data);
    expect(await octonomy.aliases.get(listed.data[0]?.id ?? "")).toEqual(listed.data[0]);
  });
});

describeHarness("tags.resolve", () => {
  it("resolves a tag's own slug and an alias's to the same canonical tag", async () => {
    const octonomy = client();
    const own = await octonomy.tags.resolve({ slug: "red" });
    const alias = await octonomy.tags.resolve({ slug: "scarlet" });
    expect(own.matchedType).toBe("tag");
    expect(own.matchedAlias).toBeNull();
    expect(alias.matchedType).toBe("alias");
    expect(alias.matchedAlias?.slug).toBe("scarlet");
    expect(alias.tag.id).toBe(own.tag.id);
    const v1 = await client({ apiVersion: "v1" }).tags.resolve({ slug: "scarlet" });
    expect([v1.matchedType, v1.tag.id]).toEqual(["alias", own.tag.id]);
  });

  it("searches an application's rows only when the call names it", async () => {
    const octonomy = client();
    expect(await unresolved(octonomy.tags.resolve({ slug: "big" }))).toEqual(["slug"]);
    const found = await octonomy.tags.resolve({
      slug: "big",
      applicationId: harness().applicationId,
    });
    expect([found.matchedType, found.tag.slug]).toEqual(["alias", "large"]);
  });

  it("prefers the namespace's own tag, and reaches global rows only on opt-in", async () => {
    const h = harness();
    const scoped = merchant(h.namespaceAId);
    const app = { applicationId: h.applicationId };
    const own = await client().tags.resolve({ ...app, slug: "red" }, scoped);
    expect(own.tag.namespaceId).toBe(h.namespaceAId);

    expect(await unresolved(client().tags.resolve({ ...app, slug: "scarlet" }, scoped))).toEqual([
      "slug",
    ]);
    const widened = await client().tags.resolve(
      { ...app, slug: "scarlet", includeGlobal: true },
      scoped,
    );
    const pinned = await client().tags.resolve(
      { ...app, slug: "scarlet", scope: "global" },
      scoped,
    );
    expect(widened.tag.namespaceId).toBeNull();
    expect(pinned.tag.id).toBe(widened.tag.id);
  });

  it("keeps global rows from an exact merchant grant, even when it opts in", async () => {
    const h = harness();
    const asA = client({ token: h.namespaceAToken });
    const call = asA.tags.resolve(
      { applicationId: h.applicationId, slug: "scarlet", includeGlobal: true },
      merchant(h.namespaceAId),
    );
    expect(await unresolved(call)).toEqual(["slug"]);
    const own = await asA.tags.resolve(
      { applicationId: h.applicationId, slug: "promo" },
      merchant(h.namespaceAId),
    );
    expect([own.matchedType, own.tag.slug]).toEqual(["alias", "sale"]);
  });
});

describeHarness("alias writes", () => {
  it("creates, renames, deactivates and reactivates an alias, which resolves only while active", async () => {
    const octonomy = client();
    const applicationId = harness().applicationId;
    const scope = merchant(freshNamespace("alias"));
    const tag = await octonomy.tags.create(
      { applicationId, name: "Autumn", slug: "autumn", type: "season" },
      scope,
    );
    const alias = await octonomy.aliases.create(
      { applicationId, tagId: tag.id, name: "Fall", slug: "fall", metadata: { locale: "en-US" } },
      scope,
    );
    expect(alias).toMatchObject({
      tagId: tag.id,
      slug: "fall",
      isActive: true,
      namespaceId: scope.namespace?.id,
    });

    const found = await octonomy.tags.resolve({ applicationId, slug: "fall" }, scope);
    expect(found.matchedType === "alias" && found.matchedAlias.id).toBe(alias.id);
    expect(found.tag.id).toBe(tag.id);

    const renamed = await octonomy.aliases.update(
      alias.id,
      { applicationId, name: "Fall season" },
      scope,
    );
    expect([renamed.name, renamed.slug, renamed.metadata]).toEqual([
      "Fall season",
      "fall",
      { locale: "en-US" },
    ]);

    await octonomy.aliases.delete(alias.id, { applicationId }, scope);
    expect((await octonomy.aliases.get(alias.id, { applicationId }, scope)).isActive).toBe(false);
    expect(await unresolved(octonomy.tags.resolve({ applicationId, slug: "fall" }, scope))).toEqual(
      ["slug"],
    );

    const back = await octonomy.aliases.update(alias.id, { applicationId, isActive: true }, scope);
    expect(back.isActive).toBe(true);
    expect((await octonomy.tags.resolve({ applicationId, slug: "fall" }, scope)).tag.id).toBe(
      tag.id,
    );
  });

  it("walks a tag's aliases across pages, each page under the tag's path", async () => {
    const octonomy = client();
    const applicationId = harness().applicationId;
    const scope = merchant(freshNamespace("alias-walk"));
    const tag = await octonomy.tags.create(
      { applicationId, name: "Winter", slug: "winter", type: "season" },
      scope,
    );
    for (const slug of ["cold", "snowy", "frosty"]) {
      await octonomy.aliases.create({ applicationId, tagId: tag.id, name: slug, slug }, scope);
    }

    const walked: string[] = [];
    const walk = octonomy.tags.walkAliases(tag.id, { applicationId, pageSize: 1 }, scope);
    for await (const alias of walk) {
      walked.push(alias.slug);
    }

    const listed = await octonomy.tags.listAliases(tag.id, { applicationId }, scope);
    expect(walked).toEqual(listed.data.map((alias) => alias.slug));
    expect(walked.sort()).toEqual(["cold", "frosty", "snowy"]);
  });

  it("filters only canonical tags by type: an alias match keeps its tag's type", async () => {
    const found = await client().tags.resolve({ slug: "scarlet", type: "label" });
    expect([found.matchedType, found.tag.slug, found.tag.type]).toEqual(["alias", "red", "color"]);
  });
});
