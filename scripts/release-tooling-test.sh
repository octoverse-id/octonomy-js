#!/usr/bin/env bash
# Proves the release scripts pass and fail as documented (make release-tooling-check; CI):
# check-release-merge.sh and check-promotion.sh against real merge commits and tags (their rules
# cannot be tested any other way), version-check.sh, release-notes.sh and check-tarball.sh. A
# publish runs once per tag and tags never move, so these guards are tested here rather than
# discovered broken on a release.
set -euo pipefail
cd "$(dirname "$0")/.."
scripts=$PWD/scripts
repo=$(mktemp -d "${TMPDIR:-/tmp}/release-tooling.XXXXXX")
trap 'rm -rf "$repo" "$repo.root" "$repo.pack" "$repo.smoke"' EXIT

# Hermetic git: no global or system config (a CI runner has no identity, a laptop may sign
# commits or run hooks), and one identity for every commit and tag below.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid
export GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid

name=@example/sdk

# --- this repository's version stamps -----------------------------------------------------------
write_stamp() { # DIR VERSION: package.json, the lockfile's two copies, src/version.ts, README
  mkdir -p "$1/src"
  printf '{\n  "name": "%s",\n  "version": "%s",\n  "type": "module"\n}\n' "$name" "$2" >"$1/package.json"
  printf '{\n  "name": "%s",\n  "version": "%s",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {\n      "name": "%s",\n      "version": "%s"\n    }\n  }\n}\n' \
    "$name" "$2" "$name" "$2" >"$1/package-lock.json"
  printf '/** The SDK version. */\nexport const VERSION: string = "%s";\n' "$2" >"$1/src/version.ts"
  local install="npm install $name"
  [[ $2 == *-* ]] && install="npm install $name@next"
  # shellcheck disable=SC2016 # Markdown fences, not shell
  printf '# SDK\n\n```bash\n%s\n```\n\nUsage: [guide](https://github.com/octoverse-id/octonomy-js/blob/v%s/docs/guide.md).\n' \
    "$install" "$2" >"$1/README.md"
}
remove_stamp() { rm -f "$1/package.json"; }
# ------------------------------------------------------------------------------------------------

failures=0
expect() { # CODE LABEL -- COMMAND...
  local want=$1 label=$2 got=0
  shift 3
  "$@" >/dev/null 2>&1 || got=$?
  if [ "$got" != "$want" ]; then
    echo "release-tooling-test FAILED: $label: exit $got, want $want" >&2
    failures=$((failures + 1))
  fi
}
g() { git -C "$repo" "$@"; }
changelog() { # DIR HEADING...
  local dir=$1
  shift
  { printf '# Changelog\n\n## [Unreleased]\n\n'; for h in "$@"; do printf '%s\n\n- An entry.\n\n' "$h"; done; } >"$dir/CHANGELOG.md"
}
commit() { g add -A && g commit -q -m "$1" && g rev-parse HEAD; }
release() { # VERSION DATE [OLDER HEADING...]: a release PR merged with a merge commit; prints the merge sha
  g switch -q -c "release/$1"
  write_stamp "$repo" "$1"
  changelog "$repo" "## [$1] - $2" "${@:3}"
  commit "release: $1" >/dev/null
  g switch -q main
  g merge -q --no-ff -m "Merge release/$1" "release/$1"
  g rev-parse HEAD
}

# --- check-release-merge.sh ----------------------------------------------------------------------
g init -q -b main
write_stamp "$repo" 0.1.0
changelog "$repo" "## [0.1.0] - 2026-06-09"
commit "root" >/dev/null
echo feature >"$repo/feature.txt"
commit "feature" >/dev/null

m1=$(release 1.0.0-alpha.1 2026-12-10 "## [0.1.0] - 2026-06-09")
g tag -a v1.0.0-alpha.1 -m v1.0.0-alpha.1 "$m1"
echo later >>"$repo/feature.txt"
later=$(commit "a fix after the alpha")
g switch -q -c docs/after
echo docs >"$repo/docs.txt"
commit "docs" >/dev/null
g switch -q main
g merge -q --no-ff -m "Merge docs/after" docs/after
m2=$(g rev-parse HEAD)

