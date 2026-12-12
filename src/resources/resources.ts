import type { Raw } from "../decode";
import { body, type Caller, many, one, operation, pages, query } from "../operation";
import type { ListOptions, Page, WalkOptions } from "../pagination";
import type { RequestOptions } from "../request";
import {
  type AuditLog,
  auditLogFromApi,
  type ResourceAuditLogsListParams,
  type ResourceAuditLogsWalkParams,
  SCOPED_AUDIT_FIELDS,
} from "./audit-logs";
import { type Tag, tagFromApi } from "./tags";

/**
 * One tag on a resource, returned by `resources.listTags()`: the assignment,
 * with the tag it links.
 */
export interface ResourceTag {
  /** The assignment's id (`Assignment.id`). */
  assignmentId: string;
  /** The assignment's namespace (v2); null for a global one, and always null on v1. */
  namespaceType: string | null;
  /** The namespace id; null when `namespaceType` is null. */
  namespaceId: string | null;
  /** What the assigning call sent as `assignedBy`; null when it sent none. */
  assignedBy: string | null;
  assignedAt: Date;
  tag: Tag;
}

/**
 * Returned by `resources.replaceTags()`. `created` and `removed` count the
 * assignments the call made and deleted; `tags` holds the tags the resource
 * has afterwards in that application and the request's namespace, in no set
 * order. Its global assignments, under a namespaced call, are not included.
 */
export interface ResourceTagsReplaceResult {
  created: number;
  removed: number;
  tags: Tag[];
}

/**
 * Filters and paging for one resource's tags (`resources.listTags()`).
 * `applicationId` is required: a resource's tags are read in one application.
 */
export interface ResourceTagsListParams extends ListOptions {
  /** The application whose assignments are read. */
  applicationId: string;
  /** True also returns the assignments of inactive tags, which are hidden by default. */
  includeInactive?: boolean;
  /** Only tags of this type. */
  type?: string;
  /** v2 only: lets a namespaced call also return global assignments. */
  includeGlobal?: boolean;
}

/**
 * Filters for walking every tag on one resource (`resources.walkTags()`),
 * with `pageSize` and `startOffset` in place of `limit` and `offset`.
 */
export interface ResourceTagsWalkParams
  extends Omit<ResourceTagsListParams, "limit" | "offset">,
    WalkOptions {}

/**
 * Body for setting a resource's tags (`resources.replaceTags()`). The
 * resource gets exactly the union of `tagIds` and the tags `aliasSlugs`
 * resolve to, in that application and the request's namespace; give neither,
 * or empty arrays, to remove every tag it has there. Together they hold at
 * most the server's bulk limit, 200 by default.
 */
export interface ResourceTagsReplaceParams {
  /** The application whose assignments are replaced; other applications' are kept. */
  applicationId: string;
  tagIds?: string[];
  aliasSlugs?: string[];
  /** Recorded on each assignment the call makes, as for `assignments.create()`. */
  assignedBy?: string | null;
}

function resourceTagFromApi(raw: Raw): ResourceTag {
  return {
    assignmentId: raw.string("assignment_id"),
    namespaceType: raw.namespace("namespace_type"),
    namespaceId: raw.namespace("namespace_id"),
    assignedBy: raw.nullableString("assigned_by"),
    assignedAt: raw.date("assigned_at"),
    tag: raw.child("tag", tagFromApi),
  };
}

function replaceResultFromApi(raw: Raw): ResourceTagsReplaceResult {
  return {
    created: raw.count("created"),
    removed: raw.count("removed"),
    tags: raw.children("tags", tagFromApi),
  };
}

// The filters list and walk share; each adds its own paging fields.
const LIST_FIELDS = {
  applicationId: query("application_id"),
  includeInactive: query("include_inactive"),
  type: query("type"),
  includeGlobal: query("include_global"),
} as const;

const SEGMENTS = ["resourceType", "resourceId"] as const;

