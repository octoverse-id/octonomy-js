/**
 * Resource tags against the seeded corpus: global product/sku-001 carries red
 * and large, product/sku-002 green and red (through the alias scarlet);
 * merchant A's sku-001 carries its own red and sale. Writes run in a namespace
 * of their own.
 */

import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { type ResourceTag, ValidationError } from "../../src";
import { client, describeHarness, freshNamespace, harness, merchant } from "./harness";

const slugs = (rows: ResourceTag[]): string[] => rows.map((row) => row.tag.slug).sort();

describeHarness("resource tags, as seeded", () => {
  it("lists a resource's tags in one application, on v1 and v2", async () => {
    const app = { applicationId: harness().applicationId };
    for (const apiVersion of ["v1", "v2"] as const) {
      const octonomy = client({ apiVersion });
      expect(slugs((await octonomy.resources.listTags("product", "sku-001", app)).data)).toEqual([
        "large",
        "red",
      ]);
      expect(slugs((await octonomy.resources.listTags("product", "sku-002", app)).data)).toEqual([
        "green",
        "red",
      ]);
    }
  });

  it("keeps a namespace's tags apart, and adds the global ones on opt-in", async () => {
    const h = harness();
    const app = { applicationId: h.applicationId };
    const scoped = merchant(h.namespaceAId);
    const own = await client().resources.listTags("product", "sku-001", app, scoped);
    const widened = await client().resources.listTags(
      "product",
      "sku-001",
      { ...app, includeGlobal: true },
      scoped,
    );
    const exact = await client({ token: h.namespaceAToken }).resources.listTags(
      "product",
      "sku-001",
      { ...app, includeGlobal: true },
      scoped,
    );

    expect(slugs(own.data)).toEqual(["red", "sale"]);
    expect(own.data.every((row) => row.namespaceId === h.namespaceAId)).toBe(true);
    expect(slugs(widened.data)).toEqual(["large", "red", "red", "sale"]);
    // An exact merchant grant is fail-closed: the opt-in does not reach global rows.
    expect(slugs(exact.data)).toEqual(["red", "sale"]);
  });

  it("walks a resource's tags page by page, as one list", async () => {
    const octonomy = client();
    const app = { applicationId: harness().applicationId };
    const walked: ResourceTag[] = [];
    for await (const row of octonomy.resources.walkTags("product", "sku-002", {
      ...app,
      pageSize: 1,
    })) {
      walked.push(row);
    }
    const listed = await octonomy.resources.listTags("product", "sku-002", app);
    expect(walked).toEqual(listed.data);
  });

  it("lists and walks the resources a tag is assigned to", async () => {
    const octonomy = client();
    const red = (await octonomy.tags.list({ slug: "red" })).data[0];
    expect(red?.namespaceId).toBeNull();
    const listed = await octonomy.tags.listResources(red?.id ?? "");
    const walked = [];
    for await (const row of octonomy.tags.walkResources(red?.id ?? "", { pageSize: 1 })) {
      walked.push(row);
    }
    const orders = await octonomy.tags.listResources(red?.id ?? "", { resourceType: "order" });
    const v1 = await client({ apiVersion: "v1" }).tags.listResources(red?.id ?? "");

    expect(listed.data.map((row) => row.resourceId).sort()).toEqual(["sku-001", "sku-002"]);
    expect(walked).toEqual(listed.data);
    expect(orders.data).toEqual([]);
    expect(v1.data.map((row) => row.resourceId).sort()).toEqual(["sku-001", "sku-002"]);
  });
});

describeHarness("resource tag writes", () => {
  function setup(label: string) {
    const octonomy = client();
    const applicationId = harness().applicationId;
    const scope = merchant(freshNamespace(label));
    const resourceId = `sku-${randomUUID()}`;
    const tag = async (slug: string, type = "label") =>
      (await octonomy.tags.create({ applicationId, name: slug, slug, type }, scope)).id;
    const list = async (params: { includeInactive?: boolean; type?: string } = {}) =>
      slugs(
        (
          await octonomy.resources.listTags(
            "product",
            resourceId,
            { applicationId, ...params },
            scope,
          )
        ).data,
      );
    return { octonomy, applicationId, scope, resourceId, tag, list };
  }

  it("hides inactive tags unless asked, and filters by type", async () => {
    const { octonomy, applicationId, scope, resourceId, tag, list } = setup("resource-filters");
    const [retired, autumn] = await Promise.all([tag("retired"), tag("autumn", "season")]);
    await octonomy.assignments.bulkAssign(
      { applicationId, resourceType: "product", resourceId, tagIds: [retired, autumn] },
      scope,
    );
    await octonomy.tags.delete(retired, { applicationId }, scope);

    expect(await list()).toEqual(["autumn"]);
    expect(await list({ includeInactive: true })).toEqual(["autumn", "retired"]);
    expect(await list({ includeInactive: true, type: "label" })).toEqual(["retired"]);
  });

  it("replaces a resource's tags, and removes them all when it names none", async () => {
    const { octonomy, applicationId, scope, resourceId, tag, list } = setup("replace");
    const [kept, dropped, added] = await Promise.all([tag("kept"), tag("dropped"), tag("added")]);
    await octonomy.assignments.bulkAssign(
      { applicationId, resourceType: "product", resourceId, tagIds: [kept, dropped] },
      scope,
    );

    const replaced = await octonomy.resources.replaceTags(
      "product",
      resourceId,
      { applicationId, tagIds: [kept, added], assignedBy: "js-it" },
      scope,
    );
    expect([replaced.created, replaced.removed]).toEqual([1, 1]);
    expect(replaced.tags.map((t) => t.slug).sort()).toEqual(["added", "kept"]);
    expect(await list()).toEqual(["added", "kept"]);

    const emptied = await octonomy.resources.replaceTags(
      "product",
      resourceId,
      { applicationId, tagIds: [] },
      scope,
    );
    expect(emptied).toEqual({ created: 0, removed: 2, tags: [] });
    expect(await list()).toEqual([]);
  });

  it("changes nothing when one tag id is unknown", async () => {
    const { octonomy, applicationId, scope, resourceId, tag, list } = setup("replace-unknown");
    const [kept, other] = await Promise.all([tag("kept"), tag("other")]);
    await octonomy.assignments.create(
      { applicationId, resourceType: "product", resourceId, tagId: kept },
      scope,
    );

    const error = await octonomy.resources
      .replaceTags("product", resourceId, { applicationId, tagIds: [other, randomUUID()] }, scope)
      .then(
        () => expect.unreachable("resolved"),
        (caught: unknown) => caught,
      );

    expect(error).toBeInstanceOf(ValidationError);
    expect(await list()).toEqual(["kept"]);
  });

  it("acts in the request's namespace only: the global tags stay", async () => {
    const { octonomy, applicationId, scope } = setup("replace-scope");

    const result = await octonomy.resources.replaceTags(
      "product",
      "sku-001",
      { applicationId, tagIds: [] },
      scope,
    );

    expect(result).toEqual({ created: 0, removed: 0, tags: [] });
    const global = await octonomy.resources.listTags("product", "sku-001", { applicationId });
    expect(slugs(global.data)).toEqual(["large", "red"]);
  });
});
