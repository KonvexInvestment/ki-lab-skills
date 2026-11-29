# Plan and review log templates

Write both files in the user's language. Keep the section order; mark an empty section "none".

## Plan

```markdown
# Plan: <title>

Date: YYYY-MM-DD · Status: draft | in review (round N) | unreviewed | approved

## Core
At most ten lines: the goal in one sentence, the decisions that shape the build, the
independent proofs, and the slices, one line each.

## Deepened task
<the rewritten task from the deepen step>

## Deepening
1. What a top professional would add: <depth items; scope items with the user's decision>
2. Rawest material: <primary sources the work starts from>
3. Methods and tools: <runnable scripts, queries, test techniques, reference data>
4. Independent proof: <summary; details under "How we know it is right">

## Goal and non-goals

## Decisions
| Decision | Choice | Decided by (user or assumption) | Why |
|---|---|---|---|

## Assumptions

## Current state
Facts about the code and data today, each with file:line or command output.

## Steps
Ordered. Each step names the files it touches, the change, and its completion criterion.
Describe the change by its decisions and interfaces; code-level detail belongs to the build
unless it is itself a decision. Group the steps into deliverable slices (for example pull requests) when the work is larger
than one, and say what still works after each slice.

## Project rules touched
The invariants and conventions from the project's instructions that these steps touch, and
how each one is kept.

## Tests and checks
New and changed tests, plus the existing suites that must stay green.

## How we know it is right
| Outcome | Independent proof | Source | Pass condition or expected value | When it runs |
|---|---|---|---|---|

## Risks

## Blockers and residual risks after review
P0 or P1 findings still open after the last round first, as blockers; then unresolved P2 and P3.

## Open points
```

## Review log

```markdown
# Review log: <title>

Plan: <path> · Reviewer set: <Codex, Gemini or both, each with model and effort>

## Round N, YYYY-MM-DD
Reviewers: <who reviewed this round; a failed reviewer with its error; "same-model subagent" where one stood in>
Verdict: <one line per reviewer>
Notes from the run: <Gemini's web searches or other MCP services from its header, or "none">

| # | Reviewer | Severity | Finding (file:line) | Disposition | Change in the plan |
|---|---|---|---|---|---|

Scope ideas: <the reviewers' scope ideas and what happened to them, or "none">
```
