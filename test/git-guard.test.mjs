// Run: node --test
// Drives hooks/git-guard.mjs as Claude Code and Codex do: JSON on stdin, JSON on stdout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const hook = fileURLToPath(new URL("../hooks/git-guard.mjs", import.meta.url));

const call = (input) => {
  const result = spawnSync(process.execPath, [hook], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    encoding: "utf8",
  });
  return { status: result.status, out: result.stdout.trim(), err: result.stderr.trim() };
};
const event = (command, tool = "Bash") => ({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: { command } });

const allow = (command, tool) => {
  const result = call(event(command, tool));
  assert.equal(result.status, 0, result.err);
  assert.equal(result.out, "", command);
  assert.equal(result.err, "", command); // a command that was never parsed is allowed too, with a stderr line
};
const refused = (command, tool) => {
  const result = call(event(command, tool));
  assert.equal(result.status, 0, result.err);
  const output = JSON.parse(result.out).hookSpecificOutput;
  assert.equal(output.permissionDecision, "deny", command);
  return output.permissionDecisionReason;
};

test("an accidental destructive git command is refused", () => {
  for (const command of [
    'git -C "a b" reset --hard',
    'git reset "--hard"',
    "git clean -xdf",
    "git clean -f -e -n",
    "git push -uf",
    'git push origin "+main"',
    "git push origin -- +main",
    "git push --force-with-lease=x",
    "git push --mirror",
    "git clean -nfd && git clean -fd",
    "git push origin main --force",
    "git -c user.name=x push -f origin main",
    "git reset --hard>/dev/null",
    "git clean -xdf 2>/dev/null",
    "git push -uf | cat",
    "git clean -fenode_modules",
    "git push -o ci.skip -f origin main",
    "FOO=1 git reset --hard",
    "git clean -fd bin",
    "git clean -f bin",
    "git checkout -- .",
    "git checkout .",
    "git checkout -qf main",
    "git checkout HEAD -- file",
    "git checkout HEAD file",
    "git checkout dir/",
    "git checkout --pathspec-from-file=paths",
    "git restore .",
    "git restore file",
    "git restore -SW .",
    "git restore --staged --worktree .",
    "git switch -f main",
    "git switch --discard main",
    "git switch --discard-changes main",
    "git stash drop",
    "git stash drop stash@{0}",
    "git stash clear",
    "git branch -D x",
    "git branch -df topic",
    "git branch --delete --force topic",
    "git worktree remove w -f",
    "git worktree remove --force w",
    "git rm -f file",
    "git rm -rf dir",
    "git reset --merge",
    "git reset --har",
    "git status # don't\ngit reset --hard",
    "git reset \\\n --hard",
    "git checkout HEAD feature2>/dev/null",
    "git checkout HEAD 2 >/dev/null",
    "git checkout issue#12 .",
    'git checkout "#1" .',
    "git checkout '*.js'",
    "git checkout '*'",
    "cat <<< 'ok'\ngit reset --hard",
  ]) assert.ok(refused(command).length > 0, command);
});

test("a dry run, a soft reset and a quoted command stay allowed", () => {
  for (const command of [
    "git clean -nfd",
    "git push -nf",
    "git push --dry-run --force",
    "git reset --soft HEAD~1",
    "git clean -- -f",
    'git commit -m "x; git reset --hard"',
    "git push --delete origin old-branch",
    "git status && git log --oneline -3",
    "git clean -n",
    "git clean -e node_modules -n",
    "git push -oci.skip origin main",
    "git push -o -f origin main",
    "git clean foofoo",
    "git clean -n bin",
    "git push myfork",
    "git push origin feature",
    "git checkout main",
    "git checkout main --",
    "git checkout -b new origin/main",
    "git checkout -bfeature main",
    "git checkout --conflict merge main",
    "git checkout --track origin/x",
    "git checkout -p -- file",
    "git checkout --ours file",
    "git checkout --ours -- file",
    "git checkout -",
    "git switch main",
    "git switch -c feature main",
    "git switch -",
    "git restore --staged .",
    "git restore -S --source HEAD file",
    "git restore -p .",
    "git stash",
    "git stash push -m drop",
    "git stash pop",
    "git stash list",
    "git branch -d topic",
    "git branch --list '*fix*'",
    "git branch -f topic HEAD~1",
    "git branch -M main",
    "git worktree add -f w main",
    "git worktree remove w",
    "git rm file",
    "git rm --cached file",
    "git rm -f --cached file",
    "git rm -rn dir",
    "git reset --keep",
    "git reset --mixed",
    "git reset HEAD file",
    "git checkout main 2>/dev/null",
    "git checkout main 1>/dev/null 2>&1",
    "git checkout main # back to main",
    "git checkout main \\\n  && ls",
    "git restore --help",
    "git restore -h",
    "git checkout feature2>/dev/null",
    "git checkout 2 >/dev/null",
    "git checkout issue#12",
    'git checkout "#1"',
    "cat <<< 'git reset --hard'",
  ]) allow(command);
});

