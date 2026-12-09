/**
 * The docs check (DES-13, DX-20, ENG-53), run by `make check` after a build:
 *
 * - Type-checks every `ts` (`typescript`) and `js` (`javascript`, `mjs`)
 *   block in the README and docs/guide.md against the built package, as a
 *   consumer project would import it (`@octoverse-id/octonomy` resolves to
 *   dist/ through the package's own `exports`). Blocks share the ambient
 *   prelude in docs/snippet-prelude.d.ts for client setup. A block that needs a
 *   package this repository does not install opts out with
 *   `<!-- docs-check: skip (<reason>) -->` on the line before its fence. A
 *   `tsx` or `jsx` block fails: it would not be checked.
 * - Checks every link from those files to a repo file, and its anchor: inline
 *   links (with or without a title), reference definitions, autolinks and
 *   `href`s. The README ships in the npm tarball without docs/, so its links to
 *   repo files are absolute GitHub URLs, on `main` between releases; a release
 *   PR pins them to its tag, which scripts/version-check.sh enforces.
 *
 * Exit codes: 0 when every check passes, 1 when one fails.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, "..");
const SOURCES = ["README.md", "docs/guide.md"];
const PRELUDE = "docs/snippet-prelude.d.ts";
const OUT = join(ROOT, ".docs-check");
const REPO = "https://github.com/octoverse-id/octonomy-js";
const SKIP = /^<!-- docs-check: skip \(([^)]+)\) -->$/;

const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
  version: string;
};
const failures: string[] = [];

interface Block {
  source: string;
  line: number;
  lang: "ts" | "js";
  code: string;
}

const LANGS: Readonly<Record<string, "ts" | "js">> = {
  ts: "ts",
  typescript: "ts",
  js: "js",
  javascript: "js",
  mjs: "js",
};

interface Fence {
  /** The 0-based line of the opening fence. */
  start: number;
  /** The 0-based line of the closing fence. */
  end: number;
  /** The info string's first word, lower case ("" when there is none). */
  lang: string;
  /** The lines between the fences, with the fence's indentation removed. */
  code: string;
}

/**
 * The fenced blocks of a markdown file, backtick or tilde, indented (inside a
 * list item) or not. An unclosed fence is a failure.
 */
