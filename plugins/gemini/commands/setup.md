---
description: Gemini-Review einrichten und prüfen (agy, Lesewerkzeuge, Python, Selbsttest)
argument-hint: '[--nur-pruefen] [--ohne-rechnen] [--model <modell>]'
disable-model-invocation: true
allowed-tools: Bash(node:*)
---
<!-- Bearbeitung von commands/setup.md aus openai/codex-plugin-cc (Apache License 2.0, Copyright 2026 OpenAI), geändert 2026 von der Heitjan Finance GmbH (Konvex Investment). Siehe NOTICE. -->

Richtet das Gemini-Review ein und prüft es. Der Befehl
- trägt den MCP-Dienst `gemini-review` in agy ein (`agy mcp add`),
- lädt einmalig Python als WebAssembly (Pyodide mit numpy, scipy und pandas, rund 30 MB),
- prüft mit einer Ausbruchsprobe, dass die Python-Umgebung abgeschottet ist,
- prüft mit einem Selbsttest in agy, dass Gemini keine Befehle ausführen, nichts schreiben und außerhalb des Reviews nichts lesen kann.

Mit `--nur-pruefen` ändert er nichts und zeigt nur den Stand.

Die Rohargumente gehen als ein einziges Argument in einfachen Anführungszeichen an das Skript (wie unten gezeigt), nie unquotiert und nie in doppelten Anführungszeichen, damit die Shell nichts daraus auswertet. Ein einfaches Anführungszeichen im Text wird dabei als `'\''` geschrieben.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/gemini-companion.mjs" setup '$ARGUMENTS'
```

Die Ausgabe unverändert zurückgeben. Fehlt `agy` oder das Modell, auf die Anmeldung in der Antigravity CLI mit dem Google-Konto verweisen und keine andere Anmeldung improvisieren. Fehlt Deno, den Installationshinweis aus der Ausgabe nennen; das Review läuft dann ohne Rechnen.
