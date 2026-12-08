// Tests ohne API-Key: Zahlwörter, Suche, Werkzeuge, Eval-Prüfungen und die Agenten-Schleife mit einem Fake-Modell.
import assert from "node:assert/strict";
import { test } from "node:test";
import type OpenAI from "openai";
import { Agent, type CreateCompletion } from "../src/agent.ts";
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
  assert.match(r40.naechste_staffel.text, /^Ab 50 Stück: 4,60 €/);
  assert.equal(r40.naechste_staffel.zum_vorlesen, "Ab fünfzig Stück kostet es vier Euro sechzig pro Stück.");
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
  // Kein Fehlalarm: "netto" ist kein Cent-Betrag; Zahlwörter werden in Bausteine zerlegt.
  assert.deepEqual(euroMentions("zusammen vierhundertzwanzig Euro netto zzgl. MwSt."), ["vierhundertzwanzig Euro"]);
  assert.deepEqual(euroMentions("Das sind zweihundertsechsundsiebzig Euro."), ["zweihundertsechsundsiebzig Euro"]);
  assert.deepEqual(euroMentions("Ab fünfzig Stück pro Euro Umsatz"), []);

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

// Fake-Modell: spielt eine OpenAI-kompatible Chat-Completions-API nach Drehbuch nach (kein Netzwerk, keine Kosten).
type FakeStep = { content?: string; tool_calls?: { id: string; name: string; arguments: string }[] };
function fakeModel(script: FakeStep[]) {
  const calls: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming[] = [];
  const create: CreateCompletion = async (params) => {
    calls.push(structuredClone(params));
    const step = script[calls.length - 1]!;
    const tool_calls = step.tool_calls?.map((t) => ({ id: t.id, type: "function", function: { name: t.name, arguments: t.arguments } }));
    return {
      choices: [{ index: 0, finish_reason: tool_calls ? "tool_calls" : "stop", message: { role: "assistant", content: step.content ?? null, refusal: null, tool_calls } }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    } as unknown as OpenAI.Chat.Completions.ChatCompletion;
  };
  return { create, calls };
}

test("Agenten-Schleife mit Fake-Modell: Werkzeug ausführen, dann antworten", async () => {
  const { create, calls } = fakeModel([
    { tool_calls: [{ id: "call_1", name: "get_price", arguments: JSON.stringify({ article_no: "A-1042", quantity: 120 }) }] },
    { content: "Bei einhundertzwanzig Stück kostet der Halter vier Euro zwanzig pro Stück." },
  ]);
  const agent = new Agent(create, executeTool, "fake");
  const t = await agent.send("Was kostet A-1042 bei 120 Stück?");
  assert.equal(t.toolCalls.length, 1);
  assert.equal(t.toolCalls[0]!.name, "get_price");
  assert.match(t.toolCalls[0]!.result, /4,20 €/);
  assert.equal(t.steps, 2);
  assert.match(t.answer, /vier Euro zwanzig/);
  // Der zweite API-Aufruf enthält das Werkzeugergebnis als "tool"-Nachricht mit derselben tool_call_id.
  const msgs = calls[1]!.messages as { role: string; tool_call_id?: string }[];
  assert.equal(msgs[0]!.role, "system");
  assert.equal(msgs.at(-1)!.role, "tool");
  assert.equal(msgs.at(-1)!.tool_call_id, "call_1");
  assert.ok(catalog.parts.length > 200);
});

test("Agenten-Schleife: kaputtes JSON in den Argumenten wird als Fehler zurückgemeldet", async () => {
  const { create, calls } = fakeModel([
    { tool_calls: [{ id: "call_x", name: "get_price", arguments: "{kaputt" }] },
    { content: "Entschuldigung, wie viele Stück brauchen Sie?" },
  ]);
  const t = await new Agent(create, executeTool, "fake2").send("Preis?");
  assert.equal(t.toolCalls[0]!.isError, true);
  const last = (calls[1]!.messages as { content?: string }[]).at(-1)!;
  assert.match(String(last.content), /kein gültiges JSON/);
});

test("Daten: alle Preise haben höchstens 2 Nachkommastellen (keine Float-Artefakte)", () => {
  for (const p of catalog.parts) {
    for (const t of p.priceTiers) {
      assert.equal(Math.round(t.unitPrice * 100) / 100, t.unitPrice, `${p.articleNo}: ${t.unitPrice}`);
      assert.ok(!/\.\d{3,}/.test(String(t.unitPrice)), `${p.articleNo}: ${t.unitPrice}`);
    }
  }
});
