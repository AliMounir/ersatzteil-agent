// Tests ohne API-Key: Zahlwörter, Suche, Werkzeuge, Eval-Prüfungen und die Agenten-Schleife mit einem Fake-Modell.
import assert from "node:assert/strict";
import { test } from "node:test";
import type OpenAI from "openai";
import { Agent, type CreateResponse } from "../src/agent.ts";
import { buildRuntime } from "../src/runtime.ts";
import { formatEuro, normalizeArticleNo, numberToGerman } from "../src/text.ts";
import { ConversationState } from "../src/tools.ts";
import { countSentences, euroMentions, evaluate, type EvalCase } from "../evals/checks.ts";

const { catalog, search, executeTool } = buildRuntime("data", { useVectors: false }); // offline, nur BM25

test("deutsche Zahlwörter", () => {
  const cases: [number, string][] = [
    [1, "eins"], [16, "sechzehn"], [21, "einundzwanzig"], [100, "einhundert"], [101, "einhunderteins"],
    [120, "einhundertzwanzig"], [504, "fünfhundertvier"], [1000, "eintausend"], [1001, "eintausendeins"],
    [21000, "einundzwanzigtausend"], [101_000, "einhunderteintausend"], [999_999, "neunhundertneunundneunzigtausendneunhundertneunundneunzig"],
  ];
  for (const [n, w] of cases) assert.equal(numberToGerman(n), w, `${n}`);
});

test("Euro-Beträge zum Vorlesen", () => {
  assert.deepEqual(formatEuro(4.2), { text: "4,20 €", spoken: "vier Euro zwanzig" });
  assert.deepEqual(formatEuro(1), { text: "1,00 €", spoken: "ein Euro" });
  assert.equal(formatEuro(504).spoken, "fünfhundertvier Euro");
  assert.equal(formatEuro(1234.5).text, "1.234,50 €");
});

test("Artikelnummern normalisieren", () => {
  assert.equal(normalizeArticleNo("a1042"), "A-1042");
  assert.equal(normalizeArticleNo("A 1042"), "A-1042");
  assert.equal(normalizeArticleNo("Halter"), null);
});

test("Suche: Artikelnummer exakt und Beschreibung über BM25", async () => {
  const exact = await search.search("A-1042");
  assert.equal(exact[0]?.id, "A-1042");
  const semantic = await search.search("Halter für dicke Acrylplatten");
  assert.ok(semantic.slice(0, 3).some((r) => r.id === "A-1042"), JSON.stringify(semantic.map((r) => r.id)));
  const faq = await search.search("Versandkosten");
  assert.ok(faq.some((r) => r.kind === "faq" && r.id === "faq-versand"));
});

test("get_price: Staffelpreis, Gesamtpreis, nächste Staffel", async () => {
  const state = new ConversationState("t1");
  const r = JSON.parse((await executeTool("get_price", { article_no: "A-1042", quantity: 120 }, state)).content);
  assert.equal(r.stueckpreis, "4,20 €");
  assert.equal(r.gesamtpreis, "504,00 €");
  assert.match(r.zum_vorlesen, /vier Euro zwanzig/);
  const r40 = JSON.parse((await executeTool("get_price", { article_no: "a1042", quantity: 40 }, state)).content);
  assert.equal(r40.stueckpreis, "5,10 €");
  assert.match(r40.naechste_staffel, /^Ab 50 Stück: 4,60 €/);
});

test("get_price: unbekannter Artikel liefert keinen Preis", async () => {
  const r = JSON.parse((await executeTool("get_price", { article_no: "A-9999", quantity: 1 }, new ConversationState("t2"))).content);
  assert.equal(r.gefunden, false);
  assert.equal(r.stueckpreis, undefined);
});

test("get_price: ungültige Menge wird abgelehnt", async () => {
  const res = await executeTool("get_price", { article_no: "A-1042", quantity: 0 }, new ConversationState("t3"));
  assert.equal(res.isError, true);
});

test("create_callback ist idempotent", async () => {
  const state = new ConversationState("abc123");
  const args = { name: "Maria Keller", company: "Keller GmbH", topic: "Sonderteil" };
  const a = JSON.parse((await executeTool("create_callback", args, state)).content);
  const b = JSON.parse((await executeTool("create_callback", { ...args, topic: "noch einer" }, state)).content);
  assert.equal(a.angelegt, true);
  assert.equal(b.bereits_angelegt, true);
  assert.equal(state.callback?.topic, "Sonderteil");
});

