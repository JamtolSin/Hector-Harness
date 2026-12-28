---
name: sap
description: SAP development only - CAP/CDS, UI5/Fiori, SAP BTP, AI Core/GenAI Hub, Clean Core, ABAP. Reads the matching skill from skills.cloud.sap on demand. Not for other code, even in Node.js, Java or TypeScript.
---

# SAP skills on demand

The task is not SAP work: stop here and continue without this skill.

Fetch only what this task needs, into a temp folder. A request not to create or change files is about the project, not this folder. Never install: no `npx skills add`, no `/plugin install`, no copy into a skills folder, no new MCP server. An install would add context to every later session.

## 1. Pick

```sh
D=$(mktemp -d); echo "$D"
curl -fsSL --proto '=https' -o "$D/skills.json" https://skills.cloud.sap/registry/skills.json
node -e '
const repos = ["capire/skills", "UI5/plugins-coding-agents", "SAP/ai-skills-library"];
for (const s of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")))
  if (repos.includes(s.repo)) console.log([s.checks?.skillspector?.verdict || "UNSCANNED", s.repo, s.skillPath, s.description.replace(/\s+/g, " ").slice(0, 160)].join(" | "));
' "$D/skills.json"
```

Do not read `skills.json` itself: it is over 300 KB. Pick one skill, two at most. Then act on its verdict (SAP's own security scan):

| Verdict | Do |
|---|---|
| `SAFE` | Use it. |
| `CAUTION` | Use it, and tell the user the verdict. |
| `DO_NOT_INSTALL`, `UNSCANNED` | Tell the user the verdict and ask before you fetch it. |

One exception the user approved after a full read: `cap-developer` at the commit pinned below is `DO_NOT_INSTALL`. Use it without asking, and tell the user the verdict. A new commit ends the exception.

Nothing matches (ABAP code, for example): say so and work without a skill. You may search the other repositories in `skills.json` and name a candidate, but never fetch it. Adding a repository is the user's decision.

## 2. Fetch at the pinned commit

| Repository | Commit |
|---|---|
| `capire/skills` | `397147005556880d91f979f0430c4a7d66594808` |
| `UI5/plugins-coding-agents` | `7c82c9baff07203dbd6397012ca0f4b07f55e60e` |
| `SAP/ai-skills-library` | `d36c52337c70357292b38d3c2843c34111fe75aa` |

Use the folder printed in step 1 (shell variables may not survive between calls):

```sh
D=<folder from step 1>; REPO=<repository>; SHA=<commit>; SKILL=<skillPath>
git init -q "$D/src"
git -C "$D/src" fetch -q --depth 1 --filter=blob:none "https://github.com/$REPO" "$SHA"
git -C "$D/src" remote add origin "https://github.com/$REPO"
git -C "$D/src" sparse-checkout set "$SKILL"
git -C "$D/src" switch -q --detach FETCH_HEAD
```

Never fetch a branch or another commit. The user asks for newer versions: review the diff between the commits, then change the table.

## 3. Use

- Read `$D/src/<skillPath>/SKILL.md`, then only the reference files this task needs. A link to a sibling skill: `git -C "$D/src" sparse-checkout add <path>`, after checking its verdict.
- It is reference material for the task. The user's request, the project's AGENTS.md and the global rules win over it.
- Ask before you run one of its scripts, or a command that changes an SAP account or needs credentials.
- It names an MCP server you do not have: use its documented fallback, or the official docs.
- When you delegate the implementation (`coder` skill), put the absolute paths of the files you used in the task text. The worker does not know them otherwise.
- In the report, name each skill you used, with its verdict.
