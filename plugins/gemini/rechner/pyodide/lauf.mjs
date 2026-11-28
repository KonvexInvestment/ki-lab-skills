// Führt einen Rechenauftrag in Pyodide (Python 3.12 als WebAssembly) aus.
// Start nur über scripts/lib/rechner.mjs mit festen Deno-Rechten: Lesen nur im Pyodide-Ordner,
// im Export (/work), in den Quelltexten (/eingabe) und im Arbeitsordner (/rechnen), Schreiben nur
// im Arbeitsordner, kein Netz, keine Umgebungsvariablen, keine Programme, kein FFI. Pakete kommen
// nur aus dem lokalen Vorrat.

import fsNode from "node:fs";
import pathNode from "node:path";
import { loadPyodide } from "npm:pyodide@0.27.7";

// Web-Speicher von Deno (localStorage, Cache API) überdauert den Lauf und braucht keine
// Dateirechte. Er wird entfernt, bevor Python startet, damit kein Review Daten an ein späteres
// weitergeben kann. Worker fallen mit weg, weil jeder Worker eigene Speicher mitbringt; dazu hat
// jeder Lauf eine eigene Herkunft (--location in scripts/lib/rechner.mjs).
for (const name of ["localStorage", "sessionStorage", "caches", "Worker", "BroadcastChannel"]) {
  try {
    delete globalThis[name];
  } catch {
    // nicht löschbar, unten geprüft
  }
  if (globalThis[name] !== undefined) {
    Object.defineProperty(globalThis, name, { value: undefined, configurable: false, writable: false });
  }
  if (globalThis[name] !== undefined) {
    console.error(`${name} ließ sich nicht abschalten`);
    Deno.exit(3);
  }
}

// Eine Rechtesperre von Deno (NotCapable) kennt das Dateisystem von Pyodide nicht; ohne Übersetzung
// endet ein gesperrter Schreibversuch mit einem Absturz statt mit PermissionError in Python.
for (const [name, fn] of Object.entries(fsNode)) {
  if (typeof fn !== "function" || !name.endsWith("Sync")) continue;
  fsNode[name] = function (...args) {
    try {
      return fn.apply(this, args);
    } catch (e) {
      if (e instanceof Deno.errors.NotCapable || e?.name === "NotCapable" || e instanceof Deno.errors.PermissionDenied) {
        const fehler = new Error(`EACCES: ${e.message}`);
        fehler.code = "EACCES";
        fehler.errno = -13;
        throw fehler;
      }
      throw e;
    }
  };
}

const VORAB = ["numpy", "scipy", "pandas"];
const [pakete, quelle, arbeit, auftragDatei] = Deno.args;
const ein = pathNode.dirname(auftragDatei);
const auftrag = JSON.parse(await Deno.readTextFile(auftragDatei));
const still = { messageCallback: () => {}, errorCallback: (m) => console.error(m) };

const py = await loadPyodide({ packageCacheDir: pakete });
// Der Vorrat wird geladen, sobald der Schnipsel etwas außerhalb der Standardbibliothek importiert,
// auch ein Modul des Repos (das seinerseits numpy brauchen kann). Nur reine Standardbibliothek
// startet ohne ihn.
let laden = VORAB;
if (typeof auftrag.datei === "string") {
  const quelltext = await Deno.readTextFile(`${ein}/${auftrag.datei}`);
  const importe = py.pyodide_py.code.find_imports(quelltext).toJs();
  const stdlib = new Set(py.runPython("import sys; list(sys.stdlib_module_names)").toJs());
  // Ein Modul des Repos kann wie ein Modul der Standardbibliothek heißen (etwa statistics.py) und
  // numpy brauchen; dann bleibt der Vorrat.
  const imRepo = (m) => [`${quelle}/${m}.py`, `${quelle}/${m}`].some((p) => {
    try {
      Deno.statSync(p);
      return true;
    } catch {
      return false;
    }
  });
  if (importe.every((m) => stdlib.has(m) && !imRepo(m))) laden = [];
}
if (laden.length) await py.loadPackage(laden, still);

py.FS.mkdir("/work");
py.FS.mount(py.FS.filesystems.NODEFS, { root: quelle }, "/work");
py.FS.mkdir("/rechnen");
py.FS.mount(py.FS.filesystems.NODEFS, { root: arbeit }, "/rechnen");
py.FS.mkdir("/eingabe");
py.FS.mount(py.FS.filesystems.NODEFS, { root: ein }, "/eingabe");
py.globals.set("KX_AUFTRAG", JSON.stringify(auftrag));

await py.runPythonAsync(`
import sys, os, runpy, json, traceback
sys.dont_write_bytecode = True
os.chdir("/work")
sys.path.insert(0, "/work")
os.environ["RECHNEN"] = "/rechnen"
_a = json.loads(KX_AUFTRAG)
KX_CODE = 0
try:
    if _a.get("datei"):
        from pyodide.code import eval_code_async
        sys.argv = ["/eingabe/" + _a["datei"]]
        with open(sys.argv[0], encoding="utf-8") as _f:
            _quelltext = _f.read()
        await eval_code_async(_quelltext, {"__name__": "__main__", "__file__": sys.argv[0]}, return_mode="none", filename=sys.argv[0])
    else:
        _args = list(_a.get("args") or [])
        if _args[:1] == ["-m"] and len(_args) > 1:
            sys.argv = [_args[1]] + _args[2:]
            runpy.run_module(_args[1], run_name="__main__", alter_sys=True)
        elif _args[:1] == ["-c"] and len(_args) > 1:
            from pyodide.code import eval_code_async
            sys.argv = ["-c"] + _args[2:]
            await eval_code_async(_args[1], {"__name__": "__main__"}, return_mode="none", filename="<string>")
        elif _args:
            sys.argv = _args
            runpy.run_path(_args[0], run_name="__main__")
        else:
            print("Weder code noch args angegeben.", file=sys.stderr)
            KX_CODE = 2
except SystemExit as _e:
    if _e.code is None:
        KX_CODE = 0
    elif isinstance(_e.code, int):
        KX_CODE = _e.code
    else:
        print(_e.code, file=sys.stderr)
        KX_CODE = 1
except BaseException:
    traceback.print_exc()
    KX_CODE = 1
sys.stdout.flush()
sys.stderr.flush()
`);
const code = py.globals.get("KX_CODE");
Deno.exit(typeof code === "number" ? code : 1);
