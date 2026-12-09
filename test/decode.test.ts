import { describe, expect, it } from "vitest";
import { OctonomyMalformedResponseError } from "../src";
import { Raw } from "../src/decode";
import {
  describeMutation,
  type Fixture,
  fixture,
  type Mutation,
  makeClient,
  mutated,
  replay,
} from "./helpers";

// Decoder mutation tests generated from the corpus (decision 5, ENG-12). Every
// declared field of each model, dropped or given the wrong JSON type, must
// reject with reason `decode` naming the exact field path; a field the SDK does
// not declare must be ignored. The field lists below are written from the
// server's serializers, not read from the SDK's mappers.

type Kind =
  | "string"
  | "nullable"
  | "omittable"
  | "namespace"
  | "bool"
  | "count"
  | "object"
  | "date";

const TAG: Record<string, Kind> = {
  id: "string",
  tenant_id: "string",
  application_id: "nullable",
  namespace_type: "namespace",
  namespace_id: "namespace",
  name: "string",
  slug: "string",
  type: "string",
  description: "nullable",
  // The server omits these two when null (a dotted source through a nullable relation).
  parent_id: "omittable",
  vocabulary_id: "omittable",
  metadata: "object",
  is_active: "bool",
  usage_count: "count",
  created_at: "date",
  updated_at: "date",
};

const VOCABULARY: Record<string, Kind> = {
  id: "string",
  tenant_id: "string",
  application_id: "nullable",
  namespace_type: "namespace",
  namespace_id: "namespace",
  name: "string",
  slug: "string",
  description: "nullable",
  metadata: "object",
  is_active: "bool",
  created_at: "date",
  updated_at: "date",
};

const ALIAS: Record<string, Kind> = {
  id: "string",
  tenant_id: "string",
  application_id: "nullable",
  namespace_type: "namespace",
  namespace_id: "namespace",
  tag_id: "string",
  name: "string",
  slug: "string",
  metadata: "object",
  is_active: "bool",
  created_at: "date",
  updated_at: "date",
};

const ASSIGNMENT: Record<string, Kind> = {
  id: "string",
  tenant_id: "string",
  application_id: "string",
  namespace_type: "namespace",
  namespace_id: "namespace",
  tag_id: "string",
  resource_type: "string",
  resource_id: "string",
  assigned_by: "nullable",
  assigned_at: "date",
};

const ASSIGN = { applicationId: "a", resourceType: "product", resourceId: "r" };

const RESOURCE_TAG: Record<string, Kind> = {
  assignment_id: "string",
  namespace_type: "namespace",
  namespace_id: "namespace",
  assigned_by: "nullable",
  assigned_at: "date",
  tag: "object",
};

const AUDIT_LOG: Record<string, Kind> = {
  id: "string",
  tenant_id: "string",
  application_id: "nullable",
  namespace_type: "namespace",
  namespace_id: "namespace",
  action: "string",
  entity_type: "string",
  entity_id: "string",
  tag_id: "nullable",
  resource_type: "nullable",
  resource_id: "nullable",
  actor_id: "nullable",
  request_id: "nullable",
  operation_id: "string",
  changes: "object",
  metadata: "object",
  created_at: "date",
};

const TAG_RESOURCE: Record<string, Kind> = {
  application_id: "string",
  namespace_type: "namespace",
  namespace_id: "namespace",
  resource_type: "string",
  resource_id: "string",
  assigned_by: "nullable",
  assigned_at: "date",
};

const PAGINATION: Record<string, Kind> = {
  limit: "count",
  offset: "count",
  count: "count",
  next: "nullable",
  previous: "nullable",
};

/** Values of the wrong JSON type for a field, and what the error says it expected. */
function wrongValues(kind: Kind): Array<[unknown, string]> {
  switch (kind) {
    case "string":
      return [
        [7, "a string, got a number"],
        [null, "a string, got null"],
      ];
    case "nullable":
    case "omittable":
    case "namespace":
      return [
        [7, "a string or null, got a number"],
        [{}, "a string or null, got an object"],
      ];
    case "bool":
      return [
        ["yes", "a boolean, got a string"],
        [null, "a boolean, got null"],
      ];
    case "count":
      return [
        ["7", "a non-negative integer, got a string"],
        [-1, "a non-negative integer, got a number"],
        [1.5, "a non-negative integer, got a number"],
      ];
    case "object":
      return [
        [null, "a JSON object, got null"],
        [[], "a JSON object, got an array"],
      ];
    case "date":
      return [
        [7, "an RFC 3339 timestamp, got a number"],
        ["yesterday", 'an RFC 3339 timestamp, got "yesterday"'],
        ["2026-02-30T00:00:00Z", 'an RFC 3339 timestamp, got "2026-02-30T00:00:00Z"'],
      ];
  }
}

