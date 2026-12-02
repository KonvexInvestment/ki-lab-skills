#!/usr/bin/env python3
"""functional-core candidate scan for Python and Rust (read only).

Usage:
  scan.py <repo> [--lang auto|python|rust] [--exclude NAME ...]
                 [--min-lines N] [--top N] [--examples N] [--dup-min N]

Prints counts and sample locations for the checks K1 to K9. The output lists
CANDIDATES, not findings: references/checks.md says how to verify each one.

Standard library only; run it with "python3 -I -S" so no site customization
of any environment runs either. The script never imports or runs project code,
does not follow symbolic links below the root and never writes: git runs
without optional locks. Python files are matched line by line, like grep.
Rust files are matched after comments, string and char literals, use
statements and #[cfg(test)] modules (inline or in their own file) have been
blanked out. Line numbers always refer to the original file.

Inside a git work tree only files git does not ignore are scanned (tracked
and untracked); --all-files walks everything.

Exit codes: 0 scan complete (last line "scan complete: K1 to K9"), 1 usage
error, 2 no Python or Rust files under the root after the excludes, 3 git
could not list the files of a work tree.
"""
from __future__ import annotations

import argparse
import ast
import fnmatch
import hashlib
import os
import re
import stat
import subprocess
import sys
import textwrap
import tokenize
from pathlib import Path

# Directory names that are never scanned: environments, builds, caches, working
# copies (tmp) and tests (tests are judged separately). Matched as globs
# against the directory name only, like grep --exclude-dir.
DEFAULT_EXCLUDES = (
    "venv*", ".venv*", "env", "node_modules", "__pycache__", "site-packages",
    ".tox", ".nox", ".pytest_cache", ".mypy_cache", ".ruff_cache",
    "dist", "build", "target", ".git", "tmp", "tests", "test",
)

LANG_EXT = {"python": ".py", "rust": ".rs"}

# Source files of other languages: named in the header as outside this scan.
OTHER_EXT = {
    ".ts": "TypeScript", ".tsx": "TypeScript", ".mts": "TypeScript", ".cts": "TypeScript",
    ".js": "JavaScript", ".jsx": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript",
    ".vue": "Vue", ".svelte": "Svelte", ".go": "Go", ".java": "Java", ".kt": "Kotlin",
    ".kts": "Kotlin", ".swift": "Swift", ".m": "Objective-C", ".c": "C", ".h": "C/C++",
    ".cc": "C++", ".cpp": "C++", ".hpp": "C++", ".cs": "C#", ".fs": "F#", ".rb": "Ruby",
    ".php": "PHP", ".scala": "Scala", ".dart": "Dart", ".lua": "Lua", ".r": "R", ".R": "R",
    ".jl": "Julia", ".ex": "Elixir", ".exs": "Elixir", ".erl": "Erlang", ".hs": "Haskell",
    ".zig": "Zig", ".sql": "SQL", ".sh": "Shell", ".bash": "Shell", ".zsh": "Shell",
    ".ps1": "PowerShell", ".wgsl": "WGSL", ".glsl": "GLSL", ".hlsl": "HLSL",
    ".metal": "Metal", ".pine": "Pine Script", ".ipynb": "Jupyter notebook",
}

# Files that are legitimate shell (entry points, binaries, build scripts).
ENTRY_RE = re.compile(r"(^|/)(__main__\.py|main\.rs|build\.rs|manage\.py|cli\.py|app\.py)$|(^|/)src/bin/")

