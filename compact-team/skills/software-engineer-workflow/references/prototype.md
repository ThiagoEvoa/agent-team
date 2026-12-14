# Prototype workflow

Use when the user wants a quick experiment to answer a concrete design question before committing to production behavior or structure. A prototype is a learning artifact, not a shortcut around an agreed implementation or its validation.

## Choose the question and artifact

State the question the prototype should answer. Identify whether it concerns behavior/state logic, an interface or visual direction, integration feasibility, performance, or another concrete uncertainty. Keep the experiment small enough that its result can change a decision.

Choose the lightest artifact that can answer it:

- For a logic or state question, prefer a tiny runnable script or standalone page that shows inputs, actions, and resulting state.
- For a UI question, use the project's actual UI stack and conventions, with a temporary route or isolated screen when appropriate. Make meaningful variants easy to compare.
- For an integration or performance question, use a minimal harness that exercises the relevant boundary under representative conditions.

If the question, target, or artifact would materially change the existing project, clarify the unresolved choice. If there is a reasonable low-impact default, state it and proceed within the request.

## Keep it disposable and safe

- Mark the artifact clearly as a prototype in its name or surrounding UI. Keep it close to the relevant code only when that makes the experiment easier to run; otherwise use the repository's existing scratch convention.
- Make it trivial to run using existing project tooling. Avoid new dependencies unless the experiment cannot answer the question without one.
- Keep state in memory by default. Never point experiments at production services, credentials, or customer data. If persistence is the question, use an explicitly isolated local fixture, emulator, or scratch resource and explain cleanup.
- Skip production polish, broad error handling, abstractions, and tests that do not help answer the question. Do not describe prototype results as production validation.
- Preserve existing work and follow the workflow's branch procedure before source-tree implementation edits. Do not change production code or configuration as an incidental part of the experiment.

## Capture the answer

Run the prototype and show the user how to reproduce the observation. Report the question, relevant setup, result, and decision it supports or fails to settle. Separate measured or observed behavior from interpretation.

When the user requested a saved artifact or it is needed to preserve a decision, retain it using the repository's existing convention (or a clearly named scratch/prototype location) and link it from the relevant task or handoff when authorized. Otherwise, do not turn a throwaway experiment into permanent product code. If a separate implementation follows, start it under the normal implementation workflow and carry forward the evidence and decision; do not silently promote the prototype itself.
