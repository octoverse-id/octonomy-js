import type { Raw } from "../decode";
import { body, type Caller, many, none, one, operation, pages, query } from "../operation";
import type { ListOptions, Page, WalkOptions } from "../pagination";
import type { RequestOptions } from "../request";

/**
 * An alternate slug for a tag, returned by `client.aliases` and
 * `tags.listAliases()`. Resolving the alias's slug (`tags.resolve()`) yields
 * its canonical tag, `tagId`, unless a canonical tag or a more specific alias
 * has the same slug, which wins. An alias lives in its tag's tenant and, on
 * v2, in its namespace or the global partition its tag allows.
 */
export interface TagAlias {
  id: string;
  tenantId: string;
  /** The alias's application; null shares it across the tenant. */
  applicationId: string | null;
  /**
   * The namespace the alias belongs to (v2); null for a global alias, and
   * always null on a v1 client, whose server strips it.
   */
  namespaceType: string | null;
  /** The namespace id; null when `namespaceType` is null. */
  namespaceId: string | null;
  /** The canonical tag this alias resolves to. */
  tagId: string;
  name: string;
  slug: string;
  /** Caller-defined JSON; always an object (`{}` when unset). */
  metadata: Record<string, unknown>;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** Body for creating an alias. `tagId`, `name` and `slug` are required. */
export interface TagAliasCreateParams {
  /** The canonical tag the alias resolves to. */
  tagId: string;
  name: string;
  slug: string;
  /** The alias's application; null or absent shares it across the tenant. */
  applicationId?: string | null;
  /** A JSON object; the server refuses null. */
  metadata?: Record<string, unknown>;
  isActive?: boolean;
}

/** Query inputs for reading one alias. */
export interface TagAliasGetParams {
  /** Scopes the read to an application; a token granted only some applications must name one. */
  applicationId?: string;
  /** v2 only: lets a namespaced read reach a global (outside any namespace) alias. */
  includeGlobal?: boolean;
}

/**
 * Inputs for updating an alias. Body fields are sent only when set. `tagId`
 * re-points the alias to another tag in its scope. Every update checks the
 * alias's tag, so while that tag is inactive any update rejects with a
 * ValidationError on `tag_id`: re-point the alias, or reactivate the tag.
 * `applicationId` is not a body field: it is sent as the `application_id`
 * query parameter and names the application the request is scoped to, as for
 * `get()` and `delete()`. An alias's application is fixed at creation; the
 * server answers a move with 409 `scope_immutable`.
 */
export interface TagAliasUpdateParams {
  tagId?: string;
  name?: string;
  slug?: string;
  /** The application the update is scoped to, sent as the `application_id` query parameter. */
  applicationId?: string;
  /** A JSON object; the server refuses null. */
  metadata?: Record<string, unknown>;
  /**
   * True reactivates a deactivated alias. A ConflictError means another
   * active alias has taken its slug meanwhile.
   */
  isActive?: boolean;
}

/** Query inputs for deactivating an alias. */
export interface TagAliasDeleteParams {
  /** Scopes the request to an application; a token granted only some applications must name one. */
  applicationId?: string;
}

/** Filters and paging for the alias list. `query` maps to the server's `q`. */
export interface TagAliasListParams extends ListOptions {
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
  /** v2 only: lets a namespaced list also return global (outside any namespace) aliases. */
  includeGlobal?: boolean;
  isActive?: boolean;
  query?: string;
  slug?: string;
  /** Only the aliases of this tag. */
  tagId?: string;
}

/**
 * Filters for walking every alias: the list's filters, with `pageSize` and
 * `startOffset` in place of `limit` and `offset`.
 */
export interface TagAliasWalkParams
  extends Omit<TagAliasListParams, "limit" | "offset">,
    WalkOptions {}

/** Decode one alias. @internal */
export function aliasFromApi(raw: Raw): TagAlias {
  return {
    id: raw.string("id"),
    tenantId: raw.string("tenant_id"),
    applicationId: raw.nullableString("application_id"),
    namespaceType: raw.namespace("namespace_type"),
    namespaceId: raw.namespace("namespace_id"),
    tagId: raw.string("tag_id"),
    name: raw.string("name"),
    slug: raw.string("slug"),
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
  tagId: query("tag_id"),
} as const;

// The body fields create and update share; each adds its own applicationId.
const BODY_FIELDS = {
  tagId: body("tag_id"),
  name: body("name"),
  slug: body("slug"),
  metadata: body("metadata"),
  isActive: body("is_active"),
} as const;

/** The /tag-aliases operations. @internal */
export const ALIAS_OPERATIONS = {
  create: operation<TagAliasCreateParams, TagAlias>({
    name: "aliases.create",
    method: "POST",
    path: "tag-aliases",
    fields: { ...BODY_FIELDS, applicationId: body("application_id") },
    paramsRequired: true,
    success: [201],
    idempotent: false,
    reread: "aliases.list({ slug })",
    read: one(aliasFromApi),
  }),
  get: operation<TagAliasGetParams, TagAlias>({
    name: "aliases.get",
    method: "GET",
    path: "tag-aliases/{id}",
    segments: ["id"],
    fields: { applicationId: query("application_id"), includeGlobal: query("include_global") },
    success: [200],
    idempotent: true,
    reread: null,
    read: one(aliasFromApi),
  }),
  list: operation<TagAliasListParams, Page<TagAlias>>({
    name: "aliases.list",
    method: "GET",
    path: "tag-aliases",
    fields: { ...LIST_FIELDS, limit: query("limit"), offset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: many(aliasFromApi),
  }),
  walk: operation<TagAliasWalkParams, Page<TagAlias>>({
    name: "aliases.walk",
    method: "GET",
    path: "tag-aliases",
    fields: { ...LIST_FIELDS, pageSize: query("limit"), startOffset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: pages(aliasFromApi),
  }),
  update: operation<TagAliasUpdateParams, TagAlias>({
    name: "aliases.update",
    method: "PATCH",
    path: "tag-aliases/{id}",
    segments: ["id"],
    // As tags.update: the body's application_id can only move the alias (409
    // scope_immutable), so applicationId is the scoping query parameter
    // (docs/spec-divergences.md).
    fields: { ...BODY_FIELDS, applicationId: query("application_id") },
    paramsRequired: true,
    success: [200],
    idempotent: false,
    reread: "aliases.get({id})",
    read: one(aliasFromApi),
  }),
  delete: operation<TagAliasDeleteParams, void>({
    name: "aliases.delete",
    method: "DELETE",
    path: "tag-aliases/{id}",
    segments: ["id"],
    fields: { applicationId: query("application_id") },
    success: [204],
    idempotent: false,
    reread: "aliases.get({id})",
    read: none,
  }),
};

/** Accesses the /tag-aliases endpoints. Reach it via `client.aliases`. */
export class TagAliasService {
  readonly #caller: Caller;

  /** @internal */
  constructor(caller: Caller) {
    this.#caller = caller;
  }

  /**
   * Create an alias for a tag (POST /tag-aliases) and resolve to it. A slug
   * already used in the alias's scope rejects with a ConflictError.
   *
   * A create is not idempotent: when one rejects with `sideEffects:
   * "unknown"` (a timeout, say), the alias may exist. List by `slug` in the
   * same application and namespace before resending it (docs/guide.md,
   * "Reconciling an uncertain write").
   */
  create(params: TagAliasCreateParams, options?: RequestOptions | null): Promise<TagAlias> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(ALIAS_OPERATIONS.create, [params, options], arguments);
  }

  /** Retrieve an alias by id (GET /tag-aliases/{id}). */
  get(
    id: string,
    params?: TagAliasGetParams | null,
    options?: RequestOptions | null,
  ): Promise<TagAlias> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(ALIAS_OPERATIONS.get, [id, params, options], arguments);
  }

  /** List a page of aliases (GET /tag-aliases). */
  list(
    params?: TagAliasListParams | null,
    options?: RequestOptions | null,
  ): Promise<Page<TagAlias>> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(ALIAS_OPERATIONS.list, [params, options], arguments);
  }

  /**
   * Walk every alias the filters match (GET /tag-aliases, page by page),
   * yielding one at a time, as `tags.walk()` does.
   */
  walk(
    params?: TagAliasWalkParams | null,
    options?: RequestOptions | null,
  ): AsyncIterableIterator<TagAlias> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.walk(ALIAS_OPERATIONS.walk, [params, options], arguments);
  }

  /** Partially update an alias (PATCH /tag-aliases/{id}). */
  update(
    id: string,
    params: TagAliasUpdateParams,
    options?: RequestOptions | null,
  ): Promise<TagAlias> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(ALIAS_OPERATIONS.update, [id, params, options], arguments);
  }

  /**
   * Deactivate an alias (DELETE /tag-aliases/{id}). Octonomy treats deletion
   * as deactivation: the alias stops resolving and is kept, and
   * `update(id, { isActive: true })` reactivates it while its tag is active.
   * It resolves when the server answers 204, as it does for an alias already
   * inactive.
   */
  delete(
    id: string,
    params?: TagAliasDeleteParams | null,
    options?: RequestOptions | null,
  ): Promise<void> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(ALIAS_OPERATIONS.delete, [id, params, options], arguments);
  }
}
