#!/usr/bin/env python3
"""refactoring-audit candidate scan (read only).

Usage:
  scan.py <repo> [--lang auto|LANG] [--exclude NAME ...] [--min-lines N]
                 [--top N] [--examples N] [--dup-min N] [--all-files]
                 [--list-functions]

Prints counts and sample locations for the checks K1 to K9. The output lists
CANDIDATES, not findings: references/checks.md says how to verify each one.

Languages: all checks for Python, Rust, TypeScript and JavaScript; function
lengths (K5) and duplicated functions (K9) for Go, Java, Kotlin, C#, Swift,
C and C++, Scala, Dart and PHP. Other files are counted under "Not scanned".

Standard library only; run it with "python3 -I -S" so no site customization
of any environment runs either. The script never imports or runs project code,
does not follow symbolic links below the root and never writes: git runs
without optional locks. Python files are matched line by line, like grep.
All other languages are matched after comments and the contents of string
literals have been blanked out (in Rust also use statements and #[cfg(test)]
modules, inline or in their own file). Line numbers always refer to the
original file.

Inside a git work tree only files git does not ignore are scanned (tracked
and untracked); --all-files walks everything.

Exit codes: 0 scan complete (last line "scan complete: K1 to K9"), 1 usage
error, 2 no supported source files under the root after the excludes, 3 git
could not list the files of a work tree.
"""
from __future__ import annotations

import argparse
import ast
import fnmatch
import hashlib
import json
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
    "dist", "build", "target", ".git", "tmp", "tests", "test", "vendor",
)

# Source files of languages the scan does not read: named in the header.
OTHER_EXT = {
    ".vue": "Vue", ".svelte": "Svelte", ".fs": "F#", ".rb": "Ruby", ".lua": "Lua",
    ".r": "R", ".R": "R", ".jl": "Julia", ".ex": "Elixir", ".exs": "Elixir",
    ".erl": "Erlang", ".hs": "Haskell", ".zig": "Zig", ".sql": "SQL", ".sh": "Shell",
    ".bash": "Shell", ".zsh": "Shell", ".ps1": "PowerShell", ".wgsl": "WGSL",
    ".glsl": "GLSL", ".hlsl": "HLSL", ".metal": "Metal", ".pine": "Pine Script",
    ".ipynb": "Jupyter notebook", ".pl": "Perl", ".clj": "Clojure", ".ml": "OCaml",
    ".nim": "Nim", ".v": "V or Verilog", ".sol": "Solidity", ".groovy": "Groovy",
}

# Files that are legitimate shell (entry points, binaries, build scripts).
ENTRY_RE = re.compile(
    r"(^|/)(__main__\.py|main\.(rs|go|c|cc|cpp|swift|dart|kt|ts|tsx|js|mjs)|build\.rs|manage\.py"
    r"|cli\.(py|ts|js|mjs)|app\.py|server\.(ts|js|mjs)|Program\.cs|Main\.(java|kt)|index\.php)$"
    r"|(^|/)(src/bin|bin|cmd)/")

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
        ("frozen dataclasses", r"@dataclass\([^)]*\bfrozen\s*=\s*True\b", 3),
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

_JS_IO_MODULES = (r"(node:)?(fs|fs/promises|child_process|net|http|https|http2|dgram|worker_threads|readline)"
                  r"|@tauri-apps/[\w/-]+|electron|axios|ws|undici|node-fetch|got|ky|better-sqlite3|sqlite3"
                  r"|pg|mysql2?|mongodb|mongoose|ioredis|redis|@prisma/client|@supabase/[\w/-]+|firebase(/[\w/-]+)?")
JS_IO_IMPORT = (r"^\s*(import\b|export\b|\}).*\bfrom\s*['\"](" + _JS_IO_MODULES + r")['\"]"
                r"|^\s*import\s*['\"](" + _JS_IO_MODULES + r")['\"]"
                r"|\b(import|require)\(\s*['\"](" + _JS_IO_MODULES + r")['\"]\s*\)")

