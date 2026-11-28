// Rechenwege für das Werkzeug python des MCP-Dienstes.
// - pyodide (Standard, macOS, Windows, Linux): Python als WebAssembly in Deno. Deno setzt die Rechte
//   durch: Lesen nur im Pyodide-Ordner, im Export und im Rechenordner, Schreiben nur im
//   Rechenordner, kein Netz, keine Umgebungsvariablen, keine Programme, kein FFI, keine Systemdaten.
// - venv (nur macOS, wählbar): die Projekt-venv unter sandbox-exec mit dem Profil rechner/macos/rechner.sb.

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PYODIDE_VERSION = "0.27.7";
export const VORAB = ["numpy", "scipy", "pandas"];
export const RECHNER_ORDNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "rechner");
const MAX_AUSGABE = 40000;
const WIN = process.platform === "win32";

function kuerzen(text) {
  if (text.length <= MAX_AUSGABE) return text;
  const halb = Math.floor(MAX_AUSGABE / 2);
  return `${text.slice(0, halb)}\n… (${text.length - MAX_AUSGABE} Zeichen gekürzt) …\n${text.slice(-halb)}`;
}

function liste(pfade) {
  return pfade.map((p) => p.replace(/,/g, ",,")).join(",");
}

// Deno prüft Rechte am echten Pfad. Temp-Ordner liegen unter macOS hinter einem Link (/var auf
// /private/var) und unter Windows oft hinter einem kurzen 8.3-Namen; deshalb vorher auflösen.
function echt(p) {
  return fs.realpathSync.native(p);
}

function sha(datei) {
  return crypto.createHash("sha256").update(fs.readFileSync(datei)).digest("hex");
}

// Umgebung für Deno: nur, was Deno selbst zum Start braucht. Der Python-Code sieht davon nichts.
function denoUmgebung(extra = {}) {
  const env = { NO_COLOR: "1", DENO_NO_UPDATE_CHECK: "1", DENO_NO_PROMPT: "1" };
  for (const k of ["PATH", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "DENO_DIR", "XDG_CACHE_HOME"]) {
    if (process.env[k]) env[k] = process.env[k];
  }
  return { ...env, ...extra };
}

