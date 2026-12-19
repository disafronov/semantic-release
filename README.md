# Semantic Release

A Docker image for running semantic-release in CI environments with GitHub support. Designed specifically for projects using conventional commits standard.

## What's inside

- Node.js (slim)
- git-core and CA certificates
- semantic-release and plugins
- uv for Python project versioning
- Built-in configuration for conventional commits
- Dependencies managed via package.json with package-lock.json for reproducibility

## Responsibilities

This repository provides a Docker image containing semantic-release, its plugins,
the `uv` executable, and a default release policy. It also has GitHub Actions
workflows for validating pull requests, creating releases, and publishing the
Docker image. The image itself does **not** publish packages to npm or PyPI.

- **Release policy:** analyzes conventional commits, updates supported project
  version files when present, creates a signed-off release commit only for
  version updates, creates a version tag, and publishes a GitHub Release.
- **Semantic workflow:** validates release configuration, version calculation,
  and local preparation on pull requests to `main` or `rc`, and runs a release
  on pushes to those branches, with scheduled and manual maintenance runs on `main`.
- **Docker workflow (this repository):** builds and publishes a multi-platform
  image to GHCR on pull requests and version tags, using native runners and upstream signed attestation manifests. This is separate from package publication in consumer repositories.

## Usage

### GitHub Actions

