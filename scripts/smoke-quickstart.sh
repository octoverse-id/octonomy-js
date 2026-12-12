#!/usr/bin/env bash
# Smoke one release candidate (docs/release.md, "Smoke"; .github/workflows/smoke.yml): install it
# into an empty project with --ignore-scripts, take the quickstart from the README it ships, and run
# it twice, requiring each run to print the README's expected output (DX-3, ENG-31).
#
# The quickstart is the installed README's first ```js block, saved as quickstart.mjs and run with
# `node quickstart.mjs`, verbatim; its expected output is the first ```text block after it. The
# quickstart reads OCTONOMY_BASE_URL, OCTONOMY_TOKEN and OCTONOMY_TENANT_ID from the environment,
# and prints no ids, timestamps or request ids, so against the harness's fixed seed data the
# comparison is deterministic.
#
# Usage: smoke-quickstart.sh SPEC DIR
#   SPEC  a version to install from npm (X.Y.Z, X.Y.Z-alpha.N or X.Y.Z-rc.N), or the path of a .tgz
#   DIR   a directory to install into: missing or empty, and outside any checkout, so nothing
#         resolves the package from anywhere but what was installed
# Prints "run <n>: <seconds>s" for each run.
# Exit codes: 0 both runs printed the README's output | 1 the install or a run failed, or a run
#             printed something else | 2 usage | 3 the installed README has no quickstart
set -euo pipefail

die() {
  echo "smoke-quickstart: $1" >&2
  exit "${2:-1}"
}

[ "$#" -eq 2 ] || die "usage: smoke-quickstart.sh SPEC DIR" 2
spec=$1
dir=$2
package=${SMOKE_PACKAGE:-@octoverse-id/octonomy}

if [[ $spec =~ ^[0-9]+\.[0-9]+\.[0-9]+(-(alpha|rc)\.[0-9]+)?$ ]]; then
  install="$package@$spec"
elif [[ $spec == *.tgz ]] && [ -f "$spec" ]; then
  install=$(cd "$(dirname "$spec")" && pwd)/$(basename "$spec")
  package=$(tar -xzOf "$install" package/package.json | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).name') ||
    die "cannot read the package name in $spec" 2
else
  die "SPEC must be a release version or the path of a .tgz, not '$spec'" 2
fi
if [ -e "$dir" ] && [ -n "$(ls -A "$dir")" ]; then
  die "$dir is not empty" 2
fi
mkdir -p "$dir"
cd "$dir"
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  die "$dir is inside a git checkout; smoke installs outside one" 2
fi

# Not `npm init`: it derives a package name from the directory's, and refuses an unusual one.
printf '{ "name": "smoke", "private": true }\n' >package.json
npm install --ignore-scripts --no-audit --no-fund "$install" >/dev/null || die "npm install $install failed"

readme="node_modules/$package/README.md"
[ -r "$readme" ] || die "the installed package has no README.md" 3
# shellcheck disable=SC2016 # JavaScript, not shell
node -e '
  const fs = require("fs");
  const lines = fs.readFileSync(process.argv[1], "utf8").split("\n");
  const block = (lang, from) => {
    const start = lines.findIndex((line, index) => index >= from && line === "```" + lang);
    if (start === -1) return null;
    const end = lines.indexOf("```", start + 1);
    return end === -1 ? null : { end, text: lines.slice(start + 1, end).join("\n") + "\n" };
  };
  const quickstart = block("js", 0);
  const expected = quickstart === null ? null : block("text", quickstart.end + 1);
  if (quickstart === null || expected === null) process.exit(3);
  fs.writeFileSync("quickstart.mjs", quickstart.text);
  fs.writeFileSync("expected.txt", expected.text);' "$readme" ||
  die "$readme has no \`\`\`js quickstart followed by a \`\`\`text output block" 3

status=0
for run in 1 2; do
  started=$(date +%s)
  if ! node quickstart.mjs >"run-$run.txt" 2>"run-$run.err"; then
    echo "FAIL  run $run of the quickstart failed:"
    sed 's/^/  /' "run-$run.txt" "run-$run.err"
    status=1
    continue
  fi
  echo "run $run: $(($(date +%s) - started))s"
  if ! cmp -s expected.txt "run-$run.txt"; then
    echo "FAIL  run $run printed something other than the README's output:"
    diff expected.txt "run-$run.txt" | sed 's/^/  /' || true
    status=1
  fi
done
[ "$status" = 0 ] && echo "smoke OK: both runs printed the README's output"
exit "$status"
