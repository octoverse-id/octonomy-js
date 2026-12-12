import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ApiError,
  OctonomyMalformedResponseError,
  OctonomyUsageError,
  type RequestOptions,
} from "../src";
import {
  type Classification,
  type Outcome,
  REASONS,
  REQUEST,
  RESPONSE,
} from "./behavior-vectors.table";
import {
  type CapturedRequest,
  completed,
  fixture,
  makeClient,
  type Reply,
  replay,
  vector,
} from "./helpers";

// The binding for octonomy-go's behavior vectors (CEO-H1..H3, taste d2): every
// vector has a row in the committed table in behavior-vectors.table.ts. Each
// response vector, and each request vector with a form in this API (the rest
// are n/a rows with a reason), runs on every surface it names, against a fake
// server that answers with the vector's response (a response vector) or with a
// captured success (a request vector), and the SDK's outcome is held to its
// row. The file's format is octonomy-go's testdata/README.md at the vendored
// commit (test/vendored.json); a field the runner does not model fails it.

type Surface = "v1" | "v2";

interface GoOutcome {
  reason: string;
  id?: string;
  ids?: string[];
  health_status?: string;
  status?: number;
  code?: string;
  request_id?: string;
  wraps?: string;
  namespace?: [string, string] | null;
  application_id?: string | null;
  include_global?: boolean;
}

interface ResponseVector {
  name: string;
  surfaces: Surface[];
  call: "get" | "list" | "delete" | "health";
  outcome: GoOutcome;
}

interface ScopeOption {
  namespace?: [string, string];
  application?: string;
  global_namespace?: true;
  include_global?: true;
}

interface RequestVector {
  name: string;
  surfaces: Surface[];
  call: "list" | "get" | "delete" | "create" | "update" | "resolve";
  params?: { application_id?: string; scope?: string };
  options: ScopeOption[];
  outcome: GoOutcome;
}

const VECTORS = JSON.parse(
  readFileSync(new URL("./vectors/behavior_vectors.json", import.meta.url), "utf8"),
) as { response: ResponseVector[]; request: RequestVector[] };

/** Each call's method and path, below `/api/{v}` except the readiness probe's. */
const ROUTES: Record<ResponseVector["call"] | RequestVector["call"], [string, string]> = {
  get: ["GET", "/tags/t-1"],
  list: ["GET", "/tags"],
  delete: ["DELETE", "/tags/t-1"],
  create: ["POST", "/tags"],
  update: ["PATCH", "/tags/t-1"],
  resolve: ["GET", "/tag-resolution"],
  health: ["GET", "/health/ready"],
};

/** The capture a request vector's server answers each call with. */
const SUCCESS: Record<RequestVector["call"], string> = {
  list: "tags/list-empty",
  get: "tags/get",
  delete: "tags/delete",
  create: "tags/create",
  update: "tags/update",
  resolve: "tag-resolution/tag",
};

function on(outcome: Outcome, surface: Surface): string {
  return typeof outcome === "string" ? outcome : outcome[surface];
}

/** The fields each outcome reason may carry; any other reason carries `reason` alone. */
const OUTCOME_FIELDS: Readonly<Record<string, readonly string[]>> = {
  ok: ["id", "ids", "health_status"],
  api_error: ["status", "code", "request_id", "wraps"],
  sent: ["namespace", "application_id", "include_global"],
};

/** Every field the runner reads; a vector with any other fails "models every field". */
const MODELLED = {
  response: [
    "name",
    "description",
    "surfaces",
    "call",
    "status",
    "body",
    "nest",
    "pad_to_bytes",
    "outcome",
  ],
  request: ["name", "description", "surfaces", "call", "params", "options", "outcome"],
  option: ["namespace", "application", "global_namespace", "include_global"],
  params: ["application_id", "scope"],
};

