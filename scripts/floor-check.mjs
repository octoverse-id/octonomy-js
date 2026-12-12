#!/usr/bin/env node
// The engines floor (ENG-14; docs/versioning.md): install the packed tarball into an empty project
// with --ignore-scripts and no dev tooling, then, on the Node running this script, import it as ESM
// and make one request, and require it as CJS. CI's `floor` job runs it on Node 22.0.0.
//
// The project sits in the system temp directory, outside the checkout: a script inside the
// repository would resolve the package name to the repository's own build (package self-reference)
// rather than to what was installed.
//
// Usage: node scripts/floor-check.mjs [TARBALL]   (no TARBALL: pack this checkout's build; make
//        floor-check builds first)
// Exit codes: 0 it loaded and answered | 1 it did not | 2 usage

import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { givenTarball, LISTED, packCheckout, startTarget } from "./check-support.mjs";

const PACKAGE = "@octoverse-id/octonomy";
const TOKEN = "floor-check-token";
const TENANT = "floor-tenant";

const given = givenTarball(process.argv.slice(2), "node scripts/floor-check.mjs [TARBALL]");

// Node resolves modules through symlinks, so compare against the real path.
const dir = realpathSync(mkdtempSync(join(tmpdir(), "octonomy-floor-")));
const target = await startTarget({ token: TOKEN, tenantId: TENANT });
let failed = false;
try {
  const tarball = given ?? packCheckout(dir);
  writeFileSync(join(dir, "package.json"), '{ "name": "floor", "private": true }\n');
  execFileSync(
    "npm",
    ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-save", tarball],
    { cwd: dir, stdio: ["ignore", "ignore", "inherit"] },
  );

  // Each script checks it loaded the installed copy, not some other one.
  writeFileSync(
    join(dir, "floor.mjs"),
    `import { Octonomy } from "${PACKAGE}";
const where = import.meta.resolve("${PACKAGE}");
if (!where.startsWith(${JSON.stringify(`${pathToFileURL(join(dir, "node_modules")).href}/`)})) {
  throw new Error("resolved " + where + ", not the installed package");
}
const client = new Octonomy({ baseUrl: process.env.BASE_URL, token: "${TOKEN}", tenantId: "${TENANT}" });
const page = await client.tags.list();
console.log("esm: listed " + page.data.length + " tags");
`,
  );
  writeFileSync(
    join(dir, "floor.cjs"),
    `const where = require.resolve("${PACKAGE}");
if (!where.startsWith(${JSON.stringify(`${join(dir, "node_modules")}/`)})) {
  throw new Error("resolved " + where + ", not the installed package");
}
const { Octonomy } = require("${PACKAGE}");
new Octonomy({ baseUrl: "http://127.0.0.1:9", token: "${TOKEN}", tenantId: "${TENANT}" });
console.log("cjs: loaded");
`,
  );
  // Asynchronously: the target answers from this process's event loop.
  const run = promisify(execFile);
  const env = { ...process.env, BASE_URL: target.url };
  const { stdout: esm } = await run(process.execPath, ["floor.mjs"], { cwd: dir, env });
  const { stdout: cjs } = await run(process.execPath, ["floor.cjs"], { cwd: dir, env });
  process.stdout.write(esm + cjs);
  if (esm.trim() !== `esm: listed ${LISTED} tags` || cjs.trim() !== "cjs: loaded") {
    throw new Error("unexpected output");
  }
  if (target.requests.length !== 1) {
    throw new Error(`the server received ${target.requests.length} requests, not one`);
  }
  console.log(`floor OK on Node ${process.versions.node}`);
} catch (error) {
  failed = true;
  console.error(`floor-check FAILED on Node ${process.versions.node}: ${error.message}`);
} finally {
  await target.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
