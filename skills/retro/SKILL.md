---
name: retro
description: Session retrospective and 30-day cleanup of skills and Learned rules. Use when the user asks for a retro (회고), or when harness sync reports skills unused for 30+ days.
---

# Retro

Propose; change nothing until the user approves each item. Find HARNESS as the `harness` skill does.

1. **Mistakes.** For each mistake in this session that a guardrail would have prevented:
   - Default: propose a deterministic check that would have failed — a test in `test/`, a lint rule, a git hook, or a harness assertion. Name the file and the failure it catches.
   - Only when that check cannot be written: propose one short Learned rules line `- YYYY-MM-DD: rule (what went wrong). Review by YYYY-MM-DD` under `## Learned rules` in `~/.hector/rules.local.md` (create it if missing) if it applies to every project, else the current project's `AGENTS.md`. Set the review date 30 days out unless the user names another. State why a check is not possible.
2. **Unused skills.** Run `node <HARNESS>/harness.mjs unused`. Propose turning each one off (this machine only) or removing it from the repo; on approval, do it the way the `harness` skill does.
3. **Old rules.** List Learned rules dated 30+ days ago, and any whose `Review by` date has passed, in `~/.hector/rules.local.md` and the current project's `AGENTS.md`. Ask if each is still needed; delete the ones the user drops. If a dropped or expired prose rule can now be a check, propose that check instead of keeping the line.

If `rules.local.md` changed, run `node <HARNESS>/harness.mjs` so every agent gets it. If HARNESS changed, run `node --test` there and show the result.
