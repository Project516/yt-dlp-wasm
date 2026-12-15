# Review and dependency PRs

## Review gate

The master ruleset `master-merge-gate` needs one approval, and a push dismisses approvals. Admins can bypass it for PRs only, so nothing is pushed to master directly. It counts anyone's approval, so only project516-review-bot may approve. A green CI run is not enough: the bot must approve the head commit before the PR can merge.

The bot runs free models and can be wrong. When a finding is wrong, answer the thread with evidence, such as a command output or a link to the code. When the bot only comments and every finding is shown false, an admin can merge with `gh pr merge <n> --admin`. If the bot fails to review a head, a Sonnet subagent reviews instead.

The bot never reviews a PR whose diff is only lockfiles or binaries, even after `/review`. Its log says `no reviewable text diff, skipping`. For a lockfile-only PR, read the release notes of each changed package and check each new integrity hash against the registry. A binary-only PR gets the Sonnet subagent review. Then an admin merges with `gh pr merge <n> --admin` and the PR's usual merge method once CI passes.

CodeRabbit also comments but is not the gate. `.coderabbit.yaml` turns off its approve and request-changes workflow and skips sync PRs. A finding on upstream code gets a reply that says so, not a fix. That fix belongs in yt-dlp/yt-dlp.

## Dependabot

`.github/dependabot.yml` ignores every Python dependency, because upstream owns `pyproject.toml`, `uv.lock` and `bundle/requirements/` and each sync brings the bumps. Close a Dependabot PR that touches those files, security PRs included. `pyodide` majors and `@project516/ffmpeg-wasm-core-jspi` are bumped by hand with feature tests.

project516-review-bot skips Dependabot PRs, but the ruleset still needs its approval. Read the release notes against how the repo uses each package, then comment `/review` as the owner. Merge once the bot approves and CI passes. When the PR changes only the lockfile, the bot skips `/review` too, so follow the lockfile-only step above.
