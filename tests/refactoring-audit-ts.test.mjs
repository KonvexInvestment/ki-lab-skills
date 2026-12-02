// refactoring-audit: scan.py zerlegt TypeScript und JavaScript in Funktionen wie der
// TypeScript-Compiler (Startzeile, Länge, Name) und zählt die Muster ohne Kommentare,
// Zeichenketten und Regex-Literale.

import { test } from "node:test";
import assert from "node:assert/strict";

import { repoAnlegen } from "./hilfen.mjs";
import { scan, treffer, abschnitt, funktionen, zeile } from "./refactoring-audit-hilfen.mjs";

const RECHNUNG = `import { invoke } from '@tauri-apps/api/core'

// fetch('kommentar') zählt nicht
/* fetch('block') auch nicht */
const text = "fetch('string') zählt nicht"
const tpl = \`Wert \${fetch('/api')} und fetch('nicht')\`
const re = /fetch\\(/g
const halb = 10 / 2 / 5

export function summe(xs: number[]): number {
  let s = 0
  for (const x of xs) s += x
  return s
}

export const laden = async (id: string): Promise<number | null> => {
  const r = await fetch(\`/api/\${id}\`)
  try { return Number(await r.text()) } catch {}
  return null
}

export class Konto {
  #stand = 0
  @protokoll
  get stand(): number {
    return this.#stand
  }
  buchen(betrag: number): void {
    this.#stand += betrag
  }
}

interface Rechner {
  rechne(a: number): number
  fn: (x: number) => number
}

export const liste = (xs: string[]) => (
  xs.map((x) => x.trim())
)

export const pruefe = (x: unknown): x is string => {
  return typeof x === 'string'
}

const tabelle = {
  'Program:exit'(knoten: unknown) {
    return knoten
  },
  catch(fehler: unknown) {
    return fehler
  },
  [Symbol.iterator]() {
    return [][Symbol.iterator]()
  },
}

export const kurven = <T,>(a: T): T => {
  return a
}

const sofort = (function () {
  return 1
})()

export function ladeWert(): Promise<number> {
  return invoke<number>('wert')
}
`;

const ANSICHT = `export function Ansicht({ name }: { name: string }) {
  return <p title="x">Don't stop {name}</p>
}

export const Knopf = () => {
  console.log('klick')
  return <button onClick={() => { void speichern() }}>Speichern</button>
}
`;

const WERKZEUG = `import fs from 'node:fs'

export function lese(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}

const halbe = (a) => a / 2 / 3

export default function () {
  return Date.now()
}
`;

const lang = (name, zeilen) =>
  `export function ${name}(): number {\n${Array.from({ length: zeilen - 3 }, (_, i) => `  const x${i} = ${i}\n`).join("")}  return 0\n}\n`;

const DOPPELT = "  const a = 1\n  const b = 2\n  const c = a + b\n  const d = c * 2\n  return d\n";

const DATEIEN = {
  "src/rechnung.ts": RECHNUNG,
  "src/Ansicht.tsx": ANSICHT,
  "lib/werkzeug.mjs": WERKZEUG,
  "src/lang.ts": lang("riesig", 120),
  "src/a.ts": `export function eins() {\n${DOPPELT}}\n`,
  "src/b/c.ts": `export const zwei = () => {\n${DOPPELT}}\n`,
  "package.json": JSON.stringify({ dependencies: { react: "^19.0.0", "@tauri-apps/api": "^2.0.0" }, devDependencies: { typescript: "^5" } }),
};

let REPO_TS;
function fixture() {
  REPO_TS ??= repoAnlegen(DATEIEN);
  return REPO_TS;
}

