import type { Raw } from "../decode";
import { body, type Caller, many, none, one, operation, pages, query } from "../operation";
import type { ListOptions, Page, WalkOptions } from "../pagination";
import type { RequestOptions } from "../request";

/**
 * A tenant-scoped grouping for tags. A vocabulary with a null `applicationId` is
 * shared across all applications in the tenant; otherwise it is scoped to one.
 */
export interface Vocabulary {
  id: string;
  tenantId: string;
  /** The vocabulary's application; null shares it across the tenant. */
  applicationId: string | null;
  /**
   * The namespace the vocabulary belongs to (v2), such as `{ type: "merchant", id }`
   * split into two fields; both are null for a global vocabulary and always null on
   * a v1 client, whose server strips them.
   */
  namespaceType: string | null;
  /** The namespace id; null when `namespaceType` is null. */
  namespaceId: string | null;
  name: string;
  slug: string;
  description: string | null;
  /** Caller-defined JSON; always an object (`{}` when unset). */
  metadata: Record<string, unknown>;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** Body for creating a vocabulary. `name` and `slug` are required. */
export interface VocabularyCreateParams {
  name: string;
  slug: string;
  /** The vocabulary's application; null or absent shares it across the tenant. */
  applicationId?: string | null;
  description?: string | null;
  /** A JSON object; the server refuses null. */
  metadata?: Record<string, unknown>;
  isActive?: boolean;
}

/**
 * Inputs for updating a vocabulary. Body fields are sent only when set, and `null`
 * clears a nullable one. `applicationId` is not a body field: it is sent as the
 * `application_id` query parameter and names the application the request is
 * scoped to, as for `get()` and `delete()` (a token granted only some
 * applications must name one). It cannot move the vocabulary: its application
 * is fixed at creation, and the server answers a move with 409
 * `scope_immutable`.
 */
export interface VocabularyUpdateParams {
  name?: string;
  slug?: string;
  /** The application the update is scoped to, sent as the `application_id` query parameter. */
  applicationId?: string;
  description?: string | null;
  /** A JSON object; the server refuses null. */
  metadata?: Record<string, unknown>;
  isActive?: boolean;
}

/** Filters and paging for the vocabulary list. */
export interface VocabularyListParams extends ListOptions {
  /**
   * Only this application's rows, and the rows shared across the tenant
   * unless `includeShared` is false.
   */
  applicationId?: string;
  /**
   * With `applicationId`, false leaves out the rows shared across the tenant
   * (those with no application). Default true.
   */
  includeShared?: boolean;
  /** v2 only: lets a namespaced list also return global (outside any namespace) vocabularies. */
  includeGlobal?: boolean;
  isActive?: boolean;
  /** Free-text search, sent as the server's `q`. */
  query?: string;
  slug?: string;
}

/**
 * Filters for walking every vocabulary: the list's filters, with `pageSize`
 * and `startOffset` in place of `limit` and `offset`.
 */
export interface VocabularyWalkParams
  extends Omit<VocabularyListParams, "limit" | "offset">,
    WalkOptions {}

/** Query inputs for reading one vocabulary. */
export interface VocabularyGetParams {
  /** Scopes the read to an application; a token granted only some applications must name one. */
  applicationId?: string;
  /** v2 only: lets a namespaced read reach a global (outside any namespace) vocabulary. */
  includeGlobal?: boolean;
}

/** Query inputs for deactivating a vocabulary. */
export interface VocabularyDeleteParams {
  /** Scopes the request to an application; a token granted only some applications must name one. */
  applicationId?: string;
}

function fromApi(raw: Raw): Vocabulary {
  return {
    id: raw.string("id"),
    tenantId: raw.string("tenant_id"),
    applicationId: raw.nullableString("application_id"),
    namespaceType: raw.namespace("namespace_type"),
    namespaceId: raw.namespace("namespace_id"),
    name: raw.string("name"),
    slug: raw.string("slug"),
    description: raw.nullableString("description"),
    metadata: raw.object("metadata"),
    isActive: raw.bool("is_active"),
    createdAt: raw.date("created_at"),
    updatedAt: raw.date("updated_at"),
  };
}

// The filters list and walk share; each adds its own paging fields.
const LIST_FIELDS = {
  applicationId: query("application_id"),
  includeShared: query("include_shared"),
  includeGlobal: query("include_global"),
  isActive: query("is_active"),
  query: query("q"),
  slug: query("slug"),
} as const;

// The body fields create and update share; each adds its own applicationId.
const BODY_FIELDS = {
  name: body("name"),
  slug: body("slug"),
  description: body("description"),
  metadata: body("metadata"),
  isActive: body("is_active"),
} as const;

/** The /vocabularies operations. @internal */
export const VOCABULARY_OPERATIONS = {
  create: operation<VocabularyCreateParams, Vocabulary>({
    name: "vocabularies.create",
    method: "POST",
    path: "vocabularies",
    fields: { ...BODY_FIELDS, applicationId: body("application_id") },
    paramsRequired: true,
    success: [201],
    idempotent: false,
    reread: "vocabularies.list({ slug })",
    read: one(fromApi),
  }),
  get: operation<VocabularyGetParams, Vocabulary>({
    name: "vocabularies.get",
    method: "GET",
    path: "vocabularies/{id}",
    segments: ["id"],
    fields: { applicationId: query("application_id"), includeGlobal: query("include_global") },
    success: [200],
    idempotent: true,
    reread: null,
    read: one(fromApi),
  }),
  list: operation<VocabularyListParams, Page<Vocabulary>>({
    name: "vocabularies.list",
    method: "GET",
    path: "vocabularies",
    fields: { ...LIST_FIELDS, limit: query("limit"), offset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: many(fromApi),
  }),
  walk: operation<VocabularyWalkParams, Page<Vocabulary>>({
    name: "vocabularies.walk",
    method: "GET",
    path: "vocabularies",
    fields: { ...LIST_FIELDS, pageSize: query("limit"), startOffset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: pages(fromApi),
  }),
  update: operation<VocabularyUpdateParams, Vocabulary>({
    name: "vocabularies.update",
    method: "PATCH",
    path: "vocabularies/{id}",
    segments: ["id"],
    // As for tags: the body application_id can only move the vocabulary, so
    // the SDK sends the scoping query parameter (docs/spec-divergences.md).
    fields: { ...BODY_FIELDS, applicationId: query("application_id") },
    paramsRequired: true,
    success: [200],
    idempotent: false,
    reread: "vocabularies.get({id})",
    read: one(fromApi),
  }),
  delete: operation<VocabularyDeleteParams, void>({
    name: "vocabularies.delete",
    method: "DELETE",
    path: "vocabularies/{id}",
    segments: ["id"],
    fields: { applicationId: query("application_id") },
    success: [204],
    idempotent: false,
    reread: "vocabularies.get({id})",
    read: none,
  }),
};

/** Accesses the /vocabularies endpoints. Reach it via `client.vocabularies`. */
export class VocabularyService {
  readonly #caller: Caller;

  /** @internal */
  constructor(caller: Caller) {
    this.#caller = caller;
  }

  /**
   * Create a vocabulary (POST /vocabularies) and resolve to it. A slug already
   * used in its scope rejects with a ConflictError.
   *
   * A create is not idempotent: when one rejects with `sideEffects:
   * "unknown"` (a timeout, say), the vocabulary may exist. List by `slug` in the
   * same application and namespace before resending it (docs/guide.md,
   * "Reconciling an uncertain write").
   */
  create(params: VocabularyCreateParams, options?: RequestOptions | null): Promise<Vocabulary> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(VOCABULARY_OPERATIONS.create, [params, options], arguments);
  }

  /** Retrieve a vocabulary by id (GET /vocabularies/{id}). */
  get(
    id: string,
    params?: VocabularyGetParams | null,
    options?: RequestOptions | null,
  ): Promise<Vocabulary> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(VOCABULARY_OPERATIONS.get, [id, params, options], arguments);
  }

  /** List a page of vocabularies (GET /vocabularies). */
  list(
    params?: VocabularyListParams | null,
    options?: RequestOptions | null,
  ): Promise<Page<Vocabulary>> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(VOCABULARY_OPERATIONS.list, [params, options], arguments);
  }

