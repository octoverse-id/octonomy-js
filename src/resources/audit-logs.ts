import type { OpenEnum, Raw } from "../decode";
import { type Caller, many, operation, pages, query } from "../operation";
import type { ListOptions, Page, WalkOptions } from "../pagination";
import type { RequestOptions } from "../request";

/**
 * The mutations Octonomy 3.2.2 records. Open (ENG-50): a newer server's
 * action decodes as a plain string.
 */
export type AuditAction = OpenEnum<
  | "tag.created"
  | "tag.updated"
  | "tag.deactivated"
  | "tag_alias.created"
  | "tag_alias.updated"
  | "tag_alias.deactivated"
  | "vocabulary.created"
  | "vocabulary.updated"
  | "vocabulary.deactivated"
  | "assignment.created"
  | "assignment.removed"
>;

/**
 * The kinds of row an audit entry is about. Open (ENG-50). An assignment's
 * entity type is `tag_assignment`, while its actions are spelled
 * `assignment.created` and `assignment.removed`.
 */
export type AuditEntityType = OpenEnum<"tag" | "tag_alias" | "vocabulary" | "tag_assignment">;

/**
 * One row of Octonomy's append-only mutation history. The server writes these
 * itself as it applies a change made through the API or its admin console, so
 * they are only ever read. Reading
 * them needs a token with the `audit:read` scope; without it every audit-log
 * call rejects with a ForbiddenError.
 */
export interface AuditLog {
  id: string;
  tenantId: string;
  /** The application of the row that changed; null for a tenant-shared one. */
  applicationId: string | null;
  /** The namespace of the row that changed (v2); null for a global one, and always null on v1. */
  namespaceType: string | null;
  /** The namespace id; null when `namespaceType` is null. */
  namespaceId: string | null;
  /** What happened, e.g. `"tag.updated"`. */
  action: AuditAction;
  /** The kind of row that changed. */
  entityType: AuditEntityType;
  /** The id of the row that changed. */
  entityId: string;
  /** The tag the row concerns; null where none does, as for a vocabulary. */
  tagId: string | null;
  /** The resource an assignment row concerns; null on every other row. */
  resourceType: string | null;
  /** The resource's id; null on every row but an assignment's. */
  resourceId: string | null;
  /**
   * Who the mutation is attributed to: the `actorId` the writing call sent
   * (`X-Actor-ID`), or else the name of the token's service client;
   * `admin:<username>` for a change made in the server's admin console.
   */
  actorId: string | null;
  /**
   * The request that made the mutation: the `requestId` the writing call
   * sent (`X-Request-ID`), or else one the server generated (`req_…`).
   */
  requestId: string | null;
  /**
   * Shared by every row one request wrote: a bulk call or `replaceTags()`
   * writes one row per assignment it touches, all with the same
   * `operationId`. Filter by it to read one operation whole.
   */
  operationId: string;
  /**
   * What changed, as the server records it: usually `before` and `after`
   * objects holding the changed fields (a create has `after` alone, a
   * removal `before` alone), with other keys on some rows, such as
   * `cascaded_alias_ids` when deactivating a tag deactivated its aliases.
   */
  changes: Record<string, unknown>;
  /** Extra context the server may record; empty on every row 3.2.2 writes. */
  metadata: Record<string, unknown>;
  createdAt: Date;
}

/**
 * Filters and paging for the audit log (`auditLogs.list()`). Every filter is
 * an exact match, and filters combine with AND; the server ignores one set to
 * an empty string. Rows come newest first.
 */
