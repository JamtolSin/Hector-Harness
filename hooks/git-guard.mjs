// Claude Code and Codex hook (PreToolUse): an accidental destructive git command in a shell tool is refused,
// so a mistyped flag cannot throw work away. Only a direct `git ...` command is read: aliases, scripts,
// `sh -c`, variables, a command behind sudo and command substitution inside quotes are not seen, and a
// command it cannot parse is allowed after one stderr line. Arguments never reach the message. See README.md.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SHELLS = ["Bash", "PowerShell"];
// global git options that take the next word as their value
const WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--super-prefix", "--config-env", "--attr-source"]);
const SEPARATORS = new Set(["\n", "\r", ";", "&", "|", "(", ")", "`", "<", ">"]);
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

const deny = (reason) => process.stdout.write(JSON.stringify({
  hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
}) + "\n");
const allow = () => {};

// One shell command into words per simple command, quote-aware, heredoc bodies dropped.
function segments(command) {
  const out = [];
  let words = [], word = null;
  const endWord = () => { if (word !== null) { words.push(word); word = null; } };
  const end = () => { endWord(); if (words.length) out.push(words); words = []; };
  let i = 0;
  while (i < command.length) {
    const c = command[i];
    if (c === "'" || c === '"') {
      const close = command.indexOf(c, i + 1);
      if (close < 0) throw new Error("unterminated quote");
      word = (word ?? "") + command.slice(i + 1, close);
      i = close + 1;
      continue;
    }
    if (c === "\\") { word = (word ?? "") + (command[i + 1] ?? ""); i += 2; continue; }
    if (c === "<" && command[i + 1] === "<" && command[i + 2] !== "<") {
      i = skipHeredoc(command, i + 2);
      end(); // what follows the body is another command, not more words of this one
      continue;
    }
    if (SEPARATORS.has(c)) { end(); i += 1; continue; } // a redirection ends the words it is glued to
    if (c === " " || c === "\t") { endWord(); i += 1; continue; }
    word = (word ?? "") + c;
    i += 1;
  }
  end();
  return out;
}
// at `<<` or `<<-`: returns the index just past the body (or the end, when the delimiter never reappears)
function skipHeredoc(command, from) {
  let i = from, strip = false;
  if (command[i] === "-") { strip = true; i += 1; }
  while (command[i] === " " || command[i] === "\t") i += 1;
  let delimiter = "";
  if (command[i] === "'" || command[i] === '"') {
    const close = command.indexOf(command[i], i + 1);
    if (close < 0) throw new Error("unterminated heredoc delimiter");
    delimiter = command.slice(i + 1, close);
    i = close + 1;
  } else {
    while (i < command.length && !/[\s;&|()<>"']/.test(command[i])) delimiter += command[i++];
  }
  if (!delimiter) throw new Error("heredoc without a delimiter");
  let line = command.indexOf("\n", i);
  while (line >= 0) {
    const start = line + 1, stop = command.indexOf("\n", start);
    const text = command.slice(start, stop < 0 ? command.length : stop);
    if ((strip ? text.replace(/^\t+/, "") : text).trimEnd() === delimiter) return stop < 0 ? command.length : stop + 1;
    line = stop;
  }
  return command.length; // no body end: the rest is body, nothing to check
}

const isGit = (word) => /^git$|^git\.exe$/i.test(path.basename(word));

function git(segment) {
  let i = 0;
  while (i < segment.length && ENV_ASSIGNMENT.test(segment[i])) i += 1; // FOO=1 git reset --hard
  // only a direct command: `echo git reset --hard` and anything behind a wrapper is not read
  if (i >= segment.length || !isGit(segment[i])) return null;
  i += 1;
  while (i < segment.length) {
    const word = segment[i];
    if (!word.startsWith("-")) return { name: word, args: segment.slice(i + 1) };
    i += WITH_VALUE.has(word) ? 2 : 1;
  }
  return null;
}

// a short option cluster (`-fd`): its flags, and whether a value-taking letter ends it and takes the next
// word. Anything else - an operand like `bin`, `--force`, `-` - is not a cluster and returns null.
function cluster(word, withValue) {
  if (!/^-[^-]/.test(word)) return null;
  const letters = [...word.slice(1)], flags = [];
  for (const [index, letter] of letters.entries()) {
    if (withValue.has(letter)) return { flags, next: index === letters.length - 1 };
    flags.push(letter);
  }
  return { flags, next: false };
}

function resetDestructive(args) {
  return args.includes("--hard");
}

const CLEAN_WITH_VALUE = new Set(["e"]);
function cleanDestructive(args) {
  let force = false, dry = false;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (word === "--") break; // after it a word is a path: `git clean -- -f` forces nothing
    if (word === "--exclude") { i += 1; continue; } // its value may look like -n
    if (word.startsWith("--")) {
      if (word === "--force") force = true;
      if (word === "--dry-run") dry = true;
      continue;
    }
    const short = cluster(word, CLEAN_WITH_VALUE); // -fenode_modules: node_modules is the pattern
    if (!short) continue; // an operand such as `bin` in `git clean -fd bin`
    if (short.next) i += 1;
    if (short.flags.includes("f")) force = true;
    if (short.flags.includes("n")) dry = true;
  }
  return force && !dry;
}

const PUSH_LONG_WITH_VALUE = new Set(["--push-option", "--repo", "--receive-pack", "--exec"]);
function pushDestructive(args) {
  let force = false, dry = false, operands = false;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (!operands && word === "--") { operands = true; continue; } // `git push origin -- +main` still forces
    if (!operands && word.startsWith("-")) {
      if (PUSH_LONG_WITH_VALUE.has(word)) { i += 1; continue; } // its value must not be read as a flag
      if (word.startsWith("--")) {
        if (word === "--force" || word.startsWith("--force-with-lease") || word.startsWith("--force-if-includes")) force = true;
        else if (word === "--mirror") force = true; // pushes every ref and deletes the rest
        else if (word === "--dry-run") dry = true;
        continue;
      }
      const short = cluster(word, new Set(["o"])); // -oci.skip: ci.skip is the push option
      if (!short) continue; // an operand such as `myfork` in `git push myfork`
      if (short.next) i += 1;
      if (short.flags.includes("f")) force = true;
      if (short.flags.includes("n")) dry = true;
      continue;
    }
    if (word.startsWith("+")) force = true; // `+main`: a forced refspec, also after --
  }
  return force && !dry;
}