function fencesOf(source: string, text: string): Fence[] {
  const fences: Fence[] = [];
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const open = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[index] ?? "");
    if (open === null) continue;
    const [, indent = "", marker = "", info = ""] = open;
    let end = index + 1;
    while (end < lines.length) {
      const close = (lines[end] ?? "").trim();
      if (close.startsWith(marker) && /^(`+|~+)$/.test(close)) break;
      end += 1;
    }
    if (end === lines.length) {
      failures.push(`${source}:${index + 1}: unclosed code fence`);
      break;
    }
    const code = lines
      .slice(index + 1, end)
      .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line.trimStart()))
      .join("\n");
    fences.push({ start: index, end, lang: info.toLowerCase(), code });
    index = end;
  }
  return fences;
}

/** The fenced ts/js blocks of a markdown file, with the line each starts on. */
function blocksOf(source: string, text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.split("\n");
  for (const fence of fencesOf(source, text)) {
    const previous =
      lines
        .slice(0, fence.start)
        .reverse()
        .find((line) => line.trim() !== "") ?? "";
    if (SKIP.test(previous.trim())) continue;
    if (fence.lang === "tsx" || fence.lang === "jsx") {
      failures.push(
        `${source}:${fence.start + 1}: a ${fence.lang} block is not checked; use ts or js`,
      );
      continue;
    }
    const lang = LANGS[fence.lang];
    if (lang !== undefined) {
      blocks.push({ source, line: fence.start + 2, lang, code: fence.code });
    }
  }
  return blocks;
}

/** The text of a markdown file with every fenced block's lines blanked, keeping line numbers. */
function proseOf(source: string, text: string): string[] {
  const lines = text.split("\n");
  for (const fence of fencesOf(source, text)) {
    for (let line = fence.start; line <= fence.end; line += 1) lines[line] = "";
  }
  return lines;
}

/** Type-check every block as its own module, against the built package. */
function checkBlocks(blocks: Block[]): void {
  if (!existsSync(join(ROOT, "dist/index.d.ts"))) {
    failures.push("dist/index.d.ts is missing: run `npm run build` first");
    return;
  }
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const files = new Map<string, Block>();
  for (const [index, block] of blocks.entries()) {
    const name = `${block.source.replace(/\W+/g, "-")}-${index}.${block.lang === "ts" ? "ts" : "mjs"}`;
    const file = join(OUT, name);
    // `export {}` makes the block a module, so blocks do not share names and
    // top-level await is allowed.
    writeFileSync(file, `${block.code}\nexport {};\n`);
    files.set(file, block);
  }
  const program = ts.createProgram([join(ROOT, PRELUDE), ...files.keys()], {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2022.d.ts"],
    types: ["node"],
    allowJs: true,
    checkJs: true,
    skipLibCheck: true,
  });
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    const file = diagnostic.file;
    const block = file === undefined ? undefined : files.get(resolve(file.fileName));
    if (file === undefined || block === undefined || diagnostic.start === undefined) {
      failures.push(`${file === undefined ? "" : `${relative(ROOT, file.fileName)}: `}${message}`);
      continue;
    }
    const { line } = file.getLineAndCharacterOfPosition(diagnostic.start);
    failures.push(`${block.source}:${block.line + line}: ${message}`);
  }
  rmSync(OUT, { recursive: true, force: true });
}

/** GitHub's heading anchors for a markdown file, plus explicit `<a id>` anchors. */
function anchorsOf(file: string): Set<string> {
  const text = proseOf(file, readFileSync(file, "utf8")).join("\n");
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  for (const [, heading] of text.matchAll(/^#{1,6} (.+)$/gm)) {
    const slug = (heading ?? "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\- _]/gu, "")
      .replace(/ /g, "-");
    const count = seen.get(slug) ?? 0;
    anchors.add(count === 0 ? slug : `${slug}-${count}`);
    seen.set(slug, count + 1);
  }
  for (const [, id] of text.matchAll(/<a (?:id|name)="([^"]+)"/g)) {
    anchors.add(id ?? "");
  }
  return anchors;
}

/** Check one link target from a markdown file. */
function checkLink(source: string, line: number, target: string): void {
  const at = `${source}:${line}: ${target}`;
  let path: string;
  let anchor: string | undefined;
  if (target.startsWith(`${REPO}/`)) {
    const pinned = new RegExp(`^${REPO}/(?:blob|tree)/([^/]+)/([^#]*)(?:#(.*))?$`).exec(target);
    if (pinned === null) {
      if (/\/(?:blob|tree)\//.test(target)) failures.push(`${at}: not a blob or tree link`);
      return;
    }
    if (source === "README.md" && pinned[1] !== "main" && pinned[1] !== `v${version}`) {
      failures.push(`${at}: link to main, or to this release's tag v${version}`);
    }
    path = join(ROOT, pinned[2] ?? "");
    anchor = pinned[3];
  } else if (/^[a-z]+:/i.test(target)) {
    return; // another site, or mailto:; not checked here
  } else {
    const [file, hash] = target.split("#", 2) as [string, string | undefined];
    if (source === "README.md" && file !== "") {
      failures.push(`${at}: the npm tarball has no repo files; use ${REPO}/blob/main/...`);
      return;
    }
    path = file === "" ? join(ROOT, source) : resolve(dirname(join(ROOT, source)), file);
    anchor = hash;
  }
  if (!existsSync(path)) {
    failures.push(`${at}: no such file`);
    return;
  }
  if (anchor !== undefined && anchor !== "") {
    if (statSync(path).isDirectory() || !path.endsWith(".md")) {
      failures.push(`${at}: an anchor on a file that has no headings`);
    } else if (!anchorsOf(path).has(anchor)) {
      failures.push(`${at}: no heading or <a id> for #${anchor}`);
    }
  }
}

/** Link targets on one line of prose: inline (with an optional title), reference definitions, autolinks, hrefs. */
const LINK_FORMS = [
  /\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g,
  /^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/g,
  /<(https?:\/\/[^>\s]+)>/g,
  /\bhref="([^"]+)"/g,
];

function checkLinks(source: string, text: string): void {
  for (const [index, line] of proseOf(source, text).entries()) {
    const prose = line.replace(/`[^`]*`/g, "");
    for (const form of LINK_FORMS) {
      for (const [, target] of prose.matchAll(form)) {
        checkLink(source, index + 1, target ?? "");
      }
    }
  }
}

const blocks: Block[] = [];
for (const source of SOURCES) {
  const text = readFileSync(join(ROOT, source), "utf8");
  blocks.push(...blocksOf(source, text));
  checkLinks(source, text);
}
checkBlocks(blocks);

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL  ${failure}`);
  process.exit(1);
}
console.log(`check-docs: ${blocks.length} snippets type-check and every link resolves`);
