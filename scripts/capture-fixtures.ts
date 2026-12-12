/**
 * Capture the JS-owned fixture extension (test/fixtures-js/) from a real
 * Octonomy: the exchanges octonomy-php's vendored corpus (test/fixtures/) does
 * not hold, which the unit tests replay (CEO-SR16, ENG-47).
 *
 * Run it through `make fixtures`, which boots a fresh harness of its own, loads
 * its env file, runs this and removes the harness. It talks to the server with
 * raw `fetch`, never the SDK: a fixture records what the server sends, so it
 * must not depend on the code it is used to test.
 *
 * It WRITES (a tag, to provoke scope_immutable), so it runs against a harness
 * that is removed afterwards, never the integration harness.
 *
 * NORMALIZATION, as octonomy-php's scripts/capture-fixtures.php does it, so a
 * refresh shows only what the server changed:
 *   - each UUID becomes 00000000-0000-4000-8000-<n>, numbered by first appearance
 *   - each request id (req_<32 hex>) becomes req_<n>, numbered the same way
 *   - each ISO 8601 timestamp becomes 2026-01-01T00:00:00 plus <rank> seconds,
 *     ranked chronologically, keeping its fraction length and zone suffix
 *   - the harness base URL becomes http://127.0.0.1:8000
 * Everything else, key order and null-versus-absent included, is what the
 * server sent. A body that is not JSON (the unknown-route 404 is Django's HTML
 * page) is recorded as its text.
 *
 * Exit 0 on success, 1 when the capture failed, 3 when the server answered but
 * not as a conforming one would (the contract moved), 2 on bad usage.
 */

import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

class CaptureFailed extends Error {
  readonly exitCode: number = 1;
}

/** The server answered, but not as a conforming one would. */
class ContractMoved extends CaptureFailed {
  override readonly exitCode = 3;
}

/**
 * The identity fixtures must be captured with: another tenant or application
 * name would be a diff on every line that says nothing about the server.
 */
const IDENTITY: Record<string, string> = {
  OCTONOMY_TEST_TENANT_ID: "harness-tenant",
  OCTONOMY_TEST_APPLICATION_ID: "harness-app",
  OCTONOMY_TEST_NAMESPACE_TYPE: "merchant",
};
const SECRETS = [
  "OCTONOMY_TEST_TOKEN",
  "OCTONOMY_TEST_NAMESPACE_A_TOKEN",
  "OCTONOMY_TEST_NAMESPACE_B_TOKEN",
  "OCTONOMY_TEST_READ_TOKEN",
];
const CANONICAL_BASE_URL = "http://127.0.0.1:8000";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const UUID_STAND_IN_PREFIX = "00000000-0000-4000-8000-";
const REQUEST_ID = /req_[0-9a-f]{32}/g;
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const TIMESTAMP_BASE = Date.UTC(2026, 0, 1);
const KEPT_HEADERS = ["Content-Type", "X-Request-ID"];
const OUTPUT = resolve(import.meta.dirname, "../test/fixtures-js");

/** The token values, set once the environment is read, so no message can quote one. */
let secretValues: string[] = [];

