/**
 * The part of the WHATWG `fetch` API the SDK calls. Node.js's global `fetch`
 * (Node ≥22) fits it, and so does the `undici` package's own `fetch`, so a
 * wrapper (logging, metrics, a proxy dispatcher) can be injected through
 * `OctonomyConfig.fetch`.
 *
 * The types are structural on purpose: the SDK's declarations depend on neither
 * the DOM lib nor `undici-types`, so any `fetch` with this shape is accepted.
 *
 * ```ts
 * const client = new Octonomy({
 *   baseUrl, token, tenantId,
 *   fetch: (url, init) => {
 *     console.log(init.method, url);
 *     return fetch(url, init);
 *   },
 * });
 * ```
 */
export type FetchLike = (input: string, init: FetchLikeInit) => Promise<FetchLikeResponse>;

/** The request the SDK hands to a `FetchLike`. */
export interface FetchLikeInit {
  /** The HTTP method, upper case. */
  method: string;
  /** Request headers, including `Authorization`: never log this object raw. */
  headers: Record<string, string>;
  /** The JSON request body, when the request has one. */
  body?: string;
  /** Fires when the client's timeout elapses or the caller's own `signal` aborts. */
  signal: AbortSignal;
  /** The redirect mode; when absent, the `fetch` default applies. */
  redirect?: "follow" | "manual" | "error";
}

/** The parts of a `fetch` `Response` the SDK reads. */
export interface FetchLikeResponse {
  readonly status: number;
  readonly type: string;
  readonly headers: { get(name: string): string | null };
  readonly body: FetchLikeBody | null;
}

/** A response body stream (a WHATWG `ReadableStream` of bytes). */
export interface FetchLikeBody {
  getReader(): FetchLikeBodyReader;
}

/** The reader the SDK takes from a response body. */
export interface FetchLikeBodyReader {
  read(): Promise<FetchLikeReadResult>;
  cancel(reason?: unknown): Promise<void>;
  releaseLock(): void;
}

/** One read from a response body. */
export type FetchLikeReadResult =
  | { done: false; value: Uint8Array }
  | { done: true; value?: Uint8Array | undefined };