export interface AuditLogListParams extends ListOptions {
  /**
   * Only rows attributed to this actor (`AuditLog.actorId`). This filters the
   * history; it does not attribute this request. To send this request's own
   * `X-Actor-ID`, pass `actorId` in the options, the last argument.
   */
  actorId?: string;
  /** Only rows with this action, e.g. `"tag.updated"`. */
  action?: AuditAction;
  /** Only rows about this kind of entity. */
  entityType?: AuditEntityType;
  /** Only rows about the entity with this id. */
  entityId?: string;
  /**
   * Only rows in this application, matched exactly: rows with no application
   * never match. A namespaced call must name the application it is granted,
   * or the server answers 403 (ForbiddenError).
   */
  applicationId?: string;
  /**
   * Only rows recorded against this tag: its own, and those of its aliases
   * and assignments (an alias moved to another tag is recorded against that
   * tag from then on). Must be a UUID: on 3.2.2 any other value answers HTTP
   * 500, not an empty page.
   */
  tagId?: string;
  /** Only rows about assignments to resources of this type. */
  resourceType?: string;
  /** Only rows about assignments to resources with this id. */
  resourceId?: string;
  /**
   * Only rows one request wrote (`AuditLog.operationId`). Must be a UUID:
   * on 3.2.2 any other value answers HTTP 500, not an empty page.
   */
  operationId?: string;
  /**
   * v2 only: lets a namespaced call also return global rows, those of the
   * named `applicationId` only (tenant-shared rows have none). Fail-closed: a
   * token granted only the namespace gets no global rows.
   */
  includeGlobal?: boolean;
}

/**
 * Filters for walking the audit log (`auditLogs.walk()`), with `pageSize`
 * and `startOffset` in place of `limit` and `offset`.
 */
export interface AuditLogWalkParams
  extends Omit<AuditLogListParams, "limit" | "offset">,
    WalkOptions {}

/**
 * Filters and paging for one tag's history (`tags.listAuditLogs()`): the
 * filters the server declares on that route. Rows come newest first.
 */
export interface TagAuditLogsListParams extends ListOptions {
  /**
   * Only rows attributed to this actor (`AuditLog.actorId`). This filters the
   * history; it does not attribute this request. To send this request's own
   * `X-Actor-ID`, pass `actorId` in the options, the last argument.
   */
  actorId?: string;
  /** Only rows with this action, e.g. `"assignment.created"`. */
  action?: AuditAction;
  /**
   * Only rows in this application, matched exactly: rows with no application
   * never match. A namespaced call must name the application it is granted,
   * or the server answers 403 (ForbiddenError).
   */
  applicationId?: string;
  /**
   * Only rows one request wrote (`AuditLog.operationId`). Must be a UUID:
   * on 3.2.2 any other value answers HTTP 500, not an empty page.
   */
  operationId?: string;
  /**
   * v2 only: lets a namespaced call also return global rows, those of the
   * named `applicationId` only (tenant-shared rows have none). Fail-closed: a
   * token granted only the namespace gets no global rows.
   */
  includeGlobal?: boolean;
}

/** Filters for walking one tag's history (`tags.walkAuditLogs()`). */
export interface TagAuditLogsWalkParams
  extends Omit<TagAuditLogsListParams, "limit" | "offset">,
    WalkOptions {}

/**
 * Filters and paging for one resource's history
 * (`resources.listAuditLogs()`): the filters the server declares on that
 * route. Rows come newest first.
 */
export interface ResourceAuditLogsListParams extends ListOptions {
  /**
   * Only rows attributed to this actor (`AuditLog.actorId`). This filters the
   * history; it does not attribute this request. To send this request's own
   * `X-Actor-ID`, pass `actorId` in the options, the last argument.
   */
  actorId?: string;
  /** Only rows with this action, e.g. `"assignment.removed"`. */
  action?: AuditAction;
  /**
   * Only rows in this application, matched exactly: rows with no application
   * never match. A namespaced call must name the application it is granted,
   * or the server answers 403 (ForbiddenError).
   */
  applicationId?: string;
  /**
   * Only rows one request wrote (`AuditLog.operationId`). Must be a UUID:
   * on 3.2.2 any other value answers HTTP 500, not an empty page.
   */
  operationId?: string;
  /**
   * v2 only: lets a namespaced call also return global rows, those of the
   * named `applicationId` only (tenant-shared rows have none). Fail-closed: a
   * token granted only the namespace gets no global rows.
   */
  includeGlobal?: boolean;
}

