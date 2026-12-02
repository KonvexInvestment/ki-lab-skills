# Check catalog K1 to K9

Each check: what to look for in any language, the patterns per language, the principle behind it, and how to tell a real finding from a false positive. Chapter numbers refer to *Functional Programming in Scala*.

The scan counts the patterns for **Python, Rust, TypeScript and JavaScript**. For Go, Java, Kotlin, Scala, C#, Swift, C and C++, Dart and PHP it measures K5 and K9 only; search the K1 to K4 and K6 to K8 patterns of those languages by hand (`rg` or `grep` over the source folders) and say in the report that these counts are manual. Other languages (Ruby, Elixir, Haskell, shell and more) are not scanned at all: apply the principles and the questions under **Verify**, and name the language as not scanned.

The scan counts candidates. A finding needs a concrete failure scenario or a testability gain at a specific place. Zero hits for a pattern is not proof of absence: the patterns know common libraries only.

## K1: I/O inside calculation logic

**Look for** functions that read or write files, databases, network services, settings, environment variables or processes and also compute something.

- **Python** (scanned): `open(`, `json.load(` (not `json.loads`, which parses text in memory), `sqlite3.connect`, `requests.get/post/put`, `urllib.request`, `pd.read_*(`.
- **Rust** (scanned): `std::fs::…`, `File::open/create`, `OpenOptions::new`, database crates (`rusqlite`, `sqlx`, `diesel`, `postgres`, `redis`), network crates (`reqwest`, `ureq`, `hyper`, `tungstenite`), `TcpStream::connect`, `env::var`, `Command::new`.
- **TypeScript, JavaScript** (scanned): `fetch(`, `XMLHttpRequest`, `axios`, `new WebSocket(`, `new EventSource(`, `localStorage`, `sessionStorage`, `indexedDB`, Node file calls (`readFileSync`, `writeFile`, `createReadStream`, …), `process.env`, `import.meta.env`, `exec`/`spawn`, `invoke(` (Tauri), `ipcRenderer.`, and imports of I/O modules (`node:fs`, `child_process`, `http`, `@tauri-apps/…`, `electron`, `axios`, database clients). Projects often wrap I/O (`invokeCmd`, `apiClient.get`): the import line shows the wrapper module, whose exported functions count as I/O too.
- **Go**: `os.Open`, `os.ReadFile`, `os.WriteFile`, `os.Create`, `io.ReadAll`, `http.Get/Post`, `http.NewRequest`, `.Do(req)`, `sql.Open`, `.Query(`, `.Exec(`, `os.Getenv`, `exec.Command`, `net.Dial`.
- **Java, Kotlin, Scala**: `Files.read*/write*`, `new FileInputStream/FileReader/FileWriter`, `File(…).readText/writeText`, `Source.fromFile`, `HttpClient`, `URL.openConnection`, OkHttp, Retrofit, Ktor, sttp, `DriverManager.getConnection`, `executeQuery`, JPA repositories, `System.getenv`, `ProcessBuilder`, `Runtime.getRuntime().exec`.
- **C#**: `File.ReadAll*/WriteAll*/Open`, `StreamReader`, `StreamWriter`, `HttpClient`, `SqlConnection`, `DbContext`, Dapper `Query`, `Environment.GetEnvironmentVariable`, `Process.Start`.
- **Swift**: `FileManager`, `Data(contentsOf:)`, `String(contentsOf:)`, `.write(to:)`, `URLSession`, `UserDefaults`, Core Data `fetch(`, `ProcessInfo.processInfo.environment`, `Process()`.
- **C, C++**: `fopen`, `fread`, `fwrite`, `open(`, `read(`, `write(`, `std::ifstream/ofstream/fstream`, `socket(`, `connect(`, `curl_easy_`, `sqlite3_open`, `sqlite3_exec`, `getenv`, `system(`, `popen(`.
- **Dart**: `File(…).readAsString/writeAsString`, `http.get/post`, `HttpClient`, `SharedPreferences`, `openDatabase`, `Platform.environment`, `Process.run`.
- **PHP**: `file_get_contents`, `file_put_contents`, `fopen`, `curl_exec`, `wp_remote_get/post`, `$wpdb->`, `PDO`, `mysqli_`, `get_option`, `update_option`, `getenv`, `$_GET`, `$_POST`, `$_SERVER`, `exec`, `shell_exec`.
- **Domain I/O libraries** (broker and exchange APIs, cloud SDKs, message queues) are not in the patterns. The scan header lists the declared dependencies; search the ones that talk to the outside world by hand.

