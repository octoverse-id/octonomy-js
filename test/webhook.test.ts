import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { type DeliveryStore, webhookReceiver } from "../examples/webhook-receiver";
import {
  OctonomyUsageError,
  type UsageErrorReason,
  verifyWebhook,
  verifyWebhookDetailed,
  type WebhookRejection,
  type WebhookVerification,
  type WebhookVerifyInput,
} from "../src";

/** One vector of octonomy-go's webhook/testdata/signature_vectors.json, vendored as is. */
interface Vector {
  name: string;
  secret: string;
  signature: string;
  body?: string;
  body_base64?: string;
  reason?: string;
}

const VECTORS = JSON.parse(readFileSync("test/vectors/signature_vectors.json", "utf8")) as {
  accept: Vector[];
  reject: Vector[];
};
const ALL = [...VECTORS.accept, ...VECTORS.reject];

/**
 * What this SDK does with each vector. The file's `reason` strings are
 * language-neutral; a row whose outcome differs from the file's says why.
 */
type Outcome =
  | { valid: true; why?: string }
  | { reason: WebhookRejection; why?: string }
  | { throws: UsageErrorReason };

const CLASSIFIED: Record<string, Outcome> = {
  "global-tag-created-envelope": { valid: true },
  "merchant-tag-updated-envelope": { valid: true },
  "rotated-secret": { valid: true },
  "minimal-ascii-body": { valid: true },
  "utf8-body": { valid: true },
  "utf8-secret": { valid: true },
  "trailing-newline-body": { valid: true },
  "non-utf8-binary-body": { valid: true },
  "missing-header": { reason: "missing_header" },
  "bare-hex-no-prefix": { reason: "bad_prefix" },
  "uppercase-prefix": { reason: "bad_prefix" },
  "sha512-prefix": { reason: "bad_prefix" },
  "non-hex-digest": { reason: "malformed_hex" },
  "short-digest": { reason: "malformed_hex" },
  "even-length-short-digest": { reason: "malformed_hex" },
  "even-length-long-digest": { reason: "malformed_hex" },
  "long-digest": { reason: "malformed_hex" },
  "empty-digest": { reason: "malformed_hex" },
  "wrong-secret": { reason: "mismatch" },
  "body-mutated-after-signing": { reason: "mismatch" },
  "truncated-body": { reason: "mismatch" },
  "empty-body-consumed-stream": {
    reason: "mismatch",
    why: "no empty-body rule: zero bytes are not the bytes the digest covers",
  },
  "empty-body-correct-digest": {
    valid: true,
    why:
      "the SDK verifies the HMAC alone, as octonomy-php does; refusing an empty body is " +
      "octonomy-go's policy, not the server's contract (AGENTS.md: ergonomics, not behavior)",
  },
  "empty-secret": { throws: "invalid_webhook_secret" },
};

function bytes(vector: Vector): Uint8Array {
  return vector.body_base64 === undefined
    ? new TextEncoder().encode(vector.body ?? "")
    : Uint8Array.from(Buffer.from(vector.body_base64, "base64"));
}

/** Every form a receiver may hand over, each holding exactly the vector's bytes. */
function forms(vector: Vector): [string, WebhookVerifyInput["rawBody"]][] {
  const raw = bytes(vector);
  // A Buffer slice from a larger pool: hashing its whole ArrayBuffer would fail.
  const pooled = Buffer.concat([Buffer.from("head"), raw, Buffer.from("tail")]).subarray(
    4,
    4 + raw.length,
  );
  const copy = raw.slice();
  const all: [string, WebhookVerifyInput["rawBody"]][] = [
    ["a Uint8Array", raw],
    ["an ArrayBuffer", copy.buffer],
    ["a pooled Buffer slice", pooled],
    ["a DataView", new DataView(raw.slice().buffer)],
  ];
  // A string can carry only a body that is valid UTF-8.
  return vector.body === undefined ? all : [["a string", vector.body], ...all];
}

async function settle(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => expect.unreachable("resolved"),
    (error: unknown) => error,
  );
}

const minimal = VECTORS.accept.find((vector) => vector.name === "minimal-ascii-body")!;
const minimalInput = (signatureHeader: string | null | undefined): WebhookVerifyInput => ({
  secret: minimal.secret,
  signatureHeader,
  rawBody: minimal.body!,
});

