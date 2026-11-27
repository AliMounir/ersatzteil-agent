// Hybrid Search = BM25 (exakte Begriffe, Artikelnummern) + Vektorsuche (Bedeutung), fusioniert mit Reciprocal Rank Fusion.
import type { Catalog, FaqEntry, Part } from "../data.ts";
import { normalizeArticleNo } from "../text.ts";
import { Bm25Index, type Hit } from "./bm25.ts";
import { cosine, type VectorStore } from "./embeddings.ts";

/** Wandelt eine Suchanfrage in einen Vektor um (in echt: embed(); in Tests: weglassen → nur BM25). */
export type EmbedQuery = (text: string) => Promise<number[]>;

export interface SearchResult {
  kind: "part" | "faq";
  id: string;
  score: number;
  part?: Part;
  faq?: FaqEntry;
}

export function partText(p: Part): string {
  return `${p.articleNo} ${p.name}. ${p.description} Maschinen: ${p.machines.join(", ")}`;
}
export function faqText(f: FaqEntry): string {
  return `${f.question} ${f.answer}`;
}

/** Reciprocal Rank Fusion: robust, braucht keine vergleichbaren Scores. */
export function rrf(lists: Hit[][], k = 60): Hit[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((hit, rank) => scores.set(hit.id, (scores.get(hit.id) ?? 0) + 1 / (k + rank + 1)));
  }
  return [...scores].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
}

export class HybridSearch {
  private readonly bm25: Bm25Index;

  constructor(
    private readonly catalog: Catalog,
    private readonly vectors: VectorStore | null,
    private readonly embedQuery: EmbedQuery | null = null,
  ) {
    this.bm25 = new Bm25Index([
      ...catalog.parts.map((p) => ({ id: `part:${p.articleNo}`, text: partText(p) })),
      ...catalog.faq.map((f) => ({ id: `faq:${f.id}`, text: faqText(f) })),
    ]);
  }

  get mode(): "hybrid" | "bm25" {
    return this.vectors && this.embedQuery ? "hybrid" : "bm25";
  }

  async search(query: string, k = 5): Promise<SearchResult[]> {
    // Exakte Artikelnummer → direkter Treffer, ohne Suche.
    const exact = normalizeArticleNo(query);
    if (exact) {
      const part = this.catalog.byArticleNo.get(exact);
      return part ? [{ kind: "part", id: exact, score: 1, part }] : [];
    }

    const lists: Hit[][] = [this.bm25.search(query, 20)];
    if (this.vectors && this.embedQuery) {
      try {
        const q = await this.embedQuery(query);
        const vecHits = Object.entries(this.vectors.vectors)
          .map(([id, v]) => ({ id, score: cosine(q, v) }))
          .sort((a, b) => b.score - a.score)
          .slice(0, 20);
        lists.push(vecHits);
      } catch {
        // Embedding-Dienst nicht erreichbar → BM25 allein. Bewusst kein Abbruch im Gespräch.
      }
    }
    return rrf(lists).slice(0, k).map(({ id, score }) => this.resolve(id, score)).filter((r) => r !== null);
  }

  private resolve(id: string, score: number): SearchResult | null {
    const [kind, key] = id.split(/:(.+)/) as ["part" | "faq", string];
    if (kind === "part") {
      const part = this.catalog.byArticleNo.get(key);
      return part ? { kind, id: key, score, part } : null;
    }
    const faq = this.catalog.faq.find((f) => f.id === key);
    return faq ? { kind, id: key, score, faq } : null;
  }
}
