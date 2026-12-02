---
name: refactoring-audit
description: Audit and refactor code toward a pure functional core with a thin shell for files, databases, network and clocks, in Python, Rust, TypeScript, JavaScript, Go, Java, Kotlin, C#, Swift, C, C++, Scala, Dart or PHP. Finds I/O inside calculations, swallowed errors, money as floating point, god functions, clocks and randomness in results, shared mutable state, open data structures and duplicated logic, ranks them by risk to correctness and testability, and refactors only on request, one small verified step at a time. Use for "refactoring audit", "functional core", "audit side effects", "where is my code hard to test", "refactoring plan", "extract pure logic", "make this testable", "fp audit".
---

# Refactoring audit

Two modes:

- **Audit** (default): read only. A ranked report of findings with file:line and a recipe for each.
- **Refactor**: only when the user explicitly asks to change code. An audit is never permission to change code.

The target shape is a **functional core** (deterministic logic that takes values and returns values) inside an **imperative shell** (the thin layer that reads files, talks to databases, brokers and networks, reads clocks, logs and renders). The principles come from *Functional Programming in Scala* (Chiusano, Bjarnason), cited by chapter and translated to what pays off in everyday languages without Scala's type system.

Speak to the user in their language. The user's own instructions (CLAUDE.md, AGENTS.md, memory) and the project profile override every default below.

## 1. Orient

1. Read the project's instructions (`CLAUDE.md`, `AGENTS.md`, contributing notes): interpreter, test commands, protected directories, git rules. They are the truth about the current architecture and win over everything here.
2. Look for a **project profile** at `.claude/refactoring-audit-profile.md`, or wherever the project instructions point to one. It sets weighting, extra excludes, interpreter, scope and structural hypotheses ([profile format](references/profile.md)). When the profile and the project instructions disagree, the instructions win; suggest updating the profile.
3. Without a profile, classify each subsystem by the priorities it needs, not by how the program runs:
   - **Type A, calculation, correctness critical** (reports, tax, pricing, backtests, and pure libraries inside a larger program: values in, result out). Priorities: determinism, exact number types, result as a value, decomposition, golden master testability.
   - **Type B, long running, concurrent** (workers, threads, async tasks, servers, live data, GUIs). Priorities: effect boundaries, shared mutable state, explicit lifecycle and state transitions, visible errors.
   - Mixed repositories: classify per subsystem. A pure calculation library inside a long running GUI is Type A; the GUI around it is Type B.
4. **Measure fresh every time.** Never carry counts, sizes or line numbers over from an earlier audit or from the profile. Measure at the current commit and name it in the report.

Done when you know the test command, the repo type per subsystem, the extra excludes and, for Python projects, the interpreter.

## 2. Scan

The script needs Python 3.8 or newer and the standard library only, so it also scans repositories without any Python code. For Python projects prefer the project's own interpreter, so newer syntax parses; otherwise `python3` (on Windows `python` or `py -3`). Always start it with `-I -S`: then no site customization of that environment runs either, and the scan executes no project code at all. Git runs without optional locks, so the scan never writes to the repository.

```bash
python3 -I -S "${CLAUDE_PLUGIN_ROOT}/scripts/scan.py" "<repo-path>" [--exclude NAME ...] [--lang LANG]
```

- **Languages.** All checks K1 to K9 are counted for Python, Rust, TypeScript and JavaScript. For Go, Java, Kotlin, C#, Swift, C and C++, Scala, Dart and PHP the scan measures function lengths (K5) and identical functions (K9); the header marks them `K5 and K9 only`, and each other check says `Not counted`. Search those checks by hand with the patterns for the language in [the check catalog](references/checks.md), and say in the report which counts are manual. `--lang` restricts the scan to one language (`python`, `rust`, `typescript`, `javascript`, `go`, `java`, `kotlin`, `csharp`, `swift`, `c-cpp`, `scala`, `dart`, `php`).
- Inside a git work tree it scans the files git does not ignore, tracked and untracked; `--all-files` walks everything. Environments, builds, dependencies (`node_modules`, `vendor`), caches, `tmp/` and test directories are always skipped. Outside Python, comments and the contents of string literals do not count (in TypeScript and JavaScript also regex literals and template text, but code inside `${…}` does; in Rust also `use` statements and `#[cfg(test)]` modules, inline or in their own file).
- `--exclude` takes directory names, file names, globs or paths relative to the root. Before trusting the numbers, check for copies of the project's own code (release checkouts, vendored upstream copies, snapshots, bundled scripts): they inflate every count. K9 flags identical functions under the same file name in different folders as a probable copy.
- The header names the commit (and any changed or untracked files the counts include), the languages not scanned (`none` when there are none) and the declared dependencies from `Cargo.toml`, `requirements*.txt`, `package.json`, `go.mod` and `composer.json`. Use the dependency line to find I/O libraries the patterns do not know (broker APIs, SDKs, domain clients) and search for them by hand.
- Entry points (`main.rs`, `main.go`, `main.ts`, `src/bin/`, `cmd/`, `build.rs`, `__main__.py`, `cli.*`, `server.*`, `app.py`, `manage.py`, `Program.cs`, `index.php`) are tagged `[entry point]`: I/O and printing belong there.
- Each pattern shows a few examples and, when there are more hits, a `by file` line. To dismiss a whole category (for example "all `unwrap()` hits are in one CLI"), rerun with `--examples 1000`.
- Other options: `--min-lines` (K5 threshold, default 100), `--top`, `--dup-min` (K9 minimum body lines, default 5), `--list-functions` (every function the scan found, tab separated: language, file, start line, length, name; useful when a length looks wrong).
- The scan is complete only with exit 0 and the last line `scan complete: K1 to K9`. Exit 1 is a usage error, exit 2 means no supported source files after the excludes, exit 3 means git could not list the files (report it; `--all-files` walks the folder instead, including ignored files).