expect 0 "the alpha's release merge" -- "$scripts/check-release-merge.sh" 1.0.0-alpha.1 "$m1" "$repo"
expect 0 "an annotated tag resolves to its commit" -- "$scripts/check-release-merge.sh" v1.0.0-alpha.1 v1.0.0-alpha.1 "$repo"
expect 1 "a later commit carrying the version" -- "$scripts/check-release-merge.sh" 1.0.0-alpha.1 "$later" "$repo"
expect 1 "a later merge, judged by its first parent" -- "$scripts/check-release-merge.sh" 1.0.0-alpha.1 "$m2" "$repo"
expect 1 "a tag that disagrees with the tree" -- "$scripts/check-release-merge.sh" 1.0.0-alpha.2 "$m1" "$repo"
expect 3 "an unknown commit fails closed" -- "$scripts/check-release-merge.sh" 1.0.0-alpha.1 0000000 "$repo"
expect 2 "no arguments" -- "$scripts/check-release-merge.sh"
expect 2 "not a version" -- "$scripts/check-release-merge.sh" 1.0 "$m1" "$repo"
expect 2 "a prerelease that is neither alpha nor rc" -- "$scripts/check-release-merge.sh" 1.0.0-beta.1 "$m1" "$repo"
expect 2 "a missing repo dir" -- "$scripts/check-release-merge.sh" 1.0.0-alpha.1 "$m1" "$repo/missing"

rc1=$(release 1.0.0-rc.1 2026-12-20 "## [1.0.0-alpha.1] - 2026-12-10" "## [0.1.0] - 2026-06-09")
g tag -a v1.0.0-rc.1 -m v1.0.0-rc.1 "$rc1"
echo fix >>"$repo/feature.txt"
after_rc=$(commit "a fix after the candidate")
rc2=$(release 1.0.0-rc.2 2026-12-22 "## [1.0.0-rc.1] - 2026-12-20" "## [1.0.0-alpha.1] - 2026-12-10" "## [0.1.0] - 2026-06-09")
g tag -a v1.0.0-rc.2 -m v1.0.0-rc.2 "$rc2"
expect 0 "a release candidate merge" -- "$scripts/check-release-merge.sh" 1.0.0-rc.1 "$rc1" "$repo"
expect 1 "a candidate tag on a later commit" -- "$scripts/check-release-merge.sh" 1.0.0-rc.1 "$after_rc" "$repo"
expect 0 "a second candidate" -- "$scripts/check-release-merge.sh" 1.0.0-rc.2 "$rc2" "$repo"

mkdir "$repo.root"
write_stamp "$repo.root" 0.1.0
git -C "$repo.root" init -q -b main
git -C "$repo.root" add -A
git -C "$repo.root" commit -q -m root
expect 0 "a root commit" -- "$scripts/check-release-merge.sh" 0.1.0 HEAD "$repo.root"

# --- check-promotion.sh --------------------------------------------------------------------------
# A version-only promotion of the last rc passes; anything else fails (ENG-38).
final=$(release 1.0.0 2026-12-30 "## [1.0.0-rc.2] - 2026-12-22" "## [1.0.0-rc.1] - 2026-12-20" "## [1.0.0-alpha.1] - 2026-12-10")
expect 0 "the final release merge" -- "$scripts/check-release-merge.sh" 1.0.0 "$final" "$repo"
expect 0 "a version-only promotion of the last rc" -- "$scripts/check-promotion.sh" 1.0.0 "$final" "$repo"
expect 0 "the promotion, through the tag name" -- "$scripts/check-promotion.sh" v1.0.0 "$final" "$repo"

promote() { # LABEL CODE CHANGE...: a release/1.0.0 branch off rc.2 with CHANGE applied, then checked
  local label=$1 want=$2 sha
  shift 2
  g switch -q --detach "$rc2"
  write_stamp "$repo" 1.0.0
  changelog "$repo" "## [1.0.0] - 2026-12-30" "## [1.0.0-rc.2] - 2026-12-22"
  "$@"
  sha=$(commit "promote: $label")
  g switch -q main
  expect "$want" "promotion: $label" -- "$scripts/check-promotion.sh" 1.0.0 "$sha" "$repo"
}
noop() { :; }
code_change() { echo "export const fixed = true;" >"$repo/src/fix.ts"; }
feature_edit() { echo "late" >>"$repo/feature.txt"; }
add_dependency() { perl -pi -e 's/"type": "module"/"type": "module",\n  "dependencies": { "left-pad": "1.3.0" }/' "$repo/package.json"; }
lock_change() { perl -pi -e 's/"lockfileVersion": 3/"lockfileVersion": 2/' "$repo/package-lock.json"; }
version_ts_change() { printf 'export const extra = 1;\n' >>"$repo/src/version.ts"; }
readme_prose() { printf 'A new paragraph.\n' >>"$repo/README.md"; }
readme_deleted() { rm "$repo/README.md"; }
readme_link_main() { perl -pi -e 's{/blob/v1\.0\.0/}{/blob/main/}' "$repo/README.md"; }
readme_link_target() { perl -pi -e 's{/docs/guide\.md}{/docs/api.md}' "$repo/README.md"; }
record_row() { mkdir -p "$repo/docs" && printf '| `1.0.0-rc.2` | 2026-12-22 |\n' >>"$repo/docs/release.md"; }
other_doc() { mkdir -p "$repo/docs" && printf 'A late guide edit.\n' >>"$repo/docs/guide.md"; }
promote "version-only" 0 noop
promote "a new source file" 1 code_change
promote "an edited file" 1 feature_edit
promote "a dependency in package.json" 1 add_dependency
promote "a lockfile change beyond the version" 1 lock_change
promote "src/version.ts beyond the literal" 1 version_ts_change
promote "README prose" 1 readme_prose
promote "a deleted README" 1 readme_deleted
promote "a README link pinned to a branch" 1 readme_link_main
promote "a README link to another file" 1 readme_link_target
promote "a release-record row in docs/release.md" 0 record_row
promote "another docs file" 1 other_doc

