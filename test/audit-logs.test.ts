import { describe, expect, it } from "vitest";
import { type ApiError, type AuditLog, ForbiddenError, isApiError } from "../src";
import { type Fixture, fixture, mutated, replay } from "./corpus";
import { expectCapturedRequest, header, makeClient, query, scopeOf } from "./helpers";

/** The path segments a capture names, e.g. ["product", "sku-004"] from /resources/product/sku-004/audit-logs. */
function segments(captured: Fixture, from: number, count: number): string[] {
  return captured.request.path
    .split("/")
    .slice(from, from + count)
    .map(decodeURIComponent);
}

/** The capture's own query, as the params that send it. */
const app = (captured: Fixture) =>
  captured.request.query.application_id === undefined
    ? {}
    : { applicationId: captured.request.query.application_id as string };

/** [action, entity type, resource id, created at] for each row of a capture. */
const summary = (rows: AuditLog[]) =>
  rows.map((row) => [row.action, row.entityType, row.resourceId, row.createdAt.toISOString()]);

describe.each(["v1", "v2"] as const)("audit logs on %s", (version) => {
  const namespace =
    version === "v2"
      ? { namespaceType: "merchant", namespaceId: "harness-merchant-a" }
      : { namespaceType: null, namespaceId: null };
  // The v2 captures run in merchant A, whose rows come after the global ones.
  const ids = version === "v2" ? ["43", "42", "4b", "44"] : ["21", "20", "1f", "22"];
  const id = (suffix: string) => `00000000-0000-4000-8000-0000000000${suffix}`;

  it("lists the audit log, newest first, each row decoded whole", async () => {
    const captured = fixture(`${version}/audit-logs/list`);
    const server = makeClient([replay(captured)], { apiVersion: version });

    const page = await server.client.auditLogs.list(
      { ...app(captured), limit: 3 },
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    const [row, entity, request, operation] = ids as [string, string, string, string];
    const first: AuditLog = {
      id: id(row),
      tenantId: "harness-tenant",
      applicationId: "harness-app",
      ...namespace,
      action: "tag.deactivated",
      entityType: "tag",
      entityId: id(entity),
      tagId: id(entity),
      resourceType: null,
      resourceId: null,
      actorId: "octonomy-php-harness",
      requestId: `req_${"0".repeat(30)}${request}`,
      operationId: id(operation),
      changes: { after: { is_active: false }, before: { is_active: true } },
      metadata: {},
      createdAt: new Date(version === "v2" ? "2026-01-01T00:01:20Z" : "2026-01-01T00:00:53Z"),
    };
    expect(page.data[0]).toEqual(first);
    expect(page.data.map((r) => r.action)).toEqual([
      "tag.deactivated",
      "tag.created",
      "tag_alias.deactivated",
    ]);
    expect(page.pagination).toMatchObject({
      limit: 3,
      offset: 0,
      count: version === "v2" ? 26 : 32,
    });
  });

  it("lists one tag's history: the tag and its assignments", async () => {
    const captured = fixture(`${version}/tags/audit-logs`);
    const server = makeClient([replay(captured)], { apiVersion: version });
    const [tagId] = segments(captured, 4, 1);

    const page = await server.client.tags.listAuditLogs(
      tagId ?? "",
      app(captured),
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(page.data.every((row) => row.tagId === tagId)).toBe(true);
    expect(
      summary(page.data).map(([action, entity, resource]) => [action, entity, resource]),
    ).toEqual([
      ["tag.updated", "tag", null],
      ["assignment.created", "tag_assignment", "sku-003"],
      ["tag.created", "tag", null],
    ]);
    expect(page.data[1]).toMatchObject({ ...namespace, resourceType: "product" });
  });

  it("lists one resource's history: its assignments made and removed", async () => {
    const captured = fixture(`${version}/resources/audit-logs`);
    const server = makeClient([replay(captured)], { apiVersion: version });
    const [type, resource] = segments(captured, 4, 2);

    const page = await server.client.resources.listAuditLogs(
      type ?? "",
      resource ?? "",
      app(captured),
      scopeOf(captured),
    );

    expectCapturedRequest(server.requests[0]!, captured);
    expect(page.data.map((row) => [row.action, row.resourceType, row.resourceId])).toEqual([
      ["assignment.created", "product", "sku-004"],
      ["assignment.removed", "product", "sku-004"],
      ["assignment.created", "product", "sku-004"],
    ]);
    // A removal records the assignment as it was, and nothing after.
    expect(Object.keys(page.data[1]?.changes ?? {})).toEqual(["before"]);
  });
});

describe("audit-log walks", () => {
  const list = fixture("v2/audit-logs/list");
  const tagHistory = fixture("v2/tags/audit-logs");
  const scoped = scopeOf(list);

  it("walks the audit log past page one, keeping every filter", async () => {
    const server = makeClient([
      replay(list),
      // The last page: its body is another capture's, at the offset asked for.
      mutated(tagHistory, { path: ["pagination", "offset"], set: 3 }),
    ]);

    const rows: AuditLog[] = [];
    for await (const row of server.client.auditLogs.walk(
      { applicationId: "harness-app", actorId: "octonomy-php-harness", pageSize: 3 },
      scoped,
    )) {
      rows.push(row);
    }

    expect(rows).toHaveLength(6);
    expect(server.requests.map((request) => new URL(request.url).pathname)).toEqual([
      "/api/v2/audit-logs",
      "/api/v2/audit-logs",
    ]);
    expect(server.requests.map(query)).toEqual(
      ["0", "3"].map((offset) => ({
        application_id: "harness-app",
        actor_id: "octonomy-php-harness",
        limit: "3",
        offset,
      })),
    );
  });

  it("walks one tag's and one resource's history at their paths", async () => {
    const resourceHistory = fixture("v2/resources/audit-logs");
    const server = makeClient([replay(tagHistory), replay(resourceHistory)]);
    const [tagId] = segments(tagHistory, 4, 1);

    const tagRows: AuditLog[] = [];
    for await (const row of server.client.tags.walkAuditLogs(
      tagId ?? "",
      { applicationId: "harness-app" },
      scoped,
    )) {
      tagRows.push(row);
    }
    const resourceRows: AuditLog[] = [];
    for await (const row of server.client.resources.walkAuditLogs(
      "product",
      "sku 4",
      { applicationId: "harness-app", action: "assignment.created" },
      scoped,
    )) {
      resourceRows.push(row);
    }

    expect([tagRows.length, resourceRows.length]).toEqual([3, 3]);
    expect(server.requests.map((request) => new URL(request.url).pathname)).toEqual([
      `/api/v2/tags/${tagId}/audit-logs`,
      "/api/v2/resources/product/sku%204/audit-logs",
    ]);
    expect(server.requests.map(query)).toEqual([
      { application_id: "harness-app", limit: "200", offset: "0" },
      { application_id: "harness-app", action: "assignment.created", limit: "200", offset: "0" },
    ]);
  });
});

describe("audit-log filters", () => {
  const list = fixture("v2/audit-logs/list");

  it("sends every collection filter under its wire name", async () => {
    const server = makeClient([replay(list)]);

    await server.client.auditLogs.list({
      action: "assignment.created",
      actorId: "importer",
      applicationId: "storefront",
      entityType: "tag_assignment",
      entityId: "e-1",
      tagId: "t-1",
      resourceType: "product",
      resourceId: "sku-1",
      operationId: "op-1",
      includeGlobal: true,
      limit: 10,
      offset: 20,
    });

    expect(query(server.requests[0]!)).toEqual({
      action: "assignment.created",
      actor_id: "importer",
      application_id: "storefront",
      entity_type: "tag_assignment",
      entity_id: "e-1",
      tag_id: "t-1",
      resource_type: "product",
      resource_id: "sku-1",
      operation_id: "op-1",
      include_global: "true",
      limit: "10",
      offset: "20",
    });
  });

  // ENG-1: the filter and the request option share a name, and mean different
  // things; both must survive on one request.
  it.each([
    [
      "auditLogs.list",
      (c: ReturnType<typeof makeClient>["client"]) =>
        c.auditLogs.list({ actorId: "filtered-actor" }, { actorId: "calling-actor" }),
    ],
    [
      "tags.listAuditLogs",
      (c: ReturnType<typeof makeClient>["client"]) =>
        c.tags.listAuditLogs("t", { actorId: "filtered-actor" }, { actorId: "calling-actor" }),
    ],
    [
      "resources.listAuditLogs",
      (c: ReturnType<typeof makeClient>["client"]) =>
        c.resources.listAuditLogs(
          "product",
          "sku-1",
          { actorId: "filtered-actor" },
          { actorId: "calling-actor" },
        ),
    ],
  ])(
    "%s sends the actorId filter as actor_id and the option as X-Actor-ID",
    async (_name, call) => {
      const server = makeClient([replay(list)]);

      await call(server.client);

      const request = server.requests[0]!;
      expect(query(request)).toEqual({ actor_id: "filtered-actor" });
      expect(header(request, "X-Actor-ID")).toBe("calling-actor");
    },
  );

  it("decodes an action or entity type a newer server adds, as a plain string", async () => {
    const server = makeClient([
      mutated(list, { path: ["data", 0, "action"], set: "tag.merged" }),
      mutated(list, { path: ["data", 0, "entity_type"], set: "tag_merge" }),
    ]);

    const action = (await server.client.auditLogs.list({}, scopeOf(list))).data[0]?.action;
    const entity = (await server.client.auditLogs.list({}, scopeOf(list))).data[0]?.entityType;

    expect([action, entity]).toEqual(["tag.merged", "tag_merge"]);
  });
});

describe("audit-log errors", () => {
  it("maps a token without audit:read to ForbiddenError, naming the scope to ask for", async () => {
    const captured = fixture("js/v2/audit-logs/forbidden");
    const server = makeClient([replay(captured)]);

    const error = await server.client.auditLogs.list().catch((caught: unknown) => caught);

    expectCapturedRequest(server.requests[0]!, captured);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(isApiError(error, "forbidden")).toBe(true);
    expect((error as ForbiddenError).fix).toContain("`audit:read` for audit logs");
    expect((error as ForbiddenError).sideEffects).toBe("none");
  });

  it("reports the server's 500 for a tagId that is not a UUID", async () => {
    const captured = fixture("js/v2/audit-logs/invalid-uuid-filter");
    const server = makeClient([replay(captured)]);

    const error = await server.client.auditLogs
      .list({ tagId: "red" })
      .catch((caught: unknown) => caught);

    expectCapturedRequest(server.requests[0]!, captured);
    expect(isApiError(error)).toBe(true);
    expect((error as ApiError).statusCode).toBe(500);
  });

  it("maps a namespace the token may not read to ForbiddenError on every audit route", async () => {
    const denied = fixture("v2/errors/forbidden");
    const server = makeClient([replay(denied), replay(denied), replay(denied)]);
    const scoped = scopeOf(denied);
    const app = { applicationId: "harness-app" };

    const errors = await Promise.all([
      server.client.auditLogs.list(app, scoped).catch((caught: unknown) => caught),
      server.client.tags.listAuditLogs("t", app, scoped).catch((caught: unknown) => caught),
      server.client.resources
        .listAuditLogs("product", "sku-1", app, scoped)
        .catch((caught: unknown) => caught),
    ]);

    for (const error of errors) {
      expect(error).toBeInstanceOf(ForbiddenError);
    }
  });
});
