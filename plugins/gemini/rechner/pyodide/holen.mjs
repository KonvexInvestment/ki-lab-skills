// Einmaliger Download der Pyodide-Pakete in den lokalen Vorrat (nur bei der Einrichtung, mit Netz
// zu registry.npmjs.org und cdn.jsdelivr.net). Pyodide prüft die Pakete gegen die Prüfsummen
// seiner Paketliste.

import { loadPyodide } from "npm:pyodide@0.27.7";

const py = await loadPyodide({ packageCacheDir: Deno.args[0] });
await py.loadPackage(["numpy", "scipy", "pandas"], { messageCallback: () => {} });
console.log("Pakete geladen: numpy, scipy, pandas");