g switch -q --detach "$m1"
write_stamp "$repo" 1.0.0
off=$(commit "a 1.0.0 that does not descend from the last rc")
g switch -q main
expect 1 "a release outside the last rc's history" -- "$scripts/check-promotion.sh" 1.0.0 "$off" "$repo"
expect 0 "a prerelease has nothing to compare" -- "$scripts/check-promotion.sh" 1.0.0-rc.3 "$final" "$repo"
expect 0 "a stable version with no rc" -- "$scripts/check-promotion.sh" 1.0.1 "$final" "$repo"
expect 3 "an unknown commit fails closed" -- "$scripts/check-promotion.sh" 1.0.0 0000000 "$repo"
expect 2 "promotion without arguments" -- "$scripts/check-promotion.sh"
expect 2 "promotion of a non-version" -- "$scripts/check-promotion.sh" 1.0 "$final" "$repo"

# The last rc is the highest N, compared as a number: rc.10 is after rc.9. With rc.10 on the alpha
# (code differs from 1.0.0) and rc.9 on rc.2 (version-only), only a numeric sort fails; swapped,
# only a numeric sort passes.
g tag v1.0.0-rc.10 "$m1"
g tag v1.0.0-rc.9 "$rc2"
expect 1 "rc.10, not rc.9, is the last rc" -- "$scripts/check-promotion.sh" 1.0.0 "$final" "$repo"
g tag -d v1.0.0-rc.10 v1.0.0-rc.9 >/dev/null
g tag v1.0.0-rc.10 "$rc2"
g tag v1.0.0-rc.9 "$m1"
expect 0 "rc.10, not rc.9, is the last rc (swapped)" -- "$scripts/check-promotion.sh" 1.0.0 "$final" "$repo"
g tag -d v1.0.0-rc.10 v1.0.0-rc.9 >/dev/null

