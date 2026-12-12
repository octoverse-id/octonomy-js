/**
 * Assignments and resource tags: tag a product with the "featured" label
 * (made by tags.ts), then read the product's tags. Run tags.ts first.
 * Assignments belong to an application: OCTONOMY_APPLICATION_ID names it.
 */

import { Octonomy } from "@octoverse-id/octonomy";

const {
  OCTONOMY_BASE_URL: baseUrl = "",
  OCTONOMY_TOKEN: token = "",
  OCTONOMY_TENANT_ID: tenantId = "",
  OCTONOMY_APPLICATION_ID: applicationId = "",
} = process.env;

const client = new Octonomy({ baseUrl, token, tenantId, actorId: "examples" });

const tag = (await client.tags.list({ type: "label", slug: "featured" })).data[0];
if (tag === undefined) {
  throw new Error('no "featured" label: run examples/tags.ts first');
}

const product = { resourceType: "product", resourceId: "sku-example-1" };

// Naming the tag by tagId makes the create idempotent: a second run gets the
// existing assignment back (created: false) instead of a duplicate.
await client.assignments.create({ applicationId, tagId: tag.id, ...product });

const slugs: string[] = [];
for await (const assigned of client.resources.walkTags(product.resourceType, product.resourceId, {
  applicationId,
})) {
  slugs.push(assigned.tag.slug);
}
console.log(`${product.resourceType} ${product.resourceId}: ${slugs.sort().join(", ")}`);
