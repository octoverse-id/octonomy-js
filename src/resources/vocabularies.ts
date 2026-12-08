import { boolOr, nullableRecord, nullableString, parseDate, stringOr } from "../internal";
import { body, type Caller, many, none, one, operation, query } from "../operation";
import type { ListOptions, Page } from "../pagination";
import type { RequestOptions } from "../request";

/**
 * A tenant-scoped grouping for tags. A vocabulary with a null `applicationId` is
 * shared across all applications in the tenant; otherwise it is scoped to one.
 */
export interface Vocabulary {
  id: string;
  tenantId: string;
  applicationId: string | null;
  name: string;
  slug: string;
  description: string | null;
  metadata: Record<string, unknown> | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** Body for creating a vocabulary. `name` and `slug` are required. */
export interface VocabularyCreateParams {
  name: string;
  slug: string;
  applicationId?: string | null;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
  isActive?: boolean;
}

/** Body for updating a vocabulary. Only provided fields are sent. */
export interface VocabularyUpdateParams {
  name?: string;
  slug?: string;
  applicationId?: string | null;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
  isActive?: boolean;
}

/** Filters and paging for the vocabulary list. */
export interface VocabularyListParams extends ListOptions {
  applicationId?: string;
  includeShared?: boolean;
  /** v2 only: lets a namespaced list also return global (tenant-shared) vocabularies. */
  includeGlobal?: boolean;
  isActive?: boolean;
  /** Free-text search, sent as the server's `q`. */
  query?: string;
  slug?: string;
}

/** Query inputs for reading one vocabulary. */
export interface VocabularyGetParams {
  /** Scopes the read to an application; a namespaced read needs it (v2). */
  applicationId?: string;
  /** v2 only: lets a namespaced read reach a global (tenant-shared) vocabulary. */
  includeGlobal?: boolean;
}

/** Query inputs for deactivating a vocabulary. */
export interface VocabularyDeleteParams {
  /** Scopes the request to an application; a namespaced delete needs it (v2). */
  applicationId?: string;
}

function fromApi(raw: Record<string, unknown>): Vocabulary {
  return {
    id: stringOr(raw.id),
    tenantId: stringOr(raw.tenant_id),
    applicationId: nullableString(raw.application_id),
    name: stringOr(raw.name),
    slug: stringOr(raw.slug),
    description: nullableString(raw.description),
    metadata: nullableRecord(raw.metadata),
    isActive: boolOr(raw.is_active),
    createdAt: parseDate(raw.created_at),
    updatedAt: parseDate(raw.updated_at),
  };
}

const WRITE_FIELDS = {
  name: body("name"),
  slug: body("slug"),
  applicationId: body("application_id"),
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
    fields: WRITE_FIELDS,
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
    fields: {
      applicationId: query("application_id"),
      includeShared: query("include_shared"),
      includeGlobal: query("include_global"),
      isActive: query("is_active"),
      query: query("q"),
      slug: query("slug"),
      limit: query("limit"),
      offset: query("offset"),
    },
    success: [200],
    idempotent: true,
    reread: null,
    read: many(fromApi),
  }),
  update: operation<VocabularyUpdateParams, Vocabulary>({
    name: "vocabularies.update",
    method: "PATCH",
    path: "vocabularies/{id}",
    segments: ["id"],
    fields: WRITE_FIELDS,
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

  /** Create a vocabulary (POST /vocabularies). */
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
   * deletion as deactivation; the record and its history are retained.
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
