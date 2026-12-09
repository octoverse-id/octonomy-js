/**
 * Audit logs against the seeded history: the global corpus is 12 rows (two
 * vocabularies, four tags, two aliases, four assignments) and merchant A's is
 * 6, all written by the seeding run. Writes run in a namespace of their own.
 */

import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { type AuditLog, ForbiddenError } from "../../src";
import { client, describeHarness, freshNamespace, harness, merchant } from "./harness";

const tally = (rows: AuditLog[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.action] = (counts[row.action] ?? 0) + 1;
  }
  return counts;
};

async function drain<T>(walk: AsyncIterableIterator<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of walk) {
    items.push(item);
  }
  return items;
}

describeHarness("audit logs, as seeded", () => {
  it("lists the global history, newest first, the same on v1 and v2", async () => {
    const v1 = await client({ apiVersion: "v1" }).auditLogs.list({ limit: 200 });
    const v2 = await client().auditLogs.list({ limit: 200 });

    expect(v2.pagination.count).toBe(12);
    expect(tally(v2.data)).toEqual({
      "vocabulary.created": 2,
      "tag.created": 4,
      "tag_alias.created": 2,
      "assignment.created": 4,
    });
    expect(v2.data.every((row) => row.namespaceId === null)).toBe(true);
    const times = v2.data.map((row) => row.createdAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(v1.data).toEqual(v2.data);
  });

  it("filters by action, entity, tag and resource, each an exact match", async () => {
    const octonomy = client();
    const red = (await octonomy.tags.list({ slug: "red" })).data[0];
    const redId = red?.id ?? "";

    const created = await octonomy.auditLogs.list({ action: "tag.created" });
    const aliases = await octonomy.auditLogs.list({ entityType: "tag_alias" });
    // The entity type is tag_assignment; "assignment" matches nothing.
    const misspelled = await octonomy.auditLogs.list({ entityType: "assignment" });
    const byTag = await octonomy.auditLogs.list({ tagId: redId });
    const tagHistory = await octonomy.tags.listAuditLogs(redId);
    const byResource = await octonomy.auditLogs.list({
      resourceType: "product",
      resourceId: "sku-001",
    });
    const resourceHistory = await octonomy.resources.listAuditLogs("product", "sku-001");

    expect(created.pagination.count).toBe(4);
    expect(aliases.data.map((row) => row.entityType)).toEqual(["tag_alias", "tag_alias"]);
    expect(misspelled.data).toEqual([]);
    // red's row, its alias scarlet's, and its two assignments.
    expect(tally(tagHistory.data)).toEqual({
      "tag.created": 1,
      "tag_alias.created": 1,
      "assignment.created": 2,
    });
    expect(byTag.data).toEqual(tagHistory.data);
    expect(resourceHistory.data.map((row) => row.resourceId)).toEqual(["sku-001", "sku-001"]);
    expect(byResource.data).toEqual(resourceHistory.data);
  });

  it("walks each history page by page, as one list", async () => {
    const octonomy = client();
    const redId = (await octonomy.tags.list({ slug: "red" })).data[0]?.id ?? "";

    expect(await drain(octonomy.auditLogs.walk({ pageSize: 5 }))).toEqual(
      (await octonomy.auditLogs.list({ limit: 200 })).data,
    );
    expect(await drain(octonomy.tags.walkAuditLogs(redId, { pageSize: 1 }))).toEqual(
      (await octonomy.tags.listAuditLogs(redId)).data,
    );
    expect(
      await drain(octonomy.resources.walkAuditLogs("product", "sku-002", { pageSize: 1 })),
    ).toEqual((await octonomy.resources.listAuditLogs("product", "sku-002")).data);
  });

  it("reads a namespace's rows, and the global ones only on opt-in", async () => {
    const h = harness();
    const app = { applicationId: h.applicationId };
    const scoped = merchant(h.namespaceAId);

    const own = await client().auditLogs.list(app, scoped);
    const widened = await client().auditLogs.list({ ...app, includeGlobal: true }, scoped);
    const exact = await client({ token: h.namespaceAToken }).auditLogs.list(
      { ...app, includeGlobal: true },
      scoped,
    );

    expect(own.pagination.count).toBe(6);
    expect(own.data.every((row) => row.namespaceId === h.namespaceAId)).toBe(true);
    // The global rows of that application join: 7 of the 12. The 5 with no
    // application never do, since applicationId matches exactly.
    expect(widened.pagination.count).toBe(13);
    expect(widened.data.every((row) => row.applicationId === h.applicationId)).toBe(true);
    // An exact merchant grant is fail-closed: the opt-in reaches no global row.
    expect(exact.data).toEqual(own.data);
  });

  it("lists an empty page for a tag that does not exist", async () => {
    const page = await client().tags.listAuditLogs(randomUUID());

    expect(page.data).toEqual([]);
  });

  it("refuses a token without audit:read, which still reads tags", async () => {
    const reader = client({ token: harness().readToken });

    const error = await reader.auditLogs.list().then(
      () => expect.unreachable("resolved"),
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ForbiddenError);
    expect((await reader.tags.list({ slug: "red" })).data).toHaveLength(1);
  });

  it("refuses a namespaced call that names no application", async () => {
    const error = await client()
      .auditLogs.list({}, merchant(harness().namespaceAId))
      .then(
        () => expect.unreachable("resolved"),
        (caught: unknown) => caught,
      );

    expect(error).toBeInstanceOf(ForbiddenError);
  });
});

describeHarness("audit logs of writes", () => {
  it("records each write with its actor, request and operation", async () => {
    const octonomy = client();
    const applicationId = harness().applicationId;
    const scope = merchant(freshNamespace("audit"));
    const resource = { applicationId, resourceType: "product", resourceId: `sku-${randomUUID()}` };
    const requestId = `js-it-${randomUUID()}`;

    const tag = await octonomy.tags.create(
      { applicationId, name: "Audited", slug: "audited", type: "label" },
      { ...scope, actorId: "js-it-importer", requestId },
    );
    const other = await octonomy.tags.create(
      { applicationId, name: "Other", slug: "other", type: "label" },
      scope,
    );
    await octonomy.tags.update(tag.id, { applicationId, name: "Audited twice" }, scope);
    await octonomy.assignments.bulkAssign({ ...resource, tagIds: [tag.id, other.id] }, scope);
    await octonomy.assignments.remove({ ...resource, tagId: other.id }, scope);

    const app = { applicationId };
    const history = await octonomy.tags.listAuditLogs(tag.id, app, scope);
    const byActor = await octonomy.auditLogs.list({ ...app, actorId: "js-it-importer" }, scope);
    const resourceHistory = await octonomy.resources.listAuditLogs(
      resource.resourceType,
      resource.resourceId,
      app,
      scope,
    );
    const bulk = resourceHistory.data.filter((row) => row.action === "assignment.created");
    const operation = await octonomy.auditLogs.list(
      { ...app, operationId: bulk[0]?.operationId ?? "" },
      scope,
    );

    expect(history.data.map((row) => row.action)).toEqual([
      "assignment.created",
      "tag.updated",
      "tag.created",
    ]);
    const created = history.data[2];
    expect(created).toMatchObject({ actorId: "js-it-importer", requestId, entityId: tag.id });
    expect(created?.changes).toHaveProperty("after.slug", "audited");
    expect(history.data[1]?.changes).toMatchObject({
      before: { name: "Audited" },
      after: { name: "Audited twice" },
    });
    // The actor filter matches the recorded actor only.
    expect(byActor.data).toEqual([created]);
    expect(resourceHistory.data.map((row) => row.action)).toEqual([
      "assignment.removed",
      "assignment.created",
      "assignment.created",
    ]);
    // One bulk call, one operation: both its rows share an operationId.
    expect(bulk[0]?.operationId).toBe(bulk[1]?.operationId);
    expect(operation.data.map((row) => row.tagId).sort()).toEqual([tag.id, other.id].sort());
    expect(Object.keys(resourceHistory.data[0]?.changes ?? {})).toEqual(["before"]);
  });
});