const DESTRUCTIVE = { reset: resetDestructive, clean: cleanDestructive, push: pushDestructive };

// the destructive git subcommand in this shell command, or null. Arguments never leave this function.
function find(command) {
  for (const segment of segments(command)) {
    const run = git(segment);
    const check = run && DESTRUCTIVE[run.name];
    if (check && check(run.args)) return run.name;
  }
  return null;
}

function run(input) {
  if (!SHELLS.includes(input.tool_name)) return allow();
  const command = input.tool_input?.command;
  if (typeof command !== "string" || !/\bgit\b/i.test(command)) return allow();
  const found = find(command);
  if (!found) return allow();
  return deny(`git ${found} throws work away, so it was not run. When the user asked for exactly this, ask them to run it in a terminal themselves; do not find another form of the same command.`);
}

function main() {
  let raw = "";
  process.stdin.on("data", (chunk) => (raw += chunk));
  process.stdin.on("end", () => {
    let input = {};
    try {
      input = JSON.parse(raw || "{}");
    } catch {
      console.error("git-guard: unreadable hook input; command not checked");
      return;
    }
    try {
      run(input);
    } catch (error) {
      console.error(`git-guard: ${String(error?.message || error).split("\n")[0]}; command not checked`); // fail open, one line
    }
  });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) main();
