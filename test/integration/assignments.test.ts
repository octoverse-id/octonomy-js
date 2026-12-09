/**
 * Assignment writes against a real Octonomy. Each test writes in a namespace
 * of its own, so the seeded corpus's exact counts hold for the other suites.
 */

import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { type Octonomy, type RequestOptions, ValidationError } from "../../src";
import { client, describeHarness, freshNamespace, harness, merchant } from "./harness";

interface Setup {
  octonomy: Octonomy;
  scope: RequestOptions;
  applicationId: string;
  /** A resource of the caller's, fresh to this test. */
  sku: { applicationId: string; resourceType: string; resourceId: string };
  /** Create an active label in the test's namespace and application; returns its id. */
  tag: (slug: string) => Promise<string>;
}

function setup(label: string): Setup {
  const octonomy = client();
  const applicationId = harness().applicationId;
  const scope = merchant(freshNamespace(label));
  return {
    octonomy,
    scope,
    applicationId,
    sku: { applicationId, resourceType: "product", resourceId: `sku-${randomUUID()}` },
    tag: async (slug) =>
      (await octonomy.tags.create({ applicationId, name: slug, slug, type: "label" }, scope)).id,
  };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => expect.unreachable("resolved"),
    (error: unknown) => error,
  );
}

describeHarness("assignments", () => {
  it("creates an assignment (201), then finds it (200)", async () => {
    const { octonomy, scope, sku, tag } = setup("assign");
    const tagId = await tag("first");

    const made = await octonomy.assignments.create({ ...sku, tagId, assignedBy: "js-it" }, scope);
    const found = await octonomy.assignments.create({ ...sku, tagId }, scope);

    expect(made.created).toBe(true);
    expect(made.assignment).toMatchObject({
      ...sku,
      tagId,
      assignedBy: "js-it",
      namespaceType: "merchant",
      namespaceId: scope.namespace?.id,
    });
    expect(found.created).toBe(false);
    expect(found.assignment).toEqual(made.assignment);
  });

  it("removes an assignment, and resolves when there is none to remove", async () => {
    const { octonomy, scope, sku, tag } = setup("remove");
    const tagId = await tag("gone");
    await octonomy.assignments.create({ ...sku, tagId }, scope);

    await expect(octonomy.assignments.remove({ ...sku, tagId }, scope)).resolves.toBeUndefined();
    await expect(octonomy.assignments.remove({ ...sku, tagId }, scope)).resolves.toBeUndefined();

    // The first remove deleted it: assigning again creates it anew.
    expect((await octonomy.assignments.create({ ...sku, tagId }, scope)).created).toBe(true);
  });

  it("bulk-assigns tag ids and alias slugs, counting created and existing", async () => {
    const { octonomy, scope, sku, tag, applicationId } = setup("bulk");
    const [had, fresh, aliased] = await Promise.all([tag("had"), tag("fresh"), tag("aliased")]);
    await octonomy.aliases.create(
      { applicationId, tagId: aliased, name: "Nick", slug: "nick" },
      scope,
    );
    await octonomy.assignments.create({ ...sku, tagId: had }, scope);

    const result = await octonomy.assignments.bulkAssign(
      { ...sku, tagIds: [had, fresh], aliasSlugs: ["nick"] },
      scope,
    );

    expect([result.created, result.existing, result.skipped]).toEqual([2, 1, 0]);
    expect(result.assignments.map((row) => row.tagId).sort()).toEqual([had, fresh, aliased].sort());
  });

  it("assigns nothing when one tag id is unknown", async () => {
    const { octonomy, scope, sku, tag } = setup("bulk-unknown");
    const known = await tag("known");

    const error = await rejection(
      octonomy.assignments.bulkAssign({ ...sku, tagIds: [known, randomUUID()] }, scope),
    );

    expect(error).toBeInstanceOf(ValidationError);
    expect(Object.keys((error as ValidationError).details)).toEqual(["tag_ids"]);
    // The known tag was not assigned either.
    expect((await octonomy.assignments.create({ ...sku, tagId: known }, scope)).created).toBe(true);
  });

  it("bulk-removes, counting only the assignments that existed", async () => {
    const { octonomy, scope, sku, tag } = setup("bulk-remove");
    const [one, two, never] = await Promise.all([tag("one"), tag("two"), tag("never")]);
    await octonomy.assignments.bulkAssign({ ...sku, tagIds: [one, two] }, scope);

    const result = await octonomy.assignments.bulkRemove(
      { ...sku, tagIds: [one, two, never] },
      scope,
    );
    const again = await octonomy.assignments.bulkRemove({ ...sku, tagIds: [one] }, scope);

    expect(result).toEqual({ removed: 2 });
    expect(again).toEqual({ removed: 0 });
  });

  // ENG-40: a create by alias is not idempotent. The alias names whatever tag
  // it points at when the call runs, so resending it after the alias moved
  // assigns the other tag: the SDK marks such a create non-retryable.
  it("assigns the alias's current tag, so a resend after a re-point assigns another", async () => {
    const { octonomy, scope, sku, tag, applicationId } = setup("retarget");
    const [before, after] = await Promise.all([tag("before"), tag("after")]);
    const alias = await octonomy.aliases.create(
      { applicationId, tagId: before, name: "Moving", slug: "moving" },
      scope,
    );

    const first = await octonomy.assignments.create({ ...sku, aliasSlug: "moving" }, scope);
    await octonomy.aliases.update(alias.id, { applicationId, tagId: after }, scope);
    const second = await octonomy.assignments.create({ ...sku, aliasSlug: "moving" }, scope);
    const byId = await octonomy.assignments.create({ ...sku, aliasId: alias.id }, scope);

    expect([first.created, first.assignment.tagId]).toEqual([true, before]);
    expect([second.created, second.assignment.tagId]).toEqual([true, after]);
    expect([byId.created, byId.assignment.tagId]).toEqual([false, after]);
  });

  it("refuses an inactive tag with code inactive_tag", async () => {
    const { octonomy, scope, sku, tag, applicationId } = setup("inactive");
    const tagId = await tag("retired");
    await octonomy.tags.delete(tagId, { applicationId }, scope);

    const error = await rejection(octonomy.assignments.create({ ...sku, tagId }, scope));

    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).code).toBe("inactive_tag");
  });
});
