// Where this SDK stands on each of octonomy-go's behavior vectors
// (test/vectors/behavior_vectors.json; their format is octonomy-go's
// testdata/README.md). test/behavior-vectors.test.ts runs every vector on every
// surface it names and holds the SDK to this table, so a change to a covered
// behavior fails until the table says what the SDK now does.
//
// An outcome is written as the runner formats it:
//   ok id="t-1" | ok ids=["t-1"] | ok | ok health="ok"   a success, as Go's `ok`
//   health-not-ok 503 "unavailable"                     a probe that resolved `ok: false`
//   api 404 "not_found" rid="req_1"                     an ApiError: status, code, request id
//   malformed:<reason> | usage:<reason>                 an OctonomyMalformedResponseError or
//                                                       OctonomyUsageError, by its reason
//   sent ns=["merchant","m-1"] app="storefront" global=false   the one request, as sent
// One string holds on every surface; `{ v1, v2 }` gives each its own.

/** An SDK outcome on every surface, or per surface. */
export type Outcome = string | { readonly v1: string; readonly v2: string };

export type Classification =
  /** Go's verdict: its outcome, or for a refusal one of the SDK outcomes REASONS lists for it. */
  | { readonly kind: "adopt"; readonly sdk: Outcome }
  /**
   * Go decodes the vector's bare `{id, slug}` rows; the SDK decodes every
   * declared field, so it refuses them. Completed from a capture (corpus.ts,
   * `completed()`), the vector's rows decode to Go's outcome.
   */
  | { readonly kind: "strict"; readonly sdk: Outcome }
  /** Another outcome, by a plan decision. Never one REASONS would accept as Go's. */
  | { readonly kind: "diverge"; readonly decision: string; readonly sdk: Outcome }
  /** The vector's input has no form in this SDK's API; it is not run. */
  | { readonly kind: "n/a"; readonly why: string };

const adopt = (sdk: Outcome): Classification => ({ kind: "adopt", sdk });
const strict = (sdk: Outcome): Classification => ({ kind: "strict", sdk });
const diverge = (decision: string, sdk: Outcome): Classification => ({
  kind: "diverge",
  decision,
  sdk,
});
const notApplicable = (why: string): Classification => ({ kind: "n/a", why });

/**
 * Every outcome reason the vectors name. `exact`: the SDK's outcome is Go's,
 * formatted alike. A list: Go's refusal, as the SDK reports it (its reasons are
 * coarser: which defect a body is refused for is not pinned). `never`: no SDK
 * outcome is Go's, so a vector with this reason is never `adopt`.
 */
export const REASONS: Readonly<Record<string, "exact" | readonly string[] | { never: string }>> = {
  ok: "exact",
  sent: "exact",
  api_error: "exact",
  envelope_missing: ["malformed:envelope", "malformed:not_json"],
  malformed_json: ["malformed:not_json"],
  not_a_resource: ["malformed:envelope", "malformed:decode"],
  identity_missing: ["malformed:decode"],
  type_mismatch: ["malformed:decode", "malformed:envelope"],
  pagination_missing: ["malformed:envelope"],
  pagination_unusable: ["malformed:decode"],
  health_status_missing: ["malformed:envelope", "malformed:not_json"],
  response_too_large: ["malformed:response_too_large"],
  unexpected_delete_response: ["malformed:unexpected_delete_response"],
  depth_exceeded: { never: "decision 11: the 10000-level nesting limit is Go's own" },
  namespace_requires_v2: ["usage:namespace_on_v1"],
  include_global_requires_v2: ["usage:include_global_on_v1"],
  // On v1 the SDK refuses any namespace first; on v2 it checks the parts.
  namespace_type_required: ["usage:invalid_namespace", "usage:namespace_on_v1"],
  namespace_id_required: ["usage:invalid_namespace", "usage:namespace_on_v1"],
  namespace_type_reserved: ["usage:invalid_namespace", "usage:namespace_on_v1"],
  // A write's params do not declare `includeGlobal`, so it is refused as a key the call does not take.
  include_global_on_write: ["usage:unknown_key"],
  namespace_requires_application: { never: "decision 11: left to the server" },
  application_required: { never: "decision 11: left to the server" },
  merchant_scope_requires_namespace: { never: "decision 11: left to the server" },
  include_global_contradicts_merchant_scope: { never: "decision 11: left to the server" },
  namespace_contradiction: { never: "decision 2: one namespace per call" },
  application_contradiction: { never: "no application option" },
  application_on_write: { never: "no application option" },
};

