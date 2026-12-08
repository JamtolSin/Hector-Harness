---
name: retro
description: Session retrospective and 30-day cleanup of skills and Learned rules. Use when the user asks for a retro (회고), or when harness sync reports skills unused for 30+ days.
---

# Retro

Propose; change nothing until the user approves each item. Find HARNESS as the `harness` skill does.

1. **Mistakes.** For each mistake in this session that a rule would have prevented, propose one line `- YYYY-MM-DD: rule (what went wrong)` under Learned rules: `<HARNESS>/AGENTS.md` if it applies to every project, else the current project's `AGENTS.md`.
2. **Unused skills.** Run `node <HARNESS>/harness.mjs unused`. Propose removing each one; on approval, remove it the way the `harness` skill does.
3. **Old rules.** List Learned rules dated 30+ days ago in `<HARNESS>/AGENTS.md` and the current project's `AGENTS.md`. Ask if each is still needed; delete the ones the user drops.

If HARNESS changed, run `node --test` there and show the result.
