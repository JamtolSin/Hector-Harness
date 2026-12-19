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

The default `ladder.config.json` starts with Claude and switches to Codex at the same tier on a usage limit. Install and sign in to both CLIs for automatic switching. Claude uses `--permission-mode acceptEdits` and Codex uses `-s workspace-write` in the temporary worktree. The per-call budget cap applies only to Claude. Reported cost excludes Codex usage.

Output, one JSON line: `{"status": "ok" | "failed", "branch", "tier", "family", "attempts", "cost_usd"}`; exit code 0 ok, 1 failed, 2 bad input. An attempt passes only when the agent exits 0, no protected file changed, and verify exits 0. The result is on `branch` (`null` when failed: no branch is left): review its diff before merging, and never merge it yourself. Every attempt is logged to `.git/ladder/ledger.jsonl`.

`--shadow-judge` runs `LADDER_JUDGE_CMD` (reads the contract on stdin, prints `{"tier": N}`) and only records its answer.

Design: SecondBrain `ideas/2026-12-16_claude-code_Decision_Model_승격사다리_라우팅.md`. Tests: `node --test lab/ladder` (real claude CLI: `LADDER_E2E=1`).
