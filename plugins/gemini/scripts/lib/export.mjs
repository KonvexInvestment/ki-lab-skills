// Export eines Commits in den Laufordner, direkt aus den Git-Objekten.
// git ls-tree liefert Pfade, Modi und Objekte, git cat-file --batch die rohen Inhalte. Anders als
// git archive wendet das keine Attribute an: Dateien mit export-ignore fehlen nicht, export-subst
// ändert nichts, und es laufen keine Filter. Verknüpfungen werden erkannt, bevor eine Datei entsteht.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { windowsNameUngueltig } from "./pfade.mjs";

const WIN = process.platform === "win32";
const PRIVATE_NAMES = new Set(["settings.json", "test_data", ".env", "output", "logs"]);
const PRIVATE_PATTERN = /\.(sqlite3?|db)(-wal|-shm|-journal)?$/i;
const STUECK = 2000;
const PUFFER = 4 * 1024 * 1024 * 1024;

export class ExportFehler extends Error {
  constructor(message, art) {
    super(message);
    this.art = art;
  }
}

function gitLauf(git, repo, args, input) {
  const r = spawnSync(git, args, { cwd: repo, input, maxBuffer: PUFFER, windowsHide: true });
  if (r.error || r.status !== 0) {
    throw new ExportFehler(`git ${args[0]} fehlgeschlagen: ${String(r.stderr || r.error?.message || "").trim()}`, "git");
  }
  return r.stdout;
}

// Zerlegt die Ausgabe von git ls-tree -r -z in { modus, typ, sha, name }.
export function baumEintraege(roh) {
  const eintraege = [];
  for (const satz of roh.toString("utf8").split("\0")) {
    if (!satz) continue;
    const tab = satz.indexOf("\t");
    const [modus, typ, sha] = satz.slice(0, Math.max(tab, 0)).split(" ");
    if (tab < 0 || !modus || !typ || !/^[0-9a-f]{40,64}$/.test(sha || "")) throw new ExportFehler(`unerwartete Zeile von git ls-tree: ${satz.slice(0, 120)}`, "git");
    eintraege.push({ modus, typ, sha, name: satz.slice(tab + 1) });
  }
  return eintraege;
}

// Prüft einen Pfad aus dem Commit. Liefert die Teile, oder null, wenn der Name auf diesem System
// nicht anlegbar ist (etwa ein Doppelpunkt unter Windows). Wirft bei Ausbruchsversuchen.
export function pfadTeile(name) {
  const teile = name.split("/");
  // Ein Doppelpunkt (etwa a:b.txt) ist unter macOS und Linux ein normaler Name; unter Windows
  // fängt ihn windowsNameUngueltig ab, bevor ein Pfad entsteht.
  if (!name || name.startsWith("/") || name.includes("\\") || name.includes("\0") || teile.some((t) => t === "" || t === "." || t === "..")) {
    throw new ExportFehler(`unsicherer Pfad im Commit: ${name}`, "archiv");
  }
  if (WIN && teile.some(windowsNameUngueltig)) return null;
  return teile;
}

// Liest Blobs über git cat-file --batch und ruft je Blob schreib(sha, daten).
function blobsLesen(git, repo, shas, schreib) {
  for (let i = 0; i < shas.length; i += STUECK) {
    const teil = shas.slice(i, i + STUECK);
    const aus = gitLauf(git, repo, ["cat-file", "--batch"], `${teil.join("\n")}\n`);
    let pos = 0;
    for (const sha of teil) {
      const nl = aus.indexOf(0x0a, pos);
      const kopf = nl < 0 ? [] : aus.subarray(pos, nl).toString("utf8").split(" ");
      if (kopf[0] !== sha || kopf[1] !== "blob" || !/^\d+$/.test(kopf[2] || "")) {
        throw new ExportFehler(`unerwartete Antwort von git cat-file für ${sha}`, "git");
      }
      const groesse = Number(kopf[2]);
      if (nl + 1 + groesse > aus.length) throw new ExportFehler(`unvollständige Antwort von git cat-file für ${sha}`, "git");
      schreib(sha, aus.subarray(nl + 1, nl + 1 + groesse));
      pos = nl + 1 + groesse + 1;
    }
  }
}

// Schreibt den Commit nach ziel. Bricht bei versionierten Verknüpfungen ab, bevor eine Datei entsteht.
export function exportieren(repo, ziel, { git = "git", commit = "HEAD" } = {}) {
  const eintraege = baumEintraege(gitLauf(git, repo, ["ls-tree", "-r", "-z", "--full-tree", commit]));
  const links = eintraege.filter((e) => e.modus === "120000").map((e) => e.name);
  if (links.length) throw new ExportFehler(`versionierte Links im Export, Lauf abgebrochen: ${links.slice(0, 20).join(", ")}`, "links");
  const dateien = [];
  const ordner = [];
  const uebersprungen = [];
  for (const e of eintraege) {
    const teile = pfadTeile(e.name);
    if (!teile) uebersprungen.push(e.name);
    else if (e.typ === "blob") dateien.push({ ...e, teile });
    else if (e.typ === "commit") ordner.push(teile);
    else throw new ExportFehler(`unbekannter Eintrag ${e.typ} für ${e.name}`, "archiv");
  }
  fs.mkdirSync(ziel, { recursive: true });
  const ordnerAnlegen = (abs, name) => {
    try {
      fs.mkdirSync(abs, { recursive: true });
    } catch (err) {
      // etwa Datei foo und Ordner Foo/ auf einem Dateisystem ohne Unterscheidung der Schreibweise
      throw new ExportFehler(`Ordner für ${name} nicht anlegbar (${err.code || err.message})`, "datei");
    }
  };
  for (const teile of ordner) ordnerAnlegen(path.join(ziel, ...teile), teile.join("/"));
  const jeSha = new Map();
  for (const d of dateien) {
    if (!jeSha.has(d.sha)) jeSha.set(d.sha, []);
    jeSha.get(d.sha).push(d);
  }
  const markiert = [];
  blobsLesen(git, repo, [...jeSha.keys()], (sha, daten) => {
    for (const d of jeSha.get(sha)) {
      const abs = path.join(ziel, ...d.teile);
      ordnerAnlegen(path.dirname(abs), d.name);
      try {
        fs.writeFileSync(abs, daten, { flag: "wx" });
      } catch (err) {
        throw new ExportFehler(`Datei ${d.name} nicht anlegbar (${err.code || err.message})`, "datei");
      }
      const name = d.teile[d.teile.length - 1];
      if (PRIVATE_PATTERN.test(name) || (d.teile.length === 1 && PRIVATE_NAMES.has(name))) markiert.push(d.name);
    }
  });
  return { markiert: markiert.sort(), dateien: dateien.length, uebersprungen };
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
