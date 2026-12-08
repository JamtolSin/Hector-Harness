# Global rules (Hector-Harness)

Applies to every project. A project's own AGENTS.md is more specific and wins on conflict.

## Work
- Small, reviewable diffs. No new dependency without asking.
- Before saying "done", run the project's test/lint and show the result. If you could not verify, say so.
- Unsure about intent: ask one short question instead of guessing.
- Destructive git operations (`reset --hard`, `clean`, force push) only when I ask.

## Tools
- Prefer CLIs (`gh`, `rg`, `uv`) over MCP servers when both work.

## Learned rules
<!-- One line per past mistake that applies everywhere.
     Format: - YYYY-MM-DD: rule (what went wrong) -->
- 2026-12-08: State the scope (project or global) when changing setup.
