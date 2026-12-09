/**
 * Vocabularies and tags: find or create a vocabulary and a tag in it, then
 * read them back. It finds what an earlier run made, so it runs any number of
 * times with the same output.
 *
 *   make examples          # every example, twice, against the dev server
 */

import { ConflictError, Octonomy, type Tag, type Vocabulary } from "@octoverse-id/octonomy";

const {
  OCTONOMY_BASE_URL: baseUrl = "",
  OCTONOMY_TOKEN: token = "",
  OCTONOMY_TENANT_ID: tenantId = "",
} = process.env;

// actorId attributes every write to this program in the audit log.
const client = new Octonomy({ baseUrl, token, tenantId, actorId: "examples" });

/** The "labels" vocabulary: created once, then found by its slug. */
async function labels(): Promise<Vocabulary> {
  const found = (await client.vocabularies.list({ slug: "labels" })).data[0];
  return found ?? client.vocabularies.create({ name: "Labels", slug: "labels" });
}

/** The "featured" label: created once, then found by type and slug. */
async function featured(vocabulary: Vocabulary): Promise<Tag> {
  const found = (await client.tags.list({ type: "label", slug: "featured" })).data[0];
  if (found !== undefined) {
    return found;
  }
  try {
    return await client.tags.create({
      name: "Featured",
      slug: "featured",
      type: "label",
      vocabularyId: vocabulary.id,
      metadata: { source: "examples" },
    });
  } catch (error) {
    // Another run created it between the list and the create.
    if (error instanceof ConflictError) {
      const raced = (await client.tags.list({ type: "label", slug: "featured" })).data[0];
      if (raced !== undefined) return raced;
    }
    throw error;
  }
}

const vocabulary = await labels();
const tag = await featured(vocabulary);
console.log(`vocabulary ${vocabulary.slug}: ${vocabulary.name}`);
console.log(`tag ${tag.type}/${tag.slug}: ${tag.name}, active ${tag.isActive}`);

// walk() reads every page; list() reads one.
let labelCount = 0;
for await (const label of client.tags.walk({ type: "label", vocabularyId: vocabulary.id })) {
  labelCount += label.isActive ? 1 : 0;
}
console.log(`${labelCount} active label tag(s) in ${vocabulary.slug}`);