  /**
   * Walk every vocabulary the filters match (GET /vocabularies, page by page). Yields one
   * vocabulary at a time and requests the next page only when the current one is
   * used up, so a `break` sends nothing more:
   *
   * ```ts
   * for await (const vocabulary of client.vocabularies.walk({ isActive: true })) {
   *   console.log(vocabulary.slug);
   * }
   * ```
   *
   * The filters and namespace are read when `walk()` is called; a bad one
   * rejects on the first iteration, before anything is sent. A write made
   * during the walk can shift later pages, so an item may be skipped or
   * yielded twice. A failure of a page after the first throws
   * OctonomyWalkInterruptedError, whose `reachedOffset` resumes the walk as
   * `startOffset`.
   */
  walk(
    params?: VocabularyWalkParams | null,
    options?: RequestOptions | null,
  ): AsyncIterableIterator<Vocabulary> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.walk(VOCABULARY_OPERATIONS.walk, [params, options], arguments);
  }

  /** Partially update a vocabulary (PATCH /vocabularies/{id}). */
  update(
    id: string,
    params: VocabularyUpdateParams,
    options?: RequestOptions | null,
  ): Promise<Vocabulary> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(VOCABULARY_OPERATIONS.update, [id, params, options], arguments);
  }

  /**
   * Deactivate a vocabulary (DELETE /vocabularies/{id}). Octonomy treats
   * deletion as deactivation; the record and its history are retained. It
   * resolves when the server answers 204, as it does for a vocabulary already
   * inactive.
   */
  delete(
    id: string,
    params?: VocabularyDeleteParams | null,
    options?: RequestOptions | null,
  ): Promise<void> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(VOCABULARY_OPERATIONS.delete, [id, params, options], arguments);
  }
}
