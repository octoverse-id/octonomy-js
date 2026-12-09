/**
 * Webhook signature verification: the SDK's one public surface that sends no
 * request. Octonomy signs each delivery's body with HMAC-SHA256 under its
 * signing secret and sends `X-Octonomy-Signature: sha256=<hex>`
 * (octonomy/events/dispatch.py::_webhook_signature upstream, v3.2.2). The
 * signature covers the body alone: no timestamp, no header.
 */

import { refusalDocsUrl, usageFix } from "./error-table";
import { OctonomyUsageError, type UsageErrorReason } from "./errors";
import { isPlainObject, LONE_SURROGATE, typeOf } from "./guards";

/** What `verifyWebhook` and `verifyWebhookDetailed` take. */
export interface WebhookVerifyInput {
  /**
   * The secret the server signs with, its `OCTONOMY_WEBHOOK_SIGNING_SECRET`.
   * An empty secret rejects with `OctonomyUsageError`: anyone can sign with
   * an empty key. During a rotation, verify with each secret in turn.
   */
  secret: string;
  /**
   * The `X-Octonomy-Signature` header as received, e.g.
   * `request.headers.get("X-Octonomy-Signature")` or Express
   * `req.get("X-Octonomy-Signature")`. Null or undefined when the request has
   * none, which is `missing_header`.
   */
  signatureHeader: string | null | undefined;
  /**
   * The body exactly as received, before any JSON parsing: a Buffer from
   * `express.raw()`, `await request.arrayBuffer()` from a Web `Request`, or a
   * string. A string is hashed as its UTF-8 bytes, so it verifies only when it
   * decodes the body losslessly; bytes always do. A parsed object rejects with
   * `OctonomyUsageError`: re-serializing it would not reproduce the bytes the
   * server signed.
   */
  rawBody: string | ArrayBuffer | ArrayBufferView;
}

/**
 * Why a signature did not verify:
 * - `missing_header`: no `X-Octonomy-Signature`, or a blank one.
 * - `bad_prefix`: the header does not start with exactly `sha256=`.
 * - `malformed_hex`: what follows `sha256=` is not 64 hexadecimal digits.
 * - `mismatch`: a well-formed signature that is not this body's under this
 *   secret: a different secret, or a body changed, cut short or re-serialized.
 */
export type WebhookRejection = "missing_header" | "bad_prefix" | "malformed_hex" | "mismatch";

/** `verifyWebhookDetailed`'s answer: valid, or the reason it is not. */
export type WebhookVerification =
  | { valid: true; reason: null }
  | { valid: false; reason: WebhookRejection };

const PREFIX = "sha256=";
const HEX_DIGEST = /^[0-9a-fA-F]{64}$/;
const INPUT_KEYS: ReadonlySet<string> = new Set(["secret", "signatureHeader", "rawBody"]);
const INPUT_SHAPE = "`{ secret, signatureHeader, rawBody }`";
const encoder = new TextEncoder();
// Brand check for an ArrayBuffer: the getter throws for anything else,
// a SharedArrayBuffer or an object claiming the tag included, in any realm.
const arrayBufferByteLength = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  "byteLength",
)?.get;

type Subtle = typeof globalThis.crypto.subtle;

/**
 * Verify an Octonomy webhook delivery's `X-Octonomy-Signature` against its
 * raw body. Resolves `true` only for a `sha256=` HMAC of these exact bytes
 * under `secret`, compared in constant time; a missing, malformed or wrong
 * signature resolves `false`. Verify before parsing the body.
 *
 * It rejects with `OctonomyUsageError` only when it is not handed what it
 * needs: an empty secret, a `rawBody` that is neither bytes nor a string
 * (a parsed object, what a framework leaves when its raw-body parser
 * skipped a request, or a transferred buffer), a key or argument it does not
 * take, or a runtime whose Web Crypto is missing or fails. No signature,
 * however malformed, makes it reject.
 *
 * The signature carries no timestamp, so it does not stop a replay: dedupe on
 * the signed body's `id` (the `X-Octonomy-Event-ID` header holds the same
 * value but is not signed).
 *
 * ```ts
 * const valid = await verifyWebhook({
 *   secret: process.env.OCTONOMY_WEBHOOK_SIGNING_SECRET ?? "",
 *   signatureHeader: request.headers.get("X-Octonomy-Signature"),
 *   rawBody: await request.arrayBuffer(),
 * });
 * if (!valid) return new Response(null, { status: 401 });
 * ```
 */
