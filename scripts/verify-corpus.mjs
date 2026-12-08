#!/usr/bin/env node
// Re-fetch every vendored file from its repository at its recorded commit and
// compare it with test/vendored.json and the local copy (ENG-28). The test
// suite checks the local files against the manifest offline; this checks the
// manifest against upstream, so a hand-edited fixture with a matching edited
// sha256 still fails here. Needs network access to raw.githubusercontent.com;
// sends no credentials.
//
// Usage: node scripts/verify-corpus.mjs   (or: make verify-corpus)

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const ROOT = new URL("..", import.meta.url);
const TIMEOUT_MS = 30_000;
const CONCURRENCY = 8;

const manifest = JSON.parse(readFileSync(new URL("test/vendored.json", ROOT), "utf8"));
const entries = Object.entries(manifest.files);

/** Refuse an entry that would build a URL outside the expected repositories. */
function check(local, entry) {
  if (!/^octoverse-id\/[a-z0-9-]+$/.test(entry.repository)) {
    return `bad repository "${entry.repository}"`;
  }
  if (!/^[0-9a-f]{40}$/.test(entry.commit)) {
    return `bad commit "${entry.commit}"`;
  }
  if (!/^[0-9a-f]{64}$/.test(entry.sha256)) {
    return `bad sha256 "${entry.sha256}"`;
  }
  if (
    !/^[A-Za-z0-9._/-]+$/.test(entry.path) ||
    entry.path.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    return `bad upstream path "${entry.path}"`;
  }
  if (local.split("/").some((part) => part === "" || part === "." || part === "..")) {
    return `bad local path "${local}"`;
  }
  return null;
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function verify(local, entry) {
  const defect = check(local, entry);
  if (defect !== null) {
    return defect;
  }
  const url = `https://raw.githubusercontent.com/${entry.repository}/${entry.commit}/${entry.path}`;
  let response;
  try {
    response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    return `fetch failed (${error instanceof Error ? error.name : "error"}) for ${url}`;
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    return `HTTP ${response.status} for ${url}`;
  }
  const upstream = sha256(Buffer.from(await response.arrayBuffer()));
  const copy = sha256(readFileSync(new URL(local, ROOT)));
  if (upstream !== entry.sha256) {
    return `upstream sha256 ${upstream} differs from the manifest's ${entry.sha256}`;
  }
  if (copy !== entry.sha256) {
    return `local sha256 ${copy} differs from the manifest's ${entry.sha256}`;
  }
  return null;
}

const failures = [];
let next = 0;
async function worker() {
  while (next < entries.length) {
    const [local, entry] = entries[next++];
    const problem = await verify(local, entry);
    if (problem !== null) {
      failures.push(`${local}: ${problem}`);
    }
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

if (failures.length > 0) {
  for (const failure of failures.sort()) {
    console.error(`FAIL ${failure}`);
  }
  console.error(`verify-corpus: ${failures.length} of ${entries.length} files failed`);
  process.exit(1);
}
console.log(`verify-corpus: ${entries.length} files match their upstream commits`);
