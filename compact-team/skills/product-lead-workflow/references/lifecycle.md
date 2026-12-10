# Lifecycle evidence and reporting

Use when assessing progress, readiness, blockers, completion, or reporting actual work state.

Map these meanings to the project's real workflow; do not impose these literal labels:

| State | Evidence |
|---|---|
| Backlog | Candidate work captured with enough context to refine |
| Ready | Required decisions/criteria clear and blocking dependencies resolved |
| In progress | Execution has actually started |
| In review | Concrete deliverable exists and awaits the required review |
| Blocked | Specific external dependency or unresolved decision prevents progress |
| Done | Project completion conditions, acceptance evidence, and required review satisfied |

Do not infer progress from the existence of a plan or implementation claims alone. For orchestrated PR delivery, mark a task Done only after the PR merge is confirmed and the required review and repository checks have passed. Record concise blocker reasons and next actions. Change status or close an issue only when authorized and consistent with the observed lifecycle; issue closure and board Done are separate operations.

For reports count by actual state, list blockers and relevant recent completions, identify retrieval limits, and distinguish proposed changes from applied changes. Include item links/IDs and unresolved partial writes; do not claim synchronization without verification. Use [GitHub Projects](github-projects.md) only when reading or writing a live board.
