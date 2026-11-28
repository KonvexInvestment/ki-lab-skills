// Findet agy, Deno und Node, auch wenn der PATH der laufenden Sitzung sie noch nicht kennt.
// Hintergrund: Die Installer von agy und Deno tragen sich nur für neu gestartete Programme in den
// Pfad ein. Eine Claude-Code-Sitzung, die vor der Installation lief, findet sie sonst nicht.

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

// Liefert { bin, version, quelle } oder null. Eine Umgebungsvariable hat Vorrang.
export function finde(name, umgebung) {
  if (cache.has(name)) return cache.get(name);
  let treffer = null;
  const vorgabe = umgebung && process.env[umgebung];
  const liste = vorgabe ? [[vorgabe, umgebung]] : [[name, "PATH"], ...kandidaten(name).map((k) => [k, "Installationsordner"])];
  for (const [bin, quelle] of liste) {
    if (quelle !== "PATH" && !fs.existsSync(bin)) continue;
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
