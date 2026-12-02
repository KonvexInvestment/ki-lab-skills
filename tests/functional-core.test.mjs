// functional-core: scan.py zählt Kandidaten in Python und Rust richtig, lässt Kommentare,
// Literale, Testmodule, ausgeschlossene und ignorierte Ordner sowie Verknüpfungen aus und
// endet mit festen Exitcodes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { REPO, WIN, tmp, repoAnlegen } from "./hilfen.mjs";

const SCAN = path.join(REPO, "plugins", "functional-core", "scripts", "scan.py");

function pythonFinden() {
  const kandidaten = WIN ? [["python"], ["py", "-3"], ["python3"]] : [["python3"], ["python"]];
  for (const [cmd, ...vorab] of kandidaten) {
    const r = spawnSync(cmd, [...vorab, "--version"], { encoding: "utf8", windowsHide: true });
    if (r.status === 0 && /Python 3\./.test(`${r.stdout}${r.stderr}`)) return [cmd, ...vorab];
  }
  throw new Error("Python 3 nicht gefunden");
}

const PY = pythonFinden();

function scan(root, ...args) {
  const r = spawnSync(PY[0], [...PY.slice(1), "-I", "-S", SCAN, root, ...args], { encoding: "utf8", windowsHide: true });
  const lf = (t) => (t ?? "").replace(/\r\n/g, "\n");
  return { status: r.status, out: lf(r.stdout), err: lf(r.stderr) };
}

function treffer(out, sprache, label) {
  const block = out.split(/^\[/m).filter((b) => b.startsWith(`${sprache}]`)).join("\n");
  assert.ok(block, `Block ${sprache} fehlt`);
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`^${esc}: (\\d+) hits$`, "m").exec(block);
  assert.ok(m, `Zeile ${label} fehlt in ${sprache}`);
  return Number(m[1]);
}

function abschnitt(out, key) {
  const start = out.indexOf(`== ${key}:`);
  assert.ok(start >= 0, `${key} fehlt`);
  const ende = out.indexOf("\n== ", start + 1);
  return out.slice(start, ende < 0 ? undefined : ende);
}

const lange = (name, zeilen, sprache) =>
  sprache === "python"
    ? `def ${name}():\n${Array.from({ length: zeilen - 2 }, (_, i) => `    x${i} = ${i}\n`).join("")}    return 0\n`
    : `fn ${name}() -> u32 {\n${Array.from({ length: zeilen - 2 }, (_, i) => `    let _x${i} = ${i};\n`).join("")}}\n`;

const DOPPELT_PY = "    a = 1\n    b = 2\n    c = a + b\n    d = c * 2\n    return d\n";
const DOPPELT_RS = "    let a = 1;\n    let b = 2;\n    let c = a + b;\n    let d = c * 2;\n    d\n";

const DATEIEN = {
  ".gitignore": "ignoriert/\n",
  "calc.py": [
    "import json",
    "from decimal import Decimal",
    "",
    "CACHE = {}",
    "REGISTRY: dict[str, int] = {}",
    "",
    "def total(path):",
    "    with open(path) as f:",
    "        data = json.load(f)",
    "    try:",
    "        value = float(data['x'])",
    "    except Exception:",
    "        pass",
    "    try:",
    "        other = 1",
    "    except ValueError: pass",
    "    print(value)",
    "    return round(value, 2)",
    "",
  ].join("\n"),
  "long.py": lange("big", 120, "python"),
  "a/helpers.py": `def norm():\n${DOPPELT_PY}\ndef label(x):\n    return x\n`,
  "b/helpers.py": `def norm():\n${DOPPELT_PY}\ndef label(x):\n    return str(x)\n`,
  "c/flach.py": "def flach(a):\n    if a:\n        b = 1\n    c = 2\n    d = 3\n    e = 4\n    return c\n",
  "c/tief.py": "def flach(a):\n    if a:\n        b = 1\n        c = 2\n    d = 3\n    e = 4\n    return c\n",
  "zeit.py": [
    "from datetime import datetime, timezone",
    "import json",
    "",
    "def stamp(s):",
    "    data = json.loads(s)",
    "    return {'t': datetime.now(timezone.utc), 'd': data}",
    "",
  ].join("\n"),
  "bom.py": `\ufeff${lange("mit_bom", 101, "python")}`,
  "kaputt.py": "def f(:\n    pass\n",
  "tests/test_calc.py": "open('x')\n",
  "venv/lib.py": "open('x')\n",
  "ignoriert/lokal.py": "open('x')\n",
  "src/lib.rs": [
    "use std::fs::File;",
    "use std::sync::Mutex;",
    "",
    "// Kommentar mit .unwrap() und println!",
    "/* Block /* verschachtelt .unwrap() */ immer noch .unwrap() */",
    "pub fn load(path: &str) -> String {",
    '    let s = "Text mit .unwrap() darin";',
    '    let r = r#"roh .unwrap() "zitiert" "#;',
    "    let c = '\"';",
    "    let q = '\\'';",
    "    let text = std::fs::read_to_string(path).unwrap();",
    '    println!("{}", s);',
    "    text",
    "}",
    "",
    "fn lifetimes<'a>(x: &'a str) -> &'a str { x }",
    "",
    "static STATE: Mutex<Vec<f64>> = Mutex::new(Vec::new());",
    "",
    "pub trait Shape { fn area(&self) -> f64; }",
    "",
    "fn arr(x: [u8; 4]) -> [u8; 4] {",
    "    x",
    "}",
    "",
    `fn one() -> u32 {\n${DOPPELT_RS}}`,
    "",
    `fn two() -> u32 {\n${DOPPELT_RS}}`,
    "",
    "#[cfg(test)]",
    "mod tests {",
    "    #[test]",
    "    fn t() { let x: Option<u8> = None; x.unwrap(); }",
    "}",
    "",
  ].join("\n"),
  "src/long.rs": lange("huge", 110, "rust"),
  "src/druck.rs": 'pub fn zeige(x: u32) {\n    print!("{}", x);\n    eprint!("{}", x);\n}\n',
  "src/importe.rs": "use std::{\n    fs::File,\n    sync::Mutex,\n};\n\npub fn nichts() {}\n",
  "src/main.rs": "#[cfg(test)]\nmod beweis;\n\nfn main() {}\n",
  "src/beweis.rs": "fn t() { None::<u8>.unwrap(); }\n",
  "src/konst.rs": "pub struct W<const N: usize>;\npub fn make() -> W<{ 3 }> {\n    let a = 1;\n    let b = 2;\n    W\n}\n",
  "target/debug/build.rs": "fn x() { None::<u8>.unwrap(); }\n",
};

