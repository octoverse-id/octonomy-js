/**
 * The operation table. Every SDK method is one entry: its HTTP method, path
 * template, positional path segments, the params keys it declares (with their
 * wire names), success statuses and idempotency. The public methods stay
 * hand-written and typed, and each delegates to its entry through `Caller`,
 * which runs every pre-send check from the entry alone. The key sets, the
 * docs and the coverage tests read this table, so no list is kept in sync by
 * hand.
 *
 * Each entry lives beside its service in `src/resources/<name>.ts`;
 * `src/operations.ts` aggregates them into `OPERATIONS`.
 *
 * @internal
 */

import type { Raw } from "./decode";
import { refusalDocsUrl, walkInterruptedFor } from "./error-table";
import { OctonomyUsageError, type UsageErrorReason } from "./errors";
import {
  encodeJson,
  headerValueDefect,
  isAbortSignal,
  isPlainObject,
  namespaceDefect,
  pathSegmentDefect,
  typeOf,
} from "./guards";
import type { HealthStatus } from "./health";
import { MAX_PAGE_SIZE, type Page, walkPages } from "./pagination";
import { type Namespace, REQUEST_OPTION_KEYS, type RequestOptions } from "./request";
import type { PreparedRequest, Transport } from "./transport";

/** The API surface a client targets. */
export type ApiVersion = "v1" | "v2";

/**
 * Where an operation's path is rooted: `"api"` under `/api/{v}/`, `"server"`
 * at the server root, where the unversioned health probes live.
 */
export type Base = "api" | "server";

export type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE";

/** Where one params key goes on the wire, and under which name. */
export interface Field {
  readonly in: "query" | "body";
  readonly wire: string;
}

/** A params key sent as a query parameter. */
export function query(wire: string): Field {
  return { in: "query", wire };
}

/** A params key sent as a JSON body field. */
export function body(wire: string): Field {
  return { in: "body", wire };
}

/**
 * Exactly one Field per key of a params interface: an interface key missing
 * here, or a key here the interface lacks, fails to compile.
 */
export type Fields<P> = { readonly [K in keyof Required<P>]: Field };

/**
 * Decodes one JSON object from a response into a model, reading each declared
 * field strictly through `raw`.
 */
export type Decode<T> = (raw: Raw) => T;

/** What a single-resource decoder learns of its response besides the body. */
export interface ResponseFacts {
  /** The 2xx status: one of the operation's success statuses. */
  readonly status: number;
}

/**
 * Decodes the resource under `{data}`, given its response's facts too: an
 * operation with two success statuses reads which one it got, as
 * `assignments.create` does to report whether it made the assignment (201)
 * or found it (200) (ENG-25). Any `Decode<T>` fits.
 */
export type DecodeOne<T> = (raw: Raw, response: ResponseFacts) => T;

/** How an operation reads its 2xx. */
export type Reader<R> = (transport: Transport, request: PreparedRequest) => Promise<R>;

/** A single resource under `{data}`. */
export function one<T>(decode: DecodeOne<T>): Reader<T> {
  return (transport, request) => transport.one(request, decode);
}

/** A list under `{data, pagination}`. */
export function many<T>(decode: Decode<T>): Reader<Page<T>> {
  return (transport, request) => transport.many(request, decode);
}

/**
 * A page of a walk: a list under `{data, pagination}` that must be at the
 * offset the request asked for (CEO-SR17).
 */
export function pages<T>(decode: Decode<T>): Reader<Page<T>> {
  return (transport, request) => transport.many(request, decode, true);
}

/** A 204 No Content. */
export const none: Reader<void> = (transport, request) => transport.none(request);

/** A health probe's bare `{status}`, the one body without an envelope. */
export const probe: Reader<HealthStatus> = (transport, request) => transport.probe(request);

