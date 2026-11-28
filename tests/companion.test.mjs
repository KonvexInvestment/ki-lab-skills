import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { git, PLUGIN, repoAnlegen, tmp } from "./hilfen.mjs";

const SKRIPT = path.join(PLUGIN, "scripts", "gemini-companion.mjs");

function aufruf(args, cwd, env = {}) {
  const daten = tmp("daten");
  return spawnSync(process.execPath, [SKRIPT, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GEMINI_REVIEW_HOME: daten, GEMINI_AGY_BIN: path.join(daten, "kein-agy"), ...env },
    windowsHide: true,
  });
}

test("Hilfe nennt Befehle und Exitcodes", () => {
  const r = aufruf(["help"]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /setup/);
  assert.match(r.stdout, /6 Selbsttest/);
});

test("Außerhalb eines Git-Repos: Exit 1", () => {
  const r = aufruf(["review", "--cwd", tmp("leer")]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /kein Git-Arbeitsordner/);
});

test("Ohne Diff: Exit 5, bevor agy gebraucht wird", () => {
  const repo = repoAnlegen({ "a.txt": "eins\n" });
  const r = aufruf(["review", "--cwd", repo, "--base", "HEAD"]);
  assert.equal(r.status, 5, r.stderr);
});

test("Mit Diff, aber ohne agy: Exit 3 mit Installationshinweis", () => {
  const repo = repoAnlegen({ "a.txt": "eins\n" });
  fs.writeFileSync(path.join(repo, "a.txt"), "zwei\n");
  spawnSync("git", ["commit", "-q", "-am", "zwei"], { cwd: repo });
  const r = aufruf(["review", "--cwd", repo, "--base", "HEAD~1"]);
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /agy nicht gefunden/);
});

test("Unbekannter Rechenweg: Exit 1", () => {
  const r = aufruf(["review", "--rechnen", "wasm"]);
  assert.notEqual(r.status, 0);
});

test("Rohargumente als ein Argument werden zerlegt, leere fallen weg", () => {
  const repo = repoAnlegen({ "a.txt": "eins\n" });
  assert.equal(aufruf(["review", `--cwd ${repo} --base HEAD`]).status, 5);
  assert.equal(aufruf([`review --cwd ${repo} --base HEAD`]).status, 5);
  assert.equal(aufruf(["review", "", "--cwd", repo, "--base", "HEAD"]).status, 5);
});

test("result zeigt den jüngsten Lauf des aktuellen Repos", () => {
  const a = repoAnlegen({ "a.txt": "a\n" });
  const b = repoAnlegen({ "b.txt": "b\n" });
  const runs = tmp("runs");
  const lauf = (id, root, text) => {
    fs.mkdirSync(path.join(runs, id));
    fs.writeFileSync(path.join(runs, id, "meta.json"), JSON.stringify({ root: path.resolve(git(root, ["rev-parse", "--show-toplevel"])) }));
    fs.writeFileSync(path.join(runs, id, "review.md"), text);
  };
  lauf("2026-01-01T10-00-00-a", a, "A alt");
  lauf("2026-01-01T11-00-00-a", a, "A neu");
  lauf("2026-01-01T12-00-00-b", b, "B neu");
  const env = { GEMINI_REVIEW_RUNS: runs };
  assert.equal(aufruf(["result"], a, env).stdout, "A neu");
  assert.equal(aufruf(["result"], b, env).stdout, "B neu");
  assert.equal(aufruf(["result", "--cwd", a], b, env).stdout, "A neu");
  assert.equal(aufruf(["result", "--run", "2026-01-01T10-00-00-a"], b, env).stdout, "A alt");
  assert.equal(aufruf(["result", "--run", "../x"], a, env).status, 1);
  assert.equal(aufruf(["result"], tmp("kein-repo"), env).stdout, "B neu");
});

test("Wörter mit -- im Schwerpunkt sind Text, keine Optionen", () => {
  const repo = repoAnlegen({ "a.txt": "eins\n" });
  assert.equal(aufruf(["adversarial-review", `--cwd ${repo} --base HEAD Prüfe --output-format und --rechnen aus`]).status, 5);
});
