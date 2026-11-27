import { existsSync, readFileSync } from "node:fs";

export interface PriceTier {
  /** Ab dieser Stückzahl gilt der Stückpreis. */
  minQty: number;
  unitPrice: number;
}

export interface Part {
  articleNo: string;
  name: string;
  description: string;
  machines: string[];
  priceTiers: PriceTier[];
  stock: number;
  leadTimeDays: number;
}

export interface FaqEntry {
  id: string;
  question: string;
  answer: string;
}

export interface Catalog {
  parts: Part[];
  faq: FaqEntry[];
  byArticleNo: Map<string, Part>;
}

export function loadCatalog(dir = "data"): Catalog {
  const partsFile = `${dir}/parts.json`;
  if (!existsSync(partsFile)) {
    throw new Error(`${partsFile} fehlt – zuerst "npm run data" ausführen.`);
  }
  const parts = JSON.parse(readFileSync(partsFile, "utf8")) as Part[];
  const faq = JSON.parse(readFileSync(`${dir}/faq.json`, "utf8")) as FaqEntry[];
  return { parts, faq, byArticleNo: new Map(parts.map((p) => [p.articleNo, p])) };
}
