import type { Raw } from "./decode";

/** Metadata returned alongside every list response. */
export interface Pagination {
  limit: number;
  offset: number;
  count: number;
  /** Absolute URL of the next page, or null at the end. */
  next: string | null;
  /** Absolute URL of the previous page, or null at the start. */
  previous: string | null;
}

/** The generic list envelope: { data, pagination }. */
export interface Page<T> {
  data: T[];
  pagination: Pagination;
}

/** Shared limit/offset paging controls. */
export interface ListOptions {
  limit?: number;
  offset?: number;
}

/**
 * Decode the `pagination` object of a list envelope, as strictly as a model
 * (ENG-12): `limit`, `offset` and `count` are non-negative integers, and `next`
 * and `previous` a string or null. `walk()` relies on `offset`, so a default
 * here would hide a server or proxy that ignores it.
 *
 * @internal
 */
export function decodePagination(raw: Raw): Pagination {
  return {
    limit: raw.count("limit"),
    offset: raw.count("offset"),
    count: raw.count("count"),
    next: raw.nullableString("next"),
    previous: raw.nullableString("previous"),
  };
}