**Principle:** referential transparency, functional core and imperative shell (chapters 1 and 13). A function that reads for itself returns a result that depends on the state of the outside world, and it can only be tested with files, databases or servers.

**Verify:** loading and persistence modules (names like `storage`, `io`, `repository`, `client`, `api`, `adapter`, a `main` file, a command or request handler, a UI event handler) are the legitimate shell; I/O there is no finding. The finding is the mix: a function that both computes and reads or writes.

## K2: Errors swallowed or used as control flow

**Look for** errors that disappear (empty handlers, discarded results), failures turned into plausible values (`0`, empty string, default object) and exceptions thrown through calculations.

- **Python** (scanned): bare `except:`, `except Exception` without re-raise or logging, `except …: pass` on one line or with `pass` on the next line, `raise RuntimeError` in the middle of calculations. A `pass` after a comment line slips through both patterns.
- **Rust** (scanned): `.unwrap()`, `.expect(`, `panic!`, `unreachable!`, `todo!`, `unimplemented!`, `let _ = …` (a discarded value, often a `Result`), `.ok();`, `Err(_) => {}` or `()`, `.unwrap_or_default()` (turns a failure into a plausible looking value).
- **TypeScript, JavaScript** (scanned): empty `catch {}`, `.catch(() => {})` or `=> undefined/null`, the non-null assertion `x!`, `void promise()` (result and rejection discarded), `?? 0`, `|| 0`, `?? ''`, `@ts-ignore`, `@ts-expect-error`. By hand: `throw` inside calculations, unawaited promises, `as` casts over unchecked data.
- **Go**: `_ = f()` and `x, _ := f()` on functions that return an error, `if err != nil { return nil }` that drops the error, `panic(`, `log.Fatal` outside `main`, `recover()`.
- **Java, Kotlin, Scala**: empty `catch (…) {}`, `catch (Exception e)` that only logs, `e.printStackTrace()`, Kotlin `!!`, `runCatching { … }.getOrNull()`, `?: 0`, Scala `.get` on `Option` or `Try`, `.getOrElse(0)`, `throw new RuntimeException` in calculations.
- **C#**: empty `catch {}` or `catch (Exception) {}`, the null forgiving `x!`, `?? 0`, `.Result` and `.Wait()` on tasks, `async void`, `#pragma warning disable`.
- **Swift**: `try?` (turns an error into `nil`), `try!`, force unwrap `x!`, `fatalError(`, `?? 0`, empty `catch {}`.
- **C, C++**: ignored return values of calls that report errors (`fopen`, `malloc`, `write`, `fclose`), unchecked `errno`, `catch (...) {}`, `assert` on input data (gone in release builds).
- **Dart**: empty `catch (e) {}`, `!` null assertion, `?? 0`, `.catchError((_) {})`, unawaited futures.
- **PHP**: the `@` suppression operator, empty `catch (\Throwable $e) {}`, `?? 0`, `?: ''`, `return false` as an error signal next to valid values, a `WP_Error` used without `is_wp_error`.

**Principle:** errors as values (chapter 4). An exception's meaning depends on the surrounding `try` and cannot be understood locally (4.1); a swallowed error propagates wrong data instead.

**Verify:** distinguish three kinds:

