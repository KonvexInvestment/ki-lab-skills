# Review prompts

Each prompt is assembled from the sections below and sent to a fresh reviewer session, which has no memory of earlier rounds. Fill the `<placeholders>`, insert the shared sections where named, and keep the wording otherwise as it is. Every reviewer of the set gets the same prompt; only the access block differs. The prompts stay in English whatever language the plan is written in.

## Round 1

```text
You are reviewing an implementation plan before any code is written.

<insert: Access block of the reviewer>

Review the plan against the actual code and the project's instructions:
1. Facts: does every statement about the current code hold? Cite file:line for each one that does not.
2. Coverage: which files, call sites, data paths, platforms or states does the plan miss?
3. Rules: which project invariants or conventions do the steps violate or leave unaddressed?
4. Depth: does the work start from the rawest material available, and is every proof under "How we know it is right" independent of the authors and of any reviewer's opinion? Name a stronger proof where one exists.
5. Simplicity: is there a simpler design that reaches the same outcomes, and which parts of the plan could go without losing one?
6. Order and slicing: does any step depend on a later one, and does every slice leave the project working?
7. Tests: which behaviour changes lack a test that fails without the change?

<insert: Severity>

<insert: Answer format>

--- PLAN ---
<plan text>
```

## Follow-up (rounds 2 and 3)

```text
This is review round <N> of an implementation plan, a confirmation round.

<insert: Access block of the reviewer>

Findings from earlier rounds, from every reviewer, and how they were handled:
<table: round, #, reviewer, severity, finding with file:line in your own words, disposition, change in the plan>

Changes since the plan the previous round reviewed (unified diff):
<diff>

Check:
1. Is each accepted finding fixed correctly in the revised plan?
2. Does each rejection hold? Reopen one only with new evidence.
3. Did the changes in the diff introduce a new problem? Report P2 and P3 only when they stem from those changes.

<insert: Severity>

<insert: Answer format>

--- REVISED PLAN ---
<plan text>
```

Write the findings into the table without quoting file contents: Codex reads uncommitted files, and its findings would otherwise pass their contents on to Gemini and the provider behind it.

## Access block: Codex

Also for a same-model subagent.

```text
Work read-only: read files and run read-only commands; change nothing.

Project root: <absolute path>
Plan file: <absolute path> (text below)
Project instructions to check against: <absolute paths, for example CLAUDE.md, AGENTS.md>
```

## Access block: Gemini

```text
Work read-only; change nothing. The repository is exported at commit <short SHA> under quelle/. Read the code there and cite paths relative to the repository root.

Project instructions to check against: <paths under quelle/, for example quelle/CLAUDE.md>
Uncommitted, so the export shows them in their committed state or not at all: <paths from git status, or "none">. Mark the plan's statements about these files as unverified.
```

## Severity

```text
Severity, judged by the realistic scenario for the end user:
- P0: ships wrong results, loses data, opens a security hole, or cannot be built as planned.
- P1: a main outcome fails, or a required change is missing.
- P2: a real gap with a workaround or limited reach.
- P3: polish.
Additions beyond the plan's goal are scope ideas, not findings, unless the goal cannot be reached without them.
```

## Answer format

```text
Answer format:
- Verdict: one line, "sound", "sound with fixes" or "not sound".
- Findings: numbered; each with severity, file:line evidence, the problem, and the smallest change to the plan that fixes it.
- Scope ideas: optional, one line each.
Report only what changes the plan.
```
