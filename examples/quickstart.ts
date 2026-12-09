/**
 * The README quickstart, typed: one read, the tenant's color tags.
 *
 * Run it against a throwaway local Octonomy in Docker (`make quickstart`, which
 * builds the SDK and boots the dev server unless one is running), or against
 * your own server after `npm run build`:
 *
 *   OCTONOMY_BASE_URL=http://localhost:8000 \
 *   OCTONOMY_TOKEN=svc_... \
 *   OCTONOMY_TENANT_ID=acme \
 *   TSX_TSCONFIG_PATH=examples/tsconfig.json npx --no-install tsx examples/quickstart.ts
 *
 * On the dev server's seeded tenant it prints:
 *
 *   3 color tags
 *   - green: Green
 *   - maroon: Maroon
 *   - red: Red
 *
 * and on a tenant with no color tags, `0 color tags`.
 */

import { Octonomy } from "@octoverse-id/octonomy";

const {
  OCTONOMY_BASE_URL: baseUrl = "",
  OCTONOMY_TOKEN: token = "",
  OCTONOMY_TENANT_ID: tenantId = "",
} = process.env;

const client = new Octonomy({ baseUrl, token, tenantId });

const page = await client.tags.list({ type: "color" });
console.log(`${page.pagination.count} color tags`);
for (const tag of page.data) {
  console.log(`- ${tag.slug}: ${tag.name}`);
}
