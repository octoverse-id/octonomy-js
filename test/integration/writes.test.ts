/**
 * Writes, each run in a merchant namespace of its own (freshNamespace), so they
 * never change the seeded counts the read tests require and never meet an
 * earlier run's rows.
 */

import { expect, it } from "vitest";
import { ConflictError, NotFoundError } from "../../src";
import { client, describeHarness, freshNamespace, harness, merchant } from "./harness";

describeHarness("tag and vocabulary writes", () => {
  it("creates, reads, updates and deactivates a vocabulary and a tag", async () => {
    const octonomy = client();
    const applicationId = harness().applicationId;
    const scope = merchant(freshNamespace("crud"));

    const vocabulary = await octonomy.vocabularies.create(
      {
        applicationId,
        name: "Seasons",
        slug: "seasons",
        description: "Written by the integration suite",
      },
      scope,
    );
    expect(vocabulary.namespaceId).toBe(scope.namespace?.id);
    expect(vocabulary.applicationId).toBe(applicationId);

    const tag = await octonomy.tags.create(
      {
        applicationId,
        name: "Winter",
        slug: "winter",
        type: "season",
        vocabularyId: vocabulary.id,
        description: "Cold",
        metadata: { months: [12, 1, 2] },
      },
      scope,
    );
    expect(tag).toMatchObject({
      name: "Winter",
      slug: "winter",
      vocabularyId: vocabulary.id,
      metadata: { months: [12, 1, 2] },
      isActive: true,
      usageCount: 0,
    });
    expect(await octonomy.tags.get(tag.id, { applicationId }, scope)).toEqual(tag);

    // PATCH sends only what is set: the description survives a rename.
    const renamed = await octonomy.tags.update(
      tag.id,
      { applicationId, name: "Deep Winter" },
      scope,
    );
    expect(renamed.name).toBe("Deep Winter");
    expect(renamed.description).toBe("Cold");
    expect(renamed.updatedAt.getTime()).toBeGreaterThanOrEqual(tag.updatedAt.getTime());

    // delete() deactivates: the row is still there, inactive.
    await octonomy.tags.delete(tag.id, { applicationId }, scope);
    const after = await octonomy.tags.get(tag.id, { applicationId }, scope);
    expect(after.isActive).toBe(false);
    const active = await octonomy.tags.list({ applicationId, isActive: true }, scope);
    expect(active.data.map((row) => row.id)).not.toContain(tag.id);

    await octonomy.vocabularies.delete(vocabulary.id, { applicationId }, scope);
    expect(
      (await octonomy.vocabularies.get(vocabulary.id, { applicationId }, scope)).isActive,
    ).toBe(false);
  });

  it("answers a duplicate slug with ConflictError, and an unknown id with NotFoundError", async () => {
    const octonomy = client();
    const applicationId = harness().applicationId;
    const scope = merchant(freshNamespace("conflict"));
    await octonomy.tags.create({ applicationId, name: "Once", slug: "once", type: "label" }, scope);
    const twice = await octonomy.tags
      .create({ applicationId, name: "Once", slug: "once", type: "label" }, scope)
      .catch((e) => e);
    expect(twice).toBeInstanceOf(ConflictError);
    expect(twice.sideEffects).toBe("none");

    const missing = await octonomy.tags
      .get("00000000-0000-4000-8000-000000000000", { applicationId }, scope)
      .catch((e) => e);
    expect(missing).toBeInstanceOf(NotFoundError);
  });
});