/** At most 500 characters of a body for a failure message, with every token replaced. */
function snippet(raw: string): string {
  let text = raw;
  for (const secret of secretValues) {
    text = text.split(secret).join("[token]");
  }
  return text.slice(0, 500);
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
// "read" is the harness's tags:read-only token, for a scope the server refuses.
type Credential = "wildcard" | "read" | "none";

interface Exchange {
  name: string;
  request: {
    method: string;
    path: string;
    query: Record<string, string>;
    credential: Credential;
    headers: Record<string, string>;
    body: Json;
  };
  response: { status: number; headers: Record<string, string>; body: Json };
}

interface Call {
  /** The fixture name, e.g. `v2/errors/scope-immutable`; null records nothing. */
  name: string | null;
  expect: number;
  method: string;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: Json;
  credential?: Credential;
}

class Capture {
  readonly exchanges: Exchange[] = [];

  constructor(readonly env: Record<string, string>) {}

  /** Send one request; record it under `name` unless that is null; return the decoded body. */
  async call(call: Call): Promise<Json> {
    const credential = call.credential ?? "wildcard";
    const query = call.query ?? {};
    const headers: Record<string, string> = {
      "X-Tenant-ID": this.need("OCTONOMY_TEST_TENANT_ID"),
      ...call.headers,
    };
    const sent: Record<string, string> = { ...headers };
    if (credential === "wildcard") {
      sent.Authorization = `Bearer ${this.need("OCTONOMY_TEST_TOKEN")}`;
    } else if (credential === "read") {
      sent.Authorization = `Bearer ${this.need("OCTONOMY_TEST_READ_TOKEN")}`;
    }
    const json = call.body === undefined ? null : JSON.stringify(call.body);
    if (json !== null) {
      sent["Content-Type"] = "application/json";
    }
    const search = new URLSearchParams(query).toString();
    const url = `${this.baseUrl()}${call.path}${search === "" ? "" : `?${search}`}`;
    const label = `${call.method} ${call.path}${call.name === null ? "" : ` (${call.name})`}`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: call.method,
        headers: sent,
        body: json,
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new CaptureFailed(`${label} got no answer: ${(error as Error).name}`);
    }
    const raw = await response.text();
    if (response.status >= 500 && call.expect < 500) {
      // The server failing to answer is the environment, as the harness counts it.
      throw new CaptureFailed(
        `${label} returned HTTP ${response.status}, want ${call.expect}: ${snippet(raw)}`,
      );
    }
    if (response.status !== call.expect) {
      throw new ContractMoved(
        `${label} returned HTTP ${response.status}, want ${call.expect}: ${snippet(raw)}`,
      );
    }
    const body = decode(raw, response.headers.get("content-type") ?? "", label);

    if (call.name !== null) {
      const kept: Record<string, string> = {};
      for (const header of KEPT_HEADERS) {
        const value = response.headers.get(header);
        if (value !== null) {
          kept[header] = value;
        }
      }
      this.exchanges.push({
        name: call.name,
        // Which token sent it, never the token itself.
        request: {
          method: call.method,
          path: call.path,
          query,
          credential,
          headers,
          body: call.body ?? null,
        },
        response: { status: response.status, headers: kept, body },
      });
    }
    return body;
  }

  need(name: string): string {
    const value = this.env[name];
    if (value === undefined || value === "") {
      throw new CaptureFailed(`${name} is not set: run this through make fixtures`);
    }
    return value;
  }

  baseUrl(): string {
    return this.need("OCTONOMY_TEST_BASE_URL").replace(/\/+$/, "");
  }
}

/**
 * A body as JSON when the server says it is, as its text otherwise, null when
 * empty. JSON numbers decode to doubles, so an integer past 2^53 would be
 * recorded rounded: refused rather than written wrong.
 */
function decode(raw: string, contentType: string, label: string): Json {
  if (raw === "") {
    return null;
  }
  if (!contentType.startsWith("application/json")) {
    return raw;
  }
  let body: Json;
  try {
    body = JSON.parse(raw) as Json;
  } catch {
    throw new ContractMoved(`${label} answered ${contentType} that is not JSON: ${snippet(raw)}`);
  }
  if (body === null) {
    throw new ContractMoved(
      `${label} answered a body of JSON null, which a fixture could not tell from no body`,
    );
  }
  visit(body, (value) => {
    if (typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)) {
      throw new ContractMoved(
        `${label} answered an integer past 2^53, which JSON.parse would round: ${snippet(raw)}`,
      );
    }
  });
  return body;
}

/** Call `fn` on every leaf, depth first in key order. */
function visit(value: Json, fn: (leaf: Json) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) visit(item, fn);
  } else if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) visit(item, fn);
  } else {
    fn(value);
  }
}

