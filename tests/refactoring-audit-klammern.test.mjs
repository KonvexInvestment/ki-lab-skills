// refactoring-audit: scan.py misst Funktionslängen (K5) und gleiche Funktionen (K9) in Go,
// Java, Kotlin, C#, Swift, C und C++, Scala, Dart und PHP, ohne Kommentare, Zeichenketten,
// Präprozessorzeilen und HTML außerhalb von PHP-Blöcken mitzuzählen.

import { test } from "node:test";
import assert from "node:assert/strict";

import { repoAnlegen } from "./hilfen.mjs";
import { scan, abschnitt, funktionen } from "./refactoring-audit-hilfen.mjs";

const DATEIEN = {
  "main.go": `package main

import "fmt"

// func kommentar() {}
type T struct{}

func (t *T) Wert() interface{} {
	return nil
}

func main() {
	s := "func nicht() {"
	fmt.Println(s, \`raw { string\`)
}
`,
  "App.java": `public class App {
    @Override
    public String toString() {
        return "x { y";
    }
    void lauf() {
        Runnable r = new Runnable() {
            public void run() {
                System.out.println('{');
            }
        };
        if (true) {
            r.run();
        }
    }
}
`,
  "Konto.kt": `class Konto(val start: Int) {
    init {
        require(start >= 0)
    }
    constructor() : this(0) {
        println("leer \${start}")
    }
    fun buchen(b: Int): Int {
        return start + b
    }
    fun kurz(x: Int) = x * 2
}
`,
  "Dienst.cs": `public class Dienst {
    public Dienst(int x) : base() {
        Wert = x;
    }
    public int Wert { get; set; }
    public async Task<int> LadenAsync(string id) {
        var s = @"C:\\pfad\\";
        return await Task.FromResult(1);
    }
}
`,
  "Modell.swift": `struct Modell {
    var werte: [Int]
    var summe: Int {
        werte.reduce(0, +)
    }
    init(werte: [Int]) {
        self.werte = werte
    }
    func doppelt() -> [Int] {
        let s = "func nicht() {"
        return werte.map { $0 * 2 }
    }
}
`,
  "rechne.cpp": `#include <vector>
#define MAKRO(x) { x }
struct P {
    int a;
    P(int x) : a(x) {}
    int wert() const noexcept {
        return a;
    }
};
static int summe(const std::vector<int>& xs) {
    const char* r = R"(if (x) { y(); })";
    int s = 0;
    for (int x : xs) {
        s += x;
    }
    return s;
}
`,
  "Rechner.scala": `object Rechner {
  def summe(xs: List[Int]): Int = {
    xs.sum
  }
  def kurz(x: Int): Int = x * 2
}
`,
  "rechner.dart": `class Rechner {
  int summe(List<int> xs) {
    return xs.fold(0, (a, b) => a + b);
  }
  Future<void> laden() async {
    await Future.delayed(Duration.zero);
  }
}
`,
  "seite.php": `<p>function nicht() { html }</p>
<?php
function summe(array $xs): int {
    return array_sum($xs);
}
class K {
    public function wert(): string {
        return 'function nein() {';
    }
}
$f = function ($x) {
    return $x;
};
?>
<p>{ ende }</p>
`,
  "lang/lang.go": `package lang\n\nfunc Riesig() int {\n${Array.from({ length: 118 }, (_, i) => `\tx${i} := ${i}\n\t_ = x${i}\n`).join("").split("\n").slice(0, 118).join("\n")}\n\treturn 0\n}\n`,
  "a/Eins.java": "class Eins {\n    int f() {\n        int a = 1;\n        int b = 2;\n        int c = a + b;\n        int d = c * 2;\n        return d;\n    }\n}\n",
  "b/Zwei.java": "class Zwei {\n    int g() {\n        int a = 1;\n        int b = 2;\n        int c = a + b;\n        int d = c * 2;\n        return d;\n    }\n}\n",
  "go.mod": "module beispiel\n\ngo 1.22\n\nrequire (\n\tgithub.com/shopspring/decimal v1.4.0\n\tgolang.org/x/text v0.14.0 // indirect\n)\n",
  "composer.json": JSON.stringify({ require: { php: ">=8.1", "ext-json": "*", "guzzlehttp/guzzle": "^7" } }),
};

let REPO_K;
function fixture() {
  REPO_K ??= repoAnlegen(DATEIEN);
  return REPO_K;
}

