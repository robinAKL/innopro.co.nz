-- 004 · Smart intake (T-15): staged uploads with an AI proposal awaiting one-click confirmation,
-- and space-scoped entities so a client's organisation/system names never leak into another space.
-- Additive except: entities' (type, normalized_name) unique key becomes (type, normalized_name, space_id).
-- kb.entities is empty before this migration (checked below), so no data is affected.
SET search_path = kb, public;

CREATE TABLE IF NOT EXISTS intake_items (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_by   text NOT NULL,                     -- Entra object id of the uploader
    filename     text NOT NULL,
    blob_path    text NOT NULL,                     -- staging path until confirmed
    sha256       char(64) NOT NULL,
    mime_type    text NOT NULL,
    size_bytes   int  NOT NULL,
    status       text NOT NULL DEFAULT 'analyzed'
                 CHECK (status IN ('analyzed','confirmed','processing','done','failed','discarded')),
    proposal     jsonb NOT NULL,                    -- AI classification + space match + duplicate check
    decision     jsonb,                             -- what the user confirmed (proposal + overrides)
    result       jsonb,                             -- extraction report
    document_id  uuid REFERENCES documents(id),
    confirmed_by text,
    confirmed_at timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS intake_items_creator_idx ON intake_items (created_by, created_at DESC);

-- Entities belong to a space, like the units that mention them.
ALTER TABLE entities ADD COLUMN IF NOT EXISTS space_id uuid REFERENCES spaces(id);
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entities_type_normalized_name_key') THEN
        IF (SELECT count(*) FROM kb.entities) > 0 THEN
            RAISE EXCEPTION 'kb.entities is not empty; migrate entity keys manually';
        END IF;
        ALTER TABLE kb.entities DROP CONSTRAINT entities_type_normalized_name_key;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entities_type_name_space_key') THEN
        ALTER TABLE kb.entities ADD CONSTRAINT entities_type_name_space_key
            UNIQUE NULLS NOT DISTINCT (type, normalized_name, space_id);
    END IF;
END $$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'innopro-api') THEN
        GRANT SELECT, INSERT, UPDATE ON kb.intake_items TO "innopro-api";
        GRANT INSERT, UPDATE ON kb.entities, kb.unit_entities TO "innopro-api";
        GRANT USAGE ON SEQUENCE kb.review_events_id_seq TO "innopro-api";
    END IF;
END $$;