/** One SDK operation. `R` is what the method resolves to. */
export interface Operation<R> {
  /** The public method, e.g. `"tags.get"`. */
  readonly name: string;
  readonly method: HttpMethod;
  /** Where `path` is rooted; `"api"` for every operation but the health probes. */
  readonly base: Base;
  /** The path under its base, with `{segment}` placeholders, e.g. `"tags/{id}"`. */
  readonly path: string;
  /** The positional path arguments, in path order. */
  readonly segments: readonly string[];
  /** The params object's keys and wire names, or null when the method has no params slot. */
  readonly fields: Readonly<Record<string, Field>> | null;
  /** True when the params object must be given (a create, an update). */
  readonly paramsRequired: boolean;
  /** The statuses that count as success. */
  readonly success: readonly number[];
  /**
   * True when resending the request unchanged is safe, which sets whether an
   * error is `retryable`. A read is. A write is not: its first attempt may
   * have been applied, and a resend after an unknown outcome can overwrite or
   * undo what another writer did in between. The plan's one exception (ENG-4)
   * is decided per call by a predicate on the params: `assignments.create`
   * naming `tagId`, which the server runs as a get-or-create, so a resend
   * finds the assignment the first attempt made rather than making another.
   * A create by alias is not idempotent, since the alias may be re-pointed
   * between the attempts (ENG-40).
   */
  readonly idempotent: boolean | ((params: Readonly<Record<string, unknown>>) => boolean);
  /**
   * For a write, the call that shows whether it was applied, with `{segment}`
   * placeholders (e.g. `tags.get({id})`); null for a read. Error messages name
   * it when a write's side effects are unknown.
   */
  readonly reread: string | null;
  /** The request options the method takes; every other key is refused. */
  readonly options: ReadonlySet<string>;
  readonly read: Reader<R>;
}

/** Declare an operation whose params object has the interface P. */
export function operation<P, R>(spec: {
  name: string;
  method: HttpMethod;
  base?: Base;
  path: string;
  segments?: readonly string[];
  /** Null exactly when the method has no params slot (P is undefined), as for the health probes. */
  fields: [P] extends [undefined] ? null : Fields<P>;
  paramsRequired?: boolean;
  success: readonly number[];
  idempotent: boolean | ((params: Partial<P>) => boolean);
  reread: string | null;
  /** Defaults to every request option; the health probes take only `signal`. */
  options?: readonly (keyof RequestOptions)[];
  read: Reader<R>;
}): Operation<R> {
  return {
    name: spec.name,
    method: spec.method,
    base: spec.base ?? "api",
    path: spec.path,
    segments: spec.segments ?? [],
    fields: spec.fields as Readonly<Record<string, Field>> | null,
    paramsRequired: spec.paramsRequired ?? false,
    success: spec.success,
    // The predicate reads only declared keys; a params object with any other
    // key is refused before the request is sent, so the cast cannot mislead.
    idempotent: spec.idempotent as Operation<R>["idempotent"],
    reread: spec.reread,
    options: spec.options === undefined ? REQUEST_OPTION_KEYS : new Set(spec.options),
    read: spec.read,
  };
}

/** Ordinal for an argument position, 1-based, e.g. "argument 3". */
function argument(position: number): string {
  return `argument ${position + 1}`;
}

/** The method's call shape, e.g. `tags.delete(id, params?, options?)`. */
export function signatureOf(op: Operation<unknown>): string {
  const parts = [...op.segments];
  if (op.fields !== null) {
    parts.push(op.paramsRequired ? "params" : "params?");
  }
  parts.push("options?");
  return `${op.name}(${parts.join(", ")})`;
}

function usage(
  op: Operation<unknown>,
  reason: UsageErrorReason,
  problem: string,
  fix: string,
): OctonomyUsageError {
  return new OctonomyUsageError(
    `[${reason}] ${op.name}: ${problem} Nothing was sent. Fix: ${fix}`,
    { reason, operation: op.name, fix, docsUrl: refusalDocsUrl("usage", reason) },
  );
}

function listKeys(keys: Iterable<string>): string {
  const sorted = [...keys].sort();
  return sorted.length === 0 ? "none" : sorted.map((key) => `\`${key}\``).join(", ");
}

/**
 * Runs operations for one client: it checks a call's arguments against the
 * operation's entry, builds the request and hands it to the transport.
 *
 * @internal
 */
export class Caller {
  readonly #transport: Transport;
  /** Null for the health client, whose operations are not under /api/{v}. */
  readonly #apiVersion: ApiVersion | null;

  constructor(transport: Transport, apiVersion: ApiVersion | null) {
    this.#transport = transport;
    this.#apiVersion = apiVersion;
  }