# (label, regex, examples shown). Python patterns run on raw lines.
PYTHON_CHECKS = {
    "K1": [
        ("open(", r"\bopen\(", 8),
        ("json.load(", r"json\.load\(", 8),
        ("sqlite3.connect", r"sqlite3\.connect", 8),
        ("requests / urllib", r"(requests\.(get|post|put)|urllib\.request)", 8),
        ("pandas read_*", r"pd\.read_[a-z]+\(", 8),
    ],
    "K2": [
        ("bare except", r"^\s*except\s*:", 8),
        ("except Exception", r"except\s+(Exception|BaseException)\b", 8),
        ("except ...: pass", r"except[^:]*:\s*pass\s*$", 8),
        # "except ...: + pass (next line)" is computed separately.
        ("raise RuntimeError", r"raise\s+RuntimeError", 8),
    ],
    "K3": [
        ("Decimal", r"\bDecimal\b", 3),
        ("float()", r"\bfloat\(", 5),
        ("round(x, n)", r"\bround\([^)]+,\s*[0-9]+\)", 5),
    ],
    "K4": [
        ("print() (outside __main__ and CLIs?)", r"^\s*print\(", 8),
    ],
    "K6": [
        ("datetime.now/today/utcnow", r"(datetime|dt|_dt)\.(now|today|utcnow)\(", 8),
        ("time.time", r"\btime\.time\(\)", 8),
        ("date.today", r"\bdate\.today\(", 8),
        ("random", r"\brandom\.", 8),
        ("uuid4", r"\buuid4\(", 8),
    ],
    "K7": [
        ("global statements", r"^\s*global\s+[a-zA-Z_]", 8),
        ("threading Lock/RLock", r"threading\.(R?Lock)\(", 8),
        ("threads, pools and tasks",
         r"threading\.Thread\(|\b(Thread|Process)PoolExecutor\b|asyncio\.(create_task|gather)\(|multiprocessing\.", 8),
        ("module level dict/list",
         r"^[a-zA-Z_]+\s*(:\s*[a-zA-Z\[\]\., ]+)?\s*=\s*(\{\}|dict\(\)|\[\]|list\(\))\s*$", 8),
    ],
    "K8": [
        ("frozen dataclasses", r"@dataclass\(frozen=True\)", 3),
        ("dataclasses (incl. frozen)", r"@dataclass(\(|\s*$)", 3),
        ("TypedDict total=False", r"TypedDict.*total=False|total=False", 3),
        ("NamedTuple", r"NamedTuple", 3),
        ("return of a dict literal", r"^\s*return\s*\{", 3),
    ],
}

PY_EXCEPT_LINE = re.compile(r"^\s*except[^:]*:\s*(#.*)?$")
PY_PASS_LINE = re.compile(r"^\s*pass\s*(#.*)?$")

# Rust patterns run on masked lines (no comments, literals or test modules).
RUST_CHECKS = {
    "K1": [
        ("file system",
         r"\bstd::fs::|\bfs::(read|read_to_string|read_dir|write|create_dir(_all)?|"
         r"remove_file|remove_dir(_all)?|copy|rename|metadata|File)\b|"
         r"\bFile::(open|create)\b|\bOpenOptions::new\b", 8),
        ("database", r"\b(rusqlite|sqlx|diesel|postgres|redis|mongodb)::|\bConnection::open\w*\(", 8),
        ("network", r"\b(reqwest|ureq|hyper|surf|isahc|tungstenite|tokio_tungstenite)::|"
                    r"\bTcpStream::connect\b|\bUdpSocket::bind\b", 8),
        ("environment variables", r"\benv::var(_os)?\(", 8),
        ("processes", r"\bCommand::new\(", 8),
    ],
    "K2": [
        (".unwrap()", r"\.unwrap\(\)", 8),
        (".expect(", r"\.expect\(", 8),
        ("panic!/unreachable!/todo!/unimplemented!", r"\b(panic|unreachable|todo|unimplemented)!", 8),
        ("let _ = (discarded value)", r"\blet\s+_\s*=", 8),
        (".ok(); (discarded Result)", r"\.ok\(\)\s*;", 8),
        ("Err(_) => {} or ()", r"\bErr\(\s*_\s*\)\s*=>\s*(\{\s*\}|\(\))", 8),
        (".unwrap_or_default()", r"\.unwrap_or_default\(\)", 8),
    ],
    "K3": [
        ("Decimal types", r"\b(rust_decimal|Decimal|BigDecimal)\b", 3),
        ("f64 / f32", r"\bf(64|32)\b", 5),
        (".round()", r"\.round\(\)", 5),
    ],
    "K4": [
        ("print!/println!", r"\bprint(ln)?!", 8),
        ("eprint!/eprintln!", r"\beprint(ln)?!", 8),
        ("dbg!", r"\bdbg!", 8),
    ],
    "K6": [
        ("clock reads (any Type::now)", r"\b[A-Z]\w*::now(_utc|_local)?\(", 8),
        ("randomness", r"\b(rand|fastrand|getrandom)::|\bthread_rng\(", 8),
        ("HashMap/HashSet uses (finding only if iteration reaches output)", r"\bHash(Map|Set)\b", 5),
    ],
    "K7": [
        ("static mut", r"\bstatic\s+mut\b", 8),
        ("lazy and once statics", r"\blazy_static!|\b(OnceLock|LazyLock|OnceCell|Lazy)\b", 8),
        ("Mutex/RwLock", r"\b(Mutex|RwLock)\b", 8),
        ("RefCell/Cell", r"\b(RefCell|Cell)\b", 8),
        ("Arc, atomics, channels, spawned threads and tasks",
         r"\bArc<|\bAtomic[A-Z]\w*\b|\bmpsc::|\bcrossbeam|\b(thread|tokio|async_std)::spawn\b", 8),
        ("unsafe (check what it touches)", r"\bunsafe\b", 8),
    ],
    "K8": [
        ("serde_json::Value/Map, json!", r"\bserde_json::(Value|Map)\b|\bjson!\(", 3),
        ("HashMap<String, ...> as record", r"\bHashMap<\s*String\s*,", 3),
    ],
}

