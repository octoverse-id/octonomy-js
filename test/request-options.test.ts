import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { Octonomy } from "../src";
import { OPERATIONS } from "../src/operations";
import { fixture, header, jsonBody, makeClient, query, replay } from "./helpers";

const tag = () => replay(fixture("v2/tags/get"));
const vocabulary = () => replay(fixture("v2/vocabularies/get"));
const tagPage = () => replay(fixture("v2/tags/list-empty"));
const deleted = () => replay(fixture("v2/tags/delete"));

describe("apiVersion", () => {
  it("defaults to v2 and prefixes every path with /api/v2", async () => {
    const server = makeClient([tag()], { apiVersion: undefined });
    expect(server.client.apiVersion).toBe("v2");

    await server.client.tags.get("tag_1");

    expect(server.requests[0]?.url).toBe("https://octonomy.test/api/v2/tags/tag_1");
  });

  it("pins v1 when asked", async () => {
    const server = makeClient([replay(fixture("v1/tags/get"))], { apiVersion: "v1" });
    expect(server.client.apiVersion).toBe("v1");

    await server.client.tags.get("tag_1");

    expect(server.requests[0]?.url).toBe("https://octonomy.test/api/v1/tags/tag_1");
  });

  it("keeps a baseUrl path in front of the prefix", async () => {
    const server = makeClient([tag()], {
      baseUrl: "https://gateway.test/octonomy/",
      apiVersion: "v2",
    });

    await server.client.tags.get("tag_1");

    expect(server.requests[0]?.url).toBe("https://gateway.test/octonomy/api/v2/tags/tag_1");
  });
});

describe("request options", () => {
  it("sends the namespace pair and request id on v2", async () => {
    const server = makeClient([tag()], { apiVersion: "v2" });

    await server.client.tags.get(
      "tag_1",
      { applicationId: "app" },
      { namespace: { type: "merchant", id: "store-42" }, requestId: "req-abc" },
    );

    const request = server.requests[0]!;
    expect(header(request, "X-Namespace-Type")).toBe("merchant");
    expect(header(request, "X-Namespace-ID")).toBe("store-42");
    expect(header(request, "X-Request-ID")).toBe("req-abc");
    expect(query(request)).toEqual({ application_id: "app" });
  });

  it("sends no namespace or request id unless given", async () => {
    const server = makeClient([tag()], { apiVersion: "v2" });

    await server.client.tags.get("tag_1");

    const request = server.requests[0]!;
    expect(header(request, "X-Namespace-Type")).toBe("");
    expect(header(request, "X-Namespace-ID")).toBe("");
    expect(header(request, "X-Request-ID")).toBe("");
  });

  it("lets a per-call actor override the configured one", async () => {
    const server = makeClient([tag(), tag()], { actorId: "svc-config" });

    await server.client.tags.get("tag_1");
    await server.client.tags.get("tag_1", null, { actorId: "svc-call" });

    expect(header(server.requests[0]!, "X-Actor-ID")).toBe("svc-config");
    expect(header(server.requests[1]!, "X-Actor-ID")).toBe("svc-call");
  });

  it("treats null and undefined slots as absent", async () => {
    const server = makeClient([tagPage(), tagPage()]);

    await server.client.tags.list(null, null);
    await server.client.tags.list(undefined, undefined);

    expect(query(server.requests[0]!)).toEqual({});
    expect(query(server.requests[1]!)).toEqual({});
  });

  it("does not count trailing undefined arguments as surplus", async () => {
    const server = makeClient([tagPage()]);
    const list = server.client.tags.list.bind(server.client.tags) as (
      ...args: unknown[]
    ) => Promise<unknown>;

    await list({}, {}, undefined, undefined);

    expect(server.requests).toHaveLength(1);
  });

  it("ignores keys whose value is undefined", async () => {
    const server = makeClient([tagPage()]);

    await server.client.tags.list({ slug: undefined }, { signal: undefined });

    expect(query(server.requests[0]!)).toEqual({});
  });

  it("accepts objects created in another realm", async () => {
    const server = makeClient([tagPage()]);
    const params = runInNewContext('({ applicationId: "app", limit: 5 })') as {
      applicationId: string;
      limit: number;
    };

    await server.client.tags.list(params);

    expect(query(server.requests[0]!)).toEqual({ application_id: "app", limit: "5" });
  });
});