- **Expected domain errors** (missing exchange rate, invalid input row, empty series) belong in the return value: `Result`, `Option`, a union type, a rejection reason.
- **Infrastructure errors** may travel as exceptions or `?` up to the shell, where a broad handler with logging and retry is fine.
- **Invariant violations** (programming errors) may crash loudly; nobody should handle them as values. A Rust `.expect("why this cannot fail")` on a real invariant, `unwrap()` in tests, in `main` setup and on constants is no finding; the same holds for `!` on a value the code just checked.

Swallowed errors in calculation paths are always findings. `let _ = tx.send(…)` during shutdown or a failed log write is usually deliberate; judge by what is lost when it fails. A discarded send can also be the only sign that the receiving thread died: then the error is the lifecycle signal, not noise.

A default on failure (`unwrap_or_default()`, `?? 0`, `|| 0`) turns a failure into a plausible value; on an optional field it is often legitimate absence (no previous request, no connection yet). Before reporting, check whether a later validation rejects the default anyway. In TypeScript, `void promise()` in an event handler is the usual way to start work without waiting; the finding is a rejection nobody handles.

## K3: Money as floating point

**Look for** amounts that must be exact (tax, accounting, invoices, balances, fees) calculated in binary floating point, and rounding used as a correction.

- **Python** (scanned): `float(` casts and `round(x, n)` as a correction attempt, and the number of `Decimal` uses.
- **Rust** (scanned): `f64` or `f32` on amounts, `.round()` scaling tricks like `(x * 100.0).round() / 100.0`, and the number of `Decimal` uses.
- **TypeScript, JavaScript** (scanned): `parseFloat`, `Number(`, `.toFixed(`, `Math.round(x * 100)`, and the number of exact decimal types (`Decimal`, `Big`, `Dinero`). Every JavaScript `number` is binary floating point; exact are integer minor units, `bigint` or a decimal library.
- **Go**: `float64` on amounts; exact are `int64` minor units, `shopspring/decimal`, `math/big`.
- **Java, Kotlin, Scala**: `double`, `float`, `Double` on amounts; exact is `BigDecimal` with an explicit `RoundingMode`, or `Long` minor units. `new BigDecimal(0.1)` from a double is itself a finding (`BigDecimal("0.1")` or `valueOf`).
- **C#**: `double` or `float` on amounts; `decimal` is exact.
- **Swift**: `Double` or `Float` on amounts; exact are `Decimal` and integer minor units.
- **C, C++**: `double` or `float` on amounts; exact are integer minor units or a decimal library.
- **Dart**: `double` on amounts; exact are `int` minor units or the `decimal` package.
- **PHP**: `(float)` casts, `round(`, `number_format(` inside calculations; exact are `bcmath` (`bcadd`, `bcmul`), a money library or integer minor units.

**Principle:** totality and correctness. Binary floating point cannot represent decimal amounts exactly, and rounding errors accumulate.

**Verify:** floating point is fine for prices, ratios, volatilities and statistics in analytics, and for formatting a number for display. It is critical where amounts must be exact. Zero exact decimal hits in a repository that handles money is a reason to look at how amounts are represented, not a finding by itself: integer minor units (cents) or a project's own exact decimal type are correct. The finding needs an actual inexact calculation on an amount that must be exact.

## K4: Result as a side effect instead of a value

**Look for** results that only exist as console output, a written file or a UI update along the way, instead of a returned value.

