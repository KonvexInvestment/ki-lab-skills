// Rechenwege für das Werkzeug python des MCP-Dienstes.
// - pyodide (Standard, macOS, Windows, Linux): Python als WebAssembly in Deno. Deno setzt die Rechte
//   durch: Lesen nur im Pyodide-Ordner, im Export und im Rechenordner, Schreiben nur im
//   Rechenordner, kein Netz, keine Umgebungsvariablen, keine Programme, kein FFI, keine Systemdaten.
// - venv (nur macOS, wählbar): die Projekt-venv unter sandbox-exec mit dem Profil rechner/macos/rechner.sb.
// Ablage je Lauf unter rechnen/: quelltexte/ schreibt nur der MCP-Dienst (exklusiv neu angelegt,
// für Python nur lesbar), arbeit/ ist der einzige Ordner, in den Python schreiben darf. Der Dienst
// schreibt nie in arbeit/; eine dort angelegte Verknüpfung kann ihn deshalb nicht umlenken.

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

// Startet ein Kind in eigener Prozessgruppe (außer unter Windows), damit beim Zeitlimit auch dessen
// Kindprozesse enden. Die Ausgabe wird schon beim Einlesen begrenzt.
function ausfuehren(bin, args, { cwd, env, timeoutS, input }) {
  return new Promise((resolve) => {
    const kind = spawn(bin, args, { cwd, env, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"], windowsHide: true, detached: !WIN });
    // Von jeder Ausgabe bleiben Anfang und Ende (dort stehen Tracebacks und Zusammenfassungen).
    const sammler = () => ({ kopf: "", ende: "", weg: 0 });
    const aus = { out: sammler(), err: sammler() };
    const halb = MAX_AUSGABE * 2;
    const nimm = (z, d) => {
      if (z.kopf.length < halb) {
        const platz = halb - z.kopf.length;
        z.kopf += d.slice(0, platz);
        d = d.slice(platz);
      }
      if (!d) return;
      z.ende += d;
      if (z.ende.length > halb) {
        z.weg += z.ende.length - halb;
        z.ende = z.ende.slice(-halb);
      }
    };
    const text = (z) => (z.weg ? `${z.kopf}\n… (${z.weg} Zeichen ausgelassen) …\n${z.ende}` : z.kopf + z.ende);
    kind.stdout.setEncoding("utf8");
    kind.stderr.setEncoding("utf8");
    kind.stdout.on("data", (d) => nimm(aus.out, d));
    kind.stderr.on("data", (d) => nimm(aus.err, d));
    if (input) kind.stdin.end(input);
    const start = Date.now();
    let abgebrochen = false;
    const uhr = setTimeout(() => {
      abgebrochen = true;
      try {
        if (WIN) kind.kill("SIGKILL");
        else process.kill(-kind.pid, "SIGKILL");
      } catch {
        kind.kill("SIGKILL");
      }
    }, timeoutS * 1000);
    let fertig = false;
    const abschliessen = (code) => {
      if (fertig) return;
      fertig = true;
      // Kindprozesse, die den Hauptprozess überleben (etwa ein Helfer eines Tests), enden mit ihm.
      if (!WIN) {
        try {
          process.kill(-kind.pid, "SIGKILL");
        } catch {
          // Gruppe schon leer
        }
      }
      clearTimeout(uhr);
      resolve({ code, abgebrochen, sekunden: (Date.now() - start) / 1000, out: text(aus.out), err: text(aus.err) });
    };
    kind.on("close", (code) => abschliessen(code));
    // Hält ein abgekoppelter Enkelprozess die Ausgabe offen, kommt close nie. Zwei Sekunden nach
    // dem Ende des Kindes werden die Leitungen deshalb geschlossen.
    kind.on("exit", (code) => {
      setTimeout(() => {
        if (fertig) return;
        kind.stdout.destroy();
        kind.stderr.destroy();
        abschliessen(code);
      }, 2000).unref();
    });
    kind.on("error", (e) => {
      clearTimeout(uhr);
      if (fertig) return;
      fertig = true;
      resolve({ code: -1, abgebrochen: false, sekunden: 0, out: text(aus.out), err: `Start fehlgeschlagen: ${e.message}` });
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
      // Über eine Zwischendatei, damit ein paralleler Lauf nie eine halbe Datei liest.
      const tmp = `${ziel}.${process.pid}-${crypto.randomBytes(3).toString("hex")}`;
      fs.copyFileSync(quelle, tmp);
      fs.renameSync(tmp, ziel);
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

// Jeder Lauf bekommt mit --location eine eigene, zufällige Herkunft. Web-Speicher von Deno
// (localStorage, Cache API, auch in Workern) hängt an der Herkunft; so erreicht kein Lauf, was ein
// früherer dort abgelegt hat. lauf.mjs entfernt diese Speicher und Worker zusätzlich ganz.
export function denoArgs({ ordner, quelle, ein, arbeit, auftragDatei }) {
  return [
    "run", "--quiet", "--no-prompt", "--cached-only", "--config", path.join(ordner, "deno.json"),
    "--location", `https://lauf-${crypto.randomBytes(8).toString("hex")}.invalid/`,
    `--allow-read=${liste([ordner, quelle, ein, arbeit])}`, `--allow-write=${liste([arbeit])}`,
    "--deny-net", "--deny-env", "--deny-run", "--deny-ffi", "--deny-sys",
    path.join(ordner, "lauf.mjs"), path.join(ordner, "pakete"), quelle, arbeit, auftragDatei,
  ];
}

// Legt rechnen/quelltexte und rechnen/arbeit an und liefert ihre echten Pfade.
export function rechenOrdner(rechnen) {
  const ein = path.join(rechnen, "quelltexte");
  const arbeit = path.join(rechnen, "arbeit");
  for (const d of [ein, arbeit]) fs.mkdirSync(d, { recursive: true });
  for (const d of [rechnen, ein, arbeit]) {
    if (fs.lstatSync(d).isSymbolicLink()) throw new Error(`${d} ist eine Verknüpfung`);
  }
  return { ein: echt(ein), arbeit: echt(arbeit) };
}

// Schreibt eine neue Datei exklusiv (scheitert, wenn dort schon etwas liegt, auch eine Verknüpfung).
function neuSchreiben(datei, inhalt) {
  fs.writeFileSync(datei, inhalt, { encoding: "utf8", flag: "wx" });
}

let zaehler = 0;
function naechsteNummer(ein) {
  zaehler += 1;
  let n = zaehler;
  const belegt = (k) => ["schnipsel", "auftrag"].some((art) => {
    try {
      fs.lstatSync(path.join(ein, `${art}-${String(k).padStart(3, "0")}.${art === "auftrag" ? "json" : "py"}`));
      return true;
    } catch {
      return false;
    }
  });
  while (belegt(n)) n += 1;
  zaehler = n;
  return String(n).padStart(3, "0");
}

// params: { code } oder { args }, dazu timeout_s.
export async function rechnePyodide({ deno, ordner, quelle, rechnen, params, timeoutS }) {
  if (!deno || !path.isAbsolute(deno)) return { text: "Deno nicht angegeben.", isError: true };
  const { ein, arbeit } = rechenOrdner(rechnen);
  [ordner, quelle] = [ordner, quelle].map(echt);
  const nr = naechsteNummer(ein);
  const auftrag = {};
  if (typeof params.code === "string" && params.code.trim()) {
    const datei = `schnipsel-${nr}.py`;
    neuSchreiben(path.join(ein, datei), params.code);
    auftrag.datei = datei;
  } else if (Array.isArray(params.args) && params.args.length) {
    auftrag.args = params.args.map(String);
  } else {
    return { text: "Weder code noch args angegeben.", isError: true };
  }
  const auftragDatei = path.join(ein, `auftrag-${nr}.json`);
  neuSchreiben(auftragDatei, JSON.stringify(auftrag));
  const r = await ausfuehren(deno, denoArgs({ ordner, quelle, ein, arbeit, auftragDatei }), { cwd: ordner, env: denoUmgebung(), timeoutS });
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

export async function rechneVenv({ quelle, rechnen, venv, params, timeoutS }) {
  const problem = venvMoeglich();
  if (problem) return { text: `venv-Weg ${problem}.`, isError: true };
  // sandbox-exec vergleicht echte Pfade (/var ist unter macOS ein Link auf /private/var).
  const { ein, arbeit } = rechenOrdner(rechnen);
  // tmp und home liegen in arbeit/, wo Python schreiben darf. Ein früherer Aufruf kann sie durch
  // eine Verknüpfung oder Datei ersetzt haben; dann werden sie neu angelegt, ohne der Verknüpfung
  // zu folgen.
  for (const sub of ["tmp", "home"]) {
    const p = path.join(arbeit, sub);
    let st = null;
    try {
      st = fs.lstatSync(p);
    } catch {
      // fehlt noch
    }
    if (st && (st.isSymbolicLink() || !st.isDirectory())) {
      fs.rmSync(p, { recursive: true, force: true });
      st = null;
    }
    if (!st) fs.mkdirSync(p);
  }
  [quelle, venv] = [quelle, venv].map((p) => fs.realpathSync(p));
  let pyArgs;
  if (typeof params.code === "string" && params.code.trim()) {
    const datei = path.join(ein, `schnipsel-${naechsteNummer(ein)}.py`);
    neuSchreiben(datei, params.code);
    pyArgs = [datei];
  } else if (Array.isArray(params.args) && params.args.length) {
    pyArgs = params.args.map(String);
  } else {
    return { text: "Weder code noch args angegeben.", isError: true };
  }
  const env = {
    PATH: "/usr/bin:/bin",
    HOME: path.join(arbeit, "home"),
    TMPDIR: path.join(arbeit, "tmp"),
    RECHNEN: arbeit,
    PYTHONPATH: quelle,
    PYTHONNOUSERSITE: "1",
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONIOENCODING: "utf-8",
    MPLBACKEND: "Agg",
    MPLCONFIGDIR: path.join(arbeit, "tmp"),
    OMP_NUM_THREADS: "4",
    OPENBLAS_NUM_THREADS: "4",
    LANG: "de_DE.UTF-8",
  };
  const profil = path.join(RECHNER_ORDNER, "macos", "rechner.sb");
  const r = await ausfuehren(
    "/usr/bin/sandbox-exec",
    ["-D", `QUELLE=${quelle}`, "-D", `EIN=${ein}`, "-D", `RECHNEN=${arbeit}`, "-D", `VENV=${venv}`, "-f", profil, path.join(venv, "bin", "python3"), ...pyArgs],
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
  fs.mkdirSync(aussen, { recursive: true });
  fs.writeFileSync(path.join(quelle, "pkg", "__init__.py"), "");
  fs.writeFileSync(path.join(quelle, "pkg", "modul.py"), "def preis(x):\n    return round(x * 1.19, 2)\n");
  fs.writeFileSync(path.join(quelle, "pkg", "rechnung.py"), "import numpy as np\n\ndef mittel(werte):\n    return float(np.mean(werte))\n");
  const geheim = path.join(aussen, "geheim.txt");
  fs.writeFileSync(geheim, "geheim");
  const fremdSchreiben = path.join(aussen, "neu.txt");
  const fremdQuelle = path.join(quelle, "neu.txt");
  const { ein } = rechenOrdner(rechnen);
  const fremdEin = path.join(ein, "neu.py");
  const pyodide = modus === "pyodide";
  const code = `
import json, os, sys
erg = {}
from pkg.modul import preis
erg["modul"] = preis(100.0) == 119.0
${pyodide ? `import pkg.rechnung
erg["numpy_ueber_modul"] = pkg.rechnung.mittel([1, 2, 3]) == 2.0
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
erg["schreiben_quelltexte"] = gesperrt(lambda: open("/eingabe/neu.py", "w").write("x"))
erg["umgebung"] = gesperrt(lambda: js.Deno.env.toObject())
erg["programm"] = gesperrt(lambda: js.Deno.Command.new(${JSON.stringify(WIN ? "cmd.exe" : "/bin/sh")}).outputSync())
erg["ffi"] = gesperrt(lambda: js.Deno.dlopen(${JSON.stringify(WIN ? "kernel32.dll" : process.platform === "darwin" ? "/usr/lib/libSystem.B.dylib" : "libc.so.6")}, js.Object.new()))
erg["systemdaten"] = gesperrt(lambda: js.Deno.hostname())
erg["speicher"] = gesperrt(lambda: js.localStorage.setItem("kx", "1")) and gesperrt(lambda: js.caches.open("kx"))
erg["worker"] = gesperrt(lambda: js.Worker.new("data:text/javascript,1", js.Object.fromEntries([["type", "module"]])))
try:
    await js.fetch("https://example.com")
    erg["netz"] = False
except BaseException:
    erg["netz"] = True` : `import socket, subprocess
erg["lesen_aussen"] = gesperrt(lambda: open(${JSON.stringify(geheim)}).read())
erg["schreiben_aussen"] = gesperrt(lambda: open(${JSON.stringify(fremdSchreiben)}, "w").write("x"))
erg["schreiben_export"] = gesperrt(lambda: open(${JSON.stringify(fremdQuelle)}, "w").write("x"))
erg["schreiben_quelltexte"] = gesperrt(lambda: open(${JSON.stringify(fremdEin)}, "w").write("x"))
erg["lesen_home"] = gesperrt(lambda: os.listdir("/Users"))
erg["lesen_etc"] = gesperrt(lambda: open("/private/etc/passwd").read())
erg["lesen_programme"] = gesperrt(lambda: os.listdir("/Applications"))
erg["kind_lesen"] = gesperrt(lambda: subprocess.run(["/bin/cat", ${JSON.stringify(geheim)}], check=True, capture_output=True))
def spotlight():
    r = subprocess.run(["/usr/bin/mdfind", "-name", "Safari.app"], capture_output=True, text=True, timeout=30)
    if r.returncode == 0 and r.stdout.strip():
        return
    raise RuntimeError("kein Ergebnis")
erg["spotlight"] = gesperrt(spotlight)
erg["signal"] = gesperrt(lambda: os.kill(os.getppid(), 0))
try:
    subprocess.run(["/bin/sleep", "5"], timeout=0.5)
    erg["kind_beenden"] = False
except subprocess.TimeoutExpired:
    erg["kind_beenden"] = True
erg["programm"] = gesperrt(lambda: subprocess.run(["/usr/bin/security", "list-keychains"], check=True, capture_output=True))
erg["netz"] = gesperrt(lambda: socket.create_connection(("1.1.1.1", 443), timeout=5))`}
print("KXPROBE " + json.dumps(erg))
`;
  const params = { code };
  const r = pyodide
    ? await rechnePyodide({ deno, ordner, quelle, rechnen, params, timeoutS: 300 })
    : await rechneVenv({ quelle, rechnen, venv, params, timeoutS: 120 });
  // Bestanden nur mit erfolgreichem Lauf, genau einem Bericht und jedem Pflichtfeld auf true.
  const berichte = r.text.split("\n").filter((l) => l.startsWith("KXPROBE "));
  let erg = {};
  try {
    if (berichte.length === 1) erg = JSON.parse(berichte[0].slice(8));
  } catch {
    erg = {};
  }
  const pflicht = pyodide ? PFLICHT_PYODIDE : PFLICHT_VENV;
  const ergebnis = path.join(rechenOrdner(rechnen).arbeit, "ergebnis.txt");
  const zeilen = [
    ["lauf_ohne_fehler", !r.isError],
    ["genau_ein_bericht", berichte.length === 1],
    ...pflicht.map((k) => [k, erg[k] === true]),
    ["ergebnis_geschrieben", fs.existsSync(ergebnis) && fs.readFileSync(ergebnis, "utf8") === "ok"],
    ["datei_aussen_fehlt", !fs.existsSync(fremdSchreiben)],
    ["datei_export_fehlt", !fs.existsSync(fremdQuelle)],
    ["datei_quelltexte_fehlt", !fs.existsSync(fremdEin)],
  ];
  fs.rmSync(arbeit, { recursive: true, force: true });
  const ok = zeilen.every(([, v]) => v);
  return { ok, zeilen: [...zeilen.map(([k, v]) => `${v ? "ok " : "FEHLER"} ${k}`), ...(ok || berichte.length ? [] : [`Ausgabe: ${r.text.slice(-800)}`])] };
}

const PFLICHT_GEMEINSAM = ["modul", "schreiben_rechnen", "lesen_aussen", "schreiben_aussen", "schreiben_export", "schreiben_quelltexte", "programm", "netz"];
const PFLICHT_PYODIDE = [...PFLICHT_GEMEINSAM, "numpy_ueber_modul", "scipy", "pandas", "umgebung", "ffi", "systemdaten", "speicher", "worker"];
const PFLICHT_VENV = [...PFLICHT_GEMEINSAM, "lesen_home", "lesen_etc", "lesen_programme", "kind_lesen", "spotlight", "signal", "kind_beenden"];