function mapStrings(value: Json, fn: (text: string) => string): Json {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, fn));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, mapStrings(item, fn)]),
    );
  }
  return value;
}

/** A UTC timestamp as a sortable instant with microseconds; any other zone is refused. */
function instant(timestamp: string, parts: RegExpExecArray): string {
  const zone = parts[3];
  if (zone !== "Z" && zone !== "+00:00") {
    throw new ContractMoved(`timestamp ${timestamp} is not UTC`);
  }
  const seconds = parts[1] ?? "";
  if (
    Number.isNaN(Date.parse(`${seconds}Z`)) ||
    new Date(`${seconds}Z`).toISOString().slice(0, 19) !== seconds
  ) {
    throw new ContractMoved(`timestamp ${timestamp} is not a date`);
  }
  return `${seconds}.${(parts[2] ?? ".").slice(1).padEnd(6, "0")}`;
}

/** Replace the volatile values described in the file header. */
function normalize(exchanges: Exchange[], baseUrl: string): Exchange[] {
  const uuids = new Map<string, string>();
  const requestIds = new Map<string, string>();
  const instants = new Set<string>();
  for (const exchange of exchanges) {
    visit([exchange.request, exchange.response] as unknown as Json, (leaf) => {
      if (typeof leaf !== "string") return;
      const parts = TIMESTAMP.exec(leaf);
      if (parts !== null) {
        instants.add(instant(leaf, parts));
        return;
      }
      for (const uuid of leaf.match(UUID) ?? []) {
        if (!uuid.startsWith(UUID_STAND_IN_PREFIX) && !uuids.has(uuid)) {
          uuids.set(
            uuid,
            `${UUID_STAND_IN_PREFIX}${(uuids.size + 1).toString(16).padStart(12, "0")}`,
          );
        }
      }
      for (const id of leaf.match(REQUEST_ID) ?? []) {
        if (!requestIds.has(id)) {
          requestIds.set(id, `req_${(requestIds.size + 1).toString(16).padStart(32, "0")}`);
        }
      }
    });
  }
  // Ranked chronologically, not by first appearance, so created_at <= updated_at survives.
  const rank = new Map([...instants].sort().map((value, index) => [value, index]));
  const replace = (text: string): string => {
    const parts = TIMESTAMP.exec(text);
    if (parts !== null) {
      const at = TIMESTAMP_BASE + (rank.get(instant(text, parts)) ?? 0) * 1000;
      const fraction = parts[2] === undefined ? "" : `.${"0".repeat(parts[2].length - 1)}`;
      return `${new Date(at).toISOString().slice(0, 19)}${fraction}${parts[3]}`;
    }
    let out = text.replace(UUID, (uuid) => uuids.get(uuid) ?? uuid);
    out = out.replace(REQUEST_ID, (id) => requestIds.get(id) ?? id);
    return out.split(baseUrl).join(CANONICAL_BASE_URL);
  };
  return exchanges.map((exchange) => ({
    name: exchange.name,
    request: mapStrings(
      exchange.request as unknown as Json,
      replace,
    ) as unknown as Exchange["request"],
    response: mapStrings(
      exchange.response as unknown as Json,
      replace,
    ) as unknown as Exchange["response"],
  }));
}