test("refactoring-audit TS: Funktionen mit Startzeile, Länge und Name wie der Compiler", () => {
  const liste = funktionen(fixture()).filter((f) => f.datei === "src/rechnung.ts");
  const erwartet = [
    ["summe", "export function summe", 5],
    ["laden", "export const laden", 5],
    ["stand", "  get stand", 3],
    ["buchen", "  buchen(", 3],
    ["liste", "(xs: string[]) => (", 3],
    ["pruefe", "(x: unknown): x is string", 3],
    ["Program:exit", "  'Program:exit'", 3],
    ["catch", "  catch(fehler", 3],
    ["<computed>", "  [Symbol.iterator]()", 3],
    ["kurven", "<T,>(a: T)", 3],
    ["<anonymous>", "(function () {", 3],
    ["ladeWert", "export function ladeWert", 3],
  ];
  assert.deepEqual(
    liste.map((f) => [f.name, f.start, f.laenge]),
    erwartet.map(([name, nadel, laenge]) => [name, zeile(RECHNUNG, nadel), laenge]),
  );
  for (const f of liste) assert.equal(f.lang, "typescript");
});

test("refactoring-audit TS: JSX mit Apostroph im Text verschiebt nichts, JavaScript getrennt", () => {
  const alle = funktionen(fixture());
  const tsx = alle.filter((f) => f.datei === "src/Ansicht.tsx").map((f) => [f.name, f.start, f.laenge]);
  assert.deepEqual(tsx, [["Ansicht", 1, 3], ["Knopf", 5, 4], ["<anonymous>", 7, 1]]);
  const js = alle.filter((f) => f.datei === "lib/werkzeug.mjs").map((f) => [f.lang, f.name, f.start, f.laenge]);
  assert.deepEqual(js, [["javascript", "lese", 3, 3], ["javascript", "<anonymous>", 9, 3]]);
});

test("refactoring-audit TS: Muster ohne Kommentare, Zeichenketten und Regex, Code in Templates zählt", () => {
  const { status, out } = scan(fixture());
  assert.equal(status, 0);
  assert.match(out, /^Languages: typescript \(5 files\), javascript \(1 files\)$/m);
  assert.match(out, /^Dependencies \(package\.json\): @tauri-apps\/api, react$/m);
  assert.equal(treffer(out, "typescript", "fetch / XMLHttpRequest / axios"), 2);
  assert.equal(treffer(out, "typescript", "IPC invoke( (Tauri, Electron)"), 1);
  assert.equal(treffer(out, "typescript", "I/O modules imported (wrappers defined there are I/O too)"), 1);
  assert.equal(treffer(out, "typescript", "empty catch block"), 1);
  assert.equal(treffer(out, "typescript", "void <call> (result discarded)"), 1);
  assert.equal(treffer(out, "typescript", "console output"), 1);
  assert.equal(treffer(out, "javascript", "file system (node)"), 1);
  assert.equal(treffer(out, "javascript", "I/O modules imported (wrappers defined there are I/O too)"), 1);
  assert.equal(treffer(out, "javascript", "JSON.parse (shape unchecked)"), 1);
  assert.equal(treffer(out, "javascript", "Date.now / new Date()"), 1);
  assert.doesNotMatch(abschnitt(out, "K8"), /\[javascript\][^[]*any \(type escape\)/);
});

test("refactoring-audit TS: K5 und K9 für TypeScript", () => {
  const { out } = scan(fixture());
  assert.match(abschnitt(out, "K5"), /^\s+120\s+src\/lang\.ts:1\s+riesig$/m);
  const k9 = abschnitt(out, "K9");
  assert.match(k9, /\[typescript\]\nGroups of identical function bodies with 5 lines or more: 1\n/);
  assert.match(k9, /^\s+src\/a\.ts:1  eins$/m);
  assert.match(k9, /^\s+src\/b\/c\.ts:1  zwei$/m);
});

test("refactoring-audit TS: --lang typescript lässt JavaScript aus", () => {
  const nur = funktionen(fixture(), "--lang", "typescript");
  assert.ok(nur.length > 0);
  assert.ok(nur.every((f) => f.lang === "typescript"));
});
