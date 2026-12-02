# Check catalog K1 to K9

Each check: what the scan looks for in Python and Rust, the principle behind it, and how to tell a real finding from a false positive. Chapter numbers refer to *Functional Programming in Scala*.

The scan counts candidates. A finding needs a concrete failure scenario or a testability gain at a specific place. Zero hits for a pattern is not proof of absence: the patterns know common libraries only.

## K1: I/O inside calculation logic

- **Python:** `open(`, `json.load(` (not `json.loads`, which parses text in memory), `sqlite3.connect`, `requests.get/post/put`, `urllib.request`, `pd.read_*(`.
- **Rust:** `std::fs::…`, `File::open/create`, `OpenOptions::new`, database crates (`rusqlite`, `sqlx`, `diesel`, `postgres`, `redis`), network crates (`reqwest`, `ureq`, `hyper`, `tungstenite`), `TcpStream::connect`, `env::var`, `Command::new`.
- **Domain I/O libraries** (broker and exchange APIs, cloud SDKs, message queues) are not in the patterns. The scan header lists the declared dependencies; search the ones that talk to the outside world by hand.

**Principle:** referential transparency, functional core and imperative shell (chapters 1 and 13). A function that reads for itself returns a result that depends on the state of the outside world, and it can only be tested with files or databases on disk.

**Verify:** loading and persistence modules (names like `storage`, `io`, `repository`, `extract`, `adapter`, a Rust `main.rs` or command handler) are the legitimate shell; I/O there is no finding. The finding is the mix: a function that both computes and reads or writes.

## K2: Errors swallowed or used as control flow

- **Python:** bare `except:`, `except Exception` without re-raise or logging, `except …: pass` on one line or with `pass` on the next line, `raise RuntimeError` in the middle of calculations. A `pass` after a comment line slips through both patterns.
- **Rust:** `.unwrap()`, `.expect(`, `panic!`, `unreachable!`, `todo!`, `unimplemented!`, `let _ = …` (a discarded value, often a `Result`), `.ok();`, `Err(_) => {}` or `()`, `.unwrap_or_default()` (turns a failure into a plausible looking value).

**Principle:** errors as values (chapter 4). An exception's meaning depends on the surrounding `try` and cannot be understood locally (4.1); a swallowed error propagates wrong data instead.

**Verify:** distinguish three kinds:

- **Expected domain errors** (missing exchange rate, invalid input row, empty series) belong in the return value: `Result`, `Option`, a rejection reason.
- **Infrastructure errors** may travel as exceptions or `?` up to the shell, where a broad handler with logging and retry is fine.
- **Invariant violations** (programming errors) may crash loudly; nobody should handle them as values. A Rust `.expect("why this cannot fail")` on a real invariant, `unwrap()` in tests, in `main` setup and on constants is no finding.

Swallowed errors in calculation paths are always findings. `let _ = tx.send(…)` during shutdown or `let _ = writeln!(stderr, …)` is usually deliberate; judge by what is lost when it fails. A discarded send can also be the only sign that the receiving thread died: then the error is the lifecycle signal, not noise.

`.unwrap_or_default()` on a `Result` turns a failure into a plausible value; on an `Option` it is often legitimate absence (no previous request, no connection yet). Before reporting, check whether a later validation rejects the default anyway.

## K3: Money as floating point

- **Python:** `float(` casts and `round(x, n)` as a correction attempt, and the number of `Decimal` uses.
- **Rust:** `f64` or `f32` on amounts, `.round()` scaling tricks like `(x * 100.0).round() / 100.0`, and the number of `Decimal` uses.

**Principle:** totality and correctness. Binary floating point cannot represent decimal amounts exactly, and rounding errors accumulate.

**Verify:** floating point is fine for prices, ratios, volatilities and statistics in analytics. It is critical where amounts must be exact: tax, accounting, invoices, balances, fees. Zero `Decimal` hits in a repository that handles money is a reason to look at how amounts are represented, not a finding by itself: integer minor units (cents) or a project's own exact decimal type are correct. The finding needs an actual inexact calculation on an amount that must be exact.

## K4: Result as a side effect instead of a value

- **Python:** `print(` in calculation functions, reports written to stdout, results that only exist as a file written along the way.
- **Rust:** `print!`, `println!`, `eprint!`, `eprintln!`, `dbg!` in calculation code.

**Principle:** programs as values. What is not returned cannot be asserted by a test or reused by a caller.

