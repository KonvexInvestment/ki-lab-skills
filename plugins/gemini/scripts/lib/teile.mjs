// Teilt einen Diff in Stücke zu höchstens maxBytes, an Dateigrenzen, wenn möglich.

export function inTeile(diffText, maxBytes) {
  const bloecke = diffText.split(/(?=^diff --git )/m).filter((b) => b.length > 0);
  const teile = [];
  let aktuell = "";
  const abschliessen = () => {
    if (aktuell.length) teile.push(aktuell);
    aktuell = "";
  };
  for (const block of bloecke) {
    if (Buffer.byteLength(block) > maxBytes) {
      abschliessen();
      let stueck = "";
      for (const zeile of block.split(/(?<=\n)/)) {
        if (Buffer.byteLength(stueck) + Buffer.byteLength(zeile) > maxBytes && stueck.length) {
          teile.push(stueck);
          stueck = "(Fortsetzung der vorigen Datei)\n";
        }
        stueck += zeile;
      }
      if (stueck.length) teile.push(stueck);
      continue;
    }
    if (Buffer.byteLength(aktuell) + Buffer.byteLength(block) > maxBytes) abschliessen();
    aktuell += block;
  }
  abschliessen();
  return teile;
}
