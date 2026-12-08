// Eval-Lauf: jeder Fall N-mal (Sprachmodelle antworten nicht jedes Mal gleich) → Bestehensquote je Fall und gesamt.
// Aufruf: npm run eval -- --runs 3 [--case preis-staffel-120] [--concurrency 4] [--gate 0.95]
// --gate: CI-Gate. Exit-Code 1, wenn die Bestehensquote darunter liegt oder es harte Verstöße gibt.
// Achtung: Jeder Lauf ruft die LLM-API auf (DeepSeek oder OpenAI) und kostet Geld – bei kleinen Modellen Cent-Beträge.
import "../src/env.ts";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Agent, MODEL, PROVIDER, createLlmClient } from "../src/agent.ts";
import { buildRuntime } from "../src/runtime.ts";
import { evaluate, type CheckOutcome, type EvalCase } from "./checks.ts";

const { values: args } = parseArgs({
  options: {
    runs: { type: "string", default: "3" },
    case: { type: "string" },
    concurrency: { type: "string", default: "4" },
    gate: { type: "string" },
  },
});
const RUNS = Number(args.runs);
const cases = (JSON.parse(readFileSync("evals/cases.json", "utf8")) as EvalCase[]).filter(
  (c) => !args.case || c.id === args.case,
);
const { executeTool, search } = buildRuntime();
const createCompletion = createLlmClient();

// $ pro 1 Mio. Tokens (Input, Output) – nur für die Kostenschätzung.
// Quelle für gpt-6-luna: Everlasts Kostenrechnung (Okt. 2026) – vor Gebrauch mit openai.com/pricing abgleichen.
const PRICES: Record<string, [number, number]> = {
  "gpt-6-luna": [0.1, 0.5],
};

interface RunResult {
  caseId: string;
  run: number;
  passed: boolean;
  hardViolations: number;
  failures: CheckOutcome[];
  latencyMs: number;
  tokens: { input: number; output: number };
  answers: string[];
  error?: string;
}

async function runOnce(c: EvalCase, run: number): Promise<RunResult> {
  const agent = new Agent(createCompletion, executeTool, `${c.id}-${run}-${Date.now()}`);
  const traces = [];
  try {
    for (const turn of c.turns) traces.push(await agent.send(turn));
  } catch (e) {
    return { caseId: c.id, run, passed: false, hardViolations: 0, failures: [], latencyMs: 0, tokens: { input: 0, output: 0 }, answers: [], error: String(e) };
  }
  const outcomes = evaluate(c, traces, agent.state);
  const failures = outcomes.filter((o) => !o.passed);
  return {
    caseId: c.id, run,
    passed: failures.length === 0,
    hardViolations: failures.filter((f) => f.hard).length,
    failures,
    latencyMs: traces.reduce((s, t) => s + t.latencyMs, 0),
    tokens: {
      input: traces.reduce((s, t) => s + t.usage.input, 0),
      output: traces.reduce((s, t) => s + t.usage.output, 0),
    },
    answers: traces.map((t) => t.answer),
  };
}

const jobs = cases.flatMap((c) => Array.from({ length: RUNS }, (_, i) => () => runOnce(c, i + 1)));
const results: RunResult[] = [];
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const job = jobs[next++]!;
    const r = await job();
    results.push(r);
    process.stdout.write(r.passed ? "." : r.error ? "E" : "F");
  }
}
console.log(`Modell ${PROVIDER}/${MODEL} · Suche ${search.mode} · ${cases.length} Fälle × ${RUNS} Läufe`);
await Promise.all(Array.from({ length: Number(args.concurrency) }, worker));
console.log("\n");

const rows = cases.map((c) => {
  const rs = results.filter((r) => r.caseId === c.id);
  const passed = rs.filter((r) => r.passed).length;
  const hard = rs.reduce((s, r) => s + r.hardViolations, 0);
  const lat = rs.map((r) => r.latencyMs).sort((a, b) => a - b);
  return { Fall: c.id, Bestanden: `${passed}/${rs.length}`, "Harte Verstöße": hard, "Median ms": lat[Math.floor(lat.length / 2)] ?? 0 };
});
console.table(rows);

const total = results.length, ok = results.filter((r) => r.passed).length;
const hardTotal = results.reduce((s, r) => s + r.hardViolations, 0);
const tokIn = results.reduce((s, r) => s + r.tokens.input, 0), tokOut = results.reduce((s, r) => s + r.tokens.output, 0);
const price = PRICES[MODEL];
const cost = price ? (tokIn * price[0] + tokOut * price[1]) / 1e6 : null;
console.log(`Gesamt: ${ok}/${total} bestanden (${((100 * ok) / Math.max(1, total)).toFixed(1)} %), harte Verstöße: ${hardTotal}`);
console.log(`Tokens: ${tokIn} in / ${tokOut} out${cost !== null ? ` · ca. ${cost.toFixed(2)} $` : ""}`);

for (const r of results.filter((r) => !r.passed)) {
  console.log(`\n✗ ${r.caseId} #${r.run}${r.error ? ` FEHLER: ${r.error}` : ""}`);
  for (const f of r.failures) console.log(`   - ${f.hard ? "[HART] " : ""}${f.name}${f.detail ? ` → ${f.detail}` : ""}`);
  if (r.answers.length) console.log(`   Antwort: ${r.answers.at(-1)}`);
}

mkdirSync("evals/results", { recursive: true });
const file = `evals/results/${new Date().toISOString().replace(/[:.]/g, "-")}_${MODEL}.json`;
writeFileSync(file, JSON.stringify({ model: MODEL, searchMode: search.mode, runs: RUNS, ok, total, hardTotal, tokIn, tokOut, cost, results }, null, 2));
console.log(`\nErgebnis gespeichert: ${file}`);

if (args.gate !== undefined) {
  const minRate = Number(args.gate);
  const rate = ok / Math.max(1, total);
  if (rate < minRate || hardTotal > 0) {
    console.error(`\nGATE FEHLGESCHLAGEN: ${(100 * rate).toFixed(1)} % < ${(100 * minRate).toFixed(0)} % oder ${hardTotal} harte Verstöße`);
    process.exitCode = 1;
  } else {
    console.log(`\nGate bestanden: ${(100 * rate).toFixed(1)} % ≥ ${(100 * minRate).toFixed(0)} %, keine harten Verstöße`);
  }
}
