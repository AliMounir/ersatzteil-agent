// Berechnet Embeddings für Katalog + FAQ und speichert sie in data/embeddings.json.
// Standard: OpenAI (braucht OPENAI_API_KEY in .env). Alternativ EMBED_PROVIDER=ollama (lokal, "ollama pull bge-m3").
import "../src/env.ts";
import { writeFileSync } from "node:fs";
import { loadCatalog } from "../src/data.ts";
import { EMBED_MODEL, EMBED_PROVIDER, embed } from "../src/search/embeddings.ts";
import { faqText, partText } from "../src/search/hybrid.ts";

const catalog = loadCatalog();
const docs = [
  ...catalog.parts.map((p) => ({ id: `part:${p.articleNo}`, text: partText(p) })),
  ...catalog.faq.map((f) => ({ id: `faq:${f.id}`, text: faqText(f) })),
];

const vectors: Record<string, number[]> = {};
const t0 = performance.now();
const BATCH = EMBED_PROVIDER === "openai" ? 100 : 32;
for (let i = 0; i < docs.length; i += BATCH) {
  const batch = docs.slice(i, i + BATCH);
  const embs = await embed(batch.map((d) => d.text));
  // auf 5 Nachkommastellen runden: Datei wird ~3x kleiner, Suchqualität bleibt gleich
  batch.forEach((d, j) => (vectors[d.id] = embs[j]!.map((x) => Math.round(x * 1e5) / 1e5)));
  process.stdout.write(`\r${Math.min(i + BATCH, docs.length)}/${docs.length}`);
}
writeFileSync("data/embeddings.json", JSON.stringify({ model: EMBED_MODEL, vectors }));
console.log(`\n${docs.length} Embeddings (${EMBED_PROVIDER}/${EMBED_MODEL}) in ${Math.round(performance.now() - t0)} ms → data/embeddings.json`);
