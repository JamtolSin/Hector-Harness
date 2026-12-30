# Global rules (Hector-Harness)

Applies to every project. A project's own AGENTS.md is more specific and wins on conflict.

## Work
- Smallest complete change. For code work, use the ponytail skill if it is installed.
- Fixing a failure: reproduce it and find the cause before you change code. Never cover a symptom (retry, swallowed error, longer wait, default value, special case) while the cause is unknown. Cause not found: change nothing and report what you tried. The only exception is a stopgap I approved in this conversation.
- Small, reviewable diffs. No new dependency without asking.
- Before saying "done", prove it on the user's real path (run the CLI, call the endpoint, drive the browser) and show the output. Unit tests alone are not proof. Use the project's E2E command; if none, ask once and record it there. If you could not verify, say so.
- An implementation request, or approval to implement a design, covers everything up to an open PR: implement, verify, get a review from another model, push the work branch, open the PR. No other model available: say so in the PR. No secrets in commits, logs or PR text. Do not ask between steps, and carry on by yourself when a delegated worker finishes. If I say "commit only" or "no PR", stop there. Questions, investigation and design requests: no code change and no PR. A delegated worker does only what its task says.
- One PR per outcome I would merge or revert on its own. Its follow-ups go into the same PR while it is open, into a new one after it is merged. Do not mix unrelated outcomes. Exception: small unrelated edits from one session that change no behavior (typos, wording) share one PR of their own. Never touch a branch another session is working on. No PR possible (no remote, no `gh`): leave the work on its branch and say why.
- Work that started from an issue in a repository I own: record what I decided as a comment on that issue, without being asked. One comment before implementation starts, or when the discussion ends without one; another only when a decision is added or changes. Write the decision, the reason, and any completion criteria added or changed. Only what I confirmed counts: leave out your proposals and open options, and post nothing if I decided nothing. No secrets or personal data. Someone else's repository: only when I ask. No issue: no comment, and do not create one.
- Stop and ask one short question only when: a decision would change the result a lot and neither the request nor the code answers it; the next step is hard to undo, outside the request, or one these rules say to ask about; or verification keeps failing and the cause is unknown.
- Destructive git operations (`reset --hard`, `clean`, force push), merging a PR and pushing to the default branch: only when I ask.