/** The exchanges this extension holds. Each names the gap in the vendored corpus it fills. */
async function capture(c: Capture): Promise<void> {
  const app = c.need("OCTONOMY_TEST_APPLICATION_ID");
  const namespaceType = c.need("OCTONOMY_TEST_NAMESPACE_TYPE");

  // namespace_invalid: a namespace type without its id (octonomy/core/errors.py, NamespaceHeaderError).
  await c.call({
    name: "v2/errors/namespace-invalid",
    expect: 400,
    method: "GET",
    path: "/api/v2/tags",
    query: { application_id: app },
    headers: { "X-Namespace-Type": namespaceType },
  });

  // scope_immutable: a PATCH that moves a row to another application
  // (octonomy/core/selectors.py, guard_scope_immutable). The SDK sends
  // applicationId on an update as the query selector, never in the body, so
  // only a raw request provokes it; the fixture is for the code's mapping.
  const created = (await c.call({
    name: null,
    expect: 201,
    method: "POST",
    path: "/api/v2/tags",
    body: { name: "Scope Probe", slug: "js-capture-scope-probe", type: "label" },
  })) as { data?: { id?: unknown } } | null;
  const id = created?.data?.id;
  if (typeof id !== "string") {
    throw new ContractMoved("POST /api/v2/tags answered 201 without data.id");
  }
  await c.call({
    name: "v2/errors/scope-immutable",
    expect: 409,
    method: "PATCH",
    path: `/api/v2/tags/${id}`,
    body: { application_id: app },
  });

  // The unknown-route 404: Django's default page, no envelope, since 3.2.2 has
  // no handler404. A 1.x server answers a v2 client's every request with this
  // page; no 1.x image is published, so it is captured from 3.2.2 (ENG-51).
  await c.call({
    name: "v2/errors/unknown-route",
    expect: 404,
    method: "GET",
    path: "/api/v2/no-such-route",
  });

  // tags.resolve's two documented failures (octonomy/tags/alias_services.py,
  // resolve_tag_reference). A slug that matches nothing is a validation_error
  // on `slug`, not a 404.
  await c.call({
    name: "v2/tag-resolution/no-match",
    expect: 400,
    method: "GET",
    path: "/api/v2/tag-resolution",
    query: { slug: "js-capture-no-such-slug" },
  });
  // A slug naming tags of two types in one scope is a validation_error on
  // `type`. The corpus's global "red" is a color; a "red" label joins it. (The
  // application-axis tie, ambiguous_resolution, is unreachable over HTTP on
  // 3.2.2: without an application_id only shared rows are searched.)
  await c.call({
    name: null,
    expect: 201,
    method: "POST",
    path: "/api/v2/tags",
    body: { name: "Red", slug: "red", type: "label" },
  });
  await c.call({
    name: "v2/tag-resolution/type-ambiguous",
    expect: 400,
    method: "GET",
    path: "/api/v2/tag-resolution",
    query: { slug: "red" },
  });

  // assignments.remove of an assignment that does not exist answers 204, as
  // for one that does (octonomy/assignments/services.py, remove_tag_assignment),
  // so remove() cannot say whether it deleted anything (ENG-32). The scope
  // probe is a shared, active tag nothing is assigned to.
  const resource = { application_id: app, resource_type: "product" };
  await c.call({
    name: "v2/tag-assignments/remove-missing",
    expect: 204,
    method: "DELETE",
    path: "/api/v2/tag-assignments",
    body: { ...resource, tag_id: id, resource_id: "js-capture-unassigned" },
  });
  // bulkAssign is all or nothing: one unknown tag id fails the call and
  // assigns nothing, the known tag included (get_assignable_tags).
  await c.call({
    name: "v2/tag-assignments/bulk-assign-unknown-tag",
    expect: 400,
    method: "POST",
    path: "/api/v2/tag-assignments/bulk-assign",
    body: { ...resource, resource_id: "js-capture-bulk", tag_ids: [id, randomUUID()] },
  });

  // resources.replaceTags naming no tags removes every tag the resource has in
  // the application and the request's namespace (replace_resource_tags). The
  // probe tag is assigned first, so the capture shows one removal.
  await c.call({
    name: null,
    expect: 201,
    method: "POST",
    path: "/api/v2/tag-assignments",
    body: { ...resource, tag_id: id, resource_id: "js-capture-replace" },
  });
  await c.call({
    name: "v2/resources/replace-empty",
    expect: 200,
    method: "POST",
    path: "/api/v2/resources/product/js-capture-replace/tags",
    body: { application_id: app, tag_ids: [] },
  });

  // A token without audit:read: the audit routes refuse it, while its tag
  // reads keep working.
  await c.call({
    name: "v2/audit-logs/forbidden",
    expect: 403,
    method: "GET",
    path: "/api/v2/audit-logs",
    credential: "read",
  });

  // A tag_id that is not a UUID: the filter hits a UUID column unchecked,
  // and the server answers 500 rather than an empty page.
  await c.call({
    name: "v2/audit-logs/invalid-uuid-filter",
    expect: 500,
    method: "GET",
    path: "/api/v2/audit-logs",
    query: { tag_id: "red" },
  });
}