# TypeScript and JavaScript patterns run on masked lines; a fourth field
# "multi" runs the pattern over the whole masked file, "raw" on raw lines.
JS_CHECKS = {
    "K1": [
        ("fetch / XMLHttpRequest / axios", r"\bfetch\(|\bXMLHttpRequest\b|\baxios\b", 8),
        ("WebSocket / EventSource", r"\bnew\s+(WebSocket|EventSource)\(", 8),
        ("browser storage", r"\b(localStorage|sessionStorage|indexedDB)\b", 8),
        ("file system (node)",
         r"(?<![\w$])(readFileSync|readFile|writeFileSync|writeFile|appendFileSync|appendFile|"
         r"readdirSync|readdir|createReadStream|createWriteStream|mkdirSync|existsSync|statSync|"
         r"unlinkSync|rmSync)\(", 8),
        ("environment variables", r"\bprocess\.env\b|\bimport\.meta\.env\b", 8),
        ("processes", r"(?<![\w$.])(execSync|execFileSync|spawnSync|execFile|spawn|exec)\(", 8),
        ("IPC invoke( (Tauri, Electron)", r"(?<![\w$.])invoke\s*(<[^>()]*>)?\(|\bipcRenderer\.", 8),
        ("I/O modules imported (wrappers defined there are I/O too)", JS_IO_IMPORT, 8, "raw"),
    ],
    "K2": [
        ("empty catch block", r"\bcatch\s*(\([^)]*\))?\s*\{\s*\}", 8, "multi"),
        (".catch(() => {}) or => undefined/null",
         r"\.catch\(\s*(\(\s*[\w$]*\s*\)|[\w$]+)\s*=>\s*(\{\s*\}|undefined\b|null\b|void\s+0)\s*\)", 8, "multi"),
        ("non-null assertion (!)", r"[\w$)\]]!(?=\s*[.\[;,)])", 8),
        ("void <call> (result discarded)", r"\bvoid\s+[\w$.]+\(", 8),
        ("fallback to 0 or empty string (?? 0, || 0, ?? '')", r"(\?\?|\|\|)\s*(0|''|\"\"|``)(?![\w.])", 8),
        ("type errors suppressed (@ts-ignore, @ts-expect-error)", r"@ts-(ignore|expect-error|nocheck)\b", 8, "raw"),
    ],
    "K3": [
        ("exact decimal types (Decimal, Big, Dinero)", r"\b(Decimal|Big|BigNumber|Dinero|dinero)\b", 3),
        ("parseFloat / Number(", r"\bparseFloat\(|\bNumber\(", 5),
        (".toFixed(", r"\.toFixed\(", 5),
        ("Math.round scaling", r"\bMath\.round\([^)]*\*\s*10+\b", 5),
    ],
    "K4": [
        ("console output", r"\bconsole\.(log|info|warn|error|debug|table|dir)\(", 8),
        ("alert / document.write", r"(?<![\w$.])alert\(|\bdocument\.write(ln)?\(", 8),
    ],
    "K6": [
        ("Date.now / new Date()", r"\bDate\.now\(|\bnew\s+Date\(\s*\)", 8),
        ("performance.now", r"\bperformance\.now\(", 8),
        ("Math.random", r"\bMath\.random\(", 8),
        ("random ids (randomUUID, getRandomValues, uuid, nanoid)",
         r"\bcrypto\.(randomUUID|getRandomValues)\(|\b(uuidv4|v4|nanoid)\(", 8),
    ],
    "K7": [
        ("module level let/var", r"^(export\s+)?(let|var)\s", 8),
        ("module level mutable containers",
         r"^(export\s+)?const\s+[\w$]+(\s*:[^=]+)?\s*=\s*(new\s+(Map|Set|WeakMap|Array)\b|\[\s*\]|\{\s*\})", 8),
        ("writes to global objects", r"\b(window|globalThis|global|self)\.[\w$]+\s*=(?![=>])", 8),
        ("workers, intervals and timeouts", r"\bnew\s+(Shared)?Worker\(|\bset(Interval|Timeout)\(|\bqueueMicrotask\(", 8),
    ],
    "K8": [
        ("any (type escape)", r":\s*any\b|\bas\s+any\b|<any>", 3),
        ("Record<string, ...> and index signatures", r"\bRecord<\s*string\s*,|\[\s*[\w$]+\s*:\s*string\s*\]\s*:", 3),
        ("JSON.parse (shape unchecked)", r"\bJSON\.parse\(", 3),
        ("readonly, Readonly<>, as const", r"\breadonly\b|\bReadonly(Array)?<|\bas\s+const\b", 3),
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


def normalize_excludes(values) -> tuple:
    """a\\b, ./a/b and a/b/ all mean a/b."""
    out = []
    for v in values:
        v = v.replace("\\", "/").strip()
        while v.startswith("./"):
            v = v[2:]
        v = v.rstrip("/")
        if v:
            out.append(v)
    return tuple(out)


def file_excluded(rel: str, extra: tuple) -> bool:
    """Extra excludes also match a file name, or with / a relative path to a
    file or a folder (everything below it)."""
    name = rel.rpartition("/")[2]
    for g in extra:
        if "/" in g:
            if fnmatch.fnmatchcase(rel, g) or fnmatch.fnmatchcase(rel, g + "/*"):
                return True
        elif fnmatch.fnmatchcase(name, g):
            return True
    return False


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
    """UTF-8 without BOM, line ends as \\n (masks look at the character before \\n)."""
    return path.read_bytes().decode("utf-8-sig", errors="replace").replace("\r\n", "\n")


def read_python(path: Path) -> str:
    """Decode with the encoding Python itself would use (BOM, coding cookie)."""
    data = path.read_bytes()
    try:
        encoding, _ = tokenize.detect_encoding(iter(data.splitlines(True)).__next__)
    except (SyntaxError, LookupError):
        encoding = "utf-8"
    try:
        text = data.decode(encoding, errors="replace")
    except LookupError:
        text = data.decode("utf-8", errors="replace")
    return text.replace("\r\n", "\n")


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
        depth = angle = 0
        body = None
        k = m.end()
        while k < len(masked):
            ch = masked[k]
            if ch in "([":
                depth += 1
            elif ch in ")]":
                depth -= 1
            elif ch == "<":
                angle += 1
            elif ch == ">" and angle and masked[k - 1] not in "-=":
                angle -= 1
            elif depth == 0 and ch == ";":
                break
            elif depth == 0 and ch == "{":
                before = masked[:k].rstrip()[-1:]
                if angle and before in ("<", ",", "="):
                    k = match_brace(masked, k) + 1   # const generic block
                    continue
                body = k                             # also after 'where T: Clone,'
                break
            k += 1
        if body is None:
            continue
        end = match_brace(masked, body)
        start_line = line_of(m.start())
        end_line = line_of(end)
        yield m.group(1), start_line, end_line - start_line + 1, raw[body + 1:end]


# ------------------------------------------------------ tokens (JS and brace)

ANON = "<anonymous>"
TOKEN_RE = re.compile(
    r"(?P<id>[A-Za-z_$\u0080-￿][\w$\u0080-￿]*)"
    r"|(?P<num>\d[\w.]*)"
    r"|(?P<op>=>|->|::|\?\.|[^\s\w])"
)


class Tokens:
    """Tokens of a masked text with matching brackets and line numbers."""

    def __init__(self, masked: str):
        self.kind, self.text, self.pos = [], [], []
        for m in TOKEN_RE.finditer(masked):
            self.kind.append(m.lastgroup)
            self.text.append(m.group())
            self.pos.append(m.start())
        self.n = len(self.text)
        self.match = {}
        self.parent = [-1] * self.n      # innermost open '{' around each token
        self.inner = [-1] * self.n       # innermost open bracket of any kind
        stack = []                       # (index, innermost '{' at or below)
        pairs = {")": "(", "]": "[", "}": "{"}
        for i, s in enumerate(self.text):
            self.parent[i] = stack[-1][1] if stack else -1
            self.inner[i] = stack[-1][0] if stack else -1
            if self.kind[i] != "op":
                continue
            if s in "([{":
                stack.append((i, i if s == "{" else self.parent[i]))
            elif s in pairs:
                k = len(stack) - 1
                while k >= 0 and self.text[stack[k][0]] != pairs[s]:
                    k -= 1
                if k >= 0:
                    j = stack[k][0]
                    del stack[k:]
                    self.match[i] = j
                    self.match[j] = i
        self.line_starts = [0]
        for k, ch in enumerate(masked):
            if ch == "\n":
                self.line_starts.append(k + 1)

    def t(self, i: int) -> str:
        return self.text[i] if 0 <= i < self.n else ""

    def is_id(self, i: int) -> bool:
        return 0 <= i < self.n and self.kind[i] == "id"

    def line(self, i: int) -> int:
        idx = self.pos[i]
        lo, hi = 0, len(self.line_starts) - 1
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if self.line_starts[mid] <= idx:
                lo = mid
            else:
                hi = mid - 1
        return lo + 1

    def angle_end(self, k: int):
        """Index after the '>' that closes the '<' at k, or None."""
        depth = 0
        while k < self.n:
            s = self.text[k]
            if s == "<":
                depth += 1
            elif s == ">":
                depth -= 1
                if depth == 0:
                    return k + 1
            elif s in "([{":
                c = self.match.get(k)
                if c is None:
                    return None
                k = c
            elif s in (";", ")", "]", "}"):
                return None
            k += 1
        return None

    def angle_start(self, k: int):
        """Index of the '<' that opens the '>' at k, or None."""
        depth = 0
        while k >= 0:
            s = self.text[k]
            if s == ">":
                depth += 1
            elif s == "<":
                depth -= 1
                if depth == 0:
                    return k
            elif s in ")]}":
                o = self.match.get(k)
                if o is None:
                    return None
                k = o
            elif s in (";", "(", "[", "{"):
                return None
            k -= 1
        return None


def _emit(out: list, seen: set, toks: Tokens, raw: str, name: str, start: int, open_i: int, close_i=None):
    close = toks.match.get(open_i) if close_i is None else close_i
    if close is None or open_i in seen:
        return
    seen.add(open_i)
    sl, el = toks.line(start), toks.line(close)
    out.append((toks.pos[start], name, sl, el - sl + 1, raw[toks.pos[open_i] + 1:toks.pos[close]]))


# ------------------------------------------------- JavaScript and TypeScript

JS_EXT = {".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
          ".ts": "typescript", ".tsx": "typescript", ".mts": "typescript", ".cts": "typescript"}
JS_REGEX_AFTER_WORDS = {"return", "typeof", "instanceof", "in", "of", "new", "delete", "void",
                        "throw", "case", "do", "else", "yield", "await"}
JS_REGEX_AFTER_CHARS = set("(,=:[!&|?{};+-*%~^")
JS_NOT_METHOD = {"if", "for", "while", "switch", "catch", "with", "function", "super", "else"}
JS_STATEMENT_WORDS = {"return", "const", "let", "var", "if", "else", "for", "while", "do", "new",
                      "throw", "await", "yield", "function", "class", "import", "export", "case",
                      "default", "delete", "in", "of", "instanceof"}
JS_MODIFIERS = {"async", "static", "get", "set", "public", "private", "protected", "readonly",
                "override", "abstract", "accessor", "declare", "export", "default", "*"}
JS_NEVER_IN_TYPE = {"return", "const", "let", "var", "if", "else", "for", "while", "do", "throw",
                    "switch", "try", "break", "continue", "await", "yield", "function", "class",
                    "case", "default", "delete", "instanceof", "debugger", "with", "of"}
JS_TYPE_PREFIX = {"keyof", "typeof", "is", "asserts", "infer", "readonly", "unique", "extends", "new"}


def mask_js(src: str, jsx: bool = False) -> str:
    """Blank comments, string and template text and regex literals.

    Keeps code inside ${...}, every newline and the length of the text. A
    quote without a closing quote on the same line is left alone (JSX text
    such as "Don't"). A '/' starts a regex only where a value cannot end.
    """
    out = list(src)
    n = len(src)
    i = 0
    depth = 0
    tmpl = []          # brace depth at which each open ${ ends
    kind, pch, word = "start", "", ""

    def template_text(j):
        k = j
        while k < n:
            ch = src[k]
            if ch == "\\":
                k += 2
                continue
            if ch == "`":
                _blank(out, j, k)
                return k + 1, False
            if ch == "$" and k + 1 < n and src[k + 1] == "{":
                _blank(out, j, k)
                return k + 2, True
            k += 1
        _blank(out, j, n)
        return n, False

    while i < n:
        c = src[i]
        if c in " \t\r\n\f\v":
            i += 1
            continue
        if c == "/" and src.startswith("//", i):
            j = src.find("\n", i)
            j = n if j < 0 else j
            _blank(out, i, j)
            i = j
            continue
        if c == "/" and src.startswith("/*", i):
            j = src.find("*/", i + 2)
            j = n if j < 0 else j + 2
            _blank(out, i, j)
            i = j
            continue
        if c == "`" or (c == "}" and tmpl and depth - 1 == tmpl[-1]):
            if c == "}":
                tmpl.pop()
                depth -= 1
            i, opened = template_text(i + 1)
            if opened:
                tmpl.append(depth)
                depth += 1
                kind, pch, word = "op", "{", ""
            else:
                kind, pch, word = "value", "", ""
            continue
        if c in "'\"":
            j = i + 1
            while j < n and src[j] != c and src[j] != "\n":
                j += 2 if src[j] == "\\" else 1
            if j < n and src[j] == c:
                _blank(out, i + 1, j)
                i = j + 1
                kind, pch, word = "value", "", ""
                continue
            i += 1        # no closing quote on this line: not a string
            continue
        if c == "/":
            regex_ok = (kind == "start" or (kind == "op" and pch in JS_REGEX_AFTER_CHARS)
                        or (kind == "id" and word in JS_REGEX_AFTER_WORDS))
            if regex_ok:
                j, in_class, ok = i + 1, False, False
                while j < n and src[j] != "\n":
                    ch = src[j]
                    if ch == "\\":
                        j += 2
                        continue
                    if ch == "[":
                        in_class = True
                    elif ch == "]":
                        in_class = False
                    elif ch == "/" and not in_class:
                        ok = True
                        break
                    j += 1
                if ok:
                    _blank(out, i + 1, j)
                    k = j + 1
                    while k < n and (src[k].isalnum() or src[k] == "_"):
                        k += 1
                    i = k
                    kind, pch, word = "value", "", ""
                    continue
            kind, pch, word = "op", "/", ""
            i += 1
            continue
        if c.isalpha() or c in "_$" or ord(c) > 127:
            j = i + 1
            while j < n and (src[j].isalnum() or src[j] in "_$" or ord(src[j]) > 127):
                j += 1
            word = src[i:j]
            kind, pch = "id", ""
            i = j
            continue
        if c.isdigit():
            j = i + 1
            while j < n and (src[j].isalnum() or src[j] in "._"):
                j += 1
            kind, pch, word = "value", "", ""
            i = j
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
        if c in ")]}":
            kind, pch, word = "value", c, ""
        elif (c == "!" and (kind == "value" or (kind == "id" and word not in JS_REGEX_AFTER_WORDS))
              and not src[i - 1].isspace() and src[i + 1:i + 2] != "="):
            kind, pch, word = "value", "", ""     # postfix non-null assertion x!
        elif c == ">" and src[i - 1] == "=":
            kind, pch, word = "op", "=", ""       # after an arrow => a regex may follow
        else:
            kind, pch, word = "op", c, ""
        i += 1
    return "".join(out)


def _js_type_context(toks: Tokens) -> set:
    """Token indexes inside interface bodies and type aliases."""
    inside = set()
    t = toks.t
    for i in range(toks.n):
        s = t(i)
        if toks.kind[i] != "id" or t(i - 1) in (".", "?."):
            continue
        if s == "interface" and toks.is_id(i + 1):
            k = i + 2
            while k < toks.n and t(k) != "{" and t(k) not in (";", "}", ")"):
                if t(k) == "<":
                    k = toks.angle_end(k) or k + 1
                    continue
                k += 1
            if t(k) == "{" and k in toks.match:
                inside.update(range(k, toks.match[k] + 1))
        elif s == "type" and toks.is_id(i + 1) and t(i + 2) in ("=", "<"):
            k = i + 2
            if t(k) == "<":
                k = toks.angle_end(k) or k
            if t(k) != "=":
                continue
            k += 1
            while k < toks.n and t(k) not in (";",):
                if t(k) in "([{" and k in toks.match:
                    k = toks.match[k]
                elif t(k) in (")", "]", "}"):
                    break
                elif toks.line(k) > toks.line(k - 1) and toks.is_id(k) and t(k - 1) not in ("|", "&", "=", ",", "<", ":", "?", "=>", "."):
                    break      # next statement without semicolon
                k += 1
            inside.update(range(i, k))
    return inside


def _js_class_bodies(toks: Tokens) -> set:
    bodies = set()
    t = toks.t
    for i in range(toks.n):
        if t(i) != "class" or toks.kind[i] != "id" or t(i - 1) in (".", "?."):
            continue
        if not (toks.is_id(i + 1) or t(i + 1) == "{"):
            continue
        k = i + 1
        while k < toks.n and k < i + 400:
            s = t(k)
            if s == "{":
                bodies.add(k)
                break
            if s in "([":
                k = toks.match.get(k, k) + 1
                continue
            if s == "<":
                k = toks.angle_end(k) or k + 1
                continue
            if s in (";", ")", "}", "=", ":"):
                break
            k += 1
    return bodies


def _js_skip_type(toks: Tokens, k: int, arrow_ends: bool):
    """Skip a type annotation starting at k. Returns the index of the token
    after the type: a '{' (body), '=>' (arrow, when arrow_ends) or None."""
    t = toks.t
    complete = False
    while k < toks.n:
        s = t(k)
        if s == "{":
            if complete:
                return k
            c = toks.match.get(k)
            if c is None:
                return None
            k, complete = c + 1, True
            continue
        if s in ("(", "["):
            c = toks.match.get(k)
            if c is None:
                return None
            k, complete = c + 1, True
            continue
        if s == "<":
            e = toks.angle_end(k)
            if e is None:
                return None
            k, complete = e, True
            continue
        if s == "=>":
            if complete and arrow_ends:
                return k
            k, complete = k + 1, False
            continue
        if s in ("|", "&", ".", ":", "?", "-", "+", ","):
            k, complete = k + 1, False
            continue
        if toks.kind[k] == "id":
            if s in JS_NEVER_IN_TYPE or (complete and s not in JS_TYPE_PREFIX):
                return None        # a new statement or declaration, not part of the type
            complete = s not in JS_TYPE_PREFIX
            k += 1
            continue
        if toks.kind[k] == "num" or s in ("'", '"', "`"):
            k, complete = k + 1, True
            continue
        return None
    return None


def _js_type_literal(toks: Tokens, open_i: int, close_i: int) -> bool:
    """True when braces after '=>' hold an object type ({ a: number; b?: T })
    rather than a function body: every ':' at depth 0 follows a member name."""
    t = toks.t
    k = open_i + 1
    colons = 0
    member_start = True
    while k < close_i:
        s = t(k)
        if s in "([{" and k in toks.match:
            k = toks.match[k] + 1
            member_start = False
            continue
        if s == "<":
            e = toks.angle_end(k)
            if e is None:
                return False
            k, member_start = e, False
            continue
        if s == ":":
            p = k - 1
            if t(p) == "?":
                p -= 1
            if not (toks.is_id(p) or t(p) in ("'", '"', "]")):
                return False
            q = p - 1
            if t(p) in ("'", '"'):
                q = p - 2          # masked string: opening quote, closing quote
            if t(p) == "]":
                q = toks.match.get(p, p) - 1
            if not (q == open_i or t(q) in (";", ",", "readonly") or toks.line(q) < toks.line(p)):
                return False
            colons += 1
        elif s in JS_NEVER_IN_TYPE or not (
                toks.kind[k] in ("id", "num") or s in (";", ",", "?", "|", "&", ".", "=>", "-", "'", '"', ">")):
            return False
        k += 1
    return colons > 0


def _js_typed_group(toks: Tokens, open_i: int, close_i: int) -> bool:
    """True for () and for a group with a ':' at its own depth, (a: T, b)."""
    if close_i == open_i + 1:
        return True
    k = open_i + 1
    while k < close_i:
        if toks.text[k] in "([{" and k in toks.match:
            k = toks.match[k] + 1
            continue
        if toks.text[k] == ":":
            return True
        k += 1
    return False


def _js_param_group(toks: Tokens, open_i: int, close_i: int) -> bool:
    """Is the group (...) before an ambiguous ':' a parameter list?

    `(a: T): R =>` and `(): R =>` are parameters; `f(x) : y`, `c ? (x) : y`
    and `v => (x) : w` are expressions followed by the ':' of a ternary."""
    before = toks.t(open_i - 1)
    if before in (")", "]", ".", "?.") or (
            toks.is_id(open_i - 1) and before != "async" and before not in JS_STATEMENT_WORDS):
        return False           # a call
    return _js_typed_group(toks, open_i, close_i) or before not in ("?", "=>")


def _js_object_brace(toks: Tokens, b: int) -> bool:
    """Does the '{' at b open an object literal (rather than a block)?"""
    return toks.t(b - 1) in ("=", "(", ",", "[", "?", "||", "&&", "??", "return", "default",
                             "yield", "await", "...")


def _js_back_return_type(toks: Tokens, j: int):
    """From the token before '=>', walk back over a return type annotation.
    Returns the index of the '(' that opens the parameters, or None."""
    t = toks.t
    k, steps = j, 0
    while k >= 0 and steps < 300:
        steps += 1
        s = t(k)
        if s in (")", "]", "}"):
            o = toks.match.get(k)
            if o is None:
                return None
            if s == ")" and toks.is_id(o - 1) and t(o - 1) not in JS_TYPE_PREFIX:
                return None        # a call, not a type
            k = o - 1
            continue
        if s == ">":
            o = toks.angle_start(k)
            if o is None:
                return None
            k = o - 1
            continue
        if s == ":":
            if t(k - 1) == ")":
                o = toks.match.get(k - 1)
                if o is None or not _js_param_group(toks, o, k - 1):
                    return None
                return o
            return None
        if toks.kind[k] == "id":
            if s in JS_STATEMENT_WORDS:
                return None
            if toks.is_id(k - 1) and s not in JS_TYPE_PREFIX and t(k - 1) not in JS_TYPE_PREFIX:
                return None
            k -= 1
            continue
        if s == "=>":          # a function type (a: A) => B inside the return type
            o = toks.match.get(k - 1) if t(k - 1) == ")" else None
            if o is None or not _js_typed_group(toks, o, k - 1):
                return None
            k -= 1
            continue
        if toks.kind[k] == "num" or s in ("|", "&", ".", "'", '"', "`"):
            k -= 1
            continue
        return None
    return None


def _js_context_name(toks: Tokens, start: int, classes: set, raw: str = "") -> str:
    """Name of a function expression or arrow from what it is assigned to:
    a variable, an object property or a class property."""
    t = toks.t
    k = start - 1
    s = t(k)
    if s == ":":
        if toks.is_id(k - 1) and t(k - 2) in ("{", ","):
            return t(k - 1)
        if t(k - 1) in ("'", '"') and t(k - 2) == t(k - 1) and t(k - 3) in ("{", ","):
            return raw[toks.pos[k - 2] + 1:toks.pos[k - 1]]      # 'euc-kr': () => {
        if t(k - 1) == "]" and t(toks.match.get(k - 1, 0) - 1) in ("{", ","):
            return "<computed>"
        return ANON
    if s != "=":
        return ANON
    j = k - 1
    colon = None
    while j >= 0:
        u = t(j)
        if u in (")", "]"):
            o = toks.match.get(j)
            if o is None:
                break
            j = o - 1
            continue
        if u == ">":
            o = toks.angle_start(j)
            if o is None:
                break
            j = o - 1
            continue
        if u == ":" and colon is None:
            colon = j
        if u in (";", "{", "}", "(", ",", "=") or u in ("const", "let", "var"):
            break
        if toks.is_id(j) and toks.line(j) < toks.line(j + 1) and colon is None and j < k - 1:
            break      # a new line without semicolon starts a new member
        j -= 1
    stop = t(j) if j >= 0 else ""
    if stop == ",":
        q = j - 1
        while q >= 0:                      # const a = 1, b = function () {}
            u = t(q)
            if u in (")", "]", "}"):
                o = toks.match.get(q)
                if o is None:
                    break
                q = o - 1
                continue
            if u in (";", "{", "(", "[") or u in ("const", "let", "var"):
                break
            q -= 1
        if q >= 0 and t(q) in ("const", "let", "var"):
            stop = t(q)
    name_i = colon - 1 if colon is not None else k - 1
    if t(name_i) == "!":
        name_i -= 1
    if not toks.is_id(name_i):
        return ANON
    if stop in ("const", "let", "var"):
        return t(name_i)
    if toks.parent[k] in classes and stop in (";", "{", "}", ""):
        return t(name_i)
    if toks.parent[k] in classes and toks.is_id(j):
        return t(name_i)
    return ANON


def _js_back_modifiers(toks: Tokens, k: int) -> int:
    while k > 0 and toks.t(k - 1) in JS_MODIFIERS and (toks.kind[k - 1] == "id" or toks.t(k - 1) == "*"):
        k -= 1
    return k


def _js_decorator_end(toks: Tokens, k: int) -> bool:
    t = toks.t
    if t(k) == ")":
        o = toks.match.get(k)
        if o is None:
            return False
        k = o - 1
    while toks.is_id(k) and t(k - 1) == ".":
        k -= 2
    return toks.is_id(k) and t(k - 1) == "@"


def js_functions(raw: str, masked: str):
    """Yield (name, start_line, length, body_text) for functions, methods and
    arrow functions with a block body or a parenthesized expression body."""
    toks = Tokens(masked)
    t = toks.t
    types = _js_type_context(toks)
    classes = _js_class_bodies(toks)
    out, seen = [], set()
    for i in range(toks.n):
        s = t(i)
        if i in types:
            continue
        if s == "function" and toks.kind[i] == "id" and t(i - 1) not in (".", "?."):
            k = i + 1
            if t(k) == "*":
                k += 1
            name = None
            if toks.is_id(k):
                name = t(k)
                k += 1
            if t(k) == "<":
                k = toks.angle_end(k) or k
            if t(k) != "(" or k not in toks.match:
                continue
            k = toks.match[k] + 1
            body = k if t(k) == "{" else (_js_skip_type(toks, k + 1, False) if t(k) == ":" else None)
            if body is None or t(body) != "{":
                continue
            start = i
            while start > 0 and t(start - 1) in ("async", "export", "default", "declare"):
                start -= 1
            if name is None:
                name = _js_context_name(toks, start, classes, raw)
                if t(toks.match.get(body, body) + 1) in (".", "?.", "(", "[", "`"):
                    name = ANON        # part of a larger expression, e.g. function () {}()
            _emit(out, seen, toks, raw, name, start, body)
        elif s == "=>":
            nxt = i + 1
            if t(nxt) == "{":
                body = nxt
                if nxt in toks.match and _js_type_literal(toks, nxt, toks.match[nxt]):
                    continue
            elif t(nxt) == "(" and nxt in toks.match:
                c = toks.match[nxt]
                a = c + 1
                if a < toks.n:
                    u = t(a)
                    if u == "=>":
                        continue
                    if u == ":" and _js_param_group(toks, nxt, c):
                        e = _js_skip_type(toks, a + 1, True)
                        if e is not None and t(e) == "=>":
                            continue
                    ok = u in (",", ";", ")", "]", "}", ":") or (
                        toks.line(a) > toks.line(c) and toks.kind[a] == "id")
                    if not ok:
                        continue
                body = nxt
            else:
                continue
            j = i - 1
            ps = None
            if t(j) == ")":
                ps = toks.match.get(j)
                if ps is not None and t(ps - 1) == ":" and t(ps - 2) == ")":   # (a): (A | B) => {
                    o = toks.match.get(ps - 2)
                    if o is not None and _js_param_group(toks, o, ps - 2):
                        ps = o
            elif toks.is_id(j) or t(j) in (">", "]", "}", "'", '"'):
                ps = _js_back_return_type(toks, j)
                if ps is None and toks.is_id(j):
                    ps = j
            if ps is None:
                continue
            if t(ps - 1) == ">":       # generic arrow <T,>(x) => ...
                o = toks.angle_start(ps - 1)
                if o is not None:
                    ps = o
            start = ps - 1 if t(ps - 1) == "async" else ps
            _emit(out, seen, toks, raw, _js_context_name(toks, start, classes, raw), start, body)
        elif s == "(" and i in toks.match:
            j = i - 1
            if t(j) == ">":
                o = toks.angle_start(j)
                if o is None:
                    continue
                j = o - 1
            if t(j) in ("?", "!"):
                if toks.pos[j - 1] + len(t(j - 1)) != toks.pos[j]:
                    continue
                j -= 1
            plain = False
            if t(j) == "]" and j in toks.match:      # [Symbol.iterator]() {
                name = "<computed>"
                j = toks.match[j]
            elif t(j) in ("'", '"') and t(j - 1) == t(j):      # 'Program:exit'() {
                name = raw[toks.pos[j - 1] + 1:toks.pos[j]]
                j -= 1
            elif not toks.is_id(j):
                continue
            else:
                name, plain = t(j), True
            b = toks.inner[j]
            if b < 0 or t(b) != "{" or (b not in classes and t(b - 1) in (
                    ")", "=>", "else", "try", "do", "finally")):
                continue           # methods live directly in a class body or object literal
            if plain and name in JS_NOT_METHOD and not (
                    toks.inner[j] in classes or _js_object_brace(toks, toks.inner[j])):
                continue           # if (...) {, catch (e) {: a statement, not a method
            if plain and t(j - 1) == "#" and toks.pos[j - 1] + 1 == toks.pos[j]:
                name = "#" + name
                j -= 1
            if t(j - 1) in (".", "?.", "function", "new"):
                continue
            k = toks.match[i] + 1
            body = k if t(k) == "{" else (_js_skip_type(toks, k + 1, False) if t(k) == ":" else None)
            if body is None or t(body) != "{":
                continue
            st = _js_back_modifiers(toks, j)
            before = t(st - 1)
            if not (st == 0 or before in ("{", "}", ";", ",") or toks.line(st - 1) < toks.line(st)
                    or _js_decorator_end(toks, st - 1)):
                continue
            _emit(out, seen, toks, raw, name, st, body)
    out.sort()
    for _, name, sl, length, body in out:
        yield name, sl, length, body


# --------------------------------------------------------- brace languages

BRACE_LANGS = {
    # name: extensions, nested block comments, keyword (None: signature based)
    "go": ((".go",), False, {"func"}),
    "java": ((".java",), False, None),
    "kotlin": ((".kt", ".kts"), True, {"fun", "constructor", "init"}),
    "csharp": ((".cs",), False, None),
    "swift": ((".swift",), True, {"func", "init", "deinit", "subscript", "var"}),
    "c-cpp": ((".c", ".h", ".cc", ".cpp", ".cxx", ".hpp", ".hh", ".hxx", ".m", ".mm"), False, None),
    "scala": ((".scala", ".sc"), True, {"def"}),
    "dart": ((".dart",), True, None),
    "php": ((".php",), False, {"function"}),
}
BRACE_EXT = {e: lang for lang, (exts, _, _) in BRACE_LANGS.items() for e in exts}
_CONTROL = {"if", "for", "while", "switch", "catch", "return", "new", "throw", "else", "do", "try",
            "case", "default"}
# Words that look like a call before '(' in signature based languages, per language:
# a C function may be called lock(), a Java method delete().
BRACE_CONTROL = {
    "c-cpp": _CONTROL | {"sizeof", "alignof", "_Alignof", "decltype", "typeof", "__typeof__", "delete",
                         "static_assert", "_Static_assert", "requires", "constexpr", "consteval",
                         "noexcept", "alignas", "__attribute__", "__declspec", "defined", "co_await",
                         "co_return", "co_yield", "_Generic"},
    "java": _CONTROL | {"synchronized", "assert", "super", "this"},
    "csharp": _CONTROL | {"foreach", "using", "lock", "fixed", "checked", "unchecked", "sizeof", "typeof",
                          "nameof", "when", "await", "yield", "base", "this", "stackalloc"},
    "dart": _CONTROL | {"assert", "await", "yield", "super", "this", "rethrow"},
}
SWIFT_ACCESSORS = {"get", "set", "throws", "async", "mutating", "nonmutating"}
CPP_MACRO = re.compile(r"[A-Z][A-Z0-9_]+")
CPP_ATTRIBUTES = {"__attribute__", "__declspec"}
# Words that never stand between the parameter list and the body of a C or C++
# function: MACRO(args) followed by 'typedef enum {' is no definition.
CPP_TAIL_STOP = {"typedef", "enum", "struct", "union", "class", "namespace", "static", "extern",
                 "inline", "template", "using", "return", "if", "for", "while", "switch"}
BRACE_TAIL_CALL = {"noexcept", "throw", "requires", "__attribute__", "alignas", "new", "decltype"}
BRACE_NOT_BEFORE_NAME = {"new", "@", "class", "struct", "record", "interface", "enum", "union",
                         "->", "return", "throw", "case", "else", "goto", "#"}
BRACE_STOPS = {
    "go": {"func", "var", "const", "type", "import", "package"},
    "kotlin": {"fun", "val", "var", "class", "object", "interface", "constructor", "init", "typealias"},
    "swift": {"func", "var", "let", "class", "struct", "enum", "protocol", "extension", "case", "init",
              "deinit", "subscript", "typealias", "import", "actor"},
    "scala": {"def", "val", "var", "class", "object", "trait", "case", "type", "import"},
    "php": {"function", "class", "const"},
}
BRACE_MODIFIERS = {
    "public", "private", "protected", "internal", "fileprivate", "open", "static", "final",
    "override", "abstract", "suspend", "inline", "operator", "infix", "tailrec", "external",
    "mutating", "nonmutating", "convenience", "required", "dynamic", "lazy", "virtual",
    "sealed", "extern", "unsafe", "partial", "async", "implicit", "lazy", "nonisolated",
}
CPP_RAW = re.compile(r'(?:u8|u|U|L)?R"([^()\\\s]{0,16})\(')


def mask_brace(src: str, lang: str) -> str:
    """Blank comments and literals of a C-like language, keep newlines."""
    out = list(src)
    n = len(src)
    nested = BRACE_LANGS[lang][1]
    i = 0
    php_code = lang != "php"
    line_start = True
    directives = []
    while i < n:
        c = src[i]
        if not php_code:
            j = src.find("<?", i)
            j = n if j < 0 else j
            _blank(out, i, j)
            if j >= n:
                break
            k = j + 2
            if src.startswith("php", k):
                k += 3
            elif src.startswith("=", k):
                k += 1
            i, php_code = k, True
            continue
        if c == "\n":
            line_start = True
            i += 1
            continue
        if c in " \t\r\f\v":
            i += 1
            continue
        was_start, line_start = line_start, False
        if lang == "php" and c == "?" and src.startswith("?>", i):
            i, php_code = i + 2, False
            continue
        if lang == "c-cpp" and c == "#" and was_start:
            j = i
            while j < n:
                e = src.find("\n", j)
                e = n if e < 0 else e
                if e > 0 and src[e - 1] == "\\":
                    j = e + 1
                    continue
                j = e
                break
            m = re.match(r"#\s*(\w+)\s*(\S*)", src[i:j])
            if m:
                directives.append((i, j, m.group(1), m.group(2)))
            _blank(out, i, j)
            i = j
            continue
        if c == "/" and src.startswith("//", i) or (lang == "php" and c == "#" and not src.startswith("#[", i)):
            j = i
            while j < n and src[j] != "\n":
                if lang == "php" and src.startswith("?>", j):
                    break
                j += 1
                if lang == "c-cpp" and j < n and src[j] == "\n" and src[j - 1] == "\\":
                    j += 1             # a backslash continues a // comment in C
            _blank(out, i, j)
            i = j
            continue
        if lang == "swift" and c == "#" and src.startswith("#/", i):
            j = src.find("/#", i + 2)
            j = n if j < 0 else j
            _blank(out, i + 2, j)
            i = j + 2
            continue
        if c == "/" and src.startswith("/*", i):
            depth, j = 1, i + 2
            while j < n and depth:
                if nested and src.startswith("/*", j):
                    depth, j = depth + 1, j + 2
                elif src.startswith("*/", j):
                    depth, j = depth - 1, j + 2
                else:
                    j += 1
            _blank(out, i, j)
            i = j
            continue
        if lang == "go" and c == "`":
            j = src.find("`", i + 1)
            j = n if j < 0 else j
            _blank(out, i + 1, j)
            i = j + 1
            continue
        if lang == "c-cpp" and c in "uULR":
            m = CPP_RAW.match(src, i)
            if m and (i == 0 or not (src[i - 1].isalnum() or src[i - 1] == "_")):
                close = ")" + m.group(1) + '"'
                j = src.find(close, m.end())
                j = n if j < 0 else j
                _blank(out, m.end(), j)
                i = j + len(close)
                continue
        if lang == "swift" and c == "#" and re.match(r'#+"', src[i:i + 8] or ""):
            hashes = len(src[i:]) - len(src[i:].lstrip("#"))
            q = i + hashes
            triple = src.startswith('"""', q)
            opener = '"""' if triple else '"'
            close = opener + "#" * hashes
            j = src.find(close, q + len(opener))
            j = n if j < 0 else j
            _blank(out, q + len(opener), j)
            i = j + len(close)
            continue
        if lang == "csharp" and c in "@$" and re.match(r'[@$]{1,3}"', src[i:i + 4]):
            q = src.index('"', i)
            if "@" in src[i:q]:
                j = q + 1
                while j < n:
                    if src[j] == '"':
                        if j + 1 < n and src[j + 1] == '"':
                            j += 2
                            continue
                        break
                    j += 1
                _blank(out, q + 1, j)
                i = j + 1
                continue
        if c in "\"'" and lang in ("kotlin", "java", "swift", "scala", "dart", "csharp") \
                and src.startswith(c * 3, i) and (c == '"' or lang == "dart"):
            q = 3
            while src.startswith(c, i + q):
                q += 1
            if lang != "csharp":
                q = 3
            close = c * q
            j = src.find(close, i + q)
            j = n if j < 0 else j
            _blank(out, i + q, j)
            i = j + q
            continue
        if lang == "swift" and c == '"':
            j = _swift_string_end(src, i + 1)
            if j < n and src[j] == '"':
                _blank(out, i + 1, j)
                i = j + 1
                continue
            i += 1
            continue
        if lang == "c-cpp" and c.isdigit() and not (i > 0 and (src[i - 1].isalnum() or src[i - 1] == "_")):
            j = i + 1                     # 1'000, 0xFF'FF: ' separates digits, no char literal
            while j < n and (src[j].isalnum() or src[j] in "_'."):
                j += 1
            i = j
            continue
        if c in "\"'":
            raw_str = lang == "dart" and i > 0 and src[i - 1] == "r"
            multiline = lang == "php"
            j = i + 1
            while j < n and src[j] != c and (multiline or src[j] != "\n"):
                j += 2 if (src[j] == "\\" and not raw_str) else 1
            if j < n and src[j] == c:
                _blank(out, i + 1, j)
                i = j + 1
                continue
            i += 1
            continue
        if lang == "php" and c == "<" and src.startswith("<<<", i):
            m = re.match(r"<<<[ \t]*['\"]?([A-Za-z_]\w*)['\"]?", src[i:i + 80])
            if m:
                end = re.compile(r"(?m)^[ \t]*" + re.escape(m.group(1)) + r"\b")
                e = end.search(src, i + m.end())
                j = n if e is None else e.start()
                _blank(out, i + m.end(), j)
                i = j if e is None else e.end()
                continue
        i += 1
    if directives:
        _balance_if_branches(out, directives)
    return "".join(out)


def _swift_string_end(src: str, j: int) -> int:
    """Index of the closing quote of a one line Swift string whose text starts
    at j; interpolations \\( ... ) may hold strings and parentheses."""
    n = len(src)
    while j < n and src[j] not in '"\n':
        if src[j] == "\\" and src.startswith("(", j + 1):
            depth, j = 1, j + 2
            while j < n and depth and src[j] != "\n":
                if src[j] == '"':
                    j = _swift_string_end(src, j + 1) + 1
                    continue
                depth += {"(": 1, ")": -1}.get(src[j], 0)
                j += 1
            continue
        j += 2 if src[j] == "\\" else 1
    return j


def _balance_if_branches(out: list, directives: list) -> None:
    """Keep the braces of #if/#elif/#else groups balanced.

    Only one branch of a group is compiled. When a branch opens or closes
    braces, counting every branch would leave a brace without partner, so
    only the first live branch stays. Branches of '#if 0' are dead code.
    """
    stack = []
    for start, end, word, arg in directives:
        if word in ("if", "ifdef", "ifndef"):
            stack.append([word == "if" and arg == "0", end])
        elif word in ("elif", "else", "elifdef", "elifndef"):
            if stack:
                stack[-1] += [start, end]
        elif word == "endif" and stack:
            group = stack.pop() + [start]
            dead, bounds = group[0], group[1:]
            branches = [(bounds[x], bounds[x + 1]) for x in range(0, len(bounds), 2)]
            if dead:
                _blank(out, *branches[0])
                branches = branches[1:]
            if len(branches) < 2:
                continue
            text = ["".join(out[a:b]) for a, b in branches]
            if any(x.count("{") != x.count("}") for x in text):
                for a, b in branches[1:]:
                    _blank(out, a, b)


def _brace_decl_start(toks: Tokens, k: int, signature: bool) -> int:
    """Walk back from a function keyword or name over modifiers (and, for
    signature based languages, the return type)."""
    t = toks.t
    while k > 0:
        p = k - 1
        s = t(p)
        if t(p - 1) == "@" and toks.is_id(p):
            break
        if s in BRACE_MODIFIERS and toks.is_id(p):
            k = p
            continue
        if not signature:
            break
        if toks.is_id(p) or s in ("*", "&", "::", "?", "~"):
            k = p
            continue
        if s == ">":
            o = toks.angle_start(p)
            if o is None:
                break
            k = o
            continue
        if s == "]" and t(p - 1) == "[":
            k = p - 1
            continue
        if s == ")" and p in toks.match:          # __attribute__((x)), ATTRIBUTE_MACRO(args)
            o = toks.match[p]
            if toks.is_id(o - 1) and (t(o - 1) in CPP_ATTRIBUTES or (
                    CPP_MACRO.fullmatch(t(o - 1)) and toks.line(o) == toks.line(p)
                    and (o - 1 == 0 or toks.line(o - 2) < toks.line(o - 1)))):
                k = o - 1
                continue
        break
    return k


def _brace_body_after(toks: Tokens, k: int, lang: str, name_i: int):
    """Find the '{' that opens the body of a keyword function, or None."""
    t = toks.t
    stops = BRACE_STOPS.get(lang, set())
    while k < toks.n:
        s = t(k)
        if s == "{":
            if lang == "go" and t(k - 1) in ("interface", "struct"):
                c = toks.match.get(k)
                if c is None:
                    return None
                k = c + 1
                continue
            return k
        if s in ("(", "["):
            c = toks.match.get(k)
            if c is None:
                return None
            k = c + 1
            continue
        if s == "<":
            e = toks.angle_end(k)
            k = e if e is not None else k + 1
            continue
        if s in (";", "}", ")", "]"):
            return None
        if s == "=" and t(k + 1) == "=" and lang == "swift":
            k += 2                        # where A.Element == B.Element
            continue
        if s == "=" and lang in ("scala", "kotlin"):
            return k + 1 if t(k + 1) == "{" else None
        if s == "=" or s == "=>":
            return None
        if toks.is_id(k) and s in stops and k > name_i:
            return None
        k += 1
    return None


def _brace_tail_to_body(toks: Tokens, k: int, lang: str):
    """After the ')' of a signature: skip qualifiers, return types, throws and
    initializer lists up to the body '{'. None when this is no definition."""
    t = toks.t
    colon = throws = False
    while k < toks.n:
        s = t(k)
        if s == "{":
            if colon and lang == "c-cpp" and toks.is_id(k - 1):
                c = toks.match.get(k)
                if c is not None and t(c + 1) in (",", "{"):
                    k = c + 1
                    continue
            return k
        if s == "(":
            if not (colon or t(k - 1) in BRACE_TAIL_CALL):
                return None
            c = toks.match.get(k)
            if c is None:
                return None
            k = c + 1
            continue
        if s == "[":
            c = toks.match.get(k)
            if c is None:
                return None
            k = c + 1
            continue
        if s == "<":
            e = toks.angle_end(k)
            if e is None:
                return None
            k = e
            continue
        if s == ":":
            colon = True
            k += 1
            continue
        if s == "=" and colon and lang == "dart":
            k += 1
            continue
        if s == "," and not (colon or throws):
            return None        # f(a), T{b}: a call, not a signature
        if lang == "c-cpp" and s in CPP_TAIL_STOP:
            return None
        if toks.kind[k] in ("id", "num") or s in ("::", ".", ",", "&", "*", "->", "?", "'", '"'):
            throws = throws or s == "throws"
            k += 1
            continue
        return None
    return None


def _cpp_operator(toks: Tokens, i: int):
    """When the '(' at i opens the parameters of an operator function
    (operator==, operator[], operator(), operator new, operator bool),
    return the index of 'operator' and the name, else None."""
    t = toks.t
    k = i - 1
    while k >= 0 and i - k <= 12 and t(k) != "operator":
        if t(k) in (";", "{", "}"):
            return None
        k -= 1
    if t(k) != "operator" or not toks.is_id(k):
        return None
    parts = [t(x) for x in range(k + 1, i)]
    ids = [x for x in range(k + 1, i) if toks.is_id(x)]
    if not parts:
        return None
    if not ids:
        if len(parts) > 3:
            return None
        name = "operator" + "".join(parts)
    elif parts[0] in ("new", "delete") and all(p in ("[", "]") for p in parts[1:]):
        name = "operator " + "".join(parts)
    elif parts[:2] == ['"', '"']:
        name = 'operator""' + "".join(parts[2:])
    elif all(toks.is_id(x) or t(x) in ("::", "*", "&", "<", ">", ",")
             for x in range(k + 1, i)):
        name = "operator "
        for x in range(k + 1, i):
            name += (" " if toks.is_id(x) and toks.is_id(x - 1) and x > k + 1 else "") + t(x)
    else:
        return None
    if t(k - 1) == "::" and toks.is_id(k - 2):
        name = t(k - 2) + "::" + name
    return k, name


def _objc_methods(toks: Tokens):
    """Objective-C method definitions: '- (T)sel:(T)x {' at the top level."""
    t = toks.t
    for k in range(toks.n):
        if t(k) not in ("-", "+") or toks.parent[k] != -1 or t(k + 1) != "(" or k + 1 not in toks.match:
            continue
        if k > 0 and toks.line(k - 1) == toks.line(k):
            continue
        j = toks.match[k + 1] + 1
        parts, first = [], None
        while j < toks.n and t(j) not in ("{", ";", "}", "@"):
            if t(j) == "(" and j in toks.match:
                j = toks.match[j] + 1
                continue
            if toks.is_id(j):
                first = first or t(j)
                if t(j + 1) == ":":
                    parts.append(t(j))
                    j += 2
                    continue
            j += 1
        if t(j) == "{" and first:
            yield (":".join(parts) + ":") if parts else first, k, j


def _cpp_class_body(toks: Tokens, b: int) -> bool:
    """Does the '{' at b open a struct, class or union body?"""
    t = toks.t
    k = b - 1
    while k >= 0 and b - k < 60:
        s = t(k)
        if s in ("struct", "class", "union"):
            return True
        if s in (";", "{", "}", ")", "=", "(") and not (s == ")" and t(toks.match.get(k, 0) - 1) == "alignas"):
            return False
        if s == ">" and k in toks.match:
            k = toks.match[k] - 1
            continue
        k -= 1
    return False


def brace_functions(raw: str, masked: str, lang: str):
    """Yield (name, start_line, length, body_text) for named functions."""
    toks = Tokens(masked)
    t = toks.t
    keywords = BRACE_LANGS[lang][2]
    out, seen = [], set()
    if keywords:
        for i in range(toks.n):
            s = t(i)
            if s not in keywords or toks.kind[i] != "id" or t(i - 1) in (".", "->", "::", "$"):
                continue
            k = i + 1
            name = ANON
            if lang == "swift" and s == "var":
                if not (toks.is_id(k) and t(k + 1) == ":"):
                    continue
                name = t(k)
                body = _brace_body_after(toks, k + 2, lang, k)
                if body is None or t(body - 1) == "=" or any(
                        toks.line(x + 1) > toks.line(x) and toks.inner[x + 1] == toks.inner[k]
                        for x in range(k, body)):
                    continue           # a stored property; the brace belongs to the next statement
                close = toks.match.get(body, body)
                if t(body + 1) in ("willSet", "didSet") or all(
                        t(x) in SWIFT_ACCESSORS for x in range(body + 1, close)):
                    continue           # observers of a stored property, or { get set } in a protocol
                _emit(out, seen, toks, raw, name, _brace_decl_start(toks, i, False), body)
                continue
            if s in ("init", "deinit", "subscript", "constructor"):
                name = s
                if lang == "kotlin" and s == "init":
                    if t(k) != "{":
                        continue
                    _emit(out, seen, toks, raw, name, _brace_decl_start(toks, i, False), k)
                    continue
                if t(k) in ("?", "!"):
                    k += 1
                if s != "deinit" and t(k) not in ("(", "<"):
                    continue
            elif lang == "go" and t(k) == "(":
                c = toks.match.get(k)
                if c is not None and toks.is_id(c + 1) and t(c + 2) in ("(", "["):
                    name, k = t(c + 1), c + 2
            else:
                j = k
                while j < toks.n and t(j) not in ("(", "{", "=", ";"):
                    if t(j) == "<":
                        e = toks.angle_end(j)
                        if e is None:
                            break
                        j = e
                        continue
                    if t(j) == "[" and lang in ("go", "scala"):
                        break
                    if toks.is_id(j):
                        name = t(j)
                    elif t(j) not in (".", "&", "?", "!") and lang == "swift":
                        name = (name if name != ANON else "") + t(j)
                    j += 1
                k = j
            body = _brace_body_after(toks, k, lang, k)
            if body is None:
                continue
            _emit(out, seen, toks, raw, name, _brace_decl_start(toks, i, False), body)
    else:
        control = BRACE_CONTROL[lang]
        spans = {}
        for i in range(toks.n):
            if t(i) != "(" or i not in toks.match:
                continue
            j = i - 1
            op = _cpp_operator(toks, i) if lang == "c-cpp" else None
            params_end = toks.match[i]
            if op is not None:
                j, name = op
            else:
                if t(j) == ">":                           # Max<T>(T a, T b), twice<int>(int x)
                    o = toks.angle_start(j)
                    j = o - 1 if o is not None else j
                wrapped = None
                if lang == "c-cpp" and t(j) == ")" and j in toks.match:
                    o = toks.match[j]                     # NOINLINE(name)(args)
                    if j - o == 2 and toks.is_id(o + 1) and toks.is_id(o - 1) and CPP_MACRO.fullmatch(t(o - 1)):
                        j, wrapped = o - 1, t(o + 1)
                if not toks.is_id(j) or t(j) in control:
                    continue
                name = wrapped or t(j)
                if t(j - 1) == "~":
                    name = "~" + name
                if t(j - 1) == "::" and toks.is_id(j - 2):
                    name = t(j - 2) + "::" + name
                c = params_end
                if lang == "c-cpp" and t(j - 1) == "*" and t(j - 2) == "(" and t(c + 1) == ")" \
                        and toks.match.get(c + 1) == j - 2 and t(c + 2) == "(" and c + 2 in toks.match:
                    j, params_end = j - 2, toks.match[c + 2]      # void (*name(args))(int) {
            if t(j - 1) in BRACE_NOT_BEFORE_NAME:
                continue
            body = _brace_tail_to_body(toks, params_end + 1, lang)
            if body is None:
                continue
            close = toks.match.get(body)
            if lang == "c-cpp" and t(body - 1) == "try" and close is not None:
                while t(close + 1) == "catch" and t(close + 2) == "(" and close + 2 in toks.match:
                    h = toks.match[close + 2] + 1             # function-try-block: f() try {} catch () {}
                    if t(h) != "{" or h not in toks.match:
                        break
                    close = toks.match[h]
            start = _brace_decl_start(toks, j, True)
            if body not in seen:
                spans[toks.pos[start]] = (j, body)
            _emit(out, seen, toks, raw, name, start, body, close)
        if lang == "c-cpp":
            for name, k, body in _objc_methods(toks):
                if body not in seen:
                    spans[toks.pos[k]] = (k, body)
                _emit(out, seen, toks, raw, name, k, body)
            # C and C++ have no nested functions: a candidate inside another
            # body is a macro like list_for_each(x) { or a call, unless it is a
            # method of a local class.
            inside = set()
            bodies = {o for _, o in spans.values()}
            for pos, (j, body) in spans.items():
                b = toks.parent[j]
                while b >= 0 and not _cpp_class_body(toks, b):
                    if b in bodies:
                        inside.add(pos)
                        break
                    b = toks.parent[b]
            out = [o for o in out if o[0] not in inside]
    out.sort()
    for _, name, sl, length, body in out:
        yield name, sl, length, body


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
    shared = sorted({frozenset(e[3] for e in g) for g in groups}, key=sorted)
    by_name = {}
    for name, loc, rel, digest in res.all_functions:
        if not name.startswith("<"):          # <anonymous>, <computed>: no real name
            by_name.setdefault(name, []).append((rel, loc, digest))
    out = []
    for name, entries in sorted(by_name.items()):
        locs = set()
        for files in shared:
            inside = [e for e in entries if e[0] in files]
            if len({e[0] for e in inside}) >= 2 and len({e[2] for e in inside}) >= 2:
                locs.update(e[1] for e in inside)
        if locs:
            out.append((name, sorted(locs)))
    return out


EXT_LANG = {".py": "python", ".rs": "rust", **JS_EXT, **BRACE_EXT}
ALL_LANGS = ["python", "rust", "typescript", "javascript", *BRACE_LANGS]
LANG_LABEL = {"go": "Go", "java": "Java", "kotlin": "Kotlin", "csharp": "C#", "swift": "Swift",
              "c-cpp": "C, C++", "scala": "Scala", "dart": "Dart", "php": "PHP"}
TS_ONLY = {"non-null assertion (!)", "type errors suppressed (@ts-ignore, @ts-expect-error)",
           "any (type escape)", "Record<string, ...> and index signatures", "readonly, Readonly<>, as const"}
PLAIN_JS_CHECKS = {k: [c for c in v if c[0] not in TS_ONLY] for k, v in JS_CHECKS.items()}
CHECKS = {"python": PYTHON_CHECKS, "rust": RUST_CHECKS,
          "typescript": JS_CHECKS, "javascript": PLAIN_JS_CHECKS}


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
        self.listing = []       # (rel, start, length, name) for --list-functions

    def add(self, label: str, entry: str) -> None:
        self.hits.setdefault(label, []).append(entry)

    def function(self, rel: str, name: str, start: int, length: int, body: str, args) -> None:
        loc = f"{rel}:{start}"
        self.listing.append((rel, start, length, name))
        if length >= args.min_lines:
            self.functions.append((length, loc, name))
        self.all_functions.append((name, loc, rel, body_key(body, 1)[0]))
        digest, norm_len = body_key(body, args.dup_min)
        if digest:
            self.bodies.setdefault(digest, []).append((norm_len, loc, name, rel))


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
        res.function(rel, name, start, length, body, args)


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
        res.function(rel, name, start, length, body, args)


def scan_js(path: Path, rel: str, res: LangResult, args) -> None:
    raw = read_text(path)
    masked = mask_js(raw, jsx=path.suffix in (".jsx", ".tsx"))
    raw_lines = split_lines(raw)
    masked_lines = split_lines(masked)
    line_starts = [0] + [k + 1 for k, ch in enumerate(masked) if ch == "\n"]
    for key, checks in JS_CHECKS.items():
        for entry in checks:
            label, pattern = entry[0], entry[1]
            mode = entry[3] if len(entry) > 3 else "masked"
            rx = _compiled(pattern)
            res.hits.setdefault(label, [])
            if mode == "multi":
                for m in rx.finditer(masked):
                    no = _line_of(line_starts, m.start())
                    shown = raw_lines[no - 1].strip() if no <= len(raw_lines) else ""
                    res.add(label, f"{rel}:{no}: {shown}")
                continue
            lines = raw_lines if mode == "raw" else masked_lines
            for no, line in enumerate(lines, 1):
                if rx.search(line):
                    shown = raw_lines[no - 1].strip() if no <= len(raw_lines) else ""
                    res.add(label, f"{rel}:{no}: {shown}")
    for name, start, length, body in js_functions(raw, masked):
        res.function(rel, name, start, length, body, args)


def scan_brace(path: Path, rel: str, res: LangResult, args) -> None:
    raw = read_text(path)
    masked = mask_brace(raw, res.lang)
    for name, start, length, body in brace_functions(raw, masked, res.lang):
        res.function(rel, name, start, length, body, args)


def _line_of(line_starts: list, idx: int) -> int:
    lo, hi = 0, len(line_starts) - 1
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if line_starts[mid] <= idx:
            lo = mid
        else:
            hi = mid - 1
    return lo + 1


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
        if res.lang not in CHECKS:
            print(f"Not counted for {res.lang}: search by hand with the {LANG_LABEL.get(res.lang, res.lang)} "
                  "patterns in references/checks.md.")
            continue
        for entry in CHECKS[res.lang].get(key, []):
            label, default_max = entry[0], entry[2]
            print_hits(res, label, default_max, args.examples)
            if res.lang == "python" and label == "except ...: pass":
                print_hits(res, "except ...: + pass (next line)", 8, args.examples)


DEP_SECTION = re.compile(r"^\[(?:target\.[^\]]+\.)?(?:dev-|build-)?dependencies\]\s*$")
DEP_DEV = re.compile(r"^\[(?:target\.[^\]]+\.)?(?:dev-|build-)dependencies\]")


def dependencies(root: Path, files: list) -> list:
    """Declared runtime dependencies, so I/O libraries the patterns do not know
    can be searched by hand: Cargo.toml, requirements*.txt, package.json,
    go.mod and composer.json (development dependencies left out)."""
    cargo, pip, npm, gomod, composer = set(), set(), set(), set(), set()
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
        elif name in ("package.json", "composer.json"):
            try:
                data = json.loads(read_text(path))
            except ValueError:
                continue
            key = "dependencies" if name == "package.json" else "require"
            deps = data.get(key) if isinstance(data, dict) else None
            if isinstance(deps, dict):
                if name == "package.json":
                    npm.update(deps)
                else:                         # php, ext-json, lib-curl: platform, not packages
                    composer.update(d for d in deps if "/" in d)
        elif name == "go.mod":
            for line in read_text(path).splitlines():
                m = re.match(r"^\s*(?:require\s+)?([a-z0-9.-]+\.[a-z]+/[^\s]+)\s+v", line)
                if m and "// indirect" not in line:
                    gomod.add(m.group(1))
    out = []
    for kind, names in (("Cargo.toml", cargo), ("requirements", pip), ("package.json", npm),
                        ("go.mod", gomod), ("composer.json", composer)):
        if names:
            shown = sorted(names)
            more = f", {len(shown) - 40} more" if len(shown) > 40 else ""
            out.append((kind, shown[:40] + ([more.lstrip(", ")] if more else [])))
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
    ap = _Parser(description="refactoring-audit candidate scan (read only)")
    ap.add_argument("root", type=Path)
    ap.add_argument("--lang", choices=["auto", *ALL_LANGS], default="auto")
    ap.add_argument("--exclude", action="append", default=[], metavar="NAME",
                    help="extra directory name, file name, glob or relative path to skip (repeatable)")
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
    ap.add_argument("--list-functions", action="store_true",
                    help="print every measured function (language, file, line, length, name) and stop")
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

    extra = normalize_excludes(args.exclude)
    globs = DEFAULT_EXCLUDES + tuple(g for g in extra if "/" not in g)
    wanted = ALL_LANGS if args.lang == "auto" else [args.lang]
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
    files = [f for f in files if not file_excluded(f[0].relative_to(root).as_posix(), extra)]
    test_files = rust_test_files(root, files) if "rust" in wanted else set()
    skipped_tests = 0
    for path, ext, untracked in files:
        rel = path.relative_to(root).as_posix()
        lang = EXT_LANG.get(ext)
        if lang == "rust" and (rel in test_files or any(
                t.endswith("/") and rel.startswith(t) for t in test_files)):
            skipped_tests += 1
            continue
        if lang in results:
            res = results[lang]
            res.files += 1
            res.untracked += int(untracked)
            if lang == "python":
                scan_python(path, rel, res, args)
            elif lang == "rust":
                scan_rust(path, rel, res, args)
            elif lang in ("typescript", "javascript"):
                scan_js(path, rel, res, args)
            else:
                scan_brace(path, rel, res, args)
        elif lang or ext in OTHER_EXT:
            name = lang or OTHER_EXT[ext]
            others[name] = others.get(name, 0) + 1

    active = [r for r in results.values() if r.files]
    if not active:
        hint = "" if args.all_files else " (inside a git work tree ignored files are skipped; --all-files includes them)"
        what = "supported source" if args.lang == "auto" else args.lang
        print(f"No {what} files under {root} after the excludes{hint}.", file=sys.stderr)
        return 2

    if args.list_functions:
        for r in active:
            for rel, start, length, name in sorted(r.listing):
                print(f"{r.lang}\t{rel}\t{start}\t{length}\t{name}")
        return 0

    print(f"refactoring-audit scan: {root}{link_note}")
    print(f"Commit: {git_state(root, sum(r.untracked for r in active))}")
    print(f"Files: {source}")
    print("Languages: " + ", ".join(
        f"{r.lang} ({r.files} files{'' if r.lang in CHECKS else ', K5 and K9 only'})" for r in active))
    print("Not scanned: " + (", ".join(f"{k} ({v} files)" for k, v in sorted(others.items())) or "none"))
    if skipped_tests:
        print(f"Rust #[cfg(test)] modules in their own files, skipped: {skipped_tests} file(s)")
    deps = dependencies(root, files)
    for kind, names in deps:
        print(f"Dependencies ({kind}): {', '.join(names)}")
    print("Extra excludes: " + (", ".join(extra) if extra else "none"))
    for key, title in SECTION_TITLES:
        print(f"\n== {key}: {title} ==")
        print_section(key, active, args)
    print("\nscan complete: K1 to K9")
    return 0


if __name__ == "__main__":
    sys.exit(main())
