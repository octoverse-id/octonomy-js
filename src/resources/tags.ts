import type { Raw } from "../decode";
import { body, type Caller, many, none, one, operation, pages, query } from "../operation";
import type { ListOptions, Page, WalkOptions } from "../pagination";
import type { RequestOptions } from "../request";
import { aliasFromApi, type TagAlias } from "./aliases";
import {
  type AuditLog,
  auditLogFromApi,
  SCOPED_AUDIT_FIELDS,
  type TagAuditLogsListParams,
  type TagAuditLogsWalkParams,
} from "./audit-logs";

/**
 * The core tagging unit. A tag with a null `applicationId` is shared across the
 * tenant; otherwise it is scoped to one application. `parentId` and
 * `vocabularyId` are set when nested or grouped. `usageCount` is read-only.
 */
export interface Tag {
  id: string;
  tenantId: string;
  /** The tag's application; null shares it across the tenant. */
  applicationId: string | null;
  /**
   * The namespace the tag belongs to (v2), such as `{ type: "merchant", id }`
   * split into two fields; both are null for a global tag and always null on
   * a v1 client, whose server strips them.
   */
  namespaceType: string | null;
  /** The namespace id; null when `namespaceType` is null. */
  namespaceId: string | null;
  name: string;
  slug: string;
  type: string;
  description: string | null;
  parentId: string | null;
  vocabularyId: string | null;
  /** Caller-defined JSON; always an object (`{}` when unset). */
  metadata: Record<string, unknown>;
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
  /** A JSON object; the server refuses null. */
  metadata?: Record<string, unknown>;
  isActive?: boolean;
}

/** Query inputs for reading one tag. */
export interface TagGetParams {
  /** Scopes the read to an application; a token granted only some applications must name one. */
  applicationId?: string;
  /** v2 only: lets a namespaced read reach a global (outside any namespace) tag. */
  includeGlobal?: boolean;
}

/**
 * Inputs for updating a tag. Body fields are sent only when set, and `null`
 * clears a nullable one. `applicationId` is not a body field: it is sent as the
 * `application_id` query parameter and names the application the request is
 * scoped to, as for `get()` and `delete()` (a token granted only some
 * applications must name one). It cannot move the tag: its application is
 * fixed at creation, and the server answers a move with 409 `scope_immutable`.
 */
export interface TagUpdateParams {
  name?: string;
  slug?: string;
  type?: string;
  /** The application the update is scoped to, sent as the `application_id` query parameter. */
  applicationId?: string;
  description?: string | null;
  parentId?: string | null;
  vocabularyId?: string | null;
  /** A JSON object; the server refuses null. */
  metadata?: Record<string, unknown>;
  isActive?: boolean;
}

/** Query inputs for deactivating a tag. */
export interface TagDeleteParams {
  /** Scopes the request to an application; a token granted only some applications must name one. */
  applicationId?: string;
}

/** Filters and paging for the tag list. `query` maps to the server's `q`. */
export interface TagListParams extends ListOptions {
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
  /** v2 only: lets a namespaced list also return global (outside any namespace) tags. */
  includeGlobal?: boolean;
  isActive?: boolean;
  parentId?: string;
  query?: string;
  slug?: string;
  type?: string;
  vocabularyId?: string;
}

/**
 * Filters for walking every tag: the list's filters, with `pageSize` and
 * `startOffset` in place of `limit` and `offset`.
 */
export interface TagWalkParams extends Omit<TagListParams, "limit" | "offset">, WalkOptions {}

/**
 * One resource a tag is assigned to, returned by `tags.listResources()`: the
 * assignment, seen from the tag.
 */
export interface TagResource {
  /** The application the assignment belongs to. */
  applicationId: string;
  /** The assignment's namespace (v2); null for a global one, and always null on v1. */
  namespaceType: string | null;
  /** The namespace id; null when `namespaceType` is null. */
  namespaceId: string | null;
  resourceType: string;
  resourceId: string;
  /** What the assigning call sent as `assignedBy`; null when it sent none. */
  assignedBy: string | null;
  assignedAt: Date;
}