  /**
   * Check the call and send it. `declared` holds the method's named parameters
   * in order; `all` is its `arguments`, read only for surplus positions. Always
   * async, so a refusal arrives as a rejection like every other failure.
   */
  async call<R>(
    op: Operation<R>,
    declared: readonly unknown[],
    all: ArrayLike<unknown>,
  ): Promise<R> {
    const request = this.prepare(op, declared, all);
    return op.read(this.#transport, request);
  }

  /**
   * Start a walk over an entry whose params map `pageSize` to `limit` and
   * `startOffset` to `offset` (decision 6, ENG-53). The params and the
   * namespace are copied now, so changing them mid-walk has no effect; the
   * `signal` stays live. Nothing is checked or sent until the first `next()`,
   * which rejects with the OctonomyUsageError the call earns.
   */
  walk<T>(
    op: Operation<Page<T>>,
    declared: readonly unknown[],
    all: ArrayLike<unknown>,
  ): AsyncIterableIterator<T> {
    // A walk under a resource (tags.walkAliases) takes its path segments first.
    const segments = declared.slice(0, op.segments.length);
    const [params, options] = declared.slice(op.segments.length);
    return this.#walk(op, segments, copyParams(params), copyOptions(options), Array.from(all));
  }

  async *#walk<T>(
    op: Operation<Page<T>>,
    segments: readonly unknown[],
    params: unknown,
    options: unknown,
    all: readonly unknown[],
  ): AsyncGenerator<T, void, undefined> {
    this.prepare(op, [...segments, params, options], all);
    const filters = isPlainObject(params) ? params : {};
    const pageSize = walkCount(op, filters, "pageSize", 1) ?? MAX_PAGE_SIZE;
    const startOffset = walkCount(op, filters, "startOffset", 0) ?? 0;
    const signal = isPlainObject(options) && isAbortSignal(options.signal) ? options.signal : null;
    const request = (offset: number): PreparedRequest =>
      this.prepare(op, [...segments, { ...filters, pageSize, startOffset: offset }, options], all);
    yield* walkPages<T>({
      startOffset,
      page: (offset) => op.read(this.#transport, request(offset)),
      aborted: (offset) => (signal?.aborted ? this.#transport.abortedError(request(offset)) : null),
      interrupted: (offset, cause) => walkInterruptedFor(op.name, offset, cause),
    });
  }

  /** Check a call's arguments and build its request; throws OctonomyUsageError. */
  prepare(
    op: Operation<unknown>,
    args: readonly unknown[],
    all: ArrayLike<unknown>,
  ): PreparedRequest {
    const paramsAt = op.segments.length;
    const optionsAt = paramsAt + (op.fields === null ? 0 : 1);
    for (let i = optionsAt + 1; i < all.length; i++) {
      if (all[i] !== undefined) {
        throw usage(
          op,
          "surplus_argument",
          `${argument(i)} is surplus: the method takes ${signatureOf(op)}.`,
          op.fields === null
            ? `pass at most ${listKeys(op.options)} in the options object, the last argument.`
            : `pass request options (${listKeys(op.options)}) as the last argument and query or ` +
                "body inputs in the params object.",
        );
      }
    }

    const path = this.buildPath(op, args);
    const request: PreparedRequest = {
      operation: op.name,
      method: op.method,
      base: op.base,
      path,
      idempotent: idempotentFor(op, args[paramsAt]),
      success: op.success,
      reread: rereadFor(op, args),
      label:
        op.base === "server"
          ? `${op.method} /${path}`
          : `${op.method} /api/${this.#apiVersion}/${path}`,
      query: {},
      body: undefined,
      headers: {},
      signal: undefined,
    };
    if (op.fields !== null) {
      this.applyParams(op, op.fields, args[paramsAt], paramsAt, request);
    }
    this.applyOptions(op, args[optionsAt], optionsAt, request);
    return request;
  }

  /** Substitute each positional segment into the path, refusing dot segments. */
  private buildPath(op: Operation<unknown>, args: readonly unknown[]): string {
    let path = op.path;
    op.segments.forEach((name, i) => {
      const value = args[i];
      if (value === undefined || value === null) {
        throw usage(
          op,
          "missing_argument",
          `${argument(i)} (\`${name}\`) is missing: the method takes ${signatureOf(op)}.`,
          `pass the ${name} as ${argument(i)}.`,
        );
      }
      if (typeof value !== "string") {
        throw usage(
          op,
          "invalid_path_segment",
          `\`${name}\` is ${typeOf(value)}, not a string.`,
          `pass the ${name} as a string.`,
        );
      }
      const defect = pathSegmentDefect(name, value);
      if (defect !== null) {
        throw usage(op, "invalid_path_segment", defect.problem, defect.fix);
      }
      path = path.replace(`{${name}}`, encodeURIComponent(value));
    });
    return path;
  }

  private applyParams(
    op: Operation<unknown>,
    fields: Readonly<Record<string, Field>>,
    params: unknown,
    position: number,
    request: PreparedRequest,
  ): void {
    if (params === undefined || params === null) {
      if (op.paramsRequired) {
        throw usage(
          op,
          "missing_argument",
          `${argument(position)} (\`params\`) is missing: the method takes ${signatureOf(op)}.`,
          `pass the params object as ${argument(position)}.`,
        );
      }
      return;
    }
    if (!isPlainObject(params)) {
      throw usage(
        op,
        "invalid_slot",
        `${argument(position)} (\`params\`) is ${typeOf(params)}, not a plain object.`,
        "pass an object literal, or undefined.",
      );
    }
    const bodyFields: Record<string, unknown> = {};
    let hasBody = false;
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) {
        continue;
      }
      const field = Object.hasOwn(fields, key) ? fields[key] : undefined;
      if (field === undefined) {
        if (REQUEST_OPTION_KEYS.has(key)) {
          throw usage(
            op,
            "request_option_in_params",
            `\`${key}\` is a request option, but it is in the params object (${argument(position)}).`,
            `move \`${key}\` to the options object, the last argument of ${signatureOf(op)}.`,
          );
        }
        throw usage(
          op,
          "unknown_key",
          `the params object has the key \`${key}\`, which ${op.name} does not accept. Accepted ` +
            `keys: ${listKeys(Object.keys(fields))}.`,
          `remove \`${key}\`, or check its spelling.`,
        );
      }
      if (key === "includeGlobal" && this.#apiVersion === "v1") {
        throw usage(
          op,
          "include_global_on_v1",
          "`includeGlobal` needs the v2 API, but this client targets v1.",
          'use a client with apiVersion "v2" against a server ≥2.0.0.',
        );
      }
      if (field.in === "body") {
        bodyFields[field.wire] = value;
        hasBody = true;
        continue;
      }
      if (value === null) {
        continue;
      }
      if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
        throw usage(
          op,
          "invalid_param_value",
          `\`${key}\` is ${typeOf(value)}; a query parameter must be a string, number or boolean.`,
          `pass \`${key}\` as a string, number or boolean.`,
        );
      }
      request.query[field.wire] = String(value);
    }
    // A required params object of an operation with a body sends one even when
    // empty (an update that sets nothing); a read such as tags.resolve has only
    // query fields, and sends none.
    if (hasBody || (op.paramsRequired && Object.values(fields).some((f) => f.in === "body"))) {
      request.body = serialize(op, bodyFields);
    }
  }

  private applyOptions(
    op: Operation<unknown>,
    options: unknown,
    position: number,
    request: PreparedRequest,
  ): void {
    if (options === undefined || options === null) {
      return;
    }
    if (!isPlainObject(options)) {
      throw usage(
        op,
        "invalid_slot",
        `${argument(position)} (\`options\`) is ${typeOf(options)}, not a plain object.`,
        "pass an object literal such as { signal }, or undefined.",
      );
    }
    for (const [key, value] of Object.entries(options)) {
      if (value === undefined) {
        continue;
      }
      if (!op.options.has(key)) {
        throw usage(
          op,
          "unknown_key",
          `the options object has the key \`${key}\`, which ${
            REQUEST_OPTION_KEYS.has(key) ? `${op.name} does not take` : "is not a request option"
          }. Accepted keys: ${listKeys(op.options)}.`,
          Object.hasOwn(op.fields ?? {}, key)
            ? `move \`${key}\` to the params object, the argument before options.`
            : `remove \`${key}\`, or check its spelling.`,
        );
      }
      switch (key) {
        case "actorId":
          request.headers["X-Actor-ID"] = this.headerValue(op, "actorId", value);
          break;
        case "requestId":
          request.headers["X-Request-ID"] = this.headerValue(op, "requestId", value);
          break;
        case "signal":
          if (!isAbortSignal(value)) {
            throw usage(
              op,
              "invalid_param_value",
              `\`signal\` is ${typeOf(value)}, not an AbortSignal.`,
              "pass an AbortSignal, e.g. AbortSignal.timeout(5000).",
            );
          }
          request.signal = value;
          break;
        case "namespace":
          this.applyNamespace(op, value, request);
          break;
        default:
          // op.options holds only request option keys, each handled above.
          throw new Error(`internal: no handler for the request option ${key}`);
      }
    }
  }

  private headerValue(op: Operation<unknown>, key: string, value: unknown): string {
    const defect = headerValueDefect(value);
    if (defect !== null) {
      throw usage(
        op,
        "invalid_header_value",
        `\`${key}\` ${defect}; it is sent as an HTTP header, and fetch would change or reject it.`,
        `pass \`${key}\` as printable ASCII with no surrounding whitespace.`,
      );
    }
    return value as string;
  }

  private applyNamespace(op: Operation<unknown>, value: unknown, request: PreparedRequest): void {
    if (this.#apiVersion === "v1") {
      throw usage(
        op,
        "namespace_on_v1",
        "a namespace needs the v2 API, but this client targets v1, which would refuse it.",
        'keep the namespace and use a client with apiVersion "v2" against a server ≥2.0.0.',
      );
    }
    const defect = namespaceDefect(value);
    if (defect !== null) {
      throw usage(op, "invalid_namespace", defect.problem, defect.fix);
    }
    const { type, id } = value as Namespace;
    request.headers["X-Namespace-Type"] = type;
    request.headers["X-Namespace-ID"] = id;
  }
}