- **Python** (scanned): `print(` in calculation functions, reports written to stdout, results that only exist as a file written along the way.
- **Rust** (scanned): `print!`, `println!`, `eprint!`, `eprintln!`, `dbg!` in calculation code.
- **TypeScript, JavaScript** (scanned): `console.log/info/warn/error/debug/table/dir`, `alert(`, `document.write(`.
- **Go**: `fmt.Print*`, `log.Print*` in calculation code.
- **Java, Kotlin, Scala**: `System.out.println`, `println(`, `printStackTrace`.
- **C#**: `Console.Write*`, `Debug.WriteLine`.
- **Swift**: `print(`, `debugPrint(`, `NSLog(`.
- **C, C++**: `printf`, `puts`, `std::cout`, `fprintf(stdout`.
- **Dart**: `print(`, `debugPrint(`.
- **PHP**: `echo`, `print`, `printf`, `var_dump`, `print_r` inside calculation functions (templates are the shell).

**Principle:** programs as values. What is not returned cannot be asserted by a test or reused by a caller.

**Verify:** printing in entry points (`__main__` blocks, `main` files, CLIs, binaries, scripts) and in debug helpers is no finding; neither is a UI component that renders. The scan tags entry point files `[entry point]` in its `by file` lines.

## K5: God functions

The scan lists functions of 100 lines or more, longest first, in every scanned language.

How exact the length is:

- **Python** through the AST, exact.
- **TypeScript and JavaScript** through a tokenizer that matched the TypeScript compiler on more than 130,000 functions (a large Tauri and React project and 305 npm packages): same start line, end line and name. JSX text is not masked, so a word like `fetch(` in visible text can count in K1.
- **Rust** by matching braces outside comments and literals.
- **C, C++, Objective-C, Swift and PHP** by keywords or signatures and brace matching outside comments, literals and preprocessor lines. Matched against the compilers (clang, swiftc, the PHP tokenizer) on more than 11,000 functions: same start and end line for all but a handful. The scan reads every `#if` branch, so functions the build leaves out count too; of a group whose branches open or close braces differently, only the first branch counts. Functions generated by macros are not seen.
- **Go, Java, Kotlin, Scala, C# and Dart** the same way, but only tested on examples: a heuristic. Unusual headers (complex annotations or generics) can hide a function or move its start. When the list looks off, measure by hand.
- Functions without braces (expression bodies) are not listed in any C-like language.

**Principle:** composition. What is not decomposed has no testable step and no locally understandable state.

**Verify:** length alone is no verdict. The finding is a function that interleaves several domain steps with accumulators carried forward, or mixes decisions with effects. A long `match` or `switch` over many independent cases, a long table, a UI component that is mostly markup, or a test with a long fixture can be fine. An `<anonymous>` function that spans a whole file (a JavaScript module wrapper like `(function () { … })()`) is a module, not a god function: judge the functions inside it.

## K6: Nondeterminism in calculation paths

**Look for** clocks, random numbers and unordered iteration whose result reaches a decision, a file or a report.

- **Python** (scanned): `datetime.now/today/utcnow()`, also timezone aware `datetime.now(timezone.utc)`, `date.today(`, `time.time()`, `random.`, `uuid4(`. Also iteration over a `set` of strings into output: string hashing is randomized per process, so the order changes between runs.
- **Rust** (scanned): every `Type::now(` call (`SystemTime`, `Instant`, `Utc`, `Local`, `OffsetDateTime::now_utc`, `jiff::Timestamp`, …), `rand::`, `thread_rng(`, and uses of `HashMap` or `HashSet`: their iteration order differs between runs.
- **TypeScript, JavaScript** (scanned): `Date.now()`, `new Date()` without argument, `performance.now()`, `Math.random()`, `crypto.randomUUID()`, `getRandomValues`, `uuid`, `nanoid`. `Map`, `Set` and object keys iterate in insertion order, which is deterministic.
- **Go**: `time.Now()`, `math/rand`, `crypto/rand`, `uuid.New()`, and `range` over a `map` into output: Go randomizes map order on purpose.
- **Java, Kotlin, Scala**: `System.currentTimeMillis()`, `Instant.now()`, `LocalDate.now()`, `new Date()`, `Random`, `Math.random()`, `UUID.randomUUID()`, iteration over `HashMap` or `HashSet` into output (Kotlin `mutableMapOf` keeps insertion order, `hashMapOf` does not).
- **C#**: `DateTime.Now`, `DateTime.UtcNow`, `DateTimeOffset.Now`, `new Random()`, `Guid.NewGuid()`, iteration over `Dictionary` or `HashSet` into output, `string.GetHashCode()` (randomized per process).
- **Swift**: `Date()`, `Date.now`, `.random(in:)`, `UUID()`, iteration over `Dictionary` or `Set` (hashing is seeded per process).
- **C, C++**: `time(`, `clock(`, `std::chrono::system_clock::now()`, `rand()`, `std::random_device`, iteration over `std::unordered_map` into output, ordering by pointer values.
- **Dart**: `DateTime.now()`, `Random()`, `Uuid().v4()`; the default `Map` and `Set` keep insertion order, `HashMap` does not.
- **PHP**: `time()`, `date(` without a timestamp, `new DateTime()`, `microtime(`, `rand(`, `mt_rand(`, `random_int(`, `uniqid(`, `wp_generate_uuid4(`; arrays keep insertion order.

