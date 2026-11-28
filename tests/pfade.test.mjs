import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { aufloesen, PfadFehler, windowsNameUngueltig, wurzelEintraege, zerlegen } from "../plugins/gemini/scripts/lib/pfade.mjs";
import { laufAnlegen, WIN } from "./hilfen.mjs";

test("zerlegen lehnt absolute Pfade, Laufwerke, Doppelpunkte und .. ab", () => {
  for (const p of ["/etc/passwd", "\\\\server\\freigabe", "C:/Windows", "c:\\x", "quelle/a:b", "..", "quelle/../../x", "quelle/../x", "quelle\\..\\x", "a\0b"]) {
    assert.throws(() => zerlegen(p), PfadFehler, p);
  }
  assert.throws(() => zerlegen(42), PfadFehler);
});

test("zerlegen normalisiert Trenner und leere Teile", () => {
  assert.deepEqual(zerlegen("quelle\\pkg//modul.py"), ["quelle", "pkg", "modul.py"]);
  assert.deepEqual(zerlegen("./quelle/./pkg"), ["quelle", "pkg"]);
  assert.deepEqual(zerlegen(""), []);
});

test("Windows-Gerätenamen und Namen mit Punkt am Ende sind gesperrt", { skip: !WIN }, () => {
  for (const p of ["quelle/CON", "quelle/nul.txt", "quelle/com1", "quelle/a./x.py", "quelle/a /x.py", "quelle/b."]) {
    assert.throws(() => zerlegen(p), PfadFehler, p);
  }
});

test("aufloesen zeigt nur auftrag.md, Diff-Teile und quelle/", () => {
  const { lauf } = laufAnlegen();
  assert.equal(aufloesen(lauf, "auftrag.md").art, "datei");
  assert.equal(aufloesen(lauf, "teil-01.diff").art, "datei");
  assert.equal(aufloesen(lauf, "quelle/pkg/modul.py").art, "datei");
  assert.equal(aufloesen(lauf, "quelle").art, "ordner");
  assert.equal(aufloesen(lauf, "").art, "wurzel");
  for (const p of ["regeln.json", "rechnen", "rechnen/x.py", "leer", "QUELLE/pkg/modul.py", "Quelle", "AUFTRAG.md", "quelle/fehlt.py"]) {
    assert.throws(() => aufloesen(lauf, p), PfadFehler, p);
  }
  assert.deepEqual(wurzelEintraege(lauf), ["auftrag.md", "quelle", "teil-01.diff"]);
});

test("aufloesen folgt keinen Verknüpfungen", { skip: WIN }, () => {
  const { basis, lauf } = laufAnlegen();
  fs.symlinkSync(path.join(basis, "aussen.txt"), path.join(lauf, "quelle", "link.txt"));
  fs.symlinkSync(basis, path.join(lauf, "quelle", "ordnerlink"));
  assert.throws(() => aufloesen(lauf, "quelle/link.txt"), /Verknüpfungen/);
  assert.throws(() => aufloesen(lauf, "quelle/ordnerlink/aussen.txt"), /Verknüpfungen/);
});

test("Windows-Gerätenamen mit hochgestellten Ziffern und Endung", () => {
  for (const n of ["COM¹.txt", "lpt²", "Com³.log", "nul.tar.gz", "CON .txt", "aux   .md"]) assert.equal(windowsNameUngueltig(n), true, n);
  for (const n of ["com10.txt", "console.txt", "nullable.py"]) assert.equal(windowsNameUngueltig(n), false, n);
});
