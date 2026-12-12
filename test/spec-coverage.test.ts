import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { Octonomy } from "../src";
import type { Field, Operation } from "../src/operation";
import { OPERATIONS } from "../src/operations";

// Every operation in the vendored specs is an SDK operation or pending, and
// every input of an SDK operation is one of its fields or a row in
// docs/spec-divergences.md (decision 12, ENG-47, CEO-SR18). PRs 2–7 shrink
// PENDING to empty; it is empty before PR 9 merges.

/** Spec operations no SDK method implements yet, with the PR that adds each. */
const PENDING: Record<string, string> = {
  "GET /audit-logs": "PR 5",
  "GET /tags/{tag_id}/audit-logs": "PR 5",
  "GET /resources/{resource_type}/{resource_id}/audit-logs": "PR 5",
  "GET /health/live": "PR 6",
  "GET /health/ready": "PR 6",
};

/**
 * Inputs of an implemented operation the SDK does not map yet, as
 * `"<operation> <query|body> <wire name>"`. A PR that implements part of an
 * operation lists the rest here; the list is empty when coverage is complete.
 */
const PENDING_INPUTS: readonly string[] = [];

/** One query parameter or JSON body property of an operation. */
interface Input {
  in: "query" | "body";
  wire: string;
  required: boolean;
}

/** An operation in a spec, keyed by method and path under /api/{v}. */
interface SpecOperation {
  key: string;
  inputs: Input[];
}

/** One row of docs/spec-divergences.md's Inputs table. */
interface Divergence {
  operation: string;
  input: string;
  sdk: "not exposed" | "sent, not in the spec";
}

type Json = Record<string, unknown>;

/** `GET /tags/{tag_id}` and `GET tags/{id}` both become `GET /tags/{}`. */
function normalize(key: string): string {
  return key.replace(/\{[^}]+\}/g, "{}").replace(/ \/?/, " /");
}

function loadSpec(file: string): Json {
  return parse(readFileSync(new URL(`../docs/${file}`, import.meta.url), "utf8")) as Json;
}

/** The operations of a spec, with their query and non-readOnly body inputs. */
function specOperations(spec: Json): SpecOperation[] {
  const resolve = (node: unknown): Json => {
    const object = node as Json;
    const ref = object.$ref;
    if (typeof ref !== "string") {
      return object;
    }
    return ref
      .slice(2)
      .split("/")
      .reduce<Json>((at, key) => at[key] as Json, spec);
  };
  const operations: SpecOperation[] = [];
  for (const [path, item] of Object.entries(spec.paths as Record<string, Json>)) {
    const shared = ((item.parameters ?? []) as unknown[]).map(resolve);
    for (const [method, raw] of Object.entries(item)) {
      if (method === "parameters") {
        continue;
      }
      const operation = raw as Json;
      const parameters = [...shared, ...((operation.parameters ?? []) as unknown[]).map(resolve)];
      const inputs: Input[] = parameters
        .filter((parameter) => parameter.in === "query")
        .map((parameter) => ({
          in: "query",
          wire: String(parameter.name),
          required: parameter.required === true,
        }));
      const content = (operation.requestBody as Json | undefined)?.content as Json | undefined;
      const json = content?.["application/json"] as Json | undefined;
      if (json !== undefined) {
        const schema = resolve(json.schema);
        const required = new Set((schema.required ?? []) as string[]);
        for (const [name, property] of Object.entries((schema.properties ?? {}) as Json)) {
          if (resolve(property).readOnly !== true) {
            inputs.push({ in: "body", wire: name, required: required.has(name) });
          }
        }
      }
      const local = path.replace(/^\/api\/v[12]/, "");
      operations.push({ key: `${method.toUpperCase()} ${local}`, inputs });
    }
  }
  return operations;
}

