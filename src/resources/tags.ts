import { boolOr, nullableRecord, nullableString, numberOr, parseDate, stringOr } from "../internal";
import { body, type Caller, many, none, one, operation, query } from "../operation";
import type { ListOptions, Page } from "../pagination";
import type { RequestOptions } from "../request";

/**
 * The core tagging unit. A tag with a null `applicationId` is shared across the
 * tenant; otherwise it is scoped to one application. `parentId` and
 * `vocabularyId` are set when nested or grouped. `usageCount` is read-only.
 */
export interface Tag {
  id: string;
  tenantId: string;
  applicationId: string | null;
  name: string;
  slug: string;
  type: string;
  description: string | null;
  parentId: string | null;
  vocabularyId: string | null;
  metadata: Record<string, unknown> | null;
  isActive: boolean;
  usageCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/** Body for creating a tag. `name`, `slug`, and `type` are required. */
export interface TagCreateParams {
  name: string;
  slug: string;
  type: string;
  /** The tag's application; null or absent shares it across the tenant. */
  applicationId?: string | null;
  description?: string | null;
  parentId?: string | null;
  vocabularyId?: string | null;
  metadata?: Record<string, unknown> | null;
  isActive?: boolean;
}

/** Query inputs for reading one tag. */
export interface TagGetParams {
  /** Scopes the read to an application; a namespaced read needs it (v2). */
  applicationId?: string;
  /** v2 only: lets a namespaced read reach a global (tenant-shared) tag. */
  includeGlobal?: boolean;
}

/**
 * Body for updating a tag. Only provided fields are sent; `null` clears a
 * nullable field. A tag's application is fixed at creation: sending a
 * different `applicationId` is answered with 409 `scope_immutable`.
 */
export interface TagUpdateParams {
  name?: string;
  slug?: string;
  type?: string;
  applicationId?: string | null;
  description?: string | null;
  parentId?: string | null;
  vocabularyId?: string | null;
  metadata?: Record<string, unknown> | null;
  isActive?: boolean;
}

/** Query inputs for deactivating a tag. */
export interface TagDeleteParams {
  /** Scopes the request to an application; a namespaced delete needs it (v2). */
  applicationId?: string;
}

/** Filters and paging for the tag list. `query` maps to the server's `q`. */
export interface TagListParams extends ListOptions {
  applicationId?: string;
  includeShared?: boolean;
  /** v2 only: lets a namespaced list also return global (tenant-shared) tags. */
  includeGlobal?: boolean;
  isActive?: boolean;
  parentId?: string;
  query?: string;
  slug?: string;
  type?: string;
  vocabularyId?: string;
}

function fromApi(raw: Record<string, unknown>): Tag {
  return {
    id: stringOr(raw.id),
    tenantId: stringOr(raw.tenant_id),
    applicationId: nullableString(raw.application_id),
    name: stringOr(raw.name),
    slug: stringOr(raw.slug),
    type: stringOr(raw.type),
    description: nullableString(raw.description),
    parentId: nullableString(raw.parent_id),
    vocabularyId: nullableString(raw.vocabulary_id),
    metadata: nullableRecord(raw.metadata),
    isActive: boolOr(raw.is_active),
    usageCount: numberOr(raw.usage_count),
    createdAt: parseDate(raw.created_at),
    updatedAt: parseDate(raw.updated_at),
  };
}

const WRITE_FIELDS = {
  name: body("name"),
  slug: body("slug"),
  type: body("type"),
  applicationId: body("application_id"),
  description: body("description"),
  parentId: body("parent_id"),
  vocabularyId: body("vocabulary_id"),
  metadata: body("metadata"),
  isActive: body("is_active"),
} as const;

/** The /tags operations. @internal */
export const TAG_OPERATIONS = {
  create: operation<TagCreateParams, Tag>({
    name: "tags.create",
    method: "POST",
    path: "tags",
    fields: WRITE_FIELDS,
    paramsRequired: true,
    success: [201],
    idempotent: false,
    reread: "tags.list({ slug, type })",
    read: one(fromApi),
  }),
  get: operation<TagGetParams, Tag>({
    name: "tags.get",
    method: "GET",
    path: "tags/{id}",
    segments: ["id"],
    fields: { applicationId: query("application_id"), includeGlobal: query("include_global") },
    success: [200],
    idempotent: true,
    reread: null,
    read: one(fromApi),
  }),
  list: operation<TagListParams, Page<Tag>>({
    name: "tags.list",
    method: "GET",
    path: "tags",
    fields: {
      applicationId: query("application_id"),
      includeShared: query("include_shared"),
      includeGlobal: query("include_global"),
      isActive: query("is_active"),
      parentId: query("parent_id"),
      query: query("q"),
      slug: query("slug"),
      type: query("type"),
      vocabularyId: query("vocabulary_id"),
      limit: query("limit"),
      offset: query("offset"),
    },
    success: [200],
    idempotent: true,
    reread: null,
    read: many(fromApi),
  }),
  update: operation<TagUpdateParams, Tag>({
    name: "tags.update",
    method: "PATCH",
    path: "tags/{id}",
    segments: ["id"],
    fields: WRITE_FIELDS,
    paramsRequired: true,
    success: [200],
    idempotent: false,
    reread: "tags.get({id})",
    read: one(fromApi),
  }),
  delete: operation<TagDeleteParams, void>({
    name: "tags.delete",
    method: "DELETE",
    path: "tags/{id}",
    segments: ["id"],
    fields: { applicationId: query("application_id") },
    success: [204],
    idempotent: false,
    reread: "tags.get({id})",
    read: none,
  }),
};

/** Accesses the /tags endpoints. Reach it via `client.tags`. */
export class TagService {
  readonly #caller: Caller;

  /** @internal */
  constructor(caller: Caller) {
    this.#caller = caller;
  }

  /**
   * Create a tag (POST /tags). A duplicate (type, slug) for the tenant rejects
   * with a ConflictError.
   */
  create(params: TagCreateParams, options?: RequestOptions | null): Promise<Tag> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(TAG_OPERATIONS.create, [params, options], arguments);
  }

  /** Retrieve a tag by id (GET /tags/{id}). */
  get(id: string, params?: TagGetParams | null, options?: RequestOptions | null): Promise<Tag> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(TAG_OPERATIONS.get, [id, params, options], arguments);
  }

  /** List a page of tags (GET /tags). */
  list(params?: TagListParams | null, options?: RequestOptions | null): Promise<Page<Tag>> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(TAG_OPERATIONS.list, [params, options], arguments);
  }

  /** Partially update a tag (PATCH /tags/{id}). */
  update(id: string, params: TagUpdateParams, options?: RequestOptions | null): Promise<Tag> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(TAG_OPERATIONS.update, [id, params, options], arguments);
  }

  /**
   * Deactivate a tag (DELETE /tags/{id}). Octonomy treats deletion as
   * deactivation, which cascades to the tag's aliases.
   */
  delete(
    id: string,
    params?: TagDeleteParams | null,
    options?: RequestOptions | null,
  ): Promise<void> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(TAG_OPERATIONS.delete, [id, params, options], arguments);
  }
}
