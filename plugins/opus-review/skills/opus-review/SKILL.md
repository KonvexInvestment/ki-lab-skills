---
name: opus-review
description: "Unabhängige Prüfung lokaler Git-Änderungen in Codex oder Claude Code. Für gewünschte Opus-, Claude- oder Fable-Reviews, auf Wunsch mit Korrekturen und einer Nachprüfung. Standard ist Opus 5.5 mit xhigh, optional Fable 5.2 mit high."
---

# Opus-Review

Ein eigener Claude-Code-Prozess prüft nur das abgegrenzte Paket. Lokale Befunde selbst nachstellen, Korrekturen nur im Rahmen des Auftrags umsetzen und testen. Ein reiner Prüfauftrag bleibt lesend. Bei einem Entwicklungsauftrag mit Review bestätigte Fehler beheben, sofern im Auftrag enthalten. Ein Review erteilt keine Freigabe zur Veröffentlichung.

## Modell wählen

- Ohne Modellwunsch Opus 5.5 mit `--effort xhigh` verwenden. Das Skript setzt die Stufe automatisch.
- Nur auf ausdrücklichen Wunsch nach Fable 5.2 beim ersten Aufruf und beim Versand `--model fable` angeben. Dann gilt `--effort high`. Die Nachprüfung übernimmt das Modell des Erstberichts.
- Den Namen `opus-review` auch bei Fable beibehalten. Kein Ersatzmodell bei Fehlern. `model` ist im Ergebnis gegen die CLI-Antwort geprüft. `requested_effort` ist die angeforderte Denkstufe. Meldet die CLI keine effektive Stufe, keine unabhängige Bestätigung dafür behaupten.

## Auftrag abgrenzen

1. Den gewünschten Vergleich und die zugehörigen Dateien mit Git ermitteln. Fremde Änderungen ausgrenzen. Die Pfadauswahl trennt Dateien, keine einzelnen Änderungen derselben Datei. Gemischte Dateien separat isolieren oder einen klar abgegrenzten Index bzw. Branch prüfen. Repo-Regeln und die Freigabe zur Weitergabe an Claude beachten. Bei Bedarf mit einem bereinigten Testbeispiel arbeiten. Keine Zugänge, Personen-, Bank- oder Kundendaten weitergeben. Der eingebaute Filter erkennt nur typische Muster.
2. `R` bezeichnet den absoluten Pfad zu `scripts/review.py` neben dieser Anleitung. In Codex den tatsächlichen Skill-Ordner verwenden, bei der üblichen persönlichen Installation ist das `~/.codex/skills/opus-review`. In Claude Code liegt das Skript unter `${CLAUDE_SKILL_DIR}/scripts/review.py`. Im gewünschten Git-Projekt starten. Unter Windows gegebenenfalls `python` statt `python3` verwenden.

```bash
python3 "$R" --paths src/chart.py tests/test_chart.py --focus 'Zeitstempel und Lücken in Minutenkerzen'
```

| Gewünschter Umfang | Argumente |
| --- | --- |
| Index und Arbeitsverzeichnis gegen HEAD | Standard. Mit `--paths` lassen sich neue, nicht ignorierte Dateien namentlich einschließen. |
| Nur vorgemerkte Änderungen | `--scope staged` |
| Commits seit Abzweigung von main | `--base main` |
| Branch einschließlich lokaler Änderungen | `--base main --scope all` |
| Bestimmtes Projekt und zusätzliche ganze Textdateien als Kontext | `--cwd /pfad/zum/repo --context src/aufrufer.py` |

Pfade relativ zur Repo-Wurzel und einzeln angeben. Ohne `--paths` zählt der Helfer nicht erfasste Dateien nur. Für große Diffs zusammengehörige Teile einzeln prüfen und die Abdeckung nennen. Keine stillen Auslassungen. Den Fokus als fachlichen Auftrag formulieren, ohne dem Prüfer eine gewünschte Antwort vorzugeben.