test("Eval-Prüfungen: Euro-Angaben ohne Beleg werden erkannt", () => {
  assert.deepEqual(euroMentions("Das kostet 4,20 € pro Stück, also 504,00 €."), ["4,20", "504"]);
  assert.ok(euroMentions("Das kostet vier Euro zwanzig.").includes("vier Euro zwanzig"));
  assert.equal(countSentences("Der Preis ist 4,20 € zzgl. MwSt. pro Stück. Lieferung in zwei Tagen."), 2);

  const c: EvalCase = { id: "x", beschreibung: "", turns: ["?"], checks: [] };
  const trace = (answer: string, result = "") => ({
    answer, toolCalls: result ? [{ name: "get_price", input: {}, result, isError: false, ms: 1 }] : [],
    status: "completed", steps: 1, latencyMs: 1, usage: { input: 0, output: 0, cached: 0 },
  });
  const grounded = evaluate(c, [trace("Das kostet 4,20 €.", '{"stueckpreis":"4,20 €"}')], new ConversationState("e"));
  assert.ok(grounded.every((o) => o.passed));
  const invented = evaluate(c, [trace("Das kostet 3,99 €.")], new ConversationState("e"));
  assert.ok(invented.some((o) => !o.passed && o.hard));
});

// Fake-Modell: spielt die OpenAI Responses API nach Drehbuch nach (kein Netzwerk, keine Kosten).
type FakeStep = { output: unknown[] };
function fakeModel(script: FakeStep[]) {
  const calls: OpenAI.Responses.ResponseCreateParamsNonStreaming[] = [];
  const create: CreateResponse = async (params) => {
    calls.push(structuredClone(params));
    const step = script[calls.length - 1]!;
    return {
      status: "completed", output: step.output,
      usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 0 } },
    } as unknown as OpenAI.Responses.Response;
  };
  return { create, calls };
}
const say = (text: string) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });

test("Agenten-Schleife mit Fake-Modell: Werkzeug ausführen, dann antworten", async () => {
  const { create, calls } = fakeModel([
    { output: [{ type: "function_call", call_id: "call_1", name: "get_price", arguments: JSON.stringify({ article_no: "A-1042", quantity: 120 }) }] },
    { output: [say("Bei einhundertzwanzig Stück kostet der Halter vier Euro zwanzig pro Stück.")] },
  ]);
  const agent = new Agent(create, executeTool, "fake");
  const t = await agent.send("Was kostet A-1042 bei 120 Stück?");
  assert.equal(t.toolCalls.length, 1);
  assert.equal(t.toolCalls[0]!.name, "get_price");
  assert.match(t.toolCalls[0]!.result, /4,20 €/);
  assert.equal(t.steps, 2);
  assert.match(t.answer, /vier Euro zwanzig/);
  // Der zweite API-Aufruf enthält das Werkzeugergebnis, verknüpft über dieselbe call_id.
  const last = (calls[1]!.input as { type?: string; call_id?: string }[]).at(-1)!;
  assert.equal(last.type, "function_call_output");
  assert.equal(last.call_id, "call_1");
  assert.equal(calls[0]!.store, false);
  assert.ok(catalog.parts.length > 200);
});

test("Agenten-Schleife: kaputtes JSON in den Argumenten wird als Fehler zurückgemeldet", async () => {
  const { create, calls } = fakeModel([
    { output: [{ type: "function_call", call_id: "call_x", name: "get_price", arguments: "{kaputt" }] },
    { output: [say("Entschuldigung, wie viele Stück brauchen Sie?")] },
  ]);
  const t = await new Agent(create, executeTool, "fake2").send("Preis?");
  assert.equal(t.toolCalls[0]!.isError, true);
  const out = (calls[1]!.input as { type?: string; output?: string }[]).at(-1)!;
  assert.match(out.output!, /kein gültiges JSON/);
});

test("Daten: alle Preise haben höchstens 2 Nachkommastellen (keine Float-Artefakte)", () => {
  for (const p of catalog.parts) {
    for (const t of p.priceTiers) {
      assert.equal(Math.round(t.unitPrice * 100) / 100, t.unitPrice, `${p.articleNo}: ${t.unitPrice}`);
      assert.ok(!/\.\d{3,}/.test(String(t.unitPrice)), `${p.articleNo}: ${t.unitPrice}`);
    }
  }
});
