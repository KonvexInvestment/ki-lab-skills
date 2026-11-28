---
description: Gemini-Review des Branch-Diffs, nur lesend
argument-hint: '[--wait|--background] [--base <ref>] [--cwd <worktree>] [--rechnen pyodide|venv|aus] [--model <modell>]'
disable-model-invocation: true
allowed-tools: Read, Glob, Grep, Bash(node:*), Bash(git:*), AskUserQuestion
---
<!-- Bearbeitung von commands/review.md aus openai/codex-plugin-cc (Apache License 2.0, Copyright 2026 OpenAI), geändert 2026 von der Heitjan Finance GmbH (Konvex Investment). Siehe NOTICE. -->

Startet ein Gemini-Review über die Antigravity CLI (`agy`).

Rohargumente:
`$ARGUMENTS`

Grundregeln:
- Die Rohargumente gehen als ein einziges Argument in einfachen Anführungszeichen an das Skript (wie unten gezeigt), nie unquotiert und nie in doppelten Anführungszeichen, damit die Shell nichts daraus auswertet. Ein einfaches Anführungszeichen im Text wird dabei als `'\''` geschrieben.
- Nur Review. Nichts beheben, keine Patches, keine Ankündigung von Änderungen.
- Die Ausgabe des Skripts unverändert zurückgeben.
- Geprüft wird der committete Stand (HEAD). Nicht committete Änderungen sieht Gemini nur als letzten Diff-Teil.
- Endet das Skript mit Exit 2 (Links im Export) oder 6 (Selbsttest nicht bestanden), den Grund nennen und nicht umgehen.

Ausführung:
- Mit `--wait` im Vordergrund, sonst als Hintergrund-Task (ein Lauf dauert meist mehrere Minuten).
- Vordergrund:
```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/gemini-companion.mjs" review '$ARGUMENTS'
```
- Hintergrund:
```typescript
Bash({
  command: `node "${CLAUDE_PLUGIN_ROOT}/scripts/gemini-companion.mjs" review '$ARGUMENTS'`,
  description: "Gemini-Review",
  run_in_background: true
})
```
  Danach nur melden: „Gemini-Review läuft im Hintergrund. Ergebnis mit `/gemini:result`.“
- `--wait` und `--background` versteht das Skript als wirkungslose Schalter; das Ablösen übernimmt `run_in_background`.
