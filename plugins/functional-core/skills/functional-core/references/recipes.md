# Refactoring recipes R0 to R8

Each recipe is a small step that can be verified on its own. Rules:

1. **One recipe per pass.** Verify, then start the next.
2. **Verification is part of the recipe.** Without a passing check the step is not done: roll back or find the cause.
3. **R0 always comes first.** Before any change to calculation logic (R1 to R6, R8) the golden master must stand. Nondeterministic output does not block it: R0 normalizes known run time fields when comparing, R6 later removes them at the source, and the same normalized master proves that behavior stayed the same. A long running loop that talks to external services has no output to capture; there the pin is the characterization tests of R8, step 1.

The [refactor workflow](refactor.md) frames every recipe: preservation target first, smallest seam, report at the end.

---

## R0: Golden master

**When:** before every change to logic whose output must not change.

1. Fix representative inputs (a real data set or a demo fixture).
2. Capture the current output completely: report file, captured stdout, serialized result (Python `json.dumps(result, sort_keys=True)`, Rust `serde_json` or a snapshot tool such as `insta`, TypeScript a snapshot in Vitest or Jest, elsewhere the project's JSON library with sorted keys or a snapshot test library such as Verify for C#).
3. **Canonicalization:** list known run time fields (timestamps, paths, version strings, hash map order) and normalize them in the comparison. The list belongs to the master; it documents what R6 removes later.
4. Store it next to the tests (for example `tests/golden/<case>.json`) with a comparison test.

**Verify:** two runs without code changes produce byte identical normalized output. Only then is the master usable.

---

## R1: Extract a pure core

**When:** K1 or K5: calculation and I/O interleaved, or a god function.

Chapter 13, "factoring effects": inside every function with side effects there is a pure function. An impure function `A -> B` can always be split into a pure function `A -> D` that returns a *description* of the result and an interpreter `D -> B` that carries it out. Applied repeatedly, the effects move to the outer shell.

1. Pick one closed domain block inside the large function (one category, one instrument type, one worker cycle).
2. Turn every input of the block into a parameter and every result into a return value (tuple, frozen dataclass, struct), not a mutation of structures visible outside. When the block drives several effects, the core returns a small ordered description of them (what to write, send, log); the shell carries it out.
3. Extract the block as a named top level function and call it from the original place. No logic change in the same step.
4. Write a direct unit test for the new function. That is the real gain and also the proof of purity: if the test needs files or a database, the extraction was not pure.

**Verify:** golden master unchanged; the new unit test runs without files or databases.

---

## R2: Pull a read up one caller

**When:** K1: a function reads for itself instead of receiving data.

1. Move the read (file, database, network) into the caller, at the place of the original call: under the same guards and in the same order relative to other effects. A read moved before a validation, an early return or a preceding write changes behavior (an invalid request that never touched storage now fails on a read). Move it earlier only after checking that the order does not matter.
2. Pass the data as a parameter, preferably already parsed, not as a path.
3. Continue up the call chain until the read sits at a natural shell boundary (main, worker loop, request or command handler).
4. One read per pass.

**Verify:** golden master unchanged; the freed function can be called without file system or database (add a smoke unit test).

---

## R3: Floating point to exact decimals, path by path

**When:** K3: money as floating point in correctness critical calculations.

1. **Never replace globally.** Choose one bounded calculation path (one category, one result line).
2. Convert at the entry: Python `Decimal(str(x))` or parse straight from the CSV or XML string, never `Decimal(float)`; Rust `rust_decimal::Decimal` parsed from the string, or integer minor units (`i64` cents). The same rule everywhere else: Java `new BigDecimal("12.34")`, C# `decimal.Parse`, TypeScript `decimal.js` or `big.js` from the string, or integer cents.
3. Make rounding explicit (Python `quantize` with a named `ROUND_*` mode, Rust `round_dp_with_strategy`, Java `setScale` with a `RoundingMode`) instead of `round(x, n)` or scaling tricks.
4. Mixed arithmetic breaks: `Decimal * float` raises `TypeError` in Python, Rust and C# refuse to compile. That is intended: it shows the inputs not migrated yet. In TypeScript and JavaScript nothing breaks by itself: a decimal object and a `number` mix silently through `valueOf` and template strings, so search the path for `Number(`, `parseFloat` and arithmetic on the new type by hand.

**Verify:** compare with the golden master and keep a tolerance log. Every difference must be explainable as a corrected floating point error (typically below one cent per position). An unexplained difference means stop.

---

## R4: Result type instead of swallowed errors

**When:** K2: bare except, silent `None`, status dicts, `unwrap()` on external data.

1. Python: introduce a lightweight result type (a frozen dataclass with `ok`, `value`, `error`), or condense an existing status dict pattern into exactly one type; no framework. Rust: a domain error enum and `?` instead of `unwrap()`, `expect()` or `let _ =`. TypeScript: a discriminated union (`{ ok: true, value } | { ok: false, reason }`) instead of an empty `catch`, `?? 0` or `!`. Kotlin, Swift, Scala: a `sealed class`, `Result` or `Either` the language already has. Go: return the `error` instead of `_`.
2. Convert one function per pass: the broadest catch becomes the narrowest expected exception; the failure path returns an error value with a reason instead of `None`, `pass` or a default.
3. Callers must handle the failure explicitly. Every caller that did not before is a latent bug found; note it.

**Verify:** no `except: pass`, silent `return None` or `unwrap()` on external data left in the converted path (search); existing tests green; a note per latent bug found.

---

## R5: Duplicated blocks into one parameterized function

**When:** K9: nearly identical logic or loop blocks.

1. Lay the blocks side by side and list every difference. Each one is either a parameter or a hidden bug (drift).
2. Extract one function with the differences as parameters (values, callables, closures, traits) and replace the call sites.
3. Worker loops: one generic loop, for example `run_loop(fetch, store, interval, shutdown, logger)`; the domain logic stays in small pure `fetch` and `transform` functions.

**Verify:** golden master or behavioral equality per replaced call site; each drift difference resolved as bug or feature.

---

## R6: Remove nondeterminism from the result

**When:** K6: timestamps, randomness or hash order in the computed result.

1. Inject time and randomness as parameters: `now` as an argument with its default at the shell, never created deep in the calculation. For randomness pass the generator state explicitly (chapter 6): a seeded `random.Random` or `numpy.random.Generator` in Python, `&mut impl Rng` from a seeded `StdRng` in Rust, a seeded generator passed as a parameter elsewhere. Sort before output where a hash map or set feeds it, or use an ordered map (`BTreeMap`, `TreeMap`, `SortedDictionary`).
2. Separate result and presentation: the computed result contains no run time metadata; the shell may add it when rendering.

**Verify:** two runs on the same inputs produce a byte identical result. Then strike the fields from the golden master's canonicalization list (R0); the comparison must pass without that normalization.

---

## R7: Property tests on the pure core

**When:** after R1 or R2, once pure parameterized functions exist. Tools: `hypothesis` in Python, `proptest` or `quickcheck` in Rust, `fast-check` in TypeScript and JavaScript, `rapid` or `testing/quick` in Go, jqwik or Kotest in Java and Kotlin, ScalaCheck, FsCheck in C# (chapter 8, including shrinking to minimal counterexamples).

**Caution:** the example invariants below do not hold everywhere. FIFO logic, rounding rules, windows and path dependent finance logic often produce *legitimate* counterexamples, because order or path is part of the domain. Justify each invariant from the domain first, then code it; a counterexample can also mean the invariant was wrong.

1. Derive invariants from the domain, not from the code. Examples:
   - Partition: the sum of partial results (categories, buckets) equals the total.
   - Permutation: the order of inputs the contract treats as interchangeable or sorts itself does not change the result. Order dependent logic (FIFO lot matching, running balances, windows) is excluded: there the order is the domain.
   - Monoid homomorphism (chapter 10.4): `f(a ++ b) == combine(f(a), f(b))` for aggregations; it exposes associativity errors and forgotten state hand overs. When it holds, the aggregation may run in blocks or in parallel (chapter 10.3).
   - Empty input: neutral result, no crash.
2. Freeze every counterexample found as a concrete regression test.

**Verify:** the properties run with the test suite; at least one partition or homomorphism invariant per aggregating core function.

---

## R8: Step function for a long running loop

**When:** K5, K6 or K7 in a worker, event or render loop that decides inline (reconnects, rollovers, pacing, resets) between calls to external services. Type B.

1. **Pin first.** Write characterization tests of the block to extract, against today's behavior: given this state and this event, the loop does this. Inject the clock already here if the block reads it.
2. Gather the loop carried variables into one state value (struct, frozen dataclass).
3. Extract a pure transition: `step(state, event, now) -> (next_state, actions)`. Events are what arrived (a message, a timeout, a disconnect); actions are a small ordered description of what the loop should do (subscribe, reconnect, emit, log).
4. The loop becomes an interpreter: read the next event, call `step`, carry out the actions, keep the new state. One decision block per pass, not the whole loop at once.

**Verify:** the characterization tests pass against the extracted `step`; transition tests run without the external service and with an injected clock (for example "a renewed subscription starts without old values", "at expiry the next contract is chosen"); the real loop still runs against the service or a recorded session. Name what only a live session can show.