/**
 * Filters and paging for the resources a tag is assigned to
 * (`tags.listResources()`).
 */
export interface TagResourcesListParams extends ListOptions {
  /**
   * Only the assignments in this application. It also scopes the lookup of the
   * tag: a tag of another application is not found.
   */
  applicationId?: string;
  /** Only resources of this type. */
  resourceType?: string;
  /** v2 only: lets a namespaced call reach a global tag, and its global assignments. */
  includeGlobal?: boolean;
}

/**
 * Filters for walking every resource a tag is assigned to
 * (`tags.walkResources()`), with `pageSize` and `startOffset` in place of
 * `limit` and `offset`.
 */
export interface TagResourcesWalkParams
  extends Omit<TagResourcesListParams, "limit" | "offset">,
    WalkOptions {}

/** Filters and paging for one tag's aliases (`tags.listAliases()`). */
export interface TagAliasesListParams extends ListOptions {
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
}

/**
 * Filters for walking every alias of one tag (`tags.walkAliases()`), with
 * `pageSize` and `startOffset` in place of `limit` and `offset`.
 */
export interface TagAliasesWalkParams
  extends Omit<TagAliasesListParams, "limit" | "offset">,
    WalkOptions {}

/**
 * Which partition `tags.resolve()` searches. `"global"` pins the global
 * partition: the application's global rows when `applicationId` is given, then
 * the tenant-shared ones. From a namespaced request it is also the opt-in to
 * them, for this call only, so `includeGlobal` is not needed with it; like
 * `includeGlobal` it is fail-closed, so a token granted only a namespace
 * still finds nothing there. `"merchant"` pins the request's own namespace,
 * so it needs a namespaced request, and `includeGlobal` does not widen it.
 */
export type ResolutionScope = "global" | "merchant";

/** Inputs for `tags.resolve()`. Only `slug` is required. */
export interface TagResolveParams {
  /** The slug to resolve: a tag's own slug, or an alias's. */
  slug: string;
  /**
   * Resolve within an application: its own rows win over tenant-shared ones.
   * Without it only tenant-shared rows are searched, so a tag or alias scoped
   * to an application is never found.
   */
  applicationId?: string;
  /**
   * Narrow the canonical tags matched to one type, when the slug names tags of
   * several. The server does not filter a match through an alias by it, so
   * check `tag.type` when the type matters.
   */
  type?: string;
  /** Pin the partition searched; omitted, the request's own scope ladder is searched. */
  scope?: ResolutionScope;
  /** v2 only: lets a namespaced resolution fall back to global (outside any namespace) rows. */
  includeGlobal?: boolean;
}

/**
 * What a slug resolved to, from `tags.resolve()`. `tag` is the canonical tag
 * either way. `matchedType` says how it matched: `"tag"` when the slug is the
 * tag's own (`matchedAlias` is null), `"alias"` when it is an alias's
 * (`matchedAlias` is that alias). A canonical tag wins over an alias with the
 * same slug.
 */
export type TagResolution =
  | { matchedType: "tag"; matchedAlias: null; tag: Tag }
  | { matchedType: "alias"; matchedAlias: TagAlias; tag: Tag };

/** Decode one tag. @internal */
export function tagFromApi(raw: Raw): Tag {
  return {
    id: raw.string("id"),
    tenantId: raw.string("tenant_id"),
    applicationId: raw.nullableString("application_id"),
    namespaceType: raw.namespace("namespace_type"),
    namespaceId: raw.namespace("namespace_id"),
    name: raw.string("name"),
    slug: raw.string("slug"),
    type: raw.string("type"),
    description: raw.nullableString("description"),
    // The server omits parent_id and vocabulary_id when they are null instead
    // of sending null: each is a dotted source through a nullable relation
    // ("parent.id"), which DRF skips when it reaches None (octonomy
    // tags/serializers.py, every release since 1.0.0). octonomy-php reads them
    // the same way.
    parentId: raw.omittableString("parent_id"),
    vocabularyId: raw.omittableString("vocabulary_id"),
    metadata: raw.object("metadata"),
    isActive: raw.bool("is_active"),
    usageCount: raw.count("usage_count"),
    createdAt: raw.date("created_at"),
    updatedAt: raw.date("updated_at"),
  };
}

