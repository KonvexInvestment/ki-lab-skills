import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { exportieren, ExportFehler, fingerabdruck } from "../plugins/gemini/scripts/lib/export.mjs";
import { inTeile } from "../plugins/gemini/scripts/lib/teile.mjs";
import { git, repoAnlegen, tmp } from "./hilfen.mjs";

const LANG = `${"tief/".repeat(30)}datei.txt`;

test("Export entspricht dem Commit, auch bei langen Pfaden und Umlauten", () => {
  const repo = repoAnlegen({ "a.txt": "eins\n", "ordner/größe.py": "x = 1\n", [LANG]: "lang\n", "daten.sqlite3": "db" });
  fs.writeFileSync(path.join(repo, "nicht-versioniert.txt"), "privat");
  fs.writeFileSync(path.join(repo, "a.txt"), "geändert, nicht committet\n");
  const ziel = path.join(tmp("export"), "quelle");
  const r = exportieren(repo, ziel);
  assert.equal(fs.readFileSync(path.join(ziel, "a.txt"), "utf8"), "eins\n");
  assert.equal(fs.readFileSync(path.join(ziel, "ordner", "größe.py"), "utf8"), "x = 1\n");
  assert.equal(fs.readFileSync(path.join(ziel, ...LANG.split("/")), "utf8"), "lang\n");
  assert.equal(fs.existsSync(path.join(ziel, "nicht-versioniert.txt")), false);
  assert.deepEqual(r.markiert, ["daten.sqlite3"]);
  assert.equal(r.dateien, 4);
});

test("Versionierte Links brechen den Export ab, bevor eine Datei entsteht", () => {
  const repo = repoAnlegen({ "a.txt": "eins\n" });
  const sha = git(repo, ["hash-object", "-w", "--stdin"], "/etc/passwd");
  git(repo, ["update-index", "--add", "--cacheinfo", `120000,${sha},verweis`]);
  git(repo, ["commit", "-q", "-m", "link"]);
  const ziel = path.join(tmp("export"), "quelle");
  assert.throws(() => exportieren(repo, ziel), (e) => e instanceof ExportFehler && e.art === "links");
  assert.equal(fs.existsSync(path.join(ziel, "a.txt")), false);
});

test("Fingerabdruck erkennt Änderungen im Export", () => {
  const repo = repoAnlegen({ "a.txt": "eins\n" });
  const ziel = path.join(tmp("export"), "quelle");
  exportieren(repo, ziel);
  const vorher = fingerabdruck(ziel);
  assert.equal(fingerabdruck(ziel), vorher);
  fs.writeFileSync(path.join(ziel, "neu.txt"), "x");
  assert.notEqual(fingerabdruck(ziel), vorher);
});

test("Diff-Teile bleiben unter der Grenze und verlieren nichts", () => {
  const block = (n, zeilen) => `diff --git a/f${n} b/f${n}\n${Array.from({ length: zeilen }, (_, i) => `+zeile ${i} ${"x".repeat(40)}\n`).join("")}`;
  const text = block(1, 10) + block(2, 3000) + block(3, 10);
  const teile = inTeile(text, 40000);
  assert.ok(teile.length >= 4);
  for (const t of teile) assert.ok(Buffer.byteLength(t) <= 40000 + 100);
  const zusammen = teile.join("").replaceAll("(Fortsetzung der vorigen Datei)\n", "");
  assert.equal(zusammen, text);
});

test("Export nimmt den genannten Commit und wendet keine Attribute an", () => {
  const repo = repoAnlegen({
    ".gitattributes": "versteckt.txt export-ignore\nersetzt.txt export-subst\n",
    "versteckt.txt": "da\n",
    "ersetzt.txt": "$Format:%H$\n",
    "a.txt": "eins\n",
  });
  const erster = git(repo, ["rev-parse", "HEAD"]);
  fs.writeFileSync(path.join(repo, "a.txt"), "zwei\n");
  git(repo, ["commit", "-q", "-am", "zwei"]);
  const ziel = path.join(tmp("export"), "quelle");
  exportieren(repo, ziel, { commit: erster });
  assert.equal(fs.readFileSync(path.join(ziel, "a.txt"), "utf8"), "eins\n");
  assert.equal(fs.readFileSync(path.join(ziel, "versteckt.txt"), "utf8"), "da\n");
  assert.equal(fs.readFileSync(path.join(ziel, "ersetzt.txt"), "utf8"), "$Format:%H$\n");
});

test("Export: gleiche Inhalte an mehreren Stellen und leere Dateien", () => {
  const repo = repoAnlegen({ "x/a.txt": "gleich\n", "y/b.txt": "gleich\n", "leer.txt": "" });
  const ziel = path.join(tmp("export"), "quelle");
  const r = exportieren(repo, ziel);
  assert.equal(r.dateien, 3);
  assert.equal(fs.readFileSync(path.join(ziel, "y", "b.txt"), "utf8"), "gleich\n");
  assert.equal(fs.readFileSync(path.join(ziel, "leer.txt"), "utf8"), "");
});

// Unter Windows lässt sich a:b.txt gar nicht erst anlegen (Doppelpunkt trennt einen Datenstrom ab).
test("Doppelpunkt im Namen bricht den Export unter macOS und Linux nicht ab", { skip: process.platform === "win32" }, () => {
  const repo = repoAnlegen({ "a:b.txt": "x\n", "ok.txt": "y\n" });
  const ziel = path.join(tmp("export"), "quelle");
  exportieren(repo, ziel);
  assert.equal(fs.readFileSync(path.join(ziel, "a:b.txt"), "utf8"), "x\n");
});
