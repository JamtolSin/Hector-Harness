#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const NON_CODE = [".md", ".mdx", ".txt", ".rst", ".csv", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf", ".lock"];
const EXCLUDES = [
  ...NON_CODE.map((ext) => `:(exclude,icase,glob)**/*${ext}`),
  ":(exclude,icase,glob)**/package-lock.json",
  ":(exclude,icase,glob)**/LICENSE",
  ":(exclude,icase,glob)**/.gitignore",
];
const WEAK_RETRY = /retr(?:y|ies|ying)|재시도/i;
const PATTERNS = [
  { name: "retry", re: /try again|once more|ask again|re-ask|다시 시도|한 번 더|다시 묻/i, where: "both" },
  { name: "retry", re: WEAK_RETRY, where: "code", weak: true },
  { name: "stopgap", re: /workaround|stopgap|temporary fix|quick fix|band-aid|임시 조치|임시조치|임시방편|땜질|우회/i, where: "both" },
  { name: "swallowed error: || true", re: /\|\|[ \t]*true\b/i, where: "code", file: /\.(?:sh|bash|zsh|fish|ya?ml)$/i, block: true },
];
const JS_PATTERNS = [
  { name: "swallowed error: empty catch", re: /\bcatch\s*\([^()]*\)\s*\{([^{}]*)\}/gi, body: true },
  { name: "swallowed error: empty catch", re: /\bcatch\s*\{([^{}]*)\}/gi, body: true },
  { name: "swallowed error: promise catch", re: /\.catch\s*\(\s*(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{([^{}]*)\}/gi, body: true },
  { name: "swallowed error: promise catch", re: /\.catch\s*\(\s*function\s*\([^()]*\)\s*\{([^{}]*)\}/gi, body: true },
  { name: "swallowed error: promise catch", re: /\.catch\s*\(\s*(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>\s*(?:null|undefined|""|''|``)\s*\)/gi, body: false },
];
const RETURN_BODIES = new Set(["", "return", "return;", "returnnull", "returnnull;", "returnundefined", "returnundefined;", 'return""', 'return"";', "return''", "return'';", "return``", "return``;"]);
const PY_SWALLOWED = new Set(["pass", "return None", "return", 'return ""', "return ''"]);
// not inside an identifier such as the task name fix-add
const FIX = /(?<![\w-])(?:fix|fixes|fixing|bugfix|hotfix|bug|bugs|bug-fix|hot-fix)(?![\w-])|^fixed\b|^[^:]+:\s*fixed\b|버그|고침|고친|오류 수정|오류를 수정/i;
const RESOLVE = /\bresolve(?:s|d)?\b/i;
const RESOLVE_RESULT = /\b(?:issue|error|crash|failure)\b/i;
const fixSubject = (subject) => {
  if (FIX.test(subject)) return true;
  const match = RESOLVE.exec(subject);
  return !!match && RESOLVE_RESULT.test(subject.slice(match.index + match[0].length));
};
const EXEMPT = /^(?:Revert "|fixup!|squash!|Merge (?:branch|branches|remote-tracking|tag|commit|pull request)\b)/;
const GUESS = /\b(?:unknown|unclear|unsure|probably|maybe|perhaps|likely|seems)\b|\bmight be\b|모름|모르겠|아마|추정|추측|불명|인 듯|것 같/i;
const KEY = /^([A-Za-z-]+|원인|재현|수정 전|수정 후):(.*)$/;
const MAX_BUFFER = 256 * 1024 * 1024;
const DIFF_FLAGS = ["-c", "core.quotePath=false", "diff", "--unified=3", "--no-color", "--no-ext-diff", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", "--no-textconv"];
const TEMPLATE = `Cause: <what actually caused the problem>
Repro: <steps that reproduced the problem>
Before: <observed behavior before this change>
After: <observed behavior after this change>`;

const clean = (raw) => {
  const all = raw.split(/\r?\n/);
  const scissors = all.findIndex((l) => l.startsWith("# ------------------------ >8 ------------------------"));
  return all.slice(0, scissors < 0 ? all.length : scissors).filter((l) => !l.startsWith("#")).join("\n").trim();
};
const codeFile = (file) => {
  const base = file.toLowerCase().split("/").at(-1);
  return !NON_CODE.some((ext) => base.endsWith(ext)) && !["package-lock.json", "license", ".gitignore"].includes(base);
};
const testFile = (file) => {
  const parts = file.toLowerCase().split("/");
  const base = parts.at(-1);
  return parts.slice(0, -1).some((p) => ["test", "tests", "__tests__"].includes(p)) || base.includes(".test.") || base.includes(".spec.") || base.startsWith("test_");
};
const fields = (message) => {
  const lines = message.split(/\r?\n/), out = {};
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(KEY);
    if (!match) continue;
    const value = [match[2]];
    for (let j = i + 1; j < lines.length && lines[j].trim() && !KEY.test(lines[j]); j++) value.push(lines[j]);
    out[match[1].toLowerCase()] = value.join("\n").trim();
  }
  return out;
};
const longEnough = (value) => {
  const text = (value || "").trim();
  return text.length >= 10 && !(text.startsWith("<") && text.endsWith(">"));
};
const entries = (file) => file.entries || (file.added || []).map((text, i) => ({ text, line: file.lineNumbers?.[i], added: true }));
const blocks = (file, rows) => file.blocks || [rows];
const lineStarts = (text) => {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return starts;
};
const lineIndex = (starts, index) => {
  let low = 0, high = starts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (starts[mid] <= index) low = mid + 1; else high = mid - 1;
  }
  return Math.max(0, high);
};

function blankComments(text) {
  const out = new Array(text.length);
  let state = "code", quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i], next = text[i + 1];
    if (state === "line") {
      if (c === "\n") { out[i] = c; state = "code"; } else out[i] = " ";
    } else if (state === "block") {
      if (c === "*" && next === "/") { out[i] = out[i + 1] = " "; i++; state = "code"; }
      else out[i] = c === "\n" ? "\n" : " ";
    } else if (state === "quote") {
      out[i] = c;
      if (c === "\\" && i + 1 < text.length) out[++i] = text[i];
      else if (c === quote) state = "code";
    } else if (c === "/" && next === "/") { out[i] = out[i + 1] = " "; i++; state = "line"; }
    else if (c === "/" && next === "*") { out[i] = out[i + 1] = " "; i++; state = "block"; }
    else {
      out[i] = c;
      if (c === "'" || c === '"' || c === "`") { state = "quote"; quote = c; }
    }
  }
  return out.join("");
}

function compactCode(text) {
  let out = "", quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      out += c;
      if (c === "\\" && i + 1 < text.length) out += text[++i];
      else if (c === quote) quote = "";
    } else if (c === "'" || c === '"' || c === "`") { quote = c; out += c; }
    else if (c !== " " && c !== "\n" && c !== "\t" && c !== "\r") out += c;
  }
  return out;
}

