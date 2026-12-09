#!/usr/bin/env bash
# Prove the package works as published (make package-check; CI; publish.yml's build job). It packs
# ONE tarball from the built dist/ and runs every check against that file, so the bytes
# publish.yml stages are the bytes checked here (docs/release.md):
#
#   1. scripts/check-tarball.sh: only the expected files, every entry point, no install hook, no
#      dependencies;
#   2. both module formats load by package name from the unpacked tarball and build a client, and
#      the built VERSION equals the packed package.json's version;
#   3. publint and @arethetypeswrong/cli (attw), both on the tarball, offline.
#
# It prints the tarball's path, sha256 and sha512 integrity last.
#
# Usage: scripts/package-check.sh [OUT_DIR]
#   OUT_DIR  keep the tarball in this directory (publish.yml uploads it from there); by default it
#            is packed into a temporary directory and removed
# Run `npm run build` first; make package-check does.
# Exit codes: 0 ok | 1 a check failed | 2 no build, or usage
set -euo pipefail
[ "$#" -le 1 ] || { echo "usage: package-check.sh [OUT_DIR]" >&2; exit 2; }
work=$(mktemp -d "${TMPDIR:-/tmp}/package-check.XXXXXX")
trap 'rm -rf "$work"' EXIT
if [ "$#" -eq 1 ]; then
  mkdir -p "$1"
  out=$(cd "$1" && pwd)
else
  out=$work/pack
  mkdir -p "$out"
fi
cd "$(dirname "$0")/.."
[ -f dist/index.js ] && [ -f dist/index.cjs ] ||
  { echo "package-check: dist/ is not built; run npm run build (make package-check does)" >&2; exit 2; }

name=$(npm pack --ignore-scripts --pack-destination "$out" --json |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[0].filename))')
tarball=$out/$name
echo "package-check: packed $name"

./scripts/check-tarball.sh "$tarball"

# Load it the way a consumer does: by package name, through the exports map, from node_modules.
consumer=$work/consumer
mkdir -p "$consumer/node_modules/@octoverse-id"
tar -xzf "$tarball" -C "$work"
mv "$work/package" "$consumer/node_modules/@octoverse-id/octonomy"
printf '{ "name": "package-check-consumer", "private": true }\n' >"$consumer/package.json"
expected=$(node -p 'require(process.argv[1]).version' "$consumer/node_modules/@octoverse-id/octonomy/package.json")
# shellcheck disable=SC2016 # JavaScript, not shell
load='
const client = new Octonomy({ baseUrl: "https://octonomy.example.com", token: "package-check", tenantId: "t" });
if (typeof client.tags.walk !== "function") throw new Error("the client has no tags.walk");
if (VERSION !== process.env.EXPECTED) {
  throw new Error(`the built VERSION is ${VERSION}, but the packed package.json says ${process.env.EXPECTED}`);
}'
(
  cd "$consumer"
  EXPECTED=$expected node -e "const { Octonomy, VERSION } = require(\"@octoverse-id/octonomy\");$load
console.log(\"package-check: CommonJS loads\", VERSION);"
  EXPECTED=$expected node --input-type=module -e "import { Octonomy, VERSION } from \"@octoverse-id/octonomy\";$load
console.log(\"package-check: ESM loads\", VERSION);"
)

# Both read only the tarball: publint does not pack, and attw is told not to fetch @types.
npx --no-install publint run "$tarball" --strict
npx --no-install attw "$tarball" --no-definitely-typed --format ascii --no-emoji --no-color

# shellcheck disable=SC2016 # JavaScript, not shell
digests=$(node -e '
const data = require("node:fs").readFileSync(process.argv[1]);
const hash = (algorithm, encoding) => require("node:crypto").createHash(algorithm).update(data).digest(encoding);
console.log(`sha256=${hash("sha256", "hex")}\nintegrity=sha512-${hash("sha512", "base64")}`);' "$tarball")
echo "package-check OK"
echo "tarball=$tarball"
echo "$digests"
