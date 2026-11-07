-- 007 · Supplemental expense evidence. These files are append-only and never update claim amounts.
CREATE TABLE IF NOT EXISTS fin.expense_attachments (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    expense_id   uuid NOT NULL REFERENCES fin.expenses(id),
    uploaded_by  text NOT NULL REFERENCES fin.people(oid),
    file_name    text NOT NULL,
    mime         text NOT NULL,
    blob_name    text NOT NULL UNIQUE,
    sha256       char(64) NOT NULL,
    size_bytes   bigint NOT NULL CHECK (size_bytes > 0),
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS expense_attachments_expense_idx
    ON fin.expense_attachments (expense_id, created_at, id);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'innopro-api') THEN
        GRANT SELECT, INSERT ON fin.expense_attachments TO "innopro-api";
    END IF;
END $$;
