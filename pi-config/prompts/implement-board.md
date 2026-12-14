---
description: Implement ready board tasks and merge PRs that pass independent review
argument-hint: "<board-url>"
---

Compact-orchestrator, run the `/implement-board` workflow for this board:

${1:-BOARD_URL_MISSING}

If the URL is missing or invalid, ask for it before taking action. For each ready card, use a fresh `software-engineer` for implementation and a separate fresh `software-engineer` for independent PR review. Pass `thinking: "high"` to `startSubagent` for both workers. Monitor each returned run ID with `subagentWait` and `subagentStatus`; every worker dispatch is capped at 30 minutes.

Immediately after creating a PR, link it and its implementation branch to the existing task and verify both sides of the association. When a PR scores 5/5 on its current head and meets the repository's merge requirements, merge that reviewed revision. After the host confirms the merge, move the linked task to Done and verify the board status before starting the next ready card on the same board. Run up to three independent scored reviews per PR, with at most two correction assignments between them. If round 1 or 2 scores below 5/5, automatically dispatch a fresh correction engineer on the same branch and PR, then a fresh independent reviewer; do not ask for confirmation between rounds. Stop the review loop immediately at 5/5. If round 3 remains below 5/5, pause, report the score and remaining findings, and ask me what to do before any further correction or another card. Pause earlier only for cancellation, a concrete blocker, or a necessary out-of-scope decision.
