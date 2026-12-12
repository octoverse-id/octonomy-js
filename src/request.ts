/**
 * Per-call request options. The checks they go through live in `guards.ts`.
 */

/** A namespace (v2 API): sent as the `X-Namespace-Type` / `X-Namespace-ID` pair. */
export interface Namespace {
  /**
   * The namespace type, e.g. `"merchant"`: printable ASCII with no surrounding
   * whitespace. `"global"` is reserved by the server, which stores at most 100
   * characters.
   */
  type: string;
  /**
   * The namespace id within that type, e.g. `"store-42"`: printable ASCII with
   * no surrounding whitespace. The server stores at most 100 characters.
   */
  id: string;
}

/** Per-call request options, always the last argument of an SDK method. */
export interface RequestOptions {
  /** Overrides the configured actor id for one call (sent as `X-Actor-ID`). */
  actorId?: string;
  /**
   * Aborts the request when the signal fires; the call rejects with
   * `OctonomyTransportError` reason `aborted`. Pass one for a deadline shorter
   * than the client's `timeout`.
   */
  signal?: AbortSignal;
  /**
   * Scopes this one request to a namespace (v2 API only). There is no
   * client-wide default: a namespaced call that forgets it would reach the
   * tenant-wide data instead. A namespaced call must also name the
   * application it is granted (`applicationId` in the method's params), or
   * the server answers 403.
   */
  namespace?: Namespace;
  /**
   * Sent as `X-Request-ID` to correlate this call with server logs; the SDK
   * never invents one. The server stores at most 100 characters.
   */
  requestId?: string;
}

/** The keys a RequestOptions object may hold. */
export const REQUEST_OPTION_KEYS: ReadonlySet<string> = new Set([
  "actorId",
  "signal",
  "namespace",
  "requestId",
] satisfies (keyof RequestOptions)[]);
