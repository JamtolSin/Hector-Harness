// Claude Code and Codex hook (PreToolUse): an accidental destructive git command in a shell tool is refused,
// so a mistyped flag cannot throw work away. Refused is uncommitted work, a stash or a branch being
// discarded with nothing in git to get it back; a ref that only moves (branch -f, -M, -C, checkout -B,
// switch -C, worktree add -B) stays allowed, because the reflog keeps the old commit. Only a direct
// `git ...` command is read: aliases, scripts, `sh -c`, variables, a command behind sudo and command
// substitution inside quotes are not seen, and a command it cannot parse is allowed after one stderr
// line. Inside double quotes, backticks and `case` patterns in `$(...)` can still be misread when they
// hold an odd quote or `)`. Arguments never reach the message. See README.md.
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

// The three readers below start just past the opening characters and throw when the end never comes.
// Bash "...": `text` is its value, with `$()` standing in for each command substitution.
function readDouble(command, i) {
  let text = "";
  while (i < command.length) {
    const c = command[i], next = command[i + 1];
    if (c === '"') return { text, end: i + 1 };
    if (c === "\\" && ['"', "\\", "$", "`", "\n"].includes(next)) { // before anything else a backslash is literal
      if (next !== "\n") text += next;
      i += 2; continue;
    }
    if (c === "$" && next === "(") { i = skipExpansion(command, i + 2); text += "$()"; continue; }
    text += c;
    i += 1;
  }
  throw new Error("unterminated quote");
}
// Bash $'...': escapes are kept as written, only `\'` matters here
function readAnsi(command, i) {
  const start = i;
  while (i < command.length && command[i] !== "'") i += command[i] === "\\" ? 2 : 1;
  if (i >= command.length) throw new Error("unterminated quote");
  return { text: command.slice(start, i), end: i + 1 };
}
// Bash `$(...)`, `$((...))` or, with brace, `${...}`: the index just past it. What it runs is not checked.
function skipExpansion(command, i, brace = false) {
  const commands = !brace && command[i] !== "("; // in arithmetic `<<` is a shift and `#` no comment
  let depth = 1, wordAt = i;
  while (i < command.length) {
    const c = command[i], next = command[i + 1];
    if (c === "\\") { i += 2; continue; }
    if (c === '"') { i = readDouble(command, i + 1).end; continue; }
    if (c === "'") {
      const close = command.indexOf("'", i + 1);
      if (close < 0) break;
      i = close + 1; continue;
    }
    if (c === "$" && next === "'") { i = readAnsi(command, i + 2).end; continue; }
    if (c === "$" && (next === "(" || next === "{")) { i = skipExpansion(command, i + 2, next === "{"); continue; }
    if (commands && c === "#" && i === wordAt) {
      const nl = command.indexOf("\n", i);
      if (nl < 0) break;
      i = nl; continue;
    }
    if (commands && command.startsWith("<<<", i)) { i += 3; continue; }
    if (commands && c === "<" && next === "<") { wordAt = i = skipHeredoc(command, i + 2); continue; }
    if (!brace && c === "(") depth += 1;
    if (c === (brace ? "}" : ")") && --depth === 0) return i + 1;
    i += 1;
    if (/[\s;&|()<>]/.test(c)) wordAt = i;
  }
  throw new Error("unterminated expansion");
}

