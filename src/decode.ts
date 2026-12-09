import { isRecord } from "./internal";
import type { ApiVersion } from "./operation";

/**
 * Strict readers for response fields (decision 5, ENG-12). A declared field
 * that is missing or has the wrong JSON type throws `DecodeFailure` naming its
 * path (`data[2].parent_id`), which the transport turns into an
 * `OctonomyMalformedResponseError` with reason `decode`. Fields the SDK does not
 * declare are ignored, so an additive server release does not break a
 * deployed client.
 *
 * @internal
 */

/**
 * An informational enum: the known values autocomplete, and a value a newer
 * server adds still decodes as a string (ENG-50).
 */
export type OpenEnum<T extends string> = T | (string & {});

/** A declared field that is missing or has the wrong type. @internal */
export class DecodeFailure extends Error {
  constructor(
    readonly path: string,
    readonly problem: string,
  ) {
    super(`${path}: ${problem}`);
    this.name = "DecodeFailure";
  }
}

// RFC 3339, as the server emits it (`2026-01-01T00:00:59.000000Z`); the same
// shape octonomy-php accepts.
const TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

/** An RFC 3339 timestamp as a Date, or null when it is not one or names no real day. */
function parseTimestamp(text: string): Date | null {
  const match = TIMESTAMP.exec(text);
  if (match === null) {
    return null;
  }
  const [, year, month, day, fraction = ""] = match;
  // Date's standard format covers milliseconds; the server sends microseconds.
  const millis = fraction === "" ? "" : fraction.slice(0, 4).padEnd(4, "0");
  const time = Date.parse(fraction === "" ? text : text.replace(fraction, millis));
  const calendar = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    Number.isNaN(time) ||
    calendar.getUTCMonth() !== Number(month) - 1 ||
    calendar.getUTCDate() !== Number(day)
  ) {
    return null;
  }
  return new Date(time);
}

/**
 * A string value as a decode message shows it. A short one is quoted; a longer
 * one is described by its length, so a hostile body cannot put megabytes of
 * text into an error message and the logs that print it.
 */
function shown(text: string): string {
  return text.length <= 64 ? JSON.stringify(text) : `a ${text.length}-character string`;
}

/** How a JSON value reads in a decode message. */
function jsonType(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "an array";
  }
  switch (typeof value) {
    case "string":
      return "a string";
    case "number":
      return "a number";
    case "boolean":
      return "a boolean";
    default:
      return "an object";
  }
}

/** One JSON object in a response, read field by field at its path. @internal */
export class Raw {
  constructor(
    private readonly raw: Record<string, unknown>,
    /** Where the object sits in the body, e.g. `data` or `data[2]`. */
    readonly path: string,
    /** The API version the body is read as; v1 strips the namespace pair. */
    readonly apiVersion: ApiVersion,
  ) {}

  /** A required string. */
  string(key: string): string {
    const value = this.present(key, "a string");
    if (typeof value !== "string") {
      throw this.wrong(key, "a string", value);
    }
    return value;
  }

  /** A required key holding a string or null. */
  nullableString(key: string): string | null {
    const value = this.present(key, "a string or null");
    if (value !== null && typeof value !== "string") {
      throw this.wrong(key, "a string or null", value);
    }
    return value;
  }

  /**
   * A string or null that the server may omit, which reads as null. Only for
   * fields the server is known to omit (a Tag's `parent_id`).
   */
  omittableString(key: string): string | null {
    return Object.hasOwn(this.raw, key) ? this.nullableString(key) : null;
  }

  /** A required boolean. */
  bool(key: string): boolean {
    const value = this.present(key, "a boolean");
    if (typeof value !== "boolean") {
      throw this.wrong(key, "a boolean", value);
    }
    return value;
  }

  /** A required non-negative integer: a count, a limit or an offset. */
  count(key: string): number {
    const value = this.present(key, "a non-negative integer");
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      throw this.wrong(key, "a non-negative integer", value);
    }
    return value;
  }

  /** A required JSON object (not null, not an array), such as `metadata`. */
  object(key: string): Record<string, unknown> {
    const value = this.present(key, "a JSON object");
    if (!isRecord(value)) {
      throw this.wrong(key, "a JSON object", value);
    }
    return value;
  }

  /** A required RFC 3339 timestamp. */
  date(key: string): Date {
    const value = this.present(key, "an RFC 3339 timestamp");
    if (typeof value !== "string") {
      throw this.wrong(key, "an RFC 3339 timestamp", value);
    }
    const parsed = parseTimestamp(value);
    if (parsed === null) {
      throw new DecodeFailure(this.at(key), `expected an RFC 3339 timestamp, got ${shown(value)}`);
    }
    return parsed;
  }

  /**
   * One half of the namespace pair. v2 sends it on every namespaced resource,
   * null for a global row. The server strips it from v1 responses, where it
   * reads as null.
   */
  namespace(key: string): string | null {
    return this.apiVersion === "v2" ? this.nullableString(key) : this.omittableString(key);
  }

  /** An informational enum: any string decodes (ENG-50). */
  openEnum<T extends string>(key: string): OpenEnum<T> {
    return this.string(key);
  }

  /**
   * A required string that must be one of `values`: a discriminant the SDK's
   * types branch on (`matched_type`), where an unknown value would make a
   * narrowed type lie, so it is refused rather than passed through (ENG-50).
   */
  oneOf<const T extends string>(key: string, values: readonly T[]): T {
    const value = this.string(key);
    if (!(values as readonly string[]).includes(value)) {
      throw new DecodeFailure(
        this.at(key),
        `expected one of ${values.map((v) => JSON.stringify(v)).join(", ")}, got ${shown(value)}`,
      );
    }
    return value as T;
  }

  /** A required nested object, decoded by `decode` at its own path (`data.tag.slug`). */
  child<T>(key: string, decode: (raw: Raw) => T): T {
    return decode(new Raw(this.object(key), this.at(key), this.apiVersion));
  }

  /** A required key holding a nested object or null. */
  nullableChild<T>(key: string, decode: (raw: Raw) => T): T | null {
    const value = this.present(key, "a JSON object or null");
    if (value === null) {
      return null;
    }
    if (!isRecord(value)) {
      throw this.wrong(key, "a JSON object or null", value);
    }
    return decode(new Raw(value, this.at(key), this.apiVersion));
  }

  /**
   * A required array of objects, each decoded by `decode` at its own path
   * (`data.assignments[1].tag_id`).
   */
  children<T>(key: string, decode: (raw: Raw) => T): T[] {
    const value = this.present(key, "an array of JSON objects");
    if (!Array.isArray(value)) {
      throw this.wrong(key, "an array of JSON objects", value);
    }
    return value.map((item: unknown, index) => {
      const path = `${this.at(key)}[${index}]`;
      if (!isRecord(item)) {
        throw new DecodeFailure(path, `expected a JSON object, got ${jsonType(item)}`);
      }
      return decode(new Raw(item, path, this.apiVersion));
    });
  }

  /** A failure at `key` that a decoder found beyond the field's own type. */
  invalid(key: string, problem: string): DecodeFailure {
    return new DecodeFailure(this.at(key), problem);
  }

  private present(key: string, expected: string): unknown {
    if (!Object.hasOwn(this.raw, key)) {
      throw new DecodeFailure(this.at(key), `missing (expected ${expected})`);
    }
    return this.raw[key];
  }

  private wrong(key: string, expected: string, value: unknown): DecodeFailure {
    return new DecodeFailure(this.at(key), `expected ${expected}, got ${jsonType(value)}`);
  }

  private at(key: string): string {
    return `${this.path}.${key}`;
  }
}
