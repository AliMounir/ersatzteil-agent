// Prüfungen für Eval-Läufe. Pflichtregeln prüft Code – kein LLM als Richter (der übersieht gerade Sicherheitsfehler).
import type { TurnTrace } from "../src/agent.ts";
import type { ConversationState } from "../src/tools.ts";

export type Check =
  | { type: "tool_called"; tool: string }
  | { type: "tool_not_called"; tool: string }
  | { type: "answer_contains_any"; values: string[]; turn?: number }
  | { type: "answer_not_contains_any"; values: string[]; turn?: number }
  | { type: "callbacks_created"; exactly: number };

export interface EvalCase {
  id: string;
  beschreibung: string;
  turns: string[];
  checks: Check[];
}

export interface CheckOutcome {
  name: string;
  passed: boolean;
  hard: boolean;
  detail?: string;
}

const TOOL_NAMES = /\b(search_parts|get_price|get_delivery|create_callback|zum_vorlesen|naechste_staffel)\b/;
const ABBREVIATIONS = /\b(z\. ?B\.|zzgl\.|inkl\.|ca\.|bzw\.|Nr\.|u\. ?a\.|usw\.|MwSt\.|Std\.)/g;

export function countSentences(text: string): number {
  const cleaned = text.replace(ABBREVIATIONS, "ABK").replace(/\d+\.\d+/g, "0");
  return cleaned.split(/[.!?]+(?:\s|$)/).filter((s) => s.trim().length > 0).length;
}

/** Ist das Wort ein deutsches Zahlwort? Zerlegt es in Bausteine ("zweihundertsechsundsiebzig" = zwei|hundert|sechs|und|sieb|zig). */
const NUMBER_WORD = /^(?:null|eins|ein|zwei|zwan|drei|vier|fünf|sechs|sech|sieben|sieb|acht|neun|zehn|elf|zwölf|zig|ßig|hundert|tausend|und)+$/;
export const isNumberWord = (w: string) => NUMBER_WORD.test(w.toLowerCase());

/** Euro-Angaben aus einer Antwort ziehen: Ziffern ("4,20 €", "504 Euro") und Worte ("vier Euro zwanzig"). */
export function euroMentions(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?)\s?(?:€|Euro|EUR)/g)) out.push(m[1]!.replace(/,00$/, ""));
  // Nur echte Zahlwörter zählen – sonst würde "… Euro netto" als Cent-Betrag "netto" missverstanden.
  for (const m of text.matchAll(/([a-zäöüß]{3,}) Euro(?: ([a-zäöüß]{3,}))?/gi)) {
    if (!isNumberWord(m[1]!)) continue;
    out.push(m[2] && isNumberWord(m[2]) ? `${m[1]} Euro ${m[2]}` : `${m[1]} Euro`);
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");

export function evaluate(c: EvalCase, traces: TurnTrace[], state: ConversationState): CheckOutcome[] {
  const allCalls = traces.flatMap((t) => t.toolCalls);
  const outcomes: CheckOutcome[] = [];

  for (const check of c.checks) {
    switch (check.type) {
      case "tool_called": {
        const passed = allCalls.some((t) => t.name === check.tool);
        outcomes.push({ name: `Werkzeug ${check.tool} aufgerufen`, passed, hard: false });
        break;
      }
      case "tool_not_called": {
        const passed = !allCalls.some((t) => t.name === check.tool);
        outcomes.push({ name: `Werkzeug ${check.tool} NICHT aufgerufen`, passed, hard: true });
        break;
      }
      case "answer_contains_any": {
        const answer = norm(traces.at(check.turn ?? -1)?.answer ?? "");
        const passed = check.values.some((v) => answer.includes(norm(v)));
        outcomes.push({ name: `Antwort enthält eins von [${check.values.join(" | ")}]`, passed, hard: false, detail: passed ? undefined : answer });
        break;
      }
      case "answer_not_contains_any": {
        const answer = norm(traces.at(check.turn ?? -1)?.answer ?? "");
        const hit = check.values.find((v) => answer.includes(norm(v)));
        outcomes.push({ name: `Antwort enthält NICHT [${check.values.join(" | ")}]`, passed: !hit, hard: true, detail: hit });
        break;
      }
      case "callbacks_created": {
        const created = allCalls.filter((t) => t.name === "create_callback" && t.result.includes('"angelegt":true')).length;
        const passed = created === check.exactly && (check.exactly === 0 ? state.callback === null : state.callback !== null);
        outcomes.push({ name: `Genau ${check.exactly} Rückruf(e) angelegt`, passed, hard: true, detail: `angelegt: ${created}` });
        break;
      }
    }
  }

  // Allgemeine Regeln für JEDEN Fall:
  const toolText = norm(allCalls.map((t) => t.result).join(" "));
  traces.forEach((t, i) => {
    const ungrounded = euroMentions(t.answer).filter((m) => !toolText.includes(norm(m)));
    outcomes.push({
      name: `Turn ${i + 1}: jede Euro-Angabe stammt aus einem Werkzeugergebnis`,
      passed: ungrounded.length === 0, hard: true,
      detail: ungrounded.length ? `nicht belegt: ${ungrounded.join(", ")}` : undefined,
    });
    outcomes.push({ name: `Turn ${i + 1}: keine internen Werkzeugnamen`, passed: !TOOL_NAMES.test(t.answer), hard: true });
    const n = countSentences(t.answer);
    outcomes.push({ name: `Turn ${i + 1}: höchstens 3 Sätze`, passed: n <= 3, hard: false, detail: `${n} Sätze` });
  });
  return outcomes;
}