let REPO_PY;
function fixture() {
  REPO_PY ??= repoAnlegen(DATEIEN);
  return REPO_PY;
}

test("functional-core: alle Abschnitte, Exit 0, Abschlusszeile", () => {
  const { status, out } = scan(fixture());
  assert.equal(status, 0);
  for (const k of ["K1", "K2", "K3", "K4", "K5", "K6", "K7", "K8", "K9"]) abschnitt(out, k);
  assert.match(out, /scan complete: K1 to K9\s*$/);
  assert.match(out, /^Files: files git does not ignore$/m);
  assert.match(out, /^Languages: python \(\d+ files\), rust \(\d+ files\)$/m);
  assert.match(out, /^Commit: [0-9a-f]+, clean$/m);
  assert.match(out, /^Not scanned: none$/m);
});

test("functional-core: Python-Muster wie grep, ohne tests, venv und ignorierte Ordner", () => {
  const { out } = scan(fixture());
  assert.equal(treffer(out, "python", "open("), 1);
  // json.loads parst nur einen Text im Speicher und zählt nicht
  assert.equal(treffer(out, "python", "json.load("), 1);
  assert.equal(treffer(out, "python", "datetime.now/today/utcnow"), 1);
  assert.equal(treffer(out, "python", "return of a dict literal"), 1);
  assert.equal(treffer(out, "python", "except Exception"), 1);
  assert.equal(treffer(out, "python", "except ...: pass"), 1);
  assert.equal(treffer(out, "python", "except ...: + pass (next line)"), 1);
  assert.equal(treffer(out, "python", "float()"), 1);
  assert.equal(treffer(out, "python", "round(x, n)"), 1);
  assert.equal(treffer(out, "python", "Decimal"), 1);
  assert.equal(treffer(out, "python", "print() (outside __main__ and CLIs?)"), 1);
  // auch die annotierte Zuweisung, die das BSD-grep des alten Skripts übersah
  assert.equal(treffer(out, "python", "module level dict/list"), 2);
});

test("functional-core: --all-files nimmt ignorierte Ordner mit, Ausschlüsse bleiben", () => {
  const { out } = scan(fixture(), "--all-files");
  assert.match(out, /^Files: all files$/m);
  assert.equal(treffer(out, "python", "open("), 2);
  const mitAusschluss = scan(fixture(), "--all-files", "--exclude", "ignor*").out;
  assert.equal(treffer(mitAusschluss, "python", "open("), 1);
  assert.match(mitAusschluss, /^Extra excludes: ignor\*$/m);
});

