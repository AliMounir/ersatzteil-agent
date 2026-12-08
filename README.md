# Ersatzteil-Agent

**Ein deutschsprachiger KI-Agent, der Ersatzteilanfragen für einen Maschinenbau-Mittelständler beantwortet: Teile finden, Staffelpreise nennen, Lieferzeiten prüfen, Rückrufe anlegen.**
Grundregel: **Die KI redet, der Code entscheidet.** Kein Preis und keine Lieferzeit stammt vom Sprachmodell. Die Qualität wird mit einer **Eval-Suite mit Bestehensquoten** gemessen.

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Node 22](https://img.shields.io/badge/Node.js_22-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![LLM](https://img.shields.io/badge/LLM-DeepSeek_%7C_OpenAI-412991?style=flat-square)
![Tests](https://img.shields.io/badge/Tests-12%2F12_gr%C3%BCn-16a34a?style=flat-square)
![Daten](https://img.shields.io/badge/Daten-fiktiv-64748b?style=flat-square)

<!-- DEMO: Gesprächsbeispiel / GIF nach dem ersten Live-Lauf einfügen -->

## Was der Agent kann

- **Teile finden**, per Artikelnummer, Beschreibung oder Maschine, mit **Hybrid-Suche** (BM25-Volltext + Embeddings, fusioniert per Reciprocal Rank Fusion)
- **Staffelpreise** exakt aus der Preistabelle, inklusive Gesamtpreis und Hinweis auf die nächste Staffel
- **Lieferzeit und Lagerbestand** prüfen
- **Service-Fragen** aus der FAQ beantworten (Versand, Rückgabe, Servicezeiten …)
- **Rückruf anlegen**, idempotent: höchstens einer pro Gespräch
- **Voice-tauglich:** Beträge und Mengen liefert der Code ausgeschrieben („vier Euro zwanzig“), Antworten haben höchstens drei Sätze

## Architektur

```mermaid
flowchart LR
    K([Kunde]) -->|Frage| A[Agent-Schleife<br/>DeepSeek / OpenAI]
    A -->|tool_calls| T{Werkzeuge<br/>deterministischer Code}
    T --> S[search_parts<br/>BM25 + Vektor → RRF]
    T --> P[get_price<br/>Staffelpreis-Tabelle]
    T --> D[get_delivery<br/>Bestand & Lieferzeit]
    T --> R[create_callback<br/>idempotent]
    S & P & D --> DB[(Katalog + FAQ<br/>JSON · später Postgres/pgvector)]
    T -->|Werkzeug-Ergebnis| A
    A -->|Antwort| K
```

| Baustein | Umsetzung |
|---|---|
| Agent | Eigene Schleife über eine **OpenAI-kompatible Chat-Completions-API** (kein Framework). Der Anbieter wird per `.env` gewählt: **DeepSeek** (Standard) oder **OpenAI**, mit derselben Schnittstelle |
| Modell | `deepseek-chat` bzw. `gpt-6-luna`: klein, schnell und günstig. Die Werkzeuge erledigen die schwere Arbeit |
| Suche | BM25 (eigene Implementierung), optional ergänzt um Embeddings (OpenAI `text-embedding-3-small` oder lokal über Ollama) → RRF. Ohne Embeddings läuft reines BM25 |
| Qualität | 20 Eval-Fälle × N Läufe, **Pflichtregeln per Code geprüft** + 12 Offline-Tests mit Fake-Modell |
| Ausbau | [`db/schema.sql`](db/schema.sql): Postgres/Supabase mit pgvector, deutschem Volltext und RRF in SQL |

Details und Begründungen: [docs/architektur.md](docs/architektur.md)

## Designentscheidungen

- **Preise nur aus der Tabelle, nie vom Modell.** Staffeln und Summen rechnet ein Sprachmodell nicht verlässlich. Code ist prüfbar, und eine Preisänderung ist eine Datenänderung statt einer Prompt-Änderung.
- **Hybrid statt nur Vektor.** Artikelnummern wie „A-1042“ findet nur der Volltext. Volltext versteht dafür keine Verneinung: Bei „Halter für dicke Acrylplatten“ setzt BM25 den falschen Halter vorne, weil in dessen Beschreibung „nicht geeignet für dicke Platten“ steht. Vektoren und das Modell, das die Beschreibungen liest, gleichen das aus. Ein Eval-Fall prüft genau das.
- **Eigene Agenten-Schleife statt Framework.** Unter 100 Zeilen, vollständig nachvollziehbar und mit einem Fake-Modell ohne API-Key testbar.
- **Code-Prüfungen statt LLM-Richter.** Pflichtregeln sind eindeutig prüfbar. Die wichtigste: **Jede Euro-Angabe in einer Antwort muss aus einem Werkzeugergebnis stammen.** Das ist eine automatische Halluzinationsprüfung für Preise.
- **Anbieterunabhängig.** Das Sprachmodell ist austauschbar (DeepSeek, OpenAI, jeder OpenAI-kompatible Endpunkt). Die Demo läuft mit fiktiven Daten über DeepSeek. **Für echte Kundendaten** wäre ein EU-gehosteter Anbieter oder ein lokales Modell Pflicht (DSGVO). Der Wechsel ist eine Zeile in der `.env`.
- **Kein Reranker.** Bei ~260 Artikeln bringt er wenig und kostet Latenz. Das ist für einen späteren Telefonagenten entscheidend.

## Messwerte

`npm run eval -- --runs 3`: 20 Fälle (Staffelpreise, unbekannte Artikel, Semantik, FAQ, Mehrturn, Prompt-Injection, doppelter Rückruf, Off-Topic), je 3 Läufe.

| Version | Änderung | Bestanden | Harte Verstöße | Median-Latenz | Kosten (60 Läufe) |
|---|---|---|---|---|---|
| v1 | Ausgangsversion, `deepseek-chat`, reine BM25-Suche | _folgt_ | _folgt_ | _folgt_ | _folgt_ |

## Starten

```bash
npm install
npm test                    # 12 Offline-Tests, kein API-Key nötig
cp .env.example .env        # DEEPSEEK_API_KEY eintragen (oder LLM_PROVIDER=openai + OPENAI_API_KEY)
npm run embed               # optional: Vektoren für die Hybrid-Suche (OpenAI oder Ollama)
npm run chat                # Chat im Terminal
npm run eval -- --runs 3    # Eval-Suite gegen die echte API
```

## Projektstruktur

```
src/
  agent.ts          Agenten-Schleife + Systemprompt
  tools.ts          die 4 Werkzeuge (Definition, Validierung, Ausführung)
  search/           BM25 · Embeddings · Hybrid/RRF
  text.ts           Normalisierung, Zahlen → deutsche Wörter
evals/              Fälle (JSON), Prüfungen (Code), Runner
test/               Offline-Tests inkl. Agenten-Schleife mit Fake-Modell
scripts/            fiktive Daten erzeugen, Embeddings berechnen
db/schema.sql       Ausbaustufe Postgres/pgvector
```

## Nächste Schritte

1. **Web-Oberfläche** (Next.js) und Deployment auf Vercel
2. **Postgres/Supabase** statt JSON, Rechte je Händler über Row-Level-Security
3. **Voice:** dieselben Werkzeuge per Telefon-Agent, mit Pre-Call-Webhook und Tests im Ton
4. **Tracing und Kosten je Gespräch**, neue Prompt-Versionen zuerst auf einem kleinen Teil der Anfragen

---

<sub>Entwickelt mit agentischem Coding (Claude Code). Firma, Maschinen und Artikel sind frei erfunden.</sub>
