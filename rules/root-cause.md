## Commits that fix a failure (the root-cause commit check is on)
- Every commit that fixes a failure says `Cause:`, `Repro:`, `Before:` and `After:`, also when the global `commit-msg` hook does not ask. An approved stopgap says `Stopgap-Approved-By-User:` (short summary, nothing private), `Repro:` and `Remove-When:`. Write only what you ran and saw.
- The hook refused a commit that fixes no failure: say why with `Not-A-Fix:`. Never get around the hook with `--no-verify`, `git config` or a reworded message.
- Before a fix or stopgap is merged, a model other than the one that wrote the code reruns its `Repro:` and records the result in the PR: cause removed, symptom hidden, or approved stopgap. Symptom hidden or not rerun: do not merge.
