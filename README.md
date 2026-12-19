# Konvex KI-Lab Skills

Skills für [Claude Code](https://claude.com/claude-code) und Codex aus dem [Konvex KI-Lab](https://konvexinvestment.de/ki-lab/). Alle Erweiterungen lassen sich einzeln installieren.

| Plugin | Zweck |
|---|---|
| [`opus-review`](plugins/opus-review/) | Opus 5.5 mit `xhigh` prüft Git-Änderungen in Codex oder Claude Code. Auf Wunsch übernimmt Fable 5.2 mit `high`. |
| `gemini` | Gemini als zweites Code-Review vor dem Merge, nur lesend |
| `deep-plan` | Tiefer Plan für schwere Aufgaben, vor dem Bau von Codex oder Gemini geprüft |
| `refactoring-audit` | Audit und Umbau von Code zu einem reinen Rechenkern, Schritt für Schritt getestet (Python, Rust, TypeScript, JavaScript und neun weitere Sprachen) |

## Opus-Review

Ein Beispiel aus der Chartsoftware. Ein Volumen von null ist ein gültiger Messwert. Nur bei fehlenden Angaben soll ein Ersatzwert erscheinen. Eine scheinbar harmlose Vereinfachung im Code kann beides verwechseln. In einem Test fanden Opus und Fable diesen Fehler unabhängig voneinander und bestätigten in der zweiten Runde die Korrektur.

**In Codex installieren** mit diesem Auftrag an den Skill-Installer.

```text
$skill-installer Installiere https://github.com/KonvexInvestment/ki-lab-skills/tree/main/plugins/opus-review/skills/opus-review
```

Für eine Prüfung genügt anschließend `$opus-review Prüfe die aktuellen Änderungen.` Für Fable genügt der Zusatz „mit Fable 5.2“. In Claude Code erfolgt die Installation über den Marketplace. [Installation, Beispiele und Datenübertragung](plugins/opus-review/README.md).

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

## Deep Plan

Das Plugin macht aus einer schweren Aufgabe einen tiefen Plan und lässt ihn von einem zweiten Modell prüfen, bevor gebaut wird. Claude vertieft die Aufgabe, klärt im Gespräch die Entscheidungen, die den Plan prägen, schreibt den Plan und gibt ihn Codex oder Gemini zur Prüfung, bei heiklen Aufgaben auch beiden. Ziel ist ein Plan, der tiefer wird, nicht größer: dieselbe Aufgabe, angegangen wie von einem Profi des Fachs, mit Arbeit an den Rohdaten und einem unabhängigen Nachweis, dass das Ergebnis stimmt.

Jeder Lauf beginnt mit diesem Rahmen, nach einem Prompt, der Felix Rieseberg (Anthropic) zugeschrieben wird:

> I want a deeper version of this task, not a bigger one. Before rewriting it: (1) say what a top professional in this field would do here that I'm not asking for; (2) name the rawest material they would start from instead of what has already been digested for me; (3) name the specific methods and tools they would use; (4) say what, other than you or me, would show the result is right. Then rewrite my prompt to ask for exactly that.

### Ablauf

1. **Orientieren.** Claude liest die Anweisungen des Projekts (etwa `CLAUDE.md` oder `AGENTS.md`) und den Code, den die Aufgabe berührt, und prüft, welche Prüfer bereitstehen.
2. **Vertiefen.** Claude beantwortet die vier Fragen für die Aufgabe und schreibt sie als vertiefte Aufgabe neu. Was das Ergebnis richtiger oder belastbarer macht, kommt in den Plan; was die Aufgabe vergrößern würde, kommt als Frage zurück.
3. **Erkunden.** Claude arbeitet mit Primärquellen (Code, Daten, rohe API-Antworten, offizielle Spezifikationen) und belegt jede Aussage über den Ist-Stand mit Datei und Zeile.
4. **Fragen.** Claude stellt nur die Fragen, deren Antwort den Plan ändert, jede mit Optionen, Folgen und einer Empfehlung, und klärt, wer prüft: Codex oder Gemini, bei heiklen Aufgaben beide. Alles andere wird eine benannte Annahme.
5. **Plan schreiben.** Der Plan folgt einer festen Vorlage und bleibt kurz: oben ein Kern mit Ziel, entscheidenden Festlegungen, Nachweisen und Etappen, darunter nur Zeilen, die ändern, was gebaut oder wie es nachgewiesen wird. Der Pflichtabschnitt „How we know it is right“ nennt für jedes Hauptergebnis einen unabhängigen Nachweis: Referenzwerte, amtliche Daten, Paritätstests, Nachspielen auf historischen Daten oder eine Live-Prüfung. Das Urteil eines Prüfers zählt nicht als Nachweis.
6. **Prüfrunde 1.** Codex oder Gemini prüft den Plan nur lesend gegen den echten Code und die Regeln des Projekts und stuft Befunde von P0 bis P3 ein. Prüfen beide, laufen sie parallel mit demselben Auftrag.
7. **Einarbeiten.** Claude führt bei zwei Prüfern gleiche Befunde zusammen, prüft jeden Befund am Code, übernimmt oder verwirft ihn mit Begründung und hält das im Prüfprotokoll fest. Würde ein Befund eine getroffene Entscheidung kippen, fragt Claude vorher nach.
8. **Runden 2 und 3.** Runde 2 bestätigt, dass die Korrekturen stimmen, und sieht die Änderungen seit Runde 1. Runde 3 läuft nur, wenn Runde 2 noch ein P0 oder P1 findet, und nur mit dem Prüfer, der es fand. Ein P0 oder P1, das nach Runde 3 offen bleibt, kommt als Blocker zur Freigabe; offene P2 und P3 stehen als Restrisiken im Plan.
9. **Freigabe.** Zur Freigabe kommen der fertige Plan, was die Prüfung geändert hat und was verworfen wurde. Gebaut wird erst danach, Etappe für Etappe, und zu Beginn jeder Etappe liest Claude die Plandatei erneut.

Plan und Prüfprotokoll liegen nebeneinander im Planordner des Projekts, sonst in `docs/plans/`. Die Dateien des Skills sind englisch; Claude spricht in der Sprache des Nutzers und schreibt auch den Plan darin.

### Voraussetzungen

- Claude Code
- Einer der beiden Prüfer genügt:
  - die [Codex CLI](https://github.com/openai/codex), installiert und angemeldet, oder
  - das Plugin `gemini` aus diesem Repo samt Antigravity CLI, eingerichtet mit `/gemini:setup` (Abschnitt [Gemini-Review](#gemini-review)). Gemini liest nur den committeten Stand eines Git-Repos mit mindestens einem Commit; nicht committete Änderungen sieht es nicht.

Wer beide hat, kann bei heiklen Aufgaben beide parallel prüfen lassen.

Steht kein Prüfer bereit oder scheitern in einer Runde alle Prüfaufrufe, bietet der Skill einen frischen Claude-Subagenten als Prüfer an und kennzeichnet dessen Prüfung als Prüfung durch dasselbe Modell. Ohne ihn kommt der Plan als ungeprüft zur Freigabe.

### Installation

In Claude Code nacheinander eingeben, jeden Befehl einzeln. Der erste entfällt, wenn der Marketplace schon für das Gemini-Review eingetragen ist:

```
/plugin marketplace add KonvexInvestment/ki-lab-skills
/plugin install deep-plan@ki-lab-skills
```

Danach die Plugins neu laden (oder Claude Code neu starten):

```
/reload-plugins
```

Eine Einrichtung braucht deep-plan nicht. Wer den Skill schon als persönlichen Skill unter `~/.claude/skills/deep-plan/` hat, entfernt ihn vorher, sonst lädt er doppelt.

### Nutzung

`/deep-plan:deep-plan <Aufgabe>` startet einen Lauf. Es genügt auch die Bitte um einen tiefen Plan oder um einen Plan, den Codex oder Gemini prüft. Bei einer großen, riskanten oder unklaren Aufgabe bietet Claude den Skill in einem Satz von sich aus an und startet erst nach einem Ja.

### Einstellungen

Eine Einstellungsdatei gibt es nicht. Die eigenen Anweisungen (`CLAUDE.md`, `AGENTS.md`, Memory) gehen den Vorgaben des Skills vor und legen sie in Klartext fest, zum Beispiel:

```markdown
## deep-plan
- Prüfer: Gemini, bei Live-Systemen Codex und Gemini.
- Codex mit Modell <modell> und Aufwand xhigh, Gemini mit Modell <modell>.
- Höchstens zwei Prüfrunden.
- Vor jedem Auswahldialog die Optionen erst in einer normalen Nachricht erklären.
```

Ohne Angabe der Prüfer fragt Claude im Gespräch danach. Ohne Modell und Aufwand gelten die Vorgaben: für Codex die eigene Codex-Konfiguration (`~/.codex/config.toml`), für Gemini das Standardmodell des Plugins (oder `GEMINI_REVIEW_MODEL`).

### Daten bei OpenAI und Google

Der Prüfauftrag mit dem vollständigen Plan geht an OpenAI (Codex) beziehungsweise Google (Gemini), und der Prüfer liest dazu Code des Projekts, Gemini nur aus dem Export des Commits. Es gelten die Bedingungen des eigenen Kontos. Zugangsdaten und persönliche Daten gehören nicht in den Plan.

### Aktualisieren und Deinstallation

Eine neue Fassung kommt im Terminal mit:

```bash
claude plugin marketplace update ki-lab-skills
claude plugin update deep-plan@ki-lab-skills
```

Danach in Claude Code `/reload-plugins`. Deinstallation:

```
/plugin uninstall deep-plan@ki-lab-skills
```

Pläne und Prüfprotokolle bleiben im Projekt liegen.

## Refactoring-Audit

Das Plugin prüft Code darauf, wie sauber Rechenlogik von Dateien, Datenbank, Netz und Uhrzeit getrennt ist, und baut auf Wunsch in kleinen, getesteten Schritten um. Ziel ist ein reiner Rechenkern, der bei gleicher Eingabe immer dasselbe Ergebnis liefert und sich ohne Dateien oder Datenbank testen lässt, umgeben von einer dünnen Schale für alles, was mit der Außenwelt spricht. Die Prinzipien stammen aus dem Buch „Functional Programming in Scala“ von Paul Chiusano und Rúnar Bjarnason, übertragen auf das, was sich in Sprachen ohne das Typsystem von Scala auszahlt. Die Technik für bestehenden Code (Golden Master, Nahtstellen, kleine Schritte) folgt Michael Feathers, „Working Effectively with Legacy Code“; der Name „Functional Core, Imperative Shell“ stammt von Gary Bernhardt.

### Ablauf

1. **Orientieren.** Claude liest die Anweisungen des Projekts und, falls vorhanden, das Projektprofil. Dann ordnet Claude das Repo ein: eine Berechnung, die einmal durchläuft (etwa ein Steuerreport oder ein Backtest), oder ein Programm, das dauerhaft und parallel läuft (etwa ein Worker mit Live-Daten).
2. **Scannen.** Ein Skript zählt Kandidaten für neun Prüfungen und nennt Beispielstellen mit Datei und Zeile. Es liest nur, führt keinen Projektcode aus, schreibt nichts ins Repo und folgt keinen Verknüpfungen. Außerhalb von Python zählen Kommentare und Texte in Anführungszeichen nicht mit, in Rust auch Testmodule. Gleichnamige Funktionen, die in kopierten Dateien auseinandergelaufen sind, meldet es eigens.
3. **Prüfen und gewichten.** Claude prüft die Kandidaten am Code und ordnet sie danach, was Korrektheit und Testbarkeit am stärksten gefährdet. Stil ohne konkretes Risiko ist kein Befund.
4. **Bericht.** Jeder Befund nennt Datei und Zeile, das verletzte Prinzip, ein konkretes Fehlerszenario und das passende Rezept. Am Ende stehen die drei besten ersten Schritte.
5. **Umbau nur auf Wunsch.** Zuerst hält ein Golden Master das heutige Verhalten fest, bei Schleifen, die dauerhaft laufen, Charakterisierungstests des Blocks, der herausgelöst wird. Dann folgt ein Rezept nach dem anderen, jedes mit eigener Prüfung. Ein Neuschreiben im großen Wurf gibt es nicht.

### Die neun Prüfungen

| | Prüfung | Python (Beispiele) | Rust (Beispiele) | TypeScript, JavaScript (Beispiele) |
|---|---|---|---|---|
| K1 | Dateien, Datenbank oder Netz mitten in einer Berechnung | `open(`, `sqlite3.connect`, `requests.get` | `std::fs`, `rusqlite`, `reqwest` | `fetch(`, `localStorage`, `readFileSync`, `invoke(` |
| K2 | Fehler verschluckt oder als Kontrollfluss | `except: pass`, `except Exception` | `.unwrap()`, `let _ =`, `panic!` | leeres `catch {}`, `?? 0`, `x!` |
| K3 | Geldbeträge als Gleitkommazahl | `float(`, `round(x, 2)` | `f64`, `.round()` | `parseFloat`, `.toFixed(` |
| K4 | Ergebnis nur als Ausgabe statt als Rückgabewert | `print(` | `println!` | `console.log` |
| K5 | Überlange Funktionen | ab 100 Zeilen | ab 100 Zeilen | ab 100 Zeilen |
| K6 | Uhrzeit, Zufall oder Reihenfolge im Ergebnis | `datetime.now()`, `random.` | `Utc::now()`, `rand::`, `HashMap` | `Date.now()`, `Math.random()` |
| K7 | Geteilter veränderlicher Zustand | `global`, Modul-Dicts, Locks, Threads | `static mut`, `Mutex`, `Arc`, Kanäle | `let` auf Modulebene, `setInterval` |
| K8 | Offene Strukturen statt Werttypen | rohe Dicts, `TypedDict(total=False)` | `serde_json::Value`, `HashMap<String, …>` | `any`, `Record<string, …>`, `JSON.parse` |
| K9 | Doppelte Logik | gleiche Funktionsrümpfe | gleiche Funktionsrümpfe | gleiche Funktionsrümpfe |

Ein Treffer ist ein Kandidat, kein Befund: Ein `open(` im Lademodul ist richtig, dasselbe mitten in einer Steuerberechnung nicht. Gleiche Funktionen unter demselben Dateinamen in verschiedenen Ordnern meldet der Scan als wahrscheinliche Kopie des Codes, die aus der Zählung heraus sollte.

### Sprachen

- **Python, Rust, TypeScript, JavaScript:** Der Scan zählt alle neun Prüfungen. Die Funktionen in TypeScript und JavaScript zerlegt er so wie der TypeScript-Compiler; abgeglichen an mehr als 130.000 Funktionen aus einem großen Tauri- und React-Projekt und 305 npm-Paketen, mit gleicher Start- und Endzeile und gleichem Namen.
- **Go, Java, Kotlin, C#, Swift, C und C++, Scala, Dart, PHP:** Der Scan misst überlange und doppelte Funktionen (K5, K9). Für C, C++, Objective-C, Swift und PHP ist das an mehr als 11.000 Funktionen mit den Compilern abgeglichen, bis auf eine Handvoll mit gleicher Start- und Endzeile; Go, Java, Kotlin, C#, Scala und Dart sind an Beispielen geprüft. Die anderen sieben Prüfungen sucht Claude dort mit den Mustern der Sprache aus dem Prüfkatalog von Hand, und der Bericht sagt, welche Zahlen von Hand stammen.
- **Alle anderen Sprachen** (Ruby, Elixir, Haskell, Shell und weitere): Die Prinzipien und Rezepte gelten genauso, nur ohne Scan. Der Bericht nennt sie als nicht gescannt.

### Rezepte

| | Rezept |
|---|---|
| R0 | Golden Master: heutiges Ergebnis festhalten, bevor sich etwas ändert |
| R1 | Reinen Kern aus einer großen Funktion herauslösen |
| R2 | Lesen aus Datei oder Datenbank einen Aufrufer nach oben ziehen |
| R3 | Gleitkomma zu exakten Dezimalzahlen, Rechenweg für Rechenweg |
| R4 | Ergebnistyp statt verschluckter Fehler |
| R5 | Doppelte Blöcke zu einer Funktion mit Parametern |
| R6 | Uhrzeit, Zufall und Reihenfolge aus dem Ergebnis ziehen |
| R7 | Property-Tests auf den reinen Kern (`hypothesis`, `proptest`, `fast-check` und Gegenstücke in anderen Sprachen) |
| R8 | Schrittfunktion für eine dauerhaft laufende Schleife: Zustand als Wert, Entscheidung rein, Schleife führt nur aus |

### Projektprofil

Nach dem ersten Audit bietet Claude an, ein Profil unter `.claude/refactoring-audit-profile.md` anzulegen: Art des Repos, Interpreter, Ausschlüsse, Gewichtung der Prüfungen und Regeln, die jeder Umbau einhalten muss. Spätere Audits lesen es zuerst. Zahlen stehen nie im Profil, sie werden bei jedem Audit frisch gemessen. Die eigenen Anweisungen des Projekts (`CLAUDE.md`, `AGENTS.md`) gehen dem Profil vor.

### Voraussetzungen

- Claude Code
- Python 3.8 oder neuer für das Scan-Skript, auch bei Repos ganz ohne Python-Code. Es braucht nur die Standardbibliothek.
- Git empfohlen: In einem Git-Repo prüft der Scan nur Dateien, die Git nicht ignoriert.

Läuft unter macOS, Windows und Linux.

### Installation

In Claude Code nacheinander eingeben, jeden Befehl einzeln. Der erste entfällt, wenn der Marketplace schon eingetragen ist:

```
/plugin marketplace add KonvexInvestment/ki-lab-skills
/plugin install refactoring-audit@ki-lab-skills
```

Danach die Plugins neu laden (oder Claude Code neu starten):

```
/reload-plugins
```

Eine Einrichtung braucht refactoring-audit nicht.

### Nutzung

`/refactoring-audit:refactoring-audit` startet ein Audit des aktuellen Repos. Es genügt auch eine Bitte wie „Wo ist mein Code schwer testbar?“ oder „Mach ein Refactoring-Audit von src/“. Der Umbau beginnt erst auf ausdrücklichen Wunsch, etwa „Setz Rezept R1 für die Funktion compute um“.

### Daten

Das Plugin läuft vollständig lokal und schickt nichts an weitere Dienste. Code geht nur an Claude, wie bei jeder Arbeit in Claude Code.

### Aktualisieren und Deinstallation

Eine neue Fassung kommt im Terminal mit:

```bash
claude plugin marketplace update ki-lab-skills
claude plugin update refactoring-audit@ki-lab-skills
```

Danach in Claude Code `/reload-plugins`. Deinstallation:

```
/plugin uninstall refactoring-audit@ki-lab-skills
```

Projektprofile bleiben im Projekt liegen.

## Lizenz

Apache License 2.0, siehe [LICENSE](LICENSE). Teile des Gemini-Plugins sind Bearbeitungen aus [openai/codex-plugin-cc](https://github.com/openai/codex-plugin-cc); die Einzelheiten stehen in [NOTICE](NOTICE). Der Rahmen am Anfang von deep-plan folgt einem Prompt, der Felix Rieseberg (Anthropic) zugeschrieben wird. Die Prüfungen von refactoring-audit folgen den Prinzipien aus „Functional Programming in Scala“ von Paul Chiusano und Rúnar Bjarnason; aus dem Buch ist kein Text übernommen.

Dieses Projekt ist ein Angebot der Heitjan Finance GmbH (Konvex Investment) und kein Produkt von Anthropic, Google oder OpenAI.