// The discriminant is strict (ENG-50): an unknown matched_type, or an alias on
// the wrong side of it, would make the narrowed type lie, so it is refused. A new
// match type is a breaking server change (docs/versioning.md).
function resolutionFromApi(raw: Raw): TagResolution {
  const matchedType = raw.oneOf("matched_type", ["tag", "alias"]);
  const matchedAlias = raw.nullableChild("matched_alias", aliasFromApi);
  const tag = raw.child("tag", tagFromApi);
  if (matchedType === "tag") {
    if (matchedAlias !== null) {
      throw raw.invalid("matched_alias", 'expected null when matched_type is "tag", got an object');
    }
    return { matchedType, matchedAlias, tag };
  }
  if (matchedAlias === null) {
    throw raw.invalid("matched_alias", 'expected an object when matched_type is "alias", got null');
  }
  return { matchedType, matchedAlias, tag };
}

function tagResourceFromApi(raw: Raw): TagResource {
  return {
    applicationId: raw.string("application_id"),
    namespaceType: raw.namespace("namespace_type"),
    namespaceId: raw.namespace("namespace_id"),
    resourceType: raw.string("resource_type"),
    resourceId: raw.string("resource_id"),
    assignedBy: raw.nullableString("assigned_by"),
    assignedAt: raw.date("assigned_at"),
  };
}

// The filters a tag's resource list and walk share.
const RESOURCES_FIELDS = {
  applicationId: query("application_id"),
  resourceType: query("resource_type"),
  includeGlobal: query("include_global"),
} as const;

// The filters a tag's alias list and walk share.
const ALIASES_FIELDS = {
  applicationId: query("application_id"),
  includeShared: query("include_shared"),
  includeGlobal: query("include_global"),
  isActive: query("is_active"),
} as const;

// The filters list and walk share; each adds its own paging fields.
const LIST_FIELDS = {
  applicationId: query("application_id"),
  includeShared: query("include_shared"),
  includeGlobal: query("include_global"),
  isActive: query("is_active"),
  parentId: query("parent_id"),
  query: query("q"),
  slug: query("slug"),
  type: query("type"),
  vocabularyId: query("vocabulary_id"),
} as const;