SECTION_TITLES = [
    ("K1", "I/O calls (candidate in calculation code, fine in shell modules)"),
    ("K2", "Error handling"),
    ("K3", "Number types (only relevant where money flows)"),
    ("K4", "Result as side effect"),
    ("K5", "God functions (longest functions)"),
    ("K6", "Nondeterminism"),
    ("K7", "Shared mutable state"),
    ("K8", "Data modelling"),
    ("K9", "Duplicated logic (identical function bodies)"),
]


# ---------------------------------------------------------------- file walk

def excluded(name: str, globs: tuple) -> bool:
    return any(fnmatch.fnmatchcase(name, g) for g in globs)


def file_excluded(rel: str, extra: tuple) -> bool:
    """Extra excludes also match a file name or a relative path (with /)."""
    name = rel.rpartition("/")[2]
    return any(fnmatch.fnmatchcase(rel if "/" in g else name, g) for g in extra)


def walk(root: Path, globs: tuple):
    """Yield (path, ext) for every regular file, pruning excluded directories.

    Symbolic links (to files or directories) are skipped, like grep -r.
    """
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(
            d for d in dirnames
            if not excluded(d, globs) and not os.path.islink(os.path.join(dirpath, d))
        )
        for name in sorted(filenames):
            full = os.path.join(dirpath, name)
            try:
                if not stat.S_ISREG(os.lstat(full).st_mode):
                    continue
            except OSError:
                continue
            yield Path(full), os.path.splitext(name)[1], False


class GitError(Exception):
    pass


def git(root: Path, *args, timeout: int = 120):
    """Run a read only git command; returns the CompletedProcess or None.

    Optional locks are off, so git never rewrites the index (and never runs a
    hook triggered by that); fsmonitor is off as well.
    """
    env = dict(os.environ, GIT_OPTIONAL_LOCKS="0")
    try:
        return subprocess.run(
            ["git", "--no-optional-locks", "-c", "core.fsmonitor=false", *args],
            cwd=root, capture_output=True, timeout=timeout, env=env,
        )
    except (OSError, subprocess.SubprocessError):
        return None


def in_work_tree(root: Path) -> bool:
    r = git(root, "rev-parse", "--is-inside-work-tree", timeout=20)
    return r is not None and r.returncode == 0 and r.stdout.strip() == b"true"


def git_files(root: Path, globs: tuple):
    """Files git does not ignore: (path, ext, untracked) sorted by path.

    Excluded directory names apply to every path component; symbolic links,
    special files and files missing from the working tree are skipped.
    Raises GitError when git cannot list the files.
    """
    listed = {}
    for flag, untracked in (("--cached", False), ("--others", True)):
        extra = ["--exclude-standard"] if untracked else []
        r = git(root, "ls-files", "-z", flag, *extra)
        if r is None or r.returncode != 0:
            msg = "" if r is None else r.stderr.decode("utf-8", "replace").strip()
            raise GitError(msg or "git ls-files failed")
        for rel in r.stdout.decode("utf-8", errors="surrogateescape").split("\0"):
            if rel and rel not in listed:
                listed[rel] = untracked
    out = []
    for rel, untracked in listed.items():
        parts = rel.split("/")
        if any(excluded(p, globs) for p in parts[:-1]):
            continue
        if any(os.path.islink(root.joinpath(*parts[:k])) for k in range(1, len(parts))):
            continue
        full = root.joinpath(*parts)
        try:
            if not stat.S_ISREG(os.lstat(full).st_mode):
                continue
        except OSError:
            continue
        out.append((full, os.path.splitext(parts[-1])[1], untracked))
    out.sort(key=lambda e: e[0].relative_to(root).as_posix())
    return out


