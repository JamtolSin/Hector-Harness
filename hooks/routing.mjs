// Claude Code and Codex hook (PreToolUse and PostToolUse): a Vibe code delegation must use the model that
// route.mjs picks, and a finished delegation gets its sample recorded before the main agent commits.
// It runs in every project, so any surprise answers allow after one stderr line.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROUTE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "coder", "route.mjs");
const PENDING = path.join(process.env.HECTOR_ROUTER_DIR || path.join(os.homedir(), ".hector-harness"), "pending");
// Claude Code names the server t3-code; Codex writes t3_code, with a suffix in some sessions.
const T3_TOOL = /^mcp__t3[-_]code\w*__(delegate_task|t3_thread_send)$/;
const VIBE = "acpRegistry_mistral_vibe";
const IGNORED = ["research", "review", "design"];
const KINDS = "bugfix|feature|refactor|test|docs";
const ROUTE_LINE = new RegExp(`^Route:\\s+(${KINDS})\\s+([1-4])(?:\\s+(user-model)|\\s+not\\s+(\\S.*))?$`);
const FORMAT = "The delegation task needs its own line `Route: KIND BASE` (KIND bugfix|feature|refactor|test|docs, BASE 1-4), or `Route: KIND BASE user-model` when the user named the model, or `Route: KIND BASE not MODEL...` to retry a task with the full names of the models that failed it.";
const COMMIT = /^git(?:\s+(?:-C\s+\S+|-c\s+\S+|--no-pager|--[a-z-]+(?:=\S+)?))*\s+commit(?:\s|$)/;
// The response arrives as an object, a JSON string or an array of text blocks, so each quote may
// still be backslash-escaped, in any number of layers.
const TASK_ID = /\\*"taskId\\*"\s*:\s*\\*"(node:delegated-task:[^"\\]*)/;
const CHILD = /\\*"childThreadId\\*"\s*:\s*\\*"([^"\\]*)/;
const TERMINAL = /\\*"latestTerminalStatus\\*"\s*:\s*(\\*"[^"\\]*|null)/;

const deny = (reason) => process.stdout.write(JSON.stringify({
  hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
}) + "\n");
const allow = () => {};

function target(input) {
  const value = typeof input.target === "string" ? JSON.parse(input.target) : input.target;
  return value && typeof value === "object" ? value : null;
}

function vibe(input) {
  return target(input)?.providerInstanceId === VIBE && !IGNORED.includes(String(input.role || "").toLowerCase());
}

function planned(input) {
  for (const line of String(input.task || "").split(/\r?\n/)) {
    const text = line.trim();
    if (!text.startsWith("Route:")) continue;
    const match = text.match(ROUTE_LINE);
    const failed = match?.[4]?.split(/\s+/) ?? [];
    return match && failed.every(known) ? { kind: match[1], base: match[2], userModel: !!match[3], failed } : { text };
  }
  return {};
}

function router(...args) {
  const result = spawnSync(process.execPath, [ROUTE, ...args], { encoding: "utf8" });
  if (result.error) throw result.error;
  return result;
}

function chosen(plan) {
  const result = router("pick", plan.kind, plan.base, ...(plan.failed.length ? ["not", ...plan.failed] : []));
  if (result.status !== 0) throw new Error(`route.mjs pick ${plan.kind} ${plan.base} exited ${result.status}: ${result.stderr.trim().split("\n")[0]}`);
  process.stderr.write(result.stderr); // such as unknown Vibe usage
  return JSON.parse(result.stdout);
}

const known = (model) => router("known", model).status === 0;

function save(entry) {
  fs.mkdirSync(PENDING, { recursive: true });
  fs.writeFileSync(path.join(PENDING, entry.id + ".json"), JSON.stringify(entry) + "\n");
}

function pending(session) {
  if (!fs.existsSync(PENDING)) return [];
  return fs.readdirSync(PENDING).filter((name) => name.endsWith(".json")).map((name) => {
    const entry = JSON.parse(fs.readFileSync(path.join(PENDING, name), "utf8"));
    return { ...entry, id: entry.id || name.slice(0, -5) };
  }).filter((entry) => entry.session === session);
}

function preTool(data, plan) {
  if (!plan.kind) return deny((plan.text ? `Malformed Route line "${plan.text}". ` : "The task has no Route line. ") + FORMAT);
  if (plan.userModel) return allow();
  const pick = chosen(plan);
  if (pick.reason === "vibe-limit") return deny(`Vibe is paused: its usage limit for the ${pick.window} is full${pick.until ? ` until ${pick.until}` : ""}, and all Vibe models share it. ${pick.target ? `Delegate with target ${JSON.stringify(pick.target)}` : "Do this work yourself"}.`);
  if (pick.next === "orchestrator") return deny(`The router has no worker left for ${plan.kind} ${plan.base}: do this work yourself, or name the model in the Route line (\`Route: ${plan.kind} ${plan.base} user-model\`).`);
  const { model, options } = target(data);
  if (model !== pick.next || !["high", pick.thinking].includes(options?.thinking))
    return deny(`The router picks ${pick.next} with thinking ${pick.thinking} for ${plan.kind} ${plan.base}. Delegate with target.model "${pick.next}" and target.options.thinking "${pick.thinking}".`);
  return allow();
}

