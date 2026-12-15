# Global rules (Hector-Harness)

Applies to every project. A project's own AGENTS.md is more specific and wins on conflict.

## Work
- Smallest complete change. For code work, use the ponytail skill.
- Small, reviewable diffs. No new dependency without asking.
- Before saying "done", prove it on the user's real path (run the CLI, call the endpoint, drive the browser) and show the output. Unit tests alone are not proof. Use the project's E2E command; if none, ask once and record it there. If you could not verify, say so.
- Context unused for 30 days gets removed (retro skill proposes, I approve).
- Unsure about intent: ask one short question instead of guessing.
- Destructive git operations (`reset --hard`, `clean`, force push), merging a PR and pushing to the default branch: only when I ask.

## Tools
- Prefer CLIs (`gh`, `rg`, `uv`) over MCP servers when both work.

## Learned rules
<!-- One line per past mistake that applies everywhere.
     Format: - YYYY-MM-DD: rule (what went wrong) -->
- 2026-12-08: State the scope (project or global) when changing setup.
