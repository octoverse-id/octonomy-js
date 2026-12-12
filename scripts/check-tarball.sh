#!/usr/bin/env bash
# Check what one packed tarball would put on every consumer's machine. scripts/package-check.sh
# runs it on the tarball it packs, and publish.yml stages that same file (docs/release.md).
#
# It fails when the tarball:
#   - holds a file outside dist/, package.json, README.md, LICENSE, NOTICE and CHANGELOG.md
#     (source, tests, a stray credential; a binding.gyp would also make npm run node-gyp);
#   - lacks one of those top-level files, or a file package.json's main, module, types or exports
#     names;
#   - declares a preinstall, install, postinstall or prepare script: npm runs the first three on
#     every install and prepare on a git install (the 2026-11-11 attack class, docs/release.md);
#   - declares dependencies, optional dependencies or bundled dependencies: the SDK has none
#     (AGENTS.md), and each would run its own install scripts on the consumer's machine. A
#     reviewed runtime dependency changes this check in the same PR.
#
# Usage: scripts/check-tarball.sh TARBALL
# Exit codes: 0 ok | 1 the tarball fails a check | 2 usage, or not a readable npm tarball
set -euo pipefail
[ "$#" -eq 1 ] || { echo "usage: check-tarball.sh TARBALL" >&2; exit 2; }
tarball=$1
entries=$(tar -tzf "$tarball" 2>/dev/null) || { echo "check-tarball: cannot read $tarball as a gzipped tar" >&2; exit 2; }
manifest=$(tar -xzOf "$tarball" package/package.json 2>/dev/null) ||
  { echo "check-tarball: $tarball has no package/package.json; it is not an npm tarball" >&2; exit 2; }

# shellcheck disable=SC2016 # JavaScript, not shell
printf '%s' "$manifest" | ENTRIES="$entries" node -e '
// A directory entry ships nothing by itself (npm pack writes none; tar does); its files are checked.
const entries = new Set(process.env.ENTRIES.split("\n").filter((entry) => entry && !entry.endsWith("/")));
let raw = "";
process.stdin.on("data", (d) => (raw += d)).on("end", () => {
  const problems = [];
  let pkg;
  try {
    pkg = JSON.parse(raw);
  } catch {
    console.error("check-tarball: package/package.json is not JSON");
    process.exit(1);
  }

  const allowed = /^package\/(dist\/.+|package\.json|README\.md|LICENSE|NOTICE|CHANGELOG\.md)$/;
  for (const entry of entries) {
    if (!allowed.test(entry)) problems.push(`ships ${entry}, which is not part of the package`);
  }

  const required = new Set(["package.json", "README.md", "LICENSE", "NOTICE", "CHANGELOG.md"]);
  const targets = (value) =>
    typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(targets) : [];
  for (const target of [pkg.main, pkg.module, pkg.types, ...targets(pkg.exports)]) {
    if (typeof target === "string") required.add(target.replace(/^\.\//, ""));
  }
  for (const file of required) {
    if (!entries.has(`package/${file}`)) problems.push(`lacks ${file}`);
  }

  for (const hook of ["preinstall", "install", "postinstall", "prepare"]) {
    if (pkg.scripts && Object.hasOwn(pkg.scripts, hook)) {
      problems.push(`package.json declares a "${hook}" script, which would run on consumer machines`);
    }
  }
  for (const field of ["dependencies", "optionalDependencies", "bundleDependencies", "bundledDependencies"]) {
    const value = pkg[field];
    const count = Array.isArray(value) ? value.length : value && typeof value === "object" ? Object.keys(value).length : 0;
    if (count > 0) problems.push(`package.json declares ${field}; the SDK has no runtime dependencies (AGENTS.md)`);
  }

  if (problems.length > 0) {
    console.error(`check-tarball: ${process.argv[1]} fails:`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(`check-tarball: ${entries.size} files, all expected; no install hook; no dependencies`);
});' "$tarball"
