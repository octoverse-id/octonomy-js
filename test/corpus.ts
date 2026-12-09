import { readFileSync } from "node:fs";

// The only sources of a 2xx reply in a test (ENG-24, ENG-47). A success body a
// test author writes by hand agrees with its author instead of with the server;
// that is how octonomy-js#49 shipped. So the fake fetch answers a 2xx only with
// a Reply built here, from a captured fixture, a behavior vector, a fixture
// with one recorded change, or a named shape no conforming server can send.

/** A request/response pair captured from a real server (test/fixtures/README.md). */
export interface Fixture {
  /**
   * Its name: the path under test/fixtures/ without `.json` (`v2/tags/get`),
   * or `js/` and the path under test/fixtures-js/ (`js/v2/errors/scope-immutable`).
   */
  name: string;
  request: {
    method: string;
    path: string;
    query: Record<string, string>;
    /**
     * The capture credential: `wildcard`, `read` (a `tags:read`-only token)
     * or `none` for health.
     */
    credential: string;
    /** The headers the capture sent besides auth: tenant and namespace pair. */
    headers: Record<string, string>;
    body: unknown;
  };
  response: {
    status: number;
    headers: Record<string, string>;
    /** The decoded JSON, the text of a body that is not JSON, or null for none. */
    body: unknown;
  };
}

declare const sourced: unique symbol;

/**
 * A reply the fake fetch may answer with. Only the functions below make one,
 * and the fake fetch checks each 2xx against the set they fill.
 */
export interface Reply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  /** The body text as sent, or null for no body. */
  readonly text: string | null;
  /** Where the reply came from, for failure messages. */
  readonly source: string;
  readonly [sourced]: true;
}

const REPLIES = new WeakSet<object>();

function reply(
  source: string,
  status: number,
  headers: Record<string, string>,
  text: string | null,
): Reply {
  const made = Object.freeze({ status, headers: Object.freeze({ ...headers }), text, source });
  REPLIES.add(made);
  return made as unknown as Reply;
}

/** True for a Reply built by this module. */
export function isSourced(value: unknown): value is Reply {
  return typeof value === "object" && value !== null && REPLIES.has(value);
}

/**
 * Load a captured fixture by name: `fixture("v2/tags/get")` from octonomy-php's
 * vendored corpus, `fixture("js/v2/errors/scope-immutable")` from the
 * extension this repository captures itself (make fixtures).
 */
export function fixture(name: string): Fixture {
  const path = name.startsWith("js/") ? `fixtures-js/${name.slice(3)}` : `fixtures/${name}`;
  const file = new URL(`./${path}.json`, import.meta.url);
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Omit<Fixture, "name">;
  return { name, ...parsed };
}

/**
 * Replay a fixture's response as the text the server sent (no body for a 204),
 * so the SDK decodes it as it would off the wire: a JSON body as its JSON text,
 * any other (the unknown-route 404's HTML page) as recorded.
 */
export function replay(captured: Fixture): Reply {
  const { status, headers, body } = captured.response;
  const json = (headers["Content-Type"] ?? "").startsWith("application/json");
  const text =
    body === null ? null : !json && typeof body === "string" ? body : JSON.stringify(body);
  return reply(`fixture ${captured.name}`, status, headers, text);
}

interface ResponseVector {
  name: string;
  status: number;
  body: string;
  nest?: unknown;
  pad_to_bytes?: unknown;
}

let vectors: ResponseVector[] | null = null;

/**
 * The body and status of one of octonomy-go's sha-pinned behavior vectors
 * (test/vectors/behavior_vectors.json), by name. Vectors whose body is built
 * (`nest`, `pad_to_bytes`) are for the vector runner, not this.
 */
export function vector(name: string): Reply {
  if (vectors === null) {
    const file = new URL("./vectors/behavior_vectors.json", import.meta.url);
    vectors = (JSON.parse(readFileSync(file, "utf8")) as { response: ResponseVector[] }).response;
  }
  const found = vectors.find((candidate) => candidate.name === name);
  if (found === undefined) {
    throw new Error(`no response vector named "${name}"`);
  }
  if (found.nest !== undefined || found.pad_to_bytes !== undefined) {
    throw new Error(`vector "${name}" builds its body; run it through the vector runner`);
  }
  return reply(
    `vector ${name}`,
    found.status,
    { "Content-Type": "application/json" },
    found.body === "" ? null : found.body,
  );
}

/** One change to a fixture's response body, at a path of keys and indexes. */
export type Mutation =
  | { path: ReadonlyArray<string | number>; drop: true }
  | { path: ReadonlyArray<string | number>; set: unknown };

/** Describe a mutation for a test name: `data.parent_id dropped`. */
export function describeMutation(mutation: Mutation): string {
  const at = mutation.path
    .map((key, index) => (typeof key === "number" ? `[${key}]` : index === 0 ? key : `.${key}`))
    .join("");
  return "drop" in mutation ? `${at} dropped` : `${at} set to ${JSON.stringify(mutation.set)}`;
}

/**
 * A fixture's response with one recorded change (ENG-12's decoder mutations):
 * a declared field dropped or given another type, or an unknown field added.
 */
export function mutated(captured: Fixture, mutation: Mutation): Reply {
  const body = structuredClone(captured.response.body);
  const keys = mutation.path;
  let target: unknown = body;
  for (const key of keys.slice(0, -1)) {
    target = (target as Record<string | number, unknown>)[key];
  }
  const last = keys.at(-1);
  if (typeof target !== "object" || target === null || last === undefined) {
    throw new Error(`no ${describeMutation(mutation)} in ${captured.name}`);
  }
  const holder = target as Record<string | number, unknown>;
  if ("drop" in mutation) {
    if (!(last in holder)) {
      throw new Error(`nothing to drop at ${describeMutation(mutation)} in ${captured.name}`);
    }
    delete holder[last];
  } else {
    holder[last] = mutation.set;
  }
  const { status, headers } = captured.response;
  return reply(
    `fixture ${captured.name} with ${describeMutation(mutation)}`,
    status,
    headers,
    JSON.stringify(body),
  );
}

/**
 * A response no conforming Octonomy server sends (a missing envelope, an HTML
 * page from a proxy), named for what it stands for. A string body is sent as
 * is; anything else as its JSON text; null sends no body.
 */
export function malformed(
  label: string,
  response: { status: number; body: unknown; headers?: Record<string, string> },
): Reply {
  const text =
    response.body === null
      ? null
      : typeof response.body === "string"
        ? response.body
        : JSON.stringify(response.body);
  return reply(`malformed: ${label}`, response.status, response.headers ?? {}, text);
}

/** The vendored-file manifest (test/vendored.json). */
export interface VendoredFile {
  repository: string;
  commit: string;
  path: string;
  sha256: string;
}

export function vendored(): {
  server: { version: string; tag: string; image: string };
  files: Record<string, VendoredFile>;
} {
  const file = new URL("./vendored.json", import.meta.url);
  return JSON.parse(readFileSync(file, "utf8"));
}

/** The manifest of the JS-owned extension (test/fixtures-js/manifest.json). */
export function captured(): {
  server: { version: string; image: string };
  generator: string;
  /** Each fixture's path under test/fixtures-js/, to `sha256:<hex>`. */
  fixtures: Record<string, string>;
} {
  const file = new URL("./fixtures-js/manifest.json", import.meta.url);
  return JSON.parse(readFileSync(file, "utf8"));
}
