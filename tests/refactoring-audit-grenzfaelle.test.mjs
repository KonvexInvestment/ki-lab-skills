// refactoring-audit: Grenzfälle aus dem zweiten Review. rustfmt-Klauseln, Ausschlüsse als Pfad,
// mehrzeilige Importe, Windows-Zeilenenden, Zifferntrenner, Swift-where und Scala-Generics.

import { test } from "node:test";
import assert from "node:assert/strict";

import { repoAnlegen } from "./hilfen.mjs";
import { scan, treffer, funktionen } from "./refactoring-audit-hilfen.mjs";

const crlf = (text) => text.replace(/\n/g, "\r\n");

const DATEIEN = {
  "src/lib.rs": `pub fn erste<T>(x: T) -> T
where
    T: Clone,
{
    x.clone()
}

pub fn zweite() -> i32 {
    1
}
`,
  "src/io.ts": `import {
  readFile,
} from 'node:fs/promises'

export async function lies(p: string) {
  return readFile(p, 'utf8')
}
`,
  "c/crlf.c": crlf(`// Kommentar \\
int unsichtbar(void) { return 1; }
int aussen(int x) {
#define ZU \\
    }
    return x;
}
`),
  "c/zahl.cpp": `int rechne(int n) {
    if (n > 1'000) { // don't allocate
        return 1;
    }
    return 0;
}
`,
  "swift/Merge.swift": `func merge<A: Sequence, B: Sequence>(_ a: A, _ b: B) -> [A.Element]
    where A.Element == B.Element
{
    return Array(a) + Array(b)
}
`,
  "scala/M.scala": `object M {
  def map[A, B](xs: List[A])(f: A => B): List[B] = {
    xs.map(f)
  }
  def combine[T <: Comparable[T]](a: T, b: T): T = {
    a
  }
}
`,
  "py/a/sub/calc.py": "def f():\n    return open('a')\n",
  "py/b/sub/calc.py": "def g():\n    return open('b')\n",
  "py/vendor/lib/dep.py": "def h():\n    return open('c')\n",
  "py/keep.py": "def k():\n    return open('d')\n",
  "composer.json": JSON.stringify({ require: { php: ">=8.1", "ext-json": "*", "phpmailer/phpmailer": "^6" } }),
};

let REPO;
function fixture() {
  REPO ??= repoAnlegen(DATEIEN);
  return REPO;
}

test("refactoring-audit Grenzfälle: Funktionsgrenzen", () => {
  const liste = funktionen(fixture())
    .filter((f) => !f.datei.startsWith("py/"))
    .map((f) => `${f.datei}:${f.start} ${f.laenge} ${f.name}`);
  assert.deepEqual(liste.sort(), [
    "c/crlf.c:3 5 aussen",
    "c/zahl.cpp:1 6 rechne",
    "scala/M.scala:2 3 map",
    "scala/M.scala:5 3 combine",
    "src/io.ts:5 3 lies",
    "src/lib.rs:1 6 erste",
    "src/lib.rs:8 3 zweite",
    "swift/Merge.swift:1 5 merge",
  ]);
});

test("refactoring-audit Grenzfälle: mehrzeiliger Import, vendor und Composer-Pakete", () => {
  const { status, out } = scan(fixture());
  assert.equal(status, 0);
  assert.equal(treffer(out, "typescript", "I/O modules imported (wrappers defined there are I/O too)"), 1);
  assert.equal(treffer(out, "python", "open("), 3);
  assert.match(out, /^Dependencies \(composer\.json\): phpmailer\/phpmailer$/m);
});

for (const muster of ["py/a/sub/", "py\\a\\sub", "./py/a/sub"]) {
  test(`refactoring-audit Grenzfälle: --exclude ${muster} nimmt den Ordner heraus`, () => {
    const { status, out } = scan(fixture(), "--lang", "python", "--exclude", muster);
    assert.equal(status, 0);
    assert.match(out, /^Extra excludes: py\/a\/sub$/m);
    assert.equal(treffer(out, "python", "open("), 2);
  });
}
