import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ConfigErrorReason,
  type FetchLike,
  Octonomy,
  type OctonomyConfig,
  OctonomyConfigError,
  OctonomyError,
  OctonomyUsageError,
  type UsageErrorReason,
} from "../src";
import { fakeFetch } from "./helpers";

// Every refusal happens before any I/O: each test asserts the fake fetch was
// never called. Calls go through `any`-free casts because they model what a
// JavaScript caller can pass, which the types forbid.

const token = "svc_secret_token_9c1e";
const base = { baseUrl: "https://octonomy.test", token, tenantId: "tenant-1" };

type Loose = (...args: unknown[]) => Promise<unknown>;

function client(apiVersion: "v1" | "v2" = "v2"): {
  octonomy: Octonomy;
  calls: () => number;
} {
  const fake = fakeFetch([]);
  return {
    octonomy: new Octonomy({ ...base, apiVersion, fetch: fake.fetch }),
    calls: () => fake.requests.length,
  };
}

/** A method called the way plain JavaScript can call it. */
function loose(method: unknown): Loose {
  return method as Loose;
}

function rendered(error: unknown): string[] {
  return [
    String(error),
    inspect(error, { depth: Infinity, showHidden: true }),
    JSON.stringify(error),
  ];
}

async function refused(
  promise: Promise<unknown>,
  reason: UsageErrorReason,
  calls: () => number,
): Promise<OctonomyUsageError> {
  const error = await promise.then(
    () => expect.unreachable("should have been refused"),
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(OctonomyUsageError);
  expect(error).toBeInstanceOf(OctonomyError);
  const usage = error as OctonomyUsageError;
  expect(usage.reason).toBe(reason);
  expect(usage.message.startsWith(`[${reason}] `)).toBe(true);
  expect(usage.message).toContain("Nothing was sent.");
  expect(usage.message.endsWith(`Fix: ${usage.fix}`)).toBe(true);
  expect(calls()).toBe(0);
  for (const text of rendered(usage)) {
    expect(text).not.toContain(token);
  }
  return usage;
}

function configRefusal(config: unknown, reason: ConfigErrorReason): OctonomyConfigError {
  let caught: unknown;
  try {
    new Octonomy(config as OctonomyConfig);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(OctonomyConfigError);
  const error = caught as OctonomyConfigError;
  expect(error.reason).toBe(reason);
  expect(error.message.startsWith(`[${reason}] `)).toBe(true);
  expect(error.message.endsWith(`Fix: ${error.fix}`)).toBe(true);
  for (const text of rendered(error)) {
    expect(text).not.toContain(token);
  }
  return error;
}

const scoped = { namespace: { type: "merchant", id: "store-42" } };

describe("namespace and includeGlobal on a v1 client", () => {
  it("refuses a namespace", async () => {
    const { octonomy, calls } = client("v1");
    const error = await refused(octonomy.tags.get("tag_1", {}, scoped), "namespace_on_v1", calls);
    expect(error.fix).toContain('apiVersion "v2"');
    expect(error.fix).toContain("keep the namespace");
  });

  it("refuses includeGlobal", async () => {
    const { octonomy, calls } = client("v1");
    await refused(octonomy.tags.list({ includeGlobal: true }), "include_global_on_v1", calls);
    await refused(
      octonomy.vocabularies.get("voc_1", { includeGlobal: false }),
      "include_global_on_v1",
      calls,
    );
  });
});

describe("malformed namespaces", () => {
  const cases: Array<[string, unknown]> = [
    ["a string", "merchant/store-42"],
    ["a type without an id", { type: "merchant" }],
    ["an id without a type", { id: "store-42" }],
    ["an empty type", { type: "", id: "store-42" }],
    ["a whitespace id", { type: "merchant", id: "   " }],
    ["a padded id", { type: "merchant", id: " store-a " }],
    ["a padded global", { type: " global", id: "store-a" }],
    ["the reserved global type", { type: "global", id: "store-a" }],
    ["U+00E9 in the id", { type: "merchant", id: "café" }],
    ["U+4E2D in the id", { type: "merchant", id: "中" }],
    ["a control character", { type: "merchant", id: "store\n42" }],
    ["a number id", { type: "merchant", id: 42 }],
    ["an extra key", { type: "merchant", id: "store-42", application: "app" }],
  ];

  it.each(cases)("refuses %s", async (_label, namespace) => {
    const { octonomy, calls } = client();
    await refused(
      loose(octonomy.tags.delete.bind(octonomy.tags))("tag_1", {}, { namespace }),
      "invalid_namespace",
      calls,
    );
  });

  it("names the defect without the value", async () => {
    const { octonomy, calls } = client();
    const error = await refused(
      octonomy.tags.list({}, { namespace: { type: "merchant", id: "store-a\t" } }),
      "invalid_namespace",
      calls,
    );
    expect(error.message).toContain("namespace.id ends with 1 whitespace character (U+0009)");
  });
});

describe("per-request header values", () => {
  const values: Array<[string, unknown]> = [
    ["empty", ""],
    ["padded", " svc"],
    ["a trailing newline", "svc\n"],
    ["non-ASCII", "sérvice"],
    ["a number", 7],
  ];

  it.each(values)("refuses an actorId that is %s", async (_label, actorId) => {
    const { octonomy, calls } = client();
    await refused(
      loose(octonomy.tags.get.bind(octonomy.tags))("tag_1", {}, { actorId }),
      "invalid_header_value",
      calls,
    );
  });

  it.each(values)("refuses a requestId that is %s", async (_label, requestId) => {
    const { octonomy, calls } = client();
    await refused(
      loose(octonomy.vocabularies.list.bind(octonomy.vocabularies))({}, { requestId }),
      "invalid_header_value",
      calls,
    );
  });
});

describe("path segments", () => {
  const values: Array<[string, unknown]> = [
    ["empty", ""],
    ["a dot", "."],
    ["two dots", ".."],
    ["a slash, which the server decodes into a path separator", "a/b"],
    ["a dot-dot path", "../vocabularies"],
    ["a lone high surrogate, which a URL cannot encode", "a\uD800b"],
    ["a lone low surrogate", "\uDC00"],
    ["a number", 42],
  ];

  const methods: Array<[string, (o: Octonomy, id: unknown) => Promise<unknown>]> = [
    ["tags.get", (o, id) => loose(o.tags.get.bind(o.tags))(id)],
    ["tags.update", (o, id) => loose(o.tags.update.bind(o.tags))(id, { name: "x" })],
    ["tags.delete", (o, id) => loose(o.tags.delete.bind(o.tags))(id)],
    ["vocabularies.get", (o, id) => loose(o.vocabularies.get.bind(o.vocabularies))(id)],
    ["vocabularies.update", (o, id) => loose(o.vocabularies.update.bind(o.vocabularies))(id, {})],
    ["vocabularies.delete", (o, id) => loose(o.vocabularies.delete.bind(o.vocabularies))(id)],
    ["tags.listAliases", (o, id) => loose(o.tags.listAliases.bind(o.tags))(id)],
    ["aliases.get", (o, id) => loose(o.aliases.get.bind(o.aliases))(id)],
    ["aliases.update", (o, id) => loose(o.aliases.update.bind(o.aliases))(id, { name: "x" })],
    ["aliases.delete", (o, id) => loose(o.aliases.delete.bind(o.aliases))(id)],
    ["tags.listResources", (o, id) => loose(o.tags.listResources.bind(o.tags))(id)],
    ["tags.listAuditLogs", (o, id) => loose(o.tags.listAuditLogs.bind(o.tags))(id)],
    [
      "resources.listAuditLogs (resourceType)",
      (o, id) => loose(o.resources.listAuditLogs.bind(o.resources))(id, "sku-1"),
    ],
    [
      "resources.listAuditLogs (resourceId)",
      (o, id) => loose(o.resources.listAuditLogs.bind(o.resources))("product", id),
    ],
    [
      "resources.listTags (resourceType)",
      (o, id) =>
        loose(o.resources.listTags.bind(o.resources))(id, "sku-1", { applicationId: "app" }),
    ],
    [
      "resources.listTags (resourceId)",
      (o, id) =>
        loose(o.resources.listTags.bind(o.resources))("product", id, { applicationId: "app" }),
    ],
    [
      "resources.replaceTags (resourceId)",
      (o, id) =>
        loose(o.resources.replaceTags.bind(o.resources))("product", id, { applicationId: "app" }),
    ],
  ];

  for (const [name, call] of methods) {
    it.each(values)(`${name} refuses an id that is %s`, async (_label, id) => {
      const { octonomy, calls } = client();
      const error = await refused(call(octonomy, id), "invalid_path_segment", calls);
      // A label may name which segment it tests: "resources.listTags (resourceId)".
      expect(error.operation).toBe(name.split(" ")[0]);
    });
  }
});

describe("tags.walkAliases and tags.resolve", () => {
  it("refuses a tagId with a slash on the walk's first next(), sending nothing", async () => {
    const { octonomy, calls } = client();
    const walk = octonomy.tags.walkAliases("a/b");
    const error = await refused(walk.next(), "invalid_path_segment", calls);
    expect(error.operation).toBe("tags.walkAliases");
  });

  it("refuses a resolve without its params object, which holds the slug", async () => {
    const { octonomy, calls } = client();
    await refused(loose(octonomy.tags.resolve.bind(octonomy.tags))(), "missing_argument", calls);
  });
});

describe("assignment writes", () => {
  const sku = { applicationId: "app", resourceType: "product", resourceId: "sku-1", tagId: "t1" };

  it.each(["create", "remove", "bulkAssign", "bulkRemove"] as const)(
    "refuses %s without its params object",
    async (name) => {
      const { octonomy, calls } = client();
      const method = loose(octonomy.assignments[name].bind(octonomy.assignments));
      await refused(method(), "missing_argument", calls);
    },
  );

  it("refuses a namespace inside params, which would write tenant-wide", async () => {
    const { octonomy, calls } = client();
    const create = loose(octonomy.assignments.create.bind(octonomy.assignments));
    await refused(create({ ...sku, ...scoped }), "request_option_in_params", calls);
  });

  it("refuses a namespace on a v1 client, whose server would ignore it", async () => {
    const { octonomy, calls } = client("v1");
    await refused(octonomy.assignments.remove(sku, scoped), "namespace_on_v1", calls);
  });
});

describe("missing and surplus arguments", () => {
  it("refuses a missing id", async () => {
    const { octonomy, calls } = client();
    await refused(loose(octonomy.tags.get.bind(octonomy.tags))(), "missing_argument", calls);
  });

  it("refuses a create or update without params", async () => {
    const { octonomy, calls } = client();
    await refused(loose(octonomy.tags.create.bind(octonomy.tags))(), "missing_argument", calls);
    await refused(
      loose(octonomy.vocabularies.update.bind(octonomy.vocabularies))("voc_1"),
      "missing_argument",
      calls,
    );
  });

  it("refuses a surplus positional argument and names the signature", async () => {
    const { octonomy, calls } = client();
    const error = await refused(
      loose(octonomy.tags.list.bind(octonomy.tags))({}, {}, scoped),
      "surplus_argument",
      calls,
    );
    expect(error.message).toContain("argument 3 is surplus");
    expect(error.message).toContain("tags.list(params?, options?)");
  });

  it("refuses options passed one position too late", async () => {
    const { octonomy, calls } = client();
    await refused(
      loose(octonomy.tags.delete.bind(octonomy.tags))("tag_1", {}, {}, scoped),
      "surplus_argument",
      calls,
    );
  });
});

describe("slot shapes", () => {
  class Params {
    applicationId = "app";
  }
  const shapes: Array<[string, unknown]> = [
    ["an array", ["app"]],
    ["an AbortSignal", new AbortController().signal],
    ["a class instance", new Params()],
    ["a string", "app"],
    ["a Date", new Date(0)],
  ];

  it.each(shapes)("refuses %s as params", async (_label, params) => {
    const { octonomy, calls } = client();
    await refused(
      loose(octonomy.tags.get.bind(octonomy.tags))("tag_1", params),
      "invalid_slot",
      calls,
    );
  });

  it.each(shapes)("refuses %s as options", async (_label, options) => {
    const { octonomy, calls } = client();
    await refused(
      loose(octonomy.tags.get.bind(octonomy.tags))("tag_1", {}, options),
      "invalid_slot",
      calls,
    );
  });
});

describe("undeclared keys", () => {
  it("refuses an unknown params key and lists the accepted ones", async () => {
    const { octonomy, calls } = client();
    const error = await refused(
      loose(octonomy.tags.delete.bind(octonomy.tags))("tag_1", { applicationID: "app" }),
      "unknown_key",
      calls,
    );
    expect(error.message).toContain("`applicationID`");
    expect(error.message).toContain("Accepted keys: `applicationId`.");
  });

  it("refuses an unknown options key, and points a params key back to params", async () => {
    const { octonomy, calls } = client();
    const error = await refused(
      loose(octonomy.tags.delete.bind(octonomy.tags))("tag_1", {}, { applicationId: "app" }),
      "unknown_key",
      calls,
    );
    expect(error.fix).toContain("move `applicationId` to the params object");
    await refused(
      loose(octonomy.tags.list.bind(octonomy.tags))({}, { timeout: 5 }),
      "unknown_key",
      calls,
    );
  });

  it.each(["signal", "namespace", "actorId", "requestId"])(
    "refuses the request option %s inside params",
    async (key) => {
      const { octonomy, calls } = client();
      const value =
        key === "signal"
          ? new AbortController().signal
          : key === "namespace"
            ? scoped.namespace
            : "x";
      const error = await refused(
        loose(octonomy.tags.list.bind(octonomy.tags))({ [key]: value }),
        "request_option_in_params",
        calls,
      );
      expect(error.fix).toContain(`move \`${key}\` to the options object`);
    },
  );

  // ENG-1: the audit lists declare actorId as a filter, so only it passes;
  // the other request options in their params are still refused.
  it.each(["signal", "namespace", "requestId"])(
    "refuses the request option %s inside an audit list's params",
    async (key) => {
      const { octonomy, calls } = client();
      const value =
        key === "signal"
          ? new AbortController().signal
          : key === "namespace"
            ? scoped.namespace
            : "x";
      await refused(
        loose(octonomy.auditLogs.list.bind(octonomy.auditLogs))({ actorId: "a", [key]: value }),
        "request_option_in_params",
        calls,
      );
    },
  );

  it("refuses a query value that is an object", async () => {
    const { octonomy, calls } = client();
    await refused(
      loose(octonomy.tags.list.bind(octonomy.tags))({ slug: { eq: "red" } }),
      "invalid_param_value",
      calls,
    );
  });

  it("refuses a signal that is not an AbortSignal", async () => {
    const { octonomy, calls } = client();
    await refused(
      loose(octonomy.tags.list.bind(octonomy.tags))({}, { signal: 5000 }),
      "invalid_param_value",
      calls,
    );
  });
});

describe("bodies JSON cannot encode", () => {
  it("refuses a bigint", async () => {
    const { octonomy, calls } = client();
    await refused(
      octonomy.tags.create({ name: "N", slug: "n", type: "t", metadata: { big: 1n } }),
      "unserializable_body",
      calls,
    );
  });

  it("refuses a cycle", async () => {
    const { octonomy, calls } = client();
    const metadata: Record<string, unknown> = {};
    metadata.self = metadata;
    await refused(
      octonomy.vocabularies.update("voc_1", { metadata }),
      "unserializable_body",
      calls,
    );
  });
});

describe("config refusals", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([null, "https://octonomy.test", [], 42])("refuses a config that is %s", (config) => {
    configRefusal(config, "not_an_object");
  });

  it.each(["baseUrl", "token", "tenantId"])("refuses a missing %s", (key) => {
    configRefusal({ ...base, [key]: undefined }, "missing_value");
    configRefusal({ ...base, [key]: "" }, "missing_value");
  });

  const header: Array<[string, string, unknown]> = [
    ["token", "a trailing newline", `${token}\n`],
    ["token", "non-ASCII", `${token}é`],
    ["token", "only whitespace", "   "],
    ["tenantId", "padded", " tenant-1"],
    ["actorId", "a control character", "svc\u0007"],
    ["userAgent", "non-ASCII", "app/中"],
  ];

  it.each(header)("refuses a %s that is %s", (key, _label, value) => {
    const error = configRefusal({ ...base, [key]: value }, "invalid_header_value");
    expect(error.message).toContain(`${key} `);
  });

  it("describes a bad token without showing it", () => {
    const error = configRefusal({ ...base, token: `${token}\n` }, "invalid_header_value");
    expect(error.message).toContain(
      "token ends with 1 whitespace character (U+000A); the value is not shown",
    );
  });

  const urls: Array<[string, string]> = [
    ["not an absolute URL", "octonomy.test"],
    ["an ftp URL", "ftp://octonomy.test"],
    ["credentials", `https://admin:${token}@octonomy.test`],
    // Parses with "admin" as its scheme, which the message must not echo.
    ["credentials and no scheme", `admin:${token}@octonomy.test`],
    ["a username", "https://admin@octonomy.test"],
    ["a query string", "https://octonomy.test/?tenant=1"],
    ["an empty query", "https://octonomy.test/?"],
    ["a fragment", "https://octonomy.test/#api"],
  ];

  it.each(urls)("refuses a baseUrl with %s", (_label, baseUrl) => {
    const error = configRefusal({ ...base, baseUrl }, "invalid_base_url");
    for (const text of rendered(error)) {
      expect(text).not.toContain("admin");
    }
  });

  it("refuses an unknown apiVersion", () => {
    configRefusal({ ...base, apiVersion: "v3" }, "invalid_api_version");
  });

  it("refuses an unknown key", () => {
    const error = configRefusal({ ...base, retries: 3 }, "unknown_key");
    expect(error.message).toContain("`retries`");
  });

  it("refuses a client-wide namespace", () => {
    const error = configRefusal({ ...base, namespace: scoped.namespace }, "unknown_key");
    expect(error.fix).toContain("per request");
  });

  it("refuses the retired axios adapter and sends nothing", () => {
    const calls: unknown[] = [];
    const fetch: FetchLike = async (url) => {
      calls.push(url);
      throw new Error("unreachable");
    };
    const error = configRefusal({ ...base, fetch, adapter: () => undefined }, "retired_key");
    expect(error.fix).toContain("docs/migration.md");
    expect(calls).toHaveLength(0);
  });

  it("refuses to start where a browser document exists", () => {
    vi.stubGlobal("document", {});
    const error = configRefusal(base, "browser_runtime");
    expect(error.fix).toContain('"node" environment');
    expect(error.fix).toContain("allowBrowser: true");
  });

  it("starts where a document exists when allowBrowser is set", () => {
    vi.stubGlobal("document", {});
    expect(() => new Octonomy({ ...base, allowBrowser: true })).not.toThrow();
  });
});

describe("the token in the client graph", () => {
  it("is not reachable through inspect or JSON", () => {
    const octonomy = new Octonomy({ ...base, actorId: "svc", fetch: fakeFetch([]).fetch });
    for (const value of [octonomy, octonomy.tags, octonomy.vocabularies]) {
      expect(inspect(value, { depth: Infinity, showHidden: true })).not.toContain(token);
      expect(JSON.stringify(value)).not.toContain(token);
    }
  });
});
