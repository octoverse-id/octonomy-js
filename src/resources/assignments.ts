import type { Raw } from "../decode";
import { body, type Caller, none, one, operation, type ResponseFacts } from "../operation";
import type { RequestOptions } from "../request";

/**
 * A link from a tag to one external resource, returned by
 * `assignments.create()` and `assignments.bulkAssign()`. The resource is any
 * object of the caller's, named by `resourceType` and `resourceId`; Octonomy
 * stores only the pair. An assignment always belongs to an application.
 */
export interface Assignment {
  id: string;
  tenantId: string;
  /** The application the assignment belongs to; never null. */
  applicationId: string;
  /**
   * The namespace the assignment belongs to (v2); null for a global one, and
   * always null on a v1 client, whose server strips it.
   */
  namespaceType: string | null;
  /** The namespace id; null when `namespaceType` is null. */
  namespaceId: string | null;
  /** The canonical tag, also when the assignment was made through an alias. */
  tagId: string;
  resourceType: string;
  resourceId: string;
  /** What the creating call sent as `assignedBy`; null when it sent none. */
  assignedBy: string | null;
  assignedAt: Date;
}

/**
 * Returned by `assignments.create()`: the assignment, and whether this call
 * made it. `created` is true on the server's 201 and false on its 200, which
 * means the tag was already on the resource. It describes the attempt the SDK
 * observed: a retried create whose first 201 was lost reports false.
 */
export interface AssignmentCreateResult {
  assignment: Assignment;
  created: boolean;
}

/**
 * Body for assigning a tag to a resource. Name the tag by exactly one of
 * `tagId`, `aliasId` or `aliasSlug`; none, or two, rejects with a
 * ValidationError. An alias names the canonical tag it points at when the
 * call runs. `aliasSlug` matches aliases only, never a tag's own slug, and
 * the most specific wins: in `applicationId` and the request's namespace,
 * then in `applicationId` and global, then tenant-shared.
 */
export interface AssignmentCreateParams {
  /** The application the assignment belongs to. */
  applicationId: string;
  tagId?: string;
  aliasId?: string;
  aliasSlug?: string;
  resourceType: string;
  resourceId: string;
  /**
   * Recorded on the assignment row as `assignedBy`. It does not attribute the
   * audit log entry: the server takes that actor from `actorId` (the
   * X-Actor-ID header), then from the token's own name, and only then from
   * this field.
   */
  assignedBy?: string | null;
}

/**
 * Body for removing one assignment. Every field is required: together they
 * name the assignment, which has no id route. It takes `tagId` only, since an
 * assignment records the canonical tag and not the alias that made it.
 */
export interface AssignmentRemoveParams {
  /** The application the assignment belongs to. */
  applicationId: string;
  tagId: string;
  resourceType: string;
  resourceId: string;
}

/**
 * Body for assigning several tags to one resource. Give `tagIds`,
 * `aliasSlugs` or both: the server resolves each slug to its tag and assigns
 * the union. Together they hold at most the server's bulk limit, 200 by
 * default.
 */
export interface BulkAssignParams {
  /** The application the assignments are made in. */
  applicationId: string;
  resourceType: string;
  resourceId: string;
  tagIds?: string[];
  aliasSlugs?: string[];
  /** Recorded on each assignment row, as for `create()`. */
  assignedBy?: string | null;
}

/**
 * Returned by `assignments.bulkAssign()`. `created` and `existing` count the
 * assignments this call made and those already there; `assignments` holds
 * every assignment the call names, made or found.
 */
export interface BulkAssignResult {
  created: number;
  existing: number;
  /**
   * Always 0 on server 3.x: nothing is skipped, since a tag id the call may
   * not assign fails the whole call instead. The server sends it, so the SDK
   * reads it; do not build logic on it.
   */
  skipped: number;
  assignments: Assignment[];
}

/** Body for removing several tags from one resource. `tagIds` must not be empty. */
export interface BulkRemoveParams {
  /** The application the assignments belong to. */
  applicationId: string;
  resourceType: string;
  resourceId: string;
  tagIds: string[];
}

