import { nullableString, numberOr } from "./internal";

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
 * Map the `pagination` object of a list envelope. Transport.many() checks the
 * envelope itself before calling this.
 *
 * @internal
 */
export function parsePagination(raw: Record<string, unknown>): Pagination {
  return {
    limit: numberOr(raw.limit),
    offset: numberOr(raw.offset),
    count: numberOr(raw.count),
    next: nullableString(raw.next),
    previous: nullableString(raw.previous),
  };
}
