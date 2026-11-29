// Marketplace und Plugins passen zusammen: Name, Version, Lizenz, Skills mit Kopfdaten und
// erreichbaren relativen Verweisen.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { REPO } from "./hilfen.mjs";

const marketplace = JSON.parse(fs.readFileSync(path.join(REPO, ".claude-plugin", "marketplace.json"), "utf8"));

function kopfdaten(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!m) return null;
  const felder = {};
  for (const zeile of m[1].split(/\r?\n/)) {
    const z = /^([a-z-]+):\s*(.*)$/.exec(zeile);
    if (z) felder[z[1]] = z[2].trim();
  }
  return felder;
}

for (const eintrag of marketplace.plugins) {
  test(`Plugin ${eintrag.name}: Eintrag und plugin.json stimmen überein`, () => {
    const ordner = path.join(REPO, eintrag.source);
    const plugin = JSON.parse(fs.readFileSync(path.join(ordner, ".claude-plugin", "plugin.json"), "utf8"));
    assert.equal(plugin.name, eintrag.name);
    assert.equal(plugin.version, eintrag.version);
    assert.equal(plugin.license, "Apache-2.0");
    assert.ok(eintrag.description && plugin.description, "Beschreibung fehlt");
  });

  const skills = path.join(REPO, eintrag.source, "skills");
  if (!fs.existsSync(skills)) continue;
  for (const name of fs.readdirSync(skills, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
    test(`Plugin ${eintrag.name}, Skill ${name}: Kopfdaten und Verweise`, () => {
      const datei = path.join(skills, name, "SKILL.md");
      const text = fs.readFileSync(datei, "utf8");
      const kopf = kopfdaten(text);
      assert.ok(kopf, "Kopfdaten fehlen");
      assert.equal(kopf.name, name);
      assert.ok(kopf.description, "description fehlt");
      const dateien = fs.readdirSync(path.join(skills, name), { recursive: true }).filter((d) => d.endsWith(".md"));
      for (const rel of dateien) {
        const abs = path.join(skills, name, rel);
        const inhalt = fs.readFileSync(abs, "utf8");
        const verweise = [...inhalt.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map((m) => m[1]).filter((z) => !/^[a-z]+:/.test(z));
        for (const ziel of verweise) {
          assert.ok(fs.existsSync(path.join(path.dirname(abs), ziel)), `Verweis ${ziel} in ${rel} führt ins Leere`);
        }
      }
    });
  }
}
