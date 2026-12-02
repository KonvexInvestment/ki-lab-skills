# Pure core

## Boundary test

Logic belongs in the pure core when all of these hold:

- the same explicit input produces the same output;
- it runs without a database, external service, file system, UI runtime, environment lookup or system clock;
- it does not mutate data owned by the caller or shared state;
- it returns a decision rather than performing an external action.

Code that fails one of these stays in an adapter, or is split again at a narrower seam.

## Inputs

Pass the smallest domain shaped input that makes the decision complete, for example:

- the as-of time, timezone, horizon or session;
- mode, account or tenant scope, the identity of the item being decided on;
- validated settings and thresholds;
- normalized source values together with their quality and provenance;
- an explicit seed or generator when the algorithm uses randomness.

Do not replace several hidden dependencies with one opaque context object. A copied snapshot helps only when its coherence and ownership are clear.

## Outputs

Prefer the simplest output that keeps the contract:

- a calculated value;
- a new domain state;
- a structured success, rejection or "not available" result;
- a small ordered plan when one decision controls several effects.

Expected absence, rejection or abstention stays data. Never turn missing, stale or invalid evidence into zero just to simplify a type. Keep the identifiers, provenance, quality and preconditions that downstream behavior needs.

## Practical purity

A pure function must not:

- read globals, environment variables, files, databases, clocks or network clients;
- write shared objects or mutate an input;
- schedule work, start subscriptions, emit events or log;
- depend on call order or an untracked cache.

Local lists, dicts, sets, NumPy arrays, pandas frames, `Vec`s, maps and builders are fine when they stay private to the call. Performance sensitive numerical code does not need persistent data structures just to look functional.

## Typical seams

**Python workers and services.** The worker, handler or job acquires the data, captures a coherent snapshot of state and performs the effects. A pure function receives copied domain values and returns a calculation, a transition or a plan. Do not pass live global state, client objects or database connections into the core.

**Rust commands and handlers.** The command or handler keeps authorization, managed state, database access, event emission and error translation. A domain function validates and decides from ordinary values; `Result` and enums carry rejections.

**Request handlers and web services** (Go, Java, Kotlin, C#, PHP, Node). The controller or handler keeps parsing, authorization, transactions and the response; a service function that takes values and returns a decision or a plan is the core. In WordPress, hooks and `$wpdb` stay in the shell.

**User interfaces.** Event handlers, hooks and render loops own calls to the backend, timers and component lifecycles. Pure normalizers, selectors, reducers and view model builders own deterministic shaping and decisions. Do not duplicate authoritative business logic in the UI just to obtain a pure function.

**Mirrored logic.** When two languages or two places implement the same rule on purpose, name the reference behavior and keep numerical and rejection parity tests. An extraction that silently changes only one side is incomplete.

## Testing

Test the core directly with explicit fixtures:

- normal, boundary, missing, invalid and stale inputs;
- units, time boundaries, mode, scope and provenance;
- algebraic or reconciliation identities for numerical logic ([R7](recipes.md));
- deterministic repetition with identical inputs.

During extraction, compare the existing wrapper with the new core on representative fixtures. Adapter tests assert effect count, arguments, order, failure behavior and cleanup. Avoid tests that only enforce helper names or a coding style.