/** The Inputs table of docs/spec-divergences.md. */
function loadDivergences(): Divergence[] {
  const text = readFileSync(new URL("../docs/spec-divergences.md", import.meta.url), "utf8");
  const section = text.split(/^## Inputs$/m)[1] ?? "";
  const rows: Divergence[] = [];
  for (const line of section.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    const [, operation, input, sdk] = cells;
    if (operation === undefined || !operation.startsWith("`")) {
      continue;
    }
    if (sdk !== "not exposed" && sdk !== "sent, not in the spec") {
      throw new Error(`spec-divergences.md: unknown SDK value "${sdk}" in: ${line}`);
    }
    rows.push({
      operation: operation.replaceAll("`", ""),
      input: (input ?? "").replaceAll("`", ""),
      sdk,
    });
  }
  return rows;
}

function entryKey(operation: Operation<unknown>): string {
  return normalize(`${operation.method} ${operation.path}`);
}

function describeField(field: Field): string {
  return `${field.in} ${field.wire}`;
}

/** Everything that keeps the SDK from covering a spec; empty when it does. */
function coverageProblems(input: {
  spec: SpecOperation[];
  operations: readonly Operation<unknown>[];
  pending: Record<string, string>;
  pendingInputs: readonly string[];
  divergences: Divergence[];
}): string[] {
  const problems: string[] = [];
  const specByKey = new Map(input.spec.map((operation) => [normalize(operation.key), operation]));
  // A list and its walk share an endpoint, so a key can have several entries.
  const entries = new Map<string, Operation<unknown>[]>();
  for (const operation of input.operations) {
    const key = entryKey(operation);
    entries.set(key, [...(entries.get(key) ?? []), operation]);
  }
  const pending = new Set(Object.keys(input.pending).map(normalize));

  for (const [key, operation] of specByKey) {
    if (!entries.has(key) && !pending.has(key)) {
      problems.push(`${operation.key}: no SDK operation, and not pending`);
    }
  }
  for (const key of Object.keys(input.pending)) {
    const entry = entries.get(normalize(key))?.[0];
    if (entry !== undefined) {
      problems.push(`${key}: pending, but ${entry.name} implements it`);
    }
    if (!specByKey.has(normalize(key))) {
      problems.push(`${key}: pending, but not in the spec`);
    }
  }
  for (const row of input.divergences) {
    if (!specByKey.has(normalize(row.operation))) {
      problems.push(`spec-divergences.md: ${row.operation} is not in the spec`);
    }
  }

  const implemented = [...entries].flatMap(([key, group]) =>
    group.map((entry) => ({ key, entry })),
  );
  for (const { key, entry } of implemented) {
    const operation = specByKey.get(key);
    if (operation === undefined) {
      problems.push(`${entry.name}: ${entry.method} ${entry.path} is not in the spec`);
      continue;
    }
    const fields = Object.values(entry.fields ?? {}).map(describeField);
    const declared = new Set(fields);
    const rows = input.divergences.filter((row) => normalize(row.operation) === key);
    const hidden = new Set(rows.filter((row) => row.sdk === "not exposed").map((row) => row.input));
    const extra = new Set(rows.filter((row) => row.sdk !== "not exposed").map((row) => row.input));
    const inSpec = new Set(operation.inputs.map((wire) => `${wire.in} ${wire.wire}`));

    for (const wire of operation.inputs) {
      const name = `${wire.in} ${wire.wire}`;
      const waiting = input.pendingInputs.includes(`${operation.key} ${name}`);
      if (declared.has(name)) {
        if (hidden.has(name)) {
          problems.push(
            `${entry.name}: ${name} is a field, but spec-divergences.md says not exposed`,
          );
        }
        if (waiting) {
          problems.push(`${entry.name}: ${name} is pending, but the entry maps it`);
        }
      } else if (!hidden.has(name) && !waiting) {
        const required = wire.required ? "required " : "";
        problems.push(`${entry.name}: the spec's ${required}${name} is not a field of the entry`);
      }
    }
    for (const field of fields) {
      if (!inSpec.has(field) && !extra.has(field)) {
        problems.push(`${entry.name}: ${field} is not in the spec`);
      }
    }
    for (const name of extra) {
      if (inSpec.has(name)) {
        problems.push(`spec-divergences.md: ${operation.key} ${name} is in the spec`);
      }
      if (!declared.has(name)) {
        problems.push(`spec-divergences.md: ${entry.name} does not send ${name}`);
      }
    }
  }
  for (const pendingInput of input.pendingInputs) {
    const operation = [...specByKey.values()].find((candidate) =>
      pendingInput.startsWith(`${candidate.key} `),
    );
    if (operation === undefined || !entries.has(normalize(operation.key))) {
      problems.push(`${pendingInput}: pending input of an operation the SDK does not implement`);
    }
  }
  return problems;
}

const v1 = specOperations(loadSpec("openapi.yaml"));
const v2 = specOperations(loadSpec("openapi-v2.yaml"));
const divergences = loadDivergences();

const current = {
  spec: v2,
  operations: OPERATIONS,
  pending: PENDING,
  pendingInputs: PENDING_INPUTS,
  divergences,
};

describe("spec coverage (decision 12, ENG-47)", () => {
  it("reads both specs and the divergences table", () => {
    expect(v1).toHaveLength(29);
    expect(v2).toHaveLength(29);
    expect(divergences.length).toBeGreaterThan(0);
  });

  it("covers every v2 operation and input, or lists it as pending or a divergence", () => {
    expect(coverageProblems(current)).toEqual([]);
  });

  it("has the same operations in v1, each with a subset of v2's inputs", () => {
    // So covering v2 covers v1: v2 only adds include_global and the
    // namespace headers.
    const byKey = new Map(v2.map((operation) => [operation.key, operation]));
    for (const operation of v1) {
      const twin = byKey.get(operation.key);
      expect(twin, operation.key).toBeDefined();
      const wider = new Set(twin?.inputs.map((wire) => `${wire.in} ${wire.wire}`));
      for (const wire of operation.inputs) {
        expect(wider.has(`${wire.in} ${wire.wire}`), `${operation.key} ${wire.wire}`).toBe(true);
      }
    }
    expect(v1.map((operation) => operation.key).sort()).toEqual(
      v2.map((operation) => operation.key).sort(),
    );
  });
});

describe("operation entries", () => {
  // A write's unknown-outcome message tells the caller to run its reread, so
  // the reread must name a method the client has (DX-15).
  it("name a real method in every reread", () => {
    const names = new Set(OPERATIONS.map((entry) => entry.name));
    const rereads = OPERATIONS.flatMap((entry) =>
      entry.reread === null ? [] : [[entry.name, entry.reread.split("(")[0]] as const],
    );

    expect(rereads.length).toBeGreaterThan(0);
    expect(rereads.filter(([, method]) => !names.has(method ?? ""))).toEqual([]);
  });
});

describe("spec coverage catches", () => {
  const tagsCreate = OPERATIONS.find((operation) => operation.name === "tags.create");
  if (tagsCreate === undefined || tagsCreate.fields === null) {
    throw new Error("tags.create has no fields");
  }
  const { name: _dropped, ...withoutName } = tagsCreate.fields;

  function withEntry(replacement: Operation<unknown>) {
    return OPERATIONS.map((operation) => (operation === tagsCreate ? replacement : operation));
  }

  it("a server-required input the entry drops", () => {
    const problems = coverageProblems({
      ...current,
      operations: withEntry({ ...tagsCreate, fields: withoutName }),
    });

    expect(problems).toEqual([
      "tags.create: the spec's required body name is not a field of the entry",
    ]);
  });

  it("a field the spec does not have", () => {
    const problems = coverageProblems({
      ...current,
      operations: withEntry({
        ...tagsCreate,
        fields: { ...tagsCreate.fields, colour: { in: "body", wire: "colour" } },
      }),
    });

    expect(problems).toEqual(["tags.create: body colour is not in the spec"]);
  });

  it("a field in the wrong place", () => {
    const problems = coverageProblems({
      ...current,
      operations: withEntry({
        ...tagsCreate,
        fields: { ...withoutName, name: { in: "query", wire: "name" } },
      }),
    });

    expect(problems).toEqual([
      "tags.create: the spec's required body name is not a field of the entry",
      "tags.create: query name is not in the spec",
    ]);
  });

  it("a spec operation that is neither implemented nor pending", () => {
    const { "GET /health/live": _live, ...pending } = PENDING;

    expect(coverageProblems({ ...current, pending })).toEqual([
      "GET /health/live: no SDK operation, and not pending",
    ]);
  });

  it("a pending operation that is implemented", () => {
    const problems = coverageProblems({ ...current, pending: { ...PENDING, "GET /tags": "PR 2" } });

    expect(problems).toEqual(["GET /tags: pending, but tags.list implements it"]);
  });

  it("a divergence row the SDK contradicts", () => {
    const problems = coverageProblems({
      ...current,
      divergences: [
        ...divergences,
        { operation: "GET /tags", input: "query slug", sdk: "not exposed" },
        { operation: "GET /tags", input: "query sort", sdk: "sent, not in the spec" },
      ],
    });

    expect(problems).toEqual([
      "tags.list: query slug is a field, but spec-divergences.md says not exposed",
      "spec-divergences.md: tags.list does not send query sort",
      "tags.walk: query slug is a field, but spec-divergences.md says not exposed",
      "spec-divergences.md: tags.walk does not send query sort",
    ]);
  });

  it("a spec input the divergences table hid that the server needs", () => {
    const problems = coverageProblems({ ...current, divergences: [] });

    expect(problems).toEqual([
      "vocabularies.create: the spec's query application_id is not a field of the entry",
      "vocabularies.update: the spec's body application_id is not a field of the entry",
      "tags.create: the spec's query application_id is not a field of the entry",
      "tags.update: the spec's body application_id is not a field of the entry",
      "aliases.create: the spec's query application_id is not a field of the entry",
      "aliases.update: the spec's body application_id is not a field of the entry",
      "assignments.create: the spec's query application_id is not a field of the entry",
      "assignments.remove: the spec's query application_id is not a field of the entry",
      "assignments.remove: body application_id is not in the spec",
      "assignments.remove: body resource_type is not in the spec",
      "assignments.remove: body resource_id is not in the spec",
      "assignments.remove: body tag_id is not in the spec",
      "assignments.bulkAssign: the spec's query application_id is not a field of the entry",
      "assignments.bulkRemove: the spec's query application_id is not a field of the entry",
      "resources.replaceTags: the spec's query application_id is not a field of the entry",
      "resources.replaceTags: the spec's required body resource_type is not a field of the entry",
      "resources.replaceTags: the spec's required body resource_id is not a field of the entry",
    ]);
  });
});

describe("docs/api.md", () => {
  const text = readFileSync(new URL("../docs/api.md", import.meta.url), "utf8");
  const rows = [
    ...text.matchAll(/^\| `client\.(\w+)\.(\w+)\(([^)]*)\)` \| (\w+) \| `([^`]+)` \|/gm),
  ].map(([, service, method, args, http, path]) => ({
    name: `${service}.${method}`,
    service: service ?? "",
    method: method ?? "",
    args,
    http,
    path,
  }));
  const client = new Octonomy({
    baseUrl: "https://octonomy.test",
    token: "t",
    tenantId: "t",
    fetch: () => Promise.reject(new Error("no request expected")),
  });

  it("has one row per SDK operation", () => {
    expect(rows.map((row) => row.name).sort()).toEqual(
      OPERATIONS.map((operation) => operation.name).sort(),
    );
  });

  it.each(OPERATIONS.map((operation) => [operation.name, operation] as const))(
    "documents %s with its signature, method and path",
    (name, operation) => {
      const row = rows.find((candidate) => candidate.name === name);
      const params =
        operation.fields === null ? [] : [operation.paramsRequired ? "params" : "params?"];

      expect(row?.args).toBe([...operation.segments, ...params, "options?"].join(", "));
      expect(row?.http).toBe(operation.method);
      expect(row?.path).toBe(`/${operation.path}`);
      const service = (client as unknown as Record<string, Record<string, unknown>>)[
        row?.service ?? ""
      ];
      expect(typeof service?.[row?.method ?? ""]).toBe("function");
    },
  );
});
