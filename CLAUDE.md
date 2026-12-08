# Ersatzteil-Agent – Hinweise für Claude Code

## Projekt
Deutschsprachiger Agent für Ersatzteil-, Preis- und Lieferanfragen eines **fiktiven** Maschinenbau-Mittelständlers.
TypeScript (ESM, Node 22), OpenAI-kompatible Chat-Completions-API über das `openai`-SDK (eigene Agenten-Schleife, kein Framework).
Anbieter per `LLM_PROVIDER` in `.env`: `deepseek` (Standard, `deepseek-flash`) oder `openai` (`gpt-6-luna`).

## Befehle
- `npm run data` – fiktive Daten nach `data/` erzeugen (deterministisch)
- `npm test` – Offline-Tests (kein API-Key nötig), **nach jeder Änderung ausführen**
- `npm run typecheck` – muss fehlerfrei sein
- `npm run embed` – Embeddings für Katalog + FAQ neu berechnen (nach jeder Datenänderung)
- `npm run chat` – interaktiver Chat (braucht `DEEPSEEK_API_KEY` bzw. `OPENAI_API_KEY` in `.env`)
- `npm run eval -- --runs 3` – Eval-Suite gegen die echte API (**kostet Geld**, vorher fragen)

## Harte Regeln
1. **Die KI redet, der Code entscheidet.** Preise, Staffeln, Bestand, Lieferzeiten, Idempotenz: immer im Code (`src/tools.ts`), nie im Prompt.
2. Werkzeuge rufen kein LLM auf und antworten schnell. Zahlen/Beträge liefern sie zusätzlich ausgeschrieben (`zum_vorlesen`).
3. Jede Prompt- oder Werkzeugänderung = neue Version + Eval-Lauf. **Eine Änderung pro Version.** Ergebnis im README eintragen.
4. Jeder echte Fehlerfall wird ein neuer Fall in `evals/cases.json`.
5. Secrets nur in `.env` (nie committen, nie in den Chat). Daten bleiben fiktiv.
6. Geldbeträge nie mit `* 0.01` runden (Float-Artefakte) – siehe `scripts/generate-data.ts`.
7. Vor neuen APIs/Modellnamen die aktuelle Doku bzw. die SDK-Typen prüfen.

## Struktur
- `src/agent.ts` Agenten-Schleife + Systemprompt · `src/tools.ts` Werkzeuge · `src/search/` BM25, Embeddings, Hybrid/RRF
- `evals/` Fälle, Prüfungen (Code, kein LLM-Judge), Runner · `test/` Offline-Tests · `db/schema.sql` Supabase-Ausbau
