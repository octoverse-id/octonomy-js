/**
 * Audit logs: the history of the "featured" label (made by tags.ts), newest
 * first. Needs a token with the audit:read scope. Run tags.ts first.
 */

import { Octonomy } from "@octoverse-id/octonomy";

const {
  OCTONOMY_BASE_URL: baseUrl = "",
  OCTONOMY_TOKEN: token = "",
  OCTONOMY_TENANT_ID: tenantId = "",
} = process.env;

const client = new Octonomy({ baseUrl, token, tenantId });

const tag = (await client.tags.list({ type: "label", slug: "featured" })).data[0];
if (tag === undefined) {
  throw new Error('no "featured" label: run examples/tags.ts first');
}

const actions = new Map<string, number>();
for await (const entry of client.tags.walkAuditLogs(tag.id, { actorId: "examples" })) {
  actions.set(entry.action, (actions.get(entry.action) ?? 0) + 1);
}
for (const [action, count] of [...actions].sort()) {
  console.log(`${action}: ${count}`);
}