describe("verifyWebhook against the vendored signature vectors", () => {
  it("classifies every vector in the file, and no other", () => {
    expect(Object.keys(CLASSIFIED).sort()).toEqual(ALL.map((vector) => vector.name).sort());
  });

  it("accepts every vector the file accepts", () => {
    for (const vector of VECTORS.accept) {
      expect(CLASSIFIED[vector.name]).toMatchObject({ valid: true });
    }
  });

  for (const vector of ALL) {
    const outcome = CLASSIFIED[vector.name]!;
    for (const [form, rawBody] of forms(vector)) {
      const input = { secret: vector.secret, signatureHeader: vector.signature, rawBody };

      it(`${vector.name}, as ${form}`, async () => {
        if ("throws" in outcome) {
          const error = await settle(verifyWebhookDetailed(input));
          expect(error).toBeInstanceOf(OctonomyUsageError);
          expect(error).toMatchObject({ reason: outcome.throws });
          await expect(verifyWebhook(input)).rejects.toThrow(OctonomyUsageError);
          return;
        }
        const expected: WebhookVerification =
          "valid" in outcome
            ? { valid: true, reason: null }
            : { valid: false, reason: outcome.reason };
        expect(await verifyWebhookDetailed(input)).toEqual(expected);
        expect(await verifyWebhook(input)).toBe(expected.valid);
      });
    }
  }
});

describe("verifyWebhook's header rules", () => {
  const signature = minimal.signature;
  const hex = signature.slice("sha256=".length);

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["blank", " \t "],
  ])("reads a %s header as missing_header", async (_label, header) => {
    expect(await verifyWebhookDetailed(minimalInput(header))).toEqual({
      valid: false,
      reason: "missing_header",
    });
  });

  it("accepts the digest in upper case (ENG-26)", async () => {
    expect(await verifyWebhook(minimalInput(`sha256=${hex.toUpperCase()}`))).toBe(true);
  });

  it("trims spaces and tabs around the header (ENG-26)", async () => {
    expect(await verifyWebhook(minimalInput(` \t${signature}\t `))).toBe(true);
  });

  it.each([
    ["a space after the prefix", `sha256= ${hex}`],
    ["a trailing newline", `${signature}\n`],
    ["a second signature joined on", `${signature}, ${signature}`],
  ])("reads %s as malformed_hex", async (_label, header) => {
    expect(await verifyWebhookDetailed(minimalInput(header))).toEqual({
      valid: false,
      reason: "malformed_hex",
    });
  });

  it("verifies a rotation's body under the second secret only", async () => {
    const rotated = VECTORS.accept.find((vector) => vector.name === "rotated-secret")!;
    const input = { signatureHeader: rotated.signature, rawBody: rotated.body! };

    expect(await verifyWebhook({ ...input, secret: minimal.secret })).toBe(false);
    expect(await verifyWebhook({ ...input, secret: rotated.secret })).toBe(true);
  });
});