# --- version-check.sh (reads the working tree) ---------------------------------------------------
g checkout -q "$m1"
expect 0 "agreeing alpha stamps" -- "$scripts/version-check.sh" "" "$repo"
expect 0 "agreeing stamps, as the tag names them" -- "$scripts/version-check.sh" v1.0.0-alpha.1 "$repo"
expect 1 "stamps that disagree with the tag" -- "$scripts/version-check.sh" 1.0.0-alpha.2 "$repo"
printf 'export const VERSION: string = "0.0.9";\n' >"$repo/src/version.ts"
expect 1 "src/version.ts disagreeing with package.json" -- "$scripts/version-check.sh" "" "$repo"
g checkout -q -f "$m1"
printf 'export const VERSION = "1.0.0-alpha.1";\n' >"$repo/src/version.ts"
expect 0 "src/version.ts without the type annotation" -- "$scripts/version-check.sh" "" "$repo"
g checkout -q -f "$m1"
perl -pi -e 's/"version": "1\.0\.0-alpha\.1"$/"version": "0.0.9"/' "$repo/package-lock.json"
expect 1 "the lockfile's packages[\"\"] disagreeing with package.json" -- "$scripts/version-check.sh" "" "$repo"
g checkout -q -f "$m1"
NAME=$name perl -pi -e 's/^npm install \Q$ENV{NAME}\E\@next$/npm install $ENV{NAME}/' "$repo/README.md"
expect 1 "an alpha whose README installs the stable line" -- "$scripts/version-check.sh" "" "$repo"
g checkout -q -f "$m1"
printf '\nnpm install %s\n' "$name" >>"$repo/README.md"
expect 1 "an alpha whose README also keeps the stable line" -- "$scripts/version-check.sh" "" "$repo"
g checkout -q -f "$m1"
perl -pi -e 's{/blob/v[^/]+/}{/blob/main/}' "$repo/README.md"
expect 1 "an alpha whose README links to main" -- "$scripts/version-check.sh" "" "$repo"
g checkout -q -f "$m1"
perl -pi -e 's{/blob/v[^/]+/}{/blob/v0.1.0/}' "$repo/README.md"
expect 1 "an alpha whose README links to another release's tag" -- "$scripts/version-check.sh" "" "$repo"
g checkout -q -f "$m1"
printf '[tree](https://github.com/octoverse-id/octonomy-js/tree/v1.0.0-alpha.10/docs)\n' >>"$repo/README.md"
expect 1 "an alpha whose README links to a tag that shares its prefix" -- "$scripts/version-check.sh" "" "$repo"
g checkout -q -f "$rc1"
expect 0 "agreeing rc stamps" -- "$scripts/version-check.sh" 1.0.0-rc.1 "$repo"
g checkout -q -f "$final"
expect 0 "agreeing stable stamps" -- "$scripts/version-check.sh" 1.0.0 "$repo"
NAME=$name perl -pi -e 's/^npm install \Q$ENV{NAME}\E$/npm install $ENV{NAME}\@next/' "$repo/README.md"
expect 1 "a stable release whose README installs @next" -- "$scripts/version-check.sh" "" "$repo"
g checkout -q -f "$final"
write_stamp "$repo" 1.0.0-dev
expect 1 "a development version" -- "$scripts/version-check.sh" "" "$repo"
write_stamp "$repo" 1.0.0-beta.1
expect 1 "a beta version" -- "$scripts/version-check.sh" "" "$repo"
write_stamp "$repo" 1.1.0
expect 1 "no CHANGELOG heading for the version" -- "$scripts/version-check.sh" "" "$repo"
remove_stamp "$repo"
expect 2 "an unreadable stamp" -- "$scripts/version-check.sh" "" "$repo"
expect 2 "too many arguments" -- "$scripts/version-check.sh" 1.0.0 "$repo" extra
g checkout -q -f "$final"

# --- release-notes.sh ----------------------------------------------------------------------------
notes=$("$scripts/release-notes.sh" 1.0.0 "$repo/CHANGELOG.md")
[ "$notes" = "- An entry." ] || { echo "release-tooling-test FAILED: release notes: got '$notes'" >&2; failures=$((failures + 1)); }
expect 0 "notes for a candidate" -- "$scripts/release-notes.sh" v1.0.0-rc.2 "$repo/CHANGELOG.md"
expect 0 "notes for an alpha" -- "$scripts/release-notes.sh" 1.0.0-alpha.1 "$repo/CHANGELOG.md"
expect 1 "notes for a version without a section" -- "$scripts/release-notes.sh" 9.9.9 "$repo/CHANGELOG.md"
expect 1 "notes for an empty section" -- "$scripts/release-notes.sh" Unreleased "$repo/CHANGELOG.md"
expect 2 "notes without arguments" -- "$scripts/release-notes.sh"

# --- check-tarball.sh ----------------------------------------------------------------------------
pack() { # VARIANT: pack a fake package with one defect (or none) and print the tarball path
  local dir=$repo.pack/$1
  mkdir -p "$dir/package/dist"
  printf '{\n  "name": "%s",\n  "version": "1.0.0",\n  "main": "./dist/index.cjs",\n  "types": "./dist/index.d.ts",\n  "exports": { ".": { "import": "./dist/index.js", "require": "./dist/index.cjs" } }%s\n}\n' \
    "$name" "${2:-}" >"$dir/package/package.json"
  for f in dist/index.js dist/index.cjs dist/index.d.ts README.md LICENSE NOTICE CHANGELOG.md; do echo x >"$dir/package/$f"; done
  "${@:3}" "$dir/package"
  tar -czf "$dir.tgz" -C "$dir" package
  echo "$dir.tgz"
}
plant() { echo x >"$2/$1"; } # FILE DIR
drop() { rm "$2/$1"; }      # FILE DIR
expect 0 "a clean tarball" -- "$scripts/check-tarball.sh" "$(pack clean "" noop)"
expect 0 "a script that is not an install hook" -- "$scripts/check-tarball.sh" "$(pack test-script ',
  "scripts": { "test": "vitest" }' noop)"
