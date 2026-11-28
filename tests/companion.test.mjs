import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PLUGIN, repoAnlegen, tmp } from "./hilfen.mjs";

const SKRIPT = path.join(PLUGIN, "scripts", "gemini-companion.mjs");

function aufruf(args, cwd) {
  const daten = tmp("daten");
  return spawnSync(process.execPath, [SKRIPT, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GEMINI_REVIEW_HOME: daten, GEMINI_AGY_BIN: path.join(daten, "kein-agy") },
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
