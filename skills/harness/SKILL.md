---
name: harness
description: Manage Hector-Harness skills. Use when the user wants to add a skill from a git link or a SKILL.md file, try a skill in a playground (an empty sandbox, or the current project), turn a playground off, promote a skill, or remove a skill.
---

# Hector-Harness skill manager

Every action goes through `node <HARNESS>/harness.mjs`. Never create or delete links by hand.

## Find HARNESS
This skill is usually loaded through a link, so its folder path points into `~/.claude/skills`, not into the harness. Resolve the real path:
```sh
node -p "require('path').resolve(require('fs').realpathSync('<this skill folder>'), '../..')"
```
The result is HARNESS. Check that it contains `harness.mjs`.

## Add a skill (git link or SKILL.md)
1. **Get the source.**
   - git link: `git clone --depth 1 <url> <temp dir>`. If the link points to a subfolder (`/tree/<branch>/<path>`), use only that folder.
   - pasted or attached SKILL.md: use it as is.
2. **Read every file before you add it.** Summarize what any script does, in 1–2 lines each. If a script sends data to the network, deletes files, or reads secrets, stop and ask the user.
   **Find what it depends on.** Look for other skills it names: "the `<name>` skill", "the `<a>` and `<b>` skills", "Skill tool with \"<name>\"", `../<name>/SKILL.md`, a `/<name>` command. For each one not already in `skills/` (or, for a `lab/` skill, in `lab/`), ask the user whether to add it from the same source and SHA. Do the same for each one you add. Also note any CLI it needs installed (`npm i …` and the like).
3. **Convert it to this repo's format:**
   - Folder: `lab/<name>/`. `<name>` is kebab-case and the same as the front matter `name`.
   - Front matter: `name` and `description` are required. The description says what the skill does and when to use it, in one or two sentences.
   - Keep other front matter fields (`allowed-tools` and the like). Agents that do not know them ignore them.
   - Copy only the files the skill references (`scripts/`, `references/`, `assets/`). Leave out the repo's README, LICENSE, CI and tests. Keep LICENSE if the license requires it.
   - In the body, change absolute paths and paths specific to one installer into paths relative to the skill folder.
   - Where the body tells the agent to call another skill through the Skill tool, make it agent-neutral: "load the `<name>` skill (if your agent has no skill tool, read `../<name>/SKILL.md`)". Record the change under "수정본" in `SKILL_LIST.md`.
   - If the source already has several skills, add only the ones the user asked for, one folder each.
4. **Put it in `lab/` by default** (playground first). Put it straight into `skills/` only if the user says so, and only when all of these hold:
   - the source link is pinned to a commit SHA (not a branch);
   - the upstream LICENSE is kept in the skill folder;
   - you read every file and summarized the scripts (step 2);
   - the source and SHA are recorded under "출처" in `SKILL_LIST.md`.

   Then run `node <HARNESS>/harness.mjs`. If any condition fails, use `lab/`.
5. If the name already exists in `skills/` or `lab/`, ask the user: overwrite, or use a new name.
6. **Report:** the source, the files added, the script summary, the skills it depends on (added or still missing), the CLIs it needs, and the next command (playground or promote). Run `node --test` in HARNESS; it fails while a dependency is missing.

## Playground
Before setup, state whether it applies to one project, an empty sandbox, or all projects. If the conversation leaves the scope unclear, ask once; "all skills" alone does not mean "all projects". For use across all projects, use the existing Promote workflow.

| Mode | Command | Then |
|---|---|---|
| Empty sandbox: only this skill (plus Claude Code built-ins). User skills and plugins are off; global rules in `~/.claude/CLAUDE.md` still load | `node <HARNESS>/harness.mjs sandbox <name>` | Tell the user to run the `cd … && claude --setting-sources project` it prints, in a **new** terminal. |
| Current project + this skill | `node <HARNESS>/harness.mjs try <name> <project>` (default: the current folder) | Start a new session in that project. |

The same `try` also links a "프로젝트 전용" skill (see `SKILL_LIST.md`) into the projects that need it. `try` takes one skill; for a group ("the obsidian skills"), run it once per skill.

- The skill must be in `lab/`. To try a skill that is already global, it is already active, so no playground is needed.
- The empty sandbox is Claude Code only. Codex has no flag that leaves out user skills, so offer the "current project" mode for Codex.
- `try` makes links to this machine's absolute paths in `<project>/.claude/skills/` and `<project>/.agents/skills/`. If the project is a git repo, ask whether to add those two folders to its `.gitignore`; on another machine the links would be broken.
- A running session does not pick up new skills. Always tell the user to start a new session.
- Report link validation separately from skill discovery in a new session; do not claim the latter unless it was observed.

## Turn a playground off
- Empty sandbox: `node <HARNESS>/harness.mjs unsandbox <name>`. This deletes the sandbox folder.
- Project: `node <HARNESS>/harness.mjs untry <name> <project>`. This removes the links only; the files in `lab/` stay.

## Promote
`node <HARNESS>/harness.mjs promote <name>` moves `lab/<name>` to `skills/<name>` and links it into every agent. Turn off its playgrounds first.

## Turn a skill or feature on or off
`node <HARNESS>/harness.mjs list` shows every item and its state; `on <name>` and `off <name>` change it on this machine only and keep the files. Use this when the user does not want an item but did not ask to delete it from the repo. When `off` refuses because other skills need the item, tell the user which ones.

## Remove a skill
1. Confirm the name with the user. Deleting is permanent unless the skill was committed to git.
2. If the skill was tried in projects, run `untry` for each of those projects first.
3. `node <HARNESS>/harness.mjs remove <name>`. This deletes it from `skills/` or `lab/`, removes its sandbox and cleans up the global links.

## Keep SKILL_LIST.md current
After add, check the entry in `<HARNESS>/catalog.json` for a new `skills/` folder: a Korean one-line description, whether it is on for new users, and the skills it requires (`promote` and `remove` keep the entry themselves, with the description from the front matter). After add, promote or remove, update the row in `<HARNESS>/SKILL_LIST.md`: the `skills/` or `lab/` table, one row per skill, with its stage (구상, 구현, 리뷰, 테스트&검증, 회고, or 단계 밖), what it does and an example request (in `lab/`, its status instead). For an external skill, also update "출처". Then run `node --test` in HARNESS: it checks that the tables match the folders.

## Rules
- Do not edit `harness.mjs` or the files outside the harness that it manages (`~/.claude/skills`, `~/.codex/AGENTS.md`, `settings.json`).
- Do not commit. Show the `git status` of HARNESS and let the user decide.
