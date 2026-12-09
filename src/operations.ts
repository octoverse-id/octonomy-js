/**
 * Every SDK operation, aggregated from the entries beside each service. The
 * spec-coverage test and the docs checks read this list.
 *
 * @internal
 */

import { HEALTH_OPERATIONS } from "./health";
import type { Operation } from "./operation";
import { ALIAS_OPERATIONS } from "./resources/aliases";
import { ASSIGNMENT_OPERATIONS } from "./resources/assignments";
import { AUDIT_LOG_OPERATIONS } from "./resources/audit-logs";
import { RESOURCE_OPERATIONS } from "./resources/resources";
import { TAG_OPERATIONS } from "./resources/tags";
import { VOCABULARY_OPERATIONS } from "./resources/vocabularies";

export const OPERATIONS: readonly Operation<unknown>[] = [
  ...Object.values(VOCABULARY_OPERATIONS),
  ...Object.values(TAG_OPERATIONS),
  ...Object.values(ALIAS_OPERATIONS),
  ...Object.values(ASSIGNMENT_OPERATIONS),
  ...Object.values(RESOURCE_OPERATIONS),
  ...Object.values(AUDIT_LOG_OPERATIONS),
  ...Object.values(HEALTH_OPERATIONS),
];