/** Go's outcome in the table's notation, for the reasons REASONS calls exact. */
function goOutcome(outcome: GoOutcome): string {
  switch (outcome.reason) {
    case "ok":
      if (outcome.id !== undefined) return `ok id=${JSON.stringify(outcome.id)}`;
      if (outcome.ids !== undefined) return `ok ids=${JSON.stringify(outcome.ids)}`;
      if (outcome.health_status !== undefined) {
        return `ok health=${JSON.stringify(outcome.health_status)}`;
      }
      return "ok";
    case "api_error": {
      const rid =
        outcome.request_id === undefined ? "" : ` rid=${JSON.stringify(outcome.request_id)}`;
      // The SDK never reports a wrap, so a wrapped error can never be adopted.
      const wraps = outcome.wraps === undefined ? "" : ` wraps=${JSON.stringify(outcome.wraps)}`;
      return `api ${outcome.status} ${JSON.stringify(outcome.code)}${rid}${wraps}`;
    }
    case "sent":
      return `sent ns=${JSON.stringify(outcome.namespace)} app=${JSON.stringify(outcome.application_id)} global=${outcome.include_global}`;
    default:
      throw new Error(`reason ${outcome.reason} has no exact form`);
  }
}

/** The SDK outcomes that adopt Go's: its own, or for a refusal those REASONS lists. */
function adopted(outcome: GoOutcome): readonly string[] {
  const rule = REASONS[outcome.reason];
  if (rule === undefined) throw new Error(`unclassified reason "${outcome.reason}"`);
  if (rule === "exact") return [goOutcome(outcome)];
  return Array.isArray(rule) ? rule : [];
}

/** An SDK rejection in the table's notation; anything else is a failed run. */
function failure(error: unknown): string {
  if (error instanceof ApiError) {
    const rid = error.requestId === null ? "" : ` rid=${JSON.stringify(error.requestId)}`;
    return `api ${error.statusCode} ${JSON.stringify(error.code)}${rid}`;
  }
  if (error instanceof OctonomyMalformedResponseError) return `malformed:${error.reason}`;
  if (error instanceof OctonomyUsageError) return `usage:${error.reason}`;
  throw error;
}

function expectRoute(request: CapturedRequest, call: keyof typeof ROUTES, surface: Surface): void {
  const [method, path] = ROUTES[call];
  expect(request.method).toBe(method);
  expect(new URL(request.url).pathname).toBe(call === "health" ? path : `/api/${surface}${path}`);
}

async function respond(candidate: ResponseVector, surface: Surface, reply: Reply): Promise<string> {
  const { client, requests } = makeClient([reply], { apiVersion: surface });
  let outcome: string;
  try {
    switch (candidate.call) {
      case "get":
        outcome = `ok id=${JSON.stringify((await client.tags.get("t-1")).id)}`;
        break;
      case "list":
        outcome = `ok ids=${JSON.stringify((await client.tags.list()).data.map((tag) => tag.id))}`;
        break;
      case "delete":
        await client.tags.delete("t-1");
        outcome = "ok";
        break;
      case "health": {
        const health = await client.health.ready();
        outcome = health.ok
          ? `ok health=${JSON.stringify(health.status)}`
          : `health-not-ok ${health.httpStatus} ${JSON.stringify(health.status)}`;
        break;
      }
    }
  } catch (error) {
    outcome = failure(error);
  }
  // Exactly one request, and the one the call stands for.
  expect(requests).toHaveLength(1);
  expectRoute(requests[0] as CapturedRequest, candidate.call, surface);
  return outcome;
}

/**
 * The vector's call in this SDK's API, or null when its input has no form
 * here: options in sequence (two namespaces or applications, `global_namespace`
 * cancelling one), or an application option beside the params' own or on a
 * create. A call names its namespace once, in its options, and its application
 * once, in its params.
 */
