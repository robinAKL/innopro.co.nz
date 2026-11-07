-- INNOPRO knowledge base — PostgreSQL 16 (Azure Database for PostgreSQL Flexible Server) DDL sketch.
-- Requires server parameter azure.extensions to allow: VECTOR, PG_TRGM, PGCRYPTO.
-- Embedding size 1536 = text-embedding-3-small. Change in one place if the model changes.
-- Status: design sketch for T-04; not yet executed against a server.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS kb;
SET search_path = kb, public;

-- 1. Source layer -------------------------------------------------------------------------------
CREATE TABLE documents (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title         text        NOT NULL,
    kind          text        NOT NULL CHECK (kind IN ('case','proposal','meeting_notes','contract','sop',
                                                       'research','email','spreadsheet','other')),
    project_ref   text,
    visibility    text        NOT NULL DEFAULT 'internal' CHECK (visibility IN ('internal','confidential','public')),
    created_by    text        NOT NULL,              -- Entra object id
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE document_versions (
    document_id   uuid        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    version       int         NOT NULL,
    blob_path     text        NOT NULL,              -- private container, never public URL
    sha256        char(64)    NOT NULL,
    mime_type     text        NOT NULL,
    page_count    int,
    parse_status  text        NOT NULL DEFAULT 'pending' CHECK (parse_status IN ('pending','parsed','failed')),
    uploaded_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (document_id, version),
    UNIQUE (sha256)
);

-- 2. Evidence layer -----------------------------------------------------------------------------
CREATE TABLE chunks (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id   uuid    NOT NULL,
    version       int     NOT NULL,
    ordinal       int     NOT NULL,
    locator       text    NOT NULL,                  -- 'p4 §3.2' / 'L13-L19' / 'Sheet1!A1:F40'
    content       text    NOT NULL,
    token_count   int,
    tsv           tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
    embedding     vector(1536),
    FOREIGN KEY (document_id, version) REFERENCES document_versions(document_id, version) ON DELETE CASCADE,
    UNIQUE (document_id, version, ordinal)
);
CREATE INDEX chunks_tsv_idx       ON chunks USING gin (tsv);
CREATE INDEX chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);

-- 3. Knowledge unit layer -----------------------------------------------------------------------
CREATE TABLE knowledge_units (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type          text   NOT NULL CHECK (type IN ('fact','decision','constraint','rule','insight','lesson',
                                                  'risk','assumption','open_question','pattern')),
    statement     text   NOT NULL,
    language      text   NOT NULL DEFAULT 'en',
    attributes    jsonb  NOT NULL,                   -- validated by schemas/knowledge_models.py
    confidence    real   NOT NULL CHECK (confidence BETWEEN 0 AND 1),
    origin        text   NOT NULL CHECK (origin IN ('extracted','synthesised','manual')),
    status        text   NOT NULL DEFAULT 'candidate'
                         CHECK (status IN ('candidate','reviewed','published','deprecated','rejected')),
    project_ref   text,
    client_ref    text,
    industry      text,
    process       text,
    visibility    text   NOT NULL DEFAULT 'internal',
    as_of         date,
    valid_from    date,
    valid_to      date,
    tags          text[] NOT NULL DEFAULT '{}',
    extracted_by  text,                              -- e.g. 'gpt-4.1-mini@kx-v1'
    reviewed_by   text,
    reviewed_at   timestamptz,
    embedding     vector(1536),
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    CHECK (status NOT IN ('reviewed','published','rejected') OR reviewed_by IS NOT NULL),
    CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);
CREATE INDEX ku_type_status_idx ON knowledge_units (type, status);
CREATE INDEX ku_attr_idx        ON knowledge_units USING gin (attributes jsonb_path_ops);
CREATE INDEX ku_embedding_idx   ON knowledge_units USING hnsw (embedding vector_cosine_ops);
CREATE INDEX ku_statement_trgm  ON knowledge_units USING gin (statement gin_trgm_ops);

CREATE TABLE unit_citations (
    unit_id       uuid NOT NULL REFERENCES knowledge_units(id) ON DELETE CASCADE,
    document_id   uuid NOT NULL,
    version       int  NOT NULL,
    chunk_id      uuid REFERENCES chunks(id) ON DELETE SET NULL,
    locator       text NOT NULL,
    quote         text NOT NULL,
    FOREIGN KEY (document_id, version) REFERENCES document_versions(document_id, version)
);
CREATE INDEX unit_citations_unit_idx ON unit_citations (unit_id);

