# State and effects

## Inventory the boundary

For every external effect, record:

- owner and trigger;
- input and observable output;
- required order or transaction boundary;
- lock, thread, task, process or writer ownership;
- timeout, retry, idempotency and deduplication;
- cancellation and cleanup;
- diagnostics that operators or users rely on.

Relevant effects include requests to external services, subscriptions and streams, database reads and writes, settings and files, inter process communication, UI events, timers, logging and telemetry.

## Snapshot, decide, commit

Use the narrowest safe transition:

1. Capture a coherent snapshot under the owning lock or transaction.
2. Convert it to domain input.
3. Compute a pure decision.
4. Revalidate and commit under the owning boundary.
5. Perform the ordered follow-up effects with explicit failure handling.

There is no universal rule that computation must happen outside a lock. Compute outside only when the snapshot is isolated and a stale commit can be detected, rejected or safely recomputed. Otherwise keep the transition atomic and do not add unrelated slow I/O to its critical section.

Never let an extraction introduce lost updates, duplicate effects, incoherent snapshots or, by accident, a wider lock scope.

## Project contracts

Every project has runtime contracts the refactor must keep: how shared state is locked, who is the single writer of a store, how settings are validated and persisted, where authorization and entitlement checks sit, which fields form the identity of a piece of state, how subscriptions are cancelled. Find them in the project instructions and the code, list the ones the path touches, and preserve them. Apply module specific invariants as they are rather than recreating them in a new abstraction.

## Effect plans

A pure core may return a small ordered plan when domain decisions control several effects. The adapter still owns SQL and transaction mechanics, external services, file system, inter process communication, UI clients, retries, backoff, timeouts, cancellation, serialization, authorization, logging and event transport.

Do not blindly replay a plan after a partial failure. Define which steps are transactional, idempotent, deduplicated, retryable or terminal. Keep externally visible ordering unless a behavior change is intentional and tested.

## Concurrency review

Before accepting the refactor, check:

- snapshot coherence;
- detection of stale decisions;
- atomic read, modify, write;
- duplicate scheduling or event emission;
- thread, task and process ownership;
- cancellation during shutdown or mode changes;
- late responses from an obsolete mode, account, item or request;
- lock order and critical section duration.

A pure calculation does not by itself make its integration free of races.

## Validation

Separate evidence for separate guarantees:

- pure transition tests prove deterministic decisions;
- adapter tests prove effect mapping, order, cleanup and failure handling;
- store or command integration tests prove serialization, scope and transaction behavior;
- concurrency tests prove handling of stale responses and duplicate effects;
- the real user path proves that the consumer receives the preserved contract.

Say clearly when a live session, an entitlement, a real clock boundary or a live mode transition remains unverified.
