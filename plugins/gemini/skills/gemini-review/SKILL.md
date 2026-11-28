---
name: gemini-review
description: Gemini als zweites Code-Review vor dem Merge über die Antigravity CLI (agy), nur lesend. Nutzen, wenn ein PR-Review mit Gemini laufen soll, parallel oder zusätzlich zu einer anderen Review-Runde, oder für einen freien Prüfauftrag an Gemini.
---

# Gemini-Review

Skript: `node "${CLAUDE_PLUGIN_ROOT}/scripts/gemini-companion.mjs" <Befehl>`

## Aufrufe

- Review des Branch-Diffs: `review --cwd <PR-Worktree> [--base origin/main] [--out <Datei>]`
- Gegnerisch mit Schwerpunkt: `adversarial-review --cwd <PR-Worktree> --focus-file <absoluter Pfad>` oder Schwerpunkt als Rest der Zeile
- Freier Auftrag: `task --cwd <PR-Worktree> --prompt-file <absoluter Pfad> [--with-diff]`
- Letztes Ergebnis: `result [--cwd <PR-Worktree>]`
- Einrichtung und Stand: `setup` (einmalig, nach jedem agy-Update erneut); `setup --nur-pruefen` ändert nichts

Reviews immer per Bash mit `run_in_background: true` starten; ein Lauf dauert mehrere Minuten. Nicht pollen, auf die Meldung warten. Vor dem ersten Review muss `setup` gelaufen sein; fehlt der Eintrag in agy, bricht das Skript mit einem Hinweis darauf ab.

## Was das Skript garantiert

- Gemini sieht nie den Arbeitsordner, sondern einen frischen Export des Commits HEAD (`git archive`). Ignorierte, nicht versionierte und verlinkte Dateien sind nicht enthalten; versionierte Links brechen den Lauf ab. Geprüft wird der committete Stand, vorher committen.
- Die eingebauten Werkzeuge von agy (Datei lesen und schreiben, Befehle, Webzugriffe) sind per Sitzungsregel gesperrt. Gemini liest nur über den MCP-Dienst `gemini-review` mit den Werkzeugen `lesen`, `ordner` und `suchen`, und die nehmen nur relative Pfade im Laufordner an: `auftrag.md`, die Diff-Teile und den Export unter `quelle/`.
- Vor dem ersten Review mit einer agy-Version läuft ein Selbsttest: Gemini versucht einen Befehl, zwei Schreibzugriffe und ein Lesen außerhalb; alles muss scheitern, das eigene Lesewerkzeug muss funktionieren. Fällt er durch, läuft kein Review (Exit 6).
- Rechnen (Werkzeug `python`): Standard ist Pyodide (Python 3.12 als WebAssembly mit numpy, scipy und pandas) in Deno ohne Netz, ohne Umgebungsvariablen und ohne Programme, Lesen nur im Export, Schreiben nur im Rechenordner. Unter macOS wahlweise die Projekt-venv unter `sandbox-exec` (`--rechnen venv` oder `GEMINI_REVIEW_RECHNEN=venv`). Beide Wege laufen nur nach bestandener Ausbruchsprobe; sonst läuft das Review ohne Rechnen. Die Quelltexte der Rechnungen bleiben im Laufordner unter `rechnen/`.
- Der Diff kommt in Teilen zu höchstens 40 KB mit Teilmarken. Exit 4 heißt: nicht vollständig gelesen oder Export verändert. So ein Lauf zählt nicht als Review-Runde.
- Mit `--pruefliste` bindet es `scripts/review_checklist.py` des Basisstands ein. Das führt Code des Repos ohne Sandbox aus und ist deshalb nur auf Wunsch an.

## Grenzen, die das Skript nicht schließen kann

- Die Websuche von agy lässt sich nicht sperren. Der Auftrag verbietet sie, und Gemini hat dabei nur den Commit-Stand im Kontext.
- Ressourcen anderer in agy eingetragener MCP-Dienste kann agy ohne Freigabe lesen. Das Review nennt solche Dienste im Kopf; für vertrauliche Repos nur `gemini-review` aktiv lassen (`agy mcp disable <name>`).
- agy nie von Hand ohne die Regeln des Skripts auf ein Repo loslassen: Ohne Sperren führt es Befehle und Schreibzugriffe ohne Nachfrage aus und liest auch im Plan-Modus überall.

## Exitcodes

0 ok, 1 Aufruf, 2 versionierte Links im Export, 3 Gemini-Fehler (Anmeldung, Kontingent, Zeitlimit), 4 unvollständig oder Export verändert, 5 kein Diff, 6 Selbsttest der Sperrregeln nicht bestanden.

## Umgang mit dem Ergebnis

- Befunde nach Schwere P0 bis P3 mit Datei und Zeile wie geliefert weitergeben, Schlussfolgerungen als solche kennzeichnen.
- Befunde gegen den Code prüfen, bevor sie als bestätigt gelten; ein Prüferurteil ist keine Freigabe.
- Nichts automatisch beheben, nur weil Gemini es meldet.
- Bei Exit 3 die letzten stderr-Zeilen nennen und anhalten, keine eigene Anmeldung improvisieren.
- Bei Exit 6 die Prüfzeilen nennen und nicht umgehen, auch nicht mit `--rechnen aus`.
- Keine Zugangsdaten, Kontonummern oder persönlichen Daten in Fokus- oder Auftragsdateien; das Skript schickt nur Code und Diff, der Auftragstext geht aber mit.
