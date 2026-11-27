// Embeddings: Text → Vektor. Zwei Anbieter, per EMBED_PROVIDER wählbar:
//  - "openai" (Standard): text-embedding-3-small, auf 256 Dimensionen verkürzt – läuft überall, auch auf Vercel.
//  - "ollama": lokal (z. B. bge-m3) – keine Daten verlassen den Rechner (On-Prem/DSGVO-Szenario).
// Ohne data/embeddings.json oder ohne Zugang fällt die Suche automatisch auf reines BM25 zurück.
import { existsSync, readFileSync } from "node:fs";
import OpenAI from "openai";

export const EMBED_PROVIDER = (process.env.EMBED_PROVIDER ?? "openai") as "openai" | "ollama";
export const EMBED_MODEL = process.env.EMBED_MODEL ?? (EMBED_PROVIDER === "openai" ? "text-embedding-3-small" : "bge-m3");
const OPENAI_DIMENSIONS = 256; // reicht für ~300 Artikel, hält data/embeddings.json klein
const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://localhost:11434";

let openai: OpenAI | null = null;

export async function embed(texts: string[]): Promise<number[][]> {
  if (EMBED_PROVIDER === "openai") {
    openai ??= new OpenAI();
    const res = await openai.embeddings.create({ model: EMBED_MODEL, input: texts, dimensions: OPENAI_DIMENSIONS });
    return res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }
  const res = await fetch(`${OLLAMA_URL}/api/embed`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: EMBED_MODEL, input: texts }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Ollama-Embedding fehlgeschlagen: HTTP ${res.status}`);
  const body = (await res.json()) as { embeddings?: number[][] };
  if (!body.embeddings || body.embeddings.length !== texts.length) throw new Error("Ollama-Antwort ohne passende embeddings");
  return body.embeddings;
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!, y = b[i]!;
    dot += x * y; na += x * x; nb += y * y;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export interface VectorStore {
  model: string;
  vectors: Record<string, number[]>;
}

/** Lädt vorberechnete Vektoren – nur, wenn sie mit demselben Modell erzeugt wurden wie die Suchanfragen. */
export function loadVectorStore(file = "data/embeddings.json"): VectorStore | null {
  if (!existsSync(file)) return null;
  const store = JSON.parse(readFileSync(file, "utf8")) as VectorStore;
  return store.model === EMBED_MODEL ? store : null;
}
