# Opus-Review

Ein zweites Modell prüft ausgewählte Git-Änderungen. Zu jedem konkreten Fehler liefert es Datei, Zeile, Auswirkung, Korrekturvorschlag und Testidee. In einer zweiten Runde überprüft es auf Wunsch jeden früheren Befund am geänderten Code. Der Skill funktioniert in Codex und als Plugin in Claude Code.

| Auswahl | Modell | Angeforderte Denkstufe |
| --- | --- | --- |
| Standard | Claude Opus 5.5 | `xhigh` |
| Auf Wunsch | Claude Fable 5.2 | `high` |

## Voraussetzungen

Git mit mindestens einem Commit, Python ab 3.10 und eine aktuelle native [Claude Code CLI](https://code.claude.com/docs/de/overview) mit Zugang zum gewählten Modell. Getestet mit Claude Code 2.1.353. Die Anmeldung lässt sich mit `claude auth status` prüfen. Unter Windows wird die native `claude.exe` benötigt. Die lokalen Tests verwenden ausschließlich die Python-Standardbibliothek.

## In Codex installieren

Diesen Auftrag in Codex eingeben.

```text
$skill-installer Installiere https://github.com/KonvexInvestment/ki-lab-skills/tree/main/plugins/opus-review/skills/opus-review
```

Ab der nächsten Anfrage steht der Skill als `$opus-review` bereit. Falls der Installer bereits einen Ordner dieses Namens findet, bleibt die bestehende Installation erhalten.

## In Claude Code installieren

Diese drei Befehle nacheinander einzeln in Claude Code eingeben.

```text
/plugin marketplace add KonvexInvestment/ki-lab-skills
```

```text
/plugin install opus-review@ki-lab-skills
```

```text
/reload-plugins
```

Der Aufruf in Claude Code lautet `/opus-review:opus-review`. Eine getrennte Claude-Code-Sitzung prüft die ausgewählten Änderungen. Auch in Codex läuft die eigentliche Prüfung über das lokal angemeldete Claude Code.

## Beispiele

**Nur prüfen** mit dem Standardmodell. Der Quellcode bleibt unverändert.

```text
$opus-review Prüfe meinen Branch gegen main. Nur Befunde mit Datei, Zeile und Testidee liefern.
```

**Prüfen und korrigieren** mit einer Nachprüfung.

```text
$opus-review Prüfe die Änderungen am Kursalarm. Bestätigte Fehler beheben, Tests ausführen und die Korrekturen einmal nachprüfen lassen.
```

**Fable wählen** als Alternative für denselben Ablauf.

```text
$opus-review Nutze Fable 5.2. Prüfe, ob die Volumenberechnung null und fehlende Werte korrekt unterscheidet.
```

In Claude Code genügt der entsprechende Auftrag nach `/opus-review:opus-review`. Ein Durchlauf mit Fable bleibt auch bei der Nachprüfung bei Fable. Ein nicht erreichbares Modell ergibt eine Fehlermeldung. Es gibt keinen automatischen Wechsel.

## Was an Claude geht

Der erste Skriptaufruf zeigt den Umfang lokal an. Erst ein zweiter Aufruf mit passender Prüfsumme übermittelt über die Claude Code CLI einen Prüfauftrag an Anthropic. Der Auftrag umfasst den ausgewählten Diff mit Kontext und entfernten Zeilen, die Fragestellung und auf Wunsch ganze Kontextdateien. In Runde zwei kommen frühere Befunde und die Antwort zu den Korrekturen hinzu. Für den gewählten Zugang können Kosten oder Nutzungslimits gelten.

Vertrauliche Inhalte vorab ausgrenzen. Die Filter erkennen typische Schlüssel und sensible Dateinamen. Auch unterschiedliche Änderungen in derselben Datei gehören bei einer Dateiauswahl gemeinsam zum Diff. Mit `--show` lässt sich der genaue Auftrag vorab lokal lesen. Der Prüfprozess startet in einem leeren Ordner, ohne Dateizugriff über Claude-Werkzeuge und ohne Shell-Werkzeug. Der Bericht liegt als JSON im temporären Verzeichnis und kann Codeausschnitte enthalten.

## Technische Verwendung

Im Zielprojekt bezeichnet `R` den absoluten Pfad zur [Datei review.py](skills/opus-review/scripts/review.py). Beispiel für die persönliche Codex-Installation mit einer POSIX-Shell.

```bash
R="${CODEX_HOME:-$HOME/.codex}/skills/opus-review/scripts/review.py"
python3 "$R" --base main --show
```

Für den Versand `--show` durch `--send` und die ausgegebene Prüfsumme ersetzen. Alle übrigen Argumente unverändert lassen. Für Fable schon bei der Vorschau `--model fable` ergänzen. Modell und angeforderte Stufe sind an die Prüfsumme gebunden. Der Bericht prüft `model` gegen die CLI-Antwort. `requested_effort` benennt die an die CLI übergebene Stufe. Die CLI gibt die tatsächlich verwendete Stufe nicht immer zurück. [Modellkonfiguration und Denkstufen](https://code.claude.com/docs/en/model-config).

| Auswahl | Umfang |
| --- | --- |
| Ohne Argumente | Arbeitsverzeichnis und Index gegen HEAD |
| `--paths datei1 datei2` | Einzelne Pfade ab der Repo-Wurzel, auch explizit ausgewählte neue Dateien |
| `--scope staged` | Nur vorgemerkte Änderungen |
| `--base main` | Commits seit der Abzweigung von main |
| `--base main --scope all` | Auch lokale Änderungen am Branch |
| `--context datei` | Zusätzlich die vollständige Textdatei |
| `--previous bericht.json` | Nachprüfung mit gleicher Basis und Dateiauswahl |
| `--previous bericht.json --with-fixes` | Auch lokale Korrekturen bei Branch oder Index, sofern die gewählten Pfade anfangs unvermischt und der Commit gleich geblieben sind |

Bei `current: false` hat sich der Stand während der Prüfung verändert. Das Ergebnis gilt für den übermittelten Stand. Die Modellantwort ist eine KI-generierte Einschätzung. Die vorgeschlagenen Änderungen müssen im Projekt überprüft und getestet werden.

## Aktualisieren und entfernen

In Codex den tatsächlich installierten Ordner `opus-review` bei Bedarf außerhalb des Skill-Verzeichnisses sichern. Für ein Update die bisherige Fassung aus dem Skill-Verzeichnis verschieben und die Installation wiederholen. Zum Entfernen genügt das Verschieben.

In Claude Code lassen sich neue Fassungen im Terminal mit diesen Befehlen holen.

```bash
claude plugin marketplace update ki-lab-skills
claude plugin update opus-review@ki-lab-skills
```

Anschließend in Claude Code `/reload-plugins` eingeben. Entfernen mit `/plugin uninstall opus-review@ki-lab-skills`.

## Lokale Tests

Im Ordner des [Skills](skills/opus-review/) laufen die Tests mit `python3 -B scripts/test_review.py` ohne Claude-Konto und ohne Modellaufruf. [Lizenz](../../LICENSE) und [Hinweise](../../NOTICE) gelten für das gesamte Repository.
