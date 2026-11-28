// Rechenwege mit echtem Deno und Pyodide (GEMINI_TEST_PYODIDE=1, lädt beim ersten Lauf rund 30 MB)
// und unter macOS mit einer venv (GEMINI_TEST_VENV=<Pfad zur venv>).

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { finde } from "../plugins/gemini/scripts/lib/programme.mjs";
import { probe, pyodideEinrichten, pyodideStand } from "../plugins/gemini/scripts/lib/rechner.mjs";
import { laufAnlegen, mcpStarten, tmp } from "./hilfen.mjs";

const PYODIDE = process.env.GEMINI_TEST_PYODIDE === "1";
const VENV = process.env.GEMINI_TEST_VENV || "";
let ordner = null;

function pyodideOrdner() {
  if (ordner) return ordner;
  const deno = finde("deno", "GEMINI_DENO_BIN");
  assert.ok(deno, "Deno fehlt");
  ordner = process.env.GEMINI_TEST_PYODIDE_ORDNER || path.join(tmp("pyodide"), "pyodide");
  if (!pyodideStand(ordner).bereit) {
    const e = pyodideEinrichten({ deno: deno.bin, ordner });
    assert.ok(e.ok, e.text);
  }
  return ordner;
}

test("Pyodide: Ausbruchsprobe", { skip: !PYODIDE, timeout: 900000 }, async () => {
  const deno = finde("deno", "GEMINI_DENO_BIN");
  const p = await probe({ modus: "pyodide", deno: deno.bin, ordner: pyodideOrdner(), arbeit: tmp("probe") });
  assert.ok(p.ok, p.zeilen.join("\n"));
});

test("Pyodide über den MCP-Dienst: Code, unittest und Exitcodes", { skip: !PYODIDE, timeout: 900000 }, async () => {
  const deno = finde("deno", "GEMINI_DENO_BIN");
  const { basis, lauf } = laufAnlegen();
  const mcp = mcpStarten({ GEMINI_REVIEW_LAUF: lauf, GEMINI_REVIEW_RECHNEN: "pyodide", GEMINI_REVIEW_DENO: deno.bin, GEMINI_REVIEW_PYODIDE: pyodideOrdner() });
  try {
    await mcp.anfrage("initialize", {});
    const namen = (await mcp.anfrage("tools/list")).result.tools.map((t) => t.name);
    assert.ok(namen.includes("python"));
    const a = await mcp.werkzeug("python", { code: "import numpy as np\nfrom pkg.modul import preis\nprint(preis(10.0), float(np.sum([1, 2])))" });
    assert.equal(a.fehler, false, a.text);
    assert.match(a.text, /11\.9 3\.0/);
    const b = await mcp.werkzeug("python", { args: ["-m", "unittest", "tests.test_modul", "-v"] });
    assert.equal(b.fehler, false, b.text);
    assert.match(b.text, /test_preis .* ok/);
    const c = await mcp.werkzeug("python", { code: "import sys\nsys.exit(3)" });
    assert.equal(c.fehler, true);
    assert.match(c.text, /^Exit 3/);
    const d = await mcp.werkzeug("python", { code: `print(open(${JSON.stringify(path.join(basis, "aussen.txt"))}).read())` });
    assert.equal(d.fehler, true);
    assert.doesNotMatch(d.text, /AUSSEN-GEHEIM/);
    const e = await mcp.werkzeug("python", { code: "import asyncio\nawait asyncio.sleep(0)\nprint('await geht')" });
    assert.match(e.text, /await geht/);
  } finally {
    mcp.beenden();
  }
});

test("venv unter macOS: Ausbruchsprobe", { skip: !VENV || process.platform !== "darwin", timeout: 300000 }, async () => {
  const p = await probe({ modus: "venv", arbeit: tmp("probe-venv"), venv: VENV });
  assert.ok(p.ok, p.zeilen.join("\n"));
});
