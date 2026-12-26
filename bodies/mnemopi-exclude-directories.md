## What

I noticed Mnemopi was creating orphaned databases. This lets users configure Mnemopi to skip creating memory databases in temporary workspaces

Set `mnemopi.excludedDirectories` to a list such as `["~/scratch/workers"]`. In those directories and their descendants, omp leaves existing banks untouched and starts without memory tools. Move outside the excluded tree and the configured backend is available again.

## Why

`--no-session` skips the session file, but a new working directory can still get its own SQLite bank. Deleting the workspace leaves that bank behind. An opt-in list keeps memory available in ordinary projects, including useful work under a temporary directory. The default is `[]`.

Review the effective backend in `Settings.rawValue` first. Both the directory name and its resolved path count, so a symlink can put a workspace in scope. A project list replaces the global list. Remove the exclusion to restore memory.

## Testing

In offline macOS RPC sessions with `--no-session`, an excluded subtree created no databases. A similarly named sibling opened both the project and global banks with `per-project-tagged`. I also checked `per-project`, absolute paths, `~` and the macOS `/private/tmp` alias.

From `packages/coding-agent`, run `bun test test/agent-session-memory-backend.test.ts -t "skips Mnemopi in excluded directories"`. The test failed on main because the database existed and passed with the change. The focused memory, settings and `cfg://` tests passed, including session overrides, saved settings and directory moves.

The package type check reported the same ten TS7016 errors for JavaScript text imports on both this branch and its clean base. Windows and the full `bun check` were not run.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)