/** A shallow copy of a params object, so a walk keeps the filters it was called with. */
function copyParams(params: unknown): unknown {
  return isPlainObject(params) ? { ...params } : params;
}

/** A copy of an options object and its namespace; the signal is kept, not copied. */
function copyOptions(options: unknown): unknown {
  if (!isPlainObject(options)) {
    return options;
  }
  const copy = { ...options };
  if (isPlainObject(copy.namespace)) {
    copy.namespace = { ...copy.namespace };
  }
  return copy;
}

/** A walk's `pageSize` or `startOffset`: a safe integer from `min`, or undefined when unset. */
function walkCount(
  op: Operation<unknown>,
  params: Record<string, unknown>,
  key: "pageSize" | "startOffset",
  min: 0 | 1,
): number | undefined {
  const value = params[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min) {
    const shown = typeof value === "number" ? String(value) : typeOf(value);
    throw usage(
      op,
      "invalid_param_value",
      `\`${key}\` is ${shown}; it must be a whole number from ${min}.`,
      key === "pageSize"
        ? `pass \`pageSize\` as a whole number from 1; the server serves at most ${MAX_PAGE_SIZE} items a page.`
        : "pass `startOffset` as a whole number from 0, such as an interrupted walk's `reachedOffset`.",
    );
  }
  return value;
}

/** Whether this call is safe to resend unchanged; see `Operation.idempotent`. */
function idempotentFor(op: Operation<unknown>, params: unknown): boolean {
  if (typeof op.idempotent === "boolean") {
    return op.idempotent;
  }
  return op.idempotent(isPlainObject(params) ? params : {});
}

/** The operation's re-read call with its path segments filled in, e.g. `tags.get("tag_1")`. */
function rereadFor(op: Operation<unknown>, args: readonly unknown[]): string | null {
  if (op.reread === null) {
    return null;
  }
  return op.reread.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
    const index = op.segments.indexOf(name);
    const value = index === -1 ? undefined : args[index];
    return typeof value === "string" ? JSON.stringify(value) : placeholder;
  });
}

/** Encode a request body, refusing what JSON cannot represent. */
function serialize(op: Operation<unknown>, fields: Record<string, unknown>): string {
  const json = encodeJson(fields);
  if (json === null) {
    throw usage(
      op,
      "unserializable_body",
      "the request body cannot be encoded as JSON (it holds a cycle or a bigint).",
      "pass plain JSON values: strings, numbers, booleans, null, arrays and plain objects.",
    );
  }
  return json;
}
