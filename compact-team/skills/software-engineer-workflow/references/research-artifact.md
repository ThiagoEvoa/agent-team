# Research artifact mode

Use when the user asks for technical research to be saved in the repository, or when a reusable findings note is an agreed deliverable. For a conversational answer that does not need to be retained, answer directly without creating a file.

## Investigate

- Define the question and relevant version, environment, or date scope. Inspect the repository's current implementation and conventions when they bear on the answer.
- Prefer sources that own the facts: official documentation, specifications, source code, release notes, or first-party APIs. Use secondary sources to find leads, not as the sole support for important technical claims.
- Check the version actually used by the project. Verify facts that may have changed against current sources and record when the research was checked.
- Distinguish observed repository facts, externally documented facts, inference, and recommendation. Include limitations and unresolved questions rather than filling gaps with guesses.

## Write the note

Follow the repository's existing research/documentation location and format. If none exists and a durable note is appropriate, propose or use a scoped path such as `docs/research/<topic>.md`, creating it only for this deliverable.

Keep the note focused and reviewable. Include:

1. The question, scope, and checked date/version.
2. A short summary of the findings.
3. Evidence and implications relevant to the question.
4. Inline links beside sourced claims, plus a concise source list if useful.
5. Unknowns, caveats, and the next decision or action, if any.

Paraphrase sources; quote only short passages when exact wording matters. Do not copy documentation wholesale. Keep credentials, private data, and unrelated research out of the artifact.

## Handoff

Link the saved note and summarize the decision-relevant result. State which sources and project versions were checked, what remains uncertain, and whether the note is a recommendation or an approved project decision. Creating a research note does not authorize implementation, dependency changes, issue/board updates, publication, or external messages.
