-- 003 · Least-privilege grants for the API's managed identity (Entra principal "innopro-api").
-- The principal itself is created in the `postgres` database by tools/grant_api_identity.py
-- (pgaadauth_create_principal_with_oid). This migration only grants, and skips if the role is absent.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'innopro-api') THEN
        RAISE NOTICE 'role innopro-api not found; run tools/grant_api_identity.py first';
        RETURN;
    END IF;
    EXECUTE 'GRANT CONNECT ON DATABASE ' || quote_ident(current_database()) || ' TO "innopro-api"';
    GRANT USAGE ON SCHEMA kb TO "innopro-api";
    -- read everything in the knowledge schema
    GRANT SELECT ON ALL TABLES IN SCHEMA kb TO "innopro-api";
    -- write only what the ingestion pipeline and review flow need (no DROP/TRUNCATE, no schema changes)
    GRANT INSERT, UPDATE ON kb.spaces, kb.documents, kb.document_versions, kb.chunks, kb.knowledge_units,
                           kb.unit_citations, kb.unit_facets, kb.document_facets, kb.review_events
          TO "innopro-api";
    GRANT DELETE ON kb.chunks, kb.unit_facets, kb.document_facets TO "innopro-api";   -- re-processing only
    GRANT EXECUTE ON FUNCTION kb.searchable_spaces(uuid, boolean) TO "innopro-api";
END $$;