interface Subject {
  name: string;
  captured: Fixture;
  version: "v1" | "v2";
  /** Where the object sits in the body, as a mutation path and as the error path. */
  at: Array<string | number>;
  label: string;
  fields: Record<string, Kind>;
  call: (client: ReturnType<typeof makeClient>["client"]) => Promise<unknown>;
  /** A write: its response failing to decode means it was applied (`complete`). */
  write?: true;
}

const subjects: Subject[] = [];
for (const version of ["v1", "v2"] as const) {
  subjects.push(
    {
      name: `${version} tag`,
      captured: fixture(`${version}/tags/get`),
      version,
      at: ["data"],
      label: "data",
      fields: TAG,
      call: (client) => client.tags.get("x"),
    },
    {
      name: `${version} tag list row`,
      captured: fixture(`${version}/tags/list`),
      version,
      at: ["data", 1],
      label: "data[1]",
      fields: TAG,
      call: (client) => client.tags.list(),
    },
    {
      name: `${version} tag pagination`,
      captured: fixture(`${version}/tags/list`),
      version,
      at: ["pagination"],
      label: "pagination",
      fields: PAGINATION,
      call: (client) => client.tags.list(),
    },
    {
      name: `${version} vocabulary`,
      captured: fixture(`${version}/vocabularies/get`),
      version,
      at: ["data"],
      label: "data",
      fields: VOCABULARY,
      call: (client) => client.vocabularies.get("x"),
    },
    {
      name: `${version} alias`,
      captured: fixture(`${version}/tag-aliases/get`),
      version,
      at: ["data"],
      label: "data",
      fields: ALIAS,
      call: (client) => client.aliases.get("x"),
    },
    {
      name: `${version} alias list row`,
      captured: fixture(`${version}/tags/aliases`),
      version,
      at: ["data", 0],
      label: "data[0]",
      fields: ALIAS,
      call: (client) => client.tags.listAliases("x"),
    },
    {
      name: `${version} resolution's alias`,
      captured: fixture(`${version}/tag-resolution/alias`),
      version,
      at: ["data", "matched_alias"],
      label: "data.matched_alias",
      fields: ALIAS,
      call: (client) => client.tags.resolve({ slug: "x" }),
    },
    {
      name: `${version} resolution's tag`,
      captured: fixture(`${version}/tag-resolution/alias`),
      version,
      at: ["data", "tag"],
      label: "data.tag",
      fields: TAG,
      call: (client) => client.tags.resolve({ slug: "x" }),
    },
    {
      name: `${version} assignment`,
      write: true,
      captured: fixture(`${version}/tag-assignments/create`),
      version,
      at: ["data"],
      label: "data",
      fields: ASSIGNMENT,
      call: (client) => client.assignments.create({ ...ASSIGN, tagId: "t" }),
    },
    {
      name: `${version} bulk-assign result`,
      write: true,
      captured: fixture(`${version}/tag-assignments/bulk-assign`),
      version,
      at: ["data"],
      label: "data",
      fields: { created: "count", existing: "count", skipped: "count" },
      call: (client) => client.assignments.bulkAssign({ ...ASSIGN, tagIds: ["t"] }),
    },
    {
      name: `${version} bulk-assign result's assignment`,
      write: true,
      captured: fixture(`${version}/tag-assignments/bulk-assign`),
      version,
      at: ["data", "assignments", 1],
      label: "data.assignments[1]",
      fields: ASSIGNMENT,
      call: (client) => client.assignments.bulkAssign({ ...ASSIGN, tagIds: ["t"] }),
    },
    {
      name: `${version} bulk-remove result`,
      write: true,
      captured: fixture(`${version}/tag-assignments/bulk-remove`),
      version,
      at: ["data"],
      label: "data",
      fields: { removed: "count" },
      call: (client) => client.assignments.bulkRemove({ ...ASSIGN, tagIds: ["t"] }),
    },
    {
      name: `${version} audit-log row`,
      captured: fixture(`${version}/audit-logs/list`),
      version,
      at: ["data", 0],
      label: "data[0]",
      fields: AUDIT_LOG,
      call: (client) => client.auditLogs.list(),
    },
    {
      name: `${version} resource's audit-log row`,
      captured: fixture(`${version}/resources/audit-logs`),
      version,
      at: ["data", 1],
      label: "data[1]",
      fields: AUDIT_LOG,
      call: (client) => client.resources.listAuditLogs("product", "r"),
    },
    {
      name: `${version} tag's audit-log row`,
      captured: fixture(`${version}/tags/audit-logs`),
      version,
      at: ["data", 2],
      label: "data[2]",
      fields: AUDIT_LOG,
      call: (client) => client.tags.listAuditLogs("t"),
    },
    {
      name: `${version} resource's tag row`,
      captured: fixture(`${version}/resources/tags`),
      version,
      at: ["data", 0],
      label: "data[0]",
      fields: RESOURCE_TAG,
      call: (client) => client.resources.listTags("product", "r", { applicationId: "a" }),
    },
    {
      name: `${version} resource's tag row's tag`,
      captured: fixture(`${version}/resources/tags`),
      version,
      at: ["data", 1, "tag"],
      label: "data[1].tag",
      fields: TAG,
      call: (client) => client.resources.listTags("product", "r", { applicationId: "a" }),
    },
    {
      name: `${version} tag's resource row`,
      captured: fixture(`${version}/tags/resources`),
      version,
      at: ["data", 0],
      label: "data[0]",
      fields: TAG_RESOURCE,
      call: (client) => client.tags.listResources("t"),
    },
    {
      name: `${version} replace result`,
      captured: fixture(`${version}/resources/replace`),
      version,
      at: ["data"],
      label: "data",
      fields: { created: "count", removed: "count" },
      call: (client) => client.resources.replaceTags("product", "r", { applicationId: "a" }),
      write: true,
    },
    {
      name: `${version} replace result's tag`,
      captured: fixture(`${version}/resources/replace`),
      version,
      at: ["data", "tags", 0],
      label: "data.tags[0]",
      fields: TAG,
      call: (client) => client.resources.replaceTags("product", "r", { applicationId: "a" }),
      write: true,
    },
    {
      name: `${version} vocabulary list row`,
      captured: fixture(`${version}/vocabularies/list`),
      version,
      at: ["data", 0],
      label: "data[0]",
      fields: VOCABULARY,
      call: (client) => client.vocabularies.list(),
    },
  );
}

