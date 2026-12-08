---
description: Implement ready board tasks and merge PRs that pass independent review
argument-hint: "<board-url>"
---

Compact-orchestrator, run the `/implement-board` workflow for this board:

${1:-BOARD_URL_MISSING}

If the URL is missing or invalid, ask for it before taking action. For each ready card, use a fresh `software-engineer` for implementation and a separate fresh `software-engineer` for independent PR review. Pass `thinking: "high"` to `spawnSubagent` for both workers.

When a PR scores 5/5 on its current head and meets the repository's merge requirements, merge that reviewed revision. Confirm the merge before starting the next ready card on the same board. If an independent review of the current head scores below 5/5, pause immediately, show the score and findings, and ask me what to do before starting corrections or another card.
