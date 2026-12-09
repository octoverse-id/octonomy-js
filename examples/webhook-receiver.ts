/**
 * A webhook receiver for Octonomy deliveries, on the Web `Request` and
 * `Response` API (Node 22's globals, Deno, Bun, edge route handlers).
 *
 * It verifies the signature against the raw bytes before parsing them, then
 * dedupes on the signed body's `id`. The `X-Octonomy-Event-ID` header holds
 * the same value but is not signed, and the signature has no timestamp, so the
 * stored `id` is what stops a redelivery or a replay from running the work
 * twice.
 *
 * The store records an id as `received` in the same transaction that enqueues
 * its work, and the worker marks it `done` after the work's idempotent effect.
 * A redelivered `received` id enqueues the work again, since the first worker
 * may have crashed; a `done` id is acknowledged without it.
 *
 * The server can send an event again after it failed (no 2xx within its
 * timeout, retried when its dispatcher runs with `--retry-failed`, up to
 * `OCTONOMY_OUTBOX_MAX_ATTEMPTS`), and even after a 2xx, when its dispatcher
 * stalled past the claim timeout.
 */

import { verifyWebhook } from "@octoverse-id/octonomy";

/** Where a delivery's id and its work are recorded. */
export interface DeliveryStore {
  /**
   * In one transaction: unless `id` is already `done`, record it as
   * `received` and enqueue `event`. Reading the state outside that
   * transaction would let a worker finish between the read and the write.
   */
  receive(id: string, event: unknown): Promise<void>;
}

/**
 * Build the handler. `secrets` is the current signing secret, followed by
 * the previous one during a rotation: a delivery signed with either passes.
 */
export function webhookReceiver(
  secrets: readonly string[],
  store: DeliveryStore,
): (request: Request) => Promise<Response> {
  return async (request) => {
    // Read the body once, as bytes: parsing it first and re-serializing it
    // would not reproduce the bytes the server signed.
    const rawBody = await request.arrayBuffer();
    const signatureHeader = request.headers.get("X-Octonomy-Signature");
    let verified = false;
    for (const secret of secrets) {
      if (await verifyWebhook({ secret, signatureHeader, rawBody })) {
        verified = true;
        break;
      }
    }
    if (!verified) {
      return new Response(null, { status: 401 });
    }
    const event: unknown = JSON.parse(new TextDecoder().decode(rawBody));
    const id = idOf(event);
    if (id === null) {
      return new Response(null, { status: 400 });
    }
    await store.receive(id, event);
    return new Response(null, { status: 202 });
  };
}

function idOf(event: unknown): string | null {
  if (typeof event !== "object" || event === null) {
    return null;
  }
  const id: unknown = (event as { id?: unknown }).id;
  return typeof id === "string" && id !== "" ? id : null;
}