test("refactoring-audit Klammersprachen: Funktionen je Sprache mit Startzeile und Länge", () => {
  const liste = funktionen(fixture())
    .filter((f) => !f.datei.includes("/"))
    .map((f) => `${f.lang} ${f.datei}:${f.start} ${f.laenge} ${f.name}`);
  assert.deepEqual(liste, [
    "go main.go:8 3 Wert",
    "go main.go:12 4 main",
    "java App.java:3 3 toString",
    "java App.java:6 10 lauf",
    "java App.java:8 3 run",
    "kotlin Konto.kt:2 3 init",
    "kotlin Konto.kt:5 3 constructor",
    "kotlin Konto.kt:8 3 buchen",
    "csharp Dienst.cs:2 3 Dienst",
    "csharp Dienst.cs:6 4 LadenAsync",
    "swift Modell.swift:3 3 summe",
    "swift Modell.swift:6 3 init",
    "swift Modell.swift:9 4 doppelt",
    "c-cpp rechne.cpp:5 1 P",
    "c-cpp rechne.cpp:6 3 wert",
    "c-cpp rechne.cpp:10 8 summe",
    "scala Rechner.scala:2 3 summe",
    "dart rechner.dart:2 3 summe",
    "dart rechner.dart:5 3 laden",
    "php seite.php:3 3 summe",
    "php seite.php:7 3 wert",
    "php seite.php:11 3 <anonymous>",
  ]);
});

test("refactoring-audit Klammersprachen: Kopf, K5, K9 und Hinweis auf Handsuche", () => {
  const { status, out } = scan(fixture());
  assert.equal(status, 0);
  assert.match(out, /^Languages: go \(2 files, K5 and K9 only\), java \(3 files, K5 and K9 only\), kotlin \(1 files, K5 and K9 only\), csharp \(1 files, K5 and K9 only\), swift \(1 files, K5 and K9 only\), c-cpp \(1 files, K5 and K9 only\), scala \(1 files, K5 and K9 only\), dart \(1 files, K5 and K9 only\), php \(1 files, K5 and K9 only\)$/m);
  assert.match(out, /^Dependencies \(go\.mod\): github\.com\/shopspring\/decimal$/m);
  assert.match(out, /^Dependencies \(composer\.json\): guzzlehttp\/guzzle$/m);
  assert.match(abschnitt(out, "K1"), /^Not counted for kotlin: search by hand with the Kotlin patterns in references\/checks\.md\.$/m);
  assert.match(abschnitt(out, "K1"), /^Not counted for c-cpp: search by hand with the C, C\+\+ patterns in references\/checks\.md\.$/m);
  assert.match(abschnitt(out, "K5"), /^\s+121\s+lang\/lang\.go:3\s+Riesig$/m);
  const k9 = abschnitt(out, "K9");
  assert.match(k9, /\[java\]\nGroups of identical function bodies with 5 lines or more: 1\n/);
  assert.match(k9, /^\s+a\/Eins\.java:2  f$/m);
  assert.match(k9, /^\s+b\/Zwei\.java:2  g$/m);
  assert.match(out, /scan complete: K1 to K9\s*$/);
});

const SONDERFAELLE = {
  "neu/werte.cpp": `struct V {
    int a[4];
    int& operator[](int i) { return a[i]; }
    bool operator==(const V& o) const { return a[0] == o.a[0]; }
    explicit operator bool() const { return true; }
};
static void (*waehle(int s))(int) {
    return 0;
}
void liste() {
    list_for_each(pos, kopf) {
        zaehle(pos);
    }
}
static int lock(void) { return 0; }
int zweig(int x) {
#if NEU
    if (x) {
#else
    if (!x) {
#endif
        return 1;
    }
    return std::make_pair(f(x), T{ 0, 1 }).first;
}
`,
  "neu/Ansicht.m": `@implementation Ansicht
- (IBAction)tippen:(id)sender {
    [self laden];
}
+ (void)ladeMit:(int)a und:(int)b {
}
@end
`,
  "neu/Werte.swift": `struct Werte {
    var stand: Int = 0 { didSet { print(stand) } }
    var groesse: Int {
        didSet { print(groesse) }
    }
    var doppelt: Int { stand * 2 }
    func rechne() {
        var x: Int
        if Bool.random() { x = 1 } else { x = 2 }
        _ = x
    }
}
protocol P {
    var y: Int { get set }
}
`,
};

test("refactoring-audit Klammersprachen: Operatoren, Objective-C, #if-Zweige und Swift-Eigenschaften", () => {
  const liste = funktionen(repoAnlegen(SONDERFAELLE)).map((f) => `${f.datei}:${f.start} ${f.laenge} ${f.name}`);
  assert.deepEqual(liste, [
    "neu/Werte.swift:6 1 doppelt",
    "neu/Werte.swift:7 5 rechne",
    "neu/Ansicht.m:2 3 tippen:",
    "neu/Ansicht.m:5 2 ladeMit:und:",
    "neu/werte.cpp:3 1 operator[]",
    "neu/werte.cpp:4 1 operator==",
    "neu/werte.cpp:5 1 operator bool",
    "neu/werte.cpp:7 3 waehle",
    "neu/werte.cpp:10 5 liste",
    "neu/werte.cpp:15 1 lock",
    "neu/werte.cpp:16 10 zweig",
  ]);
});

test("refactoring-audit Klammersprachen: --lang wählt eine Sprache", () => {
  const nur = funktionen(fixture(), "--lang", "swift");
  assert.deepEqual(nur.map((f) => f.name), ["summe", "init", "doppelt"]);
});