**Verify:** printing in `__main__` blocks, `main.rs`, CLIs, binaries and debug scripts is no finding. The scan tags such files `[entry point]` in its `by file` lines.

## K5: God functions

The scan lists functions of 100 lines or more, longest first (Python through the AST, Rust by matching braces outside comments and literals).

**Principle:** composition. What is not decomposed has no testable step and no locally understandable state.

**Verify:** length alone is no verdict. The finding is a function that interleaves several domain steps with accumulators carried forward, or mixes decisions with effects. A long `match` over many independent cases or a long table can be fine.

## K6: Nondeterminism in calculation paths

- **Python:** `datetime.now/today/utcnow()`, `time.time()`, `random.`, `uuid4(`. Also iteration over a `set` of strings into output: string hashing is randomized per process, so the order changes between runs.
- **Python** also: `date.today(`, and the timezone aware `datetime.now(timezone.utc)`.
- **Rust:** every `Type::now(` call (`SystemTime`, `Instant`, `Utc`, `Local`, `OffsetDateTime::now_utc`, `jiff::Timestamp`, …), `rand::`, `thread_rng(`, and uses of `HashMap` or `HashSet`: their iteration order differs between runs.

**Principle:** same input, same output. Without it there are no snapshot diffs and no golden master.

**Verify:** time in logging, scheduling, timeouts, backoff and frame timing is legitimate; there time is the domain. A clock read that *decides* something inside a loop (an expiry, a rollover, a market session) is a finding: it can only be tested live on that day. A `HashMap` is a finding only where its iteration order reaches a result, a file or a report; the scan counts every use. Measuring durations with `Instant::now` is no finding.

## K7: Shared mutable state

- **Python:** `global` statements, module level mutable dicts and lists (also annotated ones like `CACHE: dict[str, int] = {}`), `threading.Lock/RLock` and the ratio of locks to state objects, and where threads, pools, tasks and processes start.
- **Rust:** `static mut`, `lazy_static!`, `OnceLock`, `LazyLock`, `OnceCell` with mutable contents, `Mutex`, `RwLock`, `RefCell`, `Cell`; `Arc`, atomics, channels and spawned threads or tasks (the map of who shares what); `unsafe`.

**Principle:** chapter 6: model state explicitly and describe transitions as values, instead of mutating a shared tree from everywhere.

**Verify:** mutating data a function created itself, with no reference escaping, is pure (chapter 14, the quicksort example) and no finding. A module level cache with clear ownership, a `OnceLock` holding immutable configuration and a `Mutex` owned by one worker are no findings; shared, mutated and concurrent is one. A coarse lock alone is only a candidate. It becomes a finding with evidence: measurable contention, long critical sections, deadlock risk across several locks, or readers that can see inconsistent intermediate states.

`unsafe` is listed here because it can create shared mutable state, but judge what it touches: `std::env::set_var` at startup (unsafe since Rust 2024) or a documented FFI call is no finding; aliasing mutable data across threads is.

## K8: Open mutable structures instead of value types

- **Python:** raw dicts or `TypedDict(total=False)` passed through the domain core, few `@dataclass(frozen=True)` or `NamedTuple` (the scan counts both sides). Raw dicts built inline have no fixed name; the scan only counts `return {` as a signal. Open the main domain modules and look at what their functions take and return.
- **Rust:** `serde_json::Value` or `Map`, `json!` and `HashMap<String, …>` as records inside the domain core, instead of structs and enums.

**Principle:** immutable data (chapter 3). Open dicts make every function a suspect for silent structural changes.

**Verify:** at serialization boundaries (JSON in and out, configuration, APIs) open structures are normal; in the domain core they are not.

## K9: Duplicated logic

The scan lists groups of functions with identical bodies (ignoring blank lines and common indentation, at least 5 lines; nesting still counts). Groups with the same file name in different folders are probably copies of the code and need an `--exclude`.

It also lists functions with **the same name but a different body** in files that already share identical functions: copies that may have drifted apart. Compare them by hand; a drifted copy is often the real finding. Other near duplicates are not detected: lay suspicious blocks from K1 to K7 side by side by hand.

**Principle:** abstraction through higher order functions (chapter 2). Four nearly identical worker loops are one function with four parameterizations.

**Verify:** a finding only when the blocks do the same domain work and could drift apart. Two tiny helpers that happen to match are no finding.
