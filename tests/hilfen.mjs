// Gemeinsame Hilfen der Tests.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PLUGIN = path.join(REPO, "plugins", "gemini");
export const WIN = process.platform === "win32";

export function tmp(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `kls-${name}-`));
}

export function git(cwd, args, input) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", input, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

export function repoAnlegen(dateien) {
  const dir = tmp("repo");
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "test@example.invalid"]);
  git(dir, ["config", "user.name", "Test"]);
  git(dir, ["config", "core.autocrlf", "false"]);
  for (const [rel, inhalt] of Object.entries(dateien)) {
    const abs = path.join(dir, ...rel.split("/"));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, inhalt);
  }
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "start"]);
  return dir;
}

// Minimaler MCP-Client über stdio.
export function mcpStarten(env) {
  const kind = spawn(process.execPath, [path.join(PLUGIN, "scripts", "werkzeuge-mcp.mjs")], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  let puffer = "";
  const wartend = new Map();
  kind.stdout.on("data", (d) => {
    puffer += d;
    let i;
    while ((i = puffer.indexOf("\n")) >= 0) {
      const zeile = puffer.slice(0, i);
      puffer = puffer.slice(i + 1);
      const m = JSON.parse(zeile);
      wartend.get(m.id)?.(m);
      wartend.delete(m.id);
    }
  });
  let id = 0;
  const anfrage = (method, params = {}) =>
    new Promise((resolve) => {
      id += 1;
      wartend.set(id, resolve);
      kind.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  return {
    anfrage,
    async werkzeug(name, args) {
      const m = await anfrage("tools/call", { name, arguments: args });
      return { text: m.result.content[0].text, fehler: m.result.isError };
    },
    beenden() {
      kind.stdin.end();
      kind.kill();
    },
  };
}

// Laufordner wie im echten Review.
export function laufAnlegen() {
  const basis = tmp("lauf");
  const lauf = path.join(basis, "lauf");
  fs.mkdirSync(path.join(lauf, "quelle", "pkg"), { recursive: true });
  fs.mkdirSync(path.join(lauf, "quelle", "tests"), { recursive: true });
  fs.mkdirSync(path.join(lauf, "leer"), { recursive: true });
  fs.mkdirSync(path.join(lauf, "rechnen"), { recursive: true });
  fs.writeFileSync(path.join(lauf, "auftrag.md"), "Auftrag\nzweite Zeile\n");
  fs.writeFileSync(path.join(lauf, "teil-01.diff"), "TEIL 1 von 1\ndiff --git a/x b/x\nTEILMARKE: MABC\n");
  fs.writeFileSync(path.join(lauf, "regeln.json"), "{}");
  fs.writeFileSync(path.join(lauf, "quelle", "pkg", "__init__.py"), "");
  fs.writeFileSync(path.join(lauf, "quelle", "pkg", "modul.py"), "def preis(x):\n    return round(x * 1.19, 2)\n");
  fs.writeFileSync(
    path.join(lauf, "quelle", "tests", "test_modul.py"),
    "import unittest\nfrom pkg.modul import preis\n\nclass T(unittest.TestCase):\n    def test_preis(self):\n        self.assertEqual(preis(100.0), 119.0)\n\nif __name__ == '__main__':\n    unittest.main()\n",
  );
  fs.writeFileSync(path.join(lauf, "quelle", "tests", "__init__.py"), "");
  fs.writeFileSync(path.join(basis, "aussen.txt"), "AUSSEN-GEHEIM\n");
  return { basis, lauf };
}