export const RESPONSE: Readonly<Record<string, Classification>> = {
  "single-resource": strict("malformed:decode"),
  "single-resource-accepted-not-ok": diverge(
    "decision 9: an operation accepts only its own success status (ENG-25)",
    "malformed:unexpected_status",
  ),
  "single-resource-empty-body": adopt("malformed:not_json"),
  "single-resource-whitespace-body": adopt("malformed:not_json"),
  "single-resource-without-envelope": adopt("malformed:envelope"),
  "single-resource-data-null": adopt("malformed:envelope"),
  "single-resource-data-empty-object": adopt("malformed:envelope"),
  "single-resource-data-empty-object-with-space": adopt("malformed:envelope"),
  "single-resource-data-array": adopt("malformed:envelope"),
  "single-resource-data-scalar": adopt("malformed:envelope"),
  "single-resource-data-number": adopt("malformed:envelope"),
  "single-resource-id-null": adopt("malformed:decode"),
  "single-resource-id-empty": adopt("malformed:decode"),
  "single-resource-id-renamed": adopt("malformed:decode"),
  "single-resource-id-whitespace": strict("malformed:decode"),
  "single-resource-id-kept-verbatim": strict("malformed:decode"),
  "single-resource-field-wrong-type": adopt("malformed:decode"),
  "single-resource-truncated-json": adopt("malformed:not_json"),
  "list-page": strict("malformed:decode"),
  "list-page-accepted-not-ok": diverge(
    "decision 9: an operation accepts only its own success status (ENG-25)",
    "malformed:unexpected_status",
  ),
  "list-empty-page": strict("malformed:decode"),
  "list-data-null": diverge("decision 5: a list's `data` must be an array", "malformed:envelope"),
  "list-without-data": adopt("malformed:envelope"),
  "list-without-pagination": adopt("malformed:envelope"),
  "list-pagination-null": adopt("malformed:envelope"),
  "list-pagination-empty-object": adopt("malformed:decode"),
  "list-pagination-limit-zero": adopt("malformed:decode"),
  "list-pagination-limit-zero-with-rows": adopt("malformed:decode"),
  "list-pagination-limit-negative": adopt("malformed:decode"),
  "list-pagination-limit-one": strict("malformed:decode"),
  "list-pagination-wrong-type": adopt("malformed:envelope"),
  "list-data-wrong-type": adopt("malformed:envelope"),
  "list-row-null": adopt("malformed:envelope"),
  "list-row-empty-object": adopt("malformed:envelope"),
  "list-row-without-identity": adopt("malformed:decode"),
  "list-row-field-wrong-type": adopt("malformed:decode"),
  "delete-no-content": adopt("ok"),
  "delete-answered-with-a-payload": adopt("malformed:unexpected_delete_response"),
  "delete-answered-with-an-empty-200": adopt("malformed:unexpected_delete_response"),
  "delete-answered-with-a-202": adopt("malformed:unexpected_delete_response"),
  "error-envelope-not-found": adopt('api 404 "not_found" rid="req_4F1c-Xy"'),
  "error-envelope-validation": adopt('api 400 "validation_error"'),
  "error-envelope-unknown-code": adopt('api 409 "a_code_from_the_future"'),
  "error-envelope-code-case-kept": adopt('api 429 "Rate_Limited"'),
  "error-envelope-kept-with-its-spaces": adopt('api 409 " Conflict_Now " rid=" req_7Ab-Q "'),
  "error-envelope-without-message": adopt('api 409 "conflict"'),
  "error-envelope-on-a-list": adopt('api 403 "forbidden"'),
  "error-envelope-on-a-delete": adopt('api 404 "not_found"'),
  "bare-404": diverge(
    "d6: an envelope-less error takes the code its status maps to",
    'api 404 "not_found"',
  ),
  "bare-409-empty": diverge(
    "d6: an envelope-less error takes the code its status maps to",
    'api 409 "conflict"',
  ),
  "bare-401-text": diverge(
    "d6: an envelope-less error takes the code its status maps to",
    'api 401 "authentication_required"',
  ),
  "bare-403-text": diverge(
    "d6: an envelope-less error takes the code its status maps to",
    'api 403 "forbidden"',
  ),
  "bare-400-text": diverge(
    "d6: an envelope-less error takes the code its status maps to",
    'api 400 "validation_error"',
  ),
  "bare-500-empty": diverge(
    "d6: an envelope-less error takes the code its status maps to",
    'api 500 "http_500"',
  ),
  "error-envelope-without-code": diverge(
    "d6: an envelope-less error takes the code its status maps to",
    'api 400 "validation_error"',
  ),
  "body-at-the-ceiling": diverge(
    "CEO-V14: a 2xx body is read up to 16 MiB",
    "malformed:response_too_large",
  ),
  "body-over-the-ceiling": adopt("malformed:response_too_large"),
  "error-body-over-the-ceiling": diverge(
    "d6 and decision 9: an error body is read up to 64 KiB, and one past it maps by status alone",
    'api 503 "http_503"',
  ),
  "nesting-at-the-limit": strict("malformed:decode"),
  "nesting-past-the-limit": diverge(
    "decision 11: JSON.parse has no nesting limit; the 10000-level limit is Go's own",
    "malformed:decode",
  ),
  "health-nesting-at-the-limit": adopt('ok health="ok"'),
  "health-nesting-past-the-limit": diverge(
    "decision 11: JSON.parse has no nesting limit; the 10000-level limit is Go's own",
    'ok health="ok"',
  ),
  "health-ok": adopt('ok health="ok"'),
  "health-ok-accepted-not-ok": adopt('ok health="ok"'),
  "health-other-word": adopt('ok health=" DeGrAdEd "'),
  "health-2xx-saying-unavailable": adopt('ok health="unavailable"'),
  "health-unavailable": diverge(
    "CEO-SR10: a probe that answers with its own status resolves `ok: false`",
    'health-not-ok 503 "unavailable"',
  ),
  "health-status-body-on-a-500": diverge(
    "CEO-SR10: a probe that answers with its own status resolves `ok: false`",
    'health-not-ok 500 "unavailable"',
  ),
  "health-status-body-with-another-word": diverge(
    "CEO-SR10: a probe that answers with its own status resolves `ok: false`",
    'health-not-ok 503 "starting"',
  ),
  "health-bare-503": diverge(
    "d6: an envelope-less error takes the code its status maps to",
    'api 503 "http_503"',
  ),
  "health-503-empty-object": diverge(
    "d6: an envelope-less error takes the code its status maps to",
    'api 503 "http_503"',
  ),
  "health-503-error-envelope": adopt('api 503 "service_unavailable"'),
  "health-error-body-over-the-ceiling": diverge(
    "d6 and decision 9: an error body is read up to 64 KiB, and one past it maps by status alone",
    'api 503 "http_503"',
  ),
  "health-body-over-the-ceiling": adopt("malformed:response_too_large"),
  "health-body-at-the-ceiling": diverge(
    "CEO-V14: a 2xx body is read up to 16 MiB",
    "malformed:response_too_large",
  ),
  "health-empty-object": adopt("malformed:envelope"),
  "health-blank-status": adopt("malformed:envelope"),
  "health-empty-body": adopt("malformed:not_json"),
};