function translate(
  candidate: RequestVector,
): { params: Record<string, unknown>; options: RequestOptions | undefined } | null {
  const namespaces = candidate.options.filter((option) => option.namespace !== undefined);
  const applications = candidate.options.filter((option) => option.application !== undefined);
  if (namespaces.length > 1 || applications.length > 1) return null;
  if (candidate.options.some((option) => option.global_namespace === true)) return null;
  // A create's application is in its body, which no option reaches; an update's
  // is the scoping query parameter, the option's own (docs/spec-divergences.md).
  const inBody = candidate.call === "create";
  if (applications.length === 1 && (inBody || candidate.params?.application_id !== undefined)) {
    return null;
  }
  const params: Record<string, unknown> = {};
  const application = applications[0]?.application ?? candidate.params?.application_id;
  if (application !== undefined) params.applicationId = application;
  if (candidate.params?.scope !== undefined) params.scope = candidate.params.scope;
  if (candidate.options.some((option) => option.include_global === true)) {
    params.includeGlobal = true;
  }
  const pair = namespaces[0]?.namespace;
  return {
    params,
    options: pair === undefined ? undefined : { namespace: { type: pair[0], id: pair[1] } },
  };
}

async function request(
  candidate: RequestVector,
  surface: Surface,
  call: NonNullable<ReturnType<typeof translate>>,
): Promise<string> {
  const { client, requests } = makeClient(
    [replay(fixture(`${surface}/${SUCCESS[candidate.call]}`))],
    {
      apiVersion: surface,
    },
  );
  const { params, options } = call;
  try {
    switch (candidate.call) {
      case "list":
        await client.tags.list(params, options);
        break;
      case "get":
        await client.tags.get("t-1", params, options);
        break;
      case "delete":
        await client.tags.delete("t-1", params, options);
        break;
      case "create":
        await client.tags.create({ name: "Sale", slug: "sale", type: "label", ...params }, options);
        break;
      case "update":
        await client.tags.update("t-1", { name: "Sale", ...params }, options);
        break;
      case "resolve":
        await client.tags.resolve({ slug: "summer-sale", ...params }, options);
        break;
    }
  } catch (error) {
    // A refusal sends nothing.
    const outcome = failure(error);
    expect(requests).toHaveLength(0);
    return outcome;
  }
  expect(requests).toHaveLength(1);
  const sent = requests[0] as CapturedRequest;
  expectRoute(sent, candidate.call, surface);
  // Read off the request as the vector README says: the header pair both present or both
  // absent, application_id at most once, include_global exactly "true" once or absent.
  const query = new URL(sent.url).searchParams;
  const type = sent.headers["X-Namespace-Type"];
  const id = sent.headers["X-Namespace-ID"];
  expect(type === undefined).toBe(id === undefined);
  expect(query.getAll("application_id").length).toBeLessThanOrEqual(1);
  const global = query.getAll("include_global");
  expect(global.length === 0 || (global.length === 1 && global[0] === "true")).toBe(true);
  const namespace = type === undefined ? null : [type, id];
  return `sent ns=${JSON.stringify(namespace)} app=${JSON.stringify(query.get("application_id"))} global=${global.length === 1}`;
}

function expectClassified(
  table: Readonly<Record<string, Classification>>,
  vectors: readonly { name: string; outcome: GoOutcome }[],
): void {
  expect(Object.keys(table).sort()).toEqual(vectors.map((candidate) => candidate.name).sort());
  for (const candidate of vectors) {
    const row = table[candidate.name] as Classification;
    const rule = REASONS[candidate.outcome.reason];
    if (row.kind === "adopt") {
      expect(
        rule,
        `${candidate.name}: no SDK outcome adopts "${candidate.outcome.reason}"`,
      ).not.toHaveProperty("never");
    }
    if (row.kind === "diverge") expect(row.decision).toMatch(/\S/);
    if (row.kind === "n/a") expect(row.why).toMatch(/\S/);
  }
}