// The body fields create and update share; each adds its own applicationId.
const BODY_FIELDS = {
  name: body("name"),
  slug: body("slug"),
  type: body("type"),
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
    fields: { ...BODY_FIELDS, applicationId: body("application_id") },
    paramsRequired: true,
    success: [201],
    idempotent: false,
    reread: "tags.list({ slug, type })",
    read: one(tagFromApi),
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
    read: one(tagFromApi),
  }),
  list: operation<TagListParams, Page<Tag>>({
    name: "tags.list",
    method: "GET",
    path: "tags",
    fields: { ...LIST_FIELDS, limit: query("limit"), offset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: many(tagFromApi),
  }),
  walk: operation<TagWalkParams, Page<Tag>>({
    name: "tags.walk",
    method: "GET",
    path: "tags",
    fields: { ...LIST_FIELDS, pageSize: query("limit"), startOffset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: pages(tagFromApi),
  }),
  update: operation<TagUpdateParams, Tag>({
    name: "tags.update",
    method: "PATCH",
    path: "tags/{id}",
    segments: ["id"],
    // v2 declares application_id both in the query and in the body; the body
    // one can only move the tag (409 scope_immutable), so the SDK sends the
    // scoping query parameter, as octonomy-php does (docs/spec-divergences.md).
    fields: { ...BODY_FIELDS, applicationId: query("application_id") },
    paramsRequired: true,
    success: [200],
    idempotent: false,
    reread: "tags.get({id})",
    read: one(tagFromApi),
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
  listAliases: operation<TagAliasesListParams, Page<TagAlias>>({
    name: "tags.listAliases",
    method: "GET",
    path: "tags/{tagId}/aliases",
    segments: ["tagId"],
    fields: { ...ALIASES_FIELDS, limit: query("limit"), offset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: many(aliasFromApi),
  }),
  walkAliases: operation<TagAliasesWalkParams, Page<TagAlias>>({
    name: "tags.walkAliases",
    method: "GET",
    path: "tags/{tagId}/aliases",
    segments: ["tagId"],
    fields: { ...ALIASES_FIELDS, pageSize: query("limit"), startOffset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: pages(aliasFromApi),
  }),
  listResources: operation<TagResourcesListParams, Page<TagResource>>({
    name: "tags.listResources",
    method: "GET",
    path: "tags/{tagId}/resources",
    segments: ["tagId"],
    fields: { ...RESOURCES_FIELDS, limit: query("limit"), offset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: many(tagResourceFromApi),
  }),
  walkResources: operation<TagResourcesWalkParams, Page<TagResource>>({
    name: "tags.walkResources",
    method: "GET",
    path: "tags/{tagId}/resources",
    segments: ["tagId"],
    fields: { ...RESOURCES_FIELDS, pageSize: query("limit"), startOffset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: pages(tagResourceFromApi),
  }),
  listAuditLogs: operation<TagAuditLogsListParams, Page<AuditLog>>({
    name: "tags.listAuditLogs",
    method: "GET",
    path: "tags/{tagId}/audit-logs",
    segments: ["tagId"],
    fields: { ...SCOPED_AUDIT_FIELDS, limit: query("limit"), offset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: many(auditLogFromApi),
  }),
  walkAuditLogs: operation<TagAuditLogsWalkParams, Page<AuditLog>>({
    name: "tags.walkAuditLogs",
    method: "GET",
    path: "tags/{tagId}/audit-logs",
    segments: ["tagId"],
    fields: { ...SCOPED_AUDIT_FIELDS, pageSize: query("limit"), startOffset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: pages(auditLogFromApi),
  }),
  resolve: operation<TagResolveParams, TagResolution>({
    name: "tags.resolve",
    method: "GET",
    path: "tag-resolution",
    fields: {
      slug: query("slug"),
      applicationId: query("application_id"),
      type: query("type"),
      scope: query("scope"),
      includeGlobal: query("include_global"),
    },
    paramsRequired: true,
    success: [200],
    idempotent: true,
    reread: null,
    read: one(resolutionFromApi),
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
   * Create a tag (POST /tags) and resolve to it. A duplicate (type, slug) for
   * the tenant rejects with a ConflictError.
   *
   * A create is not idempotent: when one rejects with `sideEffects:
   * "unknown"` (a timeout, say), the tag may exist. List by `type` and `slug` in the
   * same application and namespace before resending it (docs/guide.md,
   * "Reconciling an uncertain write").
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

  /**
   * Walk every tag the filters match (GET /tags, page by page). Yields one
   * tag at a time and requests the next page only when the current one is
   * used up, so a `break` sends nothing more:
   *
   * ```ts
   * for await (const tag of client.tags.walk({ type: "label" })) {
   *   console.log(tag.slug);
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
  walk(params?: TagWalkParams | null, options?: RequestOptions | null): AsyncIterableIterator<Tag> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.walk(TAG_OPERATIONS.walk, [params, options], arguments);
  }

  /** Partially update a tag (PATCH /tags/{id}). */
  update(id: string, params: TagUpdateParams, options?: RequestOptions | null): Promise<Tag> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(TAG_OPERATIONS.update, [id, params, options], arguments);
  }

  /**
   * Deactivate a tag (DELETE /tags/{id}). Octonomy treats deletion as
   * deactivation, which cascades to the tag's aliases. It resolves when the
   * server answers 204, as it does for a tag already inactive; the tag stays
   * readable with `isActive: false`.
   */
  delete(
    id: string,
    params?: TagDeleteParams | null,
    options?: RequestOptions | null,
  ): Promise<void> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(TAG_OPERATIONS.delete, [id, params, options], arguments);
  }

  /** List a page of one tag's aliases (GET /tags/{tagId}/aliases). */
  listAliases(
    tagId: string,
    params?: TagAliasesListParams | null,
    options?: RequestOptions | null,
  ): Promise<Page<TagAlias>> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(TAG_OPERATIONS.listAliases, [tagId, params, options], arguments);
  }

  /**
   * Walk every alias of one tag (GET /tags/{tagId}/aliases, page by page),
   * yielding one at a time, as `walk()` does.
   */
  walkAliases(
    tagId: string,
    params?: TagAliasesWalkParams | null,
    options?: RequestOptions | null,
  ): AsyncIterableIterator<TagAlias> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.walk(TAG_OPERATIONS.walkAliases, [tagId, params, options], arguments);
  }

  /**
   * List a page of the resources one tag is assigned to
   * (GET /tags/{tagId}/resources): its assignments in the request's
   * namespace, and the global ones too with `includeGlobal`. An unknown tag,
   * or one the call's application or namespace cannot see, rejects with a
   * NotFoundError.
   */
  listResources(
    tagId: string,
    params?: TagResourcesListParams | null,
    options?: RequestOptions | null,
  ): Promise<Page<TagResource>> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(TAG_OPERATIONS.listResources, [tagId, params, options], arguments);
  }

  /**
   * Walk every resource one tag is assigned to (GET /tags/{tagId}/resources,
   * page by page), yielding one at a time, as `walk()` does.
   */
  walkResources(
    tagId: string,
    params?: TagResourcesWalkParams | null,
    options?: RequestOptions | null,
  ): AsyncIterableIterator<TagResource> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.walk(TAG_OPERATIONS.walkResources, [tagId, params, options], arguments);
  }

  /**
   * List a page of one tag's history (GET /tags/{tagId}/audit-logs), newest
   * first: the rows recorded against the tag, its aliases' and assignments'
   * included. Needs a token with the `audit:read` scope. The server does not
   * look the tag up, so a UUID naming no tag lists an empty page; an id that
   * is not a UUID matches no route and rejects with a NotFoundError.
   */
  listAuditLogs(
    tagId: string,
    params?: TagAuditLogsListParams | null,
    options?: RequestOptions | null,
  ): Promise<Page<AuditLog>> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(TAG_OPERATIONS.listAuditLogs, [tagId, params, options], arguments);
  }

  /**
   * Walk one tag's whole history (GET /tags/{tagId}/audit-logs, page by
   * page), newest first, yielding one row at a time, as `auditLogs.walk()`
   * does.
   */
  walkAuditLogs(
    tagId: string,
    params?: TagAuditLogsWalkParams | null,
    options?: RequestOptions | null,
  ): AsyncIterableIterator<AuditLog> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.walk(TAG_OPERATIONS.walkAuditLogs, [tagId, params, options], arguments);
  }

  /**
   * Resolve a slug to its canonical tag (GET /tag-resolution), through the tag's
   * own slug or an alias's:
   *
   * ```ts
   * const found = await client.tags.resolve({ slug: "scarlet" });
   * if (found.matchedType === "alias") {
   *   console.log(`${found.matchedAlias.slug} is an alias of ${found.tag.slug}`);
   * }
   * ```
   *
   * A slug that matches nothing rejects with a ValidationError whose `details`
   * carry `slug`, not a NotFoundError. It is deliberately the same answer as a
   * match in a partition the request may not see. A slug that names canonical
   * tags of several types rejects with a ValidationError whose `details` carry
   * `type`: pass `type`. (The server's `ambiguous_resolution`, an
   * AmbiguousResolutionError, guards an application-axis tie that server
   * 3.2.2 cannot produce over HTTP.)
   */
  resolve(params: TagResolveParams, options?: RequestOptions | null): Promise<TagResolution> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(TAG_OPERATIONS.resolve, [params, options], arguments);
  }
}