// One shell command into words per simple command, quote-aware, heredoc bodies dropped.
// PowerShell has no backslash escape, `$'...'` or heredoc in `$(...)`: there a quote ends at the next same one.
function segments(command, bash) {
  const out = [];
  let words = [], word = null, quoted = false;
  const endWord = () => { if (word !== null) words.push(word); word = null; quoted = false; };
  const end = () => { endWord(); if (words.length) out.push(words); words = []; };
  let i = 0;
  while (i < command.length) {
    const c = command[i];
    if (bash && (c === '"' || (c === "$" && command[i + 1] === "'"))) {
      const { text, end } = c === '"' ? readDouble(command, i + 1) : readAnsi(command, i + 2);
      word = (word ?? "") + text;
      quoted = true;
      i = end;
      continue;
    }
    if (c === "'" || c === '"') {
      const close = command.indexOf(c, i + 1);
      if (close < 0) throw new Error("unterminated quote");
      word = (word ?? "") + command.slice(i + 1, close);
      quoted = true;
      i = close + 1;
      continue;
    }
    if (c === "\\") {
      if (command[i + 1] === "\n" || (command[i + 1] === "\r" && command[i + 2] === "\n")) { i += command[i + 1] === "\n" ? 2 : 3; continue; } // line continuation: adds nothing
      word = (word ?? "") + (command[i + 1] ?? "");
      quoted = true;
      i += 2; continue;
    }
    if (c === "#" && word === null) { // an unquoted # at the start of a word comments out the rest of the line
      const nl = command.indexOf("\n", i);
      i = nl < 0 ? command.length : nl; // the newline itself still ends this simple command
      continue;
    }
    if (c === "<" && command[i + 1] === "<" && command[i + 2] === "<") { end(); i += 3; continue; } // here-string: ends this command
    if (c === "<" && command[i + 1] === "<") {
      i = skipHeredoc(command, i + 2);
      end(); // what follows the body is another command, not more words of this one
      continue;
    }
    if (SEPARATORS.has(c)) {
      // an unquoted all-digit word or `*` glued to < or > is a file descriptor (`2>`, PowerShell `*>`), not an argument
      if ((c === "<" || c === ">") && word !== null && !quoted && (/^\d+$/.test(word) || word === "*")) word = null;
      end(); i += 1; continue; // a redirection ends the words it is glued to
    }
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
    delimiter = delimiter.replaceAll("\\", ""); // <<\EOF ends at EOF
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

// git takes an unambiguous prefix of a long option (`--har` for `--hard`): a word of 5 or more
// characters that prefixes the full option counts, `=value` ignored.
function longOpt(word, full) {
  const name = word.split("=")[0];
  return name.length >= 5 && full.startsWith(name);
}

// The words after a subcommand, read once here instead of per subcommand: short flags (clusters
// included), long options (abbreviations count, canonical name kept) and the operands left over.
// A value-taking option eats its value, attached or separate, so the value is never read as a
// flag; an unknown long option is not an operand; `--` ends the options and what follows is `after`.
// spec: { withValue: Set of short letters, long: [[full name, takesValue], ...] }
function readArgs(args, spec) {
  const flags = new Set(), longs = new Set(), operands = [], after = [];
  let dashed = false;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (dashed) { after.push(word); continue; }
    if (word === "--") { dashed = true; continue; }
    if (word.startsWith("--")) {
      const hit = spec.long.find(([name]) => longOpt(word, name));
      if (hit) {
        longs.add(hit[0]);
        if (hit[1] && !word.includes("=")) i += 1;
      }
      continue;
    }
    const short = cluster(word, spec.withValue);
    if (!short) { operands.push(word); continue; }
    if (short.next) i += 1;
    for (const flag of short.flags) flags.add(flag);
  }
  return { flags, longs, operands, after };
}

const RESET = { withValue: new Set(), long: [["--hard", false], ["--merge", false]] };
function resetDestructive(args) {
  const { longs } = readArgs(args, RESET);
  return longs.has("--hard") || longs.has("--merge"); // --merge erases staged edits too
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

const CHECKOUT = { withValue: new Set(["b", "B"]), long: [["--force", false], ["--patch", false], ["--ours", false], ["--theirs", false], ["--orphan", true], ["--conflict", true], ["--pathspec-from-file", true]] };
// an operand that is plainly a path, not a branch name: git forbids `*`, `?` and `[` in branch names
const plainlyPath = (word) => word === "." || word === ".." || word.startsWith("./") || word.startsWith("../") || word.startsWith(":") || word.endsWith("/") || /[*?[]/.test(word);
function checkoutDestructive(args) {
  const { flags, longs, operands, after } = readArgs(args, CHECKOUT);
  if (flags.has("p") || longs.has("--patch")) return false; // patch mode asks per hunk
  if (flags.has("f") || longs.has("--force")) return true;
  if (longs.has("--ours") || longs.has("--theirs")) return false; // merge conflict resolution, no -f
  if (longs.has("--pathspec-from-file")) return true;
  if (after.length) return true; // a path after `--`
  if (operands.length > 1) return true; // a branch and a path: the path's edits are discarded
  return operands.length === 1 && plainlyPath(operands[0]);
}

const RESTORE = { withValue: new Set(["s"]), long: [["--source", true], ["--staged", false], ["--worktree", false], ["--patch", false], ["--conflict", true], ["--pathspec-from-file", true]] };
function restoreDestructive(args) {
  const { flags, longs } = readArgs(args, RESTORE);
  if (flags.has("p") || longs.has("--patch")) return false;
  const staged = flags.has("S") || longs.has("--staged");
  const worktree = flags.has("W") || longs.has("--worktree");
  return !staged || worktree; // only a staged-only restore keeps the worktree edits
}

const SWITCH = { withValue: new Set(["c", "C"]), long: [["--force", false], ["--discard-changes", false], ["--create", true], ["--force-create", true], ["--orphan", true], ["--conflict", true]] };
function switchDestructive(args) {
  const { flags, longs } = readArgs(args, SWITCH);
  return flags.has("f") || longs.has("--force") || longs.has("--discard-changes");
}

function stashDestructive(args) {
  return args[0] === "clear" || args[0] === "drop";
}

const BRANCH = { withValue: new Set(["u"]), long: [["--delete", false], ["--force", false], ["--set-upstream-to", true]] };
function branchDestructive(args) {
  const { flags, longs } = readArgs(args, BRANCH);
  if (flags.has("D")) return true;
  const del = flags.has("d") || longs.has("--delete");
  const force = flags.has("f") || longs.has("--force");
  return del && force; // -d alone and -f alone only move a ref: the reflog keeps the old commit
}

const WORKTREE = { withValue: new Set(), long: [["--force", false]] };
function worktreeDestructive(args) {
  if (args[0] !== "remove") return false; // `worktree add -f` only moves a ref
  const { flags, longs } = readArgs(args.slice(1), WORKTREE);
  return flags.has("f") || longs.has("--force");
}

const RM = { withValue: new Set(), long: [["--force", false], ["--cached", false], ["--dry-run", false]] };
function rmDestructive(args) {
  const { flags, longs } = readArgs(args, RM);
  const force = flags.has("f") || longs.has("--force");
  return force && !longs.has("--cached") && !flags.has("n") && !longs.has("--dry-run");
}

const DESTRUCTIVE = { reset: resetDestructive, clean: cleanDestructive, push: pushDestructive, checkout: checkoutDestructive, restore: restoreDestructive, switch: switchDestructive, stash: stashDestructive, branch: branchDestructive, worktree: worktreeDestructive, rm: rmDestructive };

// the destructive git subcommand in this shell command, or null. Arguments never leave this function.
function find(command, bash) {
  for (const segment of segments(command, bash)) {
    const run = git(segment);
    if (run && (run.args[0] === "--help" || run.args[0] === "-h")) continue; // git only prints help, runs nothing
    const check = run && DESTRUCTIVE[run.name];
    if (check && check(run.args)) return run.name;
  }
  return null;
}

function run(input) {
  if (!SHELLS.includes(input.tool_name)) return allow();
  const command = input.tool_input?.command;
  if (typeof command !== "string" || !/\bgit\b/i.test(command)) return allow();
  const found = find(command, input.tool_name === "Bash");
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
