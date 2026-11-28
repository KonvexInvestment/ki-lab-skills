---
description: Letztes Gemini-Review-Ergebnis zeigen
argument-hint: '[--run <ID>] [--cwd <worktree>]'
disable-model-invocation: true
allowed-tools: Bash(node:*)
---
<!-- Bearbeitung von commands/result.md aus openai/codex-plugin-cc (Apache License 2.0, Copyright 2026 OpenAI), geändert 2026 von der Heitjan Finance GmbH (Konvex Investment). Siehe NOTICE. -->

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/gemini-companion.mjs" result $ARGUMENTS
```

Die Ausgabe unverändert zurückgeben. Keine Befunde beheben, ohne dass es verlangt wird.