The [repository's semantic workflow](.github/workflows/semantic.yml) is the
maintained integration example. The abbreviated example below shows the key
requirements.

```yaml
name: Semantic

on:
  pull_request:
    branches: [main, rc]
  push:
    branches: [main, rc]
  schedule:
    - cron: '23 3 * * 1'
  workflow_dispatch:

jobs:
  validate:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - name: Validate release policy and PR commits
        run: |
          docker run --rm \
            --user 1001 \
            --read-only \
            --tmpfs /tmp:exec \
            -v "${{ github.workspace }}:/workspace" \
            -e SEMANTIC_RELEASE_DIFF_OUTPUT=/workspace/validation-artifacts/release.diff \
            -w /workspace \
            ${{ vars.SEMANTIC_RELEASE_IMAGE || 'ghcr.io/disafronov/semantic-release' }}:${{ vars.SEMANTIC_RELEASE_TAG || 'latest' }} \
            --validate --base-branch "${{ github.base_ref }}"

  release:
    # The maintained workflow also skips pushes of semantic-release's own
    # release commits; this abbreviated example omits that guard.
    if: github.event_name == 'push' || (github.ref_name == 'main' && github.event_name != 'pull_request')
    concurrency:
      group: semantic-release-${{ github.ref_name }}
      cancel-in-progress: false
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
    env:
      GITHUB_TOKEN: ${{ secrets.SEMANTIC_RELEASE_TOKEN }}
    steps:
      - name: Validate release token
        run: |
          if [[ -z "$GITHUB_TOKEN" ]]; then
            echo "::error::SEMANTIC_RELEASE_TOKEN is required"
            exit 1
          fi
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          token: ${{ env.GITHUB_TOKEN }}
      - name: Semantic release
        run: |
          docker run --rm \
            --user 1001 \
            --read-only \
            --tmpfs /tmp:exec \
            -v "${{ github.workspace }}:/workspace" \
            -w /workspace \
            -e GITHUB_TOKEN \
            -e CI=true \
            ${{ vars.SEMANTIC_RELEASE_IMAGE || 'ghcr.io/disafronov/semantic-release' }}:${{ vars.SEMANTIC_RELEASE_TAG || 'latest' }} \
            ${{ github.event_name != 'push' && '--maintenance' || '' }}
```

The release job needs a repository secret named `SEMANTIC_RELEASE_TOKEN` with
permissions to push release commits and tags and create GitHub releases.
The release job explicitly passes it as `GITHUB_TOKEN` to semantic-release;
the container does not obtain credentials from GitHub Actions automatically.
The PR validation job deliberately receives no release token.
The token must also satisfy any applicable branch protection or ruleset
requirements. The example uses `latest` by default; set the
`SEMANTIC_RELEASE_TAG` repository variable to pin a specific image version, or
`SEMANTIC_RELEASE_IMAGE` to select a different image repository.

A full Git history (`fetch-depth: 0`) is required to discover prior tags and
to compare PR commits against `origin/main` or `origin/rc`.
The `rc` branch is optional: the default policy uses it for prereleases only
when it exists.

The `--validate --base-branch main|rc` mode uses the upstream
`@semantic-release/core` engine in a temporary Git checkout with a local
`file://` remote. It selects the same project configuration or bundled
fallback policy as normal release, preserving inline plugins and shareable
`extends` configurations. It performs real commit analysis, release notes,
`prepare`, local release commits, tags, and notes, and captures the resulting
Git diff, including committed changes. Set `SEMANTIC_RELEASE_DIFF_OUTPUT` to
save the diff as a workflow artifact.

PR validation validates the checked-out snapshot, not the latest target
branch state. With `fetch-depth: 0`, `actions/checkout` records the selected
pull request merge commit as `refs/remotes/pull/<number>/merge`. When `HEAD`
matches that immutable ref, the first parent of the merge commit is the base
captured for the snapshot, and it is used even if `origin/main` or `origin/rc`
has advanced or been rewritten since the merge ref was generated. A two-parent
merge commit alone is not accepted as proof of a pull request snapshot. Without
a matching pull request merge ref, an ordinary checkout uses the current
remote-tracking tip only when it is an ancestor of `HEAD`; otherwise validation
fails with a diagnostic that separates unverified pull request context from a
target branch that simply does not contain the checkout. The target branch
inside the temporary local remote remains the checked-out snapshot. GitHub
event metadata is not used because the container receives only the workspace.
Tags, notes, and non-target branch refs are copied as fetched: tags reachable
from the snapshot and release channel notes can change the computed release even
though the snapshot commit is fixed, so validate immediately after checkout or
treat the result as advisory while refs move concurrently.

Validation deliberately skips `verifyConditions`, `publish`, `addChannel`,
`success`, and `fail`: external publishing and credential checks are not
part of the validation contract, and intentionally not publishing is not a
failure. The maintained validation job does not pass release tokens or disable container networking.
The local Git remote and skipped publishing stages are not a network sandbox.
A custom plugin's `prepare` can still execute arbitrary local code, so the
workspace mount's write permissions are a separate isolation concern.
Only the release job (push, scheduled or manual) performs actual remote publishing and
verifies GitHub publishing permissions.

## Environment variables

The image requires a `GITHUB_TOKEN` environment variable for authenticated GitHub releases. The calling workflow is responsible for providing it; see the example above.

Authors, committers, and annotated taggers for generated release changes default
to `github-actions[bot]` (`41898282+github-actions[bot]@users.noreply.github.com`).
These defaults apply inside the release container; they do not change the authors
of existing commits or host-side rebases.

Optional overrides:

- GIT_AUTHOR_NAME / GIT_AUTHOR_EMAIL
- GIT_COMMITTER_NAME / GIT_COMMITTER_EMAIL

## Configuration

Create a `.releaserc` (JSON or YAML) or `release` field in `package.json`.

The wrapper also recognizes `.releaserc.{json,yaml,yml,js,ts,cjs,mjs}`,
`.config/releaserc` (with the same optional extensions), and
`release.config.{js,ts,cjs,mjs}`, matching semantic-release's configuration loader.
TypeScript configurations require the loader's optional `typescript` dependency.
Only the top-level `release` property in `package.json` counts as configuration;
an npm `scripts.release` entry does not.

When no local configuration is found, the Node entrypoint prints
`No local semantic-release configuration found, using default` and makes
`fallback-config.cjs` available to the upstream semantic-release CLI as a
temporary `.releaserc` in the project workspace. It removes that file
after the CLI exits, including on failure. This explicit configuration
takes precedence over semantic-release 26's built-in npm plugin list.
A project with a local release configuration uses the upstream CLI unchanged.
The runner handles `--validate`, `--base-branch`, and `--diff-output`
for validation, and rejects unrelated CLI overrides in that mode.
It also consumes the `--maintenance` switch (see
[Maintenance releases](#maintenance-releases)); that switch is never forwarded
to semantic-release. Validation and maintenance are independent modes and
cannot be combined. In normal release mode, all remaining arguments are
forwarded verbatim to semantic-release, including arguments after `--`.
The container starts Node directly; there is no shell entrypoint.

The bundled policy is defined in [`fallback-config.cjs`](fallback-config.cjs).
A local configuration replaces the automatic fallback. To change branches
without losing the bundled plugins, load the policy explicitly:

```js
module.exports = {
  ...require('/opt/semantic-release/fallback-config.cjs'),
  branches: ['main'],
};
```

With semantic-release 26, simply using `extends` for the bundled policy may
leave its `plugins` overridden by the built-in defaults. The example above
avoids that precedence problem.

### Default commit types

| Commit type | Release |
| --- | --- |
| Breaking change | Major |
| `feat` | Minor |
| `fix`, `perf`, `revert`, `refactor` | Patch |
| `docs`, `style`, `test`, `build`, `ci`, `chore` | None |

The release notes include sections for features, bug fixes, performance,
reverts, and refactors. Non-releasing types are hidden in generated notes.
When needed, the release commit has the form `chore(release): <version>` or
`chore(prerelease): <version>` and includes a
DCO `Signed-off-by` trailer based on the configured Git committer.

### Maintenance releases

`--maintenance` is an opt-in mode for a scheduled or manual run on `main`
(for example, a weekly job). It is consumed by the wrapper and never passed to
semantic-release. The mode is applied explicitly to the bundled policy; the
`SEMANTIC_RELEASE_MAINTENANCE` environment variable is not read and cannot
activate it.

In maintenance mode, production dependency updates committed by Dependabot as
`build(deps): ...` or `chore(deps): ...` trigger a patch release. Development
dependency updates (`build(deps-dev): ...`, `chore(deps-dev): ...`), unscoped
or unrelated `build`/`chore` commits, CI, tests, docs, style, and technical
release commits do not trigger a release. Normal precedence is preserved: a
breaking change is still major and a feature still minor. Only unreleased
commits are analyzed, so a run with nothing eligible is a successful no-op,
and a repeated run after publishing does not release again.

Maintenance mode is restricted to release branches: the wrapper derives the
allowed branches from the bundled policy (only `main` for the default policy,
which has `rc` as a prerelease branch) and rejects it on `rc` or any other
branch. It also requires the bundled default policy; when a local
release configuration is present, the wrapper rejects the combination instead
of silently overriding the project configuration. The generated notes add a
`Dependency Updates` section for production dependency commits, while
development-only updates stay hidden.

The maintained workflow runs maintenance every Monday at 03:23 UTC and on
manual dispatch from `main`. Equivalent container invocation:

```bash
docker run --rm \
  --user 1001 \
  --read-only \
  --tmpfs /tmp:exec \
  -v "$GITHUB_WORKSPACE:/workspace" \
  -w /workspace \
  -e GITHUB_TOKEN \
  -e CI=true \
  ghcr.io/disafronov/semantic-release:<tag> \
  --maintenance
```

Run it from a fresh `main` checkout in the same concurrency group as the
normal `main` release (this repository's workflow uses
`semantic-release-${{ github.ref_name }}`), so maintenance and push-triggered
releases never overlap. `--maintenance` is a release-mode switch: combining it
with `--validate` is rejected, and PR validation keeps checking the ordinary
potential release of a pull request.

### Automatic package versioning

When no local semantic-release configuration is present, the bundled policy
updates package versions automatically based on files at the project root:

- `pyproject.toml` and `uv.lock`: `uv version --no-sync` updates both files.
- `package.json` and `package-lock.json`: `@semantic-release/npm` updates
  both files with `npmPublish: false` (no registry publication).
- Both pairs: both version updates run.
- Neither pair: only a Git tag and GitHub Release are generated, without a release commit.

The changed manifests and lockfiles are included in the release commit.
Versions on the `rc` branch are prereleases (for example, `1.2.4-rc.1`); `main` produces stable releases. The policy generates a Git tag (default format `v<version>`) and a GitHub Release. It does not generate or update `CHANGELOG.md`. The changelog plugin is no longer bundled; custom configurations requiring it must provide it separately. It does not publish to a language package registry.
A local semantic-release configuration overrides this default behavior.

### Docker image publication

The [Docker workflow](.github/workflows/docker.yml) uses `docker/github-builder`
with native `linux/amd64` and `linux/arm64` runners, GitHub Actions build cache,
and upstream signed attestation manifests. Images are published to GHCR.

Pull request tags:

- `pr-N-SHA7`: seven-character PR head SHA.
- `pr-N-RUN.ATTEMPT`: workflow run number and attempt, ordered numerically.
- `pr-N`: floating alias for the greatest published run/attempt pair for that PR.

The full PR head SHA is recorded in `image.pr.head.sha`, independently of the
upstream OCI revision label. Version tags must match `vMAJOR.MINOR.PATCH` or
`vMAJOR.MINOR.PATCH-rc.N`; the image version tag omits the leading `v`.

A separate reconciliation job selects the greatest published stable version
for each affected major/minor alias and `latest`. Major zero and `0.0` aliases
are omitted; prereleases receive no floating aliases. Each alias is reconciled
under its own concurrency group, copying by digest and verifying the result.
Rerunning an older build does not roll an alias back while newer version tags
remain in the registry. Publishing the Docker image is independent of package
publication in consuming projects.

## Troubleshooting

- Missing credentials: Verify that the caller supplies `GITHUB_TOKEN` (the maintained workflow sources it from `SEMANTIC_RELEASE_TOKEN`) with adequate repository permissions.
- Detached HEAD or shallow clone: Use `fetch-depth: 0` to make the history and release tags available.
- No releases on non-default branches: Verify `branches` configuration matches your flow.

## Security notes

- Image is based on `node:slim`.
- Package cache is cleaned during build.
- Dependencies are installed locally in `/opt/semantic-release` with exact versions from package-lock.json.
- Keep tokens scoped minimally and rotate regularly.

## Release policies

The bundled `fallback-config.cjs` produces stable releases from `main` and
supports an optional `rc` branch for `rc` prereleases. A `release` branch
is not required. Projects without a local release configuration use this
default through the entrypoint's `fallback-runner.mjs`.

This image repository uses the same default policy instead of maintaining
a separate root `.releaserc.cjs`. Its tests run against temporary fixture
repositories. The semantic workflow runs automatically on pushes to `main` and `rc`:
`main` publishes stable releases and `rc` publishes prereleases. Scheduled and
manual maintenance runs on `main` also release eligible dependency updates.

Other projects can override the default through their own local
configuration. The bundled policy retains the shared release rules,
plugins and dynamic Git committer sign-off.

<!-- refactor: deps 5 -->
