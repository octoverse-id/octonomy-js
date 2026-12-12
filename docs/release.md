# Release Runbook

The SDK is published to npm as `@octoverse-id/octonomy` and tagged in git as `vX.Y.Z`,
`vX.Y.Z-alpha.N` or `vX.Y.Z-rc.N`. [versioning.md](versioning.md) decides the version; this runbook
cuts it.

A release tag never publishes anything by itself. `.github/workflows/publish.yml` checks the tagged
commit, packs and checks one tarball, and **stages** it on npm. The version becomes public only when
the owner approves the stage with npm two-factor authentication, after smoke has passed on that
same tarball. A compromised GitHub account can push a tag and approve the `npm` environment, but it
cannot pass the npm 2FA step.

## How a release flows

1. **Release PR.** The `release/<version>` PR bumps the version stamps, writes the CHANGELOG
   section, sets the README install line for the stage (see [Stages](#stages)) and pins the README's
   links, which name `main` between releases, to the new tag. CI's
   `release-pr` job runs the same version and promotion checks the tag will face.
2. **Merge.** CI runs on the merge commit's push to `main`.
3. **Tag.** The owner tags the release PR's merge commit and pushes the tag.
4. **Stage.** `publish.yml` runs `gate`, `build` and `stage`. The `stage` job waits for the owner
   to approve the `npm` environment in GitHub, then runs `npm stage publish`. Its job summary gives
   the stage id, the tarball's sha256 and sha512 integrity, and the run id.
5. **Smoke.** Smoke runs against the run's uploaded tarball (see [Smoke](#smoke)).
6. **Approve.** The owner works through [Approving a staged version](#approving-a-staged-version),
   then approves with npm 2FA.
7. **Verify.** The owner runs `publish.yml` from `main` with that run id. It checks that npm serves
   the checked tarball byte for byte and that the dist-tags are right, then creates the GitHub
   release.
8. **Record.** Add a row to the [release record](#release-record), and update the placeholder's
   deprecation message if the stage table says to.

## Stages

| Stage | Version | npm dist-tag | README install line | `0.0.0` placeholder deprecation message | CHANGELOG |
| ----- | ------- | ------------ | ------------------- | --------------------------------------- | --------- |
| Placeholder | `0.0.0` (owner action 2) | `latest` | (the placeholder's own README) | `Placeholder with no code; see https://github.com/octoverse-id/octonomy-js.` | none |
| Alpha | `1.0.0-alpha.N` | `next` | `npm install @octoverse-id/octonomy@next` | Once `1.0.0-alpha.1` is on `next`: `Placeholder. Install @octoverse-id/octonomy@next until 1.0.0 is released.` | `[1.0.0-alpha.1]` renames `[Unreleased]` and folds in the unpublished `0.1.0` section |
| Release candidate | `1.0.0-rc.N` | `next` | `npm install @octoverse-id/octonomy@next` | unchanged | `[1.0.0-rc.N]` says what changed since the previous prerelease |
| Stable | `X.Y.Z` | `latest` | `npm install @octoverse-id/octonomy` | unchanged | `[X.Y.Z]` says what changed since the last rc; the prerelease sections stay |

`make version-check` fails when the README install line does not match the version's stage. npm
shows the README of the version on `latest`, so until `1.0.0` the placeholder's deprecation message
is what points people to `@next`.

`latest` only ever names a stable version. The one exception is a recorded recovery (see
[Recovery](#recovery)). The verify run enforces this.

## Cutting a release

### 1. The release PR

```bash
git switch main && git pull --ff-only
git switch -c release/<version>
npm version <version> --no-git-tag-version --ignore-scripts   # package.json and both lockfile copies
```

Then, in the same PR:

- set `VERSION` in `src/version.ts` to the same version. Keep it declared `VERSION: string`, so the
  public-API report does not change;
- move the `[Unreleased]` entries under `## [<version>] - YYYY-MM-DD` and refresh the compare links
  at the bottom of `CHANGELOG.md`;
- set the README install line for the stage;
- pin the README's links into the repository to the new tag: replace every `octonomy-js/blob/main/`
  (and any `octonomy-js/blob/v<previous>/`) with `octonomy-js/blob/v<version>/`. The tarball ships no
  `docs/`, so npm readers follow these links to the tag; `make version-check` fails while one names
  anything else. Between releases the links name `main`, so they resolve on GitHub;
- run the gate:

  ```bash
  make release-check            # lint, typecheck, test, package-check, release-tooling-check, version-check
  make version-check TAG=v<version>
  ```

A stable release that follows a release candidate changes **only** release metadata since the last
rc: the version fields of `package.json` and `package-lock.json`, `src/version.ts`, `CHANGELOG.md`,
the README install line and the tag the README's links are pinned to. The release record in this
file may change too: each rc's row lands after its tag, and this file is not in the package. Smoke
and the approval ran against the rc, so any other change would reach `latest` untested. Ship a fix as another `-rc.N` first. To check it locally, fetch the tags
and run `make promotion-check TAG=v<version>`. CI's `release-pr` job and the publish gate run the
same check.

Version bumps happen only in a `release/<version>` PR (AGENTS.md).

### 2. Merge, then tag the merge commit

Merge the release PR and wait for CI's push run on `main`. Then tag **the release PR's merge
commit**, not anything merged after it:

```bash
git switch main && git pull --ff-only
git tag -a v<version> -m "v<version>" <merge commit>
git push origin v<version>
```

The tag rulesets (owner action 4) make release tags admin-only, immovable and undeletable. A tag on
the wrong commit therefore burns the version: cut the next one.

### 3. The publish run

`publish.yml` runs four jobs on the tag:

| Job | Permissions | What it does |
| --- | ----------- | ------------ |
| `gate` | `contents: read`, `actions: read` | Checks that the commit is on `main` and that its CI push run succeeded (it waits up to 30 minutes for a run in progress, and fails at once on a failed run). Then runs `version-check.sh <tag>`, `check-release-merge.sh` and `check-promotion.sh`, and checks the CHANGELOG section exists. |
| `build` | `contents: read`, no `id-token` | `npm ci --ignore-scripts`, then `make package-check`, which packs **one** tarball and checks it: its files, no install hook, no dependencies, ESM and CJS load, publint, attw. Uploads that tarball as the `package` artifact (kept 90 days) with its sha256 and sha512. Uses no Actions cache. |
| `stage` | `npm` environment, `id-token: write` | Downloads the artifact and verifies its sha256. Then `npm stage publish <tarball> --provenance --access public --ignore-scripts`, tagged `next` for alpha and rc and `latest` for stable, through npm trusted publishing (OIDC, no stored token). Checks the staged integrity against the tarball's sha512. |
| `rehearse` | (rehearsal only) | See [Rehearsing a release](#rehearsing-a-release). |

The `stage` job waits for the owner to approve the `npm` environment in GitHub. That approval only
lets the job stage the version. Nothing is public until the npm approval below.

## Smoke

Smoke installs the candidate into an empty project outside the checkout, using
`--ignore-scripts`. It runs the README quickstart against the pinned Octonomy harness and writes the
candidate's tag, commit, sha512 and stage id to its job summary.

Run `.github/workflows/smoke.yml` from `main`; it holds no npm credential and no write permission.

- **Before approval**, with the publish run id:

  ```bash
  gh workflow run smoke.yml --ref main -f run_id=<publish run id>
  ```

  It checks the run is a publish run for a release tag that still names the built commit, downloads
  that run's `package` artifact (`actions: read`), and checks the tarball's sha256 and sha512 against
  the build job's `digests.txt` and its version against the tag. It boots the pinned harness, then
  `scripts/smoke-quickstart.sh` takes the first `js` block of the README inside the tarball and runs
  it twice with the harness's `tags:read`-only token. Each run must print that README's `text` block
  exactly. Last, it checks the integrity npm recorded at install against the tarball's.
- **After approval**, with the version: `gh workflow run smoke.yml --ref main -f version=<version>`
  smokes what `npm install` resolves, and checks the installed integrity against npm's
  `dist.integrity`.

The job summary records the tag, the commit, the sha512, the stage id (read from the stage job's log,
or `not staged yet`), the harness boot time and each run's time. `make smoke` runs the same script on
this checkout's build against the dev server (`make dev-server` first).

**Reruns.**
- **While a stage is pending:** rerun smoke on the same run id as often as needed. The artifact is
  kept 90 days, and the stage waits.
- **After a rejection:** see [Recovery](#recovery). The same version can be staged again only from
  the same tag, by rerunning that run's `stage` job, which reuses its artifact. Smoke that run id
  again before approving.
- **After approval:** smoke the public version (`smoke.yml` with the version). A failure there is a
  [Recovery](#recovery) case.

## Approving a staged version

Log in with `npm login` (2FA) and work through every step. If any step fails, reject the stage with
`npm stage reject <stage id>`.

1. **Smoke is green** on this publish run's artifact, and its summary's sha512 equals the publish
   run's integrity.
2. **Identity.** `npm stage list @octoverse-id/octonomy` shows one pending stage for this version.
   `npm stage view <stage id> --json` names `@octoverse-id/octonomy`, this version and the dist-tag
   from the [stage table](#stages). The dist-tag of a stage cannot be changed; a wrong one means
   rejecting it.
3. **Digest.** The stage's integrity equals the publish run's `integrity (sha512)`. Read it from
   `npm stage view <stage id> --json`, or hash the tarball `npm stage download <stage id>` fetches:

   ```bash
   echo "sha512-$(openssl dgst -sha512 -binary <downloaded>.tgz | base64 -w0)"
   ```

4. **Provenance** (from `1.0.0-alpha.1` on). The stage carries a provenance attestation whose
   subject is this package and version, built by `octoverse-id/octonomy-js`,
   `.github/workflows/publish.yml`, at the tag's ref and commit. If npm staging attaches no
   provenance (taste d17), approve after steps 1–3 and write "none" in the release record's
   provenance column.
5. **Approve:** `npm stage approve <stage id>` (npm prompts for 2FA).
6. **Verify:**

   ```bash
   gh workflow run publish.yml --ref main -f run_id=<publish run id>
   ```

   The verify run checks:
   - the run was a successful tag-triggered publish run, and its tag still names the staged commit;
   - npm serves the version with `dist.integrity` equal to the checked tarball's sha512;
   - the dist-tags: a prerelease is on `next`, and `latest` names a stable version (this one, for a
     stable release) or the recorded recovery rc.

   It records whether npm shows a provenance attestation, then creates the GitHub release from the
   CHANGELOG section (`--prerelease` for alpha and rc). It is safe to rerun.
7. **Record** the release below. After `1.0.0-alpha.1`, re-deprecate the placeholder:

   ```bash
   npm deprecate @octoverse-id/octonomy@0.0.0 "Placeholder. Install @octoverse-id/octonomy@next until 1.0.0 is released."
   ```

## Recovery

The owner takes every step, with npm 2FA. `latest` never moves to a version that has the same
defect.

| Situation | Action |
| --------- | ------ |
| Smoke or a check fails while the version is staged | `npm stage reject <stage id>`. If the tarball is fine and the failure was elsewhere (the harness, say), rerun the `stage` job of the same publish run. Otherwise the tag is burned: fix it on `main` and cut the next prerelease. |
| A bad alpha or rc is public on `next` | `npm deprecate @octoverse-id/octonomy@<version> "<defect>; use <previous working prerelease>"`. If a previous working prerelease exists, `npm dist-tag add @octoverse-id/octonomy@<it> next`. Ship the fix as the next `-alpha.N` or `-rc.N`. |
| A bad `1.0.0` whose defect is packaging-only (the last rc works) | Deprecate `1.0.0`, naming the defect. Run `npm dist-tag add @octoverse-id/octonomy@<last rc> latest`. Then, in a PR to `main`, set `LATEST_RECOVERY` in `publish.yml` to that rc; this records the one allowed exception to "`latest` is stable". The fix ships as `1.0.1` (through its own rc), and that release's PR sets `LATEST_RECOVERY` back to empty. |
| A bad `1.0.0` whose defect the rc shares | Deprecate `1.0.0`, naming the defect and any workaround. `latest` stays on `1.0.0`. The fix ships forward as `1.0.1`. |
| npm already has the version from another tarball, or the tag names the wrong commit | The version is burned: never reuse it; cut the next version. |

## Re-runs

- **`gate` or `build` failed:** fix the cause. If the tree was fine (CI was still running, say),
  rerun the workflow. If the tree was wrong, the tag is burned.
- **`stage` rerun after the version is public:** if npm serves this exact tarball (same
  `dist.integrity`), the job stages nothing and succeeds. If npm serves anything else, it fails:
  the version is burned. npm records no `gitHead` for a tarball publish, so the integrity is what
  identifies the tarball.
- **`stage` rerun while the version is staged:** `npm stage publish` refuses a version that is
  already staged, so nothing changes. Continue with the existing stage.
- **`stage` fails with `E401` ("your authentication token seems to be invalid") before anything
  is staged:**
  - npm's token exchange refused the run's OIDC claims, so npm fell back to the placeholder token
    `setup-node` writes. That means the package's trusted publisher doesn't match the run.
  - Check it on npmjs.com against owner action 3: GitHub Actions, `octoverse-id`, `octonomy-js`,
    `publish.yml` (the file name only) and environment `npm`, with staged publishing allowed. Then
    rerun the `stage` job of the same publish run.
  - The tag is not burned. The signed provenance statement the failed attempt logged on sigstore
    is harmless.
  - This happened on `1.0.0-alpha.1`.
- **Verify rerun:** safe. The `github-release` job finds an existing release and stops.

## Rehearsing a release

```bash
gh workflow run publish.yml --ref main
```

With no `run_id`, the run gates and builds `main`'s head. The `rehearse` job then downloads the
artifact, verifies its sha256 against the build job's, and runs
`npm stage publish <tarball> --dry-run` with no environment and no `id-token`. That proves the
artifact hand-off and the digest checks (ENG-36); the first real stage proves the stage-integrity
comparison.

Between releases, `main` carries the last released version, which npm will not accept twice. The
dry run then skips npm's registry checks (`--force`); a dry run never uploads anything.

Rehearse after PR 8 merges (the integration job then joins the CI the gate waits on), and before
each release PR.

## One-time owner actions

These cannot be automated. Record each one's date and result here when it is done.

1. **Incident close-out (2026-11-11 compromise).** This gates PR 1b-3's merge and any registry
   write, including the placeholder.
   - Audit the `@octoverse-id` npm org's members and their tokens.
   - Confirm the compromised account's GitHub and npm access was revoked and its secrets rotated.
   - Audit the GitHub org and this repository for persistence: webhooks, deploy keys, installed
     GitHub Apps and OAuth apps, Actions secrets and variables, self-hosted runners, environments
     and rulesets.
   - Delete the repository's existing Actions caches; the malicious run created one scoped to
     `main`.
   - Confirm that octonomy-go's and octonomy-php's `main` require a PR with no admin bypass, or
     review each vendored file's source commit.
   - Record the measured check that the incident commits net to zero against pre-incident
     `2cdefce`, and that `main`'s build entry points (`package.json`, the lockfile, `Makefile`,
     `.github/`, `scripts/`) match it.
   - *Status: recorded 2026-12-11.* The GitHub checks used the API with the `admin:org` and
     `admin:org_hook` scopes.
     - npm: the owner is the `@octoverse-id` org's only member, and no npm access token exists.
     - Access: the owner confirmed that the compromised account's GitHub and npm access is revoked
       and its secrets rotated. It was removed from the GitHub org on 2026-11-13. The org's only
       member and owner is `yokz`, with no outside collaborators and no pending invitations, and
       every member has 2FA.
     - Persistence:
       - The org has no webhooks, Actions secrets or variables, Dependabot secrets or self-hosted
         runners. Org rulesets need GitHub Team, so none can exist.
       - None of the org's 13 repositories has a deploy key, an Actions secret or variable, a
         self-hosted runner or a direct collaborator.
       - The only repository webhooks are the Packagist hooks on octonomy-php and octoreview-php.
         The only environment is `npm` on octoreview-js.
       - The installed GitHub Apps are `chatgpt-codex-connector` (since 2025-08-30) and the
         owner's `octonomy-app` (2026-12-03).
       - The owner recognizes every authorized OAuth app.
     - Caches: both caches from the incident window were deleted on 2026-11-13. Every cache present
       today was created on 2026-12-07 or later.
     - Sibling repositories: octonomy-go's and octonomy-php's `main` still allow a direct push, so
       each vendored source commit was reviewed instead.
       - The activity logs of octonomy, octonomy-go and octonomy-php show that the compromised
         account never pushed to `main`. It only pushed `wfx-docs` and `chore/*` branches, which are
         deleted, and their PRs are closed.
       - No commit behind a source commit in `test/vendored.json` is by that account.
       - octonomy-go's `676486c` (2026-10-14) predates the incident.
     - Net zero: `git diff 2cdefce 0de3203` is empty, and so is the same diff limited to
       `package.json`, the lockfile, `Makefile`, `.github/` and `scripts/`.
2. **Placeholder `0.0.0`.**
   - `npm login` as the owner (2FA).
   - Publish `@octoverse-id/octonomy@0.0.0`, holding only:
     - a `package.json` with no scripts and `types` set;
     - a README;
     - an `index.d.ts` declaring a `@deprecated`
       `export declare class Octonomy { constructor(placeholder: "Placeholder with no code: see https://github.com/octoverse-id/octonomy-js for the install command"); }`,
       so a TypeScript user's compile error quotes it. Type-check a consumer file against the
       packed placeholder before publishing;
     - an `index.js` that throws the README's sentence.
   - Then deprecate it with the placeholder message from the [stage table](#stages).
   - *Status: recorded 2026-12-12.*
     - Published: `0.0.0` was published by the owner at 2026-12-12T12:14:02Z, is on `latest`, and
       is deprecated with the stage table's placeholder message.
     - Contents: the tarball holds only `package.json` (no scripts, no dependencies,
       `types: index.d.ts`), `README.md`, `index.js` and `index.d.ts`.
     - Checked before publishing, with the packed tarball installed into a consumer project:
       - `tsc` rejected `new Octonomy({...})` with an error quoting the placeholder sentence.
       - `import` and `require` both threw that sentence.
     - Registry: npm serves that tarball byte for byte, with integrity
       `sha512-98OAy8tsEwD/95fG21HsAlXBRd1aqVSiUVJ99spent69X1hnmkVpscsADh6ob+EZCydaMMIqaVEm4kjnHAPkxA==`.
     - Stub: npm's staged publishing also created a stub, `0.0.0-stage` (2026-12-12T12:08:53Z),
       when the package was first staged. It holds only a `package.json` and a README, with no
       code and no scripts, and is on no dist-tag.
3. **npm trusted publishing**, before `v1.0.0-alpha.1` is pushed.
   - In npmjs.com, open the package's Settings → Trusted publishing. Choose GitHub Actions,
     repository `octoverse-id/octonomy-js`, workflow `publish.yml`, environment `npm`, and allow
     **staged publishing only**. Leave direct `npm publish` and the dist-tag permission off.
   - Then set the package's publishing access to "Require two-factor authentication and disallow
     tokens".
   - *Status: recorded 2026-12-12, on the owner's confirmation; npm doesn't show either setting
     publicly.*
     - The trusted publisher is GitHub Actions, `octoverse-id/octonomy-js`, `publish.yml`,
       environment `npm`, with staged publishing only.
     - The package's publishing access is "Require two-factor authentication and disallow tokens".
4. **GitHub environment and tag rulesets**, before `v1.0.0-alpha.1` is pushed.
   - Create environment `npm`, with deployment tags limited to `v*` and the owner as required
     reviewer.
   - Add the tag rulesets "release tags: never move", "release tags: deletion is admin-only" and
     "release tags: creating `v*` is admin-only".
   - *Status: recorded 2026-12-12.* Both were created through the GitHub API and read back.
     - Environment `npm`:
       - deploys only refs matching the tag pattern `v*` (custom policy, not protected branches);
       - the required reviewer is `yokz`, with self-review allowed (see
         [Residual risk](#residual-risk));
       - there is no wait timer.
     - Tag rulesets, each active on `refs/tags/v*`:
       - "release tags: never move" blocks updates and non-fast-forward pushes, with no bypass,
         not even for admins.
       - "release tags: deletion is admin-only" blocks deletion; the repository admin role may
         bypass it.
       - "release tags: creating v* is admin-only" blocks creation; the repository admin role may
         bypass it.

## Residual risk

This project has one maintainer:
- CODEOWNERS is `* @yokz`;
- no second person reviews PRs to `main`;
- the owner is the only required reviewer of the `npm` environment, with self-review allowed.

So a hijacked GitHub owner account could merge, tag and approve the environment. Staged publishing
stops it at the last step, because approving a stage needs the owner's npm 2FA, which a GitHub-only
compromise does not have.

When a second maintainer exists:
- `main` requires an approval from someone other than the PR's author;
- the `npm` environment requires a second reviewer, with self-review disallowed.

## Release record

| Version | Date | Publish run | Stage id | Provenance | Notes |
| ------- | ---- | ----------- | -------- | ---------- | ----- |
| `1.0.0-alpha.1` | 2026-12-12 | [48975954813](https://github.com/octoverse-id/octonomy-js/actions/runs/48975954813) (stage on attempt 2); verify [48977713072](https://github.com/octoverse-id/octonomy-js/actions/runs/48977713072) | `a3a66eaf-aa0f-4bef-886b-aaa1e557facd` | SLSA v1, built by `publish.yml` at `refs/tags/v1.0.0-alpha.1`, commit `4c2507f`; the subject's sha512 is the tarball's | Published on `next`, with `latest` still on `0.0.0`. Integrity `sha512-yDpzA0pOE9SiGUBJdTEwaZ/hPe6VN3B6NSQYB1wIOcYj0vXSitErLXB43ni49qKv8y29jEsTADaFNk1CQxkYYg==`. Stage attempt 1 failed with `E401` because the trusted publisher didn't match ([Re-runs](#re-runs)). Smoke passed before approval ([48977036584](https://github.com/octoverse-id/octonomy-js/actions/runs/48977036584)) and after it ([48977806882](https://github.com/octoverse-id/octonomy-js/actions/runs/48977806882)). The placeholder is re-deprecated to point at `@next`. |
| `1.0.0-rc.1` | 2026-12-12 | [48988679986](https://github.com/octoverse-id/octonomy-js/actions/runs/48988679986); verify [48989825237](https://github.com/octoverse-id/octonomy-js/actions/runs/48989825237) | `1a3888b4-fc64-4712-aea1-ab99201924db` | SLSA v1, built by `publish.yml` at `refs/tags/v1.0.0-rc.1`, commit `db7f67f`; the subject's sha512 is the tarball's | Published on `next`, with `latest` still on `0.0.0`. Integrity `sha512-EUjMYsZWd0vY07fGFAgEFB30YveIV58MD4QHpIehAOBeVtIlLeLgPXSTDc3P7XglXq2VR3gt/l2+4vzq42eiKw==`. Freezes the public-API report. The alpha trial is recorded in [#95](https://github.com/octoverse-id/octonomy-js/pull/95). Smoke passed before approval ([48989012608](https://github.com/octoverse-id/octonomy-js/actions/runs/48989012608)) and after it ([48990060489](https://github.com/octoverse-id/octonomy-js/actions/runs/48990060489)). |
| `1.0.0` | 2026-12-12 | [48996078129](https://github.com/octoverse-id/octonomy-js/actions/runs/48996078129); verify [48997764705](https://github.com/octoverse-id/octonomy-js/actions/runs/48997764705) | `63833319-d7c8-49b2-a401-bb01f1081958` | SLSA v1, built by `publish.yml` at `refs/tags/v1.0.0`, commit `d77cf74`; the subject's sha512 is the tarball's | Published on `latest`, which moved off the `0.0.0` placeholder; `next` stays on `1.0.0-rc.1`. Integrity `sha512-k8H3DylqUqVOZ3IeF6JowQiSvgx+yYVBVDLXv8KAjiqifB/9sNpihE9o9qlBNhPkuqgLZbhuGolEjSCxx1RIbg==`. Promotes `1.0.0-rc.1` unchanged: the promotion check passed, and the tarball differs from rc.1's only in release metadata and the `VERSION` string. The release PR ([#99](https://github.com/octoverse-id/octonomy-js/pull/99)) restored this file to its rc.1 state for the promotion check, so the rc.1 row was put back here. Smoke passed before approval ([48997232137](https://github.com/octoverse-id/octonomy-js/actions/runs/48997232137)) and after it ([48997869765](https://github.com/octoverse-id/octonomy-js/actions/runs/48997869765)). |

## Server contract changes

If a release targets a new Octonomy server release, re-vendor the specs and fixtures in a PR before
the release PR (AGENTS.md, "Local Development"). Then update [versioning.md](versioning.md)'s
"Server support" table and review [spec-divergences.md](spec-divergences.md).
