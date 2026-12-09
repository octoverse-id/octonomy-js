import type { Raw } from "./decode";
import { OctonomyError, OctonomyTransportError } from "./errors";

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
 * Paging controls for a `walk()`, in place of a list's `limit` and `offset`.
 */
export interface WalkOptions {
  /**
   * Items per request, sent as `limit`. Defaults to 200, the most the server
   * serves in one page; a larger value is served as 200.
   */
  pageSize?: number;
  /**
   * The offset of the first item to yield, sent as `offset`. Defaults to 0.
   * Pass an interrupted walk's `reachedOffset` to resume it.
   */
  startOffset?: number;
}

/**
 * The largest page the server serves: `max_limit` of every list view's
 * paginator (octonomy/core/pagination.py, server 3.2.2). The specs state no
 * maximum, so this is read from the server's source (ENG-12).
 *
 * @internal
 */
export const MAX_PAGE_SIZE = 200;

/** What one walk needs from its caller. @internal */
export interface WalkSteps<T> {
  /** The offset of the first page. */
  readonly startOffset: number;
  /** Fetch the page at an offset; rejects as `list()` would. */
  page(offset: number): Promise<Page<T>>;
  /** The error to throw now if the caller's signal has aborted, else null. */
  aborted(offset: number): OctonomyTransportError | null;
  /** Wrap the failure of a page after the first. */
  interrupted(offset: number, cause: OctonomyError): OctonomyError;
}

/**
 * Yield every item from `startOffset` on, one request per page; the one
 * implementation behind every `walk()` (decision 6, DES-2, CEO-RV4).
 *
 * - The walk advances by the items it received and never requests the
 *   `next` URL, which is absolute and could carry the token to another host.
 *   The transport checks that each page is at the offset asked for.
 * - It ends at `next === null` or an empty page, so it terminates even when
 *   `next` keeps pointing on.
 * - A first-page failure rejects as `list()` would. A caller abort is never
 *   wrapped, and is checked before each item, so a walk aborted part-way
 *   through a page stops there instead of yielding the rest. Any other
 *   failure of a later page is wrapped with the offset to resume from.
 *
 * @internal
 */
export async function* walkPages<T>(steps: WalkSteps<T>): AsyncGenerator<T, void, undefined> {
  let offset = steps.startOffset;
  for (let first = true; ; first = false) {
    let page: Page<T>;
    try {
      page = await steps.page(offset);
    } catch (error) {
      if (first || isAbort(error) || !(error instanceof OctonomyError)) {
        throw error;
      }
      throw steps.interrupted(offset, error);
    }
    for (const item of page.data) {
      const aborted = steps.aborted(offset);
      if (aborted !== null) {
        throw aborted;
      }
      yield item;
      offset += 1;
    }
    if (page.data.length === 0 || page.pagination.next === null) {
      return;
    }
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof OctonomyTransportError && error.reason === "aborted";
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
