---
name: ladder
description: Run one coding task contract (TASK.md with a verify command) through Claude or Codex CLIs, cheapest tier first, each attempt in a fresh git worktree, climbing tiers when verify fails. In development; use only when asked to run a task with ladder.
---

# ladder

```sh
node <this folder>/ladder.mjs run <TASK.md> [--config <file>] [--shadow-judge]
```

TASK.md front matter:

- `verify: <command>` (required): exit code 0 means the task passed.
- `protected: ["glob", ...]`: files the agent must not change (default `["**/*.test.*", "test/**"]`).
- `start_tier: N`: tier to start at (default 0).

Tiers, retries and the budget cap per claude call are in `ladder.config.json`. A tier can list a `codex` family next to `claude` (used when claude hits a usage limit); the default config has none until codex model names are confirmed. Claude runs with `--permission-mode acceptEdits` inside the throwaway worktree only.

Output, one JSON line: `{"status": "ok" | "failed", "branch", "tier", "family", "attempts", "cost_usd"}`; exit code 0 ok, 1 failed, 2 bad input. An attempt passes only when the agent exits 0, no protected file changed, and verify exits 0. The result is on `branch` (`null` when failed: no branch is left): review its diff before merging, and never merge it yourself. Every attempt is logged to `.git/ladder/ledger.jsonl`.

`--shadow-judge` runs `LADDER_JUDGE_CMD` (reads the contract on stdin, prints `{"tier": N}`) and only records its answer.

Design: SecondBrain `ideas/2026-12-16_claude-code_Decision_Model_승격사다리_라우팅.md`. Tests: `node --test lab/ladder` (real claude CLI: `LADDER_E2E=1`).