def read_text(path: Path) -> str:
    return path.read_bytes().decode("utf-8", errors="replace")


def read_python(path: Path) -> str:
    """Decode with the encoding Python itself would use (BOM, coding cookie)."""
    data = path.read_bytes()
    try:
        encoding, _ = tokenize.detect_encoding(iter(data.splitlines(True)).__next__)
    except (SyntaxError, LookupError):
        encoding = "utf-8"
    try:
        return data.decode(encoding, errors="replace")
    except LookupError:
        return data.decode("utf-8", errors="replace")


def split_lines(text: str) -> list:
    """Split like grep: only on \\n, no empty last line after a final newline."""
    lines = text.split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    return lines


# ------------------------------------------------------------- Rust masking

RAW_STR = re.compile(r'(?:b|c)?r(#*)"')
CFG_TEST_MOD = re.compile(
    r"#\s*\[\s*cfg\s*\(\s*test\s*\)\s*\]\s*"
    r"(?:#\s*\[[^\]]*\]\s*)*"
    r"(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+\w+\s*\{"
)
CFG_TEST_DECL = re.compile(
    r"#\s*\[\s*cfg\s*\(\s*test\s*\)\s*\]\s*"
    r"((?:#\s*\[[^\]]*\]\s*)*)"
    r"(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+(\w+)\s*;"
)
PATH_ATTR = re.compile(r'#\s*\[\s*path\s*=\s*"([^"]*)"\s*\]')
FN_RE = re.compile(r"\bfn\s+([A-Za-z_][A-Za-z0-9_]*)")
USE_STMT = re.compile(r"(?m)^[ \t]*(?:pub(?:\s*\([^)]*\))?\s+)?use\b[^;]*;")


def _blank(out: list, start: int, end: int) -> None:
    for k in range(start, min(end, len(out))):
        if out[k] != "\n":
            out[k] = " "


def mask_rust(src: str) -> str:
    """Blank comments and the contents of string and char literals.

    Keeps every newline and the length of the text, so offsets and line
    numbers stay valid. Lifetimes and labels ('a) are left alone.
    """
    out = list(src)
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        if c == "/" and src.startswith("//", i):
            j = src.find("\n", i)
            j = n if j < 0 else j
            _blank(out, i, j)
            i = j
            continue
        if c == "/" and src.startswith("/*", i):
            depth, j = 1, i + 2
            while j < n and depth:
                if src.startswith("/*", j):
                    depth, j = depth + 1, j + 2
                elif src.startswith("*/", j):
                    depth, j = depth - 1, j + 2
                else:
                    j += 1
            _blank(out, i, j)
            i = j
            continue
        if c in "bcr" and (i == 0 or not (src[i - 1].isalnum() or src[i - 1] == "_")):
            m = RAW_STR.match(src, i)
            if m:
                close = '"' + m.group(1)
                j = src.find(close, m.end())
                j = n if j < 0 else j
                _blank(out, m.end(), j)
                i = j + len(close)
                continue
        if c == '"':
            j = i + 1
            while j < n and src[j] != '"':
                j += 2 if src[j] == "\\" else 1
            _blank(out, i + 1, j)
            i = j + 1
            continue
        if c == "'":
            if i + 1 < n and src[i + 1] == "\\":
                j = src.find("'", i + 3)
                j = n if j < 0 else j
                _blank(out, i + 1, j)
                i = j + 1
                continue
            if i + 2 < n and src[i + 2] == "'" and src[i + 1] != "\n":
                _blank(out, i + 1, i + 2)
                i += 3
                continue
        i += 1
    return "".join(out)


def match_brace(masked: str, open_idx: int) -> int:
    """Index of the '}' that closes the '{' at open_idx (or len-1)."""
    depth = 0
    for k in range(open_idx, len(masked)):
        ch = masked[k]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return k
    return len(masked) - 1


def strip_test_modules(masked: str) -> str:
    """Blank inline #[cfg(test)] modules and every use statement."""
    out = list(masked)
    covered_until = -1
    for m in CFG_TEST_MOD.finditer(masked):
        if m.start() <= covered_until:
            continue
        end = match_brace(masked, m.end() - 1)
        _blank(out, m.start(), end + 1)
        covered_until = end
    stripped = "".join(out)
    out = list(stripped)
    for m in USE_STMT.finditer(stripped):
        _blank(out, m.start(), m.end())
    return "".join(out)


