// Interaktiver Chat im Terminal: npm run chat
import "./env.ts";
import { createInterface } from "node:readline/promises";
import { Agent, MODEL, PROVIDER, createLlmClient } from "./agent.ts";
import { buildRuntime } from "./runtime.ts";

const { search, executeTool } = buildRuntime();
const agent = new Agent(createLlmClient(), executeTool);
const rl = createInterface({ input: process.stdin, output: process.stdout });

console.log(`Ersatzteil-Assistent (${PROVIDER}/${MODEL}, Suche: ${search.mode}). Beenden mit "exit".\n`);
for (;;) {
  const text = (await rl.question("Sie: ")).trim();
  if (!text || text === "exit") break;
  const t = await agent.send(text);
  for (const c of t.toolCalls) console.log(`  · ${c.name}(${JSON.stringify(c.input)}) ${c.ms} ms`);
  console.log(`Agent: ${t.answer}\n  [${t.latencyMs} ms, ${t.steps} Schritte, ${t.usage.input}/${t.usage.output} Tokens]\n`);
}
rl.close();
