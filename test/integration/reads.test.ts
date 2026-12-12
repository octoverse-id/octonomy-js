/**
 * Reads of the seeded corpus (scripts/octonomy-harness.sh, seed_corpus), in
 * every partition. The harness proved each count with curl before writing its
 * env file, so a difference here is the SDK's.
 */

import { expect, it } from "vitest";
import { ForbiddenError, type Tag } from "../../src";
import { vendored } from "../corpus";
import { client, describeHarness, harness, merchant } from "./harness";

const slugs = (rows: Array<{ slug: string }>): string[] => rows.map((row) => row.slug).sort();
const partition = (tag: Tag): string => tag.namespaceId ?? "global";

describeHarness("the harness", () => {
  // The counts below are 3.2.2's, and CI's anonymous-pull check reads the image from
  // test/vendored.json: a harness on another image would pass neither for the right reason.
  it("runs the server release the corpus pins", () => {
    expect(harness().serverImage).toBe(vendored().server.image);
  });
});

describeHarness("tags and vocabularies, as seeded", () => {
  it("lists the global tags of the tenant and the application", async () => {
    const page = await client().tags.list({ applicationId: harness().applicationId });
    expect(page.pagination.count).toBe(4);
    expect(slugs(page.data)).toEqual(["green", "large", "maroon", "red"]);
    for (const tag of page.data) {
      expect(tag.tenantId).toBe(harness().tenantId);
      expect(tag.namespaceType).toBeNull();
      expect(tag.namespaceId).toBeNull();
    }
    const large = page.data.find((tag) => tag.slug === "large");
    expect(large?.applicationId).toBe(harness().applicationId);
    expect(page.data.find((tag) => tag.slug === "red")?.applicationId).toBeNull();
  });

  it("lists each merchant partition apart, though `red` has one slug in all three", async () => {
    const h = harness();
    const a = await client().tags.list(
      { applicationId: h.applicationId },
      merchant(h.namespaceAId),
    );
    const b = await client().tags.list(
      { applicationId: h.applicationId },
      merchant(h.namespaceBId),
    );
    expect(slugs(a.data)).toEqual(["red", "sale"]);
    expect(slugs(b.data)).toEqual(["clearance", "red"]);
    expect(a.data.map(partition)).toEqual([h.namespaceAId, h.namespaceAId]);
    expect(b.data.map(partition)).toEqual([h.namespaceBId, h.namespaceBId]);
  });

  it("reads only the global partition over /api/v1", async () => {
    const page = await client({ apiVersion: "v1" }).tags.list({
      applicationId: harness().applicationId,
    });
    expect(slugs(page.data)).toEqual(["green", "large", "maroon", "red"]);
    expect(page.data.map(partition)).toEqual(["global", "global", "global", "global"]);
  });

  it("gets a tag by id, with its parent and vocabulary", async () => {
    const octonomy = client();
    const listed = (await octonomy.tags.list({ applicationId: harness().applicationId })).data;
    const red = listed.find((tag) => tag.slug === "red");
    const maroon = listed.find((tag) => tag.slug === "maroon");
    expect(red).toBeDefined();
    expect(maroon).toBeDefined();
    const got = await octonomy.tags.get(maroon?.id ?? "");
    expect(got).toEqual(maroon);
    expect(got.parentId).toBe(red?.id);
    expect(got.vocabularyId).toBe(red?.vocabularyId);
    expect(got.createdAt).toBeInstanceOf(Date);

    const colors = await octonomy.vocabularies.get(red?.vocabularyId ?? "");
    expect(colors.slug).toBe("colors");
    expect(colors.applicationId).toBeNull();
  });

  it("lists the vocabularies of each partition", async () => {
    const h = harness();
    const global = await client().vocabularies.list({ applicationId: h.applicationId });
    const a = await client().vocabularies.list(
      { applicationId: h.applicationId },
      merchant(h.namespaceAId),
    );
    expect(slugs(global.data)).toEqual(["colors", "sizes"]);
    expect(slugs(a.data)).toEqual(["harness-probe-a"]);
  });

  it("widens a merchant read to global rows with includeGlobal", async () => {
    const h = harness();
    const page = await client().tags.list(
      { applicationId: h.applicationId, includeGlobal: true },
      merchant(h.namespaceAId),
    );
    expect(page.pagination.count).toBe(6);
    expect(page.data.filter((tag) => tag.namespaceId === h.namespaceAId)).toHaveLength(2);
    expect(page.data.filter((tag) => tag.namespaceId === null)).toHaveLength(4);
  });
});

describeHarness("an exact merchant grant", () => {
  it("is refused in another merchant's partition, not filtered", async () => {
    const h = harness();
    const asA = client({ token: h.namespaceAToken });
    const refused = await asA.tags
      .list({ applicationId: h.applicationId }, merchant(h.namespaceBId))
      .catch((e) => e);
    expect(refused).toBeInstanceOf(ForbiddenError);
    expect((refused as ForbiddenError).statusCode).toBe(403);
  });

  it("sees no global rows with includeGlobal: the opt-in is fail-closed for it", async () => {
    const h = harness();
    const page = await client({ token: h.namespaceAToken }).tags.list(
      { applicationId: h.applicationId, includeGlobal: true },
      merchant(h.namespaceAId),
    );
    expect(slugs(page.data)).toEqual(["red", "sale"]);
    expect(page.data.map(partition)).toEqual([h.namespaceAId, h.namespaceAId]);
  });
});

describeHarness("the read-only token", () => {
  it("reads, and is refused a write", async () => {
    const reader = client({ token: harness().readToken });
    // Tenant-wide with no applicationId: every global row, application-scoped ones included.
    const page = await reader.tags.list();
    expect(slugs(page.data)).toEqual(["green", "large", "maroon", "red"]);
    const refused = await reader.vocabularies
      .create({ name: "No", slug: "read-token-write" })
      .catch((e) => e);
    expect(refused).toBeInstanceOf(ForbiddenError);
  });
});