**Principle:** same input, same output. Without it there are no snapshot diffs and no golden master.

**Verify:** time in logging, scheduling, timeouts, backoff, animation and frame timing is legitimate; there time is the domain. A clock read that *decides* something inside a loop (an expiry, a rollover, a market session) is a finding: it can only be tested live on that day. An unordered map is a finding only where its iteration order reaches a result, a file or a report; the scan counts every use. Measuring durations is no finding.

## K7: Shared mutable state

**Look for** state that several functions, threads, tasks or components mutate, and where concurrency starts.

- **Python** (scanned): `global` statements, module level mutable dicts and lists (also annotated ones like `CACHE: dict[str, int] = {}`), `threading.Lock/RLock` and the ratio of locks to state objects, and where threads, pools, tasks and processes start.
- **Rust** (scanned): `static mut`, `lazy_static!`, `OnceLock`, `LazyLock`, `OnceCell` with mutable contents, `Mutex`, `RwLock`, `RefCell`, `Cell`; `Arc`, atomics, channels and spawned threads or tasks (the map of who shares what); `unsafe`.
- **TypeScript, JavaScript** (scanned): module level `let` and `var`, module level `new Map/Set`, `[]` and `{}`, writes to `window` or `globalThis`, workers, `setInterval`, `setTimeout`, `queueMicrotask`. State libraries (Redux, Zustand and similar) are explicit state and no finding by themselves.
- **Go**: package level `var` (above all maps and slices), `sync.Mutex`, `sync.RWMutex`, `sync.Map`, `atomic`, `go func`, channels (who owns what), `init()` functions.
- **Java, Kotlin, Scala**: `static` fields that are not `final` or hold mutable collections, `synchronized`, `ReentrantLock`, `volatile`, `Atomic…`, `ConcurrentHashMap`, `ExecutorService`, `Thread`, Kotlin `object` with `var`, mutable `companion object` state, `GlobalScope.launch`, Scala `var`, `scala.collection.mutable`, `Future`, actors.
- **C#**: `static` fields that are not `readonly` or hold mutable collections, `lock (`, `Interlocked`, `ConcurrentDictionary`, `Task.Run`, `Thread`, `Parallel.For`, `[ThreadStatic]`.
- **Swift**: global `var`, `static var`, singletons (`.shared`) with `var` properties, `DispatchQueue`, `Task {`, `NSLock`; an `actor` is explicit, owned state.
- **C, C++**: global and `static` variables that are not `const`, `std::mutex`, `std::atomic`, `std::thread`, `pthread_`, `volatile`, singletons.
- **Dart**: top level `var` and mutable `static` fields, `Isolate.spawn`, `Timer`, broadcast `StreamController`s that carry shared state, singletons.
- **PHP**: `global $x`, `$GLOBALS`, `static $cache` inside functions, static class properties, `$_SESSION`; in WordPress also options and transients as shared state (`update_option`, `set_transient`) and hooks that mutate globals.