The output lists **candidates, not findings**. Before reporting, verify each category with samples in the code against the notes in [the check catalog](references/checks.md). Zero hits for a pattern is not proof of absence: the patterns know common libraries only. For languages the scan names under "Not scanned", say so in the report instead of skipping them silently.

## 3. Rank

Order by the profile's weighting or the repo type. The yardstick is always: *which finding endangers correctness or testability most?* Never: *what is least functional?* Stylistic purity without a concrete risk is not a finding.

Across subsystems of different types: a defect that loses data or produces wrong results today comes before a risk of future regressions, whatever the type. Between findings of similar weight, the one with the smaller first verified step comes first.

## 4. Report

Header: repository, commit, files scanned (git or all), languages fully scanned, counted by hand and not scanned, extra excludes, and the type per subsystem.

Per finding:

```
### <short title>
- Where: <file:line> (representative places, not all)
- What: <one concrete sentence>
- Principle: <which principle is violated and why that hurts here>
- Risk: <a concrete failure scenario>
- Recipe: <number and title, for example "R4, result type instead of swallowed errors">
```

End with the **top 3**: where to start, argued by leverage and by how small the first verified step is. Then list **checked and dismissed** candidates in one line each with the reason (for example "`unwrap()`: all in the CLI under `src/bin/`"), so the next audit does not repeat the work.

When the repository has no profile yet, offer to write one from this audit (type, interpreter, excludes, weighting, what to measure next time). Write it only after the user agrees; it is a file in their repository.

## 5. Refactor, only on explicit request

Follow [the refactor workflow](references/refactor.md). In short:

- **R0 first.** Before touching calculation logic, a golden master or characterization test must pin the current behavior. For a long running loop that talks to external services, the pin is a set of characterization tests of the block being extracted ([R8](references/recipes.md)).
- **One recipe per pass**, closed by the verification the recipe names, before the next one starts. Never several recipes in one go, never a big bang rewrite.
- Preserve observable behavior unless the user explicitly asks for a change; keep a confirmed bug fix separate from the structural move.
- Commits, branches and pushes follow the project's rules and the user's approvals.

## Anti-dogma

These limits are part of the skill, not up for negotiation:

- **No monad or type class machinery.** Functor, applicative and IO monad (parts 3 and 4 of the book) need Scala's type system. Allowed is the lightweight version the language already has: a small result type (a frozen dataclass with ok or error, a TypeScript union `{ ok: true, value } | { ok: false, error }`, a Kotlin `sealed class`, Swift's `Result`), optional values handled explicitly, generators or iterators for laziness. In Rust, `Result`, `Option` and enums already are that toolkit. Do not introduce a functional effect library (fp-ts, Effect, Arrow, Vavr and similar) unless the project already uses it.
- **No immutability for its own sake.** Local lists, arrays, maps, DataFrames, `Vec`s and builders inside one function stay mutable as long as nothing escapes (chapter 14). Numerical code needs no persistent data structures.
- **No big bang rewrites.** Always the smallest verifiable step. An audit whose advice is "rewrite everything" has failed.
- **No purity without benefit.** A finding needs a concrete failure scenario or a testability gain.
- **No automatic mass replacements** (for example float to Decimal by search and replace). Number type migrations go path by path with a golden master comparison (recipe R3).

## References

- [references/checks.md](references/checks.md): the checks K1 to K9 with patterns for every language above and false positive notes
- [references/recipes.md](references/recipes.md): recipes R0 to R8, each with its verification
- [references/refactor.md](references/refactor.md): the refactor workflow (preservation target, seam, extraction, reconnecting effects, validation, report)
- [references/pure-core.md](references/pure-core.md): what belongs in the core and how to test it
- [references/state-and-effects.md](references/state-and-effects.md): shared state, concurrency and effect boundaries
- [references/profile.md](references/profile.md): format of the project profile
