// Baut Katalog, Suche und Werkzeuge einmal zusammen – genutzt von Chat, Evals und Tests.
import { loadCatalog } from "./data.ts";
import { embed, loadVectorStore } from "./search/embeddings.ts";
import { HybridSearch } from "./search/hybrid.ts";
import { createToolExecutor } from "./tools.ts";

/** useVectors: false → reine BM25-Suche ohne Netzwerk (für Tests und Offline-Übungen). */
export function buildRuntime(dataDir = "data", { useVectors = true }: { useVectors?: boolean } = {}) {
  const catalog = loadCatalog(dataDir);
  const vectors = useVectors ? loadVectorStore(`${dataDir}/embeddings.json`) : null;
  const embedQuery = useVectors ? async (text: string) => (await embed([text]))[0]! : null;
  const search = new HybridSearch(catalog, vectors, embedQuery);
  const executeTool = createToolExecutor(catalog, search);
  return { catalog, search, executeTool };
}
