# Global rules (Hector-Harness)

Applies to every project. A project's own AGENTS.md is more specific and wins on conflict.

## Work
- Smallest complete change. For code work, use the ponytail skill if it is installed.
- Fixing a failure: reproduce it and find the cause before you change code. Never cover a symptom (retry, swallowed error, longer wait, default value, special case) while the cause is unknown. Cause not found: change nothing and report what you tried. The only exception is a stopgap I approved in this conversation.
- Small, reviewable diffs. No new dependency without asking.
- Before saying "done", prove it on the user's real path (run the CLI, call the endpoint, drive the browser) and show the output. Unit tests alone are not proof. Use the project's E2E command; if none, ask once and record it there. If you could not verify, say so.
- Unsure about intent: ask one short question instead of guessing.
- Destructive git operations (`reset --hard`, `clean`, force push), merging a PR and pushing to the default branch: only when I ask.
