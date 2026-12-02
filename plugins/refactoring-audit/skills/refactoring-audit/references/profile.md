# Project profile

A profile tells later audits how this repository should be read: what kind of code it is, which checks matter most, what the scan must skip and which rules a refactor must keep. It lives in the repository at `.claude/refactoring-audit-profile.md`, or wherever the project instructions point to one.

The project instructions (`CLAUDE.md`, `AGENTS.md`) win over the profile. A profile holds judgment and method, **not measurements**: counts, sizes and line numbers go stale with the next commit. Write down *what* to measure, and measure it fresh in every audit. Results of earlier audits may stay as a dated history section for orientation (commit and date in the heading); they never go into a new report unmeasured.

Write or update a profile only after the user agrees.

## Template

```markdown
# refactoring-audit profile: <repository>

**Recognized by:** <files or folders that identify the repo, not its path>

**Type:** A (batch calculation) | B (long running, concurrent) | mixed: <type per subsystem>
<one or two sentences: what the code does, where data comes from and goes to>

**Read first:** <project documents the audit must read before scanning>

## Scan

    <interpreter> -I -S "${CLAUDE_PLUGIN_ROOT}/scripts/scan.py" "<repo>" --exclude <name> ...

- <name>: <why it is excluded: vendored copy, snapshots, generated code, analysis scripts>
- Interpreter: <path to the project's Python, and the Windows variant; any Python 3.8+ for repositories without Python code>
- <known false positives of the scan here, for example test modules it cannot recognize>

## Scope

<languages fully scanned and languages with K5 and K9 only, whose other checks are searched by hand; parts nothing covers (for example SQL or shell scripts) that must be named in the report; logic mirrored in another language whose parity tests belong to every refactor>

## Weighting

1. <check>: <why it matters most here>
2. <check>: <reason>
3. ...

<checks that matter less here, and why>

## Measure each audit

<commands or questions whose answers go into the report, for example the number of modules touching the shared state object>

## Structural hypotheses

<where the big levers probably are, to be confirmed or refuted against the current code>

## Rules for refactoring

<runtime contracts and project rules every refactor must keep: locking, single writers, packaging, release checks, parity tests, git rules>

## History (optional)

### Audit <date>, commit <hash>

<main findings and decisions, for orientation only; measure again before reporting>
```