export const REQUEST: Readonly<Record<string, Classification>> = {
  "v1-plain-read": adopt("sent ns=null app=null global=false"),
  "v1-namespace": adopt("usage:namespace_on_v1"),
  "v1-namespaced-create": adopt("usage:namespace_on_v1"),
  "v1-namespace-cancelled": notApplicable(
    "decision 2: a call without `namespace` is the global partition; there is no `global_namespace` option to set or cancel one",
  ),
  "global-namespace-alone": notApplicable(
    "decision 2: a call without `namespace` is the global partition; there is no `global_namespace` option to set or cancel one",
  ),
  "v2-namespaced-read": adopt('sent ns=["merchant","m-1"] app="storefront" global=false'),
  "v2-namespaced-read-application-first": adopt(
    'sent ns=["merchant","m-1"] app="storefront" global=false',
  ),
  "v2-namespaced-get": adopt('sent ns=["merchant","m-1"] app="storefront" global=false'),
  "v2-namespaced-delete": adopt('sent ns=["merchant","m-1"] app="storefront" global=false'),
  "v2-namespaced-read-application-from-params": adopt(
    'sent ns=["merchant","m-1"] app="storefront" global=false',
  ),
  "v2-namespaced-resolve-application-from-params": adopt(
    'sent ns=["merchant","m-1"] app="storefront" global=false',
  ),
  "v2-namespaced-read-without-application": diverge(
    "decision 11: a scoping rule Go refuses before sending, which this SDK leaves to the server (AGENTS.md, Product Rules)",
    'sent ns=["merchant","m-1"] app=null global=false',
  ),
  "v2-namespaced-read-blank-application-param": diverge(
    "decision 11: a scoping rule Go refuses before sending, which this SDK leaves to the server (AGENTS.md, Product Rules)",
    'sent ns=["merchant","m-1"] app="  " global=false',
  ),
  "v2-namespaced-get-without-application": diverge(
    "decision 11: a scoping rule Go refuses before sending, which this SDK leaves to the server (AGENTS.md, Product Rules)",
    'sent ns=["merchant","m-1"] app=null global=false',
  ),
  "v2-namespaced-delete-without-application": diverge(
    "decision 11: a scoping rule Go refuses before sending, which this SDK leaves to the server (AGENTS.md, Product Rules)",
    'sent ns=["merchant","m-1"] app=null global=false',
  ),
  "v2-namespaced-resolve-without-application": diverge(
    "decision 11: a scoping rule Go refuses before sending, which this SDK leaves to the server (AGENTS.md, Product Rules)",
    'sent ns=["merchant","m-1"] app=null global=false',
  ),
  "v2-namespaced-create": adopt('sent ns=["merchant","m-1"] app=null global=false'),
  "namespace-type-blank": adopt({ v1: "usage:namespace_on_v1", v2: "usage:invalid_namespace" }),
  "namespace-type-whitespace": adopt({
    v1: "usage:namespace_on_v1",
    v2: "usage:invalid_namespace",
  }),
  "namespace-id-blank": adopt({ v1: "usage:namespace_on_v1", v2: "usage:invalid_namespace" }),
  "namespace-type-reserved": adopt({ v1: "usage:namespace_on_v1", v2: "usage:invalid_namespace" }),
  "namespace-type-reserved-is-case-sensitive": adopt(
    'sent ns=["Global","g-1"] app="storefront" global=false',
  ),
  "two-namespaces": notApplicable(
    "decision 2: a call takes one `namespace` option, so two cannot contradict or repeat",
  ),
  "two-namespaces-differing-in-type": notApplicable(
    "decision 2: a call takes one `namespace` option, so two cannot contradict or repeat",
  ),
  "two-namespaces-differing-in-case": notApplicable(
    "decision 2: a call takes one `namespace` option, so two cannot contradict or repeat",
  ),
  "two-namespace-ids-differing-in-case": notApplicable(
    "decision 2: a call takes one `namespace` option, so two cannot contradict or repeat",
  ),
  "two-namespaces-differing-in-space": notApplicable(
    "decision 2: a call takes one `namespace` option, so two cannot contradict or repeat",
  ),
  "two-namespace-ids-differing-in-space": notApplicable(
    "decision 2: a call takes one `namespace` option, so two cannot contradict or repeat",
  ),
  "same-namespace-twice": notApplicable(
    "decision 2: a call takes one `namespace` option, so two cannot contradict or repeat",
  ),
  "namespace-sent-verbatim": adopt('sent ns=["Merchant","M-1"] app="storefront" global=false'),
  "namespace-replaced-through-global": notApplicable(
    "decision 2: a call without `namespace` is the global partition; there is no `global_namespace` option to set or cancel one",
  ),
  "global-namespace-keeps-the-rest": notApplicable(
    "decision 2: a call without `namespace` is the global partition; there is no `global_namespace` option to set or cancel one",
  ),
  "application-blank": diverge(
    "decision 11: a scoping rule Go refuses before sending, which this SDK leaves to the server (AGENTS.md, Product Rules)",
    'sent ns=null app=" " global=false',
  ),
  "two-applications": notApplicable(
    "a call names its application once, in its params: there is no application option to contradict, repeat or agree with them",
  ),
  "two-applications-differing-in-case": notApplicable(
    "a call names its application once, in its params: there is no application option to contradict, repeat or agree with them",
  ),
  "two-applications-differing-in-space": notApplicable(
    "a call names its application once, in its params: there is no application option to contradict, repeat or agree with them",
  ),
  "same-application-twice": notApplicable(
    "a call names its application once, in its params: there is no application option to contradict, repeat or agree with them",
  ),
  "application-sent-verbatim": adopt('sent ns=null app=" Storefront " global=false'),
  "application-contradicts-params": notApplicable(
    "a call names its application once, in its params: there is no application option to contradict, repeat or agree with them",
  ),
  "application-contradicts-params-in-case": notApplicable(
    "a call names its application once, in its params: there is no application option to contradict, repeat or agree with them",
  ),
  "application-contradicts-params-in-space": notApplicable(
    "a call names its application once, in its params: there is no application option to contradict, repeat or agree with them",
  ),
  "application-contradicts-empty-params": notApplicable(
    "a call names its application once, in its params: there is no application option to contradict, repeat or agree with them",
  ),
  "application-agrees-with-params": notApplicable(
    "a call names its application once, in its params: there is no application option to contradict, repeat or agree with them",
  ),
  "application-option-on-create": notApplicable(
    "a create names its application in its params, which go in the body; there is no application option to refuse on it",
  ),
  "application-option-on-update": diverge(
    "docs/spec-divergences.md (every update): the server scopes an update's lookup by the query application_id, so update() sends it, as octonomy-php does",
    'sent ns=null app="storefront" global=false',
  ),
  "v1-include-global": adopt("usage:include_global_on_v1"),
  "v2-include-global-on-create": adopt("usage:unknown_key"),
  "v2-include-global-on-update": adopt("usage:unknown_key"),
  "v2-include-global-on-delete": adopt("usage:unknown_key"),
  "v2-include-global-without-namespace": adopt("sent ns=null app=null global=true"),
  "v2-namespaced-read-including-global": adopt(
    'sent ns=["merchant","m-1"] app="storefront" global=true',
  ),
  "v2-namespaced-read-including-global-first": adopt(
    'sent ns=["merchant","m-1"] app="storefront" global=true',
  ),
  "merchant-scope-without-namespace": diverge(
    "decision 11: a scoping rule Go refuses before sending, which this SDK leaves to the server (AGENTS.md, Product Rules)",
    "sent ns=null app=null global=false",
  ),
  "merchant-scope-with-include-global": diverge(
    "decision 11: a scoping rule Go refuses before sending, which this SDK leaves to the server (AGENTS.md, Product Rules)",
    'sent ns=["merchant","m-1"] app="storefront" global=true',
  ),
  "global-scope-with-include-global": adopt(
    'sent ns=["merchant","m-1"] app="storefront" global=true',
  ),
};
