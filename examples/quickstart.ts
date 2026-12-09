/**
 * Quickstart for the Octonomy TypeScript SDK: configure a client, create a
 * vocabulary and a tag, list and walk tags, and handle a typed error.
 *
 * The client targets the v2 API (a server ≥2.0.0); add `apiVersion: "v1"`
 * to the config for an older server.
 *
 * Run it against a throwaway local Octonomy in Docker (`make quickstart`, which
 * boots the dev server unless one is running), or against your own server:
 *
 *   OCTONOMY_BASE_URL=http://localhost:8000 \
 *   OCTONOMY_TOKEN=svc_... \
 *   OCTONOMY_TENANT_ID=acme \
 *   npx --no-install tsx examples/quickstart.ts
 *
 * It can run any number of times: it reuses the vocabulary and the tag it
 * created before.
 */

import { ConflictError, isApiError, Octonomy, type Vocabulary } from "../src";

function env(key: string, fallback: string): string {
  const value = process.env[key];
  return value === undefined || value === "" ? fallback : value;
}

async function main(): Promise<void> {
  const client = new Octonomy({
    baseUrl: env("OCTONOMY_BASE_URL", "http://localhost:8000"),
    token: env("OCTONOMY_TOKEN", "svc_local_dev"),
    tenantId: env("OCTONOMY_TENANT_ID", "acme"),
    actorId: "quickstart-example",
  });

  const vocab = await labelsVocabulary(client);
  console.log(`using vocabulary ${vocab.name} (${vocab.id})`);

  try {
    const tag = await client.tags.create({
      name: "Featured",
      slug: "featured",
      type: "label",
      vocabularyId: vocab.id,
      metadata: { source: "quickstart" },
    });
    console.log(`created tag ${tag.name} (${tag.id})`);
  } catch (error) {
    if (error instanceof ConflictError) {
      console.log("tag already exists; continuing");
    } else {
      throw error;
    }
  }

  const page = await client.tags.list({ type: "label", limit: 20 });
  console.log(`tenant has ${page.data.length} label tag(s) on this page`);

  let total = 0;
  for await (const _tag of client.tags.walk({ type: "label" })) {
    total += 1;
  }
  console.log(`tenant has ${total} label tag(s) in all`);
}

/** Create the "labels" vocabulary, or read the one an earlier run created. */
async function labelsVocabulary(client: Octonomy): Promise<Vocabulary> {
  try {
    return await client.vocabularies.create({ name: "Labels", slug: "labels" });
  } catch (error) {
    if (!(error instanceof ConflictError)) {
      throw error;
    }
    const existing = (await client.vocabularies.list({ slug: "labels" })).data[0];
    if (existing === undefined) {
      throw error;
    }
    return existing;
  }
}

main().catch((error: unknown) => {
  const message = isApiError(error) ? error.message : String(error);
  console.error(`Octonomy error: ${message}`);
  process.exitCode = 1;
});