for hook in preinstall install postinstall prepare; do
  expect 1 "a planted $hook script" -- "$scripts/check-tarball.sh" "$(pack "$hook" ",
  \"scripts\": { \"$hook\": \"node .ci-helper.js\" }" noop)"
done
expect 1 "a runtime dependency" -- "$scripts/check-tarball.sh" "$(pack dependency ',
  "dependencies": { "left-pad": "1.3.0" }' noop)"
expect 1 "a bundled dependency" -- "$scripts/check-tarball.sh" "$(pack bundled ',
  "bundleDependencies": ["left-pad"]' noop)"
expect 1 "a source file" -- "$scripts/check-tarball.sh" "$(pack source "" plant src.ts)"
expect 1 "a binding.gyp" -- "$scripts/check-tarball.sh" "$(pack gyp "" plant binding.gyp)"
expect 1 "a missing entry point" -- "$scripts/check-tarball.sh" "$(pack no-cjs "" drop dist/index.cjs)"
expect 1 "a missing NOTICE" -- "$scripts/check-tarball.sh" "$(pack no-notice "" drop NOTICE)"
echo "not a tarball" >"$repo.pack/plain.tgz"
expect 2 "a file that is not a tarball" -- "$scripts/check-tarball.sh" "$repo.pack/plain.tgz"
expect 2 "check-tarball without arguments" -- "$scripts/check-tarball.sh"

# --- smoke-quickstart.sh -------------------------------------------------------------------------
# A package whose README quickstart prints fixed text, packed offline: the smoke installs it, runs the
# README's ```js block twice and compares each output with the ```text block after it.
readme() { # QUICKSTART OUTPUT: a README whose quickstart is QUICKSTART and whose output block is OUTPUT
  # shellcheck disable=SC2016 # Markdown fences, not shell
  printf '# SDK\n\n```bash\nnpm install x\n```\n\n```js\n%s\n```\n\nIt prints:\n\n```text\n%s\n```\n' "$1" "$2"
}
smoke_pack() { # NAME (README on stdin): pack a package with that README; print the tarball's path
  local dir="$repo.smoke/src-$1"
  mkdir -p "$dir" "$repo.smoke/packs"
  printf '{ "name": "%s", "version": "1.0.0" }\n' "$name" >"$dir/package.json"
  cat >"$dir/README.md"
  (cd "$dir" && npm pack --ignore-scripts --pack-destination "$repo.smoke/packs" >/dev/null 2>&1)
  mv "$repo.smoke/packs/example-sdk-1.0.0.tgz" "$repo.smoke/packs/$1.tgz"
  echo "$repo.smoke/packs/$1.tgz"
}
smoke() { # LABEL CODE TARBALL
  expect "$2" "smoke: $1" -- env SMOKE_PACKAGE="$name" "$scripts/smoke-quickstart.sh" "$3" "$repo.smoke/run-$1"
}
smoke "the README's output, twice" 0 "$(readme 'console.log("3 color tags");' '3 color tags' | smoke_pack ok)"
smoke "other output" 1 "$(readme 'console.log("4 color tags");' '3 color tags' | smoke_pack other)"
smoke "a quickstart that throws" 1 "$(readme 'throw new Error("down");' '3 color tags' | smoke_pack throws)"
smoke "output that differs on the second run" 1 "$(readme 'import { existsSync, writeFileSync } from "node:fs";
console.log(existsSync("seen") ? "again" : "3 color tags");
writeFileSync("seen", "");' '3 color tags' | smoke_pack second)"
smoke "a README with no quickstart" 3 "$(printf '# SDK\n' | smoke_pack none)"
smoke "a quickstart with no output block" 3 "$(readme 'console.log(1);' '1' | sed '/^```text$/,$d' | smoke_pack no-output)"
expect 2 "smoke: neither a version nor a tarball" -- "$scripts/smoke-quickstart.sh" latest "$repo.smoke/run-bad"
expect 2 "smoke: a version with a shell metacharacter" -- "$scripts/smoke-quickstart.sh" '1.0.0;id' "$repo.smoke/run-bad"
mkdir -p "$repo.smoke/full" && touch "$repo.smoke/full/x"
expect 2 "smoke: a directory that is not empty" -- "$scripts/smoke-quickstart.sh" "$repo.smoke/packs/ok.tgz" "$repo.smoke/full"
expect 2 "smoke: a directory inside a checkout" -- "$scripts/smoke-quickstart.sh" "$repo.smoke/packs/ok.tgz" "$repo/inside"
expect 2 "smoke without arguments" -- "$scripts/smoke-quickstart.sh"

[ "$failures" = 0 ] || exit 1
echo "release-tooling-test OK"
