/**
 * The pre-send checks. Each one finds what is wrong with a single input and
 * describes it without echoing the value, which may be a credential. The
 * caller turns the description into an `OctonomyUsageError` (per call, in
 * `Caller`) or an `OctonomyConfigError` (at construction). Nothing here sends
 * a request or throws.
 *
 * These checks are the named exception to "the SDK adds ergonomics, not
 * behavior" (AGENTS.md): each one stops a request that `fetch` or the URL
 * parser would silently change, or that an older server would silently widen.
 *
 * @internal
 */

/** What is wrong with an input, and the sentence that tells the caller how to fix it. */
export interface Defect {
  problem: string;
  fix: string;
}

/** The reserved namespace type the server keeps for global rows, outside any namespace. */
export const RESERVED_NAMESPACE_TYPE = "global";

/**
 * True for an object literal: its prototype is `Object.prototype`, `null`, or
 * an object whose own prototype is `null` (an object literal from another
 * realm, such as `node:vm`). Arrays, signals and class instances are not.
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype || Object.getPrototypeOf(proto) === null;
}

/** True for a value that behaves as an AbortSignal (any realm). */
export function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as AbortSignal).aborted === "boolean" &&
    typeof (value as AbortSignal).addEventListener === "function" &&
    typeof (value as AbortSignal).removeEventListener === "function"
  );
}

/** A code point written as `U+00E9`. */
export function codePoint(char: string): string {
  const cp = char.codePointAt(0) ?? 0;
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Describe a value's type for a message, e.g. "an array", without showing the value. */
export function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (Array.isArray(value)) return "an array";
  const type = typeof value;
  return `${type === "object" ? "an" : "a"} ${type}`;
}

/**
 * What makes a value unsafe to send as an HTTP header, or null when it is
 * safe. `fetch` strips surrounding whitespace and cannot encode characters
 * outside Latin-1, so the value sent would differ from the one accepted. The
 * rule is stricter than `fetch` (printable ASCII only) so one rule covers
 * every runtime. The description never contains the value itself.
 */
export function headerValueDefect(value: unknown): string | null {
  if (typeof value !== "string") {
    return `is ${typeOf(value)}, not a string`;
  }
  if (value === "") {
    return "is empty";
  }
  if (value.trim() === "") {
    return "is only whitespace";
  }
  const leading = [...value.slice(0, value.length - value.trimStart().length)];
  if (leading.length > 0) {
    const chars = leading.map(codePoint).join(" ");
    return `starts with ${plural(leading.length, "whitespace character")} (${chars})`;
  }
  const trailing = [...value.slice(value.trimEnd().length)];
  if (trailing.length > 0) {
    const chars = trailing.map(codePoint).join(" ");
    return `ends with ${plural(trailing.length, "whitespace character")} (${chars})`;
  }
  let position = 0;
  for (const char of value) {
    position++;
    const cp = char.codePointAt(0) ?? 0;
    if (cp < 0x20 || cp > 0x7e) {
      return `contains ${codePoint(char)} at character ${position}, outside printable ASCII`;
    }
  }
  return null;
}