describe("verifyWebhook's body forms", () => {
  const signed = new TextEncoder().encode(minimal.body!);
  const verifyBytes = (rawBody: WebhookVerifyInput["rawBody"]) =>
    verifyWebhookDetailed({ secret: minimal.secret, signatureHeader: minimal.signature, rawBody });

  it("reads a view by its own offset and length, whatever its element size", async () => {
    // Pad to even and to a multiple of 8 so the wider views line up.
    const padded = new Uint8Array(8 + signed.length + 8);
    padded.set(signed, 8);
    const valid = { valid: true, reason: null };

    expect(await verifyBytes(new DataView(padded.buffer, 8, signed.length))).toEqual(valid);
    if (signed.length % 2 === 0) {
      expect(await verifyBytes(new Uint16Array(padded.buffer, 8, signed.length / 2))).toEqual(
        valid,
      );
    }
    const odd = new Uint8Array(signed.length + (signed.length % 2));
    odd.set(signed);
    // A Uint16Array over the bytes plus one pad byte hashes the pad too.
    expect(await verifyBytes(new Uint16Array(odd.buffer))).toEqual(
      signed.length % 2 === 0 ? valid : { valid: false, reason: "mismatch" },
    );
  });

  it("reads bytes from another realm", async () => {
    const foreign = runInNewContext("(bytes) => new Uint8Array(bytes)")([...signed]) as Uint8Array;

    expect(foreign).not.toBeInstanceOf(Uint8Array);
    expect(await verifyBytes(foreign)).toMatchObject({ valid: true });
    expect(await verifyBytes(foreign.buffer as ArrayBuffer)).toMatchObject({ valid: true });
  });

  it("reads a view of a SharedArrayBuffer, but refuses the bare SharedArrayBuffer", async () => {
    const shared = new Uint8Array(new SharedArrayBuffer(signed.length));
    shared.set(signed);

    expect(await verifyBytes(shared)).toMatchObject({ valid: true });
    expect(await settle(verifyBytes(shared.buffer as unknown as ArrayBuffer))).toMatchObject({
      reason: "invalid_webhook_body",
    });
  });

  it("copies the bytes at the call: a later write does not change the answer", async () => {
    const buffer = new ArrayBuffer(signed.length);
    const pending = verifyBytes(buffer);
    new Uint8Array(buffer).set(signed);

    expect(await pending).toEqual({ valid: false, reason: "mismatch" });
  });

  it.each([
    ["a transferred ArrayBuffer", () => transferred(signed.slice().buffer)],
    [
      "a view of a transferred buffer",
      () => {
        const view = signed.slice();
        transferred(view.buffer);
        return view;
      },
    ],
    ["an object claiming the ArrayBuffer tag", () => ({ [Symbol.toStringTag]: "ArrayBuffer" })],
  ])("refuses %s as invalid_webhook_body", async (_label, make) => {
    const error = await settle(verifyBytes(make() as ArrayBuffer));

    expect(error).toBeInstanceOf(OctonomyUsageError);
    expect(error).toMatchObject({ reason: "invalid_webhook_body" });
  });

  it("resolves mismatch for a string with a lone surrogate, even signed as U+FFFD", async () => {
    const body = `{"id":"${String.fromCharCode(0xd800)}"}`;
    const replaced = createHmac("sha256", minimal.secret)
      .update(new TextEncoder().encode(body))
      .digest("hex");

    expect(
      await verifyWebhookDetailed({
        secret: minimal.secret,
        signatureHeader: `sha256=${replaced}`,
        rawBody: body,
      }),
    ).toEqual({ valid: false, reason: "mismatch" });
  });

  it("returns a new answer object each time", async () => {
    const first = await verifyBytes(signed);
    (first as { reason: unknown }).reason = "mismatch";

    expect(await verifyBytes(signed)).toEqual({ valid: true, reason: null });
  });

  it("trims a long header in linear time", async () => {
    const header = `sha256=${" ".repeat(256 * 1024)}x`;
    const started = performance.now();

    const answer = await verifyWebhookDetailed(minimalInput(header));

    expect(answer).toEqual({ valid: false, reason: "malformed_hex" });
    // A backtracking trim takes tens of seconds here; the loop, a millisecond.
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

/** Detach a buffer by transferring it away. */
function transferred(buffer: ArrayBuffer): ArrayBuffer {
  structuredClone(buffer, { transfer: [buffer] });
  return buffer;
}

describe("verifyWebhook's refusals", () => {
  const secret = "whsec_never-echoed-0123456789";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each<[string, unknown[], UsageErrorReason]>([
    [
      "an empty secret",
      [{ secret: "", signatureHeader: "x", rawBody: "{}" }],
      "invalid_webhook_secret",
    ],
    [
      "an unset secret",
      [{ secret: undefined, signatureHeader: "x", rawBody: "{}" }],
      "invalid_webhook_secret",
    ],
    [
      "a parsed body",
      [{ secret, signatureHeader: "x", rawBody: { id: "e" } }],
      "invalid_webhook_body",
    ],
    ["no body", [{ secret, signatureHeader: "x", rawBody: undefined }], "invalid_webhook_body"],
    [
      "a header array",
      [{ secret, signatureHeader: ["sha256=a"], rawBody: "{}" }],
      "invalid_param_value",
    ],
    [
      "an option this release does not take",
      [{ secret, signatureHeader: "x", rawBody: "{}", toleranceSeconds: 300 }],
      "unknown_key",
    ],
    [
      "a second argument",
      [{ secret, signatureHeader: "x", rawBody: "{}" }, {}],
      "surplus_argument",
    ],
    ["no input", [], "missing_argument"],
    ["a string input", ["sha256=abc"], "invalid_slot"],
  ])("rejects %s, without echoing the secret", async (_label, args, reason) => {
    for (const [name, verify] of [
      ["verifyWebhook", verifyWebhook],
      ["verifyWebhookDetailed", verifyWebhookDetailed],
    ] as const) {
      const call = verify as (...rest: unknown[]) => Promise<unknown>;
      let pending: Promise<unknown> | undefined;
      expect(() => {
        pending = call(...args);
      }).not.toThrow();

      const error = await settle(pending!);

      expect(error).toBeInstanceOf(OctonomyUsageError);
      const usage = error as OctonomyUsageError;
      expect(usage).toMatchObject({ reason, operation: name, sideEffects: "none" });
      expect(usage.message).toMatch(new RegExp(`^\\[${reason}\\] ${name}: .+ Fix: .+`));
      expect(usage.docsUrl).toContain("docs/errors.md#");
      expect(usage.message).not.toContain(secret);
      expect(usage.fix).not.toContain(secret);
    }
  });

  it("rejects where the runtime has no Web Crypto", async () => {
    vi.stubGlobal("crypto", undefined);

    const error = await settle(verifyWebhook(minimalInput(minimal.signature)));

    expect(error).toMatchObject({ reason: "no_web_crypto", operation: "verifyWebhook" });
  });

  it.each([
    ["refuses the key", "importKey", "invalid_webhook_secret"],
    ["fails to verify", "verify", "no_web_crypto"],
  ])("rejects with a typed error where Web Crypto %s", async (_label, failing, reason) => {
    const subtle = globalThis.crypto.subtle;
    const fail = async () => {
      throw new Error(`FIPS policy: key ${minimal.secret}`);
    };
    vi.stubGlobal("crypto", {
      subtle: {
        importKey: failing === "importKey" ? fail : subtle.importKey.bind(subtle),
        verify: failing === "verify" ? fail : subtle.verify.bind(subtle),
      },
    });

    const error = await settle(verifyWebhook(minimalInput(minimal.signature)));

    expect(error).toBeInstanceOf(OctonomyUsageError);
    expect(error).toMatchObject({ reason });
    expect((error as Error).message).not.toContain(minimal.secret);
    expect((error as Error).cause).toBeUndefined();
  });

  it("does not echo a secret passed as the whole input", async () => {
    const error = await settle(verifyWebhook(secret as never));

    expect(error).toMatchObject({ reason: "invalid_slot" });
    expect((error as Error).message).not.toContain(secret);
  });

  it("types its input for the headers a receiver has", () => {
    const headers = new Headers();
    expectTypeOf<ReturnType<Headers["get"]>>().toMatchTypeOf<
      WebhookVerifyInput["signatureHeader"]
    >();
    expectTypeOf<Buffer>().toMatchTypeOf<WebhookVerifyInput["rawBody"]>();
    // @ts-expect-error the header must be passed, even when it is absent
    void verifyWebhook({ secret, rawBody: "{}" }).catch(() => undefined);
    void verifyWebhook({ secret, signatureHeader: headers.get("X"), rawBody: "{}" });
  });

  it("narrows a rejection to its reason", async () => {
    const answer = await verifyWebhookDetailed(minimalInput(null));
    if (!answer.valid) {
      expectTypeOf(answer.reason).toEqualTypeOf<WebhookRejection>();
    }
    expect(answer.valid).toBe(false);
  });
});

describe("the example receiver (examples/webhook-receiver.ts)", () => {
  const envelope = VECTORS.accept.find((v) => v.name === "global-tag-created-envelope")!;
  const rotated = VECTORS.accept.find((v) => v.name === "rotated-secret")!;
  const eventId = (JSON.parse(envelope.body!) as { id: string }).id;

  function memoryStore(): DeliveryStore & { queued: string[]; finish(id: string): void } {
    const states = new Map<string, "received" | "done">();
    const queued: string[] = [];
    return {
      queued,
      receive: async (id) => {
        // One transaction in a real store; one synchronous step here.
        if (states.get(id) !== "done") {
          states.set(id, "received");
          queued.push(id);
        }
      },
      finish: (id) => {
        states.set(id, "done");
      },
    };
  }

  const delivery = (vector: Vector, signature = vector.signature): Request =>
    new Request("https://receiver.test/octonomy", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Octonomy-Signature": signature },
      body: vector.body!,
    });

  it("enqueues a verified delivery, again while received, and not once done", async () => {
    const store = memoryStore();
    const receive = webhookReceiver([envelope.secret], store);

    expect((await receive(delivery(envelope))).status).toBe(202);
    expect((await receive(delivery(envelope))).status).toBe(202);
    store.finish(eventId);
    expect((await receive(delivery(envelope))).status).toBe(202);

    expect(store.queued).toEqual([eventId, eventId]);
  });

  it("refuses a bad signature before parsing, and accepts the previous secret", async () => {
    const store = memoryStore();
    const receive = webhookReceiver([envelope.secret, rotated.secret], store);
    const forged = `sha256=${"0".repeat(64)}`;

    expect((await receive(delivery(envelope, forged))).status).toBe(401);
    expect((await receive(delivery(rotated))).status).toBe(202);
    expect(store.queued).toEqual([eventId]);
  });
});
