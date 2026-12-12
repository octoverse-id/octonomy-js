#!/usr/bin/env bash
# The version stamps of a release must agree (make version-check TAG=<tag>; docs/release.md).
# publish.yml runs it with the tag's version, and a release PR makes it pass:
#
#   package.json       "version": "1.0.0"            (what npm publishes)
#   package-lock.json  "version" and packages[""].version
#   src/version.ts     export const VERSION: string = "1.0.0";   (sent in the User-Agent)
#   CHANGELOG.md       a "## [1.0.0] - YYYY-MM-DD" heading
#   README.md          the install line for the version's stage (docs/release.md, "Stages"):
#                      "npm install <name>@next" for X.Y.Z-alpha.N and X.Y.Z-rc.N, which npm
#                      serves on the next dist-tag, and "npm install <name>" for X.Y.Z; and
#                      every link into the repository (".../octonomy-js/blob/<ref>/...") pinned
#                      to the release tag vX.Y.Z: npm shows the README without docs/, and
#                      between releases the links name main
#
# Usage: scripts/version-check.sh [VERSION] [REPO_DIR]
#   VERSION   the version the stamps must name ("1.0.0", "v1.0.0-rc.1"); default: package.json's
#   REPO_DIR  check this checkout instead of the repository the script is in
# Exit codes: 0 agree | 1 disagree or not releasable | 2 unreadable or usage
set -euo pipefail
[ "$#" -le 2 ] || { echo "usage: version-check.sh [VERSION] [REPO_DIR]" >&2; exit 2; }
expected=${1:-}
expected=${expected#v}
cd "${2:-$(dirname "$0")/..}"

read_json() { # FILE KEY.PATH (an empty segment is the "" key: packages..version)
  node -e '
    const [file, path] = process.argv.slice(1);
    const data = JSON.parse(require("fs").readFileSync(file, "utf8"));
    const value = path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), data);
    if (typeof value !== "string") process.exit(1);
    process.stdout.write(value);' "$1" "$2" 2>/dev/null
}
name=$(read_json package.json name) || { echo "version-check: could not read the name in package.json" >&2; exit 2; }
pkg=$(read_json package.json version) || { echo "version-check: could not read package.json" >&2; exit 2; }
lock=$(read_json package-lock.json version) || { echo "version-check: could not read package-lock.json" >&2; exit 2; }
lockroot=$(read_json package-lock.json packages..version) ||
  { echo "version-check: could not read packages[\"\"] in package-lock.json" >&2; exit 2; }
# With or without the `: string` annotation (it keeps the literal out of the public-API report).
ts=$(sed -nE 's/^export const VERSION(: string)? = "([^"]+)";$/\2/p' src/version.ts 2>/dev/null | head -n1)
[ -n "$ts" ] || { echo "version-check: could not read the version from src/version.ts" >&2; exit 2; }
[ -r README.md ] || { echo "version-check: could not read README.md" >&2; exit 2; }

echo "package.json=$pkg package-lock.json=$lock/$lockroot src/version.ts=$ts"
status=0
if ! [[ $pkg =~ ^[0-9]+\.[0-9]+\.[0-9]+(-(alpha|rc)\.[0-9]+)?$ ]]; then
  echo "FAIL  $pkg is not a releasable X.Y.Z, X.Y.Z-alpha.N or X.Y.Z-rc.N version (a release PR sets one)"
  status=1
fi
for pair in "package-lock.json:$lock" "package-lock.json packages[\"\"]:$lockroot" "src/version.ts:$ts"; do
  [ "${pair##*:}" = "$pkg" ] || { echo "FAIL  ${pair%:*} says ${pair##*:}, not $pkg"; status=1; }
done
if [ -n "$expected" ] && [ "$pkg" != "$expected" ]; then
  echo "FAIL  package.json says $pkg, not $expected"
  status=1
fi
grep -qE "^## \[$(printf '%s' "$pkg" | sed 's/\./\\./g')\] - [0-9]{4}-[0-9]{2}-[0-9]{2}$" CHANGELOG.md ||
  { echo "FAIL  CHANGELOG.md has no \"## [$pkg] - YYYY-MM-DD\" heading"; status=1; }

# One install line, for this version's stage, and never the other stage's.
want="npm install $name" other="npm install $name@next"
if [[ $pkg == *-* ]]; then
  want="npm install $name@next" other="npm install $name"
fi
grep -qxF "$want" README.md || { echo "FAIL  README.md has no \"$want\" line, the install line for $pkg"; status=1; }
! grep -qxF "$other" README.md || { echo "FAIL  README.md still has \"$other\", which is not the install line for $pkg"; status=1; }

# Every link into the repository names this release's tag.
stale=$(grep -oE 'octonomy-js/(blob|tree)/[^/[:space:])]+/' README.md | sort -u | grep -vxE "octonomy-js/(blob|tree)/v$(printf '%s' "$pkg" | sed 's/\./\\./g')/" || true)
if [ -n "$stale" ]; then
  echo "FAIL  README.md links into the repository at $(printf '%s' "$stale" | tr '\n' ' ' | sed 's/ $//'), not at the tag v$pkg"
  status=1
fi

[ "$status" = 0 ] && echo "version-check OK ($pkg)"
exit "$status"