def rust_test_files(root: Path, files: list) -> set:
    """Paths (relative, posix) of out of line test modules and their folders.

    For `#[cfg(test)] mod name;` in a file F the module lives in name.rs or
    name/mod.rs next to F when F is lib.rs, main.rs, mod.rs or a binary under
    bin/, otherwise in the folder named after F. A #[path] attribute wins.
    Returned entries ending in "/" stand for whole folders.
    """
    found = set()
    for path, ext, _ in files:
        if ext != ".rs":
            continue
        raw = read_text(path)
        masked = mask_rust(raw)
        rel = path.relative_to(root).as_posix()
        folder, _, fname = rel.rpartition("/")
        is_root = fname in ("lib.rs", "main.rs", "mod.rs") or folder.rpartition("/")[2] == "bin"
        base = folder if is_root else (folder + "/" if folder else "") + fname[:-3]
        prefix = base + "/" if base else ""
        for m in CFG_TEST_DECL.finditer(masked):
            attrs = raw[m.start(1):m.end(1)]
            pa = PATH_ATTR.search(attrs)
            if pa:
                target = os.path.normpath((folder + "/" if folder else "") + pa.group(1)).replace("\\", "/")
                found.add(target)
                continue
            name = m.group(2)
            found.add(prefix + name + ".rs")
            found.add(prefix + name + "/")
    return found


def rust_functions(raw: str, masked: str):
    """Yield (name, start_line, length, body_text) for every fn with a body."""
    line_starts = [0]
    for k, ch in enumerate(masked):
        if ch == "\n":
            line_starts.append(k + 1)

    def line_of(idx: int) -> int:
        lo, hi = 0, len(line_starts) - 1
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if line_starts[mid] <= idx:
                lo = mid
            else:
                hi = mid - 1
        return lo + 1

    for m in FN_RE.finditer(masked):
        depth = 0
        body = None
        k = m.end()
        while k < len(masked):
            ch = masked[k]
            if ch in "([":
                depth += 1
            elif ch in ")]":
                depth -= 1
            elif depth == 0 and ch == ";":
                break
            elif depth == 0 and ch == "{":
                before = masked[:k].rstrip()[-1:]
                if before in ("<", ",", "="):
                    k = match_brace(masked, k) + 1   # const generic block
                    continue
                body = k
                break
            k += 1
        if body is None:
            continue
        end = match_brace(masked, body)
        start_line = line_of(m.start())
        end_line = line_of(end)
        yield m.group(1), start_line, end_line - start_line + 1, raw[body + 1:end]


# --------------------------------------------------------- Python functions

def python_functions(tree, lines: list):
    """Yield (name, start_line, length, body_text), like the AST walk."""
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            end = getattr(node, "end_lineno", node.lineno)
            first = node.body[0].lineno if node.body else end
            body = "\n".join(lines[first - 1:end])
            yield node.name, node.lineno, end - node.lineno + 1, body


def body_key(body: str, minimum: int):
    """Digest of a body without blank lines and common indentation.

    Relative indentation stays, so a statement inside an if and the same
    statement outside it do not compare equal.
    """
    lines = [ln.rstrip() for ln in body.expandtabs(4).split("\n") if ln.strip()]
    if len(lines) < minimum:
        return None, len(lines)
    norm = textwrap.dedent("\n".join(lines))
    digest = hashlib.sha256(norm.encode("utf-8")).hexdigest()
    return digest, len(lines)


# ------------------------------------------------------------------ scanning

def drift_candidates(res, groups) -> list:
    """Functions with one name but different bodies across files that share
    at least one identical function: copies that may have drifted apart."""
    shared = {frozenset(e[3] for e in g) for g in groups}
    by_name = {}
    for name, loc, rel, digest in res.all_functions:
        by_name.setdefault(name, []).append((rel, loc, digest))
    out = []
    for name, entries in sorted(by_name.items()):
        for files in shared:
            inside = [e for e in entries if e[0] in files]
            if len({e[0] for e in inside}) >= 2 and len({e[2] for e in inside}) >= 2:
                out.append((name, sorted(e[1] for e in inside)))
                break
    return out


