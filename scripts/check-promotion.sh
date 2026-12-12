#!/usr/bin/env bash
# Assert that a stable X.Y.Z ships the code its last release candidate shipped (ENG-38;
# docs/release.md, "Promoting the last rc"). Smoke and the owner's approval ran against that rc,
# so a stable release that changed anything else would reach `latest` untested. Any fix ships as
# another -rc.N first.
#
# It compares COMMIT with the highest vX.Y.Z-rc.N tag and allows only release metadata:
#   package.json, package-lock.json  the "version" fields (the lockfile's two copies)
#   src/version.ts                   the VERSION literal
#   CHANGELOG.md                     anything
#   docs/release.md                  anything: the release record gains each rc's row after its tag,
#                                    and the file is not in the package and no build step reads it
#   README.md                        the install line ("npm install <name>" or "<name>@next") and
#                                    the release tag its repository links are pinned to
#                                    (".../octonomy-js/blob/vX.Y.Z/..." or tree/)
# Any other change, added file or deleted file fails it.
#
# A prerelease, and a stable version with no rc tag, have nothing to compare, and pass.
#
# Usage: check-promotion.sh VERSION [COMMIT] [REPO_DIR]
#   VERSION   the version being released, "1.0.0" or "v1.0.0"; alpha and rc versions pass
#   COMMIT    the release commit (default HEAD)
#   REPO_DIR  run against this checkout instead of the current directory (the self-test)
# Exit codes: 0 ok, or nothing to compare | 1 more than release metadata changed | 2 usage |
#             3 cannot determine (fails closed)
set -euo pipefail

die() {
  echo "check-promotion: $1" >&2
  exit "${2:-1}"
}

if [ "$#" -lt 1 ] || [ "$#" -gt 3 ]; then
  echo "usage: check-promotion.sh VERSION [COMMIT] [REPO_DIR]" >&2
  exit 2
fi
[[ $1 =~ ^v?[0-9]+\.[0-9]+\.[0-9]+(-(alpha|rc)\.[0-9]+)?$ ]] ||
  die "'$1' is not an X.Y.Z, X.Y.Z-alpha.N or X.Y.Z-rc.N version" 2
version=${1#v}
commit=${2:-HEAD}
if [ "$#" -eq 3 ]; then
  [ -d "$3" ] || die "repo dir '$3' does not exist" 2
  cd "$3"
fi

if [[ $version == *-* ]]; then
  echo "ok    $version is a prerelease; only a stable version is compared with its last rc"
  exit 0
fi

sha=$(git rev-parse --verify "$commit^{commit}" 2>/dev/null) ||
  die "'$commit' is not a commit in this repository" 3

# The highest N among the exact vX.Y.Z-rc.N tags.
escaped=$(printf '%s' "$version" | sed 's/\./\\./g')
rc=$(git tag --list "v$version-rc.*" | grep -E "^v$escaped-rc\.[0-9]+$" | sort -t. -k4,4n | tail -n1 || true)
if [ -z "$rc" ]; then
  echo "ok    no v$version-rc.N tag; nothing to compare"
  exit 0
fi
rc_sha=$(git rev-parse --verify "$rc^{commit}" 2>/dev/null) || die "cannot resolve $rc" 3
git merge-base --is-ancestor "$rc_sha" "$sha" ||
  die "$rc is not in the history of $sha; release $version from the branch that carries its last rc" 1

changed=$(git diff --name-status --no-renames "$rc_sha" "$sha") || die "cannot diff $rc..$sha" 3
name=$(git show "$sha:package.json" 2>/dev/null | node -e '
  let s = "";
  process.stdin.on("data", (d) => (s += d)).on("end", () => process.stdout.write(JSON.parse(s).name));') ||
  die "cannot read the package name from package.json at $sha" 3
work=$(mktemp -d "${TMPDIR:-/tmp}/check-promotion.XXXXXX")
trap 'rm -rf "$work"' EXIT

# Print the file with its release metadata blanked, so two versions compare equal when only that
# metadata differs.
# shellcheck disable=SC2016 # JavaScript, not shell
blank() { # FILE (on stdin)
  NAME=$name node -e '
    const file = process.argv[1];
    let text = "";
    process.stdin.on("data", (d) => (text += d)).on("end", () => {
      if (file === "package.json" || file === "package-lock.json") {
        const data = JSON.parse(text);
        delete data.version;
        if (file === "package-lock.json" && data.packages?.[""]) delete data.packages[""].version;
        text = JSON.stringify(data, null, 2);
      } else if (file === "src/version.ts") {
        text = text.replace(/^(export const VERSION(?:: string)? = )"[^"]*";$/m, "$1\"\";");
      } else if (file === "README.md") {
        const name = process.env.NAME.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
        text = text.replace(new RegExp(`^npm install ${name}(@next)?$`, "gm"), "npm install <install line>");
        // The tarball ships no docs/, so README links into the repository name the release tag.
        text = text.replace(/(\/octonomy-js\/(?:blob|tree)\/)v[0-9]+\.[0-9]+\.[0-9]+(-(alpha|rc)\.[0-9]+)?\//g, "$1<tag>/");
      }
      process.stdout.write(text);
    });' "$1"
}

describe() { # a git diff --name-status letter
  case "$1" in
    A) echo added ;;
    D) echo deleted ;;
    *) echo "changed ($1)" ;;
  esac
}

status=0
while IFS=$'\t' read -r kind file; do
  [ -n "$file" ] || continue
  case "$file" in
    CHANGELOG.md | docs/release.md) continue ;;
    package.json | package-lock.json | src/version.ts | README.md)
      if [ "$kind" != M ]; then
        echo "FAIL  $file was $(describe "$kind") since $rc"
        status=1
        continue
      fi
      git show "$rc_sha:$file" | blank "$file" >"$work/before" || die "cannot read $file at $rc" 3
      git show "$sha:$file" | blank "$file" >"$work/after" || die "cannot read $file at $sha" 3
      if ! cmp -s "$work/before" "$work/after"; then
        echo "FAIL  $file changed beyond its release metadata since $rc"
        status=1
      fi
      ;;
    *)
      echo "FAIL  $file was $(describe "$kind") since $rc; only release metadata may change after the last rc"
      status=1
      ;;
  esac
done <<<"$changed"

if [ "$status" != 0 ]; then
  die "ship the change as another -rc.N first, then promote that rc to $version" 1
fi
echo "ok    $sha changes only release metadata since $rc"
