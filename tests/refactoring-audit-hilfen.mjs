// Gemeinsame Hilfen der refactoring-audit-Tests: scan.py aufrufen und die Ausgabe lesen.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";

import { REPO, WIN } from "./hilfen.mjs";

const SCAN = path.join(REPO, "plugins", "refactoring-audit", "scripts", "scan.py");

function pythonFinden() {
  const kandidaten = WIN ? [["python"], ["py", "-3"], ["python3"]] : [["python3"], ["python"]];
  for (const [cmd, ...vorab] of kandidaten) {
    const r = spawnSync(cmd, [...vorab, "--version"], { encoding: "utf8", windowsHide: true });
    if (r.status === 0 && /Python 3\./.test(`${r.stdout}${r.stderr}`)) return [cmd, ...vorab];
  }
  throw new Error("Python 3 nicht gefunden");
}

const PY = pythonFinden();

export function scan(root, ...args) {
  const r = spawnSync(PY[0], [...PY.slice(1), "-I", "-S", SCAN, root, ...args], { encoding: "utf8", windowsHide: true });
  const lf = (t) => (t ?? "").replace(/\r\n/g, "\n");
  return { status: r.status, out: lf(r.stdout), err: lf(r.stderr) };
}

export function treffer(out, sprache, label) {
  const block = out.split(/^\[/m).filter((b) => b.startsWith(`${sprache}]`)).join("\n");
  assert.ok(block, `Block ${sprache} fehlt`);
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`^${esc}: (\\d+) hits$`, "m").exec(block);
  assert.ok(m, `Zeile ${label} fehlt in ${sprache}`);
  return Number(m[1]);
}

export function abschnitt(out, key) {
  const start = out.indexOf(`== ${key}:`);
  assert.ok(start >= 0, `${key} fehlt`);
  const ende = out.indexOf("\n== ", start + 1);
  return out.slice(start, ende < 0 ? undefined : ende);
}

// Funktionsliste aus --list-functions: [{lang, datei, start, laenge, name}]
export function funktionen(root, ...args) {
  const r = scan(root, "--list-functions", ...args);
  assert.equal(r.status, 0, r.err);
  return r.out.split("\n").filter(Boolean).map((zeile) => {
    const [lang, datei, start, laenge, name] = zeile.split("\t");
    return { lang, datei, start: Number(start), laenge: Number(laenge), name };
  });
}

// 1-basierte Zeile des ersten Vorkommens von nadel in text.
export function zeile(text, nadel) {
  const i = text.indexOf(nadel);
  assert.ok(i >= 0, `${nadel} fehlt`);
  return text.slice(0, i).split("\n").length;
}
