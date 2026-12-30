---
name: openui-bench
description: Build an inquiry/contact form, a result table with row selection, or a status card with retry in OpenUI Lang, and verify it by driving it in jsdom. Use automatically, even when the user does not mention OpenUI, whenever they ask for a new screen of one of these three kinds (문의 폼, 결과 표, 상태 카드 만들어줘). Do not use when they name another output (HTML, React, Vue, JSON), when the screen belongs in a project that already has its own UI code, or when it needs other components. Also use to check openui-lang output or to run or read the openui-vs-json benchmark.
---

# openui-bench

One component library, two output formats. openui-lang answers go through the real
`@openuidev/lang-core` parser; JSON answers go through `JSON.parse`. Both become the
same `{ type, props }` tree, pass the same schema-driven component check, and are then
rendered with React in jsdom and driven like a user. Nothing is repaired and nothing is
retried: a broken answer stays a failure and is counted as one.

## Setup

```sh
cd <this folder> && OPENUI_TELEMETRY_DISABLED=1 npm ci   # pinned in package-lock.json, node >= 22
node selftest.mjs                                       # offline: no model calls
```

`lib/env.mjs` sets `OPENUI_TELEMETRY_DISABLED=1` before any import, and `bench.mjs` passes it
to every child. Keep it on the `npm ci` line too: the package's postinstall reads the same
variable, and a later `npm ci` would otherwise send its install telemetry.

## Components

`lib/library.mjs` is the only library; never add a component for one screen.

| Component | Props (positional, in order) |
|---|---|
| `Root` | `children: (Text \| InquiryForm \| DataTable \| StatusCard)[]` |
| `Text` | `text` |
| `InquiryForm` | `title`, `fields: Field[]`, `submitLabel`, `successText` |
| `Field` | `name`, `label`, `required` |
| `DataTable` | `caption`, `columns: Column[]`, `rows: Row[]` |
| `Column` | `key`, `label` |
| `Row` | `id`, `cells: string[]` |
| `StatusCard` | `title`, `status`, `retryLabel` |

## Making a screen the user asked for

Do this without asking whether to use OpenUI.

1. Run Setup if `node_modules/` is missing.
2. Write the user's labels and values to a data file, in the shape of the same screen's `data`
   in `lib/screens.mjs`. Choose sensible defaults for what they left out and name them in the reply.
   A table needs at least two rows.
3. Write the screen as openui-lang, following the rules below, to a `.openui` file in the user's
   working directory. Keep the data file in a temp directory.
4. `node <this folder>/check.mjs openui <form|table|status> <answer> <data>` must exit 0. Fix the answer, never the data, until it does.
5. Reply with the file and the check result. Say that it is OpenUI Lang, which needs an app with
   an OpenUI renderer and these components to show it, and that submit and retry are not connected to a server.

## Generating a screen with OpenUI Lang

The answer is plain openui-lang. Rules the verifier enforces:

- every line is `name = Expression`; the first statement is `root = Root([...])`;
- arguments are positional (no `prop:` syntax); a sub-component is a node, not a string;
- every statement except `root` is reachable from `root`;
- no prose, no commentary, no markdown fence, no truncation.

Prompt for one of the three screens (`form`, `table`, `status`):

```sh
node -e 'import("./lib/screens.mjs").then(async ({screens, buildPrompt}) => process.stdout.write(buildPrompt(screens[0], "openui")))'
```

That is `lib.prompt()` from lang-core for the library above plus the fixed task text and
data — the same task text the JSON run gets, only the output-format block differs.
Send it to the model, then check the answer:

```sh
node check.mjs openui form answer.txt    # or pipe the answer on stdin
```

Without a data file the answer is compared with the benchmark data. `check.mjs` prints the parse errors and every failing interaction test, and exits 0 only
for an answer that parses, matches the data and survives its interactions — the same check
the benchmark scores. `parseAnswer("json", answer)` behind `node check.mjs json ...` is the
JSON half; both formats accept only `{"type": "<Component>", "props": {...}}` nodes.

## Verified behaviour (React in jsdom)

`lib/ui.mjs` renders the tree and drives it:

- `form`: submit with each required field missing (must block, must not show success),
  then one submit with everything filled (must show `successText` exactly once, no errors);
- `table`: caption and headers from the data, then clicking the second row shows its `id`;
- `status`: the status text from the data, then clicking `retryLabel` shows a retry count.

Labels and values must match the prompt data; a form with the wrong fields fails even when
it is schema-valid. `first_dom_ms` is a **buffered** time: the first DOM after the initial
`act()` flush in jsdom, not a paint. Both live timings include CLI generation. `done_ms` covers generation, parse, render and all interactions.

## The benchmark

```sh
node bench.mjs 1     # pilot: 6 attempts (exit 1, excluded from decisions)
node bench.mjs 5     # full: 3 screens x 2 formats x 5 = 30 attempts, no retries
```

Fixed: model and effort in `lib/codex.mjs` (`gpt-6.3-astra`, `--effort low`), the command
`codex exec --ignore-user-config --ephemeral --skip-git-repo-check -s read-only --json` in a
fresh empty temp cwd per attempt, the data, the requirements. Varying: only the
output-format block. Format order alternates across screens and repetitions.

Each attempt keeps: the raw event stream (`out/<stamp>/raw/<screen>-<format>-<rep>.stdout.jsonl`),
the answer, `input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`,
`output_minus_reasoning`, parse errors, per-test results and the timings. One record per line
in `out/<stamp>/attempts.jsonl`; the table is `out/<stamp>/report.md`.

An attempt fails when: the model calls a tool, returns zero or several final answers, exits
non-zero, produces prose/fence/truncated/unknown-component output, or fails any
interaction test. Medians are computed over successes only, and the verdict is `hold`
(exit 1) when any attempt has no metrics, any screen/format has zero successes, a screen
loses success rate, or output tokens minus reasoning do not drop. Cost is not computed —
no confirmed unit price.

## Limits

Single model, single effort, one library, five repetitions per cell: a signal, not a proof.
`jsdom` timings are not paint times. `codex` JSONL field names beyond `final_answer` and the
usage keys are read tolerantly; a pilot run should confirm the event shape before the full run.