/** The /resources operations. @internal */
export const RESOURCE_OPERATIONS = {
  listTags: operation<ResourceTagsListParams, Page<ResourceTag>>({
    name: "resources.listTags",
    method: "GET",
    path: "resources/{resourceType}/{resourceId}/tags",
    segments: SEGMENTS,
    fields: { ...LIST_FIELDS, limit: query("limit"), offset: query("offset") },
    paramsRequired: true,
    success: [200],
    idempotent: true,
    reread: null,
    read: many(resourceTagFromApi),
  }),
  walkTags: operation<ResourceTagsWalkParams, Page<ResourceTag>>({
    name: "resources.walkTags",
    method: "GET",
    path: "resources/{resourceType}/{resourceId}/tags",
    segments: SEGMENTS,
    fields: { ...LIST_FIELDS, pageSize: query("limit"), startOffset: query("offset") },
    paramsRequired: true,
    success: [200],
    idempotent: true,
    reread: null,
    read: pages(resourceTagFromApi),
  }),
  replaceTags: operation<ResourceTagsReplaceParams, ResourceTagsReplaceResult>({
    name: "resources.replaceTags",
    method: "POST",
    path: "resources/{resourceType}/{resourceId}/tags",
    segments: SEGMENTS,
    // The resource is named by the path, which wins over any body value
    // (docs/spec-divergences.md), so resource_type and resource_id are not
    // body fields.
    fields: {
      applicationId: body("application_id"),
      tagIds: body("tag_ids"),
      aliasSlugs: body("alias_slugs"),
      assignedBy: body("assigned_by"),
    },
    paramsRequired: true,
    success: [200],
    idempotent: false,
    // As for the assignment writes: a replace also removes inactive tags'
    // assignments, which the list hides unless asked.
    reread:
      "resources.walkTags({resourceType}, {resourceId}, { applicationId, includeInactive: true })",
    read: one(replaceResultFromApi),
  }),
  listAuditLogs: operation<ResourceAuditLogsListParams, Page<AuditLog>>({
    name: "resources.listAuditLogs",
    method: "GET",
    path: "resources/{resourceType}/{resourceId}/audit-logs",
    segments: SEGMENTS,
    fields: { ...SCOPED_AUDIT_FIELDS, limit: query("limit"), offset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: many(auditLogFromApi),
  }),
  walkAuditLogs: operation<ResourceAuditLogsWalkParams, Page<AuditLog>>({
    name: "resources.walkAuditLogs",
    method: "GET",
    path: "resources/{resourceType}/{resourceId}/audit-logs",
    segments: SEGMENTS,
    fields: { ...SCOPED_AUDIT_FIELDS, pageSize: query("limit"), startOffset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: pages(auditLogFromApi),
  }),
};

/**
 * Reads and sets the tags on one of the caller's resources, named by its type
 * and id, and reads its history. Reach it via `client.resources`.
 */
export class ResourceService {
  readonly #caller: Caller;

  /** @internal */
  constructor(caller: Caller) {
    this.#caller = caller;
  }

  /**
   * List a page of the tags on one resource
   * (GET /resources/{resourceType}/{resourceId}/tags), each with its
   * assignment. A resource with no tags is an empty page, not an error.
   */
  listTags(
    resourceType: string,
    resourceId: string,
    params: ResourceTagsListParams,
    options?: RequestOptions | null,
  ): Promise<Page<ResourceTag>> {
    return this.#caller.call(
      RESOURCE_OPERATIONS.listTags,
      [resourceType, resourceId, params, options],
      // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
      arguments,
    );
  }

  /**
   * Walk every tag on one resource (page by page), yielding one at a time, as
   * `tags.walk()` does. Run in the application and namespace of a write whose
   * outcome is unknown, with `includeInactive: true`, it shows what the
   * resource holds: the writes also reach inactive tags' assignments, which
   * the list hides by default.
   */
  walkTags(
    resourceType: string,
    resourceId: string,
    params: ResourceTagsWalkParams,
    options?: RequestOptions | null,
  ): AsyncIterableIterator<ResourceTag> {
    return this.#caller.walk(
      RESOURCE_OPERATIONS.walkTags,
      [resourceType, resourceId, params, options],
      // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
      arguments,
    );
  }

  /**
   * Set the tags on one resource (POST /resources/{resourceType}/{resourceId}/tags):
   * assign the tags named and remove every other. It acts in one application
   * and in the request's namespace only: assignments in other applications,
   * or global ones under a namespaced call, are kept. With no tags named it
   * removes them all.
   *
   * The call is all or nothing: a tag id the request may not assign or an
   * alias slug that resolves to none rejects with a ValidationError and
   * changes nothing. Removed assignments are deleted, as `assignments.remove()`
   * deletes them.
   */
  replaceTags(
    resourceType: string,
    resourceId: string,
    params: ResourceTagsReplaceParams,
    options?: RequestOptions | null,
  ): Promise<ResourceTagsReplaceResult> {
    return this.#caller.call(
      RESOURCE_OPERATIONS.replaceTags,
      [resourceType, resourceId, params, options],
      // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
      arguments,
    );
  }

  /**
   * List a page of one resource's history
   * (GET /resources/{resourceType}/{resourceId}/audit-logs), newest first:
   * the assignments made and removed on it. Needs a token with the
   * `audit:read` scope. A resource with no history is an empty page.
   */
  listAuditLogs(
    resourceType: string,
    resourceId: string,
    params?: ResourceAuditLogsListParams | null,
    options?: RequestOptions | null,
  ): Promise<Page<AuditLog>> {
    return this.#caller.call(
      RESOURCE_OPERATIONS.listAuditLogs,
      [resourceType, resourceId, params, options],
      // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
      arguments,
    );
  }

  /**
   * Walk one resource's whole history
   * (GET /resources/{resourceType}/{resourceId}/audit-logs, page by page),
   * newest first, yielding one row at a time, as `auditLogs.walk()` does.
   */
  walkAuditLogs(
    resourceType: string,
    resourceId: string,
    params?: ResourceAuditLogsWalkParams | null,
    options?: RequestOptions | null,
  ): AsyncIterableIterator<AuditLog> {
    return this.#caller.walk(
      RESOURCE_OPERATIONS.walkAuditLogs,
      [resourceType, resourceId, params, options],
      // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
      arguments,
    );
  }
}
