# Refactor workflow

For an authorized structural refactor in which domain decisions become deterministic and external effects stay in narrow adapters. A functional core receives explicit domain values and returns a result, a next state or a small effect plan. The surrounding boundary owns shared state, locks, clocks, external services, persistence, inter process communication, logging and UI effects.

Do not turn a local extraction into an architecture wide rewrite. Review and diagnosis requests stay read only. When the change is authorized, preserve observable behavior unless the user explicitly asks for a behavior change or a bug fix.

## Load the right context

1. Read the project instructions and inspect the current owners, callers, tests, packaging and `git status`.
2. Read [pure-core.md](pure-core.md) when extracting or designing deterministic domain logic.
3. Read [state-and-effects.md](state-and-effects.md) when the path uses shared state, concurrency, persistence, inter process communication, retries, subscriptions, timers or UI effects.
4. When the project keeps a roadmap or extraction plan, treat its order and explicit "do not extract" decisions as constraints unless the user changes them. Recheck sizes, purity claims and proposed boundaries against the current source: code wins over documents.

## 1. Establish the preservation target

Record:

- the public entry point and its callers;
- inputs, outputs, units, identity and error behavior;
- state owners and concurrency guards;
- effects, their order, failure policy, retry policy and cleanup;
- persisted formats, APIs, cross language and user visible contracts;
- current tests and any behavior that only shows in production.

For a combined bug fix and refactor, state the corrected behavior separately from the structural extraction.

Run the focused baseline tests before editing; when there are none, write the characterization test or golden master first ([R0](recipes.md)). If the baseline is red, report it separately. Never weaken assertions, widen tolerances, add skips or regenerate expected output just to make the extraction pass.

## 2. Choose the smallest stable seam

Prefer this shape:

`effect boundary -> domain input -> pure decision or transition -> effect boundary`

Keep existing public entry points as wrappers when that lowers migration risk. Do not introduce a framework, dependency injection layer, command algebra or generic abstraction unless the concrete workflow needs it.

Select by dependency graph, not by file adjacency or a shared name prefix. One coherent slice is the default. A smaller line count is not a success metric.

## 3. Extract deterministic decisions

Pass domain shaped values rather than workers, database handles, clients or live mutable state. Make time, configuration, scope, provenance and any random seed explicit when they affect the result.

Return values, next state, structured rejection reasons or a small ordered plan. Keep ambient reads, writes, scheduling, subscriptions and logging outside the core. Local mutation inside a call is fine when it cannot escape, does not alter an input object and does not affect determinism.

For a behavior preserving refactor keep public names, signatures, defaults, return shapes, exception and error behavior, ordering, timing semantics, fallbacks and the meaning of operational logs. The new private core may take explicit inputs while its wrapper keeps the public contract. Keep any confirmed defect separate from the structural move.

## 4. Reconnect effects safely

Preserve effect order, transaction boundaries, locking, writer ownership, idempotency, cancellation, retries and observability. Follow [state-and-effects.md](state-and-effects.md) for snapshot and commit choices.

Do not weaken authorization, freshness, provenance, data quality or abstention behavior to simplify the boundary. Keep legacy and null handling where persisted or cross layer contracts depend on it.

## 5. Validate the seam

Use evidence in proportion to the risk:

- characterization or regression coverage for preserved behavior;
- direct unit tests for the pure core;
- adapter tests for effect arguments, ordering, failures and cleanup;
- parity tests where the same logic exists in more than one language or place;
- the project's own checks (tests, linters, type checks, build);
- the real user path (app, CLI, service) when the result is user visible.

For packaged or compiled products, check the packaged build as well when a module is added or moved. Do not claim live behavior of an external service from mocks. Name every remaining gap: real sessions, entitlements, migrations, clock boundaries, concurrency.

## Report

1. the old and the new boundary;
2. behavior preserved and any intentional behavior change;
3. effects and state ownership kept at the boundary;
4. changed files;
5. validation actually run;
6. remaining risk that only production or concurrency can show.