class LangResult:
    def __init__(self, lang: str):
        self.lang = lang
        self.files = 0
        self.untracked = 0
        self.hits = {}          # label -> list of "path:line: code"
        self.functions = []     # (length, loc, name)
        self.bodies = {}        # digest -> list of (norm_len, loc, name, rel)
        self.all_functions = []  # (name, loc, rel, full digest) for drift detection
        self.skipped = []       # unparsable files

    def add(self, label: str, entry: str) -> None:
        self.hits.setdefault(label, []).append(entry)


def scan_python(path: Path, rel: str, res: LangResult, args) -> None:
    text = read_python(path)
    lines = split_lines(text)
    for key, checks in PYTHON_CHECKS.items():
        for label, pattern, _ in checks:
            rx = _compiled(pattern)
            for no, line in enumerate(lines, 1):
                if rx.search(line):
                    res.add(label, f"{rel}:{no}: {line.strip()}")
    label = "except ...: + pass (next line)"
    res.hits.setdefault(label, [])
    for no in range(len(lines) - 1):
        if PY_EXCEPT_LINE.search(lines[no]) and PY_PASS_LINE.search(lines[no + 1]):
            res.add(label, f"{rel}:{no + 2}: {lines[no + 1].strip()}")
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError, RecursionError) as exc:
        lineno = getattr(exc, "lineno", None)
        msg = getattr(exc, "msg", None) or type(exc).__name__
        res.skipped.append(f"{rel}: {msg}" + (f" (line {lineno})" if lineno else ""))
        return
    for name, start, length, body in python_functions(tree, text.split("\n")):
        loc = f"{rel}:{start}"
        if length >= args.min_lines:
            res.functions.append((length, loc, name))
        res.all_functions.append((name, loc, rel, body_key(body, 1)[0]))
        digest, norm_len = body_key(body, args.dup_min)
        if digest:
            res.bodies.setdefault(digest, []).append((norm_len, loc, name, rel))


def scan_rust(path: Path, rel: str, res: LangResult, args) -> None:
    raw = read_text(path)
    masked = strip_test_modules(mask_rust(raw))
    raw_lines = split_lines(raw)
    masked_lines = split_lines(masked)
    for key, checks in RUST_CHECKS.items():
        for label, pattern, _ in checks:
            rx = _compiled(pattern)
            for no, line in enumerate(masked_lines, 1):
                if rx.search(line):
                    shown = raw_lines[no - 1].strip() if no <= len(raw_lines) else ""
                    res.add(label, f"{rel}:{no}: {shown}")
    for name, start, length, body in rust_functions(raw, masked):
        loc = f"{rel}:{start}"
        if length >= args.min_lines:
            res.functions.append((length, loc, name))
        res.all_functions.append((name, loc, rel, body_key(body, 1)[0]))
        digest, norm_len = body_key(body, args.dup_min)
        if digest:
            res.bodies.setdefault(digest, []).append((norm_len, loc, name, rel))


_RX_CACHE = {}


def _compiled(pattern: str):
    rx = _RX_CACHE.get(pattern)
    if rx is None:
        rx = _RX_CACHE[pattern] = re.compile(pattern)
    return rx


# ------------------------------------------------------------------- output

def entry_tag(rel: str) -> str:
    return "  [entry point]" if ENTRY_RE.search(rel) else ""


def print_hits(res: LangResult, label: str, default_max: int, override) -> None:
    hits = res.hits.get(label, [])
    shown = override if override is not None else default_max
    print(f"{label}: {len(hits)} hits")
    for entry in hits[:shown]:
        print(f"    {entry}")
    if len(hits) > shown:
        print(f"    ... {len(hits) - shown} more")
        per_file = {}
        for entry in hits:
            f = entry.split(":", 1)[0]
            per_file[f] = per_file.get(f, 0) + 1
        top = sorted(per_file.items(), key=lambda kv: (-kv[1], kv[0]))
        parts = [f"{f}{entry_tag(f)} ({n})" for f, n in top[:6]]
        more = f", {len(top) - 6} more files" if len(top) > 6 else ""
        print(f"    by file: {', '.join(parts)}{more}")


