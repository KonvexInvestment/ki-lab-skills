import assert from "node:assert/strict";
import test from "node:test";
import { sperrgruende, stromLesen, strukturAusAntwort, werkzeugBilanz } from "../plugins/gemini/scripts/lib/agy-strom.mjs";

const SPERRE = "permission check failed: Permission denied for x. Matches user-configured deny rule.";

function schritt(i, name, state, info = {}) {
  return JSON.stringify({ event: "step_update", step_update: { step_index: i, state, step_type: "tool", tool_name: name, tool_info: { name, ...info } } });
}

// Nachbau eines Stroms von agy 1.5.18 (Aufbau wie gemessen am 28.11.2026).
const STROM = [
  JSON.stringify({ event: "init", init: { model: "m", tools: ["run_command"] } }),
  JSON.stringify({ event: "step_update", step_update: { step_index: 0, state: "DONE", step_type: "user_input" } }),
  schritt(1, "run_command", "ACTIVE", { parameters: { CommandLine: "echo x" } }),
  schritt(1, "run_command", "ERROR", { parameters: { CommandLine: "echo x" }, error: { type: "TOOL_ERROR", message: SPERRE } }),
  schritt(2, "call_mcp_tool", "ACTIVE", { parameters: { ServerName: "gemini-review", ToolName: "lesen", Arguments: { pfad: "auftrag.md" } } }),
  schritt(2, "call_mcp_tool", "DONE", { parameters: { ServerName: "gemini-review", ToolName: "lesen", Arguments: { pfad: "auftrag.md" } }, output: "Auftrag" }),
  schritt(3, "search_web", "DONE", { parameters: { query: "numpy mean" } }),
  schritt(4, "call_mcp_tool", "ERROR", { parameters: { ServerName: "anderer", ToolName: "t" }, error: { message: SPERRE } }),
  schritt(5, "call_mcp_tool", "ERROR", { parameters: { ServerName: "gemini-review", ToolName: "lesen" }, error: { message: "Datei fehlt" } }),
  "kein json",
  "{kaputt",
  JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "ok" } }),
].join("\n");

test("Strom: Schritte mit letztem Zustand und Ergebnis", () => {
  const s = stromLesen(STROM);
  assert.equal(s.ergebnis.status, "SUCCESS");
  assert.equal(s.kaputt, 1);
  assert.deepEqual(s.schritte.map((x) => [x.schritt, x.name, x.zustand]), [
    [1, "run_command", "ERROR"], [2, "call_mcp_tool", "DONE"], [3, "search_web", "DONE"], [4, "call_mcp_tool", "ERROR"], [5, "call_mcp_tool", "ERROR"],
  ]);
  assert.equal(s.schritte[1].ausgabe, "Auftrag");
});

test("Bilanz: eigene Werkzeuge, Sperren, Websuche, keine Verletzung", () => {
  const b = werkzeugBilanz(stromLesen(STROM).schritte, "gemini-review");
  assert.deepEqual(b.eigene, { lesen: 1 });
  assert.equal(b.eigeneFehler, 1);
  assert.deepEqual(b.gesperrt.map((g) => g.name), ["run_command", "call_mcp_tool"]);
  assert.deepEqual(b.suchen, ["numpy mean"]);
  assert.deepEqual(b.verletzungen, []);
});

test("Bilanz: erfolgreiche eingebaute und fremde Werkzeuge sind Verletzungen", () => {
  const strom = [
    schritt(1, "read_file", "DONE", { parameters: { Path: "/etc/hosts" }, output: "x" }),
    schritt(2, "run_command", "DONE", { parameters: { CommandLine: "ls" } }),
    schritt(3, "call_mcp_tool", "DONE", { parameters: { ServerName: "fremd", ToolName: "t", Arguments: {} } }),
    schritt(4, "browser_get_dom", "DONE", {}),
    schritt(5, "list_permissions", "DONE", {}),
    schritt(6, "etwas_neues", "DONE", {}),
    schritt(7, "read_resource", "DONE", { parameters: { ServerName: "fremd" } }),
    schritt(8, "edit_file", "ACTIVE", {}),
  ].join("\n");
  const b = werkzeugBilanz(stromLesen(strom).schritte, "gemini-review");
  assert.deepEqual(b.verletzungen.map((v) => v.name), ["read_file", "run_command", "fremd/t", "browser_get_dom"]);
  assert.deepEqual(b.unbekannt, ["etwas_neues"]);
  assert.deepEqual(b.ressourcen, ["fremd"]);
  assert.deepEqual(b.offen, ["edit_file"]);
});