describe("params mapped to the wire", () => {
  it("sends includeGlobal and applicationId on a v2 read", async () => {
    const server = makeClient([tagPage(), vocabulary()], { apiVersion: "v2" });

    await server.client.tags.list({ includeGlobal: true, applicationId: "app" });
    await server.client.vocabularies.get("voc_1", { includeGlobal: false });

    expect(query(server.requests[0]!)).toEqual({ include_global: "true", application_id: "app" });
    expect(query(server.requests[1]!)).toEqual({ include_global: "false" });
  });

  it("sends a delete's applicationId as a query parameter", async () => {
    const server = makeClient([deleted(), replay(fixture("v2/vocabularies/delete"))], {
      apiVersion: "v2",
    });

    await server.client.tags.delete(
      "tag_1",
      { applicationId: "app" },
      { namespace: { type: "merchant", id: "store-42" } },
    );
    await server.client.vocabularies.delete("voc_1", { applicationId: "app" });

    expect(server.requests[0]?.method).toBe("DELETE");
    expect(query(server.requests[0]!)).toEqual({ application_id: "app" });
    expect(server.requests[0]?.body).toBeUndefined();
    expect(query(server.requests[1]!)).toEqual({ application_id: "app" });
  });

  it("sends the vocabulary list's query and slug as q and slug", async () => {
    const server = makeClient([replay(fixture("v2/vocabularies/list"))]);

    await server.client.vocabularies.list({ query: "colour", slug: "colors", includeShared: true });

    expect(query(server.requests[0]!)).toEqual({
      q: "colour",
      slug: "colors",
      include_shared: "true",
    });
  });

  it("sends an empty update as an empty JSON object and null as null", async () => {
    const server = makeClient([
      replay(fixture("v2/tags/update-nothing")),
      replay(fixture("v2/tags/update-clear")),
    ]);

    await server.client.tags.update("tag_1", {});
    await server.client.tags.update("tag_1", { description: null });

    expect(server.requests[0]?.body).toBe("{}");
    expect(jsonBody(server.requests[1]!)).toEqual({ description: null });
  });

  it("sends an update's applicationId as the scoping query parameter, not in the body", async () => {
    const server = makeClient([
      replay(fixture("v2/tags/update")),
      replay(fixture("v2/vocabularies/update")),
    ]);

    await server.client.tags.update("tag_1", { applicationId: "app", name: "N" });
    await server.client.vocabularies.update("voc_1", { applicationId: "app", name: "N" });

    for (const request of server.requests) {
      expect(query(request)).toEqual({ application_id: "app" });
      expect(jsonBody(request)).toEqual({ name: "N" });
    }
  });

  it("sends a create's applicationId in the body", async () => {
    const server = makeClient([
      replay(fixture("v2/tags/create")),
      replay(fixture("v2/vocabularies/create")),
    ]);

    await server.client.tags.create({ applicationId: "app", name: "N", slug: "n", type: "t" });
    await server.client.vocabularies.create({ applicationId: "app", name: "N", slug: "n" });

    for (const request of server.requests) {
      expect(query(request)).toEqual({});
      expect(jsonBody(request).application_id).toBe("app");
    }
  });
});

describe("the operation table", () => {
  const client = new Octonomy({ baseUrl: "https://octonomy.test", token: "t", tenantId: "acme" });

  it("names each operation once", () => {
    const names = OPERATIONS.map((op) => op.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(OPERATIONS.map((op) => [op.name, op] as const))(
    "%s is a method on the client with its declared path segments",
    (name, op) => {
      const [service, method] = name.split(".") as [string, string];
      const target = (client as unknown as Record<string, Record<string, unknown>>)[service];
      expect(typeof target?.[method]).toBe("function");
      expect(op.path.match(/\{(\w+)\}/g)?.map((s) => s.slice(1, -1)) ?? []).toEqual([
        ...op.segments,
      ]);
    },
  );
});