function jsSwallowed(text) {
  const cleanText = blankComments(text), hits = [];
  for (const pattern of JS_PATTERNS) {
    pattern.re.lastIndex = 0;
    for (const match of cleanText.matchAll(pattern.re))
      if (!pattern.body || RETURN_BODIES.has(compactCode(match[1]))) hits.push({ name: pattern.name, index: match.index, end: match.index + match[0].length });
  }
  return hits;
}

function pythonCode(line) {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "#") return line.slice(0, i);
  }
  return line;
}
const indentOf = (line) => line.match(/^\s*/)[0].length;
function exceptHeader(line) {
  let match = line.match(/^(\s*)except\s*:\s*(.*)$/i);
  if (match) return { indent: match[1].length, rest: match[2], bare: true };
  match = line.match(/^(\s*)except\s+([^:]+):\s*(.*)$/i);
  return match ? { indent: match[1].length, rest: match[3], bare: false } : null;
}
function pythonSwallowed(text) {
  const lines = text.split("\n"), offsets = [], hits = [];
  let offset = 0;
  for (const line of lines) { offsets.push(offset); offset += line.length + 1; }
  for (let i = 0; i < lines.length; i++) {
    const header = exceptHeader(lines[i]);
    if (!header) continue;
    let statement = pythonCode(header.rest).trim(), statementLine = i;
    if (!statement) {
      for (let j = i + 1; j < lines.length; j++) {
        const code = pythonCode(lines[j]);
        if (!code.trim()) continue;
        if (indentOf(code) <= header.indent) break;
        statement = code.trim(); statementLine = j; break;
      }
    }
    if (!statement) { if (header.bare) hits.push({ name: "swallowed error: python except", index: offsets[i], end: offsets[i] + lines[i].length }); continue; }
    if (!PY_SWALLOWED.has(statement.replace(/\s+/g, " "))) continue;
    let empty = true;
    for (let j = statementLine + 1; j < lines.length; j++) {
      const code = pythonCode(lines[j]);
      if (!code.trim()) continue;
      if (indentOf(code) <= header.indent) break;
      empty = false; break;
    }
    if (empty) hits.push({ name: "swallowed error: python except", index: offsets[i], end: offsets[statementLine] + lines[statementLine].length });
  }
  return hits;
}