async function decodeError(subject: Subject, mutation: Mutation) {
  const server = makeClient([mutated(subject.captured, mutation)], {
    apiVersion: subject.version,
  });
  const error: unknown = await subject.call(server.client).then(
    () => expect.unreachable(`${describeMutation(mutation)} decoded`),
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(OctonomyMalformedResponseError);
  return error as OctonomyMalformedResponseError;
}

/** The wire object a subject mutates, read from its fixture. */
function wireObject(subject: Subject): Record<string, unknown> {
  let target: unknown = subject.captured.response.body;
  for (const key of subject.at) {
    target = (target as Record<string | number, unknown>)[key];
  }
  return target as Record<string, unknown>;
}

describe.each(subjects)("decoding a $name", (subject) => {
  const wire = wireObject(subject);
  const present = Object.entries(subject.fields).filter(([key]) => key in wire);
  // A dropped key reads as null only where the server omits it: parent_id and
  // vocabulary_id, and the namespace pair v1 strips. Dropping an object's only
  // key (a bulk-remove result's `removed`) leaves `{}`, which one() refuses as
  // no resource at all, `envelope` (test/assignments.test.ts).
  const dropRejects = present.filter(
    ([, kind]) =>
      kind !== "omittable" &&
      !(kind === "namespace" && subject.version === "v1") &&
      Object.keys(wire).length > 1,
  );

  it("covers every declared field the fixture carries", () => {
    // A fixture missing a required field would leave it untested.
    const absent = Object.entries(subject.fields)
      .filter(([key]) => !(key in wire))
      .filter(
        ([, kind]) => kind !== "omittable" && !(kind === "namespace" && subject.version === "v1"),
      )
      .map(([key]) => key);
    expect(absent).toEqual([]);
  });

  it.each(dropRejects.map(([key]) => key))("rejects %s when it is missing", async (key) => {
    const error = await decodeError(subject, { path: [...subject.at, key], drop: true });

    expect(error.reason).toBe("decode");
    expect(error.message).toContain(`: ${subject.label}.${key}: missing (expected `);
    expect(error.sideEffects).toBe(subject.write ? "complete" : "none");
  });

  it.each(
    present.flatMap(([key, kind]) =>
      wrongValues(kind).map(([value, says]) => [key, value, says] as const),
    ),
  )("rejects %s set to %j", async (key, value, says) => {
    const error = await decodeError(subject, { path: [...subject.at, key], set: value });

    expect(error.reason).toBe("decode");
    expect(error.message).toContain(`: ${subject.label}.${key}: expected ${says}.`);
  });

  it("ignores a field it does not declare", async () => {
    const server = makeClient(
      [
        replay(subject.captured),
        mutated(subject.captured, {
          path: [...subject.at, "added_in_a_later_release"],
          set: { x: 1 },
        }),
      ],
      { apiVersion: subject.version },
    );

    const plain = await subject.call(server.client);
    const extended = await subject.call(server.client);

    expect(extended).toEqual(plain);
  });
});

describe("decoding, field by field", () => {
  it("reads an omitted parent_id and vocabulary_id as null", async () => {
    const captured = fixture("v2/tags/get");
    const server = makeClient([
      mutated(captured, { path: ["data", "parent_id"], drop: true }),
      mutated(captured, { path: ["data", "vocabulary_id"], drop: true }),
    ]);

    const withoutParent = await server.client.tags.get("x");
    const withoutVocabulary = await server.client.tags.get("x");

    expect(withoutParent.parentId).toBeNull();
    expect(withoutVocabulary.vocabularyId).toBeNull();
  });

  it("requires the namespace pair on v2 and reads it as null when v1 omits it", async () => {
    const v2 = makeClient([
      mutated(fixture("v2/tags/get"), { path: ["data", "namespace_type"], drop: true }),
    ]);
    const v1 = makeClient([replay(fixture("v1/tags/get"))], { apiVersion: "v1" });

    await expect(v2.client.tags.get("x")).rejects.toThrow("data.namespace_type: missing");
    const tag = await v1.client.tags.get("x");
    expect([tag.namespaceType, tag.namespaceId]).toEqual([null, null]);
  });

  it("reports a write whose 2xx fails to decode as applied (sideEffects complete)", async () => {
    const captured = fixture("v2/tags/create");
    const server = makeClient([mutated(captured, { path: ["data", "usage_count"], set: "0" })]);

    const error = await server.client.tags
      .create({ name: "Featured", slug: "featured", type: "label" })
      .then(
        () => expect.unreachable("decoded"),
        (caught: unknown) => caught as OctonomyMalformedResponseError,
      );

    expect(error.reason).toBe("decode");
    expect(error.statusCode).toBe(201);
    expect(error.sideEffects).toBe("complete");
    expect(error.retryable).toBe(false);
    expect(error.message).toContain(
      "The write was applied: run tags.list({ slug, type }) to read the result.",
    );
  });

  it.each([
    [
      "microseconds, truncated to milliseconds",
      "2026-01-01T00:00:59.123456Z",
      "2026-01-01T00:00:59.123Z",
    ],
    ["no fraction", "2026-01-01T00:00:59Z", "2026-01-01T00:00:59.000Z"],
    ["one fraction digit", "2026-01-01T00:00:59.5Z", "2026-01-01T00:00:59.500Z"],
    ["an offset", "2026-01-01T07:00:00+07:00", "2026-01-01T00:00:00.000Z"],
    ["a leap day", "2028-02-29T00:00:00Z", "2028-02-29T00:00:00.000Z"],
  ])("parses a timestamp with %s", async (_label, wire, iso) => {
    const server = makeClient([
      mutated(fixture("v2/tags/get"), { path: ["data", "created_at"], set: wire }),
    ]);

    const tag = await server.client.tags.get("x");

    expect(tag.createdAt.toISOString()).toBe(iso);
  });

  it.each([
    ["a date without a time", "2026-01-01"],
    ["a space for T", "2026-01-01 00:00:00Z"],
    ["no zone", "2026-01-01T00:00:00"],
    ["hour 24", "2026-01-01T24:00:00Z"],
    ["February 29 in a common year", "2026-02-29T00:00:00Z"],
  ])("rejects a timestamp with %s", async (_label, wire) => {
    const server = makeClient([
      mutated(fixture("v2/tags/get"), { path: ["data", "created_at"], set: wire }),
    ]);

    await expect(server.client.tags.get("x")).rejects.toThrow(
      `data.created_at: expected an RFC 3339 timestamp, got ${JSON.stringify(wire)}`,
    );
  });

  it("describes a long non-timestamp by its length instead of quoting it", async () => {
    const server = makeClient([
      mutated(fixture("v2/tags/get"), { path: ["data", "created_at"], set: "x".repeat(100_000) }),
    ]);

    const error = await server.client.tags.get("x").then(
      () => expect.unreachable("decoded"),
      (caught: unknown) => caught as OctonomyMalformedResponseError,
    );

    expect(error.message).toContain(
      "data.created_at: expected an RFC 3339 timestamp, got a 100000-character string.",
    );
    expect(error.message.length).toBeLessThan(500);
  });
});

describe("open informational enums (ENG-50)", () => {
  it("decode a value a newer server adds as a string", () => {
    const raw = new Raw({ kind: "added-in-3.3" }, "data", "v2");

    expect(raw.openEnum<"tag" | "alias">("kind")).toBe("added-in-3.3");
  });

  it("still reject a value of the wrong type", () => {
    const raw = new Raw({ kind: 7 }, "data", "v2");

    expect(() => raw.openEnum("kind")).toThrow("data.kind: expected a string, got a number");
  });
});
