---
name: coder
description: Run one delegated coding task from a task contract, on its own branch, up to a pull request with evidence. Never merges. Use when given a task contract (`docs/tasks/<id>.md`, or a SecondBrain coder request), or told "coder로 <task> 해줘".
---

# Coder

One session, one task, one branch, one PR. The user merges.

## 1. Check the contract
- Read the task contract. Format: `TASK.md` in this folder. A repo may use its own headings (e.g. 목표, 소유 파일, 테스트, 완료 조건); map them.
- Required: Goal, Done when (each item checkable true/false), Allowed paths, Required checks. One missing or vague: write no code. Report what is missing (step 6) and stop.
- Optional: Out of scope (default: everything outside Allowed paths), Stop when (default: step 5).
- Read the repo's `AGENTS.md` (Commands, Boundaries). Its branch, PR and file-ownership rules win over this skill. No test or E2E command there or in the contract: stop.

## 2. Isolate
- Branch (repo naming, else `task/<id>`) or a worktree, from the latest default branch. Never work on the default branch.
- Change only Allowed paths.
- Stop before: another path, a new dependency, a change to a public interface, schema or data format not in the contract.
- No secrets in code, commits, logs, PR text or notes.

## 3. Build
- Load the `ponytail` skill (if your agent has no skill tool, read `../ponytail/SKILL.md`). For new logic or a bug fix, also the `tdd` skill (`../tdd/SKILL.md`).
- The contract's Required checks are the agreed seams. Do not stop to ask for seams again.
- Small commits whose messages say why.

## 4. Verify
- Run every Required check and the repo's E2E command.
- Keep each exact command and the last lines of its output for the PR.

## 5. Stop when
- the same fix fails twice;
- a Stop when item in the contract happens;
- the work needs a decision the contract does not give (nobody is there to answer).

Then push what is worth keeping as a draft PR and write what blocked you. Do not guess past it.

## 6. Hand off
- Push the branch and open a PR: draft if any Done when item is unmet.
- Never merge, push to the default branch, force-push or rewrite pushed history.
- PR body:

```
Task: <id> (<contract path>)
Done when: one line per item, ✓ or ✗
Changed: paths
Commands run: command -> result
Not run: check -> why
Revert: how to undo (revert commit / close PR)
Open: decisions the user must make
```

- The task came from the SecondBrain vault and `$SECONDBRAIN_VAULT` points to it: also follow `agents/coder/AGENT.md` there (result note, runs, retro). Otherwise the PR is the only output; say so in the PR.
- After a correction from the user, or the project's last task: run the `retro` skill.
