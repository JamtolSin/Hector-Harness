# AGENTS.md

<!-- Project rules. More specific than Hector-Harness/AGENTS.md and wins on conflict. -->

## Project
- (one line: what this repo is)

## Commands
- Install: `...`
- Build: `...`
- Test (all): `...`
- Test (one): `...`
- E2E (user path): `...`
- Lint / format: `...`

## Boundaries
- Never touch: `...`
- Ask before: new dependency, schema or public interface change
- Secrets: never in code, commits, logs or PRs

## Tasks
- Task contracts: `docs/tasks/<id>.md` (format: `skills/coder/TASK.md` in Hector-Harness)
- Branches and PRs: task branch `task/<id>`; with an orchestrator, one integration branch `batch/<n>-<name>` and one PR per batch (`coder` skill §7)

## Structure
- `src/`: ...
- `tests/`: ...

## Learned rules
<!-- Prefer a test, lint rule, or check. Add a prose line only when that check cannot be written.
     Format: - YYYY-MM-DD: rule (what went wrong). Review by YYYY-MM-DD -->