/** Filters for walking one resource's history (`resources.walkAuditLogs()`). */
export interface ResourceAuditLogsWalkParams
  extends Omit<ResourceAuditLogsListParams, "limit" | "offset">,
    WalkOptions {}

/** Decode one audit-log row. @internal */
export function auditLogFromApi(raw: Raw): AuditLog {
  return {
    id: raw.string("id"),
    tenantId: raw.string("tenant_id"),
    applicationId: raw.nullableString("application_id"),
    namespaceType: raw.namespace("namespace_type"),
    namespaceId: raw.namespace("namespace_id"),
    action: raw.openEnum("action"),
    entityType: raw.openEnum("entity_type"),
    entityId: raw.string("entity_id"),
    tagId: raw.nullableString("tag_id"),
    resourceType: raw.nullableString("resource_type"),
    resourceId: raw.nullableString("resource_id"),
    actorId: raw.nullableString("actor_id"),
    requestId: raw.nullableString("request_id"),
    operationId: raw.string("operation_id"),
    changes: raw.object("changes"),
    metadata: raw.object("metadata"),
    createdAt: raw.date("created_at"),
  };
}

/**
 * The filters the tag and resource audit routes declare, shared with their
 * walks. @internal
 */
export const SCOPED_AUDIT_FIELDS = {
  action: query("action"),
  // The history filter, not the X-Actor-ID request option (ENG-1): a declared
  // field is read before the request-option check, so it is not refused.
  actorId: query("actor_id"),
  applicationId: query("application_id"),
  operationId: query("operation_id"),
  includeGlobal: query("include_global"),
} as const;

const LIST_FIELDS = {
  ...SCOPED_AUDIT_FIELDS,
  entityType: query("entity_type"),
  entityId: query("entity_id"),
  tagId: query("tag_id"),
  resourceType: query("resource_type"),
  resourceId: query("resource_id"),
} as const;

/** The /audit-logs operations. @internal */
export const AUDIT_LOG_OPERATIONS = {
  list: operation<AuditLogListParams, Page<AuditLog>>({
    name: "auditLogs.list",
    method: "GET",
    path: "audit-logs",
    fields: { ...LIST_FIELDS, limit: query("limit"), offset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: many(auditLogFromApi),
  }),
  walk: operation<AuditLogWalkParams, Page<AuditLog>>({
    name: "auditLogs.walk",
    method: "GET",
    path: "audit-logs",
    fields: { ...LIST_FIELDS, pageSize: query("limit"), startOffset: query("offset") },
    success: [200],
    idempotent: true,
    reread: null,
    read: pages(auditLogFromApi),
  }),
};

/**
 * Reads the tenant's audit log: the server's record of each change to its
 * vocabularies, tags, aliases and assignments. One tag's or one resource's
 * history is also at `tags.listAuditLogs()` and `resources.listAuditLogs()`.
 * Reach it via `client.auditLogs`.
 *
 * A call with no namespace reads only global rows. A namespaced call must
 * name its `applicationId` and reads that namespace's rows in that
 * application; with `includeGlobal`, also the application's global rows, if
 * the token is granted them. Rows with no application are never part of a
 * namespaced read.
 */
export class AuditLogService {
  readonly #caller: Caller;

  /** @internal */
  constructor(caller: Caller) {
    this.#caller = caller;
  }

  /**
   * List a page of audit-log rows (GET /audit-logs), newest first. Needs a
   * token with the `audit:read` scope.
   */
  list(
    params?: AuditLogListParams | null,
    options?: RequestOptions | null,
  ): Promise<Page<AuditLog>> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(AUDIT_LOG_OPERATIONS.list, [params, options], arguments);
  }

  /**
   * Walk every audit-log row the filters match (page by page), newest first,
   * yielding one at a time, as `tags.walk()` does. A mutation during the walk
   * adds rows at the start, which shifts later pages, so a row may be yielded
   * twice: de-duplicate on `id`.
   */
  walk(
    params?: AuditLogWalkParams | null,
    options?: RequestOptions | null,
  ): AsyncIterableIterator<AuditLog> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.walk(AUDIT_LOG_OPERATIONS.walk, [params, options], arguments);
  }
}
