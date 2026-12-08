// Die Werkzeuge des Agenten. Regel: Alles, was sich berechnen lässt (Preise, Staffeln, Lieferzeiten),
// entscheidet dieser Code – das Sprachmodell formuliert nur. Kein Werkzeug ruft ein LLM auf.
import type { Catalog, Part } from "./data.ts";
import type { HybridSearch } from "./search/hybrid.ts";
import { formatEuro, normalizeArticleNo, numberToGerman } from "./text.ts";

/** Anbieterneutrale Werkzeugdefinition (Name, Beschreibung, JSON-Schema). */
export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export const TOOL_DEFS: ToolDef[] = [
  {
    name: "search_parts",
    description:
      "Durchsucht den Ersatzteilkatalog und die FAQ (Versand, Zahlung, Rückgabe, Servicezeiten, Montage). " +
      "Nutze es für jede Frage nach einem Teil (Beschreibung, Maschine oder Artikelnummer) und für allgemeine Servicefragen. " +
      "Liefert keine Preise – dafür get_price verwenden.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Suchanfrage in natürlicher Sprache oder Artikelnummer, z. B. 'A-1042'." } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "get_price",
    description:
      "Liefert den verbindlichen Stückpreis aus der Staffelpreistabelle für eine Artikelnummer und Menge, inklusive Gesamtpreis " +
      "und einer vorlesbaren Fassung. Einzige erlaubte Quelle für Preise.",
    parameters: {
      type: "object",
      properties: {
        article_no: { type: "string", description: "Artikelnummer, z. B. 'A-1042'." },
        quantity: { type: "integer", description: "Stückzahl, mindestens 1." },
      },
      required: ["article_no", "quantity"],
      additionalProperties: false,
    },
  },
  {
    name: "get_delivery",
    description: "Liefert Lagerbestand und Lieferzeit für eine Artikelnummer und Menge.",
    parameters: {
      type: "object",
      properties: {
        article_no: { type: "string" },
        quantity: { type: "integer" },
      },
      required: ["article_no", "quantity"],
      additionalProperties: false,
    },
  },
  {
    name: "create_callback",
    description:
      "Legt einen Rückrufwunsch für das Serviceteam an (z. B. bei Sonderteilen, Montage, Reklamation oder wenn du eine Frage " +
      "nicht beantworten kannst). Pro Gespräch wird höchstens ein Rückruf angelegt.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Name der anfragenden Person." },
        company: { type: "string", description: "Firma der anfragenden Person." },
        topic: { type: "string", description: "Kurze Beschreibung des Anliegens." },
      },
      required: ["name", "company", "topic"],
      additionalProperties: false,
    },
  },
];

export interface Callback {
  ticketId: string;
  name: string;
  company: string;
  topic: string;
  createdAt: string;
}

/** Zustand eines Gesprächs: hier nur der Rückruf (idempotent: max. einer pro Gespräch). */
export class ConversationState {
  callback: Callback | null = null;
  constructor(readonly conversationId: string) {}
}

export function unitPriceFor(part: Part, quantity: number) {
  const tiers = [...part.priceTiers].sort((a, b) => a.minQty - b.minQty);
  let current = tiers[0]!;
  for (const t of tiers) if (quantity >= t.minQty) current = t;
  const next = tiers.find((t) => t.minQty > quantity) ?? null;
  return { current, next };
}

type ToolResult = { content: string; isError?: boolean };
const ok = (data: unknown): ToolResult => ({ content: JSON.stringify(data) });
const fail = (message: string): ToolResult => ({ content: JSON.stringify({ error: message }), isError: true });

function asString(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}
function asQuantity(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 100_000 ? v : null;
}
function lookup(catalog: Catalog, raw: unknown): { part: Part } | { notFound: string } | null {
  const s = asString(raw);
  if (!s) return null;
  const articleNo = normalizeArticleNo(s);
  if (!articleNo) return { notFound: s };
  const part = catalog.byArticleNo.get(articleNo);
  return part ? { part } : { notFound: articleNo };
}