function write(c: Capture): number {
  const exchanges = normalize(c.exchanges, c.baseUrl());
  const encoded = new Map<string, string>();
  for (const { name, request, response } of exchanges) {
    const file = `${name}.json`;
    if (encoded.has(file)) {
      throw new CaptureFailed(`two exchanges are both named ${name}`);
    }
    encoded.set(file, `${JSON.stringify({ request, response }, null, 4)}\n`);
  }
  // A server that echoed a token back would put it in a body; refuse rather
  // than commit a credential. The message names only the variable.
  for (const [file, contents] of encoded) {
    for (const secret of SECRETS) {
      const value = c.env[secret];
      if (value !== undefined && value !== "" && contents.includes(value)) {
        throw new ContractMoved(`${file} contains the value of ${secret}; nothing was written`);
      }
    }
  }
  const image = c.need("OCTONOMY_TEST_SERVER_IMAGE");
  const files = [...encoded.keys()].sort();
  const manifest = {
    $comment:
      "Generated by make fixtures (scripts/capture-fixtures.ts); never edit by hand. test/corpus.test.ts checks each sha256 and the file set.",
    server: { version: /:(\d+\.\d+\.\d+)@/.exec(image)?.[1] ?? "", image },
    generator: "scripts/capture-fixtures.ts",
    fixtures: Object.fromEntries(
      files.map((file) => [
        file,
        `sha256:${createHash("sha256")
          .update(encoded.get(file) ?? "")
          .digest("hex")}`,
      ]),
    ),
  };

  // Build the new extension beside the old, then swap, so it is never part one
  // capture and part another. An interrupt between the two renames leaves the
  // old one at .previous, which the next run puts back first.
  const staging = `${OUTPUT}.staging`;
  const previous = `${OUTPUT}.previous`;
  if (existsSync(previous)) {
    if (existsSync(OUTPUT)) rmSync(previous, { recursive: true });
    else renameSync(previous, OUTPUT);
  }
  rmSync(staging, { recursive: true, force: true });
  for (const [file, contents] of [
    ...encoded,
    ["manifest.json", `${JSON.stringify(manifest, null, 4)}\n`] as const,
  ]) {
    const path = join(staging, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  }
  if (existsSync(OUTPUT)) renameSync(OUTPUT, previous);
  renameSync(staging, OUTPUT);
  rmSync(previous, { recursive: true, force: true });
  process.stderr.write(
    `capture-fixtures: wrote ${encoded.size} fixtures from ${image} to ${OUTPUT}\n`,
  );
  return 0;
}

async function main(): Promise<number> {
  if (process.argv.length > 2) {
    process.stderr.write(
      "usage: make fixtures (runs scripts/capture-fixtures.ts against a fresh harness)\n",
    );
    return 2;
  }
  const env = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] =>
      entry[0].startsWith("OCTONOMY_TEST_"),
    ),
  );
  for (const [name, want] of Object.entries(IDENTITY)) {
    if (env[name] !== want) {
      throw new CaptureFailed(
        `${name} is ${JSON.stringify(env[name] ?? "")}, want ${JSON.stringify(want)}: fixtures are captured with the harness defaults`,
      );
    }
  }
  secretValues = SECRETS.map((name) => env[name] ?? "").filter((value) => value !== "");
  const c = new Capture(env);
  await capture(c);
  return write(c);
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(
      `capture-fixtures: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = error instanceof CaptureFailed ? error.exitCode : 1;
  },
);
