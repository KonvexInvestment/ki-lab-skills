# Reviewers

The **reviewer set** is Codex, Gemini, or both. Every reviewer gets the same review prompt from [the review prompts](review-prompts.md) with its own access block, and runs as a background job. Use absolute paths throughout.

## Availability

- **Codex:** `codex --version` succeeds and `codex login status` reports a login.
- **Gemini:** the gemini plugin (`gemini@ki-lab-skills`) is installed, the project is a git repository with at least one commit, and `node "<installPath>/scripts/gemini-companion.mjs" setup --nur-pruefen` reports `agy`, the model and the `gemini-review` service as ready. The plugin finds `agy` on its own, also outside the PATH. A self-test not yet run for the current `agy` version still counts as ready: the first review runs it. The plugin's folder is the `installPath` of the `gemini@…` entry in `~/.claude/plugins/installed_plugins.json`; below it are the script `scripts/gemini-companion.mjs` and the plugin's own skill `skills/gemini-review/SKILL.md`.

## Codex

```bash
codex exec -C "<project root>" -s read-only [-m <model>] [-c model_reasoning_effort=<effort>] -o "<output.md>" - < "<prompt.md>"
```

Pass model and effort when the user's instructions name them; otherwise leave both out so the user's Codex config applies. Add `--skip-git-repo-check` outside a git repository. Codex reads the working tree as it is, uncommitted changes included. Use the Codex access block.

Success: exit 0, and the output file is fresh, nonempty and opens with a verdict line.

## Gemini

Before the first Gemini round, read the plugin's `skills/gemini-review/SKILL.md`: it states what Gemini sees, the exit codes, and how to handle each one.

```bash
node "<installPath>/scripts/gemini-companion.mjs" task --cwd "<project root>" --prompt-file "<prompt.md>" --out "<output.md>" [--model <model>]
```

Pass `--model` when the user's instructions name a Gemini model; otherwise the plugin's default applies. Leave out `--with-diff`: the plan travels inline in the prompt.

Gemini reads only an export of the commit HEAD under `quelle/`, so uncommitted and untracked files appear in their committed state or not at all. Before every Gemini round, run `git -C "<project root>" status --porcelain --ignored -- <the files the plan cites and the project instructions>` and list every hit in the Gemini access block, so Gemini marks statements about those files as unverified; name project instructions under `quelle/` only when they are committed unchanged. The plugin wraps the prompt in its own tool rules and asks for an answer in German; a verdict line in either language counts.

Success: exit 0, and the output file is fresh, nonempty, and the answer below the plugin's header block holds a verdict line. Copy the header's notes on web searches and other MCP services into the review log. Every other exit is a failed round: handle the code as the plugin's skill says, and for exit 3 and exit 6 report the lines it names and leave Gemini out of that round.