/**
 * Returned by `assignments.bulkRemove()`. `removed` counts the assignments
 * the call deleted; a tag id that named none is not counted, and not an error.
 */
export interface BulkRemoveResult {
  removed: number;
}

/** Decode one assignment. @internal */
export function assignmentFromApi(raw: Raw): Assignment {
  return {
    id: raw.string("id"),
    tenantId: raw.string("tenant_id"),
    applicationId: raw.string("application_id"),
    namespaceType: raw.namespace("namespace_type"),
    namespaceId: raw.namespace("namespace_id"),
    tagId: raw.string("tag_id"),
    resourceType: raw.string("resource_type"),
    resourceId: raw.string("resource_id"),
    assignedBy: raw.nullableString("assigned_by"),
    assignedAt: raw.date("assigned_at"),
  };
}

// The server answers 201 when it made the assignment and 200 when the tag was
// already on the resource; create accepts exactly those two (ENG-25).
function createResultFromApi(raw: Raw, response: ResponseFacts): AssignmentCreateResult {
  return { assignment: assignmentFromApi(raw), created: response.status === 201 };
}

function bulkAssignResultFromApi(raw: Raw): BulkAssignResult {
  return {
    created: raw.count("created"),
    existing: raw.count("existing"),
    skipped: raw.count("skipped"),
    assignments: raw.children("assignments", assignmentFromApi),
  };
}

function bulkRemoveResultFromApi(raw: Raw): BulkRemoveResult {
  return { removed: raw.count("removed") };
}

// Every input sits in the body, application_id included: the server reads the
// body's, and the v2 spec's query application_id only joins the token's grant
// check (docs/spec-divergences.md).
const RESOURCE_FIELDS = {
  applicationId: body("application_id"),
  resourceType: body("resource_type"),
  resourceId: body("resource_id"),
} as const;

// An assignment's state is read from its resource's tags (DX-15). The list
// hides an inactive tag's assignments unless asked, and the writes reach them,
// so the reread includes them.
const REREAD =
  "resources.walkTags(resourceType, resourceId, { applicationId, includeInactive: true })";

/** The /tag-assignments operations. @internal */
export const ASSIGNMENT_OPERATIONS = {
  create: operation<AssignmentCreateParams, AssignmentCreateResult>({
    name: "assignments.create",
    method: "POST",
    path: "tag-assignments",
    fields: {
      ...RESOURCE_FIELDS,
      tagId: body("tag_id"),
      aliasId: body("alias_id"),
      aliasSlug: body("alias_slug"),
      assignedBy: body("assigned_by"),
    },
    paramsRequired: true,
    success: [200, 201],
    // Resending a create by tagId finds the assignment the first attempt made.
    // An alias may be re-pointed between two attempts, so resending a create
    // by alias can assign another tag (ENG-40).
    idempotent: (params) =>
      typeof params.tagId === "string" &&
      params.aliasId === undefined &&
      params.aliasSlug === undefined,
    reread: REREAD,
    read: one(createResultFromApi),
  }),
  remove: operation<AssignmentRemoveParams, void>({
    name: "assignments.remove",
    method: "DELETE",
    path: "tag-assignments",
    // A DELETE with a body: the spec omits it (docs/spec-divergences.md).
    fields: { ...RESOURCE_FIELDS, tagId: body("tag_id") },
    paramsRequired: true,
    success: [204],
    idempotent: false,
    reread: REREAD,
    read: none,
  }),
  bulkAssign: operation<BulkAssignParams, BulkAssignResult>({
    name: "assignments.bulkAssign",
    method: "POST",
    path: "tag-assignments/bulk-assign",
    fields: {
      ...RESOURCE_FIELDS,
      tagIds: body("tag_ids"),
      aliasSlugs: body("alias_slugs"),
      assignedBy: body("assigned_by"),
    },
    paramsRequired: true,
    success: [200],
    idempotent: false,
    reread: REREAD,
    read: one(bulkAssignResultFromApi),
  }),
  bulkRemove: operation<BulkRemoveParams, BulkRemoveResult>({
    name: "assignments.bulkRemove",
    method: "POST",
    path: "tag-assignments/bulk-remove",
    fields: { ...RESOURCE_FIELDS, tagIds: body("tag_ids") },
    paramsRequired: true,
    success: [200],
    idempotent: false,
    reread: REREAD,
    read: one(bulkRemoveResultFromApi),
  }),
};

