---
description: Implement ready board tasks and merge PRs that pass independent review
argument-hint: "<board-url>"
---

Compact-orchestrator, run the `/implement-board` workflow for this board:

${1:-BOARD_URL_MISSING}

If the URL is missing or invalid, ask for it before taking action. Implement the next ready card using the sequential `software-engineer` implementation and independent PR review workflow. When a PR scores 5/5 on its current head and meets the repository's merge requirements, merge that reviewed revision. Confirm the merge before starting the next ready card on the same board. If the review workflow ends below 5/5, show the findings and ask me what to do.
