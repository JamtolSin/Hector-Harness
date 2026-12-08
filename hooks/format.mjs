// PostToolUse hook: format the file Claude just wrote, using the project's own formatter.
// Boris: "We use a PostToolUse hook to format Claude's code" -- the last 10% that CI would reject.
// Never fails the tool call: any error is swallowed.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, extname } from "node:path";

let raw = "";
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  try {
    const input = JSON.parse(raw || "{}");
    const file = input?.tool_input?.file_path;
    if (!file || !existsSync(file)) return;
    const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
    const ext = extname(file).toLowerCase();
    const run = (cmd, args) => spawnSync(cmd, args, { cwd: root, stdio: "ignore", shell: true, timeout: 20000 });

    if (ext === ".py") {
      // Python: ruff if available
      run("ruff", ["format", `"${file}"`]);
      return;
    }
    const prettier = join(root, "node_modules", ".bin", process.platform === "win32" ? "prettier.cmd" : "prettier");
    if (existsSync(prettier) && [".js", ".jsx", ".ts", ".tsx", ".json", ".css", ".md", ".mjs", ".cjs", ".yaml", ".yml"].includes(ext)) {
      run(`"${prettier}"`, ["--write", `"${file}"`]);
    }
  } catch {
    /* never block Claude */
  }
});