export function check(rawMessage, files) {
  const message = clean(rawMessage);
  const subject = message.split(/\r?\n/).find((l) => l.trim())?.trim() || "";
  if (EXEMPT.test(subject)) return { allow: true, triggers: [], problems: [] };
  const changed = files.filter((f) => codeFile(f.path));
  if (!changed.length) return { allow: true, triggers: [], problems: [] };
  const fix = fixSubject(subject);
  const triggers = fix ? [{ name: "FIX" }] : [];
  for (const pattern of PATTERNS) {
    if (["message", "both"].includes(pattern.where) && pattern.re.test(message)) triggers.push({ name: pattern.name });
    if (!["code", "both"].includes(pattern.where)) continue;
    for (const file of changed) {
      if (testFile(file.path) || (pattern.file && !pattern.file.test(file.path))) continue;
      const rows = entries(file);
      if (pattern.weak) {
        if (typeof file.head !== "string" || WEAK_RETRY.test(file.head)) continue;
        for (const row of rows) if (pattern.re.test(row.text)) triggers.push({ name: pattern.name, file: file.path, line: row.line });
      } else if (pattern.block) {
        for (const block of blocks(file, rows)) {
          const text = block.map((row) => row.text).join("\n"), match = pattern.re.exec(text);
          if (match) triggers.push({ name: pattern.name, file: file.path, line: block[lineIndex(lineStarts(text), match.index)]?.line });
        }
      } else {
        for (const row of rows) if (pattern.re.test(row.text)) triggers.push({ name: pattern.name, file: file.path, line: row.line });
      }
    }
  }
  for (const file of changed) {
    if (testFile(file.path)) continue;
    const rows = entries(file);
    for (const block of file.hunks || blocks(file, rows)) {
      const text = block.map((row) => row.text).join("\n"), starts = lineStarts(text);
      const hits = /\.py$/i.test(file.path) ? pythonSwallowed(text) : jsSwallowed(text);
      for (const hit of hits) {
        const first = lineIndex(starts, hit.index), last = lineIndex(starts, Math.max(hit.index, (hit.end ?? hit.index + 1) - 1));
        if (!block.slice(first, last + 1).some((row) => row.added)) continue;
        triggers.push({ name: hit.name, file: file.path, line: block[first]?.line });
      }
    }
  }
  if (!triggers.length) return { allow: true, triggers: [], problems: [] };

  const f = fields(message);
  const value = (...keys) => keys.map((k) => f[k.toLowerCase()]).find((v) => v !== undefined);
  const cause = value("Cause", "원인"), repro = value("Repro", "재현"), before = value("Before", "수정 전"), after = value("After", "수정 후");
  let evidenceError = null;
  if (![cause, repro, before, after].every(longEnough)) evidenceError = "Evidence needs Cause, Repro, Before and After, each at least 10 characters (Korean keys are accepted).";
  else if (GUESS.test(cause)) evidenceError = "Cause must state the established cause, not a guess.";
  else if (before.trim() === after.trim()) evidenceError = "Before and After must describe different behavior.";
  const approved = value("Stopgap-Approved-By-User"), remove = value("Remove-When"), notAFix = value("Not-A-Fix");
  const stopgapError = longEnough(approved) && longEnough(repro) && longEnough(remove) ? null : "Stopgap approval needs Stopgap-Approved-By-User, Repro and Remove-When, each at least 10 characters.";
  const notAFixError = longEnough(notAFix) ? null : "Not-A-Fix needs a reason of at least 10 characters.";
  if (!evidenceError || !stopgapError || (!fix && !notAFixError)) return { allow: true, triggers: [], problems: [] };
  const problems = [evidenceError];
  if (approved !== undefined || remove !== undefined) problems.push(stopgapError);
  if (notAFix !== undefined) problems.push(fix ? "Not-A-Fix is not allowed when the subject triggers FIX." : notAFixError);
  return { allow: false, triggers, problems: problems.filter(Boolean) };
}

