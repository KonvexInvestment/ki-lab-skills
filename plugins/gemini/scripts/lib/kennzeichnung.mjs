// Kennzeichnung jedes Ergebnisses als von einer KI erzeugt (Transparenz nach Art. 50 Abs. 2 der
// EU-KI-Verordnung). Sichtbar steht der Hinweis im Kopf des Ergebnisses, maschinenlesbar als Feld
// `ki_kennzeichnung` in meta.json und als Kommentar in der ersten Zeile von review.md.

export const GENERATOR = "Google Gemini über die Antigravity CLI (agy)";
export const HINWEIS = "Erstellt von Gemini (KI). Vor der Übernahme prüfen.";

export function kiKennzeichnung({ modell, plugin }) {
  return {
    ki_erzeugt: true,
    generator: GENERATOR,
    modell: String(modell),
    werkzeug: `gemini@ki-lab-skills ${plugin}`,
    hinweis: HINWEIS,
  };
}

// HTML-Kommentar für Markdown: in der Anzeige unsichtbar, für Programme lesbar. "--" würde den
// Kommentar beenden und steht deshalb als JSON-Escape "--" darin; JSON.parse liest es zurück.
export function kennzeichnungKommentar(kennzeichnung) {
  const json = JSON.stringify(kennzeichnung).replace(/--/g, "-\\u002d");
  return `<!-- ki-kennzeichnung ${json} -->`;
}

// Nicht gierig und über Zeilentrenner hinweg: " -->" kann im JSON nicht vorkommen, weil "--"
// escapt ist. Kaputtes JSON gilt als fehlende Kennzeichnung.
export function kennzeichnungLesen(text) {
  const m = /^<!-- ki-kennzeichnung (\{[\s\S]*?\}) -->/.exec(String(text));
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}
