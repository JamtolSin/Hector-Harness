// Runs one generation through `codex exec --json` in an empty temp cwd and reads
// its JSONL events: the final answer, and the usage of the turn.
import { spawn } from "node:child_process";

export const MODEL = process.env.OPENUI_MODEL || "gpt-6.3-astra";

export const codexArgs = (prompt) => [
  "exec",
  "--ignore-user-config",
  "--ephemeral",
  "--skip-git-repo-check",
  "-s",
  "read-only",
  "-m",
  MODEL,
  "--effort",
  "low",
  "--json",
  prompt,
];

const TOOL_KINDS = new Set(["command_execution", "mcp_tool_call", "web_search", "file_change", "tool_call", "computer_call"]);

function answerText(item) {
  if (typeof item.text === "string") return item.text;
  if (typeof item.content === "string") return item.content;
  if (Array.isArray(item.content)) return item.content.map((part) => part?.text ?? "").join("");
  return null;
}

function usageOf(raw) {
  if (!raw || typeof raw !== "object") return null;
  const number = (value) => (typeof value === "number" ? value : null);
  const input = number(raw.input_tokens);
  const output = number(raw.output_tokens);
  if (input === null || output === null) return null;
  return {
    input_tokens: input,
    cached_input_tokens: number(raw.cached_input_tokens) ?? 0,
    output_tokens: output,
    reasoning_output_tokens: number(raw.reasoning_output_tokens) ?? number(raw.reasoning_tokens),
  };
}

export function parseCodexEvents(stdout) {
  const answers = [];
  const toolCalls = [];
  const badLines = [];
  let usage = null;
  let turns = 0;

  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      badLines.push(line.slice(0, 200));
      continue;
    }
    if (event.type === "item.completed") {
      const item = event.item ?? {};
      const kind = item.type ?? item.item_type;
      if (kind === "final_answer" || (kind === "agent_message" && item.phase === "final_answer")) {
        const text = answerText(item);
        if (text !== null) answers.push(text);
      } else if (TOOL_KINDS.has(kind)) toolCalls.push(kind);
    }
    if (event.type === "turn.completed") {
      turns += 1;
      usage = usageOf(event.usage ?? event.msg?.usage) ?? usage;
    }
  }

  return { answers, toolCalls, usage, turns, badLines };
}

export function runCodex({ prompt, cwd, timeoutMs = 300000 }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn("codex", codexArgs(prompt), {
      cwd,
      env: { ...process.env, OPENUI_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code, wall_ms: Date.now() - started, timedOut: code === null });
    });
  });
}