export async function verifyWebhook(input: WebhookVerifyInput): Promise<boolean> {
  // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
  return (await verify("verifyWebhook", input, arguments.length)).valid;
}

/**
 * `verifyWebhook`, answering why a signature did not verify, for the
 * receiver's own logs: `{ valid: true, reason: null }`, or `valid: false`
 * with a `WebhookRejection`. Do not send the reason back to the sender.
 */
export async function verifyWebhookDetailed(
  input: WebhookVerifyInput,
): Promise<WebhookVerification> {
  // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
  return verify("verifyWebhookDetailed", input, arguments.length);
}

async function verify(
  operation: string,
  input: unknown,
  argumentCount: number,
): Promise<WebhookVerification> {
  const { secret, header, body } = checkInput(operation, input, argumentCount);
  // Read defensively: the types promise a global crypto that a runtime
  // outside the supported ones may lack.
  const subtle = (globalThis as { crypto?: { subtle?: Subtle } }).crypto?.subtle;
  if (subtle === undefined) {
    throw refuse(operation, "no_web_crypto", "this runtime has no globalThis.crypto.subtle.");
  }
  const trimmed = trimOws(header);
  if (trimmed === "") {
    return rejected("missing_header");
  }
  // The server sends exactly `sha256=`; another prefix, or another case,
  // would let the sender name the algorithm.
  if (!trimmed.startsWith(PREFIX)) {
    return rejected("bad_prefix");
  }
  const hex = trimmed.slice(PREFIX.length);
  if (!HEX_DIGEST.test(hex)) {
    return rejected("malformed_hex");
  }
  // A string with a lone surrogate has no UTF-8 form: TextEncoder writes
  // U+FFFD in its place, so its bytes are not the string's. The server signs
  // JSON with non-ASCII escaped, so no signed body decodes to one.
  if (!body.lossless) {
    return rejected("mismatch");
  }
  let key: CryptoKeyOf<Subtle>;
  try {
    key = await subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
  } catch {
    // A runtime with a stricter key policy (FIPS mode, say) may refuse it.
    throw refuse(operation, "invalid_webhook_secret", "Web Crypto refused it as an HMAC key.");
  }
  let valid: boolean;
  try {
    // subtle.verify recomputes the HMAC and compares it in constant time.
    valid = await subtle.verify("HMAC", key, bytesOfHex(hex), body.bytes);
  } catch {
    throw refuse(operation, "no_web_crypto", "Web Crypto's HMAC verify failed.");
  }
  return valid ? { valid: true, reason: null } : rejected("mismatch");
}

type CryptoKeyOf<S extends Subtle> = Awaited<ReturnType<S["importKey"]>>;

/**
 * The header without the spaces and tabs (HTTP optional whitespace) around
 * it. A loop, not a regex: a backtracking pattern takes quadratic time on a
 * long run of spaces inside the value, which a sender controls.
 */
function trimOws(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isOws(value.charCodeAt(start))) {
    start += 1;
  }
  while (end > start && isOws(value.charCodeAt(end - 1))) {
    end -= 1;
  }
  return value.slice(start, end);
}

function isOws(code: number): boolean {
  return code === 0x20 || code === 0x09;
}

