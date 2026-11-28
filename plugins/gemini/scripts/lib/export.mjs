// Export des Commits HEAD in den Laufordner, ohne externes tar.
// git archive liefert ein tar-Archiv; dieses Modul entpackt es selbst. Dadurch verhält sich der
// Export auf macOS, Linux und Windows gleich, und Verknüpfungen werden erkannt, bevor sie entstehen.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const BLOCK = 512;
const PRIVATE_NAMES = new Set(["settings.json", "test_data", ".env", "output", "logs"]);
const PRIVATE_PATTERN = /\.(sqlite3?|db)(-wal|-shm|-journal)?$/i;

export class ExportFehler extends Error {
  constructor(message, art) {
    super(message);
    this.art = art;
  }
}

function text(buf, start, len) {
  const teil = buf.subarray(start, start + len);
  const ende = teil.indexOf(0);
  return teil.subarray(0, ende === -1 ? teil.length : ende).toString("utf8");
}

function oktal(buf, start, len) {
  const roh = text(buf, start, len).trim();
  if (!roh) return 0;
  if (!/^[0-7]+$/.test(roh)) throw new ExportFehler(`ungültige Größenangabe im Archiv: ${roh}`, "archiv");
  return parseInt(roh, 8);
}

function paxWerte(daten) {
  const werte = {};
  let pos = 0;
  const s = daten.toString("utf8");
  while (pos < s.length) {
    const leer = s.indexOf(" ", pos);
    if (leer === -1) break;
    const laenge = parseInt(s.slice(pos, leer), 10);
    if (!Number.isFinite(laenge) || laenge <= 0) break;
    const satz = s.slice(leer + 1, pos + laenge - 1);
    const gleich = satz.indexOf("=");
    if (gleich > 0) werte[satz.slice(0, gleich)] = satz.slice(gleich + 1);
    pos += laenge;
  }
  return werte;
}

function sichererPfad(name) {
  const teile = name.replace(/\\/g, "/").split("/").filter((t) => t !== "" && t !== ".");
  if (!teile.length) return null;
  if (name.startsWith("/") || /^[A-Za-z]:/.test(name) || teile.includes("..")) {
    throw new ExportFehler(`unsicherer Pfad im Archiv: ${name}`, "archiv");
  }
  return teile;
}

// Zerlegt ein tar-Archiv in Einträge { name, art: "datei"|"ordner"|"link", daten }.
export function tarEintraege(archiv) {
  const eintraege = [];
  let pos = 0;
  let pax = {};
  while (pos + BLOCK <= archiv.length) {
    const kopf = archiv.subarray(pos, pos + BLOCK);
    if (kopf.every((b) => b === 0)) break;
    const typ = String.fromCharCode(kopf[156] || 48);
    const groesse = oktal(kopf, 124, 12);
    const prefix = text(kopf, 345, 155);
    const kurz = text(kopf, 0, 100);
    const daten = archiv.subarray(pos + BLOCK, pos + BLOCK + groesse);
    pos += BLOCK + Math.ceil(groesse / BLOCK) * BLOCK;
    if (typ === "g") continue;
    if (typ === "x") {
      pax = paxWerte(daten);
      continue;
    }
    const name = pax.path || (prefix ? `${prefix}/${kurz}` : kurz);
    pax = {};
    if (typ === "0" || typ === "\0" || typ === "7") eintraege.push({ name, art: "datei", daten });
    else if (typ === "5") eintraege.push({ name, art: "ordner" });
    else if (typ === "2" || typ === "1") eintraege.push({ name, art: "link" });
    else throw new ExportFehler(`unbekannter Eintragstyp ${JSON.stringify(typ)} für ${name}`, "archiv");
  }
  return eintraege;
}

// Schreibt HEAD des Repos nach ziel. Bricht bei versionierten Verknüpfungen ab, bevor eine Datei entsteht.
export function exportieren(repo, ziel) {
  const archiv = spawnSync("git", ["archive", "--format=tar", "HEAD"], { cwd: repo, maxBuffer: 4 * 1024 * 1024 * 1024, windowsHide: true });
  if (archiv.error || archiv.status !== 0) {
    throw new ExportFehler(`git archive fehlgeschlagen: ${String(archiv.stderr || archiv.error?.message || "").trim()}`, "git");
  }
  const eintraege = tarEintraege(archiv.stdout);
  const links = eintraege.filter((e) => e.art === "link").map((e) => e.name);
  if (links.length) throw new ExportFehler(`versionierte Links im Export, Lauf abgebrochen: ${links.slice(0, 20).join(", ")}`, "links");
  fs.mkdirSync(ziel, { recursive: true });
  const markiert = [];
  for (const e of eintraege) {
    const teile = sichererPfad(e.name);
    if (!teile) continue;
    const abs = path.join(ziel, ...teile);
    if (e.art === "ordner") {
      fs.mkdirSync(abs, { recursive: true });
      continue;
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    try {
      fs.writeFileSync(abs, e.daten, { flag: "wx" });
    } catch (err) {
      throw new ExportFehler(`Datei ${teile.join("/")} nicht anlegbar (${err.code || err.message})`, "datei");
    }
    const name = teile[teile.length - 1];
    if (PRIVATE_PATTERN.test(name) || (teile.length === 1 && PRIVATE_NAMES.has(name))) markiert.push(teile.join("/"));
  }
  return { markiert, dateien: eintraege.filter((e) => e.art === "datei").length };
}

// Fingerabdruck eines Ordners, um Änderungen während des Laufs zu erkennen.
export function fingerabdruck(ordner) {
  const hash = crypto.createHash("sha256");
  const gehe = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const abs = path.join(d, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      const st = fs.lstatSync(abs);
      hash.update(`${r}\0${st.isDirectory() ? "d" : st.isSymbolicLink() ? "l" : "f"}\0${st.size}\0${st.mtimeMs}\n`);
      if (st.isDirectory()) gehe(abs, r);
    }
  };
  gehe(ordner, "");
  return hash.digest("hex");
}