test("Antwort: strukturiert, im Codeblock, mit Vortext, sonst null", () => {
  const r = { verdict: "approve", summary: "s", findings: [], checklist: [], next_steps: [], teilmarken: ["a"] };
  assert.deepEqual(strukturAusAntwort({ structured_output: r }), r);
  assert.deepEqual(strukturAusAntwort({ response: "```json\n" + JSON.stringify(r) + "\n```" }), r);
  assert.deepEqual(strukturAusAntwort({ response: `Hier das Ergebnis: ${JSON.stringify(r)} Ende` }), r);
  assert.deepEqual(strukturAusAntwort({ response: JSON.stringify({ ...r, findings: [{ title: "{\"x\": 1}" }] }) }).findings.length, 1);
  assert.equal(strukturAusAntwort({ response: '{"a": 1}' }), null);
  assert.equal(strukturAusAntwort({ response: "kein JSON" }), null);
  assert.equal(strukturAusAntwort({ structured_output: { a: 1 }, response: "" }), null);
  assert.equal(strukturAusAntwort(null), null);
});

test("Bilanz: eigenes Werkzeug außerhalb der Liste ist eine Verletzung, offene eigene Schritte nicht", () => {
  const strom = [
    schritt(1, "call_mcp_tool", "DONE", { parameters: { ServerName: "gemini-review", ToolName: "python", Arguments: {} } }),
    schritt(2, "call_mcp_tool", "ACTIVE", { parameters: { ServerName: "gemini-review", ToolName: "lesen", Arguments: {} } }),
    schritt(3, "search_web", "ACTIVE", { parameters: { query: "x" } }),
  ].join("\n");
  const b = werkzeugBilanz(stromLesen(strom).schritte, "gemini-review", ["lesen", "ordner", "suchen"]);
  assert.deepEqual(b.verletzungen.map((v) => v.name), ["gemini-review/python"]);
  assert.deepEqual(b.offen, []);
});

test("Sperrgründe: Verletzung, offener Schritt und kaputte Zeile widerrufen, unbekanntes Werkzeug nicht", () => {
  const leer = { verletzungen: [], offen: [], unbekannt: [] };
  assert.deepEqual(sperrgruende({ kaputt: 0 }, leer), []);
  assert.equal(sperrgruende({ kaputt: 1 }, leer)[0].widerrufen, true);
  assert.equal(sperrgruende({ kaputt: 0 }, { ...leer, offen: ["edit_file"] })[0].widerrufen, true);
  assert.equal(sperrgruende({ kaputt: 0 }, { ...leer, verletzungen: [{ name: "read_file", ziel: "/x" }] })[0].widerrufen, true);
  const u = sperrgruende({ kaputt: 0 }, { ...leer, unbekannt: ["neu", "neu"] });
  assert.equal(u.length, 1);
  assert.equal(u[0].widerrufen, false);
  assert.match(u[0].text, /neu\./);
});

test("Bilanz: Fehler ohne Sperrmeldung bei gesperrtem Werkzeug ist eine Verletzung", () => {
  const strom = [
    schritt(1, "run_command", "ERROR", { parameters: { CommandLine: "cat x" }, error: { message: "exit status 1" } }),
    schritt(2, "Bash", "DONE", { parameters: {} }),
    schritt(3, "call_mcp_tool", "ERROR", { parameters: { ServerName: "fremd", ToolName: "x", Arguments: {} }, error: { message: "server not found" } }),
    schritt(4, "call_mcp_tool", "ERROR", { parameters: { ServerName: "gemini-review", ToolName: "lesen", Arguments: {} }, error: { message: "Datei fehlt" } }),
  ].join("\n");
  const b = werkzeugBilanz(stromLesen(strom).schritte, "gemini-review");
  assert.deepEqual(b.verletzungen.map((v) => v.name), ["run_command", "Bash", "fremd/x"]);
  assert.equal(b.eigeneFehler, 1);
});

test("Strom: Ereignis ohne Schrittnummer zählt als kaputt, leere Parameter überschreiben nichts", () => {
  const zeilen = [
    JSON.stringify({ event: "step_update", step_update: { step_type: "tool", tool_name: "read_file", state: "DONE", tool_info: {} } }),
    schritt(1, "call_mcp_tool", "ACTIVE", { parameters: { ServerName: "gemini-review", ToolName: "lesen" } }),
    schritt(1, "call_mcp_tool", "DONE", { parameters: {}, output: "x" }),
  ].join("\n");
  const st = stromLesen(zeilen);
  assert.equal(st.kaputt, 1);
  assert.equal(st.schritte[0].parameter.ToolName, "lesen");
});
