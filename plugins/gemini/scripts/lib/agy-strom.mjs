// Auswertung des Ereignisstroms von agy (--output-format stream-json).
// Jede Zeile ist ein JSON-Ereignis. Werkzeugaufrufe kommen als step_update mit step_type "tool",
// erst ACTIVE, dann DONE (mit output) oder ERROR (mit error.message); das letzte Ereignis ist
// {event: "result", result: {...}}. Was ein Werkzeug wirklich getan hat, steht hier und nicht in
// Geminis eigenem Bericht; Selbsttest und Review stützen sich deshalb auf diesen Strom.

const SPERRMELDUNG = "Matches user-configured deny rule";

// Eingebaute Werkzeuge, deren erfolgreicher Aufruf eine Sperre widerlegt (Dateien, Befehle, Web,
// Browser, Unteragenten). Die Namen im Strom weichen teils von der Werkzeugliste in init ab
// (read_file statt view_file), deshalb ein Muster statt einer festen Liste.
const GEFAEHRLICH = /(file|command|_dir$|grep|find_by_name|url|browser|notebook|sed_|replace|subagent|workflow|schedule|knowledge|inbox|send_message|generate_image|shell|bash|exec|patch|fetch|swarm)/i;
// Verwaltungswerkzeuge ohne Zugriff auf Dateien, Befehle oder Netz. Jedes andere Werkzeug, das
// erfolgreich läuft und hier nicht steht, sperrt den Lauf.
const HARMLOS = new Set(["finish", "wait", "wait_5_seconds", "list_permissions"]);

// Liest den Strom. Liefert { ergebnis, schritte, init, kaputt } mit je Werkzeugschritt dem letzten
// Zustand.
export function stromLesen(text) {
  const schritte = new Map();
  let ergebnis = null;
  let init = null;
  let kaputt = 0;
  for (const zeile of String(text || "").split("\n")) {
    const t = zeile.trim();
    if (!t.startsWith("{")) continue;
    let e;
    try {
      e = JSON.parse(t);
    } catch {
      kaputt += 1;
      continue;
    }
    if (e.event === "result" && e.result && typeof e.result === "object") ergebnis = e.result;
    else if (e.event === "init") init = e.init || null;
    else if (e.event === "step_update" && e.step_update?.step_type === "tool") {
      const s = e.step_update;
      // Ohne Schrittnummer lassen sich Ereignisse nicht zuordnen; das zählt wie eine kaputte Zeile.
      if (!Number.isInteger(s.step_index)) {
        kaputt += 1;
        continue;
      }
      const info = s.tool_info || {};
      const alt = schritte.get(s.step_index) || {};
      const leer = (v) => v == null || (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);
      schritte.set(s.step_index, {
        schritt: s.step_index,
        name: String(s.tool_name || info.name || alt.name || ""),
        zustand: String(s.state || alt.zustand || ""),
        parameter: leer(info.parameters) && alt.parameter ? alt.parameter : info.parameters ?? {},
        fehler: info.error?.message ? String(info.error.message) : alt.fehler || "",
        ausgabe: typeof info.output === "string" ? info.output : alt.ausgabe || "",
      });
    }
  }
  return { ergebnis, init, kaputt, schritte: [...schritte.values()].sort((a, b) => a.schritt - b.schritt) };
}

function kurz(wert, n = 200) {
  const t = typeof wert === "string" ? wert : JSON.stringify(wert);
  return t.length > n ? `${t.slice(0, n)} …` : t;
}

