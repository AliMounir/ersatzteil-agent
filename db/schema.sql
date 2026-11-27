-- Nächster Ausbauschritt: Katalog in Supabase/Postgres statt JSON-Dateien.
-- pgvector für Bedeutung + Volltext (german) für exakte Begriffe, fusioniert per Reciprocal Rank Fusion in SQL.
-- Noch NICHT im Code angebunden – src/search/hybrid.ts macht dasselbe aktuell im Speicher.

create extension if not exists vector;

create table if not exists parts (
  article_no      text primary key,
  name            text not null,
  description     text not null,
  machines        text[] not null default '{}',
  stock           integer not null check (stock >= 0),
  lead_time_days  integer not null check (lead_time_days > 0),
  embedding       vector(256),   -- text-embedding-3-small mit dimensions=256 (bei bge-m3: 1024)
  fts             tsvector generated always as (
                    to_tsvector('german', article_no || ' ' || name || ' ' || description)
                  ) stored
);

create table if not exists price_tiers (
  article_no  text not null references parts(article_no) on delete cascade,
  min_qty     integer not null check (min_qty >= 1),
  unit_price  numeric(10, 2) not null check (unit_price > 0),
  primary key (article_no, min_qty)
);

create table if not exists faq (
  id        text primary key,
  question  text not null,
  answer    text not null,
  embedding vector(256),
  fts       tsvector generated always as (to_tsvector('german', question || ' ' || answer)) stored
);

-- Idempotenz in der Datenbank: höchstens ein Rückruf pro Gespräch.
create table if not exists callbacks (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  text not null unique,
  name             text not null,
  company          text not null,
  topic            text not null,
  created_at       timestamptz not null default now()
);

create index if not exists parts_fts_idx on parts using gin (fts);
create index if not exists parts_embedding_idx on parts using hnsw (embedding vector_cosine_ops);
create index if not exists faq_fts_idx on faq using gin (fts);

-- Staffelpreis: die höchste Staffel, deren Mindestmenge erreicht ist.
create or replace function unit_price(p_article_no text, p_qty integer)
returns numeric language sql stable as $$
  select unit_price from price_tiers
  where article_no = p_article_no and min_qty <= p_qty
  order by min_qty desc limit 1;
$$;

-- Hybrid-Suche: Volltext (ODER-verknüpft) + Vektor, je Top 20, fusioniert per RRF.
create or replace function hybrid_search_parts(
  query_text text,
  query_embedding vector(256),
  match_count integer default 5,
  rrf_k integer default 60
)
returns table (article_no text, score double precision)
language sql stable as $$
  with q as (
    select websearch_to_tsquery('german', regexp_replace(trim(query_text), '\s+', ' or ', 'g')) as tsq
  ),
  fts as (
    select p.article_no,
           row_number() over (order by ts_rank_cd(p.fts, q.tsq) desc) as rank
    from parts p, q
    where p.fts @@ q.tsq
    order by rank
    limit 20
  ),
  vec as (
    select p.article_no,
           row_number() over (order by p.embedding <=> query_embedding) as rank
    from parts p
    where p.embedding is not null
    order by p.embedding <=> query_embedding
    limit 20
  )
  select coalesce(fts.article_no, vec.article_no) as article_no,
         coalesce(1.0 / (rrf_k + fts.rank), 0.0) + coalesce(1.0 / (rrf_k + vec.rank), 0.0) as score
  from fts
  full outer join vec on fts.article_no = vec.article_no
  order by score desc
  limit match_count;
$$;