test("functional-core: Rust ohne Kommentare, Literale, use-Zeilen, Testmodule und target", () => {
  const { out } = scan(fixture());
  // src/beweis.rs ist ein Testmodul in eigener Datei (mod beweis; in main.rs)
  assert.equal(treffer(out, "rust", ".unwrap()"), 1);
  assert.match(out, /^Rust #\[cfg\(test\)\] modules in their own files, skipped: 1 file\(s\)$/m);
  assert.equal(treffer(out, "rust", "print!/println!"), 2);
  assert.equal(treffer(out, "rust", "eprint!/eprintln!"), 1);
  // mehrzeiliges use zählt nicht
  assert.equal(treffer(out, "rust", "file system"), 1);
  assert.equal(treffer(out, "rust", "Mutex/RwLock"), 1);
  assert.equal(treffer(out, "rust", "f64 / f32"), 2);
  assert.match(out, /src\/lib\.rs:11: let text = std::fs::read_to_string\(path\)\.unwrap\(\);/);
});

test("functional-core: K5 misst Python und Rust, überspringt Deklarationen", () => {
  const { out } = scan(fixture());
  const k5 = abschnitt(out, "K5");
  assert.match(k5, /^\s+120\s+long\.py:1\s+big$/m);
  assert.match(k5, /^\s+110\s+src\/long\.rs:1\s+huge$/m);
  // Datei mit BOM wird wie von Python selbst gelesen
  assert.match(k5, /^\s+101\s+bom\.py:1\s+mit_bom$/m);
  assert.match(k5, /Skipped, could not be parsed: 1 file\(s\)\n\s+kaputt\.py:/);
  const kurz = scan(fixture(), "--min-lines", "1").out;
  const k5kurz = abschnitt(kurz, "K5");
  assert.match(k5kurz, /^\s+3\s+src\/lib\.rs:22\s+arr$/m);
  assert.match(k5kurz, /^\s+1\s+src\/lib\.rs:16\s+lifetimes$/m);
  // die Klammer im Rückgabetyp (const generic) ist nicht der Rumpf
  assert.match(k5kurz, /^\s+5\s+src\/konst\.rs:2\s+make$/m);
  // Einstiegspunkte sind gekennzeichnet (Ein- und Ausgabe gehört dorthin)
  assert.match(k5kurz, /^\s+1\s+src\/main\.rs:4\s+main {2}\[entry point\]$/m);
  assert.doesNotMatch(k5kurz, /\barea$/m);
  assert.doesNotMatch(k5kurz, /\bt$/m);
});

test("functional-core: K9 findet gleiche Rümpfe und erkennt Kopien", () => {
  const k9 = abschnitt(scan(fixture()).out, "K9");
  assert.match(k9, /5 lines, 2 places {2}\(same file name in different folders: probably a copy, consider --exclude\)\n\s+a\/helpers\.py:1 {2}norm\n\s+b\/helpers\.py:1 {2}norm/);
  assert.match(k9, /5 lines, 2 places\n\s+src\/lib\.rs:26 {2}one\n\s+src\/lib\.rs:34 {2}two/);
  // Einrückung zählt: dieselben Zeilen in und außerhalb eines if sind nicht gleich
  assert.doesNotMatch(k9, /c\/flach\.py/);
  // gleicher Name, anderer Rumpf in Dateien, die schon gleiche Funktionen teilen
  assert.match(k9, /possible drift\):\n {2}label: a\/helpers\.py:8, b\/helpers\.py:8/);
});

test("functional-core: --exclude nimmt auch Dateinamen und Pfade", () => {
  const k9 = abschnitt(scan(fixture(), "--exclude", "a/helpers.py").out, "K9");
  assert.doesNotMatch(k9, /helpers\.py/);
  const k1 = scan(fixture(), "--exclude", "calc.py").out;
  assert.equal(treffer(k1, "python", "open("), 0);
});

test("functional-core: unversionierte Quelldateien stehen im Kopf", () => {
  const dir = repoAnlegen({ "calc.py": "open('x')\n" });
  fs.writeFileSync(path.join(dir, "neu.py"), "open('y')\n");
  const { out } = scan(dir);
  assert.equal(treffer(out, "python", "open("), 2);
  assert.match(out, /^Commit: [0-9a-f]+, 1 untracked source file\(s\) scanned, counts include them$/m);
});

test("functional-core: gleiche Eingabe, gleiche Ausgabe", () => {
  assert.equal(scan(fixture()).out, scan(fixture()).out);
});

test("functional-core: Verknüpfungen werden nicht verfolgt", { skip: WIN }, () => {
  const dir = repoAnlegen({ "calc.py": "open('x')\n" });
  const fremd = tmp("fremd");
  fs.writeFileSync(path.join(fremd, "geheim.py"), "open('y')\nopen('z')\n");
  fs.symlinkSync(fremd, path.join(dir, "verweis"));
  fs.symlinkSync(path.join(fremd, "geheim.py"), path.join(dir, "datei.py"));
  for (const extra of [[], ["--all-files"]]) {
    const { status, out } = scan(dir, ...extra);
    assert.equal(status, 0);
    assert.equal(treffer(out, "python", "open("), 1);
  }
});

test("functional-core: Exit 1 ohne Ordner, Exit 2 ohne Python- oder Rust-Dateien", () => {
  assert.equal(scan(path.join(tmp("leer"), "fehlt")).status, 1);
  const falsch = scan(fixture(), "--gibt-es-nicht");
  assert.equal(falsch.status, 1);
  assert.match(falsch.err, /unrecognized arguments/);
  const ohne = tmp("ohne");
  fs.writeFileSync(path.join(ohne, "index.ts"), "export {};\n");
  const r = scan(ohne);
  assert.equal(r.status, 2);
  assert.match(r.err, /No python or rust files/);
  assert.equal(scan(fixture(), "--lang", "rust").status, 0);
});
