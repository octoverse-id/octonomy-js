/**
 * What an SDK error may copy from an underlying failure. A transport failure is
 * read for its error name and code only, and each is kept only when it is a
 * known platform, Node or undici value: a thrown value (from an injected
 * `fetch`, say) can carry the request and its bearer token anywhere else.
 *
 * @internal
 */

/** Error names the platform `fetch`, Node and undici throw. */
const KNOWN_NAMES = new Set([
  "Error",
  "TypeError",
  "RangeError",
  "AbortError",
  "TimeoutError",
  "DOMException",
  "NetworkError",
  "UndiciError",
  "ConnectTimeoutError",
  "HeadersTimeoutError",
  "BodyTimeoutError",
  "HeadersOverflowError",
  "ResponseContentLengthMismatchError",
  "RequestAbortedError",
  "SocketError",
  "InformationalError",
  "ClientClosedError",
  "ClientDestroyedError",
  "NotSupportedError",
]);

/** The `E*` errno codes a network request can fail with. */
const ERRNO_CODES = new Set([
  "EACCES",
  "EADDRINUSE",
  "EADDRNOTAVAIL",
  "EAI_AGAIN",
  "EAI_FAIL",
  "EAI_NODATA",
  "EAI_NONAME",
  "ECANCELED",
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTDOWN",
  "EHOSTUNREACH",
  "EMFILE",
  "ENETDOWN",
  "ENETRESET",
  "ENETUNREACH",
  "ENFILE",
  "ENOBUFS",
  "ENOTFOUND",
  "EPIPE",
  "EPROTO",
  "ETIMEDOUT",
]);

/** OpenSSL certificate-verification codes Node reports as `code`. */
const VERIFY_CODES = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_DECRYPT_CERT_SIGNATURE",
  "UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY",
  "HOSTNAME_MISMATCH",
  "ERR_SSL_WRONG_VERSION_NUMBER",
]);

/** Families of codes: undici's `UND_ERR_*`, `CERT_*`, Node's `ERR_TLS_*`. */
const CODE_FAMILIES = /^(?:UND_ERR_[A-Z_]{1,40}|CERT_[A-Z_]{1,40}|ERR_TLS_[A-Z_]{1,40})$/;

/** How deep the `cause` chain is searched for a code (fetch wraps the socket error once). */
const CAUSE_DEPTH = 3;

function isKnownCode(code: string, token: string): boolean {
  if (token !== "" && code.includes(token)) {
    return false;
  }
  return ERRNO_CODES.has(code) || VERIFY_CODES.has(code) || CODE_FAMILIES.test(code);
}

/** Read a property without running a getter that throws. */
function readProperty(value: unknown, key: string): unknown {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) {
    return undefined;
  }
  try {
    return (value as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

/**
 * The first string `code` on the error or its `cause` chain (depth ≤3): kept
 * when known, `"other"` when not, null when there is none.
 */
export function causeCodeOf(error: unknown, token: string): string | null {
  let current: unknown = error;
  for (let depth = 0; depth <= CAUSE_DEPTH && current !== undefined; depth++) {
    const code = readProperty(current, "code");
    if (typeof code === "string" && code !== "") {
      return isKnownCode(code, token) ? code : "other";
    }
    current = readProperty(current, "cause");
  }
  return null;
}

/** The error's `name` when it is a known platform name, `"other"` otherwise, null for no name. */
export function causeNameOf(error: unknown): string | null {
  const name = readProperty(error, "name");
  if (typeof name !== "string" || name === "") {
    return null;
  }
  return KNOWN_NAMES.has(name) ? name : "other";
}

/** What replaces the token in a retained string. */
const REDACTED = "[redacted]";

/**
 * The text with every occurrence of the token (bare, and as `Bearer <token>`)
 * replaced. Every string an SDK error keeps passes through it, its `code`
 * included, so a token that also occurs in ordinary text (a test token such
 * as `"t"`) redacts that text too; service tokens are long random strings.
 */
export function scrubText(text: string, token: string): string {
  if (token === "" || !text.includes(token)) {
    return text;
  }
  return text.split(`Bearer ${token}`).join(REDACTED).split(token).join(REDACTED);
}

/** What replaces content past the scrub's depth or size bound. */
const TRUNCATED = "[truncated]";
/** How deep `details` is copied; deeper content becomes "[truncated]". */
const MAX_DEPTH = 32;
/** How many values of `details` are copied; the rest become "[truncated]". */
const MAX_NODES = 10_000;

/**
 * A copy of a server `details` object with the token removed from every key
 * and string value. It stops at depth 32 and 10,000 values, beyond which the
 * content becomes "[truncated]", so a hostile or runaway body cannot exhaust
 * the stack, and it never throws.
 */
export function scrubDetails(
  details: Record<string, unknown>,
  token: string,
): Record<string, unknown> {
  let nodes = 0;
  const copy = (value: unknown, depth: number): unknown => {
    nodes++;
    if (depth > MAX_DEPTH || nodes > MAX_NODES) {
      return TRUNCATED;
    }
    if (typeof value === "string") {
      return scrubText(value, token);
    }
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      for (const item of value) {
        if (nodes >= MAX_NODES) {
          out.push(TRUNCATED);
          break;
        }
        out.push(copy(item, depth + 1));
      }
      return out;
    }
    if (typeof value === "object" && value !== null) {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        if (nodes >= MAX_NODES) {
          define(out, TRUNCATED, TRUNCATED);
          break;
        }
        define(out, scrubText(key, token), copy(item, depth + 1));
      }
      return out;
    }
    return value;
  };
  try {
    const result = copy(details, 0);
    return typeof result === "object" && result !== null && !Array.isArray(result)
      ? (result as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Set an own data property; a JSON key such as `__proto__` stays a plain key. */
function define(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** How many stack frames a `fetch_threw` error keeps. */
const MAX_FRAMES = 5;
/** The longest frame location kept. */
const MAX_FRAME_LENGTH = 200;

/**
 * Up to five stack-frame locations of a thrown value (`file:line:column`, or
 * `fn (file:line:column)`), without its message, so a failing `fetch` wrapper
 * can be found without copying what the error says.
 */
export function traceOf(error: unknown): string[] {
  const stack = readProperty(error, "stack");
  if (typeof stack !== "string") {
    return [];
  }
  const frames: string[] = [];
  for (const line of stack.split("\n")) {
    const match = /^\s+at (.+)$/.exec(line);
    if (match?.[1] === undefined) {
      continue;
    }
    frames.push(match[1].slice(0, MAX_FRAME_LENGTH));
    if (frames.length === MAX_FRAMES) {
      break;
    }
  }
  return frames;
}

/**
 * Codes that prove a request never reached the server: the connection was
 * refused, the name did not resolve, the connect timed out, or TLS failed
 * before the request was written.
 */
const PRE_DISPATCH_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
  ...VERIFY_CODES,
]);

const TLS_FAMILIES = /^(?:CERT_[A-Z_]{1,40}|ERR_TLS_[A-Z_]{1,40})$/;

/** True for a cause code that proves the request was never dispatched. */
export function isPreDispatchCode(code: string | null): boolean {
  return code !== null && (PRE_DISPATCH_CODES.has(code) || TLS_FAMILIES.test(code));
}

/** The raw `name` of a thrown value, or null; for classification only, never retained. */
export function rawNameOf(error: unknown): string | null {
  const name = readProperty(error, "name");
  return typeof name === "string" ? name : null;
}
