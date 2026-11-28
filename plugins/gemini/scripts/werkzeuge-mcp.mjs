#!/usr/bin/env node
// MCP-Dienst „gemini-review“: die einzigen Werkzeuge, mit denen Gemini im Review Dateien sieht.
// Die eingebauten Werkzeuge von agy (read_file, write_file, run_command, Web) sperrt das Plugin per
// Sitzungsregeln. Dieser Dienst liest nur im Laufordner: auftrag.md, teil-NN.diff und den Export
// des Commits unter quelle/. Außerhalb eines Review-Laufs bietet er keine Werkzeuge an.
//
// Umgebung (gesetzt von gemini-companion.mjs für den agy-Prozess):
//   GEMINI_REVIEW_LAUF     Laufordner
//   GEMINI_REVIEW_RECHNEN  pyodide | venv | leer (dann kein Werkzeug python)
//   GEMINI_REVIEW_DENO, GEMINI_REVIEW_PYODIDE  für pyodide
//   GEMINI_REVIEW_VENV     für venv

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { aufloesen, PfadFehler, wurzelEintraege } from "./lib/pfade.mjs";
import { rechnePyodide, rechneVenv, VORAB } from "./lib/rechner.mjs";

const LAUF = process.env.GEMINI_REVIEW_LAUF || "";
const RECHNEN = process.env.GEMINI_REVIEW_RECHNEN || "";
const VERSION = "1.0.0";
const MAX_DATEI = 20 * 1024 * 1024;
const MAX_ANTWORT = 100000;
const STANDARD_ZEILEN = 2000;
const MAX_TREFFER = 200;
const STANDARD_ZEIT_S = 120;
const MAX_ZEIT_S = 900;

function bereit() {
  if (!LAUF) return "Dieser Dienst arbeitet nur in einem Gemini-Review-Lauf.";
  if (!fs.existsSync(path.join(LAUF, "quelle"))) return "Export des Laufs fehlt.";
  return null;
}

function istBinaer(buf) {
  return buf.subarray(0, 8192).includes(0);
}

function lesen({ pfad, ab_zeile, zeilen }) {
  const z = aufloesen(LAUF, pfad);
  if (z.art !== "datei") throw new PfadFehler(`${z.rel || "(Wurzel)"} ist keine Datei; für Ordner das Werkzeug ordner nutzen`);
  const st = fs.statSync(z.abs);
  if (st.size > MAX_DATEI) return `${z.rel}: ${st.size} Bytes, zu groß zum Lesen.`;
  const buf = fs.readFileSync(z.abs);
  if (istBinaer(buf)) return `${z.rel}: Binärdatei, ${st.size} Bytes.`;
  const alle = buf.toString("utf8").split(/\r?\n/);
  if (alle.length && alle[alle.length - 1] === "") alle.pop();
  const start = Math.max(1, Math.floor(Number(ab_zeile) || 1));
  const anzahl = Math.max(1, Math.min(10000, Math.floor(Number(zeilen) || STANDARD_ZEILEN)));
  const aus = [];
  let laenge = 0;
  let letzte = start - 1;
  for (let i = start; i <= Math.min(alle.length, start + anzahl - 1); i += 1) {
    const zeile = `${String(i).padStart(6)}| ${alle[i - 1]}`;
    if (laenge + zeile.length > MAX_ANTWORT && aus.length) break;
    aus.push(zeile);
    laenge += zeile.length + 1;
    letzte = i;
  }
  const kopf = `${z.rel}, Zeilen ${start} bis ${letzte} von ${alle.length}`;
  const fuss = letzte >= alle.length ? "(Ende der Datei)" : `(weiter mit ab_zeile ${letzte + 1})`;
  return `${kopf}\n${aus.join("\n")}\n${fuss}`;
}

