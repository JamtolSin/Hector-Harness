# Global rules (Hector-Harness)

Applies to every project. A project's own AGENTS.md is more specific and wins on conflict.

## Work
- Smallest complete change. For code work, use the ponytail skill.
- Fixing a failure: reproduce it and find the cause before you change code. Never cover a symptom (retry, swallowed error, longer wait, default value, special case) while the cause is unknown. Cause not found: change nothing and report what you tried. The only exception is a stopgap I approved in this conversation.
- Every commit that fixes a failure says `Cause:`, `Repro:`, `Before:` and `After:`, also when the global `commit-msg` hook does not ask. An approved stopgap says `Stopgap-Approved-By-User:` (short summary, nothing private), `Repro:` and `Remove-When:`. Write only what you ran and saw.
- The hook refused a commit that fixes no failure: say why with `Not-A-Fix:`. Never get around the hook with `--no-verify`, `git config` or a reworded message.
- Before a fix or stopgap is merged, a model other than the one that wrote the code reruns its `Repro:` and records the result in the PR: cause removed, symptom hidden, or approved stopgap. Symptom hidden or not rerun: do not merge.
- Small, reviewable diffs. No new dependency without asking.
- Before saying "done", prove it on the user's real path (run the CLI, call the endpoint, drive the browser) and show the output. Unit tests alone are not proof. Use the project's E2E command; if none, ask once and record it there. If you could not verify, say so.
- Context unused for 30 days gets removed (retro skill proposes, I approve).
- Unsure about intent: ask one short question instead of guessing.
- Destructive git operations (`reset --hard`, `clean`, force push), merging a PR and pushing to the default branch: only when I ask.

## Tools
- Prefer CLIs (`gh`, `rg`, `uv`) over MCP servers when both work.

## Learned rules
<!-- Prefer a test, lint rule, or check. Add a prose line only when that check cannot be written.
     Format: - YYYY-MM-DD: rule (what went wrong). Review by YYYY-MM-DD -->
- 2026-12-08: State the scope (project or global) when changing setup.
