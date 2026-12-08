# Architektur

```
Kunde ──Text (später Stimme)──▶ Agent (DeepSeek/OpenAI, eigene Schleife)
                                   │  Tool Calling (strict JSON-Schemas)
             ┌─────────────────────┼──────────────────────┬────────────────────┐
             ▼                     ▼                      ▼                    ▼
       search_parts            get_price             get_delivery        create_callback
   Hybrid: BM25 + Vektor   Staffelpreis aus Tabelle  Bestand/Lieferzeit  idempotent (1 pro Gespräch)
   (RRF), Artikelnr. exakt   + Betrag in Worten       + Satz in Worten
             │
   Katalog + FAQ (JSON, später Supabase/pgvector – db/schema.sql)
   Embeddings: OpenAI text-embedding-3-small (256 Dim.) oder lokal über Ollama – ohne Zugang nur BM25
```

## Entscheidungen

| Entscheidung | Warum | Alternative / Trade-off |
|---|---|---|
| **Fakten nur aus Werkzeugen** | Sprachmodelle rechnen Staffeln und Summen nicht verlässlich. Der Code ist prüfbar und deterministisch. | Mehr Werkzeugaufrufe (Latenz) |
| **Beträge zusätzlich in Worten** (`zum_vorlesen`) | Für die Voice-Ausbaustufe: Das Modell soll „vier Euro zwanzig“ nicht selbst umformen | Etwas mehr Tokens |
| **Hybrid Search (BM25 + Vektor, RRF)** | Volltext findet „A-1042“ und Fachbegriffe, Vektoren finden Bedeutung. Beispiel: BM25 setzt bei „dicke Acrylplatten“ den Halter A-1077 vorne, weil dort „nicht geeignet für dicke Platten“ steht. Volltext versteht keine Verneinung. | Ohne Embedding-Zugang nur BM25, das Modell liest die Beschreibungen trotzdem |
| **Kein Reranker** | Bei ~260 Artikeln reichen BM25 + Vektor. Ein Reranker kostet Latenz (für Voice kritisch). | Bei großem Katalog nachrüsten und mit Evals messen |
| **Eigene Agenten-Schleife statt Framework** | Volle Kontrolle, leicht testbar (Fake-Modell in `test/`), keine Abhängigkeit | Mehr eigener Code |
| **Idempotenter Rückruf** | „Sind Sie noch dran?“ darf kein zweites Ticket erzeugen. In der DB: `unique(conversation_id)` | – |
| **Prüfungen per Code statt LLM-Judge** | Pflichtregeln (Preis belegt? kein zweites Ticket?) sind eindeutig prüfbar. LLM-Judges übersehen gerade solche Fehler. | Für weiche Kriterien (Ton) später ein Judge aus anderer Modellfamilie, an Menschen kalibriert |
| **Anbieterunabhängige Chat-Completions-API** | DeepSeek, OpenAI oder jeder kompatible Endpunkt, per `.env` wählbar. Die Werkzeuge bleiben gleich | Anbieterspezifische Extras (z. B. Responses API) bewusst nicht genutzt |
| **Datenschutz** | Demo mit fiktiven Daten über DeepSeek. Für echte Kundendaten EU-Hosting oder ein lokales Modell (z. B. über Ollama/vLLM) | Wechsel per Konfiguration |
| **Kleines Modell (`deepseek-flash` / `gpt-6-luna`)** | Die Werkzeuge erledigen die schwere Arbeit, das Modell muss nur verstehen und formulieren. Günstig und schnell | Per Eval gegen ein größeres Modell vergleichen |
| **Embeddings vorab berechnet** (`data/embeddings.json`) | Nur die Suchanfrage wird live eingebettet. Läuft auch serverless (Vercel) | Nach jeder Datenänderung `npm run embed` |

## Nächste Ausbaustufen
1. Supabase anbinden (`db/schema.sql`), Embeddings in pgvector.
2. Voice: ElevenLabs- oder LiveKit-Agent ruft dieselben Werkzeuge über eine HTTP-API auf. Pre-Call-Webhook mit Öffnungsstatus.
3. Tracing (z. B. Langfuse), Kosten je Gespräch, Canary-Rollout neuer Prompt-Versionen.