function ordner({ pfad }) {
  const z = aufloesen(LAUF, pfad || "");
  if (z.art === "wurzel") return `(Wurzel)\n${wurzelEintraege(LAUF).map((n) => (n === "quelle" ? "quelle/" : n)).join("\n")}`;
  if (z.art !== "ordner") throw new PfadFehler(`${z.rel} ist kein Ordner`);
  const eintraege = fs.readdirSync(z.abs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  const zeilen = eintraege.slice(0, 2000).map((e) => {
    if (e.isDirectory()) return `${e.name}/`;
    if (e.isSymbolicLink()) return `${e.name} (Verknüpfung, nicht lesbar)`;
    return `${e.name}  ${fs.lstatSync(path.join(z.abs, e.name)).size} B`;
  });
  if (eintraege.length > 2000) zeilen.push(`… ${eintraege.length - 2000} weitere Einträge`);
  return `${z.rel}/\n${zeilen.join("\n") || "(leer)"}`;
}

function suchen({ text, pfad, gross_klein }) {
  if (typeof text !== "string" || !text.length) throw new PfadFehler("text fehlt");
  if (text.length > 500) throw new PfadFehler("Suchtext höchstens 500 Zeichen");
  const z = aufloesen(LAUF, pfad || "quelle");
  if (!z.rel.startsWith("quelle")) throw new PfadFehler("gesucht wird nur im Export unter quelle/");
  const genau = Boolean(gross_klein);
  const nadel = genau ? text : text.toLowerCase();
  const treffer = [];
  let dateien = 0;
  const gehe = (abs, rel) => {
    if (treffer.length >= MAX_TREFFER || dateien > 50000) return;
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      for (const n of fs.readdirSync(abs).sort()) gehe(path.join(abs, n), `${rel}/${n}`);
      return;
    }
    if (!st.isFile() || st.size > 2 * 1024 * 1024) return;
    dateien += 1;
    const buf = fs.readFileSync(abs);
    if (istBinaer(buf)) return;
    const zeilen = buf.toString("utf8").split(/\r?\n/);
    for (let i = 0; i < zeilen.length && treffer.length < MAX_TREFFER; i += 1) {
      const zeile = genau ? zeilen[i] : zeilen[i].toLowerCase();
      if (zeile.includes(nadel)) treffer.push(`${rel.replace(/^quelle\//, "")}:${i + 1}: ${zeilen[i].slice(0, 300)}`);
    }
  };
  gehe(z.abs, z.rel);
  const kopf = `${treffer.length}${treffer.length >= MAX_TREFFER ? "+" : ""} Treffer für ${JSON.stringify(text)} in ${z.rel} (Pfade relativ zum Repo)`;
  return `${kopf}\n${treffer.join("\n")}`;
}

async function python(params) {
  const timeoutS = Math.min(MAX_ZEIT_S, Math.max(1, Number(params.timeout_s) || STANDARD_ZEIT_S));
  const quelle = path.join(LAUF, "quelle");
  const rechnen = path.join(LAUF, "rechnen");
  if (RECHNEN === "pyodide") {
    return rechnePyodide({ deno: process.env.GEMINI_REVIEW_DENO || "deno", ordner: process.env.GEMINI_REVIEW_PYODIDE, quelle, rechnen, params, timeoutS });
  }
  if (RECHNEN === "venv") {
    return rechneVenv({ lauf: LAUF, quelle, rechnen, venv: process.env.GEMINI_REVIEW_VENV, params, timeoutS });
  }
  return { text: "Rechnen ist in diesem Lauf abgeschaltet.", isError: true };
}

