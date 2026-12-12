# Public API

The declarations the TypeScript compiler emits for every export of `src/index.ts`, without
comments and sorted by name. `test/api-report.test.ts` regenerates this page and fails when it
differs: after an intended change to the exported surface, run
`npx vitest run test/api-report.test.ts -u` and review the diff as part of the change.

```ts
export declare class AmbiguousResolutionError extends ApiError {
    constructor(message: string, fields: ApiErrorFields);
}

export declare class ApiError extends OctonomyError {
    readonly statusCode: number;
    readonly code: string;
    readonly serverMessage: string | null;
    readonly details: Record<string, unknown>;
    readonly requestId: string | null;
    readonly context: RequestContext;
    readonly sideEffects: SideEffects;
    readonly retryable: boolean;
    constructor(message: string, fields: ApiErrorFields);
}

export interface ApiErrorFields extends RequestErrorFields {
    statusCode: number;
    code: string;
    serverMessage: string | null;
    details: Record<string, unknown>;
    requestId: string | null;
}

export type ApiVersion = "v1" | "v2";

export interface Assignment {
    id: string;
    tenantId: string;
    applicationId: string;
    namespaceType: string | null;
    namespaceId: string | null;
    tagId: string;
    resourceType: string;
    resourceId: string;
    assignedBy: string | null;
    assignedAt: Date;
}

export interface AssignmentCreateParams {
    applicationId: string;
    tagId?: string;
    aliasId?: string;
    aliasSlug?: string;
    resourceType: string;
    resourceId: string;
    assignedBy?: string | null;
}

export interface AssignmentCreateResult {
    assignment: Assignment;
    created: boolean;
}

export interface AssignmentRemoveParams {
    applicationId: string;
    tagId: string;
    resourceType: string;
    resourceId: string;
}

export declare class AssignmentService {
    #private;
    create(params: AssignmentCreateParams, options?: RequestOptions | null): Promise<AssignmentCreateResult>;
    remove(params: AssignmentRemoveParams, options?: RequestOptions | null): Promise<void>;
    bulkAssign(params: BulkAssignParams, options?: RequestOptions | null): Promise<BulkAssignResult>;
    bulkRemove(params: BulkRemoveParams, options?: RequestOptions | null): Promise<BulkRemoveResult>;
}

export type AuditAction = OpenEnum<"tag.created" | "tag.updated" | "tag.deactivated" | "tag_alias.created" | "tag_alias.updated" | "tag_alias.deactivated" | "vocabulary.created" | "vocabulary.updated" | "vocabulary.deactivated" | "assignment.created" | "assignment.removed">;

export type AuditEntityType = OpenEnum<"tag" | "tag_alias" | "vocabulary" | "tag_assignment">;

export interface AuditLog {
    id: string;
    tenantId: string;
    applicationId: string | null;
    namespaceType: string | null;
    namespaceId: string | null;
    action: AuditAction;
    entityType: AuditEntityType;
    entityId: string;
    tagId: string | null;
    resourceType: string | null;
    resourceId: string | null;
    actorId: string | null;
    requestId: string | null;
    operationId: string;
    changes: Record<string, unknown>;
    metadata: Record<string, unknown>;
    createdAt: Date;
}

export interface AuditLogListParams extends ListOptions {
    actorId?: string;
    action?: AuditAction;
    entityType?: AuditEntityType;
    entityId?: string;
    applicationId?: string;
    tagId?: string;
    resourceType?: string;
    resourceId?: string;
    operationId?: string;
    includeGlobal?: boolean;
}

export declare class AuditLogService {
    #private;
    list(params?: AuditLogListParams | null, options?: RequestOptions | null): Promise<Page<AuditLog>>;
    walk(params?: AuditLogWalkParams | null, options?: RequestOptions | null): AsyncIterableIterator<AuditLog>;
}

export interface AuditLogWalkParams extends Omit<AuditLogListParams, "limit" | "offset">, WalkOptions {
}

export declare class AuthenticationError extends ApiError {
    constructor(message: string, fields: ApiErrorFields);
}

export interface BulkAssignParams {
    applicationId: string;
    resourceType: string;
    resourceId: string;
    tagIds?: string[];
    aliasSlugs?: string[];
    assignedBy?: string | null;
}

export interface BulkAssignResult {
    created: number;
    existing: number;
    skipped: number;
    assignments: Assignment[];
}

export interface BulkRemoveParams {
    applicationId: string;
    resourceType: string;
    resourceId: string;
    tagIds: string[];
}

export interface BulkRemoveResult {
    removed: number;
}

export interface ConfigErrorFields extends OctonomyErrorFields {
    reason: ConfigErrorReason;
}

export type ConfigErrorReason = "not_an_object" | "missing_value" | "invalid_header_value" | "invalid_base_url" | "invalid_api_version" | "invalid_timeout" | "invalid_fetch" | "no_global_fetch" | "unknown_key" | "retired_key" | "browser_runtime";

export declare class ConflictError extends ApiError {
    constructor(message: string, fields: ApiErrorFields);
}

export declare const ErrorCode: {
    readonly Validation: "validation_error";
    readonly AuthRequired: "authentication_required";
    readonly Forbidden: "forbidden";
    readonly NotFound: "not_found";
    readonly Conflict: "conflict";
    readonly TenantMismatch: "tenant_mismatch";
    readonly ApplicationMismatch: "application_mismatch";
    readonly InactiveTag: "inactive_tag";
    readonly ScopeImmutable: "scope_immutable";
    readonly NamespaceNotSupported: "namespace_not_supported";
    readonly NamespaceInvalid: "namespace_invalid";
    readonly NamespacedWritesDisabled: "namespaced_writes_disabled";
    readonly NamespaceApiDisabled: "namespace_api_disabled";
    readonly AmbiguousResolution: "ambiguous_resolution";
};

export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

export declare class FeatureDisabledError extends ApiError {
    constructor(message: string, fields: ApiErrorFields);
}

export type FetchLike = (input: string, init: FetchLikeInit) => Promise<FetchLikeResponse>;

export interface FetchLikeBody {
    getReader(): FetchLikeBodyReader;
}

export interface FetchLikeBodyReader {
    read(): Promise<FetchLikeReadResult>;
    cancel(reason?: unknown): Promise<void>;
    releaseLock(): void;
}

export interface FetchLikeInit {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
    redirect?: "follow" | "manual" | "error";
}

export type FetchLikeReadResult = {
    done: false;
    value: Uint8Array;
} | {
    done: true;
    value?: Uint8Array | undefined;
};

export interface FetchLikeResponse {
    readonly status: number;
    readonly type: string;
    readonly headers: {
        get(name: string): string | null;
    };
    readonly body: FetchLikeBody | null;
}

export declare class ForbiddenError extends ApiError {
    constructor(message: string, fields: ApiErrorFields);
}

export interface HealthRequestOptions {
    signal?: AbortSignal;
}

export type HealthState = OpenEnum<"ok" | "unavailable">;

export interface HealthStatus {
    ok: boolean;
    status: HealthState;
    httpStatus: number;
}

export interface ListOptions {
    limit?: number;
    offset?: number;
}

export interface MalformedResponseFields extends RequestErrorFields {
    reason: MalformedResponseReason;
    statusCode: number;
    requestId: string | null;
}

export type MalformedResponseReason = "not_json" | "envelope" | "decode" | "offset_mismatch" | "response_too_large" | "unexpected_delete_response" | "unexpected_status";

export interface Namespace {
    type: string;
    id: string;
}

export declare class NotFoundError extends ApiError {
    constructor(message: string, fields: ApiErrorFields);
}

export declare class Octonomy {
    #private;
    readonly vocabularies: VocabularyService;
    readonly tags: TagService;
    readonly aliases: TagAliasService;
    readonly assignments: AssignmentService;
    readonly resources: ResourceService;
    readonly auditLogs: AuditLogService;
    readonly health: OctonomyHealth;
    constructor(config: OctonomyConfig);
    get apiVersion(): ApiVersion;
}

export interface OctonomyConfig {
    baseUrl: string;
    token: string;
    tenantId: string;
    apiVersion?: ApiVersion;
    actorId?: string;
    timeout?: number;
    userAgent?: string;
    fetch?: FetchLike;
    allowBrowser?: boolean;
}

export declare class OctonomyConfigError extends OctonomyError {
    readonly reason: ConfigErrorReason;
    constructor(message: string, fields: ConfigErrorFields);
}

export declare class OctonomyError extends Error {
    readonly fix: string;
    readonly docsUrl: string;
    constructor(message: string, fields: OctonomyErrorFields, options?: ErrorOptions);
    static [Symbol.hasInstance](value: unknown): boolean;
}

export interface OctonomyErrorFields {
    fix: string;
    docsUrl: string;
}

export declare class OctonomyHealth {
    #private;
    constructor(config: OctonomyHealthConfig);
    live(options?: HealthRequestOptions | null): Promise<HealthStatus>;
    ready(options?: HealthRequestOptions | null): Promise<HealthStatus>;
}

export interface OctonomyHealthConfig {
    baseUrl: string;
    timeout?: number;
    fetch?: FetchLike;
    userAgent?: string;
}

export declare class OctonomyMalformedResponseError extends OctonomyError {
    readonly reason: MalformedResponseReason;
    readonly statusCode: number;
    readonly requestId: string | null;
    readonly context: RequestContext;
    readonly sideEffects: SideEffects;
    readonly retryable: boolean;
    constructor(message: string, fields: MalformedResponseFields);
}

export declare class OctonomyTransportError extends OctonomyError {
    readonly reason: TransportErrorReason;
    readonly causeCode: string | null;
    readonly trace: readonly string[];
    readonly context: RequestContext;
    readonly sideEffects: SideEffects;
    readonly retryable: boolean;
    constructor(message: string, fields: TransportErrorFields);
}

export declare class OctonomyUsageError extends OctonomyError {
    readonly reason: UsageErrorReason;
    readonly operation: string;
    readonly sideEffects: "none";
    readonly retryable: false;
    constructor(message: string, fields: UsageErrorFields);
}

export declare class OctonomyWalkInterruptedError extends OctonomyError {
    readonly reachedOffset: number;
    readonly cause: OctonomyError;
    constructor(message: string, fields: WalkInterruptedFields);
}

export interface Page<T> {
    data: T[];
    pagination: Pagination;
}

export interface Pagination {
    limit: number;
    offset: number;
    count: number;
    next: string | null;
    previous: string | null;
}

export interface RequestContext {
    readonly apiVersion: ApiVersion | null;
    readonly method: HttpMethod;
    readonly path: string;
    readonly query: Readonly<Record<string, string>>;
    readonly namespace: Readonly<Namespace> | null;
    readonly sdkVersion: string;
    readonly origin: string;
    readonly requestId: string | null;
}

export interface RequestErrorFields extends OctonomyErrorFields {
    context: RequestContext;
    sideEffects: SideEffects;
    retryable: boolean;
}

export interface RequestOptions {
    actorId?: string;
    signal?: AbortSignal;
    namespace?: Namespace;
    requestId?: string;
}

export type ResolutionScope = "global" | "merchant";

export interface ResourceAuditLogsListParams extends ListOptions {
    actorId?: string;
    action?: AuditAction;
    applicationId?: string;
    operationId?: string;
    includeGlobal?: boolean;
}

export interface ResourceAuditLogsWalkParams extends Omit<ResourceAuditLogsListParams, "limit" | "offset">, WalkOptions {
}

export declare class ResourceService {
    #private;
    listTags(resourceType: string, resourceId: string, params: ResourceTagsListParams, options?: RequestOptions | null): Promise<Page<ResourceTag>>;
    walkTags(resourceType: string, resourceId: string, params: ResourceTagsWalkParams, options?: RequestOptions | null): AsyncIterableIterator<ResourceTag>;
    replaceTags(resourceType: string, resourceId: string, params: ResourceTagsReplaceParams, options?: RequestOptions | null): Promise<ResourceTagsReplaceResult>;
    listAuditLogs(resourceType: string, resourceId: string, params?: ResourceAuditLogsListParams | null, options?: RequestOptions | null): Promise<Page<AuditLog>>;
    walkAuditLogs(resourceType: string, resourceId: string, params?: ResourceAuditLogsWalkParams | null, options?: RequestOptions | null): AsyncIterableIterator<AuditLog>;
}

export interface ResourceTag {
    assignmentId: string;
    namespaceType: string | null;
    namespaceId: string | null;
    assignedBy: string | null;
    assignedAt: Date;
    tag: Tag;
}

export interface ResourceTagsListParams extends ListOptions {
    applicationId: string;
    includeInactive?: boolean;
    type?: string;
    includeGlobal?: boolean;
}

export interface ResourceTagsReplaceParams {
    applicationId: string;
    tagIds?: string[];
    aliasSlugs?: string[];
    assignedBy?: string | null;
}

export interface ResourceTagsReplaceResult {
    created: number;
    removed: number;
    tags: Tag[];
}

export interface ResourceTagsWalkParams extends Omit<ResourceTagsListParams, "limit" | "offset">, WalkOptions {
}

export type SideEffects = "none" | "complete" | "unknown";

export interface Tag {
    id: string;
    tenantId: string;
    applicationId: string | null;
    namespaceType: string | null;
    namespaceId: string | null;
    name: string;
    slug: string;
    type: string;
    description: string | null;
    parentId: string | null;
    vocabularyId: string | null;
    metadata: Record<string, unknown>;
    isActive: boolean;
    usageCount: number;
    createdAt: Date;
    updatedAt: Date;
}

export interface TagAlias {
    id: string;
    tenantId: string;
    applicationId: string | null;
    namespaceType: string | null;
    namespaceId: string | null;
    tagId: string;
    name: string;
    slug: string;
    metadata: Record<string, unknown>;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
}

export interface TagAliasCreateParams {
    tagId: string;
    name: string;
    slug: string;
    applicationId?: string | null;
    metadata?: Record<string, unknown>;
    isActive?: boolean;
}

export interface TagAliasDeleteParams {
    applicationId?: string;
}

export interface TagAliasGetParams {
    applicationId?: string;
    includeGlobal?: boolean;
}

export interface TagAliasListParams extends ListOptions {
    applicationId?: string;
    includeShared?: boolean;
    includeGlobal?: boolean;
    isActive?: boolean;
    query?: string;
    slug?: string;
    tagId?: string;
}

export declare class TagAliasService {
    #private;
    create(params: TagAliasCreateParams, options?: RequestOptions | null): Promise<TagAlias>;
    get(id: string, params?: TagAliasGetParams | null, options?: RequestOptions | null): Promise<TagAlias>;
    list(params?: TagAliasListParams | null, options?: RequestOptions | null): Promise<Page<TagAlias>>;
    walk(params?: TagAliasWalkParams | null, options?: RequestOptions | null): AsyncIterableIterator<TagAlias>;
    update(id: string, params: TagAliasUpdateParams, options?: RequestOptions | null): Promise<TagAlias>;
    delete(id: string, params?: TagAliasDeleteParams | null, options?: RequestOptions | null): Promise<void>;
}

export interface TagAliasUpdateParams {
    tagId?: string;
    name?: string;
    slug?: string;
    applicationId?: string;
    metadata?: Record<string, unknown>;
    isActive?: boolean;
}

export interface TagAliasWalkParams extends Omit<TagAliasListParams, "limit" | "offset">, WalkOptions {
}

export interface TagAliasesListParams extends ListOptions {
    applicationId?: string;
    includeShared?: boolean;
    includeGlobal?: boolean;
    isActive?: boolean;
}

export interface TagAliasesWalkParams extends Omit<TagAliasesListParams, "limit" | "offset">, WalkOptions {
}

export interface TagAuditLogsListParams extends ListOptions {
    actorId?: string;
    action?: AuditAction;
    applicationId?: string;
    operationId?: string;
    includeGlobal?: boolean;
}

export interface TagAuditLogsWalkParams extends Omit<TagAuditLogsListParams, "limit" | "offset">, WalkOptions {
}

export interface TagCreateParams {
    name: string;
    slug: string;
    type: string;
    applicationId?: string | null;
    description?: string | null;
    parentId?: string | null;
    vocabularyId?: string | null;
    metadata?: Record<string, unknown>;
    isActive?: boolean;
}

export interface TagDeleteParams {
    applicationId?: string;
}

export interface TagGetParams {
    applicationId?: string;
    includeGlobal?: boolean;
}

export interface TagListParams extends ListOptions {
    applicationId?: string;
    includeShared?: boolean;
    includeGlobal?: boolean;
    isActive?: boolean;
    parentId?: string;
    query?: string;
    slug?: string;
    type?: string;
    vocabularyId?: string;
}

export type TagResolution = {
    matchedType: "tag";
    matchedAlias: null;
    tag: Tag;
} | {
    matchedType: "alias";
    matchedAlias: TagAlias;
    tag: Tag;
};

export interface TagResolveParams {
    slug: string;
    applicationId?: string;
    type?: string;
    scope?: ResolutionScope;
    includeGlobal?: boolean;
}

export interface TagResource {
    applicationId: string;
    namespaceType: string | null;
    namespaceId: string | null;
    resourceType: string;
    resourceId: string;
    assignedBy: string | null;
    assignedAt: Date;
}

export interface TagResourcesListParams extends ListOptions {
    applicationId?: string;
    resourceType?: string;
    includeGlobal?: boolean;
}

export interface TagResourcesWalkParams extends Omit<TagResourcesListParams, "limit" | "offset">, WalkOptions {
}

export declare class TagService {
    #private;
    create(params: TagCreateParams, options?: RequestOptions | null): Promise<Tag>;
    get(id: string, params?: TagGetParams | null, options?: RequestOptions | null): Promise<Tag>;
    list(params?: TagListParams | null, options?: RequestOptions | null): Promise<Page<Tag>>;
    walk(params?: TagWalkParams | null, options?: RequestOptions | null): AsyncIterableIterator<Tag>;
    update(id: string, params: TagUpdateParams, options?: RequestOptions | null): Promise<Tag>;
    delete(id: string, params?: TagDeleteParams | null, options?: RequestOptions | null): Promise<void>;
    listAliases(tagId: string, params?: TagAliasesListParams | null, options?: RequestOptions | null): Promise<Page<TagAlias>>;
    walkAliases(tagId: string, params?: TagAliasesWalkParams | null, options?: RequestOptions | null): AsyncIterableIterator<TagAlias>;
    listResources(tagId: string, params?: TagResourcesListParams | null, options?: RequestOptions | null): Promise<Page<TagResource>>;
    walkResources(tagId: string, params?: TagResourcesWalkParams | null, options?: RequestOptions | null): AsyncIterableIterator<TagResource>;
    listAuditLogs(tagId: string, params?: TagAuditLogsListParams | null, options?: RequestOptions | null): Promise<Page<AuditLog>>;
    walkAuditLogs(tagId: string, params?: TagAuditLogsWalkParams | null, options?: RequestOptions | null): AsyncIterableIterator<AuditLog>;
    resolve(params: TagResolveParams, options?: RequestOptions | null): Promise<TagResolution>;
}

export interface TagUpdateParams {
    name?: string;
    slug?: string;
    type?: string;
    applicationId?: string;
    description?: string | null;
    parentId?: string | null;
    vocabularyId?: string | null;
    metadata?: Record<string, unknown>;
    isActive?: boolean;
}

export interface TagWalkParams extends Omit<TagListParams, "limit" | "offset">, WalkOptions {
}

export interface TransportErrorFields extends RequestErrorFields {
    reason: TransportErrorReason;
    causeCode: string | null;
    trace: readonly string[];
}

export type TransportErrorReason = "network" | "timeout" | "aborted" | "redirect" | "fetch_threw";

export declare class UnsupportedApiVersionError extends ApiError {
    constructor(message: string, fields: ApiErrorFields);
}

export interface UsageErrorFields extends OctonomyErrorFields {
    reason: UsageErrorReason;
    operation: string;
}

export type UsageErrorReason = "namespace_on_v1" | "include_global_on_v1" | "invalid_namespace" | "invalid_header_value" | "invalid_path_segment" | "missing_argument" | "surplus_argument" | "invalid_slot" | "unknown_key" | "request_option_in_params" | "invalid_param_value" | "unserializable_body" | "invalid_webhook_secret" | "invalid_webhook_body" | "no_web_crypto";

export declare const VERSION: string;

export declare class ValidationError extends ApiError {
    constructor(message: string, fields: ApiErrorFields);
}

export interface Vocabulary {
    id: string;
    tenantId: string;
    applicationId: string | null;
    namespaceType: string | null;
    namespaceId: string | null;
    name: string;
    slug: string;
    description: string | null;
    metadata: Record<string, unknown>;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
}

export interface VocabularyCreateParams {
    name: string;
    slug: string;
    applicationId?: string | null;
    description?: string | null;
    metadata?: Record<string, unknown>;
    isActive?: boolean;
}

export interface VocabularyDeleteParams {
    applicationId?: string;
}

export interface VocabularyGetParams {
    applicationId?: string;
    includeGlobal?: boolean;
}

export interface VocabularyListParams extends ListOptions {
    applicationId?: string;
    includeShared?: boolean;
    includeGlobal?: boolean;
    isActive?: boolean;
    query?: string;
    slug?: string;
}

export declare class VocabularyService {
    #private;
    create(params: VocabularyCreateParams, options?: RequestOptions | null): Promise<Vocabulary>;
    get(id: string, params?: VocabularyGetParams | null, options?: RequestOptions | null): Promise<Vocabulary>;
    list(params?: VocabularyListParams | null, options?: RequestOptions | null): Promise<Page<Vocabulary>>;
    walk(params?: VocabularyWalkParams | null, options?: RequestOptions | null): AsyncIterableIterator<Vocabulary>;
    update(id: string, params: VocabularyUpdateParams, options?: RequestOptions | null): Promise<Vocabulary>;
    delete(id: string, params?: VocabularyDeleteParams | null, options?: RequestOptions | null): Promise<void>;
}

export interface VocabularyUpdateParams {
    name?: string;
    slug?: string;
    applicationId?: string;
    description?: string | null;
    metadata?: Record<string, unknown>;
    isActive?: boolean;
}

export interface VocabularyWalkParams extends Omit<VocabularyListParams, "limit" | "offset">, WalkOptions {
}

export interface WalkInterruptedFields extends OctonomyErrorFields {
    reachedOffset: number;
    cause: OctonomyError;
}

export interface WalkOptions {
    pageSize?: number;
    startOffset?: number;
}

export type WebhookRejection = "missing_header" | "bad_prefix" | "malformed_hex" | "mismatch";

export type WebhookVerification = {
    valid: true;
    reason: null;
} | {
    valid: false;
    reason: WebhookRejection;
};

export interface WebhookVerifyInput {
    secret: string;
    signatureHeader: string | null | undefined;
    rawBody: string | ArrayBuffer | ArrayBufferView;
}

export declare function isApiError(error: unknown): error is ApiError;
export declare function isApiError<C extends string>(error: unknown, code: C): error is ApiError & {
    readonly code: C;
};

export declare function verifyWebhook(input: WebhookVerifyInput): Promise<boolean>;

export declare function verifyWebhookDetailed(input: WebhookVerifyInput): Promise<WebhookVerification>;
```
