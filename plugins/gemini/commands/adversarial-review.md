---
description: Gegnerisches Gemini-Review mit optionalem Schwerpunkt, nur lesend
argument-hint: '[--wait|--background] [--base <ref>] [--cwd <worktree>] [--rechnen pyodide|venv|aus] [Schwerpunkt …]'
disable-model-invocation: true
allowed-tools: Read, Glob, Grep, Bash(node:*), Bash(git:*), AskUserQuestion
---
<!-- Bearbeitung von commands/adversarial-review.md aus openai/codex-plugin-cc (Apache License 2.0, Copyright 2026 OpenAI), geändert 2026 von der Heitjan Finance GmbH (Konvex Investment). Siehe NOTICE. -->

Startet ein gegnerisches Gemini-Review, das auch Ansatz, Annahmen und Zielkonflikte angreift.

Rohargumente:
`$ARGUMENTS`

Grundregeln:
- Die Rohargumente gehen als ein einziges Argument in einfachen Anführungszeichen an das Skript (wie unten gezeigt), nie unquotiert und nie in doppelten Anführungszeichen, damit die Shell nichts daraus auswertet. Ein einfaches Anführungszeichen im Text wird dabei als `'\''` geschrieben.
- Nur Review. Nichts beheben, keine Patches, keine Ankündigung von Änderungen.
- Den Schwerpunkttext nicht abschwächen oder umschreiben.
- Die Ausgabe des Skripts unverändert zurückgeben.
- Endet das Skript mit Exit 2 oder 6, den Grund nennen und nicht umgehen.

Ausführung wie bei `/gemini:review`, mit dem Befehl:
```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/gemini-companion.mjs" adversarial-review '$ARGUMENTS'
```
Ohne `--wait` im Hintergrund starten und nur melden: „Gegnerisches Gemini-Review läuft im Hintergrund. Ergebnis mit `/gemini:result`.“