const WERKZEUGE = [
  {
    name: "lesen",
    description:
      "Liest eine Datei des Reviews mit Zeilennummern. Sichtbar sind auftrag.md, die Diff-Teile teil-NN.diff und der Export des geprüften Commits unter quelle/ (z. B. quelle/src/app.py). Nur relative Pfade. Lange Dateien abschnittsweise mit ab_zeile lesen, bis „(Ende der Datei)“ erscheint.",
    inputSchema: {
      type: "object",
      properties: {
        pfad: { type: "string", description: "z. B. auftrag.md, teil-01.diff oder quelle/pfad/im/repo.py" },
        ab_zeile: { type: "integer", description: "erste Zeile, Standard 1" },
        zeilen: { type: "integer", description: `Anzahl Zeilen, Standard ${STANDARD_ZEILEN}` },
      },
      required: ["pfad"],
    },
  },
  {
    name: "ordner",
    description: "Listet einen Ordner des Reviews auf. Leer oder fehlend: die Wurzel (auftrag.md, Diff-Teile, quelle/). Sonst z. B. quelle oder quelle/src.",
    inputSchema: { type: "object", properties: { pfad: { type: "string" } } },
  },
  {
    name: "suchen",
    description: `Sucht einen Text (kein regulärer Ausdruck) in allen Textdateien unter quelle/ oder einem Unterordner davon. Höchstens ${MAX_TREFFER} Treffer mit Pfad und Zeile, Pfade relativ zum Repo.`,
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        pfad: { type: "string", description: "Standard quelle, sonst z. B. quelle/src" },
        gross_klein: { type: "boolean", description: "Groß- und Kleinschreibung beachten, Standard nein" },
      },
      required: ["text"],
    },
  },
];

function pythonWerkzeug() {
  const pakete = RECHNEN === "pyodide" ? `Python 3.12 (Pyodide) mit ${VORAB.join(", ")} und der Standardbibliothek` : "Python der Projekt-venv mit ihren Paketen";
  return {
    name: "python",
    description:
      `Führt Python aus: ${pakete}. Arbeitsordner ist der Export des geprüften Commits, Repo-Module sind importierbar. ` +
      "Kein Netz, kein Zugriff außerhalb des Exports, Schreiben nur im Ordner aus der Umgebungsvariable RECHNEN. " +
      "Entweder code (Python-Quelltext) oder args (Interpreter-Argumente, z. B. [\"-m\", \"unittest\", \"tests.test_x\"]).",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "Python-Quelltext" },
        args: { type: "array", items: { type: "string" }, description: "Argumente statt code" },
        timeout_s: { type: "number", description: `Zeitgrenze in Sekunden, Standard ${STANDARD_ZEIT_S}, höchstens ${MAX_ZEIT_S}` },
      },
    },
  };
}

function werkzeugListe() {
  if (bereit()) return [];
  return RECHNEN ? [...WERKZEUGE, pythonWerkzeug()] : WERKZEUGE;
}

async function aufrufen(name, args) {
  const problem = bereit();
  if (problem) return { text: problem, isError: true };
  try {
    if (name === "lesen") return { text: lesen(args), isError: false };
    if (name === "ordner") return { text: ordner(args), isError: false };
    if (name === "suchen") return { text: suchen(args), isError: false };
    if (name === "python" && RECHNEN) return await python(args);
  } catch (e) {
    if (e instanceof PfadFehler) return { text: e.message, isError: true };
    return { text: `Fehler: ${e.message}`, isError: true };
  }
  return { text: `unbekanntes Werkzeug ${name}`, isError: true };
}

const senden = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
readline.createInterface({ input: process.stdin }).on("line", async (zeile) => {
  let m;
  try {
    m = JSON.parse(zeile);
  } catch {
    return;
  }
  if (m.id === undefined || m.id === null) return;
  switch (m.method) {
    case "initialize":
      return senden({
        jsonrpc: "2.0",
        id: m.id,
        result: { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "gemini-review", version: VERSION } },
      });
    case "tools/list":
      return senden({ jsonrpc: "2.0", id: m.id, result: { tools: werkzeugListe() } });
    case "tools/call": {
      const r = await aufrufen(m.params?.name, m.params?.arguments || {});
      return senden({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: r.text }], isError: r.isError } });
    }
    case "ping":
      return senden({ jsonrpc: "2.0", id: m.id, result: {} });
    default:
      return senden({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `Methode ${m.method} nicht unterstützt` } });
  }
});
