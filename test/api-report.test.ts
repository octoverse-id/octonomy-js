import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OPERATIONS } from "../src/operations";
import {
  exportedDeclarations,
  methodShapes,
  renderModels,
  renderReport,
  renderSignatures,
} from "./api-report";

const exported = exportedDeclarations();
const shapes = methodShapes(exported);
const apiDoc = readFileSync(new URL("../docs/api.md", import.meta.url), "utf8");

/** The body of a `## <title>` section of docs/api.md, up to the next `## `. */
function section(title: string): string {
  const start = apiDoc.indexOf(`\n## ${title}\n`);
  if (start === -1) {
    throw new Error(`docs/api.md has no "## ${title}" section`);
  }
  const body = apiDoc.slice(start + title.length + 5);
  const end = body.indexOf("\n## ");
  return (end === -1 ? body : body.slice(0, end)).trim();
}

describe("the public-API report (ENG-23)", () => {
  it("matches docs/public-api.md", async () => {
    await expect(renderReport(exported)).toMatchFileSnapshot("../docs/public-api.md");
  });

  it("reports VERSION as a string, so a version bump leaves the report unchanged (ENG-38)", () => {
    expect(exported.find((entry) => entry.name === "VERSION")?.text).toBe(
      "export declare const VERSION: string;",
    );
  });

  it("reports every export of src/index.ts", () => {
    const index = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
    const names = [...index.matchAll(/^\s+(\w+),?$|export (?:type )?\{ (\w+) \}/gm)].map(
      (match) => match[1] ?? match[2],
    );
    for (const name of names) {
      expect(exported.map((entry) => entry.name)).toContain(name);
    }
    expect(exported.every((entry) => entry.text !== "")).toBe(true);
  });
});

describe("docs/api.md, against the declarations (DES-1)", () => {
  it("gives every method options last", () => {
    for (const method of shapes) {
      // The health probes take only a signal, in their own options type.
      const entry = OPERATIONS.find((operation) => operation.name === method.name);
      expect(method.parameters.at(-1), method.name).toEqual({
        name: "options",
        optional: true,
        type: entry?.base === "server" ? "HealthRequestOptions | null" : "RequestOptions | null",
      });
    }
  });

  it("has the signature table", () => {
    expect(section("Signatures")).toBe(renderSignatures(shapes));
  });

  it("has the model tables", () => {
    expect(section("Models")).toBe(renderModels(exported, shapes));
  });

  it("writes out a scoped call for every method", () => {
    const calls = section("Scoped calls");
    // A method that takes no namespace (a health probe) has no scoped call.
    for (const operation of OPERATIONS.filter((entry) => entry.options.has("namespace"))) {
      const line = calls.split("\n").find((text) => text.includes(`client.${operation.name}(`));
      expect(line, operation.name).toMatch(/scoped\)/);
    }
  });
});
