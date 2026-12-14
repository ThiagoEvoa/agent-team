# Merge-conflict guidance

Use when asked to resolve conflicts in an existing merge, rebase, or cherry-pick, or when such an operation blocks the assigned task. This reference guides local conflict resolution; it does not authorize publishing, force-pushing, changing branches, or discarding work.

## Establish the operation and intent

1. Inspect `git status`, the current branch and revision, the in-progress operation, and the complete unmerged-path list before editing. Identify the base/current side and incoming side from Git's operation state and history; do not infer their meaning from `ours`/`theirs` labels alone.
2. Read each conflicting hunk in context, the surrounding implementation, relevant commits on both sides, and tests or acceptance criteria. Understand what each side intended, including non-conflicting edits that interact with the conflict.
3. Keep unrelated user changes intact. Do not reset, clean, switch branches, abort the operation, skip a commit, or take an entire side wholesale as a conflict-resolution shortcut.

If the operation or target branch is unclear, stop before mutation and report what is ambiguous. If both sides encode incompatible product or domain rules, gather available evidence and ask for the unresolved decision while continuing independent conflict analysis.

## Resolve deliberately

- Resolve each file according to the behavior and invariants intended by both histories, not just syntax or conflict-marker removal. Preserve compatible changes from each side; explain any intentional choice that drops or changes behavior.
- Edit only the necessary conflict regions and directly related code. Do not hide unrelated changes in the resolution.
- Inspect the resulting diff and search the affected files for remaining conflict markers. Review the operation state again to ensure no path or staged change was overlooked.
- Run focused checks for the affected behavior and broader required checks when the changed contracts warrant them. Report unavailable checks and pre-existing failures accurately.

## Finish or hand back

Continue the existing merge, rebase, or cherry-pick only when completing that operation is within the user's task and the resolution has been checked. Use the operation's appropriate continuation command; never use `--abort`, `--skip`, or force-push as a routine resolution step. If the user asked only for conflict analysis or a patch, leave the operation in its actual observed state and report the exact remaining step.

Before reporting completion, verify the operation's resulting branch/revision and worktree state. Summarize the resolved files, important semantic choices, checks and results, and any remaining conflicts or required continuation. A successful local resolution does not establish that the branch was pushed or merged remotely.