function parseDiff(diff) {
  return diff.split(/^diff --git /m).slice(1).map((chunk) => {
    const lines = chunk.split(/\r?\n/), header = lines[0];
    const oldHeader = lines.find((l) => l.startsWith("--- "));
    const newHeader = lines.find((l) => l.startsWith("+++ "));
    const headerPath = (line) => {
      if (!line) return null;
      const value = line.slice(4).replace(/\t$/, "");
      return value === "/dev/null" ? null : value.replace(/^[ab]\//, "");
    };
    let file = headerPath(newHeader) || headerPath(oldHeader);
    if (!file) {
      const split = header.lastIndexOf(" b/");
      file = (split < 0 ? header.replace(/^a\//, "") : header.slice(split + 3)).replace(/\t$/, "");
    }
    const added = [], rows = [], blocks = [], hunks = [];
    let hunk = null, block = null, newLine = 0;
    for (const line of lines.slice(1)) {
      if (line.startsWith("@@")) {
        const match = line.match(/^@@ -\S+ \+(\d+)/);
        newLine = match ? Number(match[1]) : 0; hunk = []; hunks.push(hunk); block = null; continue;
      }
      if (!hunk) continue;
      if (line.startsWith("+")) {
        const row = { text: line.slice(1), line: newLine, added: true };
        added.push(row.text); rows.push(row); hunk.push(row);
        if (!block) { block = []; blocks.push(block); }
        block.push(row); newLine++;
      } else if (line.startsWith(" ")) {
        hunk.push({ text: line.slice(1), line: newLine, added: false });
        block = null; newLine++;
      } else block = null;
    }
    return { path: file, added, entries: rows, blocks, hunks };
  }).filter((f) => f.path);
}

function merging() {
  try {
    execFileSync("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"], { stdio: "ignore", env: process.env });
    return true;
  } catch (e) {
    if (e.status === 1) return false;
    throw e;
  }
}

function attachHead(files, revision) {
  for (const file of files) {
    if (!codeFile(file.path) || testFile(file.path) || !(file.added || []).some((line) => WEAK_RETRY.test(line))) continue;
    if (!revision) { file.head = null; continue; }
    try {
      file.head = execFileSync("git", ["show", `${revision}:${file.path}`], { encoding: "utf8", maxBuffer: MAX_BUFFER, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      if (e.status === 128) file.head = null; else throw e;
    }
  }
}

function refusal(result) {
  console.error("Commit refused: a possible symptom patch needs evidence of its cause.");
  console.error("Triggers:");
  for (const t of result.triggers.slice(0, 5))
    console.error(t.file ? `- ${t.name}: ${t.file}:${t.line ?? "?"}` : `- ${t.name}`);
  console.error("Missing:\n- " + result.problems.join("\n- "));
  console.error("\nCopy this evidence template into the commit message:\n" + TEMPLATE);
  console.error("\nOther ways out:\n" +
    "- Stopgap-Approved-By-User: <a short summary of the approval, no private details> plus Repro: <reproduction steps> and Remove-When: <removal condition>; the user's own approval in this conversation is required.\n" +
    "- Not-A-Fix: <reason> (only when the subject did not trigger FIX).");
  console.error("Cause not found? Do not commit. Report what you tried. Do not use --no-verify.");
}

function emptyStaged() {
  const result = spawnSync("git", ["-c", "core.quotePath=false", "diff", "--cached", "--quiet", "--no-ext-diff", "--no-textconv", "--", ":/"], { env: process.env });
  if (result.error) throw result.error;
  if (result.status === 0) return true;
  if (result.status === 1) return false;
  throw new Error(`git diff --cached --quiet exited ${result.status}`);
}
function hasRevision(revision) {
  const result = spawnSync("git", ["rev-parse", "-q", "--verify", revision], { env: process.env, stdio: "ignore" });
  if (result.error) throw result.error;
  if (result.status === 0) return true;
  if (result.status === 1) return false;
  throw new Error(`git rev-parse ${revision} exited ${result.status}`);
}
function replaying() {
  return ["CHERRY_PICK_HEAD", "REBASE_HEAD"].some((name) => {
    const file = execFileSync("git", ["rev-parse", "--git-path", name], { encoding: "utf8", env: process.env }).trim();
    return fs.existsSync(path.resolve(file));
  });
}
function readDiff(args) {
  try { return execFileSync("git", args, { encoding: "utf8", maxBuffer: MAX_BUFFER, env: process.env }); }
  catch (e) {
    if (e.code === "ENOBUFS" || /maxBuffer/i.test(e.message)) {
      console.error("Commit refused: the staged code diff is too large to inspect.");
      return null;
    }
    throw e;
  }
}

function main() {
  const file = process.argv[2];
  if (!file) throw new Error("usage: node hooks/root-cause.mjs <commit message file>");
  const message = fs.readFileSync(file, "utf8");
  if (merging()) return 0;
  const empty = emptyStaged();
  let oldRevision = "HEAD", args = [...DIFF_FLAGS, "--cached", "--", ":/", ...EXCLUDES];
  if (empty && !hasRevision("HEAD")) return 0; // first commit, --allow-empty
  if (empty && !replaying()) {
    if (hasRevision("HEAD^")) { oldRevision = "HEAD^"; args = [...DIFF_FLAGS, "HEAD^", "HEAD", "--", ":/", ...EXCLUDES]; }
    else {
      oldRevision = null;
      const tree = execFileSync("git", ["hash-object", "-t", "tree", "--stdin"], { input: "", encoding: "utf8", env: process.env }).trim();
      args = [...DIFF_FLAGS, tree, "HEAD", "--", ":/", ...EXCLUDES];
    }
  }
  const diff = readDiff(args);
  if (diff === null) return 1;
  const files = parseDiff(diff);
  attachHead(files, oldRevision);
  const result = check(message, files);
  if (!result.allow) refusal(result);
  return result.allow ? 0 : 1;
}

// realpath: a linked home folder must not turn the check off silently
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try { process.exitCode = main(); }
  catch (e) { console.error(e?.stack || e); process.exitCode = 1; }
}
