/**
 * Aliases and resolution: give the "featured" label (made by tags.ts) a
 * second slug, then resolve both slugs to the same tag. Run tags.ts first.
 */

import { Octonomy } from "@octoverse-id/octonomy";

const {
  OCTONOMY_BASE_URL: baseUrl = "",
  OCTONOMY_TOKEN: token = "",
  OCTONOMY_TENANT_ID: tenantId = "",
} = process.env;

const client = new Octonomy({ baseUrl, token, tenantId, actorId: "examples" });

const tag = (await client.tags.list({ type: "label", slug: "featured" })).data[0];
if (tag === undefined) {
  throw new Error('no "featured" label: run examples/tags.ts first');
}

// An alias's slug is unique in its scope: find it before creating it.
const existing = (await client.aliases.list({ tagId: tag.id, slug: "highlighted" })).data[0];
const alias =
  existing ??
  (await client.aliases.create({ tagId: tag.id, name: "Highlighted", slug: "highlighted" }));
console.log(`alias ${alias.slug} -> tag ${tag.slug}`);

for (const slug of ["featured", "highlighted"]) {
  // A slug that matches nothing rejects with ValidationError, not NotFoundError.
  const resolution = await client.tags.resolve({ slug, type: "label" });
  const via =
    resolution.matchedType === "alias" ? `alias ${resolution.matchedAlias.slug}` : "its own slug";
  console.log(`resolve ${slug}: tag ${resolution.tag.slug} via ${via}`);
}