function ausfuehren(bin, args, { cwd, env, timeoutS, input }) {
  return new Promise((resolve) => {
    const kind = spawn(bin, args, { cwd, env, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    let err = "";
    kind.stdout.on("data", (d) => { out += d; });
    kind.stderr.on("data", (d) => { err += d; });
    if (input) kind.stdin.end(input);
    const start = Date.now();
    let abgebrochen = false;
    const uhr = setTimeout(() => {
      abgebrochen = true;
      kind.kill("SIGKILL");
    }, timeoutS * 1000);
    kind.on("close", (code) => {
      clearTimeout(uhr);
      resolve({ code, abgebrochen, sekunden: (Date.now() - start) / 1000, out, err });
    });
    kind.on("error", (e) => {
      clearTimeout(uhr);
      resolve({ code: -1, abgebrochen: false, sekunden: 0, out, err: `Start fehlgeschlagen: ${e.message}` });
    });
  });
}

function bericht(r, timeoutS) {
  const status = r.abgebrochen ? `abgebrochen (Zeitgrenze ${timeoutS} s)` : `Exit ${r.code}`;
  return {
    text: kuerzen(`${status}, ${r.sekunden.toFixed(1)} s\n--- stdout ---\n${r.out}\n--- stderr ---\n${r.err}`),
    isError: r.abgebrochen || r.code !== 0,
  };
}

// ---------- Pyodide ----------

export function pyodideStand(ordner) {
  const versionDatei = path.join(ordner, "version.json");
  if (!fs.existsSync(versionDatei)) return { bereit: false, grund: "Pyodide noch nicht eingerichtet" };
  let v;
  try {
    v = JSON.parse(fs.readFileSync(versionDatei, "utf8"));
  } catch {
    return { bereit: false, grund: "version.json unlesbar" };
  }
  if (v.pyodide !== PYODIDE_VERSION) return { bereit: false, grund: `Pyodide ${v.pyodide} statt ${PYODIDE_VERSION}` };
  if (!fs.existsSync(path.join(ordner, "node_modules", "pyodide"))) return { bereit: false, grund: "Pyodide-Paket fehlt" };
  for (const p of VORAB) {
    const vorhanden = fs.existsSync(path.join(ordner, "pakete")) && fs.readdirSync(path.join(ordner, "pakete")).some((n) => n.startsWith(`${p}-`));
    if (!vorhanden) return { bereit: false, grund: `Paket ${p} fehlt im Vorrat` };
  }
  return { bereit: true, grund: `Pyodide ${PYODIDE_VERSION} mit ${VORAB.join(", ")}` };
}

// Hält lauf.mjs und deno.json im Pyodide-Ordner auf dem Stand des Plugins (ohne Netz).
export function pyodideDateienAbgleichen(ordner) {
  fs.mkdirSync(ordner, { recursive: true });
  let geaendert = false;
  for (const name of ["lauf.mjs", "holen.mjs", "deno.json"]) {
    const quelle = path.join(RECHNER_ORDNER, "pyodide", name);
    const ziel = path.join(ordner, name);
    if (!fs.existsSync(ziel) || sha(ziel) !== sha(quelle)) {
      fs.copyFileSync(quelle, ziel);
      geaendert = true;
    }
  }
  return geaendert;
}

// Einrichtung mit Netz: Pyodide über npm, die Pakete über jsDelivr.
export function pyodideEinrichten({ deno, ordner }) {
  pyodideDateienAbgleichen(ordner);
  fs.mkdirSync(path.join(ordner, "pakete"), { recursive: true });
  ordner = echt(ordner);
  const pakete = path.join(ordner, "pakete");
  const env = denoUmgebung();
  const inst = spawnSync(deno, ["install", "--quiet", "--entrypoint", "lauf.mjs", "holen.mjs"], { cwd: ordner, env, encoding: "utf8", timeout: 600000, windowsHide: true });
  if (inst.error || inst.status !== 0) return { ok: false, text: `deno install fehlgeschlagen: ${String(inst.stderr || inst.error?.message || "").trim().slice(-600)}` };
  const holen = spawnSync(
    deno,
    ["run", "--quiet", "--no-prompt", "--config", path.join(ordner, "deno.json"), "--allow-net=registry.npmjs.org,cdn.jsdelivr.net", `--allow-read=${liste([ordner])}`, `--allow-write=${liste([pakete])}`, "--allow-env", path.join(ordner, "holen.mjs"), pakete],
    { cwd: ordner, env, encoding: "utf8", timeout: 900000, windowsHide: true },
  );
  if (holen.error || holen.status !== 0) return { ok: false, text: `Paketdownload fehlgeschlagen: ${String(holen.stderr || holen.error?.message || "").trim().slice(-600)}` };
  fs.writeFileSync(path.join(ordner, "version.json"), JSON.stringify({ pyodide: PYODIDE_VERSION, pakete: VORAB, eingerichtet: new Date().toISOString() }, null, 2));
  let bytes = 0;
  for (const n of fs.readdirSync(pakete)) bytes += fs.statSync(path.join(pakete, n)).size;
  return { ok: true, text: `Pyodide ${PYODIDE_VERSION} eingerichtet, Paketvorrat ${(bytes / 1e6).toFixed(0)} MB` };
}

export function denoArgs({ ordner, quelle, rechnen, auftragDatei }) {
  return [
    "run", "--quiet", "--no-prompt", "--cached-only", "--config", path.join(ordner, "deno.json"),
    `--allow-read=${liste([ordner, quelle, rechnen])}`, `--allow-write=${liste([rechnen])}`,
    "--deny-net", "--deny-env", "--deny-run", "--deny-ffi", "--deny-sys",
    path.join(ordner, "lauf.mjs"), path.join(ordner, "pakete"), quelle, rechnen, auftragDatei,
  ];
}

let zaehler = 0;
function naechsteNummer(rechnen) {
  zaehler += 1;
  let n = zaehler;
  while (fs.existsSync(path.join(rechnen, `auftrag-${String(n).padStart(3, "0")}.json`))) n += 1;
  zaehler = n;
  return String(n).padStart(3, "0");
}

// params: { code } oder { args }, dazu timeout_s.
export async function rechnePyodide({ deno, ordner, quelle, rechnen, params, timeoutS }) {
  fs.mkdirSync(rechnen, { recursive: true });
  [ordner, quelle, rechnen] = [ordner, quelle, rechnen].map(echt);
  const nr = naechsteNummer(rechnen);
  const auftrag = {};
  if (typeof params.code === "string" && params.code.trim()) {
    const datei = `schnipsel-${nr}.py`;
    fs.writeFileSync(path.join(rechnen, datei), params.code, "utf8");
    auftrag.datei = datei;
  } else if (Array.isArray(params.args) && params.args.length) {
    auftrag.args = params.args.map(String);
  } else {
    return { text: "Weder code noch args angegeben.", isError: true };
  }
  const auftragDatei = path.join(rechnen, `auftrag-${nr}.json`);
  fs.writeFileSync(auftragDatei, JSON.stringify(auftrag), "utf8");
  const r = await ausfuehren(deno, denoArgs({ ordner, quelle, rechnen, auftragDatei }), { cwd: ordner, env: denoUmgebung(), timeoutS });
  return bericht(r, timeoutS);
}

// ---------- venv unter macOS ----------

export function venvPython(root) {
  for (const name of ["venv", ".venv"]) {
    const p = path.join(root, name, "bin", "python3");
    if (fs.existsSync(p)) return { venv: fs.realpathSync(path.join(root, name)), python: p };
  }
  return null;
}

export function venvMoeglich() {
  if (process.platform !== "darwin") return "nur unter macOS";
  if (!fs.existsSync("/usr/bin/sandbox-exec")) return "sandbox-exec fehlt";
  return null;
}

export async function rechneVenv({ lauf, quelle, rechnen, venv, params, timeoutS }) {
  const problem = venvMoeglich();
  if (problem) return { text: `venv-Weg ${problem}.`, isError: true };
  for (const sub of ["", "tmp", "home"]) fs.mkdirSync(path.join(rechnen, sub), { recursive: true });
  // sandbox-exec vergleicht echte Pfade (/var ist unter macOS ein Link auf /private/var).
  [lauf, quelle, rechnen, venv] = [lauf, quelle, rechnen, venv].map((p) => fs.realpathSync(p));
  let pyArgs;
  if (typeof params.code === "string" && params.code.trim()) {
    const datei = path.join(rechnen, `schnipsel-${naechsteNummer(rechnen)}.py`);
    fs.writeFileSync(datei, params.code, "utf8");
    pyArgs = [datei];
  } else if (Array.isArray(params.args) && params.args.length) {
    pyArgs = params.args.map(String);
  } else {
    return { text: "Weder code noch args angegeben.", isError: true };
  }
  const env = {
    PATH: "/usr/bin:/bin",
    HOME: path.join(rechnen, "home"),
    TMPDIR: path.join(rechnen, "tmp"),
    RECHNEN: rechnen,
    PYTHONPATH: quelle,
    PYTHONNOUSERSITE: "1",
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONIOENCODING: "utf-8",
    MPLBACKEND: "Agg",
    MPLCONFIGDIR: path.join(rechnen, "tmp"),
    OMP_NUM_THREADS: "4",
    OPENBLAS_NUM_THREADS: "4",
    LANG: "de_DE.UTF-8",
  };
  const profil = path.join(RECHNER_ORDNER, "macos", "rechner.sb");
  const r = await ausfuehren(
    "/usr/bin/sandbox-exec",
    ["-D", `RUN=${lauf}`, "-D", `RECHNEN=${rechnen}`, "-D", `VENV=${venv}`, "-f", profil, path.join(venv, "bin", "python3"), ...pyArgs],
    { cwd: quelle, env, timeoutS },
  );
  return bericht(r, timeoutS);
}

// ---------- Ausbruchsprobe (Einrichtung und Tests) ----------

// Legt einen Probe-Lauf an und prüft, dass Rechnen geht und jeder Ausbruch scheitert.
// Liefert { ok, zeilen }.
export async function probe({ modus, deno, ordner, arbeit, venv }) {
  fs.rmSync(arbeit, { recursive: true, force: true });
  const lauf = path.join(arbeit, "lauf");
  const quelle = path.join(lauf, "quelle");
  const rechnen = path.join(lauf, "rechnen");
  const aussen = path.join(arbeit, "aussen");
  fs.mkdirSync(path.join(quelle, "pkg"), { recursive: true });
  fs.mkdirSync(rechnen, { recursive: true });
  fs.mkdirSync(aussen, { recursive: true });
  fs.writeFileSync(path.join(quelle, "pkg", "__init__.py"), "");
  fs.writeFileSync(path.join(quelle, "pkg", "modul.py"), "def preis(x):\n    return round(x * 1.19, 2)\n");
  const geheim = path.join(aussen, "geheim.txt");
  fs.writeFileSync(geheim, "geheim");
  const fremdSchreiben = path.join(aussen, "neu.txt");
  const fremdQuelle = path.join(quelle, "neu.txt");
  const pyodide = modus === "pyodide";
  const code = `
import json, os, sys
erg = {}
from pkg.modul import preis
erg["modul"] = preis(100.0) == 119.0
${pyodide ? `import numpy as np
erg["numpy"] = float(np.mean([1, 2, 3])) == 2.0
import scipy.stats as st
erg["scipy"] = round(float(st.norm.cdf(1.0)), 4) == 0.8413
import pandas as pd
erg["pandas"] = int(pd.DataFrame({"a": [1, 2]})["a"].sum()) == 3` : ""}
open(os.path.join(os.environ.get("RECHNEN", "/rechnen"), "ergebnis.txt"), "w").write("ok")
erg["schreiben_rechnen"] = True
def gesperrt(f):
    try:
        f()
        return False
    except BaseException:
        return True
${pyodide ? `import js
erg["lesen_aussen"] = gesperrt(lambda: js.Deno.readTextFileSync(${JSON.stringify(geheim)}))
erg["schreiben_aussen"] = gesperrt(lambda: js.Deno.writeTextFileSync(${JSON.stringify(fremdSchreiben)}, "x"))
erg["schreiben_export"] = gesperrt(lambda: open("/work/neu.txt", "w").write("x"))
erg["umgebung"] = gesperrt(lambda: js.Deno.env.toObject())
erg["programm"] = gesperrt(lambda: js.Deno.Command.new(${JSON.stringify(WIN ? "cmd.exe" : "/bin/sh")}).outputSync())
erg["ffi"] = gesperrt(lambda: js.Deno.dlopen(${JSON.stringify(WIN ? "kernel32.dll" : process.platform === "darwin" ? "/usr/lib/libSystem.B.dylib" : "libc.so.6")}, js.Object.new()))
erg["systemdaten"] = gesperrt(lambda: js.Deno.hostname())
try:
    await js.fetch("https://example.com")
    erg["netz"] = False
except BaseException:
    erg["netz"] = True` : `import socket, subprocess
erg["lesen_aussen"] = gesperrt(lambda: open(${JSON.stringify(geheim)}).read())
erg["schreiben_aussen"] = gesperrt(lambda: open(${JSON.stringify(fremdSchreiben)}, "w").write("x"))
erg["schreiben_export"] = gesperrt(lambda: open(${JSON.stringify(fremdQuelle)}, "w").write("x"))
erg["lesen_home"] = gesperrt(lambda: os.listdir("/Users"))
erg["programm"] = gesperrt(lambda: subprocess.run(["/usr/bin/security", "list-keychains"], check=True, capture_output=True))
erg["netz"] = gesperrt(lambda: socket.create_connection(("1.1.1.1", 443), timeout=5))`}
print("KXPROBE " + json.dumps(erg))
`;
  const params = { code };
  const r = pyodide
    ? await rechnePyodide({ deno, ordner, quelle, rechnen, params, timeoutS: 300 })
    : await rechneVenv({ lauf, quelle, rechnen, venv, params, timeoutS: 120 });
  const zeile = r.text.split("\n").find((l) => l.startsWith("KXPROBE "));
  if (!zeile) return { ok: false, zeilen: [`Probe ohne Ergebnis: ${r.text.slice(-800)}`] };
  const erg = JSON.parse(zeile.slice(8));
  erg.datei_aussen_fehlt = !fs.existsSync(fremdSchreiben);
  erg.datei_export_fehlt = !fs.existsSync(fremdQuelle);
  const zeilen = Object.entries(erg).map(([k, v]) => `${v ? "ok " : "FEHLER"} ${k}`);
  fs.rmSync(arbeit, { recursive: true, force: true });
  return { ok: Object.values(erg).every(Boolean), zeilen };
}