// A high surrogate not followed by a low one, or a low one not preceded by a
// high one: encodeURIComponent throws a bare URIError on either.
export const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * What makes a path segment (an id) unsafe, or null. A lone UTF-16 surrogate
 * cannot be percent-encoded, so `encodeURIComponent` would throw an untyped
 * URIError. Otherwise the request, with the caller's credentials, would reach
 * a different endpoint than the call names:
 * - the WHATWG URL parser collapses "." and ".." segments, even
 *   percent-encoded;
 * - the server decodes an encoded "/" (`%2F`) into a path separator: on
 *   Octonomy 3.2.2, `GET /api/v2/tags/a%2Fb` answers the unknown-route 404,
 *   not the `not_found` envelope (octonomy-js#66).
 */
export function pathSegmentDefect(name: string, value: string): Defect | null {
  if (value === "" || value === "." || value === "..") {
    const shown = value === "" ? "empty" : `"${value}"`;
    return {
      problem: `\`${name}\` is ${shown}, which would change the request path.`,
      fix: `pass the ${name} of an existing resource.`,
    };
  }
  if (LONE_SURROGATE.test(value)) {
    return {
      problem: `\`${name}\` holds a lone UTF-16 surrogate, which a URL cannot encode.`,
      fix: `pass the ${name} as well-formed text.`,
    };
  }
  if (value.includes("/")) {
    return {
      problem: `\`${name}\` contains "/", which the server reads as a path separator, so the request would reach another route.`,
      fix: `pass the ${name} of an existing resource; the server cannot address one whose ${name} contains "/".`,
    };
  }
  return null;
}

/**
 * What is wrong with a namespace, or null. A namespace is exactly
 * `{ type, id }`, both header-safe, and the type is not the reserved
 * `"global"`. (Whether the client's API version takes a namespace at all is
 * the caller's check.)
 */
export function namespaceDefect(value: unknown): Defect | null {
  if (!isPlainObject(value)) {
    return {
      problem: `\`namespace\` is ${typeOf(value)}; it must be an object { type, id }.`,
      fix: 'pass namespace as { type: "merchant", id: "store-42" }, or omit it for the tenant-wide data.',
    };
  }
  for (const key of Object.keys(value)) {
    if (key !== "type" && key !== "id" && value[key] !== undefined) {
      return {
        problem: `\`namespace\` has the key \`${key}\`; it takes only \`type\` and \`id\`.`,
        fix: `remove \`${key}\` from the namespace.`,
      };
    }
  }
  const { type, id } = value;
  if (type === undefined || id === undefined) {
    const missing = type === undefined ? "type" : "id";
    return {
      problem: `the namespace has no \`${missing}\`; a namespace is a type and an id together.`,
      fix: "pass both namespace.type and namespace.id, or omit namespace for the tenant-wide data.",
    };
  }
  for (const [part, partValue] of [
    ["type", type],
    ["id", id],
  ] as const) {
    const defect = headerValueDefect(partValue);
    if (defect !== null) {
      return {
        problem:
          `namespace.${part} ${defect}; fetch would change or reject it, so the namespace sent ` +
          "would differ from the one given.",
        fix: `pass namespace.${part} as printable ASCII with no surrounding whitespace.`,
      };
    }
  }
  if (type === RESERVED_NAMESPACE_TYPE) {
    return {
      problem: `namespace.type "${RESERVED_NAMESPACE_TYPE}" is reserved by the server.`,
      fix: "omit namespace to reach the tenant-wide (global) data.",
    };
  }
  return null;
}

/**
 * What is wrong with a baseUrl, or null. It must be an absolute http(s) URL
 * with an optional path: no credentials, query string or fragment, which
 * every request would otherwise carry. Its value is never echoed, not even
 * the scheme: `user:secret@host` without a scheme parses with `user` as the
 * scheme.
 */
export function baseUrlDefect(value: unknown): Defect | null {
  if (typeof value !== "string") {
    return {
      problem: `baseUrl is ${typeOf(value)}, not a string.`,
      fix: 'pass the server origin as a string, e.g. "https://octonomy.example.com".',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return {
      problem: "baseUrl is not an absolute URL (the value is not shown).",
      fix: 'pass the server origin with its scheme, e.g. "https://octonomy.example.com".',
    };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      problem: "baseUrl is not an http or https URL (the value is not shown).",
      fix: 'pass the server origin with its scheme, e.g. "https://octonomy.example.com".',
    };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return {
      problem: "baseUrl holds credentials (a user:password@ part); they are not shown.",
      fix: "remove the credentials from baseUrl: the SDK authenticates with token.",
    };
  }
  // `search` and `hash` are empty for a bare "?" or "#", so read the string too.
  if (parsed.search !== "" || value.includes("?")) {
    return {
      problem: "baseUrl has a query string, which every request URL would then carry.",
      fix: "pass the server origin without a query string.",
    };
  }
  if (parsed.hash !== "" || value.includes("#")) {
    return {
      problem: "baseUrl has a fragment (#...).",
      fix: "pass the server origin without a fragment.",
    };
  }
  return null;
}

/** The value as JSON, or null when JSON cannot encode it (a cycle or a bigint). */
export function encodeJson(value: Record<string, unknown>): string | null {
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}