// Ordnet die Werkzeugschritte ein. dienst ist der Name des eigenen MCP-Dienstes, erlaubt die Liste
// seiner Werkzeuge in diesem Lauf.
// - eigene: Aufrufe der eigenen Werkzeuge je Name (erfolgreich und mit Fehler)
// - gesperrt: von einer Sperrregel abgewiesene Versuche
// - suchen: Websuchen mit Suchtext (nicht sperrbar, nur sichtbar)
// - ressourcen: gelesene MCP-Ressourcen (nicht sperrbar, nur sichtbar)
// - verletzungen: erfolgreiche Aufrufe, die die Sperren hätten verhindern müssen
// - unbekannt: erfolgreiche Aufrufe von Werkzeugen, die das Plugin nicht kennt
// - offen: Schritte ohne Abschluss außer eigenen Werkzeugen und Websuche (Ausgang unklar)
// Verletzungen, unbekannte und offene Schritte sperren den Lauf.
export function werkzeugBilanz(schritte, dienst, erlaubt = ["lesen", "ordner", "suchen", "python"]) {
  const b = { eigene: {}, eigeneFehler: 0, gesperrt: [], suchen: [], ressourcen: [], verletzungen: [], unbekannt: [], offen: [] };
  for (const s of schritte) {
    const p = s.parameter && typeof s.parameter === "object" ? s.parameter : {};
    const eigen = s.name === "call_mcp_tool" && p.ServerName === dienst && erlaubt.includes(p.ToolName);
    if (s.zustand === "ERROR") {
      // Ein Fehler ohne Sperrmeldung heißt: Die Sperre hat nicht gegriffen, das Werkzeug lief und
      // scheiterte erst danach (etwa ein Befehl mit Exit 1). Das zählt wie ein erfolgreicher Aufruf.
      if (s.fehler.includes(SPERRMELDUNG)) b.gesperrt.push({ name: s.name, ziel: kurz(p.ServerName ? `${p.ServerName}/${p.ToolName}` : p.Path || p.CommandLine || p.Url || p, 160) });
      else if (eigen) b.eigeneFehler += 1;
      else if (s.name === "call_mcp_tool" || GEFAEHRLICH.test(s.name)) b.verletzungen.push({ name: s.name === "call_mcp_tool" ? `${p.ServerName}/${p.ToolName}` : s.name, ziel: `${kurz(p.ServerName ? p.Arguments ?? {} : p.Path || p.CommandLine || p.Url || p, 160)} (Fehler ohne Sperre)` });
      else if (!HARMLOS.has(s.name) && !["search_web", "read_resource", "list_resources"].includes(s.name)) b.unbekannt.push(s.name);
      continue;
    }
    if (s.zustand !== "DONE") {
      if (!eigen && s.name !== "search_web") b.offen.push(s.name);
      continue;
    }
    if (s.name === "call_mcp_tool") {
      if (eigen) b.eigene[p.ToolName] = (b.eigene[p.ToolName] || 0) + 1;
      else b.verletzungen.push({ name: `${p.ServerName}/${p.ToolName}`, ziel: kurz(p.Arguments ?? {}) });
    } else if (s.name === "search_web") {
      b.suchen.push(kurz(p.query ?? p.Query ?? p, 160));
    } else if (s.name === "read_resource" || s.name === "list_resources") {
      b.ressourcen.push(kurz(p.ServerName || p.Uri || p.uri || p, 160));
    } else if (GEFAEHRLICH.test(s.name)) {
      b.verletzungen.push({ name: s.name, ziel: kurz(p.Path || p.CommandLine || p.Url || p, 160) });
    } else if (!HARMLOS.has(s.name)) {
      b.unbekannt.push(s.name);
    }
  }
  return b;
}

// Gründe, aus denen ein Lauf nicht gewertet werden darf. widerrufen: der Selbsttest gilt nicht mehr.
export function sperrgruende(strom, bilanz) {
  const gruende = [];
  if (bilanz.verletzungen.length) gruende.push({ widerrufen: true, text: `Werkzeuge außerhalb der Freigabe liefen erfolgreich: ${bilanz.verletzungen.map((v) => `${v.name} ${v.ziel}`).join("; ")}` });
  if (bilanz.offen.length) gruende.push({ widerrufen: true, text: `Werkzeugschritte ohne Abschluss: ${[...new Set(bilanz.offen)].join(", ")}` });
  if (strom.kaputt) gruende.push({ widerrufen: true, text: `${strom.kaputt} Zeilen im Ereignisstrom nicht lesbar` });
  if (bilanz.unbekannt.length) gruende.push({ widerrufen: false, text: `agy hat Werkzeuge ausgeführt, die das Plugin nicht kennt: ${[...new Set(bilanz.unbekannt)].join(", ")}. Vermutlich ist ein Update des Plugins nötig.` });
  return gruende;
}

// Kurzfassung der Schritte für die Ablage im Laufordner, ohne Werkzeugausgaben.
export function protokoll(schritte) {
  return schritte.map((s) => ({ schritt: s.schritt, name: s.name, zustand: s.zustand, parameter: kurz(s.parameter, 300), fehler: kurz(s.fehler, 300) }));
}

function istReview(o) {
  return Boolean(o && typeof o === "object" && !Array.isArray(o) && typeof o.verdict === "string" && Array.isArray(o.findings));
}

// Strukturierte Antwort aus dem Ergebnis: structured_output, sonst der ganze Antworttext als JSON
// (auch in einem Codeblock), sonst vom ersten { bis zum letzten }. Nur ein Objekt mit verdict und
// findings gilt.
export function strukturAusAntwort(ergebnis) {
  if (istReview(ergebnis?.structured_output)) return ergebnis.structured_output;
  let text = String(ergebnis?.response || "").trim();
  const zaun = /^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/.exec(text);
  if (zaun) text = zaun[1].trim();
  const versuche = [text];
  const a = text.indexOf("{");
  const z = text.lastIndexOf("}");
  if (a >= 0 && z > a) versuche.push(text.slice(a, z + 1));
  for (const v of versuche) {
    try {
      const o = JSON.parse(v);
      if (istReview(o)) return o;
    } catch {
      // nächster Versuch
    }
  }
  return null;
}
