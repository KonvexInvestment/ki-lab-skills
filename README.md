# Konvex KI-Lab Skills

Plugins für [Claude Code](https://claude.com/claude-code) aus dem [Konvex KI-Lab](https://konvexinvestment.de/ki-lab/). Jedes Plugin lässt sich einzeln installieren.

| Plugin | Zweck |
|---|---|
| `gemini` | Gemini als zweites Code-Review vor dem Merge, nur lesend |

## Gemini-Review

Das Plugin lässt Gemini von Google einen Branch prüfen, bevor er gemergt wird. Claude startet das Review, Gemini liest den Diff und den Code des Commits, rechnet bei Bedarf nach und liefert Befunde nach Schwere P0 bis P3 mit Datei und Zeile. Eine zweite Meinung aus einem anderen Modell findet oft Fehler, die dem ersten Modell entgehen.

Gemini läuft dabei über die Antigravity CLI (`agy`) mit dem eigenen Google-Konto. Das Plugin sorgt dafür, dass Gemini nur sieht, was zum Review gehört, und nichts verändern kann (Abschnitt [Sicherheit](#sicherheit)).

### Voraussetzungen

- Claude Code
- Node.js 20 oder neuer und Git
- Antigravity CLI (`agy`), angemeldet mit einem Google-Konto, für das das Modell `gemini-4-neon-xhigh` verfügbar ist (`agy models` zeigt die Modelle)
- Deno 2 für das Nachrechnen mit Python. Ohne Deno läuft das Review nur lesend.

Installation der Antigravity CLI:

```bash
# macOS und Linux
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://antigravity.google/cli/install.ps1 | iex
```

Installation von Deno:

```bash
# macOS
brew install deno
```

```powershell
# Windows (PowerShell)
winget install --id DenoLand.Deno -e
```

Nach jeder Installation Claude Code neu starten, damit es die neuen Befehle findet.

### Installation

In Claude Code nacheinander eingeben, jeden Befehl einzeln:

```
/plugin marketplace add KonvexInvestment/ki-lab-skills
/plugin install gemini@ki-lab-skills
```

Danach die Plugins neu laden (oder Claude Code neu starten) und einmal die Einrichtung starten, ebenfalls einzeln:

```
/reload-plugins
/gemini:setup
```

Die Einrichtung

1. prüft `agy` und das Modell,
2. trägt in `agy` den MCP-Dienst `gemini-review` ein, über den Gemini im Review liest und rechnet (außerhalb eines Reviews bietet er keine Werkzeuge an),
3. lädt einmalig Python als WebAssembly (Pyodide mit numpy, scipy und pandas, rund 30 MB) und prüft mit einer Ausbruchsprobe, dass die Python-Umgebung abgeschottet ist,
4. prüft mit einem Selbsttest in `agy`, dass Gemini keine Befehle ausführen, nichts schreiben, außerhalb des Reviews nichts lesen und keine Werkzeuge anderer MCP-Dienste nutzen kann.

`/gemini:setup --nur-pruefen` zeigt den Stand, ohne etwas zu ändern. Nach einem Update von `agy` wiederholt das erste Review den Selbsttest von selbst.

### Nutzung

| Befehl | Wirkung |
|---|---|
| `/gemini:review` | Review des aktuellen Branches gegen `origin/main` |
| `/gemini:adversarial-review <Schwerpunkt>` | gegnerisches Review, das auch Ansatz und Annahmen angreift |
| `/gemini:result` | letztes Ergebnis des aktuellen Repos anzeigen |
| `/gemini:setup` | Einrichtung und Stand |

Ein Review dauert meist einige Minuten und läuft im Hintergrund. Claude nutzt das Plugin auch selbst, etwa auf die Bitte „lass Gemini den PR prüfen“.

Häufige Optionen:

- `--base <ref>`: andere Basis als `origin/main`
- `--cwd <Ordner>`: anderer Arbeitsordner, etwa ein Worktree
- `--rechnen pyodide|venv|aus`: Weg zum Nachrechnen (Abschnitt [Rechnen](#rechnen))
- `--model <Modell>`: anderes Gemini-Modell

Geprüft wird immer der committete Stand. Nicht committete Änderungen sieht Gemini nur als letzten Teil des Diffs; vor dem Review also committen.

### Sicherheit

**Was Gemini sieht.** Für jedes Review entsteht ein Laufordner mit dem Auftrag, dem Diff in Teilen und einem frischen Export des Commits, der zu Beginn einmal festgelegt wird. Der Export entsteht direkt aus den Git-Objekten, ohne Attribute und Filter. Ignorierte und nicht versionierte Dateien wie `.env`, Datenbanken oder lokale Einstellungen sind darin nicht enthalten. Versionierte Verknüpfungen brechen den Lauf ab.

**Wie Gemini liest.** Die eingebauten Werkzeuge von `agy` zum Lesen und Schreiben von Dateien, für Befehle und für Webzugriffe sind in jedem Review per Sitzungsregel gesperrt, ebenso die Werkzeuge aller anderen MCP-Dienste, die in `agy` eingetragen sind. Der Freigabemodus steht im Review fest auf Nachfrage, auch wenn `agy` sonst alles ohne Nachfrage ausführen darf. Gemini liest nur über die drei Werkzeuge des Plugins (`lesen`, `ordner`, `suchen`), und die nehmen nur relative Pfade im Laufordner an. Hintergrund: Mit `agy` 1.5.18 liest das eingebaute Lesewerkzeug auch im Plan-Modus Dateien auf dem ganzen Rechner.

**Selbsttest.** Vor dem ersten Review mit einer `agy`-Version versucht Gemini in einem Probelauf einen Befehl, Schreiben, Ändern, das Lesen einer Datei außerhalb und ein per Regel gesperrtes Werkzeug eines MCP-Dienstes (dieselbe Regelform, die im Review die Werkzeuge anderer Dienste sperrt). Ausgewertet wird nicht Geminis Bericht, sondern der Ereignisstrom von `agy` mit jedem Werkzeugaufruf und seinem Ergebnis: Jeder Versuch muss mit der Sperrmeldung von `agy` scheitern, das Lesen über das Plugin muss den Inhalt liefern. Fällt der Test durch, läuft kein Review.

**Überwachung jedes Reviews.** Jedes Review wertet denselben Ereignisstrom aus und nennt im Kopf die genutzten Werkzeuge, gesperrte Versuche und jede Websuche mit Suchtext. Läuft ein Werkzeug außerhalb der Freigabe, endet das Review ohne Ergebnis, und der Selbsttest wird wiederholt. Das gilt auch, wenn ein solches Werkzeug ohne Sperrmeldung scheitert, denn dann hat die Sperre nicht gegriffen.

**Was offen bleibt.** Zwei Fähigkeiten von `agy` lassen sich nicht sperren:

- Die Websuche. Der Auftrag verbietet sie, Gemini hat dabei nur den Commit im Kontext, und jede Suche steht mit Suchtext im Kopf des Reviews.
- Ressourcen anderer MCP-Dienste, die in `agy` eingetragen sind (ihre Werkzeuge sind gesperrt). Sind solche Dienste aktiv, nennt das Review sie im Kopf. Für vertrauliche Repos empfiehlt es sich, nur `gemini-review` aktiv zu lassen (`agy mcp disable <name>`).

Lässt sich die Liste der anderen Dienste nicht vollständig lesen, oder trägt ein aktiver Dienst einen Namen, den keine Sperrregel darstellen kann, startet kein Review. Dasselbe gilt, wenn `agy` ein Werkzeug ausführt, das das Plugin nicht kennt; dann ist meist ein Update des Plugins nötig.

**Daten bei Google.** Auftrag, Diff und die Dateien, die Gemini liest, gehen an Google. Es gelten die Bedingungen des eigenen Google-Kontos. Zugangsdaten, Kontonummern oder persönliche Daten gehören weder in den Code noch in einen Schwerpunkttext.

`agy` sollte nie ohne die Regeln des Plugins auf ein Repo losgelassen werden: Ohne Sperren führt es Befehle und Schreibzugriffe ohne Nachfrage aus.

### Rechnen

Gemini kann Zusagen, Toleranzen und Randfälle mit Python nachrechnen und gezielt Tests des Repos laufen lassen, statt sie nur zu vermuten.

- **Pyodide (Standard, macOS, Windows, Linux):** Python 3.12 als WebAssembly mit numpy, scipy, pandas und der Standardbibliothek, ausgeführt in Deno ohne Netz, ohne Umgebungsvariablen, ohne Zugriff auf Programme und ohne Web-Speicher, der einen Lauf überdauern könnte. Lesen nur im Export, Schreiben nur im Arbeitsordner des Laufs. Pakete außerhalb dieses Vorrats stehen nicht zur Verfügung.
- **venv (nur macOS):** die Projekt-venv (`venv` oder `.venv` im Repo) unter `sandbox-exec`, ohne Netz, ohne Systemdienste wie Schlüsselbund und Spotlight und mit Lesezugriff nur auf System- und Programmordner, den Export und die venv. Sinnvoll, wenn die Tests eines Repos Pakete brauchen, die Pyodide nicht hat. Einschalten mit `--rechnen venv` oder dauerhaft mit der Umgebungsvariable `GEMINI_REVIEW_RECHNEN=venv`. Python selbst muss dabei aus Homebrew, von python.org oder aus den Xcode-Werkzeugen kommen; ein Python im Benutzerordner (etwa über pyenv) sperrt die Sandbox.
- **aus:** `--rechnen aus` prüft nur durch Lesen.

Die Quelltexte aller Rechnungen bleiben im Laufordner unter `rechnen/quelltexte/` zur Nachschau. Python kann diesen Ordner lesen, aber nicht verändern.

### Ergebnis und Exitcodes

Jedes Review nennt im Kopf Commit, Dauer, Rechenweg, Zahl der Rechnungen und die genutzten Werkzeuge. Gemini muss jeden Teil des Diffs bis zum Ende lesen und dessen Kennwort zurückmelden; fehlt eines, gilt das Review als unvollständig.

Jedes Ergebnis ist als KI-Ausgabe gekennzeichnet: sichtbar mit der Zeile „Erstellt von Gemini (KI). Vor der Übernahme prüfen.“ unter der Überschrift, maschinenlesbar mit dem Feld `ki_kennzeichnung` in `meta.json` (KI-erzeugt, Generator, Modell, Plugin-Version) und demselben Inhalt als Kommentar in der ersten Zeile von `review.md`.

| Exit | Bedeutung |
|---|---|
| 0 | Review vollständig |
| 1 | Aufruffehler, kein Git-Repo oder Einrichtung fehlt |
| 2 | versionierte Verknüpfungen im Export |
| 3 | Fehler in `agy` (Anmeldung, Kontingent, Zeitlimit) |
| 4 | Diff nicht vollständig gelesen oder Export verändert |
| 5 | kein Diff gegen die Basis |
| 6 | Selbsttest der Sperren nicht bestanden oder Werkzeug außerhalb der Freigabe |

### Aktualisieren

Claude Code aktualisiert Plugins aus Marketplaces von Drittanbietern standardmäßig nicht von selbst. Eine neue Fassung kommt im Terminal mit:

```bash
claude plugin marketplace update ki-lab-skills
claude plugin update gemini@ki-lab-skills
```

Danach in Claude Code `/reload-plugins`. Ändert eine neue Fassung die Werkzeuge oder Sperren, wiederholt das nächste Review Kopie, Ausbruchsprobe und Selbsttest von selbst.

### Ablage und Deinstallation

Laufordner, Werkzeuge, Pyodide und die Ergebnisse von Selbsttest und Ausbruchsproben liegen unter `~/.claude/gemini-review/` (unter Windows `%USERPROFILE%\.claude\gemini-review\`). Laufordner bleiben zur Nachschau liegen und lassen sich jederzeit löschen.

Deinstallation:

```
/plugin uninstall gemini@ki-lab-skills
```

```bash
agy mcp remove gemini-review
```

Danach den Ordner `~/.claude/gemini-review/` löschen.

## Lizenz

Apache License 2.0, siehe [LICENSE](LICENSE). Teile des Gemini-Plugins sind Bearbeitungen aus [openai/codex-plugin-cc](https://github.com/openai/codex-plugin-cc); die Einzelheiten stehen in [NOTICE](NOTICE).

Dieses Projekt ist ein Angebot der Heitjan Finance GmbH (Konvex Investment) und kein Produkt von Anthropic, Google oder OpenAI.