-- 4. Ontology / graph layer ---------------------------------------------------------------------
CREATE TABLE entities (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type            text NOT NULL,                   -- schemas/ontology.py ENTITY_TYPES
    name            text NOT NULL,
    normalized_name text NOT NULL,
    aliases         text[] NOT NULL DEFAULT '{}',
    attributes      jsonb  NOT NULL DEFAULT '{}',
    visibility      text   NOT NULL DEFAULT 'internal',
    embedding       vector(1536),
    merged_into     uuid REFERENCES entities(id),
    UNIQUE (type, normalized_name)
);
CREATE INDEX entities_name_trgm ON entities USING gin (normalized_name gin_trgm_ops);

CREATE TABLE unit_entities (
    unit_id   uuid NOT NULL REFERENCES knowledge_units(id) ON DELETE CASCADE,
    entity_id uuid NOT NULL REFERENCES entities(id),
    role      text,
    PRIMARY KEY (unit_id, entity_id)
);

-- Edges connect entity<->entity and unit<->unit/entity. Each edge carries provenance.
CREATE TABLE edges (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    src_kind    text NOT NULL CHECK (src_kind IN ('entity','unit')),
    src_id      uuid NOT NULL,
    relation    text NOT NULL,                       -- schemas/ontology.py RELATION_TYPES / UNIT_RELATIONS
    dst_kind    text NOT NULL CHECK (dst_kind IN ('entity','unit')),
    dst_id      uuid NOT NULL,
    evidence_unit_id uuid REFERENCES knowledge_units(id),
    confidence  real NOT NULL DEFAULT 1.0,
    status      text NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate','published','rejected')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (src_kind, src_id, relation, dst_kind, dst_id)
);
CREATE INDEX edges_src_idx ON edges (src_kind, src_id, relation);
CREATE INDEX edges_dst_idx ON edges (dst_kind, dst_id, relation);

-- 5. Review / audit ------------------------------------------------------------------------------
CREATE TABLE review_events (
    id          bigserial PRIMARY KEY,
    target_kind text NOT NULL CHECK (target_kind IN ('unit','entity','edge','document')),
    target_id   uuid NOT NULL,
    action      text NOT NULL CHECK (action IN ('create','edit','approve','publish','reject','deprecate',
                                                'merge','split','resolve_conflict')),
    actor       text NOT NULL,                       -- Entra object id or 'system:<job>'
    at          timestamptz NOT NULL DEFAULT now(),
    before      jsonb,
    after       jsonb,
    note        text
);
CREATE INDEX review_events_target_idx ON review_events (target_kind, target_id, at);

-- Contradiction / conflict queue produced by synthesis jobs.
CREATE TABLE conflicts (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_a      uuid NOT NULL REFERENCES knowledge_units(id),
    unit_b      uuid NOT NULL REFERENCES knowledge_units(id),
    kind        text NOT NULL CHECK (kind IN ('fact_value','rule_outcome','decision_reversal','stale')),
    detector    text NOT NULL,                       -- 'rule:fact_spo' / 'llm-judge@v1'
    status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
    resolution  text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    CHECK (unit_a <> unit_b)
);

-- Example: hybrid retrieval for "ask with citations" (vector + keyword, published only).
-- WITH q AS (SELECT $1::vector AS v, plainto_tsquery('simple', $2) AS t)
-- SELECT c.id, c.locator, c.content,
--        0.7 * (1 - (c.embedding <=> q.v)) + 0.3 * ts_rank(c.tsv, q.t) AS score
-- FROM chunks c, q
-- ORDER BY score DESC LIMIT 12;

-- Example: graph expansion — projects that addressed the same problem as a given project.
-- SELECT p2.name FROM edges e1
-- JOIN edges e2 ON e2.dst_id = e1.dst_id AND e2.relation = 'addresses' AND e2.src_id <> e1.src_id
-- JOIN entities p2 ON p2.id = e2.src_id
-- WHERE e1.src_id = $project_id AND e1.relation = 'addresses' AND e1.status = 'published';
