// Pfadprüfung für die Lesewerkzeuge des MCP-Dienstes.
// Sichtbar sind nur auftrag.md, die Diff-Teile teil-NN.diff und der Export unter quelle/.
// Angenommen werden nur relative Pfade ohne "..", ohne Laufwerk und ohne Doppelpunkt; jede Stufe
// wird mit lstat geprüft, Verknüpfungen werden nicht verfolgt. Weil nie ein Pfad außerhalb des
// Laufordners gebildet wird, spielt die Groß- und Kleinschreibung des Dateisystems keine Rolle.

import fs from "node:fs";
import path from "node:path";

const WIN = process.platform === "win32";
// Gerätenamen von Windows, auch mit Endung und mit den hochgestellten Ziffern ¹, ² und ³.
// Windows übergeht Leerzeichen vor der Endung („CON .txt“ ist das Gerät CON).
const GERAETE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$) *(\..*)?$/i;
export const OBEN = /^(auftrag\.md|teil-\d{2,3}\.diff)$/;

export class PfadFehler extends Error {}

// Unter Windows ungültige oder mehrdeutige Namen: Gerätenamen, Punkt oder Leerzeichen am Ende,
// reservierte Zeichen (der Doppelpunkt würde einen NTFS-Datenstrom bezeichnen) und Steuerzeichen.
export function windowsNameUngueltig(teil) {
  return GERAETE.test(teil) || /[ .]$/.test(teil) || /[<>:"|?*\x00-\x1f]/.test(teil);
}

export function zerlegen(eingabe) {
  if (typeof eingabe !== "string") throw new PfadFehler("pfad muss ein Text sein");
  const roh = eingabe.trim().replace(/\\/g, "/");
  if (roh.includes("\0")) throw new PfadFehler("ungültiges Zeichen im Pfad");
  if (roh.startsWith("/") || roh.includes(":")) {
    throw new PfadFehler("nur relative Pfade wie quelle/src/datei.py oder teil-01.diff");
  }
  const teile = roh.split("/").filter((t) => t !== "" && t !== ".");
  if (teile.includes("..")) throw new PfadFehler("'..' ist nicht erlaubt");
  if (WIN && teile.some(windowsNameUngueltig)) throw new PfadFehler("ungültiger Dateiname");
  return teile;
}

// Liefert { abs, rel, art } für einen sichtbaren Pfad oder wirft PfadFehler.
export function aufloesen(lauf, eingabe) {
  const teile = zerlegen(eingabe ?? "");
  if (!teile.length) return { abs: lauf, rel: "", art: "wurzel" };
  if (teile[0] !== "quelle" && !(teile.length === 1 && OBEN.test(teile[0]))) {
    throw new PfadFehler("sichtbar sind nur auftrag.md, teil-NN.diff und der Export unter quelle/");
  }
  let abs = lauf;
  let st = null;
  for (const t of teile) {
    abs = path.join(abs, t);
    try {
      st = fs.lstatSync(abs);
    } catch {
      throw new PfadFehler(`nicht gefunden: ${teile.join("/")}`);
    }
    if (st.isSymbolicLink()) throw new PfadFehler("Verknüpfungen werden nicht gelesen");
  }
  return { abs, rel: teile.join("/"), art: st.isDirectory() ? "ordner" : st.isFile() ? "datei" : "sonstiges" };
}

// Inhalt der Wurzel: nur die sichtbaren Einträge.
export function wurzelEintraege(lauf) {
  return fs
    .readdirSync(lauf, { withFileTypes: true })
    .filter((e) => (e.name === "quelle" && e.isDirectory()) || (OBEN.test(e.name) && e.isFile()))
    .map((e) => e.name)
    .sort();
}