def print_section(key: str, results: list, args) -> None:
    for res in results:
        print(f"[{res.lang}]")
        if key == "K5":
            rows = sorted(res.functions, reverse=True)
            if not rows:
                print(f"No function with {args.min_lines} lines or more.")
            else:
                print(f"Functions with {args.min_lines} lines or more (top {args.top}):")
                for length, loc, name in rows[:args.top]:
                    print(f"  {length:>6}  {loc}  {name}{entry_tag(loc.rsplit(':', 1)[0])}")
                if len(rows) > args.top:
                    print(f"  ... {len(rows) - args.top} more with {args.min_lines} lines or more")
            if res.skipped:
                print(f"Skipped, could not be parsed: {len(res.skipped)} file(s)")
                for entry in res.skipped[:10]:
                    print(f"  {entry}")
            continue
        if key == "K9":
            groups = [g for g in res.bodies.values() if len(g) > 1]
            groups.sort(key=lambda g: (-g[0][0], -len(g), g[0][1]))
            print(f"Groups of identical function bodies with {args.dup_min} lines or more: {len(groups)}")
            for g in groups[:args.top]:
                names = {e[3].rpartition("/")[2] for e in g}
                dirs = {e[3].rpartition("/")[0] for e in g}
                hint = ""
                if len(names) == 1 and len(dirs) > 1:
                    hint = "  (same file name in different folders: probably a copy, consider --exclude)"
                print(f"  {g[0][0]} lines, {len(g)} places{hint}")
                for norm_len, loc, name, _ in sorted(g, key=lambda e: e[1]):
                    print(f"      {loc}  {name}")
            if len(groups) > args.top:
                print(f"  ... {len(groups) - args.top} more groups")
            drift = drift_candidates(res, groups)
            if drift:
                print("Same name, different body, in files that already share identical functions (possible drift):")
                for name, places in drift[:args.top]:
                    print(f"  {name}: " + ", ".join(places))
            continue
        checks = PYTHON_CHECKS if res.lang == "python" else RUST_CHECKS
        for label, _, default_max in checks.get(key, []):
            print_hits(res, label, default_max, args.examples)
            if res.lang == "python" and label == "except ...: pass":
                print_hits(res, "except ...: + pass (next line)", 8, args.examples)


DEP_SECTION = re.compile(r"^\[(?:target\.[^\]]+\.)?(?:dev-|build-)?dependencies\]\s*$")
DEP_DEV = re.compile(r"^\[(?:target\.[^\]]+\.)?(?:dev-|build-)dependencies\]")


def dependencies(root: Path, files: list) -> list:
    """Declared runtime dependencies, so I/O libraries the patterns do not know
    can be searched by hand. Cargo.toml [dependencies] and requirements*.txt."""
    cargo, pip = set(), set()
    for path, _, _ in files:
        name = path.name
        if name == "Cargo.toml":
            section = None
            for line in read_text(path).splitlines():
                t = line.strip()
                if t.startswith("["):
                    section = "deps" if DEP_SECTION.match(t) and not DEP_DEV.match(t) else None
                    m = re.match(r"^\[(?:target\.[^\]]+\.)?dependencies\.([A-Za-z0-9_-]+)\]", t)
                    if m:
                        cargo.add(m.group(1))
                    continue
                if section == "deps":
                    m = re.match(r"^([A-Za-z0-9_-]+)\s*(\.\s*\w+\s*)?=", t)
                    if m:
                        cargo.add(m.group(1))
        elif re.match(r"requirements.*\.txt$", name):
            for line in read_text(path).splitlines():
                m = re.match(r"^\s*([A-Za-z0-9_.-]+)", line)
                if m and not line.lstrip().startswith(("#", "-")):
                    pip.add(m.group(1).lower())
    out = []
    if cargo:
        out.append(("Cargo.toml", sorted(cargo)))
    if pip:
        out.append(("requirements", sorted(pip)))
    return out


def git_state(root: Path, untracked: int) -> str:
    head = git(root, "rev-parse", "--short", "HEAD", timeout=20)
    if head is None or head.returncode != 0:
        return "not a git repository or no commit"
    text = head.stdout.decode("utf-8", "replace").strip()
    status = git(root, "status", "--porcelain", "--untracked-files=no", timeout=60)
    if status is None or status.returncode != 0:
        return text + ", working tree state unknown"
    changed = len([ln for ln in status.stdout.decode("utf-8", "replace").splitlines() if ln.strip()])
    notes = []
    if changed:
        notes.append(f"{changed} tracked file(s) changed")
    if untracked:
        notes.append(f"{untracked} untracked source file(s) scanned")
    if not notes:
        return text + ", clean"
    return text + ", " + ", ".join(notes) + ", counts include them"


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        self.print_usage(sys.stderr)
        print(f"{self.prog}: error: {message}", file=sys.stderr)
        sys.exit(1)