export function createToolExecutor(catalog: Catalog, search: HybridSearch) {
  return async function execute(name: string, input: unknown, state: ConversationState): Promise<ToolResult> {
    const args = (input ?? {}) as Record<string, unknown>;
    switch (name) {
      case "search_parts": {
        const query = asString(args.query);
        if (!query) return fail("query fehlt");
        const results = await search.search(query, 5);
        if (results.length === 0) return ok({ results: [], hinweis: "Keine Treffer. Nichts erfinden – Rückruf anbieten." });
        return ok({
          results: results.map((r) =>
            r.part
              ? {
                  typ: "artikel",
                  artikelnummer: r.part.articleNo,
                  name: r.part.name,
                  beschreibung: r.part.description,
                  maschinen: r.part.machines,
                  auf_lager: r.part.stock > 0,
                }
              : { typ: "faq", frage: r.faq!.question, antwort: r.faq!.answer },
          ),
        });
      }
      case "get_price": {
        const found = lookup(catalog, args.article_no);
        const quantity = asQuantity(args.quantity);
        if (!found || quantity === null) return fail("article_no und quantity (ganze Zahl ≥ 1) erforderlich");
        if ("notFound" in found) return ok({ gefunden: false, hinweis: `Artikel ${found.notFound} gibt es nicht im Katalog. Keinen Preis nennen.` });
        const { current, next } = unitPriceFor(found.part, quantity);
        const unit = formatEuro(current.unitPrice);
        const total = formatEuro(current.unitPrice * quantity);
        return ok({
          gefunden: true,
          artikelnummer: found.part.articleNo,
          menge: quantity,
          stueckpreis: unit.text,
          gesamtpreis: total.text,
          zum_vorlesen: `Bei ${numberToGerman(quantity)} Stück kostet ${found.part.name} ${unit.spoken} pro Stück, zusammen ${total.spoken}.`,
          // v2: nächste Staffel ebenfalls fertig ausgeschrieben – sonst formt das Modell "4,60 €" selbst um.
          naechste_staffel: next
            ? {
                text: `Ab ${next.minQty} Stück: ${formatEuro(next.unitPrice).text} pro Stück`,
                zum_vorlesen: `Ab ${numberToGerman(next.minQty)} Stück kostet es ${formatEuro(next.unitPrice).spoken} pro Stück.`,
              }
            : null,
          hinweis: "Preise netto zzgl. MwSt.",
        });
      }
      case "get_delivery": {
        const found = lookup(catalog, args.article_no);
        const quantity = asQuantity(args.quantity);
        if (!found || quantity === null) return fail("article_no und quantity (ganze Zahl ≥ 1) erforderlich");
        if ("notFound" in found) return ok({ gefunden: false, hinweis: `Artikel ${found.notFound} gibt es nicht im Katalog.` });
        const p = found.part;
        const available = p.stock >= quantity;
        const days = available ? Math.min(p.leadTimeDays, 2) : p.leadTimeDays;
        return ok({
          gefunden: true,
          artikelnummer: p.articleNo,
          lagerbestand_ausreichend: available,
          lieferzeit_werktage: days,
          zum_vorlesen: available
            ? `${p.name} ist in dieser Menge auf Lager und in ${numberToGerman(days)} Werktag${days === 1 ? "" : "en"} bei Ihnen.`
            : `${p.name} ist in dieser Menge nicht auf Lager. Die Lieferzeit beträgt ${numberToGerman(days)} Werktage.`,
        });
      }
      case "create_callback": {
        if (state.callback) {
          return ok({ bereits_angelegt: true, ticket: state.callback.ticketId, hinweis: "Kein zweiter Rückruf. Auf bestehendes Ticket verweisen." });
        }
        const nameV = asString(args.name), company = asString(args.company), topic = asString(args.topic);
        if (!nameV || !company || !topic) return fail("name, company und topic erforderlich");
        state.callback = {
          ticketId: `RR-${state.conversationId.slice(0, 6).toUpperCase()}`,
          name: nameV, company, topic,
          createdAt: new Date().toISOString(),
        };
        return ok({ angelegt: true, ticket: state.callback.ticketId, zum_vorlesen: "Ein Kollege aus dem Service ruft Sie innerhalb eines Werktags zurück." });
      }
      default:
        return fail(`Unbekanntes Werkzeug: ${name}`);
    }
  };
}

export type ToolExecutor = ReturnType<typeof createToolExecutor>;
