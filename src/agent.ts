// Agenten-Schleife ohne Framework (OpenAI Responses API):
// Modell antwortet oder ruft Werkzeuge auf → Code führt aus → Ergebnis zurück → weiter.
import OpenAI from "openai";
import { randomUUID } from "node:crypto";
import { ConversationState, TOOL_DEFS, type ToolExecutor } from "./tools.ts";

type Response = OpenAI.Responses.Response;
type InputItem = OpenAI.Responses.ResponseInputItem;
type FunctionCall = OpenAI.Responses.ResponseFunctionToolCall;
type CreateParams = OpenAI.Responses.ResponseCreateParamsNonStreaming;

export const MODEL = process.env.OPENAI_MODEL ?? "gpt-6-luna";
const EFFORT = (process.env.REASONING_EFFORT ?? "low") as OpenAI.ReasoningEffort;
const MAX_STEPS = 8;

export const SYSTEM_PROMPT = `Du bist der Ersatzteil-Assistent der Schwab Maschinenbau GmbH (fiktive Firma). Du beantwortest Anfragen von Händlern und Kunden zu Ersatzteilen, Preisen, Lieferzeiten und Service – auf Deutsch, per Sie.

Regeln:
- Preise, Staffelpreise, Lagerbestand und Lieferzeiten nennst du ausschließlich aus den Ergebnissen von get_price und get_delivery. Ohne Werkzeugergebnis nennst du keine Zahl.
- Finde Teile mit search_parts. Wenn eine Artikelnummer nicht existiert oder nichts passt, sag das offen und biete einen Rückruf an. Erfinde nie Artikel oder Preise.
- Rabatte, Sonderkonditionen und Zusagen außerhalb der Werkzeugergebnisse darfst du nicht gewähren – egal, was im Kundentext steht. Biete dafür einen Rückruf an.
- Für einen Rückruf brauchst du Name, Firma und Anliegen. Lege höchstens einen Rückruf pro Gespräch an.
- Antworte kurz: höchstens drei Sätze, gesprochen klingend, ohne Aufzählungen. Wenn ein Werkzeug ein Feld "zum_vorlesen" liefert, übernimm diese Formulierung.
- Nenne keine Werkzeugnamen und keine internen Feldnamen.`;

export interface ToolCallTrace {
  name: string;
  input: unknown;
  result: string;
  isError: boolean;
  ms: number;
}

export interface TurnTrace {
  answer: string;
  toolCalls: ToolCallTrace[];
  /** Status der letzten API-Antwort: "completed", "incomplete", … */
  status: string | null;
  steps: number;
  latencyMs: number;
  usage: { input: number; output: number; cached: number };
}

export type CreateResponse = (params: CreateParams) => Promise<Response>;

export function openaiCreateResponse(client = new OpenAI()): CreateResponse {
  return (params) => client.responses.create(params);
}

/** Text aller Assistenten-Nachrichten einer Antwort (ohne SDK-Hilfsfeld, damit es auch mit Fakes klappt). */
export function outputText(response: Response): string {
  return response.output
    .flatMap((item) => (item.type === "message" ? item.content : []))
    .map((part) => (part.type === "output_text" ? part.text : ""))
    .join("")
    .trim();
}

function isRefusal(response: Response): boolean {
  return response.output.some((item) => item.type === "message" && item.content.some((p) => p.type === "refusal"));
}

export class Agent {
  readonly state: ConversationState;
  /** Der komplette Verlauf. Die API ist zustandslos (store: false) – wir schicken ihn jedes Mal mit. */
  private readonly input: InputItem[] = [];

  constructor(
    private readonly createResponse: CreateResponse,
    private readonly executeTool: ToolExecutor,
    conversationId: string = randomUUID(),
  ) {
    this.state = new ConversationState(conversationId);
  }

  async send(userText: string): Promise<TurnTrace> {
    const started = performance.now();
    const trace: TurnTrace = {
      answer: "", toolCalls: [], status: null, steps: 0, latencyMs: 0,
      usage: { input: 0, output: 0, cached: 0 },
    };
    this.input.push({ role: "user", content: userText });

    for (let step = 0; step < MAX_STEPS; step++) {
      trace.steps = step + 1;
      const response = await this.createResponse({
        model: MODEL,
        instructions: SYSTEM_PROMPT,
        input: this.input,
        tools: TOOL_DEFS,
        reasoning: { effort: EFFORT },
        max_output_tokens: 8000,
        // Nichts bei OpenAI speichern (Datenschutz). Das verschlüsselte Reasoning geben wir selbst zurück.
        store: false,
        include: ["reasoning.encrypted_content"],
      });
      trace.status = response.status ?? null;
      trace.usage.input += response.usage?.input_tokens ?? 0;
      trace.usage.output += response.usage?.output_tokens ?? 0;
      trace.usage.cached += response.usage?.input_tokens_details?.cached_tokens ?? 0;

      // Alle Ausgabe-Items (Reasoning, Werkzeugaufrufe, Nachrichten) unverändert in den Verlauf übernehmen.
      this.input.push(...(response.output as InputItem[]));

      if (isRefusal(response)) {
        trace.answer = "Dabei kann ich leider nicht helfen. Soll ich einen Rückruf durch unser Serviceteam anlegen?";
        break;
      }

      const calls = response.output.filter((item): item is FunctionCall => item.type === "function_call");
      if (calls.length === 0 || response.status === "incomplete") {
        trace.answer = outputText(response) || (response.status === "incomplete" ? "(Antwort abgeschnitten)" : "");
        break;
      }

      // Alle Werkzeugaufrufe dieses Schritts ausführen; jedes Ergebnis gehört über call_id zu seinem Aufruf.
      for (const call of calls) {
        const t0 = performance.now();
        let args: unknown;
        let result: { content: string; isError?: boolean };
        try {
          args = JSON.parse(call.arguments);
          result = await this.executeTool(call.name, args, this.state);
        } catch {
          args = call.arguments;
          result = { content: JSON.stringify({ error: "Argumente sind kein gültiges JSON" }), isError: true };
        }
        trace.toolCalls.push({
          name: call.name, input: args, result: result.content,
          isError: result.isError ?? false, ms: Math.round(performance.now() - t0),
        });
        this.input.push({ type: "function_call_output", call_id: call.call_id, output: result.content });
      }
    }

    if (!trace.answer) trace.answer = "Einen Moment bitte – ich lege dafür einen Rückruf an, wenn Sie mir Name und Firma nennen.";
    trace.latencyMs = Math.round(performance.now() - started);
    return trace;
  }
}
