import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "tsup";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The dual-package hazard (ENG-21, ENG-48): an app can load the ESM build and
// the CommonJS build of the SDK in one process, each with its own classes.
// `instanceof` and `isApiError` must still hold across them, including in a
// consumer bundle whose minifier renames every class.

const root = resolve(import.meta.dirname, "..");
let dir = "";

const consumer = `
import * as esm from "./dist/index.mjs";
import cjs from "./dist/index.cjs";

async function notFound(sdk) {
  const client = new sdk.Octonomy({
    baseUrl: "https://octonomy.test",
    token: "svc_dual_package_token",
    tenantId: "acme",
    fetch: async () =>
      new Response(JSON.stringify({ error: { code: "not_found", message: "m" } }), { status: 404 }),
  });
  try {
    await client.tags.get("tag_1");
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

const fromEsm = await notFound(esm);
const fromCjs = await notFound(cjs);
class Mine extends esm.ApiError {}

console.log(JSON.stringify({
  separateClasses: esm.NotFoundError !== cjs.NotFoundError,
  cjsErrorIsEsmNotFound: fromCjs instanceof esm.NotFoundError,
  esmErrorIsCjsApiError: fromEsm instanceof cjs.ApiError,
  cjsErrorIsEsmOctonomyError: fromCjs instanceof esm.OctonomyError,
  esmIsApiErrorOnCjs: esm.isApiError(fromCjs, "not_found"),
  cjsIsApiErrorOnEsm: cjs.isApiError(fromEsm),
  notAConflict: !(fromCjs instanceof esm.ConflictError),
  notACallerSubclass: !(fromCjs instanceof Mine),
}));
`;

const expected = {
  separateClasses: true,
  cjsErrorIsEsmNotFound: true,
  esmErrorIsCjsApiError: true,
  cjsErrorIsEsmOctonomyError: true,
  esmIsApiErrorOnCjs: true,
  cjsIsApiErrorOnEsm: true,
  notAConflict: true,
  notACallerSubclass: true,
};

function run(file: string): unknown {
  return JSON.parse(execFileSync(process.execPath, [file], { encoding: "utf8" }));
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "octonomy-dual-"));
  await build({
    config: false,
    silent: true,
    entry: { index: join(root, "src/index.ts") },
    format: ["esm", "cjs"],
    outDir: join(dir, "dist"),
    target: "node22",
    dts: false,
    outExtension: ({ format }) => ({ js: format === "esm" ? ".mjs" : ".cjs" }),
  });
  writeFileSync(join(dir, "consumer.mjs"), consumer);
}, 60_000);

afterAll(() => {
  if (dir !== "") {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("the ESM and CommonJS builds in one process", () => {
  it("recognize each other's errors", () => {
    expect(run(join(dir, "consumer.mjs"))).toEqual(expected);
  });

  it("still do in a minified consumer bundle", async () => {
    await build({
      config: false,
      silent: true,
      entry: { bundle: join(dir, "consumer.mjs") },
      format: ["esm"],
      outDir: join(dir, "out"),
      platform: "node",
      target: "node22",
      minify: true,
      noExternal: [/.*/],
      dts: false,
      outExtension: () => ({ js: ".mjs" }),
    });
    expect(run(join(dir, "out", "bundle.mjs"))).toEqual(expected);
  }, 60_000);
});
