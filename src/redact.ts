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
