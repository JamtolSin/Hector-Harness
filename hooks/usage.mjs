// Claude Code hook (PostToolUse on Skill, UserPromptSubmit): record the day a harness skill was used
// in ~/.hector/last-used.json, so `node harness.mjs unused` can find skills idle for 30 days.
// Prints nothing (UserPromptSubmit output would enter the context) and never fails the call.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HARNESS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let raw = "";
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  try {
    const input = JSON.parse(raw || "{}");
    const name = input.tool_input?.skill || String(input.prompt || "").match(/^\s*\/([\w-]+)/)?.[1];
    if (!name || !["skills", "lab"].some((d) => fs.existsSync(path.join(HARNESS, d, name, "SKILL.md")))) return;
    const file = path.join(os.homedir(), ".hector", "last-used.json");
    const used = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
    used[name] = process.env.HECTOR_TODAY || new Date().toLocaleDateString("sv"); // sv locale = YYYY-MM-DD
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(used, null, 2) + "\n");
  } catch {
    /* never block Claude */
  }
});
