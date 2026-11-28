// Findet git, agy und Deno als absolute Pfade, auch wenn der PATH der laufenden Sitzung sie noch
// nicht kennt (die Installer von agy und Deno tragen sich nur für neu gestartete Programme ein).
// Gestartet wird immer der absolute Pfad: Unter Windows sucht die Programmsuche von Node ein
// Programm ohne Pfad zuerst im Arbeitsordner, und der ist beim Review das geprüfte Repo.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const WIN = process.platform === "win32";
const cache = new Map();

export function version(bin) {
  const r = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 60000, windowsHide: true });
  if (r.error || r.status !== 0) return null;
  return String(r.stdout || "").trim().split("\n")[0].trim();
}

function kandidaten(name) {
  const home = os.homedir();
  const local = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  if (name === "agy") {
    return WIN ? [path.join(local, "agy", "bin", "agy.exe")] : [path.join(home, ".local", "bin", "agy")];
  }
  if (name === "git") {
    return WIN
      ? [path.join(process.env.ProgramFiles || "C:\\Program Files", "Git", "cmd", "git.exe"), path.join(local, "Programs", "Git", "cmd", "git.exe")]
      : ["/usr/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git"];
  }
  if (name === "deno") {
    if (!WIN) return [path.join(home, ".deno", "bin", "deno"), "/opt/homebrew/bin/deno", "/usr/local/bin/deno"];
    const liste = [path.join(home, ".deno", "bin", "deno.exe"), path.join(local, "Microsoft", "WinGet", "Links", "deno.exe")];
    const pakete = path.join(local, "Microsoft", "WinGet", "Packages");
    try {
      for (const d of fs.readdirSync(pakete)) if (d.startsWith("DenoLand.Deno")) liste.push(path.join(pakete, d, "deno.exe"));
    } catch {
      // kein winget-Ordner
    }
    return liste;
  }
  return [];
}

// Alle Treffer für name in den absoluten Einträgen des PATH (relative Einträge wie "." zählen
// nicht), unter macOS und Linux nur ausführbare Dateien.
export function imPfadAlle(name) {
  const endungen = WIN ? [".exe"] : [""];
  const treffer = [];
  for (const ordner of String(process.env.PATH || process.env.Path || "").split(path.delimiter)) {
    const o = ordner.replace(/^"(.*)"$/, "$1");
    if (!o || !path.isAbsolute(o)) continue;
    for (const endung of endungen) {
      const p = path.join(o, name + endung);
      try {
        if (!fs.statSync(p).isFile()) continue;
        if (!WIN) fs.accessSync(p, fs.constants.X_OK);
        if (!treffer.includes(p)) treffer.push(p);
      } catch {
        // nicht in diesem Ordner oder nicht ausführbar
      }
    }
  }
  return treffer;
}

export function imPfad(name) {
  return imPfadAlle(name)[0] || null;
}

// Liefert { bin, version, quelle } mit absolutem bin oder null. Eine Umgebungsvariable hat Vorrang,
// gilt aber nur mit absolutem Pfad: Ein relativer Wert würde gegen den Arbeitsordner aufgelöst, also
// gegen das geprüfte Repo.
export function finde(name, umgebung) {
  if (cache.has(name)) return cache.get(name);
  let treffer = null;
  const vorgabe = umgebung && process.env[umgebung];
  if (vorgabe && !path.isAbsolute(vorgabe)) {
    process.stderr.write(`gemini-companion: ${umgebung} braucht einen absoluten Pfad, Wert ignoriert\n`);
    cache.set(name, null);
    return null;
  }
  const liste = vorgabe
    ? [[vorgabe, umgebung]]
    : [...imPfadAlle(name).map((p) => [p, "PATH"]), ...kandidaten(name).map((k) => [k, "Installationsordner"])];
  for (const [bin, quelle] of liste) {
    if (!path.isAbsolute(bin) || !fs.existsSync(bin)) continue;
    const v = version(bin);
    if (v) {
      treffer = { bin, version: v, quelle };
      break;
    }
  }
  cache.set(name, treffer);
  return treffer;
}

// Node-Pfad für den Eintrag des MCP-Dienstes in agy: möglichst einer, der Updates übersteht.
export function nodeFuerEintrag() {
  if (!WIN) {
    for (const p of ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]) {
      try {
        if (fs.realpathSync(p) === fs.realpathSync(process.execPath)) return p;
      } catch {
        // Pfad fehlt
      }
    }
  }
  return process.execPath;
}

export function installationshinweis(name) {
  if (name === "agy") {
    return WIN
      ? "agy installieren: irm https://antigravity.google/cli/install.ps1 | iex, danach Claude Code neu starten."
      : "agy installieren: curl -fsSL https://antigravity.google/cli/install.sh | bash, danach Claude Code neu starten.";
  }
  if (name === "deno") {
    return WIN
      ? "Deno installieren: winget install --id DenoLand.Deno -e, danach Claude Code neu starten."
      : "Deno installieren: brew install deno (oder curl -fsSL https://deno.land/install.sh | sh), danach Claude Code neu starten.";
  }
  return "";
}
