-- 005 · Client isolation for duplicate detection (T-15 review fix).
-- A global UNIQUE(sha256) on document_versions forced cross-client duplicate lookups and leaked the
-- existence of a file in another client's space. Duplicates are now detected per space by the app
-- (target space + shared COMPANY/LIBRARY only). The same file may legitimately be filed for two clients.
SET search_path = kb, public;

ALTER TABLE document_versions DROP CONSTRAINT IF EXISTS document_versions_sha256_key;
CREATE INDEX IF NOT EXISTS document_versions_sha256_idx ON document_versions (sha256);