/** Refuse what the receiver's own code got wrong; never echo the secret. */
function checkInput(
  operation: string,
  input: unknown,
  argumentCount: number,
): { secret: string; header: string; body: Body } {
  // A second argument, or a key this release does not know, would be
  // ignored silently: an option such as a timestamp tolerance from a newer
  // release would give no protection here while appearing to.
  if (argumentCount > 1) {
    throw refuse(
      operation,
      "surplus_argument",
      `it takes one argument, { secret, signatureHeader, rawBody }, and got ${argumentCount}.`,
      `pass ${INPUT_SHAPE} alone.`,
    );
  }
  if (input === undefined) {
    throw refuse(operation, "missing_argument", `it needs ${INPUT_SHAPE}.`, `pass ${INPUT_SHAPE}.`);
  }
  if (!isPlainObject(input)) {
    throw refuse(
      operation,
      "invalid_slot",
      `its input is ${typeOf(input)}, not an object.`,
      `pass an object literal: ${INPUT_SHAPE}.`,
    );
  }
  const unknown = Object.keys(input).filter((key) => !INPUT_KEYS.has(key));
  if (unknown.length > 0) {
    throw refuse(
      operation,
      "unknown_key",
      `it does not take ${unknown.map((key) => `\`${key}\``).join(", ")}. ` +
        "Accepted keys: `rawBody`, `secret`, `signatureHeader`.",
      "remove or rename the key; this release takes no other.",
    );
  }
  const { secret, signatureHeader, rawBody } = input;
  if (typeof secret !== "string" || secret === "") {
    throw refuse(
      operation,
      "invalid_webhook_secret",
      `secret is ${secret === "" ? "empty" : typeOf(secret)}.`,
    );
  }
  const body = bodyOf(rawBody);
  if (body === "detached") {
    throw refuse(
      operation,
      "invalid_webhook_body",
      "rawBody's buffer is detached: it was transferred, so it holds no bytes.",
    );
  }
  if (body === "not_bytes") {
    throw refuse(
      operation,
      "invalid_webhook_body",
      `rawBody is ${typeOf(rawBody)}, not a string, ArrayBuffer or typed array.`,
    );
  }
  if (signatureHeader !== undefined && signatureHeader !== null) {
    if (typeof signatureHeader !== "string") {
      throw refuse(
        operation,
        "invalid_param_value",
        `signatureHeader is ${typeOf(signatureHeader)}, not a string, null or undefined.`,
        "pass the header's value as a string, or null when it is absent.",
      );
    }
  }
  return { secret, header: signatureHeader ?? "", body };
}

/** A body's bytes, copied at the call, and whether they are its own. */
interface Body {
  bytes: Uint8Array<ArrayBuffer>;
  /** False for a string whose UTF-8 encoding had to replace a character. */
  lossless: boolean;
}

/**
 * The bytes of a body, copied now: a write to the caller's buffer after the
 * call must not change what is verified, and Web Crypto refuses a view of a
 * SharedArrayBuffer. A view keeps its own offset and length, since a Node
 * Buffer is often a slice of a larger pooled ArrayBuffer. Both type checks
 * hold across realms, unlike instanceof.
 */
function bodyOf(rawBody: unknown): Body | "not_bytes" | "detached" {
  if (typeof rawBody === "string") {
    return { bytes: encoder.encode(rawBody), lossless: !LONE_SURROGATE.test(rawBody) };
  }
  try {
    if (ArrayBuffer.isView(rawBody)) {
      const view = new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
      return { bytes: view.slice(), lossless: true };
    }
    if (isArrayBuffer(rawBody)) {
      const copy = ArrayBuffer.prototype.slice.call(rawBody, 0) as ArrayBuffer;
      return { bytes: new Uint8Array(copy), lossless: true };
    }
  } catch {
    // Reading a transferred (detached) buffer throws a TypeError.
    return "detached";
  }
  return "not_bytes";
}

function isArrayBuffer(value: unknown): value is ArrayBuffer {
  if (typeof value !== "object" || value === null || arrayBufferByteLength === undefined) {
    return false;
  }
  try {
    arrayBufferByteLength.call(value);
    return true;
  } catch {
    return false;
  }
}

function bytesOfHex(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function rejected(reason: WebhookRejection): WebhookVerification {
  return { valid: false, reason };
}

function refuse(
  operation: string,
  reason: UsageErrorReason,
  problem: string,
  fix = usageFix(reason),
): OctonomyUsageError {
  return new OctonomyUsageError(`[${reason}] ${operation}: ${problem} Fix: ${fix}`, {
    reason,
    operation,
    fix,
    docsUrl: refusalDocsUrl("usage", reason),
  });
}