def main(argv=None) -> int:
    ap = _Parser(description="functional-core candidate scan (read only)")
    ap.add_argument("root", type=Path)
    ap.add_argument("--lang", choices=["auto", "python", "rust"], default="auto")
    ap.add_argument("--exclude", action="append", default=[], metavar="NAME",
                    help="extra directory name or glob to skip (repeatable)")
    ap.add_argument("--min-lines", type=int, default=100,
                    help="K5: minimum function length in lines (default 100)")
    ap.add_argument("--top", type=int, default=25, help="K5 and K9: entries shown (default 25)")
    ap.add_argument("--examples", type=int, default=None,
                    help="examples shown per pattern (default 3 to 8 depending on the check)")
    ap.add_argument("--dup-min", type=int, default=5,
                    help="K9: minimum non empty body lines (default 5)")
    ap.add_argument("--all-files", action="store_true",
                    help="walk every file, including files git ignores "
                         "(default inside a git repository: only files git does not ignore)")
    args = ap.parse_args(argv)
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace", newline="\n")

    root = args.root
    if not root.is_dir():
        print(f"Not a directory: {root}", file=sys.stderr)
        return 1
    link_note = ""
    if root.is_symlink():
        link_note = f" (symbolic link to {root.resolve()})"

    globs = DEFAULT_EXCLUDES + tuple(args.exclude)
    wanted = ["python", "rust"] if args.lang == "auto" else [args.lang]
    results = {lang: LangResult(lang) for lang in wanted}
    others = {}
    if not args.all_files and in_work_tree(root):
        try:
            files = git_files(root, globs)
        except GitError as exc:
            print(f"git could not list the files: {exc}. Use --all-files to walk every file.", file=sys.stderr)
            return 3
        source = "files git does not ignore"
    else:
        files = list(walk(root, globs))
        source = "all files"
    files = [f for f in files if not file_excluded(f[0].relative_to(root).as_posix(), tuple(args.exclude))]
    test_files = rust_test_files(root, files) if "rust" in wanted else set()
    skipped_tests = 0
    for path, ext, untracked in files:
        rel = path.relative_to(root).as_posix()
        lang = next((l for l in wanted if LANG_EXT[l] == ext), None)
        if lang == "rust" and (rel in test_files or any(
                t.endswith("/") and rel.startswith(t) for t in test_files)):
            skipped_tests += 1
            continue
        if lang in results:
            results[lang].files += 1
            results[lang].untracked += int(untracked)
            (scan_python if lang == "python" else scan_rust)(path, rel, results[lang], args)
        elif ext in OTHER_EXT or ext in LANG_EXT.values():
            name = OTHER_EXT.get(ext) or next(l for l, e in LANG_EXT.items() if e == ext).capitalize()
            others[name] = others.get(name, 0) + 1

    active = [r for r in results.values() if r.files]
    if not active:
        hint = "" if args.all_files else " (inside a git work tree ignored files are skipped; --all-files includes them)"
        print(f"No {' or '.join(wanted)} files under {root} after the excludes{hint}.", file=sys.stderr)
        return 2

    print(f"functional-core scan: {root}{link_note}")
    print(f"Commit: {git_state(root, sum(r.untracked for r in active))}")
    print(f"Files: {source}")
    print("Languages: " + ", ".join(f"{r.lang} ({r.files} files)" for r in active))
    print("Not scanned: " + (", ".join(f"{k} ({v} files)" for k, v in sorted(others.items())) or "none"))
    if skipped_tests:
        print(f"Rust #[cfg(test)] modules in their own files, skipped: {skipped_tests} file(s)")
    deps = dependencies(root, files)
    for kind, names in deps:
        print(f"Dependencies ({kind}): {', '.join(names)}")
    print("Extra excludes: " + (", ".join(args.exclude) if args.exclude else "none"))
    for key, title in SECTION_TITLES:
        print(f"\n== {key}: {title} ==")
        print_section(key, active, args)
    print("\nscan complete: K1 to K9")
    return 0


if __name__ == "__main__":
    sys.exit(main())