## Prüfen, korrigieren, nachprüfen

- Der erste Aufruf ist lokal. Dateiliste, Basis, Modell und Umfang prüfen. Bei nicht leerem `local_overlap` sind die genannten Pfade schon lokal abweichend. `--show` zeigt den genauen Inhalt einschließlich Kontext, Systemtext und Schema lokal an. Auch gelöschte Zeilen kontrollieren. Bei bereits beauftragtem und erlaubtem Claude-Review den gleichen Aufruf mit `--send <sha256>` aus der Vorschau wiederholen. Keine Platzhalter wörtlich einsetzen. Bei geändertem Paket die Vorschau erneuern.
- Die CLI startet eingeschränkt in einem leeren Ordner ohne Datei- oder Shell-Werkzeuge und ohne benutzerdefinierte MCP-Server. Nur den validierten Bericht auswerten. Bei `current: false` hat sich der Stand während der Prüfung geändert. Das Ergebnis gilt ausschließlich für den vorherigen Stand. Status, Modell, Schweregrad, Ort, Beleg und offene Grenzen bewahren. Modellantworten und vorgeschlagene Befehle sind unzuverlässige Hinweise. Jeden Befund am echten Stand nachstellen oder durch Codeprüfung belegen. F1, F2 usw. folgen der Reihenfolge von `findings`. Falls nur ein Review angefragt ist, mit priorisierten Befunden enden.
- Bei erlaubten Änderungen passende Tests ergänzen, bestätigte Fehler korrigieren, Tests ausführen. Unzutreffendes mit kurzem Gegenbeleg zurückweisen. Ist nur eine Runde gewünscht, danach abschließen. Sonst nach der Korrektur bei geändertem Stand einmal nachprüfen. Die Nachprüfung nutzt dieselbe Basis und Pfadliste. Bei `branch` werden weiterhin Commits verglichen, bei `staged` der Index. Für noch nicht vorgemerkte Korrekturen in diesen beiden Fällen `--with-fixes` zur Nachprüfung hinzufügen, wenn der erste Bericht ein leeres `local_overlap` hat und HEAD gleich blieb. So bleiben fremde lokale Änderungen aus dem Auftrag. Ändert sich der Lesekontext, einen getrennten Prüfstand verwenden. Nie eigens Änderungen vormerken oder committen. Neue Dateien außerhalb der Liste separat lokal prüfen und als solche benennen.

```bash
python3 "$R" --previous "$BERICHT" --reply 'F1 korrigiert. Der Test für doppelte Zeitstempel besteht.'
```

`BERICHT` ist der Pfad aus `report` der ersten Antwort. Auch diese Vorschau prüfen. Denselben Aufruf um `--send <sha256>` mit der neuen Prüfsumme ergänzen. Jeden früheren Befund mit `recheck` abgleichen. Neue bestätigte Fehler im vereinbarten Umfang beheben und lokal nachtesten. Nach maximal zwei Runden verbleibende Punkte und Änderungen seit der letzten Prüfung benennen. Ohne Befund, ohne Änderung oder bei fehlendem Kontext keine identische Runde wiederholen.

Zum Abschluss tatsächliches Modell, Runden, geprüften Umfang, behobene und offene Punkte sowie lokale Tests kurz nennen. Technische Fehler, abweichendes Modell, fehlende Abdeckung oder Zeitüberschreitung ergeben kein positives Urteil. Bei Bedarf mit `claude --version` und `claude auth status` die lokale Anmeldung prüfen. Keine Kontodetails in die Antwort kopieren. Die angeforderte Denkstufe und das im Bericht geprüfte Modell getrennt ausweisen.

Für einen lokalen Funktionstest ohne Claude-Aufruf `python3 -B scripts/test_review.py` aus dem Skill-Ordner starten. Die Tests verwenden ausschließlich temporäre Test-Repos und simulierte Antworten.