function recordDelegation(input, data, plan) {
  if (!plan.kind) return;
  const text = JSON.stringify(input.tool_response ?? "");
  const taskId = text.match(TASK_ID)?.[1];
  const { model, options } = target(data);
  if (!taskId || !model || !known(model)) return; // a model the router does not know could never be scored
  const terminal = text.match(TERMINAL);
  save({
    id: createHash("sha256").update(taskId).digest("hex").slice(0, 8),
    session: input.session_id,
    taskId,
    childThreadId: text.match(CHILD)?.[1] || null,
    kind: plan.kind,
    base: plan.base,
    model,
    thinking: options?.thinking, // as delegated, which may be higher than the pick
    userModel: plan.userModel,
    startedAt: data.mode === "wait" ? undefined : new Date().toISOString(), // a waiting call returns long after the start
    finished: !!terminal && terminal[1] !== "null",
  });
}

function recordCorrection(input) {
  const threadId = input.tool_input?.threadId;
  if (!threadId) return;
  const entry = pending(input.session_id).find((each) => each.childThreadId === threadId);
  if (!entry) return;
  const text = JSON.stringify(input.tool_response ?? "");
  const taskId = text.match(TASK_ID)?.[1];
  if (!taskId || taskId === entry.taskId) return;
  const terminal = text.match(TERMINAL);
  save({ ...entry, taskId, finished: !!terminal && terminal[1] !== "null" });
}

const commits = (command) => {
  if (typeof command !== "string") return false;
  const plain = command.replace(/"[^"]*"|'[^']*'/g, '""');
  if (/(?:^|\s)--dry-run(?:\s|$)/.test(plain)) return false;
  return plain.split(/[\r\n;&|({]/).some((part) => COMMIT.test(part.trim()));
};

// A 45 MB transcript is parsed once, and only the lines that name a pending task.
function delivered(file, taskIds) {
  const done = new Set();
  if (!file || !taskIds.size) return done;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const hits = [...taskIds].filter((id) => line.includes(id));
    if (!hits.length) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    // Claude Code: {type: "user", message}; Codex: {type: "response_item", payload: {type: "message", role: "user"}}
    const message = row?.type === "user" ? row.message : row?.type === "response_item" && row.payload?.role === "user" ? row.payload : null;
    if (!message) continue;
    const content = message.content;
    const texts = typeof content === "string" ? [content]
      : Array.isArray(content) ? content.filter((block) => ["text", "input_text"].includes(block?.type)).map((block) => block.text) : [];
    for (const id of hits)
      if (texts.some((text) => typeof text === "string" && text.startsWith(`Delegated task ${id} `))) done.add(id);
  }
  return done;
}

function guard(input) {
  const entries = pending(input.session_id);
  if (!entries.length) return;
  const done = new Set(entries.filter((entry) => entry.finished === true).map((entry) => entry.id));
  const running = entries.filter((entry) => entry.finished !== true);
  const byTask = new Map(running.map((entry) => [entry.taskId, entry]));
  for (const taskId of delivered(input.transcript_path, new Set(byTask.keys()))) done.add(byTask.get(taskId).id);
  const blocked = entries.filter((entry) => done.has(entry.id));
  if (!blocked.length) return allow();
  return deny([
    "A finished Vibe delegation is not recorded yet. Run one of these as its own command, then commit:",
    ...blocked.flatMap((entry) => [
      `- ${entry.kind} ${entry.base} ${entry.model}: node "${ROUTE}" record ${entry.id} FIXES`,
      `  or, only for an infrastructure error, cancelled work or a changed requirement: node "${ROUTE}" drop ${entry.id} "reason"`,
    ]),
    "FIXES is the number of corrections you sent to that child, or failed.",
  ].join("\n"));
}

function run(input) {
  const tool = input.tool_name;
  const data = input.tool_input || {};
  const event = input.hook_event_name;
  const t3 = String(tool).match(T3_TOOL)?.[1];
  if (t3 === "delegate_task" && vibe(data)) {
    const plan = planned(data);
    if (event === "PreToolUse") return preTool(data, plan);
    if (event === "PostToolUse") return recordDelegation(input, data, plan);
    return allow();
  }
  if (t3 === "t3_thread_send" && event === "PostToolUse") return recordCorrection(input);
  if (["Bash", "PowerShell"].includes(tool) && event === "PreToolUse" && commits(data.command)) return guard(input);
  return allow();
}

let raw = "";
process.stdin.on("data", (chunk) => (raw += chunk));
process.stdin.on("end", () => {
  try {
    run(JSON.parse(raw || "{}"));
  } catch (error) {
    console.error(String(error?.message || error).split("\n")[0]); // one line, then allow
  }
});