test("only a direct git command is read, with env assignments in front", () => {
  allow("echo git reset --hard");
  allow("sudo git reset --hard");
  allow('sh -c "git push -uf"');
  allow("git log --grep 'git reset --hard'");
});

test("the reason names the command but never its arguments", () => {
  const reason = refused("git push https://user:secret@host/x.git -f");
  assert.match(reason, /^git push /);
  for (const leak of ["secret", "http", "x.git", "user:"]) assert.equal(reason.includes(leak), false, leak);
  const path = refused('git -C "/home/me/private" reset --hard');
  assert.equal(path.includes("/home/me"), false);
  assert.match(path, /^git reset /);
});

test("a heredoc body is dropped and the command after it still counts", () => {
  allow("cat <<'EOF' > notes.md\ngit reset --hard\ngit clean -fd\nEOF");
  allow('cat > notes.md <<"EOF"\ngit push -uf\nEOF\ngit status');
  refused("cat <<EOF > notes.md\ntext\nEOF\ngit reset --hard");
  refused("cat <<'EOF'\ntext\nEOF\ngit clean -fd");
});

test("bash quotes end where bash ends them, so the command after them still counts", () => {
  for (const command of [
    String.raw`echo "a\"b"; git reset --hard`,
    String.raw`echo "a\"b\"c"; git reset --hard`,
    String.raw`echo "\\"; git reset --hard`,
    String.raw`echo "\$(foo"; git reset --hard`,
    String.raw`echo $'can\'t'; git reset --hard`,
    "git reset $'--hard'",
    'git reset "--ha\\\nrd"',
    String.raw`echo "$(printf '%s' \))"; git reset --hard`,
    'echo "$((1 << 8))"; git reset --hard',
    'echo "$(cat <<\\EOF\nok\nEOF\n)"; git reset --hard',
    'echo "$(printf %s ${name#(})"; git reset --hard',
    'echo "$(wc -c <<< text)"; git reset --hard',
    'echo "$(echo a\\ #)"; git reset --hard',
    'echo "$( ((mask = 1 << 3)); echo $mask )"; git reset --hard',
    'echo "$(git status --short \\\n# don\'t list ignored files\n)"; git reset --hard',
    'echo "$(cat <<E\'OF\'\nhello\nEOF\n)"; git reset --hard',
    'echo "$(cat <<A <<B\nhello\nA\ndon\'t\nB\n)"; git reset --hard',
  ]) refused(command);
  for (const command of [
    String.raw`git commit -m "size 5\" screen"`,
    'git commit -m "$(cat <<\'EOF\'\n5\\" screen\nEOF\n)"',
    'git commit -m "$(cat <<\'EOF\'\ndon\'t; git reset --hard\nEOF\n)"',
    "git clean -f $'-n'",
  ]) allow(command);
  refused(String.raw`git -C "C:\a\" reset --hard`, "PowerShell"); // no escape there
});

test("the guard reads PowerShell commands too and ignores other tools", () => {
  refused("git push --force", "PowerShell");
  allow("git checkout main *> $null", "PowerShell");
  const result = call({ hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: "a.sh", content: "git reset --hard" } });
  assert.equal(result.out, "", "a file's content is not a command");
});

test("malformed input fails open with one stderr line", () => {
  for (const input of ["not json", "", JSON.stringify({ tool_name: "Bash", tool_input: { command: 'git reset --hard "x' } })]) {
    const result = call(input);
    assert.equal(result.status, 0, input);
    assert.equal(result.out, "", input);
    assert.equal(result.err.split("\n").length, 1, input);
  }
});