describe("behavior vectors (octonomy-go testdata/behavior_vectors.json)", () => {
  it("classifies every vector, and names none the file lacks", () => {
    expectClassified(RESPONSE, VECTORS.response);
    expectClassified(REQUEST, VECTORS.request);
  });

  it("classifies every outcome reason the vectors name, and none they do not", () => {
    const named = new Set(
      [...VECTORS.response, ...VECTORS.request].map((candidate) => candidate.outcome.reason),
    );

    expect(Object.keys(REASONS).sort()).toEqual([...named].sort());
  });

  it("models every field the vectors use, and runs each on at least one surface", () => {
    const unmodelled = (record: object, known: readonly string[]) =>
      Object.keys(record).filter((key) => !known.includes(key));
    for (const candidate of VECTORS.response) {
      expect(unmodelled(candidate, MODELLED.response), candidate.name).toEqual([]);
    }
    for (const candidate of VECTORS.request) {
      expect(unmodelled(candidate, MODELLED.request), candidate.name).toEqual([]);
      expect(unmodelled(candidate.params ?? {}, MODELLED.params), candidate.name).toEqual([]);
      for (const option of candidate.options) {
        // Each option sets one thing; options apply in order.
        expect(Object.keys(option), candidate.name).toHaveLength(1);
        expect(unmodelled(option, MODELLED.option), candidate.name).toEqual([]);
      }
    }
    for (const candidate of [...VECTORS.response, ...VECTORS.request]) {
      expect(candidate.surfaces.length, candidate.name).toBeGreaterThan(0);
      for (const surface of candidate.surfaces) expect(["v1", "v2"]).toContain(surface);
      const fields = OUTCOME_FIELDS[candidate.outcome.reason] ?? [];
      expect(unmodelled(candidate.outcome, ["reason", ...fields]), candidate.name).toEqual([]);
    }
  });

  it("marks strict only a successful get or list, and n/a only a call with no form here", () => {
    for (const candidate of VECTORS.response) {
      const row = RESPONSE[candidate.name] as Classification;
      if (row.kind === "strict") {
        expect(candidate.outcome.reason).toBe("ok");
        expect(["get", "list"]).toContain(candidate.call);
      }
      expect(row.kind).not.toBe("n/a");
    }
    for (const candidate of VECTORS.request) {
      const row = REQUEST[candidate.name] as Classification;
      expect(row.kind === "n/a", candidate.name).toBe(translate(candidate) === null);
      expect(row.kind).not.toBe("strict");
    }
  });

  describe("response vectors", () => {
    for (const candidate of VECTORS.response) {
      for (const surface of candidate.surfaces) {
        // The padded vectors carry 32 MiB bodies.
        it(`${candidate.name} on ${surface}`, { timeout: 30_000 }, async () => {
          const row = RESPONSE[candidate.name] as Classification;
          if (row.kind === "n/a") return;
          const outcome = await respond(candidate, surface, vector(candidate.name));

          expect(outcome).toBe(on(row.sdk, surface));
          if (row.kind === "adopt") {
            expect(adopted(candidate.outcome)).toContain(outcome);
          } else {
            expect(adopted(candidate.outcome)).not.toContain(outcome);
          }
          if (row.kind === "strict") {
            const model = fixture(`${surface}/tags/get`);
            const page = candidate.call === "list" ? fixture(`${surface}/tags/list`) : undefined;
            const reply = completed(candidate.name, model, page);

            expect(await respond(candidate, surface, reply)).toBe(goOutcome(candidate.outcome));
          }
        });
      }
    }
  });

  describe("request vectors", () => {
    for (const candidate of VECTORS.request) {
      const call = translate(candidate);
      if (call === null) continue;
      for (const surface of candidate.surfaces) {
        it(`${candidate.name} on ${surface}`, async () => {
          const row = REQUEST[candidate.name] as Classification;
          if (row.kind === "n/a") throw new Error(`${candidate.name} runs, so it is not n/a`);
          const outcome = await request(candidate, surface, call);

          expect(outcome).toBe(on(row.sdk, surface));
          if (row.kind === "adopt") {
            expect(adopted(candidate.outcome)).toContain(outcome);
          } else {
            expect(adopted(candidate.outcome)).not.toContain(outcome);
          }
        });
      }
    }
  });
});