/** Accesses the /tag-assignments endpoints. Reach it via `client.assignments`. */
export class AssignmentService {
  readonly #caller: Caller;

  /** @internal */
  constructor(caller: Caller) {
    this.#caller = caller;
  }

  /**
   * Assign a tag to a resource (POST /tag-assignments). Assigning a tag the
   * resource already has is not an error: it resolves with the existing
   * assignment and `created: false`.
   *
   * A create naming `tagId` is idempotent: the server runs it as a
   * get-or-create, so a resend finds the assignment the first attempt made,
   * and its `retryable` follows a read's. A create by alias is not: the alias
   * may be re-pointed between two attempts, so it is retryable only when
   * nothing was sent.
   *
   * The tag must be in the request's namespace, or global when the token is
   * granted the global partition (a write's references follow the grant, not
   * `includeGlobal`, so a token granted only the namespace cannot assign a
   * global tag); it must be active, and in `applicationId` or shared across
   * the tenant. The server reports the first check that fails, each a
   * ValidationError:
   * - by `tagId`: on `tag_id` when the tag is not found, then code
   *   `inactive_tag` when it is inactive, then code `application_mismatch`
   *   when it belongs to another application;
   * - by `aliasId`: on `alias_id` when the alias is not found or inactive or
   *   its tag is inactive, then code `application_mismatch`;
   * - by `aliasSlug`: on `alias_slug` for each of these, since only active
   *   aliases of active tags, in the application or shared, are candidates.
   */
  create(
    params: AssignmentCreateParams,
    options?: RequestOptions | null,
  ): Promise<AssignmentCreateResult> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(ASSIGNMENT_OPERATIONS.create, [params, options], arguments);
  }

  /**
   * Remove a tag from a resource (DELETE /tag-assignments, with a body). The
   * assignment is deleted, not deactivated: unlike a tag or an alias, it is
   * not kept. Removing an assignment that does not exist also resolves (the
   * server answers 204 either way); to learn whether anything was deleted,
   * use `bulkRemove()`, whose `removed` count says.
   */
  remove(params: AssignmentRemoveParams, options?: RequestOptions | null): Promise<void> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(ASSIGNMENT_OPERATIONS.remove, [params, options], arguments);
  }

  /**
   * Assign several tags to one resource (POST /tag-assignments/bulk-assign).
   * The call is all or nothing: a tag id the request may not assign (unknown,
   * in another namespace, inactive or another application's) or an alias slug
   * that resolves to none rejects with a ValidationError and assigns nothing.
   * An id outside the request's namespace is reported as unknown, like one
   * that names no tag. Tags already on the resource count as `existing`.
   */
  bulkAssign(params: BulkAssignParams, options?: RequestOptions | null): Promise<BulkAssignResult> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(ASSIGNMENT_OPERATIONS.bulkAssign, [params, options], arguments);
  }

  /**
   * Remove several tags from one resource (POST
   * /tag-assignments/bulk-remove; a POST, not a DELETE). The assignments are
   * deleted. A tag id that names no assignment is skipped, not an error:
   * `removed` counts only what was deleted. More ids than the server's bulk
   * limit (200 by default) reject with a ValidationError.
   */
  bulkRemove(params: BulkRemoveParams, options?: RequestOptions | null): Promise<BulkRemoveResult> {
    // biome-ignore lint/complexity/noArguments: the surplus-argument check reads them (DX-7)
    return this.#caller.call(ASSIGNMENT_OPERATIONS.bulkRemove, [params, options], arguments);
  }
}
