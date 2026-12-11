/**
 * Narrowing helpers for decoded JSON. Response fields are read through the
 * strict readers in `src/decode.ts`.
 *
 * @internal
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
