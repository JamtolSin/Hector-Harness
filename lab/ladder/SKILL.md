---
name: ladder
description: Run one coding task contract (TASK.md with a verify command) through an agent CLI in a fresh git worktree and report whether it passed. In development; use only when asked to run a task with ladder.
---

# ladder

Run a task contract and read the JSON result:

```sh
LADDER_AGENT_CMD="<agent command>" node <this folder>/ladder.mjs run <TASK.md>
```

- The TASK.md front matter needs `verify: <command>`; exit code 0 means the task passed.
- Output: `{"status": "ok" | "failed", "branch": "...", "attempts": N}`. The result is on `branch`; review the diff before merging. Never merge it yourself.

Design: SecondBrain `ideas/2026-12-16_claude-code_Decision_Model_승격사다리_라우팅.md`. Tests: `node --test lab/ladder`.
