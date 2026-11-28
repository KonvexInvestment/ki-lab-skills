import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { GENERATOR, HINWEIS, kennzeichnungKommentar, kennzeichnungLesen, kiKennzeichnung } from "../plugins/gemini/scripts/lib/kennzeichnung.mjs";
import { PLUGIN } from "./hilfen.mjs";

test("Kennzeichnung nennt KI, Generator, Modell und Werkzeug", () => {
  const k = kiKennzeichnung({ modell: "gemini-4-neon-xhigh", plugin: "1.0.1" });
  assert.deepEqual(k, {
    ki_erzeugt: true,
    generator: GENERATOR,
    modell: "gemini-4-neon-xhigh",
    werkzeug: "gemini@ki-lab-skills 1.0.1",
    hinweis: HINWEIS,
  });
});

test("Kommentar ist gültiges HTML und liest sich verlustfrei zurück, auch mit -- im Modellnamen", () => {
  for (const modell of ["gemini-4-neon-xhigh", "modell--mit-->ende"]) {
    const k = kiKennzeichnung({ modell, plugin: "1.0.1" });
    const kommentar = kennzeichnungKommentar(k);
    assert.ok(kommentar.startsWith("<!-- ki-kennzeichnung "));
    assert.ok(kommentar.endsWith(" -->"));
    const innen = kommentar.slice("<!--".length, -"-->".length);
    assert.ok(!innen.includes("--"), "kein -- im Kommentarinneren");
    assert.deepEqual(kennzeichnungLesen(`${kommentar}\n# Gemini-Review`), k);
  }
  assert.equal(kennzeichnungLesen("# Gemini-Review"), null);
});

test("Lesen: zweiter Kommentar, kaputtes JSON und Zeilentrenner im Modellnamen", () => {
  const k = kiKennzeichnung({ modell: "gemini-4-neon-xhigh", plugin: "1.0.1" });
  assert.deepEqual(kennzeichnungLesen(`${kennzeichnungKommentar(k)} <!-- {"andere":1} -->\n# Titel`), k);
  assert.equal(kennzeichnungLesen("<!-- ki-kennzeichnung {kaputt} -->\n# Titel"), null);
  const mitTrenner = kiKennzeichnung({ modell: "a\u2028b", plugin: "1.0.1" });
  assert.deepEqual(kennzeichnungLesen(kennzeichnungKommentar(mitTrenner)), mitTrenner);
});

test("Ergebnis trägt den sichtbaren Hinweis und die Datei den Kommentar", () => {
  // Unter Windows checkt Git je nach Einstellung mit CRLF aus; verglichen wird die Form mit LF.
  const quelle = fs.readFileSync(path.join(PLUGIN, "scripts", "gemini-companion.mjs"), "utf8").replace(/\r\n/g, "\n");
  assert.match(quelle, /out\.push\(`# Gemini-Review \(\$\{meta\.model\}\)`\);\n {2}out\.push\(""\);\n {2}out\.push\(`> \$\{HINWEIS\}`\);/);
  assert.match(quelle, /const datei = `\$\{kennzeichnungKommentar\(ki\)\}\\n\$\{rendered\}\\n`;/);
  assert.match(quelle, /fs\.writeFileSync\(path\.join\(runDir, "review\.md"\), datei\);/);
  assert.match(quelle, /JSON\.stringify\(\{ ki_kennzeichnung: ki, \.\.\.meta/);
});