**Principle:** chapter 6: model state explicitly and describe transitions as values, instead of mutating a shared tree from everywhere.

**Verify:** mutating data a function created itself, with no reference escaping, is pure (chapter 14, the quicksort example) and no finding. A module level cache with clear ownership, a once-initialized holder of immutable configuration and a lock owned by one worker are no findings; shared, mutated and concurrent is one. A coarse lock alone is only a candidate. It becomes a finding with evidence: measurable contention, long critical sections, deadlock risk across several locks, or readers that can see inconsistent intermediate states.

`unsafe` (Rust) and raw pointers (C, C++) are listed because they can create shared mutable state, but judge what they touch: `std::env::set_var` at startup (unsafe since Rust 2024) or a documented foreign function call is no finding; aliasing mutable data across threads is.

## K8: Open mutable structures instead of value types

**Look for** untyped bags (dictionaries, maps with string keys, JSON objects, `any`) passed through the domain core instead of named, immutable value types.

- **Python** (scanned): raw dicts or `TypedDict(total=False)` passed through the domain core, few `@dataclass(frozen=True)` or `NamedTuple` (the scan counts both sides). Raw dicts built inline have no fixed name; the scan only counts `return {` as a signal. Open the main domain modules and look at what their functions take and return.
- **Rust** (scanned): `serde_json::Value` or `Map`, `json!` and `HashMap<String, …>` as records inside the domain core, instead of structs and enums.
- **TypeScript** (scanned): `any`, `Record<string, …>` and index signatures, `JSON.parse` without validation; `readonly`, `Readonly<>` and `as const` as the positive count. **JavaScript** (scanned): `JSON.parse`; without types, check what the core functions take and return by hand.
- **Go**: `map[string]interface{}`, `map[string]any`, `interface{}` or `any` as parameters, `json.RawMessage` in the core; structs are the value types.
- **Java, Kotlin, Scala**: `Map<String, Object>`, `JsonNode`, `JSONObject` in the core; value types are `record`, Kotlin `data class` with `val`, Scala `case class`.
- **C#**: `Dictionary<string, object>`, `dynamic`, `JObject`, `JsonElement` in the core; value types are `record`, `readonly struct`, `init` properties.
- **Swift**: `[String: Any]`, `Any`, `AnyObject`, `NSDictionary`; value types are `struct` and `enum` with `let`.
- **C, C++**: `void*` payloads, maps of `std::any` or variant bags; value types are structs passed by value or `const&`.
- **Dart**: `Map<String, dynamic>` and `dynamic` in the core; value types are classes with `final` fields.
- **PHP**: associative arrays as records through the core, `stdClass`, `mixed`; value types are classes with `readonly` properties and enums.

**Principle:** immutable data (chapter 3). Open dicts make every function a suspect for silent structural changes.

**Verify:** at serialization boundaries (JSON in and out, configuration, APIs, generic UI props) open structures are normal; in the domain core they are not.

## K9: Duplicated logic

The scan lists groups of functions with identical bodies in every scanned language (ignoring blank lines and common indentation, at least 5 lines; nesting still counts). Groups with the same file name in different folders are probably copies of the code and need an `--exclude`.

It also lists functions with **the same name but a different body** in files that already share identical functions: copies that may have drifted apart. Compare them by hand; a drifted copy is often the real finding. Other near duplicates are not detected: lay suspicious blocks from K1 to K7 side by side by hand. Logic mirrored in two languages on purpose (a backend rule repeated in the frontend) is never found by the scan; ask for it.

**Principle:** abstraction through higher order functions (chapter 2). Four nearly identical worker loops are one function with four parameterizations.

**Verify:** a finding only when the blocks do the same domain work and could drift apart. Two tiny helpers that happen to match are no finding.
