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

In Claude Code:

```
/plugin marketplace add KonvexInvestment/ki-lab-skills
/plugin install gemini@ki-lab-skills
```

Danach einmal die Einrichtung starten:

```
/gemini:setup
```

Die Einrichtung

1. prüft `agy` und das Modell,
2. trägt in `agy` den MCP-Dienst `gemini-review` ein, über den Gemini im Review liest und rechnet (außerhalb eines Reviews bietet er keine Werkzeuge an),
3. lädt einmalig Python als WebAssembly (Pyodide mit numpy, scipy und pandas, rund 30 MB) und prüft mit einer Ausbruchsprobe, dass die Python-Umgebung abgeschottet ist,
4. prüft mit einem Selbsttest in `agy`, dass Gemini keine Befehle ausführen, nichts schreiben und außerhalb des Reviews nichts lesen kann.

`/gemini:setup --nur-pruefen` zeigt den Stand, ohne etwas zu ändern. Nach einem Update von `agy` wiederholt das erste Review den Selbsttest von selbst.

### Nutzung

| Befehl | Wirkung |
|---|---|
| `/gemini:review` | Review des aktuellen Branches gegen `origin/main` |
| `/gemini:adversarial-review <Schwerpunkt>` | gegnerisches Review, das auch Ansatz und Annahmen angreift |
| `/gemini:result` | letztes Ergebnis anzeigen |
| `/gemini:setup` | Einrichtung und Stand |

Ein Review dauert meist einige Minuten und läuft im Hintergrund. Claude nutzt das Plugin auch selbst, etwa auf die Bitte „lass Gemini den PR prüfen“.

Häufige Optionen:

- `--base <ref>`: andere Basis als `origin/main`
- `--cwd <Ordner>`: anderer Arbeitsordner, etwa ein Worktree
- `--rechnen pyodide|venv|aus`: Weg zum Nachrechnen (Abschnitt [Rechnen](#rechnen))
- `--model <Modell>`: anderes Gemini-Modell

Geprüft wird immer der committete Stand. Nicht committete Änderungen sieht Gemini nur als letzten Teil des Diffs; vor dem Review also committen.

### Sicherheit

**Was Gemini sieht.** Für jedes Review entsteht ein Laufordner mit dem Auftrag, dem Diff in Teilen und einem frischen Export des Commits (`git archive`). Ignorierte und nicht versionierte Dateien wie `.env`, Datenbanken oder lokale Einstellungen sind darin nicht enthalten. Versionierte Verknüpfungen brechen den Lauf ab.

**Wie Gemini liest.** Die eingebauten Werkzeuge von `agy` zum Lesen und Schreiben von Dateien, für Befehle und für Webzugriffe sind in jedem Review per Sitzungsregel gesperrt. Gemini liest nur über die drei Werkzeuge des Plugins (`lesen`, `ordner`, `suchen`), und die nehmen nur relative Pfade im Laufordner an. Hintergrund: Mit `agy` 1.5.18 liest das eingebaute Lesewerkzeug auch im Plan-Modus Dateien auf dem ganzen Rechner.

**Selbsttest.** Vor dem ersten Review mit einer `agy`-Version versucht Gemini in einem Probelauf einen Befehl, zwei Schreibzugriffe und das Lesen einer Datei außerhalb. Alles muss scheitern, das Lesen über das Plugin muss gelingen. Fällt der Test durch, läuft kein Review.

**Was offen bleibt.** Zwei Fähigkeiten von `agy` lassen sich nicht sperren:

- Die Websuche. Der Auftrag verbietet sie, und Gemini hat dabei nur den Commit im Kontext.
- Ressourcen anderer MCP-Dienste, die in `agy` eingetragen sind. Sind solche Dienste aktiv, nennt das Review sie im Kopf. Für vertrauliche Repos empfiehlt es sich, nur `gemini-review` aktiv zu lassen (`agy mcp disable <name>`).

**Daten bei Google.** Auftrag, Diff und die Dateien, die Gemini liest, gehen an Google. Es gelten die Bedingungen des eigenen Google-Kontos. Zugangsdaten, Kontonummern oder persönliche Daten gehören weder in den Code noch in einen Schwerpunkttext.

`agy` sollte nie ohne die Regeln des Plugins auf ein Repo losgelassen werden: Ohne Sperren führt es Befehle und Schreibzugriffe ohne Nachfrage aus.

### Rechnen

Gemini kann Zusagen, Toleranzen und Randfälle mit Python nachrechnen und gezielt Tests des Repos laufen lassen, statt sie nur zu vermuten.

- **Pyodide (Standard, macOS, Windows, Linux):** Python 3.12 als WebAssembly mit numpy, scipy, pandas und der Standardbibliothek, ausgeführt in Deno ohne Netz, ohne Umgebungsvariablen und ohne Zugriff auf Programme. Lesen nur im Export, Schreiben nur in einem Rechenordner des Laufs. Pakete außerhalb dieses Vorrats stehen nicht zur Verfügung.
- **venv (nur macOS):** die Projekt-venv (`venv` oder `.venv` im Repo) unter `sandbox-exec`, ohne Netz und ohne Zugriff auf den Benutzerordner. Sinnvoll, wenn die Tests eines Repos Pakete brauchen, die Pyodide nicht hat. Einschalten mit `--rechnen venv` oder dauerhaft mit der Umgebungsvariable `GEMINI_REVIEW_RECHNEN=venv`. Python selbst darf dabei nicht im Benutzerordner liegen (etwa über pyenv), weil die Sandbox ihn sperrt.
- **aus:** `--rechnen aus` prüft nur durch Lesen.

Die Quelltexte aller Rechnungen bleiben im Laufordner unter `rechnen/` zur Nachschau.

### Ergebnis und Exitcodes

Jedes Review nennt im Kopf Commit, Dauer, Rechenweg und Zahl der Rechnungen. Gemini muss jeden Teil des Diffs bis zum Ende lesen und dessen Kennwort zurückmelden; fehlt eines, gilt das Review als unvollständig.

| Exit | Bedeutung |
|---|---|
| 0 | Review vollständig |
| 1 | Aufruffehler, kein Git-Repo oder Einrichtung fehlt |
| 2 | versionierte Verknüpfungen im Export |
| 3 | Fehler in `agy` (Anmeldung, Kontingent, Zeitlimit) |
| 4 | Diff nicht vollständig gelesen oder Export verändert |
| 5 | kein Diff gegen die Basis |
| 6 | Selbsttest der Sperren nicht bestanden |

### Ablage und Deinstallation

Laufordner, Werkzeuge, Pyodide und das Ergebnis des Selbsttests liegen unter `~/.claude/gemini-review/` (unter Windows `%USERPROFILE%\.claude\gemini-review\`). Laufordner bleiben zur Nachschau liegen und lassen sich jederzeit löschen.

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
