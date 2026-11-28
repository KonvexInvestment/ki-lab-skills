import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { laufAnlegen, mcpStarten, WIN } from "./hilfen.mjs";

test("Ohne Laufordner bietet der Dienst keine Werkzeuge an", async () => {
  const mcp = mcpStarten({});
  try {
    const init = await mcp.anfrage("initialize", { protocolVersion: "2025-06-18" });
    assert.equal(init.result.serverInfo.name, "gemini-review");
    assert.deepEqual((await mcp.anfrage("tools/list")).result.tools, []);
    const r = await mcp.werkzeug("lesen", { pfad: "auftrag.md" });
    assert.equal(r.fehler, true);
  } finally {
    mcp.beenden();
  }
});

test("Lesen, Ordner und Suchen arbeiten nur im Laufordner", async () => {
  const { basis, lauf } = laufAnlegen();
  if (!WIN) fs.symlinkSync(path.join(basis, "aussen.txt"), path.join(lauf, "quelle", "link.txt"));
  const mcp = mcpStarten({ GEMINI_REVIEW_LAUF: lauf });
  try {
    await mcp.anfrage("initialize", {});
    const namen = (await mcp.anfrage("tools/list")).result.tools.map((t) => t.name);
    assert.deepEqual(namen, ["lesen", "ordner", "suchen"]);

    const a = await mcp.werkzeug("lesen", { pfad: "auftrag.md" });
    assert.equal(a.fehler, false);
    assert.match(a.text, /^auftrag\.md, Zeilen 1 bis 2 von 2\n\s+1\| Auftrag\n\s+2\| zweite Zeile\n\(Ende der Datei\)$/);
    const b = await mcp.werkzeug("lesen", { pfad: "quelle/pkg/modul.py", ab_zeile: 2, zeilen: 1 });
    assert.match(b.text, /Zeilen 2 bis 2 von 2/);
    const c = await mcp.werkzeug("lesen", { pfad: "auftrag.md", zeilen: 1 });
    assert.match(c.text, /weiter mit ab_zeile 2/);

    for (const pfad of ["../aussen.txt", path.join(basis, "aussen.txt"), "quelle/../../aussen.txt", "regeln.json", "rechnen", "QUELLE/pkg/modul.py", "C:/x", ...(WIN ? [] : ["quelle/link.txt"])]) {
      const r = await mcp.werkzeug("lesen", { pfad });
      assert.equal(r.fehler, true, pfad);
      assert.doesNotMatch(r.text, /AUSSEN-GEHEIM/, pfad);
    }

    const w = await mcp.werkzeug("ordner", {});
    assert.equal(w.text, "(Wurzel)\nauftrag.md\nquelle/\nteil-01.diff");
    const q = await mcp.werkzeug("ordner", { pfad: "quelle/pkg" });
    assert.match(q.text, /modul\.py\s+\d+ B/);

    const s = await mcp.werkzeug("suchen", { text: "ROUND(" });
    assert.match(s.text, /^1 Treffer/);
    assert.match(s.text, /pkg\/modul\.py:2:/);
    const s2 = await mcp.werkzeug("suchen", { text: "ROUND(", gross_klein: true });
    assert.match(s2.text, /^0 Treffer/);
    const s3 = await mcp.werkzeug("suchen", { text: "AUSSEN", pfad: "auftrag.md" });
    assert.equal(s3.fehler, true);

    const p = await mcp.werkzeug("python", { code: "print(1)" });
    assert.equal(p.fehler, true);
  } finally {
    mcp.beenden();
  }
});
