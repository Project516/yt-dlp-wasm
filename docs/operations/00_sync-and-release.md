# Sync and release

The fork tracks yt-dlp stable releases, not upstream master. A normal release needs nobody.

## Upstream sync

`upstream-sync.yml` runs daily and merges the latest yt-dlp release tag with `git merge --no-ff` on the branch `sync/yt-dlp-<tag>`, then opens a sync PR and arms auto-merge with the merge method. A new sync PR closes older ones.

- Land a sync PR with a merge commit, never a squash. A squash makes every later sync conflict.
- A sync PR is exactly one commit, pins included. project516-review-bot reviews it in sync mode, which compares the head with the upstream parent and works only while the head is the merge commit.
- On a conflict, fork-owned files keep ours. The list is `fork_owned` in `.github/sync/merge-upstream.sh`. It also holds the upstream workflows the fork deleted, so they stay deleted. `pyproject.toml` takes upstream's side, and `.github/sync/fork-pyproject.py` applies the fork's license, sdist and `[project.urls]` edits again.
- Any other conflict pushes nothing. The run opens or updates the issue "Upstream yt-dlp <tag> needs a manual merge" with the files and the commands to merge by hand, and fails.
- `arm-automerge.sh` arms auto-merge only while the master ruleset requires an approving review and status checks. Without them, GitHub would merge at once.

## Release

`sync-release.yml` tags a merged sync PR's merge commit `js-vX.Y.Z`, the next minor version after the highest `js-v*` tag. The tag starts `release-js.yml`, which sets the package version from the tag, runs the library tests, publishes to npm and creates a GitHub release that names the yt-dlp version. The version in `packages/yt-dlp-wasm/package.json` is not bumped in the repo. The tag is the version.

For a wasm-only change, release by hand from master with the next patch version:

```sh
git fetch origin && git push origin origin/master:refs/tags/js-vX.Y.Z
```

`SYNC_TOKEN` is a fine-grained PAT with Contents, Pull requests and Workflows write on this repo. The built-in token cannot push workflow file changes, and pushes, PRs and tags it creates start no workflows.

## Python dependencies

The library installs the Python dependencies in `packages/yt-dlp-wasm/src/pins.json`. `scripts/update-pins.mjs` writes it from `bundle/requirements/default.txt`, and both `pnpm build` and the sync run it. A dependency that upstream adds fails `test/pins.test.mjs` until it is classified in that script.

## Deploys

Pushes to master deploy the demo with `pages.yml` and the proxies with `cors-proxy.yml`, when they change the files each one builds. The personal Worker deploy skips itself when `PERSONAL_PROXY_HOST` or `PERSONAL_PROXY_ORIGINS` is unset, keeps workers.dev off, and leaves the `ACCESS_KEY` Worker secret alone.
