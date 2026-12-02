---
name: functional-core
description: Audit and refactor Python or Rust code toward a pure functional core with a thin shell for files, databases, network and clocks. Finds I/O inside calculations, swallowed errors, money as floating point, god functions, clocks and randomness in results, shared mutable state, open data structures and duplicated logic, ranks them by risk to correctness and testability, and refactors only on request, one small verified step at a time. Use for "functional core", "audit side effects", "where is my code hard to test", "refactoring plan", "extract pure logic", "make this testable", "fp audit".
---

# Functional core

Two modes:

- **Audit** (default): read only. A ranked report of findings with file:line and a recipe for each.
- **Refactor**: only when the user explicitly asks to change code. An audit is never permission to change code.

The target shape is a **functional core** (deterministic logic that takes values and returns values) inside an **imperative shell** (the thin layer that reads files, talks to databases, brokers and networks, reads clocks, logs and renders). The principles come from *Functional Programming in Scala* (Chiusano, Bjarnason), cited by chapter and translated to what pays off in Python and Rust.

Speak to the user in their language. The user's own instructions (CLAUDE.md, AGENTS.md, memory) and the project profile override every default below.

## 1. Orient

1. Read the project's instructions (`CLAUDE.md`, `AGENTS.md`, contributing notes): interpreter, test commands, protected directories, git rules. They are the truth about the current architecture and win over everything here.
2. Look for a **project profile** at `.claude/functional-core-profile.md`, or wherever the project instructions point to one. It sets weighting, extra excludes, interpreter, scope and structural hypotheses ([profile format](references/profile.md)). When the profile and the project instructions disagree, the instructions win; suggest updating the profile.
3. Without a profile, classify each subsystem:
   - **Type A, batch calculation, correctness critical** (reports, tax, pricing, backtests: input in, result out, run ends). Priorities: determinism, exact number types, result as a value, decomposition, golden master testability.
   - **Type B, long running, concurrent** (workers, threads, async tasks, servers, live data, GUIs). Priorities: effect boundaries, shared mutable state, explicit lifecycle and state transitions, visible errors.
   - Mixed repositories: classify per subsystem.
4. **Measure fresh every time.** Never carry counts, sizes or line numbers over from an earlier audit or from the profile. Measure at the current commit and name it in the report.

Done when you know the interpreter, the test command, the repo type per subsystem and the extra excludes.

## 2. Scan

Run the scan with the project's Python interpreter when it has one, otherwise `python3` (on Windows `python` or `py -3`). The script needs Python 3.8 or newer and the standard library only; it never imports or runs project code, so it also scans Rust repositories.

```bash
python3 "${CLAUDE_PLUGIN_ROOT}/scripts/scan.py" "<repo-path>" [--exclude NAME ...] [--lang python|rust]
```

- Inside a git repository it scans the files git does not ignore; `--all-files` walks everything. Environments, builds, caches, `tmp/` and test directories are always skipped; Rust `#[cfg(test)]` modules, comments and literals do not count.
- `--exclude` takes directory names or globs, not paths. Before trusting the numbers, check for copies of the project's own code (release checkouts, vendored upstream copies, snapshots, bundled scripts): they inflate every count. K9 flags identical functions under the same file name in different folders as a probable copy.
- Other options: `--min-lines` (K5 threshold, default 100), `--top`, `--examples`, `--dup-min` (K9 minimum body lines, default 5).
- The scan is complete only with exit 0 and the last line `scan complete: K1 to K9`. Exit 2 means no Python or Rust files after the excludes.

The output lists **candidates, not findings**. Before reporting, verify each category with samples in the code against the notes in [the check catalog](references/checks.md). For languages the scan names under "Not scanned", say so in the report instead of skipping them silently.

## 3. Rank

Order by the profile's weighting or the repo type. The yardstick is always: *which finding endangers correctness or testability most?* Never: *what is least functional?* Stylistic purity without a concrete risk is not a finding.

## 4. Report

Header: repository, commit (`git rev-parse --short HEAD`), files scanned (git or all), languages scanned and not scanned, extra excludes.

Per finding:

```
### <short title>
- Where: <file:line> (representative places, not all)
- What: <one concrete sentence>
- Principle: <which principle is violated and why that hurts here>
- Risk: <a concrete failure scenario>
- Recipe: <link into references/recipes.md>
```

End with the **top 3**: where to start, argued by leverage and by how small the first verified step is.

When the repository has no profile yet, offer to write one from this audit (type, interpreter, excludes, weighting, what to measure next time). Write it only after the user agrees; it is a file in their repository.

## 5. Refactor, only on explicit request

Follow [the refactor workflow](references/refactor.md). In short:

- **R0 first.** Before touching calculation logic, a golden master or characterization test must pin the current behavior.
- **One recipe per pass**, closed by the verification the recipe names, before the next one starts. Never several recipes in one go, never a big bang rewrite.
- Preserve observable behavior unless the user explicitly asks for a change; keep a confirmed bug fix separate from the structural move.
- Commits, branches and pushes follow the project's rules and the user's approvals.

## Anti-dogma

These limits are part of the skill, not up for negotiation:

- **No monad or type class machinery in Python.** Functor, applicative and IO monad (parts 3 and 4 of the book) need Scala's type system. Allowed is the lightweight version: a small `Result` (frozen dataclass with ok or error), `Optional` handled explicitly, generators for laziness. In Rust, `Result`, `Option` and enums already are that toolkit.
- **No immutability for its own sake.** Local lists, arrays, DataFrames, `Vec`s and builders inside one function stay mutable as long as nothing escapes (chapter 14). Numerical code needs no persistent data structures.
- **No big bang rewrites.** Always the smallest verifiable step. An audit whose advice is "rewrite everything" has failed.
- **No purity without benefit.** A finding needs a concrete failure scenario or a testability gain.
- **No automatic mass replacements** (for example float to Decimal by search and replace). Number type migrations go path by path with a golden master comparison (recipe R3).

## References

- [references/checks.md](references/checks.md): the checks K1 to K9 with Python and Rust patterns and false positive notes
- [references/recipes.md](references/recipes.md): recipes R0 to R7, each with its verification
- [references/refactor.md](references/refactor.md): the refactor workflow (preservation target, seam, extraction, reconnecting effects, validation, report)
- [references/pure-core.md](references/pure-core.md): what belongs in the core and how to test it
- [references/state-and-effects.md](references/state-and-effects.md): shared state, concurrency and effect boundaries
- [references/profile.md](references/profile.md): format of the project profile
